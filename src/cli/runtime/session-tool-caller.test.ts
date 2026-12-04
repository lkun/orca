import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { adoptSessionToolCaller } from './session-tool-caller'

// A shared tool process keeps the identity of whichever chat started it.
const inherited = () => ({
  OCC_AGENT_SESSION_TOOL_TOKEN: 'token-b',
  OCC_AGENT_SESSION_ID: 'chat-a',
  OCC_TERMINAL_HANDLE: 'term_a',
  OCC_BOT_TOOLS_TOKEN: 'bot-a-secret'
})

describe('adoptSessionToolCaller', () => {
  it("takes the host's identity for the token, never the inherited one", async () => {
    const env: NodeJS.ProcessEnv = inherited()
    await adoptSessionToolCaller(env, async (token) =>
      token === 'token-b' ? { env: { OCC_AGENT_SESSION_ID: 'chat-b' } } : { env: null }
    )
    expect(env).toEqual({
      OCC_AGENT_SESSION_TOOL_TOKEN: 'token-b',
      OCC_AGENT_SESSION_ID: 'chat-b'
    })
  })

  it('runs nothing when the host names no one or cannot answer', async () => {
    for (const answer of [
      async () => ({ env: null }),
      async () => {
        throw new Error('runtime_unavailable')
      }
    ]) {
      const env: NodeJS.ProcessEnv = inherited()
      await expect(adoptSessionToolCaller(env, answer)).rejects.toThrow(/ran nothing/)
      expect(env).toEqual({ OCC_AGENT_SESSION_TOOL_TOKEN: 'token-b' })
    }
  })

  it("refuses a bot's tool whose token never arrived, and only a bot's", async () => {
    const home = await mkdtemp(join(tmpdir(), 'occ-tool-caller-'))
    try {
      await mkdir(join(home, 'occ-sessions'))
      await writeFile(
        join(home, 'occ-sessions', 'local-bot.json'),
        JSON.stringify({ occBot: '1' })
      )
      await writeFile(join(home, 'occ-sessions', 'local-chat.json'), JSON.stringify({}))
      const noTrade = async () => {
        throw new Error('no token to trade')
      }
      await expect(
        adoptSessionToolCaller({ HERMES_HOME: home, HERMES_SESSION_ID: 'local-bot' }, noTrade)
      ).rejects.toThrow(/ran nothing/)
      // A delegated subagent's tool runs under its own session id, beside its chat's.
      await expect(
        adoptSessionToolCaller(
          { HERMES_HOME: home, HERMES_SESSION_ID: 'child', HERMES_SESSION_CHAT_ID: 'local-bot' },
          noTrade
        )
      ).rejects.toThrow(/ran nothing/)
      await expect(
        adoptSessionToolCaller({ HERMES_HOME: home, HERMES_SESSION_ID: 'local-chat' }, noTrade)
      ).resolves.toBeUndefined()
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('applies CLI routing env from the matching session file before trading the token', async () => {
    const home = await mkdtemp(join(tmpdir(), 'occ-tool-caller-'))
    try {
      await mkdir(join(home, 'occ-sessions'))
      await writeFile(
        join(home, 'occ-sessions', 'local-b.json'),
        JSON.stringify({
          OCC_AGENT_SESSION_TOOL_TOKEN: 'token-b',
          OCC_USER_DATA_PATH: '/occ-b',
          OCC_STRUCTURED_SESSION: '1',
          OCC_ENVIRONMENT: '',
          OCC_PAIRING_CODE: null,
          OCC_RUNTIME_SOURCE_ID: 'src-b',
          OCC_RUNTIME_SOURCE_INCARNATION: 'inc-b',
          OCC_RUNTIME_SOURCE_PROFILE_PATH: '/occ-b',
          UNRELATED_KEY: 'ignored'
        })
      )
      const env: NodeJS.ProcessEnv = {
        ...inherited(),
        HERMES_HOME: home,
        HERMES_SESSION_ID: 'local-b',
        OCC_USER_DATA_PATH: '/stale-gateway',
        OCC_ENVIRONMENT: 'stale-remote',
        OCC_PAIRING_CODE: 'stale-pair',
        OCC_RUNTIME_SOURCE_ID: 'stale-src'
      }
      let seenDuringTrade: Record<string, string | undefined> | undefined
      await adoptSessionToolCaller(env, async (token) => {
        seenDuringTrade = {
          OCC_USER_DATA_PATH: env.OCC_USER_DATA_PATH,
          OCC_ENVIRONMENT: env.OCC_ENVIRONMENT,
          OCC_PAIRING_CODE: env.OCC_PAIRING_CODE,
          OCC_RUNTIME_SOURCE_ID: env.OCC_RUNTIME_SOURCE_ID,
          OCC_AGENT_SESSION_ID: env.OCC_AGENT_SESSION_ID
        }
        return token === 'token-b' ? { env: { OCC_AGENT_SESSION_ID: 'chat-b' } } : { env: null }
      })
      expect(seenDuringTrade).toEqual({
        OCC_USER_DATA_PATH: '/occ-b',
        OCC_ENVIRONMENT: '',
        OCC_PAIRING_CODE: undefined,
        OCC_RUNTIME_SOURCE_ID: 'src-b',
        OCC_AGENT_SESSION_ID: undefined
      })
      expect(env).toMatchObject({
        OCC_AGENT_SESSION_TOOL_TOKEN: 'token-b',
        OCC_AGENT_SESSION_ID: 'chat-b',
        OCC_USER_DATA_PATH: '/occ-b',
        OCC_STRUCTURED_SESSION: '1',
        OCC_ENVIRONMENT: '',
        OCC_RUNTIME_SOURCE_ID: 'src-b',
        OCC_RUNTIME_SOURCE_INCARNATION: 'inc-b',
        OCC_RUNTIME_SOURCE_PROFILE_PATH: '/occ-b'
      })
      expect(env.OCC_PAIRING_CODE).toBeUndefined()
      expect(env.UNRELATED_KEY).toBeUndefined()
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('adopts Antigravity file tokens only under OCC_SHARED_TOOL_PROCESS_PROVIDER=antigravity and fails closed on missing or unreadable files', async () => {
    const appDataDir = await mkdtemp(join(tmpdir(), 'occ-agy-caller-'))
    const lockedFile = join(appDataDir, 'occ-sessions', 'conv-sandboxed.json')
    try {
      await mkdir(join(appDataDir, 'occ-sessions'))
      await writeFile(
        join(appDataDir, 'occ-sessions', 'conv-1.json'),
        JSON.stringify({
          OCC_AGENT_SESSION_TOOL_TOKEN: 'agy-token-1',
          OCC_USER_DATA_PATH: '/occ-agy',
          OCC_STRUCTURED_SESSION: '1'
        })
      )
      await writeFile(
        join(appDataDir, 'occ-sessions', 'conv-bot-closed.json'),
        JSON.stringify({ occBot: '1' })
      )
      await writeFile(lockedFile, JSON.stringify({ OCC_AGENT_SESSION_TOOL_TOKEN: 'locked' }))

      // Inside a shared Antigravity server: reads token from file and trades it.
      const sharedEnv: NodeJS.ProcessEnv = {
        OCC_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
        OCC_STRUCTURED_SESSION: '1',
        ANTIGRAVITY_APP_DATA_DIR: appDataDir,
        ANTIGRAVITY_CONVERSATION_ID: 'conv-1',
        OCC_AGENT_SESSION_ID: 'stale-other-chat'
      }
      await adoptSessionToolCaller(sharedEnv, async (token) =>
        token === 'agy-token-1' ? { env: { OCC_AGENT_SESSION_ID: 'agy-chat-1' } } : { env: null }
      )
      expect(sharedEnv.OCC_AGENT_SESSION_ID).toBe('agy-chat-1')
      expect(sharedEnv.OCC_USER_DATA_PATH).toBe('/occ-agy')

      // Standalone terminal or nested non-Antigravity structured session ignores Antigravity's file.
      for (const extra of [{}, { OCC_STRUCTURED_SESSION: '1' }]) {
        const env: NodeJS.ProcessEnv = {
          ...extra,
          ANTIGRAVITY_APP_DATA_DIR: appDataDir,
          ANTIGRAVITY_CONVERSATION_ID: 'conv-1'
        }
        let traded = false
        await adoptSessionToolCaller(env, async () => {
          traded = true
          return { env: null }
        })
        expect(traded).toBe(false)
      }

      // Under OCC_SHARED_TOOL_PROCESS_PROVIDER=antigravity: missing id, absent file, and closed-bot
      // sentinel ALL fail closed (never falling through as CLI owner).
      const noTrade = async () => ({ env: null })
      await expect(
        adoptSessionToolCaller(
          {
            OCC_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
            ANTIGRAVITY_APP_DATA_DIR: appDataDir
          },
          noTrade
        )
      ).rejects.toThrow(/ran nothing/)
      await expect(
        adoptSessionToolCaller(
          {
            OCC_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
            ANTIGRAVITY_APP_DATA_DIR: appDataDir,
            ANTIGRAVITY_CONVERSATION_ID: 'conv-absent'
          },
          noTrade
        )
      ).rejects.toThrow(/ran nothing/)
      await expect(
        adoptSessionToolCaller(
          {
            OCC_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
            ANTIGRAVITY_APP_DATA_DIR: appDataDir,
            ANTIGRAVITY_CONVERSATION_ID: 'conv-bot-closed'
          },
          noTrade
        )
      ).rejects.toThrow(/ran nothing/)

      // Simulating macOS Seatbelt sandbox blocking reads (EACCES): must fail closed, never become owner.
      if (process.platform !== 'win32' && process.getuid?.() !== 0) {
        await chmod(lockedFile, 0o000)
        await expect(
          adoptSessionToolCaller(
            {
              OCC_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
              ANTIGRAVITY_APP_DATA_DIR: appDataDir,
              ANTIGRAVITY_CONVERSATION_ID: 'conv-sandboxed'
            },
            noTrade
          )
        ).rejects.toThrow(/BypassSandbox: true/)
      }
    } finally {
      await chmod(lockedFile, 0o600).catch(() => undefined)
      await rm(appDataDir, { recursive: true, force: true })
    }
  })
})

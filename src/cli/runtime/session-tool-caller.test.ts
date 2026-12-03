import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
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
})

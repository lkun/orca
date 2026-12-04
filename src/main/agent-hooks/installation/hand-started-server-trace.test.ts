import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type * as OpenDirectory from '../../../shared/open-directory'

const openedFolders = vi.hoisted((): string[] => [])
vi.mock('../../../shared/open-directory', async (importOriginal) => {
  const real = await importOriginal<typeof OpenDirectory>()
  return {
    ...real,
    openDirectorySync: (path: string) => {
      openedFolders.push(path)
      return real.openDirectorySync(path)
    }
  }
})

const homes: string[] = []

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  for (const home of homes.splice(0)) {
    rmSync(home, { recursive: true, force: true })
  }
})

/** What the server's new-profile check sees after its entry, for a home prepared by `prepare`. */
async function traceAfterEntry(
  prepare: (home: string, data: string) => void,
  env: NodeJS.ProcessEnv = {},
  active = true,
  platform: NodeJS.Platform = process.platform
): Promise<string> {
  const home = mkdtempSync(join(tmpdir(), 'occ-server-trace-'))
  homes.push(home)
  const data = join(home, 'data', 'OCC')
  prepare(home, data)
  const trace = await import('./occ-root-trace')
  trace.captureHandStartedServerTraceAtEntry(data, env, active, home, platform)
  return trace.occRootTraceAtEntry(env)
}

it.skipIf(process.platform === 'win32')(
  'lets a server someone started themselves decide from its own folders',
  async () => {
    expect(await traceAfterEntry(() => {})).toBe('absent')
    expect(
      await traceAfterEntry((_home, data) => {
        mkdirSync(data, { recursive: true })
        writeFileSync(join(data, 'occ-data.json'), '{}')
      })
    ).toBe('present')
    expect(
      await traceAfterEntry((home) => {
        mkdirSync(join(home, '.occ', 'agent-hooks'), { recursive: true })
      })
    ).toBe('present')
    // An OCC desktop app or another server used this account, in a folder this server does not use.
    expect(
      await traceAfterEntry((home) => {
        mkdirSync(join(home, '.config', 'occ', 'logs'), { recursive: true })
      })
    ).toBe('present')
    const elsewhere = mkdtempSync(join(tmpdir(), 'occ-server-xdg-'))
    homes.push(elsewhere)
    mkdirSync(join(elsewhere, 'OCC', 'logs'), { recursive: true })
    expect(await traceAfterEntry(() => {}, { XDG_DATA_HOME: elsewhere })).toBe('present')
  }
)

it.skipIf(process.platform === 'win32')(
  'opens no folder for a server that already has a saved profile',
  async () => {
    openedFolders.length = 0
    expect(await traceAfterEntry(() => {})).toBe('absent')
    expect(openedFolders.length).toBeGreaterThan(0)
    openedFolders.length = 0
    expect(
      await traceAfterEntry((_home, data) => {
        mkdirSync(data, { recursive: true })
        writeFileSync(join(data, 'occ-profile-index.json'), '{}')
      })
    ).toBe('present')
    expect(openedFolders).toEqual([])
  }
)

it('never looks in a server a desktop deployed or `occ serve` started, on Windows, or on a build that does not ask', async () => {
  const managed = { OCC_OCCD_MANAGED_ACTIVATION_ROOT: '/home/u/.occ-remote/activation' }
  expect(await traceAfterEntry(() => {}, managed)).toBe('unknown')
  expect(await traceAfterEntry(() => {}, { OCC_SERVE_DESKTOP_PROFILE: '1' })).toBe('unknown')
  expect(await traceAfterEntry(() => {}, {}, false)).toBe('unknown')
  expect(await traceAfterEntry(() => {}, {}, true, 'win32')).toBe('unknown')
})

it('takes the answer `occ serve` found before it unpacked the server', async () => {
  const trace = await import('./occ-root-trace')
  const served = { OCC_SERVE_DESKTOP_PROFILE: '1' }
  expect(trace.isFreshHostServerLaunch({ ...served, OCC_AGENT_HOOK_FRESH_HOST: '1' }, true)).toBe(
    true
  )
  expect(trace.isFreshHostServerLaunch({ ...served, OCC_AGENT_HOOK_FRESH_HOST: '' }, true)).toBe(
    false
  )
  expect(trace.isFreshHostServerLaunch({ ...served, OCC_AGENT_HOOK_FRESH_HOST: '1' }, false)).toBe(
    false
  )
})

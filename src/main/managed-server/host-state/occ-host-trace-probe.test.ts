import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { isFreshHostServerLaunch } from '../../agent-hooks/installation/occ-root-trace'
import { getRemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import { occdLaunchCommand } from '../install/occd-remote-launch'
import { isCleanOCCHostTraceAnswer, occHostTraceProbeCommand } from './occ-host-trace-probe'

const homes: string[] = []

afterEach(() => {
  for (const home of homes.splice(0)) {
    rmSync(home, { recursive: true, force: true })
  }
})

function probe(prepare: (home: string) => void, env: Record<string, string> = {}): boolean {
  const home = mkdtempSync(join(tmpdir(), 'occ-host-trace-'))
  homes.push(home)
  prepare(home)
  const output = execFileSync('/bin/sh', ['-c', occHostTraceProbeCommand()], {
    env: { HOME: home, PATH: '/usr/bin:/bin', ...env },
    encoding: 'utf8'
  })
  return isCleanOCCHostTraceAnswer(output)
}

it.skipIf(process.platform === 'win32')(
  'calls a host new to OCC only when no OCC folder of any kind exists there',
  () => {
    expect(probe(() => {})).toBe(true)
    expect(probe((home) => mkdirSync(join(home, '.claude')))).toBe(true)
    for (const folder of [
      '.occ',
      '.occ-remote',
      '.config/occ',
      '.config/OCC',
      '.config/occ-dev',
      '.config/occ-dev-wt',
      '.local/share/occ',
      'Library/Application Support/OCC'
    ]) {
      // Empty still counts: only an OCC made it.
      expect(probe((home) => mkdirSync(join(home, folder), { recursive: true }))).toBe(false)
    }
    expect(probe((home) => symlinkSync(join(home, 'gone'), join(home, '.occ')))).toBe(false)
  }
)

it.skipIf(process.platform === 'win32')(
  'finds an OCC folder under a moved config or data home',
  () => {
    for (const [name, folder] of [
      ['XDG_CONFIG_HOME', 'occ'],
      ['XDG_DATA_HOME', 'OCC']
    ]) {
      const home = mkdtempSync(join(tmpdir(), 'occ-host-trace-'))
      homes.push(home)
      mkdirSync(join(home, 'moved', folder), { recursive: true })
      const output = execFileSync('/bin/sh', ['-c', occHostTraceProbeCommand()], {
        env: { HOME: home, PATH: '/usr/bin:/bin', [name]: join(home, 'moved') },
        encoding: 'utf8'
      })
      expect(isCleanOCCHostTraceAnswer(output)).toBe(false)
    }
  }
)

it('treats every answer but the exact clean one as not new', () => {
  expect(isCleanOCCHostTraceAnswer('occ-trace:absent\n')).toBe(true)
  for (const answer of [
    '',
    'occ-trace:present',
    'occ-trace:unknown',
    'motd\nocc-trace:absent'
  ]) {
    expect(isCleanOCCHostTraceAnswer(answer)).toBe(false)
  }
})

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'answers unknown, never clean, when it cannot look inside a folder',
  () => {
    // The second and third lock a grandparent, which hides the OCC folder's own parent too.
    for (const [lockedFolder, occFolder] of [
      ['.config', '.config/occ'],
      ['.local', '.local/share/OCC'],
      ['Library', 'Library/Application Support/OCC']
    ]) {
      const lock = (home: string): void => {
        mkdirSync(join(home, occFolder), { recursive: true })
        chmodSync(join(home, lockedFolder), 0o000)
      }
      try {
        expect(probe(lock)).toBe(false)
      } finally {
        chmodSync(join(homes.at(-1) ?? '', lockedFolder), 0o700)
      }
    }
    expect(probe(() => {}, { XDG_DATA_HOME: '/nonexistent/occ-host-trace' })).toBe(false)
  }
)

it('takes the fresh-host mark only in a server a desktop launched, on a build that asks', () => {
  const managed = {
    OCC_OCCD_MANAGED_ACTIVATION_ROOT: '/home/u/.occ-remote/activation',
    OCC_USER_DATA: join('/home/u', '.occ')
  }
  const marked = { ...managed, OCC_AGENT_HOOK_FRESH_HOST: '1' }
  expect(isFreshHostServerLaunch(marked, true, '/home/u')).toBe(true)
  expect(isFreshHostServerLaunch(marked, false, '/home/u')).toBe(false)
  expect(isFreshHostServerLaunch({ ...marked, OCC_USER_DATA: '/srv/occ' }, true, '/home/u')).toBe(
    false
  )
  expect(
    isFreshHostServerLaunch(
      { OCC_AGENT_HOOK_FRESH_HOST: '1', OCC_USER_DATA: managed.OCC_USER_DATA },
      true,
      '/home/u'
    )
  ).toBe(false)
  expect(
    isFreshHostServerLaunch({ ...managed, OCC_AGENT_HOOK_FRESH_HOST: 'true' }, true, '/home/u')
  ).toBe(false)
  expect(isFreshHostServerLaunch(managed, true, '/home/u')).toBe(false)
})

it('passes the mark to the server launch only when the deploy proved the host new', () => {
  const spec = {
    remoteInstallDir: '/home/u/.occ-remote/occd-1',
    nodePath: 'node',
    fullVersion: '1',
    userDataDir: '/home/u/.occ',
    bindHost: '127.0.0.1',
    port: 1,
    activationRoot: '/home/u/.occ-remote/activation'
  }
  const host = getRemoteHostPlatform('linux-x64')
  expect(occdLaunchCommand(host, spec)).not.toContain('OCC_AGENT_HOOK_FRESH_HOST')
  expect(occdLaunchCommand(host, { ...spec, agentHookFreshHost: true })).toContain(
    "OCC_AGENT_HOOK_FRESH_HOST='1'"
  )
})

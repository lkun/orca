import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type * as ExecCommandModule from '../../ssh/remote-exec/remote-exec-command'
import type { OCCdHostTransport } from '../install/occd-host-transport'

const remote = vi.hoisted((): { exec: ((command: string) => string) | null } => ({ exec: null }))
vi.mock('../../ssh/remote-exec/remote-exec-command', async (importOriginal) => ({
  ...(await importOriginal<typeof ExecCommandModule>()),
  execCommand: async (_conn: unknown, command: string) => {
    if (!remote.exec) {
      throw new Error('no host scripted')
    }
    return remote.exec(String(command))
  }
}))

import { activateInstalledOCCd } from './occd-installed-activation'
import { FakeOCCdHost } from './occd-activation-host-test-harness'
import { emptyOCCdActivationRecord, withActivatedVersion } from './occd-activation-record'
import { getRemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import { computeRemoteInstallDir } from '../install/remote-versioned-install'
import { OCCD_INSTALL_MODEL } from '../install/remote-install-model'
import { NODE_RUNTIME_PIN } from '../../../shared/node-runtime/node-runtime-pin'

// The preflight artifactVersion schema demands 12 hex digits, unlike the harness's short versions.
const INCUMBENT = '0.1.0+aa0100000000'
const CANDIDATE = '0.2.0+bb0100000000'

const dirs: string[] = []
afterEach(() => {
  remote.exec = null
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

/** A bundle with no launcher artifact at all (`.version` only): since #54890 a standalone Bun
 * bundle's compiled `occd` binary proves its identity, so only a bundle missing every launcher
 * candidate is unreadable. */
function launcherlessBundleDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'occd-launcherless-bundle-'))
  dirs.push(dir)
  writeFileSync(join(dir, '.version'), `${CANDIDATE}\n`)
  return dir
}

function servingHost(): FakeOCCdHost {
  const host = new FakeOCCdHost()
  host.record = JSON.stringify(
    withActivatedVersion(emptyOCCdActivationRecord(), INCUMBENT, null, new Date(0))
  )
  host.alive.add(INCUMBENT)
  host.pidFiles.add(INCUMBENT)
  return host
}

function scriptHost(host: FakeOCCdHost): void {
  remote.exec = (command: string): string => {
    if (command.includes('--occd-profile-state-preflight')) {
      const nonce = /[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/.exec(
        command
      )?.[0]
      return JSON.stringify({
        type: 'occ_profile_state_ready',
        nonce,
        runtime: 'node',
        runtimeVersion: NODE_RUNTIME_PIN.version,
        sqliteVersion: '3.51.0',
        artifactVersion: CANDIDATE,
        revision: 1
      })
    }
    return host.exec(command)
  }
}

// STA-21755: hashing the candidate used to run after the incumbent stop and throw on a
// launcher-less bundle, stranding the host with no serving occd until separate recovery.
describe('activating a bundle whose build identity is unreadable', () => {
  it('refuses before the incumbent is stopped', async () => {
    const host = servingHost()
    scriptHost(host)
    const census = {
      liveSessions: 0,
      startedSinceActivation: 0,
      daemonProtocolVersion: null,
      inProcessSessions: 0
    }
    const result = await activateInstalledOCCd(
      {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked execCommand answers every host command this test reaches.
        conn: {} as OCCdHostTransport,
        host: getRemoteHostPlatform('linux-x64'),
        remoteHome: '/home/u',
        localOCCdDir: launcherlessBundleDir(),
        nodePath: '/usr/bin/node',
        userDataDir: '/home/u/.occ',
        bindHost: '127.0.0.1',
        port: 7777,
        census,
        recountCensus: async () => census,
        releaseIncumbentAdmission: async () => {},
        now: () => new Date('2026-02-02T00:00:00.000Z')
      },
      CANDIDATE,
      computeRemoteInstallDir(OCCD_INSTALL_MODEL, '/home/u', CANDIDATE),
      { retainOnError: () => {}, retain: () => {}, recovered: () => {} }
    )
    expect(result).toMatchObject({
      outcome: 'installed-not-activated',
      code: 'occd_candidate_identity_unreadable',
      startCheckFailed: true
    })
    // The incumbent was never signaled and still serves.
    expect(host.alive.has(INCUMBENT)).toBe(true)
    expect(
      host.commands.filter((c) => c.includes('-managed-stop') || c.includes('kill -TERM'))
    ).toEqual([])
  })
})

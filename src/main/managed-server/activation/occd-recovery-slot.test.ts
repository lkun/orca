import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { format } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getRemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import { setupFailure } from '../../ssh/host-server/ssh-host-server-setup-failure'
import { sshHostServerSetupRemedy } from '../../../shared/remote-runtime/ssh/ssh-host-server-setup-remedy'
import { OCCD_STARTUP_FAILURE_PREFIX } from '../../../shared/remote-runtime/occd-lifecycle/occd-startup-failure'
import {
  acquireOCCdInstanceLock,
  OCCD_LOCK_FILE_NAME
} from '../../occd/instance-lock/occd-instance-lock'
import { OCCdInstanceLockError } from '../../occd/instance-lock/occd-data-root-privacy'
import type { OCCdHostTransport } from '../install/occd-host-transport'
import type * as RuntimeControl from '../install/occd-remote-runtime-control'
import type * as LogTail from '../install/occd-remote-log-tail'
import { ensureOCCdSlotServing, type OCCdSlotOptions } from './occd-recovery-slot'

// Host answers in order: slot liveness before the launch, then the data-root owner probe after it failed.
const host = vi.hoisted((): { exec: string[]; log: string } => ({ exec: [], log: '' }))
vi.mock('../install/occd-remote-runtime-control', async (importOriginal) => ({
  ...(await importOriginal<typeof RuntimeControl>()),
  execOCCdRemote: async () => host.exec.shift() ?? 'UNKNOWN',
  // The launched occd exits before readiness, as one refused the instance lock does.
  launchOCCdAndAwaitReadiness: async () => ({ state: 'pending' })
}))
vi.mock('../install/occd-remote-log-tail', async (importOriginal) => {
  const actual = await importOriginal<typeof LogTail>()
  // The real parser applies the same bounds and redaction as a host read.
  const withOCCdLogTail: typeof actual.withOCCdLogTail = async (target, _dir, message) =>
    `${message}\nLast lines of occd.log:\n${actual.parseOCCdLogTail(target.host, host.log)}`
  return { ...actual, withOCCdLogTail }
})

const options: OCCdSlotOptions = {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked runtime control answers every host command this test reaches.
  conn: {} as OCCdHostTransport,
  host: getRemoteHostPlatform('linux-x64'),
  remoteHome: '/home/u',
  nodePath: 'node',
  userDataDir: '/home/u/.occ',
  bindHost: '127.0.0.1',
  port: 6768
}
const identity = { version: '0.1.0+a67f', remoteDir: '/home/u/.occ-remote/occd', buildHash: 'h' }

let dataRoot = ''

/** What occd's failStartup writes to occd.log when acquiring the data root's lock is refused. */
function refusedStartupFailure(): string {
  try {
    acquireOCCdInstanceLock(dataRoot)
    throw new Error('expected the acquire to be refused')
  } catch (error) {
    return format(OCCD_STARTUP_FAILURE_PREFIX, error)
  }
}

function heldLockStartupFailure(): string {
  const lock = acquireOCCdInstanceLock(dataRoot)
  try {
    return refusedStartupFailure()
  } finally {
    lock.release()
  }
}

async function failedStart(): Promise<unknown> {
  return await ensureOCCdSlotServing(options, identity).then(
    () => {
      throw new Error('expected the start to fail')
    },
    (error: unknown) => error
  )
}

describe('ensureOCCdSlotServing', () => {
  beforeEach(() => {
    dataRoot = mkdtempSync(join(tmpdir(), 'occd-recovery-slot-'))
    host.exec = ['DEAD', `LIVE ${OCCD_LOCK_FILE_NAME} ${process.pid}`]
    host.log = heldLockStartupFailure()
  })
  afterEach(() => rmSync(dataRoot, { recursive: true, force: true }))

  it('tells the user to stop the occd that holds the data root', async () => {
    const failure = setupFailure(await failedStart())
    expect(failure.detail).toContain(`(pid ${process.pid},`)
    expect(sshHostServerSetupRemedy(failure.code)).toBe('stop-unmanaged-runtime')
  })

  it.each(['CLEAR', `LIVE ${OCCD_LOCK_FILE_NAME} 4242`])(
    'keeps a plain retry when the refused owner no longer holds the data root (%s)',
    async (owner) => {
      host.exec = ['DEAD', owner]
      expect(setupFailure(await failedStart()).code).toBeUndefined()
    }
  )

  it('keeps a plain retry when occd refused a lock that is still being written', async () => {
    writeFileSync(join(dataRoot, OCCD_LOCK_FILE_NAME), '{')
    host.log = refusedStartupFailure()
    expect(host.log).toContain("code: 'occd_instance_lock_held'")
    expect(setupFailure(await failedStart()).code).toBeUndefined()
  })

  it('keeps a plain retry when a later startup failure follows the refusal', async () => {
    host.log += `\n${format(OCCD_STARTUP_FAILURE_PREFIX, new Error('EADDRINUSE'))}`
    expect(setupFailure(await failedStart()).code).toBeUndefined()
  })

  it('keeps a plain retry when occd could not judge a holder on another machine', async () => {
    host.log = format(
      OCCD_STARTUP_FAILURE_PREFIX,
      new OCCdInstanceLockError('occd_instance_lock_holder_unverifiable', 'held on login1')
    )
    expect(setupFailure(await failedStart()).code).toBeUndefined()
  })
})

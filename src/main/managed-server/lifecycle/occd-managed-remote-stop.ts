// Readiness and instance-lock records must agree before the slot's own build requests a stop.
import { randomUUID } from 'node:crypto'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  selectOCCdSlotEntryCommand,
  selectOCCdSlotRuntimeCommand
} from '../install/occd-remote-runtime'
import { readWindowsOCCdSlotEntry } from '../install/occd-remote-launch-windows'
import {
  parseOCCdReadinessWaitOutput,
  readOCCdReadinessNowCommand
} from '../install/occd-remote-readiness-wait'
import { execOCCdRemote } from '../install/occd-remote-runtime-control'
import { readBoundedOCCdRemoteRecord } from '../install/occd-remote-record-file'
import { occdSlotDir, type OCCdSlotOptions } from '../activation/occd-recovery-slot'
import { isWindowsRemoteHost, joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import {
  occdWindowsNodeCommandLine,
  occdWindowsSlotOpCommand,
  readOCCdWindowsEncodedAnswer
} from '../install/occd-remote-windows-node'
import { OCCD_WINDOWS_RUNTIME_MARKER } from '../host-state/occd-windows-host-script'
import { OCCD_LOCK_FILE_NAME } from '../../occd/instance-lock/occd-instance-lock'
import { parseOCCdInstanceLockRecord } from '../../occd/instance-lock/occd-instance-lock-record'
import {
  OCCD_CANCEL_MANAGED_STOP_FLAG,
  OCCD_COMPLETE_MANAGED_STOP_FLAG,
  OCCD_MANAGED_STOP_REQUEST_FILE_FLAG,
  OCCD_STOP_REQUESTS_CAPABILITY,
  OCCdManagedStopCancellationSchema,
  OCCdManagedStopCompletionSchema,
  type OCCdManagedStopCancellation,
  type OCCdManagedStopCompletion,
  type OCCdManagedStopContext,
  type OCCdManagedStopRequest
} from '../../../shared/remote-runtime/occd-lifecycle/occd-stop-request'

const LOCK_RECORD_MAX_BYTES = 64 * 1024

export class OCCdManagedStopDispatchExpiredError extends Error {
  constructor() {
    super('The admission fence went stale before the stop could be sent. OCCd keeps serving.')
  }
}

export function createOCCdManagedStopRequest(
  context: OCCdManagedStopContext,
  transactionId: string,
  admissionDeadline?: number
): OCCdManagedStopRequest {
  const request = { ...context, transactionId, retireIdleDaemon: true as const }
  return admissionDeadline === undefined
    ? { ...request, schemaVersion: 1 }
    : { ...request, schemaVersion: 2, admissionDeadline }
}

export type OCCdManagedStopTarget =
  | { state: 'ready'; context: OCCdManagedStopContext; fencedManagedStop: boolean }
  | { state: 'refused'; verdict: 'unverifiable'; code: string; reason: string }

function refused(code: string, reason: string): OCCdManagedStopTarget {
  return { state: 'refused', verdict: 'unverifiable', code, reason }
}

export async function readRemoteOCCdManagedStopTarget(
  options: OCCdSlotOptions,
  version: string
): Promise<OCCdManagedStopTarget> {
  const slotDir = occdSlotDir(options, version)
  const readiness = parseOCCdReadinessWaitOutput(
    options.host,
    await execOCCdRemote(options, readOCCdReadinessNowCommand(options.host, slotDir))
  )
  if (readiness.state !== 'ready' || !readiness.readiness.health) {
    return refused(
      'occd_managed_stop_readiness_unverifiable',
      `occd ${version} has no readable readiness record, so the running instance is unknown.`
    )
  }
  const { health, runtimeId } = readiness.readiness
  if (health.stopRequests !== OCCD_STOP_REQUESTS_CAPABILITY) {
    return refused(
      'occd_managed_stop_unsupported',
      `occd ${version} predates managed stop requests; it can only be stopped by signal.`
    )
  }
  const lockPath = joinRemotePath(options.host, options.userDataDir, OCCD_LOCK_FILE_NAME)
  const lockRead = await readBoundedOCCdRemoteRecord(options, lockPath, LOCK_RECORD_MAX_BYTES)
  const lock = lockRead.state === 'present' ? parseOCCdInstanceLockRecord(lockRead.raw) : null
  if (!lock || lock.pid !== health.pid || !runtimeId) {
    return refused(
      'occd_managed_stop_instance_unverifiable',
      `The instance lock does not name the occd ${version} that published readiness.`
    )
  }
  return {
    state: 'ready',
    fencedManagedStop: health.fencedManagedStop === true,
    context: {
      version,
      runtimeId,
      instance: {
        pid: lock.pid,
        startedAtMs: lock.startedAtMs,
        // Newer slots use boot/start ticks to avoid wall-clock drift; older readers drop them.
        ...(lock.linuxStartTicks && lock.bootId
          ? { linuxStartTicks: lock.linuxStartTicks, bootId: lock.bootId }
          : {}),
        nonce: lock.nonce,
        lockPath
      }
    }
  }
}

export async function completeRemoteOCCdManagedStop(
  options: OCCdSlotOptions,
  request: OCCdManagedStopRequest,
  stillFenced?: () => boolean
): Promise<OCCdManagedStopCompletion> {
  const beforeDispatch =
    stillFenced &&
    (() => {
      if (!stillFenced()) {
        throw new OCCdManagedStopDispatchExpiredError()
      }
    })
  return OCCdManagedStopCompletionSchema.parse(
    await runSlotCommand(options, request, OCCD_COMPLETE_MANAGED_STOP_FLAG, beforeDispatch)
  )
}

export async function cancelRemoteOCCdManagedStop(
  options: OCCdSlotOptions,
  request: OCCdManagedStopRequest
): Promise<OCCdManagedStopCancellation> {
  return OCCdManagedStopCancellationSchema.parse(
    await runSlotCommand(options, request, OCCD_CANCEL_MANAGED_STOP_FLAG)
  )
}

// The slot's own build owns its stop-request format.
async function runSlotCommand(
  options: OCCdSlotOptions,
  request: OCCdManagedStopRequest,
  flag: string,
  beforeDispatch?: () => void
): Promise<unknown> {
  const slotDir = occdSlotDir(options, request.version)
  const output = isWindowsRemoteHost(options.host)
    ? await runWindowsSlotCommand(options, slotDir, request, flag, beforeDispatch)
    : await execOCCdRemote(
        options,
        `${selectOCCdSlotRuntimeCommand(options.host, slotDir, options.nodePath)} && ` +
          `${selectOCCdSlotEntryCommand(options.host, slotDir)}; ` +
          `unset BUN_BE_BUN BUN_OPTIONS; ` +
          `"$occd_runtime" \${occd_entry:+"$occd_entry"} ${flag} ${quotePosixShell(JSON.stringify(request))}`,
        options.signal,
        beforeDispatch
      )
  const line = output
    .trim()
    .split('\n')
    .findLast((candidate) => candidate.trim().startsWith('{'))
  if (!line) {
    throw new Error('occd managed stop command returned no verifiable answer')
  }
  const parsed: unknown = JSON.parse(line)
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('occd managed stop command returned no verifiable answer')
  }
  if (!('transactionId' in parsed) || parsed.transactionId !== request.transactionId) {
    throw new Error('occd managed stop command answered another transaction')
  }
  if (
    request.schemaVersion === 2 &&
    (!('schemaVersion' in parsed) ||
      parsed.schemaVersion !== 2 ||
      !('admissionDeadline' in parsed) ||
      parsed.admissionDeadline !== request.admissionDeadline)
  ) {
    throw new Error('occd managed stop command did not confirm the admission deadline')
  }
  if (
    request.schemaVersion === 2 &&
    flag === OCCD_CANCEL_MANAGED_STOP_FLAG &&
    (!('outcome' in parsed) || (parsed.outcome !== 'canceled' && parsed.outcome !== 'dispatched'))
  ) {
    throw new Error('occd managed stop command did not confirm the stop decision')
  }
  return parsed
}

// Stage JSON on Windows to avoid two command-line quoting layers.
async function runWindowsSlotCommand(
  options: OCCdSlotOptions,
  slotDir: string,
  request: OCCdManagedStopRequest,
  flag: string,
  beforeDispatch?: () => void
): Promise<string> {
  const slotAnswer = await execOCCdRemote(
    options,
    occdWindowsSlotOpCommand(options.host, slotDir, 'slot-runtime', [slotDir])
  )
  const runtime = readOCCdWindowsEncodedAnswer(slotAnswer, OCCD_WINDOWS_RUNTIME_MARKER)
  if (!runtime) {
    throw new Error('The Windows host did not name the runtime this occd slot needs.')
  }
  const entry = readWindowsOCCdSlotEntry(slotAnswer, options.host, slotDir)
  const staged = joinRemotePath(options.host, slotDir, `.occd-stop-command-${randomUUID()}.json`)
  let removeStaged = true
  try {
    await options.conn.writeFile(staged, JSON.stringify(request), {
      hostPlatform: options.host,
      signal: options.signal
    })
    return await execOCCdRemote(
      options,
      occdWindowsNodeCommandLine(runtime, [
        ...(entry ? [entry] : []),
        flag,
        OCCD_MANAGED_STOP_REQUEST_FILE_FLAG,
        staged
      ]),
      options.signal,
      beforeDispatch
    )
  } catch (error) {
    // Unconfirmed commands may still be reading the staged request.
    removeStaged = !isUnconfirmedSshCommandTermination(error)
    throw error
  } finally {
    if (removeStaged) {
      await execOCCdRemote(
        options,
        occdWindowsSlotOpCommand(options.host, slotDir, 'remove-file', [staged])
      ).catch(() => {})
    }
  }
}

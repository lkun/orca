/**
 * The stop half of restarting an idle occd in place: under the host lock, recount with terminal
 * admission closed, and stop only at zero terminals, retiring the idle daemon with it. The caller
 * wakes the slot again over its own transport (an SSH restart, or a WSL host relaunch).
 */
import { randomUUID } from 'node:crypto'
import {
  withOCCdActivationLock,
  type OCCdActivationLockControl
} from '../activation/occd-activation-lock'
import { readOCCdActivationRecord } from '../activation/occd-activation-record-store'
import { runFencedStop, type updateTerminalCounts } from '../activation/occd-fenced-stop'
import type { OCCdTerminalCensus } from '../../../shared/remote-runtime/occd-lifecycle/occd-terminal-census'
import type { OCCdSlotOptions } from '../activation/occd-recovery-slot'
import {
  createOCCdManagedStopRequest,
  readRemoteOCCdManagedStopTarget
} from './occd-managed-remote-stop'
import { stopIncumbentBehindTerminalBarrier } from './occd-rollback-terminal-barrier'

export type OCCdIdleRestartStop =
  | { state: 'retired'; version: string }
  /** The surviving daemon still spawns terminals with old attribution. */
  | { state: 'daemon-kept'; version: string; reason: string }
  /** Serving or possibly stopping; do not start another instance. */
  | { state: 'kept'; reason: string; mayBeStopping?: true }
  | { state: 'terminals-running'; liveSessions: number | null }

type RestartCounts = Pick<
  ReturnType<typeof updateTerminalCounts>,
  'recountCensus' | 'releaseIncumbentAdmission'
> & {
  /** Other live work on the fenced recount that keeps the server serving, as the kept reason. */
  refuseOtherWork?: (census: OCCdTerminalCensus) => string | null
}

/** Stops the active occd only if a fenced recount proves zero terminals. */
export async function stopIdleOCCdForRestart(
  slot: OCCdSlotOptions,
  counts: RestartCounts
): Promise<OCCdIdleRestartStop> {
  return await withOCCdActivationLock(
    slot,
    (lock) => recountThenStop(slot, lock, counts),
    (): OCCdIdleRestartStop => ({
      state: 'kept',
      reason: 'An update, rollback or recovery holds this host; try again when it finishes.'
    })
  )
}

/** Only the host lock holder may close/reopen admission, preserving other runs' fences. */
async function recountThenStop(
  slot: OCCdSlotOptions,
  lock: OCCdActivationLockControl,
  counts: RestartCounts
): Promise<OCCdIdleRestartStop> {
  // Check the slot under the lock before asking that same runtime for a fence.
  const active = (await readOCCdActivationRecord(slot)).active
  if (!active) {
    return { state: 'kept', reason: 'This host has no activated OCC server.' }
  }
  const target = await readRemoteOCCdManagedStopTarget(slot, active)
  if (target.state === 'refused') {
    return { state: 'kept', reason: target.reason }
  }
  const transactionId = randomUUID()
  const fenced = await runFencedStop({
    ...counts,
    admissionFenceId: target.fencedManagedStop ? transactionId : undefined,
    now: Date.now,
    refuse: (census): OCCdIdleRestartStop | null => {
      if (census.liveSessions !== 0) {
        return { state: 'terminals-running', liveSessions: census.liveSessions }
      }
      const otherWork =
        counts.refuseOtherWork?.(census) ??
        ((census.chatSessions ?? 0) > 0
          ? 'Chats are running on this server. Close them before restarting it.'
          : target.fencedManagedStop && census.chatSessions !== 0
            ? 'OCC could not verify that the server has no running chats. Retry when the host answers.'
            : null)
      return otherWork === null ? null : { state: 'kept', reason: otherWork }
    },
    stale: (): OCCdIdleRestartStop => STALE_COUNT,
    stop: (stillFenced, deadline) =>
      stopRetiringIdleDaemon(
        slot,
        lock,
        createOCCdManagedStopRequest(target.context, transactionId, deadline),
        stillFenced
      ),
    // Woken servers start with admission open; only unsent stops need reopening.
    stopMayHaveBeenSent: (outcome) =>
      outcome.state === 'retired' ||
      outcome.state === 'daemon-kept' ||
      (outcome.state === 'kept' && outcome.mayBeStopping === true)
  })
  return 'refused' in fenced ? fenced.refused : fenced.stopped
}

const STALE_COUNT: OCCdIdleRestartStop = {
  state: 'kept',
  reason: 'The terminal count went stale before the stop. Restart again.'
}

async function stopRetiringIdleDaemon(
  slot: OCCdSlotOptions,
  lock: OCCdActivationLockControl,
  request: ReturnType<typeof createOCCdManagedStopRequest>,
  stillFenced: () => boolean
): Promise<OCCdIdleRestartStop> {
  const barrier = await stopIncumbentBehindTerminalBarrier(slot, request, stillFenced)
  switch (barrier.state) {
    case 'retired':
      return { state: 'retired', version: request.version }
    case 'unproven':
      return {
        state: 'daemon-kept',
        version: request.version,
        reason:
          'This host’s OCC server restarted, but its terminal daemon kept running because a terminal ' +
          'was open at the stop, so terminals may still lack local network access.'
      }
    case 'unsettled':
      // Recovery must retain the fence while occd may still be stopping.
      lock.retain()
      return { state: 'kept', reason: barrier.reason, mayBeStopping: true }
    case 'withdrawn':
      return { state: 'kept', reason: barrier.reason }
  }
}

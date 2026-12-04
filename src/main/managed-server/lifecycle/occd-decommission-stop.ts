// Lost stop answers are unverifiable; only confirmed exit or cancellation releases the fence.
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import {
  cancelRemoteOCCdManagedStop,
  completeRemoteOCCdManagedStop,
  OCCdManagedStopDispatchExpiredError
} from './occd-managed-remote-stop'
import type { OCCdSlotOptions } from '../activation/occd-recovery-slot'
import type {
  OCCdDaemonRetirementVerdict,
  OCCdManagedStopRequest
} from '../../../shared/remote-runtime/occd-lifecycle/occd-stop-request'
import { errorMessage } from '../../../shared/errors/error-message'

type OCCdDecommissionStopSettlement =
  | { state: 'exited'; retirement: OCCdDaemonRetirementVerdict }
  /** Confirmed cancellation leaves the incumbent serving. */
  | { state: 'withdrawn'; verdict: 'live' | 'unverifiable'; reason: string }
  /** Stop underway or unconfirmed; retain the fence. */
  | { state: 'unsettled'; verdict: 'live' | 'unverifiable'; reason: string }

export async function settleOCCdDecommissionStop(
  options: OCCdSlotOptions,
  request: OCCdManagedStopRequest,
  stillFenced?: () => boolean
): Promise<OCCdDecommissionStopSettlement> {
  let verdict: 'live' | 'unverifiable'
  let reason: string
  try {
    const completion = await completeRemoteOCCdManagedStop(options, request, stillFenced)
    if (completion.verdict === 'exited') {
      // A completion without a recorded outcome proves exit but not retirement.
      return { state: 'exited', retirement: completion.retirement ?? 'unverifiable' }
    }
    verdict = completion.verdict
    reason = `occd ${request.version} did not exit (${completion.verdict}).`
  } catch (error) {
    if (error instanceof OCCdManagedStopDispatchExpiredError) {
      return { state: 'withdrawn', verdict: 'unverifiable', reason: error.message }
    }
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    verdict = 'unverifiable'
    reason = `The host gave no verifiable stop verdict: ${errorMessage(error)}`
  }
  try {
    const cancellation = await cancelRemoteOCCdManagedStop(options, request)
    if (cancellation.outcome === 'canceled') {
      return {
        state: 'withdrawn',
        verdict,
        reason: `${reason} The stop request was withdrawn; occd keeps serving.`
      }
    }
    return {
      state: 'unsettled',
      verdict: 'live',
      reason: `${reason} occd already acted on the request and is still stopping.`
    }
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    return {
      state: 'unsettled',
      verdict: 'unverifiable',
      reason: `${reason} Withdrawing the request gave no verifiable answer: ${errorMessage(error)}`
    }
  }
}

/** Completion can publish. Recovery first arbitrates with the listener over an unclaimed intent. */
export async function recoverFencedOCCdStop(
  options: OCCdSlotOptions,
  request: OCCdManagedStopRequest
): Promise<OCCdDecommissionStopSettlement> {
  const cancellation = await cancelRemoteOCCdManagedStop(options, request)
  return cancellation.outcome === 'canceled'
    ? { state: 'withdrawn', verdict: 'live', reason: 'The unclaimed stop was withdrawn.' }
    : settleOCCdDecommissionStop(options, request)
}

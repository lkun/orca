/** Ends a cutover on one proven slot. Collection is never run here: the generation that serves next owns it. */
import type { OCCdPendingActivationIntent } from '../../../../shared/remote-runtime/serve-supervisor/occd-supervised-update-handoff'
import type { OCCdActivationLockControl } from '../../../../main/managed-server/activation/occd-activation-lock'
import type {
  OCCdActivationRecord,
  OCCdBaseIdentity,
  OCCdStateSnapshot
} from '../../../../main/managed-server/activation/occd-activation-record'
import type { OCCdActivateTransaction } from '../../../../main/managed-server/activation/occd-activation-transaction'
import type {
  OCCdSlotIdentity,
  OCCdSlotOptions
} from '../../../../main/managed-server/activation/occd-recovery-slot'
import {
  putTransactionIncumbentBack,
  withActivatedVersion,
  withOCCdActivationCandidateReady,
  writeOCCdActivationRecord,
  writeOCCdActivationTransaction
} from '../../../../main/managed-server/occd-serve-update-runtime'
import { supervisedOCCdRecoveryOptions } from './serve-occd-recovery-options'
import {
  clearOCCdUpdateFailureNotice,
  writeOCCdUpdateFailureNotice
} from './serve-occd-pending-intent'

/** Retiring slots and runtimes is queued for the serving generation, which re-reads every pin when it runs. */
export type OCCdSettlementMaintenance = {
  transactionId: string
  settled: 'activated' | 'rolled-back'
  candidateVersion: string
}

export function occdSettlementMaintenance(
  transaction: Pick<OCCdActivateTransaction, 'transactionId' | 'candidateVersion'>,
  settled: OCCdSettlementMaintenance['settled']
): OCCdSettlementMaintenance {
  const { transactionId, candidateVersion } = transaction
  return { transactionId, settled, candidateVersion }
}

/** Journal first, then the record: a crash between the two is finished by recovery, never undone. */
export async function commitActivatedOCCdSlot(options: {
  slotOpts: OCCdSlotOptions
  userDataPath: string
  intent: OCCdPendingActivationIntent
  recordBefore: OCCdActivationRecord
  snapshot: OCCdStateSnapshot | null
  transaction: OCCdActivateTransaction
  /** The base build a first cutover replaces; boot rollback returns to it only against this identity. */
  previousBase: OCCdBaseIdentity | undefined
}): Promise<void> {
  const now = new Date()
  const recordAfter = withActivatedVersion(
    options.recordBefore,
    options.intent.candidateVersion,
    options.snapshot,
    now,
    options.intent.candidateAppVersion,
    options.previousBase
  )
  await writeOCCdActivationTransaction(
    options.slotOpts,
    withOCCdActivationCandidateReady(options.transaction, recordAfter, now)
  )
  await writeOCCdActivationRecord(options.slotOpts, recordAfter)
  // A notice from an earlier attempt at this version would contradict the commit.
  await clearOCCdUpdateFailureNotice(options.userDataPath).catch(() => undefined)
}

/**
 * The candidate never committed, so the snapshot is put back over anything it wrote, under the
 * profile's exclusive admission. If another owner is live or the restore cannot be done, fence,
 * journal and snapshot stay and nothing is started.
 */
export async function settleUnactivatedOCCdCandidate(options: {
  slotOpts: OCCdSlotOptions
  userDataPath: string
  intent: OCCdPendingActivationIntent
  transaction: OCCdActivateTransaction
  incumbent: OCCdSlotIdentity
  /** False while the candidate was never spawned, so there is no state to compare. */
  launched: boolean
  lock: OCCdActivationLockControl
  why: string
}): Promise<{ restored: true } | { restored: false; reason: string }> {
  const { intent, transaction } = options
  const failure = await putTransactionIncumbentBack(
    supervisedOCCdRecoveryOptions({ ...options.slotOpts, userDataPath: options.userDataPath }),
    options.lock,
    {
      transactionStartedAt: transaction.startedAt,
      launchedVersion: options.launched ? intent.candidateVersion : null,
      incumbent: options.incumbent,
      restoreState: options.launched ? transaction.snapshot : null,
      candidateProcess: transaction.candidateProcess
    },
    // This run saw only its own child exit; whether anything else owns the profile is probed afresh.
    false
  )
  const reason = failure
    ? `Update to ${intent.candidateAppVersion} failed (${options.why}) and candidate slot ` +
      `${intent.candidateVersion} is stopped, but the previous build was not restored: ${failure} ` +
      `The activation fence, journal and snapshot ${transaction.snapshot.dirName} are retained.`
    : `Update to ${intent.candidateAppVersion} failed and was rolled back to ${intent.fromVersion}: ${options.why}`
  await writeOCCdUpdateFailureNotice(options.userDataPath, intent.candidateAppVersion, reason)
  return failure ? { restored: false, reason } : { restored: true }
}

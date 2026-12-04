/** Capture runs only after the incumbent's confirmed exit: a live SQLite WAL is not a backup boundary. */
import { execOCCdStateMutationOr } from '../host-state/occd-state-mutation-exec'
import { occdSnapshotsRoot } from '../host-state/occd-snapshot-room'
import {
  captureOCCdStateSnapshotCommand,
  parseOCCdSnapshotCapture
} from '../host-state/occd-state-snapshot'
import { occdSnapshotFailureReason } from '../host-state/occd-state-snapshot-space'
import { occdRemoteBaseDir } from '../install/occd-remote-windows-node'
import type { OCCdActivationRecord, OCCdStateSnapshot } from './occd-activation-record'
import type { OCCdActivateTransaction } from './occd-activation-transaction'
import { occdSnapshotPath } from './occd-incumbent-recovery'
import type { OCCdSlotOptions } from './occd-recovery-slot'

export type OCCdActivationSnapshotCapture =
  | { state: 'captured' | 'empty'; snapshot: OCCdStateSnapshot | null }
  | { state: 'failed'; reason: string | null }

export async function captureOCCdActivationSnapshot(
  options: OCCdSlotOptions,
  transaction: Pick<OCCdActivateTransaction, 'snapshot' | 'candidateVersion' | 'startedAt'>,
  recordBefore: OCCdActivationRecord
): Promise<OCCdActivationSnapshotCapture> {
  const { dirName } = transaction.snapshot
  const output = await execOCCdStateMutationOr(
    options,
    captureOCCdStateSnapshotCommand(
      options.host,
      options.userDataDir,
      occdSnapshotPath(options, dirName),
      occdRemoteBaseDir(options.host, options.remoteHome),
      {
        snapshotsRoot: occdSnapshotsRoot(options),
        keep: [dirName, ...(recordBefore.snapshot ? [recordBefore.snapshot.dirName] : [])]
      }
    ),
    'FAILED'
  )
  const state = parseOCCdSnapshotCapture(output)
  if (state === 'failed') {
    return { state, reason: occdSnapshotFailureReason(output) }
  }
  return {
    state,
    snapshot:
      state === 'captured'
        ? {
            dirName,
            takenBeforeVersion: transaction.candidateVersion,
            readableByVersion: recordBefore.active,
            takenAt: transaction.startedAt
          }
        : null
  }
}

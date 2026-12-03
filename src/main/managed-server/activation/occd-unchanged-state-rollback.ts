/** Unchanged state makes restoring the snapshot a no-op, so rollback is one atomic record write. Any doubt keeps record and snapshot. */
import { execOCCdRemote } from '../install/occd-remote-runtime-control'
import { occdRemoteBaseDir } from '../install/occd-remote-windows-node'
import {
  compareOCCdStateSnapshotCommand,
  occdSnapshotIsUnchanged
} from '../host-state/occd-state-snapshot'
import { OCCD_RECOVERY_CHANGED_STATE_CODE } from '../../../shared/remote-runtime/occd-lifecycle/occd-managed-runtime'
import { errorMessage } from '../../../shared/errors/error-message'
import { withOCCdActivationLock } from './occd-activation-lock'
import { withRolledBackVersion, type OCCdActivationRecord } from './occd-activation-record'
import {
  readOCCdActivationRecordStrict,
  writeOCCdActivationRecord
} from './occd-activation-record-store'
import { readOCCdActivationTransaction } from './occd-activation-transaction-store'
import {
  initialOCCdActivationAdmissionCommand,
  parseInitialOCCdActivationAdmission
} from './occd-initial-activation-admission'
import { occdSnapshotPath } from './occd-incumbent-recovery'
import type { OCCdSlotOptions } from './occd-recovery-slot'

export type OCCdUnchangedStateRollback =
  | { outcome: 'rolled-back'; record: OCCdActivationRecord }
  /** `retry` marks a refusal another run or a later boot may clear by itself. */
  | { outcome: 'refused'; code: string; retry: boolean; reason: string }

export async function rollBackUnchangedOCCdActivation(
  options: OCCdSlotOptions,
  input: {
    /** The unusable active slot; a record that moved on is not this caller's to roll back. */
    activeVersion: string
    /** Proves the exact predecessor and names a slot dir whose runtime can run the owner probe. */
    provePredecessor: (
      record: OCCdActivationRecord
    ) => Promise<{ runtimeDir: string } | { refusal: string }>
    now?: () => Date
  }
): Promise<OCCdUnchangedStateRollback> {
  const refuse = (code: string, reason: string, retry = false): OCCdUnchangedStateRollback => ({
    outcome: 'refused',
    code,
    retry,
    reason
  })
  try {
    return await withOCCdActivationLock<OCCdUnchangedStateRollback>(
      options,
      async () => {
        if (await readOCCdActivationTransaction(options)) {
          return refuse(
            'occd_boot_rollback_transaction_pending',
            'An interrupted activation must be reconciled first.',
            true
          )
        }
        const record = await readOCCdActivationRecordStrict(options)
        if (record.active !== input.activeVersion) {
          return refuse(
            'occd_boot_rollback_record_changed',
            'Another run changed the activation record.',
            true
          )
        }
        if (!record.snapshot) {
          return refuse(
            'occd_boot_rollback_snapshot_missing',
            'The activation record names no pre-activation snapshot.'
          )
        }
        const predecessor = await input.provePredecessor(record)
        if ('refusal' in predecessor) {
          return refuse('occd_boot_rollback_no_safe_predecessor', predecessor.refusal)
        }
        const owner = parseInitialOCCdActivationAdmission(
          await execOCCdRemote(
            options,
            initialOCCdActivationAdmissionCommand(
              options.host,
              options.userDataDir,
              predecessor.runtimeDir,
              options.nodePath
            )
          )
        )
        if (owner.decision !== 'proceed') {
          return refuse(owner.code, owner.reason, true)
        }
        const snapshotDir = occdSnapshotPath(options, record.snapshot.dirName)
        const comparison = await execOCCdRemote(
          options,
          compareOCCdStateSnapshotCommand(
            options.host,
            options.userDataDir,
            snapshotDir,
            occdRemoteBaseDir(options.host, options.remoteHome)
          )
        ).catch(() => '')
        if (!occdSnapshotIsUnchanged(comparison)) {
          return refuse(
            OCCD_RECOVERY_CHANGED_STATE_CODE,
            `Profile state changed since the snapshot at ${snapshotDir} (or the comparison ` +
              'could not be made), so the previous build was not started against it. The ' +
              'snapshot is retained.'
          )
        }
        const rolledBack = withRolledBackVersion(record, (input.now ?? (() => new Date()))())
        await writeOCCdActivationRecord(options, rolledBack)
        return { outcome: 'rolled-back', record: rolledBack }
      },
      () =>
        refuse('occd_boot_rollback_fence_held', 'Another run holds the activation fence.', true)
    )
  } catch (error) {
    return refuse(
      'occd_boot_rollback_unverifiable',
      `The rollback preconditions could not be verified: ${errorMessage(error)}`
    )
  }
}

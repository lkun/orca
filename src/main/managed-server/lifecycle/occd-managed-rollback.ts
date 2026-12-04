import {
  redactRuntimeEnvironment,
  type KnownRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'

import type { OCCdManagedRollbackResult } from '../../../shared/remote-runtime/occd-lifecycle/occd-managed-runtime'
import { probeActiveOCCdReadiness } from '../activation/occd-active-readiness'
import { CURRENT_OCCD_DAEMON_PROTOCOL } from '../activation/occd-daemon-protocol-crossing'
import {
  managedOCCdInstallDir,
  managedOCCdSlot,
  resolveLinkedOCCdContext
} from './occd-managed-runtime-context'

import { readRemoteOCCdBuildHash } from '../install/occd-remote-build-hash'
import { rollbackOCCd } from '../install/occd-remote-rollback'
import { collectManagedTerminalCensus } from './occd-terminal-census-client'
import { updateTerminalCounts } from '../activation/occd-fenced-stop'
import { rollbackLiveChatRefusal } from './occd-rollback-admission'
import { findIncompleteManagedOCCdMigration } from './occd-managed-migration-status'
import { latestOCCdMigrationInto } from '../../persistence/migrating-occd-catalog/cutover-journals/occd-migration-rollback-mark'
import { refreshMaintainedOCCdPairing } from './occd-maintenance-pairing-refresh'

import {
  type LifecycleArgs,
  withManagedOCCdLifecycle,
  followLaunchedServerPort
} from './occd-managed-lifecycle'

export async function rollbackManagedOCCdEnvironment(
  userDataPath: string,
  args: LifecycleArgs
): Promise<OCCdManagedRollbackResult> {
  return await withManagedOCCdLifecycle(
    userDataPath,
    args.selector,
    async ({ environment, deployment }) => {
      const context = await resolveLinkedOCCdContext(environment, deployment, args.signal)
      const record = context.activationRecord
      const target = record.previous
      if (!target) {
        return {
          outcome: 'refused',
          code: 'occd_rollback_no_target',
          reason: 'This server has no previous version to roll back to.'
        }
      }
      const crossing = migrationRollbackRefusal(userDataPath, environment, record.activatedAt)
      if (crossing) {
        return crossing
      }
      const slot = managedOCCdSlot(context, deployment.remotePort, args.signal)
      const targetDir = managedOCCdInstallDir(context, target)
      const { countFirst, ...recount } = updateTerminalCounts((options) =>
        collectManagedTerminalCensus(userDataPath, environment, record, undefined, options)
      )
      // Recount under lock before rollback stop; this initial census closes no admission.
      const census = await countFirst()
      const chats = rollbackLiveChatRefusal(census)
      if (chats) {
        return chats
      }
      // Require idle because this client cannot prove the older build's daemon protocol attaches to live terminals.
      if (census.liveSessions !== 0) {
        return {
          outcome: 'refused',
          code:
            census.liveSessions === null
              ? 'occd_rollback_census_unavailable'
              : 'occd_rollback_terminals_running',
          reason:
            census.liveSessions === null
              ? 'The server did not answer how many terminals it runs. Retry when it answers.'
              : 'Close the terminals running on this server before rolling it back.'
        }
      }
      const targetBuildHash = await readRemoteOCCdBuildHash(slot, targetDir)
      const result = await rollbackOCCd({
        ...slot,
        record,
        census,
        ...recount,
        targetBuildHash,
        targetDaemonProtocol: CURRENT_OCCD_DAEMON_PROTOCOL
      })
      if (result.outcome !== 'rolled-back') {
        return result
      }
      const readiness = await probeActiveOCCdReadiness(
        { ...slot, remoteInstallDir: targetDir },
        { buildHash: targetBuildHash, fullVersion: result.target }
      )
      const updated = await refreshMaintainedOCCdPairing(userDataPath, environment.id, readiness)
      await followLaunchedServerPort(userDataPath, environment.id)
      return {
        outcome: 'rolled-back',
        environment: redactRuntimeEnvironment(updated),
        activeVersion: result.target,
        discarded: result.discarded
      }
    }
  )
}

/** A post-activation migration is absent from the rollback snapshot; restoring it would discard imported state. */
function migrationRollbackRefusal(
  userDataPath: string,
  environment: KnownRuntimeEnvironment,
  activatedAt: string | null
): OCCdManagedRollbackResult | null {
  if (findIncompleteManagedOCCdMigration(userDataPath, environment.id)) {
    return {
      outcome: 'refused',
      code: 'occd_rollback_migration_in_progress',
      reason: 'A migration into this server is still running. Finish it before rolling back.'
    }
  }
  const migratedAt = latestOCCdMigrationInto(userDataPath, environment)
  if (migratedAt && (activatedAt === null || Date.parse(activatedAt) < Date.parse(migratedAt))) {
    return {
      outcome: 'refused',
      code: 'occd_rollback_crosses_migration',
      reason:
        "The previous version's state predates the projects migrated onto this server; " +
        'rolling back would lose them. Deploy forward instead.'
    }
  }
  return null
}

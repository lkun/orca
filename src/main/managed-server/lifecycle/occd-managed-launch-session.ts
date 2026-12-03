import type { OCCdManagedRestartResult } from '../../../shared/remote-runtime/occd-lifecycle/occd-managed-runtime'
import {
  occdLaunchSshSessionProbeCommand,
  parseOCCdLaunchSshSession,
  recordsOCCdLaunchSshSession,
  type OCCdLaunchSshSession
} from '../install/occd-launch-ssh-session'
import { withManagedOCCdLifecycle } from './occd-managed-lifecycle'
import {
  managedOCCdInstallDir,
  managedOCCdSlot,
  requireManagedOCCdEnvironment,
  requireManagedOCCdInfrastructure,
  resolveLinkedOCCdContext
} from './occd-managed-runtime-context'
import { resolveOCCdRemoteContext } from '../install/occd-remote-context'

import { rebuildOCCdManagedTunnel } from './occd-managed-tunnel'
import { wakeStoppedManagedOCCd } from './occd-managed-wake'
import { occdSlotDir } from '../activation/occd-recovery-slot'
import { execOCCdRemote } from '../install/occd-remote-runtime-control'
import { collectManagedTerminalCensus } from './occd-terminal-census-client'
import { updateTerminalCounts } from '../activation/occd-fenced-stop'
import { stopIdleOCCdForRestart } from './occd-idle-restart-stop'

export async function readManagedOCCdLaunchSshSession(
  userDataPath: string,
  environmentId: string
): Promise<OCCdLaunchSshSession> {
  const { deployment } = await requireManagedOCCdEnvironment(userDataPath, environmentId)
  const { connectionManager, targetStore } = requireManagedOCCdInfrastructure()
  const target = targetStore.getTarget(deployment.sshTargetId)
  // Background checks must not reconnect hosts the user left.
  const connection =
    target && connectionManager.getState(target.id)?.status === 'connected'
      ? (connectionManager.getConnection(target.id) ?? null)
      : null
  if (!target || !connection) {
    return 'unverifiable'
  }
  const context = await resolveOCCdRemoteContext(target, connection)
  if (!recordsOCCdLaunchSshSession(context.host)) {
    return 'not-applicable'
  }
  const active = context.activationRecord.active
  if (!active) {
    return 'not-recorded'
  }
  return parseOCCdLaunchSshSession(
    await execOCCdRemote(
      { conn: context.connection, host: context.host },
      occdLaunchSshSessionProbeCommand(
        context.host,
        managedOCCdInstallDir(context, active),
        context.userDataDir
      )
    )
  )
}

/** Restart only without terminals: surviving daemons retain the old SSH-session attribution. */
export async function restartManagedOCCdEnvironment(
  userDataPath: string,
  selector: string
): Promise<OCCdManagedRestartResult> {
  return await withManagedOCCdLifecycle(
    userDataPath,
    selector,
    async ({ environment, deployment }) => {
      const context = await resolveLinkedOCCdContext(environment, deployment)
      if (!context.activationRecord.active) {
        return { outcome: 'not-restarted', reason: 'This host has no activated OCC server.' }
      }
      const counts = updateTerminalCounts((options) =>
        collectManagedTerminalCensus(
          userDataPath,
          environment,
          context.activationRecord,
          undefined,
          options
        )
      )
      // Reject live terminals before waiting for the host lock.
      const census = await counts.countFirst()
      if (census.liveSessions !== 0) {
        return { outcome: 'terminals-running', liveSessions: census.liveSessions }
      }
      const slot = managedOCCdSlot(context, deployment.remotePort)
      const stopped = await stopIdleOCCdForRestart(slot, counts)
      if (stopped.state === 'terminals-running') {
        return { outcome: 'terminals-running', liveSessions: stopped.liveSessions }
      }
      if (stopped.state === 'kept') {
        return { outcome: 'not-restarted', reason: stopped.reason }
      }
      // Wake even when daemon retirement failed: the stopped server cannot serve clients.
      const wake = await wakeStoppedManagedOCCd(slot)
      if (wake.outcome !== 'started' && wake.outcome !== 'serving') {
        return {
          outcome: 'not-restarted',
          reason:
            wake.outcome === 'recovery-refused'
              ? wake.reason
              : `This host’s OCC server stopped but did not start again (${wake.outcome}); reconnect to start it.`
        }
      }
      // Restart may bind a different port than the existing forward.
      await rebuildOCCdManagedTunnel(userDataPath, environment.id)
      const dir = occdSlotDir(slot, stopped.version)
      if (stopped.state === 'daemon-kept') {
        // A retained daemon keeps old attribution, so preserve the warning.
        return { outcome: 'not-restarted', reason: stopped.reason }
      }
      const session = parseOCCdLaunchSshSession(
        await execOCCdRemote(
          slot,
          occdLaunchSshSessionProbeCommand(slot.host, dir, slot.userDataDir)
        )
      )
      if (session === 'exited') {
        return {
          outcome: 'not-restarted',
          reason:
            'This host’s OCC server restarted, but its terminals still belong to an SSH session ' +
            'that has ended: its terminal daemon was still running, or this connection opens a ' +
            'new SSH session for each command. Turn on SSH connection reuse for this host if ' +
            'it is off, then restart again.'
        }
      }
      return { outcome: 'restarted', environmentId: environment.id }
    }
  )
}

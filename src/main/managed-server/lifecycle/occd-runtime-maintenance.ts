import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { redactRuntimeEnvironment } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import type {
  OCCdManagedDeployResult,
  OCCdManagedPastLiveTerminals
} from '../../../shared/remote-runtime/occd-lifecycle/occd-managed-runtime'

import { materializeOCCdArtifact } from '../../occd/artifact-slots/occd-artifact-materializer'
import { holdWslForSshUpgrade } from '../../wsl/execution/wsl-ssh-upgrade-hold'
import { wakeAlreadyActiveOCCd } from './occd-already-active-wake'
import {
  clearManagedOCCdUpdateDeferral,
  recordManagedOCCdUpdateDeferral
} from './occd-managed-update-deferrals'

import {
  isForceableOCCdDeferral,
  managedOCCdSlot,
  probeManagedOCCdReadiness,
  resolveLinkedOCCdContext
} from './occd-managed-runtime-context'

import type { requireManagedOCCdEnvironment } from './occd-managed-runtime-context'

import type { OCCdRemoteContext } from '../install/occd-remote-context'
import { deployOCCd } from '../install/occd-remote-deploy'
import type { OCCdDeployOptions } from '../install/occd-remote-deploy'
import type { OCCdUpdateForce } from '../activation/occd-update-plan'
import { OCCD_ACTIVATION_POLICY_REFUSED_CODE } from '../activation/occd-installed-activation'
import {
  pruneManagedOCCdVersions,
  pruneSupersededOCCdCandidates
} from './occd-managed-version-gc'

import { clearOCCdUpdateFailedThisLaunch } from './occd-managed-update-failure-memory'
import {
  admitConfirmedIncumbent,
  admitOCCdRecordForIntent,
  managedOCCdUpdateForce
} from './occd-managed-update-decision'
import { collectManagedTerminalCensus } from './occd-terminal-census-client'
import { updateTerminalCounts } from '../activation/occd-fenced-stop'
import { refreshMaintainedOCCdPairing } from './occd-maintenance-pairing-refresh'
import type { LifecycleArgs } from './occd-managed-lifecycle'
import { withManagedOCCdLifecycle, followLaunchedServerPort } from './occd-managed-lifecycle'

export async function updateManagedOCCdEnvironment(
  userDataPath: string,
  args: LifecycleArgs & {
    force?: boolean
    pastLiveTerminals?: OCCdManagedPastLiveTerminals
    endInProcessTerminals?: boolean
  }
): Promise<OCCdManagedDeployResult> {
  const { pastLiveTerminals } = args
  // Update anyway keeps Update's version admission even if a caller also passed force.
  const intent = args.force && !pastLiveTerminals ? 'force' : 'update'
  return await withManagedOCCdLifecycle(userDataPath, args.selector, async (managed) => {
    const admitIntent = admitOCCdRecordForIntent(intent, getAppEnvironment().getVersion())
    // Checked under the host fence: another desktop may have activated a build since the confirm.
    const admitRecord: NonNullable<OCCdDeployOptions['admitRecord']> = pastLiveTerminals
      ? admitConfirmedIncumbent(admitIntent, pastLiveTerminals.incumbentVersion)
      : admitIntent
    // A confirmed uncounted census needs full force, which still requires proof no daemon is running.
    const force = managedOCCdUpdateForce(args)
    const result = await runManagedOCCdUpdate(
      userDataPath,
      managed,
      await resolveLinkedOCCdContext(managed.environment, managed.deployment, args.signal),
      { signal: args.signal, force, admitRecord }
    )
    // A completed manual update clears automatic failure suppression; deferred attempts do not.
    if (result.outcome !== 'deferred') {
      clearOCCdUpdateFailedThisLaunch({ kind: 'ssh', id: managed.deployment.sshTargetId })
    }
    return result
  })
}

export async function runManagedOCCdUpdate(
  userDataPath: string,
  { environment, deployment }: Awaited<ReturnType<typeof requireManagedOCCdEnvironment>>,
  context: OCCdRemoteContext,
  args: {
    force?: OCCdUpdateForce
    signal?: AbortSignal
    localOCCdDir?: string
    admitRecord?: OCCdDeployOptions['admitRecord']
  }
): Promise<OCCdManagedDeployResult> {
  const { signal } = args
  // Windows can idle out a loopback WSL distro mid-upload; keep it running for this update.
  const hold = await holdWslForSshUpgrade(context, signal)
  try {
    signal?.throwIfAborted()
    const { countFirst, ...recount } = updateTerminalCounts((options) =>
      collectManagedTerminalCensus(
        userDataPath,
        environment,
        context.activationRecord,
        undefined,
        options
      )
    )
    const census = await countFirst()
    const localOCCdDir =
      args.localOCCdDir ?? (await materializeOCCdArtifact(context.serverTarget, { signal }))
    const slot = managedOCCdSlot(context, deployment.remotePort, signal)
    const result = await deployOCCd({
      ...slot,
      localOCCdDir,
      target: context.serverTarget,
      census,
      ...recount,
      censusRecord: context.activationRecord,
      force: args.force,
      appVersion: getAppEnvironment().getVersion(),
      ...(args.admitRecord ? { admitRecord: args.admitRecord } : {})
    })
    if (result.outcome === 'installed-not-activated') {
      const deferral = {
        outcome: 'deferred' as const,
        candidateVersion: result.fullVersion,
        code: result.code,
        reason: result.reason,
        // Force may override policy deferrals, including a newer host build.
        forceable:
          isForceableOCCdDeferral(result) || result.code === OCCD_ACTIVATION_POLICY_REFUSED_CODE
      }
      // Policy refusal is final for this host, not a transient update to retry.
      if (result.code !== OCCD_ACTIVATION_POLICY_REFUSED_CODE) {
        recordManagedOCCdUpdateDeferral(environment.id, deferral, context.activationRecord)
      }
      await pruneSupersededOCCdCandidates(slot, context.serverTarget, result.fullVersion)
      return deferral
    }
    clearManagedOCCdUpdateDeferral(environment.id)
    const alreadyActive = result.outcome === 'already-active'
    const managed = { environmentId: environment.id, hostLabel: context.target.label }
    const started = alreadyActive && (await wakeAlreadyActiveOCCd(slot, managed))
    const readiness = await probeManagedOCCdReadiness(
      context,
      localOCCdDir,
      result.fullVersion,
      signal
    )
    await pruneManagedOCCdVersions({
      slot,
      serverTarget: context.serverTarget,
      activeVersion: result.fullVersion,
      readiness
    })
    const updated = await refreshMaintainedOCCdPairing(userDataPath, environment.id, readiness)
    if (started || result.outcome !== 'already-active') {
      await followLaunchedServerPort(userDataPath, environment.id)
    }
    return {
      outcome: result.outcome === 'already-active' ? 'already-current' : 'updated',
      environment: redactRuntimeEnvironment(updated),
      activeVersion: result.fullVersion
    }
  } finally {
    hold?.release()
  }
}

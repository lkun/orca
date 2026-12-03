import { redactRuntimeEnvironment } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { OCCdManagedRecoveryResult } from '../../../shared/remote-runtime/occd-lifecycle/occd-managed-runtime'
import { recoverInterruptedOCCdActivation } from '../activation/occd-activation-recovery'
import { managedOCCdSlot, resolveLinkedOCCdContext } from './occd-managed-runtime-context'

import { refreshMaintainedOCCdPairing } from './occd-maintenance-pairing-refresh'
import type { LifecycleArgs } from './occd-managed-lifecycle'
import { withManagedOCCdLifecycle, followLaunchedServerPort } from './occd-managed-lifecycle'

export async function recoverManagedOCCdEnvironment(
  userDataPath: string,
  args: LifecycleArgs & { acceptChangedState?: boolean }
): Promise<OCCdManagedRecoveryResult> {
  return await withManagedOCCdLifecycle(
    userDataPath,
    args.selector,
    async ({ environment, deployment }) => {
      const context = await resolveLinkedOCCdContext(environment, deployment, args.signal)
      const result = await recoverInterruptedOCCdActivation({
        ...managedOCCdSlot(context, deployment.remotePort, args.signal),
        acceptChangedState: args.acceptChangedState === true
      })
      if (result.outcome !== 'recovered') {
        return result
      }
      const updated = result.readiness
        ? await refreshMaintainedOCCdPairing(userDataPath, environment.id, result.readiness)
        : environment
      if (result.activeVersion) {
        await followLaunchedServerPort(userDataPath, environment.id)
      }
      return {
        outcome: 'recovered',
        resolution: result.resolution,
        activeVersion: result.activeVersion,
        environment: redactRuntimeEnvironment(updated)
      }
    }
  )
}

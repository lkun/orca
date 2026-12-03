import type { Store } from '../../persistence/loading-store/store'
import type { OCCRuntimeService } from '../../runtime/occ-runtime'
import { startWorkspaceCleanupRunner } from '../../workspaces/cleanup/workspace-cleanup-runner-startup'
import { getWorkspaceCleanupRunner } from '../../workspaces/cleanup/workspace-cleanup-runner-registry'
import { occdAutomationsKeepHostBusy, startOCCdAutomations } from './occd-automations'
import type { OCCdUsageClients } from './occd-usage-service'

/** The host's own background jobs: automation schedules and workspace cleanup rules. */
export function startOCCdSchedulers(
  runtime: OCCRuntimeService,
  store: Store,
  usage: OCCdUsageClients,
  registerCleanup: (cleanup: () => void) => void
): void {
  startOCCdAutomations(runtime, store, usage, registerCleanup)
  const cleanupRunner = startWorkspaceCleanupRunner(runtime, store)
  registerCleanup(() => cleanupRunner?.stop())
}

/** A cleanup run mid-removal must finish before idle exit, like a pending automation run. */
export function occdSchedulersKeepHostBusy(runtime: OCCRuntimeService, store: Store): boolean {
  return (
    occdAutomationsKeepHostBusy(store) || getWorkspaceCleanupRunner(runtime)?.isRunning() === true
  )
}

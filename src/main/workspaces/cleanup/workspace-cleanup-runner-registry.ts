import type { OCCRuntimeService } from '../../runtime/occ-runtime'
import type { WorkspaceCleanupRunner } from './workspace-cleanup-runner'

// Keyed by runtime: desktop main and occd each own one runner for their own repos.
const runners = new WeakMap<OCCRuntimeService, WorkspaceCleanupRunner>()
const runnerLoaders = new WeakMap<
  OCCRuntimeService,
  () => Promise<WorkspaceCleanupRunner | null>
>()

export function setWorkspaceCleanupRunner(
  runtime: OCCRuntimeService,
  runner: WorkspaceCleanupRunner
): void {
  runners.set(runtime, runner)
}

export function registerWorkspaceCleanupRunnerLoader(
  runtime: OCCRuntimeService,
  loader: () => Promise<WorkspaceCleanupRunner | null>
): void {
  runnerLoaders.set(runtime, loader)
}

export function getWorkspaceCleanupRunner(
  runtime: OCCRuntimeService
): WorkspaceCleanupRunner | undefined {
  return runners.get(runtime)
}

export function requireWorkspaceCleanupRunner(runtime: OCCRuntimeService): WorkspaceCleanupRunner {
  const runner = runners.get(runtime)
  if (!runner) {
    throw new Error('Workspace cleanup is not running on this host.')
  }
  return runner
}

export async function ensureWorkspaceCleanupRunner(
  runtime: OCCRuntimeService
): Promise<WorkspaceCleanupRunner> {
  const existing = runners.get(runtime)
  if (existing) {
    return existing
  }
  const loader = runnerLoaders.get(runtime)
  if (loader) {
    const loaded = await loader()
    if (loaded) {
      return loaded
    }
  }
  return requireWorkspaceCleanupRunner(runtime)
}

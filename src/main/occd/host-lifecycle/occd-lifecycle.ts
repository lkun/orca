import { agentSessionRecordStoreHostServing } from '../../runtime/agent-session/records/agent-session-record-store-serving'
import { closeEnvironmentStore } from '../../../shared/remote-runtime/host-store/runtime-environment-store-worker-client'
import { worktreeRemovalLifetime } from '../../workspaces/removal/worktree-removal-lifetime'
import { setRuntimeBrowserCommandsFactory } from '../../runtime/browser/installation/runtime-browser-commands-factory'
import { markHostShuttingDown } from '../../startup/quit/host-shutdown-state'
import { setDesktopBrowserBridgeHostEnabled } from '../../runtime/desktop-browser-bridge/desktop-browser-bridge-registry'
import { OCCD_MANAGED_ACTIVATION_ROOT_ENV } from '../../../shared/remote-runtime/serve-supervisor/occd-managed-launch-env'
import { startOCCdBrowserProvider } from '../browser-providers/occd-browser-startup'
import {
  BackendServiceLifetime,
  type BackendServiceCleanup
} from '../../backend/service-composition'
import type { OCCdManagedStopInstance } from '../../../shared/remote-runtime/occd-lifecycle/occd-stop-request'
import { acquireOCCdInstanceLock } from '../instance-lock/occd-instance-lock'
import {
  markOCCdRunFailed,
  occdRunFailed,
  recordOCCdPreviousUnexpectedExit
} from './occd-unexpected-exit'
import { OCCD_BUNDLED_LAUNCHER_ENV } from '../runtime-launch/occd-bundled-runtime'
import { occdCandidateUncommitted, occdSupervisorOwnsLifetime } from './occd-supervisor-channel'
import { admitOCCdToProfile } from './occd-candidate-profile-admission'
import { resolveOCCdExitCode } from '../serve-startup/occd-exit-code'
import { SINGLE_INSTANCE_ALREADY_RUNNING_EXIT_CODE } from '../../../shared/app-lifecycle/launch/single-instance-exit-code'
import { recordAgentSessionRuntimeEnd } from '../../runtime/agent-session/records/agent-session-runtime-end-record'
import type { collectLocalSavedStructuredAgentSessionIds } from '../../runtime/agent-session/lifecycle/saved-structured-agent-session-restoration'
import type { AgentSessionRecordStoreStartupOpen } from '../../runtime/agent-session/records/local-agent-session-record-store-startup-open'
import {
  OCCD_MANAGED_STOP_PREPARE_DEADLINE_MS,
  OCCD_SHUTDOWN_DEADLINE_MS
} from './managed-stop/occd-stop-deadlines'
import { runBoundedOCCdStopPrepare } from './managed-stop/occd-bounded-stop-prepare'
import { holdOCCdTerminalAdmissionUntilExit } from './managed-stop/occd-stop-terminal-admission'
import { acquireProfileStateRuntimeAdmission } from '../../persistence/profile-state/access/profile-state-access'

const bundledLauncherChannel = process.env[OCCD_BUNDLED_LAUNCHER_ENV] === '1'
delete process.env[OCCD_BUNDLED_LAUNCHER_ENV]

function createIdempotentOCCdCleanup(cleanup: () => Promise<void>): () => Promise<void> {
  let completion: Promise<void> | null = null
  return () => {
    completion ??= Promise.resolve().then(cleanup)
    return completion
  }
}

export type OCCdShutdownBeforeStop = {
  run: (signal: AbortSignal) => Promise<void>
  deadlineMs?: number
}

/** Return whether this caller owns the stop; fatal faults supply a nonzero completed-stop code. */
export type OCCdShutdownTrigger = (
  reason: string,
  onFailed?: () => void,
  stoppedExitCode?: number,
  beforeStop?: OCCdShutdownBeforeStop
) => boolean

let installedShutdown: OCCdShutdownTrigger | null = null

/** Deduplicate launcher/child signals into one bounded stop; onFailed retracts clean-stop records. */
export function installOCCdShutdownSignals(
  stop: () => Promise<void>,
  deadlineMs = OCCD_SHUTDOWN_DEADLINE_MS,
  options?: { exit?: (code: number) => void }
): OCCdShutdownTrigger {
  const exit = options?.exit ?? ((code: number) => process.exit(code))
  let stopping = false
  let exitCode = 0
  let failed = false
  let retractClean: (() => void) | undefined
  const markFailed = (): void => {
    if (!failed) {
      failed = true
      retractClean?.()
    }
  }
  const shutdown: OCCdShutdownTrigger = (signal, onFailed, stoppedExitCode = 0, beforeStop) => {
    // Yielding a lost lock is not a crash; the successor owns the lock now.
    if (stoppedExitCode !== 0 && stoppedExitCode !== SINGLE_INSTANCE_ALREADY_RUNNING_EXIT_CODE) {
      markOCCdRunFailed()
    }
    if (stopping) {
      // Fatal faults must escalate an in-progress clean stop to failure.
      if (stoppedExitCode !== 0 && exitCode === 0) {
        exitCode = stoppedExitCode
        onFailed?.()
        markFailed()
      }
      return false
    }
    stopping = true
    markHostShuttingDown()
    void worktreeRemovalLifetime.close().catch(() => {})
    holdOCCdTerminalAdmissionUntilExit()
    exitCode = stoppedExitCode
    retractClean = onFailed
    const prepareBudgetMs = beforeStop
      ? Math.max(0, beforeStop.deadlineMs ?? OCCD_MANAGED_STOP_PREPARE_DEADLINE_MS)
      : 0
    const totalDeadlineMs = deadlineMs + prepareBudgetMs
    const prepareController = beforeStop ? new AbortController() : null
    let exited = false
    let stopDeadlineTimer: ReturnType<typeof setTimeout> | undefined
    const clearDeadlines = (): void => {
      clearTimeout(deadlineTimer)
      if (stopDeadlineTimer) {
        clearTimeout(stopDeadlineTimer)
      }
    }
    const finishExit = (code: number): void => {
      if (exited) {
        return
      }
      exited = true
      clearDeadlines()
      exit(code)
    }
    const expire = (exceededMs: number): void => {
      prepareController?.abort()
      console.error(`occd: shutdown after ${signal} exceeded ${exceededMs}ms — exiting`)
      markFailed()
      finishExit(1)
    }
    const deadlineTimer = setTimeout(() => expire(totalDeadlineMs), totalDeadlineMs)
    const run = async (): Promise<void> => {
      if (beforeStop && prepareController) {
        await runBoundedOCCdStopPrepare(
          beforeStop.run,
          prepareBudgetMs,
          `occd: managed stop preparation after ${signal} exceeded ${prepareBudgetMs}ms — continuing shutdown`,
          prepareController
        )
        if (exited) {
          return
        }
        // Enforce the shutdown budget from entry into stop() even when preparation finishes early.
        stopDeadlineTimer = setTimeout(() => expire(deadlineMs), deadlineMs)
      }
      await stop()
    }
    run()
      .then(() => {
        finishExit(exitCode)
      })
      .catch((error) => {
        console.error(`occd: shutdown after ${signal} failed:`, error)
        markFailed()
        finishExit(resolveOCCdExitCode(error))
      })
    return true
  }
  installedShutdown = shutdown
  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
  // Survive terminal hangups; INT/TERM request graceful shutdown.
  if (process.platform !== 'win32') {
    process.on('SIGHUP', () => {})
  }
  if (
    (bundledLauncherChannel || occdSupervisorOwnsLifetime()) &&
    typeof process.send === 'function'
  ) {
    process.once('disconnect', () => shutdown('launcher disconnect'))
    if (!process.connected) {
      shutdown('launcher disconnect')
    }
  }
  return shutdown
}

/** Starts the saved-chat writer from the profile's tab snapshot; `serving` releases maintenance. */
export async function startOCCdAgentSessionRecordStoreOpen(
  profileStore: Parameters<typeof collectLocalSavedStructuredAgentSessionIds>[0]
): Promise<{
  open: AgentSessionRecordStoreStartupOpen
  maintenanceAfter: Promise<void>
  serving: (runtime: Parameters<typeof agentSessionRecordStoreHostServing>[0]) => void
}> {
  const { startLocalAgentSessionRecordStoreOpen } =
    await import('../../runtime/agent-session/records/local-agent-session-record-store-startup-open')
  const { collectLocalSavedStructuredAgentSessionIds: collectIds } =
    await import('../../runtime/agent-session/lifecycle/saved-structured-agent-session-restoration')
  const serving = Promise.withResolvers<void>()
  return {
    open: startLocalAgentSessionRecordStoreOpen(collectIds(profileStore), serving.promise),
    maintenanceAfter: serving.promise,
    serving: (runtime) => {
      serving.resolve()
      agentSessionRecordStoreHostServing(runtime)
    }
  }
}

export async function stopOCCdStructuredAgentSessions(): Promise<void> {
  const { stopStructuredAgentSessionRuntime } =
    await import('../../runtime/agent-session/installation/structured-agent-session-runtime')
  await stopStructuredAgentSessionRuntime({ trigger: 'quit' })
}

export async function startOCCdWithLifecycle<T extends object>(
  start: (registerRuntimeCleanup: (cleanup: BackendServiceCleanup) => void) => Promise<T>,
  cleanupHost: (runtimeCleanupSucceeded: boolean) => Promise<void>,
  checkpoint: () => Promise<void> = async () => {}
): Promise<T & { stop(): Promise<void> }> {
  const runtime = new BackendServiceLifetime()
  const cleanup = createIdempotentOCCdCleanup(async () => {
    // Stamp quit before awaiting teardown so dying chat agents read as restart rather than crash.
    recordAgentSessionRuntimeEnd('quit')
    // Startup failures reach cleanup without shutdown admission while RPC may already be serving.
    markHostShuttingDown()
    void worktreeRemovalLifetime.close().catch(() => {})
    let checkpointError: unknown
    const checkpointing = Promise.resolve()
      .then(checkpoint)
      .catch((error: unknown) => {
        checkpointError = error
      })
    let runtimeCleanupSucceeded = false
    try {
      await runtime.stop()
      await checkpointing
      if (checkpointError) {
        throw checkpointError
      }
      runtimeCleanupSucceeded = true
    } finally {
      await checkpointing
      try {
        await closeEnvironmentStore()
      } finally {
        await cleanupHost(runtimeCleanupSucceeded)
      }
    }
  })
  try {
    const handle = await start((nextCleanup) => runtime.add(nextCleanup))
    return { ...handle, stop: cleanup }
  } catch (error) {
    try {
      await cleanup()
    } catch (cleanupError) {
      // Preserve the startup fault while recording cleanup failures.
      console.error('[occd] startup cleanup failed:', cleanupError)
    }
    throw error
  }
}

/** Keep profile admission/lock until all runtime writers stop. */
export async function startOCCdWithHost<T extends object>(
  userDataPath: string,
  start: (registerCleanup: (cleanup: BackendServiceCleanup) => void) => Promise<T>,
  runQuitHandlers: () => void | Promise<void>,
  checkpoint: () => Promise<void> = async () => {}
): Promise<T & { stop(): Promise<void>; instance: OCCdManagedStopInstance }> {
  const instanceLock = acquireOCCdInstanceLock(userDataPath, {
    // Yield the data root to the process that took its lock; supervisors stand by on this code.
    onExclusivityLost: () => {
      console.error('[occd] Stopping so only one runtime writes this data root.')
      installedShutdown?.(
        'instance lock lost',
        undefined,
        SINGLE_INSTANCE_ALREADY_RUNNING_EXIT_CODE
      )
    }
  })
  const previous = instanceLock.previousUnexpectedExit
  recordOCCdPreviousUnexpectedExit(previous)
  if (previous) {
    console.error(
      `[occd] the previous run (pid ${previous.pid}, ${previous.version}) exited without stopping cleanly`
    )
  }
  const { pid, startedAtMs, nonce } = instanceLock.record
  const instance = { pid, startedAtMs, nonce, lockPath: instanceLock.path }
  let admission: ReturnType<typeof acquireProfileStateRuntimeAdmission> | undefined
  let browserProvider: ReturnType<typeof startOCCdBrowserProvider> | undefined
  return startOCCdWithLifecycle(
    async (registerCleanup) => {
      admission = await admitOCCdToProfile(() => acquireProfileStateRuntimeAdmission(userDataPath))
      // Browser authorization UI must not block RPC readiness.
      browserProvider = startOCCdBrowserProvider({ userDataPath })
      // Only managed hosts have opted-in desktop bridges; user-started hosts route to paired page hosts.
      setDesktopBrowserBridgeHostEnabled(Boolean(process.env[OCCD_MANAGED_ACTIVATION_ROOT_ENV]))
      return { ...(await start(registerCleanup)), instance }
    },
    async (runtimeCleanupSucceeded) => {
      // Failed cleanup retains both ownership fences until process exit.
      const host = new BackendServiceLifetime(() => {
        // An uncommitted candidate leaves its lock behind: still naming it, the lock proves no later owner.
        if (runtimeCleanupSucceeded && !occdRunFailed() && !occdCandidateUncommitted()) {
          instanceLock.release()
        }
      })
      host.add(({ failed }) => {
        if (runtimeCleanupSucceeded && !failed) {
          admission?.release()
        }
      })
      host.add(() => runQuitHandlers())
      host.add(() => setRuntimeBrowserCommandsFactory(null))
      host.add(() => setDesktopBrowserBridgeHostEnabled(false))
      host.add(() => browserProvider?.stop())
      await host.stop()
    },
    checkpoint
  )
}

export async function flushOCCdProfileStoreForShutdown(
  store: { flushFinalOrThrowAsync(): Promise<void>; freezeWritesAsync(): Promise<void> },
  paneGrids?: { flushPaneGrids(): Promise<void> | null } | null
): Promise<void> {
  // A pane's grid still inside its write burst joins the final save.
  const flushing = paneGrids?.flushPaneGrids()
  if (flushing) {
    await flushing
  }
  try {
    await store.flushFinalOrThrowAsync()
  } finally {
    await store.freezeWritesAsync()
  }
}

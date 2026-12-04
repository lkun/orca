import type { BackendCoreHost } from './core-runtime'
import { dropUnhostedClientBrowserTabs } from '../runtime/browser/client-pages/client-hosted-browser-tab-records'
import type { OCCdHandle } from '../occd/serve-startup/occd-start-contract'
import type { BackendCoreProfileShutdown } from './core-profile-shutdown'
import { prepareBackendDaemon } from './core-daemon-startup'
import { prepareWorktreeRemovalsForStore } from '../workspaces/removal/worktree-removal-records-load'
import { worktreeRemovalLifetime } from '../workspaces/removal/worktree-removal-lifetime'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import {
  describeOCCdBindExposure,
  resolveOCCdBindHost
} from '../../shared/remote-runtime/occd-lifecycle/occd-bind-address'
import {
  startOCCdAgentSessionRecordStoreOpen,
  stopOCCdStructuredAgentSessions
} from '../occd/host-lifecycle/occd-lifecycle'
import type { BackendServiceCleanup } from './service-composition'
import { bindOCCdStopTerminalAdmission } from '../occd/host-lifecycle/managed-stop/occd-stop-terminal-admission'
import { beginOCCdIdleExit } from '../occd/host-lifecycle/idle-exit/occd-managed-idle-exit-host'
import {
  occdSchedulersKeepHostBusy,
  startOCCdSchedulers
} from '../occd/host-runtime/occd-schedulers'
import {
  changedAiVaultSearchSettings,
  type AiVaultSearchSettings
} from '../../shared/ai-vault/search/ai-vault-search-settings'
import { adoptWslHostLoginEnvironmentLogged } from '../occd/host-runtime/occd-wsl-host-login-environment'
import { createOCCdStartupTiming } from '../occd/diagnostics/occd-startup-timing'
import { restoreOCCdTerminalAuthority } from '../occd/host-runtime/occd-restored-terminal-authority'
import { installOCCdFeatureReadiness } from '../runtime/rpc/startup/occd-readiness'
import { isAgentStatusHooksEnabled } from '../../shared/agent-hook-listener/configuration/agent-status-hooks-setting'
import {
  commitOCCdCandidateWithHealth,
  occdCandidateUncommitted
} from '../occd/host-lifecycle/occd-supervisor-channel'
import { installOCCdConnectorHost } from '../occd/occd-occ-account'
import {
  attachOCCdRuntimeServices,
  publishOCCdRuntimeGraph,
  registerOCCdRuntimeShutdownSteps,
  repairOCCdDuplicatePtyPanes,
  startOCCdHostSearchAndModels,
  startOCCdManagedRuntimeReleases
} from '../occd/host-runtime/occd-runtime-attachments'

export async function activateBackendRuntime(
  host: BackendCoreHost,
  registerCleanup: (cleanup: BackendServiceCleanup) => void,
  profileShutdown: BackendCoreProfileShutdown,
  setObservabilityCleanup: (close: () => Promise<void>) => void
): Promise<Pick<OCCdHandle, 'readiness'>> {
  const { options } = host
  const { time: timed, report: reportStartupTiming } = createOCCdStartupTiming()
  // Overlap login-shell probing with imports and store startup.
  const loginEnvironment = adoptWslHostLoginEnvironmentLogged()
  const { ready: daemonStartup } = await prepareBackendDaemon(
    loginEnvironment,
    timed,
    registerCleanup
  )
  const { OCCRuntimeService } = await import('../runtime/occ-runtime')
  const { createOCCdRuntimeRpcServer } = await import('../occd/host-runtime/occd-runtime-rpc')
  const { registerHeadlessPtyRuntime } = await import('../ipc/pty/register-headless-runtime')
  const { getLocalPtyProvider } = await import('../ipc/pty/provider/registry')
  const { installOCCdObservability } = await import('../occd/diagnostics/occd-observability')
  setObservabilityCleanup(installOCCdObservability())
  const { ServeReadinessPublisher } = await import('../server/serve-readiness')
  const { servePublishMode } = await import('../server/serve-pairing-readiness')
  const { buildOCCdServeReadiness } = await import('../occd/serve-startup/occd-serve-readiness')
  const { createOCCdProfileStateStartup } =
    await import('../occd/profile-state/occd-profile-state-startup')
  const { daemonOwnsFreshPersistentPtys } =
    await import('../daemon/providers/lifecycle/daemon-provider-state')
  const { resolveDaemonSessionScrollbackRows } =
    await import('../daemon/sessions/daemon-session-scrollback-window')
  const { collectOCCdHealth } = await import('../occd/diagnostics/occd-health')
  const { agentHookServer } = await import('../agent-hooks/server/agent-hook-server')
  await import('../agent-hooks/installation/managed-agent-hook-controls')
  const { agentHookRuntimeDeps } = await import('../agent-hooks/runtime/agent-hook-runtime-deps')
  const { installHookStatusSessionTabsRepublish } =
    await import('../agent-hooks/runtime/hook-status-session-tabs-republish')
  const { startOCCdAgentHookServer, startOCCdManagedAgentHooks, stopOCCdAgentListeners } =
    await import('../occd/host-runtime/occd-managed-agent-hooks')
  const { AgentStatusObservedPaneIdentities, AgentStatusObservedPaneIdentityCapture } =
    await import('../runtime/terminal/identity/agent-status-observed-pane-identity')

  const { disposeWatcherProcessAndWait } =
    await import('../ipc/filesystem/watcher-process/parcel-watcher-process')

  let uninstallHookStatusRepublish = (): void => {}
  let uninstallObservedStatusIdentity = (): void => {}
  // Cleanups run in reverse: RPC, then recovery and watchers, then the final flush; the daemon
  // disconnect, registered above, runs last.
  // Registered first so it runs after every consumer of the orchestration database has stopped: a reclaim
  // commit while one still reads would rebuild its history caches on this thread.
  let returnFreePagesAtStop: (() => Promise<void>) | undefined
  registerCleanup(({ failed }) => (failed ? undefined : returnFreePagesAtStop?.()))
  registerCleanup(() => stopOCCdAgentListeners(agentHookServer))
  registerCleanup(() => uninstallHookStatusRepublish())
  registerCleanup(() => uninstallObservedStatusIdentity())
  registerCleanup(profileShutdown.finalize)
  registerCleanup(stopOCCdStructuredAgentSessions)
  registerCleanup(() => disposeWatcherProcessAndWait())
  const { startOCCdDesktopPushService } = await import('../occd/host-runtime/occd-desktop-push')

  const runtimeUserDataPath = getAppEnvironment().getPath('userData')
  const { startEventLoopDelayProbe } = await import('../diagnostics/event-loop-delay-probe')
  startEventLoopDelayProbe('occd', runtimeUserDataPath)
  await timed('cli-launcher', () => host.prepareCliLauncher()).catch((error: unknown) => {
    console.warn('[occd] Could not prepare the profile CLI launcher', error)
  })
  const idleExitStartup = beginOCCdIdleExit(runtimeUserDataPath)
  const { applyOCCdSessionScannerIdleTimeout } =
    await import('../occd/host-runtime/occd-session-scanner-idle')
  await applyOCCdSessionScannerIdleTimeout()
  // Initialize sealing before Store load unseals protected settings.
  await timed('secret-store', () => host.prepareSecrets(runtimeUserDataPath))
  const { store: profileStore, authority: profileStateAuthority } = await timed('profile', () =>
    createOCCdProfileStateStartup(runtimeUserDataPath)
  )
  profileShutdown.store = profileStore
  const { installOCCdUsageService } = await import('../occd/host-runtime/occd-usage-service')
  const usageClients = installOCCdUsageService(profileStore, runtimeUserDataPath, registerCleanup)
  registerCleanup(() => worktreeRemovalLifetime.close())
  await timed('worktree-removals', () => prepareWorktreeRemovalsForStore(profileStore))
  const observedPaneIdentities = new AgentStatusObservedPaneIdentities()
  const observedStatusCapture = new AgentStatusObservedPaneIdentityCapture(observedPaneIdentities)
  uninstallObservedStatusIdentity = agentHookServer.subscribeEnrichedStatus((enriched) =>
    observedStatusCapture.observe(enriched)
  )
  // Subscribe before hooks start so early turns are counted.
  const { startOCCdStats } = await import('../occd/host-runtime/occd-stats')
  const stats = startOCCdStats(runtimeUserDataPath, agentHookServer, registerCleanup)
  await startOCCdAgentHookServer(agentHookServer, {
    env: 'production',
    userDataPath: runtimeUserDataPath,
    statusHooksEnabled: isAgentStatusHooksEnabled(profileStore.getSettings()),
    // A candidate that is rejected is restored from a snapshot, so it must accept no agent's work until it commits.
    holdIngress: occdCandidateUncommitted()
  })

  // Reconcile, daemon and runtime all consume this environment.
  await timed('login-env-wait', () => loginEnvironment)
  const managedAgentHooks = startOCCdManagedAgentHooks(
    profileStore,
    (enabled) => agentHookServer.setStatusHooksEnabled(enabled),
    registerCleanup
  )

  // Boots the chat writer during the daemon wait, after login env; restoration consumes this attempt.
  const { installLegacyJournalRetirementRelay } =
    await import('../native-chat/agent-session-journal/journal-legacy-retirement-relay')
  registerCleanup(installLegacyJournalRetirementRelay())
  const chatJournal = await startOCCdAgentSessionRecordStoreOpen(profileStore)

  // Install the daemon provider before PTY handlers can route their first call.
  await daemonStartup

  // Runtime constructor callbacks use this index only after it is installed.
  let sessionSearch: { apply(settings: AiVaultSearchSettings): void; dispose(): void } | null = null
  const { occdCodexAccountHomes } =
    await import('../occd/account-launch/occd-codex-account-homes')
  const codexAccountHomes = occdCodexAccountHomes(
    () => profileStore.getSettings(),
    registerCleanup
  )

  // Gates open where each phase finishes today; RPC starts after all of them.
  const featureReadiness = installOCCdFeatureReadiness()
  const { createOCCdAccountServices } =
    await import('../occd/account-launch/occd-account-services')
  const accountLaunch = createOCCdAccountServices({
    store: profileStore,
    setClaudeStatusLineListener: (listener) =>
      agentHookServer.setClaudeStatusLineListener(listener),
    registerCleanup,
    clientCodexHomes: codexAccountHomes
  })
  const { loadAgentSessionClaimSigner } =
    await import('../runtime/agent-session/ownership/agent-session-claim-identity')
  const { createOCCdPairedEnvironmentOptions } =
    await import('../occd/host-runtime/occd-paired-environment-options')
  const pairedEnvironments = createOCCdPairedEnvironmentOptions()
  const runtime = new OCCRuntimeService(profileStore, stats, {
    legacyStructuredSessionTabIds: chatJournal.open.legacySessionTabIds,
    // Persistent signatures let restarted runtimes adopt PTYs owned before restart.
    agentSessionClaimSigner: loadAgentSessionClaimSigner(runtimeUserDataPath, runtimeUserDataPath),
    getAdditionalAiVaultCodexHomePaths: () => [
      ...codexAccountHomes.listSessionHomes(),
      ...(accountLaunch?.listCodexSessionHomes() ?? [])
    ],
    // WSL must retain desktop-pushed CODEX_HOME instead of host-selected resolvers.
    ...accountLaunch?.runtimeDeps,
    ...agentHookRuntimeDeps(agentHookServer, observedPaneIdentities, () =>
      profileStore.getSettings()
    ),
    // Resolve lazily because daemon swaps replace the provider after construction.
    getLocalProvider: () => getLocalPtyProvider(),
    ...pairedEnvironments.runtimeOptions,
    // Read current daemon ownership; failed/degraded launch cannot claim fresh PTY persistence.
    canRecoverPersistentLocalPtys: () => daemonOwnsFreshPersistentPtys(),
    // Node hosts cannot promote into desktop windows; override the constructor’s openable default.
    getDesktopWindowStatus: () => 'blocked',
    // No renderer reveals from this model; it keeps the daemon's live window, which deeper snapshot reads ask first.
    headlessTerminalScrollbackRows: resolveDaemonSessionScrollbackRows(),
    // Unchanged settings would reconstruct a healthy search index; deduplicate before apply.
    applySessionSearchSettings: (before, after) => {
      const next = changedAiVaultSearchSettings(before, after)
      if (next) {
        sessionSearch?.apply(next)
      }
    }
  })
  bindOCCdStopTerminalAdmission(runtime.terminalUpdateAdmission)
  profileShutdown.paneGrids = runtime
  profileShutdown.paintLedger = runtime
  runtime.beginStructuredAgentSessionStartupOpen(chatJournal.maintenanceAfter, chatJournal.open)
  const relay = await attachOCCdRuntimeServices({
    runtime,
    store: profileStore,
    registerCleanup,
    attachAccounts: () => accountLaunch?.attachToRuntime(runtime)
  })
  // Restore prior desktop-pushed account selection before automations or CLI launches.
  const { restoreOCCdHostAccountLaunchEnv } =
    await import('../occd/account-launch/occd-host-account-launch-env-store')
  restoreOCCdHostAccountLaunchEnv(runtime, runtimeUserDataPath)
  featureReadiness.open('accounts')
  sessionSearch = await startOCCdHostSearchAndModels(profileStore, runtimeUserDataPath)
  featureReadiness.open('sessionSearch')
  await repairOCCdDuplicatePtyPanes(profileStore, runtime)

  // Status changes must republish session.tabs to paired clients.
  uninstallHookStatusRepublish = installHookStatusSessionTabsRepublish(
    agentHookServer,
    () => runtime
  )
  registerCleanup(runtime.attachAgentStatusStore(agentHookServer))

  // Headless registration threads Store into persistence; account homes prefer client then host selection.
  // WSL has no host selection and keeps the desktop-prepared environment.
  await registerHeadlessPtyRuntime(
    runtime,
    async (target, launchEnv, context) =>
      (await codexAccountHomes.selectLaunchHome(target, launchEnv, context)) ??
      (accountLaunch ? accountLaunch.prepareCodexHome(target, launchEnv, context) : null),
    () => profileStore.getSettings(),
    accountLaunch?.prepareClaudeAuth,
    profileStore,
    accountLaunch?.prepareCodexSessionResume
  )

  // Recover browser/orchestration authority before clients attach to the runtime graph.
  runtime.rehydrateClientHostedBrowserPages()
  dropUnhostedClientBrowserTabs(runtime)

  await restoreOCCdTerminalAuthority(runtime, timed, featureReadiness)
  runtime.agentTransitions.seedRestoredRows()
  void runtime.sidebarFacts?.reconcileSortStampTiers(getLocalPtyProvider())

  registerOCCdRuntimeShutdownSteps(runtime, registerCleanup)
  returnFreePagesAtStop = async () => {
    const { maintainOrchestrationDbAtQuit } =
      await import('../runtime/orchestration/db/maintenance/orchestration-db-incremental-conversion')
    await maintainOrchestrationDbAtQuit(runtime, { convert: false })
  }

  // Recovery establishes terminal/dispatch identities before fencing observations.
  observedStatusCapture.attach(runtime)
  agentHookServer.setCliWriterExecutionMatcher(observedPaneIdentities, runtime)
  agentHookServer.setClaudePermissionHolds(runtime.terminalWorkerApprovals)
  await publishOCCdRuntimeGraph(runtime)

  const connector = await installOCCdConnectorHost(runtime, profileStore, registerCleanup)

  const bindHost = resolveOCCdBindHost(options.bind)
  const rpc = createOCCdRuntimeRpcServer(
    runtime,
    runtimeUserDataPath,
    options,
    bindHost,
    managedAgentHooks.onRemoteRuntimeClientReady
  )
  pairedEnvironments.bindRpc(rpc)
  runtime.setAgentSenderPeerKey(() => rpc.getE2EEPublicKey())
  // Stop RPC before cleanup can tear down writers and runtime state.
  registerCleanup(() => rpc.stop())
  await timed('rpc', () => rpc.start())
  // Nothing below may reach a client until a candidate's supervisor has durably committed it.
  const collectHealth = await commitOCCdCandidateWithHealth(
    () =>
      collectOCCdHealth(
        getAppEnvironment().getVersion(),
        profileStateAuthority,
        idleExitStartup.previousIdleStop
      ),
    () => ({
      pid: process.pid,
      runtimeId: runtime.getRuntimeId(),
      boundEndpoint: rpc.getWebSocketEndpoint()
    })
  )
  rpc.openCommittedAdmission()
  await agentHookServer.openHeldIngress()
  worktreeRemovalLifetime.resume(() => runtime.finishInterruptedWorktreeRemovals())
  void import('../workspaces/removal/worktree-trash')
    .then(async ({ collectWorktreeTrashSweepRoots, sweepStaleWorktreeTrash }) =>
      sweepStaleWorktreeTrash(
        await collectWorktreeTrashSweepRoots(profileStore.getRepos(), profileStore.getSettings(), {
          signal: worktreeRemovalLifetime.signal
        }),
        { signal: worktreeRemovalLifetime.signal }
      )
    )
    .catch((error) => {
      console.warn('[worktrees] Failed to sweep leftover worktree directories:', error)
    })
  startOCCdSchedulers(runtime, profileStore, usageClients, registerCleanup)
  connector.connect()
  relay.start(rpc)
  startOCCdDesktopPushService(runtime, rpc)
  console.error(`[occd] ${describeOCCdBindExposure(bindHost)}`)

  const readiness = await buildOCCdServeReadiness({
    options,
    runtimeId: runtime.getRuntimeId(),
    rpc,
    collectHealth
  })

  await new ServeReadinessPublisher().publish(readiness, servePublishMode(options))
  // Background chat-journal maintenance, CI-line watches and runtime release reclaim start once this host is serving.
  chatJournal.serving(runtime)
  await startOCCdManagedRuntimeReleases(runtime)
  reportStartupTiming()
  managedAgentHooks.readinessPublished()

  await idleExitStartup.start({
    rpc,
    agentStates: () => agentHookServer.getStatusSnapshot(),
    hasStagedMigration: () => profileStore.hasStagedOCCdMigrationCatalog(),
    automationsBusy: () => occdSchedulersKeepHostBusy(runtime, profileStore),
    emulatorsBusy: async () =>
      (await runtime.getEmulatorBridge()?.hasLiveManagedSessions()) ?? false,
    registerCleanup
  })
  return { readiness }
}

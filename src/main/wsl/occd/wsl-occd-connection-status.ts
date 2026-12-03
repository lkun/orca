import type { OCCdTerminalCensus } from '../../../shared/remote-runtime/occd-lifecycle/occd-terminal-census'
import type {
  WslHostAddStage,
  WslHostUpdateIntent,
  WslHostDeferredUpdate,
  WslHostPastUncountedTerminals
} from '../../../shared/remote-runtime/wsl-hosts/wsl-host-types'
import type { WslHostCopyParams } from '../../../shared/remote-runtime/wsl-hosts/wsl-host-failure-copy'
import type { WslLivenessUnverifiableReason } from './wsl-occd-liveness-verdict'
import type { InstallLockWait } from '../../managed-server/install/remote-install-lock'

/** C7 publishes terminal verdicts proven by the distro; null leaves ownership to occd, whose reconnect census reports surviving daemon sessions. */
export type WslOCCdConnectionStatus =
  | {
      state: 'connecting'
      /** Another install holds this server version's install lock. */
      installLockWait?: InstallLockWait
      /** The step a connect publishing "Connecting" is on (no prior status, no bridge yet); main
       *  forwards it as add progress only for a distro that is not a host yet. */
      addStage?: WslHostAddStage
    }
  | { state: 'ready'; census: OCCdTerminalCensus | null }
  | {
      state: 'reconnecting'
      reason: 'occd-exited' | 'distro-restarted' | 'distro-stopped' | 'census'
      attempt: number
      /** Until the next try; null while one runs. */
      retryInMs: number | null
      terminals: 'exited' | 'unverifiable'
    }
  | {
      state: 'distro-stopped'
      terminals: 'exited'
      /** False: nothing user-visible needs it, so it is not booted; it reconnects once running. */
      recovering: boolean
    }
  | {
      state: 'unverifiable'
      reason: WslLivenessUnverifiableReason
      terminals: 'unverifiable'
    }
  /** occd stopped (crash or managed idle exit) with nothing user-visible on it; not relaunched. */
  | { state: 'idle'; terminals: 'unverifiable' }
  | {
      state: 'failed'
      reason: string
      /** `reason`'s WSL_HOST_STATUS_DETAIL_COPY code; absent for verbatim connect errors. */
      reasonCode?: string
      reasonParams?: WslHostCopyParams
      terminals: 'exited' | 'unverifiable'
      /** A connect the host deferred: what Update or Force would retry, since nothing serves. */
      deferredUpdate?: WslHostDeferredUpdate
    }
  | { state: 'closed' }

export function wslConnectingStatus(
  wait: InstallLockWait | null,
  addStage?: WslHostAddStage
): WslOCCdConnectionStatus {
  return {
    state: 'connecting',
    ...(wait ? { installLockWait: wait } : {}),
    ...(addStage ? { addStage } : {})
  }
}

/** An Add's lock waits and steps, each published with the other's latest; a null wait (lock taken) clears it. */
export function wslAddProgressReporter(publish: (status: WslOCCdConnectionStatus) => void): {
  onInstallLockWait: (wait: InstallLockWait | null) => void
  onStage: (stage: WslHostAddStage) => void
} {
  let wait: InstallLockWait | null = null
  let stage: WslHostAddStage | undefined
  return {
    onInstallLockWait: (next) => {
      wait = next
      publish(wslConnectingStatus(wait, stage))
    },
    onStage: (next) => {
      stage = next
      publish(wslConnectingStatus(wait, stage))
    }
  }
}

/** What a user-initiated connect asks of the host's update. */
export type WslOCCdConnectIntent = {
  intent?: WslHostUpdateIntent
  /** Update anyway over an uncounted census, pinned to the build the user confirmed. */
  pastUncountedTerminals?: WslHostPastUncountedTerminals
  /** E9: only reconnect a distro confirmed running; a runtime call must never boot one. */
  noBoot?: boolean
  /** How a no-boot connect confirms the distro runs (set by the connector). */
  requireRunning?: (distro: string) => Promise<boolean>
  /** Ends the connect's deploy and its wsl.exe calls (a migration trial's cap). */
  signal?: AbortSignal
}

/** Retain failed-connect deferrals so Update/Force remains available when nothing serves. */
export function wslConnectFailedStatus(
  reason: string,
  deferral: WslHostDeferredUpdate | null
): WslOCCdConnectionStatus {
  if (!deferral) {
    return { state: 'failed', reason, terminals: 'unverifiable' }
  }
  const { candidateVersion, code, reason: why, forceable } = deferral
  const deferredUpdate = { candidateVersion, code, reason: why, forceable }
  return { state: 'failed', reason, terminals: 'unverifiable', deferredUpdate }
}

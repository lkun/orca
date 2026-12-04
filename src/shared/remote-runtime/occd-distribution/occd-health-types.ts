import type { PtyProcessCeilingState } from '../../terminal/pty/native-process/pty-process-ceiling-state'
import type { OCCdIdleStopRecord } from '../occd-lifecycle/occd-idle-exit'
import type { OCCD_STOP_REQUESTS_CAPABILITY } from '../occd-lifecycle/occd-stop-request'
import type { OCCdUnexpectedExit } from '../occd-lifecycle/occd-unexpected-exit'

export type PairingOfferUnavailableReason =
  | 'websocket_unavailable'
  | 'device_registry_unavailable'
  | 'revoked'
  | 'e2ee_key_unavailable'
  | 'invalid_advertised_endpoint'
  | 'relay_mint_failed'
  | 'network_exposure_failed'

export type OCCdDaemonHealthVerdict =
  | 'healthy'
  | 'unreachable'
  | 'rejected'
  | 'pty-spawn-unhealthy'

export type OCCdProfileStateAuthoritySelection = {
  backend: 'sqlite'
  classification: 'json-only' | 'sqlite-only' | 'both' | 'neither'
  authority_mode: 'sqlite-established'
  runtime: 'occd'
  migrated: boolean
}

export type TerminalDaemonHealth = {
  /** Live requires a reply; silence cannot establish absence. */
  state: 'live' | 'degraded' | 'absent'
  /** New PTYs survive restart only while daemon-owned. */
  ownsFreshSessions: boolean
  pid: number | null
  /** Live daemon build may predate occd after an update. */
  buildVersion: string | null
  entryPath: string | null
  protocolVersion: number | null
  /** Null means unscoped; combined-unit systemctl restart may reap that daemon. */
  cgroupUnit: string | null
  /** Older daemons omit process ceilings; newer reports include on/off and a reason. */
  processCeiling?: PtyProcessCeilingState | null
  selfTest: {
    ok: boolean
    coverage: 'pty-spawn' | 'handshake'
    verdict: OCCdDaemonHealthVerdict | 'no-daemon'
    durationMs: number
  }
}

export type OCCdHealth = {
  /** Launcher hash understood by older clients; split launchers embed the server digest. */
  buildHash: string
  buildVersion: string
  nodeVersion: string
  nodeAbi: string
  platform: NodeJS.Platform
  arch: string
  pid: number
  terminalDaemon: TerminalDaemonHealth
  profileStateAuthority?: OCCdProfileStateAuthoritySelection
  /** Absent on old builds that still require SIGTERM stopping. */
  stopRequests?: typeof OCCD_STOP_REQUESTS_CAPABILITY
  fencedManagedStop?: true
  /** Managed launches only; older/user-started builds omit prior idle-stop outcomes. */
  previousIdleStop?: OCCdIdleStopRecord | null
  /** Older builds omit it; null means the previous run stopped cleanly or its boot is unknown. */
  previousUnexpectedExit?: OCCdUnexpectedExit | null
}

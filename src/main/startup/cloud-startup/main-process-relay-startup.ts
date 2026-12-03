import { app, powerMonitor } from 'electron'
import { getProfileUserDataPath } from '../../occ-profiles/profile-storage-paths'
import type { OCCRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import { installRelayHost } from '../../runtime/mobile-cloud-relay/relay-host-install'
import { publishDesktopRelayStatus } from './main-process-relay-status'
import { mainProcessState as state } from '../main-process-state'

/**
 * The desktop's or Electron `occ serve`'s relay, as this process's own OCC account, so phones
 * reach it without a direct path. Register before proxy readiness; the install waits for it.
 */
export function startMainProcessRelayService(runtimeRpc: OCCRuntimeRpcServer): void {
  state.core.relayHost = installRelayHost({
    runtimeRpc,
    userDataPath: getProfileUserDataPath(),
    appVersion: app.getVersion(),
    whenNetworkReady: state.initialProxyApplicationReady,
    isFenced: () => state.isQuitting,
    onStatus: publishDesktopRelayStatus
  })
  powerMonitor.on('resume', () => state.core.relayHost?.ensureLive())
}

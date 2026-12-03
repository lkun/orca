import { OCCRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import type { OCCRuntimeService } from '../../runtime/occ-runtime'
import type { OCCdOptions } from '../serve-startup/occd-start-contract'
import { occdCandidateUncommitted } from '../host-lifecycle/occd-supervisor-channel'
import { resolveOCCdWebClientRoot } from '../serve-startup/occd-command-arguments'
import {
  clearDesktopRuntimeFallbackPort,
  occdWsPortOptions
} from '../serve-startup/occd-ws-port-policy'

export function createOCCdRuntimeRpcServer(
  runtime: OCCRuntimeService,
  userDataPath: string,
  options: OCCdOptions,
  bindHost: string,
  onRemoteRuntimeClientReady?: () => void
): OCCRuntimeRpcServer {
  clearDesktopRuntimeFallbackPort(userDataPath)
  return new OCCRuntimeRpcServer({
    runtime,
    userDataPath,
    enableWebSocket: true,
    fenceUntilCommitted: occdCandidateUncommitted(),
    // Pin operator exposure across restarts; pairing must not silently widen a loopback bind.
    pinnedBindHost: bindHost,
    onRemoteRuntimeClientReady: onRemoteRuntimeClientReady && {
      notify: onRemoteRuntimeClientReady,
      includeForwardedPairings: Boolean(options.pairingAddress)
    },
    serveNetworkSources: {
      allowPublic: options.allowPublic === true,
      refusePublic: options.refusePublic === true,
      pairingAddress: options.pairingAddress ?? null
    },
    webClientRoot: resolveOCCdWebClientRoot(options.webClientRoot),
    ...occdWsPortOptions(options.port)
  })
}

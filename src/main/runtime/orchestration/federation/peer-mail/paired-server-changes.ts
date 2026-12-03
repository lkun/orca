// What a paired server's removal or re-pair ends here: the Run work it held, and the questions this
// OCC's agents asked agents there.
import type { OCCRuntimeService } from '../../../occ-runtime'
import type { OrchestrationDb } from '../../db/orchestration-db'
import type { OrchestrationWorkerServer } from '../environment-transport'
import {
  closeRemoteRunLinksOfChangedPairing,
  closeRemoteRunLinksOfRemovedServer,
  remoteServerPin
} from '../../db/remote-owned/remote-run-links'
import { tellUnpairedPeerQuestions } from './peer-questions-out'
import { retirePairedServerRoute } from '../paired-server-asks/paired-server-ask-removal'

/** Its Runs' Tasks here fail with why, the askers still waiting on it are told, and its agents'
 *  cards and allowances here go. */
export function settleRemovedPairedServer(
  runtime: OCCRuntimeService,
  db: OrchestrationDb,
  environmentId: string,
  serverName: string
): void {
  const reason = `${serverName} was removed from this OCC's paired servers.`
  closeRemoteRunLinksOfRemovedServer(db, environmentId, reason, (handle, type) =>
    runtime.notifyMessageArrived(handle, type)
  )
  tellUnpairedPeerQuestions(runtime, db, { environmentId, serverName, reason })
  retirePairedServerRoute(runtime, environmentId)
}

/** Work and questions sent under an older pairing are lost with it. */
export function settleRepairedServer(
  runtime: OCCRuntimeService,
  db: OrchestrationDb,
  server: OrchestrationWorkerServer
): void {
  closeRemoteRunLinksOfChangedPairing(db, remoteServerPin(server), server.name, (handle, type) =>
    runtime.notifyMessageArrived(handle, type)
  )
  tellUnpairedPeerQuestions(runtime, db, { environmentId: server.environmentId, server })
}

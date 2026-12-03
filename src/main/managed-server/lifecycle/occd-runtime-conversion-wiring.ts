import { encodePairingOffer } from '../../../shared/remote-runtime/pairing/pairing'
import {
  getPreferredPairingOffer,
  type KnownRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { disconnectRegisteredSshTarget } from '../../ipc/ssh/ssh-session-teardown'
import type { OCCdMigrationDestinationCatalog } from '../migration/cutover/occd-migration-cutover-coordinator'
import {
  abortRemoteOCCdMigrationCatalog,
  commitRemoteOCCdMigrationCatalog,
  readRemoteOCCdMigrationCatalogState,
  stageRemoteOCCdMigrationCatalog
} from '../migration/catalog/occd-migration-catalog-client'
import {
  listRemoteOCCdRepositories,
  type OCCdServerRepository
} from '../migration/linking/occd-server-repositories'
import {
  stageRemoteOCCdMigrationBlobChunk,
  stageRemoteOCCdMigrationSnapshotChunk
} from '../migration/transfers/occd-migration-chunk-client'
import { readRemoteOCCdMigrationCapabilities } from '../migration/catalog/occd-migration-capabilities-client'
import { abortRemoteOCCdMigrationCatalogByReference } from '../migration/catalog/occd-migration-catalog-reference-client'
import {
  enableRemoteOCCdAutomation,
  type EnableServerAutomation
} from '../../persistence/migrating-occd-catalog/retained-source/occd-migration-moved-automations'
import { censusHostRelayTerminalsFor } from '../../ssh/legacy-relay/endpoints/ssh-host-relay-census-for-target'
import { isBridgeableLease } from '../../ssh/legacy-relay/bridge/legacy-relay-bridge-leases'
import type { OCCdManagedConversionArgs } from './occd-runtime-conversion'

import {
  listRemoteOCCdFolderCatalog,
  type OCCdServerFolderCatalog
} from '../migration/linking/occd-server-folder-workspaces'

export function occdMigrationDestinationFor(
  environment: KnownRuntimeEnvironment
): OCCdMigrationDestinationCatalog {
  const pairingCode = encodePairingOffer(getPreferredPairingOffer(environment))
  const options = environment.runtimeId ? { expectedRuntimeId: environment.runtimeId } : {}
  return {
    readState: (manifest) => readRemoteOCCdMigrationCatalogState(pairingCode, manifest, options),
    stage: (manifest) => stageRemoteOCCdMigrationCatalog(pairingCode, manifest, options),
    commit: (manifest) => commitRemoteOCCdMigrationCatalog(pairingCode, manifest, options),
    abort: (manifest) => abortRemoteOCCdMigrationCatalog(pairingCode, manifest, options),
    abortByReference: (manifest) =>
      abortRemoteOCCdMigrationCatalogByReference(pairingCode, manifest, options),
    stageChunk: (request) => stageRemoteOCCdMigrationSnapshotChunk(pairingCode, request, options),
    readCapabilities: () => readRemoteOCCdMigrationCapabilities(pairingCode, options),
    stageBlobChunk: (request) => stageRemoteOCCdMigrationBlobChunk(pairingCode, request, options)
  }
}

export function occdServerRepositoriesFor(
  environment: KnownRuntimeEnvironment
): Promise<OCCdServerRepository[]> {
  const pairingCode = encodePairingOffer(getPreferredPairingOffer(environment))
  return listRemoteOCCdRepositories(
    pairingCode,
    environment.runtimeId ? { expectedRuntimeId: environment.runtimeId } : {}
  )
}

export function occdServerFolderCatalogFor(
  environment: KnownRuntimeEnvironment
): Promise<OCCdServerFolderCatalog> {
  const pairingCode = encodePairingOffer(getPreferredPairingOffer(environment))
  return listRemoteOCCdFolderCatalog(
    pairingCode,
    environment.runtimeId ? { expectedRuntimeId: environment.runtimeId } : {}
  )
}

export function occdServerAutomationEnablerFor(
  environment: KnownRuntimeEnvironment
): EnableServerAutomation {
  const pairingCode = encodePairingOffer(getPreferredPairingOffer(environment))
  const options = environment.runtimeId ? { expectedRuntimeId: environment.runtimeId } : {}
  return (automation) => enableRemoteOCCdAutomation(pairingCode, automation, options)
}

export function conversionCollaborators(): Pick<
  OCCdManagedConversionArgs,
  | 'destinationFor'
  | 'serverRepositoriesFor'
  | 'serverFolderCatalogFor'
  | 'serverAutomationEnablerFor'
  | 'censusHost'
  | 'isBridgedPaneLease'
  | 'releaseDirectSession'
> {
  return {
    destinationFor: occdMigrationDestinationFor,
    serverRepositoriesFor: occdServerRepositoriesFor,
    serverFolderCatalogFor: occdServerFolderCatalogFor,
    serverAutomationEnablerFor: occdServerAutomationEnablerFor,
    censusHost: (target) => censusHostRelayTerminalsFor(target)(),
    isBridgedPaneLease: isBridgeableLease,
    releaseDirectSession: disconnectRegisteredSshTarget
  }
}

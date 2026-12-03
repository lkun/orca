import { parseOCCdMigrationSnapshotChunkResult } from '../../../../shared/occd-migration/occd-migration-scrollback'
import type {
  OCCdMigrationSnapshotChunkRequest,
  OCCdMigrationSnapshotChunkResult
} from '../../../../shared/occd-migration/occd-migration-scrollback'

import {
  findUnsupportedMigrationBlobKind,
  occdMigrationBlobKindUnsupportedBlocker,
  parseOCCdMigrationBlobChunkResult
} from '../../../../shared/occd-migration/occd-migration-blob-transfer'

import type {
  OCCdMigrationBlobChunkRequest,
  OCCdMigrationBlobChunkResult
} from '../../../../shared/occd-migration/occd-migration-blob-transfer'

import { parsePairingCode } from '../../../../shared/remote-runtime/pairing/pairing'
import type { CatalogRequestOptions } from '../catalog/occd-migration-request'
import { sendSupportedMigrationRequest } from '../catalog/occd-migration-request'

export async function stageRemoteOCCdMigrationSnapshotChunk(
  pairingCode: string,
  request: OCCdMigrationSnapshotChunkRequest,
  options: CatalogRequestOptions = {}
): Promise<OCCdMigrationSnapshotChunkResult> {
  const pairing = parsePairingCode(pairingCode)
  if (!pairing) {
    throw new Error('occd_migration_pairing_code_invalid')
  }
  const response = await sendSupportedMigrationRequest(
    pairing,
    'occd.migration.stageSnapshotChunk',
    request,
    options
  )
  if (!response.ok) {
    throw new Error(`occd_migration_snapshot_failed:${response.error.message}`)
  }
  return parseOCCdMigrationSnapshotChunkResult(response.result, request)
}

export async function stageRemoteOCCdMigrationBlobChunk(
  pairingCode: string,
  request: OCCdMigrationBlobChunkRequest,
  options: CatalogRequestOptions = {}
): Promise<OCCdMigrationBlobChunkResult> {
  const pairing = parsePairingCode(pairingCode)
  if (!pairing) {
    throw new Error('occd_migration_pairing_code_invalid')
  }
  const response = await sendSupportedMigrationRequest(
    pairing,
    'occd.migration.stageBlobChunk',
    request,
    options,
    false,
    null,
    // Recheck every request so a downgraded destination cannot stage an unsupported blob kind.
    (capabilities) => {
      const unsupported = findUnsupportedMigrationBlobKind([request.blob], capabilities)
      if (unsupported) {
        throw new Error(occdMigrationBlobKindUnsupportedBlocker(unsupported))
      }
    }
  )
  if (!response.ok) {
    throw new Error(`occd_migration_blob_failed:${response.error.message}`)
  }
  return parseOCCdMigrationBlobChunkResult(response.result, request)
}

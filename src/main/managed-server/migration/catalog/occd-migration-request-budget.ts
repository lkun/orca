import type { OCCdMigrationManifest } from '../../../../shared/occd-migration/occd-migration-manifest'
import {
  REMOTE_RUNTIME_MAX_INBOUND_REQUEST_JSON_BYTES,
  REMOTE_RUNTIME_REQUEST_ENVELOPE_RESERVE_BYTES
} from '../../../../shared/remote-runtime/remote-runtime-memory-limits'
import { describeOversizedOCCdMigrationPayload } from './occd-migration-payload-capacity'

/** The largest catalog-request params that still fit the host's sealed inbound frame. */
export const OCCD_MIGRATION_REQUEST_PARAMS_BUDGET_BYTES =
  REMOTE_RUNTIME_MAX_INBOUND_REQUEST_JSON_BYTES - REMOTE_RUNTIME_REQUEST_ENVELOPE_RESERVE_BYTES

/** Reject oversized manifest requests before fencing: stage/state/full abort would all exceed the sealed frame and close its socket. */
export function assertOCCdMigrationRequestFits(params: {
  manifest: OCCdMigrationManifest
}): void {
  if (!occdMigrationRequestFits(params)) {
    throw new Error(
      describeOversizedOCCdMigrationPayload(
        params.manifest.payload,
        OCCD_MIGRATION_REQUEST_PARAMS_BUDGET_BYTES
      )
    )
  }
}

export function occdMigrationRequestFits(params: { manifest: OCCdMigrationManifest }): boolean {
  return (
    Buffer.byteLength(JSON.stringify(params), 'utf8') <= OCCD_MIGRATION_REQUEST_PARAMS_BUDGET_BYTES
  )
}

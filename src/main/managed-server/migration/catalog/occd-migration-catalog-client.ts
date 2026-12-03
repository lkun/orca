import { hasModernAutomationLaunchSetup } from '../../../../shared/automations/launch/automation-launch-setup'
import { automationCanonicalLaunchSetup } from '../../../../shared/automations/launch/automation-canonical-launch-setup'
import { AUTOMATION_LAUNCH_SETUP_RUNTIME_CAPABILITY } from '../../../../shared/automations/automation-runtime-capabilities'
import {
  parseOCCdMigrationCatalogAbortResult,
  parseOCCdMigrationCatalogState
} from '../../../../shared/occd-migration/occd-migration-catalog-state'

import type {
  OCCdMigrationCatalogAbortResult,
  OCCdMigrationCatalogState,
  OCCdMigrationManifest
} from '../../../../shared/occd-migration/occd-migration-manifest'

import {
  findUnsupportedMigrationBlobKind,
  occdMigrationBlobKindUnsupportedBlocker
} from '../../../../shared/occd-migration/occd-migration-blob-transfer'

import type { OCCdMigrationBlobDescriptor } from '../../../../shared/occd-migration/occd-migration-blob-transfer'
import { occdMigrationManifestBlobs } from '../../../../shared/occd-migration/occd-migration-automation-run-history'
import { parsePairingCode } from '../../../../shared/remote-runtime/pairing/pairing'
import { assertOCCdMigrationRequestFits } from './occd-migration-request-budget'
import { hasExtraAgentArgs } from '../../../../shared/agent-launch/startup/automation-extra-agent-args'
import { requiredOCCdMigrationSourceCapability } from '../../../../shared/occd-migration/occd-migration-source-kind'
import type { CatalogRequestOptions } from './occd-migration-request'
import { sendSupportedMigrationRequest } from './occd-migration-request'

type OCCdCatalogMigrationOperation = 'abort' | 'commit' | 'stage' | 'state'

const METHOD_BY_OPERATION: Record<OCCdCatalogMigrationOperation, string> = {
  abort: 'occd.migration.abortCatalog',
  commit: 'occd.migration.commitCatalog',
  stage: 'occd.migration.stageCatalog',
  state: 'occd.migration.catalogState'
}

export function stageRemoteOCCdMigrationCatalog(
  pairingCode: string,
  manifest: OCCdMigrationManifest,
  options: CatalogRequestOptions = {}
): Promise<OCCdMigrationCatalogState> {
  return requestCatalogState(pairingCode, 'stage', manifest, options)
}

/** Expected blobs make the destination refuse incomplete commits. */
export async function commitRemoteOCCdMigrationCatalog(
  pairingCode: string,
  manifest: OCCdMigrationManifest,
  options: CatalogRequestOptions & {
    expectedBlobs?: readonly OCCdMigrationBlobDescriptor[]
  } = {}
): Promise<OCCdMigrationCatalogState> {
  const result = await request(pairingCode, 'commit', manifest, options, options.expectedBlobs)
  return parseOCCdMigrationCatalogState(result, manifest)
}

export function readRemoteOCCdMigrationCatalogState(
  pairingCode: string,
  manifest: OCCdMigrationManifest,
  options: CatalogRequestOptions = {}
): Promise<OCCdMigrationCatalogState> {
  return requestCatalogState(pairingCode, 'state', manifest, options)
}

export async function abortRemoteOCCdMigrationCatalog(
  pairingCode: string,
  manifest: OCCdMigrationManifest,
  options: CatalogRequestOptions = {}
): Promise<OCCdMigrationCatalogAbortResult> {
  const result = await request(pairingCode, 'abort', manifest, options)
  const parsed = parseOCCdMigrationCatalogAbortResult(result, manifest)
  // Older already-absent replies prove no durability, unlike real aborts.
  if (parsed.state === 'absent' && !parsed.aborted && parsed.durableAbsent !== true) {
    throw new Error('occd_migration_abort_durability_unverifiable:destination_update_required')
  }
  return parsed
}

async function requestCatalogState(
  pairingCode: string,
  operation: Exclude<OCCdCatalogMigrationOperation, 'abort'>,
  manifest: OCCdMigrationManifest,
  options: CatalogRequestOptions
): Promise<OCCdMigrationCatalogState> {
  const result = await request(pairingCode, operation, manifest, options)
  return parseOCCdMigrationCatalogState(result, manifest)
}

async function request(
  pairingCode: string,
  operation: OCCdCatalogMigrationOperation,
  manifest: OCCdMigrationManifest,
  options: CatalogRequestOptions,
  expectedBlobs: readonly OCCdMigrationBlobDescriptor[] = []
): Promise<unknown> {
  const pairing = parsePairingCode(pairingCode)
  if (!pairing) {
    throw new Error('occd_migration_pairing_code_invalid')
  }
  // Preserve exact { manifest } wire shape for blob-free and SSH moves.
  const params = expectedBlobs.length > 0 ? { manifest, expectedBlobs } : { manifest }
  // Validation-size limits can exceed sealed-frame capacity; reject before the host closes the socket.
  assertOCCdMigrationRequestFits(params)
  const imports = operation === 'stage' || operation === 'commit'
  const carriesExtraAgentArgs =
    imports &&
    (manifest.payload.dormantState?.automations ?? []).some((automation) =>
      hasExtraAgentArgs(automation.extraAgentArgs)
    )
  // An older host would drop the blob a manifest names and import without its rows.
  const requiredBlobs = imports
    ? [...expectedBlobs, ...occdMigrationManifestBlobs(manifest)]
    : expectedBlobs
  const response = await sendSupportedMigrationRequest(
    pairing,
    METHOD_BY_OPERATION[operation],
    params,
    options,
    carriesExtraAgentArgs,
    // Recheck source capabilities on every operation; older hosts may misparse non-SSH sources.
    requiredOCCdMigrationSourceCapability(manifest.source),
    // Hosts without blob capability would strip expectedBlobs and commit unchecked.
    (capabilities) => {
      if (
        imports &&
        (manifest.payload.dormantState?.automations ?? []).some((automation) =>
          hasModernAutomationLaunchSetup(automationCanonicalLaunchSetup(automation))
        ) &&
        !capabilities.includes(AUTOMATION_LAUNCH_SETUP_RUNTIME_CAPABILITY)
      ) {
        throw new Error(
          'Update OCC on the destination host to keep automation agent launch settings.'
        )
      }
      const unsupported = findUnsupportedMigrationBlobKind(requiredBlobs, capabilities)
      if (unsupported) {
        throw new Error(occdMigrationBlobKindUnsupportedBlocker(unsupported))
      }
    }
  )
  if (!response.ok) {
    throw new Error(`occd_migration_${operation}_failed:${response.error.message}`)
  }
  return response.result
}

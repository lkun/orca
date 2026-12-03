/** Keep the dormant-migration cutover journal outside the profile store so older builds cannot strip it when saving. */
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  MAX_OCCD_MIGRATION_FOLDER_WORKSPACES,
  MAX_OCCD_MIGRATION_REPOSITORIES
} from './occd-migration-manifest-fields'
import {
  MAX_OCCD_MIGRATION_PROJECT_GROUPS,
  parseOCCdMigrationManifest
} from './occd-migration-manifest-validation'
import type { OCCdMigrationManifest } from './occd-migration-manifest'
import { MAX_OCCD_MIGRATION_DORMANT_ROWS } from './occd-migration-dormant-value-validation'
import { isOCCdMigrationLocalWslSource } from './occd-migration-source-kind'

export const OCCD_MIGRATION_SOURCE_CUTOVER_VERSION = 1
export const MAX_OCCD_MIGRATION_SOURCE_CUTOVERS = 4

export const OCCD_MIGRATION_SOURCE_CUTOVER_PHASES = [
  'source-fenced',
  'destination-staged',
  'destination-committed',
  // Written only by earlier builds; read as committed, and nothing writes it now.
  'source-retired'
] as const

export type OCCdMigrationSourceCutoverPhase =
  (typeof OCCD_MIGRATION_SOURCE_CUTOVER_PHASES)[number]

// Accept newer optional journal fields instead of making the whole journal unreadable.
const CutoverRecordSchema = lazyZodSchema(() =>
  z.object({
    version: z.literal(OCCD_MIGRATION_SOURCE_CUTOVER_VERSION),
    migrationId: z.string().min(1).max(128),
    phase: z.enum(OCCD_MIGRATION_SOURCE_CUTOVER_PHASES),
    startedAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    destinationEnvironmentId: z.string().min(1).max(256),
    destinationName: z.string().min(1).max(1_024),
    // Bind the fence to the exact registration and destination manifest.
    sshTargetId: z.string().min(1).max(1_024),
    sshTargetGeneration: z.number().int().positive(),
    manifestSha256: z.string().regex(/^[a-f0-9]{64}$/),
    // Terminals proven exited before the fence; any other live lease later means work started.
    provenPtyIds: z.array(z.string().min(1).max(256)).max(10_000),
    // COMPAT(legacy-relay-bridge, revisit 2027-01-15): leases converted while their relay may still
    // run them; the bridge serves those panes, so they never read as terminals started under the fence.
    bridgedPtyIds: z.array(z.string().min(1).max(256)).max(10_000).optional(),
    // Committed, with the source rows kept so a downgraded build still sees the host's projects.
    sourceRetainedAt: z.string().datetime().optional(),
    // Moved automations enabled on this desktop, still to be re-enabled on the server.
    automationsToEnableOnServer: z
      .array(z.string().min(1).max(1_024))
      .max(MAX_OCCD_MIGRATION_DORMANT_ROWS)
      .optional(),
    // A delta move after an older build changed the source: the migration it extends, never merges.
    supersedesMigrationId: z.string().min(1).max(128).optional(),
    // What the retained source must still look like; absent means this manifest's own catalog.
    sourceBaselineFingerprint: z.string().min(1).max(64).optional(),
    // Source projects the server already held at the same host path: linked to its rows, not moved.
    linkedRepositoryIds: z
      .array(z.string().min(1).max(1_024))
      .max(MAX_OCCD_MIGRATION_REPOSITORIES)
      .optional(),
    // Source project groups the server already holds, or only linked projects used: its record wins.
    linkedProjectGroupIds: z
      .array(z.string().min(1).max(1_024))
      .max(MAX_OCCD_MIGRATION_PROJECT_GROUPS)
      .optional(),
    // Source folder workspaces the server already holds under the same id and folder (#27285).
    linkedFolderWorkspaceIds: z
      .array(z.string().min(1).max(1_024))
      .max(MAX_OCCD_MIGRATION_FOLDER_WORKSPACES)
      .optional(),
    // Rows the source held, no move took, when the user kept the server's version: never a change.
    keptRepositoryIds: z
      .array(z.string().min(1).max(1_024))
      .max(MAX_OCCD_MIGRATION_REPOSITORIES)
      .optional(),
    keptFolderWorkspaceIds: z
      .array(z.string().min(1).max(1_024))
      .max(MAX_OCCD_MIGRATION_FOLDER_WORKSPACES)
      .optional(),
    manifest: z.unknown()
  })
)

export type OCCdMigrationSourceCutover = Omit<z.infer<typeof CutoverRecordSchema>, 'manifest'> & {
  manifest: OCCdMigrationManifest
}

/** Committed and retained: finished for this build, its source rows kept for a downgrade. */
export function isRetainedOCCdMigrationSourceCutover(
  cutover: Pick<OCCdMigrationSourceCutover, 'phase' | 'sourceRetainedAt'>
): boolean {
  return cutover.phase === 'destination-committed' && cutover.sourceRetainedAt !== undefined
}

export function parseOCCdMigrationSourceCutover(value: unknown): OCCdMigrationSourceCutover {
  const record = CutoverRecordSchema.parse(value)
  const manifest = parseOCCdMigrationManifest(record.manifest)
  // An SSH journal binds an SSH manifest; a WSL manifest here is a mismatch, never a fallback.
  const source = isOCCdMigrationLocalWslSource(manifest.source) ? null : manifest.source
  if (
    manifest.migrationId !== record.migrationId ||
    manifest.manifestSha256 !== record.manifestSha256 ||
    source?.sshTargetId !== record.sshTargetId ||
    source.sshTargetGeneration !== record.sshTargetGeneration ||
    manifest.destinationEnvironmentId !== record.destinationEnvironmentId
  ) {
    throw new Error('occd_migration_cutover_binding_mismatch')
  }
  return { ...record, manifest }
}

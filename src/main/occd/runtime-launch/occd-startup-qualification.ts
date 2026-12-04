// A slot qualified once on an unchanged host need not re-run the disposable startup preflight.
import { createHash, randomUUID } from 'node:crypto'
import { readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { release } from 'node:os'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import process from 'node:process'
import { OCCD_MANAGED_ACTIVATION_ROOT_ENV } from '../../../shared/remote-runtime/serve-supervisor/occd-managed-launch-env'
import { OCCD_REMOTE_DIRNAME } from '../../../shared/remote-runtime/serve-supervisor/occd-supervised-update-handoff'
import { OCCD_NODE_RUNTIME_IDENTITY } from '../../../shared/remote-runtime/occd-distribution/occd-node-runtime-identity'
import { mapWithConcurrency } from '../../../shared/concurrency/map-with-concurrency'
import {
  OCCD_INSTALL_MODEL,
  remoteInstallVersionDirRegex
} from '../../managed-server/install/remote-install-model'
import { listOCCdArtifactFilenames } from '../artifact-slots/occd-artifact-identity'
import { fileStatSignature } from '../../filesystem/file-stat-signature'
import { canonicalPath } from '../../filesystem/nearest-existing-realpath'
import { detectNativeHostAbi } from '../native-runtime/native-host-abi'

export const OCCD_STARTUP_QUALIFIED_FILENAME = '.occd-startup-qualified'
const ARTIFACT_STAT_CONCURRENCY = 16

// Launch environment that changes how Node, its native modules or the probe's temp files behave.
const OCCD_STARTUP_QUALIFICATION_ENV = [
  'NODE_OPTIONS',
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'TMPDIR'
] as const

/**
 * Only a slot a client materialized and launched as managed (SSH, WSL), or one a standalone
 * server staged under its own profile, may hold the marker; app bundles, base packages and
 * resources stay unwritten, as with the compile cache.
 */
export async function isQualifiableOCCdSlot(
  directory: string,
  env: NodeJS.ProcessEnv = process.env,
  resourcesPath: string | undefined = process.resourcesPath
): Promise<boolean> {
  const userData = env.OCC_USER_DATA
  // The slot is seen with links resolved while the data root keeps its configured spelling.
  const profileOwned = async (): Promise<boolean> =>
    !!userData &&
    remoteInstallVersionDirRegex(OCCD_INSTALL_MODEL).test(basename(directory)) &&
    (await canonicalPath(dirname(directory))) ===
      (await canonicalPath(join(userData, OCCD_REMOTE_DIRNAME)))
  if (!env[OCCD_MANAGED_ACTIVATION_ROOT_ENV] && !(await profileOwned())) {
    return false
  }
  if (!resourcesPath) {
    return true
  }
  const inside = relative(resourcesPath, directory)
  return inside.startsWith('..') || isAbsolute(inside)
}

/**
 * What the preflight's verdict depends on: the slot's code and installed bytes (stat identity,
 * so a replaced or rewritten file re-qualifies), the runtime, and the host's libc and kernel.
 */
export async function occdStartupQualificationKey(
  directory: string,
  artifactVersion: string,
  env: NodeJS.ProcessEnv = process.env,
  runtime: string = process.execPath
): Promise<string> {
  const filenames = await listOCCdArtifactFilenames(directory)
  // Startup path: overlap the independent stats; hash in listing order so the key is unchanged.
  const stats = await mapWithConcurrency(filenames, ARTIFACT_STAT_CONCURRENCY, (filename) =>
    stat(join(directory, filename))
  )
  const runtimeFile = fileStatSignature(await stat(runtime, { bigint: true }))
  const files = createHash('sha256')
  for (const [index, { size, mtimeMs, ctimeMs, ino }] of stats.entries()) {
    files.update(JSON.stringify([filenames[index], size, mtimeMs, ctimeMs, ino]))
  }
  const launchEnv = createHash('sha256')
    .update(JSON.stringify(OCCD_STARTUP_QUALIFICATION_ENV.map((name) => env[name] ?? null)))
    .digest('hex')
  const abi = detectNativeHostAbi()
  return JSON.stringify({
    // 3: also binds the runtime file and its flags; 2 added the node-pty probe.
    schema: 3,
    artifactVersion,
    runtime: OCCD_NODE_RUNTIME_IDENTITY,
    node: process.versions.node,
    // The executable that ran: a slot re-pointed at another Node build must re-qualify.
    execPath: runtime,
    // The same path can be given other bytes, and flags change what the runtime loads.
    runtimeFile,
    execArgv: process.execArgv,
    abi,
    kernel: release(),
    launchEnv,
    files: files.digest('hex')
  })
}

/**
 * True when the last launch with this key reached readiness. The marker is removed here, so a
 * launch that fails or crashes before readiness leaves the next one to re-qualify.
 */
export async function consumeOCCdStartupQualification(
  directory: string,
  key: string
): Promise<boolean> {
  const marker = join(directory, OCCD_STARTUP_QUALIFIED_FILENAME)
  try {
    if ((await readFile(marker, 'utf8')) !== key) {
      return false
    }
    await unlink(marker)
    return true
  } catch {
    // Unreadable, unparsable or undeletable: qualify as before.
    return false
  }
}

/**
 * Runs a full check and returns the key only when the slot was identical before and after it,
 * so the marker never vouches for bytes the check did not read.
 */
export async function occdStartupQualificationUnchangedBy<T>(
  directory: string,
  artifactVersion: string,
  check: () => Promise<T>
): Promise<{ value: T; key: string | null }> {
  const key = (): Promise<string | null> =>
    occdStartupQualificationKey(directory, artifactVersion).catch(() => null)
  const before = await key()
  const value = await check()
  return { value, key: before !== null && before === (await key()) ? before : null }
}

/** A failed preflight voids any marker, including one a concurrent launch is about to rely on. */
export async function discardOCCdStartupQualification(directory: string): Promise<void> {
  await unlink(join(directory, OCCD_STARTUP_QUALIFIED_FILENAME)).catch(() => {})
}

/** Written only after readiness; temp + rename so a torn write never matches. Fails open. */
export async function recordOCCdStartupQualification(
  directory: string,
  key: string
): Promise<void> {
  const marker = join(directory, OCCD_STARTUP_QUALIFIED_FILENAME)
  const temporary = `${marker}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, key, { mode: 0o600 })
    await rename(temporary, marker)
  } catch {
    await unlink(temporary).catch(() => {})
  }
}

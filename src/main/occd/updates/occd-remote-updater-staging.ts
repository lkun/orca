import { readFile, rm } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { compareAppVersions } from '../../../shared/app-lifecycle/identity/app-version'
import { errorMessage } from '../../../shared/errors/error-message'
import { OCCD_NODE_RUNTIME_MARKER_FILENAME } from '../../../shared/remote-runtime/occd-distribution/occd-artifacts'
import type { OCCdTerminalCensus } from '../../../shared/remote-runtime/occd-lifecycle/occd-terminal-census'
import {
  OCCD_REMOTE_DIRNAME,
  OCCD_TARBALL_CORE_ARTIFACTS,
  occdCandidateAwaitsCommit,
  occdPendingActivationPath,
  parseOCCdPendingActivationIntent
} from '../../../shared/remote-runtime/serve-supervisor/occd-supervised-update-handoff'
import { canonicalPath } from '../../filesystem/nearest-existing-realpath'
import { daemonRuntimeDirFor } from '../../daemon/endpoint/publication/daemon-runtime-dir'
import { listLiveDaemonGenerations } from '../../daemon/launch/daemon-generation-liveness'
import { readOCCdActivationRecordStrict } from '../../managed-server/activation/occd-activation-record-store'
import type { OCCdDaemonProtocolFacts } from '../../managed-server/activation/occd-daemon-protocol-crossing'
import type { OCCdHostTransport } from '../../managed-server/install/occd-host-transport'
import { createLocalOCCdHostTransport } from '../../managed-server/install/occd-local-host-transport'
import { readRemoteOCCdBuildHash } from '../../managed-server/install/occd-remote-build-hash'
import { gcOldOCCdVersions } from '../../managed-server/install/occd-remote-gc'
import { installOCCdBundle } from '../../managed-server/install/occd-remote-install'
import { preflightInstalledOCCd } from '../../managed-server/install/occd-remote-preflight'
import {
  OCCD_INSTALL_MODEL,
  remoteInstallVersionDirRegex
} from '../../managed-server/install/remote-install-model'
import { gcRemoteNodeRuntimeStore } from '../../managed-server/install/remote-node-runtime-store-gc'
import { computeRemoteInstallDir } from '../../managed-server/install/remote-versioned-install'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import { downloadAndExtractOCCdRelease } from './occd-release-archive'
import type { LinuxServerArch, OCCdReleaseTarget } from './occd-release-source'
import { probeOCCdRemoteStoreWritable } from './occd-remote-updater-eligibility'
import { assertOCCdTerminalRestartSafe } from './occd-terminal-restart-safety'

export type StagedOCCdCandidate = {
  fullVersion: string
  appVersion: string
  buildHash: string
  remoteDir: string
  daemonProtocol: OCCdDaemonProtocolFacts | null
  liveDaemonProtocols?: readonly number[] | null
}

/** Every work command must observe the cancel, including on a transport the caller built without it. */
function cancellableTransport(
  conn: OCCdHostTransport | undefined,
  signal: AbortSignal | undefined
): OCCdHostTransport {
  if (!conn) {
    return createLocalOCCdHostTransport({ signal })
  }
  return signal && conn.operationSignal !== signal
    ? (conn.withOperationSignal?.(signal) ?? conn)
    : conn
}

type SlotOwner = { version: string } | 'unknown' | 'outside'

/** The slot a path lives in; `unknown` is under the slot store but in no slot, `outside` is elsewhere. */
async function slotVersionOwning(path: string, remoteRoot: string): Promise<SlotOwner> {
  const below = relative(remoteRoot, await canonicalPath(path))
  if (below === '' || below === '..' || below.startsWith(`..${sep}`) || isAbsolute(below)) {
    return below === '' ? 'unknown' : 'outside'
  }
  const version = remoteInstallVersionDirRegex(OCCD_INSTALL_MODEL).exec(below.split(sep)[0])?.[1]
  return version ? { version } : 'unknown'
}

async function readSlotRuntimePins(
  userDataPath: string,
  versions: readonly string[]
): Promise<string[]> {
  const pins = new Set<string>()
  for (const version of versions) {
    const slotDir = computeRemoteInstallDir(OCCD_INSTALL_MODEL, userDataPath, version, 'posix')
    const sha = await readFile(join(slotDir, OCCD_NODE_RUNTIME_MARKER_FILENAME), 'utf8').catch(
      () => ''
    )
    // A missing slot or marker adds no pin; the store keeps any runtime a slot still references.
    if (/^[a-f0-9]{64}$/.test(sha.trim())) {
      pins.add(sha.trim())
    }
  }
  return [...pins]
}

/** The install an accepted request is about to cut over to; null when none is pending. */
async function readPendingCandidateVersion(userDataPath: string): Promise<string | null> {
  const raw = await readFile(occdPendingActivationPath(userDataPath), 'utf8').catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return null
      }
      throw error
    }
  )
  return raw === null ? null : (parseOCCdPendingActivationIntent(raw)?.candidateVersion ?? null)
}

export type StandaloneOCCdGcResult =
  | { state: 'collected' }
  /** Nothing was removed because something live could not be tied to a slot. */
  | { state: 'blocked'; reason: string }

/** The one collector for a standalone profile's slots and runtimes, for staging and after a cutover settles. */
export async function gcStandaloneOCCdSlots(options: {
  userDataPath: string
  host: RemoteHostPlatform
  /** The serving build's root: a slot, or the base package's occd directory. */
  installRoot: string
  /** Slots no record names yet, such as a staged candidate. */
  keepSlotDirs?: readonly string[]
  /** Cancels the collection; lock and claim release still complete. */
  signal?: AbortSignal
  conn?: OCCdHostTransport
  listDaemonGenerations?: typeof listLiveDaemonGenerations
}): Promise<StandaloneOCCdGcResult> {
  const { userDataPath, host, signal } = options
  signal?.throwIfAborted()
  const conn = cancellableTransport(options.conn, signal)
  const remoteRoot = await canonicalPath(join(userDataPath, OCCD_REMOTE_DIRNAME))
  const listGenerations = options.listDaemonGenerations ?? listLiveDaemonGenerations
  const generations = await listGenerations(daemonRuntimeDirFor(userDataPath))
  if (!generations) {
    return {
      state: 'blocked',
      reason: 'a terminal daemon generation could not be identified or proven stopped'
    }
  }
  const pinnedVersions = new Set<string>()
  for (const generation of generations) {
    // A daemon keeps running the bundle it started from, long after that slot stops being active or previous.
    const owner = generation.entryPath
      ? await slotVersionOwning(generation.entryPath, remoteRoot)
      : 'unknown'
    if (owner === 'unknown') {
      return {
        state: 'blocked',
        reason: `live terminal daemon v${generation.protocolVersion} runs from an unidentified bundle`
      }
    }
    if (owner !== 'outside') {
      pinnedVersions.add(owner.version)
    }
  }
  for (const dir of [options.installRoot, ...(options.keepSlotDirs ?? [])]) {
    const owner = await slotVersionOwning(dir, remoteRoot)
    if (owner !== 'unknown' && owner !== 'outside') {
      pinnedVersions.add(owner.version)
    }
  }
  let record
  try {
    record = await readOCCdActivationRecordStrict({ conn, host, remoteHome: userDataPath, signal })
    const pending = await readPendingCandidateVersion(userDataPath)
    if (pending) {
      pinnedVersions.add(pending)
    }
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    signal?.throwIfAborted()
    return { state: 'blocked', reason: errorMessage(error) }
  }
  for (const version of [record.active, record.previous]) {
    if (version) {
      pinnedVersions.add(version)
    }
  }
  const extraPinnedVersions = [...pinnedVersions]
  const nodeRuntimePins = await readSlotRuntimePins(userDataPath, extraPinnedVersions)
  await gcOldOCCdVersions({
    conn,
    host,
    remoteHome: userDataPath,
    currentDirAbsPath: options.installRoot,
    record,
    extraPinnedVersions,
    nodeRuntimePins,
    removeIncomplete: true,
    signal
  })
  // With no slot left to name a runtime, the store still sweeps what nothing references.
  if (nodeRuntimePins.length === 0) {
    await gcRemoteNodeRuntimeStore(conn, host, userDataPath, { currentPins: [], signal })
  }
  signal?.throwIfAborted()
  return { state: 'collected' }
}

export async function stageAndPreflightOCCdRelease(options: {
  userDataPath: string
  installRoot: string
  arch: LinuxServerArch
  host: RemoteHostPlatform
  release: OCCdReleaseTarget
  /** Cancels download, install, preflight and cleanup work; owned locks are still released. */
  signal?: AbortSignal
  downloadRelease?: typeof downloadAndExtractOCCdRelease
  conn?: OCCdHostTransport
  installBundle?: typeof installOCCdBundle
  preflight?: typeof preflightInstalledOCCd
  readBuildHash?: typeof readRemoteOCCdBuildHash
  collectTerminalCensus?: () => Promise<OCCdTerminalCensus>
  gcUnpinnedSlots?: typeof gcStandaloneOCCdSlots
  onPercent: (percent: number) => void
}): Promise<StagedOCCdCandidate> {
  const { signal } = options
  if (!(await probeOCCdRemoteStoreWritable(options.userDataPath, signal))) {
    throw new Error('Update storage directory is not writable.')
  }
  const serverTarget = options.arch === 'arm64' ? 'linux-arm64-glibc' : 'linux-x64-glibc'
  const downloadRelease = options.downloadRelease ?? downloadAndExtractOCCdRelease
  const installBundle = options.installBundle ?? installOCCdBundle
  const preflightSlot = options.preflight ?? preflightInstalledOCCd
  const readBuildHash = options.readBuildHash ?? readRemoteOCCdBuildHash
  const gcSlots = options.gcUnpinnedSlots ?? gcStandaloneOCCdSlots
  const conn = cancellableTransport(options.conn, signal)
  let stagingDir: string | null = null
  let installedSlotDir: string | null = null

  try {
    const extracted = await downloadRelease({
      userDataPath: options.userDataPath,
      release: options.release,
      signal,
      onProgress: (percent) => options.onPercent(Math.min(90, percent))
    })
    stagingDir = extracted.stagingDir
    if (compareAppVersions(extracted.appVersion, options.release.version) !== 0) {
      throw new Error(
        `Downloaded archive version (${extracted.appVersion}) does not match requested release (${options.release.version}).`
      )
    }
    options.onPercent(92)
    const remoteDir = computeRemoteInstallDir(
      OCCD_INSTALL_MODEL,
      options.userDataPath,
      extracted.fullVersion,
      'posix'
    )
    installedSlotDir = remoteDir
    await installBundle(
      {
        conn,
        host: options.host,
        localOCCdDir: extracted.occdDir,
        target: serverTarget,
        nodeRuntimeArchive: () => Promise.reject(new Error('Bundled Node runtime required.')),
        bundledNodeExecutablePath: extracted.bundledNodeExecutablePath,
        expectedNodeSha256: extracted.nodeSha256,
        expectedNodeVersion: extracted.nodeVersion,
        requiredArtifacts: OCCD_TARBALL_CORE_ARTIFACTS,
        skipExecutableChmod: true,
        signal
      },
      extracted.fullVersion,
      remoteDir
    )
    options.onPercent(96)
    const preflight = await preflightSlot({
      conn,
      host: options.host,
      remoteInstallDir: remoteDir,
      probeDaemonsUnder: options.userDataPath,
      fullVersion: extracted.fullVersion,
      expectedRuntimeIdentity: { runtime: 'node', runtimeVersion: extracted.nodeVersion },
      recordStartupQualification: true,
      signal
    })
    // Refused here, while the incumbent still serves: this build would not wait for the cutover's commit.
    if (!occdCandidateAwaitsCommit(preflight.candidateCommit)) {
      throw new Error(
        `Update ${options.release.version} cannot be applied automatically because that release does not support supervised updates. Update this server manually.`
      )
    }
    const candidateDaemonProtocol = preflight.daemonProtocol ?? null
    await assertOCCdTerminalRestartSafe({
      targetVersion: options.release.version,
      candidateDaemonProtocol,
      hostDaemonProtocols: preflight.liveDaemonProtocols,
      collectTerminalCensus: options.collectTerminalCensus
    })
    const buildHash = await readBuildHash({ conn, host: options.host, signal }, remoteDir)
    signal?.throwIfAborted()
    return {
      fullVersion: extracted.fullVersion,
      appVersion: extracted.appVersion,
      buildHash,
      remoteDir,
      daemonProtocol: candidateDaemonProtocol,
      liveDaemonProtocols: preflight.liveDaemonProtocols
    }
  } catch (error) {
    if (installedSlotDir) {
      // The refused slot is unpinned here; a cancelled pass does nothing and a later one collects it.
      await gcSlots({
        userDataPath: options.userDataPath,
        host: options.host,
        installRoot: options.installRoot,
        conn,
        signal
      }).catch(() => undefined)
    }
    throw error
  } finally {
    if (stagingDir) {
      await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}

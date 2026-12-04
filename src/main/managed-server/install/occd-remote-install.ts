import { randomUUID } from 'node:crypto'
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { occdStandaloneExecutable } from '../../../shared/remote-runtime/occd-distribution/occd-standalone-executable'
import {
  pinnedNodeRuntimeAsset,
  type NodeRuntimeTarget
} from '../../../shared/node-runtime/node-runtime-pin'
import { ensureRemoteOCCdNodeRuntime } from './occd-remote-node-runtime'
import { recordedRemoteNodeRuntimeProbeCommand } from './occd-remote-node-runtime-recorded-probe'
import { cachedOCCdSlotInstalled } from './occd-remote-install-cached-probe'
import {
  execCommand,
  isSshCommandExitError,
  isUnconfirmedSshCommandTermination
} from '../../ssh/remote-exec/remote-exec-command'
import type { OCCdHostTransport } from './occd-host-transport'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import { OCCD_INSTALL_MODEL, OCCD_STANDALONE_INSTALL_MODEL } from './remote-install-model'
import { acquireInstallLock, type InstallLockWait } from './remote-install-lock'
import { INSTALL_LOCK_FENCE_EXIT_CODE } from './remote-install-lock-holder-commands'
import { LOCAL_INSTALL_OWNER_PREFIX } from './remote-install-local-gate'
import type { InstallLockHolder } from './remote-install-lock-holder'
import { holdInstallLock } from './occd-wsl-install-lock'
import { OCCD_FENCE_OWNER_FILENAME } from '../activation/occd-activation-fence-scope'
import { forgetHeldOCCdFence, rememberHeldOCCdFence } from '../activation/occd-held-fence-tokens'
import { exitedOwnLockProof } from '../activation/occd-exited-own-lock'
import { occdWindowsBaseDir } from './occd-remote-windows-node'
import { uploadRemoteInstallDirectory, writeRemoteInstallFile } from './remote-install-transfers'
import {
  executablePermissionsCommand,
  sweepReusedLocalInstall,
  type OCCdLocalInstallOptions
} from './occd-install-artifacts'
import {
  fenceLocalInstall,
  publishLocalOCCdInstall,
  referenceLocalNodeRuntime
} from './occd-local-install'
import { combineInstallSignals } from './remote-install-transport'
import {
  abandonInstall,
  finalizeInstall,
  isRemoteInstallComplete
} from './remote-versioned-install'

export async function installOCCdBundle(
  options: {
    conn: OCCdHostTransport
    host: RemoteHostPlatform
    localOCCdDir: string
    target: NodeRuntimeTarget
    /** Lazily acquire verified runtime bytes only if the host needs them. */
    nodeRuntimeArchive: () => Promise<string>
    /** Offline archive location named when downloads fail. */
    nodeRuntimeOfflineArchivePath?: string
    /** Per-source connect budget for the host's own download fallback. */
    nodeRuntimeHostConnectTimeoutSeconds?: number
    /** WSL opt-in: reuse a matching stat signature previously hashed to this pin. */
    recordedNodeRuntimeProbe?: boolean
    /** WSL opt-in: wait through to stale takeover instead of giving up at the step timeout. */
    localWslHost?: boolean
    /** Another holder keeps the install lock: called at each recheck, then with null once taken. */
    onInstallLockWait?: (wait: InstallLockWait | null) => void
    signal?: AbortSignal
  } & OCCdLocalInstallOptions,
  fullVersion: string,
  remoteDir: string
): Promise<'uploaded' | 'reused'> {
  const cleanupConn = options.conn.cleanupTransport
  const operationSignal = combineInstallSignals(options.conn.operationSignal, options.signal)
  const isStandaloneSlot = await access(
    join(options.localOCCdDir, occdStandaloneExecutable(options.target))
  ).then(
    () => true,
    () => false
  )
  if (
    !cleanupConn &&
    !isStandaloneSlot &&
    options.recordedNodeRuntimeProbe &&
    !options.requiredArtifacts &&
    (await cachedOCCdSlotInstalled(options, remoteDir))
  ) {
    return 'reused'
  }
  const localNodeDigest =
    cleanupConn && !isStandaloneSlot
      ? (options.expectedNodeSha256 ?? pinnedNodeRuntimeAsset(options.target).executableSha256)
      : undefined
  const ensureNode = () =>
    ensureRemoteOCCdNodeRuntime({
      conn: options.conn,
      host: options.host,
      slotDir: remoteDir,
      target: options.target,
      archivePath: options.nodeRuntimeArchive,
      offlineArchivePath: options.nodeRuntimeOfflineArchivePath,
      hostConnectTimeoutSeconds: options.nodeRuntimeHostConnectTimeoutSeconds,
      bundledNodeExecutablePath: options.bundledNodeExecutablePath,
      expectedNodeSha256: options.expectedNodeSha256,
      expectedNodeVersion: options.expectedNodeVersion,
      signal: operationSignal,
      ...(options.recordedNodeRuntimeProbe && !options.expectedNodeSha256
        ? { posixProbeCommand: recordedRemoteNodeRuntimeProbeCommand }
        : {})
    })
  if (!isStandaloneSlot && !localNodeDigest) {
    // Existing Node slot bytes are unusable without their referenced runtime.
    await ensureNode()
  }
  const slotModel = isStandaloneSlot ? OCCD_STANDALONE_INSTALL_MODEL : OCCD_INSTALL_MODEL
  const requiredArtifacts = options.requiredArtifacts
  const installModel = requiredArtifacts
    ? { ...slotModel, requiredArtifacts: () => [...requiredArtifacts] }
    : slotModel
  if (
    !localNodeDigest &&
    (await isRemoteInstallComplete(options.conn, installModel, remoteDir, options.host, {
      signal: operationSignal
    }))
  ) {
    if (cleanupConn) {
      await sweepReusedLocalInstall(options.conn, options.host, remoteDir, operationSignal)
    }
    return 'reused'
  }
  // Persist the token so a relaunch can prove ownership of an interrupted upload lock.
  const token = `${cleanupConn ? LOCAL_INSTALL_OWNER_PREFIX : ''}${randomUUID()}`
  const owner = { fileName: OCCD_FENCE_OWNER_FILENAME, token }
  rememberHeldOCCdFence(token)
  let waited = false
  const lockOptions = {
    signal: operationSignal,
    owner,
    // SFTP uploads and chmod leave no host workload after this client exits.
    exitedOwner: exitedOwnLockProof(options, {
      baseDir: occdWindowsBaseDir(options.host, remoteDir),
      guardsStateMutation: false
    }),
    // SSH keeps its bounded wait: a slow live upload elsewhere never refreshes the lock's age.
    ...(options.localWslHost
      ? {
          probeExitedHolder: true,
          waitThroughStaleTakeover: true,
          onWait: (wait: InstallLockWait) => {
            waited = true
            options.onInstallLockWait?.(wait)
          }
        }
      : {})
  }
  // A lost remote acquisition reply can still leave a lock with our token.
  let preserveInstallLock = !cleanupConn
  let holder: InstallLockHolder | null = null
  let conn: OCCdHostTransport = options.conn
  let signal = operationSignal
  let releaseGate: string | undefined
  let holderLost: AbortSignal | undefined
  let takenOver = false
  try {
    const localFence = cleanupConn
      ? await fenceLocalInstall(conn, options.host, remoteDir, owner, signal)
      : undefined
    await acquireInstallLock(conn, remoteDir, options.host, lockOptions)
    preserveInstallLock = false
    if (waited) {
      options.onInstallLockWait?.(null)
    }
    conn = localFence ?? conn
    const held = localFence ? null : await holdInstallLock(options, remoteDir, owner)
    if (held) {
      ;({ holder, conn, signal, releaseGate, holderLost } = held)
    }
    if (localNodeDigest) {
      await referenceLocalNodeRuntime({
        conn: options.conn,
        ownerConn: conn,
        host: options.host,
        slot: remoteDir,
        source: options.localOCCdDir,
        target: options.target,
        sha256: localNodeDigest,
        requireSourceMarker: options.expectedNodeSha256 !== undefined,
        token,
        model: installModel,
        signal
      })
      await ensureNode()
    }
    // A sibling may have completed deployment while this client waited for the lock.
    if (
      await isRemoteInstallComplete(conn, installModel, remoteDir, options.host, {
        signal
      })
    ) {
      if (localFence) {
        await sweepReusedLocalInstall(options.conn, options.host, remoteDir, signal)
      }
      return 'reused'
    }
    if (localFence) {
      await publishLocalOCCdInstall({
        conn,
        host: options.host,
        source: options.localOCCdDir,
        slot: remoteDir,
        target: options.target,
        model: installModel,
        version: fullVersion,
        standalone: isStandaloneSlot,
        skipExecutableChmod: options.skipExecutableChmod,
        pinnedNodeSha256: localNodeDigest,
        signal
      })
      return 'uploaded'
    }
    await uploadRemoteInstallDirectory(conn, options.localOCCdDir, remoteDir, options.host, {
      signal
    })
    if (options.host.os !== 'win32' && !options.skipExecutableChmod) {
      await execCommand(
        conn,
        executablePermissionsCommand(options.host, remoteDir, options.target, isStandaloneSlot),
        {
          wrapCommand: options.host.commandDialect !== 'powershell',
          signal
        }
      )
    }
    await writeRemoteInstallFile(
      conn,
      options.host,
      joinRemotePath(options.host, remoteDir, OCCD_INSTALL_MODEL.versionFilename),
      fullVersion,
      { signal }
    )
    await finalizeInstall(conn, remoteDir, options.host, { signal, releaseLock: false })
    return 'uploaded'
  } catch (error) {
    preserveInstallLock ||= isUnconfirmedSshCommandTermination(error)
    if (
      (releaseGate !== undefined || cleanupConn !== undefined) &&
      isSshCommandExitError(error) &&
      error.exitCode === INSTALL_LOCK_FENCE_EXIT_CODE
    ) {
      takenOver = true
      throw new OCCdInstallTakenOverError(error)
    }
    // Transports replace an abort's reason with a generic cancel; name the real one, but keep a
    // more specific failure (such as the distro being terminated).
    if (
      holderLost?.aborted &&
      !options.signal?.aborted &&
      (error === holderLost.reason || (error instanceof Error && error.name === 'AbortError'))
    ) {
      throw new OCCdInstallHolderLostError(error)
    }
    throw error
  } finally {
    try {
      if (takenOver) {
        // The lock is the successor's now; nothing of ours is left to remove.
        forgetHeldOCCdFence(token)
      } else if (!preserveInstallLock) {
        // The gate waits on the holder's lock too, so release the holder first.
        holder?.release()
        // Retain ownership proof if interrupted cleanup cannot confirm lock removal.
        // Token-checked: a cleanup that runs after a takeover leaves the successor's lock alone.
        if (
          await abandonInstall(
            cleanupConn ?? options.conn,
            remoteDir,
            options.host,
            owner,
            releaseGate
          )
        ) {
          forgetHeldOCCdFence(token)
        }
      }
    } finally {
      // A lock left behind is reclaimable once its last fenced command ends.
      holder?.release()
    }
  }
}

/** A fenced install command found another OCC window now owns the install lock. */
export class OCCdInstallTakenOverError extends Error {
  constructor(cause: unknown) {
    super(
      'Another OCC window took over installing the OCC server in this distro, so this window stopped its own install. Try connecting again.',
      { cause }
    )
    this.name = 'OCCdInstallTakenOverError'
  }
}

/** The guest process holding this install's lock exited mid-install. */
export class OCCdInstallHolderLostError extends Error {
  constructor(cause: unknown) {
    super(
      'OCC lost track of its own install in this distro, so it stopped. Try connecting again.',
      { cause }
    )
    this.name = 'OCCdInstallHolderLostError'
  }
}

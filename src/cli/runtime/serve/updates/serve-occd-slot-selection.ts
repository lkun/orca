/** Chooses what a supervised standalone server boots. A committed slot never falls through to the base tarball unproven. */
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  compareAppVersions,
  isValidAppVersion
} from '../../../../shared/app-lifecycle/identity/app-version'
import { OCCD_SERVER_ENTRY_FILENAME } from '../../../../shared/remote-runtime/occd-distribution/occd-artifacts'
import type { ServeRuntimeSelection } from '../../../../shared/remote-runtime/serve-supervisor/occd-local-serve-selection'
import {
  OCCD_TARBALL_CORE_ARTIFACTS,
  parseOCCdServerTarballManifest,
  type OCCdServerTarballManifest
} from '../../../../shared/remote-runtime/serve-supervisor/occd-supervised-update-handoff'
import type { OCCdActivationRecord } from '../../../../main/managed-server/activation/occd-activation-record'
import type { OCCdSlotOptions } from '../../../../main/managed-server/activation/occd-recovery-slot'
import type { OCCdHostTransport } from '../../../../main/managed-server/install/occd-host-transport'
import {
  computeRemoteInstallDir,
  createLocalOCCdHostTransport,
  getRemoteHostPlatform,
  isRemoteInstallComplete,
  OCCD_INSTALL_MODEL,
  readOCCdActivationRecordStrict,
  readRemoteOCCdBuildHash,
  recoverInterruptedOCCdActivation,
  rollBackUnchangedOCCdActivation
} from '../../../../main/managed-server/occd-serve-update-runtime'
import type { RemoteHostPlatform } from '../../../../main/ssh/remote-host/ssh-remote-platform'
import { errorMessage } from '../../../../shared/errors/error-message'
import { isFile, pinnedNodeRuntime } from './serve-occd-pinned-runtime'

export type ResolvedActiveOCCdSlot = Extract<ServeRuntimeSelection, { kind: 'occd' }> & {
  slotDir: string
  nodeSha256: string
  appVersion: string
}

export type SupervisedOCCdBootBlocked = {
  kind: 'blocked'
  code: string
  /** The slot the record names as active, when one could be read. */
  slot: string | null
  /** Another run or a later attempt may clear it; otherwise an operator must. */
  retry: boolean
  diagnostic: string
}

export type SupervisedOCCdBoot =
  | {
      kind: 'base'
      reason:
        | 'not-node-tarball'
        | 'standalone-bun'
        | 'no-active-slot'
        | 'newer-base'
        | 'rolled-back'
    }
  | { kind: 'active'; slot: ResolvedActiveOCCdSlot }
  | SupervisedOCCdBootBlocked

type BootOptions = {
  appRoot: string
  userDataPath: string
  conn: OCCdHostTransport
  host: RemoteHostPlatform
  log?: (line: string) => void
}

type NodeTarball = Extract<OCCdServerTarballManifest, { runtime: 'node' }>

export async function readBaseTarballManifest(
  appRoot: string
): Promise<OCCdServerTarballManifest | null> {
  try {
    const [raw] = await Promise.all([
      readFile(join(appRoot, 'VERSION'), 'utf8'),
      stat(join(appRoot, 'bin', 'occ-ide'))
    ])
    return parseOCCdServerTarballManifest(raw)
  } catch {
    return null
  }
}

function slotOptions(options: BootOptions): OCCdSlotOptions {
  return {
    conn: options.conn,
    host: options.host,
    remoteHome: options.userDataPath,
    userDataDir: options.userDataPath,
    nodePath: process.execPath,
    bindHost: '127.0.0.1',
    port: 0
  }
}

/** Null names what is missing through `onMissing`; a slot is usable only with its pinned Node. */
async function resolveSlot(
  options: BootOptions,
  version: string,
  appVersion: string,
  onMissing: (what: string) => void
): Promise<ResolvedActiveOCCdSlot | null> {
  const slotDir = computeRemoteInstallDir(OCCD_INSTALL_MODEL, options.userDataPath, version)
  const complete = await isRemoteInstallComplete(
    options.conn,
    { ...OCCD_INSTALL_MODEL, requiredArtifacts: () => [...OCCD_TARBALL_CORE_ARTIFACTS] },
    slotDir,
    options.host
  )
  if (!complete) {
    onMissing('a required slot file')
    return null
  }
  const pinned = await pinnedNodeRuntime(options, slotDir)
  if (!pinned) {
    onMissing('its pinned Node runtime')
    return null
  }
  const { runtime, nodeSha256 } = pinned
  return {
    kind: 'occd',
    runtime,
    entry: join(slotDir, OCCD_SERVER_ENTRY_FILENAME),
    version,
    slotDir,
    nodeSha256,
    appVersion
  }
}

/** Reconciles a journal or fence before anything reads the record; only an undo to the base hashes it. */
async function recoverInterruptedActivation(
  options: BootOptions,
  base: NodeTarball
): Promise<SupervisedOCCdBootBlocked | null> {
  const baseDir = join(options.appRoot, 'occd')
  const recovery = await recoverInterruptedOCCdActivation({
    ...slotOptions(options),
    skipIncumbentLaunch: true,
    fallbackIncumbent: async () => ({
      version: base.occdVersion,
      remoteDir: baseDir,
      buildHash: await readRemoteOCCdBuildHash(options, baseDir)
    })
  })
  if (recovery.outcome === 'none') {
    return null
  }
  if (recovery.outcome === 'recovered') {
    options.log?.(
      `[serve] Reconciled an interrupted server update (${recovery.resolution}, active ${recovery.activeVersion ?? 'base tarball'}).`
    )
    return null
  }
  return {
    kind: 'blocked',
    code: recovery.code,
    slot: null,
    retry: recovery.outcome === 'pending',
    diagnostic: `An interrupted server update is not reconciled (${recovery.code}): ${recovery.reason}`
  }
}

async function rollBackUnusableSlot(
  options: BootOptions,
  base: NodeTarball,
  record: OCCdActivationRecord,
  missing: string
): Promise<SupervisedOCCdBoot> {
  const active = record.active ?? ''
  let predecessor: ResolvedActiveOCCdSlot | null = null
  const result = await rollBackUnchangedOCCdActivation(slotOptions(options), {
    activeVersion: active,
    provePredecessor: async (current) => {
      if (current.previous) {
        let lacks = ''
        predecessor = await resolveSlot(
          options,
          current.previous,
          current.previousAppVersion ?? base.appVersion,
          (what) => (lacks = what)
        )
        return predecessor
          ? { runtimeDir: predecessor.slotDir }
          : { refusal: `The previous slot ${current.previous} is missing ${lacks}.` }
      }
      const baseDir = join(options.appRoot, 'occd')
      const recorded = current.previousBase
      if (!recorded) {
        return { refusal: 'The record does not identify the base build this update replaced.' }
      }
      if (
        recorded.occdVersion !== base.occdVersion ||
        recorded.buildHash !== (await readRemoteOCCdBuildHash(options, baseDir))
      ) {
        return {
          refusal: `The base tarball is no longer the ${recorded.occdVersion} build this update replaced.`
        }
      }
      // The launcher hash proves identity, not that the build can still run.
      const present = await Promise.all([
        ...OCCD_TARBALL_CORE_ARTIFACTS.map((artifact) => isFile(join(baseDir, artifact))),
        pinnedNodeRuntime(options, baseDir).then((runtime) => runtime !== null)
      ])
      return present.every(Boolean)
        ? { runtimeDir: baseDir }
        : { refusal: 'The base tarball is missing a file or the pinned Node it needs to run.' }
    }
  })
  if (result.outcome === 'refused') {
    return {
      kind: 'blocked',
      code: result.code,
      slot: active,
      retry: result.retry,
      diagnostic:
        `Active server slot ${active} is missing ${missing} and was not rolled back ` +
        `(${result.code}): ${result.reason} The activation record` +
        `${record.snapshot ? ` and snapshot ${record.snapshot.dirName}` : ''} were left unchanged.`
    }
  }
  options.log?.(
    `[serve] Active server slot ${active} is missing ${missing}; profile state is unchanged, so rolled back to ${result.record.active ?? 'the base tarball'}.`
  )
  return predecessor
    ? { kind: 'active', slot: predecessor }
    : { kind: 'base', reason: 'rolled-back' }
}

export async function selectSupervisedOCCdBoot(
  options: BootOptions
): Promise<SupervisedOCCdBoot> {
  const base = await readBaseTarballManifest(options.appRoot)
  if (base?.runtime !== 'node') {
    return { kind: 'base', reason: base ? 'standalone-bun' : 'not-node-tarball' }
  }
  let record: OCCdActivationRecord
  const target = { conn: options.conn, host: options.host, remoteHome: options.userDataPath }
  try {
    // Checked first: recovery reads the record leniently and may commit over damage.
    await readOCCdActivationRecordStrict(target)
    const interrupted = await recoverInterruptedActivation(options, base)
    if (interrupted) {
      return interrupted
    }
    record = await readOCCdActivationRecordStrict(target)
  } catch (error) {
    return {
      kind: 'blocked',
      code: 'occd_boot_record_unreadable',
      slot: null,
      retry: false,
      diagnostic:
        `The server's activation state could not be read, so nothing was started and no slot was chosen: ${errorMessage(error)} ` +
        'The record, slots and snapshots were left unchanged; repair or remove the record to recover.'
    }
  }
  if (!record.active) {
    return { kind: 'base', reason: 'no-active-slot' }
  }
  const activeApp = record.activeAppVersion
  // Only a provably newer manual tarball outranks a committed slot.
  if (
    activeApp &&
    isValidAppVersion(activeApp) &&
    isValidAppVersion(base.appVersion) &&
    compareAppVersions(activeApp, base.appVersion) < 0
  ) {
    options.log?.(
      `[serve] Base tarball ${base.appVersion} is newer than active slot ${activeApp}; booting the base tarball.`
    )
    return { kind: 'base', reason: 'newer-base' }
  }
  let missing = ''
  const slot = await resolveSlot(
    options,
    record.active,
    activeApp ?? base.appVersion,
    (what) => (missing = what)
  )
  return slot ? { kind: 'active', slot } : rollBackUnusableSlot(options, base, record, missing)
}

/** Updates are supervised on Linux x64/arm64 only; everything else boots as it always has. */
export function selectThisSupervisedOCCdBoot(
  appRoot: string,
  userDataPath: string,
  log: (line: string) => void = (line) => process.stderr.write(`${line}\n`)
): Promise<SupervisedOCCdBoot> {
  if (process.platform !== 'linux' || (process.arch !== 'x64' && process.arch !== 'arm64')) {
    return Promise.resolve({ kind: 'base', reason: 'not-node-tarball' })
  }
  return selectSupervisedOCCdBoot({
    appRoot,
    userDataPath,
    conn: createLocalOCCdHostTransport(),
    host: getRemoteHostPlatform(`linux-${process.arch}`),
    log
  })
}

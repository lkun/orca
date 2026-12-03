import type {
  RemoteServerUpdateRestartImpact,
  RemoteServerUpdaterSnapshot
} from '../../../../../src/shared/remote-runtime/host-catalog/remote-server-update'
import {
  downloadRemoteServerUpdate,
  installRemoteServerUpdate,
  type RemoteServerUpdateStageTransport
} from '../../../../../src/shared/remote-runtime/host-updates/remote-server-update-stages'
import type { RemoteServerUpdateEntry } from '../../../../../src/shared/remote-runtime/host-updates/remote-server-update-entry'
import type { HostClientAcquisition } from '../../../transport/connection/host-client-acquisition-registry'
import type { RpcClientContextValue } from '../../../transport/connection/rpc-client-context-contract'
import type { RpcClient } from '../../../transport/rpc/rpc-client-contract'
import {
  newestImpactRead,
  readHostOCCRestartImpact,
  restartImpactShown,
  startImpactRead
} from './host-occ-restart-impact'
import { claimSnapshotRead, sameSnapshot, startSnapshotRead } from './host-occ-update-snapshot'
import {
  connectedClient,
  hostOCCUpdateKeyOwnedBy,
  hostOCCUpdateTarget,
  readSnapshot,
  stageTransport,
  STATUS_READ_TIMEOUT_MS
} from './host-occ-update-transport'
import { createKeyedUpdateListeners } from './keyed-update-listeners'
import { PHONE_UPDATE_TIMING, startEntry, withoutInstall } from './host-occ-update-entry'

export type HostOCCRestartImpact =
  | { state: 'loading' }
  | { state: 'ready'; impact: RemoteServerUpdateRestartImpact }
  // The host didn't say; the confirm must not read as "nothing stops".
  | { state: 'unknown' }

/** One computer's OCC update as the phone follows it; kept while the app runs, so Hide never stops it. */
export type HostOCCUpdate = {
  /** The computer's updater as last read. */
  snapshot: RemoteServerUpdaterSnapshot | null
  /** The update the phone is running or ran, from Download to back online. */
  entry: RemoteServerUpdateEntry | null
  impact: HostOCCRestartImpact | null
  /** A stage is in flight; a second tap does nothing. */
  busy: boolean
}

const EMPTY: HostOCCUpdate = { snapshot: null, entry: null, impact: null, busy: false }

const hosts = new Map<string, HostOCCUpdate>()
const listeners = createKeyedUpdateListeners()
// One token per computer in use; work for a removed computer holds an old token and writes nothing.
/** Identity only: compared by reference, never read. */
type HostOCCUpdateOwner = Record<string, never>
const owners = new Map<string, HostOCCUpdateOwner>()
function showSnapshot(
  hostId: string,
  owner: HostOCCUpdateOwner,
  readNumber: number,
  snapshot: RemoteServerUpdaterSnapshot
): void {
  if (!claimSnapshotRead(owner, readNumber)) {
    return
  }
  // Reopening Edit computer on an unchanged computer publishes nothing.
  write(
    hostId,
    (update) => (sameSnapshot(update.snapshot, snapshot) ? update : { ...update, snapshot }),
    owner
  )
}

function ownerOf(hostId: string): HostOCCUpdateOwner {
  let owner = owners.get(hostId)
  if (!owner) {
    owner = {}
    owners.set(hostId, owner)
  }
  return owner
}

function write(
  hostId: string,
  next: (update: HostOCCUpdate) => HostOCCUpdate,
  owner: HostOCCUpdateOwner = ownerOf(hostId)
): void {
  if (owners.get(hostId) !== owner) {
    return
  }
  const current = hosts.get(hostId) ?? EMPTY
  const updated = next(current)
  if (updated !== current) {
    hosts.set(hostId, updated)
    listeners.notify([hostId])
  }
}

const read = (hostId: string): HostOCCUpdate => hosts.get(hostId) ?? EMPTY

/** Reads where the computer's updater stands, as Edit computer opens; never starts a check there.
 *  True once it answered. */
export async function readHostOCCUpdate(client: RpcClient, hostId: string): Promise<boolean> {
  const owner = ownerOf(hostId)
  const readNumber = startSnapshotRead(owner)
  try {
    showSnapshot(hostId, owner, readNumber, await readSnapshot(client, STATUS_READ_TIMEOUT_MS))
    return true
  } catch {
    // An older host or a dropped read keeps the last answer; the row then shows the version alone.
    return false
  }
}

/** Holds the computer's connection while a stage runs, so leaving Edit computer never drops the update. */
async function runStage(
  connections: RpcClientContextValue,
  hostId: string,
  stage: (transport: RemoteServerUpdateStageTransport) => Promise<RemoteServerUpdateEntry>
): Promise<RemoteServerUpdateEntry | null> {
  if (read(hostId).busy) {
    return null
  }
  const owner = ownerOf(hostId)
  const holder: HostClientAcquisition = {}
  // A server's calls ride the computer's connection, so that is the one held open.
  const connectionHostId = hostOCCUpdateTarget(hostId).hostId
  connections.acquire(connectionHostId, holder)
  write(hostId, (update) => ({ ...update, busy: true }), owner)
  try {
    return await stage(stageTransport(connections, hostId, () => owners.get(hostId) === owner))
  } finally {
    connections.release(connectionHostId, holder)
    write(hostId, (update) => ({ ...update, busy: false }), owner)
  }
}

const onProgress =
  (hostId: string, owner: HostOCCUpdateOwner) => (entry: RemoteServerUpdateEntry) =>
    write(hostId, (update) => ({ ...update, entry }), owner)

/** Downloads the offered update, or follows one already downloading; then reads what a restart stops. */
export async function downloadHostOCCUpdate(
  connections: RpcClientContextValue,
  hostId: string,
  name: string
): Promise<void> {
  const owner = ownerOf(hostId)
  const { entry, snapshot: known } = read(hostId)
  if (!known) {
    return
  }
  const downloaded = await runStage(connections, hostId, async (transport) => {
    // Another client may have started or finished the download since the screen read it.
    let snapshot = known
    const readNumber = startSnapshotRead(owner)
    try {
      snapshot = await transport.getUpdaterStatus(hostId, STATUS_READ_TIMEOUT_MS)
      showSnapshot(hostId, owner, readNumber, snapshot)
    } catch {
      // The stage itself reports a computer it can't reach.
    }
    const start =
      entry?.phase === 'failed'
        ? { ...withoutInstall(entry), name }
        : startEntry(hostId, name, snapshot)
    const isRelayedServer = hostOCCUpdateTarget(hostId).server !== null
    // Re-check unvetted `available` offers through desktop policy; `downloading`/`downloaded` resume and still enforce policy on `updater.install`.
    const skipRelayedAvailableFrom = isRelayedServer && snapshot.status.state === 'available'
    return downloadRemoteServerUpdate(start, transport, onProgress(hostId, owner), {
      ...(skipRelayedAvailableFrom ? {} : { from: snapshot }),
      timing: PHONE_UPDATE_TIMING
    })
  })
  if (downloaded?.phase === 'current') {
    // Another client got there first; its version is shown now, not when the sheet closes.
    showVerifiedVersion(connections, hostId, owner, downloaded)
  }
  if (downloaded?.phase !== 'downloaded') {
    return
  }
  write(hostId, (update) => ({ ...update, entry: downloaded }), owner)
  await refreshHostOCCRestartImpact(connections, hostId, owner)
}

/** Reads again what a restart would stop, right before the confirm is shown. */
export async function refreshHostOCCRestartImpact(
  connections: RpcClientContextValue,
  hostId: string,
  owner: HostOCCUpdateOwner = ownerOf(hostId)
): Promise<void> {
  // A download that finished as its computer was removed brings nothing back into the store.
  if (owners.get(hostId) !== owner) {
    return
  }
  const readNumber = startImpactRead(owner)
  // Restart stays off until this read lands, so it never confirms against an older list.
  write(hostId, (update) => ({ ...update, impact: { state: 'loading' } }), owner)
  showImpact(hostId, owner, readNumber, await readHostOCCRestartImpact(connections, hostId))
}

/** Only the newest read decides; an older one landing late never puts its list back on the confirm. */
function showImpact(
  hostId: string,
  owner: HostOCCUpdateOwner,
  readNumber: number,
  impact: HostOCCRestartImpact
): void {
  write(
    hostId,
    (update) => (newestImpactRead(owner, readNumber) ? { ...update, impact } : update),
    owner
  )
}

/** Restarts the computer onto its downloaded update, only after the confirm; or waits again for one. */
export async function restartHostOCCUpdate(
  connections: RpcClientContextValue,
  hostId: string
): Promise<void> {
  const owner = ownerOf(hostId)
  const { entry } = read(hostId)
  if (!entry || (entry.phase !== 'downloaded' && !entry.install)) {
    return
  }
  // The list the user accepted with this tap; a sheet reopened meanwhile may refresh the shown one.
  const accepted = read(hostId).impact
  const updated = await runStage(connections, hostId, async (transport) => {
    if (!entry.install) {
      // Anything that would now stop and wasn't on the confirm is shown first, never restarted over.
      const readNumber = startImpactRead(owner)
      const now = await readHostOCCRestartImpact(connections, hostId)
      showImpact(hostId, owner, readNumber, now)
      if (!restartImpactShown(accepted, now)) {
        return entry
      }
    }
    return installRemoteServerUpdate(entry, transport, onProgress(hostId, owner), {
      timing: PHONE_UPDATE_TIMING,
      // A restart already asked for is waited for again, never asked for twice.
      ...(entry.install ? { install: entry.install } : {})
    })
  })
  if (updated?.phase === 'updated') {
    showVerifiedVersion(connections, hostId, owner, updated)
  }
}

/**
 * The version a stage just verified, shown as a status read taken now: it stands even if the read
 * after it fails (the old offer went with the old process), and any read started later replaces it.
 */
function showVerifiedVersion(
  connections: RpcClientContextValue,
  hostId: string,
  owner: HostOCCUpdateOwner,
  verified: RemoteServerUpdateEntry
): void {
  const readNumber = startSnapshotRead(owner)
  const before = read(hostId).snapshot
  if (before && verified.currentVersion) {
    showSnapshot(hostId, owner, readNumber, {
      ...before,
      appVersion: verified.currentVersion,
      runtimeId: verified.runtimeId ?? before.runtimeId,
      status: { state: 'idle' }
    })
  }
  try {
    void readHostOCCUpdate(connectedClient(connections, hostId), hostId)
  } catch {
    // Not connected: the next visit reads it.
  }
}

/** Forgets a removed computer, with every server update followed through it; one under way ends. */
export function forgetHostOCCUpdate(hostId: string): void {
  forgetHostOCCUpdates((key) => hostOCCUpdateKeyOwnedBy(key, hostId), { evenIfBusy: true })
}

/** Forgets followed updates that are gone; a server its list dropped keeps an update under way. */
export function forgetHostOCCUpdates(
  forget: (key: string) => boolean,
  options: { evenIfBusy?: boolean } = {}
): void {
  const removed: string[] = []
  for (const key of owners.keys()) {
    if (forget(key) && (options.evenIfBusy === true || !read(key).busy)) {
      owners.delete(key)
      if (hosts.delete(key)) {
        removed.push(key)
      }
    }
  }
  if (removed.length > 0) {
    listeners.notify(removed)
  }
}

/** Forgets a finished update once its sheet closes (by this phone, or found current); a running one
 *  keeps going. The version it reached was shown when verified, so the status the row shows stays. */
export function settleHostOCCUpdate(hostId: string): void {
  const { busy, entry } = read(hostId)
  if (busy || !entry || (entry.phase !== 'updated' && entry.phase !== 'current')) {
    return
  }
  write(hostId, (update) => ({ ...update, entry: null, impact: null }))
}

/** Drops a failed update whose version the computer has since reached, so a newer offer starts fresh. */
export function discardHostOCCUpdate(hostId: string): void {
  write(hostId, (update) =>
    update.busy || update.entry?.phase !== 'failed'
      ? update
      : { ...update, entry: null, impact: null }
  )
}

/** For the hooks in use-host-occ-update: notified on every change to any followed update. */
export const subscribeHostOCCUpdates = listeners.subscribe

/** For the hooks in use-host-occ-update: notified only when this key's update changes. */
export const subscribeHostOCCUpdate = listeners.subscribeKey

/** One followed update by key, as last written. */
export function readHostOCCUpdateState(key: string): HostOCCUpdate {
  return read(key)
}

/** What opening an update sheet starts: a fresh restart list, or straight to it when already downloaded. */
export function prepareHostOCCUpdateSheet(
  connections: RpcClientContextValue,
  key: string,
  name: string
): void {
  const { entry, snapshot } = read(key)
  // The confirm names what's running now, not when the download finished.
  if (entry?.phase === 'downloaded') {
    void refreshHostOCCRestartImpact(connections, key)
  } else if (!entry && snapshot?.status.state === 'downloaded') {
    void downloadHostOCCUpdate(connections, key, name)
  }
}

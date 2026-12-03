import type { RunRow } from '../db/orchestration-records'
import type { PeerRunRow } from '../db/peer-runs/peer-run-store'
import { isEquivalentPaneKey } from '../db/pane-key-match'
import { currentRunCoordinatorOCCSessionId } from '../db/runs/run-coordinator-occ-session'
import {
  formatOCCSessionAddress,
  type OCCSessionId
} from '../../../../shared/agent-session/identity/occ-session-address'
import type { OrchestrationPartyIdentity as OrchestrationCallerIdentity } from '../../../../shared/orchestration/mailbox/orchestration-party-identity'

/** The part of a caller a Run binding stores and matches. */
export type OrchestrationCoordinatorKey = Pick<
  OrchestrationCallerIdentity,
  'terminalHandle' | 'paneKey' | 'occSessionId'
>

/** A caller the dispatch entry resolved from the OCC session id in its injected environment. */
export type OrchestrationSessionCaller = OrchestrationCallerIdentity &
  Readonly<{
    kind?: undefined
    occSessionId: OCCSessionId
    /** The session record the request came from. */
    sessionId: OCCSessionId
    /** Where the session runs, from its record; `worker-start --worktree current` places here. */
    workspaceId: string
  }>

/** A paired OCC acting as the coordinator of its Run here, as its authenticated frame names it.
 *  Its handle and binding key are its address, which no terminal or session here can have. */
export type OrchestrationPeerCaller = OrchestrationCallerIdentity &
  Readonly<{
    kind: 'peer'
    terminalHandle: string
    paneKey: string
    occSessionId: null
    peerRun: PeerRunRow
  }>

/** The caller the dispatch entry resolved, which wins over any declared handle: a session from
 *  its environment, or a paired OCC from its pairing. */
export type OrchestrationEntryCaller = OrchestrationSessionCaller | OrchestrationPeerCaller

/** The address, and Run binding key, of the paired OCC coordinating a conversation's Run here. */
export function peerCoordinatorAddress(conversationId: string): string {
  return `${PEER_ADDRESS_PREFIX}${conversationId}`
}

const PEER_ADDRESS_PREFIX = 'peer:'

export function isPeerCoordinatorAddress(value: string | null | undefined): boolean {
  return !!value?.startsWith(PEER_ADDRESS_PREFIX)
}

export function peerCoordinatoccller(peerRun: PeerRunRow): OrchestrationPeerCaller {
  const address = peerCoordinatorAddress(peerRun.conversation_id)
  return Object.freeze({
    kind: 'peer',
    address,
    terminalHandle: address,
    paneKey: address,
    occSessionId: null,
    peerRun
  })
}

export function isPeerCaller(
  caller: OrchestrationCallerIdentity | null | undefined
): caller is OrchestrationPeerCaller {
  return !!caller && 'kind' in caller && caller.kind === 'peer'
}

/** The chat session behind a caller; a paired OCC has none here. */
export function sessionCallerOf(
  caller: OrchestrationEntryCaller | undefined
): OrchestrationSessionCaller | undefined {
  return caller?.kind === 'peer' ? undefined : caller
}

/** A caller with neither a pane nor an OCC session id can never be bound to a Run. */
export function hasRunBindingKey(caller: OrchestrationCoordinatorKey): boolean {
  return caller.paneKey !== null || caller.occSessionId !== null
}

/** The one address a party reads mail at and is sent mail at; null for a key naming nobody. */
export function mailboxAddressOf(
  party: Pick<OrchestrationCoordinatorKey, 'terminalHandle' | 'occSessionId'>
): string | null {
  // Workers read mail at their handles, so prefer that address when both identities exist.
  if (party.terminalHandle !== null) {
    return party.terminalHandle
  }
  return party.occSessionId === null ? null : formatOCCSessionAddress(party.occSessionId)
}

/** Who a Run's binding names now; an OCC session id an older binding left behind is not part of it. */
export function runCoordinatorKey(run: RunRow): OrchestrationCoordinatorKey {
  return {
    terminalHandle: run.coordinator_handle,
    paneKey: run.coordinator_pane_key,
    occSessionId: currentRunCoordinatorOCCSessionId(run)
  }
}

export function runBoundToCoordinator(
  run: Pick<
    RunRow,
    | 'coordinator_pane_key'
    | 'coordinator_occ_session_id'
    | 'coordinator_occ_session_id_generation'
    | 'consumer_generation'
  >,
  caller: OrchestrationCoordinatorKey
): boolean {
  if (
    caller.paneKey !== null &&
    run.coordinator_pane_key !== null &&
    isEquivalentPaneKey(run.coordinator_pane_key, caller.paneKey)
  ) {
    return true
  }
  return (
    caller.occSessionId !== null &&
    currentRunCoordinatorOCCSessionId(run) === caller.occSessionId
  )
}

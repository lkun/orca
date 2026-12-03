import {
  isOCCSessionId,
  type OCCSessionId
} from '../../../../../shared/agent-session/identity/occ-session-address'
import {
  clearedInto,
  readAgentSessionRecordStore,
  type AgentSessionRecordReader
} from './structured-session-lineage'

type ClearLineageReader = Pick<
  AgentSessionRecordReader,
  'listRecords' | 'lineageRevision' | 'listClearedFrom' | 'latestClearedFrom'
>

/** Address by the /clear root to preserve Runs and mail; without records, retain the supplied id. */
export function canonicalOCCSessionId(
  occSessionId: OCCSessionId,
  store: ClearLineageReader | null = readAgentSessionRecordStore()
): OCCSessionId {
  return createCanonicalOCCSessionResolver(store)(occSessionId)
}

/** A chat row's OCC session ID: its conversation's /clear root, from one lineage index. */
export function createChatOCCSessionIdResolver(
  store: ClearLineageReader | null = readAgentSessionRecordStore()
): (sessionId: string) => string {
  const root = createCanonicalOCCSessionResolver(store)
  return (sessionId) => (isOCCSessionId(sessionId) ? root(sessionId) : sessionId)
}

/** Clear edges per lineage revision: mail checks ask per message, and must not rescan every record each time. */
const clearEdgesByRevision = new WeakMap<object, ReadonlyMap<string, string>>()

export function createCanonicalOCCSessionResolver(
  store: ClearLineageReader | null
): (id: OCCSessionId) => OCCSessionId {
  if (!store) {
    return (id) => id
  }
  if (store.latestClearedFrom) {
    return (id) =>
      canonicalOCCSessionFromPredecessor(
        id,
        (session) => store.latestClearedFrom!(session) ?? undefined
      )
  }
  if (store.listClearedFrom) {
    return (id) =>
      canonicalOCCSessionFromPredecessor(id, (session) => store.listClearedFrom!(session).at(-1))
  }
  const revision = store.lineageRevision?.()
  let clearedFrom = revision ? clearEdgesByRevision.get(revision) : undefined
  if (!clearedFrom) {
    const edges = new Map<string, string>()
    for (const record of store.listRecords()) {
      const next = clearedInto(record)
      if (next) {
        edges.set(next, record.sessionId)
      }
    }
    clearedFrom = edges
    if (revision) {
      clearEdgesByRevision.set(revision, edges)
    }
  }
  const edges = clearedFrom
  return (id) => canonicalOCCSessionFromEdges(id, edges)
}

export function canonicalOCCSessionFromEdges(
  occSessionId: OCCSessionId,
  clearedFrom: ReadonlyMap<string, string>
): OCCSessionId {
  return canonicalOCCSessionFromPredecessor(occSessionId, (id) => clearedFrom.get(id))
}

function canonicalOCCSessionFromPredecessor(
  occSessionId: OCCSessionId,
  predecessor: (id: string) => string | undefined
): OCCSessionId {
  // The visited set bounds corrupt chains; valid clear lineage is acyclic.
  let root: string = occSessionId
  const earlier = new Set([root])
  let prior = predecessor(root)
  while (prior && !earlier.has(prior)) {
    earlier.add(prior)
    root = prior
    prior = predecessor(root)
  }
  // Record ids are minted as OCC session ids; one that is not cannot name the conversation.
  return isOCCSessionId(root) ? root : occSessionId
}

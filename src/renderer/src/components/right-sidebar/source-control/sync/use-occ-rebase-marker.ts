import { useEffect } from 'react'
import type { GitUpstreamStatus } from '../../../../../../shared/git/status/git-status-types'
import type { SourceControlWorktreeOperationState } from '../panel/use-worktree-operation-state'
import type { OCCRebaseMarker } from '../panel/worktree-operation-store'
import { occRebaseMarkerIsRetired, occRebaseMarkerMatches } from './occ-rebase-marker'

/** After OCC's own rebase, hide Pull/Sync/FF/Push while the branch still diverges from the same tip. */
export function useOCCRebaseMarker({
  branchName,
  operationStore,
  occRebase,
  remoteStatus
}: {
  branchName: string
  operationStore: SourceControlWorktreeOperationState['operationStore']
  occRebase: OCCRebaseMarker | null
  remoteStatus: GitUpstreamStatus | undefined
}): boolean {
  const applies =
    occRebase !== null && occRebaseMarkerMatches(occRebase, branchName, remoteStatus)
  const retired =
    occRebase !== null && occRebaseMarkerIsRetired(occRebase, branchName, remoteStatus)
  // Readings right after the rebase are still pre-rebase ones; only a seen match arms mismatch retirement.
  const promote = applies && occRebase?.state === 'done'
  const matchedBehind = remoteStatus?.behind
  useEffect(() => {
    const current = operationStore.getState().occRebase
    if (retired) {
      operationStore.setState({ occRebase: null })
    } else if (promote && current) {
      operationStore.setState({
        occRebase: { ...current, state: 'active', behind: matchedBehind }
      })
    }
  }, [matchedBehind, operationStore, promote, retired])
  return applies && !retired
}

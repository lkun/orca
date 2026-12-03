import { getAppEnvironment } from '../../../../../shared/app-lifecycle/app-environment'
import {
  getRepoExecutionHostId,
  parseExecutionHostId
} from '../../../../../shared/execution-host/execution-host'

import type { FolderWorkspace } from '../../../../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../../../../shared/project/groups/project-group-types'
import type { ProjectHostSetup } from '../../../../../shared/project/project-types'
import type { OCCdMigrationSourceCutover } from '../../../../../shared/occd-migration/occd-migration-source-cutover'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { SshTarget } from '../../../../../shared/remote-runtime/ssh/ssh-types'
import type { Store } from '../../../loading-store/store'
import {
  occdSourceFolderWorkspaceIds,
  occdSourceTargetIdsForFolder,
  projectGroupBelongsToOCCdSource,
  repoBelongsToOCCdSource
} from './occd-source-ownership'

import { findOCCdMigrationSourceCutoverForTarget } from '../../cutover-journals/occd-migration-cutover-journal'
import {
  withoutWslMovedFolderWorkspaces,
  withoutWslMovedRepos
} from '../../../moving-wsl-projects/quiescence/wsl-move-scope-guard'

export const appUserDataPath = (): string => getAppEnvironment().getPath('userData')

export type CatalogStore = Pick<Store, 'getFolderWorkspaces' | 'getProjectGroups' | 'getRepos'>

/** Hide only retained committed source without later additions; in-flight or unjournaled fences leave source rows visible. */
function isHiddenRetainedSourceTarget(
  userDataPath: string,
  target: Pick<SshTarget, 'id' | 'occdFence'>
): boolean {
  if (!target.occdFence || target.occdFence.sourceChangedAt) {
    return false
  }
  let head: OCCdMigrationSourceCutover | null
  try {
    head = findOCCdMigrationSourceCutoverForTarget(userDataPath, target.id)
  } catch {
    return true // An unreadable journal keeps the host fenced, and so hidden.
  }
  return (
    head !== null &&
    (head.phase === 'destination-committed' ||
      head.phase === 'source-retired' ||
      head.destinationEnvironmentId !== target.occdFence.environmentId)
  )
}

/** Delay journal reads until a host is fenced. */
export function hiddenRetainedSourceTargetIds(
  getUserDataPath: () => string,
  targets: readonly SshTarget[]
): string[] {
  return targets
    .filter(
      (target) => target.occdFence && isHiddenRetainedSourceTarget(getUserDataPath(), target)
    )
    .map((target) => target.id)
}

/** Freeze fenced ssh: partitions: renderer saves could mutate in-flight source or strip retained rows after commit. */
export function isFrozenOCCdSourceSessionPartition(
  store: Pick<Store, 'getSshTarget'>,
  hostId: string | null | undefined
): boolean {
  const parsed = parseExecutionHostId(hostId)
  const fence = parsed?.kind === 'ssh' ? store.getSshTarget(parsed.targetId)?.occdFence : undefined
  return fence !== undefined && !fence.sourceChangedAt
}

export function visibleRepos(
  store: CatalogStore & Pick<Store, 'getSshTargets'>,
  getUserDataPath = appUserDataPath
): Repo[] {
  return reposShownWith(
    store.getRepos(),
    hiddenRetainedSourceTargetIds(getUserDataPath, store.getSshTargets())
  )
}

function reposShownWith(allRepos: Repo[], hiddenTargets: readonly string[]): Repo[] {
  const repos = withoutWslMovedRepos(allRepos)
  if (hiddenTargets.length === 0) {
    return repos
  }
  return repos.filter(
    (repo) => !hiddenTargets.some((targetId) => repoBelongsToOCCdSource(repo, targetId))
  )
}

/** Keep local groups that merely contain host-owned projects. */
export function visibleProjectGroups(
  store: Pick<Store, 'getProjectGroups' | 'getSshTargets'>,
  getUserDataPath = appUserDataPath
): ProjectGroup[] {
  const hidden = hiddenRetainedSourceTargetIds(getUserDataPath, store.getSshTargets())
  const groups = store.getProjectGroups()
  if (hidden.length === 0) {
    return groups
  }
  return groups.filter(
    (group) => !hidden.some((targetId) => projectGroupBelongsToOCCdSource(group, targetId))
  )
}

export function visibleFolderWorkspaces(
  store: CatalogStore & Pick<Store, 'getSshTargets'>,
  getUserDataPath = appUserDataPath
): FolderWorkspace[] {
  const hidden = hiddenRetainedSourceTargetIds(getUserDataPath, store.getSshTargets())
  const folderWorkspaces = withoutWslMovedFolderWorkspaces(store.getFolderWorkspaces())
  if (hidden.length === 0) {
    return folderWorkspaces
  }
  const state = {
    repos: store.getRepos(),
    projectGroups: store.getProjectGroups(),
    folderWorkspaces
  }
  const hiddenIds = new Set(
    hidden.flatMap((targetId) => [...occdSourceFolderWorkspaceIds(state, targetId)])
  )
  return folderWorkspaces.filter((workspace) => !hiddenIds.has(workspace.id))
}

/** One listed folder by id: a keyed read that resolves only this row's host, never the whole catalog's. */
export function visibleFolderWorkspace(
  store: CatalogStore & Pick<Store, 'getFolderWorkspace' | 'getProjectGroup' | 'getSshTargets'>,
  folderWorkspaceId: string,
  getUserDataPath = appUserDataPath
): FolderWorkspace | null {
  const row = store.getFolderWorkspace(folderWorkspaceId)
  if (!row || withoutWslMovedFolderWorkspaces([row]).length === 0) {
    return null
  }
  const fenced = store.getSshTargets().filter((target) => target.occdFence)
  if (fenced.length === 0) {
    return row
  }
  const group = store.getProjectGroup(row.projectGroupId)
  // Why: only legacy rows without a stamped host infer it from the whole group tree and repos.
  const legacy = !parseExecutionHostId(row.executionHostId)
  const owners = occdSourceTargetIdsForFolder(
    {
      repos: legacy ? store.getRepos() : [],
      projectGroups: legacy ? store.getProjectGroups() : group ? [group] : [],
      folderWorkspaces: [row]
    },
    row,
    group?.connectionId
  )
  // Why only owners: other fenced targets' journals can't hide this row.
  const candidates = fenced.filter((target) => owners.includes(target.id))
  return hiddenRetainedSourceTargetIds(getUserDataPath, candidates).length > 0 ? null : row
}

/** Hide setups with their source repo rows so managed server listings do not duplicate same-id setups (#30859). */
export function visibleProjectHostSetups(
  store: CatalogStore & Pick<Store, 'getProjectHostSetups' | 'getSshTargets'>,
  getUserDataPath = appUserDataPath
): ProjectHostSetup[] {
  const setups = store.getProjectHostSetups()
  if (setups.length === 0) {
    return setups
  }
  const hiddenTargets = hiddenRetainedSourceTargetIds(getUserDataPath, store.getSshTargets())
  const allRepos = store.getRepos()
  const shownRepos = reposShownWith(allRepos, hiddenTargets)
  if (hiddenTargets.length === 0 && shownRepos.length === allRepos.length) {
    return setups
  }
  const rowKey = (hostId: string, repoId: string): string => `${hostId}\0${repoId}`
  const shownKeys = new Set(shownRepos.map((repo) => rowKey(getRepoExecutionHostId(repo), repo.id)))
  const hiddenKeys = new Set(
    allRepos
      .map((repo) => rowKey(getRepoExecutionHostId(repo), repo.id))
      .filter((key) => !shownKeys.has(key))
  )
  return setups.filter((setup) => {
    if (setup.repoId && hiddenKeys.has(rowKey(setup.hostId, setup.repoId))) {
      return false
    }
    // Repo-less placeholders have no row to follow, so the hidden host decides for them.
    const host = parseExecutionHostId(setup.hostId)
    return !(host?.kind === 'ssh' && hiddenTargets.includes(host.targetId))
  })
}

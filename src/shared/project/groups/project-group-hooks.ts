import type {
  OCCHooks,
  RepoHookSettings,
  SetupRunPolicy
} from '../../workspace-setup/occ-yaml-hook-types'
import type { SetupConfig } from '../../workspace-setup/hooks/occ-hook-setup-config'
export type GroupHookCheckResult = {
  status?: 'ok' | 'error'
  hasHooks: boolean
  hooks: OCCHooks | null
  mayNeedUpdate: boolean
  unavailable?: 'wsl-distro-stopped' | 'wsl-distro-unverifiable'
  hookSettings?: RepoHookSettings
  setupRunPolicy: SetupRunPolicy
  setupConfig: SetupConfig | null
}

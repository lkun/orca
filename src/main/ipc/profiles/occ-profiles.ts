import { ipcMain } from 'electron'
import type { Store } from '../../persistence/loading-store/store'
import type {
  OCCCloudSignInProgress,
  OCCProfileAuthStatus,
  OCCProfileListResult
} from '../../../shared/occ-profiles/occ-profiles'
import { getOCCProfileListState } from '../../occ-profiles/profile-index-store'
import { isMultiProfileUiEnabled } from '../../occ-profiles/profile-ui-scope'
import type { OCCAccountService } from '../../occ-profiles/occ-account-service'
import { onOCCCloudSessionInvalidated } from '../../occ-profiles/cloud-session/profile-cloud-session-invalidation'
import {
  broadcastOCCProfileAuthStatusChanged,
  broadcastOCCProfileSignInProgressChanged,
  broadcastTeamPolicyChanges
} from './occ-profile-auth-status-broadcast'
import {
  getOCCCloudSignInProgress,
  onOCCCloudSignInProgressChanged
} from '../../occ-profiles/cloud-auth/profile-cloud-sign-in-progress'
import { registerLazyIpcHandleGroup } from '../lazy-ipc-handle-group'
import type { RegisterOCCProfileHandlersOptions } from './occ-profile-action-handlers'

const OCC_PROFILE_ACTION_IPC_CHANNELS = [
  'occProfiles:createLocal',
  'occProfiles:switch',
  'occProfiles:transferProject',
  'occProfiles:findProjectProfiles',
  'occProfiles:connectCurrent',
  'occProfiles:cancelSignIn',
  'occProfiles:createCloudLinked',
  'occProfiles:refreshAuth',
  'occProfiles:signOutCurrent',
  'occProfiles:selectOrg',
  'occProfiles:openCloudConsole'
] as const

const OCC_PROFILE_ORG_MEMBER_IPC_CHANNELS = [
  'occProfiles:orgMembersList',
  'occProfiles:orgMemberInvite',
  'occProfiles:orgInviteRevoke',
  'occProfiles:orgMemberChangeRole',
  'occProfiles:orgMemberRemove'
] as const

const OCC_PROFILE_ACCOUNT_DELETION_IPC_CHANNELS = [
  'occProfiles:accountDeletionPreview',
  'occProfiles:accountDeletionStart'
] as const

export function registerOCCProfileHandlers(
  store: Store,
  occAccount: OCCAccountService,
  options: RegisterOCCProfileHandlersOptions = {}
): void {
  ipcMain.handle('occProfiles:list', (): OCCProfileListResult => ({
    ...getOCCProfileListState(),
    multiProfileUi: isMultiProfileUiEnabled()
  }))

  ipcMain.handle('occProfiles:authStatus', (): OCCProfileAuthStatus =>
    occAccount.getAuthStatus()
  )

  ipcMain.handle('occProfiles:signInProgress', (): OCCCloudSignInProgress | null =>
    getOCCCloudSignInProgress()
  )

  // Push background invalidation; re-entering onAuthMutation would loop into the relay coordinator that just failed.
  onOCCCloudSessionInvalidated(broadcastOCCProfileAuthStatusChanged)
  broadcastTeamPolicyChanges()
  onOCCCloudSignInProgressChanged(broadcastOCCProfileSignInProgressChanged)

  registerLazyIpcHandleGroup(OCC_PROFILE_ACTION_IPC_CHANNELS, async (ipc) => {
    const { registerOCCProfileActionHandlers } = await import('./occ-profile-action-handlers')
    registerOCCProfileActionHandlers(store, occAccount, options, ipc)
  })

  registerLazyIpcHandleGroup(OCC_PROFILE_ORG_MEMBER_IPC_CHANNELS, async (ipc) => {
    const { registerOCCProfileOrgMemberHandlers } =
      await import('./occ-profile-org-members-handlers')
    registerOCCProfileOrgMemberHandlers(ipc)
  })

  registerLazyIpcHandleGroup(OCC_PROFILE_ACCOUNT_DELETION_IPC_CHANNELS, async (ipc) => {
    const { registerOCCProfileAccountDeletionHandlers } =
      await import('./occ-profile-account-deletion-handlers')
    registerOCCProfileAccountDeletionHandlers(occAccount, ipc)
  })
}

import type {
  AccountDeletionPreviewResult,
  AccountDeletionStartArgs,
  AccountDeletionStartResult
} from '../../../shared/occ-profiles/account-deletion'
import type {
  OCCCloudSignInProgress,
  ConnectCurrentOCCProfileResult,
  CreateCloudLinkedOCCProfileArgs,
  CreateCloudLinkedOCCProfileResult,
  CreateLocalOCCProfileArgs,
  CreateLocalOCCProfileResult,
  FindOCCProfileProjectsByPathArgs,
  FindOCCProfileProjectsByPathResult,
  OCCProfileAuthStatus,
  OCCProfileListResult,
  OCCProfileOrgInviteRevokeArgs,
  OCCProfileOrgMemberChangeRoleArgs,
  OCCProfileOrgMemberInviteArgs,
  OCCProfileOrgMemberMutationResult,
  OCCProfileOrgMemberRemoveArgs,
  OCCProfileOrgMembersListArgs,
  OCCProfileOrgMembersListResult,
  RefreshCurrentOCCProfileAuthResult,
  SelectOCCProfileOrgArgs,
  SelectOCCProfileOrgResult,
  SignOutCurrentOCCProfileResult,
  SwitchOCCProfileArgs,
  SwitchOCCProfileResult,
  TransferOCCProfileProjectArgs,
  TransferOCCProfileProjectResult
} from '../../../shared/occ-profiles/occ-profiles'
import type {
  OCCCloudConsoleOpenArgs,
  OCCCloudConsoleOpenResult
} from '../../../shared/occ-cloud-console'

export type OCCProfileApi = {
  /** True when main detected an OS managed policy at birth, before async authStatus resolves. */
  initialManagedDevice?: boolean
  list: () => Promise<OCCProfileListResult>
  authStatus: () => Promise<OCCProfileAuthStatus>
  /** Fires when main changed the stored auth status on its own (e.g. a revoked session). */
  onAuthStatusChanged: (callback: () => void) => () => void
  createLocal: (args?: CreateLocalOCCProfileArgs) => Promise<CreateLocalOCCProfileResult>
  createCloudLinked: (
    args?: CreateCloudLinkedOCCProfileArgs
  ) => Promise<CreateCloudLinkedOCCProfileResult>
  switchProfile: (args: SwitchOCCProfileArgs) => Promise<SwitchOCCProfileResult>
  transferProject: (
    args: TransferOCCProfileProjectArgs
  ) => Promise<TransferOCCProfileProjectResult>
  findProjectProfiles: (
    args: FindOCCProfileProjectsByPathArgs
  ) => Promise<FindOCCProfileProjectsByPathResult>
  connectCurrent: () => Promise<ConnectCurrentOCCProfileResult>
  signInProgress: () => Promise<OCCCloudSignInProgress | null>
  onSignInProgressChanged: (
    callback: (progress: OCCCloudSignInProgress | null) => void
  ) => () => void
  cancelSignIn: () => Promise<void>
  refreshAuth: () => Promise<RefreshCurrentOCCProfileAuthResult>
  signOutCurrent: () => Promise<SignOutCurrentOCCProfileResult>
  selectOrg: (args: SelectOCCProfileOrgArgs) => Promise<SelectOCCProfileOrgResult>
  orgMembersList: (args: OCCProfileOrgMembersListArgs) => Promise<OCCProfileOrgMembersListResult>
  orgMemberInvite: (
    args: OCCProfileOrgMemberInviteArgs
  ) => Promise<OCCProfileOrgMemberMutationResult>
  orgInviteRevoke: (
    args: OCCProfileOrgInviteRevokeArgs
  ) => Promise<OCCProfileOrgMemberMutationResult>
  orgMemberChangeRole: (
    args: OCCProfileOrgMemberChangeRoleArgs
  ) => Promise<OCCProfileOrgMemberMutationResult>
  orgMemberRemove: (
    args: OCCProfileOrgMemberRemoveArgs
  ) => Promise<OCCProfileOrgMemberMutationResult>
  /** Opens a web console page in the system browser, signed in when auth issues a ticket. */
  openCloudConsole: (args: OCCCloudConsoleOpenArgs) => Promise<OCCCloudConsoleOpenResult>
  accountDeletionPreview: () => Promise<AccountDeletionPreviewResult>
  accountDeletionStart: (args: AccountDeletionStartArgs) => Promise<AccountDeletionStartResult>
}

import { ipcMain, type WebContents } from 'electron'
import type { Store } from '../../persistence/loading-store/store'
import { relaunchApp, type AppRelaunchReason } from '../../startup/quit/app-relaunch'
import { quitProcess } from '../../startup/quit/process-quit-request'
import type {
  CreateLocalOCCProfileArgs,
  CreateLocalOCCProfileResult,
  CreateCloudLinkedOCCProfileArgs,
  CreateCloudLinkedOCCProfileResult,
  FindOCCProfileProjectsByPathArgs,
  FindOCCProfileProjectsByPathResult,
  RefreshCurrentOCCProfileAuthResult,
  SwitchOCCProfileArgs,
  SwitchOCCProfileResult,
  TransferOCCProfileProjectArgs,
  TransferOCCProfileProjectResult,
  ConnectCurrentOCCProfileResult,
  SelectOCCProfileOrgArgs,
  SelectOCCProfileOrgResult,
  SignOutCurrentOCCProfileResult
} from '../../../shared/occ-profiles/occ-profiles'
import {
  createLocalOCCProfile,
  getOCCProfileListState,
  setActiveOCCProfile
} from '../../occ-profiles/profile-index-store'
import { initializeNewOCCProfileState } from '../../occ-profiles/storage/new-profile-state'
import { getProfileUserDataPath } from '../../occ-profiles/profile-storage-paths'
import { transferOCCProfileProject } from '../../occ-profiles/project-transfer/profile-project-transfer'
import { transferActiveProfileProject } from '../../occ-profiles/project-transfer/profile-active-transfer'
import { findOCCProfileProjectsByPath } from '../../occ-profiles/catalog/profile-project-presence'
import {
  flushActiveProfileBeforeFileMutation,
  flushActiveProfileBeforeRelaunch
} from '../../occ-profiles/storage/profile-persistence-deadline'
import { normalizeExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { OCCAccountService } from '../../occ-profiles/occ-account-service'
import {
  isOCCCloudConsoleSection,
  type OCCCloudConsoleOpenResult
} from '../../../shared/occ-cloud-console'
import { cancelOCCCloudSignIn } from '../../occ-profiles/cloud-auth/profile-cloud-sign-in-progress'
import { isSignInRequiredByManagedPolicy } from '../../occ-profiles/managed-policy/managed-policy-state'
import { profileIdFromArgs } from './occ-profile-id-arg'
import { transferProjectArgsFromUnknown } from './occ-profile-project-transfer-args'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'

export type RegisterOCCProfileHandlersOptions = {
  onBeforeRelaunch?: () => void | Promise<void>
}

function findProjectsByPathArgsFromUnknown(args: unknown): FindOCCProfileProjectsByPathArgs {
  if (!args || typeof args !== 'object') {
    throw new Error('invalid_occ_profile_project_path')
  }
  const candidate = args as FindOCCProfileProjectsByPathArgs
  const path = typeof candidate.path === 'string' ? candidate.path.trim() : ''
  if (!path) {
    throw new Error('invalid_occ_profile_project_path')
  }
  let executionHostId: FindOCCProfileProjectsByPathArgs['executionHostId'] = null
  if (candidate.executionHostId !== null && candidate.executionHostId !== undefined) {
    if (typeof candidate.executionHostId !== 'string') {
      throw new Error('invalid_occ_profile_project_path')
    }
    executionHostId = normalizeExecutionHostId(candidate.executionHostId)
    if (!executionHostId) {
      throw new Error('invalid_occ_profile_project_path')
    }
  }
  return {
    path,
    connectionId:
      typeof candidate.connectionId === 'string' ? candidate.connectionId.trim() || null : null,
    executionHostId,
    excludeProfileId:
      typeof candidate.excludeProfileId === 'string'
        ? candidate.excludeProfileId.trim() || null
        : null
  }
}

function orgIdFromUnknown(args: unknown): string {
  if (!args || typeof args !== 'object') {
    throw new Error('invalid_occ_profile_org_selection')
  }
  const orgId = (args as SelectOCCProfileOrgArgs).orgId?.trim()
  if (!orgId) {
    throw new Error('invalid_occ_profile_org_selection')
  }
  return orgId
}

function createCloudLinkedProfileArgsFromUnknown(args: unknown): CreateCloudLinkedOCCProfileArgs {
  if (!args || typeof args !== 'object') {
    return {}
  }
  const candidate = args as CreateCloudLinkedOCCProfileArgs
  const orgId = typeof candidate.orgId === 'string' ? candidate.orgId.trim() : undefined
  const name = typeof candidate.name === 'string' ? candidate.name.trim() : undefined
  return {
    ...(orgId ? { orgId } : {}),
    ...(name ? { name } : {})
  }
}

async function runBeforeProfileRelaunch(
  onBeforeRelaunch?: () => void | Promise<void>
): Promise<void> {
  try {
    await onBeforeRelaunch?.()
  } catch (error) {
    console.warn(
      '[occ-profiles] Pre-relaunch cleanup failed; continuing profile switch:',
      error instanceof Error ? error.name : typeof error
    )
  }
}

type ProfileRelaunchReason = Extract<AppRelaunchReason, `profile-${string}`>

function scheduleProfileRelaunch(reason: ProfileRelaunchReason, sender: WebContents): void {
  if (!sender.isDestroyed()) {
    sender.send('app:restart-committed')
  }
  setTimeout(() => {
    relaunchApp(reason)
    // Normal quit preserves renderer scrollback, PTY teardown, stats flush and final daemon checkpoints.
    quitProcess()
  }, 150)
}

export function registerOCCProfileActionHandlers(
  store: Store,
  occAccount: OCCAccountService,
  options: RegisterOCCProfileHandlersOptions = {},
  ipc: IpcHandleRegistrar = ipcMain
): void {
  ipc.handle(
    'occProfiles:createLocal',
    (_event, args?: CreateLocalOCCProfileArgs): CreateLocalOCCProfileResult => {
      if (isSignInRequiredByManagedPolicy()) {
        throw new Error('local_profile_disabled_by_managed_policy')
      }
      const result = createLocalOCCProfile(args)
      initializeNewOCCProfileState(result.profile.id, store.getSettings().telemetry)
      return result
    }
  )

  ipc.handle(
    'occProfiles:switch',
    async (event, args: SwitchOCCProfileArgs): Promise<SwitchOCCProfileResult> => {
      const profileId = profileIdFromArgs(args)
      const current = getOCCProfileListState()
      if (profileId === current.activeProfileId) {
        return { status: 'already-active' }
      }
      if (isSignInRequiredByManagedPolicy()) {
        const target = current.profiles.find((profile) => profile.id === profileId)
        if (!target || target.kind === 'local' || !target.cloud) {
          throw new Error('local_profile_disabled_by_managed_policy')
        }
      }

      // Flush the source profile before switching the startup index; keep its writer alive through relaunch cleanup.
      await flushActiveProfileBeforeRelaunch(store)
      setActiveOCCProfile(profileId)
      await runBeforeProfileRelaunch(options.onBeforeRelaunch)

      scheduleProfileRelaunch('profile-switch', event.sender)

      return { status: 'relaunching' }
    }
  )

  ipc.handle(
    'occProfiles:transferProject',
    async (
      event,
      rawArgs: TransferOCCProfileProjectArgs
    ): Promise<TransferOCCProfileProjectResult> => {
      const args = transferProjectArgsFromUnknown(rawArgs)
      const current = getOCCProfileListState()
      if (args.targetProfileId === current.activeProfileId) {
        throw new Error('active_target_occ_profile_transfer_requires_relaunch')
      }
      if (args.mode === 'move' && args.sourceProfileId === current.activeProfileId) {
        // Finish transfer before relaunch side effects so validation failure cannot strand the app quitting.
        const result = await transferActiveProfileProject(
          args,
          getProfileUserDataPath(),
          store,
          async () => {
            await runBeforeProfileRelaunch(options.onBeforeRelaunch)
            scheduleProfileRelaunch('profile-transfer', event.sender)
          }
        )
        if (result.status === 'transferred') {
          await runBeforeProfileRelaunch(options.onBeforeRelaunch)
          try {
            setActiveOCCProfile(args.targetProfileId)
          } finally {
            // The source has already changed and its writer cannot resume.
            scheduleProfileRelaunch('profile-transfer', event.sender)
          }
          return { ...result, willRelaunch: true }
        }
        return result
      }
      if (args.sourceProfileId !== current.activeProfileId) {
        await store.flushPendingOrThrowAsync({ drainToStableGeneration: false })
        return transferOCCProfileProject(args, getProfileUserDataPath())
      }
      const maintenance = await flushActiveProfileBeforeFileMutation(store)
      try {
        return transferOCCProfileProject(args, getProfileUserDataPath())
      } finally {
        await maintenance.resume()
      }
    }
  )

  ipc.handle(
    'occProfiles:findProjectProfiles',
    (_event, rawArgs: FindOCCProfileProjectsByPathArgs): FindOCCProfileProjectsByPathResult =>
      findOCCProfileProjectsByPath(
        findProjectsByPathArgsFromUnknown(rawArgs),
        getProfileUserDataPath()
      )
  )

  ipc.handle('occProfiles:connectCurrent', (): Promise<ConnectCurrentOCCProfileResult> =>
    occAccount.connect()
  )

  ipc.handle('occProfiles:cancelSignIn', (): void => cancelOCCCloudSignIn())

  ipc.handle(
    'occProfiles:createCloudLinked',
    async (
      _event,
      rawArgs?: CreateCloudLinkedOCCProfileArgs
    ): Promise<CreateCloudLinkedOCCProfileResult> =>
      occAccount.createCloudLinked(createCloudLinkedProfileArgsFromUnknown(rawArgs), (profileId) =>
        initializeNewOCCProfileState(profileId, store.getSettings().telemetry)
      )
  )

  ipc.handle('occProfiles:refreshAuth', (): Promise<RefreshCurrentOCCProfileAuthResult> =>
    occAccount.refreshAuth()
  )

  ipc.handle('occProfiles:signOutCurrent', (): Promise<SignOutCurrentOCCProfileResult> =>
    occAccount.signOut()
  )

  ipc.handle(
    'occProfiles:selectOrg',
    async (_event, rawArgs: SelectOCCProfileOrgArgs): Promise<SelectOCCProfileOrgResult> =>
      occAccount.selectOrg(orgIdFromUnknown(rawArgs))
  )

  ipc.handle(
    'occProfiles:openCloudConsole',
    async (_event, rawArgs: unknown): Promise<OCCCloudConsoleOpenResult> => {
      const section =
        typeof rawArgs === 'object' && rawArgs !== null && 'section' in rawArgs
          ? rawArgs.section
          : undefined
      if (!isOCCCloudConsoleSection(section)) {
        return { status: 'failed', error: 'invalid_occ_cloud_console_section' }
      }
      return occAccount.openConsole(section)
    }
  )
}

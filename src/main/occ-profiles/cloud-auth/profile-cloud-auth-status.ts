import type { OCCProfileAuthStatus } from '../../../shared/occ-profiles/occ-profiles'
import { evaluateManagedAuthGate } from '../../../shared/occ-profiles/occ-managed-auth-gate'
import type { ActiveOCCProfileState } from '../profile-index-store'
import { getManagedPolicyState } from '../managed-policy/managed-policy-state'
import { getOCCCloudAuthConfig, isOCCCloudDevAuthEnabled } from './profile-cloud-auth-config'
import { readCloudSession } from '../cloud-session/profile-cloud-session-owner'
import { sessionBelongsToProfile } from '../cloud-session/profile-cloud-session-identity'

function withManagedGate(status: OCCProfileAuthStatus): OCCProfileAuthStatus {
  const managedGate = evaluateManagedAuthGate(getManagedPolicyState(), status)
  return managedGate ? { ...status, managedGate } : status
}

export function getOCCProfileAuthStatusFromProfile(
  active: ActiveOCCProfileState,
  userDataPath: string
): OCCProfileAuthStatus {
  const configState = getOCCCloudAuthConfig()
  const devAuthEnabled = isOCCCloudDevAuthEnabled()
  const configured = configState.configured || devAuthEnabled
  const cloud = active.profile.cloud
  if (!cloud) {
    return withManagedGate({
      activeProfileId: active.profile.id,
      configured,
      state: configured ? 'local' : 'unconfigured',
      persistence: 'none',
      setupMessage: configured ? undefined : configState.setupMessage
    })
  }

  const session = readCloudSession(active.profile.id, userDataPath)
  if (!configured) {
    return withManagedGate({
      activeProfileId: active.profile.id,
      configured: false,
      state: 'unconfigured',
      persistence: session.status === 'found' ? session.persistence : 'none',
      cloud,
      credentialError:
        session.status === 'decrypt-failed' || session.status === 'unreadable'
          ? session.error
          : undefined,
      setupMessage: configState.setupMessage
    })
  }
  if (session.status === 'found' && !sessionBelongsToProfile(session.session, cloud)) {
    return withManagedGate({
      activeProfileId: active.profile.id,
      configured,
      state: 'reconnect-required',
      persistence: 'none',
      cloud,
      credentialError: 'The saved sign-in belongs to a different OCC account. Sign in again.'
    })
  }
  if (session.status === 'found') {
    return withManagedGate({
      activeProfileId: active.profile.id,
      configured,
      state: 'connected',
      persistence: session.persistence,
      cloud,
      organizations: session.session.organizations,
      capabilities: session.session.capabilities
    })
  }

  return withManagedGate({
    activeProfileId: active.profile.id,
    configured,
    state: 'reconnect-required',
    persistence: 'none',
    cloud,
    credentialError:
      session.status === 'decrypt-failed' || session.status === 'unreadable'
        ? session.error
        : undefined
  })
}

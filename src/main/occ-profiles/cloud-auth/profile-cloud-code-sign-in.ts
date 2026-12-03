import type { ConnectCurrentOCCProfileResult } from '../../../shared/occ-profiles/occ-profiles'
import type { OCCCloudAuthConfig } from './profile-cloud-auth-config'
import { exchangeOCCCloudAuthCode } from './profile-cloud-client'
import { beginCloudConnectAttempt } from './profile-cloud-connect-attempts'
import type { OCCCloudAuthorizationCode } from './profile-cloud-pkce'
import { getCurrentOCCProfileAuthStatus } from './profile-cloud-service'
import {
  commitExchangedCloudSession,
  type CloudSessionCommitGuards
} from '../cloud-session/profile-cloud-session-commit'
import { ensureActiveOCCProfile } from '../profile-index-store'

/** Redeems a code whose browser leg ran on another device; the verifier never left this host. */
export async function signInCurrentOCCProfileWithCode(
  userDataPath: string,
  config: OCCCloudAuthConfig,
  code: OCCCloudAuthorizationCode,
  guards: CloudSessionCommitGuards = {}
): Promise<ConnectCurrentOCCProfileResult> {
  const active = ensureActiveOCCProfile(userDataPath)
  const attempt = beginCloudConnectAttempt()
  const auth = () => getCurrentOCCProfileAuthStatus(userDataPath)
  let exchange: Awaited<ReturnType<typeof exchangeOCCCloudAuthCode>>
  try {
    exchange = await exchangeOCCCloudAuthCode(config, {
      ...code,
      localProfileId: active.profile.id
    })
  } catch (error) {
    return {
      status: 'failed',
      auth: auth(),
      error: error instanceof Error ? error.message : String(error)
    }
  }
  const outcome = await commitExchangedCloudSession({
    config,
    profileId: active.profile.id,
    userDataPath,
    attempt,
    exchange,
    guards
  })
  if (outcome.status === 'cancelled') {
    return { status: 'cancelled', auth: auth() }
  }
  if (outcome.status === 'refused') {
    return { status: 'failed', auth: auth(), error: outcome.error }
  }
  return {
    status: 'connected',
    auth: auth(),
    activeProfileId: outcome.list.activeProfileId,
    profiles: outcome.list.profiles
  }
}

// What a change of agy's own login on this host invalidates: the model lists taken with it and
// the checks that vouched for it.

import { join } from 'node:path'
import type { OCCRuntimeService } from '../../../occ-runtime'
import { antigravityAgyOCCAccountHome } from '../../../../antigravity/antigravity-agy-occ-home'
import { ANTIGRAVITY_CHAT_HOME_FOLDER } from '../../../../antigravity/antigravity-chat-home'
import { agentModelCatalogFingerprint } from '../../../../native-chat/agent-model-catalog/agent-model-catalog-fingerprint'
import { agentModelCatalogStore } from '../../../../native-chat/agent-model-catalog/agent-model-catalog-store'
import { getProfileUserDataPath } from '../../../../occ-profiles/profile-storage-paths'
import {
  noteAgyLoginChanged,
  noteAntigravityAgySignedIn,
  savedChatAuthUsesAgyLogin
} from '../../../../antigravity/antigravity-chat-route'
import {
  antigravityHostCatalogFingerprints,
  forgetAntigravityHostAcpChecks
} from '../../../../antigravity/antigravity-host-acp'
import { sharedAgyLaunchHome } from './antigravity-chat-backend'
import type { AntigravityAccountTarget } from '../../../../../shared/agent-accounts/antigravity/antigravity-account-types'

function antigravityOCCHomeCatalogFingerprints(): string[] {
  const data = getProfileUserDataPath()
  return [
    antigravityAgyOCCAccountHome(data),
    { variable: 'GEMINI_HOME', path: join(data, ANTIGRAVITY_CHAT_HOME_FOLDER) }
  ].map((accountHome) =>
    agentModelCatalogFingerprint({ agent: 'antigravity', accountHome, wslDistro: null })
  )
}

/** What agy's own login served: the model lists taken with it, the chats running on it, and the
 *  checks that vouched for it. The catalog of the HOME chats launch with goes once that is known. */
export function forgetAgyLogin(
  runtime: OCCRuntimeService,
  options?: { signedIn?: boolean }
): void {
  noteAgyLoginChanged()
  if (options?.signedIn) {
    const antigravityChatAuth = runtime.requireStore().getSettings().antigravityChatAuth
    if (savedChatAuthUsesAgyLogin(antigravityChatAuth)) {
      noteAntigravityAgySignedIn({ antigravityChatAuth }, { publish: false })
    }
  }
  const launchHome = sharedAgyLaunchHome(runtime)
  // OCC's homes list with agy's Google login too (Enterprise, the retired server's chats).
  const own = [...antigravityHostCatalogFingerprints(), ...antigravityOCCHomeCatalogFingerprints()]
  agentModelCatalogStore.forgetSeenRows(own)
  agentModelCatalogStore.clearAgentUnavailable('antigravity', 'notSignedIn')
  // A listing started after the change, such as a Refresh, is already the new login's.
  const before = agentModelCatalogStore.runningListings()
  void launchHome.then((home) => {
    const launch = home ? antigravityHostCatalogFingerprints(home) : []
    agentModelCatalogStore.forgetSeenRows(
      launch.filter((key) => !own.includes(key)),
      before
    )
  })
  // The cached answer vouched for the previous login.
  forgetAntigravityHostAcpChecks()
}

export async function syncAntigravityUsageAfterAccountMutation(
  runtime: OCCRuntimeService,
  target: AntigravityAccountTarget
): Promise<void> {
  await runtime
    .getUsageRateLimits?.()
    ?.syncAntigravityAccountsSnapshot(target, { refreshIfActiveChanged: true })
    .catch(() => {})
}

export async function refreshAntigravityUsageAfterSignIn(
  runtime: OCCRuntimeService,
  outgoingAccountId: string | null
): Promise<void> {
  await runtime
    .getUsageRateLimits?.()
    ?.refreshForAntigravityAccountChange(
      { runtime: 'host', wslDistro: null },
      { outgoingAccountId }
    )
    .catch(() => {})
}

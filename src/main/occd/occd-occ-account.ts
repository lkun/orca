import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { botAccountSwitchBlocker } from '../bots/bot-account-switch-blocker'
import { OCCAccountService } from '../occ-profiles/occ-account-service'
import { flushUnsavedCloudSessions } from '../occ-profiles/cloud-session/profile-cloud-session-owner'
import { installOCCServerSignIn, OCCServerSignIn } from '../occ-profiles/occ-server-sign-in'
import { GoogleConnect, installGoogleConnect } from '../google/google-connect'
import type { BotController } from '../bots/bot-controller'
import type { ConnectorCloud } from '../connector-cloud/connector-cloud'
import type { OCCdRelay } from './occd-relay'
import type { BackendServiceCleanup } from '../backend/service-composition'
import { occdServedProfileId } from './occd-served-profile'
import type * as OCCdConnector from './occd-connector'
import { scheduleTeamPolicyRefresh } from '../occ-profiles/cloud-auth/team-policy-refresh'

/** The daemon's relay host and its OCC account, which signs the relay in and out. */
export async function installOCCdRelayAndAccount(
  runtime: Parameters<typeof installOCCdOCCAccount>[0],
  registerCleanup: (cleanup: BackendServiceCleanup) => void
): Promise<OCCdRelay> {
  const { createOCCdRelay } = await import('./occd-relay')
  const relay = createOCCdRelay(registerCleanup)
  installOCCdOCCAccount(runtime, relay, registerCleanup)
  return relay
}

/** The daemon's connector host, loaded on first use like its relay. */
export async function installOCCdConnectorHost(
  ...args: Parameters<typeof OCCdConnector.installOCCdConnector>
): Promise<ReturnType<typeof OCCdConnector.installOCCdConnector>> {
  const { installOCCdConnector } = await import('./occd-connector')
  return installOCCdConnector(...args)
}

/** occd's OCC account: signed in only through a client that relays the code, never a browser here. */
export function installOCCdOCCAccount(
  runtime: {
    bots: Pick<BotController, 'list'>
    serveOCCProfile: (profileId: string) => void
    getConnectorCloud: () => Pick<
      ConnectorCloud,
      'accountChanged' | 'signOutStarted' | 'signOutFinished' | 'signedIn'
    > | null
  },
  relay: Pick<OCCdRelay, 'accountChanged' | 'signOutStarted'>,
  registerCleanup: (cleanup: BackendServiceCleanup) => void,
  /** The profile occd serves, chosen at startup. */
  profileId = occdServedProfileId()
): void {
  if (profileId) {
    runtime.serveOCCProfile(profileId)
  }
  const account = new OCCAccountService({
    openBrowser: async () => {
      throw new Error(
        'This server has no browser. Sign it in from a paired client or `occ auth login`.'
      )
    },
    accountBoundLinks: botAccountSwitchBlocker({
      bots: () => runtime.bots,
      profileId: () => profileId
    }),
    // A sign-out or switch on this server stops its relay and connector at once, as on the desktop.
    hooks: {
      onAuthMutation: () => {
        relay.accountChanged()
        runtime.getConnectorCloud()?.accountChanged()
      },
      onSignedIn: () => runtime.getConnectorCloud()?.signedIn(),
      onBeforeSignOut: () => {
        relay.signOutStarted()
        runtime.getConnectorCloud()?.signOutStarted()
      },
      onAfterSignOut: () => runtime.getConnectorCloud()?.signOutFinished()
    }
  })
  const server = new OCCServerSignIn({ account })
  installOCCServerSignIn(server)
  server.startDailyRefresh()
  registerCleanup(scheduleTeamPolicyRefresh(account))
  // A rotation saved only in memory would be replayed after restart and end the session family.
  getAppEnvironment().onWillQuit(flushUnsavedCloudSessions)
  registerCleanup(() => installOCCServerSignIn(null))
  // No browser here: Google sign-in prints its link and takes the pasted address, or a paired desktop's.
  installGoogleConnect(new GoogleConnect())
  registerCleanup(() => installGoogleConnect(null))
}

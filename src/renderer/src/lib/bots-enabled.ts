// Whether bots are on: the user's setting, unless their OCC Cloud team blocks them. Kept apart from the bot
// catalog so workspace activation and the app rail can read it without importing the catalog (which imports them).
import type { AppState } from '@/store/types'
import {
  isOCCCloudTeamFeatureBlocked,
  OCC_CLOUD_TEAM_POLICY_FLAGS
} from '../../../shared/occ-profiles/occ-cloud-team-policy'

export function selectBotsEnabled(
  state: Pick<AppState, 'settings' | 'occProfileAuthStatus'>
): boolean {
  return (
    state.settings?.botsEnabled !== false &&
    !isOCCCloudTeamFeatureBlocked(state.occProfileAuthStatus, OCC_CLOUD_TEAM_POLICY_FLAGS.bots)
  )
}

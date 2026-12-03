import { OCC_CLOUD_TEAM_POLICY_FLAGS } from '../../shared/occ-profiles/occ-cloud-team-policy'
import { isTeamFeatureBlocked } from '../occ-profiles/cloud-auth/active-team-capabilities'

export function isKeepAwakeBlockedByTeam(): boolean {
  return isTeamFeatureBlocked(OCC_CLOUD_TEAM_POLICY_FLAGS.keepAwake)
}

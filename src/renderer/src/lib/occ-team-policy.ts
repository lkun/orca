import { useAppStore } from '@/store'
import {
  isOCCCloudTeamFeatureBlocked,
  type OCCCloudTeamFeatureFlag
} from '../../../shared/occ-profiles/occ-cloud-team-policy'

export function useOCCTeamFeatureBlocked(flag: OCCCloudTeamFeatureFlag): boolean {
  return useAppStore((state) => isOCCCloudTeamFeatureBlocked(state.occProfileAuthStatus, flag))
}

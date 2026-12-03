import type { OCCCloudTeamPolicy } from './occ-cloud-team-policy'

export type OCCCloudCapabilityFlags = Record<string, boolean>

export type OCCCloudCapabilities = {
  flags: OCCCloudCapabilityFlags
  refreshedAt: number
  teamPolicy?: OCCCloudTeamPolicy
  /** The web console's https origin, as auth advertises it (its ticket URLs land there). */
  consoleOrigin?: string
}

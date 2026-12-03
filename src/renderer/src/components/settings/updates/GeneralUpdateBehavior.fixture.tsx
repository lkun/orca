import type { ComponentFixture } from '../../../component-fixtures/component-fixture'
import { getDefaultSettings } from '../../../../../shared/occ-profiles/constants'
import type { OCCProfileAuthStatus } from '../../../../../shared/occ-profiles/occ-profiles'
import type { OCCCloudTeamPolicy } from '../../../../../shared/occ-profiles/occ-cloud-team-policy'
import { NEXT, about, narrow } from './general-update-settings-test-fixtures'

/** Made-up team sign-in whose policy governs updates. */
function teamAuth(policy: Partial<OCCCloudTeamPolicy>): OCCProfileAuthStatus {
  return {
    activeProfileId: 'fixture-profile',
    configured: true,
    state: 'connected',
    persistence: 'memory-only',
    cloud: {
      cloudProfileId: 'fixture-cloud',
      userId: 'fixture-user',
      email: 'dev@example.com',
      linkedAt: 0
    },
    capabilities: {
      flags: { team_settings: true },
      refreshedAt: 0,
      teamPolicy: { orgIds: ['org-fixture'], ...policy }
    }
  }
}

function withStore(
  fixture: ComponentFixture,
  store: NonNullable<ComponentFixture['store']>
): ComponentFixture {
  return { ...fixture, store: { ...fixture.store, ...store } }
}

/** Background checks off: the delay has nothing to hold back, so it hides. */
export const modeOff = withStore(about({ state: 'idle' }), {
  settings: {
    ...getDefaultSettings('/home/fixture'),
    automaticUpdateMode: 'off',
    automaticUpdates: false
  }
})
export const modeOffNarrow = narrow(modeOff)

/** The team turned updates off: no mode to pick, no delay, and Check is disabled. */
export const teamDisabled = withStore(about({ state: 'idle' }), {
  occProfileAuthStatus: teamAuth({ disableUpdates: true })
})
export const teamDisabledNarrow = narrow(teamDisabled)

const DAY_MS = 24 * 60 * 60 * 1000

/** A release held before the team turned updates off: Skip delay and Check stay visible but off. */
export const teamDisabledHeld = withStore(
  about({
    state: 'not-available',
    delayedUpdate: {
      version: NEXT,
      releasedAt: new Date(Date.now() - 2 * DAY_MS).toISOString(),
      availableAt: new Date(Date.now() + 5 * DAY_MS).toISOString(),
      delayDays: 7
    }
  }),
  { occProfileAuthStatus: teamAuth({ disableUpdates: true }) }
)
export const teamDisabledHeldNarrow = narrow(teamDisabledHeld)

/** The team requires updates: the mode is fixed and the delay stays. */
export const teamRequired = withStore(about({ state: 'not-available' }), {
  occProfileAuthStatus: teamAuth({ forceUpdates: true })
})
export const teamRequiredNarrow = narrow(teamRequired)

import { describe, expect, it } from 'vitest'
import type { OCCProfileCloudSummary } from '../../../../shared/occ-profiles/occ-profiles'
import { appRailAccount } from './AppRailAccountMenu'

const CLOUD: OCCProfileCloudSummary = {
  cloudProfileId: 'c1',
  userId: 'u1',
  email: 'alex@example.com',
  displayName: 'Alex Chen',
  linkedAt: 1
}

describe('appRailAccount', () => {
  it('prefers the display name, then the email, then the fallback', () => {
    expect(appRailAccount(CLOUD, 'OCC account')).toEqual({
      name: 'Alex Chen',
      email: 'alex@example.com',
      initial: 'A'
    })
    expect(appRailAccount({ ...CLOUD, displayName: '  ' }, 'OCC account').name).toBe(
      'alex@example.com'
    )
    expect(appRailAccount(undefined, 'OCC account')).toEqual({
      name: 'OCC account',
      email: undefined,
      initial: 'O'
    })
  })
})

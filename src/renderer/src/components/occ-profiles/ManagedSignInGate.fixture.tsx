import React from 'react'
import { defineFixture } from '../../component-fixtures/component-fixture'
import type { OCCProfileAuthStatus } from '../../../../shared/occ-profiles/occ-profiles'
import { ManagedSignInGate } from './ManagedSignInGate'

const BASE_MANAGED: OCCProfileAuthStatus = {
  activeProfileId: 'local-default',
  configured: true,
  state: 'local',
  persistence: 'none',
  managedGate: {
    managed: true,
    blocked: true,
    reason: 'sign-in-required',
    allowedOrgIds: ['org_acme'],
    ssoDomainHint: 'acme.com',
    offlineGraceHours: 72,
    source: 'macos-mdm'
  }
}

function GateFrame(): React.JSX.Element {
  return (
    <div className="relative h-[460px] w-full bg-background">
      <ManagedSignInGate contained />
    </div>
  )
}

export const signInRequired = defineFixture({
  width: 720,
  store: { occProfileAuthStatus: BASE_MANAGED, occProfileSignInProgress: null },
  render: () => <GateFrame />
})

export const orgMismatch = defineFixture({
  width: 720,
  store: {
    occProfileAuthStatus: {
      ...BASE_MANAGED,
      state: 'connected',
      persistence: 'encrypted',
      cloud: {
        cloudProfileId: 'prof_1',
        userId: 'usr_1',
        email: 'personal@gmail.com',
        linkedAt: 1
      },
      managedGate: {
        ...BASE_MANAGED.managedGate!,
        reason: 'org-mismatch'
      }
    },
    occProfileSignInProgress: null
  },
  render: () => <GateFrame />
})

export const offlineGraceExpired = defineFixture({
  width: 720,
  store: {
    occProfileAuthStatus: {
      ...BASE_MANAGED,
      state: 'connected',
      persistence: 'encrypted',
      cloud: {
        cloudProfileId: 'prof_1',
        userId: 'usr_1',
        email: 'alex@acme.com',
        activeOrgId: 'org_acme',
        linkedAt: 1
      },
      managedGate: {
        ...BASE_MANAGED.managedGate!,
        reason: 'offline-grace-expired'
      }
    },
    occProfileSignInProgress: null
  },
  render: () => <GateFrame />
})

export const policyInvalid = defineFixture({
  width: 720,
  store: {
    occProfileAuthStatus: {
      ...BASE_MANAGED,
      managedGate: {
        ...BASE_MANAGED.managedGate!,
        reason: 'policy-invalid',
        error: 'Invalid allowedOrgIds value in managed policy.'
      }
    },
    occProfileSignInProgress: null
  },
  render: () => <GateFrame />
})

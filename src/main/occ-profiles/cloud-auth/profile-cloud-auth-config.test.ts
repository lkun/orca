import { afterEach, describe, expect, it } from 'vitest'
import { installFakeAppEnvironment } from '../../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import { hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import {
  allowsPlaintextOCCCloudSession,
  getOCCCloudAuthConfig,
  getOCCPushGatewayUrl,
  isOCCCloudDevAuthEnabled
} from './profile-cloud-auth-config'

const DEV_OVERRIDES = {
  OCC_CLOUD_API_URL: 'http://127.0.0.1:8787',
  OCC_CLOUD_CLIENT_ID: 'local-client',
  OCC_CLOUD_DEV_AUTH: '1',
  OCC_CLOUD_ALLOW_PLAINTEXT_SESSION: '1'
}

describe('OCC cloud auth config read from the installed app environment', () => {
  afterEach(() => installFakeAppEnvironment())

  it('refuses dev auth, plaintext sessions and HTTP endpoints in a packaged host', () => {
    installFakeAppEnvironment({ isPackaged: () => true })

    expect(isOCCCloudDevAuthEnabled(DEV_OVERRIDES)).toBe(false)
    expect(allowsPlaintextOCCCloudSession(DEV_OVERRIDES)).toBe(false)
    expect(getOCCCloudAuthConfig(DEV_OVERRIDES)).toEqual({
      configured: false,
      setupMessage: 'OCC Cloud sign-in is not configured for this build.'
    })
    expect(getOCCPushGatewayUrl({ OCC_PUSH_GATEWAY_URL: 'http://127.0.0.1:9000' })).toBe(
      'https://push.onorca.dev'
    )
    expect(getOCCCloudAuthConfig({})).toMatchObject({
      configured: true,
      config: { apiBaseUrl: 'https://login.onorca.dev', clientId: 'orca-desktop' }
    })
  })

  it('allows the dev overrides in an unpackaged host', () => {
    installFakeAppEnvironment({ isPackaged: () => false })

    expect(isOCCCloudDevAuthEnabled(DEV_OVERRIDES)).toBe(true)
    expect(allowsPlaintextOCCCloudSession(DEV_OVERRIDES)).toBe(true)
    expect(getOCCCloudAuthConfig(DEV_OVERRIDES)).toMatchObject({
      configured: true,
      config: { apiBaseUrl: 'http://127.0.0.1:8787', clientId: 'local-client' }
    })
    expect(getOCCCloudAuthConfig({})).toMatchObject({ configured: false })
  })

  it('ignores OCC_CLOUD_* env overrides in a packaged managed host', () => {
    installFakeAppEnvironment({ isPackaged: () => true })

    expect(
      getOCCCloudAuthConfig(
        {
          OCC_CLOUD_API_URL: 'https://spoofed.example.com',
          OCC_CLOUD_CLIENT_ID: 'spoofed-client'
        },
        true,
        true
      )
    ).toMatchObject({
      configured: true,
      config: {
        apiBaseUrl: 'https://login.onorca.dev',
        authorizeEndpoint: 'https://login.onorca.dev/v1/desktop/auth/authorize',
        clientId: 'orca-desktop'
      }
    })
  })

  it('reads as unpackaged when no app environment is installed, as a bare Node import did', () => {
    // Test setup installs a fake environment, and there is no uninstall API.
    Reflect.deleteProperty(globalThis, Symbol.for('occ.host.appEnvironment'))
    expect(hasAppEnvironment()).toBe(false)

    expect(isOCCCloudDevAuthEnabled(DEV_OVERRIDES)).toBe(true)
    expect(getOCCCloudAuthConfig({})).toMatchObject({ configured: false })
  })
})

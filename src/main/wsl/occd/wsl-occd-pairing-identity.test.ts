import { describe, expect, it } from 'vitest'
import {
  PAIRING_OFFER_VERSION,
  type PairingOffer
} from '../../../shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import type { ServeReadiness } from '../../server/serve-readiness'
import { encodePairingOffer } from '../../../shared/remote-runtime/pairing/pairing'
import { OCCdManagedIdentityError } from '../../managed-server/lifecycle/occd-managed-tunnel-identity'
import type { WslOCCdLaunch } from './wsl-occd-launch-contract'
import { resolveWslOCCdPairing } from './wsl-occd-pairing-identity'
import { recoverWslOCCd } from './wsl-occd-liveness-recovery'
import { WslOCCdReconnectBackoff } from './wsl-occd-reconnect-backoff'
import type { WslOCCdConnectionStatus } from './wsl-occd-connection-status'

const readiness: ServeReadiness = {
  runtimeId: 'runtime-new',
  boundEndpoint: null,
  advertisedEndpoint: null,
  managedWslCliReconciliation: 'settled',
  pairing: { available: false, reason: 'disabled_by_operator', guidance: 'enrolled clients only' }
}

const launch: Extract<WslOCCdLaunch, { outcome: 'ready' }> = {
  outcome: 'ready',
  distro: 'Ubuntu',
  distroId: null,
  linuxUser: 'qauser',
  defaultLinuxUser: null,
  port: 6800,
  fullVersion: '1.0.0',
  pid: 42,
  readiness,
  holder: 'spawned'
}

const paired: PairingOffer = {
  v: PAIRING_OFFER_VERSION,
  endpoint: 'ws://127.0.0.1:6800',
  deviceToken: 'token',
  publicKeyB64: 'RRRR'
}

// An unclassified close: what a server with another key answers the pinned token with.
const foreign = async () => ({ verdict: 'foreign' as const, detail: 'socket closed (1006)' })

async function refusal(ready: typeof launch): Promise<unknown> {
  return resolveWslOCCdPairing(ready, 41000, paired, foreign).then(
    () => null,
    (error: unknown) => error
  )
}

// QA repro: a pinned host whose user's key was reset came back as an unsealed `foreign` refusal, so
// liveness retried for ~80 s and ended on the "another OCC may be using that port" text.
describe("a pinned WSL host's foreign answer after its key file changed", () => {
  it('is sealed with the WSL wording only when the key had already changed', async () => {
    const sealed = await refusal({ ...launch, pairedKeyChanged: true })
    expect(sealed).toBeInstanceOf(OCCdManagedIdentityError)
    expect(sealed).toMatchObject({ sealed: true })
    expect(sealed).toHaveProperty(
      'message',
      expect.stringMatching(/^(?!.*another OCC may be using).*Remove the WSL host and add it/s)
    )
    // Without the key fact it may be a restart: unsealed, so liveness still backs off.
    expect(await refusal(launch)).toMatchObject({ sealed: false })
    // A server whose own startup offer names the paired key was not reset, whatever the file says.
    const servesPaired = {
      ...readiness,
      pairing: {
        available: true as const,
        url: encodePairingOffer(paired),
        endpoint: paired.endpoint,
        deviceId: 'device',
        webClientUrl: null,
        scope: 'runtime' as const,
        qr: null
      }
    }
    expect(
      await refusal({ ...launch, pairedKeyChanged: true, readiness: servesPaired })
    ).toMatchObject({ sealed: false })
  })

  it('reaches liveness recovery as failed, with no backoff retry', async () => {
    const sealed = await refusal({ ...launch, pairedKeyChanged: true })
    const published: WslOCCdConnectionStatus[] = []
    let ensures = 0
    const verdict = await recoverWslOCCd(
      {
        distro: 'Ubuntu',
        backoff: new WslOCCdReconnectBackoff(() => 0),
        now: () => 0,
        current: () => true,
        wait: async () => {},
        publish: (status) => void published.push(status),
        ensure: async () => {
          ensures += 1
          throw sealed
        },
        collectCensus: async () => {
          throw new Error('never ready')
        },
        arm: async () => {},
        readRunning: async () => ({ status: 'confirmed', distros: ['Ubuntu'] })
      },
      'occd-exited'
    )
    expect(verdict).toBeNull()
    expect(ensures).toBe(1)
    expect(published.at(-1)).toMatchObject({ state: 'failed' })
  })
})

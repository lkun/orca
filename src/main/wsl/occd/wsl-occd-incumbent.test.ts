import { describe, expect, it, vi } from 'vitest'
import { emptyOCCdActivationRecord } from '../../managed-server/activation/occd-activation-record'
import { CURRENT_OCCD_DAEMON_PROTOCOL } from '../../managed-server/activation/occd-daemon-protocol-crossing'
import { planOCCdUpdate } from '../../managed-server/activation/occd-update-plan'
import { readWslOCCdIncumbent, type WslOCCdIncumbentDependencies } from './wsl-occd-incumbent'

const record = {
  ...emptyOCCdActivationRecord(),
  active: '0.1.0+old',
  activatedAt: '2026-11-01T00:00:00.000Z'
}

// The wake outcomes that leave the incumbent stopped and uncounted.
type Wake = { outcome: 'unverifiable' } | { outcome: 'fenced' }

async function incumbentAfterWake(wake: Wake) {
  const census = vi.fn<WslOCCdIncumbentDependencies['census']>()
  const dependencies: WslOCCdIncumbentDependencies = {
    wake: async () => wake,
    probe: vi.fn(),
    readBuildHash: vi.fn(),
    listen: vi.fn(),
    census
  }
  const incumbent = await readWslOCCdIncumbent(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a refused wake returns before any other context or slot field is read.
    { context: { activationRecord: record } as never, slot: {} as never },
    dependencies
  )
  expect(census).not.toHaveBeenCalled()
  return incumbent
}

// An incumbent OCC never started has no daemon to ask; blaming the daemon hid the real check (#51014).
describe('readWslOCCdIncumbent when the incumbent cannot be woken', () => {
  it.each([false, 'live-terminals', true] as const)(
    'names the inconclusive liveness check, not a silent daemon (force %s)',
    async (force) => {
      const incumbent = await incumbentAfterWake({ outcome: 'unverifiable' })
      expect(incumbent.readiness).toBeNull()
      expect(incumbent.census.liveSessions).toBeNull()
      const plan = planOCCdUpdate({
        record,
        candidateVersion: '0.1.0+new',
        census: incumbent.census,
        candidateDaemonProtocol: CURRENT_OCCD_DAEMON_PROTOCOL,
        force
      })
      expect(plan).toMatchObject({
        action: 'defer',
        code:
          force === true
            ? 'occd_update_daemon_protocol_unverifiable'
            : 'occd_update_terminal_census_unavailable'
      })
      expect(plan).not.toHaveProperty('forceable')
      const reason = 'reason' in plan ? plan.reason : ''
      expect(reason).toContain('could not tell whether occd 0.1.0+old is still running')
      expect(reason).not.toMatch(/terminal daemon did not (answer|report)/)
      expect((await incumbent.recount()).unansweredBecause).toBe(incumbent.census.unansweredBecause)
    }
  )

  it('names a held activation lock', async () => {
    const incumbent = await incumbentAfterWake({ outcome: 'fenced' })
    expect(incumbent.census.unansweredBecause).toContain('activation lock')
  })
})

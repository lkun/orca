import { describe, expect, it } from 'vitest'
import type { OCCdTerminalCensus } from '../../../shared/remote-runtime/occd-lifecycle/occd-terminal-census'
import { emptyOCCdActivationRecord } from '../activation/occd-activation-record'
import { CURRENT_OCCD_DAEMON_PROTOCOL } from '../activation/occd-daemon-protocol-crossing'
import { planOCCdUpdate } from '../activation/occd-update-plan'
import { managedOCCdUpdateForce } from './occd-managed-update-decision'

// What a released occd answers when its daemon never started: no session or in-process count.
const OLDER_SERVER_UNCOUNTED: OCCdTerminalCensus = {
  liveSessions: null,
  startedSinceActivation: null,
  daemonProtocolVersion: null,
  answered: true
}

function planWith(force: ReturnType<typeof managedOCCdUpdateForce>) {
  return planOCCdUpdate({
    record: { ...emptyOCCdActivationRecord(), active: 'v1' },
    candidateVersion: 'v2',
    census: OLDER_SERVER_UNCOUNTED,
    candidateDaemonProtocol: CURRENT_OCCD_DAEMON_PROTOCOL,
    // The candidate proved no daemon alive: the only terminals left run inside occd.
    hostDaemonProtocols: [],
    force
  })
}

describe('managedOCCdUpdateForce', () => {
  it('keeps a bare force (CLI --force) deferring over an uncounted census', () => {
    const force = managedOCCdUpdateForce({ force: true })
    expect(force).toBe('live-terminals')
    expect(planWith(force)).toMatchObject({ action: 'defer', forceable: true })
  })

  it('lets a confirmed force (CLI --force --yes) pass once no daemon is alive', () => {
    const force = managedOCCdUpdateForce({ force: true, endInProcessTerminals: true })
    expect(force).toBe(true)
    expect(planWith(force)).toMatchObject({ action: 'proceed', preservesLiveDaemon: false })
  })

  it('ignores the confirmation without force', () => {
    expect(managedOCCdUpdateForce({ force: false, endInProcessTerminals: true })).toBe(false)
    expect(managedOCCdUpdateForce({ endInProcessTerminals: true })).toBeUndefined()
  })

  it('keeps the desktop Update anyway levels', () => {
    expect(
      managedOCCdUpdateForce({
        force: true,
        pastLiveTerminals: { incumbentVersion: 'v1', uncounted: true }
      })
    ).toBe(true)
    expect(managedOCCdUpdateForce({ pastLiveTerminals: { incumbentVersion: 'v1' } })).toBe(
      'live-terminals'
    )
  })
})

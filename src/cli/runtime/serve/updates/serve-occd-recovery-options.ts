/** The host options a supervisor uses for its own profile, and how it undoes an uncommitted cutover. */
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { errorMessage } from '../../../../shared/errors/error-message'
import type { OCCdCandidateProcess } from '../../../../main/managed-server/activation/occd-foreground-candidate-process'
import type { OCCdIncumbentRecoveryOptions } from '../../../../main/managed-server/activation/occd-incumbent-recovery'
import type { OCCdSlotOptions } from '../../../../main/managed-server/activation/occd-recovery-slot'
import type { OCCdHostTransport } from '../../../../main/managed-server/install/occd-host-transport'
import {
  acquireProfileStateMaintenance,
  initOCCdHeldFenceTokenFile,
  OCCD_HELD_FENCE_TOKENS_FILE_NAME,
  occdCandidateWasLastOwner,
  stopRecordedOCCdCandidate
} from '../../../../main/managed-server/occd-serve-update-runtime'
import type { RemoteHostPlatform } from '../../../../main/ssh/remote-host/ssh-remote-platform'
import { SERVE_CHILD_KILL_AFTER_MS } from './serve-occd-candidate-launch'

type SupervisedProfile = {
  conn: OCCdHostTransport
  host: RemoteHostPlatform
  userDataPath: string
}

export function supervisedOCCdSlotOptions(options: SupervisedProfile): OCCdSlotOptions {
  return {
    conn: options.conn,
    host: options.host,
    remoteHome: options.userDataPath,
    userDataDir: options.userDataPath,
    nodePath: process.execPath,
    bindHost: '127.0.0.1',
    port: 0
  }
}

/**
 * How a supervisor undoes a cutover. Only an uncommitted one is ever undone, and its candidate took
 * no client request and no agent hook, so the snapshot may replace what it wrote while starting,
 * but only while that candidate is provably the last owner the profile had; otherwise changed state
 * keeps the fence. The replacement holds the profile's maintenance admission: no server is admitted during it.
 */
export function supervisedOCCdRecoveryOptions(
  options: SupervisedProfile
): OCCdIncumbentRecoveryOptions {
  return {
    ...supervisedOCCdSlotOptions(options),
    skipIncumbentLaunch: true,
    changedOnlyByCandidate: (candidate) =>
      occdCandidateWasLastOwner(options.userDataPath, candidate),
    stopForegroundCandidate: (candidate) =>
      stopRecordedOCCdCandidate(candidate, SERVE_CHILD_KILL_AFTER_MS),
    holdExclusiveState: async (run) => {
      const reservation = reserveSupervisedProfileState(options.userDataPath)
      let result: Awaited<ReturnType<typeof run>>
      try {
        result = await run()
      } catch (error) {
        reservation.release()
        throw error
      }
      // Still reserved, no server can be admitted: that is not a finished recovery, so the journal and fence stay.
      if (!reservation.release()) {
        throw new Error('The profile reservation taken for the restore could not be removed.')
      }
      return result
    }
  }
}

/** How often the supervisor looks for the candidate's lock before it lets other servers in again. */
const RESERVATION_POLL_MS = 50

/** Reservations whose removal failed, by profile: the next reservation of that profile removes them first. */
const unremovedReservations = new Map<string, { release(): void }>()

/** Admits no server to the profile until released; throws while one is running or an earlier reservation cannot be removed. */
export function reserveSupervisedProfileState(userDataPath: string): {
  /** False while the reservation could not be removed; it then stays held and the next release or reservation retries. */
  release(): boolean
  /** Hands the profile to that candidate without a gap: released only once its instance lock names it. */
  releaseOnceOwnedBy(candidate: OCCdCandidateProcess): void
} {
  unremovedReservations.get(userDataPath)?.release()
  unremovedReservations.delete(userDataPath)
  let maintenance: { release(): void } | null = acquireProfileStateMaintenance(userDataPath)
  // Never throws: a reservation that cannot be removed stays held and keeps every server out.
  const release = (): boolean => {
    try {
      maintenance?.release()
      maintenance = null
      unremovedReservations.delete(userDataPath)
      return true
    } catch (error) {
      unremovedReservations.set(userDataPath, maintenance!)
      process.stderr.write(
        `[serve] The profile reservation could not be released yet: ${errorMessage(error)}\n`
      )
      return false
    }
  }
  const releaseOnceOwnedBy = async (candidate: OCCdCandidateProcess): Promise<void> => {
    while (maintenance && !(await occdCandidateWasLastOwner(userDataPath, candidate))) {
      await delay(RESERVATION_POLL_MS)
    }
    release()
  }
  return { release, releaseOnceOwnedBy: (candidate) => void releaseOnceOwnedBy(candidate) }
}

/** Lets the next supervisor prove a killed one's fence is ownerless after three missed heartbeats (about three minutes), instead of the 20-minute stale window. */
export function rememberSupervisorFenceTokens(userDataPath: string): void {
  initOCCdHeldFenceTokenFile(join(userDataPath, OCCD_HELD_FENCE_TOKENS_FILE_NAME))
}

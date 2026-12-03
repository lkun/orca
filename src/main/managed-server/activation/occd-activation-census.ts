/** Which census an activation may plan on, and when it asks the candidate which daemons are alive. */
import type { OCCdDeployOptions } from '../install/occd-remote-deploy'
import type { OCCdActivationRecord } from './occd-activation-record'
import { planOCCdUpdate, type OCCdUpdateForce } from './occd-update-plan'
import {
  isAnsweredOCCdTerminalCensus,
  type OCCdTerminalCensus,
  UNVERIFIABLE_OCCD_TERMINAL_CENSUS
} from '../../../shared/remote-runtime/occd-lifecycle/occd-terminal-census'
import {
  censusNeedsHostDaemonProtocols,
  CURRENT_OCCD_DAEMON_PROTOCOL
} from './occd-daemon-protocol-crossing'

export type OCCdUpdatePlan = ReturnType<typeof planOCCdUpdate>

export function countedLockedRecord(
  options: Pick<OCCdDeployOptions, 'censusRecord'>,
  record: OCCdActivationRecord
): boolean {
  const counted = options.censusRecord
  return (
    !counted || (counted.active === record.active && counted.activatedAt === record.activatedAt)
  )
}

/** A census of another incumbent cannot authorize stopping this one. */
export function censusForLockedRecord(
  options: Pick<OCCdDeployOptions, 'censusRecord' | 'census'>,
  record: OCCdActivationRecord
): OCCdTerminalCensus {
  return countedLockedRecord(options, record) ? options.census : UNVERIFIABLE_OCCD_TERMINAL_CENSUS
}

/** Old hosts cannot name mixed generations, nor a dead daemon count sessions; the candidate can. */
export function asksCandidateForLiveDaemons(
  census: OCCdTerminalCensus,
  force: OCCdUpdateForce | undefined
): boolean {
  // Only full force probes an uncounted census: a failed probe must not mark a deferred host incompatible.
  return (
    censusNeedsHostDaemonProtocols(census) ||
    (force === true && census.liveSessions === null && isAnsweredOCCdTerminalCensus(census))
  )
}

export function occdUpdatePlanner(
  record: OCCdActivationRecord,
  candidateVersion: string,
  force: OCCdUpdateForce | undefined
): (census: OCCdTerminalCensus, hostDaemonProtocols?: readonly number[]) => OCCdUpdatePlan {
  return (census, hostDaemonProtocols) =>
    planOCCdUpdate({
      record,
      candidateVersion,
      census,
      candidateDaemonProtocol: CURRENT_OCCD_DAEMON_PROTOCOL,
      ...(hostDaemonProtocols ? { hostDaemonProtocols } : {}),
      ...(force !== undefined ? { force } : {})
    })
}

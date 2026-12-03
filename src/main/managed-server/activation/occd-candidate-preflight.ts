import { errorMessage } from '../../../shared/errors/error-message'
import {
  OCCdPreflightUnansweredError,
  preflightInstalledOCCd
} from '../install/occd-remote-preflight'

type OCCdCandidatePreflightFailure = {
  // A failed preflight is remembered as host incompatibility; an unanswered one is retried next connect.
  code: 'occd_candidate_preflight_failed' | 'occd_candidate_preflight_unanswered'
  failure: string
}

/** Preflight before any stop; asked to, the candidate also names the daemon generations under the served data root. */
export async function preflightOCCdCandidate(
  options: Omit<Parameters<typeof preflightInstalledOCCd>[0], 'probeDaemonsUnder'> & {
    userDataDir: string
  },
  probeDaemons: boolean
): Promise<
  { hostDaemonProtocols: readonly number[] | undefined } | OCCdCandidatePreflightFailure
> {
  try {
    const answer = await preflightInstalledOCCd({
      ...options,
      ...(probeDaemons ? { probeDaemonsUnder: options.userDataDir } : {})
    })
    return { hostDaemonProtocols: answer.liveDaemonProtocols ?? undefined }
  } catch (error) {
    options.signal?.throwIfAborted()
    return {
      code:
        error instanceof OCCdPreflightUnansweredError
          ? 'occd_candidate_preflight_unanswered'
          : 'occd_candidate_preflight_failed',
      failure: `Candidate profile preflight failed; the incumbent was not stopped: ${errorMessage(error)}`
    }
  }
}

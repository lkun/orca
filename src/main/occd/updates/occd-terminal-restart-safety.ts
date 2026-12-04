import type { OCCdTerminalCensus } from '../../../shared/remote-runtime/occd-lifecycle/occd-terminal-census'
import {
  assessOCCdLiveDaemonCrossing,
  describeDaemonProtocols,
  type OCCdDaemonProtocolFacts
} from '../../managed-server/activation/occd-daemon-protocol-crossing'
import { collectOCCdTerminalCensus } from '../diagnostics/occd-terminal-census'

/** Refuse an update that would end a terminal: one running in-process, or one whose daemon the candidate cannot attach. */
export async function assertOCCdTerminalRestartSafe(options: {
  targetVersion: string
  candidateDaemonProtocol: OCCdDaemonProtocolFacts | null
  hostDaemonProtocols?: readonly number[] | null
  collectTerminalCensus?: () => Promise<OCCdTerminalCensus>
}): Promise<void> {
  const collectCensus = options.collectTerminalCensus ?? (() => collectOCCdTerminalCensus(0))
  const census = await collectCensus()
  const inProcess = census.inProcessSessions ?? 0
  if (inProcess > 0) {
    throw new Error(
      `${inProcess} terminal${inProcess === 1 ? ' runs' : 's run'} inside the occd process ` +
        'itself because its terminal daemon is degraded or not running. Any restart ends ' +
        `${inProcess === 1 ? 'it' : 'them'}. Close ${inProcess === 1 ? 'it' : 'them'}, then update.`
    )
  }
  const noDaemonStarted =
    census.liveSessions === null &&
    census.inProcessSessions === 0 &&
    Array.isArray(options.hostDaemonProtocols) &&
    options.hostDaemonProtocols.length === 0
  if (noDaemonStarted || census.liveSessions === 0) {
    return
  }
  const unverifiable = `Cannot verify whether active terminal sessions would survive updating to ${options.targetVersion}. Retry once the terminal daemon is healthy or after closing active terminals.`
  if (!options.candidateDaemonProtocol) {
    throw new Error(unverifiable)
  }
  const crossing = assessOCCdLiveDaemonCrossing(
    census,
    options.candidateDaemonProtocol,
    options.hostDaemonProtocols ?? undefined
  )
  if (crossing.state === 'strands-live-terminals') {
    throw new Error(
      `Update ${options.targetVersion} cannot attach live terminal daemon (${describeDaemonProtocols(crossing.unattachable)}). Close active terminals and retry.`
    )
  }
  if (crossing.state === 'unverifiable') {
    throw new Error(unverifiable)
  }
}

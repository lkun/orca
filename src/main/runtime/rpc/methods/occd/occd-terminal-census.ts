import type { z } from 'zod'
import { defineMethod } from '../../core'
import type { OCCRuntimeService } from '../../../occ-runtime'
import {
  OCCD_TERMINAL_CENSUS_METHOD,
  OCCdTerminalCensusParamsSchema,
  type OCCdTerminalCensus
} from '../../../../../shared/remote-runtime/occd-lifecycle/occd-terminal-census'
import { getStructuredAgentSessionHost } from '../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'

const SPAWN_SETTLE_MS = 10_000
const UNVERIFIABLE: OCCdTerminalCensus = {
  liveSessions: null,
  startedSinceActivation: null,
  daemonProtocolVersion: null
}

export const OCCD_TERMINAL_CENSUS_METHODS = [
  defineMethod({
    name: OCCD_TERMINAL_CENSUS_METHOD,
    permission: 'host-admin',
    params: OCCdTerminalCensusParamsSchema,
    handler: async (params, { runtime }) => {
      if (params.closeAdmissionForMs === undefined) {
        return withChatSessions(await countTerminals(params, runtime))
      }
      // Before counting: a terminal admitted after the count would die with the stop, uncounted.
      const admission = runtime.terminalUpdateAdmission
      const admissionClosedUntil = admission.close(
        params.closeAdmissionForMs,
        params.admissionFenceId
      )
      // A spawn admitted before the close may still be starting; count only once it has.
      if (admissionClosedUntil > 0 && !(await admission.waitForSpawnsToSettle(SPAWN_SETTLE_MS))) {
        // The unsettled spawn may be an in-process terminal, so no count of them holds either.
        return { ...UNVERIFIABLE, inProcessSessions: null, admissionClosedUntil }
      }
      return { ...withChatSessions(await countTerminals(params, runtime)), admissionClosedUntil }
    }
  })
]

/** Chats are not terminals, but their providers run inside occd and end with its stop. */
function withChatSessions(census: OCCdTerminalCensus): OCCdTerminalCensus {
  let chatSessions: number | null
  try {
    chatSessions = getStructuredAgentSessionHost()?.chatSessionCount() ?? 0
  } catch {
    chatSessions = null
  }
  return { ...census, chatSessions }
}

async function countTerminals(
  params: z.infer<typeof OCCdTerminalCensusParamsSchema>,
  runtime: Pick<OCCRuntimeService, 'releaseFinishedAutomationRunTerminals'>
): Promise<OCCdTerminalCensus> {
  // Import lazily: daemon modules install xterm's global window and must not contaminate every dispatcher process.
  const { collectOCCdTerminalCensus } =
    await import('../../../../occd/diagnostics/occd-terminal-census')
  if (!params.releaseFinishedAutomationTerminals) {
    return collectOCCdTerminalCensus(params.activatedAt)
  }
  const before = await collectOCCdTerminalCensus(params.activatedAt)
  const released = await runtime.releaseFinishedAutomationRunTerminals()
  return settledCensus(
    () => collectOCCdTerminalCensus(params.activatedAt),
    before.liveSessions === null ? null : before.liveSessions - released
  )
}

/** Closed sessions leave the daemon a moment after the close; wait briefly for the count to drop. */
async function settledCensus(
  collect: () => Promise<OCCdTerminalCensus>,
  expectedAtMost: number | null
): Promise<OCCdTerminalCensus> {
  let census = await collect()
  for (let attempt = 0; attempt < 15 && expectedAtMost !== null; attempt += 1) {
    if (census.liveSessions === null || census.liveSessions <= expectedAtMost) {
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
    census = await collect()
  }
  return census
}

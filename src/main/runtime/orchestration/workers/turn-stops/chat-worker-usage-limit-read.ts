import { getStructuredAgentSessionHost } from '../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'

/** A chat worker's usage-limit stop as OCC's automatic continue sees it. */
export type ChatWorkerUsageLimit = {
  /** OCC still continues the chat by itself. */
  continues: boolean
  resetsAt?: number
  /** When it continues; absent while it waits for its account to show room. */
  continuesAt?: number
  /** A person cancelled the automatic continue for this limit. */
  cancelled?: true
}

/** What a report carries of a limit. `stalledSince`: OCC's promised continue never came; when it stopped. */
export type UsageLimitFacts = Partial<ChatWorkerUsageLimit> & {
  stalledSince?: number
  /** When the first escalation said OCC would continue it. */
  promisedAt?: number
  /** When the next reminder is due if OCC's planned continue never comes. */
  remindAt?: number
  /** OCC may still continue it but could not say when. */
  unconfirmed?: true
}

/** Read for the failed turn: a later or other cut never continues it. Null when unreadable. */
export async function readChatWorkerUsageLimit(
  sessionId: string,
  turnItemId: string
): Promise<ChatWorkerUsageLimit | null> {
  const host = getStructuredAgentSessionHost()
  if (!host) {
    return null
  }
  try {
    const [state, disposition] = await Promise.all([
      host.readUsageLimitContinue(sessionId),
      host.usageLimitContinue.disposition(sessionId, turnItemId)
    ])
    const known = state?.turnItemId === turnItemId ? state : undefined
    const continues = disposition === 'pending'
    return {
      continues,
      ...(known ? { resetsAt: known.resetsAt } : {}),
      ...(continues && known?.state === 'scheduled'
        ? { continuesAt: known.continueAt ?? known.resetsAt }
        : {}),
      ...(known?.state === 'cancelled' ? { cancelled: true as const } : {})
    }
  } catch {
    return null
  }
}

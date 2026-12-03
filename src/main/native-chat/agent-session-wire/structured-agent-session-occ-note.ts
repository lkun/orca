// A note OCC writes into a conversation: its clients show it, its agent is never sent it.

import {
  AGENT_JOURNAL_THREAD_SCOPE,
  type AgentJournalPlainStatusItem
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { StructuredAgentSessionHost } from './host/structured-agent-session-host'
import { structuredAgentSessionConversationFence } from './host/structured-agent-session-provider-child'

/** Writing the same id again revises the note in place. */
export async function writeStructuredAgentSessionOCCNote(
  host: Pick<StructuredAgentSessionHost, 'deps' | 'conversation'>,
  sessionId: string,
  clientMessageId: string,
  body: AgentJournalPlainStatusItem
): Promise<void> {
  const { journal } = await host.conversation(sessionId)
  await journal.appendItem({ provider: 'occ', clientMessageId }, body, {
    fence: structuredAgentSessionConversationFence(host.deps.store, sessionId),
    turnScope: AGENT_JOURNAL_THREAD_SCOPE
  })
}

/** Removes a note written under `clientMessageId`. */
export async function removeStructuredAgentSessionOCCNote(
  host: Pick<StructuredAgentSessionHost, 'deps' | 'conversation'>,
  sessionId: string,
  clientMessageId: string
): Promise<void> {
  const { journal } = await host.conversation(sessionId)
  await journal.appendTombstone(
    { provider: 'occ', clientMessageId },
    { fence: structuredAgentSessionConversationFence(host.deps.store, sessionId) }
  )
}

// A tab for one of a bot's chats in its home, shown without taking focus.
import type { Bot } from '../../shared/bot-types'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { OCCRuntimeService } from '../runtime/occ-runtime'

/** Publishes `sessionId`'s tab in the bot's home, without focus unless `activate`; publishing records it visible, so it
 *  lists under the bot and comes back after a restart. */
export function showBotSessionTab(
  runtime: Pick<OCCRuntimeService, 'publishStructuredAgentSessionTab'>,
  bot: Pick<Bot, 'folderWorkspaceId' | 'agent'>,
  sessionId: string,
  { activate = false }: { activate?: boolean } = {}
): Promise<void> {
  return runtime.publishStructuredAgentSessionTab({
    workspaceId: folderWorkspaceKey(bot.folderWorkspaceId),
    sessionId,
    agent: bot.agent,
    activate
  })
}

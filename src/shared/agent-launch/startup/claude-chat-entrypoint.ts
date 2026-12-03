import { overlayEnvironmentVariables } from '../../shell/launch/environment-overlay'

export const CLAUDE_ENTRYPOINT_ENV = 'CLAUDE_CODE_ENTRYPOINT'
const OCC_CLAUDE_CHAT_ENTRYPOINT = 'occ'

/** Only structured chats own this identity; other Claude processes retain their CLI default. */
export function withOCCClaudeChatEntrypoint(
  env: Readonly<Record<string, string>>,
  platform: NodeJS.Platform
): Record<string, string> {
  return overlayEnvironmentVariables(
    env,
    { [CLAUDE_ENTRYPOINT_ENV]: OCC_CLAUDE_CHAT_ENTRYPOINT },
    platform
  )
}

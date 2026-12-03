import { OCC_AGENT_SESSION_ID_ENV } from '../../../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { CLAUDE_HOOK_PLUGIN_DIR_ENV } from '../../../../shared/agent-hook-listener/providers/claude/claude-hook-plugin'
import { OCC_STRUCTURED_SESSION_ENV } from '../../../../shared/agent-launch/environment/structured-session-marker'
import {
  OCC_SCRUB_SAFE_LAUNCH_ENV,
  OCC_SCRUB_SAFE_PANE_ENV
} from '../../../../shared/agent-hook-listener/transport/agent-hook-scrub-safe-env'

export const AGENT_HOOK_RUNTIME_ENV_KEYS = [
  'OCC_AGENT_HOOK_PORT',
  'OCC_AGENT_HOOK_TOKEN',
  'OCC_AGENT_HOOK_ENV',
  'OCC_AGENT_HOOK_VERSION',
  'OCC_AGENT_HOOK_TRANSPORT',
  'OCC_AGENT_HOOK_ENDPOINT',
  CLAUDE_HOOK_PLUGIN_DIR_ENV,
  // Remove the reverted inherited path still present in older PTYs (#2778).
  'OCC_CLAUDE_AGENT_STATUS_SETTINGS'
] as const

export const AGENT_PANE_HOOK_ENV_KEYS = [
  'OCC_PANE_KEY',
  'OCC_TAB_ID',
  'OCC_WORKTREE_ID',
  'OCC_AGENT_LAUNCH_TOKEN',
  OCC_SCRUB_SAFE_PANE_ENV,
  OCC_SCRUB_SAFE_LAUNCH_ENV,
  ...AGENT_HOOK_RUNTIME_ENV_KEYS
] as const

// Inherited structured-session IDs would make every pane claim the parent orchestration caller.
export const OCC_AGENT_SESSION_CALLER_ENV_KEYS = [
  OCC_AGENT_SESSION_ID_ENV,
  OCC_STRUCTURED_SESSION_ENV
] as const

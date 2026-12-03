/** OCC's Claude status hooks as a plugin folder, for a Claude whose config folder OCC never hooked. */
export const CLAUDE_HOOK_PLUGIN_DIR_ENV = 'OCC_CLAUDE_HOOK_PLUGIN_DIR'

export const CLAUDE_HOOK_PLUGIN_NAME = 'occ-status-hooks'

// Base64 of the fixed `$ProgressPreference='SilentlyContinue'; ` lead every OCC -EncodedCommand hook starts with.
const OCC_ENCODED_HOOK_LEAD =
  'JABQAHIAbwBnAHIAZQBzAHMAUAByAGUAZgBlAHIAZQBuAGMAZQA9ACcAUwBpAGwAZQBuAHQAbAB5AEMAbwBuAHQAaQBuAHUAZQAnADsA'

/** Matches any OCC-managed hook command in a settings file: script paths with either separator (JSON-escaped), the native .exe, encoded PowerShell. */
export const CLAUDE_MANAGED_HOOK_COMMAND_PATTERN = String.raw`\.occ.{1,2}agent-hooks|occ-agent-hook\.exe|-EncodedCommand ${OCC_ENCODED_HOOK_LEAD}`

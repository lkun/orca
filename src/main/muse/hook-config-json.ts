import { readFileSync } from 'node:fs'
import { applyEdits, modify } from 'jsonc-parser'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import { getHookConfigReadFailureKind } from '../agent-hooks/installation/configuration/hook-config-failure'
import type { HookConfigSnapshot } from '../agent-hooks/installation/configuration/hooks-json-read'
import { decodeHooksJsonc } from '../agent-hooks/installation/configuration/hooks-jsonc-read'

// Muse strips nonstandard environment variables from managed hooks unless allowlisted.
export const MUSE_MANAGED_HOOK_ENV_VARS = [
  'OCC_AGENT_HOOK_PORT',
  'OCC_AGENT_HOOK_TOKEN',
  'OCC_AGENT_HOOK_ENV',
  'OCC_AGENT_HOOK_VERSION',
  'OCC_AGENT_HOOK_TRANSPORT',
  'OCC_AGENT_HOOK_ENDPOINT',
  'OCC_PANE_KEY',
  'OCC_TAB_ID',
  'OCC_WORKTREE_ID',
  'OCC_AGENT_LAUNCH_TOKEN',
  // Windows cmd AutoRun may need USERPROFILE or every hook exits 1.
  'USERPROFILE'
] as const

export function hasOCCEnvVars(config: Record<string, unknown>): boolean {
  const names: readonly unknown[] = MUSE_MANAGED_HOOK_ENV_VARS
  const listed = config.managed_hooks_env_vars
  return Array.isArray(listed) && listed.some((name) => names.includes(name))
}

export function parseMuseSettingsText(
  text: string,
  diagnosticName: string
): Record<string, unknown> | null {
  return decodeHooksJsonc(text, diagnosticName, {}).config
}

export function readMuseSettingsSource(
  configPath: string
): HookConfigSnapshot<Record<string, unknown>> {
  let raw: string
  try {
    raw = readFileSync(configPath, 'utf-8')
  } catch (error) {
    if (isDefinitiveAbsence(error)) {
      return { raw: null, config: {} }
    }
    return { raw: null, config: null, failureKind: getHookConfigReadFailureKind(error) }
  }
  return { raw, ...decodeHooksJsonc(raw, 'Muse settings.json', {}) }
}

export function serializeMuseSettings(
  originalText: string | null,
  managedHooksPath: string | undefined
): string {
  if (originalText === null) {
    // Muse rejects new settings without schema_version: 1.
    const config: Record<string, unknown> = { schema_version: 1 }
    if (managedHooksPath !== undefined) {
      config.managed_hooks_path = managedHooksPath
      config.managed_hooks_env_vars = MUSE_MANAGED_HOOK_ENV_VARS
    }
    return `${JSON.stringify(config, null, 2)}\n`
  }
  let text = originalText
  const parsed = parseMuseSettingsText(originalText, 'Muse settings.json')
  if (parsed?.schema_version === undefined) {
    text = applyEdits(
      text,
      modify(text, ['schema_version'], 1, { formattingOptions: { insertSpaces: true, tabSize: 2 } })
    )
  }
  const current = parseMuseSettingsText(text, 'Muse settings.json')
  if (current?.managed_hooks_path !== managedHooksPath) {
    text = applyEdits(
      text,
      modify(text, ['managed_hooks_path'], managedHooksPath, {
        formattingOptions: { insertSpaces: true, tabSize: 2 }
      })
    )
  }
  const existing = current?.managed_hooks_env_vars
  const listed = Array.isArray(existing) ? existing : []
  const occNames: readonly string[] = MUSE_MANAGED_HOOK_ENV_VARS
  // Removal keeps only names the user added; an emptied list goes with OCC's pointer.
  const nextNames =
    managedHooksPath !== undefined
      ? [
          ...new Set([
            ...listed.filter((value): value is string => typeof value === 'string'),
            ...MUSE_MANAGED_HOOK_ENV_VARS
          ])
        ]
      : listed.filter((value) => typeof value !== 'string' || !occNames.includes(value))
  const nextValue = managedHooksPath === undefined && nextNames.length === 0 ? undefined : nextNames
  if (
    (managedHooksPath !== undefined || Array.isArray(existing)) &&
    JSON.stringify(existing) !== JSON.stringify(nextValue)
  ) {
    text = applyEdits(
      text,
      modify(text, ['managed_hooks_env_vars'], nextValue, {
        formattingOptions: { insertSpaces: true, tabSize: 2 }
      })
    )
  }
  return text
}

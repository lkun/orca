import { buildPosixFormHookPostCommand } from '../agent-hooks/installation/scripts/hook-post-command'
import { OCC_AGENT_HOOKS_DISABLED_ENV } from '../../shared/agent-hook-listener/transport/agent-hook-suppression-env'
import { buildPosixScrubSafeEnvRestoreLines } from '../../shared/agent-hook-listener/transport/agent-hook-scrub-safe-env'
import { buildWindowsAgentHookPostCommand } from '../agent-hooks/installation/commands/windows-agent-hook-post-command'
import {
  WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
  buildPosixHookPayloadCapture,
  buildPosixHookSpoolLines,
  buildWindowsHookEnvironmentGuardLines
} from '../agent-hooks/installation/scripts/hook-stdin-contract'

export type CommandCodeManagedScriptTarget = 'local' | 'posix'

export function buildCommandCodeManagedScript(
  target: CommandCodeManagedScriptTarget = 'local'
): string {
  if (target === 'local' && process.platform === 'win32') {
    return [
      '@echo off',
      'setlocal DisableDelayedExpansion',
      `if "%${OCC_AGENT_HOOKS_DISABLED_ENV}%"=="1" exit /b 0`,
      // The pane may still carry a port and token from before OCC restarted.
      WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
      'if "%OCC_AGENT_HOOK_TOKEN%"=="" if not "%OCC_AGENT_HOOK_PORT%"=="" call :sourceEndpointByPort',
      ...buildWindowsHookEnvironmentGuardLines(),
      buildWindowsAgentHookPostCommand('command-code'),
      'exit /b 0',
      ':sourceEndpointByPort',
      'if not defined APPDATA exit /b 0',
      // CALL reparses arguments, so pass paths through variables and read the port without a child cmd.
      'set "OCC_COMMAND_CODE_ENDPOINT_DIR=%APPDATA%\\occ-dev\\agent-hooks"',
      'call :scanEndpointDir',
      // Per-worktree profiles live one level down; FOR /R needs a literal root.
      'if not defined OCC_AGENT_HOOK_TOKEN if exist "%APPDATA%\\occ-dev-wt" for /d %%D in ("%APPDATA%\\occ-dev-wt\\*") do (',
      '  set "OCC_COMMAND_CODE_ENDPOINT_DIR=%%~fD\\agent-hooks"',
      '  call :scanEndpointDir',
      ')',
      'set "OCC_COMMAND_CODE_ENDPOINT_DIR=%APPDATA%\\occ\\agent-hooks"',
      'call :scanEndpointDir',
      'exit /b 0',
      ':scanEndpointDir',
      'if defined OCC_AGENT_HOOK_TOKEN exit /b 0',
      'if exist "%OCC_COMMAND_CODE_ENDPOINT_DIR%" for /r "%OCC_COMMAND_CODE_ENDPOINT_DIR%" %%F in (endpoint.cmd) do if exist "%%~fF" (',
      '  set "OCC_COMMAND_CODE_ENDPOINT_FILE=%%~fF"',
      // A candidate can be locked or disappear between enumeration and FOR /F.
      '  call :maybeSourceEndpoint 2>nul',
      ')',
      'exit /b 0',
      ':maybeSourceEndpoint',
      'if defined OCC_AGENT_HOOK_TOKEN exit /b 0',
      'for /f "usebackq tokens=1,* delims==" %%K in ("%OCC_COMMAND_CODE_ENDPOINT_FILE%") do if "%%K"=="set OCC_AGENT_HOOK_PORT" if "%%L"=="%OCC_AGENT_HOOK_PORT%" call "%%OCC_COMMAND_CODE_ENDPOINT_FILE%%" 2>nul',
      'exit /b 0',
      ''
    ].join('\r\n')
  }

  return [
    '#!/bin/sh',
    // Command Code strips TOKEN-named variables from hook env; pane identity survives.
    ...buildPosixScrubSafeEnvRestoreLines(),
    ...buildPosixHookPayloadCapture(),
    `if [ "\${${OCC_AGENT_HOOKS_DISABLED_ENV}:-}" = 1 ]; then exit 0; fi`,
    ...buildPosixHookSpoolLines('command-code'),
    '__occ_read_ancestor_var() {',
    '  __occ_name="$1"',
    '  __occ_pid="${PPID:-}"',
    '  while [ -n "$__occ_pid" ] && [ "$__occ_pid" != "0" ] && [ "$__occ_pid" != "1" ]; do',
    '    __occ_env=""',
    '    if [ -r "/proc/$__occ_pid/environ" ]; then',
    '      __occ_env=$(tr "\\000" "\\n" < "/proc/$__occ_pid/environ" 2>/dev/null)',
    '    fi',
    '    if [ -z "$__occ_env" ]; then',
    '      __occ_env=$(ps eww -p "$__occ_pid" -o command= 2>/dev/null | tr " " "\\n")',
    '    fi',
    // A scrubbed hook may recover identity, but must never cross a background launch.
    `    if printf '%s\\n' "$__occ_env" | grep -qx '${OCC_AGENT_HOOKS_DISABLED_ENV}=1'; then return 1; fi`,
    '    __occ_value=$(printf "%s\\n" "$__occ_env" | sed -n "s/^${__occ_name}=//p" | head -n 1)',
    '    if [ -n "$__occ_value" ]; then',
    '      printf "%s\\n" "$__occ_value"',
    '      return 0',
    '    fi',
    '    __occ_pid=$(ps -o ppid= -p "$__occ_pid" 2>/dev/null | tr -d " ")',
    '  done',
    '  return 1',
    '}',
    '__occ_fill_token_from_ancestor() {',
    '  __occ_value=$(__occ_read_ancestor_var OCC_AGENT_HOOK_TOKEN) || return 0',
    '  [ -n "$__occ_value" ] && export "OCC_AGENT_HOOK_TOKEN=$__occ_value"',
    '}',
    '__occ_endpoint_value() {',
    '  __occ_endpoint_name="$1"',
    '  __occ_endpoint_path="$2"',
    '  sed -n "s/^${__occ_endpoint_name}=//p" "$__occ_endpoint_path" 2>/dev/null | head -n 1',
    '}',
    '__occ_fill_from_endpoint_file() {',
    '  __occ_endpoint_path="$1"',
    '  [ -r "$__occ_endpoint_path" ] || return 0',
    '  __occ_endpoint_port=$(__occ_endpoint_value OCC_AGENT_HOOK_PORT "$__occ_endpoint_path")',
    '  if [ -n "${OCC_AGENT_HOOK_PORT:-}" ] && [ -n "$__occ_endpoint_port" ] && [ "$__occ_endpoint_port" != "$OCC_AGENT_HOOK_PORT" ]; then',
    '    if [ "$__occ_endpoint_path" = "${OCC_AGENT_HOOK_ENDPOINT:-}" ]; then OCC_AGENT_HOOK_ENDPOINT=; fi',
    '    return 0',
    '  fi',
    '  for __occ_endpoint_name in OCC_AGENT_HOOK_PORT OCC_AGENT_HOOK_TOKEN OCC_AGENT_HOOK_ENV OCC_AGENT_HOOK_VERSION; do',
    '    eval "__occ_current=\\${$__occ_endpoint_name:-}"',
    '    [ -z "$__occ_current" ] || continue',
    '    __occ_endpoint_value=$(__occ_endpoint_value "$__occ_endpoint_name" "$__occ_endpoint_path")',
    '    [ -n "$__occ_endpoint_value" ] && export "$__occ_endpoint_name=$__occ_endpoint_value"',
    '  done',
    '}',
    'if [ -n "$OCC_AGENT_HOOK_ENDPOINT" ] && [ -r "$OCC_AGENT_HOOK_ENDPOINT" ]; then',
    '  __occ_fill_from_endpoint_file "$OCC_AGENT_HOOK_ENDPOINT"',
    'fi',
    '# Recover stripped token metadata by matching the preserved loopback port.',
    'if [ -z "$OCC_AGENT_HOOK_TOKEN" ] && [ -n "$OCC_AGENT_HOOK_PORT" ]; then',
    '  for endpoint in \\',
    '    "$HOME/Library/Application Support/occ-dev/agent-hooks"/*/endpoint.env \\',
    '    "$HOME/Library/Application Support/occ-dev/agent-hooks/endpoint.env" \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/occ-dev/agent-hooks"/*/endpoint.env \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/occ-dev/agent-hooks/endpoint.env" \\',
    '    "$HOME/Library/Application Support/occ-dev-wt"/*/agent-hooks/*/endpoint.env \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/occ-dev-wt"/*/agent-hooks/*/endpoint.env \\',
    '    "$HOME/Library/Application Support/occ/agent-hooks/endpoint.env" \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/occ/agent-hooks/endpoint.env"; do',
    '    [ -r "$endpoint" ] || continue',
    '    endpoint_port=$(sed -n "s/^OCC_AGENT_HOOK_PORT=//p" "$endpoint" | head -n 1)',
    '    if [ "$endpoint_port" = "$OCC_AGENT_HOOK_PORT" ]; then',
    '      __occ_fill_from_endpoint_file "$endpoint"',
    '      OCC_AGENT_HOOK_ENDPOINT="$endpoint"',
    '      break',
    '    fi',
    '  done',
    'fi',
    // Last resort for hosts without an endpoint file: read only the token from the parent TUI.
    'if [ -z "$OCC_AGENT_HOOK_TOKEN" ] && [ -n "$OCC_PANE_KEY" ] && [ -n "$OCC_AGENT_HOOK_PORT" ]; then',
    '  OCC_AGENT_HOOK_ENDPOINT=',
    '  __occ_fill_token_from_ancestor',
    'fi',
    'if [ -z "$OCC_AGENT_HOOK_PORT" ] || [ -z "$OCC_AGENT_HOOK_TOKEN" ] || [ -z "$OCC_PANE_KEY" ]; then',
    '  spool_hook_event',
    '  exit 0',
    'fi',
    // Bound stalled posts and keep payloads and tokens off curl argv.
    ...buildPosixFormHookPostCommand({
      pathname: '/hook/command-code',
      includeLaunchToken: true,
      dataUrlencodeFields: [
        'paneKey=${OCC_PANE_KEY}',
        'tabId=${OCC_TAB_ID}',
        'worktreeId=${OCC_WORKTREE_ID}',
        'env=${OCC_AGENT_HOOK_ENV}',
        'version=${OCC_AGENT_HOOK_VERSION}'
      ],
      suffix: ' >/dev/null 2>&1 || spool_hook_event'
    }),
    'exit 0',
    ''
  ].join('\n')
}

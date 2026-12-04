import type { AgentHookSource } from '../../../../shared/agent-hook-listener/transport/agent-hook-relay'
import { OCC_HOOK_RAW_JSON_TRANSPORT } from '../../../../shared/agent-hook-listener/configuration/agent-hook-types'
import { AGENT_HOOK_METADATA_CACHE_DIR } from '../../../../shared/agent-hook-listener/transport/agent-hook-spool'
import {
  escapeCurlConfigValueLines,
  posixCurlCommand,
  resolveCurlFdLine,
  resolveEndpointCurlConfigLines
} from './posix-hook-curl-config'

export {
  buildPosixFormHookPostCommand,
  posixCurlCommand,
  type PosixFormHookPostOptions
} from './posix-hook-curl-config'

const PACK_HOOK_METADATA = `printf '%s\\037%s\\037%s\\037%s\\037%s\\037%s' "$OCC_PANE_KEY" "$OCC_TAB_ID" "$OCC_AGENT_LAUNCH_TOKEN" "$OCC_WORKTREE_ID" "$OCC_AGENT_HOOK_ENV" "$OCC_AGENT_HOOK_VERSION" | base64 | tr -d '\\n'`

/** Defines the pane's file in the endpoint's metadata cache: `occ_hook_cache_file` names it,
 *  `occ_hook_cache_read` reads its two lines (packed header, agent process) and `occ_hook_cache_write`
 *  replaces it; and `occ_hook_pack_metadata`, which reuses the packed header and sibling `.curl` config
 *  while every input matches. */
export function buildPosixHookMetadataCacheLines(): string[] {
  return [
    'occ_hook_cache_file() {',
    '  occ_hook_cache_path=',
    // A stale variable must not create state for an absent OCC installation.
    '  [ -r "${OCC_AGENT_HOOK_ENDPOINT:-}" ] || return 1',
    '  occ_hook_cache_id=$OCC_PANE_KEY',
    // Name it like the spool file, which may sit on a Windows drive under WSL.
    '  while :; do case "$occ_hook_cache_id" in *[/:]*) occ_hook_cache_id="${occ_hook_cache_id%%[/:]*}_${occ_hook_cache_id#*[/:]}" ;; *) break ;; esac; done',
    `  occ_hook_cache_path="\${OCC_AGENT_HOOK_ENDPOINT%/*}/${AGENT_HOOK_METADATA_CACHE_DIR}/pane-$occ_hook_cache_id"`,
    '}',
    // Older scripts read only the first line, and rewrite the file without the second.
    'occ_hook_cache_read() {',
    '  occ_hook_cache_line= occ_hook_cache_agent=',
    '  [ -r "$occ_hook_cache_path" ] || return 0',
    '  { IFS= read -r occ_hook_cache_line; IFS= read -r occ_hook_cache_agent; } 2>/dev/null < "$occ_hook_cache_path"',
    '}',
    'occ_hook_cache_write() {',
    '  [ -d "${1%/*}" ] || mkdir -m 700 "${1%/*}" 2>/dev/null || return 0',
    '  umask 077',
    // Rename so a concurrent event never reads half a line; a failed write must not leave the old lines.
    // `true`, not `:`: a failed redirect on a special builtin exits a POSIX shell.
    `  printf '%s\\n' "$2" \${3:+"$3"} 2>/dev/null > "$1.$$" && mv -f "$1.$$" "$1" 2>/dev/null || { true 2>/dev/null > "$1"; [ ! -e "$1.$$" ] || rm -f "$1.$$" 2>/dev/null; }`,
    '}',
    'occ_hook_meta_curl_write() {',
    '  [ -d "${1%/*}" ] || mkdir -m 700 "${1%/*}" 2>/dev/null || return 1',
    '  umask 077',
    // Keep packed metadata (which embeds launchToken) in an owner-only curl config off argv.
    `  printf 'header = "X-OCC-Agent-Hook-Meta: %s"\\n' "$2" 2>/dev/null > "$1.curl.$$" && mv -f "$1.curl.$$" "$1.curl" 2>/dev/null || { rm -f "$1.curl" "$1.curl.$$" 2>/dev/null; return 1; }`,
    '}',
    'occ_hook_pack_metadata() {',
    // Length prefixes keep different inputs from forming the same key.
    '  occ_hook_meta_key="${#OCC_PANE_KEY}:$OCC_PANE_KEY ${#OCC_TAB_ID}:$OCC_TAB_ID ${#OCC_AGENT_LAUNCH_TOKEN}:$OCC_AGENT_LAUNCH_TOKEN ${#OCC_WORKTREE_ID}:$OCC_WORKTREE_ID ${#OCC_AGENT_HOOK_ENV}:$OCC_AGENT_HOOK_ENV ${#OCC_AGENT_HOOK_VERSION}:$OCC_AGENT_HOOK_VERSION"',
    '  occ_hook_meta_file= occ_hook_meta_curl= occ_hook_cache_agent=',
    '  if occ_hook_cache_file; then',
    '    occ_hook_meta_file=$occ_hook_cache_path',
    '    occ_hook_cache_read',
    '    occ_hook_metadata=${occ_hook_cache_line%% *}',
    '    if [ -n "$occ_hook_metadata" ] && [ "${occ_hook_cache_line#* }" = "$occ_hook_meta_key" ]; then',
    '      occ_hook_meta_curl_line=',
    '      [ ! -r "$occ_hook_meta_file.curl" ] || { IFS= read -r occ_hook_meta_curl_line; } 2>/dev/null < "$occ_hook_meta_file.curl"',
    '      if [ "$occ_hook_meta_curl_line" = "header = \\"X-OCC-Agent-Hook-Meta: $occ_hook_metadata\\"" ] || occ_hook_meta_curl_write "$occ_hook_meta_file" "$occ_hook_metadata"; then',
    '        occ_hook_meta_curl="$occ_hook_meta_file.curl"',
    '      fi',
    '      return 0',
    '    fi',
    '  fi',
    `  occ_hook_metadata=$(${PACK_HOOK_METADATA}) && [ -n "$occ_hook_metadata" ] || return 1`,
    '  if [ -n "$occ_hook_meta_file" ]; then',
    // Write .curl before the cache key so a concurrent hit on the new key never observes an older .curl.
    '    if occ_hook_meta_curl_write "$occ_hook_meta_file" "$occ_hook_metadata"; then',
    '      occ_hook_meta_curl="$occ_hook_meta_file.curl"',
    '    fi',
    '    occ_hook_cache_write "$occ_hook_meta_file" "$occ_hook_metadata $occ_hook_meta_key" "$occ_hook_cache_agent"',
    '  fi',
    '  return 0',
    '}'
  ]
}

type PosixAgentHookPostOptions = {
  curlCommand?: string
  indent?: string
  decisionHeaderVar?: string
  /** Take the header from `buildPosixHookMetadataCacheLines` instead of packing it every event. */
  cachedMetadata?: boolean
  /** Convert -K config paths via wslpath when curlCommand may resolve to Windows curl.exe under WSL. */
  windowsCurlFallback?: boolean
}

export function buildPosixAgentHookPostCommand(
  source: AgentHookSource,
  options: PosixAgentHookPostOptions = {}
): string[] {
  const rawCurlCommand = options.curlCommand ?? 'curl'
  const curlCommand = posixCurlCommand(rawCurlCommand)
  const indent = options.indent ?? '  '
  // Only Claude's and Codex's scripts capture this; the host checks the attachment before trusting it.
  const tmux = source === 'claude' || source === 'codex'
  // Names the decision format the script prints; absent, OCC never waits on plugins.
  const decisionLine = options.decisionHeaderVar
    ? `-H "X-OCC-Hook-Decision: \${${options.decisionHeaderVar}:-}" \\`
    : null
  const url = `"http://127.0.0.1:\${OCC_AGENT_HOOK_PORT}/hook/${source}"`
  const packMetadata = options.cachedMetadata
    ? ['  occ_hook_pack_metadata && {']
    : [`  occ_hook_metadata=$(${PACK_HOOK_METADATA}) &&`, '  [ -n "$occ_hook_metadata" ] && {']

  const rawJsonInvoke = (
    cfgFlags: readonly string[],
    lineIndent: string,
    prefix = '',
    suffix = ''
  ): string[] => [
    `${lineIndent}${prefix}printf '%s' "$payload" | ${curlCommand} -sS -X POST ${url} \\`,
    `${lineIndent}${indent}--connect-timeout "\${connect_timeout:-0.5}" --max-time "\${max_time:-1.5}" \\`,
    `${lineIndent}${indent}--noproxy "127.0.0.1" \\`,
    ...cfgFlags.map((flag) => `${lineIndent}${indent}${flag} \\`),
    `${lineIndent}${indent}-H "Content-Type: application/json" \\`,
    `${lineIndent}${indent}-H "X-OCC-Agent-Hook-Meta-Encoding: base64" \\`,
    `${lineIndent}${indent}-H "X-OCC-Agent-Process: \${occ_agent_process:-}" \\`,
    ...(tmux ? [`${lineIndent}${indent}-H "X-OCC-Tmux-Pane: \${occ_tmux_pane:-}" \\`] : []),
    ...(decisionLine ? [`${lineIndent}${indent}${decisionLine}`] : []),
    `${lineIndent}${indent}--data-binary @-${suffix}`
  ]

  const formInvoke = (
    cfgFlags: readonly string[],
    lineIndent: string,
    prefix = '',
    suffix = ''
  ): string[] => [
    `${lineIndent}${prefix}printf '%s' "$payload" | ${curlCommand} -sS -X POST ${url} \\`,
    `${lineIndent}${indent}--connect-timeout "\${connect_timeout:-0.5}" --max-time "\${max_time:-1.5}" \\`,
    `${lineIndent}${indent}--noproxy "127.0.0.1" \\`,
    ...cfgFlags.map((flag) => `${lineIndent}${indent}${flag} \\`),
    `${lineIndent}${indent}-H "Content-Type: application/x-www-form-urlencoded" \\`,
    ...(decisionLine ? [`${lineIndent}${indent}${decisionLine}`] : []),
    `${lineIndent}${indent}--data-urlencode "paneKey=\${OCC_PANE_KEY}" \\`,
    `${lineIndent}${indent}--data-urlencode "tabId=\${OCC_TAB_ID}" \\`,
    `${lineIndent}${indent}--data-urlencode "worktreeId=\${OCC_WORKTREE_ID}" \\`,
    `${lineIndent}${indent}--data-urlencode "env=\${OCC_AGENT_HOOK_ENV}" \\`,
    `${lineIndent}${indent}--data-urlencode "version=\${OCC_AGENT_HOOK_VERSION}" \\`,
    `${lineIndent}${indent}--data-urlencode "agentProcess=\${occ_agent_process:-}" \\`,
    ...(tmux ? [`${lineIndent}${indent}--data-urlencode "tmuxPane=\${occ_tmux_pane:-}" \\`] : []),
    `${lineIndent}${indent}--data-urlencode "payload@-"${suffix}`
  ]

  const rawJsonWindowsBranch = options.windowsCurlFallback
    ? [
        `    case ${rawCurlCommand} in`,
        '      (*.exe)',
        '        occ_win_tok_cfg= occ_win_meta_cfg= occ_win_tmp_cfg=',
        '        [ -z "$occ_hook_token_cfg" ] || occ_win_tok_cfg=$(wslpath -w "$occ_hook_token_cfg" 2>/dev/null || true)',
        '        [ -z "${occ_hook_meta_curl:-}" ] || [ ! -r "$occ_hook_meta_curl" ] || occ_win_meta_cfg=$(wslpath -w "$occ_hook_meta_curl" 2>/dev/null || true)',
        '        if [ -n "$occ_win_tok_cfg" ] && [ -n "$occ_win_meta_cfg" ]; then',
        ...rawJsonInvoke(['-K "$occ_win_tok_cfg"', '-K "$occ_win_meta_cfg"'], '          '),
        '        else',
        ...escapeCurlConfigValueLines('occ_curl_tok', '"$OCC_AGENT_HOOK_TOKEN"', '          '),
        '          umask 077',
        '          occ_win_tmp_cfg=$(mktemp "${TMPDIR:-/tmp}/.occ-hook-curl.XXXXXX" 2>/dev/null) &&',
        `          printf 'header = "X-OCC-Agent-Hook-Token: %s"\\nheader = "X-OCC-Agent-Hook-Meta: %s"\\n' "$occ_curl_tok" "$occ_hook_metadata" > "$occ_win_tmp_cfg" 2>/dev/null &&`,
        '          occ_win_tmp_path=$(wslpath -w "$occ_win_tmp_cfg" 2>/dev/null) &&',
        ...rawJsonInvoke(['-K "$occ_win_tmp_path"'], '          '),
        '          occ_win_rc=$?',
        '          [ -z "$occ_win_tmp_cfg" ] || rm -f "$occ_win_tmp_cfg" 2>/dev/null || :',
        '          (exit "$occ_win_rc")',
        '        fi',
        '        ;;',
        '      (*)'
      ]
    : []

  const rawJsonPosixIndent = options.windowsCurlFallback ? '        ' : '    '
  const rawJsonPosixBody = options.cachedMetadata
    ? [
        `${rawJsonPosixIndent}if [ -n "$occ_hook_token_cfg" ] && [ -n "\${occ_hook_meta_curl:-}" ] && [ -r "$occ_hook_meta_curl" ]; then`,
        ...rawJsonInvoke(
          ['-K "$occ_hook_token_cfg"', '-K "$occ_hook_meta_curl"'],
          `${rawJsonPosixIndent}  `
        ),
        `${rawJsonPosixIndent}else`,
        resolveCurlFdLine(`${rawJsonPosixIndent}  `),
        ...escapeCurlConfigValueLines(
          'occ_curl_tok',
          '"$OCC_AGENT_HOOK_TOKEN"',
          `${rawJsonPosixIndent}  `
        ),
        ...rawJsonInvoke(
          ['-K "$occ_curl_fd"'],
          `${rawJsonPosixIndent}  `,
          `printf 'header = "X-OCC-Agent-Hook-Token: %s"\\nheader = "X-OCC-Agent-Hook-Meta: %s"\\n' "$occ_curl_tok" "$occ_hook_metadata" | { `,
          '; } 3<&0'
        ),
        `${rawJsonPosixIndent}fi`
      ]
    : [
        resolveCurlFdLine(rawJsonPosixIndent),
        ...escapeCurlConfigValueLines(
          'occ_curl_tok',
          '"$OCC_AGENT_HOOK_TOKEN"',
          rawJsonPosixIndent
        ),
        ...rawJsonInvoke(
          ['-K "$occ_curl_fd"'],
          rawJsonPosixIndent,
          `printf 'header = "X-OCC-Agent-Hook-Token: %s"\\nheader = "X-OCC-Agent-Hook-Meta: %s"\\n' "$occ_curl_tok" "$occ_hook_metadata" | { `,
          '; } 3<&0'
        )
      ]

  const formWindowsBranch = options.windowsCurlFallback
    ? [
        `  case ${rawCurlCommand} in`,
        '    (*.exe)',
        ...escapeCurlConfigValueLines('occ_curl_tok', '"$OCC_AGENT_HOOK_TOKEN"', '      '),
        ...escapeCurlConfigValueLines(
          'occ_curl_launch',
          '"${OCC_AGENT_LAUNCH_TOKEN:-}"',
          '      '
        ),
        '      umask 077',
        '      occ_win_tmp_cfg=$(mktemp "${TMPDIR:-/tmp}/.occ-hook-curl.XXXXXX" 2>/dev/null) &&',
        `      printf 'header = "X-OCC-Agent-Hook-Token: %s"\\ndata-urlencode = "launchToken=%s"\\n' "$occ_curl_tok" "$occ_curl_launch" > "$occ_win_tmp_cfg" 2>/dev/null &&`,
        '      occ_win_tmp_path=$(wslpath -w "$occ_win_tmp_cfg" 2>/dev/null) &&',
        ...formInvoke(['-K "$occ_win_tmp_path"'], '      '),
        '      occ_win_rc=$?',
        '      [ -z "$occ_win_tmp_cfg" ] || rm -f "$occ_win_tmp_cfg" 2>/dev/null || :',
        '      (exit "$occ_win_rc")',
        '      ;;',
        '    (*)'
      ]
    : []

  const formPosixIndent = options.windowsCurlFallback ? '      ' : '  '
  const formPosixBody = [
    resolveCurlFdLine(formPosixIndent),
    ...escapeCurlConfigValueLines('occ_curl_tok', '"$OCC_AGENT_HOOK_TOKEN"', formPosixIndent),
    ...escapeCurlConfigValueLines(
      'occ_curl_launch',
      '"${OCC_AGENT_LAUNCH_TOKEN:-}"',
      formPosixIndent
    ),
    ...formInvoke(
      ['-K "$occ_curl_fd"'],
      formPosixIndent,
      `printf 'header = "X-OCC-Agent-Hook-Token: %s"\\ndata-urlencode = "launchToken=%s"\\n' "$occ_curl_tok" "$occ_curl_launch" | { `,
      '; } 3<&0'
    )
  ]

  return [
    `if [ "\${OCC_AGENT_HOOK_TRANSPORT:-}" = "${OCC_HOOK_RAW_JSON_TRANSPORT}" ] && command -v base64 >/dev/null 2>&1 && command -v tr >/dev/null 2>&1; then`,
    ...packMetadata,
    ...(options.cachedMetadata || options.windowsCurlFallback
      ? resolveEndpointCurlConfigLines('    ')
      : []),
    ...rawJsonWindowsBranch,
    ...rawJsonPosixBody,
    ...(options.windowsCurlFallback ? ['        ;;', '    esac'] : []),
    '  }',
    'else',
    ...formWindowsBranch,
    ...formPosixBody,
    ...(options.windowsCurlFallback ? ['      ;;', '  esac'] : []),
    'fi'
  ]
}

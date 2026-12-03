/** Capture before OCC inserts its managed-script shell. */
export const HOOK_PARENT_CAPTURE = 'OCC_HOOK_AGENT_PID="${PPID:-}"; export OCC_HOOK_AGENT_PID; '

const DARWIN_PS_CAPTURE = [
  '    occ_agent_cmdline=$(exec /bin/ps -p "$occ_agent_pid" -o ppid=,args= 2>/dev/null)',
  '    occ_agent_cmdline=${occ_agent_cmdline#"${occ_agent_cmdline%%[! ]*}"}',
  '    occ_agent_ppid=${occ_agent_cmdline%% *}',
  '    occ_agent_cmdline=${occ_agent_cmdline#* }',
  '    occ_agent_cmdline=${occ_agent_cmdline#"${occ_agent_cmdline%%[! ]*}"}',
  // Match the shell on argv[0] only: an agent's prompt in its args can quote this wrapper.
  '    case "${occ_agent_cmdline%% *}" in sh|*/sh|dash|*/dash|bash|*/bash|zsh|*/zsh)',
  '      case "$occ_agent_cmdline" in *OCC_HOOK_AGENT_PID=*)',
  '        case "$occ_agent_ppid" in ""|0|1|*[!0-9]*) ;; *) occ_agent_pid=$occ_agent_ppid ;; esac ;; esac ;; esac',
  // Match the host probe's timezone when comparing local-time lstart strings.
  '    occ_agent_start=$(TZ=UTC0 LC_ALL=C exec /bin/ps -p "$occ_agent_pid" -o lstart= 2>/dev/null)',
  '    occ_agent_start=${occ_agent_start#"${occ_agent_start%%[! ]*}"}',
  '    occ_agent_start=${occ_agent_start%"${occ_agent_start##*[! ]}"}',
  '    [ -z "$occ_agent_start" ] || occ_agent_process="{\\"pid\\":$occ_agent_pid,\\"platform\\":\\"darwin\\",\\"startTime\\":\\"$occ_agent_start\\"}"'
]

/** Linux reads /proc; macOS needs ps. With `reuseOnToolEvents`, a tool event (`occ_hook_tool_event`, set by
 *  `buildPosixClaudeDecisionModeLines`) takes the pane's last ps answer for the same PID and launch; every other
 *  event asks ps again, and each Claude process sends SessionStart first, so a reused PID never inherits an old
 *  answer. Needs `buildPosixHookMetadataCacheLines` first. */
export function buildHookProcessCapture(options: { reuseOnToolEvents?: boolean } = {}): string[] {
  const darwin = options.reuseOnToolEvents
    ? [
        '    occ_agent_cache= occ_agent_cached= occ_agent_header= occ_agent_key="$occ_agent_pid ${#OCC_AGENT_LAUNCH_TOKEN}:${OCC_AGENT_LAUNCH_TOKEN:-}"',
        // The pane's header cache file holds the record as its second line.
        '    if occ_hook_cache_file; then',
        '      occ_agent_cache=$occ_hook_cache_path',
        '      occ_hook_cache_read',
        '      occ_agent_header=$occ_hook_cache_line occ_agent_cached=$occ_hook_cache_agent',
        '    fi',
        `    case "\${occ_hook_tool_event:-}:$occ_agent_cached" in "1:$occ_agent_key {\\"pid\\":$occ_agent_pid,\\"platform\\":\\"darwin\\",\\"startTime\\":\\""?*'"}') occ_agent_process=\${occ_agent_cached#"$occ_agent_key "} ;; esac`,
        '    if [ -z "$occ_agent_process" ]; then',
        ...DARWIN_PS_CAPTURE.map((line) => `  ${line}`),
        // Only the hook's own caller (an unwrapped shell's PID is new on every run), only into a file the header
        // cache made, and never over another live agent sharing the pane, which would evict it on every switch.
        '      occ_agent_owner=${occ_agent_cached%% *}',
        '      case "$occ_agent_owner" in ""|*[!0-9]*|"$occ_agent_pid") ;; *) ! kill -0 "$occ_agent_owner" 2>/dev/null || occ_agent_cache= ;; esac',
        // A failed ps empties the record, so a later tool event can't reuse another process's answer.
        '      occ_agent_record=${occ_agent_process:+"$occ_agent_key $occ_agent_process"}',
        '      [ ! -f "$occ_agent_cache" ] || [ "$occ_agent_pid" != "${OCC_HOOK_AGENT_PID:-}" ] || [ "$occ_agent_cached" = "$occ_agent_record" ] || occ_hook_cache_write "$occ_agent_cache" "$occ_agent_header" "$occ_agent_record"',
        '    fi'
      ]
    : DARWIN_PS_CAPTURE
  return [
    'occ_agent_process= occ_agent_pid="${OCC_HOOK_AGENT_PID:-}"',
    // Field 2 after the command name is ppid; field 20 is the start time in clock ticks since boot.
    'occ_agent_stat_fields() { occ_agent_ppid=${2-}; occ_agent_start=${20-}; }',
    '[ -z "${OCC_PANE_KEY:-}" ] || case "$occ_agent_pid" in ""|*[!0-9]*) ;; *)',
    '  if [ -r "/proc/$occ_agent_pid/stat" ]; then',
    '    occ_agent_stat= occ_agent_line= occ_agent_boot= occ_agent_start= occ_agent_ppid= occ_agent_cmdline=',
    // Read to EOF: a command name may contain a newline, and the strip below takes the last ") ".
    '    while IFS= read -r occ_agent_line || [ -n "$occ_agent_line" ]; do occ_agent_stat="$occ_agent_stat$occ_agent_line "; occ_agent_line=; done 2>/dev/null < "/proc/$occ_agent_pid/stat"',
    '    occ_agent_stat_fields ${occ_agent_stat##*) }',
    // agy runs hooks via `sh -c`; a shell that forks for it leaves $PPID on that short-lived wrapper.
    '    case "${occ_agent_stat%%) *}" in *" (sh"|*" (dash"|*" (bash"|*" (zsh")',
    '      while IFS= read -r occ_agent_line || [ -n "$occ_agent_line" ]; do occ_agent_cmdline="$occ_agent_cmdline$occ_agent_line "; occ_agent_line=; done 2>/dev/null < "/proc/$occ_agent_pid/cmdline"',
    '      case "$occ_agent_cmdline" in *OCC_HOOK_AGENT_PID=*)',
    '        case "$occ_agent_ppid" in ""|0|1|*[!0-9]*) ;; *)',
    '          if [ -r "/proc/$occ_agent_ppid/stat" ]; then',
    '            occ_agent_pid=$occ_agent_ppid occ_agent_stat= occ_agent_line= occ_agent_start=',
    '            while IFS= read -r occ_agent_line || [ -n "$occ_agent_line" ]; do occ_agent_stat="$occ_agent_stat$occ_agent_line "; occ_agent_line=; done 2>/dev/null < "/proc/$occ_agent_pid/stat"',
    '            occ_agent_stat_fields ${occ_agent_stat##*) }',
    '          fi ;; esac ;; esac ;; esac',
    '    IFS= read -r occ_agent_boot 2>/dev/null < /proc/sys/kernel/random/boot_id',
    '    case "$occ_agent_start" in ""|*[!0-9]*) ;; *)',
    '      [ -z "$occ_agent_boot" ] || occ_agent_process="{\\"pid\\":$occ_agent_pid,\\"platform\\":\\"linux\\",\\"startTime\\":\\"$occ_agent_boot:$occ_agent_start\\"}" ;; esac',
    // Bash sets OSTYPE on macOS; other shells still ask uname.
    '  elif case "${OSTYPE-}" in darwin*) ;; *) [ "$(uname -s 2>/dev/null)" = Darwin ] ;; esac; then',
    ...darwin,
    '  fi ;;',
    'esac',
    ...buildHookTmuxPaneCapture()
  ]
}

/** A tmux pane's own server, socket and pane id: a hook from inside tmux names a conversation its
 *  server, not the OCC pane, keeps alive; also a lookup hint for the host's attachment check. */
export function buildHookTmuxPaneCapture(): string[] {
  return [
    'occ_tmux_pane=',
    'case "${TMUX_PANE:-}" in %[0-9]*) [ -z "${TMUX:-}" ] || occ_tmux_pane="$TMUX_PANE ${TMUX%,*,*}" ;; esac',
    '[ "$occ_tmux_pane" != "${OCC_INHERITED_TMUX:-}" ] || occ_tmux_pane='
  ]
}

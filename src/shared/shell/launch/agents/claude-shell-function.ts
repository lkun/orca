import {
  OCC_IMAGE_PROTOCOL_ENV,
  OCC_IMAGE_PROTOCOL_VALUE
} from '../../../terminal/images/terminal-image-protocol'
import {
  CLAUDE_HOOK_PLUGIN_DIR_ENV,
  CLAUDE_MANAGED_HOOK_COMMAND_PATTERN
} from '../../../agent-hook-listener/providers/claude/claude-hook-plugin'

/** Re-read account selection on every launch in OCC-routed panes with a real claude binary. Missing/empty pointer restores the user’s config; another pane override wins. Create account homes without a login silently and preserve Anthropic auth. Refuse nonabsolute pointers rather than run under the wrong account. */
export function getPosixClaudeShellFunction(): string {
  return `__occ_claude_binary="$(unalias claude 2>/dev/null || :; command -v claude 2>/dev/null || :)"
# Why typeset -f: a user's own claude function wins; command -v prints its bare name, which -x tests against the cwd.
if ! typeset -f claude >/dev/null 2>&1 && [[ -n "\${__occ_claude_binary:-}" && -x "\${__occ_claude_binary}" ]] &&
   [[ -n "\${OCC_CLAUDE_PROFILE_POINTER:-}" || -n "\${${CLAUDE_HOOK_PLUGIN_DIR_ENV}:-}" || "\${${OCC_IMAGE_PROTOCOL_ENV}:-}" == '${OCC_IMAGE_PROTOCOL_VALUE}' ]]; then
  # Why: a config folder OCC never hooked gets OCC's hooks from its plugin; one already carrying them would post twice.
  function __occ_claude_hook_plugin {
    local __occ_plugin="\${${CLAUDE_HOOK_PLUGIN_DIR_ENV}:-}" __occ_sep=':'
    __occ_claude_plugins=
    [ -n "$1" ] && [ "$1" != "\${OCC_CLAUDE_INJECTED_CONFIG_DIR:-}" ] && [ -n "$__occ_plugin" ] || return 0
    # Why: a Windows path means a Windows Claude, which splits this list on semicolons.
    case "$__occ_plugin" in [A-Za-z]:*) __occ_sep=';' ;; esac
    case "$__occ_sep\${CLAUDE_CODE_PLUGIN_DIRS:-}$__occ_sep" in *"$__occ_sep$__occ_plugin$__occ_sep"*) return 0 ;; esac
    [ -f "$__occ_plugin/hooks/hooks.json" ] || return 0
    ! grep -qsE '${CLAUDE_MANAGED_HOOK_COMMAND_PATTERN}' "$1/settings.json" || return 0
    __occ_claude_plugins="\${CLAUDE_CODE_PLUGIN_DIRS:+$CLAUDE_CODE_PLUGIN_DIRS$__occ_sep}$__occ_plugin"
  }
  function claude {
    local __occ_claude_home __occ_claude_pointer="\${OCC_CLAUDE_PROFILE_POINTER:-}" __occ_claude_plugins
    if [[ "\${${OCC_IMAGE_PROTOCOL_ENV}:-}" == '${OCC_IMAGE_PROTOCOL_VALUE}' && -z "\${CLAUDE_CODE_FORCE_TERMINAL_IMAGES+x}" ]]; then
      local -x CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1
    fi
    if [ -z "$__occ_claude_pointer" ]; then
      __occ_claude_hook_plugin "\${CLAUDE_CONFIG_DIR:-}"
      if [ -n "$__occ_claude_plugins" ]; then local -x CLAUDE_CODE_PLUGIN_DIRS="$__occ_claude_plugins"; fi
      command claude "$@"; return
    fi
    # Why: a WSL pane's pointer is relative to the guest home, which the host cannot know at spawn.
    case "$__occ_claude_pointer" in '~/'*) __occ_claude_pointer="\${HOME:-}/\${__occ_claude_pointer#??}" ;; esac
    __occ_claude_home="$(cat "$__occ_claude_pointer" 2>/dev/null || :)"
    if [ -n "\${CLAUDE_CONFIG_DIR:-}" ] && [ "$CLAUDE_CONFIG_DIR" != "\${OCC_CLAUDE_INJECTED_CONFIG_DIR:-}" ] &&
      { [ -z "\${OCC_CLAUDE_USER_CONFIG_DIR:-}" ] || [ "\${CLAUDE_CONFIG_DIR%/}" != "\${OCC_CLAUDE_USER_CONFIG_DIR%/}" ]; }; then
      __occ_claude_hook_plugin "$CLAUDE_CONFIG_DIR"
      if [ -n "$__occ_claude_plugins" ]; then local -x CLAUDE_CODE_PLUGIN_DIRS="$__occ_claude_plugins"; fi
      command claude "$@"; return
    fi
    # Why exec: bash can keep the subshell leading Claude's foreground group; zsh exec runs functions, hence unset -f.
    # Why: OCC's value replaced the user's own at spawn, so System default restores theirs.
    if [ -z "$__occ_claude_home" ] && [ -n "\${CLAUDE_CONFIG_DIR:-}" ] && [ -n "\${OCC_CLAUDE_USER_CONFIG_DIR:-}" ]; then
      __occ_claude_hook_plugin "$OCC_CLAUDE_USER_CONFIG_DIR"
      ( unset OCC_CLAUDE_INJECTED_CONFIG_DIR; export CLAUDE_CONFIG_DIR="$OCC_CLAUDE_USER_CONFIG_DIR"
        [ -z "$__occ_claude_plugins" ] || export CLAUDE_CODE_PLUGIN_DIRS="$__occ_claude_plugins"; unset -f claude; exec claude "$@" ); return
    fi
    if [ -z "$__occ_claude_home" ]; then
      ( unset CLAUDE_CONFIG_DIR OCC_CLAUDE_INJECTED_CONFIG_DIR; unset -f claude; exec claude "$@" ); return
    fi
    case "$__occ_claude_home" in /*|[A-Za-z]:*) ;; *) return 1 ;; esac
    # Why -m 700: matches the folder OCC's setup creates; a credentials folder stays private.
    [ -d "$__occ_claude_home" ] || mkdir -p -m 700 -- "$__occ_claude_home" 2>/dev/null
    ( export CLAUDE_CONFIG_DIR="$__occ_claude_home" OCC_CLAUDE_INJECTED_CONFIG_DIR="$__occ_claude_home"; unset -f claude; exec claude "$@" )
  }
fi
unset __occ_claude_binary
`
}

/** Leading newline separates the preceding codex fragment, which has no trailing newline. */
export function getFishClaudeShellFunction(): string {
  return `
set -l __occ_claude_type (type -t claude 2>/dev/null)
if test "$__occ_claude_type" = file; and begin; test -n "$OCC_CLAUDE_PROFILE_POINTER"; or test -n "$${CLAUDE_HOOK_PLUGIN_DIR_ENV}"; or test "$${OCC_IMAGE_PROTOCOL_ENV}" = '${OCC_IMAGE_PROTOCOL_VALUE}'; end
  # Why: a config folder OCC never hooked gets OCC's hooks from its plugin; one already carrying them would post twice.
  function __occ_claude_hook_plugin
    set -l plugin "$${CLAUDE_HOOK_PLUGIN_DIR_ENV}"
    test -n "$argv[1]"; and test "$argv[1]" != "$OCC_CLAUDE_INJECTED_CONFIG_DIR"; and test -n "$plugin"; or return 0
    set -l sep ':'
    string match -qr '^[A-Za-z]:' -- "$plugin"; and set sep ';'
    contains -- "$plugin" (string split -- $sep "$CLAUDE_CODE_PLUGIN_DIRS"); and return 0
    test -f "$plugin/hooks/hooks.json"; or return 0
    test -f "$argv[1]/settings.json"; and string match -qr -- '${CLAUDE_MANAGED_HOOK_COMMAND_PATTERN}' < "$argv[1]/settings.json"; and return 0
    if test -n "$CLAUDE_CODE_PLUGIN_DIRS"; echo "$CLAUDE_CODE_PLUGIN_DIRS$sep$plugin"; else; echo "$plugin"; end
  end
  function claude
    test "$${OCC_IMAGE_PROTOCOL_ENV}" = '${OCC_IMAGE_PROTOCOL_VALUE}'; and not set -q CLAUDE_CODE_FORCE_TERMINAL_IMAGES; and set -lx CLAUDE_CODE_FORCE_TERMINAL_IMAGES 1
    if test -z "$OCC_CLAUDE_PROFILE_POINTER"
      set -l plugins (__occ_claude_hook_plugin "$CLAUDE_CONFIG_DIR")
      test -n "$plugins"; and set -lx CLAUDE_CODE_PLUGIN_DIRS "$plugins"
      command claude $argv
      return $status
    end
    # Why: a WSL pane's pointer is relative to the guest home, which the host cannot know at spawn.
    set -l pointer (string replace -r '^~/' "$HOME/" -- "$OCC_CLAUDE_PROFILE_POINTER")
    set -l profile (cat "$pointer" 2>/dev/null)
    set -l own (string trim -r -c / -- "$OCC_CLAUDE_USER_CONFIG_DIR")
    set -l current (string trim -r -c / -- "$CLAUDE_CONFIG_DIR")
    if test -n "$CLAUDE_CONFIG_DIR"; and test "$CLAUDE_CONFIG_DIR" != "$OCC_CLAUDE_INJECTED_CONFIG_DIR"; and begin; test -z "$own"; or test "$current" != "$own"; end
      set -l plugins (__occ_claude_hook_plugin "$CLAUDE_CONFIG_DIR")
      test -n "$plugins"; and set -lx CLAUDE_CODE_PLUGIN_DIRS "$plugins"
      command claude $argv
      return $status
    end
    # Why command env: a user env function (e.g. grc's) pipes stdout, so Claude would start in --print mode.
    if test -z "$profile"; and test -n "$CLAUDE_CONFIG_DIR"; and test -n "$OCC_CLAUDE_USER_CONFIG_DIR"
      set -l plugins (__occ_claude_hook_plugin "$OCC_CLAUDE_USER_CONFIG_DIR")
      test -n "$plugins"; and set -lx CLAUDE_CODE_PLUGIN_DIRS "$plugins"
      command env -u OCC_CLAUDE_INJECTED_CONFIG_DIR CLAUDE_CONFIG_DIR="$OCC_CLAUDE_USER_CONFIG_DIR" claude $argv
      return $status
    end
    if test -z "$profile"
      command env -u CLAUDE_CONFIG_DIR -u OCC_CLAUDE_INJECTED_CONFIG_DIR claude $argv
      return $status
    end
    if not string match -qr '^(/|[A-Za-z]:)' -- "$profile"
      return 1
    end
    test -d "$profile"; or mkdir -p -m 700 -- "$profile" 2>/dev/null
    command env CLAUDE_CONFIG_DIR="$profile" OCC_CLAUDE_INJECTED_CONFIG_DIR="$profile" claude $argv
  end
end
set -e __occ_claude_type
`
}

export function getPowerShellClaudeShellFunction(): string {
  return `$occClaudeCommand = Get-Command claude -ErrorAction SilentlyContinue | Select-Object -First 1
if (($env:OCC_CLAUDE_PROFILE_POINTER -or $env:${CLAUDE_HOOK_PLUGIN_DIR_ENV} -or $env:${OCC_IMAGE_PROTOCOL_ENV} -ceq '${OCC_IMAGE_PROTOCOL_VALUE}') -and $occClaudeCommand -and
    $occClaudeCommand.CommandType -in @("Application", "ExternalScript")) {
function Global:claude {
    $names = @('CLAUDE_CONFIG_DIR', 'OCC_CLAUDE_INJECTED_CONFIG_DIR', 'CLAUDE_CODE_FORCE_TERMINAL_IMAGES', 'CLAUDE_CODE_PLUGIN_DIRS')
    $saved = @{}
    foreach ($name in $names) { $saved[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
    try {
        if ($env:${OCC_IMAGE_PROTOCOL_ENV} -ceq '${OCC_IMAGE_PROTOCOL_VALUE}' -and -not (Test-Path Env:CLAUDE_CODE_FORCE_TERMINAL_IMAGES)) {
            $env:CLAUDE_CODE_FORCE_TERMINAL_IMAGES = '1'
        }
        $occClaudeHome = ''
        if ($env:OCC_CLAUDE_PROFILE_POINTER -and (Test-Path -LiteralPath $env:OCC_CLAUDE_PROFILE_POINTER -PathType Leaf)) {
            $occClaudeHome = [IO.File]::ReadAllText($env:OCC_CLAUDE_PROFILE_POINTER).TrimEnd()
        }
        # Why the separator swap: Windows names one folder with either separator.
        $own = ("$env:OCC_CLAUDE_USER_CONFIG_DIR" -replace '/', '\\').TrimEnd('\\')
        if (-not $env:OCC_CLAUDE_PROFILE_POINTER -or (
            $env:CLAUDE_CONFIG_DIR -and $env:CLAUDE_CONFIG_DIR -ne $env:OCC_CLAUDE_INJECTED_CONFIG_DIR -and
            (-not $own -or ("$env:CLAUDE_CONFIG_DIR" -replace '/', '\\').TrimEnd('\\') -ne $own))) {
            # A value set in this pane, other than the user's own, wins.
        } elseif (-not $occClaudeHome) {
            Remove-Item Env:OCC_CLAUDE_INJECTED_CONFIG_DIR -ErrorAction SilentlyContinue
            if ($env:CLAUDE_CONFIG_DIR -and $env:OCC_CLAUDE_USER_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR = $env:OCC_CLAUDE_USER_CONFIG_DIR }
            else { Remove-Item Env:CLAUDE_CONFIG_DIR -ErrorAction SilentlyContinue }
        } elseif (-not [IO.Path]::IsPathRooted($occClaudeHome)) {
            $global:LASTEXITCODE = 1
            return
        } else {
            if (-not [IO.Directory]::Exists($occClaudeHome)) { $null = New-Item -ItemType Directory -Path $occClaudeHome -Force -ErrorAction SilentlyContinue }
            $env:CLAUDE_CONFIG_DIR = $occClaudeHome
            $env:OCC_CLAUDE_INJECTED_CONFIG_DIR = $occClaudeHome
        }
        # Why: a config folder OCC never hooked gets OCC's hooks from its plugin; one already carrying them would post twice.
        $occPlugin = $env:${CLAUDE_HOOK_PLUGIN_DIR_ENV}
        $occConfig = $env:CLAUDE_CONFIG_DIR
        $sep = [IO.Path]::PathSeparator
        $plugins = @("$env:CLAUDE_CODE_PLUGIN_DIRS".Split($sep) | Where-Object { $_ })
        if ($occPlugin -and $occConfig -and $occConfig -ne $env:OCC_CLAUDE_INJECTED_CONFIG_DIR -and $plugins -notcontains $occPlugin -and
            (Test-Path -LiteralPath (Join-Path $occPlugin 'hooks/hooks.json') -PathType Leaf) -and
            -not (Select-String -Quiet -Pattern '${CLAUDE_MANAGED_HOOK_COMMAND_PATTERN}' -LiteralPath (Join-Path $occConfig 'settings.json') -ErrorAction SilentlyContinue)) {
            $env:CLAUDE_CODE_PLUGIN_DIRS = (@($plugins) + $occPlugin) -join $sep
        }
        $binary = Get-Command claude -CommandType Application,ExternalScript -ErrorAction Stop | Select-Object -First 1
        $claudeArgs = @(__OCCEscapeNativeArgs $binary.Source $args)
        if ($MyInvocation.ExpectingInput) { $input | & $binary.Source @claudeArgs } else { & $binary.Source @claudeArgs }
        $global:LASTEXITCODE = $LASTEXITCODE
    } catch { $global:LASTEXITCODE = 1; Write-Error $_ -ErrorAction Continue }
    finally {
        # Why Remove-Item: on .NET 9+ a $null value (passed as "") creates the variable empty instead of deleting it.
        foreach ($name in $names) {
            if ($null -eq $saved[$name]) { Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue }
            else { [Environment]::SetEnvironmentVariable($name, $saved[$name], 'Process') }
        }
    }
}
}
Remove-Variable occClaudeCommand -ErrorAction SilentlyContinue
`
}

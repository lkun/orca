/**
 * A WSL bridge sh/dash/ash pane's ENV file (read once, by interactive shells only, after the login
 * profile). It first hands ENV back to the user's own value, so children see theirs, and sources it.
 * Then, inside WSL, it prefixes PS1 with the folder report; dash has no prompt hook, so the report
 * runs in a command substitution and re-encodes $PWD byte by byte every prompt. bash and busybox
 * ash (fancy prompt, on in Alpine's and Debian's builds) get it inside \\[ \\] so the invisible bytes
 * do not count toward the prompt's width; dash has no line editor to miscount, and would print \\[.
 */
export const SH_WSL_ENV_FILE = `# OCC WSL bridge sh ENV: restore the user's ENV, then report the folder (OSC 7) at each prompt.
if [ -n "\${OCC_WSL_USER_ENV:-}" ]; then
  ENV=$OCC_WSL_USER_ENV
  unset OCC_WSL_USER_ENV
  # The shell expands ENV's value before reading it; a here-document does the same without
  # parsing the user's quotes as shell syntax.
  eval "IFS= read -r __occ_user_env <<__OCC_USER_ENV_EOF
$ENV
__OCC_USER_ENV_EOF
"
  if [ -r "$__occ_user_env" ]; then
    . "$__occ_user_env"
  fi
  unset __occ_user_env
else
  unset ENV OCC_WSL_USER_ENV
fi
if [ -n "\${WSL_DISTRO_NAME:-}" ]; then
  __occ_wsl_cwd_report() {
    LC_ALL=C
    __occ_p=$PWD
    __occ_e=
    while [ -n "$__occ_p" ]; do
      __occ_r=\${__occ_p#?}
      __occ_c=\${__occ_p%"$__occ_r"}
      __occ_p=$__occ_r
      case $__occ_c in
        [A-Za-z0-9/._~-]) __occ_e=$__occ_e$__occ_c ;;
        *) __occ_e=$__occ_e$(printf '%%%02X' $(( $(printf '%d' "'$__occ_c") & 255 ))) ;;
      esac
    done
    printf '\\033]7;file://%s\\007' "$__occ_e"
  }
  case $PS1 in
    *__occ_wsl_cwd_report*) ;;
    *)
      if [ -n "\${BASH_VERSION:-}" ] || [ -n "\${BB_ASH_VERSION:-}" ]; then
        PS1='\\[$(__occ_wsl_cwd_report)\\]'"$PS1"
      else
        PS1='$(__occ_wsl_cwd_report)'"$PS1"
      fi
      ;;
  esac
fi
`

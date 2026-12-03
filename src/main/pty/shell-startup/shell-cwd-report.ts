// Encode only on folder changes; re-send each prompt so a child shell's report cannot stick.
export const BASH_CWD_REPORT_BLOCK = `__occ_osc133_cwd_report() {
  if [[ -n "\${MSYSTEM:-}" && -z "\${WSL_DISTRO_NAME:-}" ]]; then
    # Virtual MSYS mounts need a native path probe; never publish them as Windows root folders.
    case "$PWD" in /[A-Za-z]|/[A-Za-z]/*|//*) ;; *) return 0 ;; esac
  fi
  if [[ "$PWD" != "\${__occ_cwd_reported-}" ]]; then
    __occ_cwd_reported=$PWD
    local LC_ALL=C __occ_e= __occ_c __occ_i
    for (( __occ_i = 0; __occ_i < \${#PWD}; __occ_i++ )); do
      __occ_c=\${PWD:__occ_i:1}
      case $__occ_c in
        [A-Za-z0-9/._~-]) __occ_e+=$__occ_c ;;
        *) builtin printf -v __occ_c '%d' "'$__occ_c"; builtin printf -v __occ_c '%%%02X' $(( __occ_c & 255 )); __occ_e+=$__occ_c ;;
      esac
    done
    if [[ -n "\${MSYSTEM:-}" && -z "\${WSL_DISTRO_NAME:-}" && "$__occ_e" != //* ]]; then
      __occ_e="/\${__occ_e:1:1}:/\${__occ_e:3}"
    fi
    __occ_cwd_encoded=$__occ_e
  fi
  builtin printf '\\033]7;file://localhost%s\\007' "\${__occ_cwd_encoded-}"
}`

export const ZSH_CWD_REPORT_BLOCK = `__occ_cwd_report() {
  builtin emulate -L zsh
  builtin setopt no_multibyte
  if [[ $PWD != \${__occ_cwd_reported-} ]]; then
    builtin typeset -g __occ_cwd_reported=$PWD
    local __occ_e= __occ_c __occ_i
    for (( __occ_i = 1; __occ_i <= $#PWD; __occ_i++ )); do
      __occ_c=$PWD[__occ_i]
      case $__occ_c in
        ([A-Za-z0-9/._~-]) __occ_e+=$__occ_c ;;
        (*) builtin printf -v __occ_c '%d' "'$__occ_c"; builtin printf -v __occ_c '%%%02X' $(( __occ_c & 255 )); __occ_e+=$__occ_c ;;
      esac
    done
    builtin typeset -g __occ_cwd_encoded=$__occ_e
  fi
  builtin printf '\\033]7;file://localhost%s\\007' "\${__occ_cwd_encoded-}"
}`

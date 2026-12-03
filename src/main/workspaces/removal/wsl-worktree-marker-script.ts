import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import type { RemoveLocalWorktreeMarkerOptions } from './local-worktree-filesystem'

const PARSE_OCC_GITDIR_LINE = [
  'occ_line=$(LC_ALL=C head -n 1 ./.git)',
  'occ_line="${occ_line%"${occ_line##*[![:space:]]}"}"',
  'case "$occ_line" in [Gg][Ii][Tt][Dd][Ii][Rr]:*) occ_gitdir=${occ_line#*:}; occ_gitdir="${occ_gitdir#"${occ_gitdir%%[![:space:]]*}"}" ;; *) occ_gitdir="" ;; esac'
].join(' && ')

const VERIFY_MARKER_BATCH_AND_RM = quotePosixShell(
  [
    'occ_t=$1; occ_rm=$2; occ_mid=$3; occ_sgd=$4; shift 4;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$occ_t" 2>/dev/null)" = "$occ_rm" ] || exit 4;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- . 2>/dev/null)" = "$occ_rm" ] || exit 4;',
    "if occ_m=$(LC_ALL=C stat -c '%F#%d:%i' -- ./.git 2>&1); then",
    "case \"$occ_m\" in 'regular file#'*|'regular empty file#'*) ;; *) exit 4 ;; esac;",
    '[ "${occ_m#*#}" = "$occ_mid" ] || exit 4;',
    'occ_line=$(LC_ALL=C head -n 1 ./.git) || exit 4;',
    'occ_line="${occ_line%"${occ_line##*[![:space:]]}"}";',
    'case "$occ_line" in [Gg][Ii][Tt][Dd][Ii][Rr]:*) occ_gd=${occ_line#*:}; occ_gd="${occ_gd#"${occ_gd%%[![:space:]]*}"}" ;; *) occ_gd="" ;; esac;',
    '[ "$occ_gd" = "$occ_sgd" ] || exit 4;',
    'LC_ALL=C exec rm -rf -- "$@";',
    "else case \"$occ_m\" in *': No such file or directory'|*': Not a directory') exit 0 ;; *) printf '%s\\n' \"$occ_m\" >&2; exit 1 ;; esac; fi"
  ].join(' ')
)

const VERIFY_MARKERLESS_BATCH_AND_RM = quotePosixShell(
  [
    'occ_t=$1; occ_rm=$2; shift 2;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$occ_t" 2>/dev/null)" = "$occ_rm" ] || exit 4;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- . 2>/dev/null)" = "$occ_rm" ] || exit 4;',
    "if LC_ALL=C stat -c '%F' -- ./.git >/dev/null 2>&1; then exit 4; fi;",
    'LC_ALL=C exec rm -rf -- "$@"'
  ].join(' ')
)

// Pin the sweep to a subshell cwd verified against occ_root_meta, re-verify before each rm batch, and exit the subshell before rmdir (#16463).
export function buildWslMarkerLastScript(
  target: string,
  {
    expectedMarker,
    forbidAnyMarker = false,
    expectedRoot,
    requireMarker = false
  }: RemoveLocalWorktreeMarkerOptions
): string {
  const expectedClause = forbidAnyMarker
    ? ' || true'
    : expectedMarker !== undefined
      ? ` || [ "$occ_gitdir#$occ_marker_ino" != ${quotePosixShell(expectedMarker)} ]`
      : ''
  const expectedRootClause =
    expectedRoot !== undefined
      ? `if [ "\${occ_root_meta#*#}" != ${quotePosixShell(expectedRoot)} ]; then exit 4; fi;`
      : ''
  const markerlessBranch = requireMarker
    ? "if LC_ALL=C stat -c '%F' -- ./.git >/dev/null 2>&1; then exit 4; fi;"
    : [
        "if LC_ALL=C stat -c '%F' -- ./.git >/dev/null 2>&1; then exit 4; fi &&",
        `occ_find_status=0; LC_ALL=C find -P . -mindepth 1 -maxdepth 1 ! -name .git -exec sh -c ${VERIFY_MARKERLESS_BATCH_AND_RM} sh "$occ_target" "$occ_root_meta" {} + || occ_find_status=$?;`,
        'occ_cur_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$occ_target") || exit $? &&',
        'case "$occ_cur_root" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac &&',
        'if [ "$occ_cur_root" != "$occ_root_meta" ]; then exit 4; fi &&',
        "if occ_after=$(LC_ALL=C stat -c '%F' -- ./.git 2>&1); then exit 4;",
        'else case "$occ_after" in *\': No such file or directory\'|*\': Not a directory\') if [ "$occ_find_status" -ne 0 ]; then exit "$occ_find_status"; fi ;; *) printf \'%s\\n\' "$occ_after" >&2; exit 1 ;; esac; fi;'
      ].join(' ')
  return [
    `occ_target=${target};`,
    'occ_root_meta=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$occ_target") || exit $?;',
    'case "$occ_root_meta" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac;',
    expectedRootClause,
    '( cd -P -- "$occ_target" || exit $?;',
    "occ_pwd_meta=$(LC_ALL=C stat -c '%F#%d:%i' -- .) || exit $?;",
    'if [ "$occ_pwd_meta" != "$occ_root_meta" ]; then exit 4; fi;',
    "if occ_meta=$(LC_ALL=C stat -c '%F#%d:%i#%i' -- ./.git 2>&1); then occ_has_git=1;",
    "else case \"$occ_meta\" in *': No such file or directory'|*': Not a directory') occ_has_git=0 ;; *) printf '%s\\n' \"$occ_meta\" >&2; exit 1 ;; esac; fi;",
    'if [ "$occ_has_git" = 1 ]; then',
    "case \"$occ_meta\" in 'regular file#'*|'regular empty file#'*) ;; *) exit 4 ;; esac &&",
    'occ_rest=${occ_meta#*#} && occ_marker_id=${occ_rest%#*} && occ_marker_ino=${occ_rest#*#} &&',
    `${PARSE_OCC_GITDIR_LINE} &&`,
    `if [ -z "$occ_gitdir" ]${expectedClause}; then exit 4; fi &&`,
    'occ_saved_gitdir=$occ_gitdir &&',
    `occ_find_status=0; if [ -n "$(LC_ALL=C find -P . -mindepth 1 -maxdepth 1 -name .git -print)" ]; then LC_ALL=C find -P . -mindepth 1 -maxdepth 1 ! -name .git -exec sh -c ${VERIFY_MARKER_BATCH_AND_RM} sh "$occ_target" "$occ_root_meta" "$occ_marker_id" "$occ_saved_gitdir" {} + || occ_find_status=$?; else LC_ALL=C find -P . -mindepth 1 -maxdepth 1 \\( ! -iname .git -o ! -samefile ./.git \\) -exec sh -c ${VERIFY_MARKER_BATCH_AND_RM} sh "$occ_target" "$occ_root_meta" "$occ_marker_id" "$occ_saved_gitdir" {} + || occ_find_status=$?; fi;`,
    'occ_cur_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$occ_target") || exit $? &&',
    'case "$occ_cur_root" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac &&',
    'if [ "$occ_cur_root" != "$occ_root_meta" ]; then exit 4; fi &&',
    "if occ_after=$(LC_ALL=C stat -c '%F#%d:%i' -- ./.git 2>&1); then",
    "case \"$occ_after\" in 'regular file#'*|'regular empty file#'*) ;; *) exit 4 ;; esac &&",
    'if [ "${occ_after#*#}" != "$occ_marker_id" ]; then exit 4; fi &&',
    `${PARSE_OCC_GITDIR_LINE} &&`,
    'if [ "$occ_gitdir" != "$occ_saved_gitdir" ]; then exit 4; fi &&',
    'if [ "$occ_find_status" -ne 0 ]; then exit "$occ_find_status"; fi &&',
    'LC_ALL=C rm -f -- ./.git;',
    'else case "$occ_after" in *\': No such file or directory\'|*\': Not a directory\') if [ "$occ_find_status" -ne 0 ]; then exit "$occ_find_status"; fi ;; *) printf \'%s\\n\' "$occ_after" >&2; exit 1 ;; esac; fi;',
    'else',
    markerlessBranch,
    'fi ) || exit $?;',
    'occ_cur_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$occ_target") || exit $?;',
    'case "$occ_cur_root" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac;',
    'if [ "$occ_cur_root" != "$occ_root_meta" ]; then exit 4; fi;',
    'if ! LC_ALL=C rmdir -- "$occ_target"; then',
    'if LC_ALL=C stat -c \'%F\' -- "$occ_target/.git" >/dev/null 2>&1; then exit 4; fi;',
    `if [ -n "$(LC_ALL=C ls -A -- "$occ_target" 2>/dev/null)" ]; then exit ${requireMarker ? '4' : '5'}; fi;`,
    'exit 1;',
    'fi'
  ]
    .filter(Boolean)
    .join(' ')
}

// Login profiles can rebuild PATH; re-add OCC's CLI first and OCC's own agent copies last.
export const OCC_CLI_POSIX_PATH_RESTORE = `if [ -n "\${OCC_CLI_BIN_DIR:-}" ]; then
  case "\${PATH:-}" in
    "$OCC_CLI_BIN_DIR"|"$OCC_CLI_BIN_DIR":*) ;;
    *) export PATH="$OCC_CLI_BIN_DIR\${PATH:+:$PATH}" ;;
  esac
fi
if [ -n "\${OCC_MANAGED_AGENT_PATH:-}" ]; then
  case ":\${PATH:-}:" in
    *":$OCC_MANAGED_AGENT_PATH:"*) ;;
    *) export PATH="\${PATH:+$PATH:}$OCC_MANAGED_AGENT_PATH" ;;
  esac
fi`

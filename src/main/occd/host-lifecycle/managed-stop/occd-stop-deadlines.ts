// Keep imports dependency-free for short-lived stop-completion commands.
export const OCCD_SHUTDOWN_DEADLINE_MS = 15_000
export const OCCD_DAEMON_RETIREMENT_TIMEOUT_MS = 5_000
export const OCCD_MANAGED_STOP_PREPARE_DEADLINE_MS = 2 * OCCD_DAEMON_RETIREMENT_TIMEOUT_MS

export const OCCD_STOP_COMPLETION_POLL_MS = 250
// Retirement precedes the shutdown deadline; budget for both plus polling slack.
export const OCCD_STOP_COMPLETION_BUDGET_MS =
  OCCD_MANAGED_STOP_PREPARE_DEADLINE_MS + OCCD_SHUTDOWN_DEADLINE_MS + 5_000
export const OCCD_STOP_COMPLETION_POLL_ATTEMPTS = Math.ceil(
  OCCD_STOP_COMPLETION_BUDGET_MS / OCCD_STOP_COMPLETION_POLL_MS
)

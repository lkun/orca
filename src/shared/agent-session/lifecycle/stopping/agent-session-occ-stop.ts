// The host records quit/update/crash/reboot on the cut-turn row for Continue. Unknown wire causes retain the row's words without a named cause.

/** `reboot`: the computer restarted, which ends even agents the terminal host keeps. */
export const AGENT_SESSION_OCC_STOP_CAUSES = ['update', 'quit', 'crash', 'reboot'] as const
/** The row's presentation, so a client that re-words host rows it can't name passes it through. */
export const AGENT_SESSION_OCC_STOP_PRESENTATION = 'occ-stop'
export type AgentSessionOCCStopCause = (typeof AGENT_SESSION_OCC_STOP_CAUSES)[number]
export type AgentSessionOCCStop = { cause: AgentSessionOCCStopCause }

export function isAgentSessionOCCStopCause(value: unknown): value is AgentSessionOCCStopCause {
  return AGENT_SESSION_OCC_STOP_CAUSES.some((cause) => cause === value)
}

/** Nobody chose this stop, so no offer was recorded before it: startup records the cut itself. */
export function isUnplannedAgentSessionOCCStop(
  cause: AgentSessionOCCStopCause | null | undefined
): boolean {
  return cause === 'crash' || cause === 'reboot'
}

/** The stop a row states, when this build knows its cause. */
export function readAgentSessionOCCStop(value: unknown): AgentSessionOCCStop | undefined {
  const cause =
    typeof value === 'object' && value !== null && 'cause' in value ? value.cause : undefined
  return isAgentSessionOCCStopCause(cause) ? { cause } : undefined
}

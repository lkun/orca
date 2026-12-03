import type { OCCdManagedStopRequest } from '../../../../shared/remote-runtime/occd-lifecycle/occd-stop-request'
import { persistOCCdDaemonRetirementRecord } from './occd-completed-stop-receipt'
import type { OCCdDaemonRetirement } from '../../daemon/occd-daemon-retirement'
import { stopOCCdAutomationScheduler } from '../../host-runtime/occd-automations'
import { holdOCCdTerminalAdmissionUntilExit } from './occd-stop-terminal-admission'
import { markHostShuttingDown } from '../../../startup/quit/host-shutdown-state'

// Keep daemon imports lazy so entry loading cannot initialize native code.
async function retireLazily(signal?: AbortSignal): Promise<OCCdDaemonRetirement> {
  const { retireOCCdDaemonIfIdle } = await import('../../daemon/occd-daemon-retirement')
  return retireOCCdDaemonIfIdle(signal ? { signal } : {})
}

/** Record managed-stop outcomes without vetoing the stop. */
export async function prepareOCCdManagedStop(
  request: OCCdManagedStopRequest,
  retire: (signal?: AbortSignal) => Promise<OCCdDaemonRetirement> = retireLazily,
  stopAutomations: () => void = stopOCCdAutomationScheduler,
  holdTerminalAdmission: () => void = holdOCCdTerminalAdmissionUntilExit,
  signal?: AbortSignal
): Promise<void> {
  // Shutting down from here, before the drain, so nothing gated on it starts during retirement.
  markHostShuttingDown()
  // Fence spawns before potentially slow daemon retirement.
  holdTerminalAdmission()
  // Stop dispatch before census so new runs cannot race shutdown.
  stopAutomations()
  if (!request.retireIdleDaemon || signal?.aborted) {
    return
  }
  const outcome = await retire(signal).catch((error: unknown): OCCdDaemonRetirement => ({
    retirement: 'unverifiable',
    liveSessions: null,
    reason: `Retirement failed: ${error instanceof Error ? error.message : String(error)}`
  }))
  // Late completion after the bounded prepare budget elapsed must not write stale receipts.
  if (signal?.aborted) {
    return
  }
  try {
    persistOCCdDaemonRetirementRecord(request, outcome)
  } catch (error) {
    // Missing retirement records remain unverifiable to the completion reader.
    console.error('[occd] could not record daemon retirement:', error)
  }
}

import {
  recordRefusedOwnChromiumTreeKill,
  recordSelfInitiatedTreeKill,
  type SelfInitiatedTreeKillScope
} from '../../crash-reporting/process-exits/self-initiated-tree-kill-log'
import { readOCCChromiumProcessPids } from './occ-chromium-process-pids'
import { setProcessTreeKillGate } from '@occ/process-host/process-tree-kill-gate'

/** Refusal forbids only the PID-based tree walk; callers must still kill the root through its handle. */
export function admitSelfInitiatedTreeKill(target: {
  pid: number
  site: string
  scope: SelfInitiatedTreeKillScope
}): boolean {
  let refused = false
  if (target.scope === 'win-taskkill-tree') {
    const ownChromiumPids = readOCCChromiumProcessPids()
    // Windows PID reuse can target Chromium; fail closed when metrics are unreadable (#10680).
    refused =
      ownChromiumPids === null || target.pid === process.pid || ownChromiumPids.has(target.pid)
  }
  try {
    if (refused) {
      recordRefusedOwnChromiumTreeKill(target)
    } else {
      recordSelfInitiatedTreeKill(target)
    }
  } catch {
    // Recording failures must neither interrupt termination nor change the guard’s decision.
  }
  return !refused
}

/** Shared kill sites cannot import main; install the same guard through their hook. */
export function installMainProcessTreeKillGate(): void {
  setProcessTreeKillGate((kill) => admitSelfInitiatedTreeKill(kill))
}

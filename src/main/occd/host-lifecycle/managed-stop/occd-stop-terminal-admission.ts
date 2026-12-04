import {
  TerminalUpdateAdmissionClosedError,
  type TerminalUpdateAdmission
} from '../../../runtime/terminal/stop/terminal-update-admission'
import type { OCCdManagedStopRequest } from '../../../../shared/remote-runtime/occd-lifecycle/occd-stop-request'

let runningTerminalAdmission: TerminalUpdateAdmission | null = null
// Shutdown can begin before the runtime binds terminal admission.
let stopBegan = false

export function bindOCCdStopTerminalAdmission(admission: TerminalUpdateAdmission): void {
  runningTerminalAdmission = admission
  if (stopBegan) {
    admission.holdUntilExit()
  }
}

export function holdOCCdTerminalAdmissionUntilExit(): void {
  stopBegan = true
  runningTerminalAdmission?.holdUntilExit()
}

export function occdProviderSpawnAdmission(): (() => Promise<() => void>) | undefined {
  return runningTerminalAdmission || stopBegan ? admitOCCdProviderRelaySpawn : undefined
}

export async function admitOCCdProviderRelaySpawn(): Promise<() => void> {
  if (stopBegan || !runningTerminalAdmission) {
    throw new TerminalUpdateAdmissionClosedError()
  }
  return (await runningTerminalAdmission.admit(undefined)).release
}

export function ownsOCCdStopAdmissionFence(request: OCCdManagedStopRequest): boolean {
  return (
    request.admissionDeadline === undefined ||
    runningTerminalAdmission?.ownsFence(request.transactionId, request.admissionDeadline) === true
  )
}

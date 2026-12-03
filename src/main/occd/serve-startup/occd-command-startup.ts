import { startOCCd } from '../host-runtime/occd-entry'
import process from 'node:process'
import { resolveOCCdInstallRoot } from '../host-runtime/occd-app-paths'
import { OCCD_USAGE, parseArgs } from './occd-command-arguments'
import {
  installOCCdShutdownSignals,
  type OCCdShutdownTrigger
} from '../host-lifecycle/occd-lifecycle'
import { installOCCdProcessErrorGuards } from '../host-lifecycle/occd-process-error-guards'
import { installOCCdStopRequestListeners } from '../host-lifecycle/managed-stop/occd-stop-request-listener'
import { prepareOCCdManagedStop } from '../host-lifecycle/managed-stop/occd-managed-stop-admission'
import { OCCD_MANAGED_STOP_PREPARE_DEADLINE_MS } from '../host-lifecycle/managed-stop/occd-stop-deadlines'
import {
  abortOCCdCandidateCommit,
  takeOCCdSupervisorChannel
} from '../host-lifecycle/occd-supervisor-channel'
import { bindOCCdIdleShutdown } from '../host-lifecycle/idle-exit/occd-managed-idle-exit-host'

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  const options = parseArgs(argv)
  if (options.help) {
    console.log(OCCD_USAGE)
    return
  }
  // A supervised child must be stoppable by its supervisor before it can take the profile.
  const supervisor = takeOCCdSupervisorChannel()
  if (supervisor.owned && !process.connected) {
    console.error('occd: the supervisor is already gone; not starting')
    process.exit(1)
  }
  await supervisor.armed().catch((error: unknown) => {
    console.error(`occd: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
  let shutdownTrigger: OCCdShutdownTrigger | null = null
  // Fire-and-forget startup work can reject before its first await completes.
  installOCCdProcessErrorGuards(() => shutdownTrigger)
  const startup = startOCCd(options)
  const requestShutdown = installOCCdShutdownSignals(async () => {
    // An uncommitted candidate would otherwise hold startup, and so this stop, until the deadline.
    abortOCCdCandidateCommit('stop requested')
    return (await startup).stop()
  })
  shutdownTrigger = requestShutdown
  const handle = await startup
  // Stop requests must name the runtime/instance established by startup.
  installOCCdStopRequestListeners(
    (managedStop) =>
      requestShutdown(
        'stop request',
        undefined,
        0,
        managedStop
          ? {
              run: (signal) =>
                prepareOCCdManagedStop(managedStop, undefined, undefined, undefined, signal),
              deadlineMs: OCCD_MANAGED_STOP_PREPARE_DEADLINE_MS
            }
          : undefined
      ),
    {
      installRoot: resolveOCCdInstallRoot(),
      managedStop: handle.managedStop
    }
  )
  bindOCCdIdleShutdown(requestShutdown)
}

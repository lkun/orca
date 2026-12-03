import { join, resolve } from 'node:path'
import { OCCD_CLI_ENTRY_FILENAME } from '../../../../shared/remote-runtime/occd-distribution/occd-artifacts'
import { errorMessage } from '../../../../shared/errors/error-message'
import {
  execveThisProcess,
  SERVE_SUPERVISOR_APP_ROOT_ENV
} from '../supervision/serve-supervisor-relocation'
import type {
  ResolvedActiveOCCdSlot,
  SupervisedOCCdBootBlocked
} from './serve-occd-slot-selection'

/** A successful re-exec replaces this process; a failed one must not boot the base tarball instead. */
export function reexecSupervisorIntoSlot(options: {
  slot: ResolvedActiveOCCdSlot
  baseAppRoot: string
  argv?: readonly string[]
  env?: NodeJS.ProcessEnv
  execve?: (file: string, args: string[], env: NodeJS.ProcessEnv) => void
}): { kind: 'in-slot' } | { kind: 'reexeced' } | SupervisedOCCdBootBlocked {
  const argv = options.argv ?? process.argv
  const cliEntry = join(options.slot.slotDir, OCCD_CLI_ENTRY_FILENAME)
  if (argv[1] && resolve(argv[1]) === resolve(cliEntry)) {
    return { kind: 'in-slot' }
  }
  try {
    ;(options.execve ?? execveThisProcess)(
      options.slot.runtime,
      [options.slot.runtime, cliEntry, ...argv.slice(2)],
      {
        ...(options.env ?? process.env),
        ELECTRON_RUN_AS_NODE: '1',
        [SERVE_SUPERVISOR_APP_ROOT_ENV]: options.baseAppRoot
      }
    )
    return { kind: 'reexeced' }
  } catch (error) {
    return {
      kind: 'blocked',
      code: 'occd_boot_reexec_failed',
      slot: options.slot.version,
      retry: true,
      diagnostic: `Could not restart the supervisor from active server slot ${options.slot.version}: ${errorMessage(error)}`
    }
  }
}

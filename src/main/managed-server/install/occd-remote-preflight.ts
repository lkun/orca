import { randomUUID } from 'node:crypto'
import { OCCD_NODE_RUNTIME_IDENTITY } from '../../../shared/remote-runtime/occd-distribution/occd-node-runtime-identity'
import { OCCD_NODE_RUNTIME_MARKER_FILENAME } from '../../../shared/remote-runtime/occd-distribution/occd-artifacts'
import { OCCD_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/occd-distribution/occd-standalone-executable'
import {
  OCCD_PROFILE_PREFLIGHT_FLAG,
  OCCD_PROFILE_PREFLIGHT_TIMEOUT_MS,
  OCCD_RECORD_STARTUP_QUALIFICATION_ENV,
  parseOCCdProfilePreflight,
  type OCCdPreflightRuntimeIdentity,
  type OCCdProfilePreflightResponse
} from '../../../shared/remote-runtime/occd-distribution/occd-profile-preflight'
import { assertPosixOCCdHost } from './occd-remote-host-support'
import {
  occdWindowsNodeCommandLine,
  occdWindowsSlotOpCommand,
  readOCCdWindowsEncodedAnswer
} from './occd-remote-windows-node'
import { readWindowsOCCdSlotEntry } from './occd-remote-launch-windows'
import { OCCD_WINDOWS_RUNTIME_MARKER } from '../host-state/occd-windows-host-script'
import { occdNodeSlotRuntimeCommand, selectOCCdSlotEntryCommand } from './occd-remote-runtime'
import { execCommand, isSshCommandExitError } from '../../ssh/remote-exec/remote-exec-command'
import { SYSTEM_SSH_TRANSPORT_EXIT_CODE } from '../../ssh/system-transport/system-ssh-operation-lifecycle'
import { errorMessage } from '../../../shared/errors/error-message'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import type { OCCdHostTransport } from './occd-host-transport'

/** The preflight timed out or lost its channel before the host answered, so it proves nothing about the host. */
export class OCCdPreflightUnansweredError extends Error {
  constructor(cause: unknown) {
    super(errorMessage(cause), { cause })
    this.name = 'OCCdPreflightUnansweredError'
  }
}

export function occdProfilePreflightCommand(
  host: RemoteHostPlatform,
  directory: string,
  nonce: string,
  probeDaemonsUnder?: string,
  recordStartupQualification = false
): string {
  assertPosixOCCdHost(host)
  const standalone = quotePosixShell(
    joinRemotePath(host, directory, OCCD_STANDALONE_POSIX_EXECUTABLE)
  )
  // New candidates use either a standalone binary or pinned Node; host Node fallback could mask an incomplete slot.
  const marker = quotePosixShell(
    joinRemotePath(host, directory, OCCD_NODE_RUNTIME_MARKER_FILENAME)
  )
  const launch = [
    'OCC_BACKGROUND_LAUNCH=1',
    ...(recordStartupQualification ? [`${OCCD_RECORD_STARTUP_QUALIFICATION_ENV}=1`] : []),
    '"$occd_runtime"',
    '${occd_entry:+"$occd_entry"}',
    OCCD_PROFILE_PREFLIGHT_FLAG,
    quotePosixShell(nonce),
    ...(probeDaemonsUnder === undefined ? [] : [quotePosixShell(probeDaemonsUnder)])
  ].join(' ')
  return (
    `if [ -x ${standalone} ]; then occd_runtime=${standalone}; occd_entry=; ` +
    `elif [ -e ${marker} ]; then ${occdNodeSlotRuntimeCommand(host, directory)}${selectOCCdSlotEntryCommand(host, directory)}; ` +
    `else exit 78; fi; unset BUN_BE_BUN BUN_OPTIONS; ${launch}`
  )
}

/** Qualify the candidate; given the served data root, it also names the daemon generations alive there. */
export async function preflightInstalledOCCd(options: {
  conn: OCCdHostTransport
  host: RemoteHostPlatform
  remoteInstallDir: string
  probeDaemonsUnder?: string
  /** POSIX only: the candidate records its startup qualification once its full check passes. */
  recordStartupQualification?: boolean
  fullVersion: string
  /** Override for cross-version updates whose bundled Node differs from the running build's pin. */
  expectedRuntimeIdentity?: OCCdPreflightRuntimeIdentity
  signal?: AbortSignal
}): Promise<OCCdProfilePreflightResponse> {
  const nonce = randomUUID()
  const command = isWindowsRemoteHost(options.host)
    ? await windowsOCCdProfilePreflightCommand(options, nonce)
    : occdProfilePreflightCommand(
        options.host,
        options.remoteInstallDir,
        nonce,
        options.probeDaemonsUnder,
        options.recordStartupQualification
      )
  const output = await execPreflightCommand(options.conn, command, {
    signal: options.signal,
    timeoutMs: OCCD_PROFILE_PREFLIGHT_TIMEOUT_MS,
    wrapCommand: !isWindowsRemoteHost(options.host)
  })
  return parseOCCdProfilePreflight(
    output,
    nonce,
    options.expectedRuntimeIdentity ?? [
      OCCD_NODE_RUNTIME_IDENTITY,
      { runtime: 'bun', runtimeVersion: '*' }
    ],
    options.fullVersion
  )
}

async function execPreflightCommand(
  conn: OCCdHostTransport,
  command: string,
  options: NonNullable<Parameters<typeof execCommand>[2]>
): Promise<string> {
  const systemSsh = conn.usesSystemSshTransport?.() === true
  try {
    return await execCommand(conn, command, options)
  } catch (error) {
    // Only the remote command's own exit is the host's answer; OpenSSH exits 255 for itself.
    const hostExited =
      isSshCommandExitError(error) &&
      !(systemSsh && error.exitCode === SYSTEM_SSH_TRANSPORT_EXIT_CODE)
    if (hostExited || options.signal?.aborted) {
      throw error
    }
    throw new OCCdPreflightUnansweredError(error)
  }
}

// Windows uses plain argv; occd opens no window and needs no background-launch environment.
async function windowsOCCdProfilePreflightCommand(
  options: {
    conn: OCCdHostTransport
    host: RemoteHostPlatform
    remoteInstallDir: string
    probeDaemonsUnder?: string
    signal?: AbortSignal
  },
  nonce: string
): Promise<string> {
  const { host, remoteInstallDir } = options
  const slotAnswer = await execPreflightCommand(
    options.conn,
    occdWindowsSlotOpCommand(host, remoteInstallDir, 'slot-runtime', [remoteInstallDir]),
    { signal: options.signal, wrapCommand: false }
  )
  const runtime = readOCCdWindowsEncodedAnswer(slotAnswer, OCCD_WINDOWS_RUNTIME_MARKER)
  if (!runtime) {
    throw new Error('The Windows host did not name the runtime this occd slot needs.')
  }
  const slotEntry = readWindowsOCCdSlotEntry(slotAnswer, host, remoteInstallDir)
  return occdWindowsNodeCommandLine(runtime, [
    ...(slotEntry ? [slotEntry] : []),
    OCCD_PROFILE_PREFLIGHT_FLAG,
    nonce,
    ...(options.probeDaemonsUnder === undefined ? [] : [options.probeDaemonsUnder])
  ])
}

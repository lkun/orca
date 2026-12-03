/**
 * WSL reads an active slot's liveness, readiness and pid in one guest command; SSH keeps
 * `probeActiveOCCdReadiness`'s separate reads. The answers are judged exactly as those are.
 */
import type { OCCdHostTarget } from '../../managed-server/install/occd-host-transport'
import type { OCCdRemoteContext } from '../../managed-server/install/occd-remote-context'
import { occdLivenessProbeCommand } from '../../managed-server/install/occd-remote-launch'
import { readOCCdReadinessNowCommand } from '../../managed-server/install/occd-remote-readiness-wait'
import { execOCCdRemote } from '../../managed-server/install/occd-remote-runtime-control'
import { OCCD_PID_FILENAME } from '../../managed-server/install/occd-remote-host-support'
import { managedOCCdInstallDir } from '../../managed-server/lifecycle/occd-managed-runtime-context'
import {
  activeOCCdReadinessFromOutput,
  assertActiveOCCdLive,
  OCCdActiveReadinessError
} from '../../managed-server/activation/occd-active-readiness'
import { computeLocalOCCdBuildHash } from '../../managed-server/install/occd-local-build-hash'
import type { ServeReadiness } from '../../server/serve-readiness'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { OCCD_WSL_HOST_ENV } from '../../../shared/remote-runtime/serve-supervisor/occd-server-launch-env'
import { execCommand } from '../../ssh/remote-exec/remote-exec-command'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'

const SECTION_END = '__OCC_WSL_ACTIVE_PROBE_END__'
const WSL_HOST_LAUNCH = '__OCC_WSL_HOST_LAUNCH__'
const OTHER_LAUNCH = '__OCC_OTHER_LAUNCH__'

/**
 * How the serving occd was started: by a WSL host (it carries the marker), some other way
 * (usually an SSH host pointed at the distro, #43632), or unknown when its environment is unreadable.
 */
export type WslOCCdLaunchMode = 'wsl-host' | 'other' | 'unknown'

type WslContext = OCCdRemoteContext<OCCdHostTarget>

function pidFile(context: WslContext, fullVersion: string): string {
  return quotePosixShell(
    joinRemotePath(context.host, managedOCCdInstallDir(context, fullVersion), OCCD_PID_FILENAME)
  )
}

function pidCommand(context: WslContext, fullVersion: string): string {
  return `cat ${pidFile(context, fullVersion)} 2>/dev/null || true`
}

/**
 * The readiness file says nothing of the launch, so read the process's own environment. An
 * unreadable or empty one (another user's process, a kernel thread) prints nothing: unknown.
 */
function launchModeCommand(context: WslContext, fullVersion: string): string {
  return (
    `occd_lp=$(cat ${pidFile(context, fullVersion)} 2>/dev/null); case "$occd_lp" in "" | *[!0-9]*) ;; ` +
    `*) occd_le=$(tr '\\0' '\\n' 2>/dev/null < "/proc/$occd_lp/environ"); ` +
    `if [ -n "$occd_le" ]; then if printf '%s\\n' "$occd_le" | ` +
    `grep -qx ${quotePosixShell(`${OCCD_WSL_HOST_ENV}=1`)}; then echo ${WSL_HOST_LAUNCH}; ` +
    `else echo ${OTHER_LAUNCH}; fi; fi;; esac`
  )
}

function parseLaunchMode(output: string): WslOCCdLaunchMode {
  // A pid file without its newline runs the pid and the answer together.
  return output.includes(WSL_HOST_LAUNCH)
    ? 'wsl-host'
    : output.includes(OTHER_LAUNCH)
      ? 'other'
      : 'unknown'
}

function parsePid(output: string): number | null {
  const pid = Number.parseInt(output, 10)
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null
}

export async function readWslOCCdPid(
  context: WslContext,
  fullVersion: string,
  signal?: AbortSignal
): Promise<number | null> {
  return parsePid(
    await execCommand(context.connection, pidCommand(context, fullVersion), { signal })
  )
}

/** Each section ends with a marker on its own line; the newline before it is the probe's own. */
export function wslOCCdActiveProbeCommand(context: WslContext, fullVersion: string): string {
  const installDir = managedOCCdInstallDir(context, fullVersion)
  const end = `printf '\\n%s\\n' ${SECTION_END}`
  return [
    occdLivenessProbeCommand(context.host, installDir),
    end,
    readOCCdReadinessNowCommand(context.host, installDir),
    end,
    pidCommand(context, fullVersion),
    // Same section as the pid: parsePid reads only its first number.
    launchModeCommand(context, fullVersion)
  ].join('\n')
}

export async function probeWslActiveOCCd(
  context: WslContext,
  localOCCdDir: string,
  fullVersion: string,
  signal?: AbortSignal
): Promise<{ readiness: ServeReadiness; pid: number | null; launch: WslOCCdLaunchMode }> {
  const output = await execOCCdRemote(
    { conn: context.connection, host: context.host, signal },
    wslOCCdActiveProbeCommand(context, fullVersion)
  )
  const sections = output.split(`\n${SECTION_END}\n`)
  if (sections.length !== 3) {
    throw new OCCdActiveReadinessError(
      'unverifiable',
      `occd ${fullVersion} process state is unverifiable.`
    )
  }
  const [liveness = '', readiness = '', pid = ''] = sections
  const expectation = { buildHash: computeLocalOCCdBuildHash(localOCCdDir), fullVersion }
  assertActiveOCCdLive(liveness, expectation)
  return {
    readiness: activeOCCdReadinessFromOutput(context.host, readiness, expectation),
    pid: parsePid(pid),
    launch: parseLaunchMode(pid)
  }
}

import { homedir } from 'node:os'
import { join } from 'node:path'
import { AGENT_HOOK_CONSENT_ACTIVE } from '../../../shared/agent-hook-listener/configuration/agent-hook-consent'
import {
  knownOCCAccountRoots,
  readOCCRootTrace,
  savedOCCProfileMarkers
} from '../../../shared/agent-hook-listener/configuration/occ-root-trace-read'
import { OCCD_MANAGED_ACTIVATION_ROOT_ENV } from '../../../shared/remote-runtime/serve-supervisor/occd-managed-launch-env'
import {
  OCC_SERVE_DESKTOP_PROFILE_ENV,
  OCCD_AGENT_HOOK_FRESH_HOST_ENV
} from '../../../shared/remote-runtime/serve-supervisor/occd-server-launch-env'
import type { AgentHookFootprint } from './agent-hook-footprint-file'

let traceAtEntry: AgentHookFootprint = 'unknown'
let capturedAtEntry = false

export { readOCCRootTrace, savedOCCProfileMarkers }

/** Must run before this process writes into those folders; a later read would see its own files. */
export function captureOCCRootTraceAtEntry(
  roots: readonly string[],
  savedProfileMarkers: readonly string[],
  active = AGENT_HOOK_CONSENT_ACTIVE
): void {
  if (active) {
    traceAtEntry = readOCCRootTrace(roots, savedProfileMarkers)
    capturedAtEntry = true
  }
}

/**
 * A server someone started themselves (`occ serve`, or the server binary) decides for itself, like
 * the desktop: it looks at every folder an OCC keeps in the account before writing. One a desktop
 * deployed never looks, because the deploy's files are already there; it takes the desktop's check.
 * Windows never looks: its later hook check lists whole folders, so a server there stays automatic.
 */
export function captureHandStartedServerTraceAtEntry(
  userDataPath: string,
  env: NodeJS.ProcessEnv = process.env,
  active = AGENT_HOOK_CONSENT_ACTIVE,
  home?: string,
  platform = process.platform
): void {
  // `occ serve` and a deploying desktop both write here before the server starts, so each looks first.
  if (
    active &&
    platform !== 'win32' &&
    !env[OCCD_MANAGED_ACTIVATION_ROOT_ENV] &&
    env[OCC_SERVE_DESKTOP_PROFILE_ENV] !== '1'
  ) {
    captureOCCRootTraceAtEntry(
      [userDataPath, ...knownOCCAccountRoots(home ?? homedir(), env)],
      savedOCCProfileMarkers(userDataPath),
      active
    )
  }
}

/**
 * A server a desktop deployed cannot tell its own fresh files from an earlier OCC's, so it takes the
 * deploying desktop's check, made before the first write. A process that captured its own never does.
 */
export function isFreshHostServerLaunch(
  env: NodeJS.ProcessEnv,
  active = AGENT_HOOK_CONSENT_ACTIVE,
  home = homedir()
): boolean {
  if (!active || env[OCCD_AGENT_HOOK_FRESH_HOST_ENV] !== '1') {
    return false
  }
  // `occ serve` looked at this server's own data folder before unpacking into it.
  if (env[OCC_SERVE_DESKTOP_PROFILE_ENV] === '1') {
    return true
  }
  // The desktop checked the default folders only; a deployed server kept anywhere else stays on automatic setup.
  return (
    Boolean(env[OCCD_MANAGED_ACTIVATION_ROOT_ENV]) && env.OCC_USER_DATA === join(home, '.occ')
  )
}

export function occRootTraceAtEntry(env: NodeJS.ProcessEnv = process.env): AgentHookFootprint {
  return !capturedAtEntry && isFreshHostServerLaunch(env) ? 'absent' : traceAtEntry
}

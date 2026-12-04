/** Name children by stable OCC session id; provider ids rotate on clear. Reject cross-host claims; retain worker handles for non-orchestration surfaces.
 * Pin the CLI by absolute launcher and user-data path because login shells can reorder PATH; older CLIs refuse the structured marker.
 * Reuse the PTY CLI-path rule: Linux installs as occ-ide to avoid GNOME OCC (#7904). Never fall back to bare or inherited launchers.
 * Empty remote selectors to mask the parent env; explicit flags still work, and login profiles can re-export selectors.
 * Omit pane identity: hooks and mobile status assume a live PTY leaf. Resolve worker identity at every spawn, including recovery and clear. */

import {
  getAppEnvironment,
  hasAppEnvironment
} from '../../../../shared/app-lifecycle/app-environment'
import {
  CALLER_IDENTITY_ENV,
  OCC_AGENT_SESSION_ID_ENV,
  OCC_AGENT_SESSION_SPAWN_TOKEN_ENV
} from '../../../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import {
  OCC_SCRUB_SAFE_LAUNCH_ENV,
  OCC_SCRUB_SAFE_PANE_ENV
} from '../../../../shared/agent-hook-listener/transport/agent-hook-scrub-safe-env'
import { OCC_STRUCTURED_SESSION_ENV } from '../../../../shared/agent-launch/environment/structured-session-marker'
import { withCliRuntimeOnPath } from '../../../../shared/shell/command-resolution/node-cli-command-resolution'
import { withCliRuntimeOnPathAsync } from '../../../../shared/shell/command-resolution/node-cli-command-async-resolution'
import { prependOCCCliDirToChildPath } from '../../../cli/launchers/occ-cli-child-path'
import { AGENT_HOOK_RUNTIME_ENV_KEYS } from '../../../ipc/pty/host-env/spawn-env-keys'
import { REMOTE_RUNTIME_SELECTOR_ENV_KEYS } from '../../../ipc/pty/host-env/inherited-occ-identity-env'
import { resolveStructuredWorkerIdentityForSession } from '../../orchestration/terminal-authority/structured-sessions/structured-worker-authority'
import { LAYOUT_OWNER_ENV_KEYS } from '../../../../shared/workspace-layout/layout-owner-startup'

/** Substituted by the dark builds (config/dark-build-switches.cjs); undeclared elsewhere. */
declare const OCC_LAYOUT_OWNER: 'window' | 'main' | undefined

/** Remove inherited pane identity so hooks and the CLI cannot attribute the chat to the host's launching pane; the seal keeps a worker's own handle. */
export const STRUCTURED_CHILD_ENV_TO_DELETE: readonly string[] = [
  'OCC_PANE_KEY',
  'OCC_TAB_ID',
  'OCC_WORKTREE_ID',
  'OCC_WORKSPACE_ID',
  'OCC_TERMINAL_HANDLE',
  'OCC_AGENT_LAUNCH_TOKEN',
  OCC_SCRUB_SAFE_PANE_ENV,
  OCC_SCRUB_SAFE_LAUNCH_ENV,
  ...AGENT_HOOK_RUNTIME_ENV_KEYS,
  // OCC's own layout path, as in terminals (build-mode-env.ts).
  // oxlint-disable-next-line unicorn/no-typeof-undefined -- undeclared outside dark builds; a bare read throws.
  ...(typeof OCC_LAYOUT_OWNER !== 'undefined' && OCC_LAYOUT_OWNER === 'main'
    ? LAYOUT_OWNER_ENV_KEYS
    : [])
]

export type SealedStructuredSessionChild = {
  env: Record<string, string>
  /** Removed from what the child inherits, after `env` is laid over it. */
  envToDelete: string[]
  /** Reapply session identity when agents rebuild command env. Exclude the child-only spawn token and PATH, which would freeze login-shell restoration; Codex core already inherits PATH. */
  commandEnv: Record<string, string>
}

/** Strip the inherited keys composition names; sealed identity keys survive. Put cliRuntimeCommand's directory behind this app's CLI so the Node launcher finds its runtime. */
export function sealStructuredSessionChild(input: {
  sessionId: string
  spawnToken: string
  env: Record<string, string>
  inheritedEnvToDelete: readonly string[]
  cliRuntimeCommand?: string
}): SealedStructuredSessionChild {
  // Why: pair before naming the child so this app's CLI dir stays ahead of a runtime dir holding another `occ`.
  const paired = input.cliRuntimeCommand
    ? withCliRuntimeOnPath(input.cliRuntimeCommand, input.env, { platform: process.platform })
    : input.env
  const identity = childIdentity(input.sessionId, paired)
  const named = new Set([...Object.keys(identity.commandEnv), OCC_AGENT_SESSION_SPAWN_TOKEN_ENV])
  return {
    env: { ...identity.env, [OCC_AGENT_SESSION_SPAWN_TOKEN_ENV]: input.spawnToken },
    envToDelete: input.inheritedEnvToDelete.filter((key) => !named.has(key)),
    commandEnv: identity.commandEnv
  }
}

/** Async counterpart to sealStructuredSessionChild, keeping runtime PATH pairing off the main thread. */
export async function sealStructuredSessionChildAsync(input: {
  sessionId: string
  spawnToken: string
  env: Record<string, string>
  inheritedEnvToDelete: readonly string[]
  cliRuntimeCommand?: string
}): Promise<SealedStructuredSessionChild> {
  const paired = input.cliRuntimeCommand
    ? await withCliRuntimeOnPathAsync(input.cliRuntimeCommand, input.env, {
        platform: process.platform
      })
    : input.env
  const identity = childIdentity(input.sessionId, paired)
  const named = new Set([...Object.keys(identity.commandEnv), OCC_AGENT_SESSION_SPAWN_TOKEN_ENV])
  return {
    env: { ...identity.env, [OCC_AGENT_SESSION_SPAWN_TOKEN_ENV]: input.spawnToken },
    envToDelete: input.inheritedEnvToDelete.filter((key) => !named.has(key)),
    commandEnv: identity.commandEnv
  }
}

function childIdentity(
  sessionId: string,
  childEnv: Record<string, string>
): { env: Record<string, string>; commandEnv: Record<string, string> } {
  const identity = resolveStructuredWorkerIdentityForSession(sessionId, null)
  const named: Record<string, string> = {
    ...(identity ? { OCC_TERMINAL_HANDLE: identity.handle } : {}),
    [OCC_AGENT_SESSION_ID_ENV]: sessionId,
    [OCC_STRUCTURED_SESSION_ENV]: '1'
  }
  const env = { ...childEnv, ...named }
  return { env, commandEnv: { ...named, ...applyThisAppCli(env) } }
}

/** Without an installed app environment, no user-data root is known; inventing one would write the CLI shim into the wrong directory. */
function applyThisAppCli(env: Record<string, string>): Record<string, string> {
  delete env.OCC_CLI_COMMAND
  if (!hasAppEnvironment()) {
    return {}
  }
  const app = getAppEnvironment()
  const userDataPath = app.getPath('userData')
  const isPackaged = app.isPackaged()
  const set: Record<string, string> = { OCC_USER_DATA_PATH: userDataPath }
  for (const key of REMOTE_RUNTIME_SELECTOR_ENV_KEYS) {
    set[key] = ''
  }
  Object.assign(env, set)
  const launcher = prependOCCCliDirToChildPath(env, {
    isPackaged,
    userDataPath,
    resourcesPath: process.resourcesPath ?? null
  })
  if (launcher) {
    set.OCC_CLI_COMMAND = launcher
    env.OCC_CLI_COMMAND = launcher
  } else {
    console.warn(
      "[structured-session] This app's CLI launcher did not resolve; the session's child has no OCC_CLI_COMMAND."
    )
  }
  return set
}

/** A sealed child's environment without its caller identity; the structured marker stays, so
 *  OCC's CLI refuses to guess a caller rather than name another chat. */
export function withoutCallerIdentity(
  env: Readonly<Record<string, string>>,
  envToDelete: readonly string[]
): { env: Record<string, string>; envToDelete: string[] } {
  const kept = Object.fromEntries(
    Object.entries(env).filter(([key]) => !CALLER_IDENTITY_ENV.includes(key))
  )
  return { env: kept, envToDelete: [...new Set([...envToDelete, ...CALLER_IDENTITY_ENV])] }
}

/** A chat's seal with no caller, for a shared tool process that a non-chat spawn may start: it keeps
 *  this environment for every later chat, so it carries the marker and this app's CLI too. */
export function sealSharedToolProcessChild(
  env: Readonly<Record<string, string>>,
  envToDelete: readonly string[]
): { env: Record<string, string>; envToDelete: string[] } {
  const sealed: Record<string, string> = { ...env, [OCC_STRUCTURED_SESSION_ENV]: '1' }
  applyThisAppCli(sealed)
  return withoutCallerIdentity(sealed, [...envToDelete, ...STRUCTURED_CHILD_ENV_TO_DELETE])
}

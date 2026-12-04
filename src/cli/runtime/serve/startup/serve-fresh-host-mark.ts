import { homedir } from 'node:os'
import { AGENT_HOOK_CONSENT_ACTIVE } from '../../../../shared/agent-hook-listener/configuration/agent-hook-consent'
import { OCCD_AGENT_HOOK_FRESH_HOST_ENV } from '../../../../shared/remote-runtime/serve-supervisor/occd-server-launch-env'

/**
 * `occ serve` unpacks the server into the data folder before starting it, so the server would always
 * find OCC's files there. This looks first, at every folder an OCC keeps in the account, and tells
 * the server through its environment. An inherited value is never trusted: each serve looks itself.
 * Windows never looks: its later hook check lists whole folders, so a server there stays automatic.
 */
export async function markServeFreshHost(
  resolveUserDataPath: () => string,
  env: NodeJS.ProcessEnv = process.env,
  active = AGENT_HOOK_CONSENT_ACTIVE,
  home?: string,
  platform = process.platform
): Promise<void> {
  if (!active) {
    return
  }
  env[OCCD_AGENT_HOOK_FRESH_HOST_ENV] = ''
  if (platform === 'win32') {
    return
  }
  const { knownOCCAccountRoots, readOCCRootTrace, savedOCCProfileMarkers } =
    await import('../../../../shared/agent-hook-listener/configuration/occ-root-trace-read.js')
  const userDataPath = resolveUserDataPath()
  const trace = readOCCRootTrace(
    [userDataPath, ...knownOCCAccountRoots(home ?? homedir(), env)],
    savedOCCProfileMarkers(userDataPath)
  )
  if (trace === 'absent') {
    env[OCCD_AGENT_HOOK_FRESH_HOST_ENV] = '1'
  }
}

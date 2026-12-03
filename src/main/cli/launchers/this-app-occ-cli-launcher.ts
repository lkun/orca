// This app's `occ` CLI by absolute path, as its own terminals get it (occ-cli-child-path.ts), for
// the MCP config entries that run it. Resolved once per data folder: a run's launcher doesn't move.
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { prependOCCCliDirToChildPath } from './occ-cli-child-path'

const resolved = new Map<string, string | null>()

export function thisAppOCCCliLauncher(userDataPath: string): string | null {
  if (!resolved.has(userDataPath)) {
    resolved.set(
      userDataPath,
      prependOCCCliDirToChildPath(
        {},
        {
          isPackaged: getAppEnvironment().isPackaged(),
          userDataPath,
          resourcesPath: process.resourcesPath ?? null
        }
      )
    )
  }
  return resolved.get(userDataPath) ?? null
}

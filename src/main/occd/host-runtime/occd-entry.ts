import process from 'node:process'
import { startBackendCore } from '../../backend/core-runtime'
import { resolveUserDataPath } from './occd-app-paths'
import { prepareOCCdCliLauncher } from '../serve-startup/occd-cli-launcher'
import { installOCCdHostAdapters, runOCCdQuitHandlers } from './occd-host-adapters'
import { prepareOCCdSecretStoreAndMigrate } from '../credentials/occd-secret-store-startup'
import type { OCCdHandle, OCCdOptions } from '../serve-startup/occd-start-contract'
import { stampRuntimeSourceEnv } from '../../../shared/remote-runtime/host-catalog/runtime-source-env'
import { OCC_SERVE_SUPERVISED_ENV } from '../../../shared/remote-runtime/serve-supervisor/serve-supervised-terminal-durability'

/** Resolve after transport readiness publishes the desktop-compatible serve payload. */
export async function startOCCd(options: OCCdOptions = {}): Promise<OCCdHandle> {
  installOCCdHostAdapters()
  // Inherited terminal identity must not fence occd’s CLI children to the launching desktop.
  stampRuntimeSourceEnv(process.env, null)
  const userDataPath = resolveUserDataPath()
  // Override inherited data roots so CLI-shared Codex homes resolve on this host.
  process.env.OCC_USER_DATA_PATH = userDataPath
  return startBackendCore({
    userDataPath,
    supervised: process.env[OCC_SERVE_SUPERVISED_ENV] === '1',
    options,
    prepareCliLauncher: prepareOCCdCliLauncher,
    prepareSecrets: prepareOCCdSecretStoreAndMigrate,
    runQuitHandlers: runOCCdQuitHandlers
  })
}

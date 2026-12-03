import { createE2EConfig, type E2EConfig } from '../../../shared/app-lifecycle/launch/e2e-config'

export function getMainE2EConfig(): E2EConfig {
  return createE2EConfig({
    headless: process.env.OCC_E2E_HEADLESS === '1',
    userDataDir: process.env.OCC_E2E_USER_DATA_DIR ?? null
  })
}

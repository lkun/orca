import type { ManagedOCCdPreloadApi } from '../../../../../preload/api/runtime/managed-occd-api'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'

/** Web fallback stubs cannot manage SSH hosts. */
export function getManagedOCCdApi(): ManagedOCCdPreloadApi | undefined {
  return isWebClientLocation() ? undefined : window.api.runtimeEnvironments.managedOCCd
}

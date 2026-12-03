// Whether a bot's OCC Cloud features wait on this window's OCC sign-in.
import { useAppStore } from '@/store'
import { useBotHostConnectorStatus } from '@/lib/bot-catalog'
import { occCloudNeedsSignIn } from '../../../../shared/bots/host-occ-sign-in'
import type { OCCProfileAuthStatus } from '../../../../shared/occ-profiles/occ-profiles'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'

function signedOut(status: OCCProfileAuthStatus | null): boolean {
  return status?.state === 'local' || status?.state === 'reconnect-required'
}

/** `useOCCCloudSignedOut` for code outside React. */
export function readOCCCloudSignedOut(hostId: ExecutionHostId = LOCAL_EXECUTION_HOST_ID): boolean {
  return (
    hostId === LOCAL_EXECUTION_HOST_ID && signedOut(useAppStore.getState().occProfileAuthStatus)
  )
}

/**
 * Whether OCC Cloud features of `hostId`'s bots wait on this window's sign-in. Only this computer's:
 * Sign in here signs in this desktop, never a paired server.
 */
export function useOCCCloudSignedOut(hostId: ExecutionHostId = LOCAL_EXECUTION_HOST_ID): boolean {
  return useAppStore(
    (state) => hostId === LOCAL_EXECUTION_HOST_ID && signedOut(state.occProfileAuthStatus)
  )
}

/**
 * Whether this computer's bots wait on its OCC sign-in: signed out, or signed in with a sign-in OCC
 * Cloud refuses (its bots.list connector status), which only signing in again fixes.
 */
export function useOCCCloudNeedsSignIn(): boolean {
  const signedOut = useOCCCloudSignedOut(LOCAL_EXECUTION_HOST_ID)
  const connector = useBotHostConnectorStatus(LOCAL_EXECUTION_HOST_ID)
  return signedOut || occCloudNeedsSignIn(connector)
}

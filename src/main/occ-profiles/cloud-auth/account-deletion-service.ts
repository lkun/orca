import type {
  AccountDeletionPreviewResult,
  AccountDeletionStartResult
} from '../../../shared/occ-profiles/account-deletion'
import { ensureActiveOCCProfile, type ActiveOCCProfileState } from '../profile-index-store'
import {
  runWithFreshOCCCloudSession,
  type CloudSessionOperationResult
} from '../cloud-session/profile-cloud-session-refresh'
import {
  getOCCCloudAuthConfig,
  isOCCCloudDevAuthEnabled,
  type OCCCloudAuthConfig
} from './profile-cloud-auth-config'
import { OCCCloudRequestError } from './profile-cloud-client'
import type { OCCCloudSession } from '../cloud-session/profile-cloud-session-store'
import {
  AccountDeletionRequestError,
  fetchOCCAccountDeletionPreview,
  startOCCAccountDeletion,
  type AccountDeletionStartResponse
} from './account-deletion-client'

function shouldRetryAfterAccessTokenRefresh(error: unknown): boolean {
  return (
    error instanceof OCCCloudRequestError &&
    error.statusCode === 401 &&
    error.errorCode !== 'invalid_grant'
  )
}

type AccountDeletionSessionCallResult<T> =
  | { status: 'unconfigured' }
  | { status: 'reconnect-required' }
  | { status: 'ok'; value: T }
  | { status: 'request-error'; error: OCCCloudRequestError }

async function runAccountDeletionSessionCall<T>(
  userDataPath: string,
  call: (
    config: OCCCloudAuthConfig,
    session: OCCCloudSession,
    active: ActiveOCCProfileState
  ) => Promise<T>
): Promise<AccountDeletionSessionCallResult<T>> {
  const active = ensureActiveOCCProfile(userDataPath)
  if (isOCCCloudDevAuthEnabled()) {
    return { status: 'unconfigured' }
  }
  const configState = getOCCCloudAuthConfig()
  if (!configState.configured) {
    return { status: 'unconfigured' }
  }
  const operation: CloudSessionOperationResult<
    { ok: true; value: T } | { ok: false; error: OCCCloudRequestError }
  > = await runWithFreshOCCCloudSession(
    configState.config,
    active,
    userDataPath,
    async (session) => {
      try {
        return { ok: true as const, value: await call(configState.config, session, active) }
      } catch (error) {
        if (error instanceof OCCCloudRequestError && !shouldRetryAfterAccessTokenRefresh(error)) {
          return { ok: false as const, error }
        }
        throw error
      }
    }
  )
  if (operation.status !== 'ok') {
    return { status: 'reconnect-required' }
  }
  return operation.value.ok
    ? { status: 'ok', value: operation.value.value }
    : { status: 'request-error', error: operation.value.error }
}

export async function previewCurrentOCCAccountDeletion(
  userDataPath: string,
  fetchImpl: typeof fetch = fetch
): Promise<AccountDeletionPreviewResult> {
  try {
    const result = await runAccountDeletionSessionCall(userDataPath, (config, session) =>
      fetchOCCAccountDeletionPreview(config, session, fetchImpl)
    )
    if (result.status === 'unconfigured' || result.status === 'reconnect-required') {
      return { status: result.status }
    }
    if (result.status === 'ok') {
      return { status: 'ok', preview: result.value }
    }
    if (result.error.statusCode === 429) {
      return { status: 'rate-limited' }
    }
    return { status: 'failed', error: result.error.errorCode ?? result.error.message }
  } catch (error) {
    return { status: 'failed', error: error instanceof Error ? error.message : String(error) }
  }
}

function mapStartRequestError(error: OCCCloudRequestError): AccountDeletionStartResult {
  if (error.statusCode === 409 && error.errorCode === 'blocked') {
    const blockerReason =
      error instanceof AccountDeletionRequestError ? error.blockerReason : undefined
    return { status: 'blocked', ...(blockerReason !== undefined ? { blockerReason } : {}) }
  }
  if (error.statusCode === 429) {
    return { status: 'failed', error: 'rate_limited', errorCode: 'rate_limited' }
  }
  // Only auth's own 502 { error: 'upstream_error' } guarantees not-frozen; infra 5xx is ambiguous.
  if (error.statusCode >= 500 && error.errorCode !== 'upstream_error') {
    return {
      status: 'failed',
      error: error.errorCode ?? error.message,
      errorCode: 'unknown_outcome'
    }
  }
  const errorCode = error.errorCode
  return {
    status: 'failed',
    error: errorCode ?? error.message,
    ...(errorCode ? { errorCode } : {})
  }
}

type StartAttemptOutcome = AccountDeletionStartResponse | { status: 'account_changed' }

export async function startCurrentOCCAccountDeletion(
  userDataPath: string,
  email: string,
  expectedUserId: string,
  fetchImpl: typeof fetch = fetch
): Promise<AccountDeletionStartResult> {
  const trimmedEmail = email.trim()
  if (!trimmedEmail) {
    return { status: 'failed', error: 'email_mismatch', errorCode: 'email_mismatch' }
  }
  const trimmedUserId = expectedUserId.trim()
  if (!trimmedUserId) {
    return { status: 'failed', error: 'reconnect_required', errorCode: 'reconnect_required' }
  }
  let startSent = false
  try {
    const result = await runAccountDeletionSessionCall<StartAttemptOutcome>(
      userDataPath,
      (config, session, active) => {
        // If another window switched accounts while the native confirmation was open, refuse to send.
        if (
          active.profile.cloud?.userId !== trimmedUserId ||
          (session.identity !== undefined && session.identity.userId !== trimmedUserId)
        ) {
          return Promise.resolve({ status: 'account_changed' })
        }
        startSent = true
        return startOCCAccountDeletion(config, session, trimmedEmail, fetchImpl)
      }
    )
    if (result.status === 'unconfigured') {
      return { status: 'failed', error: 'unconfigured', errorCode: 'unconfigured' }
    }
    if (result.status === 'reconnect-required') {
      return { status: 'failed', error: 'reconnect_required', errorCode: 'reconnect_required' }
    }
    if (result.status === 'ok') {
      if (result.value.status === 'account_changed') {
        return { status: 'failed', error: 'reconnect_required', errorCode: 'reconnect_required' }
      }
      return { status: result.value.status }
    }
    return mapStartRequestError(result.error)
  } catch (error) {
    if (error instanceof OCCCloudRequestError) {
      return mapStartRequestError(error)
    }
    // Without an HTTP verdict after sending POST, the server may already have frozen the account.
    return {
      status: 'failed',
      error: error instanceof Error ? error.message : String(error),
      ...(startSent ? { errorCode: 'unknown_outcome' } : {})
    }
  }
}

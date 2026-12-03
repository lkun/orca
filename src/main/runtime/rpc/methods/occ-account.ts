import { defineMethod, defineStreamingMethod, type RpcContext } from '../core'
import { rpcCallerOperationKey } from '../callers/rpc-caller-identity'
import type { OCCServerSignIn } from '../../../occ-profiles/occ-server-sign-in'
import { resolveOCCServerSignIn } from '../../../occ-profiles/occ-server-sign-in-slot'
import {
  OCCAccountSelectOrgParams,
  OCCAccountSignInCompleteParams,
  OCCAccountSignInFlowParams,
  OCCAccountSignInStartParams,
  OCCAccountSignInWaitParams,
  OCCAccountUnsubscribeParams
} from '../../../../shared/rpc-contract/occ-account-params'

// Per-process counter: same-millisecond subscriptions must not evict each other's cleanup.
let subscriptionSeq = 0

async function server(): Promise<OCCServerSignIn> {
  const installed = await resolveOCCServerSignIn()
  if (!installed) {
    throw new Error('Signing in to OCC is not available on this host. Update OCC on it.')
  }
  return installed
}

function flowOwner({ caller }: Pick<RpcContext, 'caller'>): string {
  if (!caller) {
    throw new Error('This client cannot sign this host in.')
  }
  return rpcCallerOperationKey(caller)
}

// `workspace`: anyone who can run commands here could run the sign-in in a terminal anyway.
export const OCC_ACCOUNT_METHODS = [
  defineMethod({
    name: 'occAccount.status',
    permission: 'workspace',
    params: null,
    handler: async () => (await server()).status()
  }),
  defineMethod({
    name: 'occAccount.signIn.start',
    permission: 'workspace',
    params: OCCAccountSignInStartParams,
    handler: async ({ switchAccount, approveInBrowser }, ctx) =>
      (await server()).startSignIn(flowOwner(ctx), switchAccount ? 'switch-account' : 'sign-in', {
        approveInBrowser
      })
  }),
  defineMethod({
    name: 'occAccount.signIn.wait',
    permission: 'workspace',
    params: OCCAccountSignInWaitParams,
    handler: async ({ flowId, afterRevision }, ctx) =>
      (await server()).waitSignIn(flowOwner(ctx), flowId, afterRevision, ctx.signal)
  }),
  defineMethod({
    name: 'occAccount.signIn.complete',
    permission: 'workspace',
    params: OCCAccountSignInCompleteParams,
    handler: async ({ flowId, code, state, redirectUri }, ctx) =>
      (await server()).completeSignIn(flowOwner(ctx), flowId, { code, state, redirectUri })
  }),
  defineMethod({
    name: 'occAccount.signIn.cancel',
    permission: 'workspace',
    params: OCCAccountSignInFlowParams,
    handler: async ({ flowId }, ctx) => (await server()).cancelSignIn(flowOwner(ctx), flowId)
  }),
  defineMethod({
    name: 'occAccount.selectOrg',
    permission: 'workspace',
    params: OCCAccountSelectOrgParams,
    handler: async ({ orgId }) => (await server()).selectOrg(orgId)
  }),
  defineMethod({
    name: 'occAccount.signOut',
    permission: 'workspace',
    params: null,
    handler: async () => (await server()).signOut()
  }),
  defineStreamingMethod({
    name: 'occAccount.subscribe',
    permission: 'workspace',
    params: null,
    handler: async (_params, { runtime, connectionId }, emit) => {
      const account = await server()
      await new Promise<void>((resolve) => {
        const unsubscribe = account.onChanged((status) => emit({ type: 'status', status }))
        const subscriptionId = `occ-account-${connectionId ?? 'inproc'}-${++subscriptionSeq}`
        runtime.registerSubscriptionCleanup(
          subscriptionId,
          () => {
            unsubscribe()
            emit({ type: 'end' })
            resolve()
          },
          connectionId
        )
        emit({ type: 'ready', subscriptionId, status: account.status() })
      })
    }
  }),
  defineMethod({
    name: 'occAccount.unsubscribe',
    permission: 'workspace',
    params: OCCAccountUnsubscribeParams,
    handler: async ({ subscriptionId }, { runtime }) => {
      runtime.cleanupSubscription(subscriptionId)
      return { unsubscribed: true }
    }
  })
]

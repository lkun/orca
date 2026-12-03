/** Desktop main publishes managed-server actions for runtime RPC; headless hosts without a registry advertise none. */
import type {
  OCCdManagedPastLiveTerminals,
  OCCdManagedCancelStopResult,
  OCCdManagedDeployResult,
  OCCdManagedForgetResult,
  OCCdManagedRecoveryResult,
  OCCdManagedRollbackResult,
  OCCdManagedRuntimeStatus,
  OCCdManagedStopResult
} from '../../../../shared/remote-runtime/occd-lifecycle/occd-managed-runtime'

export type ManagedServerActions = {
  /** `terminalCensus: false` reports terminals as uncounted instead of asking the server. */
  status: (
    selector: string,
    options?: { terminalCensus?: boolean }
  ) => Promise<OCCdManagedRuntimeStatus>
  update: (
    selector: string,
    force: boolean,
    pastLiveTerminals?: OCCdManagedPastLiveTerminals,
    /** With force, accepts that terminals occd runs itself end when the census cannot count them. */
    endInProcessTerminals?: boolean
  ) => Promise<OCCdManagedDeployResult>
  rollback: (selector: string) => Promise<OCCdManagedRollbackResult>
  /** `acceptChangedState` restores the snapshot over state a rejected build changed. */
  recover: (selector: string, acceptChangedState?: boolean) => Promise<OCCdManagedRecoveryResult>
  stop: (selector: string) => Promise<OCCdManagedStopResult>
  cancelStop: (selector: string) => Promise<OCCdManagedCancelStopResult>
  forget: (selector: string) => Promise<OCCdManagedForgetResult>
  /** Forget only while another saved entry still manages the same server. */
  forgetRedundant: (selector: string) => Promise<OCCdManagedForgetResult>
}

let registered: ManagedServerActions | null = null

export function registerManagedServerActions(actions: ManagedServerActions | null): void {
  registered = actions
}

export function getManagedServerActions(): ManagedServerActions | null {
  return registered
}

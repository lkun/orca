/** A supervised foreground server's side of its supervisor's IPC channel. Losing the channel ends this process; a candidate serves nothing until its cutover commits. */
import {
  OCC_SERVE_CANDIDATE_TXN_ENV,
  OCC_SERVE_SUPERVISOR_IPC_ENV,
  OCCD_SUPERVISOR_IPC_VERSION,
  occdSupervisorMessage,
  parseOCCdSupervisorMessage,
  type OCCdCandidateBound,
  type OCCdSupervisorMessage
} from '../../../shared/remote-runtime/serve-supervisor/occd-supervised-update-handoff'

type SupervisedProcess = {
  env: NodeJS.ProcessEnv
  connected?: boolean
  send?: (message: unknown) => boolean
  on(event: string, listener: (value: unknown) => void): unknown
  off(event: string, listener: (value: unknown) => void): unknown
}

export class OCCdSupervisorLostError extends Error {
  constructor(reason: string) {
    super(`The update supervisor is gone (${reason}); this server stops without serving.`)
  }
}

let owned = false
let candidate: OCCdCandidateCommit | null = null

/** One cutover's gate: `arm` before the profile is taken, `commit` before anything is served. */
class OCCdCandidateCommit {
  private readonly lost = Promise.withResolvers<never>()
  private readonly received = new Map<'arm' | 'commit', PromiseWithResolvers<void>>([
    ['arm', Promise.withResolvers<void>()],
    ['commit', Promise.withResolvers<void>()]
  ])
  committed = false

  constructor(
    private readonly txn: string,
    private readonly host: SupervisedProcess
  ) {
    // Every waiter races `lost`; an unobserved rejection must not take the process down first.
    this.lost.promise.catch(() => {})
    host.on('message', this.onMessage)
    host.on('disconnect', this.onDisconnect)
    if (!host.connected) {
      this.abort('channel closed before start')
    }
  }

  private readonly onMessage = (value: unknown): void => {
    const message = parseOCCdSupervisorMessage(value, this.txn)
    if (message && message.kind !== 'bound') {
      this.received.get(message.kind)?.resolve()
    }
  }

  private readonly onDisconnect = (): void => this.abort('channel closed')

  abort(reason: string): void {
    this.lost.reject(new OCCdSupervisorLostError(reason))
  }

  private async until(kind: 'arm' | 'commit'): Promise<void> {
    const waiter = this.received.get(kind)
    await Promise.race([waiter?.promise, this.lost.promise])
  }

  armed(): Promise<void> {
    return this.until('arm')
  }

  /** Reports the bound endpoint privately, then holds until the supervisor's durable commit. */
  async commit(bound: () => Promise<OCCdCandidateBound>): Promise<void> {
    const message: OCCdSupervisorMessage = occdSupervisorMessage(this.txn, {
      kind: 'bound',
      bound: await Promise.race([bound(), this.lost.promise])
    })
    if (this.host.connected) {
      this.host.send?.(message)
    } else {
      this.abort('channel closed before the bound report')
    }
    await this.until('commit')
    this.committed = true
    this.host.off('message', this.onMessage)
  }
}

/** Reads this launch's supervision once, before anything else can inherit the variables. */
export function takeOCCdSupervisorChannel(host: SupervisedProcess = process): {
  owned: boolean
  armed: () => Promise<void>
} {
  owned =
    host.env[OCC_SERVE_SUPERVISOR_IPC_ENV] === OCCD_SUPERVISOR_IPC_VERSION &&
    typeof host.send === 'function'
  const txn = host.env[OCC_SERVE_CANDIDATE_TXN_ENV]
  delete host.env[OCC_SERVE_SUPERVISOR_IPC_ENV]
  delete host.env[OCC_SERVE_CANDIDATE_TXN_ENV]
  candidate = owned && txn ? new OCCdCandidateCommit(txn, host) : null
  return { owned, armed: () => candidate?.armed() ?? Promise.resolve() }
}

/** The supervisor's channel ends this server on disconnect, as the bundled launcher's does. */
export function occdSupervisorOwnsLifetime(): boolean {
  return owned
}

/** True while a candidate must answer no client and publish nothing. */
export function occdCandidateUncommitted(): boolean {
  return candidate !== null && !candidate.committed
}

/** Holds a candidate until its commit and returns the health collector readiness must use: the verdict the supervisor judged is reused, so a launch collects health once either way. */
export async function commitOCCdCandidateWithHealth(
  collect: () => Promise<OCCdCandidateBound['health']>,
  endpoint: () => Omit<OCCdCandidateBound, 'health'>
): Promise<() => Promise<OCCdCandidateBound['health']>> {
  if (!candidate) {
    return collect
  }
  let health: OCCdCandidateBound['health'] | undefined
  await candidate.commit(async () => ({ ...endpoint(), health: (health = await collect()) }))
  return async () => health ?? collect()
}

/** A stop must not wait on a commit that will never come. */
export function abortOCCdCandidateCommit(reason: string): void {
  if (candidate && !candidate.committed) {
    candidate.abort(reason)
  }
}

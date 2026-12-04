/** Cuts a supervised server over to a staged build under the activation journal, so any interruption ends on one proven slot. */
import { randomUUID } from 'node:crypto'
import type { ChildProcess } from 'node:child_process'
import { join } from 'node:path'
import type { ProcessSpec } from '@occ/process-host/process-spec'
import { errorMessage } from '../../../../shared/errors/error-message'
import { OCCD_LAUNCHER_FILENAME } from '../../../../shared/remote-runtime/occd-distribution/occd-artifacts'
import { OCCD_STARTUP_READINESS_TIMEOUT_MS } from '../../../../shared/remote-runtime/occd-distribution/occd-profile-preflight'
import type { ServeOCCAppArgs } from '../../../../shared/remote-runtime/serve-supervisor/occd-serve-argv'
import type { OCCdBaseIdentity } from '../../../../main/managed-server/activation/occd-activation-record'
import type { OCCdSlotIdentity } from '../../../../main/managed-server/activation/occd-recovery-slot'
import type { OCCdHostTransport } from '../../../../main/managed-server/install/occd-host-transport'
import {
  captureOCCdActivationSnapshot,
  computeRemoteInstallDir,
  createOCCdActivationTransaction,
  OCCD_INSTALL_MODEL,
  occdSnapshotDirName,
  readOCCdActivationRecordStrict,
  readOCCdCandidateProcess,
  readRemoteOCCdBuildHash,
  resolveOCCdActivationReadinessTimeout,
  resolveOCCdSlotIdentity,
  withOCCdActivationCandidateProcess,
  withOCCdActivationIncumbentStopped,
  withOCCdActivationLock,
  withOCCdActivationSnapshot,
  writeOCCdActivationTransaction
} from '../../../../main/managed-server/occd-serve-update-runtime'
import type { RemoteHostPlatform } from '../../../../main/ssh/remote-host/ssh-remote-platform'
import { occdServeProcessSpec } from '../startup/serve-occd-launch'
import { supervisedStopSignal } from '../supervision/serve-supervised-stop'
import {
  launchForegroundCandidate,
  type CandidateSupervisionHandoff
} from './serve-occd-candidate-launch'
import {
  commitActivatedOCCdSlot,
  occdSettlementMaintenance,
  settleUnactivatedOCCdCandidate,
  type OCCdSettlementMaintenance
} from './serve-occd-cutover-settlement'
import {
  claimPendingOCCdActivationIntent,
  consumePendingOCCdActivationIntent,
  refusePendingOCCdActivationIntent,
  type ServeChildExit
} from './serve-occd-pending-intent'
import { pinnedNodeRuntime } from './serve-occd-pinned-runtime'
import { readBaseTarballManifest } from './serve-occd-slot-selection'
import {
  rememberSupervisorFenceTokens,
  reserveSupervisedProfileState,
  supervisedOCCdSlotOptions
} from './serve-occd-recovery-options'

/** A committed candidate that is still running, for ordinary supervision to adopt. */
export type RunningOCCdCandidate = {
  spec: ProcessSpec
  child: ChildProcess
  handoff: CandidateSupervisionHandoff
}

export type SupervisedOCCdCutoverResult =
  | { kind: 'none' }
  /** `running` is null when the child ended during the commit: boot the committed slot. */
  | {
      kind: 'activated'
      running: RunningOCCdCandidate | null
      maintenance: OCCdSettlementMaintenance
    }
  /** State is proven as the incumbent left it: start the incumbent again. */
  | { kind: 'rolled-back'; maintenance: OCCdSettlementMaintenance | null }
  | { kind: 'interrupted' }
  /** Fence, journal and snapshot are retained; nothing may be started against this profile. */
  | { kind: 'fenced'; reason: string }
  /** The journal decides at the next boot selection. */
  | { kind: 'unresolved'; reason: string }

export async function executeSupervisedOCCdCutover(options: {
  appRoot: string
  userDataPath: string
  args: ServeOCCAppArgs
  baseEnv: NodeJS.ProcessEnv
  webClientRoot?: string
  speechRecognizerDir?: string
  /** How the server that may have requested the cutover ended. */
  exit: ServeChildExit
  conn: OCCdHostTransport
  host: RemoteHostPlatform
  spawnChild: (spec: ProcessSpec) => ChildProcess
  readinessTimeoutMs?: number
  log?: (line: string) => void
}): Promise<SupervisedOCCdCutoverResult> {
  const { userDataPath } = options
  const isStopped = (): boolean => supervisedStopSignal().aborted
  const claimed = await claimPendingOCCdActivationIntent({
    userDataPath,
    exit: options.exit,
    isStopped
  })
  if (claimed.kind !== 'intent') {
    return claimed
  }
  const { intent } = claimed
  const { candidateVersion } = intent
  const log = options.log ?? ((line: string) => process.stderr.write(`${line}\n`))
  const slotOpts = supervisedOCCdSlotOptions(options)
  rememberSupervisorFenceTokens(userDataPath)

  let running: RunningOCCdCandidate | null = null
  let maintenance: OCCdSettlementMaintenance | null = null
  let reservation: ReturnType<typeof reserveSupervisedProfileState> | undefined
  const unreserve = (): void => void reservation?.release()
  const activated = (): SupervisedOCCdCutoverResult => ({
    kind: 'activated',
    running,
    maintenance: maintenance ?? { transactionId: '', settled: 'activated', candidateVersion }
  })
  try {
    return await withOCCdActivationLock<SupervisedOCCdCutoverResult>(
      slotOpts,
      async (lock) => {
        const refuse = async (why: string): Promise<SupervisedOCCdCutoverResult> => {
          await refusePendingOCCdActivationIntent(userDataPath, intent, why)
          return { kind: 'rolled-back', maintenance: null }
        }
        const recordBefore = await readOCCdActivationRecordStrict(slotOpts)
        const candidateDir = computeRemoteInstallDir(
          OCCD_INSTALL_MODEL,
          userDataPath,
          candidateVersion
        )
        const runtime = await pinnedNodeRuntime(options, candidateDir)
        if (!runtime) {
          return refuse(`candidate slot ${candidateVersion} is missing its pinned Node runtime.`)
        }
        // Without a provable way back the incumbent is restarted rather than replaced.
        let incumbent: OCCdSlotIdentity
        let previousBase: OCCdBaseIdentity | undefined
        try {
          const base = recordBefore.active ? null : await readBaseTarballManifest(options.appRoot)
          // A newer base tarball can serve under an older record; that record's slot is not the build to return to.
          const recorded = recordBefore.active ? recordBefore.activeAppVersion : base?.appVersion
          if (recorded !== intent.fromVersion) {
            throw new Error(
              `server ${intent.fromVersion} asked for the update, but the profile records ${recorded ?? 'no build'}.`
            )
          }
          if (recordBefore.active) {
            incumbent = await resolveOCCdSlotIdentity(slotOpts, recordBefore.active)
          } else {
            if (base?.runtime !== 'node') {
              throw new Error('the base tarball is not a Node build.')
            }
            const remoteDir = join(options.appRoot, 'occd')
            const buildHash = await readRemoteOCCdBuildHash(slotOpts, remoteDir)
            incumbent = { version: base.occdVersion, remoteDir, buildHash }
            previousBase = { occdVersion: base.occdVersion, buildHash }
          }
        } catch (error) {
          return refuse(`the build to return to could not be identified: ${errorMessage(error)}`)
        }

        const startedAt = new Date()
        let transaction = withOCCdActivationIncumbentStopped(
          createOCCdActivationTransaction({
            transactionId: randomUUID(),
            candidateVersion,
            appVersion: intent.candidateAppVersion,
            recordBefore,
            snapshotDirName: occdSnapshotDirName(candidateVersion, startedAt.getTime()),
            now: startedAt
          }),
          startedAt
        )
        maintenance = occdSettlementMaintenance(transaction, 'activated')
        // One write at a time, and settlement waits for the last: a late write must not outlive the fence.
        let journaling = Promise.resolve()
        const journal = (next: typeof transaction): Promise<void> => {
          transaction = next
          journaling = journaling.then(() => writeOCCdActivationTransaction(slotOpts, next))
          return journaling
        }
        await journal(transaction)
        lock.retainOnError()
        await consumePendingOCCdActivationIntent(userDataPath)

        // The identity write of a candidate that already ended must land before settlement drains the journal.
        let arming: Promise<void> | undefined
        const settle = async (
          why: string,
          launched: boolean,
          restoredResult: SupervisedOCCdCutoverResult
        ): Promise<SupervisedOCCdCutoverResult> => {
          await arming?.catch(() => undefined)
          await journaling.catch(() => undefined)
          unreserve()
          const settled = await settleUnactivatedOCCdCandidate({
            slotOpts,
            userDataPath,
            intent,
            transaction,
            incumbent,
            launched,
            lock,
            why
          })
          log(`[serve] Server update to ${intent.candidateAppVersion} was not applied: ${why}`)
          return settled.restored ? restoredResult : { kind: 'fenced', reason: settled.reason }
        }
        const rolledBack: SupervisedOCCdCutoverResult = {
          kind: 'rolled-back',
          maintenance: occdSettlementMaintenance(transaction, 'rolled-back')
        }

        // No other server is admitted from the snapshot until the candidate holds the profile lock.
        try {
          reservation = reserveSupervisedProfileState(userDataPath)
        } catch (error) {
          return settle(`the profile is in use: ${errorMessage(error)}`, false, rolledBack)
        }
        const captured = await captureOCCdActivationSnapshot(slotOpts, transaction, recordBefore)
        if (captured.state === 'failed') {
          const detail = captured.reason ? `: ${captured.reason}` : ''
          return settle(`profile state could not be snapshotted${detail}.`, false, rolledBack)
        }
        await journal(withOCCdActivationSnapshot(transaction, captured.state, new Date()))

        const spec = occdServeProcessSpec(
          {
            kind: 'occd',
            runtime: runtime.runtime,
            // The launcher checks the server entry against its embedded digest, so the build hash the
            // candidate reports also vouches for the server bytes it loaded.
            entry: join(candidateDir, OCCD_LAUNCHER_FILENAME),
            version: candidateVersion
          },
          options.args,
          userDataPath,
          options.baseEnv,
          options.webClientRoot,
          options.speechRecognizerDir,
          undefined,
          { candidateTransactionId: transaction.transactionId }
        )
        log(
          `[serve] Starting candidate server ${intent.candidateAppVersion} (${candidateVersion}).`
        )
        let commit: Promise<void> | undefined
        const judged = await launchForegroundCandidate({
          spec,
          transactionId: transaction.transactionId,
          spawnChild: options.spawnChild,
          expected: { buildHash: intent.buildHash, fullVersion: candidateVersion },
          timeoutMs: resolveOCCdActivationReadinessTimeout(
            options.readinessTimeoutMs,
            OCCD_STARTUP_READINESS_TIMEOUT_MS
          ),
          // Journaled before the child may take the profile, so recovery can stop exactly this process.
          beforeArm: (child) =>
            (arming = (async () => {
              const candidateProcess =
                child.pid === undefined ? null : await readOCCdCandidateProcess(child.pid)
              if (!candidateProcess) {
                throw new Error('the candidate process could not be identified.')
              }
              await journal(
                withOCCdActivationCandidateProcess(transaction, candidateProcess, new Date())
              )
              reservation?.releaseOnceOwnedBy(candidateProcess)
            })()),
          commit: () =>
            (commit = journaling.then(() =>
              commitActivatedOCCdSlot({
                slotOpts,
                userDataPath,
                intent,
                recordBefore,
                snapshot: captured.snapshot,
                transaction,
                previousBase
              })
            ))
        })
        if (judged.outcome === 'activated') {
          running = { spec, child: judged.child, handoff: judged.handoff }
          log(`[serve] Activated server ${intent.candidateAppVersion} (${candidateVersion}).`)
          return activated()
        }
        if (commit) {
          // Once a commit write began, only the journal can say which slot owns the profile.
          const committed = await commit.then(
            () => true,
            () => false
          )
          if (committed) {
            return isStopped() ? { kind: 'interrupted' } : activated()
          }
          lock.retain()
          return {
            kind: 'unresolved',
            reason: `The commit of server ${candidateVersion} did not finish; the activation journal decides at the next start.`
          }
        }
        return judged.outcome === 'rejected'
          ? settle(judged.reason, true, rolledBack)
          : settle('the server was stopped during the cutover.', true, { kind: 'interrupted' })
      },
      () => ({ kind: 'unresolved', reason: 'Another run holds the activation fence.' })
    )
  } catch (error) {
    // A committed, running candidate stays adopted even if releasing its fence failed.
    if (running) {
      return activated()
    }
    const reason = `The cutover to server ${candidateVersion} stopped early: ${errorMessage(error)}`
    log(`[serve] ${reason}`)
    return { kind: 'unresolved', reason }
  } finally {
    unreserve()
  }
}

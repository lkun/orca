// Journal instance-bound stop under the activation fence; refuse live/unknown terminal census and deactivate only after proven exit.
import { randomUUID } from 'node:crypto'
import type { OCCdActivationRecord } from '../activation/occd-activation-record'
import {
  readOCCdActivationRecord,
  writeOCCdActivationRecord
} from '../activation/occd-activation-record-store'
import { sameOCCdActivationRecord } from '../activation/occd-activation-transaction'
import { writeOCCdActivationTransaction } from '../activation/occd-activation-transaction-store'
import { withOCCdActivationLock } from '../activation/occd-activation-lock'
import { occdActivationFenceRefusal } from '../activation/occd-activation-fence-hold'
import { runFencedStop } from '../activation/occd-fenced-stop'
import {
  committedOCCdDecommissionRecord,
  createOCCdDecommissionTransaction,
  withOCCdDecommissionProcessExited,
  withOCCdDecommissionStopDispatched
} from '../lifecycle/occd-decommission-transaction'
import {
  createOCCdManagedStopRequest,
  readRemoteOCCdManagedStopTarget
} from '../lifecycle/occd-managed-remote-stop'
import { settleOCCdDecommissionStop } from '../lifecycle/occd-decommission-stop'
import type { OCCdSlotOptions } from '../activation/occd-recovery-slot'
import type { OCCdDecommissionResult } from '../../../shared/remote-runtime/occd-lifecycle/occd-decommission'
import {
  OCCD_UPDATE_ADMISSION_FENCE_MS,
  type OCCdTerminalCensus
} from '../../../shared/remote-runtime/occd-lifecycle/occd-terminal-census'
import type { OCCdTerminalCensusRequestOptions } from '../lifecycle/occd-terminal-census-client'

type OCCdDecommissionOptions = OCCdSlotOptions & {
  /** Refuse if the host record changed since caller review. */
  record: OCCdActivationRecord
  /** Fresh census must prove no live or uncounted terminals. */
  census: OCCdTerminalCensus
  fencedCensus?: (options: OCCdTerminalCensusRequestOptions) => Promise<OCCdTerminalCensus>
  now?: () => Date
}

type Refusal = Extract<OCCdDecommissionResult, { outcome: 'refused' }>

function refuse(verdict: Refusal['verdict'], code: string, reason: string): Refusal {
  return { outcome: 'refused', verdict, code, reason }
}

function censusRefusal(census: OCCdTerminalCensus): Refusal | null {
  if (census.liveSessions === null) {
    return refuse(
      'unverifiable',
      'occd_decommission_census_unavailable',
      'The terminal daemon did not answer a session count, so decommissioning could end ' +
        'running work. Retry when the host answers.'
    )
  }
  if (census.liveSessions > 0) {
    return refuse(
      'live',
      'occd_decommission_terminals_running',
      `${census.liveSessions} terminal${census.liveSessions === 1 ? ' is' : 's are'} still ` +
        'running on this host. Close them before decommissioning the server.'
    )
  }
  return null
}

export async function decommissionRemoteOCCd(
  options: OCCdDecommissionOptions
): Promise<OCCdDecommissionResult> {
  const now = options.now ?? ((): Date => new Date())
  return withOCCdActivationLock(
    options,
    async (lock) => {
      const record = await readOCCdActivationRecord(options)
      if (!sameOCCdActivationRecord(record, options.record)) {
        return refuse(
          'unverifiable',
          'occd_decommission_record_changed',
          'The host activation record changed since it was reviewed. Refresh and try again.'
        )
      }
      const activeVersion = record.active
      if (!activeVersion) {
        return refuse(
          'unverifiable',
          'occd_decommission_nothing_active',
          'No occd version is active on this host, so there is nothing to decommission.'
        )
      }
      const census = censusRefusal(options.census)
      if (census) {
        return census
      }
      const target = await readRemoteOCCdManagedStopTarget(options, activeVersion)
      if (target.state === 'refused') {
        return refuse(target.verdict, target.code, target.reason)
      }

      let transaction = createOCCdDecommissionTransaction({
        transactionId: randomUUID(),
        recordBefore: { ...record, active: activeVersion },
        now: now()
      })
      const prepared = transaction
      const prepare = () => writeOCCdActivationTransaction(options, prepared)
      const stale = (): Refusal =>
        refuse(
          'unverifiable',
          'occd_decommission_census_stale',
          'The terminal count may have gone stale before stopping the server. Retry when ready.'
        )
      const dispatch = async (admissionDeadline?: number, stillFenced?: () => boolean) => {
        lock.retainOnError()
        const stopRequest = createOCCdManagedStopRequest(
          target.context,
          transaction.transactionId,
          admissionDeadline
        )
        // Persist the exact request before the command may deliver it.
        transaction = withOCCdDecommissionStopDispatched(prepared, stopRequest, now())
        await writeOCCdActivationTransaction(options, transaction)
        if (stillFenced && !stillFenced()) {
          await prepare()
          return { state: 'stale' as const }
        }
        return settleOCCdDecommissionStop(options, stopRequest, stillFenced)
      }
      let settlement: Awaited<ReturnType<typeof dispatch>>
      const count = options.fencedCensus
      if (target.fencedManagedStop && count) {
        const fenced = await runFencedStop({
          admissionFenceId: transaction.transactionId,
          recountCensus: (admissionFenceId) =>
            count({ admissionFenceId, closeAdmissionForMs: OCCD_UPDATE_ADMISSION_FENCE_MS }),
          releaseIncumbentAdmission: async (admissionFenceId) => {
            await count({ admissionFenceId, closeAdmissionForMs: 0 })
          },
          now: () => now().getTime(),
          refuse: (recount) => censusRefusal(recount) ?? fencedCensusRefusal(recount),
          prepare,
          stale,
          stop: (stillFenced, deadline) => dispatch(deadline, stillFenced),
          stopMayHaveBeenSent: (result) => result.state === 'unsettled' || result.state === 'exited'
        })
        if ('refused' in fenced) {
          return fenced.refused
        }
        settlement = fenced.stopped
      } else {
        await prepare()
        settlement = await dispatch()
      }
      if (settlement.state === 'stale') {
        return stale()
      }
      if (settlement.state === 'withdrawn') {
        return refuse(settlement.verdict, 'occd_decommission_stop_withdrawn', settlement.reason)
      }
      if (settlement.state === 'unsettled') {
        lock.retain()
        return refuse(settlement.verdict, 'occd_decommission_stop_unsettled', settlement.reason)
      }
      transaction = withOCCdDecommissionProcessExited(transaction, now())
      await writeOCCdActivationTransaction(options, transaction)
      await writeOCCdActivationRecord(options, committedOCCdDecommissionRecord(transaction))
      return {
        outcome: 'decommissioned',
        version: activeVersion,
        retirement: settlement.retirement
      }
    },
    async () => {
      const refusal = await occdActivationFenceRefusal(options, 'stop')
      return refuse('unverifiable', refusal.code, refusal.reason)
    }
  )
}

function fencedCensusRefusal(census: OCCdTerminalCensus): Refusal | null {
  if (!census.admissionClosedUntil || census.chatSessions == null) {
    return refuse(
      'unverifiable',
      'occd_decommission_census_unavailable',
      'The server could not fence new launches and count live work. Retry when the host answers.'
    )
  }
  if (census.chatSessions > 0) {
    return refuse(
      'live',
      'occd_decommission_chats_running',
      'Chats are still running on this host. Close them before decommissioning the server.'
    )
  }
  return null
}

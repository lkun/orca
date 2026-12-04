// Exclusive hard links arbitrate stop versus cancel; cancel cannot succeed once dispatch wins.
import { linkSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { writeDurableSecureJsonFile } from '../../../../shared/secure-storage/secure-file'
import {
  OCCdManagedStopDecisionSchema,
  OCCdManagedStopRequestSchema,
  type OCCdManagedStopDecision,
  type OCCdManagedStopRequest
} from '../../../../shared/remote-runtime/occd-lifecycle/occd-stop-request'
import { occdStopReceiptPath, readOCCdStopReceipt } from './occd-completed-stop-receipt'
import { hasErrorCode } from '../../../daemon/endpoint/identity/daemon-process-inspection'

type OCCdManagedStopDecisionValue = OCCdManagedStopDecision['decision']

export function readOCCdManagedStopDecision(
  request: OCCdManagedStopRequest
): OCCdManagedStopDecisionValue | null {
  return readOCCdStopReceipt(request, 'decision', OCCdManagedStopDecisionSchema)?.decision ?? null
}

export function claimOCCdManagedStopDecision(
  input: OCCdManagedStopRequest,
  decision: OCCdManagedStopDecisionValue
): OCCdManagedStopDecisionValue
export function claimOCCdManagedStopDecision(
  input: OCCdManagedStopRequest,
  decision: OCCdManagedStopDecisionValue,
  mayClaim: () => boolean
): OCCdManagedStopDecisionValue | null
export function claimOCCdManagedStopDecision(
  input: OCCdManagedStopRequest,
  decision: OCCdManagedStopDecisionValue,
  mayClaim?: () => boolean
): OCCdManagedStopDecisionValue | null {
  const request = OCCdManagedStopRequestSchema.parse(input)
  const path = occdStopReceiptPath(request, 'decision')
  const staged = `${path}.${process.pid}.${randomUUID()}.staged`
  const record: OCCdManagedStopDecision = {
    schemaVersion: 1,
    kind: 'occd_managed_stop_decision',
    request,
    decision
  }
  if (!writeDurableSecureJsonFile(staged, record)) {
    rmSync(staged, { force: true })
    throw new Error('occd_managed_stop_decision_permissions_unconfirmed')
  }
  try {
    const canClaim = mayClaim?.() ?? true
    if (canClaim) {
      try {
        linkSync(staged, path)
        return decision
      } catch (error) {
        if (!hasErrorCode(error, 'EEXIST')) {
          throw error
        }
      }
    }
    // Expiration prevents a new claim. A committed decision still owns the stop.
    const standing = readOCCdManagedStopDecision(request)
    if (!standing && canClaim) {
      throw new Error('occd_managed_stop_decision_unverifiable')
    }
    return standing
  } finally {
    try {
      rmSync(staged, { force: true })
    } catch (error) {
      console.warn('[occd] could not remove staged managed-stop decision:', error)
    }
  }
}

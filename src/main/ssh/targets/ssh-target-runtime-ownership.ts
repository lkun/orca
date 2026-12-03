import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import { RUNTIME_OWNED_SSH_TARGET_ID_PREFIX } from '../../../shared/execution-host/execution-host'

export function getRuntimeOwnedSshTargetId(runtimeId: string): string {
  return `${RUNTIME_OWNED_SSH_TARGET_ID_PREFIX}${runtimeId}`
}

/** Any target OCC created as an implementation detail; hidden from SSH-host surfaces. */
export function isRuntimeOwnedSshTarget(target: SshTarget): boolean {
  return target.owner !== undefined
}

/** A host serving (or being set up for) a managed OCC server: visible, but never a direct relay. */
export function isManagedOCCdSshTarget(target: SshTarget): boolean {
  return target.occdFence !== undefined || target.occdProvisioning !== undefined
}

/** Managed hosts cannot serve direct relays unless older retained projects still require their previous relay. */
export function allowsDirectSshRelay(target: SshTarget): boolean {
  if (target.occdProvisioning) {
    return false
  }
  return !target.occdFence || target.occdFence.sourceChangedAt !== undefined
}

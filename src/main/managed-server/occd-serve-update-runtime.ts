// Plain-Node runtime entrypoint loaded by `occ serve --supervise` update helpers after electron-vite replaces out/main.
export { evaluateOCCdActivation } from './activation/occd-activation-gate'
export {
  resolveOCCdActivationReadinessTimeout,
  withOCCdActivationLock
} from './activation/occd-activation-lock'
export { withActivatedVersion } from './activation/occd-activation-record'
export { captureOCCdActivationSnapshot } from './activation/occd-activation-snapshot-capture'
export {
  readOCCdCandidateProcess,
  occdCandidateWasLastOwner,
  stopRecordedOCCdCandidate
} from './activation/occd-foreground-candidate-process'
export { putTransactionIncumbentBack } from './activation/occd-transaction-incumbent'
export {
  readOCCdActivationRecord,
  readOCCdActivationRecordStrict,
  writeOCCdActivationRecord
} from './activation/occd-activation-record-store'
export { recoverInterruptedOCCdActivation } from './activation/occd-activation-recovery'
export { writeOCCdActivationTransaction } from './activation/occd-activation-transaction-store'
export {
  createOCCdActivationTransaction,
  withOCCdActivationCandidateProcess,
  withOCCdActivationCandidateReady,
  withOCCdActivationIncumbentStopped,
  withOCCdActivationSnapshot
} from './activation/occd-activation-transaction-transitions'
export {
  initOCCdHeldFenceTokenFile,
  OCCD_HELD_FENCE_TOKENS_FILE_NAME
} from './activation/occd-held-fence-tokens'
export { occdSnapshotPath, recoverOCCdIncumbent } from './activation/occd-incumbent-recovery'
export { OCCD_SHUTDOWN_DEADLINE_MS } from '../occd/host-lifecycle/managed-stop/occd-stop-deadlines'
export { resolveOCCdSlotIdentity } from './activation/occd-recovery-slot'
export { rollBackUnchangedOCCdActivation } from './activation/occd-unchanged-state-rollback'
export { occdSnapshotsRoot } from './host-state/occd-snapshot-room'
export { execOCCdStateMutationOr } from './host-state/occd-state-mutation-exec'
export {
  captureOCCdStateSnapshotCommand,
  occdSnapshotDirName,
  parseOCCdSnapshotCapture
} from './host-state/occd-state-snapshot'
export { occdSnapshotFailureReason } from './host-state/occd-state-snapshot-space'
export { createLocalOCCdHostTransport } from './install/occd-local-host-transport'
export { readRemoteOCCdBuildHash } from './install/occd-remote-build-hash'
export { gcOldOCCdVersions } from './install/occd-remote-gc'
export { occdRemoteBaseDir } from './install/occd-remote-windows-node'
export { acquireProfileStateMaintenance } from '../persistence/profile-state/access/profile-state-access'
export { OCCD_INSTALL_MODEL, remoteInstallVersionDirRegex } from './install/remote-install-model'
export { gcRemoteNodeRuntimeStore } from './install/remote-node-runtime-store-gc'
export {
  computeRemoteInstallDir,
  isRemoteInstallComplete
} from './install/remote-versioned-install'
export { getRemoteHostPlatform } from '../ssh/remote-host/ssh-remote-platform'

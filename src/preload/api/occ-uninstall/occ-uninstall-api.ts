import type {
  OCCUninstallFinishAction,
  OCCUninstallPlan,
  OCCUninstallRunStepArgs
} from '../../../shared/uninstall/occ-uninstall-types'

export type OCCUninstallApi = {
  /** Read-only: what the cleanup would change on this machine. */
  getPlan: () => Promise<OCCUninstallPlan>
  /** Runs one step and returns the whole plan with that step's entries updated. */
  runStep: (args: OCCUninstallRunStepArgs) => Promise<OCCUninstallPlan>
  finish: (action: OCCUninstallFinishAction) => Promise<void>
}

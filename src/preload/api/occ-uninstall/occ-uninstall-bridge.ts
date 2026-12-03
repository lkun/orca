import { ipcRenderer } from 'electron'
import type {
  OCCUninstallFinishAction,
  OCCUninstallPlan,
  OCCUninstallRunStepArgs
} from '../../../shared/uninstall/occ-uninstall-types'
import type { PreloadApi } from '../../api-types'

export const occUninstallApi = {
  getPlan: (): Promise<OCCUninstallPlan> => ipcRenderer.invoke('occUninstall:getPlan'),
  runStep: (args: OCCUninstallRunStepArgs): Promise<OCCUninstallPlan> =>
    ipcRenderer.invoke('occUninstall:runStep', args),
  finish: (action: OCCUninstallFinishAction): Promise<void> =>
    ipcRenderer.invoke('occUninstall:finish', action)
} satisfies PreloadApi['occUninstall']

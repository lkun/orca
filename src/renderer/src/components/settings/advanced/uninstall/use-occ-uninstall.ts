import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type {
  OCCUninstallFinishAction,
  OCCUninstallPlan,
  OCCUninstallRunStepArgs,
  OCCUninstallStep
} from '../../../../../../shared/uninstall/occ-uninstall-types'
import { useMountedRef } from '@/hooks/useMountedRef'
import { translate } from '@/i18n/i18n'
import {
  markOCCUninstallStepFailed,
  mergeOCCUninstallStepResult,
  runOCCUninstallSteps,
  shouldRemoveHookScriptsAfterAgentRetry
} from './occ-uninstall-plan-state'

export type OCCUninstallPhase = 'idle' | 'running' | 'done'

export type OCCUninstallModel = {
  plan: OCCUninstallPlan | null
  loadFailed: boolean
  phase: OCCUninstallPhase
  runningStep: OCCUninstallStep | null
  /** `step` or `step:id` keys with a retry in flight. */
  retrying: ReadonlySet<string>
  start: () => void
  retry: (args: OCCUninstallRunStepArgs) => void
  reload: () => void
  finish: (action: OCCUninstallFinishAction) => void
}

export function occUninstallRetryKey(step: OCCUninstallStep, id?: string): string {
  return id ? `${step}:${id}` : step
}

const failureDetail = (): string =>
  translate('settings.uninstall.stepFailed', 'OCC could not finish this step.')

/** Loads the plan on mount (the collapsed summary names every part) and drives the step runner. */
export function useOCCUninstall(): OCCUninstallModel {
  const mountedRef = useMountedRef()
  const [plan, setPlan] = useState<OCCUninstallPlan | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [phase, setPhase] = useState<OCCUninstallPhase>('idle')
  const [runningStep, setRunningStep] = useState<OCCUninstallStep | null>(null)
  const [retrying, setRetrying] = useState<ReadonlySet<string>>(() => new Set())
  const planRef = useRef<OCCUninstallPlan | null>(null)

  const applyPlan = useCallback((next: OCCUninstallPlan): void => {
    planRef.current = next
    setPlan(next)
  }, [])

  const reload = useCallback((): void => {
    setLoadFailed(false)
    window.api.occUninstall.getPlan().then(
      (next) => {
        if (mountedRef.current) {
          applyPlan(next)
        }
      },
      (error) => {
        console.error('[uninstall] failed to read the uninstall plan:', error)
        if (mountedRef.current) {
          setLoadFailed(true)
        }
      }
    )
  }, [applyPlan, mountedRef])

  useEffect(() => {
    reload()
  }, [reload])

  const start = useCallback((): void => {
    const initial = planRef.current
    if (!initial || phase !== 'idle') {
      return
    }
    setPhase('running')
    void runOCCUninstallSteps(
      initial,
      (args) => window.api.occUninstall.runStep(args),
      failureDetail(),
      (next, step) => {
        if (mountedRef.current) {
          applyPlan(next)
          setRunningStep(step)
        }
      }
    ).then(() => {
      if (mountedRef.current) {
        setPhase('done')
      }
    })
  }, [applyPlan, mountedRef, phase])

  const retry = useCallback(
    (args: OCCUninstallRunStepArgs): void => {
      const run = (stepArgs: OCCUninstallRunStepArgs): void => {
        const keys = stepArgs.only?.map((id) => occUninstallRetryKey(stepArgs.step, id)) ?? [
          occUninstallRetryKey(stepArgs.step)
        ]
        setRetrying((prev) => new Set([...prev, ...keys]))
        const fold = (update: (current: OCCUninstallPlan) => OCCUninstallPlan): void => {
          if (mountedRef.current && planRef.current) {
            // Into the latest plan, since retries can finish out of order.
            applyPlan(update(planRef.current))
          }
        }
        window.api.occUninstall
          .runStep(stepArgs)
          .then(
            (next) => {
              fold((current) => mergeOCCUninstallStepResult(current, next, stepArgs))
              // The run kept the scripts for the agent that failed; now nothing uses them.
              if (
                stepArgs.step === 'agent-hooks' &&
                mountedRef.current &&
                planRef.current &&
                shouldRemoveHookScriptsAfterAgentRetry(planRef.current)
              ) {
                run({ step: 'hook-scripts' })
              }
            },
            (error) => {
              console.error(`[uninstall] retry of ${stepArgs.step} failed:`, error)
              fold((current) => markOCCUninstallStepFailed(current, stepArgs, failureDetail()))
            }
          )
          .finally(() => {
            if (mountedRef.current) {
              setRetrying((prev) => new Set([...prev].filter((key) => !keys.includes(key))))
            }
          })
      }
      run(args)
    },
    [applyPlan, mountedRef]
  )

  const finish = useCallback((action: OCCUninstallFinishAction): void => {
    window.api.occUninstall.finish(action).catch((error) => {
      console.error(`[uninstall] finish(${action}) failed:`, error)
      toast.error(translate('settings.uninstall.finishFailed', 'OCC could not do that.'))
    })
  }, [])

  return { plan, loadFailed, phase, runningStep, retrying, start, retry, reload, finish }
}

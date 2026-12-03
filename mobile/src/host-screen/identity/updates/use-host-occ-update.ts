import { useCallback, useSyncExternalStore } from 'react'
import {
  readHostOCCUpdateState,
  subscribeHostOCCUpdate,
  subscribeHostOCCUpdates,
  type HostOCCUpdate
} from './host-occ-update'

/** The version a restart the phone asked for is heading to, while the computer is away. */
export function useHostOCCRestartingTo(key: string): string | null {
  const restartingTo = (): string | null => {
    const entry = readHostOCCUpdateState(key).entry
    return entry?.phase === 'restarting' ? entry.targetVersion : null
  }
  return useSyncExternalStore(useKeySubscription(key), restartingTo, restartingTo)
}

/** The keys among these whose update passes `due`, joined by newlines: a string, so only a change in
 *  that set re-renders. */
export function useDueHostOCCUpdateKeys(
  keys: readonly string[],
  due: (update: HostOCCUpdate) => boolean
): string {
  const dueKeys = (): string => keys.filter((key) => due(readHostOCCUpdateState(key))).join('\n')
  return useSyncExternalStore(subscribeHostOCCUpdates, dueKeys, dueKeys)
}

export function useHostOCCUpdate(key: string): HostOCCUpdate {
  const snapshot = (): HostOCCUpdate => readHostOCCUpdateState(key)
  return useSyncExternalStore(useKeySubscription(key), snapshot, snapshot)
}

function useKeySubscription(key: string): (listener: () => void) => () => void {
  return useCallback((listener: () => void) => subscribeHostOCCUpdate(key, listener), [key])
}

import {
  OCC_ACCOUNT_APPROVE_IN_BROWSER_RUNTIME_CAPABILITY,
  OCC_ACCOUNT_SERVER_SIGN_IN_RUNTIME_CAPABILITY
} from '../../shared/occ-account-runtime-capabilities'
import type { OCCServerSignIn } from './occ-server-sign-in'

export type OCCServerSignInSource = OCCServerSignIn | (() => Promise<OCCServerSignIn>)

let installedSource: OCCServerSignInSource | null = null
let resolvedInstance: OCCServerSignIn | null = null
let loadingPromise: Promise<OCCServerSignIn | null> | null = null
let generation = 0

/** One account per host process; the runtime advertises the capability only once installed. */
export function installOCCServerSignIn(server: OCCServerSignInSource | null): void {
  generation += 1
  resolvedInstance?.dispose()
  resolvedInstance = typeof server === 'function' ? null : server
  installedSource = server
  loadingPromise = null
}

export function getOCCServerSignIn(): OCCServerSignIn | null {
  return resolvedInstance
}

export function resolveOCCServerSignIn(): Promise<OCCServerSignIn | null> {
  if (resolvedInstance) {
    return Promise.resolve(resolvedInstance)
  }
  const source = installedSource
  if (!source) {
    return Promise.resolve(null)
  }
  if (typeof source !== 'function') {
    resolvedInstance = source
    return Promise.resolve(source)
  }
  if (!loadingPromise) {
    const loadGeneration = generation
    const loading = source()
      .then((instance) => {
        if (generation !== loadGeneration) {
          instance.dispose()
          return resolvedInstance
        }
        resolvedInstance = instance
        return instance
      })
      .catch((error) => {
        if (loadingPromise === loading) {
          loadingPromise = null
        }
        throw error
      })
    loadingPromise = loading
  }
  return loadingPromise
}

export function hasOCCServerSignInInstalled(): boolean {
  return installedSource !== null
}

/** Only a host that installed its account sign-in can be signed in by a client. */
export function occAccountRuntimeCapabilities(): string[] {
  return installedSource
    ? [
        OCC_ACCOUNT_SERVER_SIGN_IN_RUNTIME_CAPABILITY,
        OCC_ACCOUNT_APPROVE_IN_BROWSER_RUNTIME_CAPABILITY
      ]
    : []
}

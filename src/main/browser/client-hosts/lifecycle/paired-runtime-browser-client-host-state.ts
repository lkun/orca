import type { BrowserClientPageAuthorityIdentity } from '../../client-pages/execution/browser-client-page-command-executor-dependencies'
import { getBrowserClientHostId } from './browser-client-host-id'

export type ClientHostRouteIdentity = BrowserClientPageAuthorityIdentity & {
  occProfileId: string
  /** Pairs with `authorityConnectionIdentity` and `pairingAuthorityConnectionIdentity`. */
  executionHostIdentity: string
  /** Pairs with `legacyAuthorityConnectionIdentity`, naming the partition an older build populated. */
  legacyExecutionHostIdentity: string
  storageScope: string
}

let activeOCCProfileId: string | null = null
// Storage operations need a route identity even without an open page.
export const clientHostRouteIdentities = new Map<string, ClientHostRouteIdentity>()
let hostPageQuery: ((environmentId: string, browserPageId: string) => boolean) | null = null

export function configurePairedRuntimeBrowserClientHostsForOCCProfile(options: {
  occProfileId: string
}): void {
  if (activeOCCProfileId && activeOCCProfileId !== options.occProfileId) {
    throw new Error('paired_runtime_browser_client_host_profile_conflict')
  }
  activeOCCProfileId = options.occProfileId
}

export function getActivePairedRuntimeBrowserOCCProfileId(): string | null {
  return activeOCCProfileId
}

export function getPairedRuntimeBrowserClientRouteIdentity(
  environmentId: string
): ClientHostRouteIdentity | null {
  return clientHostRouteIdentities.get(environmentId) ?? null
}

export function pairedRuntimeBrowserClientHostId(environmentId: string): string | null {
  return clientHostRouteIdentities.has(environmentId) ? getBrowserClientHostId() : null
}

export function registerPairedRuntimeBrowserClientHostPageQuery(
  query: (environmentId: string, browserPageId: string) => boolean
): void {
  hostPageQuery = query
}

export function hasLoadedPairedRuntimeBrowserClientHosts(): boolean {
  return hostPageQuery !== null
}

export function pairedRuntimeBrowserClientHostsPage(
  environmentId: string,
  browserPageId: string
): boolean {
  return hostPageQuery ? hostPageQuery(environmentId, browserPageId) : false
}

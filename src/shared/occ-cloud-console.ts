// The OCC web console, where team and admin settings are managed. The desktop only links to it;
// main opens the page in the system browser through a single-use ticket URL from auth.
import type { OCCProfileAuthStatus } from './occ-profiles/occ-profiles'

/** The capability auth sets for accounts that can use the web console. */
export const OCC_CLOUD_CONSOLE_CAPABILITY = 'billing'

const OCC_CLOUD_CONSOLE_SECTIONS = ['home'] as const
export type OCCCloudConsoleSection = (typeof OCC_CLOUD_CONSOLE_SECTIONS)[number]

export type OCCCloudConsoleOpenArgs = { section: OCCCloudConsoleSection }

export type OCCCloudConsoleOpenResult =
  /** `ticketError`: a signed-in desktop's ticket failed or pointed off the allowed origins. */
  | { status: 'opened'; signedIn: boolean; ticketError?: 'failed' | 'rejected' }
  | { status: 'unconfigured' }
  | { status: 'failed'; error: string }

export function isOCCCloudConsoleSection(value: unknown): value is OCCCloudConsoleSection {
  return OCC_CLOUD_CONSOLE_SECTIONS.some((section) => section === value)
}

/** UI only: the console re-checks access server side. */
export function isOCCCloudConsoleAvailable(auth: OCCProfileAuthStatus | null): boolean {
  return (
    auth?.state === 'connected' && auth.capabilities?.flags[OCC_CLOUD_CONSOLE_CAPABILITY] === true
  )
}

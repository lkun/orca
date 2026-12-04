import { OCCD_IDLE_TIMEOUT_ENV } from '../occd-lifecycle/occd-idle-exit'
import { OCCD_MANAGED_ACTIVATION_ROOT_ENV } from './occd-managed-launch-env'

/** WSL-host launch marker; SSH guests and WSLg retain their original PATH. */
export const OCCD_WSL_HOST_ENV = 'OCC_WSL_OCCD_HOST'

/** Desktop-provided registry ID; guests cannot read it themselves. */
export const OCCD_WSL_DISTRO_GUID_ENV = 'OCC_WSL_DISTRO_GUID'

/** The AppImage file `occ serve` runs from: occd's slot has no Electron, so its browser helper launches this. */
export const OCC_SERVE_APPIMAGE_ENV = 'OCC_SERVE_APPIMAGE'

/** Set by local `occ serve`: this server shares the desktop's profile, so it asks like the desktop. */
export const OCC_SERVE_DESKTOP_PROFILE_ENV = 'OCC_SERVE_DESKTOP_PROFILE'

/** Set by the desktop that deployed this server after it found no OCC folder on the host. */
export const OCCD_AGENT_HOOK_FRESH_HOST_ENV = 'OCC_AGENT_HOOK_FRESH_HOST'

/**
 * What a client puts in a server's launch env. A user's own `occd` started from one of the
 * server's shells is not that server, so every pane scrubs these.
 */
export const OCCD_SERVER_LAUNCH_ENV_KEYS = [
  // Not client-managed.
  OCCD_MANAGED_ACTIVATION_ROOT_ENV,
  // Keeps the default idle window.
  OCCD_IDLE_TIMEOUT_ENV,
  // Not a WSL host: no migration capabilities, no /mnt/c refusal, no account-push wait.
  OCCD_WSL_HOST_ENV,
  OCCD_WSL_DISTRO_GUID_ENV,
  // A user's own occd must look up its own installed app.
  OCC_SERVE_APPIMAGE_ENV,
  // A user's own occd has its own profile.
  OCC_SERVE_DESKTOP_PROFILE_ENV,
  // A user's own occd proves its own host.
  OCCD_AGENT_HOOK_FRESH_HOST_ENV
] as const

/** R25: refuse WSL Add if a known paired server shares the distro occd's public E2EE key; otherwise one install gets two desktop owners. Other desktops and data dirs outside ~/.occ are unobservable; C4 admission still guards them. */
import { errorMessage } from '../../../shared/errors/error-message'
import { listEnvironments } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import { E2EE_KEYPAIR_FILENAME } from '../../../shared/remote-runtime/host-store/runtime-e2ee-keypair-file'
import type { WslHostAddResult } from '../../../shared/remote-runtime/wsl-hosts/wsl-host-types'
import {
  getPreferredPairingOffer,
  type KnownRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { OCCdHostTransport } from '../../managed-server/install/occd-host-transport'
import { execCommand } from '../../ssh/remote-exec/remote-exec-command'
import { wslHostAddRefusal } from './wsl-host-add-admission'

/** Keeps only the `publicKeyB64` value of an occd key file on stdin; pipe into `head -n 1`. */
export const OCCD_PUBLIC_KEY_SED = `sed -n 's/.*"publicKeyB64"[[:space:]]*:[[:space:]]*"\\([A-Za-z0-9+/=]*\\)".*/\\1/p'`

/** `home`'s occd public key; the private key never leaves the distro. */
export function occdPublicKeyCommand(home: string): string {
  // The redirect feeds sed, never head: head would print the file's raw first line.
  return `${OCCD_PUBLIC_KEY_SED} < "${home}/.occ/${E2EE_KEYPAIR_FILENAME}" 2>/dev/null | head -n 1`
}

const READ_PUBLIC_KEY = occdPublicKeyCommand('$HOME')

export async function readWslDistroOCCdPublicKey(
  transport: OCCdHostTransport,
  signal?: AbortSignal
): Promise<string | null> {
  const key = (await execCommand(transport, READ_PUBLIC_KEY, { signal })).trim()
  return /^[A-Za-z0-9+/]+={0,2}$/.test(key) ? key : null
}

/** A non-WSL server this desktop pairs with that is the distro's own occd, if any. */
export function findServerSharingWslOCCd(
  environments: readonly KnownRuntimeEnvironment[],
  distroPublicKeyB64: string | null
): KnownRuntimeEnvironment | null {
  if (!distroPublicKeyB64) {
    return null
  }
  return (
    environments.find(
      (environment) =>
        environment.occdDeployment?.kind !== 'wsl' &&
        getPreferredPairingOffer(environment).publicKeyB64 === distroPublicKeyB64
    ) ?? null
  )
}

/** R25's refusal for adding `distro`, or null when no paired server shares its occd. */
export async function wslHostSshManagedRefusal(
  distro: string,
  userDataPath: string,
  readPublicKey: (distro: string) => Promise<string | null>
): Promise<Extract<WslHostAddResult, { ok: false }> | null> {
  try {
    const sharing = findServerSharingWslOCCd(
      // A conflict check before an add: a crash-zeroed list (#18766) must read as empty here.
      await listEnvironments(userDataPath, { recoverBlankStore: true }),
      await readPublicKey(distro)
    )
    return sharing
      ? wslHostAddRefusal('ssh-managed', 'sshManaged', { distro, server: sharing.name })
      : null
  } catch (error) {
    return {
      ok: false,
      kind: 'failed',
      message: errorMessage(error)
    }
  }
}

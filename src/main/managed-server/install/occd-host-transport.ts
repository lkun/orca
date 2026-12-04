import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import type { WslOCCdHostTarget } from '../../wsl/occd/wsl-occd-host-target'
import type { RemoteInstallTransport } from './remote-install-transport'
import type { OCCdLaunchDetach } from './occd-remote-launch'

/** Host target for in-place local Linux occd management without SSH or WSL. */
export type LocalOCCdHostTarget = {
  readonly kind: 'local'
  readonly id: string
  readonly label: string
}

/** Only id/label have the same meaning across host kinds. */
export type OCCdHostTarget = SshTarget | WslOCCdHostTarget | LocalOCCdHostTarget

export function isWslOCCdHostTarget(target: OCCdHostTarget): target is WslOCCdHostTarget {
  return 'kind' in target && target.kind === 'wsl'
}

export function isLocalOCCdHostTarget(target: OCCdHostTarget): target is LocalOCCdHostTarget {
  return 'kind' in target && target.kind === 'local'
}

export type OCCdHostTransport = RemoteInstallTransport & {
  readonly cleanupTransport?: OCCdHostTransport
  getTarget(): OCCdHostTarget
  /** Absent on SSH, which detaches with nohup. */
  readonly occdLaunchDetach?: OCCdLaunchDetach
  /** Pass client-only host facts at launch; SSH adds none. */
  readonly occdLaunchEnv?: (
    launch: OCCdLaunchEnvRequest
  ) => Promise<readonly OCCdLaunchEnvEntry[]>
  /** The same host with `signal` also cancelling every command; its cleanup transport stays uncancelled. */
  readonly withOperationSignal?: (signal: AbortSignal) => OCCdHostTransport
  /** POSIX transport whose every host command first runs the fence statement. */
  readonly withCommandFence?: (fence: string) => OCCdHostTransport
}

/** The slot being launched; entries only its own build understands must check the version. */
export type OCCdLaunchEnvRequest = { readonly fullVersion: string }

/** `keep-existing` applies the value only when the launching shell has none, so a user's own setting wins. */
export type OCCdLaunchEnvEntry = readonly [name: string, value: string, mode?: 'keep-existing']

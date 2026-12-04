import { OCCD_LAUNCHER_FILENAME } from '../../../shared/remote-runtime/occd-distribution/occd-artifacts'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { execOCCdRemote, type OCCdRemoteExecTarget } from './occd-remote-runtime-control'
import { occdWindowsSlotOpCommand } from './occd-remote-windows-node'
import { OCCD_BUILD_HASH_MARKER as BUILD_HASH_MARKER } from '../host-state/occd-windows-host-script'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'

export async function readRemoteOCCdBuildHash(
  target: OCCdRemoteExecTarget,
  remoteInstallDir: string
): Promise<string> {
  const output = await execOCCdRemote(
    target,
    remoteOCCdBuildHashCommand(target.host, remoteInstallDir)
  )
  const match = output.match(new RegExp(`${BUILD_HASH_MARKER}\\s+([a-fA-F0-9]{16})`, 'u'))
  if (!match?.[1]) {
    throw new Error('Could not verify the installed occd build hash.')
  }
  return match[1].toLowerCase()
}

export function remoteOCCdBuildHashCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string
): string {
  if (isWindowsRemoteHost(host)) {
    return occdWindowsSlotOpCommand(host, remoteInstallDir, 'build-hash', [
      joinRemotePath(host, remoteInstallDir, OCCD_LAUNCHER_FILENAME)
    ])
  }
  const standalonePath = quotePosixShell(joinRemotePath(host, remoteInstallDir, 'occd'))
  const path = quotePosixShell(joinRemotePath(host, remoteInstallDir, OCCD_LAUNCHER_FILENAME))
  // GNU/BusyBox provide sha256sum, macOS shasum; both print the digest first.
  return [
    `if [ -f ${standalonePath} ] && [ -r ${standalonePath} ]; then occ_target=${standalonePath};`,
    `elif [ -f ${path} ] && [ -r ${path} ]; then occ_target=${path}; else exit 1; fi;`,
    `occ_hash=$(if command -v sha256sum >/dev/null 2>&1; then sha256sum "$occ_target" | awk '{print $1}';`,
    `elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$occ_target" | awk '{print $1}'; fi);`,
    `case "$occ_hash" in [0-9a-fA-F][0-9a-fA-F]*) printf '%s %.16s\\n' ${quotePosixShell(BUILD_HASH_MARKER)} "$occ_hash";; esac`
  ].join(' ')
}

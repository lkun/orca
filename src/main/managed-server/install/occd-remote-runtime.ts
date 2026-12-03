import {
  OCCD_BUILD_TARGET_FILENAME,
  OCCD_LAUNCHER_FILENAME,
  OCCD_SERVER_ENTRY_FILENAME,
  OCCD_NODE_RUNTIME_DIR_PREFIX,
  OCCD_NODE_RUNTIME_MARKER_FILENAME,
  OCCD_NODE_RUNTIME_POSIX_EXECUTABLE,
  OCCD_RUNTIMES_DIRNAME,
  occdBunRuntimeFilename
} from '../../../shared/remote-runtime/occd-distribution/occd-artifacts'
import { OCCD_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/occd-distribution/occd-standalone-executable'
import { assertPosixOCCdHost } from './occd-remote-host-support'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

// Assign the long slot path once to reduce command size on the wire.
function assignOCCdSlot(directory: string): string {
  return `occd_slot=${quotePosixShell(directory.replace(/\/+$/, ''))}; `
}

// Rollback must still accept legacy single-entry slots; standalone binaries need no script entry.
export function selectOCCdSlotEntryCommand(host: RemoteHostPlatform, directory: string): string {
  assertPosixOCCdHost(host)
  const standalone = `"$occd_slot"/${quotePosixShell(OCCD_STANDALONE_POSIX_EXECUTABLE)}`
  const server = `"$occd_slot"/${quotePosixShell(OCCD_SERVER_ENTRY_FILENAME)}`
  const launcher = `"$occd_slot"/${quotePosixShell(OCCD_LAUNCHER_FILENAME)}`
  return (
    `${assignOCCdSlot(directory)}` +
    `if [ -x ${standalone} ]; then occd_entry=; ` +
    `elif [ -f ${server} ]; then occd_entry=${server}; else occd_entry=${launcher}; fi`
  )
}

/** Set $occd_runtime or exit 78; callers decide what an absent marker means. */
export function occdNodeSlotRuntimeCommand(host: RemoteHostPlatform, directory: string): string {
  assertPosixOCCdHost(host)
  const nodeMarker = `"$occd_slot"/${quotePosixShell(OCCD_NODE_RUNTIME_MARKER_FILENAME)}`
  const nodeRuntimePrefix = `"\${occd_slot%/*}"/${quotePosixShell(
    `${OCCD_RUNTIMES_DIRNAME}/${OCCD_NODE_RUNTIME_DIR_PREFIX}`
  )}`
  const nodeExecutable = quotePosixShell(`/${OCCD_NODE_RUNTIME_POSIX_EXECUTABLE}`)
  return (
    `${assignOCCdSlot(directory)}occd_node_sha=$(cat ${nodeMarker}) || exit 78; ` +
    // The digest becomes a path segment; reject non-SHA256 values.
    // Leading ( keeps the case pattern parseable inside command substitution.
    'case "$occd_node_sha" in ("" | *[!0-9a-f]*) exit 78;; esac; ' +
    '[ "${#occd_node_sha}" -eq 64 ] || exit 78; ' +
    `occd_runtime=${nodeRuntimePrefix}"$occd_node_sha"${nodeExecutable}; ` +
    '[ -x "$occd_runtime" ] || exit 78; '
  )
}

/** Keeps address space small under RLIMIT_AS: undici's WASM memory otherwise reserves 4-9 GiB (#37538).
 * Caps any WASM memory in occd at 64 MiB. Pinned Node only: older host Node rejects the flag. */
const OCCD_PINNED_NODE_FLAGS = '--disable-wasm-trap-handler --wasm-max-mem-pages=1024'

/** Also sets $occd_runtime_flags. Legacy host Node fallback must never hide an incomplete Node or Bun slot. */
export function selectOCCdSlotRuntimeCommand(
  host: RemoteHostPlatform,
  directory: string,
  legacyNodePath: string
): string {
  assertPosixOCCdHost(host)
  const standalone = quotePosixShell(
    joinRemotePath(host, directory, OCCD_STANDALONE_POSIX_EXECUTABLE)
  )
  const nodeMarker = quotePosixShell(
    joinRemotePath(host, directory, OCCD_NODE_RUNTIME_MARKER_FILENAME)
  )
  const runtime = quotePosixShell(joinRemotePath(host, directory, occdBunRuntimeFilename(host.os)))
  const target = quotePosixShell(joinRemotePath(host, directory, OCCD_BUILD_TARGET_FILENAME))
  return (
    // One compound command: launch chains it with && after cd.
    `if [ -x ${standalone} ]; then occd_runtime=${standalone}; occd_runtime_flags=; ` +
    `elif [ -e ${nodeMarker} ]; then ${occdNodeSlotRuntimeCommand(host, directory)}` +
    `occd_runtime_flags=${quotePosixShell(OCCD_PINNED_NODE_FLAGS)}; ` +
    `elif [ -e ${target} ] || [ -e ${runtime} ]; then ` +
    `[ -x ${runtime} ] || exit 78; occd_runtime=${runtime}; occd_runtime_flags=; ` +
    `else occd_runtime=${quotePosixShell(legacyNodePath)}; occd_runtime_flags=; fi`
  )
}

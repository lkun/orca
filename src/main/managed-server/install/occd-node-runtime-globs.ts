import {
  OCCD_NODE_RUNTIME_DIR_PREFIX,
  OCCD_NODE_RUNTIME_POSIX_EXECUTABLE,
  OCCD_RUNTIMES_DIRNAME
} from '../../../shared/remote-runtime/occd-distribution/occd-artifacts'
import { OCCD_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/occd-distribution/occd-standalone-executable'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { RELAY_REMOTE_DIR } from './remote-install-root'
import { OCCD_MACHINE_HOMES_DIRNAME } from '../host-state/occd-machine-home'

/** POSIX shell glob words for occd's pinned Node runtimes; machine homes may hold other architectures, so callers must self-test each match. */
export function occdPosixNodeRuntimeGlobs(): [string, string] {
  const store = `${RELAY_REMOTE_DIR}/${OCCD_RUNTIMES_DIRNAME}/${OCCD_NODE_RUNTIME_DIR_PREFIX}`
  const executable = `/${OCCD_NODE_RUNTIME_POSIX_EXECUTABLE}`
  const machineStores = `${RELAY_REMOTE_DIR}/${OCCD_MACHINE_HOMES_DIRNAME}/`
  return [
    `"$HOME"/${quotePosixShell(store)}*${quotePosixShell(executable)}`,
    `"$HOME"/${quotePosixShell(machineStores)}*/${quotePosixShell(store)}*${quotePosixShell(executable)}`
  ]
}

/** POSIX shell glob words for installed standalone Bun `occd` slots (used by stdio bridge when no Node store is present). */
export function occdPosixStandaloneBinaryGlobs(): [string, string] {
  const base = `${RELAY_REMOTE_DIR}/`
  const executable = `/${OCCD_STANDALONE_POSIX_EXECUTABLE}`
  const machineStores = `${RELAY_REMOTE_DIR}/${OCCD_MACHINE_HOMES_DIRNAME}/`
  return [
    `"$HOME"/${quotePosixShell(base)}*${quotePosixShell(executable)}`,
    `"$HOME"/${quotePosixShell(machineStores)}*/${quotePosixShell(base)}*${quotePosixShell(executable)}`
  ]
}

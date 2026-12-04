import { detectRemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform-detection'
import {
  isWindowsRemoteHost,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import { execOCCdRemote } from '../install/occd-remote-runtime-control'
import type { OCCdHostTransport } from '../install/occd-host-transport'
import {
  OCC_FOLDER_NAMES,
  OCC_FOLDER_PARENTS
} from '../../../shared/agent-hook-listener/configuration/occ-root-trace-read'
import { RELAY_REMOTE_DIR } from '../install/remote-install-root'

const ABSENT = 'occ-trace:absent'

/**
 * Read-only: does this account hold any folder an OCC server, relay or desktop app would have made?
 * A folder that exists is a trace, even when empty.
 */
export function occHostTraceProbeCommand(): string {
  const names = OCC_FOLDER_NAMES
  const parents = OCC_FOLDER_PARENTS
  const fixed = [
    '.occ',
    RELAY_REMOTE_DIR,
    ...parents.flatMap((parent) => names.map((name) => `${parent}/${name}`))
  ]
  // A folder the check cannot look inside proves nothing, so it answers unknown, never clean.
  const unknown = '{ echo occ-trace:unknown; exit 0; }'
  return [
    `h=\${HOME:-}; [ -n "$h" ] && [ -d "$h" ] && [ -x "$h" ] && [ -r "$h" ] || ${unknown};`,
    // Outermost first: a locked ~/.local hides ~/.local/share from every later test.
    `for p in ${['.local', 'Library', ...parents].map((parent) => `"$h/${parent}"`).join(' ')}; do`,
    `if [ -e "$p" ] && ! [ -x "$p" ]; then ${unknown}; fi; done;`,
    // A hand-started server keeps its data under the data home, a desktop under the config home.
    'for x in "${XDG_CONFIG_HOME:-}" "${XDG_DATA_HOME:-}"; do [ -z "$x" ] && continue;',
    `[ -d "$x" ] && [ -x "$x" ] || ${unknown};`,
    `for n in ${names.join(' ')}; do`,
    'if [ -e "$x/$n" ] || [ -L "$x/$n" ]; then echo occ-trace:present; exit 0; fi; done; done;',
    `for d in ${fixed.map((folder) => `"$h/${folder}"`).join(' ')}; do`,
    'if [ -e "$d" ] || [ -L "$d" ]; then echo occ-trace:present; exit 0; fi; done;',
    `echo ${ABSENT}`
  ].join(' ')
}

/** Only the exact clean answer counts; anything else leaves the host on automatic hook setup. */
export function isCleanOCCHostTraceAnswer(output: string): boolean {
  return output.trim() === ABSENT
}

/**
 * Must run before this deploy writes anything on the host: afterwards its own files look like an
 * earlier OCC's. Every Windows host and any failed check answer not clean. The detected platform
 * is returned (null when unsupported) so the deploy never detects it twice; a detection that throws
 * fails the deploy exactly as its own detection would.
 */
export async function isHostFreeOfOCC(
  conn: OCCdHostTransport,
  signal?: AbortSignal
): Promise<{ clean: boolean; host: RemoteHostPlatform | null }> {
  const host = await detectRemoteHostPlatform(conn, { signal })
  if (!host || isWindowsRemoteHost(host)) {
    return { clean: false, host }
  }
  try {
    const clean = isCleanOCCHostTraceAnswer(
      await execOCCdRemote({ conn, host, signal }, occHostTraceProbeCommand())
    )
    console.log(`[agent-hooks] checked the SSH host before setup: new to OCC = ${clean}`)
    return { clean, host }
  } catch (error) {
    console.warn('[agent-hooks] could not check the SSH host before setup:', error)
    return { clean: false, host }
  }
}

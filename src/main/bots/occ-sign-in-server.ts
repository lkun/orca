import { hostname } from 'node:os'
import type { OCCSignInServer } from '../../shared/bots/host-occ-sign-in'

/** This host's name for its signed-out copy when it is a headless OCC server (`occ serve`, occd),
 *  as `occ auth login` names it; null on a computer with OCC's window. */
export function occSignInServer(runtime: { servesWithoutWindow(): boolean }): OCCSignInServer {
  return runtime.servesWithoutWindow() ? hostname().slice(0, 256) : null
}

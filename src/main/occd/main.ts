import '../memory/host-malloc-tunables-claim'
import '../ipc/pty/host-env/inherited-occ-identity-claim'
import '../layout-owner/server-layout-owner-claim'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import process from 'node:process'
import {
  OCCD_VERSION,
  OCCD_VERSION_FILENAME
} from '../../shared/remote-runtime/occd-distribution/occd-artifacts'
import { installSiblingDir } from '../../shared/runtime/install-sibling-require'
import { main } from './serve-startup/occd-command-startup'
import { resolveOCCdExitCode } from './serve-startup/occd-exit-code'
import { reserveServeStdoutForReadiness } from '../server/serve-stdout-boundary'
import { runOCCdNativePreflightVerdict } from './native-runtime/occd-native-preflight'
import {
  OCCD_PROFILE_PREFLIGHT_FLAG,
  OCCD_STARTUP_PREFLIGHT_FLAG
} from '../../shared/remote-runtime/occd-distribution/occd-profile-preflight'
import { onNodePtyLoadFailure } from '../providers/pty/node-pty-load-failure'
import {
  confirmBundledOCCdStartupQualified,
  discardBundledOCCdStartupQualification,
  forgetBundledOCCdStartupQualification,
  preflightBundledOCCdStartup,
  runOCCdProfilePreflight
} from './runtime-launch/occd-profile-preflight'
import { assertOCCdServerRuntime } from './runtime-launch/occd-bundled-runtime'
import {
  formatOCCdNativePreflightReport,
  OCCD_NATIVE_PREFLIGHT_FLAG
} from '../../shared/remote-runtime/occd-distribution/occd-native-preflight-report'
import {
  OCCD_CANCEL_MANAGED_STOP_FLAG,
  OCCD_COMPLETE_MANAGED_STOP_FLAG
} from '../../shared/remote-runtime/occd-lifecycle/occd-stop-request'
import {
  OCCD_WINDOWS_BREAKAWAY_CONTRACT,
  WINDOWS_BREAKAWAY_LAUNCH_FLAG
} from '../../shared/remote-runtime/occd-lifecycle/windows-breakaway-launch'
import { runWindowsBreakawayLaunchIfRequested } from './runtime-launch/windows-breakaway-launcher'
import { parseArgs } from './serve-startup/occd-command-arguments'
import { OCCD_RECLAIM_STALE_LOCK_FLAG } from '../../shared/remote-runtime/occd-lifecycle/occd-stale-lock-reclaim'
import { installFatalSignalListenerGuard } from '../crash-reporting/fatal-signal-listener-guard'
import { resolveRustPtyHostBinary } from '../pty/rust-pty-host/rust-pty-binary-path'
import { OCCD_STARTUP_FAILURE_PREFIX } from '../../shared/remote-runtime/occd-lifecycle/occd-startup-failure'

// A fatal V8 trap must crash, never spin on a JS fault-signal listener.
installFatalSignalListenerGuard()

function failStartup(error: unknown): void {
  console.error(OCCD_STARTUP_FAILURE_PREFIX, error)
  // Distinguish configuration refusals so supervisors cannot restart-spin on them.
  process.exit(resolveOCCdExitCode(error))
}

// A resolved plain-Node module graph proves the build guard; skip probes, ports and data-root locks.
if (process.argv.includes('--occd-smoke-load-check')) {
  // Activation loads lazily at startup; load it here so the guard still covers its graph.
  void import('../backend/core-runtime-activation').then(() => process.exit(0), failStartup)
} else if (process.argv[2] === '--occd-structured-provider-load-check') {
  // One-shot launch and stop commands must skip server startup and preflights.
  void import('./native-runtime/occd-structured-provider-smoke')
    .then(({ smokeLoadOCCdStructuredProviders }) => smokeLoadOCCdStructuredProviders())
    .then(() => process.exit(0))
    .catch(failStartup)
} else if (process.argv[2] === WINDOWS_BREAKAWAY_LAUNCH_FLAG) {
  runWindowsBreakawayLaunchIfRequested(OCCD_WINDOWS_BREAKAWAY_CONTRACT, process.argv)
} else if (
  process.argv[2] === OCCD_COMPLETE_MANAGED_STOP_FLAG ||
  process.argv[2] === OCCD_CANCEL_MANAGED_STOP_FLAG
) {
  void import('./host-lifecycle/managed-stop/occd-managed-stop-command').then(
    ({ runOCCdManagedStopCommandAndExit }) =>
      runOCCdManagedStopCommandAndExit(process.argv.slice(2))
  )
} else if (process.argv[2] === OCCD_RECLAIM_STALE_LOCK_FLAG) {
  void import('./instance-lock/occd-stale-lock-reclaim').then(
    ({ runOCCdStaleLockReclaimCommandAndExit }) =>
      runOCCdStaleLockReclaimCommandAndExit(process.argv.slice(2))
  )
} else {
  startOCCdProcess()
}

async function readOCCdCliVersion(): Promise<string> {
  try {
    const raw = (
      await readFile(join(installSiblingDir(dirname(__filename)), OCCD_VERSION_FILENAME), 'utf8')
    ).trim()
    if (raw) {
      return raw
    }
  } catch {
    // Fall back to the compiled version constant when `.version` is absent (dev runs).
  }
  return OCCD_VERSION
}

function startOCCdProcess(): void {
  try {
    const argv = process.argv.slice(2)
    if ((argv.includes('--version') || argv.includes('-v')) && parseArgs(argv).version) {
      void readOCCdCliVersion().then((version) => {
        process.stdout.write(`${version}\n`)
        process.exit(0)
      }, failStartup)
      return
    }
    if ((argv.includes('--help') || argv.includes('-h')) && parseArgs(argv).help) {
      void main(argv).catch(failStartup)
      return
    }
    assertOCCdServerRuntime()
    const flag = process.argv[2]
    if (flag === OCCD_NATIVE_PREFLIGHT_FLAG && process.argv.length === 3) {
      void resolveRustPtyHostBinary()
        .then((rustBin) => {
          if (rustBin) {
            const report = formatOCCdNativePreflightReport('ok', null)
            process.stdout.write(`${report}\n`, () => process.exit(0))
            return
          }
          return import('./native-runtime/node-pty-precondition').then(
            ({ checkNodePtyPrecondition }) => {
              const verdict = checkNodePtyPrecondition()
              const report = formatOCCdNativePreflightReport(
                verdict.status,
                verdict.reason ?? null
              )
              process.stdout.write(`${report}\n`, () => process.exit(0))
            }
          )
        })
        .catch(failStartup)
    } else if (
      (flag === OCCD_STARTUP_PREFLIGHT_FLAG && process.argv.length === 4) ||
      (flag === OCCD_PROFILE_PREFLIGHT_FLAG &&
        (process.argv.length === 4 || process.argv.length === 5))
    ) {
      void runOCCdProfilePreflight(process.argv[3], {
        nativeFeatures: flag === OCCD_PROFILE_PREFLIGHT_FLAG,
        servedUserDataPath: process.argv[4]
      })
        // The owner reads EOF; lingering native handles must not keep this probe alive.
        .then(() => process.stdout.write('', () => process.exit(0)))
        .catch(failStartup)
    } else {
      // Stdout is the readiness API; send incidental diagnostics to stderr.
      reserveServeStdoutForReadiness()
      void preflightBundledOCCdStartup()
        .then(async (qualified) => {
          onNodePtyLoadFailure(() => void discardBundledOCCdStartupQualification())
          // Probe before deferred node-pty loading can crash this process; skip when the Rust
          // occ-terminal-host binary is active or a slot qualified on this unchanged host.
          const rustPtyHostActive = (await resolveRustPtyHostBinary()) !== null
          if (
            runOCCdNativePreflightVerdict({ qualified: qualified || rustPtyHostActive }) !== 'ok'
          ) {
            forgetBundledOCCdStartupQualification()
          }
          return main()
        })
        .then(confirmBundledOCCdStartupQualified)
        .catch(failStartup)
    }
  } catch (error) {
    failStartup(error)
  }
}

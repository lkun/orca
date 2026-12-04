#!/usr/bin/env node
// Compile a standalone Bun `occd` binary backed by Rust `occ-terminal-host` and `occ-sidecar`
// so remote hosts need zero Node.js runtime or N-API (`node-pty` / `@parcel/watcher`) compatibility.
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { build } from 'esbuild'
import {
  buildOCCdCli,
  OCCD_BUNDLE_PLUGINS,
  OCCD_CHILD_ENTRY_POINTS,
  OCCD_COMMONJS_MODULE_OPTIONS,
  OCCD_ENTRY_POINT,
  OCCD_EXTERNAL_MODULES,
  OCCD_SERVER_BUILD_TARGET,
  occdChildOutputFilename
} from './occd-entry-build.mjs'
import {
  OCCD_CLI_ENTRY_FILENAME,
  OCCD_CLI_PACKAGE_FILENAME,
  OCCD_COMPUTER_USE_RUNTIME_ARTIFACTS,
  OCCD_EMOJI_SHORTCODE_DATASET,
  OCCD_MOBILE_WEB_MANIFEST,
  OCCD_SERVER_TARGET_FILENAME,
  OCCD_VERSION,
  OCCD_VERSION_FILENAME,
  OCCD_WINDOWS_CLI_LAUNCHER_FILENAME,
  occdRipgrepArtifact
} from '../../../../src/shared/remote-runtime/occd-distribution/occd-artifacts.ts'
import {
  agentBrowserDependencyBinaryPath,
  occdAgentBrowserNativeName
} from '../../../../src/shared/remote-runtime/occd-distribution/occd-agent-browser-name.ts'
import { computeOCCdFullVersion } from './occd-artifact-version.mjs'
import { stageOCCdLinearSdk } from './occd-linear-sdk-package.mjs'
import { stageOCCdMobileWebBundle } from './occd-mobile-web-bundle.mjs'
import { stageOCCdWindowsCliLauncher } from './occd-windows-cli-launcher.mjs'
import { stageOCCdWindowsProcessTree } from './occd-windows-process-tree.mjs'
import { stageOCCdWindowsSecurity } from './occd-windows-security.mjs'
import { resolveBuildSourceCommit } from '../../build-identity/build-source-commit.mjs'
import { verifyNativeBinaryFormat } from '../../native-build/native-binary-format.mjs'

const ROOT = join(import.meta.dirname, '../../..', '..')
const argv = process.argv.slice(2)

function argValue(flag) {
  const index = argv.indexOf(flag)
  return index !== -1 && index + 1 < argv.length ? argv[index + 1] : null
}

const SERVER_TARGET_TO_BUN_TARGET = {
  'darwin-arm64': 'bun-darwin-arm64',
  'darwin-x64': 'bun-darwin-x64',
  'linux-arm64-glibc': 'bun-linux-arm64',
  'linux-x64-glibc': 'bun-linux-x64',
  'linux-arm64-musl': 'bun-linux-arm64-musl',
  'linux-x64-musl': 'bun-linux-x64-musl',
  'win32-arm64': 'bun-windows-arm64',
  'win32-x64': 'bun-windows-x64'
}

const rawTarget = argValue('--target') ?? process.env.OCCD_BUN_TARGET ?? null
const bunTarget = rawTarget ? (SERVER_TARGET_TO_BUN_TARGET[rawTarget] ?? rawTarget) : null
const enableAot = argv.includes('--aot') || process.env.OCCD_BUN_AOT === '1'
const allowAotCodeFromDisk =
  argv.includes('--aot-allow-code-from-disk') ||
  process.env.OCCD_BUN_AOT_ALLOW_CODE_FROM_DISK === '1'
const outDir = resolve(
  argValue('--out-dir') ??
    argValue('--out') ??
    process.env.OCCD_BUN_OUT_DIR ??
    join(ROOT, 'out', 'occd-bun')
)
const shouldSmoke = argv.includes('--smoke')
const isWindowsTarget = bunTarget ? bunTarget.includes('windows') : process.platform === 'win32'
const targetPlatform = bunTarget
  ? bunTarget.includes('windows')
    ? 'win32'
    : bunTarget.includes('darwin')
      ? 'darwin'
      : 'linux'
  : process.platform
const targetArch = bunTarget ? (bunTarget.includes('arm64') ? 'arm64' : 'x64') : process.arch
function detectHostLinuxLibc() {
  if (process.platform !== 'linux') {
    return null
  }
  const report = process.report?.getReport?.()
  const header = report && typeof report === 'object' ? report.header : null
  return header && typeof header.glibcVersionRuntime === 'string' && header.glibcVersionRuntime
    ? 'glibc'
    : 'musl'
}

const hostLibc = detectHostLinuxLibc()
const targetLibc =
  targetPlatform === 'linux'
    ? bunTarget
      ? bunTarget.includes('musl')
        ? 'musl'
        : 'glibc'
      : (hostLibc ?? 'glibc')
    : null
const buildTargetKey = `${targetPlatform}-${targetArch}`
const serverTarget = targetPlatform === 'linux' ? `${buildTargetKey}-${targetLibc}` : buildTargetKey
const isHostTarget =
  targetPlatform === process.platform &&
  targetArch === process.arch &&
  (targetPlatform !== 'linux' || targetLibc === hostLibc)
const formatOptions = targetLibc ? { libc: targetLibc } : {}
const exeSuffix = isWindowsTarget ? '.exe' : ''
const occdBinPath = join(outDir, `occd${exeSuffix}`)

function resolveRustBinary(crateName, binName) {
  const filename = `${binName}${exeSuffix}`
  const explicitDir = process.env.OCCD_RUST_BIN_DIR
  const targetQualified = [
    ...(explicitDir
      ? [join(explicitDir, serverTarget, filename), join(explicitDir, buildTargetKey, filename)]
      : []),
    join(ROOT, 'native', crateName, '.build', serverTarget, filename),
    join(ROOT, 'native', crateName, '.build', buildTargetKey, filename),
    ...(crateName === 'provider-exec'
      ? [join(ROOT, 'out', 'occd-prebuilds', serverTarget, 'provider-exec', filename)]
      : []),
    ...(crateName === 'journal-file-lock'
      ? [join(ROOT, 'out', 'occd-prebuilds', serverTarget, filename)]
      : [])
  ]
  const hostFallbacks = isHostTarget
    ? [
        ...(explicitDir ? [join(explicitDir, filename)] : []),
        join(ROOT, 'native', crateName, '.build', targetArch, filename),
        join(ROOT, 'native', crateName, '.build', filename),
        join(ROOT, 'native', crateName, 'target', 'release', filename),
        join(ROOT, 'native', crateName, 'target', 'debug', filename)
      ]
    : []
  return [...targetQualified, ...hostFallbacks].find((candidate) => existsSync(candidate)) ?? null
}

rmSync(outDir, { recursive: true, force: true })
mkdirSync(join(outDir, 'bin'), { recursive: true })

// 1. Compile the main `occd` executable via `bun build --compile`.
// Disable CWD `.env` and `bunfig.toml` autoloading so an untrusted working directory cannot inject preload scripts or env vars.
const bunExternalModules = [...OCCD_EXTERNAL_MODULES, 'cpu-features']
const bunArgs = [
  'build',
  join(ROOT, OCCD_ENTRY_POINT),
  '--compile',
  '--minify',
  '--no-compile-autoload-dotenv',
  '--no-compile-autoload-bunfig',
  ...(enableAot ? ['--aot', ...(allowAotCodeFromDisk ? ['--aot-allow-code-from-disk'] : [])] : []),
  '--outfile',
  occdBinPath,
  ...(bunTarget ? [`--target=${bunTarget}`] : []),
  ...bunExternalModules.flatMap((mod) => ['--external', mod])
]
const compileResult = spawnSync('bun', bunArgs, { cwd: ROOT, stdio: 'inherit' })
if (compileResult.status !== 0) {
  throw new Error(`bun build --compile failed with exit code ${compileResult.status ?? 'unknown'}`)
}
if (!isWindowsTarget) {
  chmodSync(occdBinPath, 0o755)
}
verifyNativeBinaryFormat(occdBinPath, targetPlatform, targetArch, formatOptions)

// 2. Stage sibling Rust & native helper binaries into `bin/`.
for (const [crateName, binName, required] of [
  ['occ-terminal-host', 'occ-terminal-host', true],
  ['occ-sidecar', 'occ-sidecar', true],
  ['journal-file-lock', 'journal-file-lock', true],
  ['provider-exec', 'occ-provider-exec', !isWindowsTarget]
]) {
  let source = resolveRustBinary(crateName, binName)
  if (!source && crateName === 'journal-file-lock' && isHostTarget) {
    const buildLock = spawnSync(
      process.execPath,
      [join(ROOT, 'config/scripts/native-build/build-journal-file-lock.mjs')],
      { cwd: ROOT, stdio: 'inherit' }
    )
    if (buildLock.status === 0) {
      source = resolveRustBinary(crateName, binName)
    }
  }
  if (!source) {
    if (required) {
      throw new Error(
        `[build-occd-bun] Required native binary ${binName}${exeSuffix} not found for ${serverTarget}; build native/${crateName} or set OCCD_RUST_BIN_DIR.`
      )
    }
    continue
  }
  const dest = join(outDir, 'bin', `${binName}${exeSuffix}`)
  copyFileSync(source, dest)
  if (!isWindowsTarget) {
    chmodSync(dest, 0o755)
  }
  verifyNativeBinaryFormat(dest, targetPlatform, targetArch, formatOptions)
}

// 3. Build child worker scripts flat beside `occd` and the bundled `occ` CLI entry.
await Promise.all([
  ...Object.values(OCCD_CHILD_ENTRY_POINTS).map((entry) =>
    build({
      ...OCCD_COMMONJS_MODULE_OPTIONS,
      entryPoints: [join(ROOT, entry)],
      bundle: true,
      platform: 'node',
      target: OCCD_SERVER_BUILD_TARGET,
      format: 'cjs',
      outfile: join(outDir, occdChildOutputFilename(entry)),
      external: OCCD_EXTERNAL_MODULES,
      plugins: OCCD_BUNDLE_PLUGINS,
      minify: true,
      sourcemap: false,
      define: {
        ...OCCD_COMMONJS_MODULE_OPTIONS.define,
        'process.env.NODE_ENV': '"production"'
      },
      logLevel: 'error'
    })
  ),
  buildOCCdCli(join(outDir, OCCD_CLI_ENTRY_FILENAME)),
  stageOCCdLinearSdk(ROOT, outDir)
])
const { version: cliVersion } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const cliPackagePath = join(outDir, OCCD_CLI_PACKAGE_FILENAME)
mkdirSync(dirname(cliPackagePath), { recursive: true })
writeFileSync(
  cliPackagePath,
  `${JSON.stringify({ type: 'commonjs', private: true, version: cliVersion, commit: resolveBuildSourceCommit() })}\n`
)
writeFileSync(join(outDir, OCCD_SERVER_TARGET_FILENAME), `${serverTarget}\n`)

// 3b. On Windows targets, stage N-API addons (`windows-process-tree.node`, `windows-security.node`) and `bin/occ.exe`.
if (isWindowsTarget) {
  stageOCCdWindowsProcessTree(ROOT, outDir, buildTargetKey)
  stageOCCdWindowsSecurity(ROOT, outDir, buildTargetKey)
  stageOCCdWindowsCliLauncher(ROOT, outDir, buildTargetKey)
  verifyNativeBinaryFormat(
    join(outDir, ...OCCD_WINDOWS_CLI_LAUNCHER_FILENAME.split('/')),
    'win32',
    targetArch
  )
}

// 4. Stage static runtime assets (emoji shortcodes, ripgrep + licenses, computer-use runtimes, mobile-web, native-chat visuals).
const emojiDest = join(outDir, OCCD_EMOJI_SHORTCODE_DATASET)
mkdirSync(dirname(emojiDest), { recursive: true })
copyFileSync(
  createRequire(import.meta.url).resolve('emojibase-data/en/shortcodes/emojibase.json'),
  emojiDest
)
const [, ripgrepPlatform, ripgrepName] = occdRipgrepArtifact(buildTargetKey).split('/')
const ripgrepSrc = join(
  ROOT,
  'node_modules',
  '@vscode',
  'ripgrep-universal',
  'bin',
  ripgrepPlatform,
  ripgrepName
)
if (!existsSync(ripgrepSrc)) {
  throw new Error(
    `[build-occd-bun] Required ripgrep binary missing for ${serverTarget}: ${ripgrepSrc}`
  )
}
const ripgrepDir = join(outDir, 'ripgrep', ripgrepPlatform)
mkdirSync(ripgrepDir, { recursive: true })
const ripgrepDest = join(ripgrepDir, ripgrepName)
copyFileSync(ripgrepSrc, ripgrepDest)
if (!isWindowsTarget) {
  chmodSync(ripgrepDest, 0o755)
}
verifyNativeBinaryFormat(ripgrepDest, targetPlatform, targetArch, formatOptions)
cpSync(join(ROOT, 'resources', 'licenses', 'ripgrep'), join(outDir, 'ripgrep', 'licenses'), {
  recursive: true
})
cpSync(join(ROOT, 'resources', 'native-chat-visuals'), join(outDir, 'native-chat-visuals'), {
  recursive: true
})
for (const artifact of OCCD_COMPUTER_USE_RUNTIME_ARTIFACTS) {
  mkdirSync(dirname(join(outDir, artifact)), { recursive: true })
  copyFileSync(join(ROOT, 'native', ...artifact.split('/')), join(outDir, ...artifact.split('/')))
}
let stagedAgentBrowserFilename = null
if (process.env.OCCD_OMIT_AGENT_BROWSER === '0') {
  const browserLibc = targetLibc ?? 'glibc'
  const browserName = occdAgentBrowserNativeName(targetPlatform, targetArch, browserLibc)
  const browserSrc = join(
    ROOT,
    'node_modules',
    ...agentBrowserDependencyBinaryPath(targetPlatform, targetArch, browserLibc)
  )
  if (existsSync(browserSrc)) {
    const browserDest = join(outDir, browserName)
    copyFileSync(browserSrc, browserDest)
    if (!isWindowsTarget) {
      chmodSync(browserDest, 0o755)
    }
    verifyNativeBinaryFormat(browserDest, targetPlatform, targetArch, formatOptions)
    stagedAgentBrowserFilename = browserName
  }
}
if (existsSync(join(ROOT, 'out', 'mobile-web', 'manifest.json'))) {
  stageOCCdMobileWebBundle(outDir)
}

// Compute `.version` after all staged assets are in place.
let fullVersion
if (existsSync(join(outDir, OCCD_MOBILE_WEB_MANIFEST))) {
  fullVersion = computeOCCdFullVersion(outDir, {
    target: serverTarget,
    agentBrowserFilename: stagedAgentBrowserFilename,
    standalone: true
  })
} else {
  // Match `listOCCdArtifactFilenames` / `readOCCdArtifactIdentity` fallback when mobile-web is absent.
  const exeSuffix = isWindowsTarget ? '.exe' : ''
  const artifactHash = createHash('sha256')
  for (const rel of [
    `occd${exeSuffix}`,
    `bin/occ-terminal-host${exeSuffix}`,
    `bin/occ-sidecar${exeSuffix}`
  ]) {
    const filePath = join(outDir, rel)
    if (existsSync(filePath)) {
      artifactHash.update(readFileSync(filePath))
    }
  }
  fullVersion = `${OCCD_VERSION}+${artifactHash.digest('hex').slice(0, 12)}`
}
writeFileSync(join(outDir, OCCD_VERSION_FILENAME), `${fullVersion}\n`)

console.log(
  `[build-occd-bun] Built Bun standalone occd in ${outDir} (target=${bunTarget ?? buildTargetKey})`
)

// 5. Optional end-to-end smoke test (boots the compiled binary from an empty temp cwd).
if (shouldSmoke) {
  if (!isHostTarget) {
    console.log(`[build-occd-bun] Skipping --smoke for non-host target ${serverTarget}.`)
    process.exit(0)
  }
  const isolatedCwd = mkdtempSync(join(tmpdir(), 'occd-bun-smoke-'))
  try {
    const expectedBuildHash = createHash('sha256')
      .update(readFileSync(occdBinPath))
      .digest('hex')
      .slice(0, 16)
    const versionCheck = spawnSync(occdBinPath, ['--version'], {
      cwd: isolatedCwd,
      encoding: 'utf8'
    })
    if (versionCheck.status !== 0 || versionCheck.stdout.trim() !== fullVersion) {
      throw new Error(
        `Version check failed (expected ${fullVersion}): status=${versionCheck.status} stdout=${versionCheck.stdout} stderr=${versionCheck.stderr}`
      )
    }
    const preflight = spawnSync(occdBinPath, ['--occd-native-preflight'], {
      cwd: isolatedCwd,
      encoding: 'utf8'
    })
    if (preflight.status !== 0 || !preflight.stdout.includes('"status":"ok"')) {
      throw new Error(`Native preflight failed: ${preflight.stdout} ${preflight.stderr}`)
    }
    const loadCheck = spawnSync(occdBinPath, ['--occd-smoke-load-check'], {
      cwd: isolatedCwd,
      encoding: 'utf8'
    })
    if (loadCheck.status !== 0) {
      throw new Error(`Smoke load check failed: ${loadCheck.stdout} ${loadCheck.stderr}`)
    }
    const userDataDir = join(isolatedCwd, 'user-data')
    mkdirSync(userDataDir, { recursive: true })
    await new Promise((resolveSmoke, rejectSmoke) => {
      const child = spawn(occdBinPath, ['--port', '0', '--json', '--no-pairing'], {
        cwd: isolatedCwd,
        env: { ...process.env, OCC_USER_DATA: userDataDir },
        stdio: ['ignore', 'pipe', 'pipe']
      })
      let stdout = ''
      let stderr = ''
      let settled = false
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true
          child.kill('SIGKILL')
          rejectSmoke(
            new Error(`occd serve readiness timed out.\nstdout: ${stdout}\nstderr: ${stderr}`)
          )
        }
      }, 15_000)
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString('utf8')
        if (!settled && stdout.includes('"occ_server_ready"')) {
          settled = true
          clearTimeout(timer)
          const readyLine = stdout.split('\n').find((line) => line.includes('"occ_server_ready"'))
          const ready = readyLine ? JSON.parse(readyLine) : null
          if (ready?.health?.terminalDaemon?.state !== 'live') {
            child.kill('SIGKILL')
            rejectSmoke(new Error(`Expected live terminalDaemon in readiness JSON: ${readyLine}`))
            return
          }
          if (ready?.health?.buildHash !== expectedBuildHash) {
            child.kill('SIGKILL')
            rejectSmoke(
              new Error(
                `Readiness buildHash mismatch: got ${String(ready?.health?.buildHash)}, expected ${expectedBuildHash}`
              )
            )
            return
          }
          if (stderr.includes('entry not found') || stderr.includes('journal-database-open')) {
            child.kill('SIGKILL')
            rejectSmoke(new Error(`Unexpected startup error during Bun occd boot:\n${stderr}`))
            return
          }
          child.kill('SIGTERM')
          child.once('exit', () => resolveSmoke())
        }
      })
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString('utf8')
      })
      child.once('exit', (code) => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          rejectSmoke(
            new Error(
              `occd serve exited early (code=${code}).\nstdout: ${stdout}\nstderr: ${stderr}`
            )
          )
        }
      })
    })
    console.log(
      '[build-occd-bun] Smoke test PASSED (preflight + load-check + live `occd serve`).'
    )
  } finally {
    rmSync(isolatedCwd, { recursive: true, force: true })
  }
}

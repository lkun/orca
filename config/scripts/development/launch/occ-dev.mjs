#!/usr/bin/env node

import { spawnSync } from 'node:child_process'
import { accessSync, constants, existsSync, realpathSync, statSync } from 'node:fs'
import path from 'node:path'
import { prepareDevCliTerminalWrappers } from './dev-cli-terminal-wrapper.mjs'
import { resolveDevCliUserDataPath } from '../instance-isolation/dev-instance-isolation.mjs'

const scriptPath = realpathSync(import.meta.filename)
const scriptDir = path.dirname(scriptPath)
const repoRoot = path.resolve(scriptDir, '..', '..', '..', '..')
const cliEntry =
  process.env.OCC_DEV_CLI_ENTRY_PATH ?? path.join(repoRoot, 'out', 'cli', 'index.js')

// Why: a production `occ` launcher marks its hop with this; it means nothing to the dev CLI.
delete process.env.OCC_CLI_HANDOFF

if (!existsSync(cliEntry)) {
  console.error("occ-dev: CLI not built yet. Run 'pnpm run build:cli' first.")
  process.exit(1)
}

// Why: target the profile this checkout's `pnpm dev` uses (per-worktree in linked worktrees).
process.env.OCC_USER_DATA_PATH = resolveDevCliUserDataPath({ repoRoot })
// Why: in a session this is easy to mistake for the session's own CLI; stderr keeps stdout parseable.
if (process.env.OCC_CLI_COMMAND) {
  console.error(
    `occ-dev: running this checkout's dev build on profile ${process.env.OCC_USER_DATA_PATH}, not this session's CLI (OCC_CLI_COMMAND=${process.env.OCC_CLI_COMMAND})`
  )
  // Why: the CLI puts OCC_CLI_COMMAND in recovery commands; replay them through this launcher,
  // not the session's CLI. Windows never forwarded to it, and a .mjs path is not runnable there.
  if (process.platform !== 'win32') {
    process.env.OCC_CLI_COMMAND = scriptPath
  }
}
// Why: custom dev profiles do not necessarily contain "occ-dev" in their path; carry explicit provenance into the CLI.
process.env.OCC_DEV_CLI_INVOCATION = '1'

const electronExecutable = getElectronExecutable()
if (!process.env.OCC_APP_EXECUTABLE && isRunnableFile(electronExecutable)) {
  process.env.OCC_APP_EXECUTABLE = electronExecutable
  process.env.OCC_APP_EXECUTABLE_NEEDS_APP_ROOT = '1'
}

// Why: headless `occ-dev serve` skips the Electron dev runner that normally installs terminal CLI shims.
prepareDevCliTerminalWrappers({
  repoRoot,
  userDataPath: process.env.OCC_USER_DATA_PATH,
  electronExecutable: process.env.OCC_APP_EXECUTABLE ?? electronExecutable
})

const result = spawnSync(process.execPath, [cliEntry, ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: process.env
})

if (result.signal) {
  process.kill(process.pid, result.signal)
}
process.exit(result.status ?? (result.error ? 1 : 0))

function getElectronExecutable() {
  if (process.platform === 'win32') {
    return path.join(repoRoot, 'node_modules', 'electron', 'dist', 'electron.exe')
  }
  return path.join(repoRoot, 'node_modules', '.bin', 'electron')
}

function isRunnableFile(candidate) {
  try {
    const stats = statSync(candidate)
    if (!stats.isFile()) {
      return false
    }
    if (process.platform === 'win32') {
      return true
    }
    accessSync(candidate, constants.X_OK)
    return true
  } catch {
    return false
  }
}

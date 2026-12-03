import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

const projectDir = path.resolve(import.meta.dirname, '../../../..')
const launcherFile = 'config/scripts/development/launch/occ-dev.mjs'
const nodeExecutable = process.env.OCC_TEST_NODE_EXECUTABLE ?? process.execPath

// Inside an OCC session OCC_CLI_COMMAND names the session's own (possibly real) app; occ-dev must never run it.
describe.skipIf(process.platform === 'win32')(
  'occ-dev inside a session',
  { timeout: 60_000 },
  () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'occ-dev-session-cli-')))
    afterAll(() => rmSync(root, { recursive: true, force: true }))
    for (const file of [
      launcherFile,
      'config/scripts/development/launch/dev-cli-terminal-wrapper.mjs',
      'config/scripts/development/instance-isolation/dev-instance-isolation.mjs'
    ]) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
      copyFileSync(path.join(projectDir, file), path.join(root, file))
    }
    const launcher = path.join(root, launcherFile)
    mkdirSync(path.join(root, 'out', 'cli'), { recursive: true })
    writeFileSync(
      path.join(root, 'out', 'cli', 'index.js'),
      'process.stdout.write(JSON.stringify({ argv: process.argv.slice(2), profile: process.env.OCC_USER_DATA_PATH, cliCommand: process.env.OCC_CLI_COMMAND }))'
    )
    const sessionRan = path.join(root, 'session-cli-ran')
    const sessionCli = path.join(root, 'session-bin', 'occ')
    mkdirSync(path.dirname(sessionCli))
    writeFileSync(sessionCli, `#!/bin/sh\ntouch "${sessionRan}"\nprintf session\n`)
    chmodSync(sessionCli, 0o755)
    // The name the session's CLI has, which the removed handoff used to forward.
    const sameNameLink = path.join(root, 'link-bin', 'occ')
    mkdirSync(path.dirname(sameNameLink))
    symlinkSync(launcher, sameNameLink)
    const profile = path.join(root, 'dev-profile')

    it("runs this checkout's dev build, never the session's CLI, and says so on stderr only", () => {
      for (const entry of [launcher, sameNameLink]) {
        const result = spawnSync(nodeExecutable, [entry, 'repo', 'add', 'x'], {
          env: {
            PATH: `${path.dirname(sessionCli)}${path.delimiter}/usr/bin${path.delimiter}/bin`,
            HOME: path.join(root, 'home'),
            OCC_CLI_COMMAND: sessionCli,
            OCC_USER_DATA_PATH: path.join(root, 'real-app-profile'),
            OCC_DEV_USER_DATA_PATH: profile,
            OCC_APP_EXECUTABLE: path.join(root, 'Electron')
          },
          encoding: 'utf8'
        })
        expect(result.status).toBe(0)
        // Recovery commands the CLI prints must replay through this launcher, not the session's CLI.
        expect(JSON.parse(result.stdout)).toEqual({
          argv: ['repo', 'add', 'x'],
          profile,
          cliCommand: launcher
        })
        expect(result.stderr.trim().split('\n')).toHaveLength(1)
        expect(result.stderr).toContain(profile)
        expect(result.stderr).toContain(sessionCli)
        expect(existsSync(sessionRan)).toBe(false)
      }
    })
  }
)

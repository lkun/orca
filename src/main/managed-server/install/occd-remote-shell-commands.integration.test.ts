// Execute generated commands in /bin/sh to catch quoting and shell-semantic errors.
import { execFileSync, spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  exportProfileStateJson,
  importProfileStateJson
} from '../../persistence/profile-state/documents/profile-state-documents'
import { openProfileStateDatabase } from '../../persistence/profile-state/database/profile-state-database'
import { occdLivenessProbeCommand, parseOCCdLiveness } from './occd-remote-launch'
import { OCCD_PID_FILENAME } from './occd-remote-host-support'
import { parseOCCdStopOutcome, stopOCCdCommand } from './occd-remote-process-control'
import {
  captureOCCdStateSnapshotCommand,
  compareOCCdStateSnapshotCommand,
  occdSnapshotIsUnchanged,
  parseOCCdSnapshotCapture,
  parseOCCdSnapshotRestore,
  restoreOCCdStateSnapshotCommand
} from '../host-state/occd-state-snapshot'
import { getRemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import { OCCD_WINDOWS_HOST_SCRIPT } from '../host-state/occd-windows-host-script'

const host = getRemoteHostPlatform('linux-x64')
let root = ''
let dataDir = ''
let snapshotDir = ''
const baseDir = (): string => join(root, '.occ-remote')
let versionDir = ''
const launchedPids = new Set<number>()
// Every case runs the Linux-host commands through /bin/sh, which Windows does not have.
const describeOnPosix = process.platform === 'win32' ? describe.skip : describe

function sh(command: string): string {
  return execFileSync('/bin/sh', ['-c', command], { encoding: 'utf8' })
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'occd-shell-'))
  dataDir = join(root, '.occ')
  snapshotDir = join(root, 'snapshots', 'pre-0.2.0+bb01-1000')
  versionDir = join(root, '.occ-remote', 'occd-0.2.0+bb01')
  mkdirSync(join(dataDir, 'profiles', 'p1'), { recursive: true })
  mkdirSync(join(dataDir, 'daemon'), { recursive: true })
  mkdirSync(versionDir, { recursive: true })
  writeFileSync(join(dataDir, 'occ-profile-index.json'), '{"v":"before"}')
  writeFileSync(join(dataDir, 'profiles', 'p1', 'occ-data.json'), '{"repos":"before"}')
  writeFileSync(join(dataDir, 'daemon', 'daemon.sock.token'), 'live-daemon-token')
})

afterEach(() => {
  for (const pid of launchedPids) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {}
  }
  launchedPids.clear()
  rmSync(root, { recursive: true, force: true })
})

it.each(process.platform === 'win32' ? ['Windows'] : ['POSIX', 'Windows'])(
  '%s recovery ignores new backups while guarding live profile state',
  (platform) => {
    const windows = platform === 'Windows'
    const script = join(baseDir(), 'host-state.cjs')
    if (windows) {
      writeFileSync(script, OCCD_WINDOWS_HOST_SCRIPT)
    }
    const run = (op: string): string =>
      execFileSync(process.execPath, [script, op, dataDir, snapshotDir], { encoding: 'utf8' })
    const awkWithoutIntervals = `awk() {
      case "$id_pattern" in *'{'*|*'}'*) return 2;; esac
      command awk "$@"
    };`
    const compare = (): boolean =>
      occdSnapshotIsUnchanged(
        windows
          ? run('snapshot-compare')
          : sh(
              `${awkWithoutIntervals} ${compareOCCdStateSnapshotCommand(host, dataDir, snapshotDir, baseDir())}`
            )
      )

    const profileDir = join(dataDir, 'profiles', 'p1')
    const primary = join(profileDir, 'profile-state.db')
    const previousBackup = join(
      profileDir,
      'profile-state.db.backup.1-12345678-abcd-4123-8123-123456789abc.db'
    )
    const newBackup = 'profile-state.db.backup.2-12345678-abcd-4123-8123-123456789abc.db'
    const nested = join(profileDir, 'nested')
    mkdirSync(nested)
    writeFileSync(primary, 'before')
    writeFileSync(previousBackup, 'old backup')
    const captured = windows
      ? run('snapshot-capture')
      : sh(captureOCCdStateSnapshotCommand(host, dataDir, snapshotDir, baseDir()))
    expect(parseOCCdSnapshotCapture(captured)).toBe('captured')

    writeFileSync(join(profileDir, newBackup), 'new backup')
    expect(compare()).toBe(true)
    rmSync(previousBackup)
    expect(compare()).toBe(false)
    writeFileSync(previousBackup, 'altered backup')
    expect(compare()).toBe(false)
    writeFileSync(previousBackup, 'old backup')
    const malformedBackup = join(profileDir, 'profile-state.db.backup.invalid.db')
    writeFileSync(malformedBackup, 'invalid backup')
    expect(compare()).toBe(false)
    rmSync(malformedBackup)
    rmSync(join(profileDir, newBackup))
    mkdirSync(join(profileDir, newBackup))
    expect(compare()).toBe(false)
    rmSync(join(profileDir, newBackup), { recursive: true })
    writeFileSync(primary, 'after')
    expect(compare()).toBe(false)
    writeFileSync(primary, 'before')
    writeFileSync(join(profileDir, 'occ-data.json'), 'changed legacy state')
    expect(compare()).toBe(false)
    writeFileSync(join(profileDir, 'occ-data.json'), '{"repos":"before"}')
    writeFileSync(join(nested, newBackup), 'real nested data')
    expect(compare()).toBe(false)
  }
)

describeOnPosix('state snapshot commands, run for real', () => {
  it('does not accept ambiguous diff paths as generated backups', () => {
    const profiles = join(dataDir, 'profiles')
    const alias = join(profiles, 'p1: extra')
    mkdirSync(alias)
    const backup = 'profile-state.db.backup.1-12345678-abcd-4123-8123-123456789abc.db'
    expect(
      parseOCCdSnapshotCapture(
        sh(captureOCCdStateSnapshotCommand(host, dataDir, snapshotDir, baseDir()))
      )
    ).toBe('captured')
    writeFileSync(join(alias, backup), 'backup')
    writeFileSync(join(profiles, 'p1', `extra: ${backup}`), 'real state')
    const compare = compareOCCdStateSnapshotCommand(host, dataDir, snapshotDir, baseDir())
    expect(sh(compare).trim()).toBe('CHANGED')
    rmSync(join(alias, backup))
    rmSync(join(profiles, 'p1', `extra: ${backup}`))
    writeFileSync(join(profiles, 'p1', backup), 'backup')
    writeFileSync(join(profiles, 'p1', `${backup}\n`), 'real state')
    expect(sh(compare).trim()).toBe('CHANGED')
  })

  it.each([
    { profiles: 1, files: 300, addBackup: true, commands: ['find', 'diff', 'awk'] },
    { profiles: 100, files: 1, addBackup: false, commands: ['find', 'diff'] }
  ])(
    'uses one profiles diff for $profiles profile(s) with $files unchanged file(s) each',
    ({ profiles, files, addBackup, commands }) => {
      rmSync(join(dataDir, 'occ-profile-index.json'))
      const backup = 'profile-state.db.backup.1-12345678-abcd-4123-8123-123456789abc.db'
      for (let profileIndex = 0; profileIndex < profiles; profileIndex++) {
        const profile = join(dataDir, 'profiles', `test-${profileIndex}`)
        mkdirSync(profile)
        writeFileSync(join(profile, backup), 'existing backup')
        for (let index = 0; index < files; index++) {
          writeFileSync(join(profile, `witness-${index}.txt`), 'retained content\n')
        }
      }
      expect(
        parseOCCdSnapshotCapture(
          sh(captureOCCdStateSnapshotCommand(host, dataDir, snapshotDir, baseDir()))
        )
      ).toBe('captured')
      if (addBackup) {
        writeFileSync(join(dataDir, 'profiles', 'p1', backup), 'new backup')
      }
      const log = join(root, 'comparison-commands')
      const compare = compareOCCdStateSnapshotCommand(host, dataDir, snapshotDir, baseDir())
      const instrument = `log=$1;
      diff() { printf 'diff\\n' >> "$log"; command diff "$@"; }
      awk() { printf 'awk\\n' >> "$log"; command awk "$@"; }
      grep() { printf 'grep\\n' >> "$log"; command grep "$@"; }
      find() { printf 'find\\n' >> "$log"; command find "$@"; }
      ${compare}`
      expect(
        execFileSync('/bin/sh', ['-c', instrument, 'compare', log], { encoding: 'utf8' }).trim()
      ).toBe('UNCHANGED')
      expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual([
        'find',
        ...commands,
        ...(addBackup ? ['find'] : [])
      ])
    }
  )

  it('requires an intact comparison snapshot before an older build can restart', () => {
    expect(
      occdSnapshotIsUnchanged(
        sh(compareOCCdStateSnapshotCommand(host, dataDir, snapshotDir, baseDir()))
      )
    ).toBe(false)
    sh(captureOCCdStateSnapshotCommand(host, dataDir, snapshotDir, baseDir()))
    writeFileSync(join(snapshotDir, 'state.tar'), 'not an archive')
    expect(
      occdSnapshotIsUnchanged(
        sh(compareOCCdStateSnapshotCommand(host, dataDir, snapshotDir, baseDir()))
      )
    ).toBe(false)
    expect(readFileSync(join(dataDir, 'profiles', 'p1', 'occ-data.json'), 'utf8')).toBe(
      '{"repos":"before"}'
    )
  })

  it('rejects symlinked profile state that a tar snapshot does not preserve', () => {
    const external = join(root, 'external-profile')
    mkdirSync(external)
    writeFileSync(join(external, 'occ-data.json'), '{"before":true}')
    const profile = join(dataDir, 'profiles', 'linked')
    symlinkSync(external, profile)

    expect(
      parseOCCdSnapshotCapture(
        sh(captureOCCdStateSnapshotCommand(host, dataDir, snapshotDir, baseDir()))
      )
    ).toBe('failed')

    mkdirSync(snapshotDir, { recursive: true })
    execFileSync('tar', ['-C', dataDir, '-cf', join(snapshotDir, 'state.tar'), 'profiles'])
    writeFileSync(join(external, 'occ-data.json'), '{"candidate":true}')
    expect(
      occdSnapshotIsUnchanged(
        sh(compareOCCdStateSnapshotCommand(host, dataDir, snapshotDir, baseDir()))
      )
    ).toBe(false)
    expect(readFileSync(join(external, 'occ-data.json'), 'utf8')).toBe('{"candidate":true}')
  })

  it('round-trips a quiescent SQLite profile database with its WAL sidecars', () => {
    const profileDirectory = join(dataDir, 'profiles', 'p1')
    const databasePath = join(profileDirectory, 'profile-state.db')
    const opened = openProfileStateDatabase(databasePath, 'p1')
    try {
      importProfileStateJson(
        opened.db,
        JSON.stringify({ settings: { theme: 'dark' }, snapshotMarker: 'before' })
      )
      // Keep the connection open so quiescent WAL/SHM files remain inside the archive boundary.
      expect(existsSync(`${databasePath}-wal`)).toBe(true)
      expect(
        parseOCCdSnapshotCapture(
          sh(captureOCCdStateSnapshotCommand(host, dataDir, snapshotDir, baseDir()))
        )
      ).toBe('captured')
    } finally {
      opened.db.close()
    }

    const changed = openProfileStateDatabase(databasePath, 'p1')
    try {
      importProfileStateJson(
        changed.db,
        JSON.stringify({ settings: { theme: 'light' }, snapshotMarker: 'after' })
      )
    } finally {
      changed.db.close()
    }
    expect(
      parseOCCdSnapshotRestore(
        sh(restoreOCCdStateSnapshotCommand(host, dataDir, snapshotDir, baseDir()))
      )
    ).toBe('restored')

    const restored = openProfileStateDatabase(databasePath, 'p1')
    try {
      expect(JSON.parse(exportProfileStateJson(restored.db))).toEqual({
        settings: { theme: 'dark' },
        snapshotMarker: 'before'
      })
    } finally {
      restored.db.close()
    }
  })

  it('leaves the live daemon runtime dir untouched through capture and restore', () => {
    sh(captureOCCdStateSnapshotCommand(host, dataDir, snapshotDir, baseDir()))
    // Daemon tokens can change during rollback; restoring them would break terminal adoption.
    writeFileSync(join(dataDir, 'daemon', 'daemon.sock.token'), 'token-after-restart')
    sh(restoreOCCdStateSnapshotCommand(host, dataDir, snapshotDir, baseDir()))
    expect(readFileSync(join(dataDir, 'daemon', 'daemon.sock.token'), 'utf8')).toBe(
      'token-after-restart'
    )
  })

  it('survives a data root whose path contains a quote and a space', () => {
    const nasty = join(root, `it's a dir`)
    mkdirSync(join(nasty, 'profiles'), { recursive: true })
    writeFileSync(join(nasty, 'occ-profile-index.json'), '{"v":"quoted"}')
    expect(
      parseOCCdSnapshotCapture(
        sh(captureOCCdStateSnapshotCommand(host, nasty, snapshotDir, baseDir()))
      )
    ).toBe('captured')
    expect(
      occdSnapshotIsUnchanged(
        sh(compareOCCdStateSnapshotCommand(host, nasty, snapshotDir, baseDir()))
      )
    ).toBe(true)
    writeFileSync(join(nasty, 'occ-profile-index.json'), '{"v":"changed"}')
    expect(
      occdSnapshotIsUnchanged(
        sh(compareOCCdStateSnapshotCommand(host, nasty, snapshotDir, baseDir()))
      )
    ).toBe(false)
    expect(
      parseOCCdSnapshotRestore(
        sh(restoreOCCdStateSnapshotCommand(host, nasty, snapshotDir, baseDir()))
      )
    ).toBe('restored')
    expect(readFileSync(join(nasty, 'occ-profile-index.json'), 'utf8')).toBe('{"v":"quoted"}')
  })
})

describeOnPosix('liveness and stop commands, run for real', () => {
  it('reports a reused PID running something other than this slot as DEAD', () => {
    const stranger = spawn('/bin/sh', ['-c', 'sleep 30'], { stdio: 'ignore' })
    try {
      writeFileSync(join(versionDir, OCCD_PID_FILENAME), String(stranger.pid))
      expect(parseOCCdLiveness(sh(occdLivenessProbeCommand(host, versionDir)))).toBe('DEAD')
    } finally {
      stranger.kill('SIGKILL')
    }
  })

  // Slim Linux images ship no ps; after a reboot the recorded PID often names a new process (#34149).
  it.runIf(process.platform === 'linux')(
    'reads argv from /proc on a host without ps, so a reused PID is DEAD and the slot is LIVE',
    () => {
      const noPs = 'ps() { return 127; };'
      const stranger = spawn('/bin/sh', ['-c', 'sleep 30'], { stdio: 'ignore' })
      const slot = spawn(
        process.execPath,
        ['-e', 'setTimeout(() => {}, 30000)', join(versionDir, 'occd.js')],
        { stdio: 'ignore' }
      )
      try {
        writeFileSync(join(versionDir, OCCD_PID_FILENAME), String(stranger.pid))
        expect(
          parseOCCdLiveness(sh(`${noPs} ${occdLivenessProbeCommand(host, versionDir)}`))
        ).toBe('DEAD')
        writeFileSync(join(versionDir, OCCD_PID_FILENAME), String(slot.pid))
        expect(
          parseOCCdLiveness(sh(`${noPs} ${occdLivenessProbeCommand(host, versionDir)}`))
        ).toBe('LIVE')
      } finally {
        stranger.kill('SIGKILL')
        slot.kill('SIGKILL')
      }
    }
  )

  // zsh and ksh print ESRCH lowercase; reading that as UNKNOWN left a dead server never restarted (#34149).
  describe('a recorded PID that no longer exists', () => {
    const exitedPid = (): string => sh('echo $$').trim()
    const killSays = (message: string): string => `kill() { echo "${message}" >&2; return 1; };`

    it.each([
      ['bash', 'bash: kill: (4242) - No such process'],
      ['zsh', 'zsh:kill:1: kill 4242 failed: no such process']
    ])('is DEAD when kill answers like %s', (_shell, message) => {
      writeFileSync(join(versionDir, OCCD_PID_FILENAME), exitedPid())
      expect(
        parseOCCdLiveness(
          sh(`${killSays(message)} ${occdLivenessProbeCommand(host, versionDir)}`)
        )
      ).toBe('DEAD')
    })

    it('stays UNKNOWN when kill is denied rather than told the PID is gone', () => {
      writeFileSync(join(versionDir, OCCD_PID_FILENAME), exitedPid())
      const denied = killSays('zsh:kill:1: kill 4242 failed: operation not permitted')
      expect(
        parseOCCdLiveness(sh(`${denied} ${occdLivenessProbeCommand(host, versionDir)}`))
      ).toBe('UNKNOWN')
    })

    it.runIf(existsSync('/bin/zsh'))('is DEAD when the login shell is zsh', () => {
      writeFileSync(join(versionDir, OCCD_PID_FILENAME), exitedPid())
      const probe = execFileSync('/bin/zsh', ['-c', occdLivenessProbeCommand(host, versionDir)], {
        encoding: 'utf8'
      })
      expect(parseOCCdLiveness(probe)).toBe('DEAD')
    })
  })

  it.each(['occd.js', 'occd-server.js'])(
    'reports LIVE and stops a running %s even without entry files',
    async (entry) => {
      const child = spawn(
        process.execPath,
        ['-e', 'setTimeout(() => {}, 30000)', join(versionDir, entry)],
        { stdio: 'ignore' }
      )
      try {
        writeFileSync(join(versionDir, OCCD_PID_FILENAME), String(child.pid))
        expect(parseOCCdLiveness(sh(occdLivenessProbeCommand(host, versionDir)))).toBe('LIVE')

        const exited = new Promise<NodeJS.Signals | null>((resolve) =>
          child.once('exit', (_code, signal) => resolve(signal))
        )
        expect(
          parseOCCdStopOutcome(
            sh(stopOCCdCommand(host, versionDir, { waitSeconds: 10, justLaunched: true }))
          )
        ).toBe('stopped')
        expect(await exited).toBe('SIGTERM')
        expect(parseOCCdLiveness(sh(occdLivenessProbeCommand(host, versionDir)))).toBe('DEAD')
      } finally {
        child.kill('SIGKILL')
      }
    }
  )

  // kill -0 alone would keep exited zombies live, blocking stop completion and GC.
})

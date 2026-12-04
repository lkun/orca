/** An isolated standalone-server profile with real slots, a real snapshot and a recording host transport. */
import type { ChildProcess } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect } from 'vitest'
import type { OCCdActivationRecord } from '../../../../../main/managed-server/activation/occd-activation-record'
import { execOCCdStateMutationOr } from '../../../../../main/managed-server/host-state/occd-state-mutation-exec'
import {
  captureOCCdStateSnapshotCommand,
  parseOCCdSnapshotCapture
} from '../../../../../main/managed-server/host-state/occd-state-snapshot'
import type { OCCdHostTransport } from '../../../../../main/managed-server/install/occd-host-transport'
import { createLocalOCCdHostTransport } from '../../../../../main/managed-server/install/occd-local-host-transport'
import { occdRemoteBaseDir } from '../../../../../main/managed-server/install/occd-remote-windows-node'
import { getRemoteHostPlatform } from '../../../../../main/ssh/remote-host/ssh-remote-platform'
import { OCCD_TARBALL_CORE_ARTIFACTS } from '../../../../../shared/remote-runtime/serve-supervisor/occd-supervised-update-handoff'
import { selectSupervisedOCCdBoot } from '../serve-occd-slot-selection'

const tempDirs: string[] = []
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

export const HOST = getRemoteHostPlatform('linux-x64')
export const NODE_SHA = 'a'.repeat(64)
export const ACTIVE = '0.1.0+bbbbbbbbbbbb'
export const PREVIOUS = '0.1.0+aaaaaaaaaaaa'
export const SNAPSHOT = 'before-0.1.0-bbbbbbbbbbbb'
export const PROFILE_MEMBER = 'occ-data.json'

/** Records every host command so a test can prove which work a boot did. */
export function recordingTransport(
  commands: string[],
  /** `after` runs the command and then loses its reply. */
  fail?: (command: string) => boolean | 'after',
  /** Holds a command back until the returned promise settles. */
  hold?: (command: string) => Promise<void> | undefined
) {
  type Exec = OCCdHostTransport['exec']
  const record =
    (run: Exec): Exec =>
    async (command, options) => {
      commands.push(command)
      await hold?.(command)
      const failure = fail?.(command)
      if (failure === true) {
        throw new Error('injected host command failure')
      }
      const output = await run(command, options)
      if (failure === 'after') {
        throw new Error('injected lost reply: the command ran')
      }
      return output
    }
  const wrap = (conn: OCCdHostTransport): OCCdHostTransport => ({
    ...conn,
    exec: record((command, options) => conn.exec(command, options)),
    ...(conn.execWithClosedStdin
      ? {
          execWithClosedStdin: record((command, options) =>
            conn.execWithClosedStdin!(command, options)
          )
        }
      : {}),
    ...(conn.withCommandFence
      ? { withCommandFence: (fence: string) => wrap(conn.withCommandFence!(fence)) }
      : {})
  })
  return wrap(createLocalOCCdHostTransport())
}

export async function installSlot(userDataPath: string, version: string): Promise<string> {
  const slotDir = join(userDataPath, '.occ-remote', `occd-${version}`)
  await mkdir(join(slotDir, 'out', 'cli'), { recursive: true })
  for (const artifact of OCCD_TARBALL_CORE_ARTIFACTS) {
    await writeFile(
      join(slotDir, artifact),
      artifact === '.runtime-node' ? `${NODE_SHA}\n` : `// ${version} ${artifact}\n`
    )
  }
  await writeFile(join(slotDir, '.install-complete'), '')
  return slotDir
}

export async function createProfile(
  options: { baseAppVersion?: string; versionFile?: string } = {}
) {
  const root = await mkdtemp(join(tmpdir(), 'occ-boot-selection-'))
  tempDirs.push(root)
  const appRoot = join(root, 'occ-server')
  const userDataPath = join(root, 'profile')
  await mkdir(join(appRoot, 'occd'), { recursive: true })
  await mkdir(join(appRoot, 'bin'), { recursive: true })
  await writeFile(
    join(appRoot, 'VERSION'),
    options.versionFile ??
      `occ ${options.baseAppVersion ?? '1.4.290'}\noccd 0.1.0+111111111111\nnode 22.14.0\ntarget linux-x64-glibc\n`
  )
  await writeFile(join(appRoot, 'bin', 'occ-ide'), '#!/bin/sh\n')
  // A whole base build: every file it needs to run, its launcher, and its own pinned Node.
  for (const artifact of OCCD_TARBALL_CORE_ARTIFACTS) {
    await mkdir(join(appRoot, 'occd', artifact, '..'), { recursive: true })
    await writeFile(
      join(appRoot, 'occd', artifact),
      artifact === '.runtime-node' ? `${NODE_SHA}\n` : '// base launcher\n'
    )
  }
  const baseRuntime = join(appRoot, 'runtimes', `node-${NODE_SHA}`, 'bin', 'node')
  await mkdir(join(baseRuntime, '..'), { recursive: true })
  await writeFile(baseRuntime, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} "$@"\n`)
  await chmod(baseRuntime, 0o755)
  const runtime = join(userDataPath, '.occ-remote', 'runtimes', `node-${NODE_SHA}`, 'bin', 'node')
  await mkdir(join(runtime, '..'), { recursive: true })
  // The owner probe runs real JavaScript through the slot's pinned runtime.
  await writeFile(runtime, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} "$@"\n`)
  await chmod(runtime, 0o755)
  await writeFile(join(userDataPath, PROFILE_MEMBER), '{"state":"before-update"}\n')
  const commands: string[] = []
  const conn = recordingTransport(commands)
  const target = { conn, host: HOST, remoteHome: userDataPath }
  const snapshotDir = join(userDataPath, '.occ-remote', 'occd-state-snapshots', SNAPSHOT)
  const captured = await execOCCdStateMutationOr(
    target,
    captureOCCdStateSnapshotCommand(
      HOST,
      userDataPath,
      snapshotDir,
      occdRemoteBaseDir(HOST, userDataPath)
    )
  )
  expect(parseOCCdSnapshotCapture(captured)).toBe('captured')
  const activeDir = await installSlot(userDataPath, ACTIVE)
  const previousDir = await installSlot(userDataPath, PREVIOUS)
  const recordPath = join(userDataPath, '.occ-remote', 'occd-active.json')
  const writeRecord = (record: Partial<OCCdActivationRecord>): Promise<void> =>
    writeFile(
      recordPath,
      JSON.stringify({
        schemaVersion: 1,
        active: ACTIVE,
        previous: PREVIOUS,
        activatedAt: '2026-11-30T00:00:00.000Z',
        snapshot: {
          dirName: SNAPSHOT,
          takenBeforeVersion: ACTIVE,
          readableByVersion: PREVIOUS,
          takenAt: '2026-11-30T00:00:00.000Z'
        },
        activeAppVersion: '1.4.300',
        previousAppVersion: '1.4.295',
        ...record
      })
    )
  await writeRecord({})
  commands.length = 0
  return {
    appRoot,
    userDataPath,
    conn,
    commands,
    runtime,
    activeDir,
    previousDir,
    snapshotDir,
    recordPath,
    writeRecord,
    select: (transport: OCCdHostTransport = conn) =>
      selectSupervisedOCCdBoot({ appRoot, userDataPath, conn: transport, host: HOST }),
    baseHashCommands: () =>
      commands.filter((command) => command.includes(join(appRoot, 'occd', 'occd.js')))
  }
}

export const CANDIDATE = '0.1.0+cccccccccccc'

/** Holds the profile like a candidate whose supervisor is gone; like one, it leaves its lock behind when stopped. */
export const STRANDED_SERVER = `
const fs = require('node:fs'); const lock = process.argv[1];
fs.writeFileSync(lock, JSON.stringify({ pid: process.pid }));
process.on('SIGTERM', () => process.exit(0));
setInterval(() => {}, 1000);
`

/** Real processes a test started; whatever is left is killed after the test. */
export const children: ChildProcess[] = []
afterEach(() => {
  for (const child of children.splice(0)) {
    child.kill('SIGKILL')
  }
})

export const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** A profile serving ACTIVE with CANDIDATE staged as a complete slot beside it. */
export async function createCandidateProfile() {
  const profile = await createProfile()
  const remote = join(profile.userDataPath, '.occ-remote')
  const candidateDir = await installSlot(profile.userDataPath, CANDIDATE)
  const paths = {
    intent: join(remote, 'occd-pending-activation.json'),
    notice: join(remote, 'occd-update-notice.json'),
    journal: join(remote, '.occd-activation-transaction', 'transaction.json'),
    fence: join(remote, '.occd-activation-transaction'),
    lock: join(profile.userDataPath, 'occd.lock')
  }
  const record = async () => JSON.parse(await readFile(profile.recordPath, 'utf8'))
  const notice = async () => JSON.parse(await readFile(paths.notice, 'utf8'))
  return { ...profile, candidateDir, paths, record, notice }
}

export type CandidateProfile = Awaited<ReturnType<typeof createCandidateProfile>>

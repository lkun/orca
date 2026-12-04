import { readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { OCCD_MANAGED_ACTIVATION_ROOT_ENV } from '../../../shared/remote-runtime/serve-supervisor/occd-managed-launch-env'
import {
  consumeOCCdStartupQualification,
  isQualifiableOCCdSlot,
  occdStartupQualificationKey,
  occdStartupQualificationUnchangedBy,
  recordOCCdStartupQualification
} from './occd-startup-qualification'
import { createQualifiableOCCdSlot } from './testing/qualifiable-occd-slot-fixture'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()))
})

/** Same length and same mtime: only the inode change time tells the files apart. */
async function rewriteInPlace(path: string): Promise<void> {
  const before = await stat(path)
  const text = await readFile(path, 'utf8')
  await writeFile(path, text.replace(/^\/\//, '/*').replace(/\n$/, '*'))
  await utimes(path, before.atime, before.mtime)
}

describe('startup qualification of a standalone slot', () => {
  it('admits only a slot directly under the serving profile, or a managed one', async () => {
    const { userDataPath, slotDir } = await createQualifiableOCCdSlot()
    const profile = { OCC_USER_DATA: userDataPath }

    expect(await isQualifiableOCCdSlot(slotDir, profile, undefined)).toBe(true)
    expect(
      await isQualifiableOCCdSlot(
        slotDir,
        { OCC_USER_DATA: join(userDataPath, 'other') },
        undefined
      )
    ).toBe(false)
    expect(
      await isQualifiableOCCdSlot(
        join(userDataPath, '.occ-remote', 'runtimes'),
        profile,
        undefined
      )
    ).toBe(false)
    expect(await isQualifiableOCCdSlot('/opt/occ-server/occd', profile, undefined)).toBe(false)

    // A data root configured through a link owns the same slots, whichever spelling the slot has.
    const alias = `${userDataPath}-alias`
    await symlink(userDataPath, alias)
    cleanups.push(() => rm(alias, { force: true }))
    const aliased = { OCC_USER_DATA: alias }
    expect(await isQualifiableOCCdSlot(slotDir, aliased, undefined)).toBe(true)
    expect(
      await isQualifiableOCCdSlot(
        join(alias, '.occ-remote', basename(slotDir)),
        profile,
        undefined
      )
    ).toBe(true)
    expect(await isQualifiableOCCdSlot('/opt/occ-server/occd', aliased, undefined)).toBe(false)
    expect(
      await isQualifiableOCCdSlot(
        '/opt/occ-server/occd',
        { [OCCD_MANAGED_ACTIVATION_ROOT_ENV]: '/x' },
        undefined
      )
    ).toBe(true)
  })

  it('vouches once for a slot the full check left untouched', async () => {
    const { slotDir, version } = await createQualifiableOCCdSlot()

    const { key } = await occdStartupQualificationUnchangedBy(
      slotDir,
      version,
      async () => 'checked'
    )
    expect(key).not.toBeNull()
    await recordOCCdStartupQualification(slotDir, key!)

    const atLaunch = await occdStartupQualificationKey(slotDir, version)
    expect(await consumeOCCdStartupQualification(slotDir, atLaunch)).toBe(true)
    expect(await consumeOCCdStartupQualification(slotDir, atLaunch)).toBe(false)
  })

  it('does not vouch when a file changed while the full check ran', async () => {
    const { slotDir, version, artifacts } = await createQualifiableOCCdSlot()

    const { key } = await occdStartupQualificationUnchangedBy(slotDir, version, () =>
      rewriteInPlace(join(slotDir, artifacts[0]))
    )

    expect(key).toBeNull()
  })

  it.each(['artifact', 'runtime', 'environment'] as const)(
    'requires the full check again after the %s changes',
    async (changed) => {
      const { slotDir, version, artifacts, userDataPath } = await createQualifiableOCCdSlot()
      const runtime = join(userDataPath, 'node')
      await writeFile(runtime, '// runtime 1\n')
      const env = { TMPDIR: '/tmp/one' }
      await recordOCCdStartupQualification(
        slotDir,
        await occdStartupQualificationKey(slotDir, version, env, runtime)
      )

      if (changed === 'artifact') {
        await rewriteInPlace(join(slotDir, artifacts.at(-1)!))
      } else if (changed === 'runtime') {
        await rewriteInPlace(runtime)
      }
      const atLaunch = await occdStartupQualificationKey(
        slotDir,
        version,
        changed === 'environment' ? { TMPDIR: '/tmp/two' } : env,
        runtime
      )

      expect(await consumeOCCdStartupQualification(slotDir, atLaunch)).toBe(false)
    }
  )
})

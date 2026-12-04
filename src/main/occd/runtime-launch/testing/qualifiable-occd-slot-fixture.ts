/** A complete installed slot under a profile, with every file the artifact identity covers and a pinned runtime that is this test's own Node. */
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach } from 'vitest'
import { nodeRuntimeAsset } from '../../../../shared/node-runtime/node-runtime-pin'
import {
  OCCD_MOBILE_WEB_MANIFEST,
  occdNodeRuntimeRelativePath
} from '../../../../shared/remote-runtime/occd-distribution/occd-artifacts'
import {
  listOCCdArtifactFilenames,
  readOCCdArtifactIdentity
} from '../../artifact-slots/occd-artifact-identity'

const TARGET = 'linux-x64-glibc'
const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

export async function createQualifiableOCCdSlot(): Promise<{
  userDataPath: string
  slotDir: string
  version: string
  artifacts: string[]
}> {
  const userDataPath = await realpath(await mkdtemp(join(tmpdir(), 'occd-qualify-')))
  roots.push(userDataPath)
  const slotDir = join(userDataPath, '.occ-remote', 'occd-0.1.0+aaaaaaaaaaaa')
  const digest = nodeRuntimeAsset(TARGET)!.executableSha256
  const write = async (filename: string, contents: string): Promise<void> => {
    await mkdir(dirname(join(slotDir, filename)), { recursive: true })
    await writeFile(join(slotDir, filename), contents)
  }
  await write('.server-target', `${TARGET}\n`)
  await write('.runtime-node', `${digest}\n`)
  await write(OCCD_MOBILE_WEB_MANIFEST, JSON.stringify({ assets: [{ path: 'index.html' }] }))
  const artifacts = await listOCCdArtifactFilenames(slotDir)
  for (const filename of artifacts) {
    if (!existsSync(join(slotDir, filename))) {
      await write(filename, `// ${filename}\n`)
    }
  }
  const version = await readOCCdArtifactIdentity(slotDir)
  await write('.version', version)
  const runtime = join(slotDir, ...occdNodeRuntimeRelativePath(TARGET, digest))
  await mkdir(dirname(runtime), { recursive: true })
  await symlink(process.execPath, runtime)
  return { userDataPath, slotDir, version, artifacts }
}

import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { access, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import {
  OCCD_MOBILE_WEB_MANIFEST,
  OCCD_SERVER_TARGET_FILENAME,
  OCCD_VERSION,
  occdArtifactFilenames,
  occdMobileWebAssetFilenames
} from '../../../shared/remote-runtime/occd-distribution/occd-artifacts'
import { occdStandaloneArtifactFilenames } from '../../../shared/remote-runtime/occd-distribution/occd-standalone-artifacts'
import { occdStandaloneExecutable } from '../../../shared/remote-runtime/occd-distribution/occd-standalone-executable'
import {
  COMPAT_SERVER_TARGETS,
  SERVER_TARGETS
} from '../../../shared/node-runtime/node-runtime-pin'
import { occdAgentBrowserNativeName } from '../../../shared/remote-runtime/occd-distribution/occd-agent-browser-name'

/** Hash installed bytes in the build's order; a version marker is not proof of delivery. */
export async function readOCCdArtifactIdentity(directory: string): Promise<string> {
  const hash = createHash('sha256')
  for (const filename of await listOCCdArtifactFilenames(directory)) {
    for await (const chunk of createReadStream(join(directory, filename))) {
      hash.update(chunk)
    }
  }
  return `${OCCD_VERSION}+${hash.digest('hex').slice(0, 12)}`
}

/** The installed files the artifact identity covers, in the build's order. */
export async function listOCCdArtifactFilenames(directory: string): Promise<string[]> {
  const pathExists = (filename: string): Promise<boolean> =>
    access(join(directory, filename)).then(
      () => true,
      () => false
    )
  const standaloneBin = occdStandaloneExecutable(process.platform)
  if (await pathExists(standaloneBin)) {
    if (
      (await pathExists(OCCD_SERVER_TARGET_FILENAME)) &&
      (await pathExists(OCCD_MOBILE_WEB_MANIFEST))
    ) {
      const target = z
        .enum([...SERVER_TARGETS, ...COMPAT_SERVER_TARGETS])
        .parse((await readFile(join(directory, OCCD_SERVER_TARGET_FILENAME), 'utf8')).trim())
      const platform = target.startsWith('win32-')
        ? 'win32'
        : target.startsWith('darwin-')
          ? 'darwin'
          : 'linux'
      const browser = occdAgentBrowserNativeName(
        platform,
        target.split('-')[1] ?? '',
        target.endsWith('-musl') ? 'musl' : 'glibc'
      )
      const filenames = occdStandaloneArtifactFilenames(
        target,
        occdMobileWebAssetFilenames(
          await readFile(join(directory, OCCD_MOBILE_WEB_MANIFEST), 'utf8')
        )
      )
      if (await pathExists(browser)) {
        filenames.push(browser)
      }
      return filenames
    }
    const exeSuffix = process.platform === 'win32' ? '.exe' : ''
    const candidates = [
      standaloneBin,
      `bin/occ-terminal-host${exeSuffix}`,
      `bin/occ-sidecar${exeSuffix}`
    ]
    const present = await Promise.all(candidates.map(pathExists))
    return candidates.filter((_, index) => present[index])
  }
  const target = z
    .enum([...SERVER_TARGETS, ...COMPAT_SERVER_TARGETS])
    .parse((await readFile(join(directory, OCCD_SERVER_TARGET_FILENAME), 'utf8')).trim())
  const platform = target.startsWith('win32-')
    ? 'win32'
    : target.startsWith('darwin-')
      ? 'darwin'
      : 'linux'
  const browser = occdAgentBrowserNativeName(
    platform,
    target.split('-')[1] ?? '',
    target.endsWith('-musl') ? 'musl' : 'glibc'
  )
  const filenames = occdArtifactFilenames(
    target,
    occdMobileWebAssetFilenames(await readFile(join(directory, OCCD_MOBILE_WEB_MANIFEST), 'utf8'))
  )
  if (existsSync(join(directory, browser))) {
    filenames.push(browser)
  }
  return filenames
}

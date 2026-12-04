import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  OCCD_VERSION,
  occdArtifactFilenames
} from '../../../../src/shared/remote-runtime/occd-distribution/occd-artifacts.ts'
import { occdStandaloneArtifactFilenames } from '../../../../src/shared/remote-runtime/occd-distribution/occd-standalone-artifacts.ts'
import { readOCCdMobileWebAssetFilenames } from './occd-mobile-web-bundle.mjs'

/** The runtime enters through `.runtime-node`'s executableSha256 string, never its bytes (design D2). */
export function computeOCCdFullVersion(
  artifactDir,
  { target, agentBrowserFilename, standalone = false }
) {
  const hash = createHash('sha256')
  const filenames = standalone
    ? occdStandaloneArtifactFilenames(target, readOCCdMobileWebAssetFilenames(artifactDir))
    : occdArtifactFilenames(target, readOCCdMobileWebAssetFilenames(artifactDir))
  for (const filename of filenames) {
    const artifactPath = join(artifactDir, filename)
    if (!existsSync(artifactPath)) {
      const manifestFile = standalone
        ? 'src/shared/remote-runtime/occd-distribution/occd-standalone-artifacts.ts'
        : 'src/shared/remote-runtime/occd-distribution/occd-artifacts.ts'
      throw new Error(
        `occd declares ${filename} in ${standalone ? 'STANDALONE_COMMON_FILES' : 'OCCD_ARTIFACTS'} ` +
          `but never emitted it. Add the build step, or drop it from ${manifestFile}.`
      )
    }
    hash.update(readFileSync(artifactPath))
  }
  if (agentBrowserFilename && existsSync(join(artifactDir, agentBrowserFilename))) {
    hash.update(readFileSync(join(artifactDir, agentBrowserFilename)))
  }
  return `${OCCD_VERSION}+${hash.digest('hex').slice(0, 12)}`
}

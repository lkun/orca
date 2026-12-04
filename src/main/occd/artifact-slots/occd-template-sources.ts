import { dirname, join } from 'node:path'
import {
  OCCD_TEMPLATE_TARGETS_DIR,
  isOCCdExecutableArtifact,
  occdArtifactFilenames,
  occdTemplateCommonFilenames,
  occdTemplatePackagedRipgrep,
  occdTemplateTargetFilenames
} from '../../../shared/remote-runtime/occd-distribution/occd-artifacts'
import {
  occdStandaloneArtifactFilenames,
  occdStandaloneTemplateCommonFilenames,
  occdStandaloneTemplateTargetFilenames
} from '../../../shared/remote-runtime/occd-distribution/occd-standalone-artifacts'
import type { NodeRuntimeTarget } from '../../../shared/node-runtime/node-runtime-pin'
import type { ArtifactSource, ExpectedSha256 } from './occd-artifact-source-verification'
import {
  isStandaloneBunTemplateManifest,
  type OCCdTemplateManifest
} from './occd-template-manifest'
import { OCCdHostUnsupportedError } from '../diagnostics/occd-host-unavailable'

export function resolveTemplateArtifactSources(
  templateDir: string,
  target: NodeRuntimeTarget,
  manifest: OCCdTemplateManifest,
  mobileWebAssets: readonly string[]
): ArtifactSource[] {
  const targetDir = join(templateDir, OCCD_TEMPLATE_TARGETS_DIR, target)
  const targetManifest = manifest.targets[target]
  if (!targetManifest) {
    if (isStandaloneBunTemplateManifest(manifest) && target === 'linux-x64-glibc217') {
      throw new OCCdHostUnsupportedError(
        'This host has Linux glibc below 2.28, which the standalone OCC server does not support (minimum glibc 2.28 required).'
      )
    }
    throw new OCCdHostUnsupportedError(`Packaged occd template does not support ${target}`)
  }
  const packagedRipgrep = occdTemplatePackagedRipgrep(
    manifest.schemaVersion,
    target,
    targetManifest.packagedRipgrep
  )
  const standalone = isStandaloneBunTemplateManifest(manifest)
  const shared = manifest.packagedCommonPaths
  const targetFiles = new Set(
    standalone
      ? occdStandaloneTemplateTargetFilenames(target)
      : occdTemplateTargetFilenames(target)
  )
  const allFilenames = standalone
    ? occdStandaloneArtifactFilenames(target, mobileWebAssets)
    : occdArtifactFilenames(target, mobileWebAssets)
  const required = allFilenames.map((filename) => {
    const rel = shared && Object.hasOwn(shared, filename) ? shared[filename] : undefined
    const root =
      rel || filename === packagedRipgrep
        ? dirname(templateDir)
        : targetFiles.has(filename)
          ? targetDir
          : templateDir
    return {
      filename,
      path: join(root, ...(rel ?? filename).split('/')),
      executable: isOCCdExecutableArtifact(filename)
    }
  })
  if (!targetManifest.browserName) {
    return required
  }
  return [
    ...required,
    {
      filename: targetManifest.browserName,
      path: join(
        targetManifest.packagedBrowser ? dirname(templateDir) : targetDir,
        targetManifest.browserName
      ),
      executable: true
    }
  ]
}

export function resolveExpectedTemplateSha256(
  target: NodeRuntimeTarget,
  manifest: OCCdTemplateManifest,
  mobileWebAssets: readonly string[]
): Map<string, ExpectedSha256> {
  const targetManifest = manifest.targets[target]
  if (!targetManifest) {
    if (isStandaloneBunTemplateManifest(manifest) && target === 'linux-x64-glibc217') {
      throw new OCCdHostUnsupportedError(
        'This host has Linux glibc below 2.28, which the standalone OCC server does not support (minimum glibc 2.28 required).'
      )
    }
    throw new OCCdHostUnsupportedError(`Packaged occd template does not support ${target}`)
  }
  const standalone = isStandaloneBunTemplateManifest(manifest)
  const expected = new Map<string, ExpectedSha256>()
  const commonFiles = standalone
    ? occdStandaloneTemplateCommonFilenames(mobileWebAssets)
    : occdTemplateCommonFilenames(mobileWebAssets)
  for (const filename of commonFiles) {
    const sha256 = manifest.commonSha256[filename]
    if (!sha256) {
      throw new Error(`Packaged occd template manifest omits ${filename}`)
    }
    expected.set(filename, { sha256, label: `occd template ${filename}` })
  }
  const targetFiles = standalone
    ? occdStandaloneTemplateTargetFilenames(target)
    : occdTemplateTargetFilenames(target)
  for (const filename of targetFiles) {
    const sha256 = targetManifest.files[filename]
    if (!sha256) {
      throw new Error(`Packaged occd template manifest omits ${target} ${filename}`)
    }
    expected.set(filename, { sha256, label: `${target} ${filename}` })
  }
  if (targetManifest.browserName && targetManifest.browserSha256) {
    if (expected.has(targetManifest.browserName)) {
      throw new Error(`Packaged occd template ${target} browser name collides with a slot file`)
    }
    expected.set(targetManifest.browserName, {
      sha256: targetManifest.browserSha256,
      label: `${target} browser`
    })
  }
  return expected
}

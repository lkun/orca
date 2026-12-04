const { createHash } = require('node:crypto')
const { existsSync, lstatSync, readFileSync, readdirSync } = require('node:fs')
const { basename, join, relative, sep } = require('node:path')
const {
  OCCD_MOBILE_WEB_MANIFEST,
  OCCD_NODE_RUNTIME_MARKER_FILENAME,
  OCCD_SERVER_TARGET_FILENAME,
  OCCD_TEMPLATE_MANIFEST_FILENAME,
  OCCD_TEMPLATE_TARGETS_DIR,
  isSafeOCCdPackagedCommonPath,
  occdMobileWebAssetFilenames,
  occdTemplateCommonFilenames,
  occdTemplatePackagedRipgrep,
  occdTemplateTargetFilenames
} = require('../../../../src/shared/remote-runtime/occd-distribution/occd-artifacts.ts')
const { verifyNativeBinaryFormat } = require('../../native-build/native-binary-format.mjs')
const {
  isOCCdNativeBinaryArtifact,
  occdStandaloneTemplateCommonFilenames,
  occdStandaloneTemplateTargetFilenames
} = require('../../../../src/shared/remote-runtime/occd-distribution/occd-standalone-artifacts.ts')
const {
  COMPAT_SERVER_TARGETS,
  OCCD_TEMPLATE_TARGETS,
  pinnedNodeRuntimeAsset
} = require('../../../../src/shared/node-runtime/node-runtime-pin.ts')

const SHA256_PATTERN = /^[a-f0-9]{64}$/
const BROWSER_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const TEMPLATE_SCHEMA_VERSION = 3

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function readManifest(templateDir) {
  const path = join(templateDir, OCCD_TEMPLATE_MANIFEST_FILENAME)
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new Error(
      `[verify-packaged-occd-template] invalid manifest at ${path}: ${error instanceof Error ? error.message : String(error)}`
    )
  }
}

function requireRecord(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`[verify-packaged-occd-template] ${label} must be an object`)
  }
  return value
}

function requireSha256(value, label) {
  if (typeof value !== 'string' || !SHA256_PATTERN.test(value)) {
    throw new Error(`[verify-packaged-occd-template] ${label} must be a SHA-256 digest`)
  }
  return value
}

function requireRegularFile(path, label) {
  let metadata
  try {
    metadata = lstatSync(path)
  } catch {
    throw new Error(`[verify-packaged-occd-template] missing ${label} at ${path}`)
  }
  if (!metadata.isFile() || metadata.isSymbolicLink()) {
    throw new Error(`[verify-packaged-occd-template] ${label} is not a regular file at ${path}`)
  }
}

function verifyFile(path, expected, label) {
  requireRegularFile(path, label)
  const actual = sha256(path)
  if (actual !== expected) {
    throw new Error(
      `[verify-packaged-occd-template] ${label} checksum mismatch: expected ${expected}, got ${actual}`
    )
  }
}

function requireExactNames(actual, expected, label) {
  const actualNames = [...actual].sort()
  const expectedNames = [...expected].sort()
  if (
    actualNames.length !== expectedNames.length ||
    actualNames.some((name, index) => name !== expectedNames[index])
  ) {
    throw new Error(
      `[verify-packaged-occd-template] ${label} mismatch: expected=${expectedNames.join(',')} actual=${actualNames.join(',')}`
    )
  }
}

function listFiles(root) {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join('/'))
}

function requireContent(path, expected, label) {
  if (readFileSync(path, 'utf8').trim() !== expected) {
    throw new Error(`[verify-packaged-occd-template] ${label} disagrees`)
  }
}

function verifyTarget(resourcesDir, templateDir, target, value, schemaVersion, standalone) {
  const targetManifest = requireRecord(value, `${target} manifest`)
  const files = requireRecord(targetManifest.files, `${target} files`)
  const packagedRipgrep = occdTemplatePackagedRipgrep(
    schemaVersion,
    target,
    targetManifest.packagedRipgrep
  )
  const expectedFiles = standalone
    ? occdStandaloneTemplateTargetFilenames(target)
    : occdTemplateTargetFilenames(target)
  requireExactNames(Object.keys(files), expectedFiles, `${target} manifest inventory`)
  const hasBrowserName = Object.hasOwn(targetManifest, 'browserName')
  const hasBrowserSha256 = Object.hasOwn(targetManifest, 'browserSha256')
  if (hasBrowserName !== hasBrowserSha256) {
    throw new Error(
      `[verify-packaged-occd-template] ${target} browserName and browserSha256 must both be present`
    )
  }
  const packagedBrowser = Object.hasOwn(targetManifest, 'packagedBrowser')
  if (packagedBrowser && (targetManifest.packagedBrowser !== true || !hasBrowserName)) {
    throw new Error(`[verify-packaged-occd-template] ${target} packagedBrowser is invalid`)
  }
  const targetDir = join(templateDir, OCCD_TEMPLATE_TARGETS_DIR, target)
  const [targetPlatform, targetArch, targetLibc] = target.split('-')
  const formatOptions =
    targetLibc && targetLibc !== 'glibc217'
      ? { libc: targetLibc }
      : targetLibc === 'glibc217'
        ? { libc: 'glibc' }
        : {}
  for (const filename of expectedFiles) {
    const filePath = join(
      filename === packagedRipgrep ? resourcesDir : targetDir,
      ...filename.split('/')
    )
    verifyFile(
      filePath,
      requireSha256(files[filename], `${target} ${filename} checksum`),
      `${target} ${filename}`
    )
    if (standalone && isOCCdNativeBinaryArtifact(filename)) {
      verifyNativeBinaryFormat(filePath, targetPlatform, targetArch, formatOptions)
    }
  }
  requireContent(join(targetDir, OCCD_SERVER_TARGET_FILENAME), target, `${target} server target`)
  if (!standalone) {
    requireContent(
      join(targetDir, OCCD_NODE_RUNTIME_MARKER_FILENAME),
      pinnedNodeRuntimeAsset(target).executableSha256,
      `${target} runtime reference`
    )
  }

  const inventory = expectedFiles.filter((filename) => filename !== packagedRipgrep)
  if (hasBrowserName) {
    const browserName = targetManifest.browserName
    if (
      typeof browserName !== 'string' ||
      !BROWSER_NAME_PATTERN.test(browserName) ||
      basename(browserName) !== browserName
    ) {
      throw new Error(`[verify-packaged-occd-template] ${target} browserName is invalid`)
    }
    verifyFile(
      join(packagedBrowser ? resourcesDir : targetDir, browserName),
      requireSha256(targetManifest.browserSha256, `${target} browserSha256`),
      `${target} browser`
    )
    if (!packagedBrowser) {
      inventory.push(browserName)
    }
  }
  requireExactNames(listFiles(targetDir), inventory, `${target} file inventory`)
}

/** `targets` narrows the inventory for a CI-only partial template; packaging checks them all. */
function verifyPackagedOCCdTemplate(resourcesDir, targets = OCCD_TEMPLATE_TARGETS) {
  const templateDir = join(resourcesDir, 'occd-template')
  const manifest = requireRecord(readManifest(templateDir), 'manifest')
  if (![TEMPLATE_SCHEMA_VERSION, 4, 5, 6].includes(manifest.schemaVersion)) {
    throw new Error(
      `[verify-packaged-occd-template] manifest schemaVersion must be ${TEMPLATE_SCHEMA_VERSION}, 4, 5, or 6`
    )
  }
  const standalone = manifest.schemaVersion === 6 && manifest.runtime === 'standalone-bun'
  if (manifest.schemaVersion === 6) {
    if (manifest.runtime !== 'standalone-bun') {
      throw new Error(
        '[verify-packaged-occd-template] schemaVersion 6 requires runtime "standalone-bun"'
      )
    }
  } else if (manifest.runtime !== undefined && manifest.runtime !== 'node') {
    throw new Error(
      `[verify-packaged-occd-template] schemaVersion ${String(manifest.schemaVersion)} does not support runtime ${String(manifest.runtime)}`
    )
  }
  const hasPackagedCommon = Object.hasOwn(manifest, 'packagedCommonPaths')
  if (hasPackagedCommon && manifest.schemaVersion !== 5 && manifest.schemaVersion !== 6) {
    throw new Error(
      '[verify-packaged-occd-template] packagedCommonPaths requires schemaVersion 5 or 6'
    )
  }
  const packagedCommonPaths = hasPackagedCommon
    ? requireRecord(manifest.packagedCommonPaths, 'packagedCommonPaths')
    : {}
  const commonSha256 = requireRecord(manifest.commonSha256, 'commonSha256')
  const resolveCommonPath = (filename) => {
    const sharedRel = Object.hasOwn(packagedCommonPaths, filename)
      ? packagedCommonPaths[filename]
      : undefined
    if (sharedRel !== undefined) {
      if (!isSafeOCCdPackagedCommonPath(sharedRel)) {
        throw new Error(
          `[verify-packaged-occd-template] invalid packagedCommonPaths target for ${filename}: ${String(sharedRel)}`
        )
      }
      if (existsSync(join(templateDir, ...filename.split('/')))) {
        throw new Error(
          `[verify-packaged-occd-template] duplicate common file still on disk: ${filename}`
        )
      }
      return join(resourcesDir, ...sharedRel.split('/'))
    }
    return join(templateDir, ...filename.split('/'))
  }
  const pageManifest = resolveCommonPath(OCCD_MOBILE_WEB_MANIFEST)
  verifyFile(
    pageManifest,
    requireSha256(commonSha256[OCCD_MOBILE_WEB_MANIFEST], `${OCCD_MOBILE_WEB_MANIFEST} checksum`),
    OCCD_MOBILE_WEB_MANIFEST
  )
  const mobileWebAssets = occdMobileWebAssetFilenames(readFileSync(pageManifest, 'utf8'))
  const commonFilenames = standalone
    ? occdStandaloneTemplateCommonFilenames(mobileWebAssets)
    : occdTemplateCommonFilenames(mobileWebAssets)
  requireExactNames(Object.keys(commonSha256), commonFilenames, 'common manifest inventory')
  const commonSet = new Set(commonFilenames)
  for (const filename of Object.keys(packagedCommonPaths)) {
    if (!commonSet.has(filename)) {
      throw new Error(
        `[verify-packaged-occd-template] packagedCommonPaths references unknown common file: ${filename}`
      )
    }
  }
  for (const filename of commonFilenames) {
    verifyFile(
      resolveCommonPath(filename),
      requireSha256(commonSha256[filename], `${filename} checksum`),
      filename
    )
  }

  const manifestTargets = requireRecord(manifest.targets, 'targets')
  // Compat targets (design D6 rung B) are optional: a build without the compat slot omits them.
  const compatTargets = COMPAT_SERVER_TARGETS.filter((target) =>
    Object.hasOwn(manifestTargets, target)
  )
  const expectedTargets = [...targets, ...compatTargets]
  requireExactNames(Object.keys(manifestTargets), expectedTargets, 'target manifest inventory')
  requireExactNames(
    readdirSync(join(templateDir, OCCD_TEMPLATE_TARGETS_DIR)),
    expectedTargets,
    'target directory inventory'
  )
  for (const target of expectedTargets) {
    verifyTarget(
      resourcesDir,
      templateDir,
      target,
      manifestTargets[target],
      manifest.schemaVersion,
      standalone
    )
  }
  console.log(
    `[verify-packaged-occd-template] OK — verified ${expectedTargets.length} ${standalone ? 'standalone Bun' : 'Node'} targets`
  )
}

module.exports = { TEMPLATE_SCHEMA_VERSION, verifyPackagedOCCdTemplate }

import { mkdir, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  compareAppVersions,
  isValidAppVersion
} from '../../../shared/app-lifecycle/identity/app-version'
import {
  OCCD_NODE_RUNTIME_DIR_PREFIX,
  OCCD_NODE_RUNTIME_MARKER_FILENAME,
  OCCD_NODE_RUNTIME_POSIX_EXECUTABLE,
  OCCD_RUNTIMES_DIRNAME,
  OCCD_VERSION_FILENAME
} from '../../../shared/remote-runtime/occd-distribution/occd-artifacts'
import {
  OCCD_REMOTE_DIRNAME,
  parseOCCdServerTarballManifest
} from '../../../shared/remote-runtime/serve-supervisor/occd-supervised-update-handoff'
import {
  fetchWithVerifiedRedirects,
  occdLinuxServerAssetName,
  resolveOCCdReleaseBaseUrl,
  type OCCdReleaseTarget
} from './occd-release-source'
import { streamAndHashDownload } from './occd-release-stream'
import { extractVerifiedOCCdTar } from './occd-release-tar'

const OCCD_STAGING_DIR_PREFIX = '.staging-'
const MAX_VERSION_FILE_BYTES = 4 * 1024
const SHA256_PATTERN = /^[a-f0-9]{64}$/
const FULL_VERSION_PATTERN = /^\d+\.\d+\.\d+\+[a-f0-9]{12}$/

export type ExtractedOCCdRelease = {
  stagingDir: string
  topDir: string
  occdDir: string
  appVersion: string
  fullVersion: string
  nodeVersion: string
  nodeSha256: string
  bundledNodeExecutablePath: string
}

// Run under the profile's updater owner, before it hands out any scratch paths.
export async function cleanupStaleOCCdStagingDirs(
  userDataPath: string,
  signal?: AbortSignal
): Promise<void> {
  signal?.throwIfAborted()
  const remoteRoot = join(userDataPath, OCCD_REMOTE_DIRNAME)
  const entries = await readdir(remoteRoot, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    signal?.throwIfAborted()
    if (entry.isDirectory() && entry.name.startsWith(OCCD_STAGING_DIR_PREFIX)) {
      await rm(join(remoteRoot, entry.name), { recursive: true, force: true }).catch(
        () => undefined
      )
    }
  }
  signal?.throwIfAborted()
}

async function readReleaseMarker(path: string, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted()
  const info = await stat(path)
  if (!info.isFile() || info.size > MAX_VERSION_FILE_BYTES) {
    throw new Error(`Release archive contains an invalid marker at ${path}.`)
  }
  return readFile(path, { encoding: 'utf8', signal })
}

export async function downloadAndExtractOCCdRelease(options: {
  userDataPath: string
  release: OCCdReleaseTarget
  baseUrlOverride?: string
  onProgress?: (percent: number) => void
  signal?: AbortSignal
  inactivityTimeoutMs?: number
  fetcher?: typeof fetch
}): Promise<ExtractedOCCdRelease> {
  const { fixtureOrigin } = resolveOCCdReleaseBaseUrl(options.baseUrlOverride)
  const { release, signal } = options
  signal?.throwIfAborted()
  const remoteRoot = join(options.userDataPath, OCCD_REMOTE_DIRNAME)
  await mkdir(remoteRoot, { recursive: true, mode: 0o700 })
  const stagingDir = await mkdtemp(join(remoteRoot, OCCD_STAGING_DIR_PREFIX))
  const archivePath = join(stagingDir, 'release.tar.gz')
  const extractDir = join(stagingDir, 'extracted')

  const downloadController = new AbortController()
  const combinedSignal = signal
    ? AbortSignal.any([signal, downloadController.signal])
    : downloadController.signal
  try {
    const { response } = await fetchWithVerifiedRedirects(release.tarballUrl, {
      fixtureOrigin,
      signal: combinedSignal,
      headersTimeoutOnly: true,
      fetcher: options.fetcher
    })
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      throw new Error(`Failed to download ${release.assetName} (HTTP ${response.status}).`)
    }
    const actualSha256 = await streamAndHashDownload(response, archivePath, {
      onProgress: options.onProgress,
      inactivityTimeoutMs: options.inactivityTimeoutMs,
      downloadController,
      signal
    })
    if (actualSha256 !== release.expectedSha256.toLowerCase()) {
      throw new Error(
        `SHA-256 mismatch for ${release.assetName}: expected ${release.expectedSha256}, got ${actualSha256}.`
      )
    }

    signal?.throwIfAborted()
    await mkdir(extractDir, { mode: 0o700 })
    await extractVerifiedOCCdTar(archivePath, join(stagingDir, 'release.tar'), extractDir, signal)

    const entries = await readdir(extractDir, { withFileTypes: true })
    if (entries.length !== 1 || !entries[0].isDirectory()) {
      throw new Error(`Expected one top-level directory in ${release.assetName}.`)
    }
    const topDir = join(extractDir, entries[0].name)
    const versionInfo = parseOCCdServerTarballManifest(
      await readReleaseMarker(join(topDir, 'VERSION'), signal)
    )
    if (
      !versionInfo ||
      !isValidAppVersion(versionInfo.appVersion) ||
      !FULL_VERSION_PATTERN.test(versionInfo.occdVersion)
    ) {
      throw new Error(`Release archive ${release.assetName} has an invalid VERSION file.`)
    }
    if (versionInfo.runtime === 'standalone-bun') {
      throw new Error('Standalone Bun release archives require a manual update.')
    }
    if (
      !isValidAppVersion(release.version) ||
      compareAppVersions(versionInfo.appVersion, release.version) !== 0
    ) {
      throw new Error(
        `Downloaded archive version (${versionInfo.appVersion}) does not match requested release (${release.version}).`
      )
    }
    const arch = release.assetName === occdLinuxServerAssetName('arm64') ? 'arm64' : 'x64'
    if (
      release.assetName !== occdLinuxServerAssetName(arch) ||
      versionInfo.target !== `linux-${arch}-glibc` ||
      !/^\d+\.\d+\.\d+$/u.test(versionInfo.nodeVersion)
    ) {
      throw new Error(
        `Release archive ${release.assetName} has incompatible target or Node metadata.`
      )
    }
    const occdDir = join(topDir, 'occd')
    const fullVersion = (
      await readReleaseMarker(join(occdDir, OCCD_VERSION_FILENAME), signal)
    ).trim()
    if (fullVersion !== versionInfo.occdVersion) {
      throw new Error(
        `Release archive occd/.version (${fullVersion}) does not match VERSION (${versionInfo.occdVersion}).`
      )
    }
    const nodeSha256 = (
      await readReleaseMarker(join(occdDir, OCCD_NODE_RUNTIME_MARKER_FILENAME), signal)
    ).trim()
    if (!SHA256_PATTERN.test(nodeSha256)) {
      throw new Error('Release archive has an invalid occd/.runtime-node digest.')
    }
    const bundledNodeExecutablePath = join(
      topDir,
      OCCD_RUNTIMES_DIRNAME,
      `${OCCD_NODE_RUNTIME_DIR_PREFIX}${nodeSha256}`,
      ...OCCD_NODE_RUNTIME_POSIX_EXECUTABLE.split('/')
    )
    const bundledNode = await stat(bundledNodeExecutablePath)
    if (!bundledNode.isFile() || !(bundledNode.mode & 0o111)) {
      throw new Error('Release archive has no executable bundled Node runtime.')
    }
    signal?.throwIfAborted()
    return {
      stagingDir,
      topDir,
      occdDir,
      appVersion: versionInfo.appVersion,
      fullVersion,
      nodeVersion: versionInfo.nodeVersion,
      nodeSha256,
      bundledNodeExecutablePath
    }
  } catch (error) {
    await rm(stagingDir, { recursive: true, force: true }).catch((cleanupError: unknown) => {
      throw new AggregateError([error, cleanupError], 'Release staging and scratch cleanup failed.')
    })
    signal?.throwIfAborted()
    throw error
  }
}

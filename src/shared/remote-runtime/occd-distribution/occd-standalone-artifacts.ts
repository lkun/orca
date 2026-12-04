/** Standalone Bun slot manifest helpers (zero Node.js, node-pty, or @parcel/watcher).
 * Keep erasable-only TypeScript with zero relative imports so Node build scripts can load via type stripping. */

/** Native executable binaries across POSIX and Windows (`.exe`) for format/arch verification. */
export function isOCCdNativeBinaryArtifact(filename: string): boolean {
  return /(?:^|\/)(?:(?:occd|rg|spawn-helper|occ-provider-exec|journal-file-lock|occ-terminal-host|occ-sidecar)|(?:occd|rg|occ|occ-terminal-host|occ-sidecar|journal-file-lock)\.exe)$/.test(
    filename
  )
}

const STANDALONE_COMMON_FILES: readonly string[] = [
  'out/cli/index.js',
  'out/package.json',
  'parcel-watcher-process-entry.js',
  'daemon-entry.js',
  'runtime-environment-store-worker-entry.js',
  'profile-state-writer-worker-entry.js',
  'profile-state-backup-worker-entry.js',
  'command-path-directory-worker-entry.js',
  'foreign-sqlite-reader-entry.js',
  'journal-sql-worker-entry.js',
  'journal-sql-reader-entry.js',
  'agent-identity-worker-entry.js',
  'bots-db-worker-entry.js',
  'codex-project-trust-worker-entry.js',
  'codex-history-disk-usage-worker-entry.js',
  'codex-account-copies-worker-entry.js',
  'codex-rollout-history-references-worker-entry.js',
  'orchestration-reader-entry.js',
  'port-scan-command-worker-entry.js',
  'session-scanner-service-entry.js',
  'session-search-worker-entry.js',
  'worker-thread-child-process-entry.js',
  'claude-profile-setup-worker-entry.js',
  'claude-conversation-fork-worker-entry.js',
  'usage-scan-worker-entry.js',
  'stt-worker.js',
  'google-pdf-text-worker-entry.js',
  'computer-sidecar.js',
  'computer-use-linux/runtime.py',
  'computer-use-windows/runtime.ps1',
  'node_modules/emojibase-data/en/shortcodes/emojibase.json',
  'node_modules/@linear/sdk/index.js',
  'ripgrep/licenses/JEMALLOC-COPYING',
  'ripgrep/licenses/LICENSE-MIT',
  'ripgrep/licenses/LLVM-LIBUNWIND-LICENSE.TXT',
  'ripgrep/licenses/MUSL-COPYRIGHT',
  'ripgrep/licenses/PCRE2-LICENCE.md',
  'ripgrep/licenses/README.md',
  'ripgrep/licenses/RUST-CRATE-NOTICES.txt',
  'ripgrep/licenses/SLJIT-LICENSE',
  'ripgrep/licenses/UNLICENSE',
  'native-chat-visuals/.claude-plugin/plugin.json',
  'native-chat-visuals/skills/occ-chat-visuals/SKILL.md',
  'out/mobile-web/manifest.json'
]

function isWindowsTarget(target: string): boolean {
  return target === 'win32' || target.startsWith('win32-')
}

function ripgrepArtifactForTarget(target: string): string {
  const [os, arch] = target.split('-')
  const platform = `${os}-${arch}`
  return isWindowsTarget(target) ? `ripgrep/${platform}/rg.exe` : `ripgrep/${platform}/rg`
}

/** Target-specific binaries in a standalone Bun slot (no Node.js, node-pty, or @parcel/watcher). */
export function occdStandaloneTargetNativeArtifacts(target: string): string[] {
  const exe = isWindowsTarget(target) ? '.exe' : ''
  const files = [
    `occd${exe}`,
    `bin/occ-terminal-host${exe}`,
    `bin/occ-sidecar${exe}`,
    `bin/journal-file-lock${exe}`,
    ripgrepArtifactForTarget(target)
  ]
  if (isWindowsTarget(target)) {
    files.push('windows-process-tree.node', 'windows-security.node', 'bin/occ.exe')
  } else {
    files.push('bin/occ-provider-exec')
  }
  return files
}

/** Standalone Bun slot files in hash order for `<os>-<arch>[-<libc>]`. */
export function occdStandaloneArtifactFilenames(
  target: string,
  mobileWebAssets: readonly string[]
): string[] {
  return [
    ...STANDALONE_COMMON_FILES,
    '.server-target',
    ...occdStandaloneTargetNativeArtifacts(target),
    ...mobileWebAssets
  ]
}

/** Files shared by every standalone Bun template target; the rest live under `targets/<target>/`. */
export function occdStandaloneTemplateCommonFilenames(
  mobileWebAssets: readonly string[]
): string[] {
  return [...STANDALONE_COMMON_FILES, ...mobileWebAssets]
}

/** Files stored under a standalone Bun template's `targets/<target>/`. */
export function occdStandaloneTemplateTargetFilenames(target: string): string[] {
  return ['.server-target', ...occdStandaloneTargetNativeArtifacts(target)]
}

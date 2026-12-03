#!/usr/bin/env node
/**
 * Audit the fork tree for wire literals the rebrand may have split.
 *
 * Usage: node scripts/occ-rebrand/audit-wire.mjs
 *
 * Run after every apply.mjs sync (gate G5 in prompts/X-orca-sync.md). Two layers:
 *   1. Hard invariants — every rename incident so far, asserted directly.
 *   2. Wire-shaped `occ` literal scan — hits are classified against the SAFE
 *      lists below; anything else is REVIEW and fails the gate until it is
 *      either restored upstream (add to apply.mjs replacements/patches) or
 *      added to SAFE with a reason.
 *
 * Exit 0 = clean, exit 1 = gate failure.
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const repoRoot = path.resolve(new URL('../..', import.meta.url).pathname)

const git = (...args) =>
  execFileSync('git', ['-C', repoRoot, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })

const read = (rel) => {
  try {
    return fs.readFileSync(path.join(repoRoot, rel), 'utf8')
  } catch {
    return null
  }
}

let failed = false
const fail = (message) => {
  failed = true
  console.warn(message)
}

// ---- Layer 1: hard invariants (one per rename incident so far) ----

// Incident 2026-12-03 #1: page<->shell storage keys renamed -> init frame refused -> page-ready deadlock.
const storageKeys = read('mobile/src/mobile-web-shell/page-storage/page-storage-keys.ts') ?? ''
const storageOrcaKeys = (storageKeys.match(/orca:/g) ?? []).length
if (storageOrcaKeys < 19) {
  fail(
    `INVARIANT page-storage: only ${storageOrcaKeys} orca: keys in page-storage-keys.ts (need >= 19) — storage keys were re-renamed or upstream moved the file`
  )
}

// Incident 2026-12-03 #2: orcaBridge dual-read lost -> page cannot find the injected bridge.
const bridgeFiles = git(
  'grep',
  '-l',
  'export function readOCCBridgePageChannel',
  '--',
  'mobile/src'
)
  .split('\n')
  .filter(Boolean)
if (bridgeFiles.length === 0) {
  fail(
    'INVARIANT bridge: readOCCBridgePageChannel not found under mobile/src — upstream moved it; update the fork bridge patch anchor'
  )
} else if (!bridgeFiles.every((rel) => (read(rel) ?? '').includes('scope.orcaBridge'))) {
  fail('INVARIANT bridge: reader no longer reads scope.orcaBridge — dual-read patch lost')
}

// Incident 2026-12-03 #3: client identity placeholder renamed -> every terminal input refused.
const identityFiles = git('grep', '-l', 'export const BRIDGE_PAGE_CLIENT_ID', '--', 'mobile/src')
  .split('\n')
  .filter(Boolean)
if (identityFiles.length === 0) {
  fail(
    'INVARIANT client-identity: BRIDGE_PAGE_CLIENT_ID not found under mobile/src — upstream moved it; update the fork client-identity patch anchor'
  )
} else if (!identityFiles.every((rel) => (read(rel) ?? '').includes("'orca-page-client'"))) {
  fail(
    "INVARIANT client-identity: BRIDGE_PAGE_CLIENT_ID is not 'orca-page-client' — placeholder was re-renamed"
  )
}

// Incident 2026-12-03 #4: pairing scheme parse guards renamed -> every decode rejects valid offers.
const PAIRING_PARSE_FILES = [
  'src/shared/remote-runtime/pairing/pairing.ts',
  'src/renderer/src/web/pairing/web-pairing.ts',
  'mobile/src/pairing/pairing.ts'
]
for (const rel of PAIRING_PARSE_FILES) {
  const text = read(rel)
  if (text === null) {
    fail(
      `INVARIANT pairing: ${rel} missing — upstream moved the pairing parser; update PAIRING_SCHEME_FILES in apply.mjs`
    )
    continue
  }
  if (/'occ:'|occ:\/\//.test(text)) {
    fail(
      `INVARIANT pairing: ${rel} still checks the renamed occ: scheme — parse side rejects every orca://pair offer`
    )
  }
}
const sharedPairing = read(PAIRING_PARSE_FILES[0]) ?? ''
if (!sharedPairing.includes('`orca://pair?code=${base64url}`')) {
  fail(
    'INVARIANT pairing: encodePairingOffer no longer builds orca://pair?code=… — encode/parse split'
  )
}

// ---- Layer 2: wire-shaped occ literal scan ----

// Wire-shaped = values that cross a process/product boundary (URLs, domains,
// scheme checks, header/manifest keys, crypto proof domains, repo refs).
const WIRE_PATTERN = String.raw`occ:\/\/|occ\.dev|'occ:'|"occ:"|x-occ-|X-OCC-|stablyai\/occ|occ-[a-z-]+\/v[0-9]`

// Files whose strings never cross a rename-sensitive boundary: the fork's own
// renderer/CLI/modules/native sidecars talk only to fork code (both sides of
// every string were renamed consistently), and mobile boundary literals are all
// asserted by the Layer 1 invariants. Docs, CI workflows and eval/test data are
// branding only.
const SKIP_FILE = [
  /\.mdx?$/,
  /^\.github\//,
  /^(docs|examples|tests)\//,
  // Fork release/diagnostics infrastructure: homebrew casks, fork cloud
  // contract packages (push/relay proof domains are fork-cloud self-consistent),
  // release scripts and historical receipt links.
  /^Casks\//,
  /^cloud\//,
  /^config\//,
  /^scripts\/occ-rebrand\//,
  /\.test\./,
  /\.test-fixture\./,
  /\.fixture\./,
  /-fixtures\.ts$/,
  /test-fixtures/,
  /fixture-seeds/,
  /test-fakes/,
  /\/testing\//,
  /__fixtures__/,
  /\/fixtures\//
]

// Classified fork-internal (2026-12-03 full audit). Each entry needs a reason;
// a hit matching any of these is whitelisted, everything else is REVIEW.
const SAFE_CONTENT = [
  // Bot/skill deep links and connector return links: fork builds occ://… and fork
  // surfaces (desktop OS protocol handler, fork page router) consume them; never
  // handed to the stock shell (it only opens orca:// links).
  /occ:\/\/(bot|skills|[a-z-]+\/link)/,
  /occ:\/\/pair-scan/,
  // Fork-internal share hosts and placeholder/help copy (`occ://pair?code=...`);
  // real generated codes are orca://pair?code=<payload> (cosmetic, intentional).
  /app\.occ\.dev|share\.occ\.dev|share\.onocc\.dev/,
  /occ:\/\/pair\?(\.\.\.|code=\.\.\.)/,
  // occ.dev doc/plugin-browse links are UI copy, not fetched wire values.
  /occ\.dev\/(docs|plugins)/,
  // Agent-hook and artifact headers: fork's hook server <-> fork-written hook
  // configs, fork↔fork. EXCEPTION: x-occ-since / x-occ-enum-since are plugin
  // manifest keys read from upstream-authored manifests — restored by
  // replacements, so a residual one is a real miss and must stay in REVIEW.
  /^((?!x-occ-(enum-)?since).)*x-occ-/i,
  // package.json homepage/repository metadata is branding.
  /"(homepage|repository)": "https:\/\/github\.com\/stablyai\/occ"/,
  // Fork-internal client/channel ids (renderer<->fork main, page notification
  // channel); the src/main + src/shared copies are restored by the 'occ-desktop'
  // replacement.
  /occ-desktop/,
  // Crypto domain for the fork's own headless secret sealing (occd <-> fork desktop).
  /occ-headless-secret-store\/v1/,
  // Fork bundle ids (macOS TCC, sidecar peer checks).
  /com\.stablyai\.occ\.dev/,
  // Fork device-store file namespace (occ.device…, occ-store, occ-drafts).
  /occ\.device|occ-store|occ-drafts/,
  // Issue refs in code copy (stablyai/occ#41812) — display text.
  /stablyai\/occ#\d/,
  // Branding constants: star-nag repo (dead API = nag silently off, intentional),
  // internal ownership tag, link-preview User-Agent.
  /OCC_REPO = 'stablyai\/occ'/,
  /owner: 'stablyai\/occ\//,
  /OCCLinkPreview/,
  // Namespaced occ:<key> literals — fork-internal storage keys, handle and id
  // prefixes. The bare scheme 'occ:' does NOT match and stays in REVIEW — that
  // is the pairing-bug shape.
  /'occ:[^']+/,
  /"occ:[^"]+/,
  /`occ:[^`]+/
]
const SAFE_FILES = [
  // Fork-internal trees: renderer<->main IPC, the fork CLI, fork modules and
  // sidecars only ever talk to fork code.
  /^mobile\//,
  /^src\/renderer\//,
  /^src\/cli\//,
  /^modules\//,
  /^web-entry\//,
  /^native\//,
  // Internal structured-mail handle and journal id namespaces (fork-internal data format).
  /orchestration\/mailbox\//,
  /journal-domain-rewind-removal/,
  // Fork-internal deep-link builders/parsers (bot links, skill shares).
  /bot-deep-link/,
  /skill-share-link/,
  // Fork protocol registration (registers occ:// with the OS).
  /open-routing\/occ-protocol-registration/,
  // Intentionally fork-dead endpoints (policy: no updater/feedback/telemetry to
  // upstream, and artifact clouds are fork-configured).
  /src\/main\/updater\//,
  /src\/shared\/updater\//,
  /ipc\/feedback\//,
  /artifact-cloud/,
  // Fork's own OAuth branding config.
  /google-console-setup/
]

// Comment lines never carry wire values (factual drift in comments is a docs
// bug, not a wire split).
const isCommentLine = (line) => /^\s*(\/\/|\*|\/\*|#)/.test(line)

const skipFile = (rel) => SKIP_FILE.some((skip) => skip.test(rel))

const grepOutput = git('grep', '-nE', WIRE_PATTERN).split('\n').filter(Boolean)
const review = []
const whitelisted = new Map()
const hitFiles = new Set()
for (const row of grepOutput) {
  const match = /^([^:]+):(\d+):(.*)$/.exec(row)
  if (!match) {
    continue
  }
  const [, rel, line, text] = match
  if (skipFile(rel)) {
    continue
  }
  hitFiles.add(rel)
  if (
    isCommentLine(text) ||
    SAFE_CONTENT.some((safe) => safe.test(text)) ||
    SAFE_FILES.some((safe) => safe.test(rel))
  ) {
    whitelisted.set(rel, (whitelisted.get(rel) ?? 0) + 1)
    continue
  }
  review.push({ rel, line, text: text.trim().slice(0, 160) })
}

console.log(
  `wire scan: ${hitFiles.size} files with hits, ${[...whitelisted.values()].reduce((a, b) => a + b, 0)} hits whitelisted`
)
if (review.length > 0) {
  fail(
    `WIRE AUDIT: ${review.length} unclassified wire-shaped occ literal(s) — restore upstream (apply.mjs) or add to SAFE with a reason:`
  )
  for (const hit of review) {
    console.warn(`  ${hit.rel}:${hit.line}: ${hit.text}`)
  }
}

if (failed) {
  console.warn('wire audit FAILED — fix or classify every item above before shipping the sync')
  process.exit(1)
}
console.log('wire audit clean')

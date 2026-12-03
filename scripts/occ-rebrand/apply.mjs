#!/usr/bin/env node
/**
 * Apply the OCC rebrand to a clean upstream checkout.
 *
 * Usage:
 *   node scripts/occ-rebrand/apply.mjs /path/to/upstream-worktree
 *
 * The target must be a Git worktree with no uncommitted changes. The script:
 *   1. renames every tracked path containing the legacy product token
 *   2. rewrites text files with the same case mapping
 *   3. restores the first-party relay wire constants that must keep their
 *      production values for the official mobile app
 *
 * Run this from the OCC working tree against a separate upstream worktree so
 * the script itself is never rewritten.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const target = path.resolve(process.argv[2] ?? '')
if (!target || !fs.existsSync(target)) {
  console.error('usage: node scripts/occ-rebrand/apply.mjs <upstream-worktree>')
  process.exit(2)
}

const git = (...args) =>
  execFileSync('git', ['-C', target, ...args], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024
  })

if (git('status', '--porcelain').trim()) {
  console.error('target worktree is not clean')
  process.exit(2)
}

const map = (value) =>
  value.replace(/orca/gi, (match) => (match === 'Orca' || match === 'ORCA' ? 'OCC' : 'occ'))

const PROTECTED_DIRS = new Set(['.git', 'node_modules'])
const SKIP_EXT =
  /\.(png|jpe?g|gif|webp|avif|ico|icns|pdf|zip|gz|tgz|mp4|mov|webm|mp3|wav|woff2?|ttf|otf|node|wasm|jar|so|dylib|dll|exe|class|bin|p12|cer|crt|keystore|sqlite3?|db|tar|7z|rar|bmp|tiff?|psd|sketch|fig|xlsx|docx|pptx|heic)$/i

function isTracked(rel) {
  try {
    execFileSync('git', ['-C', target, 'ls-files', '--error-unmatch', rel], { stdio: 'ignore' })
    return true
  } catch {
    try {
      return (
        execFileSync('git', ['-C', target, 'ls-files', `${rel}/`], { encoding: 'utf8' }).trim()
          .length > 0
      )
    } catch {
      return false
    }
  }
}

let renamed = 0
function renameTree(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (PROTECTED_DIRS.has(entry.name)) {
      continue
    }
    const oldAbs = path.join(dir, entry.name)
    const rel = path.relative(target, oldAbs)
    if (/orca/i.test(entry.name)) {
      if (!isTracked(rel)) {
        continue
      }
      const newAbs = path.join(dir, map(entry.name))
      if (fs.existsSync(newAbs)) {
        console.warn(`skip collision: ${rel}`)
        continue
      }
      execFileSync('git', ['-C', target, 'mv', rel, path.relative(target, newAbs)], {
        stdio: 'inherit'
      })
      renamed++
      if (entry.isDirectory()) {
        renameTree(newAbs)
      }
    } else if (entry.isDirectory()) {
      renameTree(oldAbs)
    }
  }
}

renameTree(target)

const files = git('ls-files', '-z').split('\0').filter(Boolean)
const replacements = [
  ['https://login.onocc.dev', 'https://login.onorca.dev'],
  ['https://relay.onocc.dev', 'https://relay.onorca.dev'],
  ['https://push.onocc.dev', 'https://push.onorca.dev'],
  // Cloud service domains whose real counterparts only exist upstream: the connector
  // serves bot webhook/access-request URLs, and the raw URLs feed read-only data
  // (agent CLI model requirements, plugin schema/catalog feeds). Restored so fork
  // users keep working services instead of dead occ.dev endpoints.
  ['https://connector.occ.dev', 'https://connector.orca.dev'],
  [
    'https://raw.githubusercontent.com/stablyai/occ/',
    'https://raw.githubusercontent.com/stablyai/orca/'
  ],
  ['https://occ.dev/plugins/', 'https://orca.dev/plugins/'],
  ['https://github.com/stablyai/occ-plugins.git', 'https://github.com/stablyai/orca-plugins.git'],
  [
    'https://github.com/stablyai/occ-community-plugins.git',
    'https://github.com/stablyai/orca-community-plugins.git'
  ],
  // Crypto proof domains the official shell and the connector cloud verify against.
  ['occ-connector-host-proof/v1', 'orca-connector-host-proof/v1'],
  ['occ-device-proof/v1', 'orca-device-proof/v1'],
  // Upstream-authored plugin manifests carry these exact meta keys; parsing them
  // under renamed keys silently drops engine-floor compatibility data.
  ['x-occ-since', 'x-orca-since'],
  ['x-occ-enum-since', 'x-orca-enum-since'],
  ["'occ-desktop'", "'orca-desktop'"],
  ['x-occ-host-capabilities', 'x-orca-host-capabilities'],
  ['occ-relay-host-proof/v1', 'orca-relay-host-proof/v1'],
  ['occ-relay-host-challenge/v1', 'orca-relay-host-challenge/v1'],
  ['occ-push-host-proof/v1', 'orca-push-host-proof/v1'],
  ['occ-push-host-challenge/v1', 'orca-push-host-challenge/v1'],
  ['occ-mobile-e2ee', 'orca-mobile-e2ee'],
  ['occ:\\/\\/pair', 'orca:\\/\\/pair'],
  ['occ://pair', 'orca://pair'],
  // Pairing scheme parse guards: the URL forms above restore builders, but the
  // decode-side protocol/prefix checks use the bare scheme, which stayed renamed
  // and split encode (orca://pair) from parse so every decode rejected valid
  // desktop offers (delegated-phone-server-offers).
  // Bundled plugin launch resources and the agent-feature skills repo: their git
  // URLs must resolve for install/updates (plugin ids and folders stay fork-branded).
  [
    "export const OCC_SKILLS_REPOSITORY_URL = 'https://github.com/stablyai/occ'",
    "export const OCC_SKILLS_REPOSITORY_URL = 'https://github.com/stablyai/orca'"
  ],
  [
    'https://github.com/stablyai/occ-multipass-recipes.git',
    'https://github.com/stablyai/orca-multipass-recipes.git'
  ],
  [
    'https://github.com/stablyai/occ-multipass-recipes',
    'https://github.com/stablyai/orca-multipass-recipes'
  ],
  [
    'https://github.com/stablyai/occ-plugins/tree/',
    'https://github.com/stablyai/orca-plugins/tree/'
  ],
  [
    "parsed.protocol !== 'occ:' || parsed.hostname !== 'pair'",
    "parsed.protocol !== 'orca:' || parsed.hostname !== 'pair'"
  ],
  ["toLowerCase().startsWith('occ://')", "toLowerCase().startsWith('orca://')"]
]

let changed = 0
for (const rel of files) {
  if (SKIP_EXT.test(rel)) {
    continue
  }
  const abs = path.join(target, rel)
  let stat
  try {
    stat = fs.statSync(abs)
  } catch {
    continue
  }
  if (!stat.isFile() || stat.size > 16 * 1024 * 1024) {
    continue
  }
  const buf = fs.readFileSync(abs)
  if (buf.subarray(0, 8192).includes(0)) {
    continue
  }
  const text = buf.toString('utf8')
  if (!Buffer.from(text, 'utf8').equals(buf)) {
    continue
  }
  let next = text.replace(/orca/gi, (match) =>
    match === 'Orca' || match === 'ORCA' ? 'OCC' : 'occ'
  )
  // Only the shipped desktop code keeps production relay hosts and wire labels;
  // bundled plugin launch resources keep resolvable git URLs for install/updates.
  if (
    rel.startsWith('src/main/') ||
    rel.startsWith('src/shared/') ||
    rel.startsWith('resources/plugins/launch/')
  ) {
    for (const [from, to] of replacements) {
      next = next.split(from).join(to)
    }
  }
  if (next !== text) {
    fs.writeFileSync(abs, next)
    changed++
  }
}

// Fork patch: stock Orca shells inject window.orcaBridge while renamed fork
// bundles read occBridge, so a single-name reader bricks page-ready on stock
// phones (page-ready-deadline). Anchor on the exported reader, not the path,
// to survive upstream file moves; warn loudly when the anchor disappears.
const CHANNEL_SCOPE =
  'const scope: typeof globalThis & { occBridge?: OCCBridgePageChannel } = globalThis'
const CHANNEL_SCOPE_BOTH =
  'const scope: typeof globalThis & { occBridge?: OCCBridgePageChannel; orcaBridge?: OCCBridgePageChannel } = globalThis'
const CHANNEL_READ = 'const channel = scope.occBridge\n'
const CHANNEL_READ_BOTH = 'const channel = scope.occBridge ?? scope.orcaBridge\n'
let bridgeAnchorSeen = false
let bridgePatched = 0
for (const rel of files) {
  if (!rel.startsWith('mobile/src/') || !rel.endsWith('.ts') || rel.endsWith('.test.ts')) {
    continue
  }
  const abs = path.join(target, rel)
  let text
  try {
    text = fs.readFileSync(abs, 'utf8')
  } catch {
    continue
  }
  if (!text.includes('export function readOCCBridgePageChannel')) {
    continue
  }
  bridgeAnchorSeen = true
  const next = text
    .replace(CHANNEL_SCOPE, CHANNEL_SCOPE_BOTH)
    .replace(CHANNEL_READ, CHANNEL_READ_BOTH)
  if (next !== text) {
    fs.writeFileSync(abs, next)
    bridgePatched++
  }
}
if (!bridgeAnchorSeen) {
  console.warn(
    'fork bridge patch NOT applied: readOCCBridgePageChannel missing under mobile/src — upstream moved/renamed it; update the anchor here'
  )
} else {
  console.log(`fork bridge patch applied: ${bridgePatched}`)
}

// Fork patch: page-storage keys cross the page<->shell boundary as wire literals.
// Stock shells hold upstream `orca:*` keys and pass non-negotiated ones into
// init.storage unfiltered, so a renamed key makes the page refuse the whole init
// frame; a page already parked never re-asks ready and hangs unpainted forever
// (page-ready-deadlock, readyAsks=1). Restore the upstream key literals after the
// global rename. When upstream adds a key to page-storage-keys.ts, add it here too.
const PAGE_STORAGE_WIRE_KEYS = [
  'occ:terminal-accessory-layout',
  'occ:custom-accessory-keys',
  'occ:terminalTextScale',
  'occ:terminalFontStyle',
  'occ:terminalAutocompleteEnabled',
  'occ:terminalLinkOpenMode',
  'occ:nativeChatText',
  'occ:usagePercentageDisplay',
  'occ:last-visited-worktree',
  'occ:hostSidebarWidth',
  'occ:hostDockWidth',
  'occ:defaultSessionView',
  'occ:mobileStructuredSendOperations:v1',
  'occ:terminalSplitLayout',
  'occ:newAgentSurface',
  'occ:pins:',
  'occ:nativeChatTabs:',
  'occ:terminalLiveInputDisabled:',
  'occ:terminalDrafts:'
]
let storagePatched = 0
for (const rel of files) {
  if (!rel.startsWith('mobile/src/') || (!rel.endsWith('.ts') && !rel.endsWith('.tsx'))) {
    continue
  }
  const abs = path.join(target, rel)
  let text
  try {
    text = fs.readFileSync(abs, 'utf8')
  } catch {
    continue
  }
  let next = text
  for (const key of PAGE_STORAGE_WIRE_KEYS) {
    next = next.split(key).join(`orca:${key.slice(4)}`)
  }
  if (next !== text) {
    fs.writeFileSync(abs, next)
    storagePatched++
  }
}
console.log(`fork page-storage wire patch applied: ${storagePatched}`)

// Fork patch: the page client identity placeholder crosses the page<->shell boundary
// as a wire literal. The stock shell's compiled host substitutes params.client.id
// only when it equals the upstream placeholder; a renamed placeholder is forwarded
// unsubstituted, the desktop's mobileOwner check (`context.clientId === params.client.id`)
// fails, and every terminal input send is refused (delivery-unconfirmed toast on
// every keystroke). Anchor on the exported constant, not the path, to survive
// upstream file moves; warn loudly when the anchor disappears.
const CLIENT_IDENTITY_DECL = "export const BRIDGE_PAGE_CLIENT_ID = 'occ-page-client'"
const CLIENT_IDENTITY_DECL_UPSTREAM = "export const BRIDGE_PAGE_CLIENT_ID = 'orca-page-client'"
let identityAnchorSeen = false
let identityPatched = 0
for (const rel of files) {
  if (!rel.startsWith('mobile/src/') || !rel.endsWith('.ts') || rel.endsWith('.test.ts')) {
    continue
  }
  const abs = path.join(target, rel)
  let text
  try {
    text = fs.readFileSync(abs, 'utf8')
  } catch {
    continue
  }
  if (!text.includes('export const BRIDGE_PAGE_CLIENT_ID')) {
    continue
  }
  identityAnchorSeen = true
  const next = text.replace(CLIENT_IDENTITY_DECL, CLIENT_IDENTITY_DECL_UPSTREAM)
  if (next !== text) {
    fs.writeFileSync(abs, next)
    identityPatched++
  }
}
if (!identityAnchorSeen) {
  console.warn(
    'fork client-identity patch NOT applied: BRIDGE_PAGE_CLIENT_ID missing under mobile/src — upstream moved/renamed it; update the anchor here'
  )
} else {
  console.log(`fork client-identity wire patch applied: ${identityPatched}`)
}

// Fork patch: pairing deep links cross the desktop<->phone<->browser boundary as
// wire literals. The desktop builds `orca://pair?code=...` (restored by the
// replacements above), but the renderer web-pairing page and the mobile page
// have their own parse-side scheme guards outside the replacements scope, and a
// renamed guard rejects every valid desktop offer. Anchor on each file's
// exported parser, not the path, to survive upstream moves; warn loudly when an
// anchor disappears.
const PAIRING_SCHEME_EDITS = [
  [
    "parsed.protocol !== 'occ:' || parsed.hostname !== 'pair'",
    "parsed.protocol !== 'orca:' || parsed.hostname !== 'pair'"
  ],
  ["toLowerCase().startsWith('occ://')", "toLowerCase().startsWith('orca://')"],
  ["hash.startsWith('occ://pair')", "hash.startsWith('orca://pair')"],
  ['routes like `occ://pairing?...`', 'routes like `orca://pairing?...`'],
  ['/^occ:\\/\\/([^/?#]*)([^?#]*)?/i', '/^orca:\\/\\/([^/?#]*)([^?#]*)?/i'],
  ['/^occ:\\/\\//i', '/^orca:\\/\\//i']
]
const PAIRING_SCHEME_FILES = [
  { prefix: 'src/renderer/src/web/pairing/', anchor: 'export function parseWebPairingInput' },
  { prefix: 'mobile/src/pairing/', anchor: 'export function decodePairingUrl' }
]
let pairingAnchorSeen = 0
let pairingPatched = 0
for (const rel of files) {
  const rule = PAIRING_SCHEME_FILES.find(
    (entry) => rel.startsWith(entry.prefix) && rel.endsWith('.ts') && !rel.endsWith('.test.ts')
  )
  if (!rule) {
    continue
  }
  const abs = path.join(target, rel)
  let text
  try {
    text = fs.readFileSync(abs, 'utf8')
  } catch {
    continue
  }
  if (!text.includes(rule.anchor)) {
    continue
  }
  pairingAnchorSeen++
  let next = text
  for (const [from, to] of PAIRING_SCHEME_EDITS) {
    next = next.split(from).join(to)
  }
  if (next !== text) {
    fs.writeFileSync(abs, next)
    pairingPatched++
  }
}
if (pairingAnchorSeen !== PAIRING_SCHEME_FILES.length) {
  console.warn(
    `fork pairing scheme patch NOT fully applied: expected ${PAIRING_SCHEME_FILES.length} parser anchors, saw ${pairingAnchorSeen} — upstream moved/renamed a pairing parser; update PAIRING_SCHEME_FILES here`
  )
} else {
  console.log(`fork pairing scheme wire patch applied: ${pairingPatched}`)
}

// Plugin tree hashes cover file names and bytes, so refresh them after the rename.
const pluginIndex = path.join(target, 'resources/plugins/launch/bundled-plugins.json')
if (fs.existsSync(pluginIndex)) {
  try {
    const targetRequire = createRequire(path.join(target, 'package.json'))
    const verifierPath = [
      './config/scripts/desktop-distribution/runtime-verification/verify-packaged-plugin-resources.cjs',
      './config/scripts/verify-packaged-plugin-resources.cjs'
    ].find((rel) => fs.existsSync(path.join(target, rel)))
    const { hashPackagedPluginTree } = targetRequire(verifierPath)
    const index = JSON.parse(fs.readFileSync(pluginIndex, 'utf8'))
    for (const entry of index.plugins ?? []) {
      const pluginRoot = path.join(target, 'resources/plugins/launch', entry.path)
      if (fs.existsSync(pluginRoot)) {
        entry.contentHash = hashPackagedPluginTree(pluginRoot)
      }
    }
    fs.writeFileSync(pluginIndex, `${JSON.stringify(index, null, 2)}\n`)
    console.log(`refreshed plugin hashes: ${index.plugins?.length ?? 0}`)
  } catch (error) {
    console.warn(`plugin hash refresh failed: ${error instanceof Error ? error.message : error}`)
  }
}

console.log(`renamed paths: ${renamed}`)
console.log(`rewritten files: ${changed}`)
console.log('next: review diff, bump VERSION, run typecheck and build')

import { expect, it } from 'vitest'
import {
  OCCD_LAUNCHER_FILENAME,
  OCCD_NATIVE_CHAT_VISUALS_ARTIFACTS,
  OCCD_RIPGREP_LICENSE_ARTIFACTS,
  OCCD_SERVER_ENTRY_FILENAME,
  occdRipgrepArtifact,
  occdTemplateCommonFilenames,
  occdTemplatePackagedRipgrep
} from './occd-artifacts'
import { occdStandaloneTemplateCommonFilenames } from './occd-standalone-artifacts'

function rootWorkerEntries(filenames: string[]): string[] {
  return filenames.filter((name) => !name.includes('/') && name.endsWith('.js')).sort()
}

// A misnamed or missing entry here only surfaces as "entry not found" when a worker
// first spawns on a remote host (#54917: the list named computer-use-sidecar-entry.js,
// which no build emits; the bundles emit computer-sidecar.js).
it('standalone slots ship exactly the Node slots’ worker entries', () => {
  const nodeWorkers = rootWorkerEntries(occdTemplateCommonFilenames([])).filter(
    // The compiled occd binary replaces the launcher and server bundles.
    (name) => name !== OCCD_LAUNCHER_FILENAME && name !== OCCD_SERVER_ENTRY_FILENAME
  )
  expect(rootWorkerEntries(occdStandaloneTemplateCommonFilenames([]))).toEqual(nodeWorkers)
})

// The build stages resources/licenses/ripgrep verbatim; a stale name here (the list
// used to declare ripgrep/licenses/COPYING) breaks full artifact hashing at build time.
it('standalone slots list exactly the staged ripgrep license files', () => {
  expect(
    occdStandaloneTemplateCommonFilenames([]).filter((name) =>
      name.startsWith('ripgrep/licenses/')
    )
  ).toEqual([...OCCD_RIPGREP_LICENSE_ARTIFACTS])
})

// Same staging, same risk: the list used to declare native-chat-visuals/*.png files
// that no longer exist in resources/native-chat-visuals.
it('standalone slots list exactly the staged native-chat-visuals files', () => {
  expect(
    occdStandaloneTemplateCommonFilenames([]).filter((name) =>
      name.startsWith('native-chat-visuals/')
    )
  ).toEqual([...OCCD_NATIVE_CHAT_VISUALS_ARTIFACTS])
})

// Desktop packaging deduplicates ripgrep in every template; a schema-6 standalone
// manifest must stay referenceable or the post-compaction verify refuses the app.
it('accepts packaged ripgrep references for schema 5 and standalone schema 6', () => {
  for (const schemaVersion of [5, 6]) {
    expect(occdTemplatePackagedRipgrep(schemaVersion, 'darwin-arm64', true)).toBe(
      occdRipgrepArtifact('darwin-arm64')
    )
  }
  expect(() => occdTemplatePackagedRipgrep(3, 'darwin-arm64', true)).toThrow(
    /Invalid packaged ripgrep/
  )
})

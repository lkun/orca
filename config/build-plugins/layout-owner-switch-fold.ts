import { createRequire } from 'node:module'
import type { Plugin } from 'vite'

const LAYOUT_OWNER_SWITCH_IMPORT_RE =
  /^import\s*\{\s*OCC_LAYOUT_OWNER_IS_MAIN\s*\}\s*from\s*['"][^'"]*\/layout-owner-switch(?:\.ts)?['"];?\r?$/gm

const darkBuildSwitches: {
  darkBuildDefines: () => Record<string, string>
  darkBuildMarkers: () => { fileName: string; text: string }[]
} = createRequire(import.meta.url)('../dark-build-switches.cjs')

/** Dark switch defines plus OCC_LAYOUT_OWNER_IS_MAIN=false on switch-off builds so dead cross-chunk branches fold before linking. */
export function darkBuildDefinesWithFold(
  darkDefines: Record<string, string> = darkBuildSwitches.darkBuildDefines()
): Record<string, string> {
  return darkDefines.OCC_LAYOUT_OWNER === '"window"'
    ? { ...darkDefines, OCC_LAYOUT_OWNER_IS_MAIN: 'false' }
    : darkDefines
}

/** Strips switch-off OCC_LAYOUT_OWNER_IS_MAIN imports so Vite's compile-time define folds every reference before chunk splitting. */
export function layoutOwnerSwitchFoldPlugins(
  darkDefines: Record<string, string> = darkBuildSwitches.darkBuildDefines()
): Plugin[] {
  if (darkDefines.OCC_LAYOUT_OWNER !== '"window"') {
    return []
  }
  return [
    {
      name: 'occ-layout-owner-switch-fold',
      enforce: 'pre',
      transform(code, id) {
        if (!code.includes('OCC_LAYOUT_OWNER_IS_MAIN') || id.endsWith('layout-owner-switch.ts')) {
          return null
        }
        const next = code.replace(LAYOUT_OWNER_SWITCH_IMPORT_RE, '')
        return next === code ? null : { code: next, map: null }
      }
    }
  ]
}

/** Marks a dark switched-on main build so packaging refuses it. */
export function createDarkBuildMarkerPlugin(): Plugin {
  return {
    name: 'occ-dark-build-marker',
    generateBundle() {
      for (const marker of darkBuildSwitches.darkBuildMarkers()) {
        this.emitFile({ type: 'asset', fileName: marker.fileName, source: marker.text })
      }
    }
  }
}

import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { isDefinitiveAbsence } from '../../errors/definitive-filesystem-absence'
import { openDirectorySync } from '../../open-directory'

export type OCCRootTrace = 'absent' | 'present' | 'unknown'

/**
 * Anything already inside one of OCC's own folders was left by an earlier OCC. `savedProfileMarkers` are
 * checked first so a saved profile costs one file check. Windows cannot read one entry without listing the
 * whole folder, so there an OCC folder that exists counts as a trace, even when empty.
 */
export function readOCCRootTrace(
  roots: readonly string[],
  savedProfileMarkers: readonly string[] = [],
  listFolders = process.platform !== 'win32'
): OCCRootTrace {
  if (savedProfileMarkers.some((marker) => existsSync(marker))) {
    return 'present'
  }
  let result: OCCRootTrace = 'absent'
  for (const root of roots) {
    try {
      if (!listFolders) {
        statSync(root)
        return 'present'
      }
      const directory = openDirectorySync(root)
      try {
        if (directory.readSync() !== null) {
          return 'present'
        }
      } finally {
        directory.closeSync()
      }
    } catch (error) {
      if (!isDefinitiveAbsence(error)) {
        result = 'unknown'
      }
    }
  }
  return result
}

/** The files that mean a profile was saved in this data folder. */
export function savedOCCProfileMarkers(userDataPath: string): string[] {
  return ['occ-profile-index.json', 'occ-profile-index.json.bak', 'occ-data.json'].map((name) =>
    join(userDataPath, name)
  )
}

export const OCC_FOLDER_NAMES = ['occ', 'OCC', 'occ-dev', 'occ-dev-wt']
export const OCC_FOLDER_PARENTS = ['.config', '.local/share', 'Library/Application Support']

/** Every default folder an OCC desktop app, server or relay keeps in an account. */
export function knownOCCAccountRoots(home: string, env: NodeJS.ProcessEnv): string[] {
  const parents = [
    ...OCC_FOLDER_PARENTS.map((parent) => join(home, parent)),
    // A hand-started server keeps its data under the data home, a desktop under the config home.
    ...[env.XDG_CONFIG_HOME, env.XDG_DATA_HOME].filter((dir): dir is string => Boolean(dir))
  ]
  return [
    join(home, '.occ'),
    join(home, '.occ-remote'),
    ...parents.flatMap((parent) => OCC_FOLDER_NAMES.map((name) => join(parent, name)))
  ]
}

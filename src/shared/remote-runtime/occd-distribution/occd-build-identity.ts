import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { OCCD_LAUNCHER_FILENAME, OCCD_SERVER_ENTRY_FILENAME } from './occd-artifacts'
import {
  OCCD_STANDALONE_POSIX_EXECUTABLE,
  OCCD_STANDALONE_WINDOWS_EXECUTABLE
} from './occd-standalone-executable'

export const OCCD_BUILD_HASH_LENGTH = 16

/** The launcher embeds its server digest, keeping the hash older clients calculate. */
export function hashOCCdLauncher(entryPath: string): string {
  const dir = dirname(entryPath)
  const candidates =
    basename(entryPath) === OCCD_LAUNCHER_FILENAME
      ? [
          join(dir, OCCD_STANDALONE_POSIX_EXECUTABLE),
          join(dir, OCCD_STANDALONE_WINDOWS_EXECUTABLE),
          entryPath
        ]
      : [entryPath]
  let entry: string | undefined
  let lastError: unknown
  for (const candidate of candidates) {
    try {
      entry = realpathSync(candidate)
      break
    } catch (error) {
      lastError = error
    }
  }
  if (entry === undefined) {
    throw lastError
  }
  const launcher =
    basename(entry) === OCCD_SERVER_ENTRY_FILENAME
      ? join(dirname(entry), OCCD_LAUNCHER_FILENAME)
      : entry
  return createHash('sha256')
    .update(readFileSync(launcher))
    .digest('hex')
    .slice(0, OCCD_BUILD_HASH_LENGTH)
}

/** Standalone compiled `occd` executable names used by zero-Node distribution slots. */
export const OCCD_STANDALONE_POSIX_EXECUTABLE = 'occd'
export const OCCD_STANDALONE_WINDOWS_EXECUTABLE = 'occd.exe'

export function occdStandaloneExecutable(target: string): string {
  return target === 'win32' || target.startsWith('win32-')
    ? OCCD_STANDALONE_WINDOWS_EXECUTABLE
    : OCCD_STANDALONE_POSIX_EXECUTABLE
}

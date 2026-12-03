/** `occ open` launches carry this so OCC shows its window without taking the foreground. */
export const BACKGROUND_OPEN_ARG = '--occ-background-open'

export function argvRequestsBackgroundOpen(argv: readonly string[]): boolean {
  return argv.includes(BACKGROUND_OPEN_ARG)
}

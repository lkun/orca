/** Shift traditionally forces system browser; the inversion setting instead chooses the other destination when system is already default. */
export function resolveModifierRouting(
  modifierHeld: boolean,
  openLinksInApp: boolean,
  modifierInverts: boolean
): { wantsOCC: boolean; wantsSystemBrowser: boolean } {
  if (!modifierHeld) {
    return { wantsOCC: false, wantsSystemBrowser: false }
  }
  if (!modifierInverts) {
    return { wantsOCC: false, wantsSystemBrowser: true }
  }
  return { wantsOCC: !openLinksInApp, wantsSystemBrowser: openLinksInApp }
}

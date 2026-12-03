// The OCC profile this occd opened at startup, which it serves for the process's life.

let served: string | null = null

export function recordOCCdServedProfile(profileId: string): void {
  served = profileId
}

/** Null before a profile opens: nothing is served yet. */
export function occdServedProfileId(): string | null {
  return served
}

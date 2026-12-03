const OCC_JOURNAL_SESSION_MARKER = '#occ-journal:'

export function buildOCCJournalSessionPath(dbPath: string, occSessionId: string): string {
  return `${dbPath}${OCC_JOURNAL_SESSION_MARKER}${occSessionId}`
}

export function splitOCCJournalSessionPath(
  filePath: string
): { dbPath: string; occSessionId: string } | null {
  const index = filePath.lastIndexOf(OCC_JOURNAL_SESSION_MARKER)
  if (index <= 0) {
    return null
  }
  const dbPath = filePath.slice(0, index)
  const occSessionId = filePath.slice(index + OCC_JOURNAL_SESSION_MARKER.length)
  if (
    !occSessionId ||
    occSessionId.includes('/') ||
    occSessionId.includes('\\') ||
    occSessionId.includes('#')
  ) {
    return null
  }
  return { dbPath, occSessionId }
}

export function isOCCJournalSessionPath(filePath: string): boolean {
  return splitOCCJournalSessionPath(filePath) !== null
}

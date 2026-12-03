import type {
  AiVaultAgent,
  AiVaultScanIssue,
  AiVaultSession
} from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { extractString } from '../../../../shared/text/trimmed-string'
import { splitWorktreeIdForFilesystem } from '../../../../shared/worktree/id'
import type { TranscriptMessage } from '../../transcripts/session-transcript-consumers'

export type OCCJournalDiscoveryRow = {
  sessionId: string
  nativeId: string | null
  agent: AiVaultAgent
  cwd: string | null
  mtimeMs: number
  lastSequence: number
}

export type OCCJournalDiscoverValue = {
  rows: OCCJournalDiscoveryRow[]
  issues: AiVaultScanIssue[]
}

export type OCCJournalCaptureValue = {
  session: AiVaultSession | null
  messages: TranscriptMessage[]
}

export type OCCJournalDiscoverRequest = {
  id: number
  kind: 'occJournalDiscover'
  dbPath: string
  folderWorkspacePathsById?: Readonly<Record<string, string>>
}

export type OCCJournalParseRequest = {
  id: number
  kind: 'occJournalParse'
  dbPath: string
  occSessionId: string
  platform: NodeJS.Platform
  fullFirstUserPrompt?: boolean
  folderWorkspacePathsById?: Readonly<Record<string, string>>
}

export type OCCJournalCaptureRequest = {
  id: number
  kind: 'occJournalCapture'
  dbPath: string
  occSessionId: string
  platform: NodeJS.Platform
  folderWorkspacePathsById?: Readonly<Record<string, string>>
}

export type OCCJournalSqliteRequest =
  | OCCJournalDiscoverRequest
  | OCCJournalParseRequest
  | OCCJournalCaptureRequest

export type OCCJournalSqliteResponse =
  | { id: number; ok: true; kind: 'occJournalDiscover'; value: OCCJournalDiscoverValue }
  | { id: number; ok: true; kind: 'occJournalParse'; value: AiVaultSession | null }
  | { id: number; ok: true; kind: 'occJournalCapture'; value: OCCJournalCaptureValue }
  | { id: number; ok: false; error: string }

export function isOCCJournalSqliteRequest(request: {
  kind: string
}): request is OCCJournalSqliteRequest {
  return (
    request.kind === 'occJournalDiscover' ||
    request.kind === 'occJournalParse' ||
    request.kind === 'occJournalCapture'
  )
}

export function resolveOCCJournalRecordCwd(
  launchDirectory: string | null,
  workspaceId: string | null,
  workspaceKind: string | null,
  folderWorkspacePathsById?: Readonly<Record<string, string>>
): string | null {
  if (launchDirectory) {
    return launchDirectory
  }
  if (!workspaceId) {
    return null
  }
  if (workspaceKind === 'folder') {
    return extractString(folderWorkspacePathsById?.[workspaceId])
  }
  return splitWorktreeIdForFilesystem(workspaceId)?.worktreePath ?? null
}

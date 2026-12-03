/** What workspace cleanup deletes once a workspace's folder is gone. Absent means off for each. */
export type WorkspaceChatHistorySettings = {
  /** OCC's own chats; seeded on only for new profiles, so existing users keep their choice. */
  deleteOCCChatsWithWorkspace?: boolean
  /** Claude Code and Codex transcripts. */
  deleteAgentTranscriptsWithWorkspace?: boolean
  /** The older combined switch, which older builds and hosts read: kept true only while both are on. */
  deleteChatHistoryWithWorkspace?: boolean
}

/**
 * The writes one settings update implies: an older client's combined switch sets both parts, and
 * the combined switch always mirrors "both on", so an older build never deletes what one part keeps.
 * A write naming both parts and their mirror (a whole-settings write) keeps the parts as given.
 */
export function chatHistoryDeletionUpdates(
  current: WorkspaceChatHistorySettings,
  updates: WorkspaceChatHistorySettings
): WorkspaceChatHistorySettings {
  const names = (key: keyof WorkspaceChatHistorySettings): boolean => key in updates
  if (
    !names('deleteChatHistoryWithWorkspace') &&
    !names('deleteOCCChatsWithWorkspace') &&
    !names('deleteAgentTranscriptsWithWorkspace')
  ) {
    return {}
  }
  const mirrored =
    names('deleteOCCChatsWithWorkspace') &&
    names('deleteAgentTranscriptsWithWorkspace') &&
    (updates.deleteChatHistoryWithWorkspace === true) ===
      (updates.deleteOCCChatsWithWorkspace === true &&
        updates.deleteAgentTranscriptsWithWorkspace === true)
  // Otherwise a combined value is an older client's toggle, even beside parts it echoed back stale.
  const legacy = names('deleteChatHistoryWithWorkspace') && !mirrored
  const both = legacy ? updates.deleteChatHistoryWithWorkspace === true : undefined
  const occ =
    both ?? (updates.deleteOCCChatsWithWorkspace ?? current.deleteOCCChatsWithWorkspace) === true
  const transcripts =
    both ??
    (updates.deleteAgentTranscriptsWithWorkspace ?? current.deleteAgentTranscriptsWithWorkspace) ===
      true
  return {
    deleteOCCChatsWithWorkspace: occ,
    deleteAgentTranscriptsWithWorkspace: transcripts,
    deleteChatHistoryWithWorkspace: occ && transcripts
  }
}

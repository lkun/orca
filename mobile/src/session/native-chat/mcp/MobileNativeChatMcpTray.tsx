import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useWindowDimensions } from 'react-native'
import type { AgentSessionMcpServer } from '../../../../../src/shared/agent-session/options/protocol/agent-session-mcp'
import type { BotToolProblem } from '../../../../../src/shared/bot-tools'
import { createAgentSessionMcpPanelHook } from '../../../../../src/shared/agent-session/view/use-agent-session-mcp-panel'
import {
  newMcpProblemsRequestId,
  OCC_MCP_SOURCE,
  uncheckedOCCMcpServerIds,
  withOCCMcpProblems
} from '../../../../../src/shared/agent-session/view/agent-session-mcp-server-presentation'
import {
  MobileMcpSignInSheet,
  type McpSignInTarget
} from '../../../mcp-servers/MobileMcpSignInSheet'
import {
  mcpServerProblemsCancel,
  mcpServerProblemsRead
} from '../../../mcp-servers/mcp-server-operations'
import { useMcpHostName } from '../../../mcp-servers/use-mcp-host-name'
import { openExternalLink } from '../../../platform/external-links/external-link'
import { WorkspaceServerContext } from '../../../worktree/execution-hosts/workspace-server-context'
import { useMobileNativeChatLowerGeometry } from '../lower-region/mobile-native-chat-lower-region-context'
import type { MobileStructuredMcpPanel } from './use-mobile-structured-mcp-panel'
import { MobileNativeChatMcpPanel } from './MobileNativeChatMcpPanel'

const useAgentSessionMcpPanel = createAgentSessionMcpPanelHook({
  useCallback,
  useEffect,
  useRef,
  useState
})

// Of the chat's visible height, which shrinks while the keyboard is up; OCC's group above the
// agent's own gets more of it.
const LIST_SHARE = 0.4
const LIST_SHARE_WITH_OCC = 0.5
// The host's check starts every server in its list; Settings waits as long.
const PROBLEMS_TIMEOUT_MS = 120_000
const NO_PROBLEMS: Readonly<Record<string, BotToolProblem>> = {}

/** The `/mcp` tray on the composer's top edge; each opening reads the servers afresh. */
export function MobileNativeChatMcpTray({
  panel
}: {
  panel: MobileStructuredMcpPanel | null | undefined
}): React.JSX.Element | null {
  return panel?.open ? <McpTrayContent panel={panel} /> : null
}

/**
 * The problems of an at-rest chat's OCC servers (`ids`, a comma-joined key; none when empty) by
 * server id, from the check its MCP servers page runs over just those; one run per tray opening,
 * ended when the tray closes or the agent starts.
 */
function useOCCMcpProblems(
  occ: MobileStructuredMcpPanel['occ'],
  ids: string,
  refreshKey: string
): Readonly<Record<string, BotToolProblem>> {
  const [loaded, setLoaded] = useState<{
    runKey: string
    problems: Readonly<Record<string, BotToolProblem>>
  }>({ runKey: '', problems: NO_PROBLEMS })
  const client = occ?.client
  const agent = occ?.agent
  const runKey = client && ids ? `${ids}\0${refreshKey}` : ''
  useEffect(() => {
    if (!client || !ids || !runKey) {
      return undefined
    }
    let live = true
    const requestId = newMcpProblemsRequestId()
    // Only Claude Code and Codex run the check; the host picks Claude Code for the rest.
    const checker = agent === 'claude' || agent === 'codex' ? agent : undefined
    void mcpServerProblemsRead
      .request(
        client,
        { ...(checker ? { agent: checker } : {}), ids: ids.split(','), requestId },
        { timeoutMs: PROBLEMS_TIMEOUT_MS }
      )
      .then((reply) => {
        if (live) {
          setLoaded({ runKey, problems: mcpServerProblemsRead.interpret(reply).problems })
        }
      })
      // A check that can't run leaves the rows as the host listed them.
      .catch(() => {})
    return () => {
      live = false
      void mcpServerProblemsCancel.request(client, { requestId }).catch(() => {})
    }
  }, [agent, client, ids, runKey])
  return runKey && loaded.runKey === runKey ? loaded.problems : NO_PROBLEMS
}

function McpTrayContent({ panel }: { panel: MobileStructuredMcpPanel }) {
  // Only a host whose MCP servers are on (it has their page) says a reconnect is still failing.
  const state = useAgentSessionMcpPanel(panel.request, openExternalLink, panel.refreshKey, {
    reconnectFeedback: panel.manage !== null
  })
  const [recheck, setRecheck] = useState(0)
  // Before the agent starts, OCC checks its own servers and signs in to them itself.
  const problems = useOCCMcpProblems(
    panel.occ,
    panel.occ ? uncheckedOCCMcpServerIds(state.servers) : '',
    `${panel.refreshKey}:${recheck}`
  )
  const servers = useMemo(
    () => withOCCMcpProblems(state.servers, problems, panel.occ?.agent ?? ''),
    [panel.occ?.agent, state.servers, problems]
  )
  const [signingIn, setSigningIn] = useState<McpSignInTarget | null>(null)
  // On a remote workspace server, name that server in the sign-in sheet instead of the paired desktop.
  const workspaceServer = useContext(WorkspaceServerContext)
  const serverName = workspaceServer?.name?.trim() ?? ''
  const pairedHostName = useMcpHostName(signingIn && !serverName ? (panel.occ?.hostId ?? '') : '')
  const hostName = serverName || pairedHostName
  const readAgain = state.retry
  const signInWithOCC = useCallback((server: AgentSessionMcpServer) => {
    if (server.occ?.url) {
      setSigningIn({ id: server.occ.id, name: server.name, detail: server.occ.url })
    }
  }, [])
  const window = useWindowDimensions()
  const { allocationHeight } = useMobileNativeChatLowerGeometry()
  const visibleHeight = allocationHeight ? Math.min(window.height, allocationHeight) : window.height
  return (
    <>
      <MobileNativeChatMcpPanel
        {...state}
        servers={servers}
        {...(panel.occ ? { signInWithOCC } : {})}
        run={(operation) => void state.run(operation)}
        retry={() => void state.retry()}
        openUrl={openExternalLink}
        onClose={panel.close}
        onManage={panel.manage}
        agentLabel={panel.agentLabel}
        listMaxHeight={Math.round(
          visibleHeight *
            (servers.some((server) => server.source === OCC_MCP_SOURCE)
              ? LIST_SHARE_WITH_OCC
              : LIST_SHARE)
        )}
      />
      <MobileMcpSignInSheet
        client={panel.occ?.client ?? null}
        server={signingIn}
        hostName={hostName}
        online={panel.occ?.online ?? false}
        onClose={() => setSigningIn(null)}
        onSignedIn={() => {
          setSigningIn(null)
          setRecheck((count) => count + 1)
          void readAgain()
        }}
      />
    </>
  )
}

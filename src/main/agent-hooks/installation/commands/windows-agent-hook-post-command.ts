import type { AgentHookSource } from '../../../../shared/agent-hook-listener/transport/agent-hook-relay'

/** Extra form lines precede payload@- and must end with ` ^`. */
export function buildWindowsAgentHookPostCommand(
  source: AgentHookSource | { delayedExpansion: AgentHookSource; stdinFile?: string },
  extraFormLines: readonly string[] = []
): string {
  const delayed = typeof source === 'object'
  const delimiter = delayed ? '!' : '%'
  const sourceName = delayed ? source.delayedExpansion : source
  const stdinPrefix = delayed && source.stdinFile ? `<"${source.stdinFile}" ` : ''
  const env = (name: string): string => `${delimiter}${name}${delimiter}`
  const invoke = (authArg: string): string =>
    [
      `  ${stdinPrefix}"${env('SystemRoot')}\\System32\\curl.exe" -sS -X POST "http://127.0.0.1:${env('OCC_AGENT_HOOK_PORT')}/hook/${sourceName}" ^`,
      '    --connect-timeout 0.5 --max-time 1.5 ^',
      '    -H "Content-Type: application/x-www-form-urlencoded" ^',
      `    ${authArg} ^`,
      `    --data-urlencode "paneKey=${env('OCC_PANE_KEY')}" ^`,
      `    --data-urlencode "tabId=${env('OCC_TAB_ID')}" ^`,
      `    --data-urlencode "launchToken=${env('OCC_AGENT_LAUNCH_TOKEN')}" ^`,
      `    --data-urlencode "worktreeId=${env('OCC_WORKTREE_ID')}" ^`,
      `    --data-urlencode "env=${env('OCC_AGENT_HOOK_ENV')}" ^`,
      `    --data-urlencode "version=${env('OCC_AGENT_HOOK_VERSION')}" ^`,
      ...extraFormLines.map((line) => `  ${line}`),
      '    --data-urlencode "payload@-" >nul 2>nul'
    ].join('\r\n')
  // Avoid PowerShell startup; qualify curl to prevent repo-local payload interception.
  return [
    'set "OCC_HOOK_CURL_CFG="',
    `if defined OCC_AGENT_HOOK_CURL_CONFIG if exist "${env('OCC_AGENT_HOOK_CURL_CONFIG')}" set "OCC_HOOK_CURL_CFG=${env('OCC_AGENT_HOOK_CURL_CONFIG')}"`,
    'if defined OCC_HOOK_CURL_CFG (',
    invoke(`-K "${env('OCC_HOOK_CURL_CFG')}"`),
    ') else (',
    invoke(`-H "X-OCC-Agent-Hook-Token: ${env('OCC_AGENT_HOOK_TOKEN')}"`),
    ')'
  ].join('\r\n')
}

// curl.exe avoids PowerShell startup and code-page corruption of UTF-8 payloads.
export function buildWindowsAgentHookCurlPostCommand(source: AgentHookSource): string {
  const invoke = (authArg: string): string =>
    [
      '  "%SystemRoot%\\System32\\curl.exe" -sS -X POST',
      `"http://127.0.0.1:%OCC_AGENT_HOOK_PORT%/hook/${source}"`,
      '--connect-timeout 0.5 --max-time 1.5',
      '-H "Content-Type: application/x-www-form-urlencoded"',
      authArg,
      '--data-urlencode "paneKey=%OCC_PANE_KEY%"',
      '--data-urlencode "tabId=%OCC_TAB_ID%"',
      '--data-urlencode "launchToken=%OCC_AGENT_LAUNCH_TOKEN%"',
      '--data-urlencode "worktreeId=%OCC_WORKTREE_ID%"',
      '--data-urlencode "env=%OCC_AGENT_HOOK_ENV%"',
      '--data-urlencode "version=%OCC_AGENT_HOOK_VERSION%"',
      '--data-urlencode "payload@-"',
      '>nul 2>&1'
    ].join(' ')
  return [
    'set "OCC_HOOK_CURL_CFG="',
    'if defined OCC_AGENT_HOOK_CURL_CONFIG if exist "%OCC_AGENT_HOOK_CURL_CONFIG%" set "OCC_HOOK_CURL_CFG=%OCC_AGENT_HOOK_CURL_CONFIG%"',
    'if defined OCC_HOOK_CURL_CFG (',
    invoke('-K "%OCC_HOOK_CURL_CFG%"'),
    ') else (',
    invoke('-H "X-OCC-Agent-Hook-Token: %OCC_AGENT_HOOK_TOKEN%"'),
    ')'
  ].join('\r\n')
}

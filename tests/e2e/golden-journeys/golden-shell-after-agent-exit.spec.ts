import { test } from '../desktop/electron-fixtures/occ-app'
import { expect } from '@stablyai/playwright-test'
import {
  configureGoldenStubAgent,
  getGoldenStubAgentLaunchEnv,
  GOLDEN_STUB_EXIT_MARKER,
  launchGoldenStubAgentFromNewTab
} from './golden-stub-agent'
import {
  ensureTerminalVisible,
  waitForActiveWorktree,
  waitForSessionReady
} from '../desktop/renderer-probes/store'
import { waitForRestoredTerminalInputReady } from '../terminal/readiness/restored-terminal-input-readiness'
import { focusActiveTerminalInput, waitForActivePanePtyId } from '../terminal/input/terminal'
import { waitForTerminalOutput } from '../terminal/layout/terminal-pane-operations'
import { createTerminalTabFromMenu } from '../terminal/layout/terminal-tab-menu'

test.use({ launchEnv: getGoldenStubAgentLaunchEnv() })

// Split the marker so terminal input echo cannot impersonate successful shell execution.
function buildSplitMarkerEcho(prefix: string, suffix: string): { command: string; marker: string } {
  const command =
    process.platform === 'win32'
      ? `Write-Output ('${prefix}' + '${suffix}')`
      : `echo "${prefix}""${suffix}"`
  return { command, marker: `${prefix}${suffix}` }
}

test('opens a clean live shell after an agent exits', async ({ occPage }) => {
  await waitForSessionReady(occPage)
  await waitForActiveWorktree(occPage)
  await ensureTerminalVisible(occPage)
  await configureGoldenStubAgent(occPage)
  await launchGoldenStubAgentFromNewTab(occPage)

  await occPage.keyboard.type('exit')
  await occPage.keyboard.press('Enter')
  await waitForTerminalOutput(occPage, GOLDEN_STUB_EXIT_MARKER, 15_000)

  const tabsBeforeShell = await occPage.locator('[data-testid="sortable-tab"]').count()
  await createTerminalTabFromMenu(occPage)
  await expect(occPage.locator('[data-testid="sortable-tab"]')).toHaveCount(tabsBeforeShell + 1)
  const shellPtyId = await waitForActivePanePtyId(occPage)
  // A bound pane can precede transport readiness; wait or marker keystrokes may be dropped.
  expect(await waitForRestoredTerminalInputReady(occPage, shellPtyId)).toBe(true)

  const afterAgent = buildSplitMarkerEcho('after-', 'agent')
  await focusActiveTerminalInput(occPage)
  await occPage.keyboard.type(afterAgent.command)
  await occPage.keyboard.press('Enter')
  await waitForTerminalOutput(occPage, afterAgent.marker, 15_000)

  const afterShiftEnter = buildSplitMarkerEcho('after-shift-', 'enter')
  await occPage.keyboard.press('Shift+Enter')
  await occPage.keyboard.type(afterShiftEnter.command)
  await occPage.keyboard.press('Enter')
  await waitForTerminalOutput(occPage, afterShiftEnter.marker, 15_000)
  await expect(occPage.locator('[data-testid="sortable-tab"]')).toHaveCount(tabsBeforeShell + 1)
})

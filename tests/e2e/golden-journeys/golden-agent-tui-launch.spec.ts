import { test } from '../desktop/electron-fixtures/occ-app'
import { expect } from '@stablyai/playwright-test'
import {
  configureGoldenStubAgent,
  getGoldenStubAgentLaunchEnv,
  launchGoldenStubAgentFromNewTab
} from './golden-stub-agent'
import {
  ensureTerminalVisible,
  waitForActiveWorktree,
  waitForSessionReady
} from '../desktop/renderer-probes/store'
import { focusActiveTerminalInput } from '../terminal/input/terminal'
import { getTerminalContent } from '../terminal/layout/terminal-pane-identity'

test.use({ launchEnv: getGoldenStubAgentLaunchEnv() })

test('launches an agent TUI with a live multiline composer', async ({ occPage }) => {
  await waitForSessionReady(occPage)
  await waitForActiveWorktree(occPage)
  await ensureTerminalVisible(occPage)
  await configureGoldenStubAgent(occPage)
  await launchGoldenStubAgentFromNewTab(occPage)

  const activeTab = occPage.locator('[data-testid="sortable-tab"][data-active="true"]')
  await expect(activeTab).toHaveAttribute('data-tab-title', /Codex|Golden Stub Agent/i)

  await focusActiveTerminalInput(occPage)
  await occPage.keyboard.type('hello from e2e')
  await occPage.keyboard.press('Shift+Enter')
  await occPage.keyboard.type('second line')

  await expect
    .poll(() => getTerminalContent(occPage), { timeout: 10_000 })
    .toContain('> hello from e2e\r\n  second line')
  expect(await getTerminalContent(occPage)).not.toContain('GOLDEN_STUB_AGENT_SUBMITTED')
})

import { expect, test } from '@stablyai/playwright-test'
import { LAYOUT_INTENTS_RUNTIME_CAPABILITY } from '../../src/shared/workspace-layout/published-layout/layout-intents-capability'
import {
  cliClient,
  occdNodeExecutable,
  startHeadlessOracleHost,
  type HeadlessHostKind
} from './helpers/headless-layout-oracle-hosts'

// What a desktop on the new layout path passes to every process it starts; an empty value is unset.
const DESKTOP_ON_ENV = { OCC_LAYOUT_OWNER: 'main', OCC_LAYOUT_OWNER_RESOLVED: 'main' }

async function advertisesLayoutIntents(
  kind: HeadlessHostKind,
  serverSetting: string
): Promise<boolean> {
  const host = await startHeadlessOracleHost(kind, {
    extraEnv: { ...DESKTOP_ON_ENV, OCC_SERVER_LAYOUT_OWNER: serverSetting }
  })
  try {
    const status = await cliClient(host).call<{ capabilities?: string[] }>('status.get')
    const capabilities = status.result.capabilities ?? []
    expect(capabilities.length).toBeGreaterThan(0)
    return capabilities.includes(LAYOUT_INTENTS_RUNTIME_CAPABILITY)
  } finally {
    await host.dispose()
  }
}

for (const kind of ['occd', 'electron'] as const) {
  test(`a desktop on the new layout path never flips the ${kind} server it starts`, async () => {
    test.skip(
      kind === 'occd' && !occdNodeExecutable(),
      'out/occd is not built (pnpm build:occd)'
    )
    test.setTimeout(240_000)
    expect(await advertisesLayoutIntents(kind, '')).toBe(false)
    // The server's own setting still turns it on, so the absence above is the setting, not the probe.
    expect(await advertisesLayoutIntents(kind, 'main')).toBe(true)
  })
}

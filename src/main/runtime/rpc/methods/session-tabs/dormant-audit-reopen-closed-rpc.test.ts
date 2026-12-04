import { describe, expect, it, vi } from 'vitest'
import { OCC_LAYOUT_OWNER_IS_MAIN } from '../../../../../shared/workspace-layout/layout-owner-switch'
import { SESSION_TAB_CLOSE_METHODS } from './session-tab-close-methods'
import { EXECUTION_HOST_METHODS } from '../../server/runtime-rpc-mobile-method-routing'

vi.mock('../../../../../shared/workspace-layout/layout-owner-switch', () => ({
  OCC_LAYOUT_OWNER_IS_MAIN: false
}))

describe('switch-off parity: session.tabs.reopenClosed RPC registration', () => {
  it('does not register or route session.tabs.reopenClosed when OCC_LAYOUT_OWNER_IS_MAIN is false', () => {
    expect(OCC_LAYOUT_OWNER_IS_MAIN).toBe(false)
    expect(SESSION_TAB_CLOSE_METHODS.some((m) => m.name === 'session.tabs.reopenClosed')).toBe(
      false
    )
    expect([...EXECUTION_HOST_METHODS]).not.toContain('session.tabs.reopenClosed')
  })
})

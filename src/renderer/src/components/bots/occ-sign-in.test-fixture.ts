// This window's OCC account, signed in or out, for tests and screenshots of what waits on sign-in.
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import type { OCCProfileAuthStatus } from '../../../../shared/occ-profiles/occ-profiles'
import type { NativeChatBotKickoffView } from '../native-chat/native-chat-bot-kickoff-view'

export const OCC_CONNECTED: OCCProfileAuthStatus = {
  activeProfileId: 'p1',
  configured: true,
  state: 'connected',
  persistence: 'encrypted'
}
export const OCC_SIGNED_OUT: OCCProfileAuthStatus = { ...OCC_CONNECTED, state: 'local' }

/** Sign in as the browser would finish it: `before` runs, then the window is signed in. */
export function occSignIn(before?: () => unknown): AppState['connectCurrentOCCProfile'] {
  return async () => {
    await before?.()
    useAppStore.setState({ occProfileAuthStatus: OCC_CONNECTED })
    return { status: 'connected', auth: OCC_CONNECTED, activeProfileId: 'p1', profiles: [] }
  }
}

/** A bot chat that takes every send. */
export function chatTakingSends(
  send: (text: string) => Promise<boolean>
): NativeChatBotKickoffView {
  return {
    live: false,
    send,
    sendBlockedReason: () => undefined,
    bot: null,
    sessionId: 'chat-1',
    firstScreen: null,
    firstKickoffId: null
  }
}

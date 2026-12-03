import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createOCCBridgePageTransport,
  readOCCBridgePageChannel,
  type OCCBridgePageChannel
} from './occ-bridge-page-channel'

function installChannel(channel: unknown, name: 'occBridge' | 'orcaBridge' = 'occBridge'): void {
  Object.defineProperty(globalThis, name, { value: channel, configurable: true })
}

function createChannel(): OCCBridgePageChannel {
  return { postMessage: vi.fn(), onmessage: null }
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'occBridge')
  Reflect.deleteProperty(globalThis, 'orcaBridge')
})

describe('the page channel the shell installs', () => {
  it('is absent in a browser, which is a page the bundle still has to open', () => {
    expect(readOCCBridgePageChannel()).toBeNull()
  })

  it('refuses a global of another shape rather than posting into it', () => {
    installChannel({ postMessage: 'not a function', onmessage: null })
    expect(readOCCBridgePageChannel()).toBeNull()
  })

  it('reads the installed object itself, so the page posts through the real sink', () => {
    const channel = createChannel()
    installChannel(channel)
    expect(readOCCBridgePageChannel()).toBe(channel)
  })

  it('falls back to the upstream orcaBridge that released shells inject, so fork pages run on stock hosts', () => {
    const channel = createChannel()
    installChannel(channel, 'orcaBridge')
    expect(readOCCBridgePageChannel()).toBe(channel)
  })

  it('prefers occBridge when both generations are installed', () => {
    const forked = createChannel()
    const stock = createChannel()
    installChannel(forked)
    installChannel(stock, 'orcaBridge')
    expect(readOCCBridgePageChannel()).toBe(forked)
  })

  it('binds onmessage through the transport and unbinds on dispose', () => {
    const channel = createChannel()
    const handler = vi.fn()
    const transport = createOCCBridgePageTransport(channel)
    const dispose = transport.onMessage(handler)
    transport.send('{"x":1}')
    expect(channel.postMessage).toHaveBeenCalledWith('{"x":1}')
    channel.onmessage?.({ data: '{"y":2}' })
    expect(handler).toHaveBeenCalledWith('{"y":2}')
    dispose()
    expect(channel.onmessage).toBeNull()
  })
})

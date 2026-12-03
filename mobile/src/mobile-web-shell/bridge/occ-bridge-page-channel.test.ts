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
})

describe('the page channel as a client transport', () => {
  it('posts what the client sends', () => {
    const channel = createChannel()
    createOCCBridgePageTransport(channel).send('{"v":1}')
    expect(channel.postMessage).toHaveBeenCalledWith('{"v":1}')
  })

  it('hands the client the frame off the event, and gives the slot back', () => {
    const channel = createChannel()
    const handler = vi.fn()
    const release = createOCCBridgePageTransport(channel).onMessage(handler)
    channel.onmessage?.({ data: '{"v":1,"type":"init"}' })
    expect(handler).toHaveBeenCalledWith('{"v":1,"type":"init"}')
    release()
    expect(channel.onmessage).toBeNull()
  })
})

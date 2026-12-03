import type { BridgeRpcClientOptions } from '../client-state/bridge-rpc-client-contract'

// Expose only postMessage/onmessage, the common surface of Android’s injected listener and Swift’s document-start installer; the page cannot address the wider WebView.
export type OCCBridgePageChannel = {
  postMessage: (json: string) => void
  onmessage: ((event: { data: string }) => void) | null
}

// No channel is valid in a browser or bridge-disabled WebView; let the caller substitute rather than throw.
export function readOCCBridgePageChannel(): OCCBridgePageChannel | null {
  const scope: typeof globalThis & {
    occBridge?: OCCBridgePageChannel
    orcaBridge?: OCCBridgePageChannel
  } = globalThis
  // 兼容两种注入命名：fork 页面构建自 occ 源码（occBridge），而已发布的上游 Orca 官方壳注入 orcaBridge；
  // 页面必须绑定任一命名才能在官方宿主上发出 page-ready，否则 shell 判 page-ready-deadline 并拉黑该构建。
  // 注意：occ-sync.sh 重新生成树会把上游的 orcaBridge 改名为 occBridge，本 fallback 必须保留（见 SYNC.md 常见失败）。
  const channel = scope.occBridge ?? scope.orcaBridge
  if (channel === undefined || typeof channel.postMessage !== 'function') {
    return null
  }
  return channel
}

// One onmessage slot requires one page client; a second would silently steal the first client’s frames.
export function createOCCBridgePageTransport(
  channel: OCCBridgePageChannel
): Pick<BridgeRpcClientOptions, 'send' | 'onMessage'> {
  return {
    send: (json) => {
      channel.postMessage(json)
    },
    onMessage: (handler) => {
      channel.onmessage = (event) => {
        handler(event.data)
      }
      return () => {
        channel.onmessage = null
      }
    }
  }
}

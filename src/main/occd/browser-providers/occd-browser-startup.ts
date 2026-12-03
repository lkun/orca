import { BrowserError } from '../../browser/browser-error'
import { BROWSER_UNAVAILABLE_ERROR_CODE } from '../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import type { RuntimeBrowserCommands } from '../../runtime/browser/commands/browser-commands'
import {
  browserUnavailableError,
  setRuntimeBrowserCommandsFactory
} from '../../runtime/browser/installation/runtime-browser-commands-factory'
import {
  resolveOCCdBrowserProvider,
  type OCCdBrowserProvider,
  type OCCdBrowserProviderOptions
} from './occd-browser-provider'
import { occdClientPageCommand } from './occd-client-page-commands'
import { explainMissingEngineTab } from './occd-hidden-engine-refusal'

/** Discover browsers asynchronously so authorization UI cannot block core RPC readiness. */
export function startOCCdBrowserProvider(options: OCCdBrowserProviderOptions): {
  ready: Promise<void>
  stop(): Promise<void>
} {
  const controller = new AbortController()
  let provider: OCCdBrowserProvider | null = null
  let startupError: unknown
  let stopping: Promise<void> | undefined
  const engineAvailable = (): boolean => !controller.signal.aborted && !!provider?.isAvailable()
  setRuntimeBrowserCommandsFactory(
    (host) => {
      let commands: RuntimeBrowserCommands | undefined
      const target: RuntimeBrowserCommands = Object.create(null)
      return new Proxy(target, {
        get: (_target, property) => {
          if (property === 'then' || typeof property !== 'string') {
            return undefined
          }
          const forward = (args: unknown[], name: string = property): unknown => {
            if (!engineAvailable() || !provider) {
              throw browserUnavailableError()
            }
            const engine = (commands ??= provider.factory(host))
            return explainMissingEngineTab(host, () => callBrowserCommand(engine, name, args))
          }
          return (
            occdClientPageCommand(host, property, forward, engineAvailable) ??
            ((...args: unknown[]) => forward(args))
          )
        }
      })
    },
    {
      supportsEngineCapability: (capability) =>
        provider?.supportsEngineCapability?.(capability) === true,
      identity: () => provider?.identity?.() ?? null,
      headless: true,
      clientHostingWithoutEngine: true,
      // occd lists its engine's profiles, but a desktop-hosted page can only take Default (occdBrowserProfileId refuses the rest).
      limitsClientPagesToDefaultProfile: true,
      isAvailable: engineAvailable
    }
  )
  const ready = Promise.resolve()
    .then(() => resolveOCCdBrowserProvider({ ...options, signal: controller.signal }))
    .then(
      // The factory still serves desktop-hosted pages when no engine provider resolves.
      (resolved) => {
        provider = resolved
      },
      (error: unknown) => {
        startupError = error
        if (!controller.signal.aborted) {
          console.warn('[occd] Browser startup failed:', error)
        }
      }
    )
  return {
    ready,
    stop: () => {
      controller.abort()
      stopping ??= ready.then(async () => {
        await provider?.stop()
        // Resolver errors may include failed cleanup of partially started providers.
        if (startupError) {
          throw startupError
        }
      })
      return stopping
    }
  }
}

type BrowserCommandMember = (this: RuntimeBrowserCommands, ...args: unknown[]) => unknown

function isBrowserCommandMember(value: unknown): value is BrowserCommandMember {
  return typeof value === 'function'
}

function callBrowserCommand(
  commands: RuntimeBrowserCommands,
  name: string,
  args: unknown[]
): unknown {
  const member: unknown = name in commands ? commands[name] : undefined
  if (!isBrowserCommandMember(member)) {
    throw new BrowserError(BROWSER_UNAVAILABLE_ERROR_CODE, `Unknown browser command: ${name}`)
  }
  return member.call(commands, ...args)
}

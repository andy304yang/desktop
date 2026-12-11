/**
 * Browser UI renderer. It installs the slot renderer after its Cordis
 * dependencies activate and exposes the mount operation used by the web boot
 * kernel after the complete client roster settles.
 */
import { Component, createElement, useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, hydrateRoot, type Root } from 'react-dom/client'
import type { Context } from '@deepseek-ai/cordis'
import type { StoredEntry } from '@deepseek-ai/dsh-client-ui-slots'
import { createSlotRenderer, entryKeyOf } from './scoped-slots.tsx'
import { buildRenderApp } from './app.tsx'
import { workspaceLoadingLabel } from './locales.ts'
import { SlotRegistry } from './registry.ts'

export { SlotRegistry } from './registry.ts'
export type { RootOwnerProps } from './registry.ts'

export type {
  ChainRenderOpts, HostObservable, RenderOpts, SnapshotSelectorHook, SlotRenderer,
  ScopedStandardSourceBinding, SlotRendererHost, SlotScopeAdapter,
  StandardSourceBinding, StoreInstanceLike,
} from '@deepseek-ai/dsh-client-ui-slots'

/** Mount operation exposed to the framework-free boot kernel. */
export interface UiRendererService {
  /**
   * Mount the assembled application into the supplied element.
   * @param container - Application mount point.
   * @param onRendered - Reports when the workspace subtree commits or leaves the page.
   * @returns Disposer that unmounts the React root.
   */
  mount: (container: HTMLElement, onRendered?: (visible: boolean) => void) => () => void
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * An ordinary Slot declaration or entry registration set changed. Factory
     * definitions publish through `subscribeFactory()` instead.
     * @mode emit
     * @param key - mutated SlotMap key.
     */
    'slots/changed'(key: string): void
  }
  interface Context {
    /** Renderer-owned UI composition registry. */
    slots: SlotRegistry
    /** Mount face provided after the UI renderer activates. */
    uiRenderer: UiRendererService
  }
}

/** Services required before application assembly. */
export const inject: string[] = []

interface BootSnapshot {
  className: string
  html: string
}

/** Hydrate the kernel-owned loading DOM before replacing it with the application. */
function BootHandoff(props: { workspace: ReactNode; boot: BootSnapshot }): ReactNode {
  const [ready, setReady] = useState(false)
  useLayoutEffect(() => { setReady(true) }, [])
  if (ready) return props.workspace
  return createElement('div', {
    className: props.boot.className,
    'data-dsh-boot': '',
    dangerouslySetInnerHTML: { __html: props.boot.html },
  })
}

function subscribeDocumentLanguage(listener: () => void): () => void {
  const observer = new MutationObserver(listener)
  observer.observe(document.documentElement, { attributeFilter: ['lang'] })
  return () => { observer.disconnect() }
}

function WorkspaceProgress(): ReactNode {
  const label = useSyncExternalStore(subscribeDocumentLanguage, workspaceLoadingLabel)
  return createElement('progress', { 'data-slot': 'root', 'aria-busy': true, 'aria-label': label })
}

interface WorkspaceProps {
  slots: SlotRegistry
  app: () => ReactNode
  onRendered: ((visible: boolean) => void) | undefined
}

/** The application boundary also contains assembly errors propagated by individual slot boundaries. */
class WorkspaceBoundary extends Component<WorkspaceProps & { entry: StoredEntry }, { failed: boolean }> {
  override state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } { return { failed: true } }

  override componentDidCatch(error: unknown): void {
    this.props.slots.reportRootError(this.props.entry, error)
  }

  override render(): ReactNode {
    return this.state.failed ? null : createElement(WorkspaceContent, this.props)
  }
}

function WorkspaceContent({ app, onRendered }: WorkspaceProps): ReactNode {
  useLayoutEffect(() => {
    onRendered?.(true)
    return () => { onRendered?.(false) }
  }, [onRendered])
  return app()
}

/** Keep listening even while the previous root is absent or retired. */
function WorkspaceRoot(props: WorkspaceProps): ReactNode {
  const source = props.slots.workspaceRoot
  const entry = useSyncExternalStore(source.subscribe, source.getSnapshot)
  return entry
    ? createElement(WorkspaceBoundary, { ...props, entry, key: entryKeyOf(entry) })
    : createElement(WorkspaceProgress)
}

/** Mount React while preserving the framework-free boot DOM through hydration. */
function mountApp(container: HTMLElement, props: WorkspaceProps): Root {
  const workspace = createElement(WorkspaceRoot, props)
  const boot = container.querySelector<HTMLElement>(':scope > [data-dsh-boot]')
  if (boot !== null) {
    return hydrateRoot(container, createElement(BootHandoff, {
      workspace,
      boot: { className: boot.className, html: boot.innerHTML },
    }))
  }
  const root = createRoot(container)
  flushSync(() => { root.render(workspace) })
  return root
}

/**
 * Install the slot renderer and provide the application mount face.
 * @param ctx - Plugin context.
 */
export function apply(ctx: Context): void {
  const slots = new SlotRegistry(ctx)
  slots.install(createSlotRenderer())
  ctx.reflect.provide('uiRenderer', {
    mount: (container: HTMLElement, onRendered?: (visible: boolean) => void): (() => void) => {
      const root = mountApp(container, { app: buildRenderApp({ ctx }), slots, onRendered })
      return () => { root.unmount() }
    },
  })
}

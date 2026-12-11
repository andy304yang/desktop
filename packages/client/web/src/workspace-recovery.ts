/** Post-boot recovery must also work when the renderer itself failed to activate. */
import type { Context } from '@deepseek-ai/cordis'
import type { ClientEntries } from '@deepseek-ai/dsh-client-modules/client'
import { FIBER_STATE } from './loader-status.ts'
import { workspaceRecoveryLabels } from './locales.ts'
import css from './boot-page.module.css'

/** Workspace rendering state observed by the recovery controls. */
export type WorkspaceMountState = 'unmounted' | 'waiting' | 'rendered'

// These entries provide the renderer, the root slot and the session scope it consumes.
const workspaceOwners = [
  '@deepseek-ai/dsh-client-ui-renderer',
  '@deepseek-ai/dsh-client-ui-layout',
  '@deepseek-ai/dsh-client-ui-session',
]

/** Walk only missing or inactive providers; a failed download can leave the old provider active. */
function blockedWorkspaceEntries(ctx: Context): Set<string> {
  const rows = new Map(ctx.modules.manifest.plugins.map(row => [row.id, row]))
  const active = new Set([...ctx.loader.entries()]
    .filter(entry => entry.fiber?.state === FIBER_STATE.ACTIVE).map(entry => entry.options.name))
  const blocked = new Set<string>()
  function visit(id: string): void {
    const row = rows.get(id)
    if (!row || active.has(id) || blocked.has(id)) return
    blocked.add(id)
    for (const dependency of row.inject) visit(dependency)
  }
  workspaceOwners.forEach(visit)
  return blocked
}

/**
 * Show a retry action outside the renderer while a required entry blocks the workspace.
 * @param ctx - Root context that owns the mounted page.
 * @param container - Mount point retained by the renderer.
 * @param entries - Page-local synchronization state and retry action.
 * @returns Mount lifecycle callback. While the renderer is absent the shell owns the loading indicator.
 */
export function installWorkspaceRecovery(
  ctx: Context, container: HTMLElement, entries: ClientEntries,
): (state: WorkspaceMountState) => void {
  const doc = container.ownerDocument
  const panel = doc.createElement('div')
  panel.className = `${css.boot} ${css.recovery}`
  const card = doc.createElement('div')
  card.className = css.card ?? ''
  const message = doc.createElement('div')
  message.setAttribute('role', 'alert')
  const retry = doc.createElement('button')
  retry.type = 'button'
  retry.onclick = () => {
    if (entries.state.getSnapshot().syncing) return
    const slots = ctx.get('slots')
    if (slots?.rootRenderFailure !== undefined && !entries.state.getSnapshot().failures.length) {
      slots.retryRootRendering()
      return
    }
    void entries.retry().then(() => { ctx.get('slots')?.retryRootRendering() }).catch((error: unknown) => { ctx.logger.error(error) })
  }
  const progress = doc.createElement('progress')
  progress.setAttribute('aria-busy', 'true')
  card.append(progress, message, retry)
  panel.append(card)
  let state: WorkspaceMountState = 'unmounted'
  let disposed = false
  function update(): void {
    if (disposed) return
    const { failures, syncing } = entries.state.getSnapshot()
    const slots = ctx.get('slots')
    const root = slots?.workspaceRoot.getSnapshot()
    const visible = state === 'rendered' && Boolean(root)
    entries.setWorkspaceRendered(visible)
    if (visible) {
      panel.remove()
      return
    }
    const blocked = failures.length ? blockedWorkspaceEntries(ctx) : undefined
    const failure = failures.find(({ id }) => blocked?.has(id))?.message ?? slots?.rootRenderFailure
    // When mounted, the renderer supplies progress while its root slot is pending.
    if (failure === undefined && state !== 'unmounted') {
      // Keep the focused retry button alive between re-election and the React commit.
      if (root && panel.isConnected && !retry.hidden) return
      panel.remove()
      return
    }
    const [loading, title, action, pending] = workspaceRecoveryLabels(doc.documentElement.lang)
    progress.hidden = failure !== undefined
    progress.setAttribute('aria-label', loading)
    message.hidden = failure === undefined
    retry.hidden = failure === undefined
    const detail = failure === undefined ? '' : `${title} ${failure}`
    if (message.textContent !== detail) message.textContent = detail
    retry.textContent = syncing ? pending : action
    retry.setAttribute('aria-disabled', String(syncing))
    retry.setAttribute('aria-busy', String(syncing))
    if (panel.parentNode === null) container.before(panel)
  }
  ctx.effect(() => {
    const unsubscribe = entries.state.subscribe(update)
    const language = new MutationObserver(update)
    language.observe(doc.documentElement, { attributeFilter: ['lang'] })
    return () => {
      disposed = true
      unsubscribe()
      language.disconnect()
      panel.remove()
    }
  }, 'web boot: workspace recovery')
  return (value) => { state = value; update() }
}

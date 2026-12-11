/**
 * Application mount through a dependency fiber, so replacing `uiRenderer`
 * remounts the application. Shared by `AppWebEntry` and the test carrier.
 * @module @deepseek-ai/dsh-client-web/src/mount
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { installWorkspaceRecovery, type WorkspaceMountState } from './workspace-recovery.ts'

/**
 * Mount the UI renderer into `container` through a dependency fiber on
 * `uiRenderer`: the mount effect installs when the service is provided and
 * reinstalls when it is replaced.
 * @param ctx - booted root Context.
 * @param container - application mount point.
 * @returns resolves once the dependency fiber exists; with `uiRenderer`
 * already provided (as after `bootClient`) the mount effect is installed by
 * then, otherwise it installs when the service arrives.
 */
export async function mountClient(ctx: Context, container: HTMLElement): Promise<void> {
  const entries = ctx.get('modules')?.entries
  const recovery = entries && installWorkspaceRecovery(ctx, container, entries)
  await ctx.inject(['uiRenderer'], (scope) => {
    scope.effect(() => {
      let state: WorkspaceMountState = 'waiting'
      const update = () => recovery?.(state)
      const unmount = recovery
        ? scope.uiRenderer.mount(container, (visible) => { state = visible ? 'rendered' : 'waiting'; update() })
        : scope.uiRenderer.mount(container)
      update()
      const unsubscribe = recovery && scope.get('slots')?.workspaceRoot.subscribe(update)
      return () => {
        unsubscribe?.()
        unmount()
        recovery?.('unmounted')
      }
    }, 'web boot: application mount')
  })
}

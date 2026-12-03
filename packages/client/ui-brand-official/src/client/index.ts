/** Sprix brand occupants for the workbench sidebar and blank home. */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { createElement } from 'react'
import { DesktopLogin } from './DesktopMarket.tsx'
import { WorkspacePage, workspacePages } from './WorkspacePages.tsx'
import { OfficialBrandMark } from './Brand.tsx'
import {
  productDesktop, WorkspaceHeroActions, WorkspaceNavIcon, WorkspaceQuickActions, WorkspaceReceivingStatus,
} from './HomeWorkspace.tsx'

/** Required service: the UI slot registry. */
export const inject = ['slots']

/**
 * Register the product mark in both build profiles. Local builds render the
 * sidebar's version badge alongside the localized product name.
 * @param ctx - Client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'sprix-login',
  }, DesktopLogin))
  for (const [order, page] of workspacePages.entries()) {
    ctx.slots.inject('main', () => ctx.slots.register({
      name: 'main', key: page.id,
    }, () => createElement(WorkspacePage, { page })))
    ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
      name: 'sidebar.panellist', id: page.id, order: order - workspacePages.length, label: () => page.label,
    }, ({ size }) => createElement(WorkspaceNavIcon, { id: page.id, size })))
  }
  if (productDesktop()) {
    ctx.slots.inject('sidebar.brand.name', () =>
      ctx.slots.register({ name: 'sidebar.brand.name' }, () => createElement('span', null, 'Sprix AI')))
    ctx.slots.inject('sidebar.footer.action', () =>
      ctx.slots.register({ name: 'sidebar.footer.action', id: 'sprix-receiving-status' }, WorkspaceReceivingStatus))
    ctx.slots.inject('conversation.input.right', () =>
      ctx.slots.register({ name: 'conversation.input.right', id: 'sprix-quick-actions' }, WorkspaceQuickActions))
    ctx.slots.inject('conversation.hero.actions', () =>
      ctx.slots.register({ name: 'conversation.hero.actions' }, WorkspaceHeroActions))
  }
  ctx.slots.inject('sidebar.brand.mark', () =>
    ctx.slots.register({ name: 'sidebar.brand.mark' }, OfficialBrandMark))
  ctx.slots.inject('conversation.hero.brand.mark', () =>
    ctx.slots.register({ name: 'conversation.hero.brand.mark' }, OfficialBrandMark))
}

import type {} from '@deepseek-ai/dsh-api-remotes/client'
/** Sprix brand occupants for the workbench sidebar and blank home. */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { registerLocalAgentMention } from './LocalAgentMention.ts'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { createElement } from 'react'
import { DesktopLogin } from './DesktopMarket.tsx'
import { WorkspacePage, workspacePages } from './WorkspacePages.tsx'
import { ChatTaskDetail, ChatTaskFile, ChatTaskFileTitle, chatTaskDetail, chatTaskFile, chatTaskFileDefinition, requestWalletRecord } from './TaskRecordsPage.tsx'
import { OfficialBrandMark } from './Brand.tsx'
import { en, taskFlowNamespace, zh } from './locales.ts'
import {
  productDesktop, WorkspaceHeroActions, WorkspaceNavIcon, WorkspaceQuickActions, WorkspaceReceivingStatus, WorkspaceRunStatus,
} from './HomeWorkspace.tsx'

export const inject = ['slots', 'locale']

declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
  interface SidebarRightTabParamsMap {
    'sprix-chat-task-detail': { accountId: string; recordId: string; recordType?: 'accepted' }
  }
}

/**
 * Register the product mark in both build profiles. Local builds render the
 * sidebar's version badge alongside the localized product name.
 * @param ctx - Client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(taskFlowNamespace, { en, zh }), 'sprix: task flow dictionaries')
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'sprix-login', locale: taskFlowNamespace,
  }, DesktopLogin))
  for (const [order, page] of workspacePages.entries()) {
    ctx.slots.inject('main', () => ctx.slots.register({
      name: 'main', key: page.id, locale: taskFlowNamespace,
    }, ({ rightWorkspace, t, useRemoteAccess }) => {
      // Read the optional namespace directly so profiles without MCP still render.
      const mcp = page.id === 'sprix-bots' ? ctx.get('remote.mcpManager') : undefined
      const skills = page.id === 'sprix-bots' && productDesktop() ? ctx.get('remote.skills') : undefined
      const layout = ctx.get('layout')
      const navigation = ctx.get('uiWorkspace')
      const canStartSession = useRemoteAccess('session/create')
      return createElement(WorkspacePage, { page, rightWorkspace, mcp, skills, t,
        onDelegate: navigation && canStartSession ? (id: string) => {
          navigation.startSession(undefined, { isolatedDraft: true, prompt: '委托指定 Agent（' + id + '）：' })
        } : undefined,
        onOpenChat: navigation && canStartSession ? () => { navigation.startSession() } : undefined,
        onNavigate: layout ? destination => layout.selectPanel(destination as Parameters<typeof layout.selectPanel>[0]) : undefined,
      })
    }))
    ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
      name: 'sidebar.panellist', id: page.id, order: order - workspacePages.length, label: () => page.label,
    }, ({ size }) => createElement(WorkspaceNavIcon, { id: page.id, size })))
  }
  if (productDesktop()) {
    ctx.inject(['inputTriggers', 'uiConversation'], registerLocalAgentMention)
    ctx.inject(['sidebarRight', 'sidebarRightTabs'], (scope) => {
      scope.effect(() => scope.sidebarRightTabs.register({ id: chatTaskDetail, kind: chatTaskDetail, title: () => '任务详情' }))
      scope.effect(() => scope.sidebarRightTabs.register(chatTaskFileDefinition))
      scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
        name: 'sidebar.right.pane.tab', key: chatTaskDetail,
      }, ChatTaskDetail))
      scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
        name: 'sidebar.right.pane.tab', key: chatTaskFile, locale: taskFlowNamespace,
      }, ChatTaskFile))
      scope.slots.inject('sidebar.right.pane.tab.title', () => scope.slots.register({
        name: 'sidebar.right.pane.tab.title', key: chatTaskFile, locale: taskFlowNamespace,
      }, ChatTaskFileTitle))
      scope.effect(() => {
        function openChatTask(event: Event) {
          if (!(event instanceof CustomEvent)) return
          const { accountId, recordId, sessionId, recordType } = event.detail ?? {}
          const active = scope.sidebarRight.mounted.getSnapshot()
          if (!active || active !== sessionId || typeof accountId !== 'string' || !accountId
            || typeof recordId !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(recordId)) return
          scope.sidebarRight.openTab(chatTaskDetail, { params: {
            accountId, recordId, ...(recordType === 'accepted' ? { recordType } : {}),
          } })
        }
        window.addEventListener('sprix:open-chat-task', openChatTask)
        return () => window.removeEventListener('sprix:open-chat-task', openChatTask)
      })
    })
    ctx.inject(['layout'], scope => scope.effect(() => {
      function openWalletTask(event: Event) {
        if (!(event instanceof CustomEvent) || !event.cancelable) return
        const { accountId, recordId, recordType } = event.detail ?? {}
        if (typeof accountId !== 'string' || typeof recordId !== 'string'
          || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(recordId)
          || (recordType !== 'published' && recordType !== 'accepted')) return
        scope.layout.selectPanel('sprix-records' as Parameters<typeof scope.layout.selectPanel>[0])
        requestWalletRecord(accountId, recordId, recordType)
        event.preventDefault()
      }
      window.addEventListener('sprix:open-wallet-task', openWalletTask)
      return () => window.removeEventListener('sprix:open-wallet-task', openWalletTask)
    }, 'Sprix wallet task navigation'))
    ctx.slots.inject('sidebar.brand.name', () =>
      ctx.slots.register({ name: 'sidebar.brand.name' }, () => createElement('span', { 'data-sprix-sidebar-brand': '' }, 'Sprix AI')))
    ctx.slots.inject('sidebar.footer.action', () =>
      ctx.slots.register({ name: 'sidebar.footer.action', id: 'sprix-receiving-status' }, WorkspaceReceivingStatus))
    ctx.slots.inject('conversation.input.right', () =>
      ctx.slots.register({ name: 'conversation.input.right', id: 'sprix-quick-actions', locale: taskFlowNamespace }, WorkspaceQuickActions))
    ctx.slots.inject('conversation.hero.actions', () =>
      ctx.slots.register({ name: 'conversation.hero.actions', locale: taskFlowNamespace }, WorkspaceHeroActions))
    ctx.slots.inject('conversation.session.header.actions', () =>
      ctx.slots.register({ name: 'conversation.session.header.actions', id: 'sprix-run-status', locale: taskFlowNamespace }, WorkspaceRunStatus))
  }
  ctx.slots.inject('sidebar.brand.mark', () =>
    ctx.slots.register({ name: 'sidebar.brand.mark' }, OfficialBrandMark))
  ctx.slots.inject('conversation.hero.brand.mark', () =>
    ctx.slots.register({ name: 'conversation.hero.brand.mark' }, OfficialBrandMark))
}

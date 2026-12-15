import type {} from '@deepseek-ai/dsh-api-remotes/client'
/** 闪电AI brand occupants for the workbench sidebar and blank home. */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type { InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { registerLocalAgentMention } from './LocalAgentMention.ts'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { createElement } from 'react'
import { createOrderGuideStore } from './FirstOrder.tsx'
import { Workbench } from './Workbench.tsx'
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
  const guideStore = createOrderGuideStore()
  const canAutoShow = () => ctx.get('layout')?.panelInfo.getSnapshot().activePanelId === 'sprix-workbench'
  const loginInjected = () => {
    const service = ctx.get('theme')
    return {
      hooks: {
        loginScheme: {
          subscribe: (notify: () => void) => ctx.on('theme/change', notify),
          getSnapshot: () => service?.getTheme().active.colorScheme,
        },
      },
      setScheme: (scheme: 'light' | 'dark') => service?.setTheme(scheme),
    }
  }
  const openWorkbench = () => {
    const layout = ctx.get('layout')
    if (!layout || layout.panelInfo.getSnapshot().activePanelId) return
    // The workspace may have restored its default blank chat while sign-in was pending.
    const current = ctx.get('uiSession')?.adapter.current.getSnapshot()
    if (current?.key) {
      const sessions = ctx.get('sessions')?.list.getSnapshot().byId
      const summary = sessions && Object.values(sessions).find(item => item.id === current.key)
      const input = current.hooks.input?.getSnapshot() as InputState | undefined
      if (!summary?.blank || !input || input.phase !== 'plain' || input.draft || input.attachmentIds.length) return
    }
    layout.selectPanel('sprix-workbench' as Parameters<typeof layout.selectPanel>[0])
  }
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'sprix-login', locale: taskFlowNamespace, store: guideStore, inject: loginInjected,
  }, ({ t, useStore, actions, useLoginScheme, setScheme }) => {
    const scheme = useLoginScheme(value => value)
    const guide = { open: useStore(state => state.open), show: actions.show, close: actions.close }
    return createElement(DesktopLogin, {
      t, guide, canAutoShow, onReady: openWorkbench, ...(scheme && { theme: { scheme, set: setScheme } }),
    })
  }))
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
    ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
      name: 'sidebar.panellist', id: 'sprix-workbench', order: -10,
      label: () => ctx.locale.bind(taskFlowNamespace)('desk.title'),
    }, ({ size }) => createElement(WorkspaceNavIcon, { id: 'sprix-workbench', size })))
    ctx.slots.inject('main', () => ctx.slots.register({
      name: 'main', key: 'sprix-workbench', locale: taskFlowNamespace, store: guideStore,
    }, ({ t, useRemoteAccess, useStore, actions }) => {
      const guide = { open: useStore(state => state.open), show: actions.show, close: actions.close }
      const layout = ctx.get('layout')
      const navigation = ctx.get('uiWorkspace')
      const canStartSession = useRemoteAccess('session/create')
      return createElement(Workbench, { t, guide,
        onOpenChat: navigation && canStartSession ? () => { navigation.startSession() } : undefined,
        navigate: id => layout?.selectPanel(id as Parameters<typeof layout.selectPanel>[0]),
      })
    }))
    ctx.inject(['inputTriggers', 'uiConversation'], registerLocalAgentMention)
    ctx.inject(['sidebarRight', 'sidebarRightTabs'], (scope) => {
      scope.effect(() => scope.sidebarRightTabs.register({ id: chatTaskDetail, kind: chatTaskDetail, title: () => '任务详情' }))
      scope.effect(() => scope.sidebarRightTabs.register(chatTaskFileDefinition))
      scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
        name: 'sidebar.right.pane.tab', key: chatTaskDetail, locale: taskFlowNamespace,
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
    }, '闪电AI wallet task navigation'))
    ctx.slots.inject('sidebar.brand.name', () =>
      ctx.slots.register({ name: 'sidebar.brand.name' }, () => createElement('span', { 'data-sprix-sidebar-brand': '' }, '闪电AI')))
    ctx.slots.inject('sidebar.footer.action', () =>
      ctx.slots.register({ name: 'sidebar.footer.action', id: 'sprix-receiving-status', locale: taskFlowNamespace }, WorkspaceReceivingStatus))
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

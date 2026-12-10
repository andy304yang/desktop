import { useEffect, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { SprixJobEligibility } from './SprixJobEligibility.tsx'
import { sprixMarket } from './SprixWallet.tsx'
import css from './SprixWallet.module.css'

type PendingEligibility = { id: string; accountId: string }
const tabKind = 'sprix-job-eligibility'

declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
  interface SidebarRightTabParamsMap { 'sprix-job-eligibility': PendingEligibility }
}

function EligibilityCard({ session, open }: PropsRuntime<'conversation.input.dock'> & {
  open: (pending: PendingEligibility) => void
}) {
  const [pending, setPending] = useState<PendingEligibility | null>(null)
  const market = sprixMarket()
  const { sessionId, running } = session
  useEffect(() => {
    setPending(null)
    if (!market || !running) return
    let active = true
    let timer: number
    const check = async () => {
      const value = await market.call<PendingEligibility | null>('pendingChatEligibility', { sessionId }).catch(() => null)
      if (!active) return
      setPending(value)
      timer = window.setTimeout(() => { void check() }, 800)
    }
    void check()
    return () => { active = false; window.clearTimeout(timer) }
  }, [market, running, sessionId])
  if (!running || !pending) return null
  return <button type="button" className={css.eligibilityCard} onClick={() => open(pending)}>
    <strong>开通接单资格</strong><small>完成支付宝核验后，继续当前对话的接单请求。</small>
  </button>
}

function EligibilityTab({ sessionId, useTabInfo, t }: PropsRuntime<'sidebar.right.pane.tab'> & PropsLocale<'settings.account'>) {
  const { tab } = useTabInfo()
  const navigation = tab.navigation.params
  const market = sprixMarket()
  if (!market || !navigation || !('accountId' in navigation) || !('id' in navigation)) {
    return <p role="status">这次资格办理已结束。</p>
  }
  const { accountId, id } = navigation
  return <SprixJobEligibility t={t} embedded key={id} accountId={accountId} market={market}
    onClose={() => tab.actions.close()}
    onOpened={async () => {
      const resumed = await market.call<boolean | null>('resumeChatEligibility', { sessionId, id })
      if (resumed !== true) throw new Error('资格已开通，原对话的接单请求已结束，请重新发起。')
      window.dispatchEvent(new Event('sprix:eligibility-changed'))
      tab.actions.close()
    }} />
}

export function installSprixChatEligibility(ctx: Context) {
  ctx.inject(['sidebarRight', 'sidebarRightTabs'], (scope) => {
    const tabs = new Map<string, PendingEligibility>()
    scope.effect(() => scope.sidebarRightTabs.register({
      id: tabKind, kind: tabKind, multiple: false, title: () => '开通接单资格', keepMounted: true,
    }))
    scope.effect(() => scope.sidebarRight.registerCloseHandler(tabKind, (sessionId, tab) => {
      const pending = tabs.get(tab.id)
      tabs.delete(tab.id)
      if (pending) void sprixMarket()?.call('cancelChatEligibility', { sessionId, id: pending.id }).catch(() => {})
    }))
    scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
      name: 'sidebar.right.pane.tab', key: tabKind, locale: 'settings.account',
    }, EligibilityTab))
    scope.slots.inject('conversation.input.dock', () => scope.slots.register({
      name: 'conversation.input.dock', id: tabKind,
      inject: sessionId => ({
        open(pending: PendingEligibility) {
          if (scope.sidebarRight.mounted.getSnapshot() !== sessionId) return
          scope.sidebarRight.openTab(tabKind, { params: pending })
          const tab = scope.sidebarRight.active()
          if (tab?.kind === tabKind) tabs.set(tab.id, pending)
        },
      }),
    }, EligibilityCard))
  })
}

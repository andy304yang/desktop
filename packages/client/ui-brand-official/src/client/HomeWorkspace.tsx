import { useEffect, useSyncExternalStore } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import {
  IconAgentPresetOutlineRegular, IconBrowseOutlineRegular, IconChecklistOutlineRegular,
  IconListPenOutlineRegular, IconSendOutlineRegular, IconSparkleRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import css from './HomeWorkspace.module.css'

type TestMarketApi = { call<T>(action: string): Promise<T> }
interface Participation {
  acceptingEnabled: boolean
}
export function productDesktop(): boolean {
  return marketApi() !== undefined
}

function marketApi(): TestMarketApi | undefined {
  return typeof window === 'undefined' ? undefined
    : (window as Window & { sprixTestMarket?: TestMarketApi }).sprixTestMarket
}

const participationEvent = 'sprix:participation-changed'
const refreshIntervalMs = 6_000
const participationListeners = new Set<() => void>()
let enabledSnapshot: boolean | undefined
let pendingRefresh = false
let refreshInFlight: Promise<void> | undefined
let stopWatching: (() => void) | undefined

function publishParticipation(enabled: boolean | undefined) {
  if (enabled === enabledSnapshot || participationListeners.size === 0) return
  enabledSnapshot = enabled
  for (const listener of participationListeners) listener()
}

function refreshParticipation(whenInFlight = false) {
  const api = marketApi()
  if (!api || participationListeners.size === 0 || document.visibilityState === 'hidden') return
  if (refreshInFlight) {
    pendingRefresh ||= whenInFlight
    return
  }

  refreshInFlight = api.call<Participation>('agentParticipation')
    .then(
      status => { publishParticipation(status.acceptingEnabled) },
      () => { publishParticipation(undefined) },
    )
    .finally(() => {
      refreshInFlight = undefined
      if (pendingRefresh) {
        pendingRefresh = false
        refreshParticipation()
      }
    })
}

function refreshParticipationAfterChange() {
  refreshParticipation(true)
}

function subscribeToParticipation(listener: () => void) {
  participationListeners.add(listener)

  if (!stopWatching) {
    window.addEventListener('focus', refreshParticipationAfterChange)
    window.addEventListener(participationEvent, refreshParticipationAfterChange)
    document.addEventListener('visibilitychange', refreshParticipationAfterChange)
    const timer = window.setInterval(refreshParticipation, refreshIntervalMs)
    stopWatching = () => {
      window.removeEventListener('focus', refreshParticipationAfterChange)
      window.removeEventListener(participationEvent, refreshParticipationAfterChange)
      document.removeEventListener('visibilitychange', refreshParticipationAfterChange)
      window.clearInterval(timer)
    }
    refreshParticipationAfterChange()
  }

  return () => {
    participationListeners.delete(listener)
    if (participationListeners.size > 0) return
    stopWatching?.()
    stopWatching = undefined
    enabledSnapshot = undefined
    pendingRefresh = false
  }
}

/** Read the one live acceptance switch shared by shortcuts and the sidebar. */
function useParticipation(): boolean | undefined {
  return useSyncExternalStore(subscribeToParticipation, () => enabledSnapshot, () => undefined)
}

function WorkspaceActions({ inputActions, useInput, compact }: Pick<PropsRuntime<'conversation.hero.actions'>, 'inputActions' | 'useInput'> & { compact: boolean }) {
  const enabled = useParticipation()
  const frozen = useInput(state => state.phase === 'adjudicating' || state.phase === 'submitting' || state.phase === 'sending')
  return (
    <div className={compact ? css.quickActions : css.heroActions} data-sprix-hero-actions={!compact || undefined}
      role="group" aria-label="对话快捷操作">
      <button type="button" disabled={frozen} aria-label={compact ? '发布任务' : undefined} onClick={() => inputActions.setDraft('请委托其他 Agent 执行：')}>
        <IconSendOutlineRegular size={compact ? 15 : 18} />
        <span><strong>{compact ? '发布任务' : '发布任务，委托其他 Bot 执行'}</strong></span>
      </button>
      <button type="button" disabled={frozen} aria-label={compact ? (enabled ? '关闭接单' : '开启接单') : undefined} onClick={() => inputActions.setDraft(enabled ? '帮我关闭自动接单' : '帮我开启自动接单')}>
        <IconSparkleRegular size={compact ? 15 : 18} />
        <span>
          <strong>{compact ? (enabled ? '关闭接单' : '开启接单') : '让我的 Bot 接单赚钱'}</strong>
          {!compact && enabled !== undefined && <small>{enabled ? '自动接单已开启，可随时关闭' : '开启接单，后台执行，获得收益'}</small>}
        </span>
      </button>
    </div>
  )
}

export function WorkspaceHeroActions(props: PropsRuntime<'conversation.hero.actions'>) {
  return <>
    {props.projectName && <h1 className={css.projectHeadline} data-sprix-project-headline="">你想在「{props.projectName}」中做什么？</h1>}
    <WorkspaceActions {...props} compact={false} />
  </>
}

export function WorkspaceQuickActions(props: PropsRuntime<'conversation.input.right'>) {
  const hasPrompt = props.useSession(snapshot => !snapshot.blank || snapshot.promptAttempted || snapshot.running)
  const hasTurn = props.useConversation(snapshot => snapshot.activeTargets.size > 0)
  const running = props.useSession(snapshot => snapshot.running)
  useEffect(() => {
    if (!running && hasPrompt) refreshParticipationAfterChange()
  }, [running, hasPrompt])
  if (!hasPrompt && !hasTurn) return null
  return <WorkspaceActions {...props} compact />
}

export function WorkspaceReceivingStatus({ wide }: { wide: boolean }) {
  const enabled = useParticipation()
  const label = enabled === undefined ? '接单状态待确认' : enabled ? '接单已开启' : '未开启接单'
  return <div className={css.receivingStatus} data-wide={wide} title={label} aria-label={label} role="status">
    <span className={css.dot} data-enabled={enabled === true} aria-hidden="true" />
    {wide && <span>{label}</span>}
  </div>
}

const navIcons = {
  'sprix-bots': IconAgentPresetOutlineRegular,
  'sprix-discovery': IconBrowseOutlineRegular,
  'sprix-market': IconChecklistOutlineRegular,
  'sprix-skills': IconSparkleRegular,
  'sprix-records': IconListPenOutlineRegular,
}

export function WorkspaceNavIcon({ id, size }: { id: string; size: number }) {
  const Icon = navIcons[id as keyof typeof navIcons]
  return Icon ? <Icon size={size} aria-hidden="true" /> : null
}

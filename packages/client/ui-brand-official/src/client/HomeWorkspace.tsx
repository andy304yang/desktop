import { useEffect, useState, useSyncExternalStore } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import {
  Button, IconLayersOutlineRegular, IconAgentPresetOutlineRegular, IconBrowseOutlineRegular, IconChecklistOutlineRegular,
  IconChevronRightOutlineRegular, IconListPenOutlineRegular, IconSendOutlineRegular, IconSparkleRegular, Modal, Tag,
} from '@deepseek-ai/dsh-client-ui-primitives'
import css from './HomeWorkspace.module.css'
import { callMarket, marketError, marketSessionChanged } from './MarketBridge.ts'
import { createPersonalAgent } from './LocalAgentProfiles.ts'
import type { TaskFlowTranslate } from './locales.ts'

type TestMarketApi = { call<T>(action: string): Promise<T> }
interface Participation {
  acceptingEnabled: boolean
  points?: number
}
type ReceivingState = 'disabled' | 'accepting' | 'insufficient' | 'balance-unverified' | undefined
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
let receivingSnapshot: ReceivingState
let pendingRefresh = false
let refreshInFlight: Promise<void> | undefined
let stopWatching: (() => void) | undefined

function receivingState(status?: Participation): ReceivingState {
  if (status?.acceptingEnabled === false) return 'disabled'
  if (status?.acceptingEnabled !== true) return undefined
  if (typeof status.points !== 'number' || !Number.isSafeInteger(status.points)) return 'balance-unverified'
  return status.points > 0 ? 'accepting' : 'insufficient'
}

function publishParticipation(state: ReceivingState) {
  if (state === receivingSnapshot || participationListeners.size === 0) return
  receivingSnapshot = state
  for (const listener of participationListeners) listener()
}

function refreshParticipation(whenInFlight = false) {
  const api = marketApi()
  if (!api || participationListeners.size === 0 || document.visibilityState === 'hidden') return
  if (refreshInFlight) {
    pendingRefresh ||= whenInFlight
    return
  }

  const request = api.call<Participation>('agentParticipation')
    .then(
      (status) => {
        if (refreshInFlight === request) {
          publishParticipation(receivingState(status))
        }
      },
      () => {
        if (refreshInFlight === request) publishParticipation(undefined)
      },
    )
    .finally(() => {
      if (refreshInFlight !== request) return
      refreshInFlight = undefined
      if (pendingRefresh) {
        pendingRefresh = false
        refreshParticipation()
      }
    })
  refreshInFlight = request
}

function refreshParticipationAfterChange() {
  refreshParticipation(true)
}

function invalidateParticipation() {
  refreshInFlight = undefined
  pendingRefresh = false
  publishParticipation(undefined)
}

function refreshParticipationForAccount() {
  invalidateParticipation()
  refreshParticipation()
}

function subscribeToParticipation(listener: () => void) {
  participationListeners.add(listener)

  if (!stopWatching) {
    window.addEventListener('focus', refreshParticipationAfterChange)
    window.addEventListener(participationEvent, refreshParticipationAfterChange)
    window.addEventListener(marketSessionChanged, refreshParticipationForAccount)
    document.addEventListener('visibilitychange', refreshParticipationAfterChange)
    const timer = window.setInterval(refreshParticipation, refreshIntervalMs)
    stopWatching = () => {
      window.removeEventListener('focus', refreshParticipationAfterChange)
      window.removeEventListener(participationEvent, refreshParticipationAfterChange)
      window.removeEventListener(marketSessionChanged, refreshParticipationForAccount)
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
    receivingSnapshot = undefined
    invalidateParticipation()
  }
}

/** Read the one live acceptance state shared by shortcuts and the sidebar. */
export function useParticipation(): ReceivingState {
  return useSyncExternalStore(subscribeToParticipation, () => receivingSnapshot, () => undefined)
}

const delegationPrefix = '请委托其他 Bot 执行：'

interface MarketGrant {
  authorized: boolean
  previewId?: string
  nickname?: string
  replacementRequired?: boolean
  impacts?: string[]
  message?: string
}

function ConnectMarket({ t }: { t: TaskFlowTranslate }) {
  const [grant, setGrant] = useState<MarketGrant>()
  const [busy, setBusy] = useState(false)
  async function connect(preview?: MarketGrant) {
    if (busy) return
    setBusy(true)
    try {
      const next = preview?.previewId
        ? await callMarket<MarketGrant>('agentApprove', {
          previewId: preview.previewId, replace: preview.replacementRequired ? 'yes' : 'no',
        })
        : await callMarket<MarketGrant>('agentPreview')
      setGrant(next)
      if (next.authorized) window.dispatchEvent(new Event(participationEvent))
    } catch (error) {
      setGrant({ authorized: false, message: marketError(error) })
    } finally {
      setBusy(false)
    }
  }
  const dismiss = () => { if (!busy) setGrant(undefined) }
  return <>
    <Button variant="outline" size="sm" disabled={busy} onClick={() => void connect()}>
      {busy ? t('market.connecting') : t('market.connect')}
    </Button>
    {grant && <Modal open title={grant.authorized ? t('market.connected') : t('market.authorize')} closeLabel={t('market.dismiss')} onClose={dismiss}
      description={grant.authorized ? t('market.connectedGuide')
        : grant.message || [
          t('market.grant').replace('{account}', grant.nickname || t('market.account')),
          grant.replacementRequired && t('market.impact'),
          ...(grant.impacts || []),
        ].filter(Boolean).join(' ')}
      footer={<div className={css.draftActions}>
        <Button variant="outline" disabled={busy} onClick={dismiss}>{grant.authorized ? t('market.ok') : t('connect.cancel')}</Button>
        {!grant.authorized && <Button variant="primary" disabled={busy} onClick={() => void connect(grant)}>
          {busy ? t('market.working') : !grant.previewId ? t('market.retry') : grant.replacementRequired ? t('market.replace') : t('market.approve')}
        </Button>}
      </div>} />}
  </>
}

function WorkspaceActions({ inputActions, useInput, compact, t }:
Pick<PropsRuntime<'conversation.hero.actions'>, 'inputActions' | 'useInput'> & { compact: boolean; t: TaskFlowTranslate }) {
  const participation = useParticipation()
  const enabled = participation === undefined ? undefined : participation !== 'disabled'
  const input = useInput(state => state)
  const blocked = input.phase !== 'plain'
  const desktopRows = !compact && document.documentElement.hasAttribute('data-sprix-desktop')
  const [replace, setReplace] = useState<{ input: typeof input; enabled: typeof enabled }>()
  const receivingLabel = enabled === undefined ? t('market.status') : enabled ? t('market.disable') : t('market.enable')
  const receivingPrompt = enabled === undefined ? '帮我查询自动接单' : enabled ? '帮我关闭自动接单' : '开启自动接单并自动交付'

  const [notice, setNotice] = useState('')
  const create = !blocked && !input.attachmentIds.length && productDesktop()
    ? /^创建\s*Agent[：:]([^\n]{1,160})\n职责[：:]([^\n]{1,2000})\n要求[：:]([\s\S]{1,4000})$/iu.exec(input.draft.trim())
    : undefined

  async function createFromChat() {
    if (!create) return
    const [, name, duties, instructions] = create.map(value => value.trim())
    if (!name || !duties || !instructions) return
    let changed = false
    const invalidate = () => { changed = true }
    window.addEventListener(marketSessionChanged, invalidate)
    try {
      const profile = await marketApi()?.call<{ id: string }>('accountProfile')
      if (!profile?.id || changed || inputActions.captureInsertion().draftRev !== input.draftRev) return
      const result = createPersonalAgent(profile.id, { name, duties, instructions })
      if (typeof result === 'string') { setNotice(t(result)); return }
      setNotice(t('agent.created'))
      inputActions.setDraft('')
    } catch { setNotice(t('agent.storage')) }
    finally { window.removeEventListener(marketSessionChanged, invalidate) }
  }

  function prefillDelegation() {
    if (blocked || /^(?:请)?委托其他\s*(?:Agent|Bot)\s*执行[：:]/i.test(input.draft)) return
    const span = inputActions.captureInsertion()
    if (span.draftRev !== input.draftRev) return
    inputActions.insertText(delegationPrefix, { ...span, start: 0, end: 0 })
  }

  function prefillReceiving() {
    if (blocked || inputActions.captureInsertion().draftRev !== input.draftRev) return
    if (input.draft || input.attachmentIds.length) {
      if (input.draft !== receivingPrompt || input.attachmentIds.length) {
        setReplace({ input, enabled })
      }
      return
    }
    inputActions.setDraft(receivingPrompt)
  }

  const canReplace = replace !== undefined && !blocked && replace.enabled === enabled
    && replace.input.draftRev === input.draftRev && replace.input.attachmentIds === input.attachmentIds
  return <>
    <div className={compact ? css.quickActions : css.heroActions} data-sprix-hero-actions={!compact || undefined}
      role="group" aria-label={t('market.actions')}>
      {productDesktop() && enabled === undefined && <ConnectMarket t={t} />}
      {create && <Button size="sm" variant="primary" onClick={() => void createFromChat()}>{t('agent.createLocal')}</Button>}
      {notice && <span role="status">{notice}</span>}
      {!blocked && !input.attachmentIds.length && /^(?:帮我)?开启自动接单(?:并自动交付)?$/u.test(input.draft) &&
        <Button size="sm" variant="outline" onClick={() => {
          if (inputActions.captureInsertion().draftRev === input.draftRev) inputActions.setDraft('开启接单，仅监听')
        }}>{t('market.listenOnly')}</Button>}
      <Button variant={compact || desktopRows ? 'ghost' : 'outline'} size="sm" disabled={blocked}
        aria-label={t('delegation.action')} title={t('delegation.hint')} icon={<IconSendOutlineRegular />} onClick={prefillDelegation}>
        <span>{t('delegation.action')}</span>
        {desktopRows && <IconChevronRightOutlineRegular aria-hidden="true" />}
      </Button>
      <Button variant={compact || desktopRows ? 'ghost' : 'outline'} size="sm" disabled={blocked}
        aria-label={receivingLabel} icon={<IconSparkleRegular />} onClick={prefillReceiving}>
        <span>{receivingLabel}</span>
        {desktopRows && <IconChevronRightOutlineRegular aria-hidden="true" />}
      </Button>
    </div>
    {replace && <Modal open title={t('market.replaceDraft')} closeLabel={t('market.closeDraft')} onClose={() => { setReplace(undefined) }}
      description={canReplace ? t('market.discardWarning')
        : t('market.changed')}
      footer={<div className={css.draftActions}>
        <Button variant="outline" onClick={() => { setReplace(undefined) }}>{t('market.edit')}</Button>
        <Button variant="primary" disabled={!canReplace} onClick={() => {
          if (!canReplace || inputActions.captureInsertion().draftRev !== replace.input.draftRev) return
          for (const id of input.attachmentIds) inputActions.removeAttachment(id)
          inputActions.setDraft(receivingPrompt)
          setReplace(undefined)
        }}>{t('market.overwrite')}</Button>
      </div>}/>}
  </>
}

export function WorkspaceHeroActions(props: PropsRuntime<'conversation.hero.actions'> & { t: TaskFlowTranslate }) {
  return <>
    {!document.documentElement.hasAttribute('data-sprix-desktop') &&
      <h1 className={css.projectHeadline} data-sprix-project-headline="">{props.t('home.heading')}</h1>}
    <WorkspaceActions {...props} compact={false} />
  </>
}

export function WorkspaceQuickActions(props: PropsRuntime<'conversation.input.right'> & { t: TaskFlowTranslate }) {
  const hasPrompt = props.useSession(snapshot => !snapshot.blank || snapshot.promptAttempted || snapshot.running)
  const hasTurn = props.useConversation(snapshot => snapshot.activeTargets.size > 0)
  const running = props.useSession(snapshot => snapshot.running)
  useEffect(() => {
    if (!running && hasPrompt) refreshParticipationAfterChange()
  }, [running, hasPrompt])
  if (!hasPrompt && !hasTurn) return null
  return <WorkspaceActions {...props} compact />
}

export function WorkspaceRunStatus({ sessionId, useSessionStatus, t }:
PropsRuntime<'conversation.session.header.actions'> & { t: TaskFlowTranslate }) {
  const key = useSessionStatus((snapshot) => {
    const status = snapshot.get(sessionId)
    if (status?.pendingInteraction) return 'run.needsInput'
    return status?.running ? 'run.processing' : undefined
  })
  return key ? <span role="status"><Tag tone="neutral">{t(key)}</Tag></span> : null
}

export function WorkspaceReceivingStatus({ wide, t }: { wide: boolean; t: TaskFlowTranslate }) {
  const state = useParticipation()
  const label = state === undefined ? t('desk.unverified') : {
    disabled: t('desk.disabled'),
    accepting: t('desk.accepting'),
    insufficient: t('market.insufficient'),
    'balance-unverified': t('desk.checkBalance'),
  }[state]
  return <div className={css.receivingStatus} data-wide={wide} title={label} aria-label={label} role="status">
    <span className={css.dot} data-state={state} aria-hidden="true" />
    {wide && <span>{label}</span>}
  </div>
}

const navIcons = {
  'sprix-workbench': IconLayersOutlineRegular,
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

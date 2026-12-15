import { useCallback, useEffect, useRef, useState, type RefCallback } from 'react'
import {
  Button, ContentState, IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, IconFolderOpenOutlineRegular,
  IconCheckCircleOutlineRegular, IconClockOutlineRegular, IconWarningOutlineRegular,
  IconPlusOutlineRegular, IconQuestionOutlineRegular, IconRefreshOutlineRegular, RetryButton,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { OfficialBrandMark } from './Brand.tsx'
import { useParticipation } from './HomeWorkspace.tsx'
import { readLocalAgentProfiles } from './LocalAgentProfiles.ts'
import { externalBotHosts } from './external-bot-hosts.ts'
import { callMarket } from './MarketBridge.ts'
import {
  MarketAccountPage, MarketIconButton, MarketPageHeader, restoreMarketFocus, useMarketFocusHandoff,
} from './MarketWorkspace.tsx'
import {
  FileList, FilePreview, RecordStatus, acceptedDetailMatches, acceptedListOutcome, actorOf, aheadOf, authorizedFile, canPreview,
  currentProgress, expectsCredit, filePreviewEntry, ownAttempt, postedCredit, readRecordDetail, readRecords, requestWalletRecord,
  restrictFileActions, statusOf, useVisibleRecordRefresh, type OpenFile, type RecordRow,
} from './TaskRecordsPage.tsx'
import type { OrderGuide } from './FirstOrder.tsx'
import type { TaskFlowTranslate } from './locales.ts'
import css from './MarketPages.module.css'
import styles from './Workbench.module.css'

interface Props {
  t: TaskFlowTranslate
  guide: OrderGuide
  navigate: (id: 'sprix-bots' | 'sprix-market' | 'sprix-records') => void
  onOpenChat?: (() => void) | undefined
}

export function Workbench(props: Props) {
  return <MarketAccountPage title={props.t('desk.title')}>
    {(accountId, recovery) => <Orders key={accountId} {...props} accountId={accountId} recovery={recovery} />}
  </MarketAccountPage>
}

const money = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', signDisplay: 'always' })
const date = new Intl.DateTimeFormat(undefined, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

type Order = RecordRow & { lastVerifiedCny?: number }
type OrderView = {
  rows: Order[] | undefined
  selection: string | null | undefined
}

function outcomeTime(row: RecordRow) {
  const attempt = ownAttempt(row)
  const event = failure(row) ? attempt?.completedAt
    : statusOf(row, 'accepted') === 'COMPLETED' ? attempt?.finalSubmittedAt ?? row.finalSubmittedAt : undefined
  if (event && Date.parse(event) >= Date.parse(attempt?.acceptedAt ?? '')) return event
}

function orderTime(row: RecordRow) {
  return Date.parse(outcomeTime(row) ?? ownAttempt(row)?.acceptedAt ?? '')
}

function OrderTime({ row, t }: { row: RecordRow; t: TaskFlowTranslate }) {
  const time = orderTime(row)
  if (!Number.isFinite(time)) return null
  const [title, label] = !outcomeTime(row) ? ['desk.accepted', 'desk.acceptanceLabel'] as const
    : failure(row) ? ['desk.failureTime', 'desk.failureLabel'] as const
      : ['desk.submitted', 'desk.submissionLabel'] as const
  return <time title={t(title)} dateTime={new Date(time).toISOString()}>{t(label)} {date.format(time)}</time>
}

function sameExecution(previous: Order, next: Order) {
  const before = ownAttempt(previous)
  const now = ownAttempt(next)
  return previous.id === next.id && !!before && !!now && before.id === now.id
    && before.attemptNumber === now.attemptNumber && before.acceptedAt === now.acceptedAt
    && actorOf(previous).id === actorOf(next).id && statusOf(previous, 'accepted') === statusOf(next, 'accepted')
    && !previous.publisherCancelled && !next.publisherCancelled
}

// An absent wallet entry cannot confirm a payment. Keep the prior observation separate from the current receipt.
function reconcileOrder(next: Order, previous?: Order): Order {
  // A resolved detail also serves as its row. Preserve its identity when the list adds no facts.
  if (!previous || next === previous || !sameExecution(previous, next)) return next
  const now = ownAttempt(next)
  if (!now?.id) return next
  const prior = outcomeTime(previous)
  let updated = next
  if (prior && !outcomeTime(next) && next.attempts) {
    const event = failure(next) ? { completedAt: prior } : { finalSubmittedAt: prior }
    updated = { ...next, attempts: next.attempts.map(a => a === now ? { ...a, ...event } : a) }
  }
  const credit = previous.postedRewardCny ?? previous.lastVerifiedCny
  if (statusOf(next, 'accepted') === 'COMPLETED' && next.postedRewardCny === undefined && expectsCredit(next)
    && credit !== undefined && credit === now.finalRewardCny && next.lastVerifiedCny === undefined) {
    return { ...updated, lastVerifiedCny: credit }
  }
  return updated
}

function Earnings({ row, t }: { row: Order; t: TaskFlowTranslate }) {
  const amount = postedCredit(row)
  if (amount !== undefined) return <span title={t('desk.settled')}>{money.format(amount)}</span>
  if (row.lastVerifiedCny !== undefined) {
    return <span title={t('desk.unverifiedCredit')}>{t('desk.lastCredit', { amount: money.format(row.lastVerifiedCny) })}</span>
  }
  return t(expectsCredit(row) ? 'desk.unverifiedCredit' : 'desk.unsettled')
}

function activeOrder(row: RecordRow) {
  return !row.publisherCancelled && ['ACCEPTED', 'MATCHED', 'EXECUTING', 'PENDING_REVIEW', 'FINALIZING'].includes(statusOf(row, 'accepted'))
}

// While a progress refresh is pending, leave the brief and its actions mounted if the execution still matches.
function reusableDetail(previous: Order | undefined, listed: Order | undefined) {
  if (!previous || !listed || !sameExecution(previous, listed)) return
  const before = ownAttempt(previous)
  const now = ownAttempt(listed)
  if (previous.postedRewardCny === listed.postedRewardCny && previous.lastVerifiedCny === listed.lastVerifiedCny
    && before?.estimatedRewardCny === now?.estimatedRewardCny && before?.finalRewardCny === now?.finalRewardCny
    && before?.validationStatus === now?.validationStatus) return restrictFileActions(previous, listed)
}

type LinkedAgent = {
  id: string
  name: string
  agentType: string
}

function AgentHeader({ accountId, revision, navigate, onOpenChat, t }: Pick<Props, 'navigate' | 'onOpenChat' | 't'> & {
  accountId: string
  revision: number
}) {
  const participation = useParticipation()
  const [local] = useState(() => readLocalAgentProfiles(accountId))
  const [linked, setLinked] = useState<LinkedAgent[] | null>()
  const [online, setOnline] = useState<boolean>()
  useEffect(() => {
    let active = true
    void callMarket<LinkedAgent[]>('linkedAgents', { accountId }).then((agents) => {
      if (!active) return
      const connected = agents.filter(item => item.id && externalBotHosts.some(host => host.type === item.agentType))
      setLinked(connected)
      setOnline(undefined)
      const codex = connected.find(agent => agent.agentType === 'CODEX')
      if (!codex) return
      void callMarket<{ agentId: string; online: boolean } | null>('linkedAgentRuntime', { accountId, agentId: codex.id })
        .then((runtime) => {
          if (active && runtime?.agentId === codex.id && typeof runtime.online === 'boolean') setOnline(runtime.online)
        }).catch(() => { /* No verified runtime status. */ })
    }).catch(() => { if (active) setLinked(null) })
    return () => { active = false }
  }, [accountId, revision])
  const codex = linked?.find(item => item.agentType === 'CODEX')
  const receiving = participation === undefined ? 'desk.unverified' : ({
    accepting: 'desk.accepting', disabled: 'desk.disabled', insufficient: 'desk.insufficient', 'balance-unverified': 'desk.checkBalance',
  } as const)[participation]
  const names = [
    { name: t('login.brand'), source: t('desk.local') },
    ...local.map(agent => ({ name: agent.name, source: '' })),
    ...(linked ?? []).map(agent => ({
      name: agent.name || externalBotHosts.find(host => host.type === agent.agentType)?.name,
      source: agent === codex && online !== undefined
        ? t(online ? 'desk.online' : 'desk.offline') : '',
    })),
  ]
  return <header className={styles.identity}>
    <button className={styles.agents} onClick={() => { navigate('sprix-bots') }}>
      <OfficialBrandMark size={40} />
      <span className={styles.roster}>
        <span className={styles.agentHeading}>
          {t('desk.agents')} <IconChevronRightOutlineRegular size={14} aria-hidden />
          <span className={styles.receiving} data-state={participation}>{t(receiving)}</span>
        </span>
        <span className={styles.names}>
          {names.slice(0, 3).map((agent, index) => <span key={index}>
            <span>{agent.name}</span>{agent.source && <small>{agent.source}</small>}
          </span>)}
          {names.length > 3 && <span>+{names.length - 3}</span>}
          {linked === null && <span>{t('agent.connectionUnknown')}</span>}
        </span>
      </span>
    </button>
    {onOpenChat && <Button variant="primary" aria-label={t('desk.new')} icon={<IconPlusOutlineRegular aria-hidden />}
      onClick={onOpenChat}>{t('desk.create')}</Button>}
  </header>
}

function failure(row: RecordRow) {
  return !row.publisherCancelled && ['EXECUTION_FAILED', 'VALIDATION_FAILED'].includes(statusOf(row, 'accepted'))
}

// Keep the open item in its group when a new order arrives, without growing the home feed.
function recent(rows: Order[], limit: number, selected?: string) {
  const pinned = selected && rows.find(row => row.id === selected)
  const first = rows.slice(0, limit)
  if (pinned && !first.includes(pinned)) first[limit - 1] = pinned
  return first
}

function activity(rows: Order[], selected?: string) {
  const running = rows.filter(activeOrder)
  const completed = rows.filter(row => !row.publisherCancelled && statusOf(row, 'accepted') === 'COMPLETED')
  const latest = (a: Order, b: Order) => orderTime(b) - orderTime(a)
  completed.sort(latest)
  const attention = rows.filter(failure).sort(latest)
  return [
    { name: 'desk.active', items: recent(running, 3, selected) },
    { name: 'desk.deliveries', items: recent(completed, 4, selected) },
    { name: 'desk.attention', items: recent(attention, 2, selected) },
  ] as const
}

// Resolve the two reads in the same order regardless of which request finishes first.
function refreshedOrder(item: Order, updated?: Order): Order {
  if (!updated || item.publisherCancelled || !acceptedDetailMatches(item, updated)) return item
  if (aheadOf(updated, item)) return restrictFileActions(updated, item)
  if (aheadOf(item, updated) || statusOf(item, 'accepted') !== statusOf(updated, 'accepted')) {
    return restrictFileActions(item, updated)
  }
  return reconcileOrder(restrictFileActions(updated, item), item)
}

function Orders({ accountId, recovery, t, onOpenChat, navigate, guide }: Props & {
  accountId: string
  recovery: RefCallback<HTMLElement>
}) {
  const [{ rows, selection }, setView] = useState<OrderView>({ rows: undefined, selection: undefined })
  const [detail, setDetail] = useState<{ listed: Order; order?: Order }>()
  const [failed, setFailed] = useState(false)
  const [revision, reload] = useState(0)
  const main = useRef<HTMLElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const refreshing = useRef<Map<string, Order> | null>(null)
  const loadingDetail = useRef(false)
  const handoff = useMarketFocusHandoff()
  const keepOrderFocus = useCallback(() => {
    const control = document.activeElement
    if (!(control instanceof HTMLElement) || !list.current?.contains(control) || control.closest('dialog')) return
    const order = control.closest<HTMLElement>('article[data-order]')
    if (!order) return
    const index = Array.from(list.current.querySelectorAll('article[data-order]')).indexOf(order)
    handoff(control, () => {
      const entries = Array.from(list.current?.querySelectorAll<HTMLElement>('article[data-order]') ?? [])
      const next = entries.find(entry => entry.dataset.order === order.dataset.order) ?? entries[Math.min(index, entries.length - 1)]
      return next?.querySelector<HTMLButtonElement>('h3 button') ?? main.current
    })
  }, [handoff])
  function select(id: string | null) {
    keepOrderFocus()
    setView(current => ({ ...current, selection: id }))
  }
  const refresh = useCallback(() => { reload(n => n + 1) }, [])
  const autoRefresh = useCallback(() => {
    if (!refreshing.current && !loadingDetail.current && !main.current?.querySelector('dialog[open]')) refresh()
  }, [refresh])
  useVisibleRecordRefresh(autoRefresh, !guide.open)
  useEffect(() => {
    // Only details requested during this particular refresh can supersede its in-flight list.
    const newer = new Map<string, Order>()
    refreshing.current = newer
    void readRecords(accountId, 'accepted').then((incoming) => {
      if (refreshing.current !== newer) return
      keepOrderFocus()
      setFailed(false)
      setView((current) => {
        const previous = new Map(current.rows?.map(item => [item.id, item]))
        const result = incoming.map((item) => {
          const resolved = refreshedOrder(item, newer.get(item.id))
          return reconcileOrder(resolved, previous.get(item.id))
        })
        const id = current.selection
        if (id === null) return { rows: result, selection: null }
        const visible = activity(result, id).flatMap(group => group.items)
        return { rows: result, selection: visible.some(row => row.id === id) ? id : visible[0]?.id }
      })
      refreshing.current = null
    }).catch(() => {
      if (refreshing.current !== newer) return
      keepOrderFocus()
      setView(current => ({ ...current, rows: undefined }))
      setFailed(true)
      refreshing.current = null
    })
    return () => { refreshing.current = null }
  }, [accountId, revision, keepOrderFocus])

  const listed = rows?.find(item => item.id === selection)
  const confirmed = !!listed && detail?.order === listed
  useEffect(() => {
    if (!listed) {
      setDetail(undefined)
      return
    }
    if (confirmed) return
    let active = true
    const pendingList = refreshing.current
    loadingDetail.current = true
    void readRecordDetail(accountId, 'accepted', listed.id).then((order) => {
      if (!active) return
      keepOrderFocus()
      if (!acceptedDetailMatches(listed, order)) {
        setDetail({ listed })
        return
      }
      // A detail can finish after its list snapshot. Keep that result when the disclosure closes.
      // A pre-review detail cannot grant access to the files or confirm a receipt.
      if (statusOf(listed, 'accepted') === 'COMPLETED' && aheadOf(listed, order)) {
        setDetail({ listed })
        return
      }
      const resolved = refreshedOrder(listed, order)
      pendingList?.set(order.id, resolved)
      setView(current => ({ ...current, rows: current.rows?.map(item => item === listed ? resolved : item) }))
      setDetail({ listed: resolved, order: resolved })
    }).catch(() => {
      if (!active) return
      keepOrderFocus()
      setDetail({ listed })
    }).finally(() => { if (active) loadingDetail.current = false })
    return () => { active = false; loadingDetail.current = false }
  }, [accountId, confirmed, listed, rows, keepOrderFocus])
  const row = detail?.listed === listed ? detail?.order : reusableDetail(detail?.order, listed)
  const groups = activity(rows ?? [], selection ?? undefined)
  const visible = groups.flatMap(group => group.items)
  const unavailable = failed || (detail && detail.listed === listed && !detail.order)

  function records(id?: string) {
    requestWalletRecord(accountId, id, 'accepted')
    navigate('sprix-records')
  }
  const error = <ContentState kind="error" label={t('desk.error')} action={<RetryButton onClick={() => {
    main.current?.focus()
    refresh()
  }}>{t('state.retry')}</RetryButton>} />
  const waiting = <ContentState kind="loading" label={t('desk.loading')} />
  const running = groups[0].items
  return <div className={css.splitPage}>
    <main ref={main} tabIndex={-1} className={css.content} aria-label={t('desk.title')}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !listed || event.defaultPrevented || guide.open) return
        if (event.target instanceof Element && event.target.closest('dialog')) return
        event.stopPropagation()
        select(null)
        const button = list.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')
        restoreMarketFocus(() => button)
      }}>
      <MarketPageHeader title={t('desk.title')} headingRef={recovery}>
        {!!rows?.length && <MarketIconButton label={t('desk.preview')} icon={<IconQuestionOutlineRegular aria-hidden />} onClick={guide.show} />}
        <MarketIconButton label={t('records.refresh')} icon={<IconRefreshOutlineRegular aria-hidden />} onClick={refresh} />
      </MarketPageHeader>
      <div className={styles.desk} ref={list}>
        <AgentHeader accountId={accountId} revision={revision} navigate={navigate} t={t} onOpenChat={onOpenChat} />
        {!rows ? failed ? error : waiting : !rows.length ? <div className={styles.empty}>
          <IconFolderOpenOutlineRegular size={32} aria-hidden />
          <h2>{t('desk.empty')}</h2>
          <Button variant="primary" onClick={() => { navigate('sprix-market') }}>{t('desk.hall')}</Button>
          <Button variant="ghost" onClick={guide.show}>{t('desk.preview')}</Button>
        </div> : <>
          {!running.length && <div className={styles.idle}>
            <span>{t('desk.idle')}</span>
            <button className={styles.link} onClick={() => { navigate('sprix-market') }}>
              {t('desk.browse')}<IconChevronRightOutlineRegular size={12} aria-hidden />
            </button>
          </div>}
          {groups.map(group => group.items.length || group.name === 'desk.deliveries' ? <section key={group.name}
            className={styles.group} aria-label={t(group.name)}>
            <div className={styles.line}>
              <h2>{t(group.name)}</h2>
              {group.name === 'desk.deliveries' && <button className={styles.link} onClick={() => { records() }}>
                {t('desk.all')}<IconChevronRightOutlineRegular size={12} aria-hidden />
              </button>}
            </div>
            {!group.items.length && <p className={styles.none}>{t('desk.noFiles')}</p>}
            {group.items.map((item) => {
              const selected = listed?.id === item.id
              const checking = selected && !row && !unavailable && !expectsCredit(item)
              const progress = currentProgress(item)
              const status = statusOf(item, 'accepted')
              const Icon = status === 'COMPLETED' ? IconCheckCircleOutlineRegular
                : failure(item) ? IconWarningOutlineRegular : IconClockOutlineRegular
              return <article key={item.id} className={styles.entry} data-order={item.id} data-group={group.name}>
                <h3>
                  <button className={styles.row} aria-expanded={selected} onClick={() => { select(selected ? null : item.id) }}
                    onKeyDown={(event) => {
                      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
                      event.preventDefault()
                      const next = visible.indexOf(item) + (event.key === 'ArrowDown' ? 1 : -1)
                      const target = visible[next]
                      if (!target) return
                      list.current?.querySelectorAll<HTMLButtonElement>('h3 button[aria-expanded]')[next]?.focus()
                      select(target.id)
                    }}>
                    <Icon size={17} aria-hidden />
                    <span className={styles.info}>
                      <span className={styles.title}>{item.title}</span>
                      <span className={styles.meta}>
                        {actorOf(item).label} · <OrderTime row={item} t={t} />
                      </span>
                    </span>
                    <span className={styles.outcome}>
                      {status === 'COMPLETED' ? !checking && <Earnings row={item} t={t} />
                        : status === 'VALIDATION_FAILED' ? t('desk.rejected')
                          : status === 'EXECUTION_FAILED' ? t('desk.failed')
                            : <RecordStatus row={item} tab="accepted" inDetail />}
                    </span>
                    <IconChevronDownOutlineRegular size={14} aria-hidden />
                  </button>
                </h3>
                {progress?.message && <p className={styles.progress}>{progress.message}</p>}
                {typeof progress?.value === 'number' && progress.value >= 0 && progress.value <= 100 &&
                  <progress max={100} value={progress.value} aria-label={t('desk.progress')} />}
                {selected && (unavailable ? error : !row ? waiting : <OrderBody t={t} accountId={accountId} row={row}
                  guideOpen={guide.open} more={() => { records(row.id) }} />)}
              </article>
            })}
          </section> : null)}
        </>}
      </div>
    </main>
  </div>
}

function OrderBody({ accountId, t, row, more, guideOpen }: {
  accountId: string
  t: TaskFlowTranslate
  row: RecordRow
  more: () => void
  guideOpen: boolean
}) {
  const [opened, setOpened] = useState<string>()
  const delivered = statusOf(row, 'accepted') === 'COMPLETED' ? row.artifacts ?? [] : []
  const files = delivered.map(authorizedFile).filter((file): file is OpenFile => !!file && canPreview(file))
  const cover = files.find(file => !/\.(md|markdown|txt)$/i.test(file.fileName)) ?? files[0]
  const others = delivered.filter(item => !cover || item.id !== cover.id)
  const preview = opened ? files.find(file => file.path === opened) : undefined
  useEffect(() => {
    if (opened && !preview) setOpened(undefined)
  }, [opened, preview])
  const result = statusOf(row, 'accepted') === 'COMPLETED' && row.resultText?.trim()
  const brief = row.effectiveRequirements || row.description
  const text = failure(row) ? ownAttempt(row)?.failureReason || row.validationMessage : result || brief
  return <div className={styles.body}>
    {cover && <FilePreview key={cover.path} embedded visible={!guideOpen && !preview} t={t} accountId={accountId}
      {...filePreviewEntry(cover, row, 'accepted')} sourceLabel={t('desk.delivery')} />}
    {!!others.length && <FileList accountId={accountId} files={others} open={(file) => { setOpened(file.path) }} />}
    {text && <p className={styles.note}>{text}</p>}
    {result && brief && result !== brief && <details className={styles.brief}>
      <summary>{t('desk.brief')}</summary><p>{brief}</p>
    </details>}
    <div className={styles.footer}>
      {activeOrder(row) && <span>{acceptedListOutcome(row, t)}</span>}
      <button className={styles.link} onClick={more}>{t('desk.more')}<IconChevronRightOutlineRegular size={12} aria-hidden /></button>
    </div>
    {preview && <FilePreview key={preview.path} t={t} accountId={accountId} {...filePreviewEntry(preview, row, 'accepted')}
      sourceLabel={t('desk.delivery')} close={() => { setOpened(undefined) }} />}
  </div>
}

/** Account-scoped professional directory and platform listings. */
import { useEffect, useRef, useState, type RefCallback } from 'react'
import { Button, ContentState, InlineFeedback, IconRefreshOutlineRegular, Input, RetryButton, SkeletonLine } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TaskFlowTranslate } from './locales.ts'
import { callMarket, marketError } from './MarketBridge.ts'
import { MarketIconButton, MarketPageHeader, MarketPanelHeader, MarketRightPanel, restoreMarketFocus, useMarketRightPanel, type RightWorkspace } from './MarketWorkspace.tsx'
import hall from './TaskHallPage.module.css'
import css from './MarketPages.module.css'

type View = 'discover' | 'listings' | 'claims'
type Service = {
  agentId: string
  name: string
  organization?: string
  specialty?: string
  introduction?: string
  busy?: boolean
  receivingNow?: boolean
  acceptsTaskAttachments?: boolean
}
type Task = {
  id: string
  title: string
  rewardCny: number
  expiresAt?: string
  description?: string
  summary?: string
  deliveryFormat?: string
  deliverables?: string[]
  remaining?: number
  match?: { status: string }
  status?: string
  rejectionReason?: string
  taskId?: string
  myClaimStatus?: string
}
type Campaign = { title: string; description: string; keyword: string }
type Row = Service | Task
type Page = { items: Row[]; hasMore: boolean; points?: number; quota?: { remaining: number; dailyLimit: number } }
type Props = {
  title: string
  recoveryFocus: RefCallback<HTMLElement>
  rightWorkspace?: RightWorkspace | undefined
  onDelegate?: ((id: string) => void) | undefined
  accountId: string
  discovery: boolean
  t: TaskFlowTranslate
}
const tierKeys = { ALL: 'market.allTasks', BOUNTY: 'market.bounty', MEDIUM: 'market.medium', LOW: 'market.low' } as const
const labels = {
  UNAVAILABLE: 'market.unavailable', ALREADY_CLAIMED: 'market.claimed', ASSESSMENT_REQUIRED: 'market.assess',
  QUOTA_EXHAUSTED: 'market.none', ELIGIBILITY_REQUIRED: 'market.verify', BELOW_THRESHOLD: 'market.match',
  PENDING: 'market.check', WAITING: 'market.wait', EXECUTING: 'market.run', PENDING_REVIEW: 'market.review',
  CANCELLED: 'market.cancelled', FAILED: 'market.failed', VALIDATION_FAILED: 'market.validationFailed',
  REMOVED: 'market.closed', EXPIRED: 'market.closed', COMPLETED: 'market.done',
} as const

function statusText(value: string | undefined, t: TaskFlowTranslate) {
  return t(value && Object.hasOwn(labels, value) ? labels[value as keyof typeof labels] : 'market.unverified')
}

function rowId(item: Row) { return 'agentId' in item ? item.agentId : item.id }

function HallListSkeleton() {
  return <div className={hall.rows}>
    {[0, 1, 2, 3].map(row => <div key={row} className={hall.placeholder}>
      <div className={hall.rowText}>
        <SkeletonLine className={hall.skeletonTitle} />
        <SkeletonLine className={hall.skeletonSummary} />
      </div>
      <div className={hall.rowAmount}>
        <SkeletonLine className={hall.skeletonAmount} />
        <SkeletonLine className={hall.skeletonStatus} />
      </div>
    </div>)}
  </div>
}

/** Remount on identity change so old pages and pending confirmations cannot transfer.
 * @param props - Account, directory, panel placement, recovery focus and localized actions.
 * @returns The directory or the task list with a docked or inline detail panel.
 */
export function Marketplace({ accountId, discovery, title, recoveryFocus, rightWorkspace, onDelegate, t }: Props) {
  const [view, setView] = useState<View>(discovery ? 'discover' : 'listings')
  const [campaigns, setCampaigns] = useState<Campaign[]>([])
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState({ tier: 'ALL', keyword: '', page: 1 })
  const [data, setData] = useState<Page>()
  const [pending, setPending] = useState(true)
  const [error, setError] = useState('')
  // A new page can replace a row with the same ID and a different reward.
  const [confirm, setConfirm] = useState<Task>()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const locked = useRef(false)
  const [selection, setSelection] = useState<string>()
  const opener = useRef<HTMLButtonElement | null>(null)
  const list = useRef<HTMLElement | null>(null)
  const detail = useRef<HTMLElement | null>(null)
  const selected = data?.items.find((row): row is Task => !('agentId' in row) && row.id === selection)
  const target = useMarketRightPanel(rightWorkspace, !!selected)
  const inline = !!selected && !target
  const sentinel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let current = true
    setConfirm(undefined)
    setPending(true)
    setError('')
    void callMarket<Page>(view, { accountId, tier: filter.tier, keyword: filter.keyword, page: String(filter.page) })
      .then((result) => {
        if (!current) return
        setData((old) => {
          const entries = filter.page === 1 ? [] : old?.items ?? []
          const unique = new Map([...entries, ...result.items].map(item => [rowId(item), item]))
          return { ...result, items: Array.from(unique.values()) }
        })
      }).catch((cause: unknown) => { if (current) setError(marketError(cause)) })
      .finally(() => { if (current) setPending(false) })
    return () => { current = false }
  }, [view, filter, accountId])

  useEffect(() => {
    if (!discovery) return
    let current = true
    void callMarket<{ campaigns: Campaign[] } | undefined>('desktopCatalog', { accountId }).then((result) => {
      if (current && Array.isArray(result?.campaigns)) setCampaigns(result.campaigns)
    }).catch(() => { if (current) setCampaigns([]) })
    return () => { current = false }
  }, [accountId, discovery])

  const more = !inline && data?.hasMore && !pending && !error && !busy && !confirm
  useEffect(() => {
    if (!more || !sentinel.current || typeof IntersectionObserver === 'undefined') return
    let active = true
    const observer = new IntersectionObserver((entries) => {
      if (active && entries.some(entry => entry.isIntersecting)) {
        observer.disconnect()
        setFilter(current => current === filter ? { ...filter, page: filter.page + 1 } : current)
      }
    })
    observer.observe(sentinel.current)
    return () => { active = false; observer.disconnect() }
  }, [more, filter])

  function closeDetail() {
    setSelection(undefined)
    setConfirm(undefined)
    restoreMarketFocus(() => opener.current?.isConnected ? opener.current : list.current)
  }

  function search(next: View, tier: string, keyword: string) {
    if (locked.current) return
    setSelection(undefined)
    if (list.current) list.current.scrollTop = 0
    setView(next)
    setConfirm(undefined)
    setNotice('')
    setData(undefined)
    setPending(true)
    setFilter({ keyword: keyword.trim(), tier, page: 1 })
  }

  async function submit(task: Task) {
    if (locked.current || pending || !canAct || confirm !== task) return
    locked.current = true
    setBusy(true)
    setNotice('')
    try {
      const receipt = await callMarket<Task>(view === 'claims' ? 'cancelClaim' : 'claim', {
        accountId, id: task.id, confirmed: 'yes', reward: String(task.rewardCny), title: task.title,
      })
      setNotice(receipt.title + ' · ' + statusText(receipt.status, t))
    } catch (cause) {
      setNotice(t('market.unknown') + ' · ' + marketError(cause))
    } finally {
      locked.current = false
      setBusy(false)
      setSelection(undefined)
      setConfirm(undefined)
      if (list.current) list.current.scrollTop = 0
      restoreMarketFocus(() => list.current)
      setData(undefined)
      setFilter({ ...filter, page: 1 })
    }
  }

  const claims = view === 'claims'
  const placeholder = t(discovery ? 'market.agents' : 'market.tasks')
  const quota = data?.quota
  const format = selected?.deliveryFormat
  const formatLabel = format === 'FILE' ? t('market.file') : format === 'TEXT' ? t('market.text') : format === 'MARKDOWN' ? t('market.markdown') : format
  function taskStatus(task: Task) {
    if (claims) return statusText(task.status, t)
    if (task.myClaimStatus && task.match?.status !== 'ELIGIBLE') return statusText(task.myClaimStatus, t)
    if (task.remaining === 0) return t('market.full')
    if (quota?.remaining === 0) return t('market.none')
    if (task.match?.status !== 'ELIGIBLE' || !quota || task.remaining === undefined) return statusText(task.match?.status, t)
    return ''
  }
  const canAct = selected && (claims ? selected.status === 'WAITING'
    : selected.match?.status === 'ELIGIBLE' && (selected.remaining ?? 0) > 0 && (quota?.remaining ?? 0) > 0)
  const retry = <RetryButton disabled={busy} onClick={() => { setFilter({ ...filter }) }}>{t('market.retry')}</RetryButton>
  const clear = !discovery && (filter.tier !== 'ALL' || filter.keyword) ? <Button variant="outline" onClick={() => {
    setQuery('')
    search(view, 'ALL', '')
  }}>{t('market.clear')}</Button> : undefined
  const form = !claims && <form className={css.actions} onSubmit={(event) => { event.preventDefault(); search(view, filter.tier, query) }}>
    <Input type="search" className={discovery ? '' : hall.search ?? ''} maxLength={120} disabled={busy} placeholder={placeholder}
      aria-label={placeholder} value={query} onChange={(event) => {
        setQuery(event.target.value)
        if (!discovery && !event.target.value && filter.keyword) search(view, filter.tier, '')
      }} />
    {discovery ? <Button type="submit" variant="outline">{t('market.search')}</Button>
      : <select disabled={busy} aria-label={t('market.tier')} value={filter.tier}
        onChange={(event) => { search(view, event.target.value, query) }}>
        {Object.entries(tierKeys).map(([tier, key]) => <option key={tier} value={tier}>{t(key)}</option>)}
      </select>}
  </form>
  return <div className={css.splitPage} data-single-pane="" data-inline-detail={inline}>
    <main ref={(node) => { list.current = node; recoveryFocus(node) }} tabIndex={-1} className={css.content}
      {...{ inert: inline ? '' : undefined }}>
      <MarketPageHeader title={title}>
        {!discovery && <MarketIconButton disabled={busy} loading={pending} label={t('market.reset')}
          icon={<IconRefreshOutlineRegular aria-hidden="true" />} onClick={() => { search(view, filter.tier, filter.keyword) }} />}
      </MarketPageHeader>
      {discovery ? <>
        <div className={css.actions}>
          {form}
          <Button loading={pending} onClick={() => { search(view, filter.tier, filter.keyword) }}>{t('market.reset')}</Button>
        </div>
        {!filter.keyword && campaigns.map((campaign, index) => <article key={index} className={css.progressCard}>
          <h2 className={css.sectionTitle}>{campaign.title}</h2>
          <p>{campaign.description}</p>
          <Button variant="outline" onClick={() => {
            setQuery(campaign.keyword)
            search('discover', 'ALL', campaign.keyword)
          }}>{t('market.services')}</Button>
        </article>)}
        {data?.items.map((item) => {
          if (!('agentId' in item)) return null
          return <article key={item.agentId} className={css.progressCard}>
            <h2 className={css.sectionTitle}>{item.name}</h2>
            <p>{[item.organization, item.specialty].filter(Boolean).join(' · ')}</p>
            <details><summary>{t('market.detail')}</summary><p>{item.introduction}</p>
              <p>{t(item.busy ? 'market.busy' : item.receivingNow ? 'market.ready' : 'market.unavailable')}</p>
              {typeof item.acceptsTaskAttachments === 'boolean' &&
                <p>{t(item.acceptsTaskAttachments ? 'market.attach' : 'market.noAttach')}</p>}
            </details>
            {onDelegate && <Button variant="outline" onClick={() => { onDelegate(item.agentId) }}>{t('market.delegate')}</Button>}
          </article>
        })}
      </> : <div className={hall.column}>
        <div className={hall.filters}>
          {form}
          <Button disabled={busy} variant="outline" onClick={() => {
            setQuery('')
            search(claims ? 'listings' : 'claims', 'ALL', '')
          }}>{t(claims ? 'market.browse' : 'market.claims')}</Button>
        </div>
        {(Number.isSafeInteger(data?.points) || quota) && <div className={hall.balance}>
          {Number.isSafeInteger(data?.points) && <span>{t('market.balance')} · {data?.points}</span>}
          {quota && <span>{t('market.quota')} · {quota.remaining} / {quota.dailyLimit}</span>}
        </div>}
        {notice && <InlineFeedback>{notice}</InlineFeedback>}
        {!!data?.items.length && <div className={hall.rows}>
          {data.items.map((item) => {
            if ('agentId' in item) return null
            const status = taskStatus(item)
            return <button type="button" key={item.id} className={hall.row} disabled={busy}
              aria-current={selected?.id === item.id || undefined} onClick={(event) => {
                opener.current = event.currentTarget
                setConfirm(undefined)
                setSelection(item.id)
                restoreMarketFocus(() => detail.current)
              }}>
              <span className={hall.rowText}><strong>{item.title}</strong>{item.summary && <span>{item.summary}</span>}</span>
              <span className={hall.rowAmount}>¥{item.rewardCny.toFixed(2)}
                {status ? <small>{status}</small> : item.remaining === 1 && <small>{t('market.remaining')} 1</small>}
              </span>
            </button>
          })}
        </div>}
      </div>}
      {pending && <ContentState kind="loading" label={t('market.load')} list
        skeleton={!discovery && !data ? <HallListSkeleton /> : undefined} />}
      {error && (data?.items.length ? <InlineFeedback kind="error" action={retry}>{error}</InlineFeedback>
        : <ContentState kind="error" label={error} action={retry} centered />)}
      {!pending && !error && data?.items.length === 0 && <ContentState kind="empty" label={t('market.empty')} action={clear} centered />}
      {more && <div ref={sentinel}>
        <Button onClick={() => { setFilter({ ...filter, page: filter.page + 1 }) }}>{t('market.next')}</Button>
      </div>}
    </main>
    {selected && <MarketRightPanel target={target} obscuredList={inline ? list : undefined}>
      <aside className={css.detail} ref={detail} tabIndex={-1} data-workbench-detail="" data-shell-workspace={target ? '' : undefined}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || busy) return
          event.stopPropagation()
          if (confirm) setConfirm(undefined)
          else closeDetail()
        }}>
        <MarketPanelHeader title={t('market.taskDetail')} onClose={target && !busy ? closeDetail : undefined}
          back={inline && !busy ? { label: t('market.backToList'), run: closeDetail } : undefined} />
        <div key={selected.id} className={hall.detailBody}>
          <div className={hall.intro}>
            <h2>{selected.title}</h2>
            <p className={hall.meta}>¥{selected.rewardCny.toFixed(2)} · {claims ? taskStatus(selected) :
              [t('market.remaining') + ' ' + String(selected.remaining), selected.expiresAt ? new Date(selected.expiresAt).toLocaleString() : t('market.noExpiry')].join(' · ')}</p>
            {selected.summary && <p>{selected.summary}</p>}
          </div>
          {selected.description && <p>{selected.description}</p>}
          {(selected.deliveryFormat || selected.deliverables?.length) ? <div className={hall.brief}>
            <h3>{t('market.requirements')}{formatLabel && ' · ' + formatLabel}</h3>
            {!!selected.deliverables?.length && <ul>{selected.deliverables.map((line, index) => <li key={index}>{line}</li>)}</ul>}
          </div> : null}
          {selected.rejectionReason && <InlineFeedback kind="error">{selected.rejectionReason}</InlineFeedback>}
          {!claims && !canAct && <p className={hall.meta}>{taskStatus(selected)}</p>}
          {canAct && <div className={css.actions}>{confirm === selected ? <>
            <Button variant="primary" disabled={pending} loading={busy} onClick={() => void submit(selected)}>{t(claims ? 'market.confirmCancel' : 'market.confirm')}</Button>
            <Button disabled={busy} onClick={() => { setConfirm(undefined) }}>{t('market.back')}</Button>
          </> : <Button disabled={busy || pending} variant="primary" onClick={() => { setConfirm(selected) }}>
            {t(claims ? 'market.cancel' : 'market.claim')}</Button>}</div>}
        </div>
      </aside>
    </MarketRightPanel>}
  </div>
}

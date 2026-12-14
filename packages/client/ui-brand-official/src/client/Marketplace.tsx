/** Account-scoped professional directory and platform listings. */
import { useEffect, useRef, useState } from 'react'
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TaskFlowTranslate } from './locales.ts'
import { callMarket, marketError } from './MarketBridge.ts'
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
type Props = { onDelegate?: ((id: string) => void) | undefined; accountId: string; discovery: boolean; t: TaskFlowTranslate }
const tierKeys = { ALL: 'market.all', BOUNTY: 'market.bounty', MEDIUM: 'market.medium', LOW: 'market.low' } as const
const labels = {
  UNAVAILABLE: 'market.unavailable', ALREADY_CLAIMED: 'market.claimed', ASSESSMENT_REQUIRED: 'market.assess',
  QUOTA_EXHAUSTED: 'market.none', ELIGIBILITY_REQUIRED: 'market.verify', BELOW_THRESHOLD: 'market.match',
  PENDING: 'market.check', WAITING: 'market.wait', EXECUTING: 'market.run', PENDING_REVIEW: 'market.review',
  CANCELLED: 'market.cancelled', FAILED: 'market.failed', VALIDATION_FAILED: 'market.failed',
  REMOVED: 'market.closed', EXPIRED: 'market.closed', COMPLETED: 'market.done',
} as const

function statusText(value: string | undefined, t: TaskFlowTranslate) {
  return t(value && Object.hasOwn(labels, value) ? labels[value as keyof typeof labels] : 'market.unverified')
}

function rowId(item: Row) { return 'agentId' in item ? item.agentId : item.id }

/** Remount on identity change so old pages and pending confirmations cannot transfer.
 * @param props - Account, selected directory and display language.
 * @returns The searchable list and its receipt region.
 */
export function Marketplace({ accountId, discovery, onDelegate, t }: Props) {
  const [view, setView] = useState<View>(discovery ? 'discover' : 'listings')
  const [campaigns, setCampaigns] = useState<Campaign[]>([])
  const [query, type] = useState('')
  const [filter, setFilter] = useState({ tier: 'ALL', keyword: '', page: 1 })
  const [data, setData] = useState<Page>()
  const [pending, setPending] = useState(true)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const locked = useRef(false)
  const sentinel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let current = true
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
      }).catch((cause) => { if (current) setError(marketError(cause)) })
      .finally(() => { if (current) setPending(false) })
    return () => { current = false }
  }, [view, filter, accountId])

  useEffect(() => {
    if (!discovery) return
    let current = true
    void callMarket<{ campaigns: Campaign[] }>('desktopCatalog', { accountId }).then((result) => {
      if (current && Array.isArray(result?.campaigns)) setCampaigns(result.campaigns)
    }).catch(() => { if (current) setCampaigns([]) })
    return () => { current = false }
  }, [accountId, discovery])

  const more = data?.hasMore && !pending && !error && !busy && !confirm
  useEffect(() => {
    if (!more || !sentinel.current || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect()
        setFilter(current => current === filter ? { ...filter, page: filter.page + 1 } : current)
      }
    })
    observer.observe(sentinel.current)
    return () => observer.disconnect()
  }, [more, filter])

  function search(next: View, tier: string, keyword: string) {
    setView(next)
    setConfirm('')
    setNotice('')
    setData(undefined)
    setPending(true)
    setFilter({ keyword: keyword.trim(), tier, page: 1 })
  }

  async function submit(task: Task) {
    if (locked.current || confirm !== task.id) return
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
      setConfirm('')
      setData(undefined)
      setFilter({ ...filter, page: 1 })
    }
  }

  const claims = view === 'claims'
  const placeholder = t(discovery ? 'market.agents' : 'market.tasks')
  return <>
    <div className={css.actions}>
      {!discovery && <Button disabled={busy} variant="outline" onClick={() => {
        type('')
        search(claims ? 'listings' : 'claims', 'ALL', '')
      }}>{t(claims ? 'market.browse' : 'market.claims')}</Button>}
      {!claims && <form className={css.actions} onSubmit={(event) => { event.preventDefault(); search(view, filter.tier, query) }}>
        <Input type="search" maxLength={120} disabled={busy} placeholder={placeholder} aria-label={placeholder}
          value={query} onChange={event => type(event.target.value)} />
        <Button type="submit" disabled={busy} variant="outline">{t('market.search')}</Button>
      </form>}
      <Button disabled={busy} loading={pending} onClick={() => search(view, filter.tier, filter.keyword)}>{t('market.reset')}</Button>
    </div>
    {discovery && !filter.keyword && campaigns.map((campaign, index) => <article key={index} className={css.progressCard}>
      <h2 className={css.sectionTitle}>{campaign.title}</h2>
      <p>{campaign.description}</p>
      <Button variant="outline" onClick={() => {
        type(campaign.keyword)
        search('discover', 'ALL', campaign.keyword)
      }}>{t('market.services')}</Button>
    </article>)}
    {view === 'listings' && <div className={css.actions}>{Object.entries(tierKeys).map(([tier, key]) =>
      <Button key={tier} size="sm" disabled={busy} aria-pressed={filter.tier === tier}
        variant={filter.tier === tier ? 'primary' : 'outline'} onClick={() => search(view, tier, query)}>{t(key)}</Button>)}</div>}
    {Number.isSafeInteger(data?.points) && <p>{t('market.balance')} · {data?.points}</p>}
    {data?.quota && <p>{t('market.quota')} · {data.quota.remaining} / {data.quota.dailyLimit}</p>}
    {notice && <p role="status">{notice}</p>}
    {data?.items.map((item) => {
      if ('agentId' in item) return <article key={item.agentId} className={css.progressCard}>
        <h2 className={css.sectionTitle}>{item.name}</h2>
        <p>{[item.organization, item.specialty].filter(Boolean).join(' · ')}</p>
        <details><summary>{t('market.detail')}</summary><p>{item.introduction}</p>
          <p>{t(item.busy ? 'market.busy' : item.receivingNow ? 'market.ready' : 'market.unavailable')}</p>
          {typeof item.acceptsTaskAttachments === 'boolean' &&
            <p>{t(item.acceptsTaskAttachments ? 'market.attach' : 'market.noAttach')}</p>}
        </details>
        {onDelegate && <Button variant="outline" onClick={() => onDelegate(item.agentId)}>{t('market.delegate')}</Button>}
      </article>
      const eligible = item.match?.status === 'ELIGIBLE' && (item.remaining ?? 0) > 0 && (data.quota?.remaining ?? 0) > 0
      const canAct = claims ? item.status === 'WAITING' : eligible
      return <article className={css.progressCard} key={item.id}>
        <h2 className={css.sectionTitle}>{item.title}</h2>
        <p>¥{item.rewardCny} · {claims ? statusText(item.status, t) :
          [t('market.remaining') + ' ' + item.remaining, item.expiresAt ? new Date(item.expiresAt).toLocaleString() : t('market.noExpiry')].join(' · ')}</p>
        {item.summary && <p>{item.summary}</p>}
        {item.rejectionReason && <p>{item.rejectionReason}</p>}
        {item.description && <details><summary>{t('market.detail')}</summary><p>{item.description}</p>
          <p>{item.deliveryFormat}</p>{item.deliverables?.map((line, index) => <p key={index}>{line}</p>)}</details>}
        {!claims && !canAct && <p>{statusText(item.myClaimStatus ?? item.match?.status, t)}</p>}
        {canAct && <div className={css.actions}>{confirm === item.id ? <>
          <Button variant="primary" loading={busy} onClick={() => void submit(item)}>{t(claims ? 'market.confirmCancel' : 'market.confirm')}</Button>
          <Button disabled={busy} onClick={() => setConfirm('')}>{t('market.back')}</Button>
        </> : <Button disabled={busy || pending} variant="outline" onClick={() => setConfirm(item.id)}>
          {t(claims ? 'market.cancel' : 'market.claim')}</Button>}</div>}
      </article>
    })}
    {pending && <p role="status">{t('market.load')}</p>}
    {error && <p role="alert" className={css.error}>{error} <Button onClick={() => setFilter({ ...filter })}>{t('market.retry')}</Button></p>}
    {!pending && !error && data?.items.length === 0 && <p role="status">{t('market.empty')}</p>}
    {more && <div ref={sentinel}><Button onClick={() => setFilter({ ...filter, page: filter.page + 1 })}>{t('market.next')}</Button></div>}
  </>
}

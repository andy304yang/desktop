import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { useEffect, useRef, useState } from 'react'
import { ContentState, InlineFeedback, RetryButton, Button, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import { SprixReceivingAccount, type ReceivingAccount } from './SprixReceivingAccount.tsx'
import { SprixJobEligibility } from './SprixJobEligibility.tsx'
import { SprixRecharge } from './SprixRecharge.tsx'
import { SprixHelp } from './SprixHelp.tsx'
import type { AccountTranslate } from './locales.ts'
import css from './SprixWallet.module.css'

interface SprixMarketBridge {
  call<T>(action: string, input?: Record<string, string>): Promise<T>
}

export function sprixMarket() {
  return (globalThis as typeof globalThis & { sprixTestMarket?: SprixMarketBridge }).sprixTestMarket
}

export type SprixProfile = { id: string; nickname: string; maskedPhone: string; points: number; avatarUrl?: string }
type Entry = { id: number; createdAt: string }
type Page<T> = { items: T[]; page: number; totalPages: number; hasPrevious: boolean; hasNext: boolean }
type PendingWithdrawal = { requestId: string; amountCny: string }
export type SprixWalletOverview = {
  points: {
    balance: number
    cloudUsageNetPoints?: number
    marketDelegationNetPoints?: number
    settledTaskPoints?: number
    entries: Page<Entry & {
      label: string
      detail?: string
      taskTitle?: string
      taskGroupId?: string
      taskGroupNo?: string
      points: number
      balanceAfter: number
    }>
  }
  receivingAccount?: { status: string; accountMasked?: string }
  withdrawals?: Page<Withdrawal>
  pendingWithdrawal?: PendingWithdrawal
  withdrawalRecoveryUnavailable?: true
  earnings: {
    availableEarnings: number
    totalEarnings: number
    processingEarnings: number
    canWithdraw?: boolean
    withdrawalBlockedReason?: string
    entries: Page<Entry & { taskId?: string; title?: string; amountCny: number }>
  }
}
type Withdrawal = {
  id: string
  applicationNo: string
  amountCny: number
  appliedAt: string
  status: string
  receivingAccountMasked?: string
  receivingAccountNameMasked?: string
  payoutAt?: string
  withheldTaxCny?: number
  auditReason?: string
}
type Tab = 'points' | 'earnings' | 'withdrawals'

const withdrawalStatus: Record<string, string> = {
  UNDER_REVIEW: '处理中',
  PENDING_PAYOUT: '处理中',
  PAID: '已打款',
  PAYOUT_FAILED: '打款失败',
  REJECTED: '审核未通过',
}

const amount = new Intl.NumberFormat('zh-CN')
const pointsChange = new Intl.NumberFormat('zh-CN', { signDisplay: 'exceptZero' })
const taskIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
export const yuan = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' })
const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' })
export const formatAsset = (value: number | undefined, formatter = amount) =>
  value != null && Number.isFinite(value) ? formatter.format(value) : '—'

type WithdrawalRecovery = 'eligibility' | 'bind' | 'rebind'
type WithdrawalResult = { applicationNo: string } | {
  error: string
  retryable?: boolean
  nextAction?: WithdrawalRecovery
  pendingWithdrawal?: PendingWithdrawal
}
const withdrawalRecoveryLabel: Record<WithdrawalRecovery, string> = {
  eligibility: '开通接单资格', bind: '绑定提现账户', rebind: '换绑提现账户',
}
const withdrawalCap = 1_000_000

function receivingAccountLabel(account: SprixWalletOverview['receivingAccount']) {
  if (account?.status === 'BOUND') return account.accountMasked || '已绑定'
  return account?.status === 'UNBOUND' ? '未绑定' : '状态待确认'
}

function WithdrawForm({ wallet, accountId, onBack, onSubmitted, onBusy, onRecover, t }: {
  t: AccountTranslate
  wallet: SprixWalletOverview
  accountId: string
  onBack: (tab: 'earnings' | 'withdrawals') => void
  onSubmitted: (applicationNo: string) => void
  onBusy: (busy: boolean) => void
  onRecover: (action: WithdrawalRecovery) => void
}) {
  const [value, setValue] = useState(wallet.pendingWithdrawal?.amountCny ?? '')
  const requestId = useRef(wallet.pendingWithdrawal?.requestId)
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(wallet.pendingWithdrawal ? '这笔提现申请的结果待核对。' : '')
  const [recovery, setRecovery] = useState<WithdrawalRecovery>()
  const [uncertain, setUncertain] = useState(Boolean(wallet.pendingWithdrawal))
  const [attempted, setAttempted] = useState(false)
  const available = wallet.earnings.availableEarnings
  const numeric = Number(value)
  const invalid = !value ? '请输入提现金额'
    : !/^\d+(?:\.\d{1,2})?$/.test(value) ? '请输入有效的提现金额'
      : numeric <= 0 ? '请输入大于 0 的金额'
        : numeric > withdrawalCap ? '单笔提现金额不能超过 ¥1,000,000'
          : !uncertain && numeric > available ? '提现金额不能超过当前可提现收益' : ''

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current || recovery) return
    setAttempted(true)
    const market = sprixMarket()
    if (invalid || !market) return
    const id = requestId.current ??= randomUUID()
    pending.current = true
    setBusy(true)
    onBusy(true)
    setError('')
    try {
      const result = await market.call<WithdrawalResult>('applyWithdrawal', {
        accountId, requestId: id, amountCny: numeric.toFixed(2),
      })
      if ('applicationNo' in result) {
        onSubmitted(result.applicationNo)
      } else {
        if (result.pendingWithdrawal) {
          requestId.current = result.pendingWithdrawal.requestId
          setValue(result.pendingWithdrawal.amountCny)
        }
        setUncertain(result.retryable === true)
        setRecovery(result.nextAction)
        setError(result.error)
      }
    } catch {
      setUncertain(true)
      setError('暂时无法确认结果，请查看提现记录或重试同一笔申请。')
    } finally {
      pending.current = false
      setBusy(false)
      onBusy(false)
    }
  }

  return <form onSubmit={(event) => { void submit(event) }}>
    <div className={css.withdrawBody}>
      {uncertain && <div><h3>核对原申请</h3><p>{t('sprixWithdrawalPending')}</p></div>}
      <p>可提现 {formatAsset(available, yuan)} · 提现处理中 {formatAsset(wallet.earnings.processingEarnings, yuan)}</p>
      <p>支付宝收款账户 · {receivingAccountLabel(wallet.receivingAccount)}</p>
      <div className={css.withdrawField}>
        <label htmlFor="sprix-withdrawal-amount">提现金额（元）</label>
        <div className={css.withdrawAmount}>
          <span aria-hidden="true">¥</span>
          <Input className={css.amountInput ?? ''} id="sprix-withdrawal-amount" type="text" inputMode="decimal" autoFocus
            aria-invalid={attempted && Boolean(invalid)} aria-describedby={error || (attempted && invalid) ? 'sprix-withdrawal-error' : undefined}
            disabled={busy || uncertain || recovery !== undefined} value={value} onChange={(event) => {
              const next = event.target.value
              if (!/^\d{0,7}(?:\.\d{0,2})?$/.test(next)) return
              setValue(next)
              setError('')
              requestId.current = undefined
            }} />
          <Button size="sm" type="button" disabled={busy || uncertain || recovery !== undefined} onClick={() => {
            setValue(Math.min(available, withdrawalCap).toFixed(2))
            setError('')
            requestId.current = undefined
          }}>全部</Button>
        </div>
      </div>
      {!uncertain && <dl className={css.withdrawTerms}>
        <dt>{t('sprixTaxLabel')}</dt><dd>{t('sprixEarningsTax')}</dd>
        <dt>{t('sprixTimeLabel')}</dt><dd>{t('sprixWithdrawalEstimate')}</dd>
      </dl>}
      {(error || (attempted && invalid)) && <InlineFeedback id="sprix-withdrawal-error" kind="error">{error || invalid}</InlineFeedback>}
    </div>
    <div className={css.withdrawActions}>
      <Button variant="outline" type="button" disabled={busy} onClick={() => onBack(uncertain ? 'withdrawals' : 'earnings')}>
        {uncertain ? '查看提现记录' : '返回收益'}
      </Button>
      {recovery ? <Button variant="primary" type="button" disabled={busy} onClick={() => onRecover(recovery)}>
        {withdrawalRecoveryLabel[recovery]}
      </Button> : <Button variant="primary" type="submit" disabled={busy} loading={busy}>
        {uncertain ? '重试同一笔申请' : '确认申请'}
      </Button>}
    </div>
  </form>
}

export function SprixWallet({ close, accountId, onTaskOpened, t, initialTab = 'points' }: {
  initialTab?: 'points' | 'earnings'
  t: AccountTranslate
  close: () => void
  accountId: string
  onTaskOpened?: () => void
}) {
  const [recharging, recharge] = useState(false)
  const [paid, setPaid] = useState(false)
  const [tab, setTab] = useState<Tab>(initialTab)
  const [page, setPage] = useState(1)
  const [request, retry] = useState(0)
  const [loaded, setLoaded] = useState<{ accountId: string; tab: Tab; page: number; request: number; wallet: SprixWalletOverview | null }>()
  const [applying, setApplying] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [receipt, setReceipt] = useState('')
  const [receiving, setReceiving] = useState<ReceivingAccount>()
  const [openingEligibility, setOpeningEligibility] = useState(false)
  const [receivingFeedback, setReceivingFeedback] = useState('')
  const [navigationError, setNavigationError] = useState('')
  const [helpOpen, setHelpOpen] = useState(false)
  const market = sprixMarket()
  useEffect(() => {
    let active = true
    void (market?.call<SprixWalletOverview>('walletOverview', { accountId, tab, page: String(page) })
      ?? Promise.resolve(null)).then((value) => {
      if (!active) return
      const available = tab === 'points' ? value?.points : value?.earnings
      setLoaded({ accountId, tab, page, request, wallet: available ? value : null })
    }, () => {
      if (active) setLoaded({ accountId, tab, page, request, wallet: null })
    })
    return () => { active = false }
  }, [market, accountId, tab, page, request])

  const snapshot = loaded?.accountId === accountId && loaded.tab === tab && loaded.page === page && loaded.request === request
    ? loaded.wallet : undefined
  const failed = snapshot === null
  const wallet = snapshot ?? undefined
  const ledger = tab === 'points' ? wallet?.points.entries : wallet?.earnings.entries
  const pagination = tab === 'withdrawals' ? wallet?.withdrawals : ledger
  const cloudUsage = wallet?.points?.cloudUsageNetPoints
  const marketUsage = wallet?.points?.marketDelegationNetPoints
  const cumulativeConsumption = typeof cloudUsage === 'number' && typeof marketUsage === 'number'
    ? cloudUsage + marketUsage : undefined
  function select(next: Tab) {
    setNavigationError('')
    setApplying(false)
    setTab(next)
    setPage(1)
  }
  function openWalletTask(recordId: string, recordType: 'published' | 'accepted') {
    const handled = !window.dispatchEvent(new CustomEvent('sprix:open-wallet-task', {
      cancelable: true, detail: { accountId, recordId, recordType },
    }))
    if (handled) (onTaskOpened ?? close)()
    else setNavigationError('暂时无法打开任务详情，请稍后重试。')
  }
  function recoverWithdrawal(action: WithdrawalRecovery) {
    setApplying(false)
    if (action === 'eligibility') setOpeningEligibility(true)
    else setReceiving({ bound: action === 'rebind' })
  }
  function returnFromEligibility() {
    setOpeningEligibility(false)
    retry(value => value + 1)
  }
  if (recharging && market) return <SprixRecharge key={accountId} t={t} market={market} accountId={accountId}
    close={() => { recharge(false); retry(value => value + 1) }}
    paid={() => { setPaid(true); recharge(false); select('points'); retry(value => value + 1) }} />
  if (openingEligibility && market) return <SprixJobEligibility t={t} key={accountId} accountId={accountId} market={market}
    onClose={returnFromEligibility} onOpened={() => {
      window.dispatchEvent(new Event('sprix:eligibility-changed'))
      returnFromEligibility()
    }} />
  if (receiving && market) return <SprixReceivingAccount t={t} key={accountId} accountId={accountId} current={receiving} market={market}
    onClose={() => { setReceiving(undefined); retry(value => value + 1) }} onBound={() => {
      setReceivingFeedback(receiving.bound ? '支付宝收款账户已换绑' : '支付宝收款账户已绑定')
      setReceiving(undefined)
      retry(value => value + 1)
    }} />
  if (helpOpen) return <SprixHelp t={t} close={() => setHelpOpen(false)} />
  const earningsTabs = <div className={css.tabs} aria-label="收益记录类型">
    <Button size="sm" aria-pressed={tab === 'earnings'} onClick={() => select('earnings')}>收益明细</Button>
    <Button size="sm" aria-pressed={tab === 'withdrawals'} onClick={() => select('withdrawals')}>提现记录</Button>
  </div>
  return <Modal open title={applying && wallet ? '申请提现' : '钱包'} closeLabel="关闭钱包" onClose={() => { if (!submitting) close() }}
    className={(applying && wallet ? css.withdrawDialog : css.dialog) as string} contentClassName={css.dialogContent as string}>
    {applying && wallet ? <WithdrawForm t={t} wallet={wallet} accountId={accountId} onBusy={setSubmitting} onRecover={recoverWithdrawal}
      onBack={(next) => {
        select(next)
        retry(value => value + 1)
      }} onSubmitted={(applicationNo) => {
        setReceipt(applicationNo)
        select('withdrawals')
        retry(value => value + 1)
      }} /> : <>
      <div className={`${css.tabs} ${css.walletCategories}`} aria-label="钱包分类">
        <Button size="sm" aria-pressed={tab === 'points'} onClick={() => select('points')}>积分</Button>
        <Button size="sm" aria-pressed={tab !== 'points'} onClick={() => select('earnings')}>收益</Button>
      </div>
      {receipt && tab !== 'points' && <p role="status" className={css.receipt}>提现申请已提交 · {receipt}</p>}
      {receivingFeedback && tab !== 'points' && <p role="status">{receivingFeedback}</p>}
      {wallet && <>
        <div className={css.balances}>
          {tab === 'points' ? <>
            <div><small>当前积分余额</small><strong>{formatAsset(wallet.points.balance)}</strong></div>
            <div><small>{cumulativeConsumption === undefined ? '已结算委托消耗' : '累计消耗'}</small>
              <strong>{formatAsset(cumulativeConsumption ?? wallet.points.settledTaskPoints)}</strong></div>
          </> : <>
            <div><small>可提现</small><strong>{formatAsset(wallet.earnings.availableEarnings, yuan)}</strong></div>
            <div><small>累计收益</small><strong>{formatAsset(wallet.earnings.totalEarnings, yuan)}</strong></div>
            <div><small>提现处理中</small><strong>{formatAsset(wallet.earnings.processingEarnings, yuan)}</strong></div>
          </>}
        </div>
        {tab === 'points' && <div className={css.walletActions}>
          <Button variant="primary" onClick={() => { setPaid(false); recharge(true) }}>{t('sprixRecharge')}</Button>
          {paid && <span role="status">{t('sprixPaid')}</span>}
        </div>}
        {tab !== 'points' && <>
          <div className={css.receivingSummary}>
            <p>支付宝收款账户 · {receivingAccountLabel(wallet.receivingAccount)}</p>
            <div className={css.walletActions}>
              <Button variant="primary" type="button" disabled={wallet.withdrawalRecoveryUnavailable
                  || (!wallet.pendingWithdrawal && wallet.earnings.canWithdraw !== true)}
              onClick={() => { setReceipt(''); setApplying(true) }}>
                {wallet.pendingWithdrawal ? '核对待确认的提现' : '申请提现'}
              </Button>
              {(wallet.receivingAccount?.status === 'BOUND' || wallet.receivingAccount?.status === 'UNBOUND') &&
                  <Button variant="outline" type="button" onClick={() => {
                    setReceivingFeedback('')
                    setReceiving({ bound: wallet.receivingAccount?.status === 'BOUND' })
                  }}>{wallet.receivingAccount.status === 'BOUND' ? '换绑提现账户' : '绑定提现账户'}</Button>}
            </div>
            {wallet.withdrawalRecoveryUnavailable && <p role="status">暂时无法读取待核对的提现申请。
              {' '}<Button type="button" onClick={() => retry(value => value + 1)}>重试读取</Button>
            </p>}
            {wallet.earnings.canWithdraw === false && wallet.earnings.withdrawalBlockedReason &&
                <p>{wallet.earnings.withdrawalBlockedReason}</p>}
            <p>{t('sprixEarningsTax')}</p>
          </div>
        </>}
      </>}
      {tab !== 'points' && earningsTabs}
      {failed ? <div className={css.walletUnavailable}><ContentState kind="error" label={t('sprixWalletUnavailable')}
        action={<RetryButton onClick={() => { retry(value => value + 1) }}>{t('platformRetry')}</RetryButton>} /></div>
        : !wallet ? <ContentState kind="loading" label={t('sprixWalletLoading')} list />
          : <section className={css.history} aria-label={tab === 'points' ? '积分流水' : tab === 'earnings' ? '收益明细' : '提现记录'}>
            {tab === 'points' && <h3>积分流水</h3>}
            {navigationError && <InlineFeedback kind="error">{navigationError}</InlineFeedback>}
            {tab === 'withdrawals' ? (
              !wallet.withdrawals ? <p role="status">暂时无法读取提现记录</p>
                : wallet.withdrawals.items.length ? <ul className={css.ledger}>
                  {wallet.withdrawals.items.map(entry => <li key={entry.id}>
                    <span>
                      <strong>{entry.applicationNo || '提现申请'}</strong>
                      <small>{date.format(new Date(entry.appliedAt))}</small>
                      {(entry.receivingAccountNameMasked || entry.receivingAccountMasked) &&
                      <small>{[entry.receivingAccountNameMasked, entry.receivingAccountMasked].filter(Boolean).join(' · ')}</small>}
                      {entry.status === 'PAID' && entry.payoutAt && <small>打款时间 {date.format(new Date(entry.payoutAt))}</small>}
                      {entry.status === 'REJECTED' && entry.auditReason && <small>原因 {entry.auditReason}</small>}
                      {entry.status === 'PAYOUT_FAILED' && <small>
                        本次提现未能完成，提现金额已退回可提现收益。请检查收款账户状态后重试。
                        {' '}<Button type="button" className={css.walletTask} onClick={() => setHelpOpen(true)}>帮助与说明</Button>
                      </small>}
                    </span>
                    <span>{formatAsset(entry.amountCny, yuan)}
                      <small>{withdrawalStatus[entry.status] ?? '状态待确认'}</small>
                      {entry.status === 'PAID' && entry.withheldTaxCny != null && <small>代扣税额 {formatAsset(entry.withheldTaxCny, yuan)}</small>}
                    </span>
                  </li>)}
                </ul> : <ContentState kind="empty" label={t('sprixWalletNoWithdrawals')} centered />
            ) : ledger?.items.length ? <ul className={css.ledger}>
              {ledger.items.map((entry) => {
                const isPoints = 'points' in entry
                const recordId = isPoints ? entry.taskGroupId : entry.taskId
                const title = isPoints ? entry.taskTitle || entry.label : entry.title || '收益记录'
                const context = isPoints
                  ? [entry.taskTitle ? entry.label : entry.detail, entry.taskGroupNo].filter(Boolean)
                  : []
                return <li key={entry.id}>
                  <span>{recordId && taskIdPattern.test(recordId) ? <Button type="button" className={css.walletTask}
                    onClick={() => openWalletTask(recordId, isPoints ? 'published' : 'accepted')}
                    aria-label={(isPoints ? '查看委托详情 ' : '查看接单详情 ') + title}>{title}</Button> : <strong>{title}</strong>}
                  <small>{[date.format(new Date(entry.createdAt)), ...context].join(' · ')}</small>
                  </span>
                  <span>{isPoints ? formatAsset(entry.points, pointsChange) + ' 积分' : formatAsset(entry.amountCny, yuan)}
                    {isPoints && <small>余额 {formatAsset(entry.balanceAfter)}</small>}
                  </span>
                </li>
              })}
            </ul> : <ContentState kind="empty" label={t(tab === 'points' ? 'sprixWalletNoPoints' : 'sprixWalletNoEarnings')} centered />}
            {pagination && pagination.totalPages > 1 && <div className={css.pagination}>
              <Button disabled={!pagination.hasPrevious} onClick={() => setPage(page - 1)}>上一页</Button>
              <span>{pagination.page} / {pagination.totalPages}</span>
              <Button disabled={!pagination.hasNext} onClick={() => setPage(page + 1)}>下一页</Button>
            </div>}
          </section>}
    </>}
  </Modal>
}

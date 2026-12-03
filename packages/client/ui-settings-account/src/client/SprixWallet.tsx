import { useEffect, useState } from 'react'
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import css from './SprixWallet.module.css'

interface SprixMarketBridge {
  call<T>(action: string, input?: Record<string, string>): Promise<T>
}

export function sprixMarket() {
  return (globalThis as typeof globalThis & { sprixTestMarket?: SprixMarketBridge }).sprixTestMarket
}

export type SprixProfile = { nickname: string; maskedPhone: string; points: number }
type Entry = { id: number; createdAt: string }
type Page<T> = { items: T[]; page: number; totalPages: number; hasPrevious: boolean; hasNext: boolean }
export type SprixWalletOverview = {
  points: {
    balance: number
    cloudUsageNetPoints?: number
    marketDelegationNetPoints?: number
    entries: Page<Entry & { label: string; detail?: string; points: number; balanceAfter: number }>
  }
  earnings: {
    availableEarnings: number
    totalEarnings: number
    processingEarnings: number
    entries: Page<Entry & { title?: string; amountCny: number }>
  }
}
type Tab = 'points' | 'earnings'

const amount = new Intl.NumberFormat('zh-CN')
export const yuan = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' })
const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' })
export const formatAsset = (value: number | undefined, formatter = amount) =>
  value != null && Number.isFinite(value) ? formatter.format(value) : '—'

export function SprixWallet({ close }: { close: () => void }) {
  const [tab, setTab] = useState<Tab>('points')
  const [page, setPage] = useState(1)
  const [request, retry] = useState(0)
  const [wallet, setWallet] = useState<SprixWalletOverview>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    setFailed(false)
    setWallet(undefined)
    void sprixMarket()?.call<SprixWalletOverview>('walletOverview', { tab, page: String(page) }).then(value => {
      if (active) setWallet(value)
    }).catch(() => {
      if (active) setFailed(true)
    })
    return () => { active = false }
  }, [tab, page, request])

  const ledger = tab === 'points' ? wallet?.points.entries : wallet?.earnings.entries
  function select(next: Tab) {
    setTab(next)
    setPage(1)
  }
  return <Modal open title="钱包" closeLabel="关闭钱包" onClose={close} className={css.dialog as string}>
    <div className={css.tabs} aria-label="钱包分类">
      <button aria-pressed={tab === 'points'} onClick={() => select('points')}>积分</button>
      <button aria-pressed={tab === 'earnings'} onClick={() => select('earnings')}>收益</button>
    </div>
    {failed ? <p role="alert">钱包暂时无法读取。 <button onClick={() => retry(value => value + 1)}>重试</button></p>
      : !wallet ? <p role="status">正在读取钱包…</p>
        : <>
          <div className={css.balances}>
            {tab === 'points' ? <>
              <div><small>当前积分余额</small><strong>{formatAsset(wallet.points.balance)}</strong></div>
              {wallet.points.cloudUsageNetPoints != null && <div><small>模型使用累计净消耗</small><strong>{formatAsset(wallet.points.cloudUsageNetPoints)}</strong></div>}
              {wallet.points.marketDelegationNetPoints != null && <div><small>市场委托累计净消耗</small><strong>{formatAsset(wallet.points.marketDelegationNetPoints)}</strong></div>}
            </> : <>
              <div><small>可提现</small><strong>{formatAsset(wallet.earnings.availableEarnings, yuan)}</strong></div>
              <div><small>累计收益</small><strong>{formatAsset(wallet.earnings.totalEarnings, yuan)}</strong></div>
              <div><small>提现处理中</small><strong>{formatAsset(wallet.earnings.processingEarnings, yuan)}</strong></div>
            </>}
          </div>
          <h3>{tab === 'points' ? '积分流水' : '收益明细'}</h3>
          {ledger?.items.length ? <ul className={css.ledger}>
            {ledger.items.map(entry => <li key={entry.id}>
              <span><strong>{'label' in entry ? entry.label : entry.title || '收益记录'}</strong>
                <small>{date.format(new Date(entry.createdAt))}{'detail' in entry && entry.detail ? ' · ' + entry.detail : ''}</small>
              </span>
              <span>{'points' in entry ? formatAsset(entry.points) + ' 积分' : formatAsset(entry.amountCny, yuan)}
                {'balanceAfter' in entry && <small>余额 {formatAsset(entry.balanceAfter)}</small>}
              </span>
            </li>)}
          </ul> : <p>暂无{tab === 'points' ? '积分流水' : '收益明细'}</p>}
          {ledger && ledger.totalPages > 1 && <div className={css.pagination}>
            <button disabled={!ledger.hasPrevious} onClick={() => setPage(page - 1)}>上一页</button>
            <span>{ledger.page} / {ledger.totalPages}</span>
            <button disabled={!ledger.hasNext} onClick={() => setPage(page + 1)}>下一页</button>
          </div>}
        </>}
  </Modal>
}

/** Server-priced purchases. Only a settled order refreshes the wallet as paid. */
import { useEffect, useRef, useState } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { AccountTranslate } from './locales.ts'
import type { sprixMarket } from './SprixWallet.tsx'
import css from './SprixWallet.module.css'

type Options = {
  testRechargeEnabled?: boolean
  plans: { code: string; amountCny: number; points: number }[]
  paymentProviders: { provider: string; name: string; available: boolean }[]
}
type Order = {
  id: string
  status: string
  points: number
  amountCny: number
  paymentProviderName: string
  qrCodeImage?: string
  expiresAt: string
  merchantOrderNo: string
}
type Props = {
  accountId: string
  market: NonNullable<ReturnType<typeof sprixMarket>>
  t: AccountTranslate
  close: () => void
  paid: () => void
}

/** Show one order at a time and never retry creation after a lost response.
 * @param props - Verified account and wallet callbacks.
 * @returns The recharge dialogue.
 */
export function SprixRecharge({ market, accountId, t, close, paid }: Props) {
  const [options, setOptions] = useState<Options>()
  const [code, select] = useState('')
  const [provider, choose] = useState('')
  const [order, setOrder] = useState<Order>()
  const [revision, reload] = useState(0)
  const [error, report] = useState('')
  const [busy, setBusy] = useState(false)
  const [uncertain, block] = useState(false)
  const running = useRef(false)
  const active = useRef(false)
  const plan = options?.plans.find(item => item.code === code)
  const methods = options?.paymentProviders.filter(item => item.available) ?? []
  const pending = order && (order.status === 'PENDING' || order.status === 'CREATING')
  useEffect(() => {
    active.current = true
    let current = true
    void market.call<Options>('rechargeOptions', { accountId }).then((data) => {
      if (!current) return
      if (!Array.isArray(data?.plans) || !Array.isArray(data.paymentProviders)) throw new Error(t('sprixReload'))
      setOptions(data)
      choose(data.paymentProviders.find(item => item.available)?.provider ?? '')
    }).catch(() => { if (current) report(t('sprixReload')) })
    return () => { active.current = false; current = false }
  }, [accountId, market, revision, t])

  async function request(action: 'testRecharge' | 'createRecharge' | 'refreshRecharge' | 'rechargeOrder') {
    if (running.current || !plan || (action !== 'testRecharge' && !provider) || uncertain) return
    running.current = true
    setBusy(true)
    report('')
    try {
      if (action === 'testRecharge') {
        const balance = await market.call<{ points: number }>(action, {
          accountId, planCode: code, amount: String(plan.amountCny), points: String(plan.points), confirmed: 'yes',
        })
        if (!Number.isSafeInteger(balance?.points)) throw new Error(t('sprixOrderUnknown'))
        if (active.current) paid()
        return
      }
      const next = await market.call<Order>(action, order ? { accountId, id: order.id } : {
        accountId, planCode: code, provider, amount: String(plan.amountCny), points: String(plan.points), confirmed: 'yes',
      })
      if (!active.current) return
      if (!next?.id || (order && next.id !== order.id) || plan.points !== next.points || plan.amountCny !== next.amountCny) {
        throw new Error(t('sprixOrderUnknown'))
      }
      setOrder(next)
      if (next.status === 'PAID') paid()
    } catch {
      if (active.current) {
        if (!order) block(true)
        report(t('sprixOrderUnknown'))
      }
    } finally {
      running.current = false
      if (active.current) setBusy(false)
    }
  }

  useEffect(() => {
    if (!pending || busy || error || !(Date.parse(order.expiresAt) > Date.now())) return
    const timer = setTimeout(() => { void request('rechargeOrder') }, 3000)
    return () => clearTimeout(timer)
  }, [pending, order, busy, error, request])

  return <Modal open title={t('sprixRecharge')} onClose={() => { if (!busy) close() }} closeLabel={t('sprixReturnWallet')}
    className={css.flowDialog ?? ''} contentClassName={css.dialogContent ?? ''}>
    <div className={css.receivingSummary}>
      {order ? <>
        <strong>{order.paymentProviderName} · ¥{order.amountCny} · {order.points} {t('sprixPoints')}</strong>
        <p>{order.merchantOrderNo}</p>
        {pending && order.qrCodeImage && Date.parse(order.expiresAt) > Date.now() &&
          /^data:image\/(?:svg\+xml|png);base64,/.test(order.qrCodeImage) &&
          <img alt={t('sprixScanPay')} width={200} height={200} src={order.qrCodeImage} />}
        <p role="status">{t(pending && Date.parse(order.expiresAt) > Date.now() ? 'sprixPending' : 'sprixEnded')}</p>
        <Button loading={busy} onClick={() => void request('refreshRecharge')}>{t('sprixCheckPayment')}</Button>
      </> : options ? <>
        <h3>{t('sprixPlan')}</h3>
        <div className={css.tabs}>{options.plans.map(item => <Button key={item.code} disabled={busy || uncertain}
          aria-pressed={code === item.code} onClick={() => select(item.code)}>¥{item.amountCny} · {item.points} {t('sprixPoints')}</Button>)}</div>
        <h3>{t('sprixChannel')}</h3>
        <div className={css.tabs}>{methods.map(item => <Button key={item.provider} disabled={busy || uncertain}
          aria-pressed={provider === item.provider} onClick={() => choose(item.provider)}>{item.provider.startsWith('mock-') ? t('sprixSimulated') + ' · ' : ''}{item.name}</Button>)}</div>
        {!methods.length && <p role="status">{t('sprixNoChannel')}</p>}
        {options.testRechargeEnabled === true && <Button disabled={!plan || plan.points > 100000 || uncertain}
          loading={busy} onClick={() => void request('testRecharge')}>{t('sprixTestRecharge')}</Button>}
        <Button variant="primary" disabled={!plan || !provider || uncertain} loading={busy}
          onClick={() => void request('createRecharge')}>{t('sprixOrder')}</Button>
      </> : error ? <Button onClick={() => { report(''); reload(n => n + 1) }}>{t('sprixReload')}</Button> : <p>{t('sprixLoading')}</p>}
      {error && <p role="alert">{error}</p>}
      <Button disabled={busy} onClick={close}>{t('sprixReturnWallet')}</Button>
    </div>
  </Modal>
}

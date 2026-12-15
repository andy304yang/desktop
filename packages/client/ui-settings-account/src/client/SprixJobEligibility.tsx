import { useEffect, useId, useState } from 'react'
import { InlineFeedback, Button, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { sprixMarket } from './SprixWallet.tsx'
import type { AccountTranslate } from './locales.ts'
import css from './SprixWallet.module.css'

export type JobEligibility = { open: boolean; realNameMasked?: string }
type IdentityVerification = {
  verificationId: string
  status: 'PENDING' | 'PASSED' | 'FAILED' | 'EXPIRED'
  realNameMasked?: string
  idCardMasked?: string
  qrCodeDataUri?: string
  message?: string
}

function EligibilityAgreement({ verification, busy, onAgree }: {
  verification: IdentityVerification
  busy: boolean
  onAgree: () => void
}) {
  const [deadline] = useState(() => Date.now() + 10_000)
  const [seconds, setSeconds] = useState(10)
  useEffect(() => {
    const timer = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
      setSeconds(remaining)
      if (!remaining) window.clearInterval(timer)
    }, 200)
    return () => window.clearInterval(timer)
  }, [deadline])
  return <>
    <p role="status">支付宝核验已通过 · {[verification.realNameMasked, verification.idCardMasked].filter(Boolean).join(' · ')}</p>
    <h3>闪电AI 接单服务协议</h3>
    <p>开通后，你授权当前账号下的 Agent 在符合平台规则时承接任务，并按任务验收与结算规则获得收益。</p>
    <div className={css.walletActions}><Button variant="primary" disabled={busy || seconds > 0} onClick={onAgree}>
      {busy ? '正在开通…' : seconds > 0 ? `同意并开通接单资格（${seconds} 秒）` : '同意并开通接单资格'}
    </Button></div>
  </>
}

export function SprixJobEligibility({ accountId, market, onClose, onOpened, embedded = false, t }: {
  t: AccountTranslate
  accountId: string
  market: NonNullable<ReturnType<typeof sprixMarket>>
  onClose: () => void
  onOpened: (eligibility: JobEligibility) => void | Promise<void>
  embedded?: boolean
}) {
  const fieldId = useId()
  const [realName, setRealName] = useState('')
  const [idCard, setIdCard] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [verification, setVerification] = useState<IdentityVerification>()
  const verificationId = verification?.verificationId

  useEffect(() => {
    if (!verificationId || verification?.status !== 'PENDING') return
    const id = verificationId
    let stopped = false
    let timer: number
    async function poll() {
      try {
        const value = await market.call<IdentityVerification>('readEligibilityVerification', { accountId, verificationId: id })
        if (stopped) return
        setVerification(value)
        if (value.status !== 'PENDING') return
      } catch { /* Keep waiting for the provider while the dialog is open. */ }
      if (!stopped) timer = window.setTimeout(() => { void poll() }, 2500)
    }
    timer = window.setTimeout(() => { void poll() }, 2500)
    return () => { stopped = true; window.clearTimeout(timer) }
  }, [market, accountId, verificationId, verification?.status])

  async function run(operation: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try { await operation() }
    catch (cause) {
      setError(cause instanceof Error
        ? cause.message.replace(/^Error invoking remote method 'sprix:market': (?:Error: )?/, '')
        : '请求未完成，请重试。')
    } finally { setBusy(false) }
  }
  function start(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void run(async () => {
      const value = await market.call<IdentityVerification>('startEligibilityVerification', {
        accountId, realName: realName.trim(), idCard: idCard.trim().toUpperCase(),
      })
      setVerification(value)
      setRealName('')
      setIdCard('')
    })
  }
  const content = <>
    {!verification ? <form className={css.withdrawForm} onSubmit={start}>
      <p>{t('sprixOwnIdentity')}</p>
      <label htmlFor={fieldId + '-name'}>真实姓名</label>
      <div className={css.withdrawAmount}>
        <Input className={css.amountInput ?? ''} id={fieldId + '-name'} value={realName} maxLength={60} autoComplete="off"
          disabled={busy} onChange={event => setRealName(event.target.value)} />
      </div>
      <label htmlFor={fieldId + '-card'}>身份证号</label>
      <div className={css.withdrawAmount}>
        <Input className={css.amountInput ?? ''} id={fieldId + '-card'} value={idCard} maxLength={18} autoComplete="off"
          disabled={busy} onChange={event => setIdCard(event.target.value)} />
      </div>
      <div className={css.walletActions}><Button variant="primary" type="submit" loading={busy} disabled={!realName.trim() || !/^\d{17}[\dXx]$/.test(idCard.trim())}>
        {t('sprixGeneratingVerification')}
      </Button></div>
    </form> : verification.status === 'PASSED'
      ? <EligibilityAgreement key={verification.verificationId} verification={verification} busy={busy} onAgree={() => {
        void run(async () => {
          const value = await market.call<JobEligibility>('openJobEligibility', {
            accountId, verificationId: verification.verificationId, agreed: 'yes',
          })
          if (!value.open) throw new Error('服务端尚未确认开通。')
          await onOpened(value)
        })
      }} /> : <>
        {verification.status === 'PENDING' ? <>
          {verification.qrCodeDataUri && /^data:image\/(?:png|jpeg|svg\+xml);base64,[\w+/=]+$/i.test(verification.qrCodeDataUri) &&
            <img width={180} height={180} alt="支付宝身份核验二维码" src={verification.qrCodeDataUri} />}
          <p role="status">{t('sprixVerifyWithAlipay')}</p>
        </> : <p role="alert">{verification.message || (verification.status === 'EXPIRED' ? '二维码已过期。' : '身份核验未通过。')}</p>}
        <div className={css.walletActions}><Button variant="outline" onClick={() => setVerification(undefined)}>重新填写身份信息</Button></div>
      </>}
    {error && <InlineFeedback kind="error">{error}</InlineFeedback>}
  </>
  if (embedded) return <section className={css.eligibilityPanel} aria-label="开通接单资格">
    <h2>开通接单资格</h2>
    {content}
    <div className={css.walletActions}><Button variant="outline" disabled={busy} onClick={onClose}>取消办理</Button></div>
  </section>
  return <Modal open title="开通接单资格" closeLabel="关闭资格办理" onClose={() => { if (!busy) onClose() }}
    className={css.flowDialog as string} contentClassName={css.dialogContent as string}>{content}</Modal>
}

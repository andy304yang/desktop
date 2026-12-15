import { useEffect, useId, useState } from 'react'
import { InlineFeedback, Button, Checkbox, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { sprixMarket } from './SprixWallet.tsx'
import { SprixJobEligibility, type JobEligibility } from './SprixJobEligibility.tsx'
import type { AccountTranslate } from './locales.ts'
import css from './SprixWallet.module.css'

export type ReceivingAccount = { bound: boolean; accountMasked?: string }
type Verification = {
  verificationId: string
  status: 'PENDING' | 'PASSED' | 'FAILED' | 'EXPIRED'
  qrCodeDataUri?: string
  message?: string
  accountMasked?: string
}
type Agreement = { agreementId: string; title?: string; url: string }

export function SprixReceivingAccount({ accountId, current, market, onClose, onBound, t }: {
  t: AccountTranslate
  accountId: string
  current: ReceivingAccount
  market: NonNullable<ReturnType<typeof sprixMarket>>
  onClose: () => void
  onBound: (account: ReceivingAccount) => void
}) {
  const [eligibility, setEligibility] = useState<JobEligibility>()
  const [openingEligibility, setOpeningEligibility] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [code, setCode] = useState('')
  const [resendAt, setResendAt] = useState(0)
  const [seconds, setSeconds] = useState(0)
  const [phoneToken, setPhoneToken] = useState<string>()
  const [alipay, setAlipay] = useState('')
  const [verification, setVerification] = useState<Verification>()
  const [agreement, setAgreement] = useState<Agreement>()
  const [agreed, setAgreed] = useState(false)
  const agreementLabelId = useId()
  const verificationId = verification?.verificationId
  const waitingForPhone = current.bound && !phoneToken
  const title = current.bound ? '换绑提现账户' : '绑定提现账户'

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

  useEffect(() => {
    let active = true
    void market.call<JobEligibility>('receivingEligibility', { accountId }).then((value) => {
      if (active) setEligibility(value)
    }, () => { if (active) setError('暂时无法核对接单资格，请重试。') })
    return () => { active = false }
  }, [accountId, market])

  useEffect(() => {
    if (!verificationId || verification?.status !== 'PENDING') return
    const id = verificationId
    let stopped = false
    let timer: number
    async function check() {
      try {
        const result = await market.call<Verification>('readReceivingVerification', { accountId, verificationId: id })
        if (stopped) return
        setVerification(result)
        if (result.status !== 'PENDING') return
      } catch { /* Retry status checks until the flow is closed or reaches a final state. */ }
      if (!stopped) timer = window.setTimeout(() => { void check() }, 2500)
    }
    timer = window.setTimeout(() => { void check() }, 2500)
    return () => { stopped = true; window.clearTimeout(timer) }
  }, [accountId, market, verificationId, verification?.status])

  useEffect(() => {
    if (!resendAt) return
    function tick() {
      const remaining = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000))
      setSeconds(remaining)
      if (!remaining) setResendAt(0)
    }
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [resendAt])

  if (openingEligibility) return <SprixJobEligibility t={t} accountId={accountId} market={market}
    onClose={onClose} onOpened={(next) => {
      setEligibility(next)
      setOpeningEligibility(false)
      window.dispatchEvent(new Event('sprix:eligibility-changed'))
    }} />
  return <Modal open title={title} closeLabel={'关闭' + title} onClose={() => { if (!busy) onClose() }}
    className={css.flowDialog as string} contentClassName={css.dialogContent as string}>
    {eligibility === undefined ? error
      ? <Button variant="outline" disabled={busy} onClick={() => void run(async () => {
        setEligibility(await market.call<JobEligibility>('receivingEligibility', { accountId }))
      })}>重试资格校验</Button>
      : <p role="status">正在核对接单资格…</p>
      : !eligibility.open ? <>
        <h3>{t('sprixEligibilityClosed')}</h3>
        <p>{t('sprixEligibilityNeedsIdentity')}</p>
        <div className={css.walletActions}>
          <Button variant="outline" onClick={onClose}>取消</Button>
          {!current.bound && <Button variant="primary" onClick={() => setOpeningEligibility(true)}>开通接单资格</Button>}
        </div>
      </> : waitingForPhone ? <>
        <p>请验证当前绑定的手机号。换绑成功前，原支付宝收款账户仍可使用。</p>
        <label htmlFor="sprix-receiving-code">短信验证码</label>
        <div className={css.withdrawAmount}>
          <Input className={css.amountInput ?? ''} id="sprix-receiving-code" inputMode="numeric" autoComplete="one-time-code" value={code}
            onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} />
          <Button variant="outline" disabled={busy || seconds > 0} onClick={() => void run(async () => {
            const result = await market.call<{ resendAfter?: number }>('sendReceivingCode', { accountId })
            const delay = result.resendAfter ?? 60
            setSeconds(delay)
            setResendAt(Date.now() + delay * 1000)
            setCode('')
          })}>{seconds > 0 ? seconds + ' 秒后重发' : '获取验证码'}</Button>
        </div>
        <div className={css.walletActions}><Button variant="primary" disabled={busy || code.length !== 6} onClick={() => void run(async () => {
          const result = await market.call<{ verificationToken?: string }>('verifyReceivingCode', { accountId, code })
          if (!result.verificationToken) throw new Error('暂时无法确认手机号核验结果。')
          setPhoneToken(result.verificationToken)
          setCode('')
        })}>验证手机号</Button></div>
      </> : <>
        <p>已核验的实名 · {eligibility.realNameMasked || '已认证'}</p>
        {verification?.status !== 'PASSED' && <>
          <label htmlFor="sprix-receiving-alipay">支付宝账户</label>
          <div className={css.withdrawAmount}>
            <Input className={css.amountInput ?? ''} id="sprix-receiving-alipay" value={alipay} maxLength={120} disabled={busy}
              onChange={(event) => { setAlipay(event.target.value); setVerification(undefined) }} />
            <Button variant="primary" disabled={busy || !alipay.trim()} onClick={() => void run(async () => {
              setVerification(await market.call<Verification>('startReceivingVerification', { accountId, alipay: alipay.trim() }))
            })}>{verification ? '重新生成二维码' : '生成支付宝二维码'}</Button>
          </div>
          {verification?.status === 'PENDING' && <>
            {verification.qrCodeDataUri && /^data:image\/(?:png|jpeg|svg\+xml);base64,[\w+/=]+$/i.test(verification.qrCodeDataUri) &&
              <img width={180} height={180} alt="支付宝收款账户核验二维码" src={verification.qrCodeDataUri} />}
            <p role="status">{t('sprixVerifyReceivingAccount')}</p>
          </>}
          {verification?.status === 'EXPIRED' && <p role="status">{t('sprixVerificationExpired')}</p>}
          {verification?.status === 'FAILED' && <p role="alert">{verification.message || '支付宝账户核验未通过。'}</p>}
        </>}
        {verification?.status === 'PASSED' && <>
          <p role="status">支付宝核验已通过{verification.accountMasked && ' · ' + verification.accountMasked}</p>
          {agreement && <>
            <p id={agreementLabelId}><a href={agreement.url} target="_blank" rel="noreferrer">{agreement.title || '查看云账户正式协议'}</a></p>
            <Checkbox label="我已阅读并同意" aria-describedby={agreementLabelId} checked={agreed} onChange={setAgreed} />
          </>}
          <div className={css.walletActions}>
            <Button variant="outline" disabled={busy} onClick={() => void run(async () => {
              setAgreed(false)
              setAgreement(await market.call<Agreement>('prepareReceivingAgreement', { accountId, verificationId: verification.verificationId }))
            })}>{agreement ? '重新加载收款协议' : '查看收款协议'}</Button>
            <Button variant="primary" disabled={busy || !agreement || !agreed} onClick={() => void run(async () => {
              if (!agreement || !agreed) return
              const result = await market.call<ReceivingAccount>('bindReceivingAccount', {
                accountId, verificationId: verification.verificationId, agreementId: agreement.agreementId,
                agreed: 'yes', ...(phoneToken && { phoneVerificationToken: phoneToken }),
              })
              onBound(result)
            })}>确认{current.bound ? '换绑' : '绑定'}</Button>
          </div>
        </>}
      </>}
    {error && <InlineFeedback kind="error">{error}</InlineFeedback>}
  </Modal>
}

import { useEffect, useRef, useState } from 'react'
import { InlineFeedback, Button, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { SprixProfile, sprixMarket } from './SprixWallet.tsx'
import css from './SprixWallet.module.css'
import accountCss from './AccountSection.module.css'

export function SprixPhoneChange({ profile, market, onClose }: {
  profile: SprixProfile
  market: NonNullable<ReturnType<typeof sprixMarket>>
  onClose: () => void
}) {
  const [verified, setVerified] = useState(false)
  const [newPhone, setNewPhone] = useState('')
  const [sentTo, setSentTo] = useState<string>()
  const [code, setCode] = useState('')
  const [resendUntil, setResendUntil] = useState(0)
  const [now, setNow] = useState(Date.now)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const running = useRef(false)
  const accountId = profile.id
  const target = verified ? newPhone : profile.maskedPhone
  const validPhone = /^1\d{10}$/.test(newPhone)
  const seconds = Math.max(0, Math.ceil((resendUntil - now) / 1000))

  useEffect(() => {
    if (!resendUntil) return
    const timer = window.setInterval(() => {
      const time = Date.now()
      setNow(time)
      if (time >= resendUntil) setResendUntil(0)
    }, 500)
    return () => window.clearInterval(timer)
  }, [resendUntil])

  function close() {
    if (running.current) return
    void market.call('cancelPhoneChange', { accountId }).catch(() => {})
    onClose()
  }

  async function run(next: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    try { await next() }
    catch (cause) {
      setError(cause instanceof Error ? cause.message.replace(/^Error invoking remote method 'sprix:market': (?:Error: )?/, '')
        : '请求未完成，请重试。')
    } finally { running.current = false; setBusy(false) }
  }

  function send() {
    void run(async () => {
      const result = await market.call<{ resendAfter: number }>(verified ? 'sendNewPhoneCode' : 'sendCurrentPhoneCode',
        verified ? { accountId, newPhone } : { accountId })
      const time = Date.now()
      setNow(time)
      setResendUntil(time + result.resendAfter * 1000)
      setCode('')
      setSentTo(target)
    })
  }

  const canSubmit = !busy && sentTo === target && code.length === 6 && (!verified || validPhone)
  return <Modal open title="换绑手机号" closeLabel="关闭手机号换绑" onClose={close}
    className={css.flowDialog as string} contentClassName={css.dialogContent as string}>
    <form className={accountCss.phoneChangeForm} aria-label="手机号换绑" onSubmit={(event) => {
      event.preventDefault()
      if (!canSubmit) return
      void run(async () => {
        if (!verified) {
          await market.call('verifyCurrentPhoneCode', { accountId, code })
          setVerified(true)
          setCode('')
          setSentTo(undefined)
          setResendUntil(0)
        } else if (await market.call<boolean>('confirmPhoneChange', { accountId, newPhone, code })) onClose()
      })
    }}>
      {verified ? <>
        <p>当前手机号已验证。换绑成功后，请使用新手机号重新登录。</p>
        <label htmlFor="sprix-new-phone">新手机号</label>
        <div className={css.withdrawAmount}>
          <span>+86</span><Input className={css.amountInput ?? ''} id="sprix-new-phone" autoComplete="tel-national" inputMode="tel" maxLength={11}
            value={newPhone} disabled={busy} aria-invalid={newPhone.length > 0 && !validPhone}
            onChange={(event) => { setNewPhone(event.target.value.replace(/\D/g, '')); setCode(''); setError('') }} />
        </div>
        {newPhone && !validPhone && <p role="status">请输入正确手机号</p>}
      </> : <p>请先验证当前绑定的手机号 {profile.maskedPhone}。</p>}
      <label htmlFor="sprix-phone-change-code">短信验证码</label>
      <div className={css.withdrawAmount}>
        <Input className={css.amountInput ?? ''} id="sprix-phone-change-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code}
          disabled={busy} onChange={(event) => { setCode(event.target.value.replace(/\D/g, '')); setError('') }} />
        <Button type="button" variant="outline" disabled={busy || seconds > 0 || (verified && !validPhone)} onClick={send}>
          {seconds > 0 ? seconds + ' 秒后重新获取' : sentTo === target ? '重新获取验证码' : '获取验证码'}
        </Button>
      </div>
      {error && <InlineFeedback kind="error">{error}</InlineFeedback>}
      <div className={accountCss.actions}>
        <Button type="button" variant="outline" disabled={busy} onClick={close}>取消</Button>
        {verified && <Button type="button" variant="outline" disabled={busy} onClick={() => void run(async () => {
          await market.call('cancelPhoneChange', { accountId })
          setVerified(false); setCode(''); setSentTo(undefined); setResendUntil(0); setNewPhone('')
        })}>返回上一步</Button>}
        <Button type="submit" variant="primary" disabled={!canSubmit}>{verified ? '确认换绑' : '下一步'}</Button>
      </div>
    </form>
  </Modal>
}

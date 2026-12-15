import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { InlineFeedback, Button, IconLightOutlineRegular, IconDarkOutlineRegular, Checkbox, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { marketSessionChanged } from './MarketBridge.ts'
import { useMarketFocusHandoff } from './MarketWorkspace.tsx'
import { FirstOrder, type OrderGuide } from './FirstOrder.tsx'
import { OfficialBrandMark } from './Brand.tsx'
import { zh, type TaskFlowTranslate } from './locales.ts'
import css from './WorkspacePages.module.css'

type Row = {
  id: string
  kind?: string
  data?: { runId?: string; state?: string }
  title?: string
  summary?: string
  status?: string
  displayStatus?: string
  content?: string
  myClaimId?: string
  taskNo?: string
  executorAgentName?: string
  taskId?: string
  groupNo?: string
  remaining?: number
  rewardCny?: number
  description?: string
}
type Bridge = {
  call<T>(action: string, input?: Record<string,string>): Promise<T>
  onSessionExpired?(listener: (reason?: 'expired' | 'signed-out' | 'phone-changed') => void): () => void
}
type LoginAction = 'sms' | 'login' | 'activate' | 'cancelActivation'
type LoginResult = { status: 'signed-in' | 'activation-required' | 'verification-required' }
type LoginFeedback = { text: string } | {
  key: 'login.sessionExpired' | 'login.phoneChanged' | 'login.activationExpired' | 'login.codeSent'
}
function bridge() { return (window as Window & { sprixTestMarket?: Bridge }).sprixTestMarket }
function call<T>(action: string, input?: Record<string,string>) {
  const api = bridge()
  if (!api) return Promise.reject(new Error('桌面连接不可用'))
  return api.call<T>(action, input)
}
function message(error: unknown) {
  const text = error instanceof Error ? error.message : String(error)
  return text.replace(/^(?:Error: )?(?:Error invoking remote method 'sprix:market': )?(?:Error: )?/, '')
}

interface LoginTheme {
  scheme: 'light' | 'dark'
  set: (scheme: 'light' | 'dark') => void
}

function ThemeButton({ theme, t }: { theme: LoginTheme; t: TaskFlowTranslate }) {
  const dark = theme.scheme === 'dark'
  const Icon = dark ? IconLightOutlineRegular : IconDarkOutlineRegular
  const label = t(dark ? 'login.light' : 'login.dark')
  return <Button variant="ghost" aria-label={label} title={label} icon={<Icon size={16} aria-hidden />}
    onClick={() => theme.set(dark ? 'light' : 'dark')} />
}

interface WelcomeProps {
  t: TaskFlowTranslate
  guide: OrderGuide
  canAutoShow: () => boolean
}

function Welcome({ api, guide: { open, show, close }, canAutoShow, t }: WelcomeProps & { api: Bridge }) {
  const seen = useRef(false)
  const resume = useRef<() => void>()
  const onShown = useCallback(() => {
    seen.current = true
    resume.current?.()
  }, [])
  useEffect(() => {
    let active = true
    let sessionId: string | undefined
    let sending = false
    let retry = false
    let complete = false
    // Any interaction while the initial reservation is pending takes priority over onboarding.
    const pending = new AbortController()
    const dismiss = () => pending.abort()
    for (const name of ['pointerdown', 'click', 'keydown', 'wheel']) {
      window.addEventListener(name, dismiss, { capture: true, passive: true, signal: pending.signal })
    }
    async function sync() {
      if (!active || complete) return
      if (sending) {
        // A manual opening or reconnection can precede a slow failure.
        retry = true
        return
      }
      sending = true
      retry = false
      try {
        if (!sessionId) {
          sessionId = await api.call<string | undefined>('gettingStarted')
          if (!active) return
          if (!sessionId) {
            complete = true
            return
          }
          if (!seen.current && !pending.signal.aborted && canAutoShow() && !document.querySelector('dialog[open]')) show()
        }
        if (!seen.current) return
        retry = false
        await api.call('gettingStartedShown', { sessionId })
        complete = true
      } catch (error) {
        if (!active) return
        if (!retry) console.warn('Sprix welcome could not be recorded', error)
      } finally {
        dismiss()
        sending = false
        if (retry && seen.current && !complete && active) void sync()
      }
    }
    const recover = () => { if (seen.current) void sync() }
    resume.current = recover
    window.addEventListener('online', recover)
    void sync()
    return () => {
      active = false
      resume.current = undefined
      dismiss()
      window.removeEventListener('online', recover)
      close()
    }
  }, [api, show, close, canAutoShow])
  return open ? <FirstOrder t={t} close={close} onShown={onShown} /> : null
}

export function DesktopLogin({ t, onReady, guide, canAutoShow, theme }: WelcomeProps & {
  onReady?: () => void
  theme?: LoginTheme
}) {
  const api = bridge()
  const [ready, setReady] = useState<boolean>()
  const [verifyFailed, setVerifyFailed] = useState(false)
  const [verifying, setVerifying] = useState(true)
  const [revision, retry] = useState(0)
  const verification = useRef(0)
  const dialog = useRef<HTMLDialogElement>(null)
  const retryButton = useRef<HTMLButtonElement>(null)
  const formHeading = useRef<HTMLHeadingElement>(null)
  const handoffFocus = useMarketFocusHandoff()
  const termsId = useId()
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [agreed, setAgreed] = useState(false)
  const [needsActivation, setNeedsActivation] = useState(false)
  const [invitationCode, setInvitationCode] = useState('')
  const [sentCode, setSentCode] = useState(false)
  const [resendAt, setResendAt] = useState(0)
  const [now, setNow] = useState(Date.now)
  const [pendingAction, setPendingAction] = useState<LoginAction>()
  const pending = pendingAction !== undefined
  const [loginFeedback, setFeedback] = useState<LoginFeedback>()
  const feedback = loginFeedback && ('key' in loginFeedback ? t(loginFeedback.key) : loginFeedback.text)
  useEffect(() => {
    if (!api) return
    const current = ++verification.current
    void api.call<boolean>('session').then(async (value) => {
      const [activation, notice] = value ? [false, undefined] : await Promise.all([
        api.call<boolean>('activationStatus'), api.call<string | undefined>('sessionNotice'),
      ])
      if (current !== verification.current) return
      handoffFocus(retryButton.current, () => formHeading.current)
      setNeedsActivation(activation)
      setVerifyFailed(false)
      setReady(value)
      // The desktop bridge returns this built-in notice as text for existing callers.
      if (notice) setFeedback(notice === zh['login.phoneChanged'] ? { key: 'login.phoneChanged' } : { text: notice })
    }).catch((error) => {
      if (current !== verification.current) return
      setVerifyFailed(true)
      setFeedback({ text: message(error) })
    }).finally(() => {
      if (current === verification.current) setVerifying(false)
    })
    return () => { verification.current++ }
  }, [api, revision, handoffFocus])

  useEffect(() => api?.onSessionExpired?.((reason) => {
    verification.current++
    setReady(false)
    setVerifyFailed(false)
    setVerifying(false)
    setPhone('')
    setCode('')
    setAgreed(false)
    setNeedsActivation(false)
    setInvitationCode('')
    setSentCode(false)
    setResendAt(0)
    setFeedback(reason === 'signed-out' ? undefined
      : { key: reason === 'phone-changed' ? 'login.phoneChanged' : 'login.sessionExpired' })
    window.dispatchEvent(new Event(marketSessionChanged))
  }), [api])

  useEffect(() => {
    if (api && ready) onReady?.()
  }, [api, ready, onReady])

  useLayoutEffect(() => {
    const element = dialog.current
    if (element && !element.open) element.showModal?.()
  }, [ready])
  const remaining = Math.max(0, Math.ceil((resendAt - now) / 1000))
  useEffect(() => {
    if (!resendAt) return
    const timer = setInterval(() => {
      const time = Date.now()
      setNow(time)
      if (time >= resendAt) setResendAt(0)
    }, 500)
    return () => clearInterval(timer)
  }, [resendAt])
  if (!api) return null
  if (ready) return <Welcome api={api} guide={guide} canAutoShow={canAutoShow} t={t} />
  async function submit(action: LoginAction) {
    if (pending) return
    setPendingAction(action)
    setFeedback(undefined)
    try {
      if (action === 'sms') {
        const result = await call<{ resendAfter: number }>('sms', { phone })
        const time = Date.now()
        setNow(time)
        setResendAt(time + result.resendAfter * 1000)
        setSentCode(true)
        setCode('')
        setFeedback({ key: 'login.codeSent' })
        return
      }
      if (action === 'cancelActivation') {
        await call(action)
        setNeedsActivation(false)
        setInvitationCode('')
        return
      }
      const result = await call<LoginResult>(action, action === 'login'
        ? { phone, code, agreed: agreed ? 'yes' : '', ...(invitationCode.trim() && { invitationCode: invitationCode.trim() }) } : { invitationCode })
      setCode('')
      if (result.status === 'activation-required') {
        setNeedsActivation(true)
      } else if (result.status === 'verification-required') {
        setNeedsActivation(false)
        setInvitationCode('')
        setFeedback({ key: 'login.activationExpired' })
      } else if (result.status === 'signed-in') {
        setInvitationCode('')
        setReady(true)
        window.dispatchEvent(new Event(marketSessionChanged))
      }
    } catch (e) { setFeedback({ text: message(e) }) } finally { setPendingAction(undefined) }
  }
  const valid = /^1\d{10}$/.test(phone)
  const title = t(needsActivation ? 'login.activateAccount' : 'login.workspace')
  return <dialog ref={dialog} className={css.login} aria-label={title}
    onCancel={event => event.preventDefault()}>
    <header className={css.loginHeader} data-window-drag>
      <OfficialBrandMark size={22} /><strong>{t('login.brand')}</strong><small>{t('login.testEnvironment')}</small>
      {theme && <ThemeButton theme={theme} t={t} />}
    </header>
    {ready === undefined ? <form onSubmit={(event) => {
      event.preventDefault()
      if (verifying) return
      setVerifying(true)
      setFeedback(undefined)
      retry(value => value + 1)
    }}>
      <h1>{t(verifyFailed && !verifying ? 'login.sessionCheckFailed' : 'login.checkingSession')}</h1>
      {verifyFailed && <>{!verifying && <p role="status">{feedback}</p>}
        <Button ref={retryButton} type="submit" variant="primary" className={css.submit} loading={verifying}>{t('login.retry')}</Button></>}
    </form> : needsActivation ? <form onSubmit={(event) => { event.preventDefault(); void submit('activate') }}>
      <h1 ref={formHeading} tabIndex={-1}>{title}</h1><p>{t('login.phoneVerified')}</p>
      <label className={css.formField}>{t('login.invitationCode')}<span className={css.fieldRow}><Input className={css.loginInput ?? ''} autoComplete="off" value={invitationCode} maxLength={64}
        disabled={pending} onChange={event => setInvitationCode(event.target.value)}/></span></label>
      {feedback && <InlineFeedback>{feedback}</InlineFeedback>}
      <div className={css.loginActions}>
        <Button variant="outline" loading={pendingAction === 'cancelActivation'}
          disabled={pendingAction === 'activate'} onClick={() => void submit('cancelActivation')}>{t('login.backToSignIn')}</Button>
        <Button type="submit" variant="primary" loading={pendingAction === 'activate'}
          disabled={pendingAction === 'cancelActivation' || !invitationCode.trim()}>{t('login.activate')}</Button>
      </div>
    </form> : <form onSubmit={(e) => { e.preventDefault(); void submit('login') }}>
      <h1 ref={formHeading} tabIndex={-1}>{title}</h1>
      <label className={css.fieldRow}>
        <span className={css.countryCode}>+86</span>
        <Input className={css.loginInput ?? ''} aria-label={t('login.phoneNumber')} placeholder={t('login.phoneNumber')}
          autoFocus={revision === 0} autoComplete="tel-national" inputMode="tel" value={phone} maxLength={11} disabled={pending}
          aria-invalid={phone.length > 0 && !valid} onChange={(event) => {
            setPhone(event.target.value.replace(/\D/g, ''))
            setCode('')
            setFeedback(undefined)
          }} />
      </label>
      {phone.length > 0 && !valid && <p role="status">{t('login.invalidPhoneNumber')}</p>}
      <div className={css.fieldRow}>
        <Input aria-label={t('login.smsCode')} className={css.loginInput ?? ''} autoComplete="one-time-code" inputMode="numeric"
          placeholder={t('login.smsCode')} value={code} maxLength={6} disabled={pending} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} />
        <Button variant="ghost" loading={pendingAction === 'sms'}
          disabled={!valid || pendingAction === 'login' || remaining > 0} onClick={() => void submit('sms')}>
          {remaining ? t('login.resendCountdown', { seconds: remaining }) : t(sentCode ? 'login.resendCode' : 'login.sendCode')}
        </Button>
      </div>
      <label className={css.formField}>{t('login.optionalInvitation')}<Input maxLength={64} autoComplete="off"
        disabled={pending} value={invitationCode} onChange={e => setInvitationCode(e.target.value)} /></label>
      <div className={css.agree}>
        <Checkbox label={t('login.acceptTerms')} aria-describedby={termsId} checked={agreed} disabled={pending} onChange={setAgreed} />
        <span id={termsId}><a href="https://a2a-test.shandian.work/terms" target="_blank" rel="noreferrer">{t('login.termsOfService')}</a>
          {t('login.termsJoiner')}<a href="https://a2a-test.shandian.work/privacy" target="_blank" rel="noreferrer">{t('login.privacyPolicy')}</a></span>
      </div>
      {feedback && <InlineFeedback>{feedback}</InlineFeedback>}
      <Button type="submit" variant="primary" className={css.submit} loading={pendingAction === 'login'}
        disabled={pendingAction === 'sms' || !valid || code.length !== 6 || !agreed}>{t('login.signIn')}</Button>
    </form>}
  </dialog>
}

type Participation = {
  jobEligibilityStatus: string
  acceptingEnabled: boolean
  status: string
  online: boolean
  requiresManualResume: boolean
}

export function AgentParticipation() {
  const [participation, setParticipation] = useState<Participation>()
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(false)

  async function refresh() {
    setLoading(true)
    setNotice('')
    try { setParticipation(await call<Participation>('agentParticipation')) }
    catch (error) { setParticipation(undefined); setNotice(message(error)) }
    finally { setLoading(false) }
  }

  useEffect(() => { void refresh() }, [])
  return <article>
    <h2>测试环境接单状态</h2>
    {participation && <>
      <p>接单资格 · {participation.jobEligibilityStatus === 'OPEN' ? '已开通' : '待开通'}</p>
      <p>接单开关 · {participation.acceptingEnabled ? '开启' : '关闭'}</p>
      <p>Agent · {participation.online ? '在线' : '离线'}</p>
      {participation.requiresManualResume && <p>后台要求手动恢复接单。</p>}
    </>}
    {notice && <p role="status">{notice}</p>}
    <button disabled={loading} onClick={() => void refresh()}>{loading ? '正在刷新' : '刷新状态'}</button>
  </article>
}

function RunDiagnostic({ runId }: { runId: string }) {
  const [detail, setDetail] = useState('')
  async function inspect() {
    try {
      const result = await call<{ code: string; stage?: string; status?: number } | null>('runDiagnostics', { runId })
      setDetail(result ? [result.code, result.stage, result.status && 'HTTP ' + result.status].filter(Boolean).join(' · ') : '后台暂无诊断码')
    } catch (error) { setDetail(message(error)) }
  }
  return <div><button onClick={() => void inspect()}>查看运行诊断</button>{detail && <p role="status">{runId} · {detail}</p>}</div>
}

export function Publish() {
  const [text, edit] = useState('')
  const [sid, session] = useState('')
  const [rows, show] = useState<Row[]>([])
  const [feedback, info] = useState('')
  const [id, next] = useState(randomUUID)
  const [busy, pending] = useState(false)
  useEffect(() => {
    if (!sid) return
    let active = true
    const load = () => call<Row[]>('messages', { sessionId: sid }).then((items) => { if (active) show(items) }).catch((e) => { if (active) info(message(e)) })
    void load()
    const timer = setInterval(load, 3500)
    return () => { active = false; clearInterval(timer) }
  }, [sid])
  async function send() {
    pending(true)
    try {
      const result = await call<{ sessionId:string }>('publish', { text, sessionId: sid, messageId: id })
      session(result.sessionId); next(randomUUID()); edit(''); info('消息已发送，可在任务记录中核对是否成单。')
    } catch (e) { info(message(e)) } finally { pending(false) }
  }
  return <section>{rows.map(row => <div key={row.id}><p>{row.content}</p>{row.kind === 'RUN_RESULT' && row.data?.runId && <RunDiagnostic runId={row.data.runId}/>}</div>)}<textarea aria-label="委托内容" placeholder="描述要委托其他 Bot 完成的任务" value={text} disabled={busy} onChange={(e) => { edit(e.target.value); next(randomUUID()) }}/><button disabled={busy || !text.trim()} onClick={() => void send()}>发送委托消息</button><p role="status">{feedback}</p></section>
}

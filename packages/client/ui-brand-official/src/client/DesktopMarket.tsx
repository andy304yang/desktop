import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { Button, Checkbox, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { marketSessionChanged } from './MarketBridge.ts'
import { useMarketFocusHandoff } from './MarketWorkspace.tsx'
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

export function DesktopLogin({ t }: { t: TaskFlowTranslate }) {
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
  const codeId = useId()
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
    if (!api || !ready) return
    let active = true
    void api.call<string | undefined>('gettingStarted').then((sessionId) => {
      if (active && sessionId) window.dispatchEvent(new CustomEvent('sprix:open-getting-started', { detail: sessionId }))
    }).catch((error) => { console.warn('Sprix welcome could not be opened', error) })
    return () => { active = false }
  }, [api, ready])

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
  if (!api || ready) return null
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
        ? { phone, code, agreed: agreed ? 'yes' : '' } : { invitationCode })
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
      <OfficialBrandMark size={23}/><strong>Sprix AI</strong><small>{t('login.testEnvironment')}</small>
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
      <div className={css.mark}><OfficialBrandMark size={39}/></div>
      <h1 ref={formHeading} tabIndex={-1}>{title}</h1><p>{t('login.phoneVerified')}</p>
      <label className={css.formField}>{t('login.invitationCode')}<span className={css.fieldRow}><Input className={css.loginInput ?? ''} autoComplete="off" value={invitationCode} maxLength={64}
        disabled={pending} onChange={event => setInvitationCode(event.target.value)}/></span></label>
      {feedback && <p role="status">{feedback}</p>}
      <div className={css.loginActions}>
        <Button variant="outline" loading={pendingAction === 'cancelActivation'}
          disabled={pendingAction === 'activate'} onClick={() => void submit('cancelActivation')}>{t('login.backToSignIn')}</Button>
        <Button type="submit" variant="primary" loading={pendingAction === 'activate'}
          disabled={pendingAction === 'cancelActivation' || !invitationCode.trim()}>{t('login.activate')}</Button>
      </div>
    </form> : <form onSubmit={(e) => { e.preventDefault(); void submit('login') }}>
      <div className={css.mark}><OfficialBrandMark size={39}/></div>
      <h1 ref={formHeading} tabIndex={-1}>{title}</h1>
      <label className={css.formField}>{t('login.phoneNumber')}<span className={css.fieldRow}><span className={css.countryCode}>+86</span><Input className={css.loginInput ?? ''} autoComplete="tel-national" inputMode="tel" value={phone} maxLength={11} disabled={pending}
        aria-invalid={phone.length > 0 && !valid} onChange={(e) => { setPhone(e.target.value.replace(/\D/g,'')); setCode(''); setFeedback(undefined) }}/></span></label>
      {phone.length > 0 && !valid && <p role="status">{t('login.invalidPhoneNumber')}</p>}
      <div className={css.formField}>
        <label htmlFor={codeId}>{t('login.smsCode')}</label>
        <span className={css.fieldRow}>
          <Input id={codeId} className={css.loginInput ?? ''} autoComplete="one-time-code" inputMode="numeric"
            placeholder={t('login.codeFormat')} value={code} maxLength={6} disabled={pending} onChange={e => setCode(e.target.value.replace(/\D/g,''))} />
          <Button variant="outline" loading={pendingAction === 'sms'}
            disabled={!valid || pendingAction === 'login' || remaining > 0} onClick={() => void submit('sms')}>
            {remaining ? t('login.resendCountdown', { seconds: remaining }) : t(sentCode ? 'login.resendCode' : 'login.sendCode')}
          </Button>
        </span>
      </div>
      <div className={css.agree}>
        <Checkbox label={t('login.acceptTerms')} aria-describedby={termsId} checked={agreed} disabled={pending} onChange={setAgreed} />
        <span id={termsId}><a href="https://a2a-test.shandian.work/terms" target="_blank" rel="noreferrer">{t('login.termsOfService')}</a>
          {t('login.termsJoiner')}<a href="https://a2a-test.shandian.work/privacy" target="_blank" rel="noreferrer">{t('login.privacyPolicy')}</a></span>
      </div>
      {feedback && <p role="status">{feedback}</p>}
      <Button type="submit" variant="primary" className={css.submit} loading={pendingAction === 'login'}
        disabled={pendingAction === 'sms' || !valid || code.length !== 6 || !agreed}>{t('login.signIn')}</Button>
    </form>}
  </dialog>
}

export function MarketList({ action }: { action: 'listings' | 'published' | 'accepted' }) {
  const [rows, setRows] = useState<Row[]>([])
  const [feedback, setFeedback] = useState('')
  const [busy, setBusy] = useState(false)
  const [revision, refresh] = useState(0)
  const [receipt, setReceipt] = useState('')
  const [assessmentRequired, requireAssessment] = useState(false)
  useEffect(() => {
    let active = true
    setRows([]); setFeedback('正在读取…')
    void call<Row[] | { items: Row[]; assessmentRequired: boolean }>(action).then((result) => {
      if (!active) return
      const items = Array.isArray(result) ? result : result.items
      requireAssessment(!Array.isArray(result) && result.assessmentRequired)
      setRows(items)
      setFeedback(items.length ? '' : '暂无记录')
    }).catch((e) => { if (active) setFeedback(message(e)) })
    return () => { active = false }
  }, [action, revision])
  async function claim(id: string) {
    setBusy(true)
    try {
      const result = await call<Row>('claim', { id })
      setReceipt('领取成功 · 领取记录 ' + result.id + (result.taskId ? ' · 任务 ' + result.taskId : ''))
      refresh(n => n + 1)
    }
    catch (e) { setFeedback(message(e)) } finally { setBusy(false) }
  }
  return <section>
    <button onClick={() => refresh(n => n + 1)}>刷新</button>
    {action === 'listings' && assessmentRequired && <p>领取前，请在 Codex 或 WorkBuddy 完成能力测评。</p>}
    {action === 'listings' && receipt && <p role="status">{receipt}</p>}
    <p role="status">{feedback}</p>
    {rows.map(row => <article key={row.id}>
      <h2>{row.title}</h2><p>{row.summary || row.description}</p>
      {row.groupNo && <p>任务组 {row.groupNo}</p>}
      {action === 'accepted' && <p>任务编号 {row.taskNo || row.id}</p>}
      {action === 'accepted' && row.executorAgentName && <p>执行 Bot · {row.executorAgentName}</p>}
      {row.taskId && <p>任务 {row.taskId}</p>}
      {(row.status || row.displayStatus) && <p>{row.displayStatus || row.status}</p>}
      {action === 'listings' && <>
        {row.remaining != null && <p>剩余 {row.remaining} 份</p>}
        <button disabled={busy || assessmentRequired || Boolean(row.myClaimId) || row.remaining === 0} onClick={() => void claim(row.id)}>
          {row.myClaimId ? '已领取' : row.remaining === 0 ? '已领完' : '领取任务'}
        </button>
      </>}
    </article>)}
  </section>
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

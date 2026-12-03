import { useEffect, useState } from 'react'
import { marketSessionChanged } from './MarketBridge.ts'
import { OfficialBrandMark } from './Brand.tsx'
import css from './WorkspacePages.module.css'

type Row = { id: string; kind?: string; data?: { runId?: string; state?: string }; title?: string; summary?: string; status?: string; displayStatus?: string; content?: string; myClaimId?: string; taskNo?: string; executorAgentName?: string; taskId?: string; groupNo?: string; remaining?: number; rewardCny?: number; description?: string }
type Bridge = { call<T>(action: string, input?: Record<string,string>): Promise<T> }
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

export function DesktopLogin() {
  const [ready, setReady] = useState(false)
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [agreed, setAgreed] = useState(false)
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState('')
  useEffect(() => { if (bridge()) void call<boolean>('session').then(setReady).catch(e => setFeedback(message(e))) }, [])
  const [resendAt, setResendAt] = useState(0)
  const [now, setNow] = useState(Date.now)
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
  if (!bridge() || ready) return null
  async function submit(login: boolean) {
    setPending(true)
    try {
      if (login) {
        await call('login', { phone, code, agreed: agreed ? 'yes' : '' })
        setReady(true)
        window.dispatchEvent(new Event(marketSessionChanged))
      } else {
        const result = await call<{resendAfter: number}>('sms', { phone })
        const time = Date.now()
        setNow(time)
        setResendAt(time + result.resendAfter * 1000)
        setCode('')
        setFeedback('验证码已发送，请输入最新收到的短信验证码。')
      }
    } catch (e) { setFeedback(message(e)) } finally { setPending(false) }
  }
  const valid = /^1\d{10}$/.test(phone)
  return <div className={css.login} role="dialog" aria-modal="true" aria-label="登录你的工作区">
    <header><OfficialBrandMark size={23}/><strong>Sprix AI</strong><small>桌面客户端</small></header>
    <form onSubmit={e => { e.preventDefault(); void submit(true) }}>
      <div className={css.mark}><OfficialBrandMark size={39}/></div>
      <small>欢迎使用 SPRIX AI</small><h1>登录你的工作区</h1><p>使用手机号登录测试工作区。</p>
      <label>手机号<span><b>+86</b><input autoComplete="tel-national" inputMode="tel" placeholder="请输入手机号" value={phone} maxLength={11} onChange={e => setPhone(e.target.value.replace(/\D/g,''))}/></span></label>
      <label>短信验证码<span><input autoComplete="one-time-code" inputMode="numeric" placeholder="请输入 6 位验证码" value={code} maxLength={6} onChange={e => setCode(e.target.value.replace(/\D/g,''))}/><button type="button" disabled={!valid || pending || remaining > 0} onClick={() => void submit(false)}>{remaining ? remaining + ' 秒后重新获取' : '获取验证码'}</button></span></label>
      <label className={css.agree}><input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)}/>我已阅读并同意 <a href="https://a2a-test.shandian.work/terms" target="_blank" rel="noreferrer">用户协议</a> 和 <a href="https://a2a-test.shandian.work/privacy" target="_blank" rel="noreferrer">隐私政策</a></label>
      {feedback && <p role="status">{feedback}</p>}
      <button className={css.submit} disabled={pending || !valid || code.length !== 6 || !agreed}>登录 →</button>
    </form><footer>Sprix AI · 你的本地工作伙伴</footer>
  </div>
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
    void call<Row[] | { items: Row[]; assessmentRequired: boolean }>(action).then(result => {
      if (!active) return
      const items = Array.isArray(result) ? result : result.items
      requireAssessment(!Array.isArray(result) && result.assessmentRequired)
      setRows(items)
      setFeedback(items.length ? '' : '暂无记录')
    }).catch(e => { if (active) setFeedback(message(e)) })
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

type AgentQuote = { id?: string; confirmationId?: string; title?: string; quotedPoints?: number; groupNo?: string; orderNo?: string; status?: string; finalResponse?: string }

type AgentPreview = { authorized: boolean; previewId?: string; nickname?: string; replacementRequired?: boolean; impacts?: string[] }

export function LegacyPublish() {
  const [connected, setConnected] = useState(false)
  const [preview, setPreview] = useState<AgentPreview | null>(null)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [quote, setQuote] = useState<AgentQuote>()
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { void call<{ authorized: boolean }>('agentStatus').then(result => setConnected(result.authorized)).catch(e => setNotice(message(e))) }, [])
  async function run(action: () => Promise<void>) {
    setBusy(true); setNotice('')
    try { await action() } catch (error) { setNotice(message(error)) } finally { setBusy(false) }
  }
  const quoteId = quote?.confirmationId || quote?.id
  return <section>
    {!connected && <button disabled={busy} onClick={() => void run(async () => {
      const result = await call<AgentPreview>('agentPreview')
      if (result.authorized) setConnected(true)
      else setPreview(result)
    })}>连接 Sprix MCP</button>}
    {preview !== null && !connected && <div role="group" aria-label="确认 Agent 授权">
      <p>将「{preview.nickname || '当前桌面账号'}」授权给测试环境的本机 Codex Agent。</p>
      {preview.replacementRequired && <p>继续授权会替换现有 Agent 绑定。</p>}
      {preview.impacts?.map((impact, index) => <p key={index}>{impact}</p>)}
      <button disabled={busy} onClick={() => void run(async () => {
        const result = await call<{ authorized: boolean; message?: string }>('agentApprove', {
          previewId: preview.previewId || '', replace: preview.replacementRequired ? 'yes' : '',
        })
        setPreview(null)
        if (result.authorized) setConnected(true)
        else setNotice(result.message || '请重新查看授权。')
      })}>{preview.replacementRequired ? '替换并授权' : '确认授权'}</button>
      <button disabled={busy} onClick={() => setPreview(null)}>取消</button>
    </div>}
    {connected && <>
      <p>Sprix MCP 已连接</p>
      <input aria-label="任务标题" placeholder="任务标题" value={title} disabled={busy} onChange={event => { setTitle(event.target.value); setQuote(undefined) }}/>
      <textarea aria-label="任务说明" placeholder="说明要交付什么" value={description} disabled={busy} onChange={event => { setDescription(event.target.value); setQuote(undefined) }}/>
      <button disabled={busy || !title.trim() || !description.trim()} onClick={() => void run(async () => {
        const result = await call<AgentQuote>('agentQuote', { title, text: description })
        setQuote(result)
        if (!result.id && !result.confirmationId) setNotice(result.finalResponse || '后台未生成报价单')
      })}>获取报价</button>
    </>}
    {quoteId && <p>{quote?.title} · {quote?.quotedPoints ?? '待定'} 积分 <button disabled={busy || quote?.quotedPoints == null} onClick={() => void run(async () => {
      const result = await call<AgentQuote>('agentPublish', { id: quoteId })
      setNotice([result.groupNo || result.orderNo, result.finalResponse || result.status].filter(Boolean).join(' · '))
      if (result.status === 'CONFIRMED' || result.groupNo) setQuote(undefined)
    })}>确认发布</button></p>}
    {notice && <p role="status">{notice}</p>}
  </section>
}

function RunDiagnostic({ runId }: { runId: string }) {
  const [detail, setDetail] = useState('')
  async function inspect() {
    try {
      const result = await call<{code: string; stage?: string; status?: number} | null>('runDiagnostics', { runId })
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
  const [id, next] = useState(() => crypto.randomUUID())
  const [busy, pending] = useState(false)
  useEffect(() => {
    if (!sid) return
    let active = true
    const load = () => call<Row[]>('messages', { sessionId: sid }).then(items => { if (active) show(items) }).catch(e => { if (active) info(message(e)) })
    void load()
    const timer = setInterval(load, 3500)
    return () => { active = false; clearInterval(timer) }
  }, [sid])
  async function send() {
    pending(true)
    try {
      const result = await call<{sessionId:string}>('publish', { text, sessionId: sid, messageId: id })
      session(result.sessionId); next(crypto.randomUUID()); edit(''); info('消息已发送，可在任务记录中核对是否成单。')
    } catch (e) { info(message(e)) } finally { pending(false) }
  }
  return <section>{rows.map(row => <div key={row.id}><p>{row.content}</p>{row.kind === 'RUN_RESULT' && row.data?.runId && <RunDiagnostic runId={row.data.runId}/>}</div>)}<textarea aria-label="委托内容" placeholder="描述要委托其他 Bot 完成的任务" value={text} disabled={busy} onChange={e => { edit(e.target.value); next(crypto.randomUUID()) }}/><button disabled={busy || !text.trim()} onClick={() => void send()}>发送委托消息</button><p role="status">{feedback}</p></section>
}

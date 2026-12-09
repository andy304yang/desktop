import { useEffect, useRef, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { DesktopMcpApplicationView, DesktopMcpConnectRequest, DesktopMcpConnectResult } from '@deepseek-ai/dsh-api-remotes/client'
import { IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import css from './MarketPages.module.css'

export type DesktopMcpRemote = Pick<Context['remote']['mcpManager'], 'desktopApplications' | 'connectDesktopApplication'
  | 'completeDesktopMcpAuthorization' | 'cancelDesktopMcpAuthorization' | 'reauthorizeDesktopMcpApplication' | 'restart'>

const connectionErrors: Record<Extract<DesktopMcpConnectResult, { kind: 'rejected' }>['reason'], string> = {
  invalid: '请检查名称、描述和 HTTPS 地址，并确认连接风险。地址中不能包含密钥、Token 或跳转后的片段。',
  'duplicate-name': '已有同名应用。请使用其他名称。',
  'oauth-required': '授权未完成。请检查服务器的 OAuth 配置，或重新发起授权。',
  'connection-failed': '连接或工具发现失败。请检查最终 HTTPS 地址，以及服务器是否要求登录。',
  'no-tools': '已连接服务器，但没有发现可用工具。',
}

function statusLabel(app: DesktopMcpApplicationView): string {
  if (app.status === 'connected') return app.toolCount === undefined ? '已连接' : `已连接 · ${app.toolCount} 个工具`
  if (app.status === 'disabled') return '已停用'
  if (app.status === 'waiting-credentials') return '需要重新授权'
  if (app.status === 'failed') return '连接失败'
  return '连接中'
}

const authenticationLabels: Record<DesktopMcpApplicationView['auth'], string> = {
  none: '无需身份验证',
  oauth: 'OAuth',
  mixed: 'OAuth 或无需身份验证',
}

export function DesktopMcpApps({ remote, onBack, agentName }: {
  remote: DesktopMcpRemote
  onBack: () => void
  agentName?: string | undefined
}) {
  const [apps, setApps] = useState<DesktopMcpApplicationView[]>()
  const [loadFailed, setLoadFailed] = useState(false)
  const [dialog, setDialog] = useState<'add' | DesktopMcpApplicationView>()
  const [selectedId, setSelectedId] = useState<string>()
  const [existingId, setExistingId] = useState<string>()
  const [search, setSearch] = useState('')
  const [retrying, setRetrying] = useState<string>()
  const [retryFailed, setRetryFailed] = useState(false)
  const [showConnection, setShowConnection] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const heading = useRef<HTMLHeadingElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const listScroll = useRef(0)
  const opener = useRef<HTMLButtonElement | null>(null)
  const wasViewingDetails = useRef(false)
  const selected = apps?.find(app => app.id === selectedId)
  const hasDetails = selected !== undefined
  const searchTerm = search.trim().toLowerCase()
  const visible = apps?.filter(app =>
    app.name.toLowerCase().includes(searchTerm) || app.description.toLowerCase().includes(searchTerm))

  useEffect(() => {
    heading.current?.focus()
    if (!showConnection && list.current) list.current.scrollTop = listScroll.current
  }, [showConnection])
  useEffect(() => {
    if (hasDetails) wasViewingDetails.current = true
    else if (wasViewingDetails.current) {
      wasViewingDetails.current = false
      if (opener.current?.isConnected) opener.current.focus()
      else heading.current?.focus()
    }
  }, [hasDetails])

  useEffect(() => {
    let active = true
    let timer: number | undefined
    const refreshApps = async () => {
      try {
        const result = await remote.desktopApplications()
        if (!result.ok) throw result.error
        if (!active) return
        setApps(result.value)
        setLoadFailed(false)
      } catch {
        if (active) setLoadFailed(true)
      } finally {
        if (active) timer = window.setTimeout(() => void refreshApps(), 4_000)
      }
    }
    void refreshApps()
    return () => { active = false; window.clearTimeout(timer) }
  }, [remote, refresh])

  async function retry(id: string) {
    setRetrying(id)
    setRetryFailed(false)
    try {
      const result = await remote.restart(id)
      if (!result.ok) throw result.error
      setRefresh(value => value + 1)
    } catch {
      setRetryFailed(true)
    } finally { setRetrying(undefined) }
  }

  return <section className={css.mcpConfig} aria-label={showConnection ? '连接应用' : '应用配置'}>
    <header className={css.mcpHeading}>
      <button type="button" className={css.iconButton} aria-label={showConnection ? '返回应用' : '返回我的 Agent'}
        onClick={showConnection ? () => setShowConnection(false) : onBack}>
        <IconChevronLeftOutlineRegular aria-hidden="true"/>
      </button>
      <h2 ref={heading} tabIndex={-1}>{showConnection ? '连接应用' : agentName ? agentName + ' / 应用' : '应用管理'}</h2>
    </header>
    {agentName && !showConnection && <p className={css.muted}>以下应用与当前账号在这台电脑上的其他 Agent 共用。</p>}
    <div className={css.mcpListPane} hidden={showConnection}>
      <div className={css.mcpToolbar}>
        <input type="search" aria-label="搜索应用" placeholder="搜索应用" value={search} maxLength={100}
          onChange={(event) => {
            setSearch(event.target.value)
            if (list.current) list.current.scrollTop = 0
          }}/>
        <button type="button" className={css.button} onClick={() => {
          listScroll.current = list.current?.scrollTop ?? 0
          setShowConnection(true)
        }}>连接应用</button>
      </div>
      {loadFailed && <p role="status">暂时无法读取应用状态。</p>}
      {!apps && !loadFailed && <p role="status">正在读取应用…</p>}
      {apps && !apps.length && <p>当前设备尚无已保存的应用。</p>}
      {!!apps?.length && !visible?.length && <p>暂无匹配的应用。</p>}
      {!!visible?.length && <ul ref={list} className={css.mcpApps}>{visible.map(app => <li key={app.id}>
        <button type="button" className={css.mcpAppRow} aria-label={`查看应用 ${app.name}`} onClick={(event) => {
          opener.current = event.currentTarget
          setRetryFailed(false)
          setExistingId(undefined)
          setSelectedId(app.id)
        }}>
          <span><strong>{app.name}</strong><span>{app.description}</span><small>{statusLabel(app)}</small></span>
          <IconChevronRightOutlineRegular aria-hidden="true"/>
        </button>
      </li>)}</ul>}
    </div>
    {showConnection && <>
      <details className={css.mcpConnectActions}>
        <summary className={css.button}>添加自定义</summary>
        <button type="button" className={css.button} onClick={() => setDialog('add')}>添加自定义 MCP 服务器</button>
      </details>
      <p>暂无可直接连接的应用。</p>
    </>}
    {selected && !dialog && <Modal open title={selected.name} closeLabel="关闭应用详情"
      onClose={() => { setSelectedId(undefined); setExistingId(undefined) }} className={css.connectModal ?? ''}>
      <div className={css.mcpForm}>
        {existingId === selected.id && <p role="status">已找到相同的 MCP 配置，正在查看已有应用。</p>}
        <p>{selected.description}</p>
        <dl className={css.facts}>
          <div><dt>连接类型</dt><dd>远程 MCP</dd></div>
          <div><dt>身份验证</dt><dd>{authenticationLabels[selected.auth]}</dd></div>
          <div><dt>连接状态</dt><dd>{statusLabel(selected)}</dd></div>
        </dl>
        {retryFailed && <p role="alert" className={css.error}>未能重新启动连接，请稍后再试。</p>}
        <div className={css.actions}>
          {(selected.status === 'waiting-credentials' || selected.status === 'failed') && selected.canReauthorize &&
            <button type="button" className={css.button} onClick={() => setDialog(selected)}>重新授权</button>}
          {selected.status === 'failed' && <button type="button" className={css.button} disabled={retrying !== undefined}
            onClick={() => void retry(selected.id)}>{retrying === selected.id ? '正在重试…' : '重试连接'}</button>}
        </div>
      </div>
    </Modal>}
    {dialog && <DesktopMcpDialog remote={remote} application={dialog === 'add' ? undefined : dialog}
      close={() => setDialog(undefined)} saved={(existing) => {
        setDialog(undefined)
        if (dialog === 'add') setShowConnection(false)
        if (existing) {
          setApps(current => [
            ...(current?.filter(app => app.id !== existing.id) ?? []),
            existing,
          ])
          setRetryFailed(false)
          setExistingId(existing.id)
          setSelectedId(existing.id)
        }
        setRefresh(value => value + 1)
      }}/>}
  </section>
}

function DesktopMcpDialog({ remote, close, saved, application }: {
  remote: DesktopMcpRemote
  close: () => void
  saved: (existing?: DesktopMcpApplicationView) => void
  application?: DesktopMcpApplicationView | undefined
}) {
  const [draft, setDraft] = useState({ name: '', description: '', url: '', auth: '' as DesktopMcpConnectRequest['auth'] | '', riskConfirmed: false })
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState('')
  const request = useRef<AbortController>()
  const attemptId = useRef<string>()
  const [authorization, setAuthorization] = useState<Extract<DesktopMcpConnectResult, { kind: 'authorize' }>>()
  useEffect(() => () => {
    request.current?.abort()
    if (attemptId.current) void remote.cancelDesktopMcpAuthorization(attemptId.current).catch(() => undefined)
  }, [remote])

  function consume(result: DesktopMcpConnectResult) {
    if (result.kind === 'saved') saved()
    else if (result.kind === 'existing') saved(result.app)
    else if (result.kind === 'authorize') {
      attemptId.current = result.id
      setAuthorization(result)
    } else setFeedback(connectionErrors[result.reason])
  }

  async function verifyAuthorization(id: string) {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setFeedback('')
    setPending(true)
    try {
      const result = await remote.completeDesktopMcpAuthorization(id, controller.signal)
      if (controller.signal.aborted) return
      if (!result.ok) throw result.error
      attemptId.current = undefined
      setAuthorization(undefined)
      consume(result.value)
    } catch {
      if (!controller.signal.aborted) {
        void remote.cancelDesktopMcpAuthorization(id).catch(() => undefined)
        attemptId.current = undefined
        setAuthorization(undefined)
        setFeedback(connectionErrors['oauth-required'])
      }
    } finally {
      request.current = undefined
      if (!controller.signal.aborted) setPending(false)
    }
  }

  async function connect() {
    if (request.current) return
    const input = draft.auth && draft.riskConfirmed ? { ...draft, auth: draft.auth } : undefined
    const submit = application
      ? (signal: AbortSignal) => remote.reauthorizeDesktopMcpApplication(application.id, signal)
      : input && ((signal: AbortSignal) => remote.connectDesktopApplication(input, signal))
    if (!submit) return
    const controller = new AbortController()
    request.current = controller
    setFeedback('')
    setPending(true)
    try {
      const result = await submit(controller.signal)
      if (controller.signal.aborted) {
        if (result.ok && result.value.kind === 'authorize') {
          void remote.cancelDesktopMcpAuthorization(result.value.id).catch(() => undefined)
        }
        return
      }
      if (!result.ok) throw result.error
      consume(result.value)
    } catch {
      if (!controller.signal.aborted) setFeedback('应用未保存。请稍后重试。')
    } finally {
      request.current = undefined
      if (!controller.signal.aborted) setPending(false)
    }
  }

  return <Modal open title={application ? `重新授权 · ${application.name}` : '添加自定义 MCP 服务器'}
    closeLabel="关闭应用连接" onClose={close} className={css.connectModal ?? ''}>
    {authorization ? <div className={css.mcpForm}>
      <p>在浏览器授权后回到这里。客户端会核验授权并查找可用工具。</p>
      {pending && <p role="status">正在等待浏览器完成授权…</p>}
      <a className={css.button} data-primary
        href={authorization.url} target="_blank" rel="noopener noreferrer"
        onClick={(event) => {
          event.preventDefault()
          window.open(authorization.url, '_blank', 'noopener,noreferrer')
          void verifyAuthorization(authorization.id)
        }}>{pending ? '重新打开授权页面' : '打开授权页面'}</a>
      <button type="button" className={css.button} onClick={close}>取消</button>
    </div> : application ? <div className={css.mcpForm}>
      <p>授权成功并通过工具验证后，将更新这个应用的连接。</p>
      {feedback && <p role="alert" className={css.error}>{feedback}</p>}
      <div className={css.actions}>
        <button type="button" className={css.button} onClick={close}>取消</button>
        <button type="button" className={css.button} data-primary disabled={pending} onClick={() => void connect()}>
          {pending ? '正在准备授权…' : '开始重新授权'}
        </button>
      </div>
    </div> : <form className={css.mcpForm} onSubmit={(event) => { event.preventDefault(); void connect() }}>
      <label>名称<input required maxLength={40} data-modal-autofocus="" disabled={pending} value={draft.name}
        onChange={event => setDraft(value => ({ ...value, name: event.target.value }))}/></label>
      <label>描述<textarea required rows={2} maxLength={200} disabled={pending} value={draft.description}
        onChange={event => setDraft(value => ({ ...value, description: event.target.value }))}/></label>
      <label>服务器 URL<input required type="url" maxLength={2048} placeholder="https://example.com/mcp" disabled={pending}
        value={draft.url} onChange={event => setDraft(value => ({ ...value, url: event.target.value }))}/></label>
      <label>身份验证方式<select required disabled={pending} value={draft.auth}
        onChange={event => setDraft(value => ({ ...value, auth: event.target.value as typeof draft.auth }))}>
        <option value="">请选择</option>
        <option value="oauth">OAuth</option>
        <option value="none">无需身份验证</option>
        <option value="mixed">OAuth 或无需身份验证</option>
      </select></label>
      <label className={css.mcpRisk}><input type="checkbox" checked={draft.riskConfirmed} disabled={pending}
        onChange={event => setDraft(value => ({ ...value, riskConfirmed: event.target.checked }))}/>
        我已了解并愿意继续。远程服务在调用时可能收到工具参数和任务资料，请仅连接可信服务器。
      </label>
      {feedback && <p role="alert" className={css.error}>{feedback}</p>}
      <div className={css.actions}>
        <button type="button" className={css.button} onClick={close}>取消</button>
        <button type="submit" className={css.button} data-primary disabled={!draft.riskConfirmed || !draft.auth || pending}>
          {pending ? '正在连接并查找工具…' : '连接并保存'}
        </button>
      </div>
    </form>}
  </Modal>
}

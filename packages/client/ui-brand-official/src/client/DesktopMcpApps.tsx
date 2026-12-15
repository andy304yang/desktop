import { useEffect, useRef, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { DesktopMcpApplicationView, DesktopMcpConnectRequest, DesktopMcpConnectResult } from '@deepseek-ai/dsh-api-remotes/client'
import { ContentState, InlineFeedback, RetryButton, Button, Checkbox, IconChevronRightOutlineRegular, Input, Modal, Tag, type TagTone } from '@deepseek-ai/dsh-client-ui-primitives'
import { BotCapabilityHeader, BotCapabilityState } from './BotCapabilityPanel.tsx'
import type { TaskFlowTranslate } from './locales.ts'
import { restoreMarketFocus, useMarketFocusHandoff } from './MarketWorkspace.tsx'
import { callMarket, marketSessionChanged } from './MarketBridge.ts'
import css from './MarketPages.module.css'

type CatalogApp = Pick<DesktopMcpConnectRequest, 'name' | 'description' | 'url' | 'auth'>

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
  if (app.status === 'closed') return '未连接'
  if (app.status === 'waiting-credentials') return '需要重新授权'
  if (app.status === 'failed') return '连接失败'
  if (app.status === 'reconnecting') return '正在重新连接'
  return '连接中'
}

const authenticationLabels: Record<DesktopMcpApplicationView['auth'], string> = {
  none: '无需身份验证',
  oauth: 'OAuth',
  mixed: 'OAuth 或无需身份验证',
}

const statusTones = {
  connected: 'success', disabled: 'quiet', closed: 'quiet', 'waiting-credentials': 'warning',
  failed: 'danger', connecting: 'info', reconnecting: 'info',
} satisfies Record<DesktopMcpApplicationView['status'], TagTone>

export function DesktopMcpApps({ remote, agentName, onBack, onClose, t }: {
  t: TaskFlowTranslate
  remote: DesktopMcpRemote
  agentName?: string | undefined
  onBack: () => void
  onClose?: (() => void) | undefined
}) {
  const [apps, setApps] = useState<DesktopMcpApplicationView[]>()
  const [loadFailed, setLoadFailed] = useState(false)
  const [listRetrying, setListRetrying] = useState(false)
  const [catalog, setCatalog] = useState<CatalogApp[]>([])
  const [preset, setPreset] = useState<CatalogApp>()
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
  const connectButton = useRef<HTMLButtonElement>(null)
  const listRetryButton = useRef<HTMLButtonElement>(null)
  const connectionRetryButton = useRef<HTMLButtonElement>(null)
  const detailCloseButton = useRef<HTMLButtonElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const handoffFocus = useMarketFocusHandoff()
  const wasViewingDetails = useRef(false)
  const selected = apps?.find(app => app.id === selectedId)
  const hasDetails = selected !== undefined
  const searchTerm = search.trim().toLowerCase()
  const visible = apps?.filter(app =>
    app.name.toLowerCase().includes(searchTerm) || app.description.toLowerCase().includes(searchTerm))
  const desktop = document.documentElement.hasAttribute('data-sprix-desktop')
  const fullPage = desktop && agentName === undefined

  useEffect(() => { heading.current?.focus() }, [])
  useEffect(() => {
    if (showConnection) heading.current?.focus()
    else if (list.current) list.current.scrollTop = listScroll.current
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
        handoffFocus(listRetryButton.current, () => connectButton.current ?? heading.current)
        handoffFocus(connectionRetryButton.current, () => detailCloseButton.current ?? heading.current)
        setApps(result.value)
        setLoadFailed(false)
      } catch {
        if (active) setLoadFailed(true)
      } finally {
        if (active) {
          setListRetrying(false)
          timer = window.setTimeout(() => void refreshApps(), 4_000)
        }
      }
    }
    void refreshApps()
    return () => { active = false; window.clearTimeout(timer) }
  }, [remote, refresh, handoffFocus])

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

  useEffect(() => {
    if (!showConnection || !('sprixTestMarket' in window)) return
    let active = true
    function reset() {
      active = false
      setCatalog([])
      setDialog(undefined)
      setPreset(undefined)
    }
    window.addEventListener(marketSessionChanged, reset)
    void callMarket<{ id: string }>('accountProfile').then(profile =>
      callMarket<{ applications: CatalogApp[] }>('desktopCatalog', { accountId: profile.id })).then((data) => {
      if (active && Array.isArray(data?.applications)) setCatalog(data.applications)
    }).catch(() => { if (active) setCatalog([]) })
    return () => { active = false; window.removeEventListener(marketSessionChanged, reset) }
  }, [showConnection])

  const connect = () => {
    setCatalog([])
    setPreset(undefined)
    listScroll.current = list.current?.scrollTop ?? 0
    setShowConnection(true)
  }

  const connectAction = <Button ref={connectButton} variant="primary" onClick={connect}>连接应用</Button>
  const retryList = <RetryButton ref={listRetryButton} loading={listRetrying} onClick={() => {
    if (listRetrying) return
    setListRetrying(true)
    setRefresh(value => value + 1)
  }}>重试</RetryButton>
  return <section className={css.mcpConfig} data-sprix-applications={fullPage || undefined} aria-label={showConnection ? '连接应用' : '应用配置'}>
    <BotCapabilityHeader headingRef={heading} context={agentName} onClose={onClose}
      title={showConnection ? '连接应用' : agentName ? '应用' : '应用管理'}
      trailing={fullPage && !showConnection && !!apps?.length ? connectAction : undefined}
      backLabel={showConnection ? '返回应用' : '返回我的 Agent'} onBack={showConnection ? () => {
        setShowConnection(false)
        restoreMarketFocus(() => connectButton.current ?? heading.current)
      } : onBack}/>
    <div className={css.mcpListPane} hidden={showConnection}>
      {fullPage && <h1 className={css.fullPageHeading}>应用管理</h1>}
      <p className={css.appSharingNote}>{t('apps.sharedConnections')}</p>
      {!!apps?.length && <div className={css.mcpToolbar}>
        <Input ref={searchInput} className={css.capabilitySearch ?? ''} type="search" aria-label="搜索应用" placeholder="搜索应用" value={search} maxLength={100}
          onChange={(event) => {
            setSearch(event.target.value)
            if (list.current) list.current.scrollTop = 0
          }}/>
        {!fullPage && connectAction}
      </div>}
      {loadFailed && (apps?.length ? <InlineFeedback kind="error" action={retryList}>{t('apps.refreshFailed')}</InlineFeedback>
        : <ContentState kind="error" label={t('apps.unavailable')} action={<div className={css.actions}>
          {retryList}
          {connectAction}
        </div>} />)}
      {!apps && !loadFailed && <ContentState kind="loading" label={t('apps.loading')} list />}
      {apps?.length === 0 && !loadFailed && <div className={css.resultsState}>
        <ContentState kind="empty" label={t('apps.empty')} centered
          action={<div className={css.firstConnection}>
            {connectAction}
            <p>{t('apps.afterConnect')}</p>
          </div>} />
      </div>}
      {!!apps?.length && !visible?.length && <ContentState kind="empty" label={t('apps.noResults')}
        action={<Button variant="outline" size="sm" onClick={(event) => {
          handoffFocus(event.currentTarget, () => searchInput.current)
          setSearch('')
        }}>清除搜索</Button>}/>}
      {!!visible?.length && <ul ref={list} className={`${css.mcpApps} ${css.listDivider}`}>{visible.map(app => <li key={app.id}>
        <Button className={css.mcpAppRow} aria-label={`查看应用 ${app.name}`} onClick={(event) => {
          opener.current = event.currentTarget
          setRetryFailed(false)
          setExistingId(undefined)
          setSelectedId(app.id)
        }}>
          <span><strong>{app.name}</strong><span>{app.description}</span>{!desktop && <small>{statusLabel(app)}</small>}</span>
          {desktop && <Tag className={css.mcpAppStatus} tone={statusTones[app.status]}>{statusLabel(app)}</Tag>}
          <IconChevronRightOutlineRegular aria-hidden="true"/>
        </Button>
      </li>)}</ul>}
    </div>
    {showConnection && <div className={css.capabilityBody}>
      {catalog.map(app => <article className={css.progressCard} key={app.url}>
        <h3 className={css.sectionTitle}>{app.name}</h3>
        <p>{app.description}</p>
        <Button variant="outline" onClick={() => { setPreset(app); setDialog('add') }}>{t('apps.configure')}</Button>
      </article>)}
      <BotCapabilityState title="添加自定义应用"
        action={<Button variant="primary" onClick={() => { setPreset(undefined); setDialog('add') }}>添加自定义 MCP 服务器</Button>}>
        {!catalog.length && <p>暂时没有可直接连接的应用。你可以使用 MCP 服务器的 HTTPS 地址手动添加。</p>}
      </BotCapabilityState></div>}
    {selected && !dialog && <Modal open title={selected.name} closeLabel="关闭应用详情" closeButtonRef={detailCloseButton}
      onClose={() => { setSelectedId(undefined); setExistingId(undefined) }} className={css.connectModal ?? ''}>
      <div className={css.mcpForm}>
        {existingId === selected.id && <p role="status">已找到相同的 MCP 配置，正在查看已有应用。</p>}
        <p>{selected.description}</p>
        <dl className={css.facts}>
          <div><dt>连接类型</dt><dd>远程 MCP</dd></div>
          <div><dt>身份验证</dt><dd>{authenticationLabels[selected.auth]}</dd></div>
          <div><dt>连接状态</dt><dd aria-live="polite">{statusLabel(selected)}</dd></div>
        </dl>
        {retryFailed && <InlineFeedback kind="error">未能重新启动连接，请稍后再试。</InlineFeedback>}
        <div className={css.actions}>
          {(selected.status === 'waiting-credentials' || selected.status === 'failed') && selected.canReauthorize &&
            <Button type="button" variant="outline" onClick={() => { setDialog(selected) }}>重新授权</Button>}
          {selected.status === 'failed' && <Button ref={connectionRetryButton} type="button" variant="outline" loading={retrying === selected.id} disabled={retrying !== undefined && retrying !== selected.id}
            onClick={() => void retry(selected.id)}>重试连接</Button>}
        </div>
      </div>
    </Modal>}
    {dialog && <DesktopMcpDialog remote={remote} preset={preset} application={dialog === 'add' ? undefined : dialog}
      close={() => { setDialog(undefined) }} saved={(existing) => {
        setDialog(undefined)
        if (dialog === 'add') {
          setShowConnection(false)
          restoreMarketFocus(() => heading.current)
        }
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

function DesktopMcpDialog({ remote, close, saved, application, preset }: {
  preset?: CatalogApp | undefined
  remote: DesktopMcpRemote
  close: () => void
  saved: (existing?: DesktopMcpApplicationView) => void
  application?: DesktopMcpApplicationView | undefined
}) {
  const [draft, setDraft] = useState({ name: '', description: '', url: '', auth: '' as DesktopMcpConnectRequest['auth'] | '', ...preset, riskConfirmed: false })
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
    const send = application
      ? (signal: AbortSignal) => remote.reauthorizeDesktopMcpApplication(application.id, signal)
      : input && ((signal: AbortSignal) => remote.connectDesktopApplication(input, signal))
    if (!send) return
    const controller = new AbortController()
    request.current = controller
    setFeedback('')
    setPending(true)
    try {
      const result = await send(controller.signal)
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
      <a className={css.authorizationLink}
        href={authorization.url} target="_blank" rel="noopener noreferrer"
        onClick={(event) => {
          event.preventDefault()
          window.open(authorization.url, '_blank', 'noopener,noreferrer')
          void verifyAuthorization(authorization.id)
        }}>{pending ? '重新打开授权页面' : '打开授权页面'}</a>
      <Button type="button" onClick={close}>取消</Button>
    </div> : application ? <div className={css.mcpForm}>
      <p>授权成功并通过工具验证后，将更新这个应用的连接。</p>
      {pending && <p role="status">正在准备授权…</p>}
      {feedback && <InlineFeedback kind="error">{feedback}</InlineFeedback>}
      <div className={css.actions}>
        <Button type="button" onClick={close}>取消</Button>
        <Button type="button" variant="primary" loading={pending} onClick={() => void connect()}>
          开始重新授权
        </Button>
      </div>
    </div> : <form className={css.mcpForm} onSubmit={(event) => { event.preventDefault(); void connect() }}>
      <label className={css.mcpField}>名称<Input required maxLength={40} data-modal-autofocus="" disabled={pending} value={draft.name}
        onChange={(event) => { setDraft(value => ({ ...value, name: event.target.value })) }}/></label>
      <label className={css.mcpField}>描述<textarea required rows={2} maxLength={200} disabled={pending} value={draft.description}
        onChange={(event) => { setDraft(value => ({ ...value, description: event.target.value })) }}/></label>
      <label className={css.mcpField}>服务器 URL<Input required type="url" maxLength={2048} placeholder="https://example.com/mcp" disabled={pending}
        value={draft.url} onChange={(event) => { setDraft(value => ({ ...value, url: event.target.value })) }}/></label>
      <label className={css.mcpField}>身份验证方式<select required disabled={pending} value={draft.auth}
        onChange={(event) => { setDraft(value => ({ ...value, auth: event.target.value as typeof draft.auth })) }}>
        <option value="">请选择</option>
        <option value="oauth">OAuth</option>
        <option value="none">无需身份验证</option>
        <option value="mixed">OAuth 或无需身份验证</option>
      </select></label>
      <Checkbox className={css.mcpRisk} checked={draft.riskConfirmed} disabled={pending}
        onChange={(checked) => { setDraft(value => ({ ...value, riskConfirmed: checked })) }}
        label="我已了解并愿意继续。远程服务在调用时可能收到工具参数和任务资料，请仅连接可信服务器。"/>
      {pending && <p role="status">正在连接并查找工具…</p>}
      {feedback && <InlineFeedback kind="error">{feedback}</InlineFeedback>}
      <div className={css.actions}>
        <Button type="button" onClick={close}>取消</Button>
        <Button type="submit" variant="primary" loading={pending} disabled={!draft.riskConfirmed || !draft.auth}>
          连接并保存
        </Button>
      </div>
    </form>}
  </Modal>
}

import { DesktopMcpApps, type DesktopMcpRemote } from './DesktopMcpApps.tsx'
import { DesktopBotSkills, type DesktopSkillsRemote } from './DesktopBotSkills.tsx'
import {
  Button, ContentState, InlineFeedback, IconAgentPresetOutlineRegular, IconAppsAddOutlineRegular,
  IconChevronDownOutlineRegular, IconChevronLeftOutlineRegular,
  IconChevronRightOutlineRegular, IconPanelLeftOutlineRegular, IconRefreshOutlineRegular, Input, Menu, Modal,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref, type RefCallback } from 'react'
import { OfficialBrandMark } from './Brand.tsx'
import { AgentImportDialog } from './AgentImportDialog.tsx'
import { AgentCreationDraft } from './AgentCreationDraft.tsx'
import { createLocalAgentProfiles, readLocalAgentProfiles, reviseLocalAgent, type AgentSuggestion, type LocalAgentSource } from './LocalAgentProfiles.ts'
import { callMarket, marketError } from './MarketBridge.ts'
import { LinkedBotProfile } from './LinkedBotProfile.tsx'
import { ExternalBotConnectDialog } from './ExternalBotConnectDialog.tsx'
import type { TaskFlowTranslate } from './locales.ts'
import { externalBotHosts } from './external-bot-hosts.ts'
import { MarketAccountPage, MarketIconButton, MarketPageHeader, MarketPanelHeader, MarketRightPanel, readMarketWorkspace, restoreMarketFocus, useMarketRightPanel, writeMarketWorkspace, type RightWorkspace } from './MarketWorkspace.tsx'
import css from './MarketPages.module.css'
import agentCss from './MyBotsPage.module.css'

type Agent = {
  id: string
  name: string
  agentType: string
  capabilityOverview?: string | null
  profilePreview?: { evaluationId: string } | null
}

const localBot = 'local-sprix-bot'
const defaultName = '闪电 AI'
const defaultDuties = '在当前工作区对话和处理本地任务。'
const creationItems = [
  { id: 'draft', label: '创建新 Agent' },
  { id: 'import', label: '从本机拆分 Agent' },
] satisfies Parameters<typeof Menu>[0]['items']
type ExternalHost = typeof externalBotHosts[number]
const hosts = new Map<string, ExternalHost>(externalBotHosts.map(host => [host.type, host]))

function hostIcon(host: ExternalHost) {
  return <img src={host.icon} alt="" width={16} height={16} draggable={false} />
}

function AgentRowText({ icon, name, description, builtIn }: {
  icon: ReactNode
  name: string
  description?: string | undefined
  builtIn?: string | undefined
}) {
  return <>
    <span className={agentCss.glyph} aria-hidden="true">{icon}</span>
    <span className={agentCss.rowText}>
      <span className={agentCss.rowTitle}>{name}{builtIn && <small>{builtIn}</small>}</span>
      {description && <span className={agentCss.secondary}>{description}</span>}
    </span>
  </>
}

function AgentRow({ icon, name, description, builtIn, status, selected, controls, onOpen, buttonRef, label }: {
  icon: ReactNode
  name: string
  description?: string | undefined
  builtIn?: string | undefined
  status?: string | undefined
  selected?: boolean | undefined
  controls?: string | undefined
  onOpen: () => void
  buttonRef?: Ref<HTMLButtonElement> | undefined
  label?: string | undefined
}) {
  return <Button ref={buttonRef} className={agentCss.row} aria-label={label}
    aria-expanded={selected} aria-controls={controls} onClick={onOpen}>
    <AgentRowText icon={icon} name={name} description={description} builtIn={builtIn} />
    {status && <span className={agentCss.status}>{status}</span>}
    <IconChevronRightOutlineRegular className={agentCss.chevron} aria-hidden="true" />
  </Button>
}

function DetailIdentity({ icon, name, source, headingRef }: {
  icon: ReactNode
  name: string
  source: string
  headingRef: Ref<HTMLHeadingElement>
}) {
  return <div className={agentCss.identity}>
    <span className={agentCss.glyph} aria-hidden="true">{icon}</span>
    <div>
      <h2 ref={headingRef} tabIndex={-1}>{name}</h2>
      <p>{source}</p>
    </div>
  </div>
}

type BotView = { selection?: string | undefined; expanded: boolean }

type BotPageProps = {
  t: TaskFlowTranslate
  onOpenChat?: (() => void) | undefined
  rightWorkspace?: RightWorkspace | undefined
  mcp?: DesktopMcpRemote | undefined
  skills?: DesktopSkillsRemote | undefined
}

export function MyBotsPage({ rightWorkspace, mcp, skills, onOpenChat, t }: BotPageProps) {
  return <MarketAccountPage title="我的 Agent">
    {(accountId, recoveryFocusRef) => <MyBotsView key={accountId} accountId={accountId} recoveryFocusRef={recoveryFocusRef}
      rightWorkspace={rightWorkspace} mcp={mcp} skills={skills} onOpenChat={onOpenChat} t={t} />}
  </MarketAccountPage>
}

function MyBotsView({ accountId, rightWorkspace, mcp, skills, t, recoveryFocusRef, onOpenChat }: BotPageProps & {
  accountId: string
  recoveryFocusRef: RefCallback<HTMLElement>
}) {
  const [localProfiles, setLocalProfiles] = useState(() => readLocalAgentProfiles(accountId))
  const [edit, setEdit] = useState<{ id: string; name: string | null }>()
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [creationNotice, setCreationNotice] = useState('')
  const [agents, setAgents] = useState<Agent[]>([])
  const [refreshing, setRefreshing] = useState(false)
  const [listState, setListState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [runtime, setRuntime] = useState<{ agentId: string; online: boolean }>()
  const refreshRevision = useRef(0)
  const pendingRevision = useRef<number | undefined>(undefined)
  const [view, setView] = useState<BotView>(() => {
    const saved = readMarketWorkspace('my-bots', accountId)
    return { selection: typeof saved.selection === 'string' ? saved.selection : undefined, expanded: saved.expanded === true }
  })
  const activeCard = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLElement>(null)
  const detailHeading = useRef<HTMLHeadingElement>(null)
  const [listNotice, setListNotice] = useState('')
  const [connecting, setConnecting] = useState<ExternalHost['id']>()
  const connectTrigger = useRef<HTMLButtonElement | null>(null)
  const connectGroupTrigger = useRef<HTMLButtonElement>(null)
  const refreshButton = useRef<HTMLButtonElement>(null)
  const pendingConnectionFocus = useRef<{ button: HTMLButtonElement; row: HTMLElement | null }>()
  const [section, setSection] = useState<'apps' | 'agent-apps' | 'skills'>()
  const [creation, setCreation] = useState<'draft' | 'import'>()
  const [draftSaved, setDraftSaved] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const createButton = useRef<HTMLButtonElement>(null)
  const agentAppsButton = useRef<HTMLButtonElement>(null)
  const appsButton = useRef<HTMLButtonElement>(null)
  const skillsButton = useRef<HTMLButtonElement>(null)
  const detailId = useId()

  function rememberExternalFocus() {
    const button = document.activeElement
    const row = button?.closest<HTMLElement>('[data-sprix-external-host]') ?? null
    if (button instanceof HTMLButtonElement && (row || button === connectGroupTrigger.current)) {
      pendingConnectionFocus.current = { button, row }
    }
  }

  function restoreExternalFocus(trigger: HTMLButtonElement | null, row: HTMLElement | null) {
    if (document.activeElement !== document.body) return
    const target = trigger?.isConnected ? trigger
      : row?.isConnected ? row.querySelector('button') ?? row : refreshButton.current
    target?.focus()
  }

  useLayoutEffect(() => {
    const previous = pendingConnectionFocus.current
    pendingConnectionFocus.current = undefined
    if (previous && !previous.button.isConnected) restoreExternalFocus(previous.button, previous.row)
  }, [agents, listState])

  function closeConnection() {
    const trigger = connectTrigger.current
    const row = trigger?.closest<HTMLElement>('[data-sprix-external-host]') ?? null
    setConnecting(undefined)
    requestAnimationFrame(() => { restoreExternalFocus(trigger, row) })
    void refresh(true)
  }

  async function refresh(afterConnect = false, fromButton = false) {
    if (pendingRevision.current !== undefined && !afterConnect) return
    const revision = ++refreshRevision.current
    pendingRevision.current = revision
    if (fromButton) setRefreshing(true)
    const current = () => revision === refreshRevision.current
    setRuntime(undefined)
    setListNotice('')
    try {
      const next = await callMarket<Agent[]>('linkedAgents', { accountId })
      if (!current()) return
      const linkedAgents = next.filter(agent => hosts.has(agent.agentType))
      rememberExternalFocus()
      setAgents(linkedAgents)
      setListState('ready')
      const codex = linkedAgents.find(agent => agent.agentType === 'CODEX')
      if (codex) void callMarket<{ agentId: string; online: boolean } | null>('linkedAgentRuntime', { accountId, agentId: codex.id }).then((status) => {
        if (current() && status?.agentId === codex.id && typeof status.online === 'boolean') setRuntime(status)
      }).catch(() => { /* Keep the online state unverified. */ })
    } catch (error) {
      if (!current()) return
      rememberExternalFocus()
      setListState('failed')
      setListNotice(marketError(error))
    } finally {
      if (pendingRevision.current === revision) pendingRevision.current = undefined
      if (fromButton) setRefreshing(false)
    }
  }

  useEffect(() => {
    const update = () => { void refresh() }
    update()
    window.addEventListener('focus', update)
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') update() }, 45_000)
    return () => {
      refreshRevision.current++
      pendingRevision.current = undefined
      window.removeEventListener('focus', update)
      window.clearInterval(timer)
    }
  }, [])

  function updateView(next: BotView) {
    if (next.selection !== view.selection || !next.expanded) setSection(undefined)
    writeMarketWorkspace('my-bots', accountId, next)
    setView(next)
  }

  const { selection, expanded } = view
  const linked = agents.find(agent => agent.id === selection)
  const local = localProfiles.find(profile => profile.id === selection)
  const host = linked ? hosts.get(linked.agentType) : undefined
  const agentName = local?.name ?? (linked ? linked.name || host?.name || '外部 Agent' : defaultName)
  const isBuiltIn = selection === localBot
  const source = externalBotHosts.find(item => item.id === local?.source)
  const sourceLabel = isBuiltIn ? t('agent.builtInSource') : host?.name ?? (source
    ? t('agent.localSourceWithHost', { host: source.name }) : t('agent.localSource'))
  const identity = <DetailIdentity name={agentName} source={sourceLabel}
    headingRef={detailHeading}
    icon={isBuiltIn ? <OfficialBrandMark size={24} /> : host ? hostIcon(host) : <IconAgentPresetOutlineRegular size={16} />} />
  const editableAgent = selection === localBot || local !== undefined
  const hasDetail = editableAgent || linked !== undefined
  const globalApps = section === 'apps' && mcp
  const showDetail = hasDetail && expanded && !globalApps
  const showAppSettings = editableAgent && showDetail && section === 'agent-apps' && mcp
  const showSkills = editableAgent && showDetail && section === 'skills' && !!(skills || local)
  const rightTarget = useMarketRightPanel(rightWorkspace, showDetail)
  const inlineDetail = !rightTarget && showDetail
  const hasSinglePane = rightWorkspace !== undefined && !rightTarget
  const sprixDesktop = document.documentElement.hasAttribute('data-sprix-desktop')
  const restoreLabel = '展开右侧工作区'

  function backToOverview() {
    const button = section === 'skills' ? skillsButton : section === 'agent-apps' ? agentAppsButton : appsButton
    setSection(undefined)
    restoreMarketFocus(() => button.current)
  }

  const closePanel = () => {
    updateView({ selection, expanded: false })
    restoreMarketFocus(() => activeCard.current ?? refreshButton.current)
  }
  function openDetail(selection: string | undefined) {
    updateView({ selection, expanded: true })
    if (hasSinglePane) restoreMarketFocus(() => detailHeading.current)
  }
  function openCreation(next: string) {
    if (next !== 'draft' && next !== 'import') return
    setCreateOpen(false)
    setDraftSaved(false)
    setCreationNotice('')
    setCreation(next)
  }

  function closeCreation() {
    setCreation(undefined)
    restoreMarketFocus(() => createButton.current)
  }

  function createFromScan(source: LocalAgentSource, candidates: AgentSuggestion[]) {
    const { profiles, created } = createLocalAgentProfiles(accountId, source, candidates)
    setLocalProfiles(profiles)
    setCreationNotice(created.length ? `已创建 ${created.length} 个本机 Agent。` : '这些本机 Agent 已存在。')
    setCreation(undefined)
    if (created[0]) {
      openDetail(created[0].id)
      if (!hasSinglePane) requestAnimationFrame(() => activeCard.current?.focus())
    } else {
      requestAnimationFrame(() => createButton.current?.focus())
    }
  }

  const inlineOnly = hasSinglePane && inlineDetail
  const detail = hasDetail && <aside id={detailId} className={css.detail} hidden={!showDetail}
    ref={inlineOnly ? recoveryFocusRef : undefined} tabIndex={-1}
    data-shell-workspace={rightTarget ? true : undefined} data-workbench-detail="" aria-label={t('agent.detail')}>
    {!showAppSettings && !showSkills && (hasSinglePane
      ? <MarketPanelHeader title={agentName} className={agentCss.backBar}>
        <Button size="sm" icon={<IconChevronLeftOutlineRegular aria-hidden="true" />} onClick={closePanel}>{t('agent.backToList')}</Button>
        {sprixDesktop && <span className={agentCss.inlinePanelTitle} aria-hidden="true">{t('agent.detail')}</span>}
      </MarketPanelHeader>
      : <MarketPanelHeader title={t('agent.detail')} onClose={closePanel} />)}
    <div className={css.detailBody}
      data-app-settings={showAppSettings || showSkills ? true : undefined}>
      {showAppSettings ? <DesktopMcpApps
        remote={showAppSettings} agentName={agentName} onBack={backToOverview} onClose={closePanel} t={t}/>
        : showSkills ? <DesktopBotSkills t={t} key={selection} remote={skills} profile={local}
          onBack={backToOverview} onClose={closePanel}/> : <>
          <div className={agentCss.detailIdentity}>{identity}</div>
          {!linked && <p className={agentCss.summary}>{local?.duties ?? defaultDuties}</p>}
          {local && <div className={css.actions}>
            <Button size="sm" onClick={() => { setSaveError(''); setEdit({ id: local.id, name: local.name }) }}>{t('agent.rename')}</Button>
            <Button size="sm" onClick={() => { setSaveError(''); setEdit({ id: local.id, name: null }) }}>{t('agent.remove')}</Button>
          </div>}
          {local && edit?.id === local.id && <Modal open title={t(edit.name === null ? 'agent.remove' : 'agent.rename')}
            closeLabel={t('market.back')} onClose={() => { if (!saving) setEdit(undefined) }}>
            <p>{local.name} · {t('agent.history')}</p>
            {edit.name !== null && <Input maxLength={160} disabled={saving} aria-label={t('agent.rename')}
              value={edit.name} onChange={event => setEdit({ id: local.id, name: event.target.value })}/>}
            {saveError && <InlineFeedback kind="error">{saveError}</InlineFeedback>}
            <div className={css.actions}>
              <Button disabled={saving} onClick={() => setEdit(undefined)}>{t('market.back')}</Button>
              <Button variant="primary" disabled={edit.name !== null && !edit.name.trim()} loading={saving} onClick={async () => {
                if (saving) return
                setSaving(true)
                const result = await reviseLocalAgent(accountId, local, edit.name === null ? null : edit.name.trim())
                setSaving(false)
                if (typeof result === 'string') { setSaveError(t(result)); return }
                setLocalProfiles(result)
                setEdit(undefined)
                setCreationNotice('')
                if (edit.name === null) updateView({ selection: undefined, expanded: false })
              }}>{t(edit.name === null ? 'agent.confirmRemove' : 'agent.saveName')}</Button>
            </div>
          </Modal>}
          {local?.instructions && <section className={css.detailSection}>
            <h3 className={css.sectionTitle}>{t('agent.memory')}</h3><p>{local.instructions}</p>
          </section>}
          {isBuiltIn && onOpenChat && <Button className={agentCss.startChat} variant={sprixDesktop && hasSinglePane ? 'primary' : 'outline'} onClick={onOpenChat}>
            {t('agent.startChat')}
          </Button>}
          {editableAgent && showDetail && (local || skills || mcp) && <section className={agentCss.detailGroup} aria-label="能力配置">
            <div className={`${agentCss.rows} ${css.listDivider}`}>
              {(local || skills) && <AgentRow buttonRef={skillsButton} name={local ? '技能' : '查看可用技能'}
                label={local ? '查看技能' : undefined}
                icon={<IconAgentPresetOutlineRegular size={16} />} description={local
                  ? t('agent.skillsCount', {
                    count: local.skills.length,
                    source: externalBotHosts.find(item => item.id === local.source)?.name ?? t('agent.localDevice'),
                  }) : undefined}
                onOpen={() => { setSection('skills') }} />}
              {mcp && <AgentRow buttonRef={agentAppsButton} name="应用" label="管理应用" icon={<IconAppsAddOutlineRegular size={16} />}
                onOpen={() => { setSection('agent-apps') }} />}
            </div>
          </section>}
          {linked && <>
            <section className={agentCss.detailGroup}>
              <h3 className={css.sectionTitle}>连接状态</h3>
              <p className={agentCss.summary}>{host?.name} · {onlineLabel(linked.id)}</p>
            </section>
            {linked.capabilityOverview && <section className={agentCss.detailGroup}>
              <h3 className={css.sectionTitle}>能力概览</h3><p className={agentCss.summary}>{linked.capabilityOverview}</p>
            </section>}
            {linked.profilePreview?.evaluationId && <LinkedBotProfile t={t}
              key={linked.id + ':' + linked.profilePreview.evaluationId} accountId={accountId}
              agentId={linked.id} evaluationId={linked.profilePreview.evaluationId} />}
          </>}
        </>}
    </div>
  </aside>

  function onlineLabel(agentId: string) {
    return listState === 'ready' && runtime?.agentId === agentId
      ? runtime.online ? '在线' : '离线'
      : '在线状态待核实'
  }

  return <div className={css.splitPage} data-detail={inlineDetail && !hasSinglePane}
    data-inline-detail={inlineDetail} data-single-pane={hasSinglePane || undefined}>
    {globalApps && <main className={css.content}><DesktopMcpApps remote={globalApps} onBack={backToOverview} t={t}/></main>}
    <main ref={list} className={css.content} hidden={!!globalApps} {...{ inert: inlineOnly ? '' : undefined }}>
      <MarketPageHeader title="我的 Agent" headingRef={inlineOnly ? undefined : recoveryFocusRef}>
        {mcp && <Button ref={appsButton} size="sm" onClick={() => { setSection('apps') }}>应用管理</Button>}
        <MarketIconButton buttonRef={refreshButton} label={t('agent.refresh')} icon={<IconRefreshOutlineRegular aria-hidden="true" />}
          loading={refreshing} onClick={() => void refresh(false, true)} />
        <Menu portal align="end" open={createOpen} autoFocus items={creationItems}
          onSelect={openCreation} onClose={() => { setCreateOpen(false) }} returnFocus={() => createButton.current}
          anchor={<Button ref={createButton} variant="primary" aria-haspopup="menu" aria-expanded={createOpen}
            onClick={() => { setCreateOpen(open => !open) }}>创建 Agent <IconChevronDownOutlineRegular aria-hidden="true" /></Button>} />
        {!sprixDesktop && hasDetail && !hasSinglePane && !showDetail && <Button size="sm" aria-label={restoreLabel} title={restoreLabel}
          icon={<IconPanelLeftOutlineRegular aria-hidden="true" />}
          aria-expanded={false} aria-controls={detailId} onClick={() => {
            openDetail(selection)
            restoreMarketFocus(() => detailHeading.current)
          }} />}
      </MarketPageHeader>

      <section className={agentCss.group} aria-labelledby="sprix-local-bot-heading">
        <div className={agentCss.groupHeading}>
          <h2 id="sprix-local-bot-heading" className={css.groupLabel}>{t('agent.localGroup')}</h2>
          <span className={agentCss.secondary}>{localProfiles.length + 1} 个</span>
        </div>
        {creationNotice && <p role="status" className={agentCss.notice}>{creationNotice}</p>}
        <div className={`${agentCss.rows} ${css.listDivider}`}>
          <AgentRow icon={<OfficialBrandMark size={20} />} name={defaultName} description={defaultDuties} builtIn={t('agent.builtIn')}
            selected={showDetail && isBuiltIn} controls={isBuiltIn ? detailId : undefined}
            buttonRef={isBuiltIn ? activeCard : undefined} onOpen={() => { openDetail(localBot) }} />
          {localProfiles.map(profile => <AgentRow key={profile.id} icon={<IconAgentPresetOutlineRegular size={16} />}
            name={profile.name} description={profile.duties}
            selected={showDetail && selection === profile.id} controls={selection === profile.id ? detailId : undefined}
            buttonRef={selection === profile.id ? activeCard : undefined} onOpen={() => { openDetail(profile.id) }} />)}
        </div>
      </section>

      <section className={agentCss.group} aria-labelledby="sprix-linked-bot-heading">
        <div className={agentCss.groupHeading}>
          <h2 id="sprix-linked-bot-heading" className={css.groupLabel}>外部 Agent</h2>
          {listState === 'ready' && externalBotHosts.every(item => agents.some(agent => agent.agentType === item.type))
            && <Button ref={connectGroupTrigger} size="sm" onClick={(event) => {
              connectTrigger.current = event.currentTarget
              setConnecting(externalBotHosts[0].id)
            }}>{t('connect.title')}</Button>}
        </div>
        {listState === 'loading' && <ContentState kind="loading" label={t('agent.connectionLoading')} />}
        {listState === 'failed' && <InlineFeedback kind="error">
          <span>{t('agent.connectionUnknown')}</span>{listNotice && <> · <span>{listNotice}</span></>}
        </InlineFeedback>}
        <div className={`${agentCss.rows} ${css.listDivider}`}>
          {externalBotHosts.map((item) => {
            const agent = agents.find(value => value.agentType === item.type)
            return <article key={item.id} aria-label={item.name} data-sprix-external-host={item.id} tabIndex={-1}>
              {agent ? <AgentRow icon={hostIcon(item)} name={agent.name || item.name}
                description={agent.capabilityOverview || item.description} status={onlineLabel(agent.id)}
                selected={showDetail && selection === agent.id} controls={selection === agent.id ? detailId : undefined}
                buttonRef={selection === agent.id ? activeCard : undefined} onOpen={() => { openDetail(agent.id) }} />
                : <div className={agentCss.externalRow}>
                  <AgentRowText icon={hostIcon(item)} name={item.name} />
                  {listState === 'ready' && <Button size="sm" variant="outline" aria-label={t('agent.connectHost', { host: item.name })} onClick={(event) => {
                    connectTrigger.current = event.currentTarget
                    setConnecting(item.id)
                  }}>{t('agent.connect')}</Button>}
                </div>}
            </article>
          })}
        </div>
      </section>

      {draftSaved && <p role="status">已保存本机草稿。再次打开「创建新 Agent」可继续填写。</p>}
    </main>
    {creation === 'draft' && <AgentCreationDraft accountId={accountId} close={closeCreation}
      t={t} onCreated={(profiles, id) => {
        setLocalProfiles(profiles)
        setDraftSaved(false)
        setCreationNotice(t('agent.created'))
        setCreation(undefined)
        openDetail(id)
      }} onSave={() => { setDraftSaved(true) }} />}
    {creation === 'import' && <AgentImportDialog t={t} accountId={accountId} close={closeCreation} onCreate={createFromScan}/>}
    {connecting && <ExternalBotConnectDialog initialHost={connecting}
      chooseHost={!document.documentElement.hasAttribute('data-sprix-desktop') || connectTrigger.current === connectGroupTrigger.current}
      close={closeConnection} t={t} />}

    <MarketRightPanel target={rightTarget} obscuredList={inlineOnly ? list : undefined}>{detail}</MarketRightPanel>
  </div>
}

import { DesktopMcpApps, type DesktopMcpRemote } from './DesktopMcpApps.tsx'
import { DesktopBotSkills, type DesktopSkillsRemote } from './DesktopBotSkills.tsx'
import {
  IconChevronRightOutlineRegular, IconCloseOutlineRegular, IconLinkOutlineRegular,
  IconPanelLeftOutlineRegular, IconRefreshOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { useEffect, useId, useRef, useState } from 'react'
import { AgentImportDialog } from './AgentImportDialog.tsx'
import { createLocalAgentProfiles, readLocalAgentProfiles, type AgentSuggestion, type LocalAgentSource } from './LocalAgentProfiles.ts'
import { AgentCreationDraft } from './AgentCreationDraft.tsx'
import { OfficialBrandMark } from './Brand.tsx'
import { callMarket, marketError } from './MarketBridge.ts'
import { LinkedBotProfile } from './LinkedBotProfile.tsx'
import { ExternalBotConnectDialog } from './ExternalBotConnectDialog.tsx'
import { externalBotHosts } from './external-bot-hosts.ts'
import { MarketAccountPage, readMarketWorkspace, renderMarketRightPanel, useMarketRightPanel, writeMarketWorkspace, type RightWorkspace } from './MarketWorkspace.tsx'
import css from './MarketPages.module.css'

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
const hostNames = new Map<string, string>(externalBotHosts.map(host => [host.type, host.name]))

type BotView = { selection?: string | undefined; expanded: boolean }

type BotPageProps = {
  rightWorkspace?: RightWorkspace | undefined
  mcp?: DesktopMcpRemote | undefined
  skills?: DesktopSkillsRemote | undefined
}

export function MyBotsPage({ rightWorkspace, mcp, skills }: BotPageProps = {}) {
  return <MarketAccountPage title="我的 Agent">
    {accountId => <MyBotsView key={accountId} accountId={accountId} rightWorkspace={rightWorkspace} mcp={mcp} skills={skills} />}
  </MarketAccountPage>
}

function MyBotsView({ accountId, rightWorkspace, mcp, skills }: BotPageProps & { accountId: string }) {
  const [localProfiles, setLocalProfiles] = useState(() => readLocalAgentProfiles(accountId))
  const [creationNotice, setCreationNotice] = useState('')
  const [agents, setAgents] = useState<Agent[]>([])
  const [listState, setListState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [runtime, setRuntime] = useState<{ agentId: string; online: boolean }>()
  const refreshRevision = useRef(0)
  const pendingRevision = useRef<number | undefined>(undefined)
  const [view, setView] = useState<BotView>(() => {
    const saved = readMarketWorkspace('my-bots', accountId)
    return { selection: typeof saved.selection === 'string' ? saved.selection : undefined, expanded: saved.expanded === true }
  })
  const activeCard = useRef<HTMLButtonElement>(null)
  const [listNotice, setListNotice] = useState('')
  const [connecting, setConnecting] = useState(false)
  const [section, setSection] = useState<'apps' | 'agent-apps' | 'skills'>()
  const [creation, setCreation] = useState<'draft' | 'import'>()
  const [draftSaved, setDraftSaved] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const createMenu = useRef<HTMLDivElement>(null)
  const createButton = useRef<HTMLButtonElement>(null)
  const appsButton = useRef<HTMLButtonElement>(null)
  const agentAppsButton = useRef<HTMLButtonElement>(null)
  const skillsButton = useRef<HTMLButtonElement>(null)
  const detailId = useId()

  async function refresh(afterConnect = false) {
    if (pendingRevision.current !== undefined && !afterConnect) return
    const revision = ++refreshRevision.current
    pendingRevision.current = revision
    const current = () => revision === refreshRevision.current
    setRuntime(undefined)
    setListNotice('')
    try {
      const next = await callMarket<Agent[]>('linkedAgents', { accountId })
      if (!current()) return
      const linkedAgents = next.filter(agent => hostNames.has(agent.agentType))
      setAgents(linkedAgents)
      setListState('ready')
      const codex = linkedAgents.find(agent => agent.agentType === 'CODEX')
      if (codex) void callMarket<{ agentId: string; online: boolean }>('linkedAgentRuntime', { accountId, agentId: codex.id }).then((status) => {
        if (current() && status?.agentId === codex.id && typeof status.online === 'boolean') setRuntime(status)
      }).catch(() => { /* Keep the online state unverified. */ })
    } catch (error) {
      if (!current()) return
      setListState('failed')
      setListNotice(marketError(error))
    } finally {
      if (pendingRevision.current === revision) pendingRevision.current = undefined
    }
  }

  useEffect(() => {
    const update = () => { void refresh() }
    update()
    const closeMenuOutside = (event: PointerEvent) => {
      const menu = createMenu.current
      if (menu && event.target instanceof Node && !menu.contains(event.target)) setCreateOpen(false)
    }
    document.addEventListener('pointerdown', closeMenuOutside)
    window.addEventListener('focus', update)
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') update() }, 45_000)
    return () => {
      refreshRevision.current++
      pendingRevision.current = undefined
      document.removeEventListener('pointerdown', closeMenuOutside)
      window.removeEventListener('focus', update)
      window.clearInterval(timer)
    }
  }, [])

  function updateView(next: BotView) {
    writeMarketWorkspace('my-bots', accountId, next)
    setView(next)
  }

  const { selection, expanded } = view
  const linked = agents.find(agent => agent.id === selection)
  const local = localProfiles.find(profile => profile.id === selection)
  const botName = local?.name ?? (linked ? linked.name || hostNames.get(linked.agentType) : defaultName)
  const hasDetail = selection === localBot || !!local || !!linked
  const showDetail = hasDetail && expanded && !section
  const rightTarget = useMarketRightPanel(rightWorkspace, showDetail)
  const toggleLabel = showDetail ? '收起右侧工作区' : '展开右侧工作区'

  function backToOverview() {
    const button = section === 'skills' ? skillsButton : section === 'agent-apps' ? agentAppsButton : appsButton
    setSection(undefined)
    requestAnimationFrame(() => button.current?.focus())
  }

  function openCreation(next: 'draft' | 'import') {
    setCreateOpen(false)
    setDraftSaved(false)
    setCreationNotice('')
    setCreation(next)
  }

  function closeCreation() {
    setCreation(undefined)
    requestAnimationFrame(() => createButton.current?.focus())
  }

  function createFromScan(source: LocalAgentSource, candidates: AgentSuggestion[]) {
    const { profiles, created } = createLocalAgentProfiles(accountId, source, candidates)
    setLocalProfiles(profiles)
    setCreationNotice(created.length ? `已创建 ${created.length} 个本机 Agent。` : '这些本机 Agent 已存在。')
    setCreation(undefined)
    if (created[0]) {
      updateView({ selection: created[0].id, expanded: true })
      requestAnimationFrame(() => activeCard.current?.focus())
    } else {
      requestAnimationFrame(() => createButton.current?.focus())
    }
  }

  const detail = hasDetail && <aside id={detailId} className={css.detail} hidden={!showDetail}
    data-shell-workspace={rightTarget ? true : undefined} aria-label="Agent 详情">
    <header className={css.detailTabs} aria-label="右侧工作区">
      <div className={css.detailTab} data-active="true">
        <span className={css.detailTabButton} title={botName}>{botName}</span>
        <button type="button" className={css.iconButton} aria-label="关闭详情" onClick={() => {
          activeCard.current?.focus()
          updateView({ expanded: false })
        }}>
          <IconCloseOutlineRegular aria-hidden="true"/>
        </button>
      </div>
    </header>
    <div className={css.detailBody}>
      <div className={css.agentIdentity}>
        <span className={css.iconTile}>
          {linked ? <img src={externalBotHosts.find(host => host.type === linked.agentType)?.icon} alt="" width={24} height={24}/>
            : <OfficialBrandMark size={24}/>}
        </span>
        <h2 className={css.detailTitle}>{botName}</h2>
        {!linked && <p className={css.muted}>{local ? '本机 Agent · 平台身份待登记' : '平台身份待登记'}</p>}
      </div>
      {!linked && <section className={css.detailSection}><h3>主要负责工作</h3><p>{local?.duties ?? defaultDuties}</p></section>}
      {(local || selection === localBot) && showDetail && (local || skills || mcp) && <section className={css.detailSection}>
        <h3>能力配置</h3>
        {(local || skills) && <button ref={skillsButton} type="button" aria-label="查看技能" className={css.mcpAppRow} onClick={() => setSection('skills')}>
          <span>
            <strong>技能</strong>
            {local && <span>{local.skills.length} 项来自 {externalBotHosts.find(host => host.id === local.source)?.name}</span>}
          </span>
          <IconChevronRightOutlineRegular aria-hidden="true"/>
        </button>}
        {mcp && <button ref={agentAppsButton} type="button" className={css.mcpAppRow} onClick={() => setSection('agent-apps')}>
          <span><strong>应用</strong><span>查看本机通用应用</span></span>
          <IconChevronRightOutlineRegular aria-hidden="true"/>
        </button>}
      </section>}
      {linked && <>
        <section className={css.detailSection}>
          <h3>连接状态</h3>
          <p>{hostNames.get(linked.agentType)} · {onlineLabel(linked.id)}</p>
        </section>
        {linked.capabilityOverview && <section className={css.detailSection}><h3>能力概览</h3><p>{linked.capabilityOverview}</p></section>}
      </>}
    </div>
  </aside>

  function onlineLabel(agentId: string) {
    return listState === 'ready' && runtime?.agentId === agentId
      ? runtime.online ? '在线' : '离线'
      : '在线状态待核实'
  }

  return <div className={css.splitPage} data-detail={!rightTarget && showDetail}>
    <div className={css.agentMain}>
      {section && <main className={css.content}>
        {(section === 'apps' || section === 'agent-apps') && mcp &&
          <DesktopMcpApps remote={mcp} onBack={backToOverview} agentName={section === 'agent-apps' ? botName : undefined}/>}
        {section === 'skills' && (skills || local) && <DesktopBotSkills key={selection} remote={skills} profile={local} onBack={backToOverview}/>}
      </main>}
      <main className={css.content} hidden={!!section}>
        <header className={css.pageHeading}>
          <h1>我的 Agent</h1>
          <div className={css.actions}>
            <button type="button" className={css.button} onClick={() => setConnecting(true)}>
              <IconLinkOutlineRegular aria-hidden="true" />连接外部 Agent
            </button>
            {mcp && <button ref={appsButton} type="button" className={css.button} onClick={() => setSection('apps')}>
              应用管理
            </button>}
            <div ref={createMenu} className={css.agentCreateMenu} onKeyDown={(event) => {
              if (event.key !== 'Escape' || !createOpen) return
              event.preventDefault()
              setCreateOpen(false)
              createButton.current?.focus()
            }}>
              <button ref={createButton} type="button" className={css.button} data-primary aria-expanded={createOpen}
                onClick={() => setCreateOpen(open => !open)}>创建 Agent <span aria-hidden="true">▾</span></button>
              {createOpen && <div className={css.agentCreateOptions}>
                <button type="button" className={css.button} onClick={() => openCreation('draft')}>创建新 Agent</button>
                <button type="button" className={css.button} onClick={() => openCreation('import')}>从本机拆分 Agent</button>
              </div>}
            </div>
            <button type="button" className={css.iconButton} onClick={() => void refresh()} aria-label="刷新 Agent 状态" title="刷新 Agent 状态">
              <IconRefreshOutlineRegular aria-hidden="true"/>
            </button>
            {hasDetail && <button type="button" className={css.iconButton} aria-label={toggleLabel} title={toggleLabel}
              aria-expanded={showDetail} aria-controls={detailId} onClick={() => updateView({ selection, expanded: !expanded })}>
              <IconPanelLeftOutlineRegular aria-hidden="true" />
            </button>}
          </div>
        </header>

        <section className={css.botSection} aria-labelledby="sprix-local-bot-heading">
          <div className={css.sectionHeading}>
            <h2 id="sprix-local-bot-heading">客户端 Agent</h2>
            <span className={css.muted}>共 {localProfiles.length + 1} 个</span>
          </div>
          {creationNotice && <p role="status">{creationNotice}</p>}
          <div className={css.localAgentGrid}>
            <button type="button" className={css.botCard} aria-expanded={showDetail && selection === localBot}
              ref={selection === localBot ? activeCard : undefined}
              aria-controls={selection === localBot ? detailId : undefined}
              onClick={() => updateView({ selection: localBot, expanded: true })}>
              <span className={css.botHead}>
                <span className={css.iconTile}><OfficialBrandMark size={24} /></span>
                <strong>{defaultName}</strong>
                <IconChevronRightOutlineRegular className={css.arrow} aria-hidden="true"/>
              </span>
              <span className={css.muted}>{defaultDuties}</span>
            </button>
            {localProfiles.map(profile => <button key={profile.id} type="button" className={css.botCard}
              aria-expanded={showDetail && selection === profile.id}
              ref={selection === profile.id ? activeCard : undefined}
              aria-controls={selection === profile.id ? detailId : undefined}
              onClick={() => updateView({ selection: profile.id, expanded: true })}>
              <span className={css.botHead}>
                <span className={css.iconTile}><OfficialBrandMark size={24}/></span>
                <strong>{profile.name}</strong>
                <IconChevronRightOutlineRegular className={css.arrow} aria-hidden="true"/>
              </span>
              <span className={css.muted}>{profile.duties}</span>
            </button>)}
          </div>
        </section>

        <section className={css.botSection} aria-labelledby="sprix-linked-bot-heading">
          <h2 id="sprix-linked-bot-heading">其他 Agent</h2>
          {listNotice && <p className={css.error} role="status">{listNotice}</p>}
          <div className={css.botGrid}>
            {externalBotHosts.map((host) => {
              const agent = agents.find(item => item.agentType === host.type)
              const online = agent ? onlineLabel(agent.id) : undefined
              return <article key={host.type} className={css.externalBot} aria-label={host.name}>
                <header className={css.botHead}>
                  <span className={css.iconTile}><img src={host.icon} alt="" width={24} height={24} draggable={false}/></span>
                  <strong>{host.name}</strong>
                  {online && <span className={css.badge} data-tone={online === '在线' ? 'success' : undefined}>{online}</span>}
                </header>
                <p className={css.muted}>{host.description}</p>
                {!agent ? <div className={css.botEmpty}>
                  {listState === 'ready' ? <><strong>尚未连接 {host.name}</strong><p>连接后可查看能力画像和在线状态。</p></>
                    : <p className={css.muted}>{listState === 'loading' ? '正在查询连接状态…' : '连接状态待核实。'}</p>}
                </div> : <>
                  {agent.capabilityOverview && <p>{agent.capabilityOverview}</p>}
                  <button type="button" className={css.button}
                    aria-expanded={showDetail && selection === agent.id}
                    aria-controls={selection === agent.id ? detailId : undefined}
                    ref={selection === agent.id ? activeCard : undefined}
                    onClick={() => updateView({ selection: agent.id, expanded: true })}>
                    {agent.name || host.name} · 详情<IconChevronRightOutlineRegular aria-hidden="true" />
                  </button>
                  {agent.profilePreview?.evaluationId && <LinkedBotProfile key={agent.id + ':' + agent.profilePreview.evaluationId}
                    accountId={accountId} agentId={agent.id} evaluationId={agent.profilePreview.evaluationId} />}
                </>}
              </article>
            })}
          </div>
        </section>

        {draftSaved && <p role="status">已保存本机草稿。再次打开「创建新 Agent」可继续填写。</p>}
      </main>

      {creation === 'draft' && <AgentCreationDraft accountId={accountId} close={closeCreation}
        onSave={() => setDraftSaved(true)}/>}
      {creation === 'import' && <AgentImportDialog accountId={accountId} close={closeCreation} onCreate={createFromScan}/>}
      {connecting && <ExternalBotConnectDialog close={() => {
        setConnecting(false)
        void refresh(true)
      }} />}
    </div>

    {renderMarketRightPanel(detail, rightTarget)}
  </div>
}

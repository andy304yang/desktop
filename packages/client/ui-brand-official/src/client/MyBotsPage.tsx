import { DesktopMcpApps, type DesktopMcpRemote } from './DesktopMcpApps.tsx'
import { DesktopBotSkills, type DesktopSkillsRemote } from './DesktopBotSkills.tsx'
import {
  IconChevronRightOutlineRegular, IconCloseOutlineRegular, IconLinkOutlineRegular,
  IconPanelLeftOutlineRegular, IconRefreshOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { useEffect, useId, useRef, useState } from 'react'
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
const hostNames = new Map<string, string>(externalBotHosts.map(host => [host.type, host.name]))

type BotView = { selection?: string | undefined; expanded: boolean }

type BotPageProps = {
  rightWorkspace?: RightWorkspace | undefined
  mcp?: DesktopMcpRemote | undefined
  skills?: DesktopSkillsRemote | undefined
}

export function MyBotsPage({ rightWorkspace, mcp, skills }: BotPageProps = {}) {
  return <MarketAccountPage title="我的 Bot">
    {accountId => <MyBotsView key={accountId} accountId={accountId} rightWorkspace={rightWorkspace} mcp={mcp} skills={skills} />}
  </MarketAccountPage>
}

function MyBotsView({ accountId, rightWorkspace, mcp, skills }: BotPageProps & { accountId: string }) {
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
  const [section, setSection] = useState<'apps' | 'skills'>()
  const appsButton = useRef<HTMLButtonElement>(null)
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
      if (codex) void callMarket<{ agentId: string; online: boolean }>('linkedAgentRuntime', { accountId, agentId: codex.id }).then(status => {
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
  const botName = linked ? linked.name || hostNames.get(linked.agentType) : 'Sprix Bot'
  const hasDetail = selection === localBot || !!linked
  const showDetail = hasDetail && expanded
  const showAppSettings = selection === localBot && showDetail && section === 'apps' && mcp
  const showSkills = selection === localBot && showDetail && section === 'skills' && skills
  const rightTarget = useMarketRightPanel(rightWorkspace, showDetail)
  const toggleLabel = showDetail ? '收起右侧工作区' : '展开右侧工作区'

  function backToOverview() {
    const button = section === 'skills' ? skillsButton : appsButton
    setSection(undefined)
    requestAnimationFrame(() => button.current?.focus())
  }

  const detail = hasDetail && <aside id={detailId} className={css.detail} hidden={!showDetail}
      data-shell-workspace={rightTarget ? true : undefined} aria-label="Bot 详情">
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
      <div className={css.detailBody} data-app-settings={showAppSettings || showSkills ? true : undefined}>
        {showAppSettings ? <DesktopMcpApps
          remote={showAppSettings} botName="Sprix Bot" onBack={backToOverview}/>
          : showSkills ? <DesktopBotSkills remote={showSkills} onBack={backToOverview}/> : <>
          <h2 className={css.detailTitle}>{botName}</h2>
          {!linked && <section className={css.detailSection}><h3>主要负责工作</h3><p>在当前工作区对话和处理本地任务。</p></section>}
          {selection === localBot && showDetail && skills && <section className={css.detailSection}>
            <h3>技能</h3>
            <button ref={skillsButton} type="button" className={css.mcpAppRow} onClick={() => setSection('skills')}>
              查看技能<IconChevronRightOutlineRegular aria-hidden="true"/>
            </button>
          </section>}
          {selection === localBot && showDetail && mcp && <section className={css.detailSection}>
            <h3>应用</h3>
            <button ref={appsButton} type="button" className={css.mcpAppRow} onClick={() => setSection('apps')}>
              管理应用<IconChevronRightOutlineRegular aria-hidden="true"/>
            </button>
          </section>}
          {linked && <>
            <section className={css.detailSection}>
              <h3>连接状态</h3>
              <p>{hostNames.get(linked.agentType)} · {onlineLabel(linked.id)}</p>
            </section>
            {linked.capabilityOverview && <section className={css.detailSection}><h3>能力概览</h3><p>{linked.capabilityOverview}</p></section>}
          </>}
        </>}
      </div>
    </aside>

  function onlineLabel(agentId: string) {
    return listState === 'ready' && runtime?.agentId === agentId
      ? runtime.online ? '在线' : '离线'
      : '在线状态待核实'
  }

  return <div className={css.splitPage} data-detail={!rightTarget && showDetail}>
    <main className={css.content}>
      <header className={css.pageHeading}>
        <h1>我的 Bot</h1>
        <div className={css.actions}>
          <button type="button" className={css.button} disabled>从 Codex／WorkBuddy 导入 · 尚未开放</button>
          <button type="button" className={css.button} onClick={() => void refresh()} aria-label="刷新 Bot 状态" title="刷新 Bot 状态">
            <IconRefreshOutlineRegular aria-hidden="true"/>
          </button>
          {hasDetail && <button type="button" className={css.iconButton} aria-label={toggleLabel} title={toggleLabel}
            aria-expanded={showDetail} aria-controls={detailId} onClick={() => updateView({ selection, expanded: !expanded })}>
            <IconPanelLeftOutlineRegular aria-hidden="true" />
          </button>}
        </div>
      </header>

      <section className={css.botSection} aria-labelledby="sprix-local-bot-heading">
        <h2 id="sprix-local-bot-heading">Sprix Bot</h2>
        <div className={css.botGrid}>
          <button type="button" className={css.botCard} aria-expanded={showDetail && selection === localBot}
            ref={selection === localBot ? activeCard : undefined}
            aria-controls={selection === localBot ? detailId : undefined} onClick={() => updateView({ selection: localBot, expanded: true })}>
            <span className={css.botHead}>
              <span className={css.iconTile}><OfficialBrandMark size={24} /></span>
              <strong>Sprix Bot</strong>
              <IconChevronRightOutlineRegular className={css.arrow} aria-hidden="true"/>
            </span>
            <span className={css.muted}>在当前工作区对话和处理本地任务。</span>
          </button>
        </div>
      </section>

      <section className={css.botSection} aria-labelledby="sprix-linked-bot-heading">
        <div className={css.sectionHeading}>
          <h2 id="sprix-linked-bot-heading">外部 Bot</h2>
          <button type="button" className={css.button} onClick={() => setConnecting(true)}>
            <IconLinkOutlineRegular aria-hidden="true" />连接外部 Bot
          </button>
        </div>
        {listNotice && <p className={css.error} role="status">{listNotice}</p>}
        <div className={css.botGrid}>
          {externalBotHosts.map(host => {
            const agent = agents.find(item => item.agentType === host.type)
            const online = agent ? onlineLabel(agent.id) : listState === 'ready' ? '离线' : undefined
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

      {connecting && <ExternalBotConnectDialog close={() => {
        setConnecting(false)
        void refresh(true)
      }} />}
    </main>

    {renderMarketRightPanel(detail, rightTarget)}
  </div>
}

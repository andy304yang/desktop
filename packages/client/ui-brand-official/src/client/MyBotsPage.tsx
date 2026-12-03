import {
  IconChevronRightOutlineRegular, IconCloseOutlineRegular, IconCodeOutlineRegular, IconLinkOutlineRegular,
  IconRefreshOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { useEffect, useId, useRef, useState } from 'react'
import { LegacyPublish } from './DesktopMarket.tsx'
import { OfficialBrandMark } from './Brand.tsx'
import { callMarket, marketError } from './MarketBridge.ts'
import css from './MarketPages.module.css'

type Agent = {
  id: string
  name: string
  agentType: string
  online: boolean
  capabilityOverview?: string
}

type Participation = {
  jobEligibilityStatus?: string
  acceptingEnabled: boolean
  online: boolean
  requiresManualResume: boolean
}

type AgentStatus = { authorized: boolean }
type Approval = AgentStatus & { previewId?: string; nickname?: string; replacementRequired?: boolean; impacts?: string[] }

const localBot = 'local-sprix-bot'
const hostNames: Record<string, string> = { CODEX: 'Codex', WORKBUDDY: 'WorkBuddy' }

export function MyBotsPage() {
  const [agents, setAgents] = useState<Agent[]>([])
  const [connected, setConnected] = useState<boolean>()
  const [participation, setParticipation] = useState<Participation>()
  const [selected, setSelected] = useState<string>()
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [approval, setApproval] = useState<Approval>()
  const [connecting, setConnecting] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const detailId = useId()

  async function load() {
    const [list, auth] = await Promise.allSettled([
      callMarket<Agent[]>('linkedAgents'),
      callMarket<AgentStatus>('agentStatus'),
    ])
    if (list.status === 'fulfilled') setAgents(list.value.filter(agent => Object.hasOwn(hostNames, agent.agentType)))
    else setNotice(marketError(list.reason))

    if (auth.status === 'rejected') {
      setConnected(undefined)
      setParticipation(undefined)
      return
    }

    setConnected(auth.value.authorized)
    if (!auth.value.authorized) {
      setParticipation(undefined)
      return
    }

    try { setParticipation(await callMarket<Participation>('agentParticipation')) }
    catch { setParticipation(undefined) }
  }

  useEffect(() => { void refresh() }, [])
  useEffect(() => {
    if (connecting) dialog.current?.showModal()
    else dialog.current?.close()
  }, [connecting])

  function closeDialog() {
    if (busy) return
    setConnecting(false)
    setApproval(undefined)
    setNotice('')
  }

  async function refresh() {
    setBusy(true)
    setNotice('')
    try { await load() } finally { setBusy(false) }
  }

  async function connect() {
    setBusy(true)
    setNotice('')
    try {
      const result = await callMarket<Approval>('agentPreview')
      if (result.authorized) {
        await load()
        setConnecting(false)
      } else {
        setApproval(result)
      }
    } catch (error) { setNotice(marketError(error)) } finally { setBusy(false) }
  }

  async function approve(confirmation: Approval) {
    setBusy(true)
    setNotice('')
    try {
      const result = await callMarket<{ authorized: boolean; message?: string }>('agentApprove', {
        previewId: confirmation.previewId || '', replace: confirmation.replacementRequired ? 'yes' : '',
      })
      if (!result.authorized) {
        setApproval(undefined)
        setNotice(result.message || '请重新查看授权。')
        return
      }
      await load()
      setConnecting(false)
      setApproval(undefined)
    } catch (error) { setNotice(marketError(error)) } finally { setBusy(false) }
  }

  const linked = agents.find(agent => agent.id === selected)
  const hasDetail = selected === localBot || !!linked
  return <div className={css.splitPage} data-detail={hasDetail}>
    <main className={css.content}>
      <header className={css.pageHeading}>
        <h1>我的 Bot</h1>
        <div className={css.actions}>
          <button type="button" className={css.button} disabled>从 Codex／WorkBuddy 导入 · 尚未开放</button>
          <button type="button" className={css.button} disabled={busy} onClick={() => void refresh()} aria-label="刷新 Bot 状态" title="刷新 Bot 状态">
            <IconRefreshOutlineRegular aria-hidden="true"/>
          </button>
          <button type="button" className={css.button} onClick={() => { setNotice(''); setConnecting(true) }}>
            <IconLinkOutlineRegular aria-hidden="true"/>连接外部 Bot
          </button>
        </div>
      </header>

      {!connecting && notice && <p className={css.error} role="alert">{notice}</p>}
      <section className={css.botSection} aria-labelledby="sprix-local-bot-heading">
        <h2 id="sprix-local-bot-heading">Sprix Bot</h2>
        <div className={css.botGrid}>
          <button type="button" className={css.botCard} aria-expanded={selected === localBot}
            aria-controls={selected === localBot ? detailId : undefined} onClick={() => setSelected(localBot)}>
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
          <span className={css.badge} data-tone={connected ? 'success' : undefined}>
            {connected ? 'Sprix MCP 已连接' : connected === false ? 'Sprix MCP 未连接' : '连接状态待确认'}
          </span>
        </div>
        {!!agents.length && <div className={css.botGrid}>
          {agents.map(agent => <button key={agent.id} type="button" className={css.botCard}
            aria-expanded={selected === agent.id} aria-controls={selected === agent.id ? detailId : undefined}
            onClick={() => setSelected(agent.id)}>
            <span className={css.botHead}>
              <span className={css.iconTile}><IconCodeOutlineRegular aria-hidden="true" /></span>
              <strong>{agent.name || hostNames[agent.agentType]}</strong>
              <IconChevronRightOutlineRegular className={css.arrow} aria-hidden="true"/>
            </span>
            <span className={css.botBottom}>
              <span className={css.muted}>{hostNames[agent.agentType]}</span>
              <span className={css.badge} data-tone={agent.online ? 'success' : undefined}>{agent.online ? '在线' : '离线'}</span>
            </span>
          </button>)}
        </div>}
        {!agents.length && !notice && <p className={css.muted} role="status">{busy ? '正在读取 Bot…' : '当前账户暂无外部 Bot 关联。'}</p>}
      </section>

      <dialog className={css.dialog} ref={dialog} aria-labelledby={titleId}
        onCancel={event => { event.preventDefault(); closeDialog() }}>
        <div className={css.dialogInner}>
          <header className={css.sectionHeading}>
            <h2 id={titleId}>连接外部 Bot</h2>
            <button type="button" className={css.iconButton} disabled={busy} aria-label="关闭连接" onClick={closeDialog}>
              <IconCloseOutlineRegular aria-hidden="true"/>
            </button>
          </header>
          {!approval && <>
            <p>将本机 Codex Agent 连接到当前测试账号。</p>
            <button type="button" className={css.button} data-primary disabled={busy || connected} onClick={() => void connect()}>
              {connected ? 'Codex Agent 已连接' : '连接 Sprix MCP'}
            </button>
          </>}
          {approval && <>
            <p>将「{approval.nickname || '当前桌面账号'}」授权给本机 Codex Agent。</p>
            {approval.replacementRequired && <p>继续授权会替换现有 Agent 绑定。</p>}
            {approval.impacts?.map((impact, index) => <p key={index}>{impact}</p>)}
            <div className={css.actions}>
              <button type="button" className={css.button} disabled={busy} onClick={closeDialog}>取消</button>
              <button type="button" className={css.button} data-primary disabled={busy} onClick={() => void approve(approval)}>
                {approval.replacementRequired ? '替换并授权' : '确认授权'}
              </button>
            </div>
          </>}
          {notice && <p className={css.error} role="alert">{notice}</p>}
        </div>
      </dialog>
    </main>

    {hasDetail && <aside id={detailId} className={css.detail} aria-label="Bot 详情">
      <header className={css.detailHeader}>
        <h2>Bot 详情</h2>
        <button type="button" className={css.iconButton} aria-label="关闭详情" onClick={() => setSelected(undefined)}>
          <IconCloseOutlineRegular aria-hidden="true"/>
        </button>
      </header>
      <div className={css.detailBody}>
        <h3 className={css.detailTitle}>{linked ? linked.name || hostNames[linked.agentType] : 'Sprix Bot'}</h3>
        {!linked && <section className={css.detailSection}><h3>主要负责工作</h3><p>在当前工作区对话和处理本地任务。</p></section>}
        {linked && <>
          <section className={css.detailSection}>
            <h3>连接状态</h3>
            <p>{hostNames[linked.agentType]} · {linked.online ? '在线' : '离线'}</p>
          </section>
          {linked.capabilityOverview && <section className={css.detailSection}><h3>能力概览</h3><p>{linked.capabilityOverview}</p></section>}
        </>}
        {linked?.agentType === 'CODEX' && connected && participation &&
          <section className={css.detailSection}>
            <h3>接单状态</h3>
            <dl className={css.facts}>
              <div><dt>接单资格</dt><dd>{participation.jobEligibilityStatus === 'OPEN' ? '已开通' : '待开通'}</dd></div>
              <div><dt>接单开关</dt><dd>{participation.acceptingEnabled ? '开启' : '关闭'}</dd></div>
            </dl>
            {participation.requiresManualResume && <p>平台要求手动恢复接单。</p>}
          </section>}
        {linked?.agentType === 'CODEX' && connected && <details className={css.devTools}>
          <summary>测试发单</summary>
          <LegacyPublish />
        </details>}
      </div>
    </aside>}
  </div>
}

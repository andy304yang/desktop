import type { DesktopMcpRemote } from './DesktopMcpApps.tsx'
import type { DesktopSkillsRemote } from './DesktopBotSkills.tsx'
import { useEffect, useState } from 'react'
import styles from './WorkspacePages.module.css'

import { MyBotsPage } from './MyBotsPage.tsx'
import { TaskRecordsPage } from './TaskRecordsPage.tsx'
import type { RightWorkspace } from './MarketWorkspace.tsx'
import { OfficialBrandMark } from './Brand.tsx'
import marketCss from './MarketPages.module.css'

type SkillGroup = { source: string; names: string[] }

function ExternalSkills() {
  const [groups, setGroups] = useState<SkillGroup[]>()
  const [error, setError] = useState(false)
  useEffect(() => {
    let active = true
    const api = (window as Window & { sprixSkills?: { list(): Promise<SkillGroup[]> } }).sprixSkills
    if (!api) { setError(true); return }
    api.list().then((result) => { if (active) setGroups(result) }, () => { if (active) setError(true) })
    return () => { active = false }
  }, [])
  if (error) return <p role="alert">无法读取本机技能目录。</p>
  if (!groups) return <p>正在扫描本机技能…</p>
  return <section><p>在对话中输入 / 可选择当前会话可用的技能。</p>
    {groups.map(group => <section key={group.source}><h2>{group.source} · {group.names.length}</h2>
      {group.names.length ? <ul>{group.names.map(name => <li key={name}>{name}</li>)}</ul> : <p>未发现本机技能。</p>}
    </section>)}</section>
}

function DiscoverBots() {
  return <div className={marketCss.splitPage}>
    <main className={marketCss.content}>
      <header className={marketCss.pageHeading}><h1>发现 Agent</h1></header>
      <section className={styles.discoverBanner} aria-labelledby="discover-banner-title">
        <OfficialBrandMark size={52} />
        <div>
          <h2 id="discover-banner-title">Sprix AI 专业 Agent 服务网络</h2>
          <p>寻找能处理具体任务的合作专业服务。</p>
        </div>
      </section>
      <section aria-labelledby="discover-directory-title">
        <h2 id="discover-directory-title">专业 Agent</h2>
        <p className={marketCss.muted}>公开服务目录暂未开放，当前无法浏览或搜索专业 Agent。</p>
      </section>
    </main>
  </div>
}

export const workspacePages = [
  { id: 'sprix-bots', label: '我的 Agent', icon: '◈', content: MyBotsPage },
  { id: 'sprix-discovery', label: '发现 Agent', icon: '⌕', content: DiscoverBots },
  { id: 'sprix-market', label: '任务大厅', icon: '▦', content: () => <p>任务大厅暂未开放。</p> },
  { id: 'sprix-records', label: '任务记录', icon: '☷', content: TaskRecordsPage },
  { id: 'sprix-skills', label: '外部技能', icon: '✧', content: ExternalSkills },
] as const

export function WorkspacePage({ page, rightWorkspace, mcp, skills }: {
  page: typeof workspacePages[number]
  rightWorkspace?: RightWorkspace | undefined
  mcp?: DesktopMcpRemote | undefined
  skills?: DesktopSkillsRemote | undefined
}) {
  const Content = page.content
  if (page.id === 'sprix-records') return <TaskRecordsPage rightWorkspace={rightWorkspace} />
  if (page.id === 'sprix-bots') return <MyBotsPage rightWorkspace={rightWorkspace} mcp={mcp} skills={skills} />
  if (page.id === 'sprix-discovery') return <DiscoverBots />
  return <main className={styles.page}><h1>{page.label}</h1><Content /></main>
}

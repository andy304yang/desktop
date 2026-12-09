import type { DesktopMcpRemote } from './DesktopMcpApps.tsx'
import type { DesktopSkillsRemote } from './DesktopBotSkills.tsx'
import { useEffect, useState, type ReactNode } from 'react'
import { Button, Input, Tag } from '@deepseek-ai/dsh-client-ui-primitives'

import { MyBotsPage } from './MyBotsPage.tsx'
import { TaskRecordsPage } from './TaskRecordsPage.tsx'
import { MarketPageHeader, type RightWorkspace } from './MarketWorkspace.tsx'
import { WorkspaceNavIcon } from './HomeWorkspace.tsx'
import css from './MarketPages.module.css'
import styles from './WorkspacePages.module.css'

type SkillGroup = { source: string; names: string[] }
type SkillScan = { groups?: SkillGroup[]; pending: boolean; failed: boolean }

function WorkspaceStatus({ icon, heading, children, action }: {
  icon?: ReactNode
  heading: string
  children: ReactNode
  action?: ReactNode
}) {
  return <section className={styles.workspaceStatus}>
    {icon && <span className={styles.workspaceStatusIcon} aria-hidden="true">{icon}</span>}
    <div className={styles.workspaceStatusBody}>
      <h2>{heading}</h2>
      {children}
      {action && <div className={styles.workspaceStatusAction}>{action}</div>}
    </div>
  </section>
}

function ExternalSkills() {
  const [scan, setScan] = useState<SkillScan>({ pending: true, failed: false })
  const [query, setQuery] = useState('')
  const [revision, reload] = useState(0)
  useEffect(() => {
    let active = true
    const api = (window as Window & { sprixSkills?: { list(): Promise<SkillGroup[]> } }).sprixSkills
    void Promise.resolve().then(() => {
      if (!api) throw new Error('Local skill scan is unavailable')
      return api.list()
    }).then(
      (groups) => { if (active) setScan({ groups, pending: false, failed: false }) },
      () => { if (active) setScan(previous => ({ ...previous, pending: false, failed: true })) },
    )
    return () => { active = false }
  }, [revision])
  const refresh = () => {
    setScan(previous => ({ ...previous, pending: true, failed: false }))
    reload(value => value + 1)
  }
  const groups = scan.groups ?? []
  const total = groups.reduce((sum, group) => sum + group.names.length, 0)
  const term = query.trim().toLowerCase()
  const visible = groups.map(group => ({
    ...group,
    names: group.source.toLowerCase().includes(term) ? group.names : group.names.filter(name => name.toLowerCase().includes(term)),
  })).filter(group => group.names.length > 0)
  const matches = visible.reduce((sum, group) => sum + group.names.length, 0)
  const icon = <WorkspaceNavIcon id="sprix-skills" size={18} />
  const rescan = <Button variant="outline" onClick={refresh} disabled={scan.pending}>重新扫描</Button>
  return <>
    <MarketPageHeader title="外部技能" description="浏览从 Codex 和 WorkBuddy 发现的本机技能。当前会话能用哪些技能，以对话输入框中的 / 菜单为准。">
      {total > 0 ? rescan : undefined}
    </MarketPageHeader>
    {total === 0
      ? scan.pending
        ? <WorkspaceStatus icon={icon} heading="正在扫描"><p role="status">正在读取本机技能目录。</p></WorkspaceStatus>
        : scan.failed
          ? <WorkspaceStatus icon={icon} heading="暂时无法读取技能" action={rescan}><p role="alert">未能读取本机技能目录，可以重新扫描。</p></WorkspaceStatus>
          : <WorkspaceStatus icon={icon} heading="未发现外部技能" action={rescan}><p>在 Codex 或 WorkBuddy 添加技能后，回到这里重新扫描。</p></WorkspaceStatus>
      : <div className={styles.skillDirectory}>
        <div className={styles.skillToolbar}>
          <Input type="search" aria-label="搜索外部技能" placeholder="搜索技能或来源" maxLength={100}
            value={query} onChange={(event) => { setQuery(event.target.value) }} />
          <span className={styles.skillCount} role="status">
            {scan.pending ? '正在重新扫描…' : term ? `找到 ${matches} 项` : `${total} 项技能`}
          </span>
        </div>
        {scan.failed && <p className={styles.staleNotice} role="alert">重新扫描失败，以下仍是上次读取的结果。</p>}
        {visible.length === 0
          ? <WorkspaceStatus icon={icon} heading="未找到匹配的技能" action={<Button variant="outline" onClick={() => { setQuery('') }}>清除搜索</Button>}>
            <p>试试其他技能名称或来源。</p>
          </WorkspaceStatus>
          : visible.map(group => <section key={group.source} aria-label={group.source}>
            <header className={styles.skillGroupHeading}><h2>{group.source}</h2><Tag tone="neutral">{group.names.length} 项</Tag></header>
            <ul className={styles.skillList}>{group.names.map(name => <li key={name}>{name}</li>)}</ul>
          </section>)}
      </div>}
  </>
}

export const workspacePages = [
  { id: 'sprix-bots', label: '我的 Agent' },
  { id: 'sprix-discovery', label: '发现 Agent' },
  { id: 'sprix-market', label: '任务大厅' },
  { id: 'sprix-records', label: '任务记录' },
  { id: 'sprix-skills', label: '外部技能' },
] as const

type WorkspaceShortcut = 'sprix-bots' | 'sprix-records'

export function WorkspacePage({ page, rightWorkspace, mcp, skills, onNavigate }: {
  page: typeof workspacePages[number]
  rightWorkspace?: RightWorkspace | undefined
  mcp?: DesktopMcpRemote | undefined
  skills?: DesktopSkillsRemote | undefined
  onNavigate?: ((destination: WorkspaceShortcut) => void) | undefined
}) {
  if (page.id === 'sprix-records') return <TaskRecordsPage rightWorkspace={rightWorkspace} />
  if (page.id === 'sprix-bots') return <MyBotsPage rightWorkspace={rightWorkspace} mcp={mcp} skills={skills} />
  const discovery = page.id === 'sprix-discovery'
  return <div className={css.splitPage}>
    <main className={css.content}>
      <div className={styles.workspaceColumn} data-message-only={page.id !== 'sprix-skills'}>
        {page.id === 'sprix-skills' ? <ExternalSkills /> : <>
          <MarketPageHeader title={page.label} />
          <WorkspaceStatus heading={discovery ? '公开目录暂未开放' : '任务大厅暂未开放'}
            action={onNavigate && <Button variant="outline" onClick={() => { onNavigate(discovery ? 'sprix-bots' : 'sprix-records') }}>
              {discovery ? '前往我的 Agent' : '查看任务记录'}
            </Button>}>
            <p>{discovery ? '你仍可以使用内置闪电 AI，或在「我的 Agent」连接外部 Agent。' : '已发布或承接的任务仍可在「任务记录」中查看。'}</p>
          </WorkspaceStatus>
        </>}
      </div>
    </main>
  </div>
}

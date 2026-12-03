import { useEffect, useState } from 'react'
import styles from './WorkspacePages.module.css'

import { MyBotsPage } from './MyBotsPage.tsx'
import { TaskRecordsPage } from './TaskRecordsPage.tsx'

type SkillGroup = { source: string; names: string[] }

function ExternalSkills() {
  const [groups, setGroups] = useState<SkillGroup[]>()
  const [error, setError] = useState(false)
  useEffect(() => {
    let active = true
    const api = (window as Window & { sprixSkills?: { list(): Promise<SkillGroup[]> } }).sprixSkills
    if (!api) { setError(true); return }
    api.list().then(result => { if (active) setGroups(result) }, () => { if (active) setError(true) })
    return () => { active = false }
  }, [])
  if (error) return <p role="alert">无法读取本机技能目录。</p>
  if (!groups) return <p>正在扫描本机技能…</p>
  return <section><p>在对话中输入 / 可选择当前会话可用的技能。</p>
    {groups.map(group => <section key={group.source}><h2>{group.source} · {group.names.length}</h2>
      {group.names.length ? <ul>{group.names.map(name => <li key={name}>{name}</li>)}</ul> : <p>未发现本机技能。</p>}
    </section>)}</section>
}

export const workspacePages = [
  { id: 'sprix-bots', label: '我的 Bot', icon: '◈', content: MyBotsPage },
  { id: 'sprix-skills', label: '外部技能', icon: '✧', content: ExternalSkills },
  { id: 'sprix-discovery', label: '发现 Bot', icon: '⌕', content: () =>
    <p>服务目录尚未接入。</p> },
  { id: 'sprix-market', label: '任务大厅', icon: '▦', content: () => <p>任务大厅暂未开放。</p> },
  { id: 'sprix-records', label: '任务记录', icon: '☷', content: TaskRecordsPage },
] as const

export function WorkspacePage({ page }: { page: typeof workspacePages[number] }) {
  const Content = page.content
  if (page.id === 'sprix-bots' || page.id === 'sprix-records') return <Content />
  return <main className={styles.page}><h1>{page.label}</h1><Content /></main>
}

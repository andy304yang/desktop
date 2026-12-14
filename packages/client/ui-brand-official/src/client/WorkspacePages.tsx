import type { DesktopMcpRemote } from './DesktopMcpApps.tsx'
import type { DesktopSkillsRemote } from './DesktopBotSkills.tsx'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button, IconRefreshOutlineRegular, Input } from '@deepseek-ai/dsh-client-ui-primitives'

import { Marketplace } from './Marketplace.tsx'
import { MyBotsPage } from './MyBotsPage.tsx'
import { TaskRecordsPage } from './TaskRecordsPage.tsx'
import type { TaskFlowTranslate } from './locales.ts'
import { MarketAccountPage, MarketIconButton, MarketPageHeader, useMarketFocusHandoff, type RightWorkspace } from './MarketWorkspace.tsx'
import { WorkspaceNavIcon } from './HomeWorkspace.tsx'
import css from './MarketPages.module.css'
import styles from './WorkspacePages.module.css'

type SkillGroup = { source: string; names: string[] }
type SkillScan = { groups?: SkillGroup[]; pending: boolean; failed: boolean }

function WorkspaceStatus({ icon, heading, children, action, live }: {
  icon?: ReactNode
  heading: string
  children?: ReactNode
  action?: ReactNode
  live?: 'status' | 'alert'
}) {
  return <section className={styles.workspaceStatus}>
    {icon && <span className={styles.workspaceStatusIcon} aria-hidden="true">{icon}</span>}
    <div className={styles.workspaceStatusBody}>
      <div role={live}>
        <h2 className={css.sectionTitle}>{heading}</h2>
        {children}
      </div>
      {action && <div className={styles.workspaceStatusAction}>{action}</div>}
    </div>
  </section>
}

function ExternalSkills({ t }: { t: TaskFlowTranslate }) {
  const [scan, setScan] = useState<SkillScan>({ pending: true, failed: false })
  const [query, setQuery] = useState('')
  const [source, setSource] = useState('')
  const [revision, reload] = useState(0)
  const statusRescan = useRef<HTMLButtonElement>(null)
  const toolbarRescan = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const sourceFilters = useRef<HTMLDivElement>(null)
  const allSources = useRef<HTMLButtonElement>(null)
  const handoffFocus = useMarketFocusHandoff()
  useEffect(() => {
    let active = true
    const api = (window as Window & { sprixSkills?: { list(): Promise<SkillGroup[]> } }).sprixSkills
    void Promise.resolve().then(() => {
      if (!api) throw new Error('Local skill scan is unavailable')
      return api.list()
    }).then(
      (groups) => {
        if (!active) return
        const sources = new Set(groups.filter(group => group.names.length > 0).map(group => group.source))
        const canSearch = sources.size > 0
        if (canSearch) handoffFocus(statusRescan.current, () => toolbarRescan.current)
        else {
          handoffFocus(toolbarRescan.current, () => statusRescan.current)
          handoffFocus(search.current, () => statusRescan.current)
        }
        const focused = document.activeElement
        if (focused instanceof HTMLButtonElement && sourceFilters.current?.contains(focused)) {
          const focusedSource = focused.dataset.skillSource
          if (!canSearch || (focusedSource !== undefined && !sources.has(focusedSource))) {
            handoffFocus(focused, () => canSearch ? allSources.current : statusRescan.current)
          }
        }
        setSource(current => sources.has(current) ? current : '')
        setScan({ groups, pending: false, failed: false })
      },
      () => { if (active) setScan(previous => ({ ...previous, pending: false, failed: true })) },
    )
    return () => { active = false }
  }, [revision, handoffFocus])
  const refresh = () => {
    setScan(previous => ({ ...previous, pending: true, failed: false }))
    reload(value => value + 1)
  }
  const groups = scan.groups ?? []
  const total = groups.reduce((sum, group) => sum + group.names.length, 0)
  const term = query.trim().toLowerCase()
  const visible = groups.filter(group => !source || group.source === source).map(group => ({
    ...group,
    names: group.source.toLowerCase().includes(term) ? group.names : group.names.filter(name => name.toLowerCase().includes(term)),
  })).filter(group => group.names.length > 0)
  const matches = visible.reduce((sum, group) => sum + group.names.length, 0)
  const icon = <WorkspaceNavIcon id="sprix-skills" size={18} />
  const rescan = <Button ref={statusRescan} variant="outline" onClick={refresh} loading={scan.pending}>{t('skills.rescan')}</Button>
  return <>
    <MarketPageHeader title="外部技能" description={t('skills.availableInComposer')}>
      {total > 0 && <MarketIconButton buttonRef={toolbarRescan} label={t('skills.rescan')} icon={<IconRefreshOutlineRegular aria-hidden="true" />}
        onClick={refresh} loading={scan.pending} />}
    </MarketPageHeader>
    {total === 0
      ? <WorkspaceStatus icon={icon} heading={scan.pending ? t('skills.scanning') : scan.failed ? '暂时无法读取技能' : '未发现外部技能'}
        action={(!scan.pending || revision > 0) && rescan} live={scan.failed ? 'alert' : 'status'}>
        {!scan.pending && !scan.failed && <p>{t('skills.addFirst')}</p>}
      </WorkspaceStatus>
      : <div className={styles.skillDirectory}>
        <div className={styles.skillToolbar}>
          <Input ref={search} type="search" aria-label="搜索外部技能" placeholder="搜索技能或来源" maxLength={100}
            value={query} onChange={(event) => { setQuery(event.target.value) }} />
          <div ref={sourceFilters} className={styles.skillSources} role="group" aria-label={t('skills.sourceFilter')}>
            <Button ref={allSources} size="sm" aria-pressed={!source} onClick={() => { setSource('') }}>{t('skills.allSources')}</Button>
            {groups.filter(group => group.names.length > 0).map(group => <Button key={group.source} size="sm"
              data-skill-source={group.source} aria-pressed={source === group.source}
              onClick={() => { setSource(group.source) }}>{group.source}</Button>)}
          </div>
          <span className={styles.skillCount} role="status">
            {scan.pending ? '正在重新扫描…' : term || source ? `找到 ${matches} 项` : `${total} 项技能`}
          </span>
        </div>
        {scan.failed && <p className={styles.staleNotice} role="alert">重新扫描失败，以下仍是上次读取的结果。</p>}
        {visible.length === 0
          ? <WorkspaceStatus icon={icon} heading="未找到匹配的技能"
            action={<Button variant="outline" onClick={(event) => {
              handoffFocus(event.currentTarget, () => search.current)
              setQuery('')
              setSource('')
            }}>清除搜索</Button>} />
          : visible.map(group => <section key={group.source} aria-label={group.source}>
            <header className={styles.skillGroupHeading}>
              <h2 className={css.groupLabel}>{group.source}</h2>
              <span className={styles.skillCount}>{group.names.length} 项</span>
            </header>
            <ul className={`${styles.skillList} ${css.listDivider}`}>{group.names.map(name => <li key={name}><code>{name}</code></li>)}</ul>
          </section>)}
      </div>}
  </>
}

export const workspacePages = [
  { id: 'sprix-bots', label: '我的 Agent' },
  { id: 'sprix-skills', label: '外部技能' },
  { id: 'sprix-records', label: '任务记录' },
  { id: 'sprix-discovery', label: '发现 Agent' },
  { id: 'sprix-market', label: '任务大厅' },
] as const

type WorkspaceShortcut = 'sprix-bots' | 'sprix-records'

type WorkspacePageProps = {
  page: typeof workspacePages[number]
  t: TaskFlowTranslate
  rightWorkspace?: RightWorkspace | undefined
  mcp?: DesktopMcpRemote | undefined
  skills?: DesktopSkillsRemote | undefined
  onDelegate?: ((id: string) => void) | undefined
  onNavigate?: ((destination: WorkspaceShortcut) => void) | undefined
  onOpenChat?: (() => void) | undefined
}

/** Mount the shared native drag strip outside the business page's scroller. */
export function WorkspacePage(props: WorkspacePageProps) {
  return <div className={styles.workspaceFrame}>
    <div className={styles.workspaceDragStrip} data-window-drag aria-hidden="true" />
    <WorkspacePageContent {...props} />
  </div>
}

function WorkspacePageContent({ page, rightWorkspace, mcp, skills, onNavigate, onOpenChat, onDelegate, t }: WorkspacePageProps) {
  if (page.id === 'sprix-records') return <TaskRecordsPage rightWorkspace={rightWorkspace} onOpenChat={onOpenChat} t={t} />
  if (page.id === 'sprix-bots') return <MyBotsPage rightWorkspace={rightWorkspace} mcp={mcp} skills={skills} onOpenChat={onOpenChat} t={t} />
  const discovery = page.id === 'sprix-discovery'
  if (page.id !== 'sprix-skills' && 'sprixTestMarket' in window) return <MarketAccountPage title={page.label}>
    {(accountId, focus) => <div className={css.splitPage}>
      <main className={css.content} tabIndex={-1} ref={focus}>
        <MarketPageHeader title={page.label} />
        <Marketplace key={accountId + page.id} accountId={accountId} discovery={discovery} onDelegate={onDelegate} t={t} />
      </main>
    </div>}
  </MarketAccountPage>
  return <div className={css.splitPage}>
    <main className={css.content}>
      <div className={styles.workspaceColumn}>
        {page.id === 'sprix-skills' ? <ExternalSkills t={t} /> : <>
          <MarketPageHeader title={page.label} />
          <WorkspaceStatus heading={discovery ? '目录暂未开放' : t('workspace.unavailable')}
            action={onNavigate && <Button variant="outline" onClick={() => { onNavigate(discovery ? 'sprix-bots' : 'sprix-records') }}>
              {discovery ? '前往我的 Agent' : '查看任务记录'}
            </Button>} />
        </>}
      </div>
    </main>
  </div>
}

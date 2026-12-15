import type { TaskFlowTranslate } from './locales.ts'
import { useEffect, useRef, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import { ContentState, Button, IconChevronRightOutlineRegular, IconRefreshOutlineRegular, Input, MarkdownText, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import { BotCapabilityHeader } from './BotCapabilityPanel.tsx'
import type { LocalAgentProfile } from './LocalAgentProfiles.ts'
import { MarketIconButton, useMarketFocusHandoff } from './MarketWorkspace.tsx'
import css from './MarketPages.module.css'

export type DesktopSkillsRemote = Pick<Context['remote']['skills'], 'desktopSkillList' | 'desktopSkillDetail'>
type Skill = { name: string; description: string }
const markdownLabels = { code: { copyLabel: '复制代码', copiedLabel: '已复制' }, footnotes: '脚注' }

export function DesktopBotSkills({ t, remote, profile, onBack, onClose }: {
  t: TaskFlowTranslate
  remote?: DesktopSkillsRemote | undefined
  profile?: LocalAgentProfile | undefined
  onBack: () => void
  onClose?: (() => void) | undefined
}) {
  const [skills, setSkills] = useState<readonly Skill[]>()
  const [failed, setFailed] = useState(false)
  const [pending, setPending] = useState(!!remote)
  const [revision, refresh] = useState(0)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<Skill>()
  const heading = useRef<HTMLHeadingElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const toolbarRefresh = useRef<HTMLButtonElement>(null)
  const statusRefresh = useRef<HTMLButtonElement>(null)
  const handoffFocus = useMarketFocusHandoff()

  useEffect(() => { heading.current?.focus() }, [])
  useEffect(() => {
    if (!remote) return
    const controller = new AbortController()
    setPending(true)
    void remote.desktopSkillList(controller.signal).then((result) => {
      if (controller.signal.aborted) return
      if (!result.ok) throw result.error
      const hasSkills = (profile?.skills.length ?? result.value.length) > 0
      if (hasSkills) handoffFocus(statusRefresh.current, () => toolbarRefresh.current)
      else {
        handoffFocus(toolbarRefresh.current, () => statusRefresh.current)
        handoffFocus(searchInput.current, () => statusRefresh.current)
      }
      setSkills(result.value)
      setFailed(false)
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
      .finally(() => { if (!controller.signal.aborted) setPending(false) })
    return () => controller.abort()
  }, [remote, revision, profile, handoffFocus])

  const searchTerm = search.trim().toLowerCase()
  const byName = new Map(skills?.map(skill => [skill.name, skill]))
  const available = profile ? profile.skills.map(name => byName.get(name) ?? { name, description: '' }) : skills
  const matches = available?.filter(skill =>
    skill.name.toLowerCase().includes(searchTerm) || skill.description.toLowerCase().includes(searchTerm))
  function refreshSkills() {
    setPending(true)
    refresh(value => value + 1)
  }
  return <section className={css.mcpConfig} aria-label="技能">
    <BotCapabilityHeader headingRef={heading} context={profile?.name ?? '闪电 AI'} onClose={onClose} title="技能" backLabel="返回我的 Agent" onBack={onBack}/>
    <div className={css.capabilityBody}>
      {!!available?.length && <div className={css.mcpToolbar}>
        <Input ref={searchInput} className={css.capabilitySearch ?? ''} type="search" aria-label="搜索技能" placeholder="搜索技能" maxLength={100}
          value={search} onChange={(event) => {
            setSearch(event.target.value)
            if (list.current) list.current.scrollTop = 0
          }}/>
        {remote && <MarketIconButton buttonRef={toolbarRefresh} label="刷新技能" icon={<IconRefreshOutlineRegular aria-hidden="true" />}
          loading={pending} onClick={refreshSkills} />}
      </div>}
      {(failed || !available?.length) && <ContentState
        kind={pending ? 'loading' : failed ? 'error' : 'empty'} list
        label={pending ? t('skills.reading') : failed ? '暂时无法读取本机技能' : '还没有本机技能'}
        action={remote && (!pending || revision > 0) && <Button ref={statusRefresh} variant="outline" size="sm"
          loading={pending} onClick={refreshSkills}>{failed ? '重试' : '刷新技能'}</Button>} />}
      {!!available?.length && matches?.length === 0 && <ContentState kind="empty" label="未找到相关技能"
        action={<Button variant="outline" size="sm" onClick={(event) => {
          handoffFocus(event.currentTarget, () => searchInput.current)
          setSearch('')
        }}>清除搜索</Button>}/>}
      {!!matches?.length && <ul ref={list} className={css.mcpApps}>{matches.map(skill => <li key={skill.name}>
        <button type="button" className={css.mcpAppRow} aria-label={`查看技能 ${skill.name}`}
          disabled={!remote || !byName.has(skill.name)} onClick={() => { setSelected(skill) }}>
          <span><strong>{skill.name}</strong><span>{skill.description || (!byName.has(skill.name) ? '说明暂不可读取' : '')}</span></span>
          <IconChevronRightOutlineRegular aria-hidden="true"/>
        </button>
      </li>)}</ul>}
    </div>
    {selected && remote && <SkillDetail t={t} key={selected.name} skill={selected} remote={remote}
      close={() => { setSelected(undefined) }} />}
  </section>
}

function SkillDetail({ t, skill, remote, close }: { t: TaskFlowTranslate; skill: Skill; remote: DesktopSkillsRemote; close: () => void }) {
  const [content, setContent] = useState<string | null>()
  useEffect(() => {
    const controller = new AbortController()
    void remote.desktopSkillDetail(skill.name, controller.signal).then((result) => {
      if (controller.signal.aborted) return
      if (!result.ok) throw result.error
      setContent(result.value?.content ?? null)
    }).catch(() => { if (!controller.signal.aborted) setContent(null) })
    return () => controller.abort()
  }, [skill.name, remote])
  return <Modal open title={skill.name} description={skill.description} closeLabel="关闭技能详情" onClose={close}
    className={css.connectModal ?? ''}>
    {typeof content === 'string' && <MarkdownText text={content} omitHtml labels={markdownLabels}/>}
    {content === undefined && <ContentState kind="loading" label={t('skills.details')} />}
    {content === null && <ContentState kind="empty" label="该技能的说明当前不可查看。" />}
  </Modal>
}

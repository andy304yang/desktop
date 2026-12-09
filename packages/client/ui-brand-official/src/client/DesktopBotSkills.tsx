import { useEffect, useRef, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import { IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular, MarkdownText, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { LocalAgentProfile } from './LocalAgentProfiles.ts'
import css from './MarketPages.module.css'

export type DesktopSkillsRemote = Pick<Context['remote']['skills'], 'desktopSkillList' | 'desktopSkillDetail'>
type Skill = { name: string; description: string }
const markdownLabels = { code: { copyLabel: '复制代码', copiedLabel: '已复制' }, footnotes: '脚注' }

export function DesktopBotSkills({ remote, onBack, profile }: {
  remote?: DesktopSkillsRemote | undefined
  onBack: () => void
  profile?: LocalAgentProfile | undefined
}) {
  const [skills, setSkills] = useState<readonly Skill[]>()
  const [failed, setFailed] = useState(false)
  const [revision, refresh] = useState(0)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<Skill>()
  const heading = useRef<HTMLHeadingElement>(null)
  const list = useRef<HTMLUListElement>(null)

  useEffect(() => { heading.current?.focus() }, [])
  useEffect(() => {
    if (!remote) return
    const controller = new AbortController()
    setFailed(false)
    void remote.desktopSkillList(controller.signal).then((result) => {
      if (controller.signal.aborted) return
      if (!result.ok) throw result.error
      setSkills(result.value)
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [remote, revision])

  const searchTerm = search.trim().toLowerCase()
  const available = profile
    ? profile.skills.map(name => skills?.find(item => item.name === name) ?? { name, description: '' })
    : skills
  const matches = available?.filter(skill =>
    skill.name.toLowerCase().includes(searchTerm) || skill.description.toLowerCase().includes(searchTerm))
  return <section className={css.mcpConfig} aria-label="技能">
    <header className={css.mcpHeading}>
      <button type="button" className={css.iconButton} onClick={onBack} aria-label="返回我的 Agent">
        <IconChevronLeftOutlineRegular aria-hidden="true"/>
      </button>
      <h2 ref={heading} tabIndex={-1}>{profile?.name ?? '闪电 AI'} / 技能</h2>
    </header>
    <div className={css.mcpToolbar}>
      <input type="search" aria-label="搜索技能" placeholder="搜索技能" maxLength={100}
        value={search} onChange={(event) => {
          setSearch(event.target.value)
          if (list.current) list.current.scrollTop = 0
        }}/>
      <button type="button" className={css.button} onClick={() => refresh(value => value + 1)}>刷新技能</button>
    </div>
    {failed && <p role="status">暂时无法读取本机技能。</p>}
    {!available && !failed && <p role="status">正在读取本机技能…</p>}
    {available?.length === 0 && <p>还没有 Skill。</p>}
    {!!available?.length && matches?.length === 0 && <p>未找到相关 Skill，请尝试其他关键词。</p>}
    {!!matches?.length && <ul ref={list} className={css.mcpApps}>{matches.map(skill => <li key={skill.name}>
      <button type="button" className={css.mcpAppRow} aria-label={`查看技能 ${skill.name}`} disabled={!remote || !skills?.some(item => item.name === skill.name)} onClick={() => setSelected(skill)}>
        <span><strong>{skill.name}</strong><span>{skill.description || (skills?.some(item => item.name === skill.name) ? '' : '说明暂不可读取')}</span></span>
        <IconChevronRightOutlineRegular aria-hidden="true"/>
      </button>
    </li>)}</ul>}
    {selected && remote && <SkillDetail key={selected.name} skill={selected} remote={remote} close={() => setSelected(undefined)} />}
  </section>
}

function SkillDetail({ skill, remote, close }: { skill: Skill; remote: DesktopSkillsRemote; close: () => void }) {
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
    {content === undefined && <p role="status">正在读取技能说明…</p>}
    {content === null && <p role="status">该技能的说明当前不可查看。</p>}
  </Modal>
}

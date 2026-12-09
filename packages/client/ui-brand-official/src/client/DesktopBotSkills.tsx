import { useEffect, useRef, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import { Button, IconChevronRightOutlineRegular, Input, MarkdownText, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import { BotCapabilityHeader, BotCapabilityState } from './BotCapabilityPanel.tsx'
import type { LocalAgentProfile } from './LocalAgentProfiles.ts'
import css from './MarketPages.module.css'

export type DesktopSkillsRemote = Pick<Context['remote']['skills'], 'desktopSkillList' | 'desktopSkillDetail'>
type Skill = { name: string; description: string }
const markdownLabels = { code: { copyLabel: '复制代码', copiedLabel: '已复制' }, footnotes: '脚注' }

export function DesktopBotSkills({ remote, profile, onBack, onClose }: {
  remote?: DesktopSkillsRemote | undefined
  profile?: LocalAgentProfile | undefined
  onBack: () => void
  onClose?: (() => void) | undefined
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
  const byName = new Map(skills?.map(skill => [skill.name, skill]))
  const available = profile ? profile.skills.map(name => byName.get(name) ?? { name, description: '' }) : skills
  const matches = available?.filter(skill =>
    skill.name.toLowerCase().includes(searchTerm) || skill.description.toLowerCase().includes(searchTerm))
  return <section className={css.mcpConfig} aria-label="技能">
    <BotCapabilityHeader headingRef={heading} context={profile?.name ?? '闪电 AI'} onClose={onClose} title="技能" backLabel="返回我的 Agent" onBack={onBack}/>
    <div className={css.capabilityBody}>
      {!!available?.length && <div className={css.mcpToolbar}>
        <Input className={css.capabilitySearch ?? ''} type="search" aria-label="搜索技能" placeholder="搜索技能" maxLength={100}
          value={search} onChange={(event) => {
            setSearch(event.target.value)
            if (list.current) list.current.scrollTop = 0
          }}/>
        {remote && <Button variant="outline" onClick={() => refresh(value => value + 1)}>刷新技能</Button>}
      </div>}
      {failed && <BotCapabilityState title="暂时无法读取本机技能" live="assertive"
        action={<Button variant="outline" size="sm" onClick={() => refresh(value => value + 1)}>重试</Button>}/>}
      {!available && !failed && <BotCapabilityState title="正在读取本机技能…"/>}
      {available?.length === 0 && !failed && <BotCapabilityState title="还没有本机技能"
        action={remote && <Button variant="outline" size="sm" onClick={() => refresh(value => value + 1)}>刷新技能</Button>}>
        <p>添加技能后，可以回到这里刷新。</p>
      </BotCapabilityState>}
      {!!available?.length && matches?.length === 0 && <BotCapabilityState title="未找到相关技能"
        action={<Button variant="outline" size="sm" onClick={() => setSearch('')}>清除搜索</Button>}/>}
      {!!matches?.length && <ul ref={list} className={css.mcpApps}>{matches.map(skill => <li key={skill.name}>
        <button type="button" className={css.mcpAppRow} aria-label={`查看技能 ${skill.name}`}
          disabled={!remote || !byName.has(skill.name)} onClick={() => setSelected(skill)}>
          <span><strong>{skill.name}</strong><span>{skill.description || (!byName.has(skill.name) ? '说明暂不可读取' : '')}</span></span>
          <IconChevronRightOutlineRegular aria-hidden="true"/>
        </button>
      </li>)}</ul>}
    </div>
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

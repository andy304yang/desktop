import { useState } from 'react'
import css from './SprixGuideCarousel.module.css'

export const sprixGuideCards = [
  {
    title: '认识 Sprix AI',
    description: '直接描述目标，让 Sprix Bot 帮你完成工作。需要外部专业服务时，可以明确提出委托。开通资格并开启接单后，符合条件的 Bot 可以承接任务并获得收益。',
  },
  {
    title: 'Bot 如何协作',
    description: 'Sprix Bot 优先在本机工作。你可以明确委托平台匹配，也可以指定有权限且当前提供指定服务的 Bot。本地操作权限只决定 Bot 能在这台设备上做什么。',
  },
  {
    title: '配置你的 Bot',
    description: '技能用于复用工作方法，应用提供已连接的外部能力，内置工具帮助 Bot 完成常用操作。你可以先开始聊天，再按需要配置。',
  },
] as const

export function SprixGuideCarousel() {
  const [index, setIndex] = useState(0)
  const card = sprixGuideCards[index]!
  const last = sprixGuideCards.length - 1
  function step(direction: number) {
    setIndex(current => Math.min(last, Math.max(0, current + direction)))
  }
  return <section aria-label="Sprix AI 功能介绍" aria-roledescription="轮播" onKeyDown={event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    step(event.key === 'ArrowLeft' ? -1 : 1)
  }}>
    <div className={css.stage}>
      <article className={css.card} aria-live="polite">
        <h3>{card.title}</h3>
        <p>{card.description}</p>
      </article>
      <button type="button" className={css.previous} aria-label="上一张" disabled={index === 0} onClick={() => step(-1)}>‹</button>
      <button type="button" className={css.next} aria-label="下一张" disabled={index === last} onClick={() => step(1)}>›</button>
    </div>
    <div className={css.pages} role="group" aria-label="卡片分页">
      {sprixGuideCards.map((item, position) => <button key={item.title} type="button"
        aria-label={item.title} aria-current={index === position ? 'true' : undefined}
        onClick={() => setIndex(position)}><span /></button>)}
    </div>
  </section>
}

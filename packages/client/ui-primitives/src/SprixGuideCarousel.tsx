import { useRef, useState } from 'react'
import { Button } from './Button.tsx'
import css from './SprixGuideCarousel.module.css'

export const sprixGuideCards = [
  {
    title: '认识 Sprix AI',
    description: '在聊天输入框说出你想完成的事。可以先问一个问题，也可以带上文件，让 Sprix Bot 按你允许的范围处理。',
  },
  {
    title: 'Bot 如何协作',
    description: 'Sprix Bot 可以在本机帮你工作。需要请其他 Bot 协助时，明确说明要委托什么，确认任务后再发出。',
  },
  {
    title: '配置你的 Bot',
    description: '不用先配置。想扩展能力时，可以在「我的 Bot」查看可用技能和应用，按需要连接。',
  },
] as const

export function SprixGuideCarousel({ finish }: { finish?: { label: string; run: () => void; disabled?: boolean } } = {}) {
  const [index, setIndex] = useState(0)
  const previousButton = useRef<HTMLButtonElement>(null)
  const nextButton = useRef<HTMLButtonElement>(null)
  const card = sprixGuideCards[index] ?? sprixGuideCards[0]
  const last = sprixGuideCards.length - 1
  const finishing = index === last ? finish : undefined
  function step(direction: number) {
    const target = Math.min(last, Math.max(0, index + direction))
    if (target === index) return
    if (target === last && (!finish || finish.disabled) && document.activeElement === nextButton.current) {
      previousButton.current?.focus()
    }
    if (target === 0 && document.activeElement === previousButton.current) nextButton.current?.focus()
    setIndex(target)
  }
  return <section aria-label="Sprix AI 功能介绍" aria-roledescription="轮播" onKeyDown={(event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    step(event.key === 'ArrowLeft' ? -1 : 1)
  }}>
    <div className={css.card}>
      <div aria-live="polite" aria-atomic="true">
        <p className={css.progress}>快速了解 {index + 1} / {sprixGuideCards.length}</p>
        <h3>{card.title}</h3>
        <p>{card.description}</p>
      </div>
      <div className={css.actions} role="group" aria-label="导览操作">
        <Button ref={previousButton} variant="outline" size="sm" disabled={index === 0} onClick={() => { step(-1) }}>上一张</Button>
        <Button ref={nextButton} variant={finishing ? 'primary' : 'outline'} size="sm"
          disabled={finishing ? finishing.disabled : index === last}
          onClick={finishing ? finishing.run : () => { step(1) }}>{finishing?.label ?? '下一张'}</Button>
      </div>
    </div>
  </section>
}

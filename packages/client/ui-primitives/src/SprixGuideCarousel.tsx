import { useRef, useState } from 'react'
import { Button } from './Button.tsx'
import type { SprixGuideKey } from './locales.ts'
import css from './SprixGuideCarousel.module.css'

const cards = ['task', 'delegate', 'skills'] as const

export function SprixGuideCarousel({ t, finish }: {
  t: (key: SprixGuideKey) => string
  finish?: { label: string; run: () => void; disabled?: boolean }
}) {
  const [index, setIndex] = useState(0)
  const previousButton = useRef<HTMLButtonElement>(null)
  const nextButton = useRef<HTMLButtonElement>(null)
  const card = cards[index] ?? cards[0]
  const last = cards.length - 1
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
  return <section aria-label={t('sprix.guide.label')} aria-roledescription={t('sprix.guide.carousel')} onKeyDown={(event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    step(event.key === 'ArrowLeft' ? -1 : 1)
  }}>
    <div className={css.card}>
      <div aria-live="polite" aria-atomic="true">
        <p className={css.progress}>{index + 1} / {cards.length}</p>
        <h3>{t(`sprix.guide.${card}.title`)}</h3>
        <p>{t(`sprix.guide.${card}.description`)}</p>
      </div>
      <div className={css.actions} role="group" aria-label={t('sprix.guide.actions')}>
        <Button ref={previousButton} variant="outline" size="sm" disabled={index === 0} onClick={() => { step(-1) }}>{t('sprix.guide.previous')}</Button>
        <Button ref={nextButton} variant={finishing ? 'primary' : 'outline'} size="sm"
          disabled={finishing ? finishing.disabled : index === last}
          onClick={finishing ? finishing.run : () => { step(1) }}>{finishing?.label ?? t('sprix.guide.next')}</Button>
      </div>
    </div>
  </section>
}

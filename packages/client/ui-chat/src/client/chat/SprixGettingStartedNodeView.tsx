import { useEffect } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { ChatNodeViewProps } from '../contract/slots.ts'
import { SprixBrandMark, SprixGuideCarousel } from '@deepseek-ai/dsh-client-ui-primitives'
import css from './SprixGettingStartedNodeView.module.css'

export function SprixGettingStartedNodeView({ sessionId, focusComposer, t, useInput }: {
  sessionId: string
  focusComposer: () => void
} & PropsLocale<'chat'> & Pick<ChatNodeViewProps<'sprix-getting-started'>, 'useInput'>) {
  const writingLocked = useInput(state => state.phase === 'adjudicating' || state.phase === 'submitting' || state.phase === 'sending')
  useEffect(() => {
    const api = (window as Window & { sprixTestMarket?: {
      call(action: string, input: { sessionId: string }): Promise<void>
    } }).sprixTestMarket
    if (!api) return
    function confirm() {
      if (document.visibilityState === 'visible') {
        void api?.call('gettingStartedShown', { sessionId })
          .catch((error) => { console.warn('Sprix welcome could not be confirmed', error) })
      }
    }
    confirm()
    document.addEventListener('visibilitychange', confirm)
    return () => document.removeEventListener('visibilitychange', confirm)
  }, [sessionId])
  return <article className={css.guide} aria-label="Sprix Bot 的欢迎介绍">
    <div className={css.author}><SprixBrandMark size={20} /> <span>Sprix Bot</span></div>
    <header className={css.intro}>
      <h2>欢迎使用 Sprix</h2>
      <p>先在下方试一件你想做的事。现在就能开始，不用先连接外部 Bot。</p>
    </header>
    <SprixGuideCarousel t={t} finish={{ label: t('sprix.guide.startChat'), run: focusComposer, disabled: writingLocked }} />
  </article>
}

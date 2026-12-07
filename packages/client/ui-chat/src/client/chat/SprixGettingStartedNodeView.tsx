import { useEffect } from 'react'
import { SprixBrandMark, SprixGuideCarousel } from '@deepseek-ai/dsh-client-ui-primitives'

export function SprixGettingStartedNodeView({ sessionId }: { sessionId: string }) {
  useEffect(() => {
    const api = (window as Window & { sprixTestMarket?: {
      call(action: string, input: { sessionId: string }): Promise<void>
    } }).sprixTestMarket
    if (!api) return
    function confirm() {
      if (document.visibilityState === 'visible') {
        void api?.call('gettingStartedShown', { sessionId })
          .catch(error => { console.warn('Sprix welcome could not be confirmed', error) })
      }
    }
    confirm()
    document.addEventListener('visibilitychange', confirm)
    return () => document.removeEventListener('visibilitychange', confirm)
  }, [sessionId])
  return <article aria-label="Sprix Bot 的欢迎介绍">
    <strong><SprixBrandMark size={20} /> Sprix Bot</strong>
    <p>欢迎使用闪电 AI。你可以让我帮你完成工作，明确委托外部服务，或用技能和应用扩展能力。开通资格并开启接单后，符合派单条件的 Bot 可以承接任务并获得收益。</p>
    <SprixGuideCarousel />
  </article>
}

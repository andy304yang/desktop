import type { ReactNode, Ref } from 'react'
import { MarketPanelHeader } from './MarketWorkspace.tsx'
import css from './MarketPages.module.css'

export function BotCapabilityHeader({ title, context, backLabel, onBack, headingRef, onClose, trailing }: {
  title: string
  context?: string | undefined
  backLabel: string
  onBack: () => void
  headingRef: Ref<HTMLHeadingElement>
  onClose?: (() => void) | undefined
  trailing?: ReactNode
}) {
  return <MarketPanelHeader title={title} context={context} headingRef={headingRef}
    back={{ label: backLabel, run: onBack }} onClose={onClose} trailing={trailing} />
}

export function BotCapabilityState({ title, children, action, live = 'polite' }: {
  title: string
  children?: ReactNode
  action?: ReactNode
  live?: 'polite' | 'assertive'
}) {
  return <div className={css.capabilityState}>
    <div aria-live={live}>
      <h3>{title}</h3>
      {children}
    </div>
    {action}
  </div>
}

import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { Button, IconChevronLeftOutlineRegular, IconCloseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { createPortal } from 'react-dom'
import { callMarket, marketError, marketSessionChanged } from './MarketBridge.ts'
import css from './MarketPages.module.css'

export type RightWorkspace = NonNullable<PropsRuntime<'main'>['rightWorkspace']>

type MarketWorkspaceScope = 'my-bots' | 'agent-creation-draft' | 'local-agent-profiles' | 'task-records'

function workspaceKey(scope: MarketWorkspaceScope, accountId: string) {
  return `sprix.market-workspace.v1.${scope}.${encodeURIComponent(accountId)}`
}

export function readMarketWorkspace(scope: MarketWorkspaceScope, accountId: string): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(workspaceKey(scope, accountId))
    const value: unknown = raw ? JSON.parse(raw) : undefined
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value as Record<string, unknown>
  } catch { /* An unavailable or invalid local snapshot starts closed. */ }
  return {}
}

export function writeMarketWorkspace(scope: MarketWorkspaceScope, accountId: string, view: object) {
  try {
    localStorage.setItem(workspaceKey(scope, accountId), JSON.stringify(view))
    return true
  } catch { return false }
}

/** Shared page header; actions stay with the page title as the content column narrows. */
export function MarketPageHeader({ title, description, children }: {
  title: string
  description?: string
  children?: ReactNode
}) {
  return <header className={css.pageHeading}>
    <div className={css.headingText}><h1>{title}</h1>{description && <p>{description}</p>}</div>
    {children && <div className={css.actions}>{children}</div>}
  </header>
}

/** The same chrome row for docked and inline task, preview and Bot panels. */
export function MarketPanelHeader({ title, context, headingRef, back, onClose, children }: {
  title: string
  context?: string | undefined
  headingRef?: Ref<HTMLHeadingElement> | undefined
  back?: { label: string; run: () => void } | undefined
  onClose?: (() => void) | undefined
  children?: ReactNode
}) {
  return <header className={css.panelHeader} aria-label="右侧工作区" data-window-drag>
    {back && <Button size="sm" className={css.panelIcon} icon={<IconChevronLeftOutlineRegular aria-hidden="true" />}
      aria-label={back.label} title={back.label} onClick={back.run} />}
    {children ?? <div className={css.panelTitle}>
      {context && <span aria-hidden="true">{context}</span>}
      <h2 ref={headingRef} tabIndex={headingRef ? -1 : undefined} aria-label={context ? context + ' / ' + title : undefined}>{title}</h2>
    </div>}
    {onClose && <Button size="sm" className={css.panelIcon} icon={<IconCloseOutlineRegular aria-hidden="true" />}
      aria-label="关闭详情" title="关闭详情" onClick={onClose} />}
  </header>
}

export function MarketAccountPage({ title, children }: {
  title: string
  children: (accountId: string) => ReactNode
}) {
  const [accountId, setAccountId] = useState<string | null>()
  const [error, setError] = useState('')
  const [revision, retry] = useState(0)
  useEffect(() => {
    let active = true
    let request = 0
    const verify = () => {
      const current = ++request
      setAccountId(undefined)
      setError('')
      void callMarket<{ id: string } | null>('accountProfile').then((profile) => {
        if (!active || current !== request) return
        const id = typeof profile?.id === 'string' && profile.id ? profile.id : undefined
        setAccountId(id ?? null)
      }).catch((cause) => {
        if (!active || current !== request) return
        setError(marketError(cause))
      })
    }
    verify()
    window.addEventListener(marketSessionChanged, verify)
    return () => {
      active = false
      window.removeEventListener(marketSessionChanged, verify)
    }
  }, [revision])

  if (accountId) return children(accountId)
  return <div className={css.splitPage}>
    <main className={css.content}>
      <MarketPageHeader title={title} />
      {error ? <>
        <p role="alert" className={css.error}>{error}</p>
        <Button variant="outline" onClick={() => retry(value => value + 1)}>重试</Button>
      </> : <p role="status">{accountId === null ? '请先登录 Sprix 账户。' : '正在核对当前账户…'}</p>}
    </main>
  </div>
}

export function useMarketRightPanel(workspace: RightWorkspace | undefined, expanded: boolean) {
  const target = workspace?.canShow ? workspace.target : undefined
  const setOpen = workspace?.setOpen
  const shown = target !== undefined && expanded
  useEffect(() => {
    setOpen?.(shown)
    return () => setOpen?.(false)
  }, [setOpen, shown])
  return target
}

/** Keep the workspace, including live dialogs and previews, mounted when its placement changes. */
export function MarketRightPanel({ target, children }: { target: HTMLDivElement | undefined; children: ReactNode }) {
  const inline = useRef<HTMLDivElement>(null)
  const [seat] = useState(() => {
    const element = document.createElement('div')
    element.className = css.rightPanelSeat ?? ''
    return element
  })
  useLayoutEffect(() => {
    const destination = target ?? inline.current
    if (!destination || seat.parentElement === destination) return
    if (seat.isConnected && 'moveBefore' in destination && typeof destination.moveBefore === 'function') {
      destination.moveBefore(seat, null)
    } else {
      const focused = document.activeElement
      destination.append(seat)
      if (focused instanceof HTMLElement && seat.contains(focused) && document.activeElement !== focused) {
        focused.focus({ preventScroll: true })
      }
    }
  }, [seat, target])
  useLayoutEffect(() => () => { seat.remove() }, [seat])
  return <>
    <div className={css.rightPanelSeat} data-market-right-seat ref={inline} />
    {createPortal(children, seat)}
  </>
}

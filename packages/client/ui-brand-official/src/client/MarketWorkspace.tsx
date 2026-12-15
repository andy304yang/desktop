import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactNode, type Ref, type RefCallback, type RefObject } from 'react'
import { ContentState, RetryButton, Button, IconChevronLeftOutlineRegular, IconCloseOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import { createPortal } from 'react-dom'
import { callMarket, marketError, marketSessionChanged } from './MarketBridge.ts'
import css from './MarketPages.module.css'

export type RightWorkspace = NonNullable<PropsRuntime<'main'>['rightWorkspace']>

type FocusTarget = () => HTMLElement | null | undefined

/** Restore focus after a panel transition if the user has not moved it elsewhere. */
export function restoreMarketFocus(getTarget: FocusTarget) {
  const origin = document.activeElement
  requestAnimationFrame(() => {
    if (document.activeElement === origin || document.activeElement === document.body) getTarget()?.focus()
  })
}

/** Hand focus to the replacement when a result removes the focused control. */
export function useMarketFocusHandoff() {
  const pending = useRef<FocusTarget>()
  useLayoutEffect(() => {
    const target = pending.current
    pending.current = undefined
    if (document.activeElement === document.body) target?.()?.focus()
  })
  return useCallback((control: HTMLElement | null, getTarget: FocusTarget) => {
    if (control && document.activeElement === control) pending.current = getTarget
  }, [])
}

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
export function MarketPageHeader({ title, description, headingRef, children }: {
  title: string
  description?: string
  headingRef?: Ref<HTMLHeadingElement> | undefined
  children?: ReactNode
}) {
  const desktop = document.documentElement.hasAttribute('data-sprix-desktop')
  const actions = children && <div className={css.actions}>{children}</div>
  if (desktop) return <>
    <header className={css.workspaceToolbar} data-window-drag>
      <h1 ref={headingRef} tabIndex={headingRef ? -1 : undefined} className={css.toolbarTitle}>{title}</h1>
      {actions}
    </header>
    {description && <p className={css.muted}>{description}</p>}
  </>
  return <header className={css.pageHeading}>
    <div className={css.headingText}>
      <h1 ref={headingRef} tabIndex={headingRef ? -1 : undefined}>{title}</h1>
      {description && <p>{description}</p>}
    </div>
    {actions}
  </header>
}

/** A compact workspace action with an accessible name and a shared tooltip. */
export function MarketIconButton({ label, tooltip = label, buttonRef, ...props }: {
  label: string
  tooltip?: string
  buttonRef?: Ref<HTMLButtonElement>
} & Omit<ComponentPropsWithoutRef<typeof Button>, 'size' | 'children' | 'className' | 'aria-label' | 'title'>) {
  return <Tooltip label={tooltip} side="top" portal>
    <Button {...props} ref={buttonRef} size="sm" className={css.panelIcon} aria-label={label} />
  </Tooltip>
}

/** The same chrome row for docked and inline task, preview and Bot panels. */
export function MarketPanelHeader({ title, context, headingRef, back, onClose, children, trailing, className }: {
  title: string
  context?: string | undefined
  headingRef?: Ref<HTMLHeadingElement> | undefined
  className?: string | undefined
  back?: { label: string; run: () => void; showLabel?: boolean } | undefined
  onClose?: (() => void) | undefined
  children?: ReactNode
  trailing?: ReactNode
}) {
  return <header className={className ? `${css.panelHeader} ${className}` : css.panelHeader} aria-label="右侧工作区" data-window-drag>
    {back && <Button size="sm" className={back.showLabel ? undefined : css.panelIcon} icon={<IconChevronLeftOutlineRegular aria-hidden="true" />}
      aria-label={back.label} title={back.label} onClick={back.run}>{back.showLabel ? back.label : undefined}</Button>}
    {children ?? <div className={css.panelTitle}>
      {context && <span aria-hidden="true">{context}</span>}
      <h2 ref={headingRef} tabIndex={headingRef ? -1 : undefined} aria-label={context ? context + ' / ' + title : undefined}>{title}</h2>
    </div>}
    {trailing}
    {onClose && <Button size="sm" className={css.panelIcon} icon={<IconCloseOutlineRegular aria-hidden="true" />}
      aria-label="关闭详情" title="关闭详情" onClick={onClose} />}
  </header>
}

export function MarketAccountPage({ title, children }: {
  title: string
  children: (accountId: string, recoveryFocusRef: RefCallback<HTMLElement>) => ReactNode
}) {
  const [accountId, setAccountId] = useState<string | null>()
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(true)
  const [revision, retry] = useState(0)
  const retryButton = useRef<HTMLButtonElement>(null)
  const fallbackHeading = useRef<HTMLHeadingElement>(null)
  const recoveredContent = useRef<HTMLElement | null>(null)
  const recoveryFocusRef: RefCallback<HTMLElement> = useCallback((node) => { recoveredContent.current = node }, [])
  const handoffFocus = useMarketFocusHandoff()
  useEffect(() => {
    let active = true
    let request = 0
    const verify = () => {
      const current = ++request
      setAccountId(undefined)
      setChecking(true)
      void callMarket<{ id: string } | null>('accountProfile').then((profile) => {
        if (!active || current !== request) return
        const id = typeof profile?.id === 'string' && profile.id ? profile.id : undefined
        handoffFocus(retryButton.current, () => recoveredContent.current ?? fallbackHeading.current)
        setError('')
        setAccountId(id ?? null)
      }).catch((cause: unknown) => {
        if (!active || current !== request) return
        setError(marketError(cause))
      }).finally(() => {
        if (active && current === request) setChecking(false)
      })
    }
    verify()
    window.addEventListener(marketSessionChanged, verify)
    return () => {
      active = false
      window.removeEventListener(marketSessionChanged, verify)
    }
  }, [revision, handoffFocus])

  if (accountId) return children(accountId, recoveryFocusRef)
  return <div className={css.splitPage}>
    <main className={css.content}>
      <MarketPageHeader title={title} headingRef={fallbackHeading} />
      <ContentState kind={checking ? 'loading' : error ? 'error' : 'empty'}
        label={checking ? '正在核对当前账户…' : error || '请先登录 闪电AI 账户。'}
        action={error && <RetryButton ref={retryButton} loading={checking} onClick={() => {
          setChecking(true)
          retry(value => value + 1)
        }}>重试</RetryButton>} />
    </main>
  </div>
}

export function useMarketRightPanel(workspace: RightWorkspace | undefined, expanded: boolean) {
  const target = workspace?.canShow ? workspace.target : undefined
  const setOpen = workspace?.setOpen
  const shown = target !== undefined && expanded
  // Commit the shell's visibility before a frame callback can hand focus to the panel.
  useLayoutEffect(() => {
    setOpen?.(shown)
    return () => setOpen?.(false)
  }, [setOpen, shown])
  return target
}

/** Keep the workspace, including live dialogs and previews, mounted when its placement changes. */
export function MarketRightPanel({ target, obscuredList, children }: {
  target: HTMLDivElement | undefined
  obscuredList?: RefObject<HTMLElement> | undefined
  children: ReactNode
}) {
  const inline = useRef<HTMLDivElement>(null)
  const [seat] = useState(() => {
    const element = document.createElement('div')
    element.className = css.rightPanelSeat ?? ''
    return element
  })
  // The commit can remove a focused header control or hide the list before the seat moves.
  const focused = document.activeElement
  const focusInDetail = focused instanceof HTMLElement && seat.contains(focused)
  const focusInObscuredList = focused !== null && obscuredList?.current?.contains(focused)
  useLayoutEffect(() => {
    const destination = target ?? inline.current
    if (!destination || seat.parentElement === destination) return
    if (seat.isConnected && 'moveBefore' in destination && typeof destination.moveBefore === 'function') {
      destination.moveBefore(seat, null)
    } else {
      destination.append(seat)
    }
    if (!focusInDetail && !focusInObscuredList) return
    if (document.activeElement !== document.body && document.activeElement !== focused) return
    if (focusInDetail && seat.contains(focused)) {
      if (document.activeElement !== focused) focused.focus({ preventScroll: true })
      if (document.activeElement === focused) return
    }
    restoreMarketFocus(() => focusInDetail && seat.contains(focused) && !focused.closest('[hidden], [inert]')
      ? focused
      : seat.querySelector<HTMLElement>('[data-workbench-detail]:not([hidden])'))
  }, [seat, target, focused, focusInDetail, focusInObscuredList])
  useLayoutEffect(() => () => { seat.remove() }, [seat])
  return <>
    <div className={css.rightPanelSeat} data-market-right-seat ref={inline} />
    {createPortal(children, seat)}
  </>
}

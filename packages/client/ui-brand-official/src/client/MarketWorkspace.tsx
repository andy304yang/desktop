import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { useEffect, useState, type ReactNode } from 'react'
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
      <header className={css.pageHeading}><h1>{title}</h1></header>
      {error ? <>
        <p role="alert" className={css.error}>{error}</p>
        <button type="button" className={css.button} onClick={() => retry(value => value + 1)}>重试</button>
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

export function renderMarketRightPanel(panel: ReactNode, target: HTMLDivElement | undefined) {
  return target ? createPortal(panel, target) : panel
}

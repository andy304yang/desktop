import type { TaskFlowTranslate } from './locales.ts'
import { useEffect, useRef, useState } from 'react'
import { ContentState, RetryButton, Button } from '@deepseek-ai/dsh-client-ui-primitives'
import { callMarket, marketError } from './MarketBridge.ts'
import css from './MarketPages.module.css'

type Claim = { label: string; rationale?: string }
type Report = Partial<Record<typeof sections[number][0], Claim[]>>
const sections = [
  ['agentCapabilities', '能力概览'],
  ['taskTypes', '擅长任务'],
  ['domains', '工作领域'],
  ['skillsWorkflows', '技能与工作流程'],
  ['toolCapabilities', '工具能力'],
  ['demonstratedWork', '执行经验'],
] as const

export function LinkedBotProfile({ t, accountId, agentId, evaluationId }: {
  t: TaskFlowTranslate
  accountId: string
  agentId: string
  evaluationId: string
}) {
  const [open, setOpen] = useState(false)
  const [report, setReport] = useState<Report>()
  const [error, setError] = useState('')
  const request = useRef(0)
  useEffect(() => () => { request.current++ }, [])

  function loadReport() {
    const revision = ++request.current
    setReport(undefined)
    setError('')
    void callMarket<Report>('linkedAgentProfile', { accountId, agentId, evaluationId }).then((value) => {
      if (request.current !== revision) return
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('画像返回异常，请重新读取。')
      }
      setReport(value)
    }).catch((cause) => {
      if (request.current === revision) setError(marketError(cause))
    })
  }

  const groups = sections.flatMap(([key, title]) => {
    const claims = report?.[key]
    const values = Array.isArray(claims) ? claims.filter(claim => typeof claim?.label === 'string' && claim.label.trim()) : []
    return values.length ? [{ title, values }] : []
  })
  return <div className={css.botProfile}>
    <Button size="sm" variant="outline" aria-expanded={open} onClick={() => {
      setOpen(!open)
      if (open) request.current++
      else loadReport()
    }}>{open ? '收起画像' : '查看完整画像'}</Button>
    {open && (error ? <ContentState kind="error" label={error} action={<RetryButton onClick={loadReport}>重新读取画像</RetryButton>} />
      : !report ? <ContentState kind="loading" label={t('agent.loadingProfile')} />
        : !groups.length ? <ContentState kind="empty" label={t('agent.emptyProfile')} />
          : groups.map(({ title, values }) => <section key={title}>
            <h3>{title}</h3>
            <ul>{values.map((claim, index) => <li key={index}>
              <strong>{claim.label}</strong>{typeof claim.rationale === 'string' && claim.rationale.trim() && <p>{claim.rationale}</p>}
            </li>)}</ul>
          </section>))}
  </div>
}

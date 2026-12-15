import type { TaskFlowTranslate } from './locales.ts'
import { useEffect, useRef, useState } from 'react'
import { ContentState, InlineFeedback, Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { AgentSuggestion, LocalAgentSource } from './LocalAgentProfiles.ts'
import { externalBotHosts } from './external-bot-hosts.ts'
import css from './MarketPages.module.css'

type Host = typeof externalBotHosts[number]
type Analysis = { skillCount: number; candidates: AgentSuggestion[] }
type SkillAnalysisBridge = {
  analyze(accountId: string, source: Host['id']): Promise<Analysis>
  cancelAnalysis(accountId: string): Promise<void>
}

function skillAnalysis() {
  return (window as Window & { sprixSkills?: SkillAnalysisBridge }).sprixSkills
}

export function AgentImportDialog({ t, accountId, close, onCreate }: {
  t: TaskFlowTranslate
  accountId: string
  close: () => void
  onCreate: (source: LocalAgentSource, candidates: AgentSuggestion[]) => void
}) {
  const [host, setHost] = useState<Host>()
  const [analysis, setAnalysis] = useState<Analysis>()
  const [error, setError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [pending, setPending] = useState(false)
  const revision = useRef(0)

  useEffect(() => () => {
    revision.current++
    void skillAnalysis()?.cancelAnalysis(accountId).catch(() => {})
  }, [accountId])

  async function analyze(next: Host) {
    const request = ++revision.current
    setHost(next)
    setAnalysis(undefined)
    setError('')
    setSaveError('')
    setPending(true)
    try {
      const api = skillAnalysis()
      if (!api) throw new Error('本机分析服务未启动。')
      const result = await api.analyze(accountId, next.id)
      if (request === revision.current) setAnalysis(result)
    } catch (cause) {
      if (request === revision.current) setError(cause instanceof Error
        ? cause.message.replace(/^Error invoking remote method 'sprix:analyze-external-agent': (?:Error: )?/, '')
        : '分析没完成，请重试。')
    } finally {
      if (request === revision.current) setPending(false)
    }
  }

  const candidates = analysis?.candidates ?? []
  function create() {
    if (!host || !candidates.length) return
    try {
      onCreate(host.id, candidates)
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : '本机 Agent 创建失败，请重试。')
    }
  }

  return <Modal open title="从本机拆分 Agent" closeLabel="关闭" onClose={close}
    className={`${css.connectModal} ${css.agentAnalysisModal}`}
    contentClassName={css.agentAnalysisContent ?? ''}
    footer={candidates.length > 0 ? <>
      {saveError && <InlineFeedback kind="error">{saveError}</InlineFeedback>}
      <Button onClick={close}>取消</Button>
      <Button variant="primary" onClick={create}>
        创建本机 Agent（{candidates.length}）
      </Button>
    </> : undefined}>
    <p>选择 Codex 或 WorkBuddy 后，闪电 AI 会扫描对应的本机技能目录，并通过已登录的 Codex 模型按职责整理建议。模型只收到技能名称。</p>
    <fieldset aria-label="本机来源" className={css.connectHosts}>
      {externalBotHosts.map(option => <label key={option.id} className={css.connectHost}>
        <input type="radio" name="agent-analysis-host" checked={option === host} onChange={() => void analyze(option)} />
        <img src={option.icon} alt="" width={22} height={22}/>{option.name}
      </label>)}
    </fieldset>
    {pending && host && <ContentState kind="loading" label={t('skills.scanHost', { host: host.name })} />}
    {error && <div>
      <p className={css.error} role="alert">{error}</p>
      {host && <Button size="sm" variant="outline" onClick={() => void analyze(host)}>重试分析</Button>}
    </div>}
    {analysis && <>
      <p role="status">识别到 {analysis.skillCount} 项技能，得到 {analysis.candidates.length} 个 Agent 建议。</p>
      {analysis.candidates.length ? <ul className={css.fileList}>
        {analysis.candidates.map(candidate => <li key={candidate.skills.join(',')} className={css.agentImportCandidate}>
          <strong>{candidate.name}</strong><span>{candidate.duties}</span>
          <small className={css.muted}>技能依据：{candidate.skills.join('、')}</small>
        </li>)}
      </ul> : <p>本机技能资料不足以形成 Agent 建议。</p>}
    </>}
  </Modal>
}

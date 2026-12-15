import { useState } from 'react'
import { InlineFeedback, Button, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import { readMarketWorkspace, writeMarketWorkspace } from './MarketWorkspace.tsx'
import type { TaskFlowTranslate } from './locales.ts'
import { createPersonalAgent, type LocalAgentProfile } from './LocalAgentProfiles.ts'
import css from './MarketPages.module.css'

export function AgentCreationDraft({ accountId, close, onSave, t, onCreated }: {
  t: TaskFlowTranslate
  onCreated: (profiles: LocalAgentProfile[], id: string) => void
  accountId: string
  close: () => void
  onSave: () => void
}) {
  const [draft, setDraft] = useState(() => {
    const saved = readMarketWorkspace('agent-creation-draft', accountId)
    return {
      name: typeof saved.name === 'string' ? saved.name : '',
      duties: typeof saved.duties === 'string' ? saved.duties : '',
      instructions: typeof saved.instructions === 'string' ? saved.instructions : '',
    }
  })
  const [error, setError] = useState('')

  return <Modal open title="创建新 Agent" description={t('agent.createHint')}
    closeLabel="关闭创建" onClose={close} className={css.connectModal ?? ''}>
    <form className={css.agentDraftForm} onSubmit={(event) => {
      event.preventDefault()
      const next = { name: draft.name.trim(), duties: draft.duties.trim(), instructions: draft.instructions.trim() }
      if (!next.name || !next.duties || !next.instructions) {
        setError('请填写名称、主要负责工作和一条具体的工作要求。')
        return
      }
      if ((event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'create') {
        const result = createPersonalAgent(accountId, next)
        if (typeof result === 'string') { setError(t(result)); return }
        writeMarketWorkspace('agent-creation-draft', accountId, {})
        onCreated(result.profiles, result.profile.id)
        return
      }
      if (!writeMarketWorkspace('agent-creation-draft', accountId, next)) {
        setError('本机保存失败，资料仍在表单里，可以重试。')
        return
      }
      onSave()
      close()
    }}>
      <label>Agent 名称<Input type="text" maxLength={160} required value={draft.name} placeholder="例如：销售分析"
        onChange={event => setDraft({ ...draft, name: event.target.value })}/></label>
      <label>主要负责工作<textarea maxLength={2000} required rows={2} value={draft.duties} placeholder="例如：汇总销售数据，找出需要跟进的产品。"
        onChange={event => setDraft({ ...draft, duties: event.target.value })}/></label>
      <label>具体工作要求<textarea maxLength={4000} required rows={3} value={draft.instructions}
        placeholder="例如：按月份和产品汇总，标出环比下降超过 10% 的产品。"
        onChange={event => setDraft({ ...draft, instructions: event.target.value })}/></label>
      {error && <InlineFeedback kind="error">{error}</InlineFeedback>}
      <div className={css.actions}>
        <Button variant="outline" onClick={close}>取消</Button>
        <Button variant="outline" type="submit">保存本机草稿</Button>
        <Button variant="primary" type="submit" value="create">{t('agent.createLocal')}</Button>
      </div>
    </form>
  </Modal>
}

import { useState } from 'react'
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import { readMarketWorkspace, writeMarketWorkspace } from './MarketWorkspace.tsx'
import css from './MarketPages.module.css'

export function AgentCreationDraft({ accountId, close, onSave }: { accountId: string; close: () => void; onSave: () => void }) {
  const [draft, setDraft] = useState(() => {
    const saved = readMarketWorkspace('agent-creation-draft', accountId)
    return {
      name: typeof saved.name === 'string' ? saved.name : '',
      duties: typeof saved.duties === 'string' ? saved.duties : '',
      instructions: typeof saved.instructions === 'string' ? saved.instructions : '',
    }
  })
  const [error, setError] = useState('')

  return <Modal open title="创建新 Agent" description="先保存创建资料。正式创建将在平台身份接口接入后开放。"
    closeLabel="关闭创建" onClose={close} className={css.connectModal ?? ''}>
    <form className={css.agentDraftForm} onSubmit={(event) => {
      event.preventDefault()
      const next = { name: draft.name.trim(), duties: draft.duties.trim(), instructions: draft.instructions.trim() }
      if (!next.name || !next.duties || !next.instructions) {
        setError('请填写名称、主要负责工作和一条具体的工作要求。')
        return
      }
      if (!writeMarketWorkspace('agent-creation-draft', accountId, next)) {
        setError('本机保存失败，资料仍在表单里，可以重试。')
        return
      }
      onSave()
      close()
    }}>
      <label>Agent 名称<input type="text" required value={draft.name} placeholder="例如：销售分析"
        onChange={event => setDraft({ ...draft, name: event.target.value })}/></label>
      <label>主要负责工作<textarea required rows={2} value={draft.duties} placeholder="例如：汇总销售数据，找出需要跟进的产品。"
        onChange={event => setDraft({ ...draft, duties: event.target.value })}/></label>
      <label>具体工作要求<textarea required rows={3} value={draft.instructions}
        placeholder="例如：按月份和产品汇总，标出环比下降超过 10% 的产品。"
        onChange={event => setDraft({ ...draft, instructions: event.target.value })}/></label>
      {error && <p className={css.error} role="alert">{error}</p>}
      <div className={css.actions}>
        <button className={css.button} type="button" onClick={close}>取消</button>
        <button className={css.button} data-primary type="submit">保存本机草稿</button>
      </div>
    </form>
  </Modal>
}

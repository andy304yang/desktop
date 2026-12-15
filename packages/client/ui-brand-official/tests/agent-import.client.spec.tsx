// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { AgentImportDialog } from '../src/client/AgentImportDialog.tsx'
import { MyBotsPage } from '../src/client/MyBotsPage.tsx'
import { marketSessionChanged } from '../src/client/MarketBridge.ts'
import { taskFlowZh } from './task-flow-locale.client.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})

it('starts a local scan and shows the model suggestions after selecting Codex', async () => {
  const analyze = vi.fn(async () => ({
    skillCount: 2,
    candidates: [
      { name: '质量回归', duties: '编写和维护回归场景', skills: ['regression'] },
      { name: '发布记录', duties: '整理版本变更和发布说明', skills: ['release-notes'] },
    ],
  }))
  vi.stubGlobal('sprixSkills', { analyze, cancelAnalysis: vi.fn().mockResolvedValue(undefined) })
  render(<AgentImportDialog t={taskFlowZh} accountId="account" close={() => {}} onCreate={vi.fn()}/>)
  expect(analyze).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('radio', { name: 'Codex' }))
  expect(await screen.findByText('质量回归')).toBeTruthy()
  expect(screen.getByText('发布记录')).toBeTruthy()
  expect(screen.getByText('技能依据：regression')).toBeTruthy()
  expect(analyze).toHaveBeenCalledWith('account', 'codex')
  expect(screen.queryByLabelText(/ZIP/)).toBeNull()
})

it('ignores an older model reply after selecting a different host', async () => {
  type Response = { skillCount: number; candidates: Array<{ name: string; duties: string; skills: string[] }> }
  let finishCodex!: (value: Response) => void
  const codex = new Promise<Response>((resolve) => { finishCodex = resolve })
  const cancelAnalysis = vi.fn().mockResolvedValue(undefined)
  const analyze = vi.fn(async (_account: string, source: string) => source === 'codex' ? codex : {
    skillCount: 1, candidates: [{ name: '团队跟进', duties: '整理进度', skills: ['follow-up'] }],
  })
  vi.stubGlobal('sprixSkills', { analyze, cancelAnalysis })
  const panel = render(<AgentImportDialog t={taskFlowZh} accountId="account" close={() => {}} onCreate={vi.fn()}/>)
  fireEvent.click(screen.getByRole('radio', { name: 'Codex' }))
  fireEvent.click(screen.getByRole('radio', { name: 'WorkBuddy' }))
  expect(await screen.findByText('团队跟进')).toBeTruthy()
  await act(async () => finishCodex({ skillCount: 1, candidates: [{ name: '过期方案', duties: '示例', skills: ['old'] }] }))
  expect(screen.queryByText('过期方案')).toBeNull()
  panel.unmount()
  expect(cancelAnalysis).toHaveBeenCalledWith('account')
})

it('creates profiles in one click, keeps them across remounts, and avoids duplicate or cross-account cards', async () => {
  let accountId = 'test-account'
  vi.stubGlobal('sprixTestMarket', {
    call: async (action: string) => action === 'accountProfile' ? { id: accountId } : [],
  })
  vi.stubGlobal('sprixSkills', {
    analyze: vi.fn().mockResolvedValue({
      skillCount: 3,
      candidates: [
        { name: '质量回归', duties: '维护回归场景', skills: ['regression', 'qa'] },
        { name: '发布记录', duties: '整理发布说明', skills: ['release-notes'] },
      ],
    }),
    cancelAnalysis: vi.fn().mockResolvedValue(undefined),
  })
  async function createBatch() {
    fireEvent.click(await screen.findByRole('button', { name: '创建 Agent' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '从本机拆分 Agent' }))
    const dialog = within(screen.getByRole('dialog'))
    fireEvent.click(dialog.getByRole('radio', { name: 'Codex' }))
    fireEvent.click(await dialog.findByRole('button', { name: '创建本机 Agent（2）' }))
  }
  const first = render(<MyBotsPage t={taskFlowZh} />)
  await createBatch()
  expect(screen.getByText('已创建 2 个本机 Agent。')).toBeTruthy()
  expect(screen.getByText('3 个')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '查看技能' }))
  expect(screen.getByRole('heading', { name: '质量回归 / 技能' })).toBeTruthy()
  expect(screen.getByRole('button', { name: '查看技能 regression' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: '查看技能 release-notes' })).toBeNull()
  first.unmount()

  render(<MyBotsPage t={taskFlowZh} />)
  expect(await screen.findByRole('button', { name: /质量回归/ })).toBeTruthy()
  await createBatch()
  expect(screen.getByText('这些本机 Agent 已存在。')).toBeTruthy()
  expect(screen.getByText('3 个')).toBeTruthy()
  accountId = 'other-account'
  await act(async () => window.dispatchEvent(new Event(marketSessionChanged)))
  expect(await screen.findByText('1 个')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /质量回归/ })).toBeNull()
})

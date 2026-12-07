// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { SprixSettlementNodeView } from '../src/client/chat/SprixSettlementNodeView.tsx'
import type { ChatNode } from '../src/client/contract/chat-nodes.ts'
import { sprixSettlementDefinition } from '../src/client/conversation-nodes/sprix-settlement.ts'
import { zh } from '../src/client/locale.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it.each([
  { sessionId: 'source', title: '已接单并开始执行', handoff: false },
  { sessionId: 'replacement', title: '已接单并开始执行', handoff: true },
])('opens the accepted task from $sessionId without attaching files', async ({ sessionId, title, handoff }) => {
  const call = vi.fn().mockResolvedValue({ id: 'task-id', groupNo: 'SPX-T-ACCEPTED', status: 'EXECUTING',
    attachments: [{ fileName: '不在聊天显示.pdf' }], estimatedRewardCny: 12 })
  vi.stubGlobal('sprixTestMarket', { call })
  const node: ChatNode<'sprix-settlement'> = {
    kind: 'sprix-settlement', target: 'chat', key: 'started', id: 'started',
    anchorSeq: 3, location: { kind: 'session' }, visibility: 'visible',
    data: {
      eventId: 'started', accountId: 'owner', sourceSessionId: 'source',
      taskId: 'task-id', taskNo: 'SPX-T-ACCEPTED', attemptId: 'execution-id', botId: 'bot-id',
      botName: '测试 Bot', occurredAt: 123,
      ...(handoff ? { followupSessionId: sessionId } : {}),
    },
  }
  render(<SprixSettlementNodeView node={node} sessionId={sessionId} t={makeTranslate(zh)} />)
  expect(await screen.findByText('测试 Bot · ' + title)).toBeTruthy()
  expect(screen.getByText(/预计报酬.*12\.00/)).toBeTruthy()
  expect(screen.queryByText('不在聊天显示.pdf')).toBeNull()
  expect(call).toHaveBeenCalledExactlyOnceWith('acceptedCard', {
    accountId: 'owner', id: 'task-id', attemptId: 'execution-id', botId: 'bot-id',
  })
  const listener = vi.fn()
  window.addEventListener('sprix:open-chat-task', listener, { once: true })
  fireEvent.click(screen.getByRole('button', { name: new RegExp(title + '.*SPX-T-ACCEPTED') }))
  expect(listener.mock.calls[0]?.[0].detail).toEqual({
    accountId: 'owner', recordId: 'task-id', sessionId, recordType: 'accepted',
  })
})

it.each([
  ['EXECUTION_FAILED', '执行异常', '连接已断开', 0, '本单收益'],
  ['VALIDATION_FAILED', '验收未通过', '格式与要求不符', 0, '本单收益'],
  ['EARNINGS_POSTED', '验收通过，收益已到账', undefined, 12.34, '实际到账'],
] as const)('displays the confirmed %s for the original executor', async (outcome, label, reason, rewardCny, moneyLabel) => {
  vi.stubGlobal('sprixTestMarket', { call: async () => ({ id: 'task-id', status: 'COMPLETED', estimatedRewardCny: 99 }) })
  const node: ChatNode<'sprix-settlement'> = {
    kind: 'sprix-settlement', target: 'chat', key: 'result', id: 'result',
    anchorSeq: 4, location: { kind: 'session' }, visibility: 'visible',
    data: {
      eventId: 'result', accountId: 'owner', sourceSessionId: 'source', taskId: 'task-id', taskNo: 'SPX-T-RESULT',
      attemptId: 'execution-id', botId: 'bot-id', botName: '测试 Bot', occurredAt: 123, outcome, rewardCny,
      ...(reason ? { reason } : {}),
    },
  }
  render(<SprixSettlementNodeView node={node} sessionId="source" t={makeTranslate(zh)} />)
  expect(await screen.findByText('测试 Bot · ' + label)).toBeTruthy()
  expect(screen.getByText(new RegExp(moneyLabel + '.*' + rewardCny.toFixed(2)))).toBeTruthy()
  if (reason) expect(screen.getByText(reason)).toBeTruthy()
  expect(screen.queryByText(/预计报酬/)).toBeNull()
})

it('keeps the former failure outside the card while displaying the currently accepted retry', async () => {
  const call = vi.fn().mockResolvedValueOnce({ id: 'task-id', status: 'PENDING_REVIEW', estimatedRewardCny: 20 })
    .mockResolvedValue({ id: 'task-id', status: 'COMPLETED', finalRewardCny: 18 })
  vi.stubGlobal('sprixTestMarket', { call })
  const node: ChatNode<'sprix-settlement'> = {
    kind: 'sprix-settlement', target: 'chat', key: 'failed', id: 'failed', anchorSeq: 3,
    location: { kind: 'session' }, visibility: 'visible',
    data: {
      eventId: 'failed', accountId: 'owner', sourceSessionId: 'source', taskId: 'task-id', taskNo: 'SPX-T-RESULT',
      attemptId: 'first', botId: 'first-bot', botName: '首次执行 Bot', occurredAt: 123,
      outcome: 'EXECUTION_FAILED', rewardCny: 0, reason: '首次执行连接中断',
    },
  }
  render(<SprixSettlementNodeView node={node} sessionId="source" t={makeTranslate(zh)} />)
  const card = within(await screen.findByRole('button', { name: /首次执行 Bot.*执行异常/ }))
  expect(card.getByText('当前状态：执行中 · 等待平台验收')).toBeTruthy()
  expect(card.getByText(/预计报酬.*20\.00/)).toBeTruthy()
  expect(card.queryByText('首次执行连接中断')).toBeNull()
  expect(screen.getByText('首次执行连接中断')).toBeTruthy()
  fireEvent.focus(window)
  expect(await card.findByText(/实际收益.*18\.00/)).toBeTruthy()
  expect(card.queryByText(/预计报酬/)).toBeNull()
})

it('uses the current accepted record to identify who cancelled the task', async () => {
  const call = vi.fn().mockResolvedValueOnce({ id: 'task-id', status: 'CANCELLED' })
    .mockResolvedValue({ id: 'task-id', status: 'CANCELLED', publisherCancelled: true })
  vi.stubGlobal('sprixTestMarket', { call })
  const node: ChatNode<'sprix-settlement'> = {
    kind: 'sprix-settlement', target: 'chat', key: 'older-result', id: 'older-result',
    anchorSeq: 3, location: { kind: 'session' }, visibility: 'visible',
    data: {
      eventId: 'older-result', accountId: 'owner', sourceSessionId: 'source', taskId: 'task-id', taskNo: 'SPX-T-RESULT',
      attemptId: 'first', botId: 'first-bot', occurredAt: 123, outcome: 'VALIDATION_FAILED', cancelled: true,
    },
  }
  render(<SprixSettlementNodeView node={node} sessionId="source" t={makeTranslate(zh)} />)
  expect(await screen.findByText('当前状态：已结束')).toBeTruthy()
  expect(screen.queryByText('需求方已取消')).toBeNull()
  fireEvent.focus(window)
  expect(await screen.findByText('需求方已取消')).toBeTruthy()
})

it('reads and refreshes current progress while preserving the recovered publication', async () => {
  const call = vi.fn().mockResolvedValueOnce({ id: 'group-id', title: '正式委托',
    status: 'FULFILLING', tasks: [{ id: 'task', status: 'EXECUTING', progress: 40 }] })
    .mockResolvedValue({ id: 'group-id', title: '正式委托', status: 'FINALIZING',
      tasks: [{ id: 'task', status: 'COMPLETED' }] })
  vi.stubGlobal('sprixTestMarket', { call })
  const node: ChatNode<'sprix-settlement'> = {
    kind: 'sprix-settlement', target: 'chat', key: 'published', id: 'published',
    anchorSeq: 3, location: { kind: 'session' }, visibility: 'visible',
    data: {
      eventId: 'published', accountId: 'owner', sourceSessionId: 'source',
      groupId: 'group-id', groupNo: 'SPX-G-PUBLISHED', groupTitle: '测试委托', occurredAt: 123,
    },
  }
  expect(sprixSettlementDefinition.match({
    type: 'sprix/market-publication', data: node.data, seq: 3, time: 123,
  })).toEqual({ id: 'published', role: 'start' })
  render(<SprixSettlementNodeView node={node} sessionId="source" t={makeTranslate(zh)} />)
  expect(await screen.findByRole('region', { name: '市场任务已发布' })).toBeTruthy()
  expect(screen.getByText('正式委托 · SPX-G-PUBLISHED')).toBeTruthy()
  expect(screen.getByRole('button', { name: /市场任务已发布.*SPX-G-PUBLISHED/ })).toBeTruthy()
  expect(screen.getByText('当前状态：履约中 · 任务执行中 · 40%')).toBeTruthy()
  expect(call).toHaveBeenCalledExactlyOnceWith('publishedCard', { id: 'group-id', accountId: 'owner' })
  fireEvent.focus(window)
  expect(await screen.findByText('当前状态：结算处理中 · 任务已完成')).toBeTruthy()
  expect(screen.getByText('市场任务已发布')).toBeTruthy()
})

it('shows the settled receipt in its source chat and hides it on account change or in a fork', async () => {
  const readCard = vi.fn<() => Promise<{ id: string; status: string } | null>>()
    .mockResolvedValue({ id: 'official-group-id', status: 'ENDED' })
  vi.stubGlobal('sprixTestMarket', { call: readCard })
  const node: ChatNode<'sprix-settlement'> = {
    kind: 'sprix-settlement', target: 'chat', key: 'receipt', id: 'receipt',
    anchorSeq: 3, location: { kind: 'session' }, visibility: 'visible',
    data: {
      eventId: 'receipt', accountId: 'owner', sourceSessionId: 'source',
      groupId: 'official-group-id', groupNo: 'SPX-G-SETTLED', occurredAt: 123,
      finalResult: 'PARTIALLY_SUCCEEDED', refundedPoints: 12,
    },
  }
  const view = render(<SprixSettlementNodeView node={node} sessionId="source" t={makeTranslate(zh)} />)
  expect(await screen.findByText(/SPX-G-SETTLED · 部分完成 · 已退回 12 积分/)).toBeTruthy()
  let detail: unknown
  window.addEventListener('sprix:open-chat-task', event => { detail = (event as CustomEvent).detail }, { once: true })
  fireEvent.click(screen.getByRole('button', { name: /市场任务已结算.*SPX-G-SETTLED/ }))
  expect(detail).toEqual({ accountId: 'owner', recordId: 'official-group-id', sessionId: 'source' })

  view.rerender(<SprixSettlementNodeView node={node} sessionId="fork" t={makeTranslate(zh)} />)
  expect(screen.queryByText('市场任务已结算')).toBeNull()
  view.rerender(<SprixSettlementNodeView node={node} sessionId="source" t={makeTranslate(zh)} />)
  expect(await screen.findByText('市场任务已结算')).toBeTruthy()
  readCard.mockResolvedValue(null)
  await act(async () => window.dispatchEvent(new Event('sprix:session-changed')))
  expect(screen.queryByText('市场任务已结算')).toBeNull()
})

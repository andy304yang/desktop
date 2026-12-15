// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Workbench } from '../src/client/Workbench.tsx'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-ui-renderer/src/client/bind.ts'
import { createOrderGuideStore } from '../src/client/FirstOrder.tsx'
import { DesktopLogin } from '../src/client/DesktopMarket.tsx'
import { TaskRecordsPage } from '../src/client/TaskRecordsPage.tsx'
import { marketSessionChanged } from '../src/client/MarketBridge.ts'
import { taskFlowZh as t } from './task-flow-locale.client.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

const id = '12345678-1234-1234-1234-123456789abc'
const file = { id, fileName: '封面.png', downloadUrl: '/api/tasks/accepted/' + id + '/artifacts/' + id }
const order = { id, title: '设计封面', status: 'COMPLETED', description: '需要横版和竖版',
  attempts: [{ acceptedAt: '2026-12-13T00:00:00Z' }], artifacts: [file], postedRewardCny: 24 }

function setup(overrides: Record<string, unknown> = {}) {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:file')
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  const data: Record<string, unknown> = {
    accountProfile: { id: 'owner' }, linkedAgents: [], accepted: [order], acceptedDetail: order, published: [],
    taskFilePreview: { mediaType: 'image/png', dataBase64: '' }, ...overrides,
  }
  const call = vi.fn(async (action: string, _params?: unknown) => data[action])
  vi.stubGlobal('sprixTestMarket', { call })
  const navigate = vi.fn()
  const guide = { open: false, show: vi.fn(), close: vi.fn() }
  const view = render(<Workbench t={t} navigate={navigate} guide={guide} />)
  return { data, call, view, navigate, guide, revoke }
}

it('keeps the preview mounted on refresh and releases it on deliberate collapse', async () => {
  const { call, revoke } = setup()
  const cover = await screen.findByLabelText('预览 ' + file.fileName)
  await act(async () => { window.dispatchEvent(new Event('focus')) })
  expect(call.mock.calls.filter(([action]) => action === 'accepted')).toHaveLength(2)
  expect(cover.isConnected).toBe(true)
  expect(call.mock.calls.filter(([action]) => action === 'taskFilePreview')).toHaveLength(1)
  const toggle = screen.getByRole('button', { name: /设计封面/ })
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(cover.isConnected).toBe(false)
  expect(revoke).toHaveBeenCalledWith('blob:file')
})

it('opens accepted orders from the workbench even when the records default is published', async () => {
  const { view, navigate } = setup()
  fireEvent.click(await screen.findByText('全部记录'))
  expect(navigate).toHaveBeenCalledWith('sprix-records')
  view.rerender(<TaskRecordsPage t={t} />)
  expect((await screen.findByText('接单记录')).closest('button')?.getAttribute('aria-pressed')).toBe('true')
  await screen.findByText(order.title)
  expect(screen.queryByText(order.description)).toBeNull()
})

it('never requests unreviewed artifacts or shows their posted amount', async () => {
  const pending = { ...order, status: 'PENDING_REVIEW' }
  const { call } = setup({ accepted: [pending], acceptedDetail: pending })
  await screen.findAllByText('待验收')
  expect(screen.queryByText(file.fileName)).toBeNull()
  expect(screen.queryByText('实际收益')).toBeNull()
  expect(call.mock.calls.some(([key]) => key === 'taskFilePreview')).toBe(false)
})

it('does not expose a completed delivery through a stale pre-review detail', async () => {
  const { call } = setup({ acceptedDetail: { ...order, status: 'PENDING_REVIEW' } })
  await screen.findByText('暂时无法读取订单')
  expect(screen.queryByText('待验收')).toBeNull()
  expect(screen.queryByText(file.fileName)).toBeNull()
  expect(call.mock.calls.some(([key]) => key === 'taskFilePreview')).toBe(false)
})

it('rejects a detail from a different task, retries and drops the old account on a session change', async () => {
  const { data } = setup({ acceptedDetail: { ...order, id: 'wrong' } })
  await screen.findByText('暂时无法读取订单')
  expect(screen.queryByText(order.description)).toBeNull()
  data.acceptedDetail = order
  fireEvent.click(screen.getByText('重试'))
  await screen.findByLabelText('预览 ' + file.fileName)
  data.accountProfile = { id: 'other' }
  data.accepted = []
  act(() => { window.dispatchEvent(new Event(marketSessionChanged)) })
  await screen.findByText('还没有接单记录')
  expect(screen.queryByText(order.title)).toBeNull()
})

it('does not restore a revoked preview on retry or obstruct Escape', async () => {
  const { data } = setup()
  await screen.findByText(order.description)
  let resolve!: (result: unknown) => void
  data.accepted = new Promise((done) => { resolve = done })
  fireEvent.click(screen.getByLabelText('刷新任务记录'))
  fireEvent.click((await screen.findAllByLabelText('预览 ' + file.fileName))[0]!)
  expect(document.querySelector('dialog')).toBeTruthy()
  await act(async () => { resolve(null) })
  await screen.findByText('暂时无法读取订单')
  data.accepted = [order]
  fireEvent.click(screen.getByText('重试'))
  await screen.findByText(order.description)
  expect(document.querySelector('dialog')).toBeNull()
  fireEvent.keyDown(screen.getByRole('main'), { key: 'Escape' })
  await screen.findByText('全部记录')
})

it('shows the reserved welcome outside chat, acknowledges display and allows skipping', async () => {
  const chat = vi.fn()
  const call = vi.fn(async (action: string) => action === 'session' ? true : action === 'gettingStarted' ? 'reservation' : undefined)
  vi.stubGlobal('sprixTestMarket', { call })
  window.addEventListener('sprix:open-getting-started', chat)
  const dialog = HTMLDialogElement.prototype
  const show = Object.getOwnPropertyDescriptor(dialog, 'showModal')
  dialog.showModal = function () { this.open = true }
  try {
    const store = createOrderGuideStore().create()
    const useStore = bindSnapshotSelector(store)
    const canAutoShow = () => true
    function Login() {
      return <DesktopLogin t={t} guide={{ open: useStore(state => state.open), ...store.actions }} canAutoShow={canAutoShow} />
    }
    render(<Login />)
    await waitFor(() => { expect(call).toHaveBeenCalledWith('gettingStartedShown', { sessionId: 'reservation' }) })
    expect(chat).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('公众号头图'))
    fireEvent(screen.getByRole('dialog', { name: '公众号头图' }), new Event('cancel', { cancelable: true }))
    expect(screen.getByText('查看交付作品')).toBeTruthy()
    expect(document.querySelectorAll('dialog')).toHaveLength(1)
    fireEvent.click(screen.getByText('跳过'))
    expect(screen.queryByText('模拟接单')).toBeNull()
  } finally {
    if (show) Object.defineProperty(dialog, 'showModal', show)
    else Reflect.deleteProperty(dialog, 'showModal')
    window.removeEventListener('sprix:open-getting-started', chat)
  }
})

it('keeps other orders and actions available when the first detail is unavailable', async () => {
  const other = { ...order, id: id.replace(/c$/, 'd'), title: '整理调研文件', artifacts: [] }
  const { data, view, navigate, guide } = setup({ accepted: [order, other], acceptedDetail: null })
  const chat = vi.fn()
  view.rerender(<Workbench t={t} navigate={navigate} guide={guide} onOpenChat={chat} />)
  await screen.findByText('暂时无法读取订单')
  expect(screen.queryByText(file.fileName)).toBeNull()
  fireEvent.click(screen.getByLabelText('交给 Agent 一件新任务'))
  expect(chat).toHaveBeenCalledOnce()
  expect(screen.getByText('全部记录')).toBeTruthy()
  data.acceptedDetail = other
  fireEvent.click(screen.getByText(other.title))
  await screen.findByText('查看完整记录')
  data.acceptedDetail = null
  fireEvent.click(screen.getByRole('button', { name: /设计封面/ }))
  await screen.findByText('暂时无法读取订单')
  data.acceptedDetail = order
  fireEvent.click(screen.getByText('重试'))
  await screen.findByText(file.fileName)
})

it('does not present obsolete progress as current on a completed order or its detail', async () => {
  const stale = '交付已提交，等待平台验收。'
  setup({ acceptedDetail: { ...order, artifacts: [], progressMessage: stale, progress: 80 } })
  await screen.findByText('查看完整记录')
  expect(screen.queryByText(stale)).toBeNull()
  expect(screen.getByText(order.description)).toBeTruthy()
  expect(screen.queryByRole('progressbar')).toBeNull()
})

it('allows switching to another order before a hung first detail resolves', async () => {
  const other = { ...order, id: id.replace(/c$/, 'd'), title: '整理调研文件', artifacts: [] }
  let release!: (value: unknown) => void
  const pending = new Promise((resolve) => { release = resolve })
  const { data, call } = setup({ accepted: [order, other], acceptedDetail: pending })
  const link = await screen.findByText(other.title)
  act(() => { window.dispatchEvent(new Event('focus')) })
  expect(call.mock.calls.filter(([action]) => action === 'accepted')).toHaveLength(1)
  data.acceptedDetail = other
  fireEvent.click(link)
  await screen.findByText('查看完整记录')
  await act(async () => { release(order) })
  expect(screen.queryByText(file.fileName)).toBeNull()
  expect(screen.getByRole('button', { name: /整理调研文件/ }).getAttribute('aria-expanded')).toBe('true')
})

it.each(['status', 'attempt', 'payment'] as const)('drops a stale detail when the list changes its %s before detail returns', async (change) => {
  const original = { ...order, attempts: [{ ...order.attempts[0], id: 'one', attemptNumber: 1, status: 'COMPLETED' }] }
  const { data } = setup({ accepted: [original], acceptedDetail: original })
  await screen.findByText(file.fileName)
  const updated = {
    ...original, postedRewardCny: change === 'payment' ? 35 : 24,
    attempts: original.attempts.map(a => change === 'attempt' ? { ...a, id: 'two', attemptNumber: 2 }
      : change === 'status' ? { ...a, status: 'EXECUTING' } : a),
    artifacts: [],
  }
  data.accepted = [updated, { ...order, id: 'other', title: '第二单已更新', postedRewardCny: 10 }]
  let release!: (value: unknown) => void
  data.acceptedDetail = new Promise((resolve) => { release = resolve })
  fireEvent.click(screen.getByLabelText('刷新任务记录'))
  await screen.findByText('第二单已更新')
  expect(screen.queryByText(file.fileName)).toBeNull()
  expect(screen.queryByText(/24\.00/)).toBeNull()
  await act(async () => { release(updated) })
  await screen.findByText('查看完整记录')
  if (change === 'payment') expect(screen.getAllByText(/35\.00/)[0]).toBeTruthy()
})

it('keeps the requirements and focused action mounted as progress refreshes', async () => {
  const running = { ...order, status: 'EXECUTING', attempts: [{ ...order.attempts[0], progressMessage: '初始进度' }] }
  const updated = { ...running, attempts: [{ ...running.attempts[0], progressMessage: '最新进度' }] }
  const { data } = setup({ accepted: [running], acceptedDetail: running })
  const requirements = await screen.findByText(order.description)
  const more = screen.getByText('查看完整记录')
  more.focus()
  data.accepted = [updated]
  let release!: (value: unknown) => void
  data.acceptedDetail = new Promise((resolve) => { release = resolve })
  await act(async () => { window.dispatchEvent(new Event('focus')) })
  expect(requirements.isConnected).toBe(true)
  expect(document.activeElement).toBe(more)
  expect(screen.getByText('最新进度')).toBeTruthy()
  expect(screen.queryByText('初始进度')).toBeNull()
  await act(async () => { release(updated) })
  expect(document.activeElement).toBe(more)
})

it('rejects a previous attempt returned after a newer list and can retry with a newer detail', async () => {
  const attempt = (n: number, value: number) => ({
    ...order, postedRewardCny: value, attempts: [{ ...order.attempts[0], attemptNumber: n, id: String(n) }],
  })
  const { data, call } = setup({ accepted: [attempt(2, 18)], acceptedDetail: attempt(1, 61) })
  await screen.findByText('暂时无法读取订单')
  expect(screen.queryByText(/61\.00/)).toBeNull()
  expect(call.mock.calls.some(([key]) => key === 'taskFilePreview')).toBe(false)
  data.acceptedDetail = attempt(3, 35)
  fireEvent.click(screen.getByText('重试'))
  await screen.findAllByText(/35\.00/)
})

it.each(['pdf', 'csv', 'xlsx'])('opens a completed %s from the workbench and closes back to the same order', async (ext) => {
  const output = { ...file, fileName: '成品.' + ext }
  const taskFilePreview = ext === 'csv' ? { mediaType: 'text/csv', dataBase64: btoa('label,value') }
    : { images: [{ dataBase64: 'YQ==', page: 1 }] }
  const { call } = setup({ acceptedDetail: { ...order, artifacts: [output] }, taskFilePreview })
  const label = await screen.findByLabelText('预览 ' + output.fileName)
  fireEvent.click(label)
  const dialog = document.querySelector('dialog')
  expect(dialog?.getAttribute('aria-label')).toBe(output.fileName)
  if (ext === 'csv') expect(dialog?.textContent).toContain('label,value')
  else expect(dialog?.querySelector('img')?.src).toBe('blob:file')
  expect(call).toHaveBeenCalledWith('taskFilePreview', { accountId: 'owner', path: file.downloadUrl, fileName: output.fileName })
  fireEvent.click(screen.getByLabelText('关闭预览'))
  expect(label.isConnected).toBe(true)
  expect(document.querySelector('dialog')).toBeNull()
})

it('keeps a large original accessible without requesting a preview', async () => {
  const output = { ...file, fileName: '交付.pdf', sizeBytes: 9 * 1024 * 1024 }
  const { call } = setup({ acceptedDetail: { ...order, artifacts: [output] } })
  await screen.findByText(output.fileName)
  expect(call.mock.calls.some(([name]) => name === 'taskFilePreview')).toBe(false)
  await screen.findByLabelText('下载 交付.pdf')
})

it.each(['text/markdown', 'text/plain', 'text/csv'])('distinguishes readable %s excerpts from a preview failure', async (mediaType) => {
  const output = { ...file, fileName: mediaType === 'text/csv' ? '明细.csv' : '正文.md' }
  const content = '"April, May",12'
  setup({ acceptedDetail: { ...order, artifacts: [output] }, taskFilePreview: { mediaType, dataBase64: btoa(content) } })
  expect(await screen.findByText(content)).toBeTruthy()
  expect(screen.queryByText('暂时无法预览')).toBeNull()
})

it('pauses the player when returning to order details from a video tab', async () => {
  const movie = { ...file, fileName: '交付.mp4' }
  const videoOrder = { ...order, artifacts: [movie] }
  const { view } = setup({ accepted: [videoOrder], acceptedDetail: videoOrder,
    taskFilePreview: { mediaType: 'video/mp4', dataBase64: '' } })
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  fireEvent.click(await screen.findByText('全部记录'))
  view.rerender(<TaskRecordsPage t={t} />)
  fireEvent.click(await screen.findByText(order.title))
  fireEvent.click(await screen.findByRole('button', { name: movie.fileName }))
  await waitFor(() => { expect(document.querySelector('video')).toBeTruthy() })
  pause.mockClear()
  fireEvent.click(screen.getByRole('button', { name: '返回接单详情' }))
  await waitFor(() => { expect(pause).toHaveBeenCalledOnce() })
})

it('keeps a selected order in view, gives playback keyboard focus and returns it on Escape', async () => {
  const movie = { ...file, fileName: '片子.mp4' }
  const videoOrder = { ...order, artifacts: [movie] }
  const { call } = setup({ accepted: [videoOrder], acceptedDetail: videoOrder,
    taskFilePreview: { mediaType: 'video/mp4', dataBase64: 'YQ==' } })
  const start = await screen.findByRole('button', { name: '播放视频 片子.mp4' })
  expect(screen.getByText(order.description)).toBeTruthy()
  expect(document.querySelector('video[controls], video[autoplay]')).toBeNull()
  start.focus()
  fireEvent.click(start)
  const dialog = document.querySelector('dialog')
  if (!dialog) throw new Error('Expected a video preview dialog')
  const video = dialog.querySelector('video')
  expect(video?.controls).toBe(true)
  expect(video?.autoplay).toBe(true)
  expect(document.activeElement).toBe(video)
  fireEvent(dialog, new Event('cancel', { cancelable: true }))
  expect(dialog.isConnected).toBe(false)
  expect(start.isConnected).toBe(true)
  expect(screen.getByText(order.description)).toBeTruthy()
  expect(call.mock.calls.filter(([action]) => action === 'taskFilePreview')).toHaveLength(1)
  fireEvent.keyDown(start, { key: 'Escape' })
  await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole('button', { name: /设计封面/ })) })
  expect(screen.queryByText(order.description)).toBeNull()
})

it('prioritizes active work on first load, then keeps the selected delivery across a new order', async () => {
  const active = { ...order, id: 'active', status: 'EXECUTING', title: '正在处理',
    attempts: [{ acceptedAt: '2026-12-11T00:00:00Z' }] }
  const { data, call } = setup({ accepted: [order, active], acceptedDetail: active })
  await screen.findByText('查看完整记录')
  expect(screen.getByRole('button', { name: /正在处理/ }).getAttribute('aria-expanded')).toBe('true')
  expect(call.mock.calls.some(([name]) => name === 'taskFilePreview')).toBe(false)
  data.acceptedDetail = order
  const first = screen.getByRole('button', { name: /正在处理/ })
  fireEvent.keyDown(first, { key: 'ArrowDown' })
  const preview = await screen.findByLabelText('预览 ' + file.fileName)
  expect(screen.getByRole('button', { name: /设计封面/ })).toBe(document.activeElement)
  data.accepted = [{ ...active, id: 'other', title: '新订单' }, order]
  fireEvent.click(screen.getByLabelText('刷新任务记录'))
  await screen.findByText('新订单')
  expect(preview.isConnected).toBe(true)
})

it('keeps the initially displayed order mounted when a new order arrives', async () => {
  const { data } = setup()
  const preview = await screen.findByLabelText('预览 ' + file.fileName)
  data.accepted = [{ ...order, id: 'next', title: '新订单', status: 'EXECUTING' }, order]
  fireEvent.click(screen.getByLabelText('刷新任务记录'))
  await screen.findByText('新订单')
  expect(preview.isConnected).toBe(true)
})

it('does not infer settlement from a completed status', async () => {
  const { postedRewardCny: _, ...unsettled } = order
  setup({ accepted: [unsettled], acceptedDetail: unsettled })
  await screen.findByText('暂无结算记录')
  expect(screen.queryByText(/¥/)).toBeNull()
})

it('keeps history in records and shows the connected agents independently of past executors', async () => {
  const history = Array.from({ length: 10 }, (_, i) => ({ ...order, id: 'old-' + String(i), title: '历史单' + String(i) }))
  const { navigate } = setup({ accepted: [order, ...history], linkedAgents: [{ id: 'a', name: '设计助手', agentType: 'CODEX' }] })
  await screen.findByText('最近交付')
  expect(screen.queryByText('历史单9')).toBeNull()
  expect(screen.getByText('设计助手')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /我的 Agent/ }))
  expect(navigate).toHaveBeenCalledWith('sprix-bots')
})

it('keeps confirmed earnings and completion when collapsing or reading another order', async () => {
  const active = { ...order, status: 'EXECUTING', postedRewardCny: undefined }
  const other = { ...order, title: '另一笔任务', id: 'other', postedRewardCny: 12 }
  const { data } = setup({ accepted: [active, other] })
  await screen.findByText(/24\.00/)
  fireEvent.click(screen.getByText(order.title))
  expect(screen.queryByText('执行中')).toBeNull()
  expect(screen.getByText(/24\.00/)).toBeTruthy()
  data.acceptedDetail = other
  fireEvent.click(screen.getByText(other.title))
  await screen.findByText('查看完整记录')
  expect(screen.getByText(/24\.00/)).toBeTruthy()
})

it('keeps the failure of an earlier order visible when a later order succeeded', async () => {
  const active = { ...order, status: 'EXECUTING', postedRewardCny: undefined }
  const newer = { ...order, id: 'newer', title: '新接任务', attempts: [{ acceptedAt: '2026-12-14T00:00:00Z' }] }
  const failed = { ...active, status: 'EXECUTION_FAILED', validationMessage: '缺少原始文件' }
  setup({ accepted: [newer, active], acceptedDetail: failed })
  await screen.findByText('缺少原始文件')
  expect(screen.getByText('查看完整记录')).toBeTruthy()
  fireEvent.click(screen.getByText(order.title))
  expect(screen.getByText('执行异常')).toBeTruthy()
  expect(screen.getByText(newer.title)).toBeTruthy()
})

it('sorts by submission before limiting recent deliveries and indicates missing timestamps', async () => {
  const orders = [1, 2, 3, 4, 5].map(day => ({
    ...order, title: '作品' + String(day), id: String(day),
    attempts: [{ acceptedAt: '2026-12-0' + String(day) + 'T00:00:00Z',
      finalSubmittedAt: day === 5 ? undefined : '2026-12-0' + String(day === 1 ? 9 : day) + 'T12:00:00Z' }],
  }))
  setup({ accepted: orders, acceptedDetail: orders[0] })
  await screen.findByText('查看完整记录')
  expect(screen.getAllByRole('article')[0]?.textContent).toContain('作品1')
  expect(screen.queryByText('作品2')).toBeNull()
  expect(screen.getAllByTitle('接单时间')).toHaveLength(1)
  expect(screen.getAllByTitle('交付时间')).toHaveLength(3)
})

it('keeps list progress visible when the detail request fails', async () => {
  const active = { ...order, status: 'EXECUTING', progress: 72, progressMessage: '正在校对' }
  setup({ accepted: [active], acceptedDetail: null })
  await screen.findByText('暂时无法读取订单')
  expect(screen.getByText('正在校对')).toBeTruthy()
  expect(screen.getByRole('progressbar').getAttribute('value')).toBe('72')
})

it('shows the actual text delivery before the brief and reflects receiving status', async () => {
  const { data } = setup({ acceptedDetail: { ...order, resultText: '调研结论和统计报告', artifacts: [] },
    agentParticipation: { acceptingEnabled: true, points: 10 } })
  await screen.findByText('查看完整记录')
  expect(screen.getByText('调研结论和统计报告')).toBeTruthy()
  expect(screen.getByText('接单中')).toBeTruthy()
  data.agentParticipation = { acceptingEnabled: true, points: 0 }
  act(() => { window.dispatchEvent(new Event('sprix:participation-changed')) })
  await screen.findByText('余额不足，无法接单')
  expect(screen.queryByText('接单中')).toBeNull()
  fireEvent.click(screen.getByText('任务需求'))
  expect(screen.getByText(order.description).closest('details')?.open).toBe(true)
})

function attempts(n: number) {
  return [{ ...order.attempts[0], attemptNumber: n, id: String(n) }]
}

async function delayedList(completedAttempt: number) {
  const live = { ...order, status: 'EXECUTING', postedRewardCny: undefined, attempts: attempts(1) }
  const { data } = setup({ accepted: [live], acceptedDetail: live })
  await screen.findByText('查看完整记录')
  fireEvent.click(screen.getByText(order.title))
  let release!: (list: unknown) => void
  data.accepted = new Promise((resolve) => { release = resolve })
  data.acceptedDetail = { ...order, attempts: attempts(completedAttempt) }
  fireEvent.click(screen.getByLabelText('刷新任务记录'))
  fireEvent.click(screen.getByText(order.title))
  await screen.findByText(/24\.00/)
  fireEvent.click(screen.getByText(order.title))
  return { data, live, release }
}

it('keeps a settlement confirmed after refresh started without overriding a new attempt or revocation', async () => {
  const { data, live, release } = await delayedList(1)
  await act(async () => { release([{ ...live }]) })
  expect(screen.getByText(/24\.00/)).toBeTruthy()
  data.accepted = [{ ...live, attempts: [{ ...order.attempts[0], attemptNumber: 2 }] }]
  fireEvent.click(screen.getByLabelText('刷新任务记录'))
  await screen.findByText('执行中')
  expect(screen.queryByText(/24\.00/)).toBeNull()
  data.accepted = []
  fireEvent.click(screen.getByLabelText('刷新任务记录'))
  await screen.findByText('还没有接单记录')
  expect(screen.queryByText(order.title)).toBeNull()
})

it.each([1, 3])('uses the newer attempt when delayed failure belongs to attempt %i', async (attemptNumber) => {
  const { live, release } = await delayedList(2)
  await act(async () => { release([{ ...live, attempts: attempts(attemptNumber), status: 'EXECUTION_FAILED' }]) })
  expect(!!screen.queryByText(/24\.00/)).toBe(attemptNumber === 1)
  expect(!!screen.queryByText('执行异常')).toBe(attemptNumber === 3)
})

const settledAttempt = {
  ...order.attempts[0], id: 'first', attemptNumber: 1, executorAgentId: 'agent-1',
  status: 'COMPLETED', validationStatus: 'PASSED', finalRewardCny: 24,
  finalSubmittedAt: '2026-12-13T03:00:00Z',
}
const paidOrder = { ...order, attempts: [settledAttempt] }
const unverifiedOrder = { ...paidOrder, postedRewardCny: undefined }

it.each(['list first', 'detail first'] as const)('applies file revocation to an open workbench order (%s)', async (sequence) => {
  const { data, revoke } = setup({ accepted: [paidOrder], acceptedDetail: paidOrder })
  const entry = await screen.findByLabelText('预览 ' + file.fileName)
  const denied = { ...paidOrder, artifacts: [{ ...file, downloadable: false }] }
  const deferred = Promise.withResolvers<unknown>()
  const refresh = screen.getByLabelText('刷新任务记录')
  if (sequence === 'detail first') {
    fireEvent.click(screen.getByText(order.title))
    data.accepted = deferred.promise
    fireEvent.click(refresh)
    fireEvent.click(screen.getByText(order.title))
    await screen.findByLabelText('预览 ' + file.fileName)
    await act(async () => { deferred.resolve([denied]) })
  } else {
    fireEvent.click(entry)
    expect(document.querySelector('dialog')).toBeTruthy()
    data.accepted = [denied]
    data.acceptedDetail = deferred.promise
    await act(async () => { fireEvent.click(refresh) })
    const closed = !document.querySelector('dialog') && !screen.queryByLabelText('预览 ' + file.fileName)
    await act(async () => { deferred.resolve(paidOrder) })
    expect(closed).toBe(true)
  }
  await screen.findByText('查看完整记录')
  expect(screen.queryByLabelText('预览 ' + file.fileName)).toBeNull()
  expect(screen.queryByLabelText('下载 ' + file.fileName)).toBeNull()
  expect(revoke).toHaveBeenCalledWith('blob:file')
  data.accepted = [paidOrder]
  fireEvent.click(refresh)
  await screen.findByLabelText('预览 ' + file.fileName)
})

it('keeps the same failed attempt when an older pending review detail returns', async () => {
  const failed = { ...order, attempts: [{ ...settledAttempt, status: 'VALIDATION_FAILED', failureReason: '请重新排版' }] }
  const pending = { ...order, attempts: [{ ...settledAttempt, status: 'PENDING_REVIEW', estimatedRewardCny: 35 }] }
  setup({ accepted: [failed], acceptedDetail: pending })
  await screen.findByText('查看完整记录')
  expect(screen.getByText('验收未通过')).toBeTruthy()
  expect(screen.queryByText(/待验收|预计报酬/)).toBeNull()
})

it('distinguishes the last verified credit from a missing wallet read across detail, collapse and refresh', async () => {
  const { data } = setup({ accepted: [paidOrder], acceptedDetail: unverifiedOrder })
  await screen.findByText('查看完整记录')
  expect(screen.getByText(/上次核实.*24\.00/)).toBeTruthy()
  expect(screen.queryByTitle('实际收益')).toBeNull()
  fireEvent.click(screen.getByText(order.title))
  data.accepted = [unverifiedOrder]
  await act(async () => { window.dispatchEvent(new Event('focus')) })
  expect(screen.getByText(/上次核实.*24\.00/)).toBeTruthy()
  expect(screen.queryByText('暂无结算记录')).toBeNull()
  data.accepted = [paidOrder]
  await act(async () => { window.dispatchEvent(new Event('focus')) })
  expect(screen.getByTitle('实际收益').textContent).toContain('24.00')
  expect(screen.queryByText(/上次核实/)).toBeNull()
})

it('does not infer an actual credit from a passed attempt when the wallet never verified it', async () => {
  setup({ accepted: [unverifiedOrder], acceptedDetail: unverifiedOrder })
  await screen.findByText('查看完整记录')
  expect(screen.getByText('收益待核实')).toBeTruthy()
  expect(screen.queryByText(/24\.00/)).toBeNull()
})

it.each([false, true])('keeps earnings unverified in full records until the wallet confirms them (prior credit: %s)', async (verified) => {
  const { data, navigate, view } = setup({
    accepted: [verified ? paidOrder : unverifiedOrder], acceptedDetail: unverifiedOrder,
  })
  const open = await screen.findByText('查看完整记录')
  expect(screen.getByText(verified ? /上次核实.*24\.00/ : '收益待核实')).toBeTruthy()
  data.accepted = [unverifiedOrder]
  fireEvent.click(open)
  expect(navigate).toHaveBeenCalledWith('sprix-records')
  view.rerender(<TaskRecordsPage t={t} />)
  const detail = within(await screen.findByRole('complementary', { name: '接单详情' }))
  await detail.findByText(order.description)
  const row = within(await screen.findByRole('button', { name: /设计封面/ }))
  expect(detail.getByText('收益待核实')).toBeTruthy()
  expect(row.getByText('收益待核实')).toBeTruthy()
  expect(screen.queryByText(/暂无结算记录|24\.00/)).toBeNull()

  data.accepted = [paidOrder]
  data.acceptedDetail = paidOrder
  fireEvent.click(screen.getByRole('button', { name: '刷新任务记录' }))
  await detail.findByText('实际收益 ¥24.00')
  await row.findByText('实际收益 ¥24.00')
  expect(screen.queryByText('收益待核实')).toBeNull()
})

it.each([
  { id: 'replacement', attemptNumber: 2 }, { executorAgentId: 'agent-2' },
  { finalRewardCny: 34 }, { validationStatus: 'FAILED' }, { status: 'EXECUTION_FAILED' },
])('drops the last verified credit on a conflicting update %j', async (change) => {
  const { data } = setup({ accepted: [paidOrder], acceptedDetail: paidOrder })
  await screen.findByText(/24\.00/)
  fireEvent.click(screen.getByText(order.title))
  data.accepted = [{ ...unverifiedOrder, attempts: [{ ...settledAttempt, ...change }] }]
  await act(async () => { window.dispatchEvent(new Event('focus')) })
  expect(screen.queryByText(/24\.00|上次核实/)).toBeNull()
})

it('preserves the verified submission time of the same attempt when a detail omits it', async () => {
  const { finalSubmittedAt: _, ...partial } = settledAttempt
  setup({ accepted: [paidOrder], acceptedDetail: { ...paidOrder, attempts: [partial] } })
  await screen.findByText('查看完整记录')
  fireEvent.click(screen.getByText(order.title))
  expect(screen.getByTitle('交付时间').getAttribute('datetime')).toBe('2026-12-13T03:00:00.000Z')
})

const liveOrder = { ...order, status: 'EXECUTING', attempts: attempts(1), postedRewardCny: undefined }
function failedOrder(day: number, ended: number) {
  const acceptedAt = '2026-12-0' + String(day) + 'T01:00:00Z'
  const completedAt = '2026-12-0' + String(ended) + 'T08:00:00Z'
  return { ...liveOrder, id: String(day), title: '订单' + String(day), status: 'EXECUTION_FAILED',
    attempts: [{ id: 'try-' + String(day), acceptedAt, completedAt, failureReason: '任务异常' }] }
}

it('lists the two latest failures by completion even after the oldest accepted task collapses', async () => {
  const latest = failedOrder(1, 9)
  const running = { ...latest, status: 'EXECUTING', attempts: latest.attempts.map(a => ({ id: a.id, acceptedAt: a.acceptedAt })) }
  setup({ accepted: [running, failedOrder(2, 4), failedOrder(3, 5)], acceptedDetail: latest })
  await screen.findByText('任务异常')
  fireEvent.click(screen.getByText(latest.title))
  expect(screen.getAllByRole('article').map(a => a.textContent?.slice(0, 3))).toEqual(['订单1', '订单3'])
  expect(screen.getAllByTitle('异常时间')[0]?.getAttribute('datetime')).toBe('2026-12-09T08:00:00.000Z')
})

it.each(['COMPLETED', 'EXECUTION_FAILED', 'VALIDATION_FAILED'])('keeps keyboard navigation when a detail moves to %s', async (status) => {
  const second = failedOrder(2, 3)
  const { data } = setup({ accepted: [liveOrder, second], acceptedDetail: liveOrder })
  await screen.findByText('查看完整记录')
  const button = screen.getByRole('button', { name: /设计封面/ })
  fireEvent.click(button)
  button.focus()
  data.acceptedDetail = { ...liveOrder, status }
  fireEvent.click(button)
  await screen.findByText('查看完整记录')
  expect(document.activeElement).toBe(screen.getByRole('button', { name: /设计封面/ }))
  data.acceptedDetail = second
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'ArrowDown' })
  await screen.findByText('任务异常')
  expect(document.activeElement).toBe(screen.getByRole('button', { name: /订单2/ }))
})

it('moves focus to the same order on background completion, but never steals it from the toolbar', async () => {
  const { data } = setup({ accepted: [liveOrder], acceptedDetail: liveOrder })
  const action = await screen.findByText('查看完整记录')
  action.focus()
  data.accepted = [paidOrder]
  data.acceptedDetail = paidOrder
  await act(async () => { window.dispatchEvent(new Event('focus')) })
  expect(document.activeElement).toBe(screen.getByRole('button', { name: /设计封面/ }))
  const refresh = screen.getByLabelText('刷新任务记录')
  refresh.focus()
  data.accepted = [liveOrder]
  data.acceptedDetail = liveOrder
  await act(async () => { window.dispatchEvent(new Event('focus')) })
  expect(document.activeElement).toBe(refresh)
})

it('leaves a newer preview open when the older list finishes without new facts', async () => {
  const active = { ...liveOrder, attempts: [{ ...settledAttempt, status: 'EXECUTING', finalSubmittedAt: undefined }] }
  const { data, call } = setup({ accepted: [active], acceptedDetail: active })
  await screen.findByText('查看完整记录')
  fireEvent.click(screen.getByText(order.title))
  let release!: (list: unknown) => void
  data.accepted = new Promise((resolve) => { release = resolve })
  data.acceptedDetail = paidOrder
  fireEvent.click(screen.getByLabelText('刷新任务记录'))
  fireEvent.click(screen.getByText(order.title))
  fireEvent.click(await screen.findByLabelText('预览 ' + file.fileName))
  const dialog = document.querySelector('dialog')
  expect(dialog).toBeTruthy()
  data.acceptedDetail = null
  await act(async () => { release([{ ...active }]) })
  expect(call.mock.calls.filter(([name]) => name === 'acceptedDetail')).toHaveLength(2)
  expect(dialog?.isConnected).toBe(true)
  expect(screen.getByTitle('实际收益').textContent).toContain('24.00')
})

it('keeps the last verified credit visible while a matching detail is delayed', async () => {
  let release!: (detail: unknown) => void
  const pending = new Promise((resolve) => { release = resolve })
  const { data } = setup({ accepted: [paidOrder], acceptedDetail: unverifiedOrder })
  await screen.findByText('查看完整记录')
  fireEvent.click(screen.getByText(order.title))
  data.acceptedDetail = pending
  fireEvent.click(screen.getByText(order.title))
  expect(screen.getByText(/上次核实.*24\.00/)).toBeTruthy()
  await act(async () => { release(paidOrder) })
  expect(screen.getByTitle('实际收益').textContent).toContain('24.00')
})

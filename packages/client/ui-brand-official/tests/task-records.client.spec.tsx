// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ComponentProps } from 'react'
import type { UseSidebarRightTabInfo } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { ChatTaskDetail, ChatTaskFile, chatTaskFileDefinition, requestWalletRecord, TaskRecordsPage as RecordsPage } from '../src/client/TaskRecordsPage.tsx'
import { zh, type TaskFlowTranslate } from '../src/client/locales.ts'

const t: TaskFlowTranslate = key => zh[key]

function TaskRecordsPage(props: Omit<ComponentProps<typeof RecordsPage>, 't'>) {
  return <RecordsPage {...props} t={t} />
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})

const acceptedAt = '2026-12-03T08:00:00Z'
const task = {
  id: 'accepted',
  title: '已领取任务',
  status: 'EXECUTING',
  taskGroupId: '12345678-1234-1234-1234-123456789a00',
  taskNo: 'SPX-T-ACCEPTED',
  executorAgentId: 'my-bot',
  attempts: [{ executorAgentId: 'my-bot', acceptedAt, status: 'EXECUTING', executionPhase: 'CONFIRMING_RESULT',
    finalSubmittedAt: '2026-12-03T08:30:00Z', estimatedRewardCny: 12, progressMessage: '交付已提交。' }],
}

it.each(['restored account', 'signed out', 'focus moved'] as const)(
  'keeps keyboard focus through account verification retries (%s)', async (scenario) => {
    const retryFailure = Promise.withResolvers<{ id: string }>()
    const recovered = Promise.withResolvers<{ id: string } | null>()
    const accountProfile = vi.fn().mockRejectedValueOnce(new Error('暂时无法核对账号'))
      .mockReturnValueOnce(retryFailure.promise).mockReturnValueOnce(recovered.promise)
    vi.stubGlobal('sprixTestMarket', { call: async (action: string) => action === 'accountProfile' ? accountProfile() : [] })
    render(<><button>其他操作</button><TaskRecordsPage /></>)

    await screen.findByText('暂时无法核对账号')
    const retry = screen.getByRole('button', { name: '重试' })
    retry.focus()
    fireEvent.click(retry)
    expect((await screen.findByRole('status', { name: '正在核对当前账户…' })).getAttribute('aria-busy')).toBe('true')
    expect(document.activeElement).toBe(retry)
    expect(retry.getAttribute('aria-busy')).toBe('true')
    fireEvent.click(retry)
    expect(accountProfile).toHaveBeenCalledTimes(2)
    await act(async () => { retryFailure.reject(new Error('仍无法核对账号')) })
    expect(await screen.findByText('仍无法核对账号')).toBeTruthy()
    expect(document.activeElement).toBe(retry)

    fireEvent.click(retry)
    const other = screen.getByRole('button', { name: '其他操作' })
    if (scenario === 'focus moved') other.focus()
    await act(async () => { recovered.resolve(scenario === 'signed out' ? null : { id: 'account-recovered' }) })
    if (scenario === 'signed out') expect(await screen.findByText('请先登录 闪电AI 账户。')).toBeTruthy()
    else expect(await screen.findByRole('button', { name: '刷新任务记录' })).toBeTruthy()
    expect(document.activeElement).toBe(scenario === 'focus moved' ? other : screen.getByRole('heading', { name: '任务记录' }))
  },
)

it.each(['saved', 'wallet'] as const)('focuses the %s task panel when account recovery opens it in a narrow workspace', async (source) => {
  const accountId = 'recovered-narrow-records'
  const record = { id: 'saved-record', title: '已打开的任务', status: 'FULFILLING' }
  if (source === 'wallet') requestWalletRecord(accountId, record.id, 'published')
  else localStorage.setItem('sprix.market-workspace.v1.task-records.' + accountId,
    JSON.stringify({ tab: 'published', selection: record.id, expanded: true }))
  const accountProfile = vi.fn().mockRejectedValueOnce(new Error('账号校验失败')).mockResolvedValue({ id: accountId })
  vi.stubGlobal('sprixTestMarket', { call: async (action: string) => {
    if (action === 'accountProfile') return accountProfile()
    return action === 'publishedDetail' ? record : [record]
  } })
  const target = render(<div />).container.firstElementChild as HTMLDivElement
  render(<TaskRecordsPage rightWorkspace={{ target, canShow: false, setOpen: vi.fn() }} />)

  const retry = await screen.findByRole('button', { name: '重试' })
  retry.focus()
  fireEvent.click(retry)
  const panel = await screen.findByRole('complementary', { name: '任务详情' })
  expect(document.activeElement).toBe(panel)
  expect(within(panel).getByRole('button', { name: '返回任务记录' })).toBeTruthy()
})

it('keeps the last successful list visible and can retry an invalid refresh response', async () => {
  const oldRecord = { id: 'original', title: '上次读取的任务', status: 'FULFILLING' }
  const newRecord = { ...oldRecord, id: 'latest', title: '刷新后的任务' }
  let records: unknown = [oldRecord]
  vi.stubGlobal('sprixTestMarket', { call: async (action: string) =>
    action === 'accountProfile' ? { id: 'publisher' } : records })
  render(<TaskRecordsPage />)
  expect(await screen.findByText(oldRecord.title)).toBeTruthy()
  records = [null]
  fireEvent.click(screen.getByRole('button', { name: '刷新任务记录' }))
  expect((await screen.findByRole('alert')).textContent).toContain('下方显示上次读取的记录')
  expect(screen.getByText(oldRecord.title)).toBeTruthy()
  expect(screen.queryByText('正在读取发布记录…')).toBeNull()

  records = [newRecord]
  fireEvent.click(screen.getByRole('button', { name: '刷新任务记录' }))
  expect(await screen.findByText(newRecord.title)).toBeTruthy()
  expect(screen.queryByText(oldRecord.title)).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
})

it('hides accepted detail reached directly when the account was invited but never accepted', async () => {
  const invitation = { ...task, title: '未承接邀约', description: '邀约正文', attempts: [] }
  vi.stubGlobal('sprixTestMarket', { call: async (action: string) =>
    action === 'accountProfile' ? { id: 'executor' } : invitation })
  const useTabInfo = (() => ({ tab: { navigation: {
    params: { accountId: 'executor', recordId: task.id, recordType: 'accepted' },
  } } })) as unknown as UseSidebarRightTabInfo
  render(<ChatTaskDetail t={t} useTabInfo={useTabInfo} />)
  expect((await screen.findByRole('alert')).textContent).toContain('没有当前账户的正式承接记录')
  expect(screen.queryByText(invitation.title)).toBeNull()
  expect(screen.queryByText(invitation.description)).toBeNull()
})

it('reads the latest group detail within the chat tab and hides it when the account changes', async () => {
  let activeAccount = 'publisher'
  const record = { id: '12345678-1234-1234-1234-123456789abc', title: '聊天中的正式委托', status: 'FULFILLING' }
  const call = vi.fn(async (action: string, _input?: Record<string, string>) => (
    action === 'accountProfile' ? { id: activeAccount } : record
  ))
  vi.stubGlobal('sprixTestMarket', { call })
  const useTabInfo = (() => ({
    tab: { navigation: { params: { accountId: 'publisher', recordId: record.id } } },
  })) as UseSidebarRightTabInfo
  render(<ChatTaskDetail t={t} useTabInfo={useTabInfo} />)
  const panel = await screen.findByRole('region', { name: '任务详情' })
  expect(await within(panel).findByRole('heading', { name: record.title })).toBeTruthy()
  expect(call).toHaveBeenCalledWith('publishedDetail', { accountId: 'publisher', id: record.id })
  activeAccount = 'another-account'
  fireEvent(window, new Event('sprix:session-changed'))
  expect(await screen.findByText('当前账户无权查看此任务。')).toBeTruthy()
  expect(screen.queryByText(record.title)).toBeNull()
})

it('refreshes an open chat task detail and removes formerly visible data when access is withdrawn', async () => {
  const completed = { ...task, status: 'COMPLETED', attempts: [{ ...task.attempts[0], status: 'COMPLETED',
    validationStatus: 'PASSED', finalRewardCny: 12 }] }
  let row: typeof task | typeof completed | null = task
  const call = vi.fn(async (action: string) => action === 'accountProfile' ? { id: 'executor' } : row)
  vi.stubGlobal('sprixTestMarket', { call })
  const useTabInfo = (() => ({ tab: { navigation: {
    params: { accountId: 'executor', recordId: task.id, recordType: 'accepted' },
  } } })) as unknown as UseSidebarRightTabInfo
  render(<ChatTaskDetail t={t} useTabInfo={useTabInfo} />)
  expect(await screen.findByText('待验收')).toBeTruthy()
  row = completed
  fireEvent.focus(window)
  expect(await screen.findByText('收益待核实')).toBeTruthy()
  expect(screen.queryByText(/12\.00/)).toBeNull()
  row = { ...task, title: '最新任务标题' }
  fireEvent.focus(window)
  expect(await screen.findByRole('heading', { name: '最新任务标题' })).toBeTruthy()
  expect(screen.queryByText('收益待核实')).toBeNull()
  row = null
  fireEvent.focus(window)
  expect(await screen.findByText('该任务详情当前不可查看。')).toBeTruthy()
  expect(screen.queryByText('最新任务标题')).toBeNull()
  expect(screen.queryByText('待验收')).toBeNull()
})

it('renders inline delivery according to the published format, not Markdown-looking text', async () => {
  const groupId = '12345678-1234-1234-1234-123456789abc'
  const content = '## 成果摘要'
  const record = { id: groupId, title: '成果格式检查', status: 'COMPLETED',
    tasks: [
      { id: 'markdown', title: 'Markdown 交付', status: 'COMPLETED', deliveryFormat: 'MARKDOWN', resultText: content },
      { id: 'text', title: '纯文本交付', status: 'COMPLETED', deliveryFormat: 'TEXT', resultText: content },
    ],
  }
  vi.stubGlobal('sprixTestMarket', { call: async (action: string) => action === 'accountProfile' ? { id: 'publisher' } : record })
  const useTabInfo = (() => ({
    tab: { navigation: { params: { accountId: 'publisher', recordId: groupId } } },
  })) as UseSidebarRightTabInfo
  render(<ChatTaskDetail t={t} useTabInfo={useTabInfo} />)
  expect(await screen.findByRole('heading', { name: '成果摘要' })).toBeTruthy()
  expect(screen.getByText(content, { selector: 'pre' })).toBeTruthy()
})

it('opens a stable file tab and rechecks the original task and account before preview', async () => {
  const groupId = '12345678-1234-1234-1234-123456789abc'
  const taskId = '12345678-1234-1234-1234-123456789aaa'
  const fileId = '12345678-1234-1234-1234-123456789abb'
  const path = '/api/tasks/' + taskId + '/artifacts/' + fileId
  const file = { id: fileId, fileName: '交付报告.md', downloadUrl: path }
  const record = { id: groupId, title: '聊天中的原任务', status: 'COMPLETED',
    tasks: [{ id: taskId, title: '子任务', status: 'COMPLETED', artifacts: [file] }] }
  let activeAccount = 'publisher'
  const call = vi.fn(async (action: string, _input?: Record<string, string>) => {
    if (action === 'accountProfile') return { id: activeAccount }
    if (action === 'taskFilePreview') return { dataBase64: btoa('# Delivered report'), mediaType: 'text/markdown' }
    return record
  })
  vi.stubGlobal('sprixTestMarket', { call })
  const openResource = vi.fn<(address: string, options: unknown) => void>()
  const useDetailInfo = (() => ({ tab: { actions: { openResource }, navigation: {
    params: { accountId: 'publisher', recordId: groupId },
  } } })) as unknown as UseSidebarRightTabInfo
  render(<ChatTaskDetail t={t} useTabInfo={useDetailInfo} />)
  const button = await screen.findByRole('button', { name: file.fileName })
  fireEvent.click(button)
  fireEvent.click(button)
  const address = openResource.mock.calls[0]![0]
  expect(chatTaskFileDefinition.canOpen(address)).toBe(true)
  expect(openResource.mock.calls[1]?.[0]).toBe(address)
  expect(openResource.mock.calls[0]?.[1]).toEqual({ params: { taskFileName: file.fileName } })
  expect(screen.getByRole('heading', { name: record.title })).toBeTruthy()

  const openTab = vi.fn()
  const useFileInfo = (() => ({ tab: { navigation: { address }, actions: { openTab } } })) as unknown as UseSidebarRightTabInfo
  call.mockClear()
  render(<ChatTaskFile useTabInfo={useFileInfo} t={t} />)
  expect(await screen.findByRole('heading', { name: 'Delivered report' })).toBeTruthy()
  const context = screen.getByRole('group', { name: '所属任务' })
  expect(within(context).getByText(record.title)).toBeTruthy()
  expect(within(context).getByText('已完成')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '返回任务详情' }))
  expect(openTab).toHaveBeenCalledExactlyOnceWith('sprix-chat-task-detail', { params: { accountId: 'publisher', recordId: groupId } })
  expect(call).toHaveBeenCalledWith('publishedDetail', { accountId: 'publisher', id: groupId })
  expect(call).toHaveBeenCalledWith('taskFilePreview', { accountId: 'publisher', path, fileName: file.fileName })

  activeAccount = 'another-account'
  call.mockClear()
  fireEvent(window, new Event('sprix:session-changed'))
  expect(await screen.findByText('当前账户无权查看此文件。')).toBeTruthy()
  expect(screen.queryByRole('heading', { name: 'Delivered report' })).toBeNull()
  expect(call.mock.calls.some(([action]) => action === 'taskFilePreview')).toBe(false)
})

it('only shows formally accepted tasks and keeps waiting for review under execution', async () => {
  const failed = {
    ...task, id: 'failed', title: '执行失败任务',
    attempts: [{ ...task.attempts[0], status: 'EXECUTION_FAILED', failureReason: '连接已断开' }],
  }
  const unclaimed = { id: 'invited', title: '未领取任务', status: 'MATCHED', attempts: [] }
  const unsettled = {
    ...task, id: 'unsettled', title: '验收通过待结算', status: 'COMPLETED',
    attempts: [{ ...task.attempts[0], status: 'COMPLETED', finalRewardCny: 12 }],
  }
  vi.stubGlobal('sprixTestMarket', { call: (action: string) => Promise.resolve(
    action === 'accountProfile' ? { id: 'account-accepted' }
      : action === 'published' ? [] : action === 'accepted' ? [task, failed, unclaimed, unsettled] : {
        ...task, resultText: '验收前不可展示的正文',
        progressHistory: [
          { id: 17, message: '整理需求', progress: 20, createdAt: '2026-12-03T08:12:00Z' },
          { id: 21, message: '生成初稿', progress: 75, createdAt: '2026-12-03T08:20:00Z' },
        ],
        artifacts: [{ id: 'unverified', fileName: '待验收附件.md', downloadable: true,
          downloadUrl: '/api/tasks/accepted/12345678-1234-1234-1234-123456789abc/artifacts/12345678-1234-1234-1234-123456789aaa' }],
      },
  ) })
  render(<TaskRecordsPage />)
  fireEvent.click(await screen.findByRole('button', { name: '接单记录' }))
  const pending = await screen.findByRole('button', { name: /已领取任务/ })
  expect(within(pending).getByText('执行中')).toBeTruthy()
  expect(within(pending).getByText(/预计报酬/)).toBeTruthy()
  expect(within(pending).queryByText(task.taskNo)).toBeNull()
  expect(within(pending).queryByText(task.taskGroupId)).toBeNull()
  expect(screen.queryByText(unclaimed.title)).toBeNull()
  const unsettledRow = screen.getByRole('button', { name: /验收通过待结算/ })
  expect(within(unsettledRow).getByText('已完成')).toBeTruthy()
  expect(within(unsettledRow).queryByText(/实际收益|预计报酬/)).toBeNull()
  const ended = screen.getByRole('button', { name: /执行失败任务/ })
  expect(within(ended).getByText('已结束')).toBeTruthy()
  expect(within(ended).getByText('本单收益 ¥0.00')).toBeTruthy()
  fireEvent.click(pending)
  expect(await screen.findByText('待验收')).toBeTruthy()
  expect(screen.queryByText('交付已提交。')).toBeNull()
  const reports = within(screen.getByRole('list', { name: '执行进度记录' })).getAllByRole('listitem')
  expect(reports.map(report => report.querySelector('p')?.textContent)).toEqual(['整理需求', '生成初稿'])
  expect(reports[0]?.querySelector('time')?.dateTime).toBe('2026-12-03T08:12:00Z')
  expect(screen.getByText(task.taskGroupId)).toBeTruthy()
  expect(screen.getByText(task.taskNo)).toBeTruthy()
  expect(screen.queryByText('验收前不可展示的正文')).toBeNull()
  expect(screen.queryByRole('button', { name: '下载 待验收附件.md' })).toBeNull()
})

it('opens an earning task via the accepted detail endpoint even when absent from the list', async () => {
  const accountId = 'account-earnings'
  const earned = {
    ...task, id: '12345678-1234-1234-1234-123456789abc', title: '已结算的历史任务',
    status: 'COMPLETED', postedRewardCny: 12, attempts: [{ ...task.attempts[0], status: 'COMPLETED' }],
  }
  const call = vi.fn((action: string, _input?: Record<string, string>) => Promise.resolve(
    action === 'accountProfile' ? { id: accountId } : action === 'acceptedDetail' ? earned : [],
  ))
  vi.stubGlobal('sprixTestMarket', { call })
  requestWalletRecord(accountId, earned.id, 'accepted')
  render(<TaskRecordsPage />)
  const detail = await screen.findByRole('complementary', { name: '接单详情' })
  expect(await within(detail).findByRole('heading', { name: earned.title })).toBeTruthy()
  expect(within(detail).getByText('实际收益 ¥12.00')).toBeTruthy()
  expect(screen.getByRole('button', { name: '接单记录' }).getAttribute('aria-pressed')).toBe('true')
  expect(call).toHaveBeenCalledWith('acceptedDetail', { accountId, id: earned.id })
  expect(call.mock.calls.some(([action]) => action === 'publishedDetail')).toBe(false)
})

it('shows cancellation feedback only when the execution record confirms publisher cancellation', async () => {
  const cancelled = {
    ...task, id: 'cancelled', title: '需求方取消的任务', status: 'CANCELLED', publisherCancelled: true,
    attempts: [{ ...task.attempts[0], status: 'CANCELLED' }],
  }
  const ended = { ...cancelled, id: 'ended', title: '终止原因待核实', publisherCancelled: undefined }
  const call = vi.fn(async (action: string, input?: Record<string, string>) => {
    if (action === 'accountProfile') return { id: 'account-cancelled' }
    if (action === 'accepted') return [cancelled, ended]
    if (action === 'acceptedDetail') return input?.id === cancelled.id ? cancelled : ended
    return []
  })
  vi.stubGlobal('sprixTestMarket', { call })
  render(<TaskRecordsPage />)
  fireEvent.click(await screen.findByRole('button', { name: '接单记录' }))
  const cancelledRow = await screen.findByRole('button', { name: /需求方取消的任务/ })
  expect(within(cancelledRow).getByText('需求方已取消')).toBeTruthy()
  fireEvent.click(cancelledRow)
  expect(await screen.findByText('执行未消耗积分。')).toBeTruthy()
  expect(screen.getByText('需求方已取消。')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /终止原因待核实/ }))
  expect(await screen.findByText('本次执行已结束。')).toBeTruthy()
  expect(screen.queryByText('执行未消耗积分。')).toBeNull()
})

it('opens the publisher group referenced by a points record', async () => {
  const group = { id: '12345678-1234-1234-1234-123456789abc', title: '已退款委托', status: 'ENDED', refundedPoints: 20 }
  const accountId = 'points-owner'
  const call = vi.fn((action: string, _input?: Record<string, string>) => Promise.resolve(
    action === 'accountProfile' ? { id: accountId } : action === 'publishedDetail' ? group : [],
  ))
  vi.stubGlobal('sprixTestMarket', { call })
  requestWalletRecord(accountId, group.id, 'published')
  render(<TaskRecordsPage />)
  const detail = await screen.findByRole('complementary', { name: '任务详情' })
  expect(await within(detail).findByRole('heading', { name: group.title })).toBeTruthy()
  expect(screen.getByRole('button', { name: '发布记录' }).getAttribute('aria-pressed')).toBe('true')
  expect(call).toHaveBeenCalledWith('publishedDetail', { accountId, id: group.id })
  expect(call.mock.calls.some(([action]) => action === 'acceptedDetail')).toBe(false)
})

it('never shows published rows in a pending accepted list opened from the wallet', async () => {
  const accountId = 'desktop-record-owner'
  const published = { id: 'published-task', title: '原发布列表的委托', status: 'FULFILLING' }
  const accepted = Promise.withResolvers<typeof task[]>()
  const call = vi.fn(async (action: string, _input?: Record<string, string>) => {
    if (action === 'accountProfile') return { id: accountId }
    if (action === 'published') return [published]
    if (action === 'accepted') return accepted.promise
    return task
  })
  vi.stubGlobal('sprixTestMarket', { call })
  render(<TaskRecordsPage />)
  await screen.findByRole('button', { name: /原发布列表的委托/ })
  act(() => { requestWalletRecord(accountId, task.id, 'accepted') })
  expect(screen.queryByRole('button', { name: /原发布列表的委托/ })).toBeNull()
  expect(screen.getByRole('status', { name: '正在读取接单记录…' })).toBeTruthy()
  expect(call).toHaveBeenCalledWith('accepted', { accountId })
  await act(async () => { accepted.resolve([task]) })
  expect(await screen.findByRole('button', { name: /已领取任务/ })).toBeTruthy()
})

it('shows a refund only for a final group and refreshes the open details', async () => {
  const refundPostedAt = '2026-12-03T11:30:00.000Z'
  const refunded = { id: 'final', title: '已经退款的任务', status: 'ENDED', refundedPoints: 40, refundPostedAt }
  const processing = { id: 'pending', title: '正在结算的任务', status: 'FINALIZING', refundedPoints: 30, refundPostedAt }
  const call = vi.fn((action: string) => Promise.resolve(action === 'accountProfile' ? { id: 'account-refund' }
    : action === 'published' ? [refunded, processing] : refunded))
  vi.stubGlobal('sprixTestMarket', { call })
  render(<TaskRecordsPage />)
  const row = await screen.findByRole('button', { name: /已经退款的任务/ })
  expect(within(row).getByText('已退回 40 积分')).toBeTruthy()
  expect(row.querySelector('time')?.dateTime).toBe(refundPostedAt)
  expect(screen.queryByText('已退回 30 积分')).toBeNull()
  expect(screen.getByText('正在确认履约结果及资金')).toBeTruthy()
  expect(screen.getByRole('button', { name: /正在结算的任务/ }).querySelector('time')).toBeNull()
  fireEvent.click(row)
  await screen.findByRole('heading', { name: '退款信息' })
  expect(screen.getByText('到账时间').querySelector('time')?.dateTime).toBe(refundPostedAt)
  fireEvent.click(screen.getByRole('button', { name: '刷新任务记录' }))
  expect(call.mock.calls.filter(([action]) => action === 'publishedDetail')).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: '关闭详情' }))
  expect(screen.queryByRole('complementary')).toBeNull()
  await waitFor(() => expect(document.activeElement).toBe(row))
})

it('opens an Office delivery in a separate tab and retains the original download action', async () => {
  const path = '/api/tasks/12345678-1234-1234-1234-123456789abc/artifacts/12345678-1234-1234-1234-123456789aaa'
  const fileName = '交付结果.xlsx'
  const otherFile = '核对明细.xlsx'
  const otherPath = '/api/tasks/12345678-1234-1234-1234-123456789abc/artifacts/12345678-1234-1234-1234-123456789aab'
  const group = {
    id: 'office',
    title: '含 Office 交付的任务',
    status: 'ENDED',
    tasks: [{ id: 'office-task', title: '表格任务', status: 'COMPLETED', artifacts: [{
      id: 'sheet', fileName, downloadUrl: path, downloadable: true,
    }, { id: 'other', fileName: otherFile, downloadUrl: otherPath, downloadable: true }] }],
  }
  const revokeObjectURL = vi.fn()
  vi.stubGlobal('URL', class extends URL {
    static previewCount = 0
    static override createObjectURL() { return `blob:office-preview-${++this.previewCount}` }
    static override revokeObjectURL = revokeObjectURL
  })
  let account = 'account-office'
  let fileAvailable = true
  const call = vi.fn((action: string, input?: Record<string, string>) => {
    if (action === 'accountProfile') return Promise.resolve({ id: account })
    if (action === 'taskFilePreview') return Promise.resolve({
      images: [{ sheet: input?.path === otherPath ? '核对工作表' : '工作表一', dataBase64: 'AA==' }],
    })
    if (action === 'publishedDetail') return Promise.resolve(fileAvailable ? group : { ...group, tasks: [] })
    return Promise.resolve([group])
  })
  vi.stubGlobal('sprixTestMarket', { call })
  const target = document.body.appendChild(document.createElement('div'))
  const workspace = { target, canShow: true, setOpen: vi.fn() }
  const firstMount = render(<TaskRecordsPage rightWorkspace={workspace} />)
  fireEvent.click(await screen.findByRole('button', { name: /含 Office 交付的任务/ }))
  fireEvent.click(await screen.findByRole('button', { name: otherFile }))
  await screen.findByRole('img', { name: '核对工作表' })
  fireEvent.click(screen.getByRole('button', { name: '返回任务详情' }))
  const restoredDetailTab = within(screen.getByLabelText('右侧工作区')).getByRole('button', { name: '任务详情' })
  expect(document.activeElement).toBe(restoredDetailTab)
  fireEvent.click(await screen.findByRole('button', { name: fileName }))
  expect(call).toHaveBeenCalledWith('taskFilePreview', { accountId: account, path, fileName })
  const viewer = screen.getByRole('complementary', { name: '任务文件' })
  const preview = await within(viewer).findByRole('img', { name: '工作表一' })
  expect(target.contains(viewer)).toBe(true)
  const download = within(viewer).getByRole('button', { name: '下载 ' + fileName })
  expect(download.textContent).toBe('')
  download.focus()
  const tab = within(viewer.querySelector('header')!).getByRole('button', { name: fileName }).parentElement!
  const strip = tab.parentElement!
  const back = within(viewer).getByRole('button', { name: '返回任务详情' })
  expect(strip.contains(back)).toBe(false)
  vi.spyOn(strip, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 40))
  vi.spyOn(tab, 'getBoundingClientRect').mockImplementation(() => new DOMRect(155 - strip.scrollLeft, 0, 120, 40))
  await act(async () => { firstMount.rerender(<TaskRecordsPage rightWorkspace={{ ...workspace, canShow: false }} />) })
  expect(strip.scrollLeft).toBe(75)
  expect(target.childElementCount).toBe(0)
  expect(screen.getByRole('img', { name: '工作表一' })).toBe(preview)
  expect(screen.queryByRole('img', { name: '核对工作表' })).toBeNull()
  expect(document.activeElement).toBe(download)
  await act(async () => { firstMount.rerender(<TaskRecordsPage rightWorkspace={workspace} />) })
  expect(within(target).getByRole('img', { name: '工作表一' })).toBe(preview)
  expect(document.activeElement).toBe(download)
  expect(call.mock.calls.filter(([action]) => action === 'taskFilePreview')).toHaveLength(2)
  expect(revokeObjectURL).not.toHaveBeenCalled()
  fireEvent.click(within(viewer).getByRole('button', { name: '关闭 ' + otherFile }))
  expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:office-preview-1')
  expect(within(viewer).getByRole('button', { name: '任务详情' })).toBeTruthy()
  fireEvent.click(within(viewer).getByRole('button', { name: '返回任务详情' }))
  const openedDetail = await screen.findByRole('complementary', { name: '任务详情' })
  expect(within(openedDetail).getByRole('button', { name: '关闭 ' + fileName })).toBeTruthy()
  fireEvent.click(within(openedDetail.querySelector('header')!).getByRole('button', { name: fileName }))
  fireEvent.click(within(viewer).getByRole('button', { name: '下载 ' + fileName }))
  expect(call).toHaveBeenCalledWith('taskFileDownload', { accountId: account, path, fileName })
  await within(viewer).findByText('已保存原文件。')
  const saved = localStorage.getItem('sprix.market-workspace.v1.task-records.account-office')
  expect(JSON.parse(saved!).openFiles).toEqual([{ path, tab: 'published', rowId: 'office' }])
  expect(saved).not.toContain(fileName)
  fireEvent.click(screen.getByRole('button', { name: '收起右侧工作区' }))
  expect(screen.queryByRole('complementary')).toBeNull()
  firstMount.unmount()
  target.remove()
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:office-preview-2')

  const secondMount = render(<TaskRecordsPage />)
  fireEvent.click(await screen.findByRole('button', { name: '展开右侧工作区' }))
  const restored = await screen.findByRole('complementary', { name: '任务文件' })
  expect(await within(restored).findByRole('img', { name: '工作表一' })).toBeTruthy()
  expect(call.mock.calls.filter(([action]) => action === 'taskFilePreview')).toHaveLength(3)
  fireEvent.click(within(restored).getByRole('button', { name: '关闭 ' + fileName }))
  const restoredDetail = screen.getByRole('complementary', { name: '任务详情' })
  const restoredDetailHeading = within(restoredDetail).getByRole('heading', { name: '任务详情' })
  await waitFor(() => expect(document.activeElement).toBe(restoredDetailHeading))
  fireEvent.click(await within(restoredDetail).findByRole('button', { name: fileName }))
  secondMount.unmount()

  account = 'other-account'
  const otherMount = render(<TaskRecordsPage />)
  await screen.findByRole('button', { name: /含 Office 交付的任务/ })
  expect(screen.queryByRole('complementary')).toBeNull()
  expect(screen.queryByRole('button', { name: '展开右侧工作区' })).toBeNull()
  otherMount.unmount()

  account = 'account-office'
  fileAvailable = false
  const previews = call.mock.calls.filter(([action]) => action === 'taskFilePreview').length
  render(<TaskRecordsPage />)
  expect(await screen.findByText('此文件已无法预览。')).toBeTruthy()
  const deniedViewer = screen.getByRole('complementary', { name: '任务文件' })
  expect(within(deniedViewer).queryByText(fileName)).toBeNull()
  expect(within(deniedViewer).queryByRole('button', { name: '下载 ' + fileName })).toBeNull()
  expect(call.mock.calls.filter(([action]) => action === 'taskFilePreview')).toHaveLength(previews)
})

it.each(['agent-a', 'agent-b'] as const)('returns to the file’s source row from an accepted filter for %s', async (filter) => {
  const attachment = { id: 'attachment', fileName: '工作说明.txt', downloadable: true,
    downloadUrl: '/api/tasks/12345678-1234-1234-1234-123456789abc/attachments/12345678-1234-1234-1234-123456789aaa' }
  const source = { ...task, id: 'record-a', title: '甲的任务', executorAgentId: 'agent-a', attachments: [attachment],
    attempts: [{ ...task.attempts[0], executorAgentId: 'agent-a', executorAgentName: '执行者甲' }] }
  const other = { ...task, id: 'record-b', title: '乙的任务', executorAgentId: 'agent-b',
    attempts: [{ ...task.attempts[0], executorAgentId: 'agent-b', executorAgentName: '执行者乙' }] }
  vi.stubGlobal('sprixTestMarket', { call: async (action: string, input?: Record<string, string>) => {
    if (action === 'accountProfile') return { id: 'filter-return-test' }
    if (action === 'published') return []
    if (action === 'accepted') return [source, other]
    if (action === 'acceptedDetail') return [source, other].find(record => record.id === input?.id)
    return { mediaType: 'text/plain', dataBase64: btoa('Brief') }
  } })
  const target = render(<div />).container.querySelector('div')!
  const rightWorkspace = { target, canShow: true, setOpen: vi.fn() }
  const view = render(<TaskRecordsPage rightWorkspace={rightWorkspace} />)
  fireEvent.click(await screen.findByRole('button', { name: '接单记录' }))
  const sourceRow = await screen.findByRole('button', { name: /甲的任务/ })
  fireEvent.click(sourceRow)
  fireEvent.click(await screen.findByRole('button', { name: attachment.fileName }))
  await screen.findByText('Brief')
  const select = screen.getByRole('combobox', { name: '筛选执行 Agent' })
  fireEvent.change(select, { target: { value: filter } })
  fireEvent.click(screen.getByRole('button', { name: '返回接单详情' }))
  const detail = screen.getByRole('complementary', { name: '接单详情' })
  await within(detail).findByRole('heading', { name: source.title })
  expect(select).toHaveProperty('value', filter === 'agent-a' ? 'agent-a' : '')
  view.rerender(<TaskRecordsPage rightWorkspace={{ ...rightWorkspace, canShow: false }} />)
  const back = screen.getByRole('button', { name: '返回任务记录' })
  back.focus()
  fireEvent.click(back)
  const restored = screen.getByRole('button', { name: /甲的任务/ })
  await waitFor(() => expect(document.activeElement).toBe(restored))
})

it('reuses an open file without changing the record that authorized it', async () => {
  const path = '/api/tasks/12345678-1234-1234-1234-123456789abc/attachments/12345678-1234-1234-1234-123456789aaa'
  const file = { id: 'shared', fileName: '原始说明.md', downloadUrl: path, downloadable: true }
  const original = { id: 'original', title: '原任务', status: 'ENDED', sourceImages: [file] }
  const groups = [
    original,
    { id: 'later', title: '另一项任务', status: 'ENDED', sourceImages: [{ ...file, fileName: '重复引用.md' }] },
  ]
  const call = vi.fn(async (action: string, input?: Record<string, string>) => {
    if (action === 'accountProfile') return { id: 'shared-file-user' }
    if (action === 'published') return groups
    if (action === 'publishedDetail') return groups.find(group => group.id === input?.id)
    return { mediaType: 'text/markdown', dataBase64: btoa('delivery') }
  })
  vi.stubGlobal('sprixTestMarket', { call })
  render(<TaskRecordsPage />)
  fireEvent.click(await screen.findByRole('button', { name: /原任务/ }))
  fireEvent.click(await screen.findByRole('button', { name: file.fileName }))
  await screen.findByText('delivery')
  fireEvent.click(screen.getByRole('button', { name: /另一项任务/ }))
  fireEvent.click(await screen.findByRole('button', { name: '重复引用.md' }))
  const viewer = screen.getByRole('complementary', { name: '任务文件' })
  expect(within(viewer).getByRole('heading', { name: file.fileName })).toBeTruthy()
  expect(call.mock.calls.filter(([action]) => action === 'taskFilePreview')).toHaveLength(1)
  const saved = JSON.parse(localStorage.getItem('sprix.market-workspace.v1.task-records.shared-file-user')!)
  expect(saved.openFiles).toEqual([{ path, rowId: 'original', tab: 'published' }])
  expect(within(viewer).getByRole('group', { name: '所属任务' }).textContent).toContain(original.title)
  fireEvent.click(within(viewer).getByRole('button', { name: '返回任务详情' }))
  const originalDetail = screen.getByRole('complementary', { name: '任务详情' })
  expect(await within(originalDetail).findByRole('heading', { name: original.title })).toBeTruthy()
  fireEvent.click(within(originalDetail.querySelector('header')!).getByRole('button', { name: file.fileName }))
  const fileTab = within(viewer).getByRole('button', { name: file.fileName })
  fireEvent.click(within(viewer).getByRole('button', { name: '关闭详情' }))
  await waitFor(() => expect(document.activeElement).toBe(fileTab))
  expect(screen.getByText('delivery')).toBeTruthy()
  fireEvent.click(within(viewer).getByRole('button', { name: '关闭 ' + file.fileName }))
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: '发布记录' })))
  expect(screen.queryByRole('complementary')).toBeNull()
  expect(JSON.parse(localStorage.getItem('sprix.market-workspace.v1.task-records.shared-file-user')!).openFiles).toEqual([])
})

it('groups published rows by month and keeps missing dates and empty accepted records distinct', async () => {
  vi.stubGlobal('sprixTestMarket', { call: async (action: string) => {
    if (action === 'accountProfile') return { id: 'timeline-user' }
    if (action === 'accepted') return []
    return [
      { id: 'nov', title: '较早任务', status: 'COMPLETED', createdAt: '2026-11-10T04:00:00Z' },
      { id: 'unknown', title: '未知时间的任务', status: 'ENDED' },
      { id: 'dec', title: '最近任务', status: 'ENDED', createdAt: '2026-12-12T04:00:00Z', refundedPoints: 2 },
    ]
  } })
  render(<TaskRecordsPage />)
  await screen.findByRole('button', { name: /最近任务/ })
  expect(screen.getAllByRole('heading', { level: 2 }).map(node => node.textContent))
    .toEqual(['2026年12月', '2026年11月', '未记录时间'])
  expect(screen.getByRole('button', { name: /最近任务/ }).textContent).toContain('已退回 2 积分')
  fireEvent.click(screen.getByRole('button', { name: '接单记录' }))
  expect(await screen.findByRole('heading', { name: '暂无接单记录' })).toBeTruthy()
  expect(screen.queryByRole('combobox', { name: '筛选执行 Agent' })).toBeNull()
})

it('keeps the selected record when the shell removes and restores the right track', async () => {
  const record = { id: '12345678-1234-1234-1234-123456789abc', title: '从宽窗切回窄窗的任务', status: 'COMPLETED' }
  vi.stubGlobal('sprixTestMarket', { call: async (action: string) =>
    action === 'accountProfile' ? { id: 'publisher' } : action === 'publishedDetail' ? record : [record] })
  const target = document.body.appendChild(document.createElement('div'))
  const workspace = { target, canShow: true, setOpen: vi.fn() }
  const view = render(<TaskRecordsPage rightWorkspace={workspace} />)
  try {
    fireEvent.click(await screen.findByRole('button', { name: /从宽窗切回窄窗的任务/ }))
    expect(await within(target).findByRole('heading', { name: record.title })).toBeTruthy()
    expect(within(target).getByText('已完成').getAttribute('data-tone')).toBe('neutral')
    const header = within(target).getByLabelText('右侧工作区')
    expect(within(header).getByRole('heading', { name: '任务详情' })).toBeTruthy()
    expect(within(header).queryByRole('button', { name: '任务详情' })).toBeNull()
    expect(within(header).queryByRole('button', { name: '返回任务记录' })).toBeNull()
    expect(within(header).getByRole('button', { name: '关闭详情' })).toBeTruthy()
    expect(screen.getByRole('main').hasAttribute('inert')).toBe(false)

    view.rerender(<TaskRecordsPage rightWorkspace={{ ...workspace, canShow: false }} />)
    expect(await screen.findByRole('heading', { name: record.title })).toBeTruthy()
    expect(view.container.querySelector('main')?.hasAttribute('inert')).toBe(true)
    expect(target.childElementCount).toBe(0)
    expect(screen.getByLabelText('右侧工作区')).toBe(header)

    fireEvent.click(within(header).getByRole('button', { name: '返回任务记录' }))
    expect(view.container.querySelector('main')?.hasAttribute('inert')).toBe(false)
    expect(screen.getByRole('button', { name: '发布记录' }).getAttribute('aria-pressed')).toBe('true')
    const opener = screen.getByRole('button', { name: /从宽窗切回窄窗的任务/ })
    await waitFor(() => expect(document.activeElement).toBe(opener))
    fireEvent.click(opener)
    view.rerender(<TaskRecordsPage rightWorkspace={workspace} />)
    expect(await within(target).findByRole('heading', { name: record.title })).toBeTruthy()
  } finally {
    view.unmount()
    target.remove()
  }
})

it('hides an earlier attempt when the accepted list catches up after the detail', async () => {
  const accountId = 'account-earnings'
  const previous = { ...task, id: '12345678-1234-1234-1234-123456789abc', status: 'COMPLETED',
    postedRewardCny: 61, attempts: [{ ...task.attempts[0], status: 'COMPLETED', attemptNumber: 1 }] }
  const current = { ...previous, postedRewardCny: 18, attempts: [{ ...previous.attempts[0]!, attemptNumber: 2 }] }
  const list = Promise.withResolvers<typeof current[]>()
  let result = previous
  vi.stubGlobal('sprixTestMarket', { call: async (action: string) => {
    if (action === 'accountProfile') return { id: accountId }
    if (action === 'accepted') return list.promise
    if (action === 'acceptedDetail') return result
    return []
  } })
  requestWalletRecord(accountId, previous.id, 'accepted')
  render(<TaskRecordsPage />)
  const panel = within(await screen.findByRole('complementary', { name: '接单详情' }))
  await panel.findByText('实际收益 ¥61.00')
  await act(async () => { list.resolve([current]) })
  expect(panel.queryByText('实际收益 ¥61.00')).toBeNull()
  result = current
  fireEvent.click(panel.getByText('重新读取详情'))
  await panel.findByText('实际收益 ¥18.00')
})

it('does not fill missing earnings in a newer detail from the previous attempt', async () => {
  const accountId = 'account-earnings'
  const completed = { ...task, id: '12345678-1234-1234-1234-123456789abc', status: 'COMPLETED' }
  const attempt = (attemptNumber: number) => [{ ...task.attempts[0], status: 'COMPLETED', attemptNumber }]
  vi.stubGlobal('sprixTestMarket', { call: async (action: string) => {
    if (action === 'accountProfile') return { id: accountId }
    if (action === 'accepted') return [{ ...completed, attempts: attempt(1), postedRewardCny: 61 }]
    if (action === 'acceptedDetail') return { ...completed, attempts: attempt(2), description: '新一轮需求' }
    return []
  } })
  requestWalletRecord(accountId, completed.id, 'accepted')
  render(<TaskRecordsPage />)
  const panel = within(await screen.findByRole('complementary', { name: '接单详情' }))
  await panel.findByText('新一轮需求')
  expect(panel.queryByText('实际收益 ¥61.00')).toBeNull()
  expect(panel.getByText('暂无结算记录。')).toBeTruthy()
  expect(screen.queryByText('实际收益 ¥61.00')).toBeNull()
})

const credited = {
  ...task, id: '12345678-1234-1234-1234-123456789abc', status: 'COMPLETED', postedRewardCny: 24,
  attempts: [{ ...task.attempts[0], id: 'first', attemptNumber: 1, status: 'COMPLETED', validationStatus: 'PASSED', finalRewardCny: 24 }],
}
const { postedRewardCny: _credit, ...unverified } = credited

function openEarnings(list: unknown, detail: unknown) {
  const responses = { accepted: list, acceptedDetail: detail }
  vi.stubGlobal('sprixTestMarket', { call: async (action: string) => {
    if (action === 'accountProfile') return { id: 'executor' }
    if (action === 'accepted' || action === 'acceptedDetail') return responses[action]
    return []
  } })
  requestWalletRecord('executor', credited.id, 'accepted')
  render(<TaskRecordsPage />)
  return responses
}

it.each([
  { listed: credited, detail: unverified, label: '收益待核实' },
  { listed: unverified, detail: credited, label: '实际收益 ¥24.00' },
])('uses the detail result in both panes and after closing ($label)', async ({ listed, detail, label }) => {
  const response = Promise.withResolvers<typeof detail>()
  openEarnings([listed], response.promise)
  const row = within(await screen.findByRole('button', { name: /已领取任务/ }))
  await act(async () => { response.resolve(detail) })
  const panel = within(screen.getByRole('complementary', { name: '接单详情' }))
  expect(panel.getByText(label)).toBeTruthy()
  expect(row.getByText(label)).toBeTruthy()
  fireEvent.click(panel.getByRole('button', { name: '关闭详情' }))
  expect(row.getByText(label)).toBeTruthy()
})

it('keeps the current receipt when an older list finishes last and clears it on the next refresh', async () => {
  const slowList = Promise.withResolvers<typeof unverified[]>()
  const responses = openEarnings(slowList.promise, credited)
  await screen.findByText('实际收益 ¥24.00')
  await act(async () => { slowList.resolve([unverified]) })
  expect(screen.getAllByText('实际收益 ¥24.00')).toHaveLength(2)
  responses.accepted = [unverified]
  responses.acceptedDetail = unverified
  fireEvent.click(screen.getByRole('button', { name: '刷新任务记录' }))
  await waitFor(() => { expect(screen.getAllByText('收益待核实')).toHaveLength(2) })
  expect(screen.queryByText(/24\.00/)).toBeNull()
})

it.each(['list available', 'list failed'])('drops a stale receipt after a detail failure and updates both panes on retry (%s)', async (mode) => {
  const responses = openEarnings([credited], { ...credited, description: '本次交付' })
  await screen.findByText('本次交付')
  const failed = Promise.withResolvers<never>()
  responses.accepted = mode === 'list available' ? [unverified] : null
  responses.acceptedDetail = failed.promise
  fireEvent.click(screen.getByRole('button', { name: '刷新任务记录' }))
  if (mode === 'list available') {
    await screen.findByText('收益待核实', { selector: 'span' })
    expect(screen.queryByText('实际收益 ¥24.00')).toBeNull()
  }
  await act(async () => { failed.reject(new Error('offline')) })
  await screen.findByText('任务详情读取失败')
  expect(screen.getAllByText('收益待核实')).toHaveLength(2)
  expect(screen.queryByText('实际收益 ¥24.00')).toBeNull()
  expect(screen.getByText('本次交付')).toBeTruthy()
  responses.acceptedDetail = credited
  fireEvent.click(screen.getByText('重新读取详情'))
  await waitFor(() => { expect(screen.getAllByText('实际收益 ¥24.00')).toHaveLength(2) })
  expect(screen.queryByText('收益待核实')).toBeNull()
})

it('falls back to the original list after switching orders and failing to reopen the credited detail', async () => {
  const other = { ...unverified, id: 'second', title: '另一笔任务' }
  const responses = openEarnings([unverified, other], credited)
  await waitFor(() => { expect(screen.getAllByText('实际收益 ¥24.00')).toHaveLength(2) })
  responses.acceptedDetail = { ...other, description: '第二笔详情' }
  fireEvent.click(screen.getByRole('button', { name: /另一笔任务/ }))
  await screen.findByText('第二笔详情')
  const retry = Promise.withResolvers<never>()
  responses.acceptedDetail = retry.promise
  fireEvent.click(screen.getByRole('button', { name: /已领取任务/ }))
  await act(async () => { retry.reject(new Error('offline')) })
  await screen.findByText('任务详情读取失败')
  expect(screen.queryByText('实际收益 ¥24.00')).toBeNull()
  expect(screen.getAllByText('收益待核实')).toHaveLength(3)
})

it('uses the completed list status and receipt when a pending detail fails to refresh', async () => {
  const pending = { ...task, id: credited.id, attempts: [{ ...task.attempts[0], id: 'first', attemptNumber: 1 }] }
  const responses = openEarnings([pending], pending)
  await screen.findByText('待验收')
  const failed = Promise.withResolvers<never>()
  responses.accepted = [credited]
  responses.acceptedDetail = failed.promise
  fireEvent.click(screen.getByRole('button', { name: '刷新任务记录' }))
  await act(async () => { failed.reject(new Error('offline')) })
  await screen.findByText('任务详情读取失败')
  expect(screen.getAllByText('实际收益 ¥24.00')).toHaveLength(2)
  expect(screen.getAllByText('已完成')).toHaveLength(2)
  expect(screen.queryByText(/预计报酬/)).toBeNull()
})

it('does not confirm an old receipt while the list is still pending after a detail error', async () => {
  const responses = openEarnings([credited], { ...credited, description: '已提交' })
  await screen.findByText('已提交')
  const list = Promise.withResolvers<typeof credited[]>()
  const failed = Promise.withResolvers<never>()
  responses.accepted = list.promise
  responses.acceptedDetail = failed.promise
  fireEvent.click(screen.getByRole('button', { name: '刷新任务记录' }))
  await act(async () => { failed.reject(new Error('offline')) })
  await screen.findByText('任务详情读取失败')
  expect(screen.queryByText('实际收益 ¥24.00')).toBeNull()
  await act(async () => { list.resolve([credited]) })
  expect(screen.getAllByText('实际收益 ¥24.00')).toHaveLength(2)
})

it('never restores a superseded list credit while waiting for a refresh or its late response', async () => {
  const responses = openEarnings([credited], unverified)
  await waitFor(() => { expect(screen.getAllByText('收益待核实')).toHaveLength(2) })
  const list = Promise.withResolvers<typeof credited[]>()
  const detail = Promise.withResolvers<typeof credited>()
  responses.accepted = list.promise
  responses.acceptedDetail = detail.promise
  fireEvent.focus(window)
  expect(screen.queryByText('实际收益 ¥24.00')).toBeNull()
  responses.accepted = [unverified]
  responses.acceptedDetail = { ...unverified, description: '更新完成' }
  fireEvent.focus(window)
  await screen.findByText('更新完成')
  await act(async () => {
    detail.resolve(credited)
    list.resolve([credited])
  })
  expect(screen.getAllByText('收益待核实')).toHaveLength(2)
  expect(screen.queryByText('实际收益 ¥24.00')).toBeNull()
})

it.each(['switch', 'refresh'])('keeps the newer attempt without borrowing the older receipt on a failed %s', async (action) => {
  const other = { ...unverified, id: 'second', title: '另一笔任务' }
  const latest = { ...unverified, description: '第二轮交付',
    attempts: [{ ...unverified.attempts[0], id: 'later', attemptNumber: 2, acceptedAt: '2026-12-04T08:00:00Z' }] }
  const responses = openEarnings([credited, other], latest)
  await screen.findByText('第二轮交付')
  const row = screen.getByRole('button', { name: /已领取任务/ })
  const failed = Promise.withResolvers<never>()
  if (action === 'switch') {
    responses.acceptedDetail = { ...other, description: '另一笔详情' }
    fireEvent.click(screen.getByRole('button', { name: /另一笔任务/ }))
    await screen.findByText('另一笔详情')
    responses.acceptedDetail = failed.promise
    fireEvent.click(row)
  } else {
    responses.acceptedDetail = failed.promise
    fireEvent.click(screen.getByRole('button', { name: '刷新任务记录' }))
  }
  await act(async () => { failed.reject(new Error('offline')) })
  await screen.findByText('任务详情读取失败')
  expect(screen.queryByText('实际收益 ¥24.00')).toBeNull()
  expect(within(row).getByText('收益待核实')).toBeTruthy()
  expect(row.querySelector('time')?.dateTime).toBe('2026-12-04T08:00:00Z')
  responses.accepted = [{ ...latest, postedRewardCny: 24 }]
  responses.acceptedDetail = failed.promise
  fireEvent.click(screen.getByRole('button', { name: '刷新任务记录' }))
  await waitFor(() => { expect(screen.getAllByText('实际收益 ¥24.00')).toHaveLength(2) })
})

const delivered = { ...credited, description: '本轮任务说明', artifacts: [{
  id: credited.id, fileName: '交付清单.txt', downloadUrl: '/api/tasks/accepted/' + credited.id + '/artifacts/' + credited.id,
}] }

it('keeps a confirmed delivery and removes only the receipt if both reads fail after review', async () => {
  const pending = { ...task, id: credited.id, attempts: [{ ...task.attempts[0], id: 'first', attemptNumber: 1 }] }
  const responses = openEarnings([pending], delivered)
  await screen.findByRole('button', { name: '交付清单.txt' })
  const offline = Promise.withResolvers<never>()
  responses.accepted = offline.promise
  responses.acceptedDetail = offline.promise
  fireEvent.click(screen.getByRole('button', { name: '刷新任务记录' }))
  await act(async () => { offline.reject(new Error('offline')) })
  await screen.findByText('任务详情读取失败')
  await screen.findByText(/任务记录读取失败/)
  expect(screen.getAllByText('已完成')).toHaveLength(2)
  expect(screen.getAllByText('收益待核实')).toHaveLength(2)
  expect(screen.queryByText(/预计报酬|实际收益/)).toBeNull()
  expect(screen.getByRole('button', { name: '交付清单.txt' })).toBeTruthy()
  responses.acceptedDetail = delivered
  fireEvent.click(screen.getByText('重新读取详情'))
  await waitFor(() => { expect(screen.getAllByText('实际收益 ¥24.00')).toHaveLength(2) })
})

it('retains list content during reopen and hides it if the detail becomes unavailable', async () => {
  const responses = openEarnings([delivered], { ...delivered, description: '已核对' })
  await screen.findByText('已核对')
  fireEvent.click(screen.getByRole('button', { name: '关闭详情' }))
  const delayed = Promise.withResolvers<null>()
  responses.acceptedDetail = delayed.promise
  fireEvent.click(screen.getByRole('button', { name: /已领取任务/ }))
  expect(screen.getByText(task.taskNo)).toBeTruthy()
  expect(screen.getByText(delivered.description)).toBeTruthy()
  expect(screen.getByRole('button', { name: '交付清单.txt' })).toBeTruthy()
  await act(async () => { delayed.resolve(null) })
  await screen.findByText('该任务详情当前不可查看。')
  expect(screen.queryByRole('button', { name: '交付清单.txt' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '关闭详情' }))
  const restored = Promise.withResolvers<typeof delivered>()
  responses.acceptedDetail = restored.promise
  fireEvent.click(screen.getByRole('button', { name: /已领取任务/ }))
  expect(screen.queryByRole('button', { name: '交付清单.txt' })).toBeNull()
  await act(async () => { restored.resolve(delivered) })
  expect(screen.getByRole('button', { name: '交付清单.txt' })).toBeTruthy()
})

const earlier = { ...unverified, status: 'EXECUTION_FAILED', attempts: [{ ...task.attempts[0],
  id: 'first', attemptNumber: 1, acceptedAt: '2026-10-01T08:00:00Z', status: 'EXECUTION_FAILED' }] }
const reassigned = { ...delivered, executorAgentId: 'next-bot', attempts: [{ ...credited.attempts[0],
  id: 'next', attemptNumber: 2, executorAgentId: 'next-bot', executorAgentName: '新执行者' }] }
const november = { ...earlier, id: 'november', title: '十一月任务', executorAgentId: 'other',
  attempts: [{ ...earlier.attempts[0], executorAgentId: 'other', acceptedAt: '2026-11-01T08:00:00Z' }] }

it.each([true, false])('retains the selected order across months without moving focus away from another control (%s)', async (stay) => {
  const delayed = Promise.withResolvers<typeof reassigned>()
  openEarnings([earlier, november], delayed.promise)
  const button = await screen.findByRole('button', { name: /已领取任务/ })
  const refresh = screen.getByRole('button', { name: '刷新任务记录' })
  button.focus()
  if (!stay) refresh.focus()
  await act(async () => { delayed.resolve(reassigned) })
  expect(screen.getAllByRole('heading', { name: /2026年/ }).map(el => el.textContent)).toEqual(['2026年12月', '2026年11月'])
  expect(document.activeElement).toBe(stay ? screen.getByRole('button', { name: /新执行者/ }) : refresh)
})

it('reveals a reassigned order under all agents and keeps keyboard focus on the same task', async () => {
  const responses = openEarnings([earlier, november], earlier)
  const filter = await screen.findByRole('combobox', { name: '筛选执行 Agent' })
  fireEvent.change(filter, { target: { value: 'my-bot' } })
  const opener = screen.getByRole('button', { name: /已领取任务/ })
  opener.focus()
  responses.acceptedDetail = reassigned
  fireEvent.click(opener)
  await screen.findByText(delivered.description)
  expect(filter).toHaveProperty('value', '')
  expect(screen.queryByText('该 Agent 暂无接单记录')).toBeNull()
  expect(document.activeElement).toBe(screen.getByRole('button', { name: /新执行者/ }))
  expect(screen.getByRole('button', { name: /十一月任务/ })).toBeTruthy()
})

it('does not restore a disabled file action from the list during reopen or after a network failure', async () => {
  const restricted = { ...delivered, artifacts: delivered.artifacts.map(file => ({ ...file, downloadable: false })) }
  const responses = openEarnings([delivered], restricted)
  await screen.findByText('交付清单.txt', { selector: 'span' })
  fireEvent.click(screen.getByRole('button', { name: '关闭详情' }))
  const delayed = Promise.withResolvers<never>()
  responses.acceptedDetail = delayed.promise
  fireEvent.click(screen.getByRole('button', { name: /已领取任务/ }))
  expect(screen.queryAllByRole('button', { name: /交付清单/ })).toHaveLength(0)
  await act(async () => { delayed.reject(new Error('offline')) })
  await screen.findByText('任务详情读取失败')
  expect(screen.queryAllByRole('button', { name: /交付清单/ })).toHaveLength(0)
  responses.acceptedDetail = delivered
  fireEvent.click(screen.getByText('重新读取详情'))
  await screen.findByRole('button', { name: '下载 交付清单.txt' })
})

const reviewing = { ...task, id: credited.id, attempts: [{ ...task.attempts[0], id: 'first', attemptNumber: 1 }],
  artifacts: delivered.artifacts.map(({ id, fileName }) => ({ id, fileName, downloadable: false })) }

it.each(['list', 'detail'])('uses the completed artifact grant when the %s responds first after submission', async (first) => {
  const responses = openEarnings([reviewing], reviewing)
  await screen.findByText('待验收')
  const list = Promise.withResolvers<typeof delivered[]>()
  const detail = Promise.withResolvers<never>()
  responses.accepted = list.promise
  responses.acceptedDetail = detail.promise
  fireEvent.click(screen.getByRole('button', { name: '刷新任务记录' }))
  const complete = () => act(async () => { list.resolve([delivered]) })
  const offline = () => act(async () => { detail.reject(new Error('offline')) })
  if (first === 'list') {
    await complete()
    await offline()
  } else {
    await offline()
    await complete()
  }
  await screen.findByText('任务详情读取失败')
  expect(screen.getAllByText('已完成')).toHaveLength(2)
  expect(screen.getByRole('button', { name: '下载 交付清单.txt' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '关闭详情' }))
  responses.acceptedDetail = delivered
  fireEvent.click(screen.getByRole('button', { name: /已领取任务/ }))
  await screen.findByRole('button', { name: '交付清单.txt' })
})

it.each(['list', 'detail'])('keeps only the latest attempt summary when access is withdrawn, %s first', async (first) => {
  const responses = openEarnings([earlier, november], reassigned)
  await screen.findByText(delivered.description)
  const list = Promise.withResolvers<never>()
  const detail = Promise.withResolvers<null>()
  responses.accepted = list.promise
  responses.acceptedDetail = detail.promise
  fireEvent.click(screen.getByRole('button', { name: '刷新任务记录' }))
  const fail = () => act(async () => { list.reject(new Error('offline')) })
  const deny = () => act(async () => { detail.resolve(null) })
  if (first === 'list') {
    await fail()
    await deny()
  } else {
    await deny()
    await fail()
  }
  await screen.findByText('该任务详情当前不可查看。')
  expect(screen.queryByText(delivered.description)).toBeNull()
  expect(screen.queryByText('交付清单.txt')).toBeNull()
  const item = within(screen.getByRole('button', { name: /已领取任务/ }))
  expect(item.getByText('新执行者')).toBeTruthy()
  expect(item.getByText('收益待核实')).toBeTruthy()
  expect(item.getByText('已完成')).toBeTruthy()
  expect(screen.getAllByRole('heading', { name: /2026年/ }).map(el => el.textContent)).toEqual(['2026年12月', '2026年11月'])
  responses.acceptedDetail = reassigned
  fireEvent.click(screen.getByText('重新读取详情'))
  await screen.findByRole('button', { name: '下载 交付清单.txt' })
  expect(screen.getAllByText('实际收益 ¥24.00')).toHaveLength(2)
})

it.each(['list', 'detail'])('uses the final outcome in both panes when only the %s has seen a failed review', async (source) => {
  const failure = { ...reviewing, attempts: [{ ...reviewing.attempts[0], status: 'VALIDATION_FAILED', failureReason: '缺少必要文件' }] }
  const responses = openEarnings([source === 'list' ? failure : reviewing], source === 'detail' ? failure : reviewing)
  await waitFor(() => { expect(screen.getAllByText('本单收益 ¥0.00')).toHaveLength(2) })
  expect(screen.getAllByText('已结束')).toHaveLength(2)
  expect(screen.queryByText(/预计报酬/)).toBeNull()
  expect(screen.getByText('缺少必要文件')).toBeTruthy()
  responses.accepted = [failure]
  responses.acceptedDetail = reassigned
  fireEvent.click(screen.getByRole('button', { name: '刷新任务记录' }))
  await screen.findByText(delivered.description)
  expect(screen.queryByText('缺少必要文件')).toBeNull()
  expect(screen.getAllByText('实际收益 ¥24.00')).toHaveLength(2)
})

it.each([24, 0])('uses the same review and receipt source for a completed reward of %s', async (amount) => {
  const incomplete = { ...unverified, attempts: [{ ...task.attempts[0], id: 'first', attemptNumber: 1, status: 'COMPLETED' }] }
  const detail = { ...unverified, description: '核对验收结果',
    attempts: [{ ...unverified.attempts[0], finalRewardCny: amount }] }
  openEarnings([amount === 0 ? unverified : incomplete], detail)
  await screen.findByText(detail.description)
  expect(screen.getAllByText('已完成')).toHaveLength(2)
  expect(screen.queryAllByText('收益待核实')).toHaveLength(amount === 0 ? 0 : 2)
  expect(screen.queryByText('暂无结算记录。') !== null).toBe(amount === 0)
  expect(screen.queryByText(/实际收益/)).toBeNull()
})

it.each(['list', 'detail'])('keeps the final outcome from the %s when both reads briefly show an earlier submission', async (source) => {
  const responses = openEarnings([source === 'list' ? delivered : reviewing], source === 'detail' ? delivered : reviewing)
  await screen.findByRole('button', { name: '交付清单.txt' })
  responses.accepted = [reviewing]
  responses.acceptedDetail = reviewing
  fireEvent.click(screen.getByRole('button', { name: '刷新任务记录' }))
  await waitFor(() => { expect(screen.queryByText(/实际收益/)).toBeNull() })
  expect(screen.getAllByText('已完成')).toHaveLength(2)
  expect(screen.getAllByText('收益待核实')).toHaveLength(2)
  expect(screen.getByRole('button', { name: '交付清单.txt' })).toBeTruthy()
})

it('retains the listed agent name when a matching receipt does not repeat it', async () => {
  const listed = { ...unverified, attempts: [{ ...unverified.attempts[0], executorAgentName: '设计师 A' }] }
  openEarnings([listed], credited)
  await waitFor(() => { expect(screen.getAllByText('实际收益 ¥24.00')).toHaveLength(2) })
  expect(screen.getByRole('button', { name: /设计师 A/ })).toBeTruthy()
})

function openDeliveryFiles() {
  const responses: { accepted: unknown; acceptedDetail: unknown; preview: unknown } = {
    accepted: [delivered], acceptedDetail: delivered, preview: { mediaType: 'text/plain', dataBase64: btoa('Delivery content') },
  }
  const call = vi.fn(async (action: string) => {
    if (action === 'accountProfile') return { id: 'file-access' }
    if (action === 'taskFilePreview') return responses.preview
    if (action === 'accepted' || action === 'acceptedDetail') return responses[action]
    return []
  })
  vi.stubGlobal('sprixTestMarket', { call })
  requestWalletRecord('file-access', delivered.id, 'accepted')
  render(<TaskRecordsPage />)
  return { responses, call }
}

it.each(['visible', 'background', 'loading'])('drops a %s file tab and its stored reference when detail access ends', async (mode) => {
  const { responses, call } = openDeliveryFiles()
  const loading = Promise.withResolvers<{ mediaType: string; dataBase64: string }>()
  if (mode === 'loading') responses.preview = loading.promise
  fireEvent.click(await screen.findByRole('button', { name: '交付清单.txt' }))
  if (mode === 'loading') await screen.findByRole('button', { name: '关闭 交付清单.txt' })
  else await screen.findByText('Delivery content')
  if (mode === 'background') fireEvent.click(screen.getByRole('button', { name: '返回接单详情' }))
  responses.acceptedDetail = null
  fireEvent.click(screen.getByRole('button', { name: '刷新任务记录' }))
  await screen.findByText('该任务详情当前不可查看。')
  if (mode === 'loading') await act(async () => { loading.resolve({ mediaType: 'text/plain', dataBase64: btoa('Delivery content') }) })
  expect(screen.queryByText('Delivery content')).toBeNull()
  expect(screen.queryByText('交付清单.txt')).toBeNull()
  expect(screen.queryByRole('button', { name: '下载 交付清单.txt' })).toBeNull()
  expect(localStorage.getItem('sprix.market-workspace.v1.task-records.file-access')).not.toContain('/artifacts/')
  responses.acceptedDetail = delivered
  responses.preview = { mediaType: 'text/plain', dataBase64: btoa('Restored content') }
  fireEvent.click(screen.getByText('重新读取详情'))
  fireEvent.click(await screen.findByRole('button', { name: '交付清单.txt' }))
  await screen.findByText('Restored content')
  expect(call.mock.calls.filter(([action]) => action === 'taskFilePreview')).toHaveLength(2)
})

it.each(['list', 'detail'])('applies the list restriction to an open detail when the %s returns first', async (first) => {
  const { responses } = openDeliveryFiles()
  const list = Promise.withResolvers<unknown[]>()
  const detail = Promise.withResolvers<never>()
  await screen.findByRole('button', { name: '下载 交付清单.txt' })
  responses.accepted = list.promise
  responses.acceptedDetail = detail.promise
  fireEvent.click(screen.getByRole('button', { name: '刷新任务记录' }))
  const restrict = () => act(async () => { list.resolve([{ ...delivered, artifacts: reviewing.artifacts }]) })
  const offline = () => act(async () => { detail.reject(new Error('offline')) })
  if (first === 'list') {
    await restrict()
    expect(screen.queryByRole('button', { name: '下载 交付清单.txt' })).toBeNull()
    await offline()
  } else {
    await offline()
    await restrict()
  }
  await screen.findByText('任务详情读取失败')
  expect(screen.getByText('交付清单.txt', { selector: 'span' })).toBeTruthy()
  expect(screen.queryAllByRole('button', { name: /交付清单/ })).toHaveLength(0)
  expect(screen.getAllByText('实际收益 ¥24.00')).toHaveLength(2)
  responses.accepted = [delivered]
  responses.acceptedDetail = delivered
  fireEvent.click(screen.getByRole('button', { name: '刷新任务记录' }))
  await screen.findByRole('button', { name: '下载 交付清单.txt' })
})

it('keeps other files open and ignores a network failure, but drops a file denied by the list', async () => {
  const { responses, call } = openDeliveryFiles()
  const attachment = { id: 'brief', fileName: '需求说明.txt',
    downloadUrl: '/api/tasks/12345678-1234-1234-1234-123456789abc/attachments/12345678-1234-1234-1234-123456789aaa' }
  const order = { ...delivered, attachments: [attachment] }
  responses.accepted = [order]
  responses.acceptedDetail = order
  fireEvent.click(await screen.findByRole('button', { name: '需求说明.txt' }))
  await screen.findByText('Delivery content')
  fireEvent.click(screen.getByRole('button', { name: '返回接单详情' }))
  responses.preview = { mediaType: 'text/plain', dataBase64: btoa('Second preview') }
  fireEvent.click(screen.getByRole('button', { name: '交付清单.txt' }))
  await screen.findByText('Second preview')
  const offline = Promise.withResolvers<never>()
  responses.accepted = offline.promise
  responses.acceptedDetail = offline.promise
  fireEvent.focus(window)
  await act(async () => { offline.reject(new Error('offline')) })
  await screen.findByText(/任务记录读取失败/)
  expect(screen.getByText('Second preview')).toBeTruthy()
  responses.accepted = [{ ...order, artifacts: reviewing.artifacts }]
  const restricted = Promise.withResolvers<never>()
  responses.acceptedDetail = restricted.promise
  screen.getByRole('button', { name: '下载 交付清单.txt' }).focus()
  fireEvent.focus(window)
  await act(async () => { restricted.reject(new Error('offline')) })
  await screen.findByText('任务详情读取失败')
  expect(screen.queryByText('Second preview')).toBeNull()
  expect(screen.queryByRole('button', { name: /交付清单/ })).toBeNull()
  const tabs = within(screen.getByRole('group', { name: '已打开的任务与文件' }))
  expect(document.activeElement).toBe(tabs.getByRole('button', { name: '接单详情' }))
  fireEvent.click(tabs.getByRole('button', { name: '需求说明.txt' }))
  expect(screen.getByText('Delivery content')).toBeTruthy()
  expect(call.mock.calls.filter(([action]) => action === 'taskFilePreview')).toHaveLength(2)
})

it('closes a preview when the detail disables it even if the list omits files', async () => {
  const { responses } = openDeliveryFiles()
  responses.accepted = [credited]
  fireEvent.click(await screen.findByRole('button', { name: '交付清单.txt' }))
  await screen.findByText('Delivery content')
  responses.acceptedDetail = { ...delivered, artifacts: reviewing.artifacts }
  fireEvent.click(screen.getByRole('button', { name: '刷新任务记录' }))
  await screen.findByText('交付清单.txt', { selector: 'span' })
  expect(screen.queryByText('Delivery content')).toBeNull()
  expect(screen.queryByRole('button', { name: /交付清单/ })).toBeNull()
})

it('removes a previous delivery when a new attempt no longer grants access', async () => {
  const { responses } = openDeliveryFiles()
  fireEvent.click(await screen.findByRole('button', { name: '交付清单.txt' }))
  await screen.findByText('Delivery content')
  const offline = Promise.withResolvers<never>()
  responses.accepted = [{ ...reviewing, attempts: [{ ...reviewing.attempts[0], id: 'second', attemptNumber: 2 }] }]
  responses.acceptedDetail = offline.promise
  fireEvent.focus(window)
  await act(async () => { offline.reject(new Error('offline')) })
  await screen.findByText('任务详情读取失败')
  expect(screen.queryByText('Delivery content')).toBeNull()
  expect(screen.queryByRole('button', { name: /交付清单/ })).toBeNull()
})

it.each(['executing', 'reviewing'])('honors an attachment restriction from a slower list while %s', async (phase) => {
  const { responses } = openDeliveryFiles()
  const file = { id: 'brief', fileName: '需求说明.txt',
    downloadUrl: '/api/tasks/12345678-1234-1234-1234-123456789abc/attachments/12345678-1234-1234-1234-123456789aaa' }
  const running = { ...reviewing, attempts: [{ id: 'first', attemptNumber: 1, acceptedAt, executorAgentId: 'my-bot', status: 'EXECUTING' }] }
  const order = { ...reviewing, attachments: [file] }
  responses.accepted = [{ ...(phase === 'executing' ? running : reviewing), attachments: [file] }]
  responses.acceptedDetail = order
  fireEvent.click(await screen.findByRole('button', { name: file.fileName }))
  await screen.findByText('Delivery content')
  const offline = Promise.withResolvers<never>()
  responses.accepted = [{ ...running, attachments: [{ ...file, downloadable: false }] }]
  responses.acceptedDetail = offline.promise
  fireEvent.focus(window)
  await act(async () => { offline.reject(new Error('offline')) })
  await screen.findByText('任务详情读取失败')
  expect(screen.queryByText('Delivery content')).toBeNull()
  expect(screen.queryByRole('button', { name: /需求说明/ })).toBeNull()
  expect(screen.getByText('待验收')).toBeTruthy()
})

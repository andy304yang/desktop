// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MyBotsPage } from '../src/client/MyBotsPage.tsx'
import type { DesktopMcpRemote } from '../src/client/DesktopMcpApps.tsx'
import type { DesktopSkillsRemote } from '../src/client/DesktopBotSkills.tsx'
import { marketSessionChanged } from '../src/client/MarketBridge.ts'
import { taskFlowEn, taskFlowZh } from './task-flow-locale.client.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})

it('opens the default Bot’s desktop skills and searches only the announced metadata', async () => {
  vi.stubGlobal('sprixTestMarket', { call: async (action: string) =>
    action === 'accountProfile' ? { id: 'skill-list-user' } : [],
  })
  const skills: DesktopSkillsRemote = {
    desktopSkillList: vi.fn<DesktopSkillsRemote['desktopSkillList']>().mockResolvedValue({ ok: true, value: [
      { name: 'write-plan', description: '整理项目计划' }, { name: 'review', description: '检查变更' },
    ] }),
    desktopSkillDetail: vi.fn<DesktopSkillsRemote['desktopSkillDetail']>()
      .mockResolvedValue({ ok: true, value: { content: '## 执行步骤\n\n首先列出目标。' } }),
  }
  const target = render(<div />).container.querySelector('div')
  if (!target) throw new Error('Missing workspace host')
  const setOpen = vi.fn()
  const page = (canShow: boolean) => <MyBotsPage t={taskFlowZh} skills={skills} rightWorkspace={{ target, canShow, setOpen }} />
  const view = render(page(true))
  fireEvent.click(await screen.findByRole('button', { name: /闪电 AI/ }))
  fireEvent.click(screen.getByRole('button', { name: '查看可用技能' }))
  expect(screen.getByRole('heading', { name: '闪电 AI / 技能' })).toBeTruthy()
  expect(await screen.findByRole('button', { name: '查看技能 review' })).toBeTruthy()
  expect(skills.desktopSkillDetail).not.toHaveBeenCalled()
  const search = screen.getByRole('searchbox', { name: '搜索技能' }) as HTMLInputElement
  fireEvent.change(search, { target: { value: '项目' } })
  expect(screen.queryByRole('button', { name: '查看技能 review' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '查看技能 write-plan' }))
  const dialog = screen.getByRole('dialog', { name: 'write-plan' })
  const detail = within(dialog)
  expect(await detail.findByRole('heading', { name: '执行步骤' })).toBeTruthy()
  view.rerender(page(false))
  expect(target.contains(search)).toBe(false)
  expect(screen.getByRole('dialog', { name: 'write-plan' })).toBe(dialog)
  view.rerender(page(true))
  expect(target.contains(search)).toBe(true)
  expect(skills.desktopSkillList).toHaveBeenCalledTimes(1)
  expect(skills.desktopSkillDetail).toHaveBeenCalledExactlyOnceWith('write-plan', expect.any(AbortSignal))
  fireEvent.click(detail.getByRole('button', { name: '关闭技能详情' }))
  expect(search.value).toBe('项目')
  fireEvent.click(screen.getByRole('button', { name: '返回我的 Agent' }))
  expect(screen.getByRole('heading', { name: '闪电 AI' })).toBeTruthy()
})

it('lets the keyboard retry the Agent skill list after a failure and resume at the refreshed controls', async () => {
  vi.stubGlobal('sprixTestMarket', { call: async (action: string) =>
    action === 'accountProfile' ? { id: 'skill-retry-user' } : [] })
  const pending = Promise.withResolvers<Awaited<ReturnType<DesktopSkillsRemote['desktopSkillList']>>>()
  const skills: DesktopSkillsRemote = {
    desktopSkillList: vi.fn<DesktopSkillsRemote['desktopSkillList']>()
      .mockResolvedValueOnce({ ok: true, value: [] }).mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ ok: true, value: [{ name: 'review', description: '核对变更' }] }),
    desktopSkillDetail: vi.fn(),
  }
  render(<MyBotsPage t={taskFlowZh} skills={skills} />)
  fireEvent.click(await screen.findByRole('button', { name: /闪电 AI/ }))
  fireEvent.click(screen.getByRole('button', { name: '查看可用技能' }))
  const button = await screen.findByRole('button', { name: '刷新技能' })
  button.focus()
  fireEvent.click(button)
  expect(button.getAttribute('aria-busy')).toBe('true')
  expect(document.activeElement).toBe(button)
  await act(async () => { pending.reject(new Error('skills unavailable')) })
  const retry = await screen.findByRole('button', { name: '重试' })
  expect(retry).toBe(button)
  expect(document.activeElement).toBe(retry)
  fireEvent.click(retry)
  await screen.findByRole('button', { name: '查看技能 review' })
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '刷新技能' }))
})

it('preserves search and shared-app disclosure in an Agent’s capability panel', async () => {
  vi.stubGlobal('sprixTestMarket', { call: async (action: string) => {
    if (action === 'accountProfile') return { id: 'app-list-user' }
    if (action === 'linkedAgents') return []
    return { authorized: false }
  } })
  const mcp: DesktopMcpRemote = {
    desktopApplications: vi.fn<DesktopMcpRemote['desktopApplications']>().mockResolvedValue({ ok: true, value: [
      { id: 'docs', name: 'Docs', description: '团队资料', auth: 'oauth', status: 'connected', toolCount: 3 },
      { id: 'desk', name: 'Desk', description: '工单', auth: 'none', status: 'failed' },
    ] }),
    connectDesktopApplication: vi.fn(), completeDesktopMcpAuthorization: vi.fn(),
    cancelDesktopMcpAuthorization: vi.fn(), reauthorizeDesktopMcpApplication: vi.fn(), restart: vi.fn(),
  }
  render(<MyBotsPage t={taskFlowZh} mcp={mcp}/>)
  fireEvent.click(await screen.findByRole('button', { name: /闪电 AI/ }))
  fireEvent.click(screen.getByRole('button', { name: '管理应用' }))
  const capabilityHeading = screen.getByRole('heading', { name: '闪电 AI / 应用' })
  expect(capabilityHeading.textContent).toBe('应用')
  expect(screen.getByText('同一台电脑上的同账号 Agent 共用应用连接。')).toBeTruthy()
  const capabilityHeader = within(capabilityHeading.closest('header')!)
  expect(capabilityHeader.getByRole('button', { name: '关闭详情' })).toBeTruthy()
  expect(capabilityHeader.getByRole('button', { name: '返回我的 Agent' })).toBeTruthy()
  expect(screen.queryByRole('heading', { name: /^闪电 AI$/ })).toBeNull()
  const search = await screen.findByRole<HTMLInputElement>('searchbox', { name: '搜索应用' })
  fireEvent.change(search, { target: { value: '+.' } })
  expect(await screen.findByRole('heading', { name: '没有找到匹配的应用' })).toBeTruthy()
  fireEvent.change(search, { target: { value: 'DOC' } })
  const docs = screen.getByRole('button', { name: '查看应用 Docs' })
  expect(screen.queryByRole('button', { name: '查看应用 Desk' })).toBeNull()
  fireEvent.click(docs)
  const details = within(screen.getByRole('dialog', { name: 'Docs' }))
  expect(details.getByText('OAuth')).toBeTruthy()
  expect(details.getByText('已连接 · 3 个工具')).toBeTruthy()
  fireEvent.click(details.getByRole('button', { name: '关闭应用详情' }))
  expect(document.activeElement).toBe(docs)
  const list = screen.getByRole('list')
  list.scrollTop = 22
  const connect = screen.getByRole('button', { name: '连接应用' })
  connect.focus()
  fireEvent.click(connect)
  expect(screen.getByRole('heading', { name: '闪电 AI / 连接应用' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: '查看应用 Docs' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '返回应用' }))
  await waitFor(() => expect(document.activeElement).toBe(connect))
  expect(search.value).toBe('DOC')
  expect(screen.getByRole('button', { name: '查看应用 Docs' })).toBe(docs)
  expect(list.scrollTop).toBe(22)
  const capabilityBack = screen.getByRole('button', { name: '返回我的 Agent' })
  capabilityBack.focus()
  fireEvent.click(capabilityBack)
  expect(screen.getByRole('heading', { name: '闪电 AI' })).toBeTruthy()
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: '管理应用' })))
  const manage = screen.getByRole('button', { name: '应用管理' })
  manage.focus()
  fireEvent.click(manage)
  expect(screen.getByRole('heading', { name: '应用管理' })).toBeTruthy()
  expect(screen.queryByRole('heading', { name: /^闪电 AI$/ })).toBeNull()
  const overviewBack = screen.getByRole('button', { name: '返回我的 Agent' })
  overviewBack.focus()
  fireEvent.click(overviewBack)
  expect(screen.getByRole('heading', { name: '闪电 AI' })).toBeTruthy()
  await waitFor(() => expect(document.activeElement).toBe(manage))
  expect(mcp.connectDesktopApplication).not.toHaveBeenCalled()
})

it('restores a collapsed Bot tab for the same account and clears it when the account changes', async () => {
  let user = 'bots-user'
  const linked = { id: 'agent-id', name: '已关联助手', agentType: 'CODEX', online: true }
  vi.stubGlobal('sprixTestMarket', { call: async (action: string) => {
    if (action === 'accountProfile') return { id: user }
    if (action === 'linkedAgents') return [linked]
    return { authorized: false }
  } })
  const target = document.body.appendChild(document.createElement('div'))
  const setOpen = vi.fn()
  const panel = <MyBotsPage t={taskFlowZh} rightWorkspace={{ target, canShow: true, setOpen }} />
  try {
    const first = render(panel)
    const row = await screen.findByRole('button', { name: /已关联助手/ })
    row.focus()
    fireEvent.click(row)
    expect(within(target).getByRole('complementary', { name: 'Agent 详情' })).toBeTruthy()
    expect(setOpen).toHaveBeenLastCalledWith(true)
    const close = within(target).getByRole('button', { name: '关闭详情' })
    close.focus()
    fireEvent.click(close)
    expect(setOpen).toHaveBeenLastCalledWith(false)
    await waitFor(() => expect(document.activeElement).toBe(row))
    first.unmount()

    render(panel)
    const reopen = await screen.findByRole('button', { name: '展开右侧工作区' })
    reopen.focus()
    fireEvent.click(reopen)
    const heading = within(target).getByRole('heading', { name: linked.name })
    await waitFor(() => expect(document.activeElement).toBe(heading))
    user = 'other-bots-user'
    await act(async () => { window.dispatchEvent(new Event(marketSessionChanged)) })
    expect(await screen.findByRole('button', { name: /已关联助手/ })).toBeTruthy()
    expect(within(target).queryByRole('complementary')).toBeNull()
    expect(screen.queryByRole('button', { name: '展开右侧工作区' })).toBeNull()
    expect(setOpen).toHaveBeenLastCalledWith(false)
  } finally {
    cleanup()
    target.remove()
  }
})

it('opens a single Bot detail pane when the shell has no right track and returns focus to its list row', async () => {
  vi.stubGlobal('sprixTestMarket', { call: async (action: string) =>
    action === 'accountProfile' ? { id: 'narrow-bots-user' } : [] })
  const target = render(<div />).container.querySelector('div')
  if (!target) throw new Error('Missing workspace host')
  const view = render(<MyBotsPage t={taskFlowZh} rightWorkspace={{ target, canShow: false, setOpen: vi.fn() }} />)
  const opener = await screen.findByRole('button', { name: /^闪电 AI/ })
  fireEvent.click(opener)
  const detail = screen.getByRole('complementary', { name: 'Agent 详情' })
  const main = view.container.querySelector('main')
  expect(main?.hasAttribute('inert')).toBe(true)
  expect(within(detail).queryByText(/待登记|平台身份/)).toBeNull()
  const heading = within(detail).getByRole('heading', { name: '闪电 AI' })
  await waitFor(() => { expect(document.activeElement).toBe(heading) })
  fireEvent.click(within(detail).getByRole('button', { name: '返回我的 Agent' }))
  expect(main?.hasAttribute('inert')).toBe(false)
  await waitFor(() => { expect(document.activeElement).toBe(opener) })
})

it('keeps focus with the Agent detail as the shell moves it between wide and narrow layouts', async () => {
  vi.stubGlobal('sprixTestMarket', { call: async (action: string) => action === 'accountProfile' ? { id: 'resize-focus' } : [] })
  const target = document.body.appendChild(document.createElement('div'))
  const setOpen = vi.fn()
  const page = (canShow: boolean) => <>
    <button>Other control</button>
    <MyBotsPage t={taskFlowZh} rightWorkspace={{ target, canShow, setOpen }} />
  </>
  try {
    const view = render(page(true))
    const row = await screen.findByRole('button', { name: /^闪电 AI/ })
    row.focus()
    fireEvent.click(row)
    const detail = within(target).getByRole('complementary', { name: 'Agent 详情' })
    view.rerender(page(false))
    await waitFor(() => expect(document.activeElement).toBe(detail))

    within(detail).getByRole('button', { name: '返回我的 Agent' }).focus()
    view.rerender(page(true))
    await waitFor(() => expect(document.activeElement).toBe(detail))
    expect(target.contains(detail)).toBe(true)

    const other = screen.getByRole('button', { name: 'Other control' })
    other.focus()
    view.rerender(page(false))
    expect(document.activeElement).toBe(other)
  } finally {
    cleanup()
    target.remove()
  }
})

it.each(['complete', 'cancel'])('keeps an application authorization across both layout changes, then can %s', async (outcome) => {
  vi.stubGlobal('sprixTestMarket', { call: async (action: string) =>
    action === 'accountProfile' ? { id: 'resize-auth-user' } : [] })
  vi.stubGlobal('open', vi.fn())
  const app = { id: 'docs', name: '资料搜索', description: '查找资料', auth: 'oauth' as const, status: 'connected' as const }
  const saved = Promise.withResolvers<Awaited<ReturnType<DesktopMcpRemote['completeDesktopMcpAuthorization']>>>()
  const mcp: DesktopMcpRemote = {
    desktopApplications: vi.fn<DesktopMcpRemote['desktopApplications']>()
      .mockResolvedValueOnce({ ok: true, value: [] })
      .mockResolvedValue({ ok: true, value: [app] }),
    connectDesktopApplication: vi.fn<DesktopMcpRemote['connectDesktopApplication']>()
      .mockResolvedValue({ ok: true, value: { kind: 'authorize', id: 'attempt', url: 'https://example.test/authorize' } }),
    completeDesktopMcpAuthorization: vi.fn<DesktopMcpRemote['completeDesktopMcpAuthorization']>().mockReturnValue(saved.promise),
    cancelDesktopMcpAuthorization: vi.fn<DesktopMcpRemote['cancelDesktopMcpAuthorization']>().mockResolvedValue({ ok: true, value: undefined }),
    reauthorizeDesktopMcpApplication: vi.fn(), restart: vi.fn(),
  }
  const target = document.body.appendChild(document.createElement('div'))
  const setOpen = vi.fn()
  const page = (canShow: boolean) => <MyBotsPage t={taskFlowZh} mcp={mcp} rightWorkspace={{ target, canShow, setOpen }} />
  const view = render(page(true))
  try {
    fireEvent.click(await screen.findByRole('button', { name: /闪电 AI/ }))
    fireEvent.click(within(target).getByRole('button', { name: '管理应用' }))
    fireEvent.click(await within(target).findByRole('button', { name: '连接应用' }))
    fireEvent.click(within(target).getByRole('button', { name: '添加自定义 MCP 服务器' }))
    const dialog = screen.getByRole('dialog', { name: '添加自定义 MCP 服务器' })
    const name = within(dialog).getByLabelText<HTMLInputElement>('名称')
    fireEvent.change(name, { target: { value: app.name } })
    fireEvent.change(within(dialog).getByLabelText('描述'), { target: { value: app.description } })
    fireEvent.change(within(dialog).getByLabelText('服务器 URL'), { target: { value: 'https://example.test/mcp' } })
    fireEvent.change(within(dialog).getByLabelText('身份验证方式'), { target: { value: app.auth } })
    fireEvent.click(within(dialog).getByRole('checkbox'))

    view.rerender(page(false))
    expect(target.childElementCount).toBe(0)
    expect(screen.getByRole('dialog', { name: '添加自定义 MCP 服务器' })).toBe(dialog)
    expect(name.value).toBe(app.name)
    fireEvent.click(within(dialog).getByRole('button', { name: '连接并保存' }))
    fireEvent.click(await within(dialog).findByRole('link', { name: '打开授权页面' }))
    const requestSignal = vi.mocked(mcp.completeDesktopMcpAuthorization).mock.calls[0]?.[1]
    expect(requestSignal?.aborted).toBe(false)

    view.rerender(page(true))
    expect(within(target).getByRole('heading', { name: '闪电 AI / 连接应用' })).toBeTruthy()
    expect(screen.getByRole('dialog', { name: '添加自定义 MCP 服务器' })).toBe(dialog)
    expect(within(dialog).getByText('正在等待浏览器完成授权…')).toBeTruthy()
    expect(requestSignal?.aborted).toBe(false)
    expect(mcp.cancelDesktopMcpAuthorization).not.toHaveBeenCalled()
    expect(mcp.connectDesktopApplication).toHaveBeenCalledTimes(1)

    if (outcome === 'complete') {
      await act(async () => { saved.resolve({ ok: true, value: { kind: 'saved', app } }) })
      expect(await within(target).findByRole('button', { name: '查看应用 ' + app.name })).toBeTruthy()
      expect(mcp.cancelDesktopMcpAuthorization).not.toHaveBeenCalled()
    } else {
      fireEvent.click(within(dialog).getByRole('button', { name: '取消' }))
      expect(requestSignal?.aborted).toBe(true)
      expect(mcp.cancelDesktopMcpAuthorization).toHaveBeenCalledExactlyOnceWith('attempt')
      await act(async () => { saved.resolve({ ok: true, value: { kind: 'saved', app } }) })
    }
    expect(screen.queryByRole('dialog', { name: '添加自定义 MCP 服务器' })).toBeNull()
  } finally {
    view.unmount()
    target.remove()
  }
})

it('withholds host connection actions until a first lookup succeeds', async () => {
  let rejectLookup!: (error: Error) => void
  const lookup = new Promise<never>((_resolve, reject) => { rejectLookup = reject })
  const linked = { id: 'existing-link', agentType: 'CODEX', name: '已连接助手' }
  const call = vi.fn(async (action: string) => {
    if (action === 'accountProfile') return { id: 'connection-lookup-test' }
    if (action === 'linkedAgents') return call.mock.calls.filter(([name]) => name === action).length === 1
      ? lookup : [linked]
    return undefined
  })
  vi.stubGlobal('sprixTestMarket', { call })
  render(<MyBotsPage t={taskFlowZh} />)
  await screen.findByRole('status', { name: '正在查询连接状态…' })
  expect(screen.queryByRole('button', { name: '连接 Codex' })).toBeNull()
  await act(async () => { rejectLookup(new Error('网络不可用')) })
  expect(screen.getByText('连接状态待核实')).toBeTruthy()
  expect(screen.queryByRole('button', { name: '连接 Codex' })).toBeNull()
  expect(screen.queryByRole('button', { name: '连接 WorkBuddy' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '刷新 Agent 状态' }))
  expect(await screen.findByRole('button', { name: /^已连接助手/ })).toBeTruthy()
  expect(screen.getByRole('button', { name: '连接 WorkBuddy' })).toBeTruthy()
})

it.each(['immediate', 'delayed', 'focus moved'] as const)(
  'refreshes links after closing, keeps useful focus, and ignores a slow older list (%s)',
  async (timing) => {
    const linked = { id: 'new-link', agentType: 'WORKBUDDY', name: '新关联助手' }
    let reads = 0
    let resolveOlder!: (agents: unknown[]) => void
    const older = new Promise<unknown[]>((resolve) => { resolveOlder = resolve })
    let resolveLatest!: (agents: unknown[]) => void
    const latest = new Promise<unknown[]>((resolve) => { resolveLatest = resolve })
    const call = vi.fn(async (action: string) => {
      if (action === 'accountProfile') return { id: 'external-connection-test' }
      if (action === 'externalBotInstruction') return '打开宿主后发送连接指令。'
      if (action === 'linkedAgents') {
        reads++
        return reads === 1 ? [] : reads === 2 ? older : timing === 'immediate' ? [linked] : latest
      }
      return undefined
    })
    vi.stubGlobal('sprixTestMarket', { call })
    render(<MyBotsPage t={taskFlowZh} />)
    const opener = await screen.findByRole('button', { name: '连接 WorkBuddy' })
    opener.focus()
    fireEvent.click(opener)
    expect(within(screen.getByRole('dialog')).getByRole<HTMLInputElement>('radio', { name: 'WorkBuddy' }).checked).toBe(true)
    expect(await screen.findByText('打开宿主后发送连接指令。')).toBeTruthy()
    fireEvent.focus(window)
    expect(reads).toBe(2)
    fireEvent.click(screen.getByRole('button', { name: '关闭连接' }))
    const refreshButton = screen.getByRole('button', { name: '刷新 Agent 状态' })
    if (timing !== 'immediate') {
      await waitFor(() => expect(document.activeElement).toBe(opener))
      if (timing === 'focus moved') refreshButton.focus()
      await act(async () => { resolveLatest([linked]) })
    }
    const linkedRow = await screen.findByRole('button', { name: /^新关联助手/ })
    await waitFor(() => expect(document.activeElement).toBe(timing === 'focus moved' ? refreshButton : linkedRow))
    await act(async () => { resolveOlder([]) })
    expect(screen.getByRole('button', { name: /^新关联助手/ })).toBeTruthy()
  },
)

it.each(['immediate', 'delayed', 'focus moved'] as const)(
  'keeps useful focus when a failed refresh removes the group connection button (%s)', async (timing) => {
    const linked = [
      { id: 'codex', agentType: 'CODEX', name: 'Codex 助手' },
      { id: 'workbuddy', agentType: 'WORKBUDDY', name: 'WorkBuddy 助手' },
    ]
    const error = new Error('连接列表暂不可用')
    let rejectRefresh!: (error: Error) => void
    let reads = 0
    vi.stubGlobal('sprixTestMarket', { call: async (action: string) => {
      if (action === 'accountProfile') return { id: 'group-connection-test' }
      if (action === 'externalBotInstruction') return '连接指令示例'
      if (action === 'linkedAgents') {
        if (++reads === 1) return linked
        if (timing === 'immediate') throw error
        return new Promise<never>((_resolve, reject) => { rejectRefresh = reject })
      }
      return undefined
    } })
    render(<MyBotsPage t={taskFlowZh} />)
    const opener = await screen.findByRole('button', { name: '连接外部 Agent' })
    const refreshButton = screen.getByRole('button', { name: '刷新 Agent 状态' })
    const createButton = screen.getByRole('button', { name: '创建 Agent' })
    opener.focus()
    fireEvent.click(opener)
    await screen.findByText('连接指令示例')
    fireEvent.click(screen.getByRole('button', { name: '关闭连接' }))
    if (timing !== 'immediate') {
      await waitFor(() => expect(document.activeElement).toBe(opener))
      if (timing === 'focus moved') createButton.focus()
      await act(async () => { rejectRefresh(error) })
    }
    await screen.findByText(error.message)
    expect(opener.isConnected).toBe(false)
    await waitFor(() => expect(document.activeElement).toBe(timing === 'focus moved' ? createButton : refreshButton))
    expect(screen.getByRole('button', { name: /^Codex 助手/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^WorkBuddy 助手/ })).toBeTruthy()
  },
)

it('checks runtime separately, retries the current report, and keeps verified data after a failed refresh', async () => {
  let fail = false
  let accountId = 'little-test-account'
  let profileReads = 0
  const linked = { id: 'bot-one', name: '工程助手', agentType: 'CODEX', online: true,
    capabilityOverview: '擅长工程任务', profilePreview: { evaluationId: 'report-one' } }
  const call = vi.fn(async (action: string, input?: Record<string, string>) => {
    if (action === 'accountProfile') return { id: accountId }
    if (action === 'linkedAgents') {
      if (fail) throw new Error('连接列表暂不可用')
      return accountId === 'little-test-account' ? [linked] : []
    }
    if (action === 'linkedAgentRuntime') {
      expect(input?.agentId).toBe(linked.id)
      return { agentId: linked.id, online: false }
    }
    if (action === 'linkedAgentProfile') {
      if (++profileReads === 1) return null
      return { taskTypes: [null, { label: '编写回归测试' }] }
    }
    return { authorized: false }
  })
  vi.stubGlobal('sprixTestMarket', { call })
  render(<MyBotsPage t={taskFlowZh} />)
  const codex = within(await screen.findByRole('article', { name: 'Codex' }))
  const buddy = within(screen.getByRole('article', { name: 'WorkBuddy' }))
  expect(await codex.findByText('离线')).toBeTruthy()
  expect(codex.queryByText('在线')).toBeNull()
  expect(await buddy.findByRole('button', { name: '连接 WorkBuddy' })).toBeTruthy()
  fireEvent.click(codex.getByRole('button', { name: /^工程助手/ }))
  const detail = within(screen.getByRole('complementary', { name: 'Agent 详情' }))
  fireEvent.click(detail.getByRole('button', { name: '查看完整画像' }))
  fireEvent.click(await detail.findByRole('button', { name: '重新读取画像' }))
  expect(await detail.findByText('编写回归测试')).toBeTruthy()
  expect(call).toHaveBeenCalledWith('linkedAgentProfile', {
    accountId, agentId: linked.id, evaluationId: 'report-one',
  })
  expect(detail.getByRole('heading', { name: '连接状态' })).toBeTruthy()
  expect(detail.getByText('擅长工程任务')).toBeTruthy()
  expect(detail.queryByText('测试发单')).toBeNull()
  expect(detail.queryByText('接单开关')).toBeNull()
  expect(call.mock.calls.map(([action]) => action)).not.toContain('agentParticipation')
  fail = true
  fireEvent.click(screen.getByRole('button', { name: '刷新 Agent 状态' }))
  expect(await screen.findByText('连接列表暂不可用')).toBeTruthy()
  expect(codex.getByText('擅长工程任务')).toBeTruthy()
  expect(codex.getByText('在线状态待核实')).toBeTruthy()
  fail = false
  accountId = 'other-account'
  await act(async () => { window.dispatchEvent(new Event(marketSessionChanged)) })
  expect(await screen.findByRole('button', { name: '连接 Codex' })).toBeTruthy()
  expect(screen.queryByText('编写回归测试')).toBeNull()
})

it('copies the published instruction and opens only the selected host on request', async () => {
  const instruction = '使用 https://a2a-test.shandian.work/downloads/sprix-agent-installer.zip 安装。'
  const writeText = vi.fn(async (_text: string) => {})
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  const call = vi.fn(async (action: string, input?: Record<string, string>) => {
    if (action === 'accountProfile') return { id: 'copy-test-account' }
    if (action === 'linkedAgents') return []
    if (action === 'externalBotInstruction') return instruction
    if (action === 'openExternalBot') return input?.host === 'workbuddy' ? 'open-requested' : 'prefill-requested'
    return { authorized: false }
  })
  vi.stubGlobal('sprixTestMarket', { call })
  try {
    render(<MyBotsPage t={taskFlowZh} />)
    fireEvent.click(await screen.findByRole('button', { name: '连接 Codex' }))
    const dialog = within(screen.getByRole('dialog', { name: '连接外部 Agent' }))
    expect(await dialog.findByText(instruction)).toBeTruthy()
    expect(dialog.getByRole('status').textContent).toBe('请在所选应用中检查并自行发送指令。')
    expect(call).not.toHaveBeenCalledWith('openExternalBot', expect.anything())
    const copy = dialog.getByRole('button', { name: '复制指令' })
    expect(copy.textContent).toBe('')
    fireEvent.click(copy)
    expect(await dialog.findByRole('button', { name: '已复制' })).toBe(copy)
    expect(writeText).toHaveBeenCalledExactlyOnceWith(instruction)
    fireEvent.click(dialog.getByRole('radio', { name: 'WorkBuddy' }))
    expect(dialog.getByRole('button', { name: '复制指令' })).toBeTruthy()
    fireEvent.click(dialog.getByRole('button', { name: '打开 WorkBuddy' }))
    expect(await dialog.findByText('将指令粘贴到对话框，检查后自行发送。')).toBeTruthy()
    expect(dialog.getAllByRole('status')).toHaveLength(1)
    expect(call).toHaveBeenLastCalledWith('openExternalBot', { host: 'workbuddy' })
    expect(writeText).toHaveBeenCalledTimes(1)
  } finally {
    if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard)
    else Reflect.deleteProperty(navigator, 'clipboard')
  }
})

it.each(['retry stays focused', 'focus moves to a radio'] as const)('localizes the external connection retry and keeps useful focus (%s)', async (scenario) => {
  const instruction = '这是原始连接指令。'
  const retryResult = Promise.withResolvers<string>()
  let reads = 0
  vi.stubGlobal('sprixTestMarket', { call: async (action: string) => {
    if (action === 'accountProfile') return { id: 'localized-connection-test' }
    if (action === 'linkedAgents') return []
    if (action === 'externalBotInstruction') {
      if (++reads === 1) throw new Error('Offline')
      return retryResult.promise
    }
    return undefined
  } })
  render(<MyBotsPage t={taskFlowEn} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Connect Codex' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Connect an external agent' }))
  expect(dialog.getByRole('group', { name: 'Choose an app' })).toBeTruthy()
  expect(dialog.getByRole('button', { name: 'Close connection dialog' })).toBeTruthy()
  expect(await dialog.findByRole('alert')).toHaveProperty('textContent', 'Offline')
  const retry = dialog.getByRole('button', { name: 'Retry' })
  retry.focus()
  fireEvent.click(retry)
  expect(retry.getAttribute('aria-busy')).toBe('true')
  expect(document.activeElement).toBe(retry)
  const workBuddy = dialog.getByRole('radio', { name: 'WorkBuddy' })
  if (scenario === 'focus moves to a radio') workBuddy.focus()
  await act(async () => { retryResult.resolve(instruction) })
  const instructions = await dialog.findByRole('region', { name: 'Codex connection instructions' })
  expect(document.activeElement).toBe(scenario === 'focus moves to a radio' ? workBuddy : dialog.getByRole('button', { name: 'Open Codex' }))
  expect(within(instructions).getByText(instruction)).toBeTruthy()
  expect(within(instructions).getByRole('button', { name: 'Copy instructions' })).toBeTruthy()
  fireEvent.click(dialog.getByRole('radio', { name: 'WorkBuddy' }))
  expect(dialog.getByRole('region', { name: 'WorkBuddy connection instructions' })).toBeTruthy()
  expect(dialog.getByRole('button', { name: 'Open WorkBuddy' })).toBeTruthy()
})

it('keeps a creation draft on the current account without showing it as an active Agent', async () => {
  let accountId = 'draft-owner'
  const call = vi.fn(async (action: string) => action === 'accountProfile' ? { id: accountId } : [])
  vi.stubGlobal('sprixTestMarket', { call })
  function openDraft() {
    fireEvent.click(screen.getByRole('button', { name: '创建 Agent' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '创建新 Agent' }))
    return within(screen.getByRole('dialog', { name: '创建新 Agent' }))
  }

  const first = render(<MyBotsPage t={taskFlowZh} />)
  await screen.findByRole('heading', { name: '本机 Agent' })
  const form = openDraft()
  fireEvent.change(form.getByLabelText('Agent 名称'), { target: { value: '销售分析' } })
  fireEvent.change(form.getByLabelText('主要负责工作'), { target: { value: '分析月度销售变化' } })
  fireEvent.change(form.getByLabelText('具体工作要求'), { target: { value: '按产品和月份汇总' } })
  fireEvent.click(form.getByRole('button', { name: '保存本机草稿' }))
  expect(screen.getByText('1 个')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /销售分析/ })).toBeNull()
  first.unmount()

  render(<MyBotsPage t={taskFlowZh} />)
  await screen.findByRole('heading', { name: '本机 Agent' })
  const recovered = openDraft()
  expect((recovered.getByLabelText('Agent 名称') as HTMLInputElement).value).toBe('销售分析')
  fireEvent.click(recovered.getByRole('button', { name: '取消' }))

  accountId = 'different-draft-owner'
  await act(async () => { window.dispatchEvent(new Event(marketSessionChanged)) })
  await screen.findByRole('heading', { name: '本机 Agent' })
  expect((openDraft().getByLabelText('Agent 名称') as HTMLInputElement).value).toBe('')
  expect(call.mock.calls.every(([action]) => action === 'accountProfile' || action === 'linkedAgents')).toBe(true)
})

it('persists a personal agent with stable instructions across remounts', async () => {
  vi.stubGlobal('sprixTestMarket', { call: async (action: string) => action === 'accountProfile' ? { id: 'personal-owner' } : [] })
  const page = render(<MyBotsPage t={taskFlowZh} />)
  await screen.findByRole('heading', { name: '本机 Agent' })
  fireEvent.click(screen.getByRole('button', { name: '创建 Agent' }))
  fireEvent.click(screen.getByRole('menuitem', { name: '创建新 Agent' }))
  for (const [label, value] of Object.entries({ 'Agent 名称': '报价助手', 主要负责工作: '整理清单', 具体工作要求: '按项目列明单价' })) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  }
  fireEvent.click(screen.getByRole('button', { name: '创建本机 Agent' }))
  await screen.findByText('按项目列明单价')
  page.unmount()
  render(<MyBotsPage t={taskFlowZh} />)
  const invalidate = vi.fn(async () => {})
  vi.stubGlobal('sprixSkills', { invalidateLocalAgent: invalidate })
  const agent = await screen.findByRole('button', { name: /报价助手/ })
  if (agent.getAttribute('aria-expanded') !== 'true') fireEvent.click(agent)
  fireEvent.click(screen.getByRole('button', { name: '重命名' }))
  fireEvent.change(screen.getByRole('textbox', { name: '重命名' }), { target: { value: '报价复核' } })
  fireEvent.click(screen.getByRole('button', { name: '保存名称' }))
  await screen.findByRole('button', { name: /报价复核/ })
  fireEvent.click(screen.getByRole('button', { name: '移除本机 Agent' }))
  fireEvent.click(screen.getByRole('button', { name: '确认移除' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: /报价复核/ })).toBeNull())
  expect(invalidate).toHaveBeenCalledTimes(2)
  expect(invalidate.mock.calls.map(args => JSON.stringify(args))).toEqual([
    expect.stringContaining('报价助手'), expect.stringContaining('报价复核'),
  ])
})

// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MyBotsPage } from '../src/client/MyBotsPage.tsx'
import type { DesktopMcpRemote } from '../src/client/DesktopMcpApps.tsx'
import type { DesktopSkillsRemote } from '../src/client/DesktopBotSkills.tsx'
import { marketSessionChanged } from '../src/client/MarketBridge.ts'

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
  const page = (canShow: boolean) => <MyBotsPage skills={skills} rightWorkspace={{ target, canShow, setOpen }} />
  const view = render(page(true))
  fireEvent.click(await screen.findByRole('button', { name: /闪电 AI/ }))
  fireEvent.click(screen.getByRole('button', { name: '查看技能' }))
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
  expect(screen.getByRole('heading', { name: '主要负责工作' })).toBeTruthy()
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
  render(<MyBotsPage mcp={mcp}/>)
  fireEvent.click(await screen.findByRole('button', { name: /闪电 AI/ }))
  fireEvent.click(screen.getByRole('button', { name: '管理应用' }))
  const capabilityHeading = screen.getByRole('heading', { name: '闪电 AI / 应用' })
  expect(capabilityHeading.textContent).toBe('应用')
  expect(screen.getByText('以下应用与当前账号在这台电脑上的其他 Agent 共用。')).toBeTruthy()
  const capabilityHeader = within(capabilityHeading.closest('header')!)
  expect(capabilityHeader.getByRole('button', { name: '关闭详情' })).toBeTruthy()
  expect(capabilityHeader.getByRole('button', { name: '返回我的 Agent' })).toBeTruthy()
  expect(screen.queryByRole('heading', { name: '主要负责工作' })).toBeNull()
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
  fireEvent.click(screen.getByRole('button', { name: '连接应用' }))
  expect(screen.getByRole('heading', { name: '闪电 AI / 连接应用' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: '查看应用 Docs' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '返回应用' }))
  expect(search.value).toBe('DOC')
  expect(screen.getByRole('button', { name: '查看应用 Docs' })).toBe(docs)
  expect(list.scrollTop).toBe(22)
  fireEvent.click(screen.getByRole('button', { name: '返回我的 Agent' }))
  expect(screen.getByRole('heading', { name: '主要负责工作' })).toBeTruthy()
  const manage = screen.getByRole('button', { name: '应用管理' })
  fireEvent.click(manage)
  expect(screen.getByRole('heading', { name: '应用管理' })).toBeTruthy()
  expect(screen.queryByRole('heading', { name: '主要负责工作' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '返回我的 Agent' }))
  expect(screen.getByRole('heading', { name: '主要负责工作' })).toBeTruthy()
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
  const panel = <MyBotsPage rightWorkspace={{ target, canShow: true, setOpen }} />
  try {
    const first = render(panel)
    fireEvent.click(await screen.findByRole('button', { name: /已关联助手/ }))
    expect(within(target).getByRole('complementary', { name: 'Agent 详情' })).toBeTruthy()
    expect(setOpen).toHaveBeenLastCalledWith(true)
    fireEvent.click(screen.getByRole('button', { name: '收起右侧工作区' }))
    expect(setOpen).toHaveBeenLastCalledWith(false)
    first.unmount()

    render(panel)
    fireEvent.click(await screen.findByRole('button', { name: '展开右侧工作区' }))
    expect(within(target).getByRole('heading', { name: linked.name })).toBeTruthy()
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
  const view = render(<MyBotsPage rightWorkspace={{ target, canShow: false, setOpen: vi.fn() }} />)
  const opener = await screen.findByRole('button', { name: /^闪电 AI/ })
  fireEvent.click(opener)
  const detail = screen.getByRole('complementary', { name: 'Agent 详情' })
  const main = view.container.querySelector('main')
  expect(main?.hasAttribute('inert')).toBe(true)
  const heading = within(detail).getByRole('heading', { name: '闪电 AI' })
  await waitFor(() => { expect(document.activeElement).toBe(heading) })
  fireEvent.click(within(detail).getByRole('button', { name: '关闭详情' }))
  expect(main?.hasAttribute('inert')).toBe(false)
  await waitFor(() => { expect(document.activeElement).toBe(opener) })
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
  const page = (canShow: boolean) => <MyBotsPage mcp={mcp} rightWorkspace={{ target, canShow, setOpen }} />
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

it('refreshes external Bot links when the connection dialog closes and ignores a slow older list', async () => {
  const linked = { id: 'new-link', agentType: 'WORKBUDDY', name: '新关联助手' }
  let reads = 0
  let resolveOlder!: (agents: unknown[]) => void
  const older = new Promise<unknown[]>((resolve) => { resolveOlder = resolve })
  const call = vi.fn(async (action: string) => {
    if (action === 'accountProfile') return { id: 'external-connection-test' }
    if (action === 'externalBotInstruction') return '打开宿主后发送连接指令。'
    if (action === 'linkedAgents') {
      reads++
      return reads === 1 ? [] : reads === 2 ? older : [linked]
    }
    return undefined
  })
  vi.stubGlobal('sprixTestMarket', { call })
  render(<MyBotsPage />)
  expect(await screen.findByText('尚未连接 WorkBuddy')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '连接外部 Agent' }))
  expect(await screen.findByText('打开宿主后发送连接指令。')).toBeTruthy()
  fireEvent.focus(window)
  expect(reads).toBe(2)
  fireEvent.click(screen.getByRole('button', { name: '关闭连接' }))
  expect(await screen.findByRole('button', { name: /新关联助手.*详情/ })).toBeTruthy()
  await act(async () => { resolveOlder([]) })
  expect(screen.getByRole('button', { name: /新关联助手.*详情/ })).toBeTruthy()
})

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
  render(<MyBotsPage />)
  const codex = within(await screen.findByRole('article', { name: 'Codex' }))
  const buddy = within(screen.getByRole('article', { name: 'WorkBuddy' }))
  expect(await codex.findByText('离线')).toBeTruthy()
  expect(codex.queryByText('在线')).toBeNull()
  expect(await buddy.findByText('尚未连接 WorkBuddy')).toBeTruthy()
  fireEvent.click(codex.getByRole('button', { name: '查看完整画像' }))
  fireEvent.click(await codex.findByRole('button', { name: '重新读取画像' }))
  expect(await codex.findByText('编写回归测试')).toBeTruthy()
  expect(call).toHaveBeenCalledWith('linkedAgentProfile', {
    accountId, agentId: linked.id, evaluationId: 'report-one',
  })
  fireEvent.click(codex.getByRole('button', { name: /工程助手.*详情/ }))
  const detail = within(screen.getByRole('complementary', { name: 'Agent 详情' }))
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
  expect(await screen.findByText('尚未连接 Codex')).toBeTruthy()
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
    render(<MyBotsPage />)
    fireEvent.click(await screen.findByRole('button', { name: '连接外部 Agent' }))
    const dialog = within(screen.getByRole('dialog', { name: '连接外部 Agent' }))
    expect(await dialog.findByText(instruction)).toBeTruthy()
    expect(call).not.toHaveBeenCalledWith('openExternalBot', expect.anything())
    fireEvent.click(dialog.getByRole('button', { name: '复制指令' }))
    expect(await dialog.findByRole('button', { name: '已复制' })).toBeTruthy()
    expect(writeText).toHaveBeenCalledExactlyOnceWith(instruction)
    fireEvent.click(dialog.getByRole('radio', { name: 'WorkBuddy' }))
    expect(dialog.getByRole('button', { name: '复制指令' })).toBeTruthy()
    fireEvent.click(dialog.getByRole('button', { name: '打开 WorkBuddy' }))
    expect(await dialog.findByText(/在 WorkBuddy 的对话输入框粘贴/)).toBeTruthy()
    expect(call).toHaveBeenLastCalledWith('openExternalBot', { host: 'workbuddy' })
    expect(writeText).toHaveBeenCalledTimes(1)
  } finally {
    if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard)
    else Reflect.deleteProperty(navigator, 'clipboard')
  }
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

  const first = render(<MyBotsPage />)
  await screen.findByRole('heading', { name: '客户端 Agent' })
  const form = openDraft()
  fireEvent.change(form.getByLabelText('Agent 名称'), { target: { value: '销售分析' } })
  fireEvent.change(form.getByLabelText('主要负责工作'), { target: { value: '分析月度销售变化' } })
  fireEvent.change(form.getByLabelText('具体工作要求'), { target: { value: '按产品和月份汇总' } })
  fireEvent.click(form.getByRole('button', { name: '保存本机草稿' }))
  expect(screen.getByText('共 1 个')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /销售分析/ })).toBeNull()
  first.unmount()

  render(<MyBotsPage />)
  await screen.findByRole('heading', { name: '客户端 Agent' })
  const recovered = openDraft()
  expect((recovered.getByLabelText('Agent 名称') as HTMLInputElement).value).toBe('销售分析')
  fireEvent.click(recovered.getByRole('button', { name: '取消' }))

  accountId = 'different-draft-owner'
  await act(async () => { window.dispatchEvent(new Event(marketSessionChanged)) })
  await screen.findByRole('heading', { name: '客户端 Agent' })
  expect((openDraft().getByLabelText('Agent 名称') as HTMLInputElement).value).toBe('')
  expect(call.mock.calls.every(([action]) => action === 'accountProfile' || action === 'linkedAgents')).toBe(true)
})

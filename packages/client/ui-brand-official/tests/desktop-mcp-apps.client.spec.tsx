// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { DesktopMcpApplicationView } from '@deepseek-ai/dsh-api-remotes/client'
import { DesktopMcpApps, type DesktopMcpRemote } from '../src/client/DesktopMcpApps.tsx'
import { taskFlowZh } from './task-flow-locale.client.ts'

afterEach(cleanup)

it.each(['none', 'oauth', 'existing'] as const)('handles %s application results after risk confirmation and verification', async (scenario) => {
  const auth = scenario === 'none' ? 'none' : 'oauth'
  const app: DesktopMcpApplicationView = {
    id: 'sprix-app-search', name: '资料搜索', description: '查研发资料',
    auth, status: scenario === 'existing' ? 'waiting-credentials' as const : 'connected' as const,
    canReauthorize: scenario === 'existing', toolCount: 2,
  }
  const remote: DesktopMcpRemote = {
    desktopApplications: vi.fn<DesktopMcpRemote['desktopApplications']>()
      .mockResolvedValueOnce({ ok: true, value: [] })
      .mockResolvedValue({ ok: true, value: [app] }),
    completeDesktopMcpAuthorization: vi.fn<DesktopMcpRemote['completeDesktopMcpAuthorization']>()
      .mockResolvedValue({ ok: true, value: { kind: 'saved', app } }),
    cancelDesktopMcpAuthorization: vi.fn<DesktopMcpRemote['cancelDesktopMcpAuthorization']>()
      .mockResolvedValue({ ok: true, value: undefined }),
    reauthorizeDesktopMcpApplication: vi.fn(),
    restart: vi.fn(),
    connectDesktopApplication: vi.fn<DesktopMcpRemote['connectDesktopApplication']>()
      .mockResolvedValue({ ok: true, value: scenario === 'oauth'
        ? { kind: 'authorize', id: 'attempt', url: 'https://example.test/authorize' }
        : { kind: scenario === 'existing' ? 'existing' : 'saved', app } }),
  }
  render(<DesktopMcpApps t={taskFlowZh} remote={remote} onBack={vi.fn()}/>)
  expect(await screen.findByRole('heading', { name: '还没有连接应用' })).toBeTruthy()
  expect(screen.queryByRole('searchbox')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '连接应用' }))
  fireEvent.click(screen.getByText('添加自定义 MCP 服务器', { exact: true }))
  fireEvent.change(screen.getByLabelText('名称'), { target: { value: app.name } })
  fireEvent.change(screen.getByLabelText('描述'), { target: { value: app.description } })
  fireEvent.change(screen.getByLabelText('服务器 URL'), { target: { value: 'https://example.test/mcp' } })
  fireEvent.change(screen.getByLabelText('身份验证方式'), { target: { value: auth } })
  const submit = screen.getByRole('button', { name: '连接并保存' })
  expect((submit as HTMLButtonElement).disabled).toBe(true)
  expect(remote.connectDesktopApplication).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(submit)
  if (scenario === 'oauth') {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    try {
      const authorize = await screen.findByRole('link', { name: '打开授权页面' })
      expect(remote.completeDesktopMcpAuthorization).not.toHaveBeenCalled()
      fireEvent.click(authorize)
      expect(open).toHaveBeenCalledWith('https://example.test/authorize', '_blank', 'noopener,noreferrer')
      expect(remote.completeDesktopMcpAuthorization).toHaveBeenCalledWith('attempt', expect.any(AbortSignal))
    } finally { open.mockRestore() }
  }
  if (scenario === 'existing') {
    const detail = within(await screen.findByRole('dialog', { name: app.name }))
    expect(detail.getByText(/正在查看已有应用/)).toBeTruthy()
    expect(detail.getByText('需要重新授权')).toBeTruthy()
    expect(detail.getByRole('button', { name: '重新授权' })).toBeTruthy()
    expect(remote.completeDesktopMcpAuthorization).not.toHaveBeenCalled()
    expect(remote.reauthorizeDesktopMcpApplication).not.toHaveBeenCalled()
  } else {
    expect(await screen.findByText('已连接 · 2 个工具')).toBeDefined()
  }
  expect(remote.connectDesktopApplication).toHaveBeenCalledWith(expect.objectContaining({
    name: app.name, url: 'https://example.test/mcp', riskConfirmed: true,
  }), expect.any(AbortSignal))
})

it('offers reauthorization on the saved application and uses its original ID', async () => {
  const app = {
    id: 'sprix-app-expired', name: '团队文档', description: '搜索资料',
    auth: 'oauth' as const, status: 'waiting-credentials' as const, canReauthorize: true,
  }
  const remote: DesktopMcpRemote = {
    desktopApplications: vi.fn<DesktopMcpRemote['desktopApplications']>().mockResolvedValue({ ok: true, value: [app] }),
    connectDesktopApplication: vi.fn(),
    reauthorizeDesktopMcpApplication: vi.fn<DesktopMcpRemote['reauthorizeDesktopMcpApplication']>().mockResolvedValue({
      ok: true, value: { kind: 'authorize', id: 'reauth-attempt', url: 'https://example.test/authorize' },
    }),
    completeDesktopMcpAuthorization: vi.fn(),
    cancelDesktopMcpAuthorization: vi.fn<DesktopMcpRemote['cancelDesktopMcpAuthorization']>()
      .mockResolvedValue({ ok: true, value: undefined }),
    restart: vi.fn(),
  }
  render(<DesktopMcpApps t={taskFlowZh} remote={remote} onBack={vi.fn()}/>)
  fireEvent.click(await screen.findByRole('button', { name: '查看应用 团队文档' }))
  fireEvent.click(await screen.findByRole('button', { name: '重新授权' }))
  expect(screen.getByRole('heading', { name: '重新授权 · 团队文档' })).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: '开始重新授权' }))
  expect(await screen.findByRole('link', { name: '打开授权页面' })).toBeDefined()
  expect(remote.reauthorizeDesktopMcpApplication).toHaveBeenCalledWith(app.id, expect.any(AbortSignal))
  expect(remote.connectDesktopApplication).not.toHaveBeenCalled()
  const complete = Promise.withResolvers<Awaited<ReturnType<DesktopMcpRemote['completeDesktopMcpAuthorization']>>>()
  vi.mocked(remote.completeDesktopMcpAuthorization).mockReturnValue(complete.promise)
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  try {
    fireEvent.click(screen.getByRole('link', { name: '打开授权页面' }))
    fireEvent.click(screen.getByRole('link', { name: '重新打开授权页面' }))
    expect(remote.completeDesktopMcpAuthorization).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(remote.cancelDesktopMcpAuthorization).toHaveBeenCalledWith('reauth-attempt')
    expect(vi.mocked(remote.completeDesktopMcpAuthorization).mock.calls[0]?.[1]?.aborted).toBe(true)
    await act(async () => { complete.resolve({ ok: true, value: { kind: 'rejected', reason: 'oauth-required' } }) })
    expect(screen.queryByRole('dialog', { name: '重新授权 · 团队文档' })).toBeNull()
  } finally { open.mockRestore() }
})

it('keeps manual connection available after a first list failure and retries without resetting the form', async () => {
  const reload = Promise.withResolvers<Awaited<ReturnType<DesktopMcpRemote['desktopApplications']>>>()
  const remote: DesktopMcpRemote = {
    desktopApplications: vi.fn<DesktopMcpRemote['desktopApplications']>()
      .mockRejectedValueOnce(new Error('list unavailable'))
      .mockReturnValueOnce(reload.promise),
    connectDesktopApplication: vi.fn(), completeDesktopMcpAuthorization: vi.fn(),
    cancelDesktopMcpAuthorization: vi.fn(), reauthorizeDesktopMcpApplication: vi.fn(), restart: vi.fn(),
  }
  render(<DesktopMcpApps t={taskFlowZh} remote={remote} onBack={vi.fn()}/>)
  expect((await screen.findByRole('alert')).textContent).toBe('应用状态暂时无法读取')
  expect(screen.getByText('同一台电脑上的同账号 Agent 共用应用连接。')).toBeTruthy()
  expect(screen.queryByRole('heading', { name: '还没有连接应用' })).toBeNull()

  const retry = screen.getByRole('button', { name: '重试' })
  retry.focus()
  fireEvent.click(retry)
  expect(screen.getByRole('alert').textContent).toBe('应用状态暂时无法读取')
  const retrying = screen.getByRole('button', { name: '重试' })
  expect(document.activeElement).toBe(retrying)
  expect(retrying.getAttribute('aria-busy')).toBe('true')
  expect(retrying.getAttribute('aria-disabled')).toBe('true')
  fireEvent.click(retrying)
  expect(remote.desktopApplications).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('button', { name: '连接应用' }))
  fireEvent.click(screen.getByRole('button', { name: '添加自定义 MCP 服务器' }))
  const name = screen.getByLabelText<HTMLInputElement>('名称')
  name.focus()
  fireEvent.change(name, { target: { value: '保留草稿' } })
  await act(async () => { reload.resolve({ ok: true, value: [] }) })
  expect(name.value).toBe('保留草稿')
  expect(document.activeElement).toBe(name)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '连接并保存' }).disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  fireEvent.click(screen.getByRole('button', { name: '返回应用' }))
  expect(screen.getByRole('heading', { name: '还没有连接应用' })).toBeTruthy()
  expect(remote.connectDesktopApplication).not.toHaveBeenCalled()
})

it('hands focus to the recovered app controls when the retry buttons disappear', async () => {
  const failed: DesktopMcpApplicationView = {
    id: 'app', name: '团队资料', description: '查询文档', auth: 'none', status: 'failed',
  }
  const remote: DesktopMcpRemote = {
    desktopApplications: vi.fn<DesktopMcpRemote['desktopApplications']>()
      .mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ ok: true, value: [failed] })
      .mockResolvedValue({ ok: true, value: [{ ...failed, status: 'connected' }] }),
    connectDesktopApplication: vi.fn(), completeDesktopMcpAuthorization: vi.fn(),
    cancelDesktopMcpAuthorization: vi.fn(), reauthorizeDesktopMcpApplication: vi.fn(),
    restart: vi.fn<DesktopMcpRemote['restart']>().mockResolvedValue({ ok: true, value: undefined }),
  }
  render(<DesktopMcpApps t={taskFlowZh} remote={remote} onBack={vi.fn()}/>)
  const listRetry = await screen.findByRole('button', { name: '重试' })
  listRetry.focus()
  fireEvent.click(listRetry)
  const app = await screen.findByRole('button', { name: '查看应用 团队资料' })
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '连接应用' }))
  app.focus()
  fireEvent.click(app)
  const dialog = within(screen.getByRole('dialog', { name: '团队资料' }))
  const restart = dialog.getByRole('button', { name: '重试连接' })
  restart.focus()
  fireEvent.click(restart)
  await dialog.findByText('已连接', { selector: 'dd' })
  const close = dialog.getByRole('button', { name: '关闭应用详情' })
  await waitFor(() => expect(document.activeElement).toBe(close))
  for (const shiftKey of [false, true]) {
    expect(fireEvent.keyDown(close, { key: 'Tab', shiftKey })).toBe(false)
    expect(document.activeElement).toBe(close)
  }
  fireEvent.keyDown(close, { key: 'Escape' })
  expect(document.activeElement).toBe(app)
})

it('prefills the server catalog without starting a connection or accepting risk', async () => {
  const preset = { name: '本地演示', description: '读取演示数据', url: 'https://example.test/mcp', auth: 'oauth' }
  const remote: DesktopMcpRemote = {
    desktopApplications: vi.fn<DesktopMcpRemote['desktopApplications']>().mockResolvedValue({ ok: true, value: [] }),
    connectDesktopApplication: vi.fn(), completeDesktopMcpAuthorization: vi.fn(),
    cancelDesktopMcpAuthorization: vi.fn(), reauthorizeDesktopMcpApplication: vi.fn(), restart: vi.fn(),
  }
  vi.stubGlobal('sprixTestMarket', { call: async (name: string) => name === 'accountProfile'
    ? { id: 'owner' } : { applications: [preset] } })
  try {
    render(<DesktopMcpApps t={taskFlowZh} remote={remote} onBack={vi.fn()}/>)
    fireEvent.click(await screen.findByRole('button', { name: '连接应用' }))
    fireEvent.click(await screen.findByRole('button', { name: '查看并连接' }))
    expect(screen.getByLabelText('服务器 URL')).toHaveProperty('value', preset.url)
    expect(screen.getByRole('button', { name: '连接并保存' })).toHaveProperty('disabled', true)
    expect(remote.connectDesktopApplication).not.toHaveBeenCalled()
  } finally { vi.unstubAllGlobals() }
})

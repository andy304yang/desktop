// @vitest-environment jsdom
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-ui-renderer/src/client/bind.ts'
import type { createOrderGuideStore } from '../src/client/FirstOrder.tsx'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { apply, inject } from '../src/client/index.ts'
import { OfficialBrandMark } from '../src/client/Brand.tsx'
import { WorkspaceHeroActions, WorkspaceReceivingStatus, WorkspaceRunStatus } from '../src/client/HomeWorkspace.tsx'
import { en, zh, type TaskFlowTranslate } from '../src/client/locales.ts'
import { marketSessionChanged } from '../src/client/MarketBridge.ts'
import { apply as hostApply } from '../src/index.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const HOLES = [
  'sidebar.brand.mark',
  'conversation.hero.brand.mark',
] as const

const HERO_FRAME = 'conversation.hero.frame'
const t: TaskFlowTranslate = key => zh[key]
type MainProps = Pick<PropsRuntime<'main'>, 'useRemoteAccess'> & { t: TaskFlowTranslate }

async function bench(declare = true) {
  const ctx = new Context()
  ctx.provide('locale', { register: () => () => {} } as never)
  await ctx.plugin(SlotRegistry).await()
  const slots = ctx.get('slots') as SlotRegistry
  const declareHoles = () => slots.register({
    name: 'root',
    children: Object.fromEntries([...HOLES, HERO_FRAME, 'sidebar.brand.name', 'main', 'shell.overlay'].map(name => [name, {
      kind: name === 'shell.overlay' ? 'list' : name === HERO_FRAME ? 'hoc' : name === 'main' ? 'keyed' : 'single',
      scope: 'root',
    }])),
  } as never, () => null)
  const disposeHoles = declare ? declareHoles() : undefined
  return { ctx, slots, declareHoles, disposeHoles }
}

describe('official browser-brand plugin', () => {
  it('keeps the host Loader entry inert', () => {
    expect(hostApply).not.toThrow()
  })

  it('keeps MCP optional for workbench panels', async () => {
    vi.stubGlobal('sprixTestMarket', { call: async (action: string) => action === 'accountProfile' ? { id: 'owner' } : [] })
    const { ctx, slots } = await bench()
    // The aggregate remote proxy rejects undeclared namespace property reads.
    ctx.provide('remote', { get mcpManager() { throw new Error('undeclared remote namespace access') } } as never)
    await ctx.plugin({ inject, apply }).await()
    const Main = slots.entries('main').find(entry => entry.options.key === 'sprix-bots')?.component as (props: MainProps) => React.JSX.Element
    const view = render(<Main t={t} useRemoteAccess={() => true} />)
    fireEvent.click(await view.findByRole('button', { name: /闪电 AI/ }))
    expect(view.getByRole('heading', { name: '闪电 AI' })).toBeTruthy()
    expect(view.queryByRole('button', { name: '应用管理' })).toBeNull()
  })

  it.each([
    { page: 'sprix-bots', label: zh['agent.startChat'] },
    { page: 'sprix-records', label: zh['records.startTask'] },
  ])('shows the $page chat entry only with session creation access', async ({ page, label }) => {
    vi.stubGlobal('sprixTestMarket', { call: async (action: string) => action === 'accountProfile' ? { id: 'owner' } : [] })
    const { ctx, slots } = await bench()
    const startSession = vi.fn()
    ctx.provide('uiWorkspace', { startSession } as never)
    await ctx.plugin({ inject, apply }).await()
    const Main = slots.entries('main').find(entry => entry.options.key === page)?.component as (props: MainProps) => React.JSX.Element
    const access = vi.fn<MainProps['useRemoteAccess']>().mockReturnValue(false)
    const view = render(<Main t={t} useRemoteAccess={access} />)

    if (page === 'sprix-bots') {
      fireEvent.click(await view.findByRole('button', { name: /^闪电 AI/ }))
      await view.findByRole('heading', { name: '闪电 AI' })
    } else {
      await view.findByRole('heading', { name: '暂无发布记录' })
    }
    expect(access).toHaveBeenCalledWith('session/create')
    expect(view.queryByRole('button', { name: label })).toBeNull()
    access.mockReturnValue(true)
    view.rerender(<Main t={t} useRemoteAccess={access} />)
    fireEvent.click(view.getByRole('button', { name: label }))
    expect(startSession).toHaveBeenCalledOnce()
  })

  function shortcuts(draft: string, attachments: string[] = []) {
    const inputActions = {
      captureInsertion: vi.fn(() => ({ start: 3, end: 7, draftRev: 11 })),
      insertText: vi.fn(),
      setDraft: vi.fn(),
      removeAttachment: vi.fn(),
      submit: vi.fn(),
    }
    const props = {
      inputActions,
      t,
      useInput: (select: (state: object) => unknown) => select({ draft, attachmentIds: attachments, draftRev: 11, phase: 'plain' }),
    } as unknown as Parameters<typeof WorkspaceHeroActions>[0]
    return { ...render(<WorkspaceHeroActions {...props} />), inputActions }
  }

  it('creates a personal profile only on explicit draft confirmation and never sends the draft', async () => {
    vi.stubGlobal('sprixTestMarket', { call: async () => ({ id: 'chat-owner' }) })
    const view = shortcuts('创建 Agent：账单助手\n职责：汇总明细\n要求：按月汇总')
    fireEvent.click(view.getByRole('button', { name: '创建本机 Agent' }))
    await view.findByText(/已创建本机 Agent/)
    expect(view.inputActions.setDraft).toHaveBeenCalledWith('')
    expect(view.inputActions.submit).not.toHaveBeenCalled()
  })

  it('inserts a delegation prefix before the existing draft without replacing its references or attachments', () => {
    const view = shortcuts('整理资料和 @相关文件', ['attachment'])
    expect(view.getByRole('heading', { name: '你想完成什么？' })).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: '委托其他 Agent' }))
    expect(view.inputActions.insertText).toHaveBeenCalledExactlyOnceWith('请委托其他 Bot 执行：', {
      start: 0, end: 0, draftRev: 11,
    })
    expect(view.inputActions.setDraft).not.toHaveBeenCalled()
    expect(view.inputActions.removeAttachment).not.toHaveBeenCalled()
    expect(view.inputActions.submit).not.toHaveBeenCalled()
  })

  it('shows the selected conversation’s live status and prioritizes an unanswered request', () => {
    type Props = Parameters<typeof WorkspaceRunStatus>[0]
    type Snapshot = Parameters<Parameters<Props['useSessionStatus']>[0]>[0]
    const sessionId = 'current' as Props['sessionId']
    let state: Snapshot = new Map()
    const useSessionStatus: Props['useSessionStatus'] = select => select(state)
    const props = { sessionId, useSessionStatus, t } as Props
    const view = render(<WorkspaceRunStatus {...props} />)
    expect(view.queryByRole('status')).toBeNull()

    state = new Map([[sessionId, { running: true, pendingInteraction: undefined, completionUnread: false }]])
    view.rerender(<WorkspaceRunStatus {...props} />)
    expect(view.getByRole('status').textContent).toBe('处理中')

    state = new Map([[sessionId, {
      running: true, pendingInteraction: { sessionId, key: 'request', kind: 'test' } as never, completionUnread: false,
    }]])
    view.rerender(<WorkspaceRunStatus {...props} />)
    expect(view.getByRole('status').textContent).toBe('需要你操作')
    view.rerender(<WorkspaceRunStatus {...props} t={key => en[key]} />)
    expect(view.getByRole('status').textContent).toBe('Action needed')

    state = new Map([[sessionId, { running: false, pendingInteraction: undefined, completionUnread: false }]])
    view.rerender(<WorkspaceRunStatus {...props} />)
    expect(view.queryByRole('status')).toBeNull()
  })

  it('previews the market grant before approving and leaves the draft intact', async () => {
    const call = vi.fn(async (action: string) => {
      if (action === 'agentPreview') return { previewId: 'grant', replacementRequired: true, nickname: '测试用户' }
      if (action === 'agentApprove') return { authorized: true }
      return {}
    })
    vi.stubGlobal('sprixTestMarket', { call })
    const view = shortcuts('草稿')
    fireEvent.click(view.getByRole('button', { name: '连接市场' }))
    const approve = await view.findByRole('button', { name: '替换并授权' })
    expect(call.mock.calls.some(([action]) => action === 'agentApprove')).toBe(false)
    fireEvent.click(approve)
    await view.findByText('市场已连接')
    expect(view.getByText(/能力测评.*确认后才报价/)).toBeTruthy()
    expect(call).toHaveBeenCalledWith('agentApprove', { previewId: 'grant', replace: 'yes' })
    expect(view.inputActions.setDraft).not.toHaveBeenCalled()
    expect(view.inputActions.submit).not.toHaveBeenCalled()
  })

  it('switches to manual delivery without starting a listener', () => {
    const view = shortcuts('开启自动接单并自动交付')
    fireEvent.click(view.getByRole('button', { name: '改为仅监听，手动交付' }))
    expect(view.inputActions.setDraft).toHaveBeenCalledExactlyOnceWith('开启接单，仅监听')
    expect(view.inputActions.submit).not.toHaveBeenCalled()
  })

  it('queries an unverified receiving state and asks before replacing an existing draft', () => {
    const view = shortcuts('仍在编辑的草稿', ['attachment'])
    fireEvent.click(view.getByRole('button', { name: '查询接单状态' }))
    expect(view.getByRole('dialog', { name: '替换当前草稿？' })).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: '继续编辑原草稿' }))
    expect(view.inputActions.setDraft).not.toHaveBeenCalled()
    expect(view.inputActions.removeAttachment).not.toHaveBeenCalled()
    fireEvent.click(view.getByRole('button', { name: '查询接单状态' }))
    fireEvent.click(view.getByRole('button', { name: '替换草稿' }))
    expect(view.inputActions.removeAttachment).toHaveBeenCalledExactlyOnceWith('attachment')
    expect(view.inputActions.setDraft).toHaveBeenCalledExactlyOnceWith('帮我查询自动接单')
    expect(view.inputActions.submit).not.toHaveBeenCalled()
  })

  it('brands the sidebar and blank home while keeping the local version badge', async () => {
    vi.stubEnv('DSH_CLIENT_BUILD_PROFILE', 'local')
    const subject = await bench()
    await subject.ctx.plugin({ inject, apply }).await()
    expect(subject.slots.entries('sidebar.brand.mark')).toHaveLength(1)
    expect(subject.slots.entries('sidebar.brand.name')).toHaveLength(0)
    expect(subject.slots.entries('conversation.hero.brand.mark')).toHaveLength(1)
    expect(subject.slots.entries(HERO_FRAME)).toHaveLength(0)
  })

  it('opens an order in the current chat sidebar and ignores requests from other chats', async () => {
    vi.stubGlobal('sprixTestMarket', { call: vi.fn() })
    const { ctx } = await bench()
    const openTab = vi.fn()
    const register = vi.fn(() => () => {})
    ctx.provide('sidebarRight', { openTab, mounted: { getSnapshot: () => 'current-chat' } } as never)
    ctx.provide('sidebarRightTabs', { register } as never)
    const fiber = ctx.plugin({ inject, apply })
    await fiber.await()
    expect(register).toHaveBeenCalledWith(expect.objectContaining({ kind: 'sprix-chat-task-detail' }))
    const order = { accountId: 'publisher', recordId: '12345678-1234-1234-1234-123456789abc' }
    for (const sessionId of ['another-chat', 'current-chat']) {
      window.dispatchEvent(new CustomEvent('sprix:open-chat-task', { detail: { ...order, sessionId } }))
    }
    expect(openTab).toHaveBeenCalledExactlyOnceWith('sprix-chat-task-detail', { params: order })
    await fiber.dispose()
  })

  it('fills declarations before or after apply and removes every occupant on teardown', async () => {
    vi.stubEnv('DSH_CLIENT_BUILD_PROFILE', 'official')
    const before = await bench()
    const fiber = before.ctx.plugin({ inject, apply })
    await fiber.await()
    for (const hole of HOLES) expect(before.slots.entries(hole)).toHaveLength(1)

    before.disposeHoles?.()
    for (const hole of HOLES) expect(before.slots.entries(hole)).toHaveLength(0)
    before.declareHoles()
    await Promise.resolve()
    for (const hole of HOLES) expect(before.slots.entries(hole)).toHaveLength(1)

    await fiber.dispose()
    for (const hole of HOLES) expect(before.slots.entries(hole)).toHaveLength(0)

    const after = await bench(false)
    await after.ctx.plugin({ inject, apply }).await()
    for (const hole of HOLES) expect(after.slots.entries(hole)).toHaveLength(0)
    after.declareHoles()
    await Promise.resolve()
    for (const hole of HOLES) expect(after.slots.entries(hole)).toHaveLength(1)
  })

  it('shares one visible-window refresh across receiving status consumers', async () => {
    vi.useFakeTimers()
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    const call = vi.fn()
      .mockResolvedValueOnce({ acceptingEnabled: false })
      .mockResolvedValueOnce({ acceptingEnabled: true, points: 0 })
      .mockResolvedValueOnce({ acceptingEnabled: true, points: 10 })
      .mockResolvedValueOnce({ acceptingEnabled: true })
    vi.stubGlobal('sprixTestMarket', { call })

    try {
      const view = render(<><WorkspaceReceivingStatus t={t} wide /><WorkspaceReceivingStatus t={t} wide={false} /></>)
      await act(async () => { await Promise.resolve() })
      expect(call).toHaveBeenCalledExactlyOnceWith('agentParticipation')
      expect(view.getAllByRole('status', { name: '未开启接单' })).toHaveLength(2)

      await act(async () => { await vi.advanceTimersByTimeAsync(6_000) })
      expect(call).toHaveBeenCalledTimes(2)
      expect(view.getAllByRole('status', { name: '余额不足无法正常接单' })).toHaveLength(2)
      expect(view.container.querySelectorAll('[data-state="insufficient"]')).toHaveLength(2)

      await act(async () => { await vi.advanceTimersByTimeAsync(6_000) })
      expect(view.getAllByRole('status', { name: '接单中' })).toHaveLength(2)
      await act(async () => { await vi.advanceTimersByTimeAsync(6_000) })
      expect(view.getAllByRole('status', { name: '接单已开启，余额待核实' })).toHaveLength(2)

      view.unmount()
      await vi.advanceTimersByTimeAsync(6_000)
      expect(call).toHaveBeenCalledTimes(4)
    } finally {
      vi.useRealTimers()
    }
  })

  it('clears the previous account’s receiving state and ignores a late response', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    const late = Promise.withResolvers<{ acceptingEnabled: boolean }>()
    const next = Promise.withResolvers<{ acceptingEnabled: boolean }>()
    const call = vi.fn()
      .mockResolvedValueOnce({ acceptingEnabled: true, points: 1 })
      .mockReturnValueOnce(late.promise)
      .mockReturnValueOnce(next.promise)
    vi.stubGlobal('sprixTestMarket', { call })
    const view = render(<WorkspaceReceivingStatus t={t} wide />)
    await view.findByRole('status', { name: '接单中' })
    act(() => { window.dispatchEvent(new Event('focus')) })
    expect(call).toHaveBeenCalledTimes(2)
    act(() => { window.dispatchEvent(new Event(marketSessionChanged)) })
    expect(view.getByRole('status', { name: '接单状态待确认' })).toBeTruthy()
    expect(call).toHaveBeenCalledTimes(3)
    await act(async () => { next.resolve({ acceptingEnabled: false }) })
    expect(view.getByRole('status', { name: '未开启接单' })).toBeTruthy()
    await act(async () => { late.resolve({ acceptingEnabled: true }) })
    expect(view.getByRole('status', { name: '未开启接单' })).toBeTruthy()
    expect(call).toHaveBeenCalledTimes(3)
  })

  it('renders the website mark at both requested sizes', () => {
    const mark = render(<OfficialBrandMark size={34} />)
    const icon = mark.container.querySelector('svg[data-product-brand-mark]')
    expect(icon?.getAttribute('width')).toBe('34')
    expect(icon?.getAttribute('height')).toBe('34')
    const gradient = icon?.querySelector('linearGradient')?.id
    expect(gradient).toBeTruthy()
    expect(icon?.querySelector('path')?.getAttribute('fill')).toBe(`url(#${gradient})`)
    mark.rerender(<OfficialBrandMark size={24} />)
    expect(icon?.getAttribute('width')).toBe('24')
    expect(icon?.getAttribute('height')).toBe('24')
  })
})

function desktopEntries(slots: SlotRegistry) {
  const overlay = slots.entries('shell.overlay').find(entry => entry.options.id === 'sprix-login')!
  const workspace = slots.entries('main').find(entry => entry.options.key === 'sprix-workbench')!
  expect(overlay.store).toBe(workspace.store)
  const store = (overlay.store as ReturnType<typeof createOrderGuideStore>).create()
  const shared = { useStore: bindSnapshotSelector(store), actions: store.actions }
  const injected = overlay.inject!() as {
    hooks: { loginScheme: { subscribe: (notify: () => void) => () => void; getSnapshot: () => 'light' | 'dark' | undefined } }
    setScheme: (scheme: 'light' | 'dark') => void
  }
  const theme = { useLoginScheme: bindSnapshotSelector(injected.hooks.loginScheme), setScheme: injected.setScheme }
  const Overlay = overlay.component as React.ComponentType<typeof shared & typeof theme & { t: TaskFlowTranslate }>
  const Workspace = workspace.component as React.ComponentType<typeof shared & MainProps>
  return {
    Login: () => <Overlay {...shared} {...theme} t={t} />,
    Main: () => <Workspace {...shared} t={t} useRemoteAccess={() => false} />,
  }
}

it.each([
  { blank: true, draft: '', panel: undefined, opens: true },
  { blank: false, draft: '', panel: undefined, opens: false },
  { blank: true, draft: '保留草稿', panel: undefined, opens: false },
  { blank: true, draft: '', panel: 'sprix-market', opens: false },
])('chooses the signed-in landing panel after session restoration %j', async ({ blank, draft, panel, opens }) => {
  const { ctx, slots } = await bench()
  const selectPanel = vi.fn()
  const checked = vi.fn()
  vi.stubGlobal('sprixTestMarket', { call: async (action: string) => action === 'session' ? true : checked() })
  ctx.provide('layout', { panelInfo: { getSnapshot: () => ({ activePanelId: panel }) }, selectPanel } as never)
  ctx.provide('sessions', { list: { getSnapshot: () => ({ byId: { restored: { id: 'restored', blank } } }) } } as never)
  ctx.provide('uiSession', { adapter: { current: { getSnapshot: () => ({ key: 'restored', hooks: {
    input: { getSnapshot: () => ({ draft, phase: 'plain', attachmentIds: [] }) },
  } }) } } } as never)
  await ctx.plugin({ inject, apply }).await()
  const { Login } = desktopEntries(slots)
  await act(async () => { render(<Login />) })
  expect(checked).toHaveBeenCalled()
  if (opens) expect(selectPanel).toHaveBeenCalledExactlyOnceWith('sprix-workbench')
  else expect(selectPanel).not.toHaveBeenCalled()
})

it.each([false, true])('merges delayed automatic onboarding with the manual example (dismissed %s)', async (dismissed) => {
  const { ctx, slots } = await bench()
  let release!: (id: string) => void
  const reservation = new Promise<string>((resolve) => { release = resolve })
  const call = vi.fn(async (action: string) => {
    if (action === 'session') return true
    if (action === 'gettingStarted') return reservation
    if (action === 'accountProfile') return { id: 'owner' }
    if (action === 'accepted') return []
  })
  vi.stubGlobal('sprixTestMarket', { call })
  await ctx.plugin({ inject, apply }).await()
  const { Login, Main } = desktopEntries(slots)
  const show = HTMLDialogElement.prototype.showModal
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  try {
    const view = render(<><Login /><Main /></>)
    fireEvent.click(await view.findByText('查看接单示例'))
    fireEvent.click(view.getByText('查看交付作品'))
    if (dismissed) fireEvent.click(view.getByText('跳过'))
    await act(async () => { release('reservation') })
    expect(view.queryAllByRole('dialog')).toHaveLength(dismissed ? 0 : 1)
    expect(!!view.queryByText('查看验收结果')).toBe(!dismissed)
    expect(call.mock.calls.filter(([action]) => action === 'gettingStartedShown')).toHaveLength(1)
  } finally {
    HTMLDialogElement.prototype.showModal = show
  }
})

it('switches the installed theme from the login overlay without requiring an injected property', async () => {
  const { ctx, slots } = await bench()
  vi.stubGlobal('sprixTestMarket', { call: async () => false })
  let colorScheme = 'light'
  const setTheme = vi.fn((value: string) => {
    colorScheme = value
    ctx.emit('theme/change', { active: { colorScheme } } as never)
  })
  ctx.provide('theme', { getTheme: () => ({ active: { colorScheme } }), setTheme } as never)
  await ctx.plugin({ inject, apply }).await()
  const { Login } = desktopEntries(slots)
  const view = render(<Login />)
  fireEvent.click(await view.findByLabelText('切换到深色模式'))
  expect(setTheme).toHaveBeenCalledWith('dark')
  fireEvent.click(await view.findByLabelText('切换到浅色模式'))
  expect(setTheme).toHaveBeenCalledWith('light')
})

it.each(['preview', 'chat', 'interaction', 'retry'] as const)('respects work already in progress and records a shown example (%s)', async (scenario) => {
  const { ctx, slots } = await bench()
  let panel = 'sprix-workbench'
  ctx.provide('layout', { panelInfo: { getSnapshot: () => ({ activePanelId: panel }) } } as never)
  let release!: (id: string) => void
  const reservation = new Promise<string>((resolve) => { release = resolve })
  let acknowledgements = 0
  const call = vi.fn(async (action: string) => {
    if (action === 'session') return true
    if (action === 'gettingStarted') return reservation
    if (action === 'gettingStartedShown' && ++acknowledgements === 1 && scenario === 'retry') throw new Error('offline')
    if (action === 'accountProfile') return { id: 'owner' }
    if (action === 'accepted') return []
  })
  vi.stubGlobal('sprixTestMarket', { call })
  await ctx.plugin({ inject, apply }).await()
  const { Login, Main } = desktopEntries(slots)
  const show = HTMLDialogElement.prototype.showModal
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  try {
    const view = render(<><Login /><Main /></>)
    const manual = await view.findByText('查看接单示例')
    const preview = document.createElement('dialog')
    if (scenario === 'preview') {
      view.container.append(preview)
      preview.showModal()
    }
    if (scenario === 'chat') panel = ''
    if (scenario === 'interaction') fireEvent.keyDown(window, { key: 'Tab' })
    await act(async () => { release('reservation') })
    if (scenario === 'retry') {
      fireEvent.click(view.getByText('跳过'))
      expect(acknowledgements).toBe(1)
    } else {
      expect(view.queryByText('跳过')).toBeNull()
      expect(acknowledgements).toBe(0)
    }
    preview.remove()
    panel = 'sprix-workbench'
    fireEvent.click(manual)
    await view.findByText('跳过')
    expect(acknowledgements).toBe(scenario === 'retry' ? 2 : 1)
    await act(async () => { window.dispatchEvent(new Event('online')) })
    expect(acknowledgements).toBe(scenario === 'retry' ? 2 : 1)
    expect(call).toHaveBeenCalledWith('gettingStartedShown', { sessionId: 'reservation' })
  } finally {
    HTMLDialogElement.prototype.showModal = show
  }
})

it.each(['reject', 'resolve', 'unmount'] as const)('coalesces recovery while a welcome receipt is pending (%s)', async (outcome) => {
  const { ctx, slots } = await bench()
  ctx.provide('layout', { panelInfo: { getSnapshot: () => ({ activePanelId: 'sprix-workbench' }) } } as never)
  let finish!: () => void
  let requests = 0
  const call = vi.fn(async (action: string) => {
    if (action === 'session') return true
    if (action === 'gettingStarted') return 'reservation'
    if (action === 'gettingStartedShown' && ++requests === 1) {
      await new Promise<void>((resolve) => { finish = resolve })
      if (outcome !== 'resolve') throw new Error('offline')
    }
  })
  vi.stubGlobal('sprixTestMarket', { call })
  await ctx.plugin({ inject, apply }).await()
  const { Login } = desktopEntries(slots)
  const show = HTMLDialogElement.prototype.showModal
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  try {
    const view = render(<Login />)
    await view.findByText('跳过')
    window.dispatchEvent(new Event('online'))
    window.dispatchEvent(new Event('online'))
    expect(requests).toBe(1)
    if (outcome === 'unmount') view.unmount()
    await act(async () => { finish() })
    expect(requests).toBe(outcome === 'reject' ? 2 : 1)
  } finally {
    HTMLDialogElement.prototype.showModal = show
  }
})

it.each(['manual', 'online', 'pending'] as const)('records a manual example after an initial reservation failure (%s)', async (recovery) => {
  const { ctx, slots } = await bench()
  ctx.provide('layout', { panelInfo: { getSnapshot: () => ({ activePanelId: 'sprix-workbench' }) } } as never)
  let requests = 0
  let fail!: () => void
  const call = vi.fn(async (action: string) => {
    if (action === 'session') return true
    if (action === 'accountProfile') return { id: 'owner' }
    if (action === 'accepted') return []
    if (action === 'gettingStarted') {
      if (++requests === 1 && recovery === 'pending') await new Promise<void>((resolve) => { fail = resolve })
      if (requests === 1 || (recovery === 'online' && requests === 2)) throw new Error('offline')
      return 'reservation'
    }
  })
  vi.stubGlobal('sprixTestMarket', { call })
  await ctx.plugin({ inject, apply }).await()
  const { Login, Main } = desktopEntries(slots)
  const show = HTMLDialogElement.prototype.showModal
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  try {
    const view = render(<><Login /><Main /></>)
    const manual = await view.findByText('查看接单示例')
    await act(async () => { fireEvent.click(manual) })
    fireEvent.click(await view.findByText('跳过'))
    await act(async () => {
      if (recovery === 'pending') fail()
      if (recovery === 'online') window.dispatchEvent(new Event('online'))
    })
    expect(call).toHaveBeenCalledWith('gettingStartedShown', { sessionId: 'reservation' })
    await act(async () => { window.dispatchEvent(new Event('online')) })
    expect(call.mock.calls.filter(([name]) => name === 'gettingStartedShown')).toHaveLength(1)
    expect(view.queryByText('跳过')).toBeNull()
  } finally {
    HTMLDialogElement.prototype.showModal = show
  }
})

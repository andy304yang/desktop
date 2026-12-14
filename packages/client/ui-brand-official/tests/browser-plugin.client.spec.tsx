// @vitest-environment jsdom
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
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
    children: Object.fromEntries([...HOLES, HERO_FRAME, 'sidebar.brand.name', 'main'].map(name => [name, {
      kind: name === HERO_FRAME ? 'hoc' : name === 'main' ? 'keyed' : 'single',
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
    expect(call).toHaveBeenCalledWith('agentApprove', { previewId: 'grant', replace: 'yes' })
    expect(view.inputActions.setDraft).not.toHaveBeenCalled()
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
      const view = render(<><WorkspaceReceivingStatus wide /><WorkspaceReceivingStatus wide={false} /></>)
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
    const view = render(<WorkspaceReceivingStatus wide />)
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

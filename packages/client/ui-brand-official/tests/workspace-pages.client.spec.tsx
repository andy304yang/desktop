// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { WorkspacePage, workspacePages } from '../src/client/WorkspacePages.tsx'
import { zh, type TaskFlowTranslate } from '../src/client/locales.ts'

const t: TaskFlowTranslate = key => zh[key]
const externalSkillsPage = workspacePages.find(page => page.id === 'sprix-skills')!

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it.each([
  { id: 'sprix-discovery', title: '发现 Agent', unavailable: '目录暂未开放', label: '前往我的 Agent', destination: 'sprix-bots' },
  { id: 'sprix-market', title: '任务大厅', unavailable: '暂未开放', label: '查看任务记录', destination: 'sprix-records' },
])('shows the real availability and working navigation for $title', ({ id, title, unavailable, label, destination }) => {
  const navigate = vi.fn()
  render(<WorkspacePage page={workspacePages.find(page => page.id === id)!} onNavigate={navigate} t={t}/>)
  expect(screen.getByRole('heading', { level: 1, name: title })).toBeTruthy()
  expect(screen.getByRole('heading', { name: unavailable })).toBeTruthy()
  expect(screen.queryByRole('searchbox')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: label }))
  expect(navigate).toHaveBeenCalledExactlyOnceWith(destination)
})

it.each(workspacePages)('keeps window dragging outside the scrollable content of $label', (page) => {
  const { container } = render(<WorkspacePage page={page} t={t}/>)
  const content = screen.getByRole('main')
  const strip = container.querySelector('[data-window-drag]')
  expect(strip).not.toBeNull()
  expect(strip?.getAttribute('aria-hidden')).toBe('true')
  expect(strip?.contains(content)).toBe(false)
  expect(content.querySelector('[data-window-drag]')).toBeNull()
  expect(strip?.parentElement).toBe(content.parentElement?.parentElement)
})

it.each(workspacePages)('keeps one title for $label in the sticky toolbar outside any additional heading wrapper', (page) => {
  document.documentElement.setAttribute('data-sprix-desktop', '')
  try {
    render(<WorkspacePage page={page} t={t}/>)
    const main = screen.getByRole('main')
    const toolbar = main.querySelector('[data-window-drag]')
    expect(toolbar?.parentElement?.closest('header')).toBeNull()
    const heading = screen.getByRole('heading', { level: 1, name: page.label })
    expect(toolbar?.contains(heading)).toBe(true)
    expect(within(main).getAllByText(page.label)).toHaveLength(1)
  } finally {
    document.documentElement.removeAttribute('data-sprix-desktop')
  }
})

it('filters the real grouped scan by name or source and recovers from no matches', async () => {
  vi.stubGlobal('sprixSkills', { list: vi.fn().mockResolvedValue([
    { source: 'Codex', names: ['visual-review', 'release-check'] },
    { source: 'WorkBuddy', names: ['onboarding'] },
  ]) })
  render(<WorkspacePage page={externalSkillsPage} t={t}/>)
  const search = await screen.findByRole('searchbox', { name: '搜索外部技能' })
  const workBuddy = screen.getByRole('button', { name: 'WorkBuddy' })
  fireEvent.click(workBuddy)
  expect(workBuddy.getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByText('onboarding')).toBeTruthy()
  expect(screen.queryByText('visual-review')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: zh['skills.allSources'] }))
  fireEvent.change(search, { target: { value: 'CODEX' } })
  expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(2)
  expect(screen.queryByText('onboarding')).toBeNull()
  fireEvent.change(search, { target: { value: 'missing' } })
  expect(screen.getByRole('heading', { name: '未找到匹配的技能' })).toBeTruthy()
  const clear = screen.getByRole('button', { name: '清除搜索' })
  clear.focus()
  fireEvent.click(clear)
  expect(document.activeElement).toBe(search)
  expect(screen.getByText('onboarding')).toBeTruthy()
  fireEvent.change(search, { target: { value: 'release' } })
  expect(within(screen.getByRole('list')).getByText('release-check')).toBeTruthy()
  expect(screen.queryByText('visual-review')).toBeNull()
})

it('keeps focus while rescanning an empty or failed result and transfers it when the control moves', async () => {
  const pending = Promise.withResolvers<{ source: string; names: string[] }[]>()
  const list = vi.fn().mockRejectedValueOnce(new Error('scan failed')).mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce([{ source: 'Codex', names: ['review'] }]).mockResolvedValueOnce([])
  vi.stubGlobal('sprixSkills', { list })
  render(<WorkspacePage page={externalSkillsPage} t={t}/>)
  expect((await screen.findByRole('alert')).textContent).toBe('暂时无法读取技能')
  const rescan = screen.getByRole('button', { name: '重新扫描' })
  rescan.focus()
  fireEvent.click(rescan)
  expect(screen.getByRole('button', { name: '重新扫描' })).toBe(rescan)
  expect(rescan.getAttribute('aria-busy')).toBe('true')
  expect(document.activeElement).toBe(rescan)
  await act(async () => { pending.resolve([]) })
  expect(await screen.findByRole('heading', { name: '未发现外部技能' })).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(document.activeElement).toBe(rescan)
  fireEvent.click(rescan)
  await screen.findByText('review')
  const toolbar = screen.getByRole('button', { name: '重新扫描' })
  expect(document.activeElement).toBe(toolbar)
  fireEvent.click(toolbar)
  await screen.findByRole('heading', { name: '未发现外部技能' })
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '重新扫描' }))
  expect(list).toHaveBeenCalledTimes(4)
})

it.each([
  { remaining: ['WorkBuddy'], focused: 'Codex', nextFocus: zh['skills.allSources'] },
  { remaining: ['WorkBuddy'], focused: 'WorkBuddy', nextFocus: 'WorkBuddy' },
  { remaining: [], focused: zh['skills.allSources'], nextFocus: '重新扫描' },
])('moves focus from $focused to $nextFocus when rescanning leaves $remaining', async ({ remaining, focused, nextFocus }) => {
  const pending = Promise.withResolvers<{ source: string; names: string[] }[]>()
  const list = vi.fn().mockResolvedValueOnce([
    { source: 'Codex', names: ['review'] }, { source: 'WorkBuddy', names: ['onboarding'] },
  ]).mockReturnValueOnce(pending.promise)
  vi.stubGlobal('sprixSkills', { list })
  render(<WorkspacePage page={externalSkillsPage} t={t}/>)

  await screen.findByRole('searchbox', { name: '搜索外部技能' })
  fireEvent.click(screen.getByRole('button', { name: '重新扫描' }))
  const source = screen.getByRole('button', { name: focused })
  source.focus()
  await act(async () => { pending.resolve(remaining.map(source => ({ source, names: ['onboarding'] }))) })

  expect(document.activeElement).toBe(screen.getByRole('button', { name: nextFocus }))
})

it('keeps the previous groups and current search if a rescan fails, then replaces them on recovery', async () => {
  const list = vi.fn()
    .mockResolvedValueOnce([{ source: 'Codex', names: ['visual-review', 'release-check'] }])
    .mockRejectedValueOnce(new Error('scan failed'))
    .mockResolvedValueOnce([{ source: 'Codex', names: ['release-notes'] }])
  vi.stubGlobal('sprixSkills', { list })
  render(<WorkspacePage page={externalSkillsPage} t={t}/>)
  const search = await screen.findByRole('searchbox', { name: '搜索外部技能' })
  fireEvent.change(search, { target: { value: 'release' } })
  const rescan = screen.getByRole('button', { name: '重新扫描' })
  fireEvent.click(rescan)
  expect(rescan.getAttribute('aria-busy')).toBe('true')
  expect(rescan.getAttribute('aria-disabled')).toBe('true')
  expect(screen.getByText('release-check')).toBeTruthy()
  expect((await screen.findByRole('alert')).textContent).toContain('上次读取')
  expect(screen.getByText('release-check')).toBeTruthy()
  expect(screen.queryByText('visual-review')).toBeNull()
  fireEvent.click(rescan)
  expect(await screen.findByText('release-notes')).toBeTruthy()
  await waitFor(() => expect(screen.queryByText('release-check')).toBeNull())
  expect(screen.queryByRole('alert')).toBeNull()
})

it('uses server quota, deduplicates pages and requires confirmation for eligible claims', async () => {
  const listing = { id: 'task', title: '撰写摘要', remaining: 1, rewardCny: 5, match: { status: 'ELIGIBLE' } }
  const call = vi.fn(async (action: string, input?: Record<string, string>) => {
    if (action === 'accountProfile') return { id: 'user' }
    if (action === 'claim') return { title: listing.title, status: 'WAITING' }
    if (action === 'claims') return { items: [{ ...listing, status: 'WAITING' }] }
    if (action === 'cancelClaim') return { title: listing.title, status: 'CANCELLED' }
    return { items: [listing, { ...listing, title: '已领完', id: 'closed', remaining: 0 }],
      hasMore: input?.page === '1', points: 0, quota: { remaining: 1, dailyLimit: 3 } }
  })
  vi.stubGlobal('sprixTestMarket', { call })
  render(<WorkspacePage page={workspacePages.find(page => page.id === 'sprix-market')!} t={t}/>)
  const click = async (key: Parameters<TaskFlowTranslate>[0]) => fireEvent.click(await screen.findByRole('button', { name: zh[key] }))
  await screen.findByText(zh['market.balance'] + ' · 0')
  await click('market.next')
  await waitFor(() => expect(screen.queryByText(zh['market.next'])).toBeNull())
  expect(screen.getAllByText(listing.title)).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: /撰写摘要/ }))
  await click('market.claim')
  expect(call.mock.calls.some(([action]) => action === 'claim')).toBe(false)
  await click('market.confirm')
  await screen.findByText(listing.title + ' · ' + zh['market.wait'])
  await click('market.claims')
  fireEvent.click(await screen.findByRole('button', { name: /撰写摘要/ }))
  await click('market.cancel')
  await click('market.confirmCancel')
  await screen.findByText(listing.title + ' · ' + zh['market.cancelled'])
  expect(call).toHaveBeenCalledWith('claim', { accountId: 'user', id: 'task', reward: '5', title: listing.title, confirmed: 'yes' })
})

it('keeps one selected task across window sizes and drops its confirmation on selection or filter changes', async () => {
  const target = document.createElement('div')
  document.body.append(target)
  const workspace = { target, canShow: true, setOpen: vi.fn() }
  const page = workspacePages.find(item => item.id === 'sprix-market')!
  const task = { id: 'a', title: '报告整理', rewardCny: 12, remaining: 1, match: { status: 'ELIGIBLE' }, description: '提供数据来源' }
  const call = vi.fn(async (action: string, input?: Record<string, string>) => {
    if (action === 'accountProfile') return { id: 'user' }
    return { items: [task, { ...task, id: 'b', title: '核对表格', remaining: 0 }], quota: { remaining: input?.tier === 'ALL' ? 1 : 0, dailyLimit: 2 } }
  })
  vi.stubGlobal('sprixTestMarket', { call })
  try {
    const view = render(<WorkspacePage page={page} t={t} rightWorkspace={workspace} />)
    const choose = async (name: RegExp) => fireEvent.click(await screen.findByRole('button', { name }))
    await choose(/报告整理/)
    expect(within(target).getByText(task.description)).toBeTruthy()
    await choose(/领取任务/)
    const confirm = screen.getByRole('button', { name: '确认领取' })
    view.rerender(<WorkspacePage page={page} t={t} rightWorkspace={{ ...workspace, canShow: false }} />)
    expect(target.contains(confirm)).toBe(false)
    expect(screen.getByRole('button', { name: '确认领取' })).toBe(confirm)
    expect(screen.getByRole('main').hasAttribute('inert')).toBe(true)
    view.rerender(<WorkspacePage page={page} t={t} rightWorkspace={workspace} />)
    await choose(/核对表格/)
    expect(screen.queryByRole('button', { name: /确认领取|领取任务/ })).toBeNull()
    await choose(/报告整理/)
    await choose(/领取任务/)
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'LOW' } })
    expect(screen.queryByText(task.description)).toBeNull()
    await choose(/报告整理/)
    expect(within(target).getByText(zh['market.none'])).toBeTruthy()
    expect(screen.queryByRole('button', { name: /领取任务|确认领取/ })).toBeNull()
    expect(call.mock.calls.map(([action]) => action)).toEqual(['accountProfile', 'listings', 'listings'])
  } finally { target.remove() }
})

it('requires fresh confirmation after a page retry replaces a listing and clears an applied search', async () => {
  const task = { id: 'a', title: '校对译稿', rewardCny: 20, remaining: 1, match: { status: 'ELIGIBLE' } }
  let retry = false
  const call = vi.fn(async (action: string, input?: Record<string, string>) => {
    if (action === 'accountProfile') return { id: 'user' }
    if (input?.page === '2' && !retry) {
      retry = true
      throw new Error('network')
    }
    return { items: [{ ...task, rewardCny: retry ? 10 : 20 }], hasMore: !retry, quota: { remaining: 2, dailyLimit: 2 } }
  })
  vi.stubGlobal('sprixTestMarket', { call })
  const target = document.createElement('div')
  document.body.append(target)
  try {
    render(<WorkspacePage page={workspacePages.find(item => item.id === 'sprix-market')!}
      rightWorkspace={{ target, canShow: true, setOpen: vi.fn() }} t={t}/>)
    const choose = async (name: RegExp) => fireEvent.click(await screen.findByRole('button', { name }))
    await choose(/加载更多/)
    await screen.findByRole('alert')
    await choose(/校对译稿/)
    await choose(/领取任务/)
    expect(screen.getByRole('button', { name: '确认领取' })).toBeTruthy()
    await choose(/重试/)
    await screen.findByRole('button', { name: /校对译稿.*10/ })
    expect(screen.queryByRole('button', { name: '确认领取' })).toBeNull()
    expect(call.mock.calls.some(([name]) => name === 'claim')).toBe(false)
    const search = screen.getByRole('searchbox')
    fireEvent.change(search, { target: { value: '翻译' } })
    fireEvent.submit(search.closest('form')!)
    await waitFor(() => { expect(call.mock.calls.at(-1)?.[1]?.keyword).toBe('翻译') })
    fireEvent.change(search, { target: { value: '' } })
    await waitFor(() => { expect(call.mock.calls.at(-1)?.[1]?.keyword).toBe('') })
  } finally { target.remove() }
})

it('searches the current public directory and drops previous results', async () => {
  const call = vi.fn(async (action: string, input?: Record<string, string>) => action === 'accountProfile'
    ? { id: 'user' } : action === 'desktopCatalog'
      ? { campaigns: [{ title: '设计周', description: '作品征集', keyword: '活动' }] }
      : { items: [{ agentId: 'a', name: input?.keyword || '原服务', introduction: '按件制作' }] })
  vi.stubGlobal('sprixTestMarket', { call })
  const delegate = vi.fn()
  render(<WorkspacePage page={workspacePages.find(page => page.id === 'sprix-discovery')!} t={t} onDelegate={delegate}/>)
  await screen.findByText('原服务')
  fireEvent.click(await screen.findByRole('button', { name: '查看活动服务' }))
  await screen.findByRole('heading', { name: '活动' })
  fireEvent.click(screen.getByRole('button', { name: '委托该 Agent' }))
  expect(delegate).toHaveBeenCalledExactlyOnceWith('a')
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '  海报  ' } })
  fireEvent.click(screen.getByRole('button', { name: zh['market.search'] }))
  await screen.findByRole('heading', { name: '海报' })
  expect(screen.queryByText('原服务')).toBeNull()
})

it('appends a directory page on scroll and ignores callbacks from an earlier search', async () => {
  const visible: (() => void)[] = []
  vi.stubGlobal('IntersectionObserver', class {
    constructor(readonly callback: (rows: { isIntersecting: boolean }[]) => void) {}
    observe() { visible.push(() => this.callback([{ isIntersecting: true }])) }
    disconnect() {}
  })
  const call = vi.fn(async (action: string, input?: Record<string, string>) => {
    if (action === 'accountProfile') return { id: 'user' }
    if (action === 'desktopCatalog') return { campaigns: [] }
    const name = (input?.keyword || '服务') + input?.page
    return { items: [{ agentId: name, name }], hasMore: input?.page === '1' }
  })
  vi.stubGlobal('sprixTestMarket', { call })
  render(<WorkspacePage page={workspacePages.find(page => page.id === 'sprix-discovery')!} t={t}/>)
  await waitFor(() => expect(visible.length).toBeGreaterThan(0))
  const first = visible[0]!
  act(first)
  await screen.findByText('服务2')
  expect(screen.getByText('服务1')).toBeTruthy()
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '海报' } })
  fireEvent.click(screen.getByRole('button', { name: zh['market.search'] }))
  await screen.findByText('海报1')
  act(first)
  expect(screen.queryByText('服务2')).toBeNull()
  expect(call.mock.calls.filter(([action]) => action === 'discover')).toHaveLength(3)
})

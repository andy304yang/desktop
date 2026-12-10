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

it.each(workspacePages)('keeps the Sprix toolbar outside the heading of $label so it can stick while scrolling', (page) => {
  document.documentElement.setAttribute('data-sprix-desktop', '')
  try {
    render(<WorkspacePage page={page} t={t}/>)
    const main = screen.getByRole('main')
    const toolbar = main.querySelector('[data-window-drag]')
    expect(toolbar?.closest('header')).toBeNull()
    const heading = screen.getByRole('heading', { level: 1, name: page.label }).closest('header')
    expect(toolbar?.nextElementSibling).toBe(heading)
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

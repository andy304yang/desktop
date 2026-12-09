// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { WorkspacePage, workspacePages } from '../src/client/WorkspacePages.tsx'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it.each([
  { index: 1, title: '发现 Agent', unavailable: '公开目录暂未开放', label: '前往我的 Agent', destination: 'sprix-bots' },
  { index: 2, title: '任务大厅', unavailable: '任务大厅暂未开放', label: '查看任务记录', destination: 'sprix-records' },
])('shows the real availability and working navigation for $title', ({ index, title, unavailable, label, destination }) => {
  const navigate = vi.fn()
  render(<WorkspacePage page={workspacePages[index]!} onNavigate={navigate}/>)
  expect(screen.getByRole('heading', { level: 1, name: title })).toBeTruthy()
  expect(screen.getByRole('heading', { name: unavailable })).toBeTruthy()
  expect(screen.queryByRole('searchbox')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: label }))
  expect(navigate).toHaveBeenCalledExactlyOnceWith(destination)
})

it('filters the real grouped scan by name or source and recovers from no matches', async () => {
  vi.stubGlobal('sprixSkills', { list: vi.fn().mockResolvedValue([
    { source: 'Codex', names: ['visual-review', 'release-check'] },
    { source: 'WorkBuddy', names: ['onboarding'] },
  ]) })
  render(<WorkspacePage page={workspacePages[4]}/>)
  const search = await screen.findByRole('searchbox', { name: '搜索外部技能' })
  fireEvent.change(search, { target: { value: 'CODEX' } })
  expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(2)
  expect(screen.queryByText('onboarding')).toBeNull()
  fireEvent.change(search, { target: { value: 'missing' } })
  expect(screen.getByRole('heading', { name: '未找到匹配的技能' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '清除搜索' }))
  expect(screen.getByText('onboarding')).toBeTruthy()
  fireEvent.change(search, { target: { value: 'release' } })
  expect(within(screen.getByRole('list')).getByText('release-check')).toBeTruthy()
  expect(screen.queryByText('visual-review')).toBeNull()
})

it('can rescan after a failure and distinguishes a successful empty scan', async () => {
  const list = vi.fn().mockRejectedValueOnce(new Error('scan failed')).mockResolvedValueOnce([{ source: 'Codex', names: [] }])
  vi.stubGlobal('sprixSkills', { list })
  render(<WorkspacePage page={workspacePages[4]}/>)
  expect(await screen.findByRole('heading', { name: '暂时无法读取技能' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '重新扫描' }))
  expect(await screen.findByRole('heading', { name: '未发现外部技能' })).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(list).toHaveBeenCalledTimes(2)
})

it('keeps the previous groups and current search if a rescan fails, then replaces them on recovery', async () => {
  const list = vi.fn()
    .mockResolvedValueOnce([{ source: 'Codex', names: ['visual-review', 'release-check'] }])
    .mockRejectedValueOnce(new Error('scan failed'))
    .mockResolvedValueOnce([{ source: 'Codex', names: ['release-notes'] }])
  vi.stubGlobal('sprixSkills', { list })
  render(<WorkspacePage page={workspacePages[4]}/>)
  const search = await screen.findByRole('searchbox', { name: '搜索外部技能' })
  fireEvent.change(search, { target: { value: 'release' } })
  const rescan = screen.getByRole('button', { name: '重新扫描' })
  fireEvent.click(rescan)
  expect(rescan.hasAttribute('disabled')).toBe(true)
  expect(screen.getByText('release-check')).toBeTruthy()
  expect((await screen.findByRole('alert')).textContent).toContain('上次读取')
  expect(screen.getByText('release-check')).toBeTruthy()
  expect(screen.queryByText('visual-review')).toBeNull()
  fireEvent.click(rescan)
  expect(await screen.findByText('release-notes')).toBeTruthy()
  await waitFor(() => expect(screen.queryByText('release-check')).toBeNull())
  expect(screen.queryByRole('alert')).toBeNull()
})

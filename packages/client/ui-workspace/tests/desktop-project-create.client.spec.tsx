// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { WorkspaceCreateError, type WorkspaceId, type WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { afterEach, expect, it, vi } from 'vitest'
import { DesktopProjectCreate } from '../src/client/rows/DesktopProjectCreate.tsx'
import { zh } from '../src/client/locales.ts'
import type { WorkspaceBrowserProps } from '../src/client/contract/slots.ts'

afterEach(cleanup)

it('starts in the project form and preserves the name across the native folder picker', async () => {
  const path = '/projects/existing'
  const first = Promise.withResolvers<string | null>()
  const choose = vi.fn<() => Promise<string | null>>()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce(path)
  const planProjectFolder = vi.fn(async () => path)
  const createProjectFolder = vi.fn(async () => path)
  const createWorkspace = vi.fn<WorkspaceBrowserProps['createWorkspace']>()
    .mockResolvedValue({ workspaceId: 'existing' as WorkspaceId } as WorkspaceView)
  const view = render(<DesktopProjectCreate t={makeTranslate(zh)} workspaces={[]}
    folders={{ pick: choose, status: async () => 'available', planProjectFolder, createProjectFolder }}
    createWorkspace={createWorkspace} onCreated={() => {}} onClose={() => {}} />)

  fireEvent.change(view.getByRole('textbox', { name: '项目名称' }), { target: { value: '已有资料' } })
  fireEvent.click(view.getByRole('button', { name: '选择源文件夹' }))
  expect(view.queryByRole('dialog')).toBeNull()
  await act(async () => { first.resolve(null) })
  expect((view.getByRole('textbox', { name: '项目名称' }) as HTMLInputElement).value).toBe('已有资料')
  expect(createWorkspace).not.toHaveBeenCalled()

  fireEvent.click(view.getByRole('button', { name: '选择源文件夹' }))
  expect(await view.findByText(path)).toBeTruthy()
  expect((view.getByRole('textbox', { name: '项目名称' }) as HTMLInputElement).value).toBe('已有资料')
  expect(view.queryByRole('button', { name: '选择源文件夹' })).toBeNull()
  fireEvent.click(view.getByRole('button', { name: '创建项目' }))
  fireEvent.click(await view.findByRole('button', { name: '确认并创建' }))
  expect(createWorkspace).toHaveBeenCalledExactlyOnceWith({ path, title: '已有资料' })
  expect(planProjectFolder).not.toHaveBeenCalled()
  expect(createProjectFolder).not.toHaveBeenCalled()
})

it('returns to the draft when folder confirmation is canceled and closes when the draft is canceled', async () => {
  const path = '/projects/报告'
  const createProjectFolder = vi.fn(async () => path)
  const createWorkspace = vi.fn<WorkspaceBrowserProps['createWorkspace']>()
  const onClose = vi.fn()
  const view = render(<DesktopProjectCreate t={makeTranslate(zh)} workspaces={[]}
    folders={{ pick: async () => null, status: async () => 'available',
      planProjectFolder: async () => path, createProjectFolder }}
    createWorkspace={createWorkspace} onCreated={() => {}} onClose={onClose} />)
  fireEvent.change(view.getByRole('textbox'), { target: { value: '报告' } })
  fireEvent.click(view.getByRole('button', { name: '创建项目' }))
  await view.findByText(path)
  fireEvent.click(view.getByRole('button', { name: 'cancel' }))
  expect((view.getByRole('textbox') as HTMLInputElement).value).toBe('报告')
  expect(onClose).not.toHaveBeenCalled()
  fireEvent.click(view.getByRole('button', { name: 'cancel' }))
  expect(onClose).toHaveBeenCalledOnce()
  expect(createProjectFolder).not.toHaveBeenCalled()
  expect(createWorkspace).not.toHaveBeenCalled()
})

it('coalesces duplicate folder confirmations before a project is created', async () => {
  const path = '/projects/报告'
  let finishFolder!: (path: string) => void
  const createProjectFolder = vi.fn(() => new Promise<string>((resolve) => { finishFolder = resolve }))
  const project = { workspaceId: 'reports' as WorkspaceId } as WorkspaceView
  const createWorkspace = vi.fn<WorkspaceBrowserProps['createWorkspace']>().mockResolvedValue(project)
  const onCreated = vi.fn()
  const onClose = vi.fn()
  const view = render(<DesktopProjectCreate t={makeTranslate(zh)} workspaces={[]}
    folders={{ pick: async () => null, status: async () => 'available',
      planProjectFolder: async () => path, createProjectFolder }}
    createWorkspace={createWorkspace} onCreated={onCreated} onClose={onClose} />)
  fireEvent.change(view.getByRole('textbox'), { target: { value: '报告' } })
  fireEvent.click(view.getByRole('button', { name: '创建项目' }))
  const confirm = await view.findByRole('button', { name: '确认并创建' })
  act(() => {
    confirm.click()
    confirm.click()
  })
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(onClose).not.toHaveBeenCalled()
  expect(createProjectFolder).toHaveBeenCalledExactlyOnceWith('报告', path)
  await act(async () => { finishFolder(path) })
  expect(createWorkspace).toHaveBeenCalledExactlyOnceWith({ path, title: '报告' })
  expect(onCreated).toHaveBeenCalledExactlyOnceWith(project.workspaceId)
})

it('shows a newly discovered Host overlap before sending an updated project confirmation', async () => {
  const path = '/projects/published/reports'
  const overlap = { workspaceId: 'published' as WorkspaceId, title: '已存在的项目', path: '/projects/published' }
  const created = { workspaceId: 'reports' as WorkspaceId } as WorkspaceView
  const createWorkspace = vi.fn<WorkspaceBrowserProps['createWorkspace']>()
    .mockRejectedValueOnce(new WorkspaceCreateError(new RemoteError(
      'workspace/path-overlap', '需要确认文件夹重叠', { workspaces: [overlap] },
    )))
    .mockResolvedValueOnce(created)
  const onCreated = vi.fn()
  const view = render(<DesktopProjectCreate t={makeTranslate(zh)} workspaces={[]}
    folders={{
      pick: async () => path, status: async () => 'available',
      planProjectFolder: async () => path, createProjectFolder: async () => path,
    }} createWorkspace={createWorkspace} onCreated={onCreated} onClose={() => {}} />)
  fireEvent.click(view.getByRole('button', { name: '选择源文件夹' }))
  fireEvent.change(await view.findByRole('textbox'), { target: { value: '报告' } })
  fireEvent.click(view.getByRole('button', { name: '创建项目' }))
  fireEvent.click(await view.findByRole('button', { name: '确认并创建' }))
  expect(await view.findByText(overlap.path)).toBeTruthy()
  expect(onCreated).not.toHaveBeenCalled()
  expect(createWorkspace).toHaveBeenNthCalledWith(1, { path, title: '报告' })
  fireEvent.click(view.getByRole('button', { name: '确认并创建' }))
  expect(createWorkspace).toHaveBeenNthCalledWith(2, { path, title: '报告', confirmedOverlaps: [overlap.workspaceId] })
  await vi.waitFor(() => expect(onCreated).toHaveBeenCalledWith(created.workspaceId))
})

// @vitest-environment jsdom
import { contextMenuHook } from '@deepseek-ai/dsh-client-test-runtime'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { FileReference, FolderReference } from '../src/client/FileReference.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

type Props = ComponentProps<typeof FileReference>

function props(openFile: Props['openFile']): Props {
  return {
    node: { id: 'file', start: 0, end: 14, data: { path: 'docs/a b.md', label: 'a b.md' } },
    raw: '@"docs/a b.md"', interactive: true, openFile, t: makeTranslate(en),
    useContextMenu: contextMenuHook(), sessionId: SessionId('original'),
    resolveFilePath: path => `/workspace/${path}`,
    inputActions: {
      insertQuote: () => false,
      captureInsertion: () => { throw new Error('unused') },
      insertText: () => false,
      setDraft: () => {},
      persistDraft: () => {},
      pickFiles: () => false,
      addAttachments: () => false,
      removeAttachment: () => false,
      pruneAttachments: () => {},
      submit: () => {},
    },
  } as Props
}

describe('FileReference', () => {
  it('opens the decoded path and leaves summaries and folders non-interactive', () => {
    const openFile = vi.fn()
    const input = props(openFile)
    const view = render(<FileReference {...input} />)
    fireEvent.click(view.getByRole('button', { name: 'a b.md' }))
    expect(openFile).toHaveBeenCalledWith('docs/a b.md')
    expect(view.queryByRole('dialog')).toBeNull()
    view.rerender(<FileReference {...input} interactive={false} />)
    expect(view.getByText('a b.md').getAttribute('title')).toBe('@"docs/a b.md"')
    expect(view.queryByRole('button')).toBeNull()
    view.rerender(<FolderReference {...input} node={{
      id: 'folder', start: 0, end: 6, data: { path: 'docs/', label: 'docs' },
    }} raw="@docs/" />)
    expect(view.getByText('docs').getAttribute('title')).toBe('@docs/')
    expect(view.queryByRole('button')).toBeNull()
  })

  it('keeps a navigation failure local and retries or closes without losing the reference', () => {
    const openFile = vi.fn()
      .mockImplementationOnce(() => { throw new Error('unavailable') })
      .mockImplementationOnce(() => { throw new Error('still unavailable') })
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => { throw new Error('unavailable again') })
    const view = render(<FileReference {...props(openFile)} />)
    fireEvent.click(view.getByRole('button', { name: 'a b.md' }))
    expect(view.getByRole('dialog', { name: 'Couldn’t open file' }).textContent).toContain('Couldn’t open “docs/a b.md”')
    fireEvent.click(view.getByRole('button', { name: 'Retry' }))
    expect(view.getByRole('dialog')).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: 'Retry' }))
    expect(view.queryByRole('dialog')).toBeNull()
    expect(openFile.mock.calls).toEqual([['docs/a b.md'], ['docs/a b.md'], ['docs/a b.md']])
    fireEvent.click(view.getByRole('button', { name: 'a b.md' }))
    fireEvent.click(view.getAllByRole('button', { name: 'Close' }).at(-1)!)
    expect(view.queryByRole('dialog')).toBeNull()
    expect(view.getByRole('button', { name: 'a b.md' })).toBeTruthy()
  })

  it('keeps a missing desktop reference and opens its original path after the file returns', async () => {
    const openFile = vi.fn()
    const checkFile = vi.fn<NonNullable<Props['checkFile']>>()
      .mockResolvedValueOnce('missing')
      .mockResolvedValueOnce('available')
    const view = render(<FileReference {...props(openFile)} checkFile={checkFile} />)
    const chip = view.getByRole('button', { name: 'a b.md' })
    expect(chip.getAttribute('title')).toBe('/workspace/docs/a b.md')
    expect(checkFile).not.toHaveBeenCalled()
    fireEvent.click(chip)
    expect((await view.findByRole('dialog')).textContent).toContain('wasn’t found on this device')
    expect(openFile).not.toHaveBeenCalled()
    expect(checkFile.mock.calls[0]?.[0]).toBe('/workspace/docs/a b.md')
    fireEvent.click(view.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(openFile).toHaveBeenCalledWith('/workspace/docs/a b.md'))
    expect(view.queryByRole('dialog')).toBeNull()
  })

  it('ignores the result of a pending check when the user switches chats', async () => {
    const result = Promise.withResolvers<'available'>()
    const openFile = vi.fn()
    const checkFile = vi.fn<NonNullable<Props['checkFile']>>(() => result.promise)
    const input = props(openFile)
    const view = render(<FileReference {...input} checkFile={checkFile} />)
    fireEvent.click(view.getByRole('button', { name: 'a b.md' }))
    view.rerender(<FileReference {...input} checkFile={checkFile} sessionId={SessionId('other')} />)
    await act(async () => result.resolve('available'))
    expect(checkFile.mock.calls[0]?.[1].aborted).toBe(true)
    expect(openFile).not.toHaveBeenCalled()
  })

  it('opens the current composer picker from a missing reference and keeps the history chip', async () => {
    const openFile = vi.fn()
    const checkFile = vi.fn<NonNullable<Props['checkFile']>>().mockResolvedValue('missing')
    const pickFiles = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)
    const input = props(openFile)
    const view = render(<FileReference {...input} checkFile={checkFile}
      inputActions={{ ...input.inputActions, pickFiles }} />)
    fireEvent.click(view.getByRole('button', { name: 'a b.md' }))
    const addAgain = await view.findByRole('button', { name: 'Add file again' })
    fireEvent.click(addAgain)
    expect(view.getByRole('status').textContent).toContain('this draft right now')
    fireEvent.click(addAgain)
    expect(pickFiles).toHaveBeenCalledTimes(2)
    expect(view.queryByRole('dialog')).toBeNull()
    expect(view.getByRole('button', { name: 'a b.md' })).toBeTruthy()
    expect(openFile).not.toHaveBeenCalled()
  })
})

it('declares workspace-relative targets for pointer and keyboard gestures and leaves previews inert', () => {
  const open = vi.fn()
  const input = props(vi.fn())
  let root = '/first'
  const resolveFilePath = vi.fn((path: string) => `${root}/${path}`)
  const view = render(<FileReference {...input} useContextMenu={contextMenuHook(open)} resolveFilePath={resolveFilePath} />)
  expect(resolveFilePath).not.toHaveBeenCalled()
  root = '/workspace'
  const chip = view.getByRole('button', { name: 'a b.md' })
  chip.getBoundingClientRect = () => new DOMRect(20, 30, 100, 20)
  fireEvent.contextMenu(chip, { clientX: 40, clientY: 50 })
  fireEvent.keyDown(chip, { key: 'F10', shiftKey: true })
  expect(open.mock.calls).toEqual([
    [{ kind: 'file', value: { sessionId: 'original', path: '/workspace/docs/a b.md' } }, { x: 40, y: 50 }],
    [{ kind: 'file', value: { sessionId: 'original', path: '/workspace/docs/a b.md' } }, { x: 20, y: 50 }],
  ])
  expect(input.openFile).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(chip)
  view.rerender(<FileReference {...input} useContextMenu={contextMenuHook(open)} interactive={false} />)
  expect(fireEvent.contextMenu(view.getByText('a b.md'))).toBe(true)
  expect(open).toHaveBeenCalledTimes(2)
})

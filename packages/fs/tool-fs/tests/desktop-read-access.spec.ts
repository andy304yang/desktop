import { rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionSeq } from '@deepseek-ai/dsh-session'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { expect, it, vi } from 'vitest'
import { setup } from './patch/harness.ts'

it('approves only the resolved external file, once, and rejects a retargeted link', async () => {
  const { ctx, fs, exec, workspace, file } = await setup({ desktop: true, mode: 'workspace-write' })
  await file('inside.txt', 'working text', false)
  const outside = join(workspace, '../outside.txt')
  const sibling = join(workspace, '../sibling.txt')
  const link = join(workspace, 'link.txt')
  await writeFile(outside, 'outside text')
  await writeFile(sibling, 'sibling text')
  await symlink(outside, link)

  const read = (path: string) => executeToolFixture(ctx, {
    ...exec, name: 'read', arguments: { file_path: path },
  })
  const request = vi.fn<() => Promise<'allowed-once' | 'rejected'>>()
  ctx.provide('approval', { request } as never)
  const stat = vi.spyOn(fs, 'stat')
  expect(await read('inside.txt')).toMatchObject({ isError: false })
  expect(request).not.toHaveBeenCalled()

  stat.mockClear()
  request.mockResolvedValueOnce('rejected')
  expect(await read(link)).toMatchObject({ error: { info: { code: 'FS_SANDBOX_DENIED' } } })
  expect(stat).not.toHaveBeenCalled()
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({
    displayReason: expect.objectContaining({ zh: expect.stringContaining(outside) }),
  }))

  request.mockImplementationOnce(async () => {
    await rm(link)
    await symlink(sibling, link)
    return 'allowed-once'
  })
  expect(await read(link)).toMatchObject({ error: { info: { code: 'FS_STALE_VERSION' } } })

  request.mockResolvedValueOnce('allowed-once')
  expect(await read(outside)).toMatchObject({ isError: false })
  request.mockResolvedValueOnce('rejected')
  expect(await read(outside)).toMatchObject({ error: { info: { code: 'FS_SANDBOX_DENIED' } } })
})

it('only accepts structured file access from a user message in the active turn', async () => {
  const { ctx, exec, workspace } = await setup({ desktop: true, mode: 'workspace-write' })
  const outside = join(workspace, '../attached.txt')
  await writeFile(outside, 'selected file')
  const { session } = exec.agent!
  const read = () => executeToolFixture(ctx, { ...exec, name: 'read', arguments: { file_path: outside } })
  const request = vi.fn(async () => 'rejected' as const)
  ctx.provide('approval', { request } as never)
  const turn = (number: number) => ctx.emit('session/event', session, {
    type: 'turn/start', data: { turn: number }, seq: SessionSeq(number), time: 0,
  })
  const message = (localReadPaths?: readonly string[]) => ctx.emit('session/event', session, {
    type: 'user/message', surfaceOp: 'append', seq: SessionSeq(2), time: 0,
    data: createUserMessage({
      content: [{ type: 'text', text: `@${outside}` }], source: { kind: 'user', ...(localReadPaths ? { localReadPaths } : {}) },
    }),
  })

  turn(1)
  message()
  expect(await read()).toMatchObject({ error: { info: { code: 'FS_SANDBOX_DENIED' } } })
  request.mockClear()
  message([outside])
  expect(await read()).toMatchObject({ isError: false })
  expect(request).not.toHaveBeenCalled()
  turn(2)
  expect(await read()).toMatchObject({ error: { info: { code: 'FS_SANDBOX_DENIED' } } })
})

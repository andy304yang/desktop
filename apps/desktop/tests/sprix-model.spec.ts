import { afterEach, expect, it, vi } from 'vitest'
import { completeDesktopModel } from '../src/sprix-model.ts'
import { desktopModelBridge } from '../../desktop-host/src/sprix-model.ts'

afterEach(() => { vi.unstubAllGlobals() })

it('sends only the current Sprix session to the test model endpoint', async () => {
  const fetch = vi.fn(async () => Response.json({ choices: [{ message: { content: '收到' } }] }))
  vi.stubGlobal('fetch', fetch)
  const signal = new AbortController().signal
  const body = { model: 'deepseek-v4-1-flash-261017', messages: [{ role: 'user', content: '你好' }] }
  await expect(completeDesktopModel(body, async () => 'desktop-session', signal)).resolves.toBe('收到')
  expect(fetch).toHaveBeenCalledOnce()
  expect(fetch).toHaveBeenCalledWith(new URL('https://a2a-test.shandian.work/api/desktop-model/v1/chat/completions'), {
    method: 'POST', redirect: 'error', signal,
    headers: { 'Content-Type': 'application/json', 'X-Auth-Token': 'desktop-session' }, body: JSON.stringify(body),
  })
})

it('requires a Sprix session before sending model data', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  await expect(completeDesktopModel({}, async () => undefined, new AbortController().signal)).rejects.toThrow('请登录')
  expect(fetch).not.toHaveBeenCalled()
})

it('correlates model replies and cancels a pending request on the private Host channel', async () => {
  const sent: object[] = []
  const bridge = desktopModelBridge(async (message) => { sent.push(message) })
  const controller = new AbortController()
  const body = { messages: [{ role: 'user', content: '测试' }] }
  const first = bridge.complete(body, controller.signal)
  const second = bridge.complete(body)
  const firstId: unknown = Object.getOwnPropertyDescriptor(sent[0], 'id')?.value
  const secondId: unknown = Object.getOwnPropertyDescriptor(sent[1], 'id')?.value
  bridge.receive({ type: 'sprix-model-result', id: secondId, text: 'second' })
  await expect(second).resolves.toBe('second')
  controller.abort(new Error('cancelled'))
  await expect(first).rejects.toThrow('cancelled')
  expect(sent[2]).toEqual({ type: 'sprix-model-cancel', id: firstId })
  bridge.close()
  await expect(bridge.complete(body)).rejects.toThrow('连接已断开')
})

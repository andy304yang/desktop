import type { ChildProcess } from 'node:child_process'
import { z } from 'zod'
import { sprixTestOrigin } from './sprix-legacy-agent.ts'

const gateway = new URL('/api/desktop-model/v1/chat/completions', sprixTestOrigin)
const maxBodyBytes = 8 * 1024 * 1024
const completion = z.object({
  choices: z.tuple([z.object({ message: z.object({ content: z.string().trim().min(1) }) })]),
})

type CompleteModel = (body: object, signal: AbortSignal) => Promise<string>

function modelError(status: number): string {
  switch (status) {
    case 401: case 403: return '请登录当前 Sprix 账号后再使用桌面模型。'
    case 400: case 413: return '模型请求超出输入限制，请缩短对话或减少图片后重试。'
    case 429: return '桌面模型已达到使用上限，请稍后重试。'
    default: return '桌面模型服务暂不可用，请稍后重试。'
  }
}

/** Forward a single model call using the Desktop's existing Sprix session. */
export async function completeDesktopModel(
  body: object, accessToken: () => Promise<string | undefined>, signal: AbortSignal,
): Promise<string> {
  const payload = JSON.stringify(body)
  if (Buffer.byteLength(payload) > maxBodyBytes) throw new Error(modelError(413))
  const token = await accessToken().catch((error: unknown) => {
    signal.throwIfAborted()
    if (typeof error === 'object' && error !== null && 'status' in error && error.status === 401) return undefined
    throw new Error(modelError(503))
  })
  signal.throwIfAborted()
  if (token === undefined) throw new Error(modelError(401))
  let result: Response
  try {
    result = await fetch(gateway, {
      method: 'POST', redirect: 'error', signal,
      headers: { 'Content-Type': 'application/json', 'X-Auth-Token': token },
      body: payload,
    })
  } catch {
    signal.throwIfAborted()
    throw new Error(modelError(503))
  }
  if (!result.ok) {
    await result.body?.cancel()
    throw new Error(modelError(result.status))
  }
  const data: unknown = await result.json().catch(() => undefined)
  const answer = completion.safeParse(data)
  if (!answer.success) throw new Error('火山方舟返回了空回复。')
  return answer.data.choices[0].message.content
}

/** Link model requests to this Host process and abort them when it closes. */
export function bindDesktopModelRequests(child: ChildProcess, complete: CompleteModel | undefined) {
  const pending = new Map<string, AbortController>()
  const reply = (message: object) => {
    if (child.connected) child.send({ type: 'sprix-model-result', ...message }, () => { /* The child may have closed. */ })
  }
  child.once('disconnect', () => {
    for (const controller of pending.values()) controller.abort()
    pending.clear()
  })
  return (message: unknown): boolean => {
    if (typeof message !== 'object' || message === null || !('type' in message)) return false
    if (message.type !== 'sprix-model-complete' && message.type !== 'sprix-model-cancel') return false
    if (!('id' in message) || typeof message.id !== 'string' || !/^[a-f0-9-]{36}$/.test(message.id)) return true
    const { id } = message
    if (message.type === 'sprix-model-cancel') {
      pending.get(id)?.abort()
      return true
    }
    if (pending.has(id)) return true
    if (complete === undefined || !('body' in message) || message.body === null || typeof message.body !== 'object') {
      reply({ id, error: modelError(503) })
      return true
    }
    if (pending.size >= 8) {
      reply({ id, error: modelError(429) })
      return true
    }
    const controller = new AbortController()
    pending.set(id, controller)
    void complete(message.body, AbortSignal.any([controller.signal, AbortSignal.timeout(115_000)]))
      .then((text) => { reply({ id, text }) }, (error: unknown) => {
        if (!controller.signal.aborted) reply({ id, error: error instanceof Error ? error.message : modelError(503) })
      }).finally(() => { pending.delete(id) })
    return true
  }
}

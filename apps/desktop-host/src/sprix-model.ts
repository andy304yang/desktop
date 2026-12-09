import { randomUUID } from 'node:crypto'

interface ModelReply {
  readonly text?: string
  readonly error?: string
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    sprixDesktopModel: { complete(body: object, signal?: AbortSignal): Promise<string> }
  }
}

/** Give the Desktop model adapter access to the authenticated Electron process. */
export function desktopModelBridge(send: (message: object) => Promise<void>) {
  const pending = new Map<string, (reply: ModelReply) => void>()
  let closed = false
  return {
    async complete(body: object, signal?: AbortSignal): Promise<string> {
      if (closed) throw new Error('桌面模型连接已断开。')
      const abort = signal === undefined
        ? AbortSignal.timeout(120_000)
        : AbortSignal.any([signal, AbortSignal.timeout(120_000)])
      abort.throwIfAborted()
      const id = randomUUID()
      let cancel: (() => void) | undefined
      try {
        return await new Promise<string>((resolve, reject) => {
          cancel = () => {
            void send({ type: 'sprix-model-cancel', id }).catch(() => { /* The parent may have closed. */ })
            reject(abort.reason instanceof Error ? abort.reason : new Error('桌面模型请求已取消。'))
          }
          pending.set(id, (reply) => {
            if (reply.text !== undefined) resolve(reply.text)
            else reject(new Error(reply.error ?? '桌面模型服务暂不可用。'))
          })
          abort.addEventListener('abort', cancel, { once: true })
          void send({ type: 'sprix-model-complete', id, body }).catch(() => { reject(new Error('桌面模型连接已断开。')) })
        })
      } finally {
        pending.delete(id)
        if (cancel !== undefined) abort.removeEventListener('abort', cancel)
      }
    },
    receive(message: object) {
      if ('type' in message && message.type === 'sprix-model-result' && 'id' in message && typeof message.id === 'string') {
        pending.get(message.id)?.({
          ...('text' in message && typeof message.text === 'string' ? { text: message.text } : {}),
          ...('error' in message && typeof message.error === 'string' ? { error: message.error } : {}),
        })
      }
    },
    close() {
      closed = true
      for (const receive of pending.values()) receive({ error: '桌面模型连接已断开。' })
      pending.clear()
    },
  }
}

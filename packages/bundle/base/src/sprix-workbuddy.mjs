import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

export const workBuddyPrefix = 'local-workbuddy-'

export async function workBuddyModels() {
  const directory = process.env.SPRIX_WORKBUDDY_HOME
  if (!directory || !process.env.SPRIX_WORKBUDDY_WORKER) return []
  try {
    const models = JSON.parse(await readFile(join(directory, 'models.json'), 'utf8'))
    return Array.isArray(models) ? models.filter(model => typeof model?.id === 'string'
      && /^[\w./:-]{1,128}$/.test(model.id) && typeof model.name === 'string') : []
  } catch { return [] }
}

export function workBuddyText(messages, model, signal) {
  const worker = process.env.SPRIX_WORKBUDDY_WORKER
  if (!worker) throw new Error('请在设置的本机 CLI 页面连接 WorkBuddy。')
  const history = messages.flatMap(message => {
    if (message.role !== 'assistant' && (message.role !== 'user' || message.source?.kind !== 'user')) return []
    const text = message.content.filter(block => block.type === 'text').map(block => block.text).join('\n')
    return text ? [{ role: message.role, text }] : []
  })
  const env = { ...process.env }
  for (const name of Object.keys(env)) {
    if (/^(?:CODEBUDDY|CODEBUDDY_CODE|OPENAI|ANTHROPIC).*(?:KEY|TOKEN|URL|HEADERS|CONFIG_DIR)$/i.test(name)) delete env[name]
  }
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [worker, 'chat'], { env, signal, timeout: 115_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (error, stdout) => {
      if (signal?.aborted) return reject(signal.reason)
      const marker = 'SPRIX_WORKBUDDY '
      const line = stdout.split('\n').findLast(line => line.startsWith(marker))
      try {
        if (!error && line) {
          const { text } = JSON.parse(line.slice(marker.length))
          if (typeof text === 'string' && text.trim()) return resolve(text)
        }
      } catch { /* Do not forward CLI diagnostics. */ }
      reject(new Error('WorkBuddy 没有完成回复，请在设置中重新检测登录，或换一个当前账号可用的模型。'))
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(JSON.stringify({ model, prompt: '按以下对话上下文回答最新一条用户消息。\n' + JSON.stringify(history) }))
  })
}

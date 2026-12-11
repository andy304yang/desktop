/** Calls the official SDK and its bundled Code CLI in a dedicated Node subprocess. */
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'

interface Model { id: string; name: string }
interface Message {
  type: string
  subtype?: string
  is_error?: boolean
  result?: string
  message?: { content?: Array<{ type: string; text?: string }> }
}
interface Query extends AsyncIterable<Message> {
  accountInfo(): Promise<{ userId?: string; email?: string; tokenSource?: string; apiKeySource?: string }>
  supportedModels(): Promise<Array<{ id?: string; name?: string; value?: string; displayName?: string }>>
}
interface Sdk {
  query(input: { prompt: string; options: Record<string, unknown> }): Query
}

function emit(value: unknown): void {
  process.stdout.write('SPRIX_WORKBUDDY ' + JSON.stringify(value) + '\n')
}

/** ACP's domestic OAuth flow sends the verification URL to the host. */
async function authenticate(root: string): Promise<void> {
  const cli = join(root, 'node_modules/@tencent-ai/agent-sdk/cli/dist/codebuddy-headless.js')
  const child = spawn(process.execPath, [cli, '--acp', '--tools', '', '--setting-sources', 'none', '--strict-mcp-config',
    '--no-session-persistence'], { cwd: root, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
  const lines = createInterface({ input: child.stdout })
  const signal = AbortSignal.timeout(270_000)
  try {
    await new Promise<void>((resolve, reject) => {
      const send = (id: number, method: string, params: object) => {
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
      }
      child.stdin.on('error', reject)
      child.once('error', reject)
      child.once('exit', () => { reject(new Error('CLI login session ended')) })
      signal.addEventListener('abort', () => { reject(signal.reason) }, { once: true })
      lines.on('line', (line) => {
        try {
          const response = JSON.parse(line)
          if (response.method === '_codebuddy.ai/authUrl' && typeof response.params?.authUrl === 'string') {
            emit({ authUrl: response.params.authUrl })
          } else if (response.id === 1) {
            if (response.error) reject(new Error('CLI login initialization failed'))
            else send(2, 'authenticate', { methodId: 'internal' })
          } else if (response.id === 2) {
            if (response.error) reject(new Error('CLI login failed'))
            else resolve()
          }
        } catch { /* CLI may print non-protocol diagnostics. */ }
      })
      send(1, 'initialize', { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'Sprix AI', version: '1.0' } })
    })
  } finally {
    lines.close()
    child.stdin.destroy()
    child.kill()
  }
}

async function run(): Promise<void> {
  const root = process.env.SPRIX_WORKBUDDY_HOME
  if (!root) throw new Error('WorkBuddy location is unavailable')
  process.env.CODEBUDDY_INTERNET_ENVIRONMENT = 'internal'
  const sdk = createRequire(join(root, 'package.json'))('@tencent-ai/agent-sdk') as Sdk
  const mode = process.argv[2]
  if (mode === 'connect') await authenticate(root)
  const request = mode === 'chat' ? JSON.parse(readFileSync(0, 'utf8')) as { model: string; prompt: string } : undefined
  const abortController = new AbortController()
  const timer = setTimeout(() => abortController.abort(), 105_000)
  try {
    const session = sdk.query({ prompt: request?.prompt ?? '', options: {
      cwd: root, abortController, model: request?.model, tools: [], settingSources: [], strictMcpConfig: true,
      permissionMode: 'dontAsk', persistSession: false, maxTurns: 1,
      canUseTool: async () => ({ behavior: 'deny', message: 'Tools are disabled for WorkBuddy chat.' }),
    } })
    if (request) {
      let text = ''
      for await (const message of session) {
        if (message.type === 'assistant') {
          text += message.message?.content?.filter(block => block.type === 'text').map(block => block.text ?? '').join('') ?? ''
        }
        if (message.type === 'result') {
          if (message.is_error || (message.subtype && message.subtype !== 'success')) throw new Error('WorkBuddy did not complete the request')
          emit({ text: message.result || text })
          return
        }
      }
      throw new Error('WorkBuddy did not return a result')
    }
    const account = await session.accountInfo()
    if ((!account.userId && !account.email) || account.apiKeySource) {
      emit({ connected: false, models: [] })
      return
    }
    const models = new Map<string, Model>()
    for (const model of await session.supportedModels()) {
      const id = model.id ?? model.value
      const name = model.name ?? model.displayName
      if (typeof id === 'string' && /^[\w./:-]{1,128}$/.test(id) && typeof name === 'string' && name.trim()) {
        models.set(id, { id, name: name.trim().slice(0, 100) })
      }
    }
    emit({ connected: true, models: [...models.values()] })
  } finally {
    clearTimeout(timer)
    abortController.abort()
  }
}

// Do not forward SDK account objects or credential-bearing diagnostics.
void run().then(() => { setTimeout(() => process.exit(0), 100).unref() }, () => { process.exit(1) })

import { execFile } from 'node:child_process'
import { mkdir, access, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { desktopNodeEnvironment } from './node-environment.ts'
import type { LocalCodexPhase } from './local-codex.ts'

const run = promisify(execFile)
const SDK = '@tencent-ai/agent-sdk@0.3.311'
interface SetupResult { connected: boolean; models: Array<{ id: string; name: string }> }

export class DesktopLocalWorkBuddy {
  private running: Promise<void> | undefined
  private controller: AbortController | undefined

  constructor(readonly directory: string, readonly worker: string,
    private readonly resources: { node: string; nodeBin: string; pnpm: string },
    private readonly environment: () => Promise<NodeJS.ProcessEnv>,
    private readonly openBrowser: (url: string) => Promise<void>) {}

  cancel(): void { this.controller?.abort() }

  private async installed(): Promise<boolean> {
    try { await access(join(this.directory, 'node_modules/@tencent-ai/agent-sdk/lib/index.js')); return true } catch { return false }
  }

  async status(): Promise<'missing' | 'signed-out' | 'workbuddy-connected'> {
    if (!await this.installed()) return 'missing'
    if (this.running) return 'signed-out'
    const result = await this.invoke('status', AbortSignal.timeout(32_000))
    await this.saveCatalog(result)
    return result.connected ? 'workbuddy-connected' : 'signed-out'
  }

  connect(progress: (phase: LocalCodexPhase) => void): Promise<void> {
    if (this.running) return this.running
    const controller = new AbortController()
    this.controller = controller
    this.running = this.prepare(controller.signal, progress).finally(() => {
      this.running = undefined
      this.controller = undefined
    })
    return this.running
  }

  private async prepare(signal: AbortSignal, progress: (phase: LocalCodexPhase) => void): Promise<void> {
    progress('checking')
    if (!await this.installed()) {
      progress('installing')
      await mkdir(this.directory, { recursive: true, mode: 0o700 })
      try {
        await writeFile(join(this.directory, 'package.json'), '{"private":true}\n', { flag: 'wx', mode: 0o600 }).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'EEXIST') throw error
        })
        await run(this.resources.node, [this.resources.pnpm, 'add', '--save-exact', '--ignore-scripts',
          '--registry=https://registry.npmjs.org/', SDK], {
          cwd: this.directory, env: desktopNodeEnvironment(this.resources.node, this.resources.nodeBin, await this.environment()),
          timeout: 300_000, signal, windowsHide: true,
        })
      } catch { signal.throwIfAborted(); throw new Error('无法下载腾讯官方 WorkBuddy Code CLI，请检查网络后重试。') }
    }
    const existing = await this.invoke('status', signal).catch(() => ({ connected: false, models: [] }))
    signal.throwIfAborted()
    const result = existing.connected && existing.models.length ? existing : await this.invoke('connect', signal, () => { progress('signing-in') })
    await this.saveCatalog(result)
    if (!result.connected) throw new Error('WorkBuddy 尚未登录，请重试。')
    if (!result.models.length) throw new Error('WorkBuddy 已登录，当前账号没有返回可选模型。')
  }

  private async saveCatalog(result: SetupResult): Promise<void> {
    const path = join(this.directory, 'models.json')
    const content = JSON.stringify(result.connected ? result.models : [])
    if (await readFile(path, 'utf8').catch(() => '') !== content) await writeFileAtomic(path, content, { mode: 0o600 })
  }

  private async invoke(mode: 'status' | 'connect', signal: AbortSignal, onLogin?: () => void): Promise<SetupResult> {
    const inherited = desktopNodeEnvironment(this.resources.node, this.resources.nodeBin, await this.environment())
    const override = /^(?:CODEBUDDY|CODEBUDDY_CODE|OPENAI|ANTHROPIC).*(?:KEY|TOKEN|URL|HEADERS|CONFIG_DIR)$/i
    const env = Object.fromEntries(Object.entries(inherited).filter(([name]) => !override.test(name)))
    env.SPRIX_WORKBUDDY_HOME = this.directory
    const child = execFile(this.resources.node, [this.worker, mode], {
      env, signal, timeout: mode === 'connect' ? 290_000 : 30_000, windowsHide: true,
    })
    const stdout = child.stdout
    if (!stdout) throw new Error('无法读取 WorkBuddy Code CLI 输出。')
    return await new Promise<SetupResult>((resolve, reject) => {
      let result: SetupResult | undefined
      const lines = createInterface({ input: stdout })
      lines.on('line', (line) => {
        const marker = 'SPRIX_WORKBUDDY '
        if (!line.startsWith(marker)) return
        try {
          const value = JSON.parse(line.slice(marker.length))
          if (typeof value.authUrl === 'string' && mode === 'connect') {
            const url = new URL(value.authUrl)
            if (url.protocol === 'https:' && !url.username && !url.password && /(^|\.)(tencent\.com|qcloud\.com|codebuddy\.(cn|ai)|workbuddy\.(cn|ai))$/.test(url.hostname)) {
              onLogin?.()
              void this.openBrowser(url.href).catch(() => {})
            }
          } else if (typeof value.connected === 'boolean' && Array.isArray(value.models)) result = value
        } catch { /* Ignore unrelated CLI diagnostics. */ }
      })
      child.once('error', () => { reject(signal.aborted ? signal.reason : new Error('无法启动 WorkBuddy Code CLI。')) })
      child.once('close', (code) => {
        if (code === 0 && result) resolve(result)
        else reject(signal.aborted ? signal.reason : new Error('WorkBuddy 登录或模型读取未完成，请重试。'))
      })
    })
  }
}

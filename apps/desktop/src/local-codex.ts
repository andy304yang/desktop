import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { access, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const bundledMac = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'

function loginEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const blocked = ['OPENAI_API_KEY', 'CODEX_API_KEY', 'OPENAI_BASE_URL', 'CODEX_ACCESS_TOKEN']
  return Object.fromEntries(Object.entries(environment).filter(([name]) => !blocked.includes(name.toUpperCase())))
}

export type LocalCodexPhase = 'checking' | 'installing' | 'signing-in'

export class DesktopLocalCodex {
  readonly binary: string
  private operation: Promise<void> | undefined
  private controller: AbortController | undefined

  private readonly root: string

  constructor(root: string, private readonly environment: () => Promise<NodeJS.ProcessEnv>) {
    this.root = root
    this.binary = join(root, 'bin', process.platform === 'win32' ? 'codex.exe' : 'codex')
  }

  connect(progress: (phase: LocalCodexPhase) => void): Promise<void> {
    if (this.operation) return this.operation
    const controller = new AbortController()
    this.controller = controller
    this.operation = this.prepare(controller.signal, progress).finally(() => {
      this.operation = undefined
      this.controller = undefined
    })
    return this.operation
  }

  cancel(): void { this.controller?.abort() }

  async status(): Promise<'missing' | 'signed-out' | 'connected'> {
    const env = loginEnvironment(await this.environment())
    const signal = AbortSignal.timeout(15_000)
    const binary = await this.find(env, signal)
    if (!binary) return 'missing'
    return await this.loggedIn(binary, env, signal) ? 'connected' : 'signed-out'
  }

  private async loggedIn(binary: string, env: NodeJS.ProcessEnv, signal: AbortSignal): Promise<boolean> {
    try {
      const { stdout, stderr } = await run(binary, ['login', 'status'], {
        cwd: homedir(), env, signal, windowsHide: true, timeout: 10_000,
      })
      return /^Logged in using ChatGPT\b/m.test(stdout + '\n' + stderr)
    } catch { signal.throwIfAborted(); return false }
  }

  private async find(env: NodeJS.ProcessEnv, signal: AbortSignal): Promise<string | undefined> {
    const candidates = [this.binary]
    if (process.platform === 'win32') {
      const userProfile = env.USERPROFILE
      if (userProfile && isAbsolute(userProfile)) candidates.push(join(userProfile, '.local', 'bin', 'codex.exe'))
      const appData = env.APPDATA
      if (appData && isAbsolute(appData)) {
        const modules = join(appData, 'npm', 'node_modules')
        const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
        const target = arch === 'arm64' ? 'aarch64' : 'x86_64'
        const native = join('@openai', `codex-win32-${arch}`, 'vendor', `${target}-pc-windows-msvc`, 'bin', 'codex.exe')
        candidates.push(join(modules, '@openai', 'codex', 'node_modules', native), join(modules, native))
      }
      candidates.push('codex.exe')
    } else {
      candidates.push(bundledMac, join(homedir(), '.local/bin/codex'), join(homedir(), '.npm-global/bin/codex'),
        '/opt/homebrew/bin/codex', '/usr/local/bin/codex', 'codex')
    }
    for (const candidate of candidates) {
      signal.throwIfAborted()
      try {
        if (isAbsolute(candidate)) await access(candidate, constants.X_OK)
        else await run(candidate, ['--version'], { signal, timeout: 3000, windowsHide: true, env })
        return candidate
      } catch { signal.throwIfAborted() }
    }
    return undefined
  }

  private async install(signal: AbortSignal): Promise<string> {
    if (process.platform !== 'darwin') {
      throw new Error('这台电脑尚未安装 Codex。请先安装官方 Codex，再点击此模型连接。')
    }
    await mkdir(this.root, { recursive: true, mode: 0o700 })
    const directory = await mkdtemp(join(this.root, 'installer-'))
    try {
      const installer = join(directory, 'install.sh')
      await run('/usr/bin/curl', ['--proto', '=https', '--tlsv1.2', '--fail', '--silent', '--show-error',
        '--max-time', '45', '--output', installer, 'https://releases.openai.com/codex/install.sh'], { signal, timeout: 50_000 })
      const bin = join(this.root, 'bin')
      // A private install root keeps the updater separate. Putting bin on PATH for the installer
      // prevents it from editing the user's shell profile, and avoids replacing another Codex install.
      const env = { CODEX_HOME: join(this.root, 'distribution'), CODEX_INSTALL_DIR: bin,
        CODEX_NON_INTERACTIVE: '1', PATH: [bin, '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(delimiter) }
      await run('/bin/sh', [installer], { env, signal, timeout: 340_000 })
      await access(this.binary, constants.X_OK)
      return this.binary
    } catch {
      signal.throwIfAborted()
      throw new Error('下载或安装 Codex 失败。请检查网络后重试。')
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }

  private async prepare(signal: AbortSignal, progress: (phase: LocalCodexPhase) => void): Promise<void> {
    progress('checking')
    const env = loginEnvironment(await this.environment())
    let binary = await this.find(env, signal)
    if (binary === undefined) {
      if (process.platform === 'darwin') progress('installing')
      binary = await this.install(signal)
    }
    const options = { cwd: homedir(), env, signal, windowsHide: true }
    if (await this.loggedIn(binary, env, signal)) return
    progress('signing-in')
    try {
      await run(binary, ['-c', 'forced_login_method="chatgpt"', 'login'], { ...options, timeout: 5 * 60_000 })
      if (await this.loggedIn(binary, env, signal)) return
    } catch { signal.throwIfAborted() }
    throw new Error('ChatGPT 登录未完成。确认浏览器中的登录结果后，可以再次点击此模型。')
  }
}

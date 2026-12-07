import { sprixTestOrigin } from './sprix-legacy-agent.ts'

const instructionPath = '/downloads/sprix-agent-install-prompt.txt'
const installerPath = '/downloads/sprix-agent-installer.zip'
const maximumInstructionBytes = 16_384

/** The current installation prompt is public and shared across both external hosts. */
export function createExternalBotConnection(
  applicationForProtocol: (url: string) => string,
  openExternal: (url: string) => Promise<void>,
) {
  let currentInstruction: Promise<string> | undefined

  function instruction(): Promise<string> {
    currentInstruction ??= (async () => {
      const response = await fetch(new URL(instructionPath, sprixTestOrigin), {
        redirect: 'error', signal: AbortSignal.timeout(8_000),
      })
      if (!response.ok || !response.headers.get('content-type')?.startsWith('text/plain')) {
        throw new Error('无法读取闪电 AI 的安装指令，请重试。')
      }
      const text = (await response.text()).trim()
      const installer = new URL(installerPath, sprixTestOrigin)
      const httpAlias = installer.href.replace(/^https:/, 'http:')
      const urls = text.match(/https?:\/\/[^\s<>()\[\]]+/g)
      if (Buffer.byteLength(text) > maximumInstructionBytes || !urls?.length
        || urls.some(url => url !== installer.href && url !== httpAlias)) {
        throw new Error('安装指令中的安装包地址无法核验。')
      }
      return text.replaceAll(httpAlias, installer.href)
    })().catch((error: unknown) => {
      currentInstruction = undefined
      throw error
    })
    return currentInstruction
  }

  async function open(host: unknown): Promise<'prefill-requested' | 'open-requested'> {
    if (host !== 'codex' && host !== 'workbuddy') throw new Error('外部应用类型无效。')
    const scheme = host === 'codex' ? 'codex://threads/new' : 'workbuddy://home'
    const name = host === 'codex' ? 'Codex' : 'WorkBuddy'
    if (!applicationForProtocol(scheme)) throw new Error('找不到可打开的 ' + name + '。请从应用程序手动打开并粘贴指令。')
    const prompt = await instruction()
    const prefill = scheme + '?prompt=' + encodeURIComponent(prompt)
    // Electron's Windows launcher rejects URLs longer than 2081 characters.
    const canPrefill = host === 'codex' && (process.platform !== 'win32' || prefill.length <= 2081)
    const url = canPrefill ? prefill : scheme
    try {
      await openExternal(url)
    } catch {
      throw new Error('无法打开 ' + name + '。请手动打开应用并粘贴指令。')
    }
    return canPrefill ? 'prefill-requested' : 'open-requested'
  }

  return { instruction, open }
}

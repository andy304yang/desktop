import { useEffect, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import css from './LocalCliSection.module.css'

type Provider = 'codex' | 'workbuddy'
type Status = 'missing' | 'signed-out' | 'connected' | 'workbuddy-connected'
type Phase = 'checking' | 'installing' | 'signing-in'

export interface LocalCliBridge {
  status(provider: Provider): Promise<Status>
  connect(provider: Provider): Promise<{ ok: true } | { ok: false; message: string }>
  cancel(provider: Provider): Promise<void>
  onProgress(listener: (phase: Phase) => void): () => void
}

const progress: Record<Phase, string> = {
  checking: '正在检查 CLI 和登录状态…',
  installing: '正在下载安装到本机…',
  'signing-in': '请在打开的浏览器里完成账号登录。',
}

export function LocalCliSection({ bridge }: { bridge: LocalCliBridge }) {
  const [provider, setProvider] = useState<Provider>('codex')
  const [state, setState] = useState<Status | null>(null)
  const [error, setError] = useState('')
  const [phase, setPhase] = useState<Phase | null>(null)
  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    let active = true
    void bridge.status(provider).then((status) => { if (active) setState(status) })
      .catch(() => { if (active) setError('读取 CLI 状态失败，请重新检测。') })
    return () => { active = false }
  }, [bridge, provider, refresh])

  function choose(value: Provider) {
    if (value === provider) return
    setProvider(value)
    setState(null)
    setError('')
  }

  async function connect() {
    setError('')
    setPhase('checking')
    const stop = bridge.onProgress(setPhase)
    try {
      const result = await bridge.connect(provider)
      if (result.ok) setState(provider === 'codex' ? 'connected' : 'workbuddy-connected')
      else setError(result.message)
    } catch { setError('连接失败，请重试。') }
    finally { stop(); setPhase(null) }
  }

  const status = state === 'connected' ? '已连接 ChatGPT' : state === 'signed-out' ? '已安装，待登录'
    : state === 'workbuddy-connected' ? '已连接 WorkBuddy' : state === 'missing' ? '未检测到 CLI' : '正在检测…'
  return <section className={css.section}>
    <p className={css.description}>CLI 是安装在电脑上的命令行程序。闪电 AI 可以在后台调用它，你可以在这里选择和检查要连接的服务。</p>
    <fieldset className={css.providers} disabled={phase !== null}>
      <legend>选择 CLI</legend>
      <label><input type="radio" name="local-cli" checked={provider === 'codex'} onChange={() => { choose('codex') }} /> Codex</label>
      <label><input type="radio" name="local-cli" checked={provider === 'workbuddy'} onChange={() => { choose('workbuddy') }} /> WorkBuddy</label>
    </fieldset>
    <div className={css.details}>
      <strong>{provider === 'codex' ? 'Codex CLI' : 'WorkBuddy Code CLI（codebuddy）'}</strong>
      <div role="status">{phase ? progress[phase] : error && state === null ? '检测失败' : status}</div>
      <p className={css.description}>{provider === 'codex'
        ? '通过本机 Codex CLI 使用自己的 ChatGPT 订阅额度。连接成功后，在聊天框的模型菜单选择「本机 Codex」。'
        : '通过腾讯官方 WorkBuddy Code CLI 使用自己的账号额度。连接后，在聊天框的模型菜单选择「本机 WorkBuddy」里的模型。'}</p>
      <div className={css.actions}>
        {(state === 'missing' || state === 'signed-out') && phase === null && <Button size="sm" onClick={() => { void connect() }}>
          {`${state === 'missing' ? '安装并连接' : '连接'} ${provider === 'codex' ? 'Codex' : 'WorkBuddy'}`}
        </Button>}
        {phase !== null ? <Button size="sm" onClick={() => { void bridge.cancel(provider).catch(() => {}) }}>取消</Button>
          : <Button size="sm" onClick={() => { setState(null); setError(''); setRefresh(n => n + 1) }}>重新检测</Button>}
        {provider === 'workbuddy' && <a href="https://www.workbuddy.cn/docs/cli/installation" target="_blank" rel="noreferrer">官方安装指南</a>}
      </div>
      {error && <div role="alert">{error}</div>}
    </div>
  </section>
}

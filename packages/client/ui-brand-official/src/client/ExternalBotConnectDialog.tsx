import { Button, Modal, writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives'
import { useEffect, useRef, useState } from 'react'
import { callMarket, marketError } from './MarketBridge.ts'
import { externalBotHosts as hosts } from './external-bot-hosts.ts'
import css from './MarketPages.module.css'

type Host = typeof hosts[number]

export function ExternalBotConnectDialog({ close }: { close: () => void }) {
  const [host, setHost] = useState<Host>(hosts[0])
  const [instruction, setInstruction] = useState<string>()
  const [loadError, setLoadError] = useState('')
  const [attempt, retry] = useState(0)
  const [copyStatus, setCopyStatus] = useState<'idle' | 'pending' | 'copied' | 'failed'>('idle')
  const [opening, setOpening] = useState(false)
  const [openFeedback, setOpenFeedback] = useState('')
  const interaction = useRef(0)

  useEffect(() => {
    let current = true
    setLoadError('')
    void callMarket<string>('externalBotInstruction').then((value) => {
      if (current) setInstruction(value)
    }).catch((error) => { if (current) setLoadError(marketError(error)) })
    return () => { current = false }
  }, [attempt])
  useEffect(() => () => { interaction.current++ }, [])
  useEffect(() => {
    if (copyStatus !== 'copied') return
    const timer = window.setTimeout(() => setCopyStatus('idle'), 1600)
    return () => window.clearTimeout(timer)
  }, [copyStatus])

  function select(next: Host) {
    interaction.current++
    setHost(next)
    setCopyStatus('idle')
    setOpening(false)
    setOpenFeedback('')
  }

  async function copy() {
    if (!instruction || copyStatus === 'pending') return
    const current = interaction.current
    setCopyStatus('pending')
    const copied = await writeClipboard(instruction)
    if (current === interaction.current) setCopyStatus(copied ? 'copied' : 'failed')
  }

  async function open() {
    if (!instruction || opening) return
    const current = interaction.current
    setOpening(true)
    setOpenFeedback('')
    try {
      const result = await callMarket<'prefill-requested' | 'open-requested'>('openExternalBot', { host: host.id })
      if (current !== interaction.current) return
      setOpenFeedback(result === 'prefill-requested'
        ? '请在 Codex 检查预填指令后自行发送。如未预填，可复制并手动粘贴。'
        : '请在 ' + host.name + ' 的对话输入框粘贴指令，检查后自行发送。')
    } catch (error) {
      if (current === interaction.current) setOpenFeedback(marketError(error))
    } finally {
      if (current === interaction.current) setOpening(false)
    }
  }

  return <Modal open title="连接外部 Agent" closeLabel="关闭连接" onClose={close} className={css.connectModal ?? ''}
    description="选择 Codex 或 WorkBuddy，在对应应用中发送连接指令。">
    <fieldset aria-label="选择应用" className={css.connectHosts}>
      {hosts.map(option => <label key={option.id} className={css.connectHost}>
        <input type="radio" name="sprix-external-host" checked={option === host}
          data-modal-autofocus={option === hosts[0] ? '' : undefined}
          onChange={() => select(option)} />
        <img src={option.icon} alt="" width={22} height={22} draggable={false}/>
        {option.name}
      </label>)}
    </fieldset>
    {loadError ? <div>
      <p role="alert" className={css.error}>{loadError}</p>
      <Button type="button" variant="outline" onClick={() => retry(value => value + 1)}>重试</Button>
    </div> : !instruction ? <p role="status">正在读取安装指令…</p> : <>
      <section className={css.connectInstruction} aria-label={host.name + ' 连接指令'}>
        <p>{instruction}</p>
        <Button type="button" variant="outline" disabled={copyStatus === 'pending'} onClick={() => void copy()}>
          {copyStatus === 'copied' ? '已复制' : '复制指令'}
        </Button>
        {copyStatus === 'failed' && <p role="status">复制失败，请手动选择并复制上方指令。</p>}
      </section>
      {openFeedback && <p role="status">{openFeedback}</p>}
    </>}
    <p className={css.connectNote}>通过 MCP 连接。需完成 Sprix 账户授权或其他必要操作时，按对应应用或页面的现有指引完成。</p>
    {instruction && !loadError && <div className={css.connectActions}>
      <Button variant="primary" disabled={opening} onClick={() => void open()}>打开 {host.name}</Button>
    </div>}
  </Modal>
}

import { ContentState, RetryButton, Button, IconCheckOutlineRegular, IconCopyOutlineRegular, Modal, writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives'
import { useEffect, useRef, useState } from 'react'
import { callMarket, marketError } from './MarketBridge.ts'
import { MarketIconButton, useMarketFocusHandoff } from './MarketWorkspace.tsx'
import { externalBotHosts as hosts } from './external-bot-hosts.ts'
import type { TaskFlowTranslate } from './locales.ts'
import css from './MarketPages.module.css'

type Host = typeof hosts[number]

export function ExternalBotConnectDialog({ close, initialHost = hosts[0].id, chooseHost = true, t }: {
  t: TaskFlowTranslate
  close: () => void
  initialHost?: Host['id']
  chooseHost?: boolean
}) {
  const [host, setHost] = useState<Host>(() => hosts.find(item => item.id === initialHost) ?? hosts[0])
  const [instruction, setInstruction] = useState<string>()
  const [loadError, setLoadError] = useState('')
  const [attempt, retry] = useState(0)
  const [retrying, setRetrying] = useState(false)
  const [copyStatus, setCopyStatus] = useState<'idle' | 'pending' | 'copied' | 'failed'>('idle')
  const [opening, setOpening] = useState(false)
  const [openFeedback, setOpenFeedback] = useState('')
  const interaction = useRef(0)
  const retryButton = useRef<HTMLButtonElement>(null)
  const openButton = useRef<HTMLButtonElement>(null)
  const handoffFocus = useMarketFocusHandoff()

  useEffect(() => {
    let current = true
    void callMarket<string>('externalBotInstruction').then((value) => {
      if (!current) return
      handoffFocus(retryButton.current, () => openButton.current)
      setInstruction(value)
      setLoadError('')
    }).catch((error: unknown) => { if (current) setLoadError(marketError(error)) })
      .finally(() => { if (current) setRetrying(false) })
    return () => { current = false }
  }, [attempt, handoffFocus])
  useEffect(() => () => { interaction.current++ }, [])
  useEffect(() => {
    if (copyStatus !== 'copied') return
    const timer = window.setTimeout(() => { setCopyStatus('idle') }, 1600)
    return () => { window.clearTimeout(timer) }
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
        ? t('connect.prefilled') : t('connect.paste'))
    } catch (error) {
      if (current === interaction.current) setOpenFeedback(marketError(error))
    } finally {
      if (current === interaction.current) setOpening(false)
    }
  }

  const copyLabel = t(copyStatus === 'copied' ? 'connect.copied' : 'connect.copy')
  const CopyIcon = copyStatus === 'copied' ? IconCheckOutlineRegular : IconCopyOutlineRegular
  const desktop = document.documentElement.hasAttribute('data-sprix-desktop')
  const actions = instruction && <>
    {desktop && <Button onClick={close}>{t('connect.cancel')}</Button>}
    <Button ref={openButton} variant="primary" loading={opening} onClick={() => void open()}>{t('connect.openApp', { host: host.name })}</Button>
  </>
  return <Modal open title={chooseHost ? t('connect.title') : t('connect.hostTitle', { host: host.name })}
    closeLabel={t('connect.close')} onClose={close} footer={desktop ? actions : undefined}
    className={css.connectModal ?? ''} contentClassName={css.connectDialogContent ?? ''}>
    {chooseHost && <fieldset aria-label={t('connect.chooseApp')} className={css.connectHosts}>
      {hosts.map(option => <label key={option.id} className={css.connectHost}>
        <input type="radio" name="sprix-external-host" checked={option === host}
          data-modal-autofocus={option.id === initialHost ? '' : undefined}
          onChange={() => { select(option) }} />
        <img src={option.icon} alt="" width={22} height={22} draggable={false}/>
        {option.name}
      </label>)}
    </fieldset>}
    {loadError ? <ContentState kind={retrying ? 'loading' : 'error'} label={retrying ? t('connect.loading') : loadError}
      action={<RetryButton ref={retryButton} loading={retrying} onClick={() => {
        setRetrying(true)
        retry(value => value + 1)
      }}>{t('connect.retry')}</RetryButton>} />
      : !instruction ? <ContentState kind="loading" label={t('connect.loading')} /> : <>
        <section className={css.connectInstruction} aria-label={t('connect.instructions', { host: host.name })}>
          <p className={css.instructionText}>{instruction}</p>
          <MarketIconButton label={copyLabel} icon={<CopyIcon aria-hidden="true" />}
            loading={copyStatus === 'pending'} onClick={() => void copy()} />
          {copyStatus === 'failed' && <p className={css.instructionError} role="status">{t('connect.copyFailed')}</p>}
        </section>
        <p className={css.connectNote} role="status">{openFeedback || t('connect.sendInstructions')}</p>
        {!desktop && <div className={css.connectActions}>{actions}</div>}
      </>}
  </Modal>
}

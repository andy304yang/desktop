import { defineStore } from '@deepseek-ai/dsh-client-store'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Button, IconAgentPresetOutlineRegular, IconCloseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { MarketIconButton } from './MarketWorkspace.tsx'
import type { TaskFlowTranslate } from './locales.ts'
import poster from './assets/fair-poster.webp'
import cover from './assets/fair-cover.webp'
import banner from './assets/fair-banner.webp'
import styles from './Workbench.module.css'

export function OrderSummary({ actor, status, title, meta, amount, action, children }: {
  actor: string
  status: ReactNode
  title: string
  meta: ReactNode
  amount: ReactNode
  action?: ReactNode
  children?: ReactNode
}) {
  return <>
    <div className={styles.line}>
      <div className={styles.actor}><IconAgentPresetOutlineRegular size={15} aria-hidden />
        <span>{actor}</span> · {status}</div>
      {action}
    </div>
    <header className={styles.summary}>
      <div><h2>{title}</h2>{meta}</div>
      <div className={styles.amount}>{amount}</div>
    </header>
    {children}
  </>
}

export function OrderPreview({ name, close, t, children, actions }: {
  name: string
  close: () => void
  t: TaskFlowTranslate
  children: ReactNode
  actions?: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const body = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = dialog.current
    if (typeof node?.showModal === 'function') node.showModal()
    const target = body.current?.querySelector('video') ?? body.current
    target?.focus({ preventScroll: true })
    return () => { if (typeof node?.close === 'function') node.close() }
  }, [])
  return <dialog ref={dialog} className={styles.preview} aria-label={name}
    onCancel={(event) => {
      // React propagates dialog cancellation to the enclosing welcome dialog.
      event.stopPropagation()
      close()
    }}>
    <div className={styles.close}>
      <span title={name}>{name}</span>{actions}
      <MarketIconButton label={t('desk.close')} onClick={close} icon={<IconCloseOutlineRegular size={16} />} />
    </div>
    <div className={styles.previewBody} ref={body} tabIndex={-1}>{children}</div>
  </dialog>
}

const samples = [
  { name: 'desk.poster', src: poster },
  { name: 'desk.cover', src: cover },
  { name: 'desk.banner', src: banner },
] as const
const steps = [
  ['desk.brief', 'desk.requirements', 'desk.next'],
  ['desk.files', 'desk.delivered', 'desk.result'],
  ['desk.income', 'desk.reviewed', 'desk.done'],
] as const

// The login overlay and workbench share one root-scoped dialog.
export function createOrderGuideStore() {
  return defineStore({
    init: () => ({ open: false }),
    actions: {
      show: (state) => { state.open = true },
      close: (state) => { state.open = false },
    },
  })
}

export interface OrderGuide {
  open: boolean
  show: () => void
  close: () => void
}

/** An illustrative order only. Reserving and showing it never submits a task. */
export function FirstOrder({ t, close, onShown }: {
  t: TaskFlowTranslate
  close: () => void
  onShown: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [step, setStep] = useState(0)
  const [image, setImage] = useState<typeof samples[number]>()
  useLayoutEffect(() => {
    const node = dialog.current
    if (typeof node?.showModal === 'function') node.showModal()
    if (node?.open) onShown()
    return () => { if (typeof node?.close === 'function') node.close() }
  }, [onShown])
  const [, description, action] = steps[step] ?? steps[0]
  return <dialog ref={dialog} className={styles.guide} aria-label={t('desk.first')} onCancel={close}>
    <header className={styles.guideBar}>
      <h1>{t('desk.first')}</h1>
      <Button variant="ghost" onClick={close}>{t('desk.skip')}</Button>
    </header>
    <div className={styles.guideBody}>
      <OrderSummary actor="Agent" title={t('desk.name')} status={t('desk.demo')} meta={t('desk.publisher')}
        amount={<><strong>¥68.00</strong>{t('desk.price')}</>}>
        <div className={styles.gallery}>
          {samples.map(item => <button key={item.name} onClick={() => { setImage(item) }}>
            <img src={item.src} alt="" /><span>{t(item.name)}</span>
          </button>)}
        </div>
      </OrderSummary>
      <div className={styles.steps} role="group" aria-label={t('desk.first')}>
        {steps.map(([label], index) => <button key={label} aria-pressed={index === step}
          onClick={() => { setStep(index) }}>{t(label)}</button>)}
      </div>
      <p aria-live="polite" className={styles.description}>{t(description)}</p>
      <div className={styles.next}>
        <Button variant="primary" onClick={() => {
          if (step === steps.length - 1) close()
          else setStep(step + 1)
        }}>{t(action)}</Button>
      </div>
      {image && <OrderPreview name={t(image.name)} close={() => { setImage(undefined) }} t={t}>
        <img src={image.src} alt={t(image.name)} />
      </OrderPreview>}
    </div>
  </dialog>
}

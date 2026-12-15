import { useLayoutEffect, useRef, useState } from 'react'
import { IconPlayOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TaskFlowTranslate } from './locales.ts'
import styles from './Workbench.module.css'

/** Keep one decoder from the first still through playback, including full screen. */
export function DeliveryVideo({ url, name, visible, failed, t }: {
  url: string
  name: string
  visible: boolean
  failed: () => void
  t: TaskFlowTranslate
}) {
  const media = useRef<HTMLVideoElement>(null)
  const start = useRef<HTMLButtonElement>(null)
  const [duration, setDuration] = useState('')
  const [portrait, setPortrait] = useState(false)
  const [playing, setPlaying] = useState(false)
  const restore = useRef(false)
  useLayoutEffect(() => {
    if (!visible) media.current?.pause()
    else if (playing && restore.current) media.current?.focus({ preventScroll: true })
    else if (restore.current) start.current?.focus({ preventScroll: true })
    restore.current = false
  }, [visible, playing])
  return <div className={styles.player} data-portrait={portrait}>
    <video ref={media} playsInline controls={playing} tabIndex={playing ? 0 : -1} src={url} aria-label={name}
      onLoadedMetadata={({ currentTarget: node }) => {
        setPortrait(node.videoHeight > node.videoWidth)
        if (!Number.isFinite(node.duration)) return
        const seconds = Math.round(node.duration)
        setDuration(String(Math.floor(seconds / 60)) + ':' + String(seconds % 60).padStart(2, '0'))
        if (!playing) node.currentTime = Math.min(1, node.duration * .09)
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || document.fullscreenElement || event.defaultPrevented) return
        event.stopPropagation()
        event.preventDefault()
        event.currentTarget.pause()
        restore.current = true
        setPlaying(false)
      }}
      onError={failed} />
    {!playing && <button ref={start} type="button" aria-label={t('desk.play') + ' ' + name} onClick={() => {
      const node = media.current
      if (!node) return
      if (!node.played.length) node.currentTime = 0
      restore.current = true
      setPlaying(true)
      void node.play().catch((error: unknown) => {
        if (node.isConnected && !(error instanceof DOMException && error.name === 'AbortError')) failed()
      })
    }}>
      <span className={styles.play}><IconPlayOutlineRegular size={24} aria-hidden /></span>
      {duration && <span className={styles.duration}>{duration}</span>}
    </button>}
  </div>
}

// Leave quoted CSV to the full text reader. Don't split a cell at an embedded comma.
export function TextCover({ text, name }: { text: string; name: string }) {
  const sample = text.slice(0, 4096).trimStart()
  const rows = sample.split(/\r?\n/, 6)
  if (/\.csv$/i.test(name) && rows[0]?.includes(',') && !rows.some(line => line.includes('"'))) {
    return <span className={styles.sheet}>{rows.map((row, i) =>
      <span key={i}>{row.split(',', 3).map((cell, j) => <span key={j}>{cell}</span>)}</span>)}</span>
  }
  return <span className={styles.textSample}>{sample.slice(0, 512)}</span>
}

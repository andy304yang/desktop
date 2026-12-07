/** File navigation feedback belongs to the individual inline reference that requested it. */
import { useEffect, useRef, useState } from 'react'
import type { UserTextNodeProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { Button, Modal, ReferenceChip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { NS } from './locales.ts'
import type {} from './user-text-rules.ts'

/** Session-authorized synchronous navigation; document reading belongs to the preview host. */
export interface FileReferenceInjected {
  /**
   * Open or reveal a file in the current Sidebar using the originating Session's authority.
   * @param path - decoded path from the reference.
   * @throws if navigation fails; the reference keeps a local retry/close dialog.
   */
  readonly openFile: (path: string) => void
  /** Resolve a reference from the live workspace root. @param path - Reference path. @returns Host path. */
  readonly resolveFilePath: (path: string) => string
  /** Check the current desktop file before opening a saved reference. */
  readonly checkFile?: (path: string, signal: AbortSignal) => Promise<'available' | 'missing' | 'unavailable'>
}

type FileReferenceProps = UserTextNodeProps<'file'> & InjectFace<FileReferenceInjected> & PropsLocale<typeof NS>

/**
 * Render a file chip and contain synchronous navigation failures without hiding the reference.
 * @param props - JSON node, interaction policy, Session-authorized navigation, and locale seat.
 * @returns an inline chip and, after a navigation failure, its body-portaled dialog.
 */
export function FileReference({ node, raw, interactive, openFile, resolveFilePath, checkFile, inputActions, sessionId, useContextMenu, t }: FileReferenceProps) {
  const { getTriggerProps } = useContextMenu()
  const [failure, setFailure] = useState<{
    sessionId: string, path: string, reason: 'missing' | 'unavailable', pickerBlocked?: true
  } | null>(null)
  const pending = useRef<AbortController>()
  const { path, label } = node.data
  const pickFiles = failure?.reason === 'missing' ? inputActions?.pickFiles : undefined
  useEffect(() => () => pending.current?.abort(), [sessionId, path, interactive])
  const close = () => {
    pending.current?.abort()
    setFailure(null)
  }
  const fail = (reason: 'missing' | 'unavailable') => { setFailure({ sessionId, path, reason }) }
  const navigate = (target: string) => {
    try {
      openFile(target)
    } catch {
      fail('unavailable')
      return
    }
    setFailure(null)
  }
  const open = () => {
    if (checkFile === undefined) return navigate(path)
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    const target = resolveFilePath(path)
    void checkFile(target, controller.signal).then(status => {
      if (controller.signal.aborted) return
      if (status === 'available') navigate(target)
      else fail(status)
    }).catch(() => {
      if (!controller.signal.aborted) fail('unavailable')
    })
  }
  return <>
    <ReferenceChip
      appearance="file"
      label={label}
      title={checkFile === undefined ? raw : resolveFilePath(path)}
      contextMenuProps={getTriggerProps(interactive ? () => ({ kind: 'file', value: { sessionId, path: resolveFilePath(path) } }) : undefined)}
      {...interactive ? { onActivate: open } : {}}
    />
    {interactive && failure !== null && failure.sessionId === sessionId && failure.path === path && <Modal
      open
      onClose={close}
      closeLabel={t('fileOpen.close')}
      title={t('fileOpen.title')}
      description={t(failure.reason === 'missing' ? 'fileOpen.missing' : 'fileOpen.failed', {
        path: checkFile === undefined ? path : resolveFilePath(path),
      })}
      footer={<>
        <Button variant="outline" onClick={close}>{t('fileOpen.close')}</Button>
        <Button variant={pickFiles ? 'outline' : 'primary'} onClick={open}>
          {t('fileOpen.retry')}
        </Button>
        {pickFiles && <Button variant="primary" onClick={() => {
          if (pickFiles()) close()
          else setFailure({ ...failure, pickerBlocked: true })
        }}>{t('fileOpen.addAgain')}</Button>}
      </>}
    >
      {failure.pickerBlocked && <p role="status">{t('fileOpen.pickerBlocked')}</p>}
    </Modal>}
  </>
}

/**
 * Render a directory as a label, even when the containing text permits file navigation.
 * @param props - resolved directory data and the original reference spelling.
 * @returns an inline non-interactive chip.
 */
export function FolderReference({ node, raw }: UserTextNodeProps<'folder'>) {
  return <ReferenceChip appearance="folder" label={node.data.label} title={raw} />
}

import { useRef, useState } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { WorkspaceCreateError, WorkspaceId, WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { WorkspaceBrowserProps } from '../contract/slots.ts'
import { isSprixDesktop } from '../sprix-desktop.ts'
import css from './WorkspaceBrowser.module.css'

type ProjectFolders = {
  pick(): Promise<string | null>
  status(path: string): Promise<string>
  planProjectFolder(title: string): Promise<string>
  createProjectFolder(title: string, path: string): Promise<string>
}

export function desktopProjectFolders(): ProjectFolders | undefined {
  if (!isSprixDesktop()) return
  const value = (window as Window & { __DSH_DIRECTORY_PICKER__?: Partial<ProjectFolders> }).__DSH_DIRECTORY_PICKER__
  if (value?.pick && value.status && value.planProjectFolder && value.createProjectFolder) return value as ProjectFolders
}

type Props = Pick<WorkspaceBrowserProps, 't' | 'createWorkspace'> & {
  folders: ProjectFolders
  workspaces: readonly WorkspaceView[]
  onClose(): void
  onCreated(workspace: WorkspaceId): void
}

export function DesktopProjectCreate({ t, folders, workspaces, createWorkspace, onClose, onCreated }: Props) {
  const [stage, setStage] = useState<'name' | 'picking' | 'confirm'>('name')
  const [name, setName] = useState('')
  const [source, setSource] = useState<string>()
  const [confirmation, setConfirmation] = useState<{ path: string; automatic: boolean }>()
  const [hostOverlaps, setHostOverlaps] = useState<readonly Pick<WorkspaceView, 'workspaceId' | 'title' | 'path'>[]>([])
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const [error, setError] = useState('')
  const title = name.trim()
  const path = stage === 'confirm' ? confirmation?.path : source
  const canonical = (value: string) => value.replaceAll('\\', '/').replace(/\/+$/, '')
  const overlaps = new Map(hostOverlaps.map(workspace => [workspace.workspaceId, workspace]))
  if (path !== undefined) for (const workspace of workspaces) {
    const other = canonical(workspace.path)
    const target = canonical(path)
    if (other !== target && (target.startsWith(other + '/') || other.startsWith(target + '/'))) {
      overlaps.set(workspace.workspaceId, workspace)
    }
  }

  async function run(action: () => Promise<void>) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try { await action() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { pending.current = false; setBusy(false) }
  }
  function nextStage() {
    if (!title || busy) return
    void run(async () => {
      if (source && await folders.status(source) !== 'available') throw new Error(t('edit.project.folderUnavailable'))
      if (source && workspaces.some(workspace => canonical(workspace.path) === canonical(source))) {
        throw new Error(t('create.project.occupied'))
      }
      setHostOverlaps([])
      setConfirmation({ path: source ?? await folders.planProjectFolder(title), automatic: source === undefined })
      setStage('confirm')
    })
  }
  function pickSource() {
    void run(async () => {
      setStage('picking')
      try {
        const picked = await folders.pick()
        if (picked) setSource(picked)
      } finally { setStage('name') }
    })
  }
  function confirm() {
    if (!confirmation || busy) return
    void run(async () => {
      if (confirmation.automatic) {
        try { await folders.createProjectFolder(title, confirmation.path) }
        catch (cause) { setStage('name'); throw cause }
        setSource(confirmation.path)
        setConfirmation({ path: confirmation.path, automatic: false })
      }
      try {
        const created = await createWorkspace({
          path: confirmation.path, title,
          ...(overlaps.size === 0 ? {} : { confirmedOverlaps: [...overlaps.keys()] }),
        })
        onCreated(created.workspaceId)
      } catch (cause) {
        if (!(cause instanceof Error) || cause.name !== 'WorkspaceCreateError') throw cause
        const { rpcError } = cause as WorkspaceCreateError
        if (rpcError.code !== 'workspace/path-overlap') throw cause
        setHostOverlaps(rpcError.details.workspaces)
      }
    })
  }
  function cancel() {
    if (pending.current) return
    setError('')
    if (stage === 'confirm') setStage('name')
    else onClose()
  }
  if (stage === 'picking') return null
  const dialogTitle = t(stage === 'confirm' ? 'create.project.confirm' : 'create.project.title')
  return <Modal open title={dialogTitle} closeLabel={t('close')} onClose={cancel}
    footer={<>
      <Button variant="outline" disabled={busy} onClick={cancel}>{t('cancel')}</Button>
      {stage === 'name' && <Button variant="primary" disabled={!title || busy} onClick={nextStage}>{t('create.project.title')}</Button>}
      {stage === 'confirm' && <Button variant="primary" disabled={busy} onClick={confirm}>{t('create.project.confirmAction')}</Button>}
    </>}>
    {stage === 'name' && <label className={css.projectFolder}>
      <span>{t('edit.project.name')}</span>
      <input className={css.renameInput} data-modal-autofocus maxLength={55} value={name} disabled={busy}
        onChange={event => setName(event.target.value)} onKeyDown={event => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); nextStage() }
        }} />
    </label>}
    {path && <section className={css.projectFolder} aria-label={t('edit.project.folder')}>
      <strong>{canonical(path).split('/').at(-1) || path}</strong><code>{path}</code>
    </section>}
    {stage === 'name' && !path && <section className={css.projectFolder} aria-label={t('edit.project.folder')}>
      <p>{t('create.project.automatic')}</p>
      <Button variant="outline" disabled={busy} onClick={pickSource}>{t('create.project.choose')}</Button>
    </section>}
    {stage === 'confirm' && <p>{t('create.project.access')}</p>}
    {stage === 'confirm' && overlaps.size > 0 && <section role="status">
      <p>{t('create.project.overlap')}</p>
      <ul>{[...overlaps.values()].map(workspace => <li key={workspace.workspaceId}>
        {workspace.title} <code>{workspace.path}</code>
      </li>)}</ul>
    </section>}
    {error && <p className={css.renameError} role="alert">{error}</p>}
  </Modal>
}

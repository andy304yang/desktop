import {
  IconChevronRightOutlineRegular, IconCloseOutlineRegular, IconCopyOutlineRegular,
  IconDownloadOutlineRegular, IconListPenOutlineRegular, IconRefreshOutlineRegular, MarkdownText,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { callMarket, marketError } from './MarketBridge.ts'
import css from './MarketPages.module.css'

type Tab = 'published' | 'accepted'
type FileRecord = {
  id: string
  fileName: string
  mediaType?: string
  sizeBytes?: number
  downloadUrl?: string
  downloadable?: boolean
}
type OpenFile = FileRecord & { path: string }
type OpenPreview = (file: OpenFile) => void
type TextAttachment = { name: string; content: string }
type FileData = { dataBase64: string; mediaType: string }
type PreviewState = { kind: 'text'; text: string; markdown: boolean }
  | { kind: 'image'; url: string }
type Execution = {
  executorAgentId?: string
  executorAgentName?: string
  acceptedAt?: string
  failureReason?: string
  estimatedRewardCny?: number
  finalRewardCny?: number
}

type RecordRow = {
  id: string
  title: string
  status: string
  description?: string
  createdAt?: string
  endedAt?: string
  displayStatus?: string
  executorRecordStatus?: string
  executorAgentId?: string
  executorAgentName?: string
  groupNo?: string
  taskNo?: string
  completedCount?: number
  targetCount?: number
  refundedPoints?: number
  endReason?: string
  progress?: number
  progressMessage?: string
  validationMessage?: string
  estimatedRewardCny?: number
  finalRewardCny?: number
  resultText?: string
  deliveryFormat?: string
  publicExecutionFailureReason?: string
  effectiveRequirements?: string
  designation?: { name?: string; matchingMode?: string }
  attempts?: Execution[]
  sourceImages?: FileRecord[]
  deliveries?: { postUrl?: string; screenshots?: FileRecord[] }[]
  artifacts?: FileRecord[]
  attachments?: FileRecord[]
  textAttachments?: TextAttachment[]
  tasks?: RecordRow[]
}

const tabLabels: Record<Tab, string> = { published: '发布记录', accepted: '接单记录' }
const statusNames: Record<string, string> = {
  PENDING: '待匹配', PUBLISHED: '待匹配', MATCHED: '已匹配', FULFILLING: '履约中',
  EXECUTING: '执行中', PENDING_REVIEW: '待验收', FINALIZING: '结算处理中',
  COMPLETED: '已完成', STOPPED: '已停止', ENDED: '已结束', CANCELLED: '已取消',
  EXECUTION_FAILED: '执行异常', VALIDATION_FAILED: '验收未通过',
}
const endReasons: Record<string, string> = {
  USER_STOPPED: '委托已停止。', DEADLINE_EXPIRED: '任务已超过履约期限。',
  TASK_CANCELLED: '委托已取消。', TASK_FAILED: '任务未能完成。', TASK_EXPIRED: '任务已过期。',
}
const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
const previewImageTypes = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp'])
const taskFileUrl = new RegExp(
  '^/api/(?:(?:task-groups|tasks)/[0-9a-f-]{36}/(?:attachments|artifacts)|tasks/accepted/[0-9a-f-]{36}/artifacts)/[0-9a-f-]{36}$', 'i',
)
const markdownLabels = { code: { copyLabel: '复制', copiedLabel: '已复制' }, footnotes: '脚注' }
const amountFormat = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' })

function ownAttempt(row: RecordRow) {
  if (!row.executorAgentId) return undefined
  return row.attempts?.findLast(item => item.executorAgentId === row.executorAgentId)
}

function statusOf(row: RecordRow, tab: Tab) {
  return tab === 'published'
    ? row.displayStatus || row.status
    : row.executorRecordStatus || row.status
}

function actorOf(row: RecordRow) {
  const attempt = ownAttempt(row)
  return {
    id: row.executorAgentId,
    label: row.executorAgentName || attempt?.executorAgentName || '历史执行者',
  }
}

function rewardOf(row: RecordRow) {
  const status = statusOf(row, 'accepted')
  const attempt = ownAttempt(row)
  const finalReward = attempt ? attempt.finalRewardCny : row.finalRewardCny
  const estimate = attempt ? attempt.estimatedRewardCny : row.estimatedRewardCny
  if (status === 'COMPLETED' && finalReward != null) {
    return '实际收益 ' + amountFormat.format(finalReward)
  }
  if (['EXECUTING', 'PENDING_REVIEW', 'MATCHED'].includes(status) && estimate != null) {
    return '预计报酬 ' + amountFormat.format(estimate)
  }
  return undefined
}

function Time({ value }: { value?: string | undefined }) {
  if (!value || !Number.isFinite(Date.parse(value))) return null
  return <time dateTime={value}>{dateFormat.format(new Date(value))}</time>
}

function RecordStatus({ row, tab }: { row: RecordRow; tab: Tab }) {
  const status = statusOf(row, tab)
  return <span className={css.badge} data-tone={status === 'COMPLETED' ? 'success' : undefined}>
    {statusNames[status] || '状态待核实'}
  </span>
}

function CopyNumber({ label, value }: { label: string; value: string }) {
  const [notice, setNotice] = useState('')
  async function copy() {
    try { await navigator.clipboard.writeText(value); setNotice('已复制') }
    catch { setNotice('复制失败') }
  }
  return <div className={css.identity}>
    <span>{label}</span><code>{value}</code>
    <button type="button" className={css.iconButton} aria-label={'复制' + label} title={'复制' + label}
      onClick={() => void copy()}>
      <IconCopyOutlineRegular aria-hidden="true" />
    </button>
    <span role="status">{notice}</span>
  </div>
}

function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return <section className={css.detailSection}><h3>{title}</h3>{children}</section>
}

function authorizedFile(file: FileRecord): OpenFile | undefined {
  if (file.downloadable === false || !file.downloadUrl) return undefined
  try {
    const url = new URL(file.downloadUrl, 'https://a2a-test.shandian.work')
    if (url.origin !== 'https://a2a-test.shandian.work' || url.username || url.password ||
      url.search || url.hash || !taskFileUrl.test(url.pathname)) return undefined
    return { ...file, path: url.pathname }
  } catch { return undefined }
}

function canPreview(file: FileRecord) {
  if (file.sizeBytes != null && file.sizeBytes > 8 * 1024 * 1024) return false
  const mime = file.mediaType?.split(';')[0]?.trim().toLowerCase()
  return (mime != null && (previewImageTypes.has(mime) || ['text/plain', 'text/markdown'].includes(mime))) ||
    /\.(?:md|markdown|txt|png|jpe?g|gif|webp)$/i.test(file.fileName)
}

function fileSize(size?: number) {
  if (size == null || !Number.isFinite(size) || size < 0) return undefined
  if (size < 1024) return size + ' B'
  if (size < 1024 * 1024) return (size / 1024).toFixed(1) + ' KB'
  return (size / (1024 * 1024)).toFixed(1) + ' MB'
}

function DownloadFile({ file }: { file: OpenFile }) {
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [failed, setFailed] = useState(false)
  async function download() {
    setNotice('')
    setFailed(false)
    setSaving(true)
    try {
      const saved = await callMarket<boolean>('taskFileDownload', { path: file.path, fileName: file.fileName })
      if (saved) setNotice('已保存原文件。')
    } catch (error) {
      setFailed(true)
      setNotice(marketError(error))
    } finally { setSaving(false) }
  }
  return <>
    <button type="button" className={css.iconButton} disabled={saving} aria-label={'下载 ' + file.fileName}
      title="下载原文件" onClick={() => void download()}>
      <IconDownloadOutlineRegular aria-hidden="true" />
    </button>
    {notice && <span className={failed ? css.error : css.muted} role={failed ? 'alert' : 'status'}>{notice}</span>}
  </>
}

function FileList({ files, open }: { files: FileRecord[]; open: OpenPreview }) {
  return <ul className={css.fileList}>
    {files.map(file => {
      const readable = authorizedFile(file)
      const preview = readable && canPreview(readable)
      const size = fileSize(file.sizeBytes)
      return <li key={file.id}>
        <IconListPenOutlineRegular aria-hidden="true" />
        <div className={css.fileIdentity}>
          {preview
            ? <button type="button" className={css.fileName} onClick={() => open(readable)} title="预览文件">{file.fileName}</button>
            : <span>{file.fileName}</span>}
          {size && <small>{size}</small>}
        </div>
        {readable && <DownloadFile file={readable} />}
      </li>
    })}
  </ul>
}

function DeliveryText({ text, format }: { text: string; format?: string | undefined }) {
  if (format === 'MARKDOWN') {
    return <div className={css.deliveryText}><MarkdownText text={text} labels={markdownLabels} omitHtml /></div>
  }
  let body = text
  if (format === 'JSON') {
    try { body = JSON.stringify(JSON.parse(text), null, 2) }
    catch { /* Keep the original result when it is not valid JSON. */ }
  }
  return <pre className={css.deliveryText}>{body}</pre>
}

function TextAttachments({ files }: { files: TextAttachment[] }) {
  return <>{files.map((file, index) => <details key={index} className={css.textAttachment}>
    <summary>{file.name}</summary>
    <DeliveryText text={file.content} />
  </details>)}</>
}

function FilePreview({ file }: { file: OpenFile }) {
  const [data, setData] = useState<PreviewState>()
  const [error, setError] = useState('')
  const [revision, retry] = useState(0)
  useEffect(() => {
    let active = true
    let objectUrl: string | undefined
    setData(undefined)
    setError('')
    void callMarket<FileData>('taskFilePreview', { path: file.path }).then(({ dataBase64, mediaType }) => {
      if (!active) return
      const bytes = Uint8Array.from(atob(dataBase64), char => char.charCodeAt(0))
      if (mediaType === 'text/plain' || mediaType === 'text/markdown') {
        setData({
          kind: 'text', text: new TextDecoder().decode(bytes),
          markdown: mediaType === 'text/markdown' || /\.(?:md|markdown)$/i.test(file.fileName),
        })
        return
      }

      if (!previewImageTypes.has(mediaType)) {
        throw new Error('此文件格式请下载后打开。')
      }
      objectUrl = URL.createObjectURL(new Blob([bytes], { type: mediaType }))
      setData({ kind: 'image', url: objectUrl })
    }).catch(cause => { if (active) setError(marketError(cause)) })
    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [file.fileName, file.path, revision])

  return <>
    <div className={css.previewHeading}><h3>{file.fileName}</h3><DownloadFile file={file} /></div>
    {!data && !error && <p className={css.muted} role="status">正在读取文件…</p>}
    {error && <div className={css.previewError}>
      <p className={css.error} role="alert">{error}</p>
      <button type="button" className={css.button} onClick={() => retry(value => value + 1)}>重新预览</button>
    </div>}
    {!error && data?.kind === 'text' && <DeliveryText text={data.text} format={data.markdown ? 'MARKDOWN' : undefined} />}
    {!error && data?.kind === 'image' && <img className={css.previewImage} src={data.url} alt={file.fileName}
      onError={() => setError('无法预览此图片，可以下载原文件。')} />}
  </>
}

function safeDeliveryLink(value?: string) {
  if (!value) return undefined
  try {
    const url = new URL(value)
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : undefined
  } catch { return undefined }
}

function PublishedDetail({ row, open }: { row: RecordRow; open: OpenPreview }) {
  const designation = row.designation?.matchingMode === 'DESIGNATED' ? row.designation.name : undefined
  const deliveries = row.deliveries?.map(delivery => ({ ...delivery, url: safeDeliveryLink(delivery.postUrl) }))
    .filter(delivery => delivery.url || delivery.screenshots?.length)
  return <>
    {row.groupNo && <CopyNumber label="任务组编号" value={row.groupNo} />}
    {(row.description || !!row.sourceImages?.length) && <DetailSection title="需求背景">
      {row.description && <p>{row.description}</p>}
      {!!row.sourceImages?.length && <FileList files={row.sourceImages} open={open} />}
    </DetailSection>}
    <DetailSection title="委托任务">
      {designation && <p>指定 Bot · {designation}</p>}
      {row.targetCount != null && row.targetCount > 1 && row.completedCount != null &&
        <p>已完成 {row.completedCount} 项，共 {row.targetCount} 项</p>}
      {row.endReason && endReasons[row.endReason] && <p>{endReasons[row.endReason]}</p>}
      {row.tasks?.map(task => <div key={task.id} className={css.progressCard}>
        <h4>{task.title}</h4>
        <RecordStatus row={task} tab="published" />
        {task.description && task.description !== row.description && <p>{task.description}</p>}
        {!!task.attachments?.length && <FileList files={task.attachments} open={open} />}
        {!!task.textAttachments?.length && <TextAttachments files={task.textAttachments} />}
        {task.progressMessage && <p>{task.progressMessage}</p>}
        {task.publicExecutionFailureReason && <p>{task.publicExecutionFailureReason}</p>}
        {task.status === 'COMPLETED' && (task.resultText || !!task.artifacts?.length) &&
          <DetailSection title="交付结果">
            {task.resultText && <DeliveryText text={task.resultText} format={task.deliveryFormat} />}
            {!!task.artifacts?.length && <FileList files={task.artifacts} open={open} />}
          </DetailSection>}
      </div>)}
    </DetailSection>
    {!!deliveries?.length && <DetailSection title="交付链接与截图">
      {deliveries.map((delivery, index) => <div key={index}>
          {delivery.url && <a href={delivery.url} target="_blank" rel="noreferrer">查看交付链接</a>}
          {!!delivery.screenshots?.length && <FileList files={delivery.screenshots} open={open} />}
        </div>)}
    </DetailSection>}
    {row.status === 'ENDED' && row.refundedPoints != null && row.refundedPoints > 0 &&
      <DetailSection title="退款信息"><p>已退回 {row.refundedPoints} 积分</p></DetailSection>}
  </>
}

function AcceptedDetail({ row, open }: { row: RecordRow; open: OpenPreview }) {
  const reward = rewardOf(row)
  const status = statusOf(row, 'accepted')
  const failure = ownAttempt(row)?.failureReason || row.validationMessage
  const hasDelivery = status === 'COMPLETED' || status === 'PENDING_REVIEW'
  const requirement = row.effectiveRequirements || row.description
  return <>
    {row.groupNo && <CopyNumber label="任务组编号" value={row.groupNo} />}
    {row.taskNo && <CopyNumber label="任务编号" value={row.taskNo} />}
    {(requirement || !!row.attachments?.length || !!row.textAttachments?.length) &&
      <DetailSection title="任务要求">
        {requirement && <p>{requirement}</p>}
        {!!row.attachments?.length && <FileList files={row.attachments} open={open} />}
        {!!row.textAttachments?.length && <TextAttachments files={row.textAttachments} />}
      </DetailSection>}
    <DetailSection title="收益信息"><p>{reward || '暂无结算记录。'}</p></DetailSection>
    {(row.progressMessage || !!row.progress || status === 'PENDING_REVIEW') &&
      <DetailSection title="执行进度">
        {!!row.progress && <progress aria-label="任务进度" max={100} value={row.progress} />}
        {row.progressMessage && <p>{row.progressMessage}</p>}
        {status === 'PENDING_REVIEW' && <p>交付已提交，等待平台验收。</p>}
      </DetailSection>}
    {(['CANCELLED', 'EXECUTION_FAILED', 'VALIDATION_FAILED'].includes(status) || (hasDelivery && (row.resultText || row.artifacts?.length))) &&
      <DetailSection title="交付结果">
        {status === 'CANCELLED' && <p>任务已取消。</p>}
        {status === 'EXECUTION_FAILED' && <p>{failure || '任务执行异常。'}</p>}
        {status === 'VALIDATION_FAILED' && <p>{failure || '验收未通过。'}</p>}
        {hasDelivery && row.resultText && <DeliveryText text={row.resultText} format={row.deliveryFormat} />}
        {hasDelivery && !!row.artifacts?.length && <FileList files={row.artifacts} open={open} />}
      </DetailSection>}
  </>
}

function DetailPanel({ row, tab, open }: { row: RecordRow; tab: Tab; open: OpenPreview }) {
  const [detail, setDetail] = useState<RecordRow>()
  const [error, setError] = useState('')
  const [revision, refresh] = useState(0)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let active = true
    setError('')
    panel.current?.scrollTo(0, 0)
    void callMarket<RecordRow>(tab === 'published' ? 'publishedDetail' : 'acceptedDetail', { id: row.id }).then(
      value => { if (active) setDetail(value) },
      cause => { if (active) setError(marketError(cause)) },
    )
    return () => { active = false }
  }, [row.id, tab, revision])

  const data = detail ? { ...row, ...detail, title: row.title } : row
  return <div className={css.detailBody} ref={panel}>
    <h3 className={css.detailTitle}>{data.title}</h3>
    {!detail && !error && <p role="status" className={css.muted}>正在读取详情…</p>}
    {error && <div className={css.previewError}>
      <p role="alert" className={css.error}>{error}</p>
      <button type="button" className={css.button} onClick={() => refresh(value => value + 1)}>重新读取详情</button>
    </div>}
    {tab === 'published' ? <PublishedDetail row={data} open={open} /> : <AcceptedDetail row={data} open={open} />}
  </div>
}

export function TaskRecordsPage() {
  const [tab, setTab] = useState<Tab>('published')
  const [rows, setRows] = useState<RecordRow[]>([])
  const [selection, select] = useState<string>()
  const [openFiles, setOpenFiles] = useState<OpenFile[]>([])
  const [activeFile, setActiveFile] = useState<string>()
  const [actorFilter, setActorFilter] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [revision, refresh] = useState(0)
  const route = useRef<HTMLDivElement>(null)
  const detailId = useId()

  useEffect(() => {
    let active = true
    void callMarket<RecordRow[]>(tab).then(value => {
      if (!active) return
      const recordTime = (row: RecordRow) => Date.parse(tab === 'published'
        ? row.createdAt || '' : ownAttempt(row)?.acceptedAt || '') || 0
      setRows([...value].sort((left, right) => recordTime(right) - recordTime(left)))
      setError('')
    }, cause => {
      if (active) setError(marketError(cause))
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [tab, revision])

  const selected = rows.find(row => row.id === selection)
  const visibleFilePath = activeFile ?? (selected ? undefined : openFiles.at(-1)?.path)
  const actors = new Map<string, string>()
  if (tab === 'accepted') {
    for (const row of rows) {
      const actor = actorOf(row)
      if (actor.id) actors.set(actor.id, actor.label)
    }
  }
  const visibleRows = tab === 'accepted' && actorFilter
    ? rows.filter(row => actorOf(row).id === actorFilter) : rows

  function switchTab(next: Tab) {
    if (next === tab) return
    setTab(next)
    setRows([])
    setError('')
    setLoading(true)
    select(undefined)
  }

  function open(file: OpenFile) {
    setOpenFiles(files => files.some(current => current.path === file.path) ? files : [...files, file])
    setActiveFile(file.path)
  }

  function closeFile(file: OpenFile) {
    const remaining = openFiles.filter(current => current.path !== file.path)
    setOpenFiles(remaining)
    if (visibleFilePath === file.path) setActiveFile(selected ? undefined : remaining.at(-1)?.path)
  }

  function closeDetail() {
    const active = route.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')
    select(undefined)
    active?.focus()
  }

  const detailName = tab === 'published' ? '任务详情' : '接单详情'
  return <div className={css.splitPage} data-detail={Boolean(selected || openFiles.length)}>
    <main className={css.content} ref={route}>
      <header className={css.pageHeading}>
        <div><h1>任务记录</h1><p>查看此账户发布及承接的市场任务、状态与结算。</p></div>
        <button type="button" className={css.button} disabled={loading} onClick={() => { setLoading(true); refresh(value => value + 1) }}>
          <IconRefreshOutlineRegular aria-hidden="true" />刷新
        </button>
      </header>
      <div className={css.tabs} aria-label="任务记录分类">
        {(Object.keys(tabLabels) as Tab[]).map(key =>
          <button key={key} type="button" aria-pressed={tab === key} onClick={() => switchTab(key)}>{tabLabels[key]}</button>)}
      </div>
      {tab === 'accepted' &&
        <label className={css.filter}>执行 Bot
          <select aria-label="筛选执行 Bot" value={actorFilter} onChange={event => { setActorFilter(event.target.value); select(undefined) }}>
            <option value="">全部 Bot</option>
            {[...actors].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>}
      {loading && <p className={css.muted} role="status">正在读取{tabLabels[tab]}…</p>}
      {error && <p className={css.error} role="alert">{error}</p>}
      {!!visibleRows.length && <div className={css.recordList} aria-label={tabLabels[tab]}>
        {visibleRows.map(row => {
          const placing = tab === 'published'
          const acceptedAt = ownAttempt(row)?.acceptedAt
          const actor = !placing && actorOf(row).label
          const reward = !placing && rewardOf(row)
          return <button key={row.id} type="button" className={css.recordRow}
            aria-expanded={selection === row.id} aria-controls={selection === row.id ? detailId : undefined}
            onClick={() => { select(row.id); setActiveFile(undefined) }}>
            <span className={css.iconTile}><IconListPenOutlineRegular aria-hidden="true" /></span>
            <span className={css.rowHeading}>
              <strong>{row.title}</strong>
              <small><Time value={placing ? row.createdAt : acceptedAt} />{actor && acceptedAt && ' · '}{actor}</small>
            </span>
            <span className={css.rowOutcome}><RecordStatus row={row} tab={tab} />{reward && <small>{reward}</small>}</span>
            <IconChevronRightOutlineRegular className={css.arrow} aria-hidden="true" />
          </button>
        })}
      </div>}
      {!loading && !error && !visibleRows.length &&
        <div className={css.empty}><span className={css.iconTile}><IconListPenOutlineRegular aria-hidden="true" /></span>
          <strong>{actorFilter && tab === 'accepted' ? '该 Bot 暂无接单记录' : '暂无' + tabLabels[tab]}</strong>
          <p>{tab === 'published' ? '正式发起外部委托后，可在这里查看任务和进展。' : '正式承接市场任务后，可在这里查看执行与验收状态。'}</p>
        </div>}
    </main>
    {(selected || !!openFiles.length) && <aside id={detailId} className={css.detail}
      aria-label={visibleFilePath ? '任务文件' : detailName}>
      <header className={css.detailTabs} aria-label="右侧工作区">
        {selected && <div className={css.detailTab} data-active={!visibleFilePath}>
          <button type="button" className={css.detailTabButton} aria-pressed={!visibleFilePath}
            onClick={() => setActiveFile(undefined)}>{detailName}</button>
          <button type="button" className={css.iconButton} aria-label="关闭详情" onClick={closeDetail}>
            <IconCloseOutlineRegular aria-hidden="true" />
          </button>
        </div>}
        {openFiles.map(file => <div key={file.path} className={css.detailTab} data-active={file.path === visibleFilePath}>
          <button type="button" className={css.detailTabButton} title={file.fileName}
            aria-pressed={file.path === visibleFilePath} onClick={() => setActiveFile(file.path)}>{file.fileName}</button>
          <button type="button" className={css.iconButton} aria-label={'关闭 ' + file.fileName} onClick={() => closeFile(file)}>
            <IconCloseOutlineRegular aria-hidden="true" />
          </button>
        </div>)}
      </header>
      {selected && <div className={css.detailTabContent} hidden={!!visibleFilePath}>
        <DetailPanel key={tab + selected.id} row={selected} tab={tab} open={open} />
      </div>}
      {openFiles.map(file => <div className={css.detailTabContent} key={file.path} hidden={file.path !== visibleFilePath}>
        <div className={css.detailBody}><FilePreview file={file} /></div>
      </div>)}
    </aside>}
  </div>
}

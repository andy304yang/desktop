import {
  Button, IconChevronRightOutlineRegular, IconCloseOutlineRegular, IconCopyOutlineRegular,
  IconDownloadOutlineRegular, IconListPenOutlineRegular, IconPanelLeftOutlineRegular, IconRefreshOutlineRegular,
  MarkdownText, Tag, type TagTone,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentProps, ReactNode, RefCallback } from 'react'
import type { UseSidebarRightTabInfo } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { callMarket, marketError } from './MarketBridge.ts'
import type { TaskFlowTranslate } from './locales.ts'
import { MarketAccountPage, MarketIconButton, MarketPageHeader, MarketPanelHeader, MarketRightPanel, readMarketWorkspace, restoreMarketFocus, useMarketFocusHandoff, useMarketRightPanel, writeMarketWorkspace, type RightWorkspace } from './MarketWorkspace.tsx'
import css from './MarketPages.module.css'
import recordCss from './TaskRecords.module.css'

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
type FileTaskContext = { title: string; status: string; tab: Tab; actorId: string | undefined }
type FilePreviewEntry = { file: OpenFile; task: FileTaskContext }
type TextAttachment = { name: string; content: string }
type OfficePage = { dataBase64: string; page?: number; sheet?: string }
type FileData = { dataBase64: string; mediaType: string } | { images: OfficePage[] }
type PreviewState = { kind: 'text'; text: string; markdown: boolean }
  | { kind: 'image'; url: string }
  | { kind: 'office'; images: { url: string; label: string }[] }
type Execution = {
  status?: string
  executionPhase?: string
  finalSubmittedAt?: string
  progress?: number
  progressMessage?: string
  executorAgentId?: string
  executorAgentName?: string
  acceptedAt?: string
  failureReason?: string
  estimatedRewardCny?: number
}
type ProgressReport = { id: number; createdAt: string; message: string; progress?: number }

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
  taskGroupNo?: string
  taskGroupId?: string
  taskNo?: string
  executionPhase?: string
  finalSubmittedAt?: string
  completedCount?: number
  targetCount?: number
  refundedPoints?: number
  refundPostedAt?: string
  finalResult?: string
  endReason?: string
  progress?: number
  progressMessage?: string
  progressHistory?: ProgressReport[] | null
  validationMessage?: string
  estimatedRewardCny?: number
  postedRewardCny?: number
  publisherCancelled?: true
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
const acceptedStatusNames: Record<string, string> = {
  ACCEPTED: '待处理', MATCHED: '待处理', PENDING: '待处理',
  EXECUTING: '执行中', PENDING_REVIEW: '执行中',
  COMPLETED: '已完成', CANCELLED: '已结束', EXPIRED: '已结束',
  DECLINED: '已结束', EXECUTION_FAILED: '已结束', VALIDATION_FAILED: '已结束',
}
const endReasons: Record<string, string> = {
  USER_STOPPED: '委托已停止。', DEADLINE_EXPIRED: '任务已超过履约期限。',
  TASK_CANCELLED: '委托已取消。', TASK_FAILED: '任务未能完成。', TASK_EXPIRED: '任务已过期。',
}
const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
const previewImageTypes = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp'])
const taskUuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const taskFileUrl = new RegExp(
  '^/api/(?:(?:task-groups|tasks)/[0-9a-f-]{36}/(?:attachments|artifacts)|tasks/accepted/[0-9a-f-]{36}/artifacts)/[0-9a-f-]{36}$', 'i',
)
export const chatTaskDetail = 'sprix-chat-task-detail'
export const chatTaskFile = 'sprix-chat-task-file'
const chatTaskFilePrefix = 'dsh-resource://' + chatTaskFile + '/'

declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
  interface SidebarRightResourceParamsMap {
    'sprix-chat-task-file': { taskFileName: string }
  }
}

function chatFileReference(address: string) {
  if (!address.startsWith(chatTaskFilePrefix)) return
  const [encodedAccount, tab, rowId, encodedPath, ...rest] = address.slice(chatTaskFilePrefix.length).split('/')
  if (!encodedAccount || (tab !== 'published' && tab !== 'accepted') || !rowId || !taskUuid.test(rowId)
    || !encodedPath || rest.length) return
  try {
    const path = decodeURIComponent(encodedPath)
    if (taskFileUrl.test(path)) return { accountId: decodeURIComponent(encodedAccount), tab, rowId, path } as const
  } catch { /* A malformed resource address does not refer to a task file. */ }
}

export const chatTaskFileDefinition = {
  id: chatTaskFile,
  kind: chatTaskFile,
  patterns: [chatTaskFilePrefix + '**'],
  canOpen: (address: string) => chatFileReference(address) !== undefined,
  title: () => '任务文件',
}

const markdownLabels = { code: { copyLabel: '复制', copiedLabel: '已复制' }, footnotes: '脚注' }
const amountFormat = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' })
const recordNavigationListeners = new Set<() => void>()
let requestedRecord: { accountId: string; recordId: string; tab: Tab } | undefined

export function requestWalletRecord(accountId: string, recordId: string, tab: Tab) {
  requestedRecord = { accountId, recordId, tab }
  for (const listener of recordNavigationListeners) listener()
}

function ownAttempt(row: RecordRow) {
  // The accepted endpoint scopes attempts to the current user.
  return row.attempts?.findLast(item => item.acceptedAt && Number.isFinite(Date.parse(item.acceptedAt))
    && (!row.executorAgentId || item.executorAgentId === row.executorAgentId))
}

function statusOf(row: RecordRow, tab: Tab) {
  if (tab === 'published') return row.displayStatus || row.status
  const attempt = ownAttempt(row)
  const status = attempt?.status || row.executorRecordStatus || row.status
  if (['ACCEPTED', 'MATCHED', 'EXECUTING'].includes(status)) {
    const phase = attempt?.executionPhase ?? row.executionPhase
    const submitted = attempt?.finalSubmittedAt ?? row.finalSubmittedAt
    if (phase === 'CONFIRMING_RESULT' || (submitted && Number.isFinite(Date.parse(submitted)))
      || row.executorRecordStatus === 'PENDING_REVIEW') return 'PENDING_REVIEW'
  }
  return status
}

function actorOf(row: RecordRow) {
  const attempt = ownAttempt(row)
  return {
    id: attempt?.executorAgentId || row.executorAgentId,
    label: attempt?.executorAgentName || row.executorAgentName || '历史执行者',
  }
}

function rewardOf(row: RecordRow) {
  const status = statusOf(row, 'accepted')
  const attempt = ownAttempt(row)
  const estimate = attempt ? attempt.estimatedRewardCny : row.estimatedRewardCny
  const posted = row.postedRewardCny
  if (status === 'COMPLETED' && posted !== undefined && Number.isFinite(posted) && posted > 0) {
    return '实际收益 ' + amountFormat.format(posted)
  }
  if (['EXECUTION_FAILED', 'VALIDATION_FAILED'].includes(status)) return '本单收益 ' + amountFormat.format(0)
  if (['ACCEPTED', 'EXECUTING', 'PENDING_REVIEW', 'MATCHED'].includes(status) && estimate != null) {
    return '预计报酬 ' + amountFormat.format(estimate)
  }
  return undefined
}

function acceptedListOutcome(row: RecordRow) {
  return row.publisherCancelled ? '需求方已取消' : rewardOf(row)
}

function refundOf(row: RecordRow) {
  const points = row.refundedPoints ?? 0
  if (row.status === 'ENDED' && Number.isSafeInteger(points) && points > 0) {
    return { text: '已退回 ' + points.toLocaleString('zh-CN') + ' 积分', postedAt: row.refundPostedAt }
  }
  if (row.status === 'FINALIZING') {
    return { text: '正在确认履约结果及资金' }
  }
  return undefined
}

function Time({ value }: { value?: string | undefined }) {
  if (!value || !Number.isFinite(Date.parse(value))) return null
  return <time dateTime={value}>{dateFormat.format(new Date(value))}</time>
}

function RecordStatus({ row, tab, inDetail = false }: { row: RecordRow; tab: Tab; inDetail?: boolean }) {
  return <TaskStatus status={statusOf(row, tab)} tab={tab} inDetail={inDetail} />
}

function TaskStatus({ status, tab, inDetail }: { status: string; tab: Tab; inDetail: boolean }) {
  const label = (tab === 'accepted' ? acceptedStatusNames : statusNames)[status] || '状态待核实'
  const tone: TagTone = status === 'COMPLETED' ? inDetail ? 'neutral' : 'quiet'
    : ['EXECUTION_FAILED', 'VALIDATION_FAILED'].includes(status) ? 'danger'
      : ['PENDING_REVIEW', 'FINALIZING'].includes(status) ? 'warning'
        : ['MATCHED', 'ACCEPTED', 'EXECUTING', 'FULFILLING'].includes(status) ? 'info' : 'neutral'
  return <Tag tone={tone} className={recordCss.recordStatus}>{label}</Tag>
}

function filePreviewEntry(file: OpenFile, row: RecordRow, tab: Tab): FilePreviewEntry {
  return { file, task: { title: row.title, status: statusOf(row, tab), tab, actorId: tab === 'accepted' ? actorOf(row).id : undefined } }
}

const monthFormat = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long' })
const inMonthFormat = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

function recordDate(row: RecordRow, tab: Tab) {
  return tab === 'published' ? row.createdAt : ownAttempt(row)?.acceptedAt
}

function groupByMonth(rows: RecordRow[], tab: Tab) {
  const groups = new Map<string, RecordRow[]>()
  for (const row of rows) {
    const date = new Date(recordDate(row, tab) ?? '')
    const month = Number.isFinite(date.getTime()) ? monthFormat.format(date) : '未记录时间'
    const group = groups.get(month)
    if (group) group.push(row)
    else groups.set(month, [row])
  }
  return groups
}

function RecordItem({ row, tab, open, controls, expanded }: {
  row: RecordRow
  tab: Tab
  open: () => void
  controls: string | undefined
  expanded: boolean
}) {
  const time = recordDate(row, tab)
  const date = time ? new Date(time) : undefined
  const validTime = date && Number.isFinite(date.getTime())
  const actor = tab === 'accepted' ? actorOf(row).label : undefined
  const refund = tab === 'published' ? refundOf(row) : undefined
  const outcome = tab === 'published' ? refund?.text : acceptedListOutcome(row)
  return <Button className={recordCss.row} data-record-id={row.id}
    aria-expanded={expanded} aria-controls={controls} onClick={open}>
    <span className={recordCss.rowText}>
      <strong>{row.title}</strong>
      {(validTime || actor || outcome) && <small className={recordCss.meta}>
        {validTime && <time dateTime={time}>{inMonthFormat.format(date)}</time>}
        {actor && <span>{actor}</span>}
        {outcome && <span><span>{outcome}</span>{refund?.postedAt && <> · <Time value={refund.postedAt}/></>}</span>}
      </small>}
    </span>
    <RecordStatus row={row} tab={tab} />
    <IconChevronRightOutlineRegular className={recordCss.arrow} aria-hidden="true" />
  </Button>
}

function CopyNumber({ label, value }: { label: string; value: string }) {
  const [notice, setNotice] = useState('')
  async function copy() {
    try { await navigator.clipboard.writeText(value); setNotice('已复制') }
    catch { setNotice('复制失败') }
  }
  return <div className={css.identity}>
    <span>{label}</span><code>{value}</code>
    <MarketIconButton label={'复制' + label} icon={<IconCopyOutlineRegular aria-hidden="true" />} onClick={() => void copy()} />
    <span role="status">{notice}</span>
  </div>
}

function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return <section className={css.detailSection}><h3 className={css.sectionTitle}>{title}</h3>{children}</section>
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
    /\.(?:md|markdown|txt|png|jpe?g|gif|webp|docx?|xlsx?|pptx?)$/i.test(file.fileName)
}

class RecordUnavailableError extends Error {}

async function readRecordDetail(accountId: string, tab: Tab, id: string) {
  const row = await callMarket<RecordRow | null>(tab === 'published' ? 'publishedDetail' : 'acceptedDetail', { accountId, id })
  if (row === null) throw new RecordUnavailableError('该任务详情当前不可查看。')
  if (row?.id !== id) throw new Error('无法核对该任务的详情。')
  if (tab === 'accepted' && !ownAttempt(row)) throw new RecordUnavailableError('该任务没有当前账户的正式承接记录。')
  return row
}

function useVisibleRecordRefresh(refresh: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return
    function refreshVisible() {
      if (document.visibilityState === 'visible') refresh()
    }
    const timer = window.setInterval(refreshVisible, 30_000)
    window.addEventListener('focus', refreshVisible)
    document.addEventListener('visibilitychange', refreshVisible)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshVisible)
      document.removeEventListener('visibilitychange', refreshVisible)
    }
  }, [refresh, enabled])
}

function previewableFiles(row: RecordRow, tab: Tab): OpenFile[] {
  const deliveries = statusOf(row, tab) === 'COMPLETED'
  const files = tab === 'accepted'
    ? [...(row.attachments ?? []), ...(deliveries ? row.artifacts ?? [] : [])]
    : [
      ...(row.sourceImages ?? []),
      ...(row.deliveries ?? []).flatMap(delivery => delivery.screenshots ?? []),
      ...(row.tasks ?? []).flatMap(task => [
        ...(task.attachments ?? []), ...(task.status === 'COMPLETED' ? task.artifacts ?? [] : []),
      ]),
    ]
  return files.map(authorizedFile).filter((file): file is OpenFile => !!file && canPreview(file))
}

function fileSize(size?: number) {
  if (size == null || !Number.isFinite(size) || size < 0) return undefined
  if (size < 1024) return size + ' B'
  if (size < 1024 * 1024) return (size / 1024).toFixed(1) + ' KB'
  return (size / (1024 * 1024)).toFixed(1) + ' MB'
}

function DownloadFile({ accountId, file }: { accountId: string; file: OpenFile }) {
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [failed, setFailed] = useState(false)
  async function download() {
    setNotice('')
    setFailed(false)
    setSaving(true)
    try {
      const saved = await callMarket<boolean>('taskFileDownload', { accountId, path: file.path, fileName: file.fileName })
      if (saved) setNotice('已保存原文件。')
    } catch (error) {
      setFailed(true)
      setNotice(marketError(error))
    } finally { setSaving(false) }
  }
  return <>
    <MarketIconButton label={'下载 ' + file.fileName} tooltip="下载原文件" icon={<IconDownloadOutlineRegular aria-hidden="true" />}
      loading={saving} onClick={() => void download()} />
    {saving && <span className={css.muted} role="status">正在保存…</span>}
    {notice && <span className={failed ? css.error : css.muted} role={failed ? 'alert' : 'status'}>{notice}</span>}
  </>
}

function FileList({ accountId, files, open }: { accountId: string; files: FileRecord[]; open: OpenPreview }) {
  return <ul className={css.fileList}>
    {files.map((file) => {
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
        {readable && <DownloadFile accountId={accountId} file={readable} />}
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

function FilePreview({ accountId, file, task, sourceLabel }: { accountId: string; sourceLabel: string } & FilePreviewEntry) {
  const [data, setData] = useState<PreviewState>()
  const [error, setError] = useState('')
  const [revision, retry] = useState(0)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    let active = true
    const urls: string[] = []
    setData(undefined)
    setError('')
    const objectUrl = (dataBase64: string, mediaType: string) => {
      const bytes = Uint8Array.from(atob(dataBase64), char => char.charCodeAt(0))
      const url = URL.createObjectURL(new Blob([bytes], { type: mediaType }))
      urls.push(url)
      return url
    }
    void callMarket<FileData>('taskFilePreview', { accountId, path: file.path, fileName: file.fileName }).then((result) => {
      if (!active) return
      if ('images' in result) {
        setData({ kind: 'office', images: result.images.map((image, index) => ({
          url: objectUrl(image.dataBase64, 'image/png'),
          label: image.sheet || '第 ' + (image.page ?? index + 1) + ' 页',
        })) })
        return
      }
      const { dataBase64, mediaType } = result
      if (mediaType === 'text/plain' || mediaType === 'text/markdown') {
        setData({
          kind: 'text', text: new TextDecoder().decode(Uint8Array.from(atob(dataBase64), char => char.charCodeAt(0))),
          markdown: mediaType === 'text/markdown' || /\.(?:md|markdown)$/i.test(file.fileName),
        })
        return
      }

      if (!previewImageTypes.has(mediaType)) {
        throw new Error('此文件格式请下载后打开。')
      }
      setData({ kind: 'image', url: objectUrl(dataBase64, mediaType) })
    }).catch((cause) => { if (active) setError(marketError(cause)) })
    return () => {
      active = false
      urls.forEach(url => URL.revokeObjectURL(url))
    }
  }, [accountId, file.fileName, file.path, revision])

  return <>
    <div className={recordCss.fileTaskContext} role="group" aria-label={sourceLabel}>
      <span>{task.title}</span>
      <TaskStatus status={task.status} tab={task.tab} inDetail />
    </div>
    <div className={css.previewHeading}>
      <h3 ref={heading} tabIndex={-1}>{file.fileName}</h3>
      <DownloadFile accountId={accountId} file={file} />
    </div>
    {!data && !error && <p className={css.muted} role="status">正在读取文件…</p>}
    {error && <div className={css.previewError}>
      <p className={css.error} role="alert">{error}</p>
      <Button variant="outline" size="sm" onClick={(event) => {
        if (document.activeElement === event.currentTarget) heading.current?.focus()
        retry(value => value + 1)
      }}>重新预览</Button>
    </div>}
    {!error && data?.kind === 'text' && <DeliveryText text={data.text} format={data.markdown ? 'MARKDOWN' : undefined} />}
    {!error && data?.kind === 'office' && <div className={css.officePages}>
      {data.images.map(image => <figure key={image.url}>
        <figcaption>{image.label}</figcaption>
        <img className={css.previewImage} src={image.url} loading="lazy" alt={image.label}
          onError={() => setError('无法显示此 Office 文件，可以下载原文件。')} />
      </figure>)}
    </div>}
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

function PublishedDetail({ accountId, row, open }: { accountId: string; row: RecordRow; open: OpenPreview }) {
  const refund = refundOf(row)
  const designation = row.designation?.matchingMode === 'DESIGNATED' ? row.designation.name : undefined
  const deliveries = row.deliveries?.map(delivery => ({ ...delivery, url: safeDeliveryLink(delivery.postUrl) }))
    .filter(delivery => delivery.url || delivery.screenshots?.length)
  return <>
    {row.groupNo && <CopyNumber label="任务组编号" value={row.groupNo} />}
    {(row.description || !!row.sourceImages?.length) && <DetailSection title="需求背景">
      {row.description && <p>{row.description}</p>}
      {!!row.sourceImages?.length && <FileList accountId={accountId} files={row.sourceImages} open={open} />}
    </DetailSection>}
    <DetailSection title="委托任务">
      {designation && <p>指定 Bot · {designation}</p>}
      {row.targetCount != null && row.targetCount > 1 && row.completedCount != null &&
        <p>已完成 {row.completedCount} 项，共 {row.targetCount} 项</p>}
      {row.status === 'ENDED' && row.endReason && endReasons[row.endReason] && <p>{endReasons[row.endReason]}</p>}
      {row.finalResult === 'PARTIALLY_SUCCEEDED' && <p>部分任务已完成。</p>}
      {row.tasks?.map(task => <div key={task.id} className={css.progressCard}>
        <h4>{task.title}</h4>
        <RecordStatus row={task} tab="published" />
        {task.description && task.description !== row.description && <p>{task.description}</p>}
        {!!task.attachments?.length && <FileList accountId={accountId} files={task.attachments} open={open} />}
        {!!task.textAttachments?.length && <TextAttachments files={task.textAttachments} />}
        {task.progressMessage && <p>{task.progressMessage}</p>}
        {task.publicExecutionFailureReason && <p>{task.publicExecutionFailureReason}</p>}
        {task.status === 'COMPLETED' && (task.resultText || !!task.artifacts?.length) &&
          <DetailSection title="交付结果">
            {task.resultText && <DeliveryText text={task.resultText} format={task.deliveryFormat} />}
            {!!task.artifacts?.length && <FileList accountId={accountId} files={task.artifacts} open={open} />}
          </DetailSection>}
      </div>)}
    </DetailSection>
    {!!deliveries?.length && <DetailSection title="交付链接与截图">
      {deliveries.map((delivery, index) => <div key={index}>
        {delivery.url && <a href={delivery.url} target="_blank" rel="noreferrer">查看交付链接</a>}
        {!!delivery.screenshots?.length && <FileList accountId={accountId} files={delivery.screenshots} open={open} />}
      </div>)}
    </DetailSection>}
    {refund && <DetailSection title="退款信息">
      <p>{refund.text}</p>
      {refund.postedAt && <p>到账时间 <Time value={refund.postedAt} /></p>}
    </DetailSection>}
  </>
}

function AcceptedDetail({ accountId, row, open }: { accountId: string; row: RecordRow; open: OpenPreview }) {
  const reward = rewardOf(row)
  const status = statusOf(row, 'accepted')
  const attempt = ownAttempt(row)
  const failure = attempt?.failureReason || row.validationMessage
  const progress = attempt?.progress ?? row.progress
  const history = row.progressHistory ?? []
  const rawProgressMessage = attempt?.progressMessage ?? row.progressMessage
  const waitingForReview = status === 'PENDING_REVIEW'
  const currentMessage = rawProgressMessage?.trim()
  const reviewMessage = waitingForReview &&
    /^(?:交付已提交(?:[，,]\s*等待平台验收)?|等待平台验收)[。.]?$/.test(currentMessage ?? '')
  const progressMessage = reviewMessage || history.at(-1)?.message === currentMessage ? undefined : currentMessage
  const hasDelivery = status === 'COMPLETED'
  const groupNumber = row.groupNo || row.taskGroupNo || (row.taskGroupId && taskUuid.test(row.taskGroupId) ? row.taskGroupId : undefined)
  const taskNumber = row.taskNo || (taskUuid.test(row.id) ? row.id : undefined)
  const requirement = row.effectiveRequirements || row.description
  return <>
    {groupNumber && <CopyNumber label="任务组编号" value={groupNumber} />}
    {taskNumber && <CopyNumber label="任务编号" value={taskNumber} />}
    {(requirement || !!row.attachments?.length || !!row.textAttachments?.length) &&
      <DetailSection title="任务要求">
        {requirement && <p>{requirement}</p>}
        {!!row.attachments?.length && <FileList accountId={accountId} files={row.attachments} open={open} />}
        {!!row.textAttachments?.length && <TextAttachments files={row.textAttachments} />}
      </DetailSection>}
    <DetailSection title="收益信息"><p>{row.publisherCancelled ? '执行未消耗积分。' : reward || '暂无结算记录。'}</p></DetailSection>
    {(progressMessage || !!progress || waitingForReview || history.length > 0 || row.progressHistory === null) &&
      <DetailSection title="执行进度">
        {!!progress && <progress aria-label="任务进度" max={100} value={progress} />}
        {history.length > 0 && <ol className={css.progressHistory} aria-label="执行进度记录">
          {history.map(report => <li key={report.id}>
            <div className={css.progressReportHeader}>
              <Time value={report.createdAt} />
              {report.progress !== undefined && <span>{report.progress}%</span>}
            </div>
            <p>{report.message}</p>
          </li>)}
        </ol>}
        {progressMessage && <p>{progressMessage}</p>}
        {waitingForReview && <p>交付已提交，等待平台验收。</p>}
        {row.progressHistory === null && <p role="status" className={css.muted}>暂时无法读取历次进度。</p>}
      </DetailSection>}
    {(['CANCELLED', 'EXECUTION_FAILED', 'VALIDATION_FAILED'].includes(status) || (hasDelivery && (row.resultText || row.artifacts?.length))) &&
      <DetailSection title="交付结果">
        {status === 'CANCELLED' && <p>{row.publisherCancelled ? '需求方已取消。' : '本次执行已结束。'}</p>}
        {status === 'EXECUTION_FAILED' && <p>{failure || '任务执行异常。'}</p>}
        {status === 'VALIDATION_FAILED' && <p>{failure || '验收未通过。'}</p>}
        {hasDelivery && row.resultText && <DeliveryText text={row.resultText} format={row.deliveryFormat} />}
        {hasDelivery && !!row.artifacts?.length && <FileList accountId={accountId} files={row.artifacts} open={open} />}
      </DetailSection>}
  </>
}

function DetailPanel({ accountId, id, row, tab, open, listRevision, refreshInChat = false }: {
  accountId: string
  id: string
  row: RecordRow | undefined
  tab: Tab
  open: (preview: FilePreviewEntry) => void
  listRevision: number
  refreshInChat?: boolean
}) {
  const [detail, setDetail] = useState<RecordRow>()
  const [error, setError] = useState('')
  const [unavailable, setUnavailable] = useState(false)
  const [revision, refresh] = useState(0)
  const refreshDetail = useCallback(() => refresh(value => value + 1), [])
  useVisibleRecordRefresh(refreshDetail, refreshInChat)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let active = true
    setError('')
    void readRecordDetail(accountId, tab, id).then((value) => {
      if (active) {
        setDetail(value)
        setUnavailable(false)
      }
    }).catch((cause) => {
      if (!active) return
      if (cause instanceof RecordUnavailableError) {
        setDetail(undefined)
        setUnavailable(true)
      }
      setError(marketError(cause))
    })
    return () => { active = false }
  }, [accountId, id, tab, revision, listRevision])

  const data = unavailable ? undefined : detail && row ? { ...row, ...detail, title: row.title } : detail ?? row
  const Detail = tab === 'published' ? PublishedDetail : AcceptedDetail
  return <div className={[css.detailBody, recordCss.detailContent].join(' ')} ref={panel} tabIndex={-1}>
    {data && <div className={recordCss.detailLead}><h3>{data.title}</h3><RecordStatus row={data} tab={tab} inDetail /></div>}
    {!detail && !error && <p role="status" className={css.muted}>正在读取详情…</p>}
    {error && <div className={css.previewError}>
      <p role="alert" className={css.error}>{error}</p>
      <Button variant="outline" size="sm" onClick={(event) => {
        if (document.activeElement === event.currentTarget) panel.current?.focus()
        refreshDetail()
      }}>重新读取详情</Button>
    </div>}
    {data && <Detail accountId={accountId} row={data} open={file => open(filePreviewEntry(file, data, tab))} />}
  </div>
}

export function ChatTaskDetail({ useTabInfo }: { useTabInfo: UseSidebarRightTabInfo }) {
  const { tab } = useTabInfo()
  const params = tab.navigation.params
  if (!params || !('accountId' in params) || !('recordId' in params)) return null
  const { accountId, recordId } = params
  const recordType = params.recordType === 'accepted' ? 'accepted' : 'published'
  const title = recordType === 'accepted' ? '接单详情' : '任务详情'
  const open = ({ file }: FilePreviewEntry) => tab.actions.openResource(
    chatTaskFilePrefix + [accountId, recordType, recordId, file.path].map(encodeURIComponent).join('/'),
    { params: { taskFileName: file.fileName } },
  )
  return <MarketAccountPage title={title}>
    {(activeAccount, recoveryFocusRef) => activeAccount === accountId
      ? <section ref={recoveryFocusRef} tabIndex={-1} aria-label={title} className={css.detail} data-shell-workspace>
        <DetailPanel key={accountId + ':' + recordType + ':' + recordId} accountId={accountId} id={recordId} row={undefined}
          tab={recordType} open={open} listRevision={0} refreshInChat />
      </section>
      : <p ref={recoveryFocusRef} tabIndex={-1} role="status" className={css.detailBody}>当前账户无权查看此任务。</p>}
  </MarketAccountPage>
}

export function ChatTaskFileTitle({ useTabInfo, t }: { useTabInfo: UseSidebarRightTabInfo; t: TaskFlowTranslate }) {
  const { params } = useTabInfo().tab.navigation
  return params && 'taskFileName' in params ? params.taskFileName : t('file.title')
}

export function ChatTaskFile({ useTabInfo, t }: { useTabInfo: UseSidebarRightTabInfo; t: TaskFlowTranslate }) {
  const { tab } = useTabInfo()
  const { address } = tab.navigation
  const reference = chatFileReference(address)
  if (!reference) return null
  const back = {
    label: t(reference.tab === 'accepted' ? 'file.backToAcceptedTask' : 'file.backToTask'),
    showLabel: true,
    run: () => tab.actions.openTab(chatTaskDetail, { params: {
      accountId: reference.accountId, recordId: reference.rowId,
      ...(reference.tab === 'accepted' ? { recordType: 'accepted' as const } : {}),
    } }),
  }
  return <MarketAccountPage title={t('file.title')}>
    {(accountId, recoveryFocusRef) => accountId === reference.accountId
      ? <ChatTaskFileBody key={address} {...reference} back={back} title={t('file.title')} sourceLabel={t('file.source')}
        recoveryFocusRef={recoveryFocusRef} />
      : <p ref={recoveryFocusRef} tabIndex={-1} role="status" className={css.detailBody}>当前账户无权查看此文件。</p>}
  </MarketAccountPage>
}

function ChatTaskFileBody({ accountId, tab, rowId, path, back, title, sourceLabel, recoveryFocusRef }: FileTabReference & {
  accountId: string
  back: NonNullable<ComponentProps<typeof MarketPanelHeader>['back']>
  title: string
  sourceLabel: string
  recoveryFocusRef: RefCallback<HTMLElement>
}) {
  const [preview, setPreview] = useState<FilePreviewEntry>()
  const [error, setError] = useState('')
  const [revision, retry] = useState(0)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    let active = true
    setError('')
    void readRecordDetail(accountId, tab, rowId).then((row) => {
      const match = previewableFiles(row, tab).find(candidate => candidate.path === path)
      if (!match) throw new Error('此文件已无法预览。')
      if (active) setPreview(filePreviewEntry(match, row, tab))
    }).catch((cause) => { if (active) setError(marketError(cause)) })
    return () => { active = false }
  }, [accountId, tab, rowId, path, revision])
  return <section ref={recoveryFocusRef} tabIndex={-1} className={css.detail} data-shell-workspace aria-label={title}>
    <MarketPanelHeader title={title} back={back} headingRef={heading} />
    <div className={css.detailBody}>
      {preview ? <FilePreview accountId={accountId} sourceLabel={sourceLabel} {...preview} /> : error ? <div className={css.previewError}>
        <p className={css.error} role="alert">{error}</p>
        <Button variant="outline" size="sm" onClick={(event) => {
          if (document.activeElement === event.currentTarget) heading.current?.focus()
          retry(value => value + 1)
        }}>重试</Button>
      </div> : <p className={css.muted} role="status">正在核对文件…</p>}
    </div>
  </section>
}

type FileTabReference = { path: string; tab: Tab; rowId: string }
type FileTab = FileTabReference & { preview?: FilePreviewEntry; restoreError?: string | undefined }
type RecordsView = {
  tab: Tab
  selection?: string | undefined
  openFiles: FileTab[]
  activeFile?: string | undefined
  actorFilter: string
  expanded: boolean
}

function showRequestedRecord(view: RecordsView, request: NonNullable<typeof requestedRecord>): RecordsView {
  return { ...view, tab: request.tab, selection: request.recordId, expanded: true, activeFile: undefined, actorFilter: '' }
}

function isFileTabReference(value: unknown): value is FileTabReference {
  if (typeof value !== 'object' || value === null) return false
  const { path, rowId, tab } = value as Partial<FileTabReference>
  return typeof path === 'string' && taskFileUrl.test(path) && typeof rowId === 'string' && !!rowId
    && (tab === 'published' || tab === 'accepted')
}

function restoreRecordsView(accountId: string): RecordsView {
  const saved = readMarketWorkspace('task-records', accountId)
  const files = Array.isArray(saved.openFiles) ? saved.openFiles.filter(isFileTabReference) : []
  const openFiles = [...new Map(files.map(({ path, tab, rowId }) => [path, { path, tab, rowId }])).values()]
  const view: RecordsView = {
    tab: saved.tab === 'accepted' ? 'accepted' : 'published',
    selection: typeof saved.selection === 'string' ? saved.selection : undefined,
    openFiles,
    activeFile: typeof saved.activeFile === 'string' && openFiles.some(file => file.path === saved.activeFile)
      ? saved.activeFile : undefined,
    actorFilter: typeof saved.actorFilter === 'string' ? saved.actorFilter : '',
    expanded: saved.expanded === true,
  }
  return requestedRecord?.accountId === accountId ? showRequestedRecord(view, requestedRecord) : view
}

export function TaskRecordsPage({ rightWorkspace, onOpenChat, t }: {
  rightWorkspace?: RightWorkspace | undefined
  onOpenChat?: (() => void) | undefined
  t: TaskFlowTranslate
}) {
  return <MarketAccountPage title="任务记录">
    {(accountId, recoveryFocusRef) => <TaskRecordsView key={accountId} accountId={accountId} rightWorkspace={rightWorkspace}
      t={t} recoveryFocusRef={recoveryFocusRef} onOpenChat={onOpenChat} />}
  </MarketAccountPage>
}

function TaskRecordsView({ accountId, rightWorkspace, onOpenChat, t, recoveryFocusRef }: {
  accountId: string
  rightWorkspace?: RightWorkspace | undefined
  onOpenChat?: (() => void) | undefined
  t: TaskFlowTranslate
  recoveryFocusRef: RefCallback<HTMLElement>
}) {
  const [view, setView] = useState(() => restoreRecordsView(accountId))
  const { tab, selection, openFiles, activeFile, actorFilter, expanded } = view
  const [restoreRevision, retryRestore] = useState(0)
  const latestFiles = useRef(openFiles)
  latestFiles.current = openFiles
  function updateView(next: Partial<RecordsView>) {
    setView(current => ({ ...current, ...next }))
  }
  useEffect(() => {
    writeMarketWorkspace('task-records', accountId, {
      ...view, openFiles: openFiles.map(({ path, tab, rowId }) => ({ path, tab, rowId })),
    })
  }, [accountId, openFiles, view])

  useEffect(() => {
    let active = true
    const sources = new Map<string, Promise<RecordRow>>()
    for (const reference of latestFiles.current) {
      if (reference.preview || reference.restoreError) continue
      const key = `${reference.tab}:${reference.rowId}`
      let source = sources.get(key)
      if (!source) {
        source = readRecordDetail(accountId, reference.tab, reference.rowId)
        sources.set(key, source)
      }
      function restore(result: Pick<FileTab, 'preview' | 'restoreError'>) {
        if (!active) return
        setView(current => ({ ...current, openFiles: current.openFiles.map(tab => tab === reference ? { ...tab, ...result } : tab) }))
      }
      void source.then((row) => {
        const file = previewableFiles(row, reference.tab).find(candidate => candidate.path === reference.path)
        restore(file ? { preview: filePreviewEntry(file, row, reference.tab) } : { restoreError: '此文件已无法预览。' })
      }, () => restore({ restoreError: '无法重新核对文件的访问权限。' }))
    }
    return () => { active = false }
  }, [accountId, restoreRevision])
  const [records, setRecords] = useState<{ tab: Tab; revision: number; rows: RecordRow[]; error?: string }>()
  const [revision, refresh] = useState(0)
  const rows = records?.tab === tab ? records.rows : []
  const loading = records?.tab !== tab || records.revision !== revision
  const error = loading ? undefined : records.error
  const route = useRef<HTMLDivElement>(null)
  const refreshButton = useRef<HTMLButtonElement>(null)
  const handoffFocus = useMarketFocusHandoff()
  const detailId = useId()

  useEffect(() => {
    function openRequestedRecord() {
      const request = requestedRecord
      if (!request) return
      requestedRecord = undefined
      if (request.accountId !== accountId) return
      setView(current => showRequestedRecord(current, request))
    }
    recordNavigationListeners.add(openRequestedRecord)
    openRequestedRecord()
    return () => { recordNavigationListeners.delete(openRequestedRecord) }
  }, [accountId])

  useEffect(() => {
    let active = true
    void callMarket<RecordRow[]>(tab, { accountId }).then((value) => {
      if (!active) return
      if (!Array.isArray(value) || value.some(row => !row || typeof row.id !== 'string' ||
        typeof row.title !== 'string' || typeof row.status !== 'string')) {
        throw new Error('任务记录返回异常，请刷新后重试。')
      }
      const recordTime = (row: RecordRow) => Date.parse(tab === 'published'
        ? row.createdAt || '' : ownAttempt(row)?.acceptedAt || '') || 0
      const records = tab === 'accepted' ? value.filter(row => ownAttempt(row)) : [...value]
      setRecords({ tab, revision, rows: records.sort((left, right) => recordTime(right) - recordTime(left)) })
    }).catch((cause) => {
      if (active) setRecords(current => ({
        tab, revision, rows: current?.tab === tab ? current.rows : [], error: marketError(cause),
      }))
    })
    return () => { active = false }
  }, [accountId, tab, revision])

  const refreshList = useCallback(() => refresh(value => value + 1), [])
  useVisibleRecordRefresh(refreshList)

  const selected = rows.find(row => row.id === selection)
  const visibleFilePath = activeFile ?? (selection ? undefined : openFiles.at(-1)?.path)
  const visibleFile = openFiles.find(file => file.path === visibleFilePath)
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
    updateView({ tab: next, selection: undefined })
  }

  function open(preview: FilePreviewEntry, rowId: string) {
    const { file } = preview
    const fileTab = { path: file.path, tab, rowId, preview }
    setView((current) => {
      const existing = current.openFiles.find(item => item.path === file.path)
      const openFiles = existing === undefined ? [...current.openFiles, fileTab]
        : existing.tab === tab && existing.rowId === rowId
          ? current.openFiles.map(item => item === existing ? fileTab : item)
          : current.openFiles
      return { ...current, openFiles, activeFile: file.path, expanded: true }
    })
  }

  function closeFile(file: FileTab) {
    const remaining = openFiles.filter(current => current.path !== file.path)
    updateView({
      openFiles: remaining,
      activeFile: visibleFilePath === file.path ? (selection ? undefined : remaining.at(-1)?.path) : activeFile,
      expanded: expanded && Boolean(selection || remaining.length),
    })
    if (visibleFilePath === file.path) {
      if (!selection && !remaining.length) focusRecordList(undefined)
      else restoreMarketFocus(() => tabStrip.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]') ?? detailHeading.current)
    }
  }

  function closeDetail() {
    updateView({ selection: undefined, expanded: expanded && openFiles.length > 0 })
    if (openFiles.length > 0) {
      restoreMarketFocus(() => tabStrip.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]'))
      return
    }
    focusRecordList(selection)
  }

  function focusRecordList(rowId: string | undefined) {
    restoreMarketFocus(() => {
      const list = route.current
      const opener = Array.from(list?.querySelectorAll<HTMLButtonElement>('[data-record-id]') ?? [])
        .find(row => row.dataset.recordId === rowId)
      return opener ?? list?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
    })
  }

  const detailName = tab === 'published' ? '任务详情' : '接单详情'
  const hasTabs = Boolean(selection || openFiles.length)
  const rightTarget = useMarketRightPanel(rightWorkspace, expanded && hasTabs)
  const inlineDetail = !rightTarget && expanded && hasTabs
  const hasSinglePane = rightWorkspace !== undefined && !rightTarget
  const detailHeading = useRef<HTMLHeadingElement>(null)
  const detailTabButton = useRef<HTMLButtonElement>(null)
  const tabStrip = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const strip = tabStrip.current
    if (!strip || !expanded) return
    const revealActive = () => {
      const active = strip.querySelector<HTMLElement>('[data-active="true"]')
      if (!active) return
      const viewport = strip.getBoundingClientRect()
      const tab = active.getBoundingClientRect()
      if (tab.left < viewport.left) strip.scrollLeft += tab.left - viewport.left
      else if (tab.right > viewport.right) strip.scrollLeft += tab.right - viewport.right
    }
    revealActive()
    if (typeof ResizeObserver === 'undefined') return
    const resize = new ResizeObserver(revealActive)
    resize.observe(strip)
    return () => { resize.disconnect() }
  }, [expanded, selection, visibleFilePath, openFiles.length, rightTarget])

  const back = visibleFile ? {
    label: t(visibleFile.tab === 'accepted' ? 'file.backToAcceptedTask' : 'file.backToTask'),
    showLabel: true,
    run: () => {
      const sourceRow = tab === 'accepted' ? rows.find(row => row.id === visibleFile.rowId) : undefined
      const sourceActor = sourceRow ? actorOf(sourceRow).id : visibleFile.preview?.task.actorId
      const compatibleFilter = visibleFile.tab === 'accepted' && actorFilter !== sourceActor ? '' : actorFilter
      updateView({ tab: visibleFile.tab, selection: visibleFile.rowId, activeFile: undefined, actorFilter: compatibleFilter })
      if (detailTabButton.current) detailTabButton.current.focus()
      else restoreMarketFocus(() => detailTabButton.current)
    },
  } : !rightTarget ? { label: t('file.backToRecords'), showLabel: true, run: () => {
    updateView({ expanded: false })
    focusRecordList(selection)
  } } : undefined

  const inlineOnly = hasSinglePane && inlineDetail
  const detailPanel = hasTabs ? <aside id={detailId} className={css.detail} data-shell-workspace={rightTarget ? true : undefined} data-workbench-detail="" hidden={!expanded}
    ref={inlineOnly ? recoveryFocusRef : undefined} tabIndex={-1}
    aria-label={visibleFilePath ? t('file.title') : detailName}>
    <MarketPanelHeader title={detailName} headingRef={detailHeading} back={back} onClose={selection ? closeDetail : undefined}>
      {openFiles.length > 0 ? <div className={css.detailTabStrip} ref={tabStrip} role="group" aria-label="已打开的任务与文件">
        {selection && <div className={css.detailTab} data-active={!visibleFilePath}>
          <Button size="sm" className={css.detailTabButton} ref={detailTabButton} aria-pressed={!visibleFilePath}
            onClick={() => updateView({ activeFile: undefined })}>{detailName}</Button>
        </div>}
        {openFiles.map((file) => {
          const name = file.preview?.file.fileName ?? t('file.title')
          return <div key={file.path} className={css.detailTab} data-active={file.path === visibleFilePath}>
            <Button size="sm" className={css.detailTabButton} title={name}
              aria-pressed={file.path === visibleFilePath} onClick={() => updateView({ activeFile: file.path })}>{name}</Button>
            <Button size="sm" className={css.panelIcon} icon={<IconCloseOutlineRegular aria-hidden="true" />}
              aria-label={'关闭 ' + name} title={'关闭 ' + name} onClick={() => closeFile(file)} />
          </div>
        })}
      </div> : undefined}
    </MarketPanelHeader>
    {selection && <div className={css.detailTabContent} hidden={!!visibleFilePath}>
      <DetailPanel key={tab + selection} accountId={accountId} id={selection} row={selected} tab={tab}
        open={preview => open(preview, selection)} listRevision={revision} />
    </div>}
    {openFiles.map(file => <div className={css.detailTabContent} key={file.path} hidden={file.path !== visibleFilePath}>
      <div className={css.detailBody}>{file.preview ? <FilePreview accountId={accountId} sourceLabel={t('file.source')} {...file.preview} />
        : file.restoreError ? <>
          <p role="status">{file.restoreError}</p>
          <Button variant="outline" size="sm" onClick={(event) => {
            handoffFocus(event.currentTarget, () => tabStrip.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]'))
            updateView({ openFiles: openFiles.map(tab => tab === file ? { ...tab, restoreError: undefined } : tab) })
            retryRestore(value => value + 1)
          }}>重新核对文件</Button>
        </> : <p role="status">正在核对文件权限…</p>}</div>
    </div>)}
  </aside> : null

  return <div className={[css.splitPage, recordCss.records].join(' ')} data-detail={inlineDetail && !hasSinglePane} data-inline-detail={inlineDetail} data-single-pane={hasSinglePane || undefined}>
    <main className={css.content} ref={route} {...{ inert: inlineOnly ? '' : undefined }}>
      <MarketPageHeader title="任务记录" headingRef={inlineOnly ? undefined : recoveryFocusRef}>
        <MarketIconButton buttonRef={refreshButton} label={t('records.refresh')} icon={<IconRefreshOutlineRegular aria-hidden="true" />}
          loading={loading} onClick={() => refresh(value => value + 1)} />
        {hasTabs && <Button size="sm"
          aria-label={expanded ? '收起右侧工作区' : '展开右侧工作区'}
          title={expanded ? '收起右侧工作区' : '展开右侧工作区'}
          icon={<IconPanelLeftOutlineRegular aria-hidden="true" />}
          aria-expanded={expanded} aria-controls={detailId}
          onClick={() => updateView({ expanded: !expanded })} />}
      </MarketPageHeader>
      <div className={recordCss.controls}>
        <div className={recordCss.scope} role="group" aria-label="任务记录分类">
          {(Object.keys(tabLabels) as Tab[]).map(key =>
            <Button key={key} size="sm" aria-pressed={tab === key} onClick={() => switchTab(key)}>{tabLabels[key]}</Button>)}
        </div>
        {tab === 'accepted' && (actors.size > 0 || actorFilter) &&
          <label className={recordCss.filter}>执行 Bot
            <select aria-label="筛选执行 Bot" value={actorFilter} onChange={(event) => { updateView({ actorFilter: event.target.value, selection: undefined }) }}>
              <option value="">全部 Bot</option>
              {actorFilter && !actors.has(actorFilter) && <option value={actorFilter}>此前选择的 Bot</option>}
              {[...actors].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>}
      </div>
      {loading && <p className={css.muted} role="status">{rows.length ? '正在刷新' : '正在读取'}{tabLabels[tab]}…</p>}
      {error && <div className={recordCss.notice}>
        <p role="alert">{error}{rows.length > 0 && ' 下方显示上次读取的记录。'}</p>
        {!rows.length && <Button variant="outline" size="sm" onClick={(event) => {
          handoffFocus(event.currentTarget, () => refreshButton.current)
          refreshList()
        }}>重试</Button>}
      </div>}
      {!!visibleRows.length && <div className={recordCss.timeline} aria-label={tabLabels[tab]}>
        {[...groupByMonth(visibleRows, tab)].map(([month, group]) => <section key={month} className={recordCss.group}>
          <h2>{month}</h2>
          <ul className={css.listDivider}>{group.map(row => <li key={row.id}><RecordItem row={row} tab={tab}
            expanded={expanded && selection === row.id} controls={selection === row.id ? detailId : undefined}
            open={() => {
              updateView({ selection: row.id, activeFile: undefined, expanded: true })
              if (hasSinglePane) requestAnimationFrame(() => {
                document.getElementById(detailId)?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus()
              })
            }}/></li>)}</ul>
        </section>)}
      </div>}
      {!loading && !error && !visibleRows.length && <section className={css.workspaceEmpty}>
        <h2 className={css.sectionTitle}>{actorFilter && tab === 'accepted' ? '该 Bot 暂无接单记录' : '暂无' + tabLabels[tab]}</h2>
        {actorFilter && tab === 'accepted' && <Button variant="outline" size="sm" onClick={() => updateView({ actorFilter: '', selection: undefined })}>查看全部 Bot</Button>}
        {tab === 'published' && onOpenChat && <Button variant="primary" onClick={onOpenChat}>{t('records.startTask')}</Button>}
      </section>}
    </main>
    <MarketRightPanel target={rightTarget} obscuredList={inlineOnly ? route : undefined}>{detailPanel}</MarketRightPanel>
  </div>
}

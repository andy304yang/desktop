import {
  Button, ContentState, InlineFeedback, RetryButton, SkeletonLine, IconChevronRightOutlineRegular, IconCloseOutlineRegular,
  IconCopyOutlineRegular,
  IconDownloadOutlineRegular, IconFullscreenOutlineRegular, IconListPenOutlineRegular,
  IconPanelLeftOutlineRegular, IconPlayOutlineRegular, IconRefreshOutlineRegular,
  MarkdownText, Tag, type TagTone,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ComponentProps, ReactNode, RefCallback } from 'react'
import type { UseSidebarRightTabInfo } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { callMarket } from './MarketBridge.ts'
import type { TaskFlowTranslate } from './locales.ts'
import { MarketAccountPage, MarketIconButton, MarketPageHeader, MarketPanelHeader, MarketRightPanel, readMarketWorkspace, restoreMarketFocus, useMarketFocusHandoff, useMarketRightPanel, writeMarketWorkspace, type RightWorkspace } from './MarketWorkspace.tsx'
import { OrderPreview } from './FirstOrder.tsx'
import { DeliveryVideo, TextCover } from './DeliveryCover.tsx'
import styles from './Workbench.module.css'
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
export type OpenFile = FileRecord & { path: string }
type OpenPreview = (file: OpenFile) => void
type FileTaskContext = { title: string; status: string; tab: Tab; actorId: string | undefined }
type FilePreviewEntry = { file: OpenFile; task: FileTaskContext }
type TextAttachment = { name: string; content: string }
type OfficePage = { dataBase64: string; page?: number; sheet?: string }
type FileData = { dataBase64: string; mediaType: string } | { images: OfficePage[] }
type PreviewState = { kind: 'text'; text: string; markdown: boolean }
  | { kind: 'image' | 'video'; url: string }
  | { kind: 'office'; images: { url: string; label: string }[] }
type Execution = {
  id?: string
  attemptNumber?: number
  status?: string
  executionPhase?: string
  finalSubmittedAt?: string
  completedAt?: string
  validationStatus?: string
  finalRewardCny?: number
  progress?: number
  progressMessage?: string
  executorAgentId?: string
  executorAgentName?: string
  acceptedAt?: string
  failureReason?: string
  estimatedRewardCny?: number
}
type ProgressReport = { id: number; createdAt: string; message: string; progress?: number }

export type RecordRow = {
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
const previewVideoTypes = new Set(['video/mp4', 'video/webm'])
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
let requestedRecord: { accountId: string; recordId: string | undefined; tab: Tab } | undefined

export function requestWalletRecord(accountId: string, recordId: string | undefined, tab: Tab) {
  requestedRecord = { accountId, recordId, tab }
  for (const listener of recordNavigationListeners) listener()
}

export function ownAttempt(row: RecordRow) {
  // The accepted endpoint scopes attempts to the current user.
  return row.attempts?.findLast(item => item.acceptedAt && Number.isFinite(Date.parse(item.acceptedAt))
    && (!row.executorAgentId || item.executorAgentId === row.executorAgentId))
}

// The two endpoints can observe different attempts of the same task.
export function acceptedDetailMatches(listed: RecordRow, detail: RecordRow) {
  const expected = ownAttempt(listed)
  const received = ownAttempt(detail)
  if (!expected?.acceptedAt || !received?.acceptedAt || listed.id !== detail.id) return false
  if (expected.attemptNumber !== undefined && received.attemptNumber !== undefined
    && expected.attemptNumber !== received.attemptNumber) {
    return received.attemptNumber > expected.attemptNumber
  }
  if (expected.id && received.id && expected.id !== received.id) return false
  return Date.parse(expected.acceptedAt) === Date.parse(received.acceptedAt)
    && (!actorOf(listed).id || actorOf(listed).id === actorOf(detail).id)
}

export function statusOf(row: RecordRow, tab: Tab) {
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

export function currentProgress(row: RecordRow) {
  if (!['ACCEPTED', 'MATCHED', 'EXECUTING'].includes(statusOf(row, 'accepted'))) return
  const attempt = ownAttempt(row)
  return {
    message: (attempt?.progressMessage ?? row.progressMessage)?.trim(),
    value: attempt?.progress ?? row.progress,
  }
}

export function actorOf(row: RecordRow) {
  const attempt = ownAttempt(row)
  return {
    id: attempt?.executorAgentId || row.executorAgentId,
    label: attempt?.executorAgentName || row.executorAgentName || '历史执行者',
  }
}

/** Only a wallet entry can confirm the amount credited to a completed order.
 * @param row Accepted task record.
 * @returns Posted amount in CNY, if verified.
 */
export function postedCredit(row: RecordRow) {
  const value = row.postedRewardCny
  if (!row.publisherCancelled && statusOf(row, 'accepted') === 'COMPLETED'
    && value !== undefined && Number.isFinite(value) && value > 0) return value
}

/** A passed review can indicate expected earnings even if the wallet entry is missing.
 * @param row Accepted task record.
 * @returns Whether the current attempt passed review with a positive final reward.
 */
export function expectsCredit(row: RecordRow) {
  const attempt = ownAttempt(row)
  return attempt?.validationStatus === 'PASSED' && Number.isFinite(attempt.finalRewardCny) && (attempt.finalRewardCny ?? 0) > 0
}

function withoutReceipt(row: RecordRow): RecordRow {
  if (row.postedRewardCny === undefined) return row
  const { postedRewardCny: _amount, ...rest } = row
  return rest
}

function newerAttempt(candidate: RecordRow, previous: RecordRow) {
  const a = ownAttempt(candidate)?.attemptNumber
  const b = ownAttempt(previous)?.attemptNumber
  return a !== undefined && b !== undefined && a > b
}

type Observation = { revision: number; detail: RecordRow | undefined; failed: boolean; unavailable: boolean }

// Access can end before the list has caught up. Keep only the identity and outcome
// needed for the row, never the prior receipt, requirements, progress or files.
function recordSummary(row: RecordRow): RecordRow {
  const summary: RecordRow = { id: row.id, title: row.title, status: statusOf(row, 'accepted') }
  const attempt = ownAttempt(row)
  if (attempt) {
    const { id, attemptNumber, acceptedAt, validationStatus, finalRewardCny } = attempt
    const actor = actorOf(row)
    summary.attempts = [{
      ...(id && { id }), ...(attemptNumber !== undefined && { attemptNumber }),
      ...(acceptedAt && { acceptedAt }), ...(actor.id && { executorAgentId: actor.id }),
      executorAgentName: actor.label, status: summary.status,
      ...(validationStatus && { validationStatus }), ...(finalRewardCny !== undefined && { finalRewardCny }),
    }]
  }
  if (row.publisherCancelled) summary.publisherCancelled = true
  return summary
}

// An attempt can advance while the two reads are in flight. Only a new attempt
// can replace a final outcome with work in progress.
function executionStage(row: RecordRow) {
  if (row.publisherCancelled) return 4
  switch (statusOf(row, 'accepted')) {
    case 'PENDING':
    case 'MATCHED':
    case 'ACCEPTED': return 0
    case 'EXECUTING': return 1
    case 'PENDING_REVIEW': return 2
    case 'FINALIZING': return 3
    case 'CANCELLED':
    case 'DECLINED':
    case 'EXPIRED':
    case 'VALIDATION_FAILED':
    case 'EXECUTION_FAILED':
    case 'COMPLETED': return 4
    default: return -1
  }
}

export function aheadOf(candidate: RecordRow, previous: RecordRow) {
  return newerAttempt(candidate, previous) || (acceptedDetailMatches(previous, candidate)
    && executionStage(candidate) > executionStage(previous))
}

// A pre-review snapshot has no authority over the completed delivery.
// Restrictions on input attachments still apply across stages of the same attempt.
export function restrictFileActions(source: RecordRow, permissions: RecordRow) {
  if (newerAttempt(source, permissions)) return source
  let row = source
  for (const key of ['attachments', 'artifacts'] as const) {
    if (key === 'artifacts' && statusOf(permissions, 'accepted') !== 'COMPLETED') continue
    const files = source[key]
    const confirmed = permissions[key]
    if (!files || !confirmed || files === confirmed) continue
    const allowed = new Map(confirmed.map(file => [file.id, authorizedFile(file)?.path]))
    const restricted = files.map((file) => {
      const path = authorizedFile(file)?.path
      return !path || path === allowed.get(file.id) ? file : { ...file, downloadable: false }
    })
    if (restricted.some((file, index) => file !== files[index])) row = { ...row, [key]: restricted }
  }
  return row
}

// Resolve the execution before choosing its receipt. Both panes read this same row.
function acceptedDisplay(listed: RecordRow, result: Observation | undefined, revision: number, stale: boolean) {
  const fallback = stale ? withoutReceipt(listed) : listed
  const detail = result?.detail
  if (!detail || !acceptedDetailMatches(listed, detail)) return fallback
  const current = !result.failed && result.revision >= revision
  if (aheadOf(detail, listed)) {
    return restrictFileActions(current ? detail : withoutReceipt(detail), listed)
  }
  const row = { ...restrictFileActions(fallback, detail) }
  if (!current || row.publisherCancelled || statusOf(row, 'accepted') !== 'COMPLETED'
    || statusOf(detail, 'accepted') !== 'COMPLETED') return row
  // Review outcome and net reward must come from the same read as the wallet check.
  const listedAttempt = ownAttempt(row)
  const reviewed = ownAttempt(detail)
  if (listedAttempt && reviewed && row.attempts) {
    const { validationStatus: _status, finalRewardCny: _reward, ...identity } = listedAttempt
    const { validationStatus, finalRewardCny } = reviewed
    const outcome = { ...identity, ...(validationStatus && { validationStatus }),
      ...(finalRewardCny !== undefined && { finalRewardCny }) }
    row.attempts = row.attempts.map(attempt => attempt === listedAttempt ? outcome : attempt)
  }
  return detail.postedRewardCny === undefined ? withoutReceipt(row) : { ...row, postedRewardCny: detail.postedRewardCny }
}

function rewardOf(row: RecordRow, t: TaskFlowTranslate) {
  const status = statusOf(row, 'accepted')
  const attempt = ownAttempt(row)
  const estimate = attempt ? attempt.estimatedRewardCny : row.estimatedRewardCny
  if (status === 'COMPLETED') {
    const posted = postedCredit(row)
    if (posted !== undefined) return t('desk.settled') + ' ' + amountFormat.format(posted)
    return expectsCredit(row) ? t('desk.unverifiedCredit') : undefined
  }
  if (['EXECUTION_FAILED', 'VALIDATION_FAILED'].includes(status)) return '本单收益 ' + amountFormat.format(0)
  if (['ACCEPTED', 'EXECUTING', 'PENDING_REVIEW', 'MATCHED'].includes(status) && estimate != null) {
    return '预计报酬 ' + amountFormat.format(estimate)
  }
  return undefined
}

/**
 * @param row Accepted task record.
 * @param t Task and earnings translations.
 * @returns Cancellation or reward text for the list, if available.
 */
export function acceptedListOutcome(row: RecordRow, t: TaskFlowTranslate) {
  return row.publisherCancelled ? '需求方已取消' : rewardOf(row, t)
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

export function RecordStatus({ row, tab, inDetail = false }: { row: RecordRow; tab: Tab; inDetail?: boolean }) {
  return <TaskStatus status={statusOf(row, tab)} tab={tab} inDetail={inDetail} />
}

function TaskStatus({ status, tab, inDetail }: { status: string; tab: Tab; inDetail: boolean }) {
  const names = tab === 'accepted' && !(inDetail && status === 'PENDING_REVIEW') ? acceptedStatusNames : statusNames
  const label = names[status] || '状态待核实'
  const tone: TagTone = status === 'COMPLETED' ? inDetail ? 'neutral' : 'quiet'
    : ['EXECUTION_FAILED', 'VALIDATION_FAILED'].includes(status) ? 'danger'
      : ['PENDING_REVIEW', 'FINALIZING'].includes(status) ? 'warning'
        : ['MATCHED', 'ACCEPTED', 'EXECUTING', 'FULFILLING'].includes(status) ? 'info' : 'neutral'
  return <Tag tone={tone} className={recordCss.recordStatus}>{label}</Tag>
}

export function filePreviewEntry(file: OpenFile, row: RecordRow, tab: Tab): FilePreviewEntry {
  return { file, task: { title: row.title, status: statusOf(row, tab), tab, actorId: tab === 'accepted' ? actorOf(row).id : undefined } }
}

const monthFormat = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long' })
const inMonthFormat = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

function recordDate(row: RecordRow, tab: Tab) {
  return tab === 'published' ? row.createdAt : ownAttempt(row)?.acceptedAt
}

function newestAcceptedFirst(left: RecordRow, right: RecordRow) {
  return Date.parse(ownAttempt(right)?.acceptedAt ?? '') - Date.parse(ownAttempt(left)?.acceptedAt ?? '')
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

function RecordItem({ row, tab, open, controls, expanded, t }: {
  t: TaskFlowTranslate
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
  const outcome = tab === 'published' ? refund?.text : acceptedListOutcome(row, t)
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

export function authorizedFile(file: FileRecord): OpenFile | undefined {
  if (file.downloadable === false || !file.downloadUrl) return undefined
  try {
    const url = new URL(file.downloadUrl, 'https://a2a-test.shandian.work')
    if (url.origin !== 'https://a2a-test.shandian.work' || url.username || url.password ||
      url.search || url.hash || !taskFileUrl.test(url.pathname)) return undefined
    return { ...file, path: url.pathname }
  } catch { return undefined }
}

export function canPreview(file: FileRecord) {
  if (file.sizeBytes != null && file.sizeBytes > 8 * 1024 * 1024) return false
  const mime = file.mediaType?.split(';')[0]?.trim().toLowerCase()
  return (mime != null && (previewImageTypes.has(mime) || previewVideoTypes.has(mime) || ['text/plain', 'text/markdown', 'text/csv'].includes(mime))) ||
    /\.(?:md|markdown|txt|csv|mp4|webm|pdf|png|jpe?g|gif|webp|docx?|xlsx?|pptx?)$/i.test(file.fileName)
}

class RecordUnavailableError extends Error {}

export async function readRecords(accountId: string, tab: Tab) {
  const value = await callMarket<RecordRow[]>(tab, { accountId })
  if (!Array.isArray(value) || value.some(row => !row || typeof row.id !== 'string' ||
    typeof row.title !== 'string' || typeof row.status !== 'string')) {
    throw new Error('任务记录返回异常，请刷新后重试。')
  }
  if (tab === 'accepted') return value.filter(row => ownAttempt(row)).sort(newestAcceptedFirst)
  const publishedTime = (row: RecordRow) => Date.parse(row.createdAt || '') || 0
  return [...value].sort((left, right) => publishedTime(right) - publishedTime(left))
}

export async function readRecordDetail(accountId: string, tab: Tab, id: string) {
  const row = await callMarket<RecordRow | null>(tab === 'published' ? 'publishedDetail' : 'acceptedDetail', { accountId, id })
  if (row === null) throw new RecordUnavailableError('该任务详情当前不可查看。')
  if (row?.id !== id) throw new Error('无法核对该任务的详情。')
  if (tab === 'accepted' && !ownAttempt(row)) throw new RecordUnavailableError('该任务没有当前账户的正式承接记录。')
  return row
}

export function useVisibleRecordRefresh(refresh: () => void, enabled = true) {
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

export function fileSize(size?: number) {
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
    } catch {
      setFailed(true)
      setNotice('保存失败')
    } finally { setSaving(false) }
  }
  return <>
    <MarketIconButton label={'下载 ' + file.fileName} tooltip="下载原文件" icon={<IconDownloadOutlineRegular aria-hidden="true" />}
      loading={saving} onClick={() => void download()} />
    {saving && <span className={css.muted} role="status">正在保存…</span>}
    {notice && <span className={failed ? css.error : css.muted} role={failed ? 'alert' : 'status'}>{notice}</span>}
  </>
}

export function FileList({ accountId, files, open }: { accountId: string; files: FileRecord[]; open: OpenPreview }) {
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

export function FilePreview({ accountId, file, task, sourceLabel, t, visible = true, embedded = false, close }: {
  accountId: string
  sourceLabel: string
  t: TaskFlowTranslate
  visible?: boolean
  embedded?: boolean
  close?: () => void
} & FilePreviewEntry) {
  const [expanded, expand] = useState(false)
  const [zoom, setZoom] = useState(100)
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
        if (!result.images.length) throw new Error('文件没有可预览的页面')
        setData({ kind: 'office', images: result.images.map((image, index) => ({
          url: objectUrl(image.dataBase64, 'image/png'),
          label: image.sheet || '第 ' + String(image.page ?? index + 1) + ' 页',
        })) })
        return
      }
      const { dataBase64, mediaType } = result
      if (previewVideoTypes.has(mediaType)) {
        setData({ kind: 'video', url: objectUrl(dataBase64, mediaType) })
        return
      }
      if (mediaType === 'text/plain' || mediaType === 'text/markdown' || mediaType === 'text/csv') {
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
    }).catch(() => { if (active) setError('文件读取失败') })
    return () => {
      active = false
      urls.forEach((url) => { URL.revokeObjectURL(url) })
    }
  }, [accountId, file.fileName, file.path, revision])

  const size = fileSize(file.sizeBytes)
  const download = <DownloadFile accountId={accountId} file={file} />
  const canEnlarge = data && data.kind !== 'video' && !error
  const controls = canEnlarge && data.kind !== 'text' && <>
    <Button size="sm" aria-label={t('desk.zoomOut')} disabled={zoom <= 50} onClick={() => { setZoom(zoom - 25) }}>−</Button>
    <Button size="sm" onClick={() => { setZoom(100) }}>{zoom}%</Button>
    <Button size="sm" aria-label={t('desk.zoomIn')} disabled={zoom >= 300} onClick={() => { setZoom(zoom + 25) }}>+</Button>
  </>
  const issue = !data && !error ? <ContentState kind="loading" label={t('records.loadingFile')} />
    : error ? <ContentState kind="error" label={error} action={<RetryButton onClick={(event) => {
      if (document.activeElement === event.currentTarget) heading.current?.focus()
      retry(value => value + 1)
    }}>重新预览</RetryButton>} /> : null
  const full = (scale: number) => issue || (data?.kind === 'text'
    ? <DeliveryText text={data.text} format={data.markdown ? 'MARKDOWN' : undefined} />
    : data?.kind === 'office' ? <div className={css.officePages} style={{ width: String(scale) + '%' }}>
      {data.images.map(image => <figure key={image.url}>
        <figcaption>{image.label}</figcaption>
        <img className={css.previewImage} src={image.url} loading="lazy" alt={image.label}
          onError={() => { setError('无法显示此 Office 文件，可以下载原文件。') }} />
      </figure>)}
    </div> : data?.kind === 'image' ? <img className={styles.image} src={data.url} alt={file.fileName}
      style={{ width: String(scale) + '%', maxHeight: String(scale * .72) + 'vh' }}
      onError={() => { setError('无法预览此图片，可以下载原文件。') }} />
      : data?.kind === 'video' && (embedded || close ? <video className={styles.movie} src={data.url} aria-label={file.fileName}
        controls playsInline autoPlay tabIndex={0} onLoadedMetadata={({ currentTarget }) => {
          if (currentTarget.parentElement === document.activeElement) currentTarget.focus({ preventScroll: true })
        }} onError={() => { setError('无法播放此视频，可以下载原文件。') }} /> : <DeliveryVideo key={data.url} visible={visible} name={file.fileName} t={t}
        url={data.url} failed={() => { setError('无法播放此视频，可以下载原文件。') }} />))
  const dialog = (dismiss: () => void) => <OrderPreview name={file.fileName} t={t} close={dismiss}
    actions={<>{controls}{download}</>}>{full(zoom)}</OrderPreview>
  if (close) return dialog(close)
  const enlarged = expanded && visible && dialog(() => { expand(false); setZoom(100) })
  if (embedded && data && !error) return <>
    <div className={styles.attachment}>
      <button className={styles.cover} type="button" onClick={() => { expand(true) }}
        aria-label={t(data.kind === 'video' ? 'desk.play' : 'desk.viewFile') + ' ' + file.fileName}>
        <span className={styles.thumb} aria-hidden>
          {data.kind === 'text' ? <TextCover name={file.fileName} text={data.text} />
            : data.kind === 'video' ? <>
              <video src={data.url} muted playsInline preload="metadata" tabIndex={-1}
                onLoadedMetadata={({ currentTarget }) => {
                  if (Number.isFinite(currentTarget.duration)) currentTarget.currentTime = Math.min(1, currentTarget.duration * .09)
                }} />
              <span className={styles.play}><IconPlayOutlineRegular size={16} aria-hidden /></span>
            </> : <img src={data.kind === 'office' ? data.images[0]?.url : data.url} alt=""
              onError={() => { setError('暂时无法预览') }} />}
        </span>
        <span className={styles.filename}>
          <span title={file.fileName}>{file.fileName}</span>
          {size && <small>{size}</small>}
        </span>
      </button>
      {download}
    </div>
    {enlarged}
  </>
  return <>
    {!embedded && <div className={recordCss.fileTaskContext} role="group" aria-label={sourceLabel}>
      <span>{task.title}</span>
      <TaskStatus status={task.status} tab={task.tab} inDetail />
    </div>}
    <div className={styles.fileBar}>
      <h3 ref={heading} tabIndex={-1} title={file.fileName}>{file.fileName}</h3>
      {size && <small>{size}</small>}
      {canEnlarge && <MarketIconButton label={t('desk.viewFile') + ' ' + file.fileName}
        icon={<IconFullscreenOutlineRegular aria-hidden />} onClick={() => { expand(true) }} />}
      {download}
    </div>
    {full(100)}
    {enlarged}
  </>
}

function safeDeliveryLink(value?: string) {
  if (!value) return undefined
  try {
    const url = new URL(value)
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : undefined
  } catch { return undefined }
}

function PublishedDetail({ accountId, row, open, t }: { t: TaskFlowTranslate; accountId: string; row: RecordRow; open: OpenPreview }) {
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
      {designation && <p>{t('records.assigned')} {designation}</p>}
      {row.targetCount != null && row.targetCount > 1 && row.completedCount != null &&
        <p>已完成 {row.completedCount} 项，共 {row.targetCount} 项</p>}
      {row.status === 'ENDED' && row.endReason && endReasons[row.endReason] && <p>{endReasons[row.endReason]}</p>}
      {row.finalResult === 'PARTIALLY_SUCCEEDED' && (row.targetCount == null || row.targetCount <= 1 || row.completedCount == null) &&
        <p>部分任务已完成。</p>}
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

function AcceptedDetail({ accountId, row, open, t, earnings }: {
  earnings: RecordRow
  t: TaskFlowTranslate
  accountId: string
  row: RecordRow
  open: OpenPreview
}) {
  const reward = rewardOf(earnings, t)
  const status = statusOf(row, 'accepted')
  const attempt = ownAttempt(row)
  const failure = attempt?.failureReason || row.validationMessage
  const progress = currentProgress(row)
  const history = row.progressHistory ?? []
  const progressMessage = progress?.message === history.at(-1)?.message ? undefined : progress?.message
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
    {(progressMessage || !!progress?.value || history.length > 0 || row.progressHistory === null) &&
      <DetailSection title="执行进度">
        {!!progress?.value && <progress aria-label="任务进度" max={100} value={progress.value} />}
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

function DetailPanel({ accountId, id, row, tab, open, listRevision, t, onAccepted, denied, refreshInChat = false }: {
  denied?: boolean | undefined
  onAccepted?: (id: string, detail: RecordRow | null, unavailable?: boolean) => void
  t: TaskFlowTranslate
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
        if (tab === 'accepted') onAccepted?.(id, value)
        setDetail(value)
        setUnavailable(false)
      }
    }).catch((cause) => {
      if (!active) return
      if (tab === 'accepted') onAccepted?.(id, null, cause instanceof RecordUnavailableError)
      if (cause instanceof RecordUnavailableError) {
        setDetail(undefined)
        setUnavailable(true)
      } else if (tab === 'accepted') {
        setDetail(previous => previous && withoutReceipt(previous))
      }
      setError(cause instanceof RecordUnavailableError ? cause.message : '任务详情读取失败')
    })
    return () => { active = false }
  }, [accountId, id, tab, revision, listRevision, onAccepted])

  const outdated = tab === 'accepted' && detail && (denied || (row && !acceptedDetailMatches(row, detail)))
  const detailError = error || (outdated ? '任务详情与当前接单记录不一致' : '')
  const statusChanged = tab === 'accepted' && row && detail && statusOf(row, tab) !== statusOf(detail, tab)
  let data = detail ?? row
  if (denied || unavailable || outdated) data = undefined
  else if (row && detail) {
    if (tab === 'published') data = { ...row, ...detail, title: row.title }
    else data = statusChanged ? row : restrictFileActions(detail, row)
  }
  const Detail = tab === 'published' ? PublishedDetail : AcceptedDetail
  return <div className={[css.detailBody, recordCss.detailContent].join(' ')} ref={panel} tabIndex={-1}>
    {data && <div className={recordCss.detailLead}><h3>{data.title}</h3><RecordStatus row={data} tab={tab} inDetail /></div>}
    {!detail && !error && <ContentState kind="loading" label={t('records.loadingDetail')} />}
    {detailError && <ContentState kind="error" label={detailError} action={<RetryButton onClick={(event) => {
      if (document.activeElement === event.currentTarget) panel.current?.focus()
      refreshDetail()
    }}>重新读取详情</RetryButton>} />}
    {data && <Detail t={t} earnings={row ?? data} accountId={accountId} row={data}
      open={(file) => { open(filePreviewEntry(file, data, tab)) }} />}
  </div>
}

export function ChatTaskDetail({ useTabInfo, t }: { useTabInfo: UseSidebarRightTabInfo; t: TaskFlowTranslate }) {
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
        <DetailPanel t={t} key={accountId + ':' + recordType + ':' + recordId} accountId={accountId} id={recordId} row={undefined}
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
      ? <ChatTaskFileBody t={t} visible={tab.visible} key={address} {...reference} back={back} title={t('file.title')} sourceLabel={t('file.source')}
        recoveryFocusRef={recoveryFocusRef} />
      : <p ref={recoveryFocusRef} tabIndex={-1} role="status" className={css.detailBody}>当前账户无权查看此文件。</p>}
  </MarketAccountPage>
}

function ChatTaskFileBody({ t, accountId, visible, tab, rowId, path, back, title, sourceLabel, recoveryFocusRef }: FileTabReference & {
  t: TaskFlowTranslate
  visible: boolean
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
    }).catch(() => { if (active) setError('文件读取失败') })
    return () => { active = false }
  }, [accountId, tab, rowId, path, revision])
  return <section ref={recoveryFocusRef} tabIndex={-1} className={css.detail} data-shell-workspace aria-label={title}>
    <MarketPanelHeader title={title} back={back} headingRef={heading} />
    <div className={css.detailBody}>
      {preview ? <FilePreview t={t} visible={visible} accountId={accountId} sourceLabel={sourceLabel} {...preview} /> : error ? <ContentState kind="error" label={error} action={<RetryButton onClick={(event) => {
        if (document.activeElement === event.currentTarget) heading.current?.focus()
        retry(value => value + 1)
      }}>重试</RetryButton>} /> : <ContentState kind="loading" label={t('records.checkingFile')} />}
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

// Drop the original tab reference as well as its preview. A late restore can
// only update the reference it started with, and cannot reopen a removed tab.
function permittedTabs(view: RecordsView, rows: RecordRow[], results: ReadonlyMap<string, Observation>) {
  const remaining = view.openFiles.filter((file) => {
    if (file.tab !== 'accepted') return true
    const result = results.get(file.rowId)
    if (result?.unavailable) return false
    const row = rows.find(item => item.id === file.rowId) ?? result?.detail
    if (!row) return true
    const key = /\/artifacts\//i.test(file.path) ? 'artifacts' : 'attachments'
    const detail = result?.detail
    const matching = detail && acceptedDetailMatches(row, detail)
      && (key === 'attachments' || statusOf(detail, 'accepted') === 'COMPLETED')
    const files = row[key] ?? (matching ? detail[key] : undefined)
    if (!files) return true
    if (key === 'artifacts' && statusOf(row, 'accepted') !== 'COMPLETED') return false
    return files.some(item => authorizedFile(item)?.path === file.path)
  })
  if (remaining.length === view.openFiles.length) return view
  const activeFile = remaining.find(file => file.path === view.activeFile)?.path
  return { ...view, openFiles: remaining, activeFile, expanded: view.expanded && !!(view.selection || remaining.length) }
}

function showRequestedRecord(view: RecordsView, request: NonNullable<typeof requestedRecord>): RecordsView {
  return { ...view, tab: request.tab, selection: request.recordId, expanded: !!request.recordId, activeFile: undefined, actorFilter: '' }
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

function findRecordButton(list: HTMLElement | null, id: string) {
  return Array.from(list?.querySelectorAll<HTMLButtonElement>('[data-record-id]') ?? []).find(row => row.dataset.recordId === id)
}

function TaskRecordsView({ accountId, rightWorkspace, onOpenChat, t, recoveryFocusRef }: {
  accountId: string
  rightWorkspace?: RightWorkspace | undefined
  onOpenChat?: (() => void) | undefined
  t: TaskFlowTranslate
  recoveryFocusRef: RefCallback<HTMLElement>
}) {
  const [view, setView] = useState(() => restoreRecordsView(accountId))
  const { tab, selection, openFiles, activeFile, expanded } = view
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
  const loading = records?.tab !== tab || records.revision !== revision
  const error = loading ? undefined : records.error
  const route = useRef<HTMLDivElement>(null)
  const refreshButton = useRef<HTMLButtonElement>(null)
  const handoffFocus = useMarketFocusHandoff()
  const detailId = useId()
  const detailHeading = useRef<HTMLHeadingElement>(null)
  const tabStrip = useRef<HTMLDivElement>(null)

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

  // A refresh may move a row across months or remove a focused file control.
  const retainRecordFocus = useCallback(() => {
    const control = document.activeElement
    if (control instanceof HTMLElement && document.getElementById(detailId)?.contains(control)) {
      handoffFocus(control, () => tabStrip.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
        ?? detailHeading.current ?? refreshButton.current)
      return
    }
    if (!(control instanceof HTMLButtonElement) || !route.current?.contains(control)) return
    const id = control.dataset.recordId
    if (id) handoffFocus(control, () => findRecordButton(route.current, id) ?? refreshButton.current)
  }, [detailId, handoffFocus])

  // Keep the unmodified list as the receipt fallback for this refresh.
  const [results, setResults] = useState<ReadonlyMap<string, Observation>>(() => new Map())
  const acceptDetail = useCallback((id: string, detail: RecordRow | null, revoked = false) => {
    retainRecordFocus()
    setResults((current) => {
      const prior = current.get(id)
      const previous = prior?.detail
      const failed = !detail || (!!previous && aheadOf(previous, detail))
      const unavailable = revoked || (failed && !!prior?.unavailable)
      let retained = previous
      if (previous && revoked) retained = recordSummary(previous)
      else if (previous && failed && detail) retained = restrictFileActions(previous, detail)
      return new Map(current).set(id, { revision, failed, unavailable, detail: failed ? retained : detail })
    })
  }, [revision, retainRecordFocus])
  const rows = useMemo(() => {
    if (records?.tab !== tab) return []
    if (tab !== 'accepted') return records.rows
    return records.rows.map((listed) => {
      const result = results.get(listed.id)
      const failedBeforeList = loading && result?.revision === revision && result.failed
      return acceptedDisplay(listed, result, records.revision, !!records.error || failedBeforeList)
    }).sort(newestAcceptedFirst)
  }, [records, tab, results, loading, revision])

  useEffect(() => {
    let active = true
    if (tab === 'published') setResults(new Map())
    void readRecords(accountId, tab).then((rows) => {
      if (!active) return
      if (tab === 'accepted') {
        retainRecordFocus()
        const ids = new Set(rows.map(row => row.id))
        setResults(current => new Map([...current].filter(([id, result]) => ids.has(id) || result.unavailable)))
      }
      setRecords((current) => {
        if (tab !== 'accepted' || current?.tab !== tab) return { tab, revision, rows }
        const previous = new Map(current.rows.map(row => [row.id, row]))
        const latest = rows.map((row) => {
          const prior = previous.get(row.id)
          return prior && aheadOf(prior, row) ? restrictFileActions(withoutReceipt(prior), row) : row
        })
        return { tab, revision, rows: latest }
      })
    }).catch(() => {
      if (!active) return
      setRecords(current => ({
        tab, revision, rows: current?.tab === tab ? current.rows : [], error: '任务记录读取失败',
      }))
    })
    return () => { active = false }
  }, [accountId, tab, revision, retainRecordFocus])

  const refreshList = useCallback(() => refresh(value => value + 1), [])
  useVisibleRecordRefresh(refreshList)

  if (tab === 'accepted' && openFiles.length) {
    const permitted = permittedTabs(view, rows, results)
    if (permitted !== view) setView(permitted)
  }
  const selected = rows.find(row => row.id === selection)
  const changedActor = tab === 'accepted' && selected && view.actorFilter && actorOf(selected).id !== view.actorFilter
  const actorFilter = changedActor ? '' : view.actorFilter
  useEffect(() => {
    if (changedActor) setView(current => ({ ...current, actorFilter: '' }))
  }, [changedActor])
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
      const opener = rowId ? findRecordButton(list, rowId) : undefined
      return opener ?? list?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
    })
  }

  const detailName = tab === 'published' ? '任务详情' : '接单详情'
  const hasTabs = Boolean(selection || openFiles.length)
  const rightTarget = useMarketRightPanel(rightWorkspace, expanded && hasTabs)
  const inlineDetail = !rightTarget && expanded && hasTabs
  const hasSinglePane = rightWorkspace !== undefined && !rightTarget
  const detailTabButton = useRef<HTMLButtonElement>(null)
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
      <DetailPanel t={t} key={tab + selection} accountId={accountId} id={selection} row={selected} tab={tab}
        open={(preview) => { open(preview, selection) }} listRevision={revision} onAccepted={acceptDetail}
        denied={tab === 'accepted' && results.get(selection)?.unavailable} />
    </div>}
    {openFiles.map(file => <div className={css.detailTabContent} key={file.path} hidden={file.path !== visibleFilePath}>
      <div className={css.detailBody}>{file.preview ? <FilePreview t={t} accountId={accountId}
        visible={expanded && visibleFilePath === file.path} sourceLabel={t('file.source')} {...file.preview} />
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
          <label className={recordCss.filter}>{t('records.actor')}
            <select aria-label={t('records.filterActor')} value={actorFilter} onChange={(event) => { updateView({ actorFilter: event.target.value, selection: undefined }) }}>
              <option value="">{t('records.allActors')}</option>
              {actorFilter && !actors.has(actorFilter) && <option value={actorFilter}>{t('records.priorActor')}</option>}
              {[...actors].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>}
      </div>
      {loading && rows.length === 0 && <ContentState kind="loading" label={t(tab === 'accepted' ? 'records.loadingAccepted' : 'records.loadingPublished')} skeleton={<RecordListSkeleton />} />}
      {error && (rows.length > 0
        ? <InlineFeedback kind="error">{error}{t('records.previousList')}</InlineFeedback>
        : <div className={css.resultsState}>
          <ContentState kind="error" label={error} centered action={<RetryButton onClick={(event) => {
            handoffFocus(event.currentTarget, () => refreshButton.current)
            refreshList()
          }}>重试</RetryButton>} />
        </div>)}
      {!!visibleRows.length && <div className={recordCss.timeline} aria-label={tabLabels[tab]}>
        {[...groupByMonth(visibleRows, tab)].map(([month, group]) => <section key={month} className={recordCss.group}>
          <h2>{month}</h2>
          <ul className={css.listDivider}>{group.map(row => <li key={row.id}><RecordItem t={t} row={row} tab={tab}
            expanded={expanded && selection === row.id}
            controls={selection === row.id ? detailId : undefined}
            open={() => {
              updateView({ selection: row.id, activeFile: undefined, expanded: true })
              if (hasSinglePane) requestAnimationFrame(() => {
                document.getElementById(detailId)?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus()
              })
            }}/></li>)}</ul>
        </section>)}
      </div>}
      {!loading && !error && !visibleRows.length && <div className={css.resultsState}>
        <ContentState kind="empty" centered label={actorFilter && tab === 'accepted' ? t('records.emptyActor') : '暂无' + tabLabels[tab]}
          action={actorFilter && tab === 'accepted'
            ? <Button variant="outline" size="sm" onClick={() => { updateView({ actorFilter: '', selection: undefined }) }}>{t('records.showAll')}</Button>
            : tab === 'published' && onOpenChat && <Button variant="primary" onClick={onOpenChat}>{t('records.startTask')}</Button>} />
      </div>}
    </main>
    <MarketRightPanel target={rightTarget} obscuredList={inlineOnly ? route : undefined}>{detailPanel}</MarketRightPanel>
  </div>
}

function RecordListSkeleton() {
  return <div className={recordCss.timeline}>
    <SkeletonLine className={recordCss.skeletonMonth} />
    {[0, 1, 2, 3].map(row => <div key={row} className={`${recordCss.row} ${recordCss.skeletonRow}`}>
      <div className={recordCss.rowText}>
        <SkeletonLine className={recordCss.skeletonTitle} />
        <SkeletonLine className={recordCss.skeletonMeta} />
      </div>
      <SkeletonLine className={recordCss.skeletonStatus} />
      <span className={recordCss.arrow} />
    </div>)}
  </div>
}

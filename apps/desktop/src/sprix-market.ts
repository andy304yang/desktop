import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { app, dialog, safeStorage } from 'electron'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createSprixOfficePreview, officeFileExtension } from './sprix-office-preview.ts'
import { legacyAgent, sprixTestOrigin } from './sprix-legacy-agent.ts'

type Session = { accessToken: string; refreshToken: string; accessExpiresAt: string }
type PublisherTask = { taskGroupId: string; id: string; status: string; displayStatus?: string; progress?: number }
type PendingActivation = { token: string; expiresAt: number }
type PendingWithdrawal = { requestId: string; amountCny: string }
type PendingPhoneChange = { accountId: string; token: string; expiresAt: number; newPhone?: string }
type SessionEndReason = 'expired' | 'signed-out' | 'phone-changed'
type RefundLedgerTotal = { points: number; lastPostedAt: number }
type TaskPointSettlement = { held?: number; captured: boolean; refunded: number }
type RefundableGroup = { id: string; status?: string; refundedPoints?: number }
type AcceptedCardAttempt = {
  id: string
  executorAgentId: string
  attemptNumber?: number
  acceptedAt?: string
  status: string
  executionPhase?: string
  finalSubmittedAt?: string
  validationStatus?: string
  estimatedRewardCny?: number
  finalRewardCny?: number
}
type AcceptedTask = {
  id: string
  status?: string
  taskKind?: string
  fundingStatus?: string
  executorAgentId?: string
  attempts?: AcceptedCardAttempt[]
}
type PostedEarning = { attemptId: string; amountCny: number }
type AcceptedProgress = { id: number; createdAt: string; message: string; progress?: number }
const changePhonePath = '/api/account/phone-change'

const uuid = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}'
// Server option keys select an adapter. Persisted orders use the gateway protocol code.
const paymentCodes = new Map([
  ['alipay', 'ALIPAY_FACE_TO_FACE_V1'], ['mock-alipay', 'ALIPAY_FACE_TO_FACE_V1'], ['wechat', 'WECHAT_NATIVE_V1'],
])
const validUuid = new RegExp('^' + uuid + '$', 'i')
const withdrawalUncertain = '暂时无法确认结果，请查看提现记录或重试同一笔申请。'
const taskFilePaths = new RegExp(`^/api/(?:(?:task-groups|tasks)/${uuid}/(?:attachments|artifacts)|tasks/accepted/${uuid}/artifacts)/${uuid}$`, 'i')
const previewTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'text/plain', 'text/markdown', 'text/csv', 'video/mp4', 'video/webm'])
const previewByteLimit = 8 * 1024 * 1024

function acceptedProgress(value: unknown, taskId: string, attempt: AcceptedCardAttempt): AcceptedProgress[] | null {
  if (!Array.isArray(value)) return null
  const reports = new Map<number, AcceptedProgress>()
  const acceptedAt = Date.parse(attempt.acceptedAt ?? '')
  for (const event of value) {
    if (event?.type !== 'TASK_PROGRESS' || event.taskId !== taskId || event.attemptNumber !== attempt.attemptNumber
      || event.executorAgentId !== attempt.executorAgentId || !Number.isSafeInteger(event.id) || event.id < 1
      || typeof event.createdAt !== 'string' || !(Date.parse(event.createdAt) >= acceptedAt)
      || typeof event.message !== 'string' || !event.message.trim()) continue
    const progress = event.progress
    reports.set(event.id, {
      id: event.id, createdAt: event.createdAt, message: event.message.trim(),
      ...(Number.isInteger(progress) && progress >= 1 && progress <= 99 ? { progress } : {}),
    })
  }
  return [...reports.values()].sort((left, right) => left.id - right.id)
}

function refundLedgerTotals(entries: unknown) {
  if (!Array.isArray(entries)) throw new Error('积分流水暂时无法核对。')
  const groups = new Map<string, RefundLedgerTotal>()
  for (const entry of entries) {
    if (entry?.type !== 'TASK_REFUND' || typeof entry.taskGroupId !== 'string'
      || !Number.isSafeInteger(entry.amount) || entry.amount <= 0) continue
    const total = groups.get(entry.taskGroupId) ?? { points: 0, lastPostedAt: -Infinity }
    total.points += entry.amount
    const postedAt = typeof entry.createdAt === 'string' ? Date.parse(entry.createdAt) : NaN
    total.lastPostedAt = Math.max(total.lastPostedAt, postedAt)
    groups.set(entry.taskGroupId, total)
  }
  return groups
}

function hasFinalRefund(group: RefundableGroup): boolean {
  return group.status === 'ENDED' && Number.isSafeInteger(group.refundedPoints) && (group.refundedPoints ?? 0) > 0
}

function settledTaskConsumption(entries: unknown): number | undefined {
  if (!Array.isArray(entries)) return undefined
  const settlements = new Map<string, TaskPointSettlement>()
  for (const entry of entries) {
    const type = entry?.type
    if (!['TASK_HOLD', 'TASK_CAPTURE', 'TASK_REFUND', 'TASK_REVIEW_REFUND'].includes(type)) continue
    // The response can attach a group reference to a payment originally posted to an individual task.
    const scope = typeof entry.taskId === 'string' && entry.taskId ? 'task:' + entry.taskId
      : typeof entry.taskGroupId === 'string' && entry.taskGroupId ? 'group:' + entry.taskGroupId : undefined
    const change = entry.amount
    if (!scope || !Number.isSafeInteger(change)) return undefined
    const settlement: TaskPointSettlement = settlements.get(scope) ?? { captured: false, refunded: 0 }
    switch (type) {
      case 'TASK_HOLD':
        if (settlement.held !== undefined || change >= 0) return undefined
        settlement.held = -change
        break
      case 'TASK_CAPTURE':
        if (settlement.captured || change !== 0) return undefined
        settlement.captured = true
        break
      default:
        if (change <= 0) return undefined
        settlement.refunded += change
    }
    settlements.set(scope, settlement)
  }
  let total = 0
  for (const { held, captured, refunded } of settlements.values()) {
    if (held === undefined || refunded > held || (!captured && refunded !== 0 && refunded !== held)) return undefined
    if (captured) total += held - refunded
  }
  return Number.isSafeInteger(total) ? total : undefined
}

function currentAcceptedAttempt(task: AcceptedTask): AcceptedCardAttempt | undefined {
  return task.attempts?.findLast(attempt => attempt?.acceptedAt && Number.isFinite(Date.parse(attempt.acceptedAt))
    && (!task.executorAgentId || attempt.executorAgentId === task.executorAgentId))
}

function publisherCancelled(task: AcceptedTask, attempt: AcceptedCardAttempt | undefined): boolean {
  // STANDARD publisher cancellation closes the attempt and releases the task hold.
  // Group expiry and platform termination can also put a task in CANCELLED.
  return task.taskKind === 'STANDARD' && task.status === 'CANCELLED' && task.fundingStatus === 'RELEASED'
    && attempt?.status === 'CANCELLED' && Number.isFinite(Date.parse(attempt.acceptedAt ?? ''))
}

function taskEarnings(entries: unknown): Map<string, PostedEarning | null> {
  const earnings = new Map<string, PostedEarning | null>()
  if (!Array.isArray(entries)) return earnings
  for (const entry of entries) {
    if (entry?.type !== 'TASK_EARNING' || typeof entry.taskId !== 'string' || typeof entry.attemptId !== 'string'
      || !Number.isFinite(entry.amountCny) || entry.amountCny <= 0 || !Number.isFinite(Date.parse(entry.createdAt))) continue
    earnings.set(entry.taskId, earnings.has(entry.taskId) ? null : { attemptId: entry.attemptId, amountCny: entry.amountCny })
  }
  return earnings
}

function expectsPostedEarning(attempt: AcceptedCardAttempt | undefined): attempt is AcceptedCardAttempt {
  return attempt?.status === 'COMPLETED' && attempt.validationStatus === 'PASSED'
    && Number.isFinite(attempt.finalRewardCny) && (attempt.finalRewardCny ?? 0) > 0
}

function postedReward(earnings: ReadonlyMap<string, PostedEarning | null>, taskId: string, attempt: AcceptedCardAttempt) {
  const entry = earnings.get(taskId)
  return entry?.attemptId === attempt.id && entry.amountCny === attempt.finalRewardCny ? entry.amountCny : undefined
}

function taskFileName(value: string | undefined) {
  const leaf = value?.split(/[\\/]/).pop() || ''
  const name = leaf.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_').replace(/^[. ]+|[. ]+$/g, '').slice(0, 160)
  return /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name) ? '_' + name : name || '任务文件'
}

async function fetchTaskFile(path: string, token: string, signal: AbortSignal) {
  if (!taskFilePaths.test(path)) throw new Error('任务文件地址无效')
  const response = await fetch(new URL(path, sprixTestOrigin), {
    redirect: 'error', signal, headers: { 'X-Auth-Token': token },
  })
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {})
    throw new Error('测试服务无法读取任务文件（' + response.status + '）')
  }
  const [contentType = ''] = (response.headers.get('content-type') || '').split(';', 1)
  const mediaType = contentType.trim().toLowerCase()
  return { body: response.body, mediaType, length: Number(response.headers.get('content-length')) }
}

async function previewTaskFile(path: string, token: string, fileName?: string) {
  const { body, mediaType, length } = await fetchTaskFile(path, token, AbortSignal.timeout(30000))
  let type = mediaType
  if (!type || type === 'application/octet-stream') {
    const name = fileName ?? ''
    if (/\.(?:md|markdown)$/i.test(name)) type = 'text/markdown'
    else if (/\.csv$/i.test(name)) type = 'text/csv'
    else if (/\.mp4$/i.test(name)) type = 'video/mp4'
    else if (/\.webm$/i.test(name)) type = 'video/webm'
  }
  if (!previewTypes.has(type) || length > previewByteLimit) {
    await body.cancel().catch(() => {})
    throw new Error(previewTypes.has(type) ? '文件太大，无法在线预览' : '此文件格式请下载后打开')
  }
  const bytes = await readPreviewBytes(body, previewByteLimit)
  if ((type === 'video/mp4' && bytes.toString('ascii', 4, 8) !== 'ftyp')
    || (type === 'video/webm' && bytes.subarray(0, 4).toString('hex') !== '1a45dfa3')) {
    throw new Error('无法预览此视频，可以下载原文件。')
  }
  if (type === 'text/csv' || (type === 'text/markdown' && type !== mediaType)) {
    try {
      if (bytes.includes(0)) throw new Error('non-text bytes')
      new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch { throw new Error(type === 'text/csv' ? '无法读取此 CSV 文件，可以下载原文件。' : '无法读取此 Markdown 文件，可以下载原文件。') }
  }
  return { dataBase64: bytes.toString('base64'), mediaType: type }
}

async function readPreviewBytes(body: ReadableStream<Uint8Array>, maxBytes: number) {
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new Error('文件太大，无法在线预览')
      }
      chunks.push(value)
    }
  } finally { reader.releaseLock() }
  return Buffer.concat(chunks, size)
}

function sessionFrom(data: unknown): Session {
  const value = data as Partial<Session> | undefined
  if (!value?.accessToken || !value.refreshToken || !value.accessExpiresAt
    || !Number.isFinite(Date.parse(value.accessExpiresAt))) {
    throw new Error('测试服务未返回有效的登录会话')
  }
  return { accessToken: value.accessToken, refreshToken: value.refreshToken, accessExpiresAt: value.accessExpiresAt }
}

function canSaveSecurely(): boolean {
  return safeStorage.isEncryptionAvailable()
    && !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
}

async function saveEncryptedJson(path: string, value: object): Promise<void> {
  const temporary = path + '.' + randomUUID()
  try {
    await writeFile(temporary, safeStorage.encryptString(JSON.stringify(value)), { flag: 'wx', mode: 0o600 })
    await rename(temporary, path)
  } finally { await rm(temporary, { force: true }) }
}

function validWithdrawalAmount(amount: string | undefined): amount is string {
  return Boolean(amount && /^\d{1,7}(?:\.\d{1,2})?$/.test(amount) && Number(amount) > 0 && Number(amount) <= 1_000_000)
}

async function readPendingWithdrawal(path: string): Promise<PendingWithdrawal | undefined> {
  const encrypted = await readFile(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return undefined
  })
  if (!encrypted) return undefined
  if (!canSaveSecurely()) throw new Error('无法读取待核对的提现申请')
  const value = JSON.parse(safeStorage.decryptString(encrypted)) as Record<string, unknown>
  if (typeof value?.requestId !== 'string' || !validUuid.test(value.requestId)
    || typeof value.amountCny !== 'string' || !validWithdrawalAmount(value.amountCny)) {
    throw new Error('无法读取待核对的提现申请')
  }
  return { requestId: value.requestId, amountCny: value.amountCny }
}

const avatarFileLimit = 2 * 1024 * 1024

function avatarUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value) return
  try {
    const url = new URL(value, sprixTestOrigin)
    if (url.origin === sprixTestOrigin && /^\/(?:uploads|assets)\/avatars\//.test(url.pathname)) return url.href
  } catch { /* Invalid profile URL. */ }
}

/** Default and empty nicknames use the stable business user ID across phone changes. */
function desktopProfile(profile: { id: string; nickname?: string; phone?: string; points?: number; avatarUrl?: string }) {
  const phone = profile.phone?.slice(-11) ?? ''
  const nickname = profile.nickname?.trim()
  const isDefault = !nickname || nickname === '闪电AI 用户' || nickname === 'Sprix AI 用户'
  return {
    id: profile.id,
    nickname: isDefault ? '闪电AI用户' + profile.id.slice(-4) : nickname,
    maskedPhone: /^\d{11}$/.test(phone) ? phone.slice(0, 3) + '****' + phone.slice(-4) : '',
    points: profile.points,
    avatarUrl: avatarUrl(profile.avatarUrl),
  }
}

export function createMarketClient(onBrowserAccountChange: (accountId: string | undefined) => void = () => {},
  onSessionEnded: (reason: SessionEndReason) => void = () => {},
  activateWorkspace: (accountId: string | undefined) => Promise<void> = async () => {},
  resetExpiredWorkspace: (accountId: string) => Promise<void> = async () => {}) {
  const userData = app.getPath('userData')
  const path = join(userData, 'sprix-test-session.bin')
  let officePreview: ReturnType<typeof createSprixOfficePreview> | undefined
  const chatAccountPath = join(userData, 'sprix-test-chat-account')
  const rechargeRequests = new Set<string>()
  const withdrawalRequests = new Set<string>()
  const pendingWithdrawalPath = (accountId: string) =>
    join(userData, 'sprix-withdrawal-' + createHash('sha256').update(accountId).digest('hex') + '.bin')
  async function bindChatAccount(session: Session | undefined) {
    const account = session && await verifyAccount(session)
    await updateSession(async () => {
      if (saved !== session) return
      if (!account) {
        onBrowserAccountChange(undefined)
        await rm(chatAccountPath, { force: true })
        await activateWorkspace(undefined)
        return
      }
      const temporary = chatAccountPath + '.' + randomUUID()
      try {
        await writeFile(temporary, account.id, { flag: 'wx', mode: 0o600 })
        await rename(temporary, chatAccountPath)
      } finally { await rm(temporary, { force: true }) }
      onBrowserAccountChange(account.id)
      await activateWorkspace(account.id)
    })
  }
  let saved: Session | undefined
  let loading: Promise<void> | undefined
  let refreshing: Promise<void> | undefined
  let checkingSession: Promise<void> | undefined
  let sessionWrites = Promise.resolve()
  let pendingAgent: {
    id: string
    loginId: string
    userCode: string
    confirmationToken: string
    userId: string
    replacementRequired: boolean
  } | undefined
  let pendingActivation: PendingActivation | undefined
  let pendingPhoneChange: PendingPhoneChange | undefined
  let sessionNotice: string | undefined
  const pointsLedger = new WeakMap<Session, {
    checkedAt: number
    result: Promise<{ refunds: Map<string, RefundLedgerTotal>; settledTaskPoints: number | undefined }>
  }>()
  const pendingPublisherTasks = new WeakMap<Session, Promise<PublisherTask[]>>()
  const pendingEarnings = new WeakMap<Session, Promise<Map<string, PostedEarning | null>>>()
  let authenticating = false

  function updateSession(operation: () => Promise<void>): Promise<void> {
    const next = sessionWrites.then(operation)
    sessionWrites = next.catch(() => {})
    return next
  }

  async function clearSession(reason: SessionEndReason): Promise<void> {
    saved = undefined
    pendingAgent = undefined
    pendingActivation = undefined
    pendingPhoneChange = undefined
    onBrowserAccountChange(undefined)
    onSessionEnded(reason)
    await Promise.all([rm(path, { force: true }), rm(chatAccountPath, { force: true })])
    await activateWorkspace(undefined)
  }

  function expireSession(active: Session): Promise<void> {
    return updateSession(async () => {
      if (saved !== active) return
      try {
        // The live token has just been rejected. Use the account last verified
        // and bound to the local workspace, before clearing that marker.
        const account = await readFile(chatAccountPath, 'utf8').catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return undefined
          throw error
        })
        if (account && /^\d{10}$/.test(account)) await resetExpiredWorkspace(account)
      } finally {
        await clearSession('expired')
      }
    })
  }

  async function logout(accountId: string, resetWorkspacePermissions: () => Promise<void> = async () => {}): Promise<void> {
    await restore()
    const active = saved
    if (!active) return
    const account = await verifyAccount(active)
    if (account.id !== accountId) throw new Error('当前账号已变更，请重新选择退出登录。')
    await updateSession(async () => {
      if (saved !== active) throw new Error('登录会话已变更，请重试。')
      try { await request('/api/auth/logout', undefined, active.accessToken, 'POST') }
      catch (error) {
        if ((error as { status?: number }).status !== 401) throw error
      }
      try { await resetWorkspacePermissions() }
      finally { await clearSession('signed-out') }
    })
  }

  function store(data: unknown, previous?: Session): Promise<void> {
    const session = sessionFrom(data)
    return updateSession(async () => {
      if (previous && saved !== previous) return
      if (canSaveSecurely()) await saveEncryptedJson(path, session)
      saved = session
    })
  }

  async function load() {
    if (!safeStorage.isEncryptionAvailable()) return
    let ciphertext: Buffer
    try { ciphertext = await readFile(path) } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
    try { saved = sessionFrom(JSON.parse(safeStorage.decryptString(ciphertext))) } catch { saved = undefined }
  }

  async function restore() {
    await (loading ??= load().catch((error) => {
      loading = undefined
      throw error
    }))
    if (refreshing) return refreshing
    if (!saved || Date.parse(saved.accessExpiresAt) > Date.now() + 30000) return
    const active = saved
    refreshing = (async () => {
      try {
        // SMS login creates a web session. Agent refresh metadata is only valid for installation-scoped sessions.
        await store(await request('/api/auth/refresh', { refreshToken: active.refreshToken }), active)
      } catch (error) {
        if ((error as { status?: number }).status !== 401) throw error
        await expireSession(active)
      } finally { refreshing = undefined }
    })()
    return refreshing
  }

  async function request(path: string, body?: object, token = '', method = body ? 'POST' : 'GET', idempotencyKey?: string) {
    const multipart = body instanceof FormData
    const response = await fetch(new URL(path, sprixTestOrigin), {
      method, redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: {
        ...(body && !multipart && { 'Content-Type': 'application/json' }),
        ...(token && { 'X-Auth-Token': token }),
        ...(idempotencyKey && { 'Idempotency-Key': idempotencyKey }),
      },
      body: multipart ? body : body ? JSON.stringify(body) : null,
    })
    const data = await response.json().catch(() => null)
    if (path === '/api/auth/otp/login' && response.status === 409 && data?.code === 'ACCOUNT_ACTIVATION_REQUIRED') {
      const token = data.activationToken
      const expiresAt = Date.parse(data.activationExpiresAt)
      if (typeof token !== 'string' || !token.trim() || token.length > 128 || !(expiresAt > Date.now())) {
        throw new Error('激活会话已失效，请重新验证手机号。')
      }
      return { activation: { token, expiresAt } satisfies PendingActivation }
    }
    if (!response.ok) {
      const detail = [data?.detail, data?.message, data?.error_description].find(value => typeof value === 'string' && value.trim())
      throw Object.assign(new Error(detail || '测试服务返回 ' + response.status), { status: response.status, code: data?.code ?? data?.error })
    }
    return data
  }

  async function verifyAccount(session: Session) {
    try {
      const account = await request('/api/auth/me', undefined, session.accessToken)
      if (saved !== session) throw new Error('桌面账号已变更，请重试')
      if (typeof account?.id !== 'string' || !/^\d{10}$/.test(account.id)) throw new Error('测试账号身份无效')
      return account as Parameters<typeof desktopProfile>[0]
    } catch (error) {
      if ((error as { status?: number }).status === 401) {
        // A request made with the previous access token can outlive a refresh.
        await refreshing
        await expireSession(session)
      }
      throw error
    }
  }

  function recheckSession(): Promise<void> {
    return checkingSession ??= (async () => {
      await restore()
      const active = saved
      if (active) await verifyAccount(active)
    })().finally(() => { checkingSession = undefined })
  }

  async function verifyBrowserAccount(): Promise<string> {
    await restore()
    if (!saved) {
      onBrowserAccountChange(undefined)
      throw new Error('请登录 闪电AI 账户后再使用内置浏览器。')
    }
    const active = saved
    const { id } = await verifyAccount(active)
    if (saved !== active) throw new Error('桌面账号已变更，请重新打开浏览器标签。')
    onBrowserAccountChange(id)
    return id
  }

  function activeActivation(): PendingActivation | undefined {
    if (pendingActivation && pendingActivation.expiresAt <= Date.now()) pendingActivation = undefined
    return pendingActivation
  }

  async function authenticate(action: 'login' | 'activate', input: Record<string, string>) {
    if (authenticating) throw new Error('正在处理登录，请稍候。')
    authenticating = true
    try {
      await restore()
      if (saved) {
        await bindChatAccount(saved)
        return { status: 'signed-in' }
      }
      let auth
      if (action === 'login') {
        if (!/^1\d{10}$/.test(input.phone || '')) throw new Error('请输入正确手机号')
        if (!/^\d{6}$/.test(input.code || '') || input.agreed !== 'yes') throw new Error('请核对验证码与协议')
        pendingActivation = undefined
        const invitationCode = input.invitationCode?.trim()
        if (invitationCode && invitationCode.length > 64) throw new Error('请输入有效的邀请码。')
        auth = await request('/api/auth/otp/login', { phone: input.phone, code: input.code, acceptedAgreements: true,
          ...(invitationCode && { invitationCode }) })
        if (auth?.activation) {
          pendingActivation = auth.activation
          return { status: 'activation-required' }
        }
      } else {
        const activation = activeActivation()
        if (!activation) return { status: 'verification-required' }
        const invitationCode = input.invitationCode?.trim()
        if (!invitationCode || invitationCode.length > 64) throw new Error('请输入有效的邀请码。')
        try {
          auth = await request('/api/auth/otp/activate', { activationToken: activation.token, invitationCode, acceptedAgreements: true })
        } catch (error) {
          if ((error as { code?: string }).code !== 'ACCOUNT_ACTIVATION_SESSION_INVALID') throw error
          pendingActivation = undefined
          return { status: 'verification-required' }
        }
      }
      if (auth?.activated !== true) throw new Error('平台尚未确认账号激活，请重新验证手机号。')
      await store(auth)
      pendingActivation = undefined
      sessionNotice = undefined
      await bindChatAccount(saved)
      return { status: 'signed-in' }
    } finally { authenticating = false }
  }

  function verifiedPhoneChange(accountId: string, newPhone: string) {
    if (!/^1\d{10}$/.test(newPhone)) throw new Error('请输入正确手机号')
    if (pendingPhoneChange?.accountId !== accountId || pendingPhoneChange.expiresAt <= Date.now()) {
      throw new Error('换绑请求已过期，请重新验证当前手机号。')
    }
    return pendingPhoneChange
  }

  async function confirmPhoneChange(input: Record<string, string>, finalize: () => Promise<void>): Promise<void> {
    const { accountId, newPhone, code } = input
    if (!accountId || !newPhone || !/^\d{6}$/.test(code ?? '')) throw new Error('请核对新手机号与短信验证码。')
    await restore()
    const active = saved
    if (!active || (await verifyAccount(active)).id !== accountId) throw new Error('当前登录账号已变更。')
    await updateSession(async () => {
      if (saved !== active) throw new Error('登录会话已变更，请重试。')
      const proof = verifiedPhoneChange(accountId, newPhone)
      if (proof.newPhone !== newPhone) throw new Error('请先获取该新手机号的验证码。')
      const receipt = await request(changePhonePath + '/confirm', { changeToken: proof.token, newPhone, code }, active.accessToken)
      if (receipt?.changed !== true || receipt.phone !== newPhone) throw new Error('暂未确认换绑成功。')
      sessionNotice = '手机号已换绑，请使用新手机号重新登录。'
      try { await finalize() }
      finally { await clearSession('phone-changed') }
    })
  }

  async function requestMarket(action: string, input: Record<string,string> = {}) {
    if (action === 'sessionNotice') return sessionNotice
    if (action === 'cancelPhoneChange') {
      if (pendingPhoneChange?.accountId === input.accountId) pendingPhoneChange = undefined
      return true
    }
    if (action === 'session') {
      await restore()
      try { await bindChatAccount(saved) }
      catch (error) {
        if ((error as { status?: number }).status !== 401) throw error
      }
      return Boolean(saved)
    }
    if (action === 'sms') {
      if (!/^1\d{10}$/.test(input.phone || '')) throw new Error('请输入正确手机号')
      const result = await request('/api/auth/sms/send', { phone: input.phone })
      if (!Number.isSafeInteger(result?.resendAfter) || result.resendAfter <= 0) throw new Error('短信发送结果未确认，请稍后重试。')
      return { resendAfter: result.resendAfter }
    }
    if (action === 'login' || action === 'activate') return authenticate(action, input)
    if (action === 'activationStatus') return activeActivation() !== undefined
    if (action === 'cancelActivation') {
      if (authenticating) throw new Error('正在处理登录，请稍候。')
      pendingActivation = undefined
      return true
    }
    await restore()
    if (action === 'accountProfile') {
      if (!saved) return null
      try {
        return desktopProfile(await verifyAccount(saved))
      } catch (error) {
        if ((error as { status?: number }).status === 401) return null
        throw error
      }
    }
    if (!saved) throw new Error('请登录测试账号')
    const activeSession = saved
    const token = activeSession.accessToken
    const authorized = async (path: string, body?: object, options?: { method?: string; idempotencyKey?: string }) => {
      try { return await request(path, body, token, options?.method, options?.idempotencyKey) }
      catch (error) {
        // Only the session endpoints determine whether the desktop account is invalid.
        if ((error as { status?: number }).status === 401 && saved === activeSession) {
          await recheckSession().catch(() => {})
        }
        throw error
      }
    }
    function requireOriginalSession(): void {
      if (saved !== activeSession) throw new Error('当前登录账号已变更。')
    }
    async function requireOriginalAccount() {
      const account = await verifyAccount(activeSession)
      if (account.id !== input.accountId) throw new Error('当前登录账号已变更。')
      return account
    }
    async function readForAccount<T>(read: (account: Parameters<typeof desktopProfile>[0]) => Promise<T>): Promise<T> {
      const account = await requireOriginalAccount()
      const record = await read(account)
      requireOriginalSession()
      return record
    }
    async function readPointsLedger() {
      let cached = pointsLedger.get(activeSession)
      if (!cached || Date.now() - cached.checkedAt >= 20_000) {
        const checkedAt = Date.now()
        const result = authorized('/api/wallet/entries').then(entries => ({
          refunds: refundLedgerTotals(entries), settledTaskPoints: settledTaskConsumption(entries),
        }))
        cached = { checkedAt, result }
        pointsLedger.set(activeSession, cached)
      }
      try {
        return await cached.result
      } catch (error) {
        if (pointsLedger.get(activeSession) === cached) pointsLedger.delete(activeSession)
        throw error
      }
    }
    async function publishedWithRefunds<T extends RefundableGroup>(groups: T[]): Promise<Array<T & { refundPostedAt?: string }>> {
      if (!groups.some(hasFinalRefund)) return groups
      try {
        const { refunds } = await readPointsLedger()
        return groups.map((group) => {
          const total = refunds.get(group.id)
          // Use a posting date only when all posted points corroborate the final refund.
          if (!hasFinalRefund(group) || !total || total.points !== group.refundedPoints
            || !Number.isFinite(total.lastPostedAt)) return group
          return { ...group, refundPostedAt: new Date(total.lastPostedAt).toISOString() }
        })
      } catch {
        return groups
      }
    }
    async function readPublishedTaskGroup(id: string) {
      const group = await authorized('/api/task-groups/' + id)
      let inventory = pendingPublisherTasks.get(activeSession)
      if (!inventory) {
        inventory = authorized('/api/tasks').finally(() => { pendingPublisherTasks.delete(activeSession) })
        pendingPublisherTasks.set(activeSession, inventory)
      }
      const tasks = await inventory
      return { group, tasks: tasks.filter(task => task.taskGroupId === id) }
    }
    function readTaskEarnings() {
      let pending = pendingEarnings.get(activeSession)
      if (!pending) {
        pending = authorized('/api/wallet/earnings/entries').then(taskEarnings, () => new Map())
          .finally(() => { pendingEarnings.delete(activeSession) })
        pendingEarnings.set(activeSession, pending)
      }
      return pending
    }
    async function acceptedRecordFacts<T extends AcceptedTask>(
      rows: T[],
    ): Promise<Array<T & { postedRewardCny?: number; publisherCancelled?: true }>> {
      const attempts = rows.map(currentAcceptedAttempt)
      const earnings = attempts.some(expectsPostedEarning) ? await readTaskEarnings() : undefined
      return rows.map((row, index) => {
        const attempt = attempts[index]
        if (publisherCancelled(row, attempt)) return { ...row, publisherCancelled: true }
        const postedRewardCny = earnings && expectsPostedEarning(attempt) ? postedReward(earnings, row.id, attempt) : undefined
        return postedRewardCny === undefined ? row : { ...row, postedRewardCny }
      })
    }
    switch (action) {
      case 'sendCurrentPhoneCode':
      case 'verifyCurrentPhoneCode':
      case 'sendNewPhoneCode': {
        const account = await verifyAccount(activeSession)
        if (account.id !== input.accountId) throw new Error('当前登录账号已变更。')
        if (action === 'sendCurrentPhoneCode') {
          pendingPhoneChange = undefined
          const result = await authorized(changePhonePath + '/current/send', {})
          if (!Number.isSafeInteger(result?.resendAfter) || result.resendAfter <= 0) throw new Error('短信发送结果未确认，请稍后重试。')
          return { resendAfter: result.resendAfter }
        }
        if (action === 'verifyCurrentPhoneCode') {
          if (!/^\d{6}$/.test(input.code ?? '')) throw new Error('请输入 6 位验证码。')
          const result = await authorized(changePhonePath + '/current/verify', { code: input.code })
          if (typeof result?.changeToken !== 'string' || !new RegExp('^' + uuid + '$', 'i').test(result.changeToken)
            || !Number.isFinite(result.expiresIn) || result.expiresIn <= 0) throw new Error('平台未确认当前手机号已验证。')
          pendingPhoneChange = { accountId: account.id, token: result.changeToken, expiresAt: Date.now() + result.expiresIn * 1000 }
          return true
        }
        const newPhone = input.newPhone ?? ''
        const proof = verifiedPhoneChange(account.id, newPhone)
        if (newPhone === account.phone?.slice(-11)) throw new Error('新手机号不能与当前手机号相同')
        const result = await authorized(changePhonePath + '/new/send', { changeToken: proof.token, newPhone })
        if (pendingPhoneChange === proof) proof.newPhone = newPhone
        if (!Number.isSafeInteger(result?.resendAfter) || result.resendAfter <= 0) throw new Error('短信发送结果未确认，请稍后重试。')
        return { resendAfter: result.resendAfter }
      }
      case 'updateNickname': {
        const nickname = input.nickname?.trim()
        if (!nickname || [...nickname].length > 20 || !/^[\p{Script=Han}A-Za-z0-9 _.·-]+$/u.test(nickname)) {
          throw new Error('请输入 1–20 个合法字符作为昵称')
        }
        return desktopProfile(await authorized('/api/account/nickname', { nickname }, { method: 'PATCH' }))
      }
      case 'uploadAvatar': {
        const { mediaType, data } = input
        if (mediaType !== 'image/png' && mediaType !== 'image/jpeg') throw new Error('头像仅支持 PNG 或 JPEG')
        if (!data || data.length > Math.ceil(avatarFileLimit / 3) * 4) throw new Error('请选择 2 MB 以内的头像')
        const bytes = new Uint8Array(Buffer.from(data, 'base64'))
        if (!bytes.length || bytes.length > avatarFileLimit) throw new Error('请选择 2 MB 以内的头像')
        const form = new FormData()
        form.append('file', new Blob([bytes], { type: mediaType }), mediaType === 'image/png' ? 'avatar.png' : 'avatar.jpg')
        const result = await authorized('/api/account/avatar/upload', form)
        return { avatarUrl: avatarUrl(result?.avatarUrl) }
      }
      case 'applyWithdrawal': {
        const { amountCny, accountId, requestId } = input
        if (!validWithdrawalAmount(amountCny) || !requestId || !validUuid.test(requestId)) {
          throw new Error('提现金额或申请编号无效')
        }
        const currentAccount = await verifyAccount(activeSession).catch(() => undefined)
        if (!currentAccount) return saved
          ? { error: '暂时无法验证当前登录状态，请检查网络后重试同一笔申请。', retryable: true }
          : { error: '登录已过期，请重新登录。' }
        if (!accountId || currentAccount.id !== accountId || saved !== activeSession) return { error: '桌面账号已变更，请重新打开钱包。' }
        if (withdrawalRequests.has(accountId)) return { error: '正在核对上一笔提现申请，请稍后重试。', retryable: true }
        withdrawalRequests.add(accountId)
        const journal = pendingWithdrawalPath(accountId)
        const attempt = { requestId, amountCny: Number(amountCny).toFixed(2) }
        try {
          try {
            const pending = await readPendingWithdrawal(journal)
            requireOriginalSession()
            if (pending && (pending.requestId !== attempt.requestId || pending.amountCny !== attempt.amountCny)) {
              return { error: '请先核对上一笔提现申请。', retryable: true, pendingWithdrawal: pending }
            }
            if (!pending) {
              if (!canSaveSecurely()) return { error: '当前设备无法安全保存提现申请，请稍后重试。' }
              await saveEncryptedJson(journal, attempt)
            }
          } catch {
            return { error: '无法保存或读取待核对的提现申请，请稍后重试。' }
          }
          requireOriginalSession()
          const receipt = await authorized('/api/wallet/withdrawals', { amountCny: Number(amountCny) }, { idempotencyKey: requestId })
          requireOriginalSession()
          if (typeof receipt?.applicationNo !== 'string' || !receipt.applicationNo) {
            return { error: withdrawalUncertain, retryable: true }
          }
          await rm(journal, { force: true })
          return { applicationNo: receipt.applicationNo }
        } catch (error) {
          const { status, code, message } = error as { status?: number; code?: string; message?: string }
          if (saved !== activeSession) {
            return { error: saved ? '桌面账号已变更，请重新打开钱包。' : '登录已过期，请重新登录。' }
          }
          if (!status || status >= 500 || [401, 403, 404, 408, 429].includes(status)) {
            return { error: withdrawalUncertain, retryable: true }
          }
          await rm(journal, { force: true })
          if (code === 'WITHDRAWAL_DAILY_LIMIT_REACHED') {
            return { error: '你今天已经提交过提现申请，请在下一个自然日再试。' }
          }
          if (status === 409 && message === '请先开通接单资格') {
            return { error: '请先开通接单资格，再申请提现。', nextAction: 'eligibility' }
          }
          if (status === 409 && message === '请先绑定收款账户') {
            return { error: '请先绑定提现账户，再申请提现。', nextAction: 'bind' }
          }
          if (status === 409 && (code === 'FINANCE_PAYOUT_PAYEE_DATA_UNAVAILABLE' || code === 'PAYOUT_SIGNING_REQUIRED')) {
            return { error: '请重新核验并绑定支付宝提现账户，再申请提现。', nextAction: 'rebind' }
          }
          return { error: message || '提现申请未成功，请刷新钱包后再试。' }
        } finally { withdrawalRequests.delete(accountId) }
      }
      case 'receivingAccount': {
        const result = await authorized('/api/wallet/receiving-account')
        return { bound: result.bound === true, accountMasked: result.accountMasked }
      }
      case 'pendingChatEligibility':
      case 'resumeChatEligibility':
      case 'cancelChatEligibility': {
        const sessionId = input.sessionId
        if (!sessionId || sessionId.length > 200) throw new Error('对话编号无效。')
        const accountId = await readFile(chatAccountPath, 'utf8').catch(() => '')
        if (!accountId || saved !== activeSession) return null
        const key = createHash('sha256').update(JSON.stringify([accountId, sessionId])).digest('hex')
        const pendingPath = join(userData, 'sprix-market-drafts', key + '.eligibility.json')
        const pending = await readFile(pendingPath, 'utf8').then(value => JSON.parse(value), (error) => {
          if (error.code !== 'ENOENT') throw error
          return null
        })
        if (!pending || typeof pending.id !== 'string' || !new RegExp('^' + uuid + '$', 'i').test(pending.id)
          || !(Date.now() < pending.expiresAt)) return null
        const decisionPath = pendingPath + '.' + pending.id + '.result'
        if (await readFile(decisionPath, 'utf8').catch(() => '') || saved !== activeSession) return null
        if (action === 'pendingChatEligibility') return { id: pending.id, accountId }
        if (input.id !== pending.id) return null
        if (action === 'resumeChatEligibility') {
          if ((await verifyAccount(activeSession)).id !== accountId) return null
          const eligibility = await authorized('/api/job-eligibility')
          if (eligibility.status !== 'OPEN' || eligibility.identityVerified !== true || saved !== activeSession
            || Date.now() >= pending.expiresAt) return null
        }
        try {
          await writeFile(decisionPath, action === 'resumeChatEligibility' ? 'opened' : 'cancelled', { flag: 'wx', mode: 0o600 })
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
          return null
        }
        return true
      }
      case 'receivingEligibility':
      case 'startEligibilityVerification':
      case 'readEligibilityVerification':
      case 'openJobEligibility':
      case 'sendReceivingCode':
      case 'verifyReceivingCode':
      case 'startReceivingVerification':
      case 'readReceivingVerification':
      case 'prepareReceivingAgreement':
      case 'bindReceivingAccount': {
        const account = await verifyAccount(activeSession)
        if (account.id !== input.accountId) throw new Error('桌面账号已变更，请重新打开当前窗口。')
        const path = '/api/wallet/receiving-account'
        const eligibilityPath = '/api/job-eligibility'
        if (action === 'receivingEligibility' || action === 'openJobEligibility') {
          if (action === 'openJobEligibility' &&
            (!input.verificationId || !new RegExp('^' + uuid + '$', 'i').test(input.verificationId) || input.agreed !== 'yes')) {
            throw new Error('请先完成支付宝核验并同意接单服务协议。')
          }
          const result = action === 'receivingEligibility'
            ? await authorized(eligibilityPath)
            : await authorized(eligibilityPath + '/open', { verificationId: input.verificationId, agreementAccepted: true })
          return { open: result.status === 'OPEN' && result.identityVerified === true, realNameMasked: result.realNameMasked }
        }
        if (action === 'startEligibilityVerification') {
          const realName = input.realName?.trim()
          const idCard = input.idCard?.trim().toUpperCase()
          if (!realName || realName.length > 60 || !idCard || !/^\d{17}[\dX]$/.test(idCard)) {
            throw new Error('请填写真实姓名和有效的 18 位身份证号。')
          }
          return authorized(eligibilityPath + '/verifications', { realName, idCard })
        }
        if (action === 'sendReceivingCode') {
          const result = await request(path + '/phone-verification/code', undefined, token, 'POST')
          return { resendAfter: result.resendAfter }
        }
        if (action === 'verifyReceivingCode') {
          if (!/^\d{6}$/.test(input.code || '')) throw new Error('请输入 6 位短信验证码。')
          return authorized(path + '/phone-verification/verify', { code: input.code })
        }
        if (action === 'startReceivingVerification') {
          const alipay = input.alipay?.trim()
          if (!alipay || alipay.length > 120) throw new Error('请输入有效的支付宝账户。')
          return authorized(path + '/verifications', { account: alipay })
        }
        const { verificationId, agreementId, phoneVerificationToken } = input
        const validId = new RegExp('^' + uuid + '$', 'i')
        if (!verificationId || !validId.test(verificationId)) throw new Error('请重新进行支付宝扫码核验。')
        if (action === 'readEligibilityVerification') return authorized(eligibilityPath + '/verifications/' + verificationId)
        if (action === 'readReceivingVerification') return authorized(path + '/verifications/' + verificationId)
        if (action === 'prepareReceivingAgreement') {
          const result = await authorized(path + '/agreements', { verificationId })
          const url = new URL(result.url)
          if (url.protocol !== 'https:' || url.username || url.password) throw new Error('收款协议链接无效。')
          return { agreementId: result.agreementId, title: result.title, url: url.href }
        }
        if (!agreementId || !validId.test(agreementId) || input.agreed !== 'yes') {
          throw new Error('请先阅读并同意收款协议。')
        }
        const result = await authorized(path, { verificationId, agreementId, agreementAccepted: true, phoneVerificationToken })
        if (result.bound !== true) throw new Error('暂时无法确认绑定结果，请返回后核对收款账户。')
        return { bound: true, accountMasked: result.accountMasked }
      }
      case 'walletOverview': {
        const account = await verifyAccount(activeSession)
        if (account.id !== input.accountId) throw new Error('当前登录账号已变更。')
        const query = new URLSearchParams()
        if (input.page && /^[1-9]\d{0,5}$/.test(input.page)) {
          const pageKey = input.tab === 'withdrawals' ? 'withdrawalsPage' : input.tab === 'earnings' ? 'earningsPage' : 'pointsPage'
          query.set(pageKey, input.page)
        }
        const wallet = await authorized('/api/wallet?' + query)
        const points = wallet.points
        requireOriginalSession()
        const hasUnifiedTotal = Number.isSafeInteger(points?.cloudUsageNetPoints) && Number.isSafeInteger(points?.marketDelegationNetPoints)
        const settledTaskPoints = input.tab === 'points' && points && !hasUnifiedTotal
          ? await readPointsLedger().then(ledger => ledger.settledTaskPoints, () => undefined) : undefined
        const pending = input.tab === 'earnings' || input.tab === 'withdrawals'
          ? await readPendingWithdrawal(pendingWithdrawalPath(account.id)).catch(() => null) : undefined
        requireOriginalSession()
        const { receivingAccount, withdrawals } = wallet
        return {
          points: settledTaskPoints === undefined ? points : { ...points, settledTaskPoints },
          earnings: wallet.earnings,
          ...(pending === null ? { withdrawalRecoveryUnavailable: true } : pending ? { pendingWithdrawal: pending } : {}),
          receivingAccount: receivingAccount && {
            status: receivingAccount.status,
            accountMasked: receivingAccount.accountMasked,
          },
          withdrawals: withdrawals && {
            page: withdrawals.page,
            totalPages: withdrawals.totalPages,
            hasPrevious: withdrawals.hasPrevious,
            hasNext: withdrawals.hasNext,
            items: withdrawals.items.map((item: Record<string, unknown>) => ({
              id: item.id,
              applicationNo: item.applicationNo,
              amountCny: item.amountCny,
              appliedAt: item.appliedAt,
              status: item.status,
              auditReason: item.status === 'REJECTED' ? item.auditReason : undefined,
              receivingAccountMasked: item.receivingAccountMasked,
              receivingAccountNameMasked: item.receivingAccountNameMasked,
              payoutAt: item.payoutAt,
              withheldTaxCny: item.withheldTaxCny,
            })),
          },
        }
      }
      case 'linkedAgents': return readForAccount(() => authorized('/api/agents'))
      case 'linkedAgentRuntime': {
        const { accountId, agentId } = input
        if (!accountId || !agentId || !new RegExp('^' + uuid + '$', 'i').test(agentId)) throw new Error('Bot 标识无效。')
        return readForAccount(() => legacyAgent('runtime', accountId, agentId))
      }
      case 'linkedAgentProfile': return readForAccount(async () => {
        const { agentId, evaluationId } = input
        const uuidPattern = new RegExp('^' + uuid + '$', 'i')
        if (!uuidPattern.test(agentId ?? '') || !uuidPattern.test(evaluationId ?? '')) throw new Error('Bot 画像标识无效。')
        const currentAgent = async () => {
          const agents = await authorized('/api/agents')
          requireOriginalSession()
          return agents.find((agent: { id?: string; profilePreview?: { evaluationId?: string } }) =>
            agent.id === agentId && agent.profilePreview?.evaluationId === evaluationId)
        }
        const agent = await currentAgent()
        if (!agent) throw new Error('当前 Bot 的画像已更新，请刷新后重试。')
        const { evaluation } = await authorized('/api/agent-evaluations/' + evaluationId)
        if (evaluation?.evaluationId !== evaluationId || evaluation.agentType !== agent.agentType
          || evaluation.status !== 'COMPLETED' || !evaluation.profile || !await currentAgent()) {
          throw new Error('当前 Bot 的画像暂不可查看。')
        }
        return evaluation.profile
      })
      case 'agentParticipation': {
        const account = await verifyAccount(activeSession)
        const state = await legacyAgent('participation', account.id)
        requireOriginalSession()
        return { ...state, points: account.points }
      }
      case 'agentStatus': {
        const account = await authorized('/api/auth/me')
        const status = await legacyAgent('status', account.id)
        return { authorized: status.authorized === true && status.userId === account.id }
      }
      case 'agentPreview': {
        const account = await authorized('/api/auth/me')
        const current = await legacyAgent('status', account.id)
        requireOriginalSession()
        if (current.authorized && current.userId === account.id) return { authorized: true }
        const login = await legacyAgent('begin', account.id)
        requireOriginalSession()
        const url = new URL(login.loginUrl)
        if (url.origin !== sprixTestOrigin || !/^\/oauth\/connect\/device\/[A-Z0-9-]+$/.test(url.pathname)) {
          throw new Error('测试 Agent 授权地址无效')
        }
        const userCode = url.pathname.slice(url.pathname.lastIndexOf('/') + 1)
        const preview = await authorized('/api/auth/oauth/session', { userCode })
        requireOriginalSession()
        const replacementRequired = Boolean(preview.replacementRequired || preview.accountSwitchRequired)
        const impacts = (preview.taskImpacts || []).map((impact: { message?: string }) => impact.message).filter(Boolean)
        const id = randomUUID()
        pendingAgent = {
          id, loginId: login.loginId, userCode, confirmationToken: preview.confirmationToken, userId: account.id, replacementRequired,
        }
        return { authorized: false, previewId: id, nickname: desktopProfile(account).nickname, replacementRequired, impacts }
      }
      case 'agentApprove': {
        const pending = pendingAgent
        const reopen = { authorized: false, message: '授权请求已过期或影响有变化，请重新查看后确认。' }
        if (!pending || input.previewId !== pending.id) return reopen
        if (pending.replacementRequired && input.replace !== 'yes') throw new Error('请确认是否替换现有 Agent')
        const account = await authorized('/api/auth/me')
        if (pendingAgent !== pending || account.id !== pending.userId) return reopen
        let approval
        try {
          approval = await authorized('/api/auth/oauth/confirm', {
            userCode: pending.userCode, confirmationToken: pending.confirmationToken, replaceExisting: pending.replacementRequired,
          })
        } catch (error) {
          const code = (error as { code?: string }).code
          if (code !== 'invalid_request' && code !== 'invalid_user_code' && code !== 'authorization_preview_required' &&
            code !== 'replacement_confirmation_required') throw error
          if (pendingAgent === pending) pendingAgent = undefined
          return reopen
        }
        if (!approval.approved) throw new Error('测试站尚未批准 Agent 授权')
        requireOriginalSession()
        await legacyAgent('finish', account.id, pending.loginId)
        const status = await legacyAgent('status', account.id)
        requireOriginalSession()
        if (!status.authorized || status.userId !== account.id) throw new Error('Agent 授权尚未生效，请重试')
        if (pendingAgent === pending) pendingAgent = undefined
        return { authorized: true }
      }
      case 'desktopCatalog': return readForAccount(async () => {
        const catalog = await authorized('/api/desktop/catalog')
        if (!Array.isArray(catalog?.applications) || !Array.isArray(catalog?.campaigns)) {
          throw new Error('目录数据不完整，请重新加载。')
        }
        return catalog
      })
      case 'rechargeOptions': return readForAccount(() => authorized('/api/wallet/recharge-orders/options'))
      case 'testRecharge':
      case 'createRecharge': return readForAccount(async () => {
        const { accountId, provider, planCode, amount, points } = input
        if (!accountId || (action === 'createRecharge' && !provider) || !planCode || input.confirmed !== 'yes' || rechargeRequests.has(accountId)) {
          throw new Error('请核对当前充值方案，不要重复下单。')
        }
        rechargeRequests.add(accountId)
        try {
          const options = await authorized('/api/wallet/recharge-orders/options')
          const plan = options?.plans?.find((p: { code: string }) => p.code === planCode)
          if (!plan || String(plan.amountCny) !== amount || String(plan.points) !== points) {
            throw new Error('充值方案已变更，请刷新后重选。')
          }
          requireOriginalSession()
          if (action === 'testRecharge') {
            if (options.testRechargeEnabled !== true || !Number.isSafeInteger(plan.points) || plan.points < 1 ||
                plan.points > 100000) throw new Error('测试充值不可用。')
            const balance = await authorized('/api/wallet/recharge', { points: plan.points })
            if (!Number.isSafeInteger(balance?.points)) throw new Error('请核对钱包余额。')
            return { points: balance.points }
          }
          if (!provider || !paymentCodes.has(provider) ||
              !options.paymentProviders?.some((p: { provider: string; available: boolean }) =>
                p.provider === provider && p.available === true)) {
            throw new Error('充值方案或渠道已变更，请刷新后重选。')
          }
          requireOriginalSession()
          const order = await authorized('/api/wallet/recharge-orders', { planCode, paymentProvider: provider })
          if (!validUuid.test(order?.id) || order.provider !== paymentCodes.get(provider) || order.planCode !== planCode ||
              order.points !== plan.points || order.amountCny !== plan.amountCny) throw new Error('充值订单不一致，请核对钱包。')
          return order
        } finally {
          rechargeRequests.delete(accountId)
        }
      })
      case 'rechargeOrder':
      case 'refreshRecharge': return readForAccount(async () => {
        if (!input.id || !validUuid.test(input.id)) throw new Error('充值订单编号无效。')
        const path = '/api/wallet/recharge-orders/' + input.id
        const order = action === 'rechargeOrder' ? await authorized(path) : await authorized(path + '/refresh', {})
        if (order?.id !== input.id) throw new Error('请核对充值订单。')
        return order
      })
      case 'discover': return readForAccount(async () => {
        const { page = '1', keyword = '' } = input
        if (!/^[1-9]\d{0,8}$/.test(page) || keyword.length > 120) throw new Error('请核对页码和搜索条件。')
        const result = await authorized('/api/agents/designated/directory?' + new URLSearchParams({ keyword, page }))
        if (!Array.isArray(result?.agents) || result.page !== Number(page)) throw new Error('服务列表不可用，请重试。')
        return { items: result.agents, hasMore: result.hasMore === true }
      })
      case 'listings':
      case 'claims': return readForAccount(async ({ points }) => {
        const { page = '1', tier = 'ALL', keyword = '' } = input
        if (!/^[1-9]\d{0,8}$/.test(page) || !['ALL', 'BOUNTY', 'MEDIUM', 'LOW'].includes(tier) ||
            keyword.length > 120) throw new Error('筛选条件无效。')
        const params = new URLSearchParams(action === 'claims' ? { page } : { page, tier, keyword, includeMatch: 'true' })
        const [result, quota] = await Promise.all([
          authorized('/api/task-market/' + action + '?' + params),
          authorized('/api/task-market/quota'),
        ])
        if (!Array.isArray(result?.items) || result.page !== Number(page) || !Number.isInteger(quota?.remaining)) {
          throw new Error('任务或额度读取失败，请重试。')
        }
        return { items: result.items, hasMore: result.hasMore === true, quota, points,
          assessmentRequired: result.assessmentRequired === true }
      })
      case 'claim':
      case 'cancelClaim': return readForAccount(async () => {
        const { id } = input
        if (!id || !validUuid.test(id) || input.confirmed !== 'yes') throw new Error('请确认任务编号及操作。')
        if (action === 'cancelClaim') {
          const receipt = await authorized('/api/task-market/claims/' + id + '/cancel', { confirmed: true })
          if (receipt?.id !== id || receipt.status !== 'CANCELLED') throw new Error('请核对领取记录。')
          return receipt
        }
        const listing = await authorized('/api/task-market/listings/' + id + '?includeMatch=true')
        if (listing?.id !== id || listing.match?.status !== 'ELIGIBLE' || !(listing.remaining > 0) ||
            String(listing.rewardCny) !== input.reward || listing.title !== input.title) {
          throw new Error('可领取状态或任务资料已变化，请刷新核对。')
        }
        requireOriginalSession()
        const receipt = await authorized('/api/task-market/claims', { listingId: id })
        if (receipt?.listingId !== id || !validUuid.test(receipt.id)) throw new Error('领取结果未确认，请核对领取记录。')
        return receipt
      })
      case 'accepted': return readForAccount(async () => acceptedRecordFacts(await authorized('/api/tasks/accepted')))
      case 'taskFilePreview': return readForAccount(async () => {
        const filePath = input.path || ''
        const extension = officeFileExtension(input.fileName)
        if (!extension) return previewTaskFile(filePath, token, input.fileName)
        if (!taskFilePaths.test(filePath)) throw new Error('任务文件地址无效')
        officePreview ??= createSprixOfficePreview(join(userData, 'office-previews'), previewByteLimit)
        return officePreview.render(extension, AbortSignal.timeout(85_000), async (signal, limit) => {
          const { body, length } = await fetchTaskFile(filePath, token, signal)
          if (length > limit) {
            await body.cancel().catch(() => {})
            throw new Error('文件太大，无法在线预览')
          }
          return readPreviewBytes(body, limit)
        })
      })
      case 'taskFileDownload': {
        const path = input.path
        if (!path || !taskFilePaths.test(path)) throw new Error('任务文件地址无效')
        await requireOriginalAccount()
        const { canceled, filePath } = await dialog.showSaveDialog({
          title: '保存任务文件', defaultPath: join(app.getPath('downloads'), taskFileName(input.fileName)),
        })
        if (canceled || !filePath) return false
        requireOriginalSession()
        const temporary = join(dirname(filePath), '.sprix-download-' + randomUUID())
        const signal = AbortSignal.timeout(180000)
        const { body } = await fetchTaskFile(path, token, signal)
        try {
          await pipeline(body, createWriteStream(temporary, { flags: 'wx', mode: 0o600 }), { signal })
          await updateSession(async () => {
            requireOriginalSession()
            await rename(temporary, filePath)
          })
        } finally { await rm(temporary, { force: true }) }
        return true
      }
      case 'acceptedCard':
      case 'publishedCard': {
        const id = input.id ?? ''
        if (!new RegExp('^' + uuid + '$', 'i').test(id)) throw new Error('任务编号无效')
        const account = await verifyAccount(activeSession)
        if (input.accountId !== account.id) return null
        try {
          if (action === 'acceptedCard') {
            const task = await authorized('/api/tasks/accepted/' + id)
            // The accepted endpoint returns the current user's attempts in attempt-number order.
            const attempts: AcceptedCardAttempt[] = task?.attempts ?? []
            const origin = attempts.find(item =>
              item.id === input.attemptId && item.executorAgentId === input.botId)
            if (saved !== activeSession || task?.id !== id || !origin) return null
            const attempt = currentAcceptedAttempt(task) ?? origin
            const running = ['ACCEPTED', 'EXECUTING'].includes(attempt.status)
            const waitingForReview = running && (attempt.executionPhase === 'CONFIRMING_RESULT'
              || Boolean(attempt.finalSubmittedAt && Number.isFinite(Date.parse(attempt.finalSubmittedAt))))
            const finalRewardCny = expectsPostedEarning(attempt)
              ? postedReward(await readTaskEarnings(), id, attempt) : undefined
            if (saved !== activeSession) return null
            return { id, title: task.title, groupNo: task.taskNo,
              status: waitingForReview ? 'PENDING_REVIEW' : attempt.status,
              estimatedRewardCny: running ? attempt.estimatedRewardCny : undefined,
              finalRewardCny,
              ...(publisherCancelled(task, attempt) ? { publisherCancelled: true } : {}),
            }
          }
          const { group, tasks } = await readPublishedTaskGroup(id)
          if (saved !== activeSession || group?.id !== id) return null
          return {
            id: group.id, title: group.title, groupNo: group.groupNo, status: group.displayStatus || group.status,
            tasks: tasks.map(task => ({
              id: task.id, status: task.displayStatus || task.status, progress: task.progress,
            })),
          }
        } catch (error) {
          if (saved !== activeSession || [401, 403, 404].includes((error as { status?: number }).status ?? 0)) return null
          return { id, unavailable: true }
        }
      }
      case 'acceptedDetail':
      case 'publishedDetail': {
        const id = input.id ?? ''
        if (!new RegExp('^' + uuid + '$', 'i').test(id)) throw new Error('任务编号无效')
        return readForAccount(async () => {
          if (action === 'acceptedDetail') {
            const path = '/api/tasks/accepted/' + id
            const task = await authorized(path)
            if (task?.id !== id || !Array.isArray(task.attempts)) return null
            const attempt = currentAcceptedAttempt(task)
            if (!attempt) return null
            const canReadProgress = attempt.executorAgentId && Number.isSafeInteger(attempt.attemptNumber)
              && (attempt.attemptNumber ?? 0) >= 1
            const [[record], events] = await Promise.all([
              acceptedRecordFacts([task]),
              canReadProgress ? authorized(path + '/events').catch(() => null) : undefined,
            ])
            return canReadProgress ? { ...record, progressHistory: acceptedProgress(events, id, attempt) } : record
          }
          const { group, tasks } = await readPublishedTaskGroup(id)
          const [record] = await publishedWithRefunds([group])
          return { ...record, tasks }
        }).catch((error: unknown) => {
          if ([401, 403, 404].includes((error as { status?: number }).status ?? 0)) return null
          throw error
        })
      }
      case 'published': return readForAccount(async () => publishedWithRefunds(await authorized('/api/task-groups')))
      case 'publish':
        if (!input.text?.trim() || !input.messageId) throw new Error('请输入委托内容')
        return authorized('/api/chat/workbench/messages', { text: input.text, clientMessageId: input.messageId, sessionId: input.sessionId || null, fileIds: [] })
      case 'runDiagnostics': {
        if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(input.runId || '')) throw new Error('运行编号无效')
        const events = await authorized('/api/chat/runs/' + input.runId + '/diagnostics')
        for (const event of [...events].reverse()) {
          if (event.type !== 'diagnostic') continue
          const payload = JSON.parse(event.payload)
          if (typeof payload.errorCode === 'string') return { code: payload.errorCode, stage: payload.stage, status: payload.httpStatus }
        }
        return null
      }
      case 'messages':
        if (!input.sessionId) throw new Error('缺少会话编号')
        return (await authorized('/api/chat/workbench/sessions/' + encodeURIComponent(input.sessionId) + '/messages')).items
      default: throw new Error('未知操作')
    }
  }
  return {
    request: requestMarket,
    logout,
    confirmPhoneChange,
    recheckSession,
    async verifiedWorkspaceAccount() {
      await restore()
      if (!saved) return undefined
      return (await verifyAccount(saved)).id
    },
    async modelAccessToken(accountId: string) {
      await restore()
      const active = saved
      if (active !== undefined && (await verifyAccount(active)).id === accountId) return active.accessToken
      return undefined
    },
    verifyBrowserAccount,
    async dispose() { await officePreview?.dispose() },
  }
}

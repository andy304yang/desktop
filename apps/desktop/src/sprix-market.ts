import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { app, dialog, safeStorage } from 'electron'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { legacyAgent, sprixTestOrigin } from './sprix-legacy-agent.ts'

type Session = { accessToken: string; refreshToken: string; accessExpiresAt: string }

const uuid = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}'
const taskFilePaths = new RegExp(`^/api/(?:(?:task-groups|tasks)/${uuid}/(?:attachments|artifacts)|tasks/accepted/${uuid}/artifacts)/${uuid}$`, 'i')
const previewTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'text/plain', 'text/markdown'])
const previewByteLimit = 8 * 1024 * 1024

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
  const mediaType = (response.headers.get('content-type') || '').split(';')[0]!.trim().toLowerCase()
  return { body: response.body, mediaType, length: Number(response.headers.get('content-length')) }
}

async function previewTaskFile(path: string, token: string) {
  const { body, mediaType, length } = await fetchTaskFile(path, token, AbortSignal.timeout(30000))
  if (!previewTypes.has(mediaType) || length > previewByteLimit) {
    await body.cancel().catch(() => {})
    throw new Error(previewTypes.has(mediaType) ? '文件太大，无法在线预览' : '此文件格式请下载后打开')
  }
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > previewByteLimit) {
        await reader.cancel().catch(() => {})
        throw new Error('文件太大，无法在线预览')
      }
      chunks.push(value)
    }
  } finally { reader.releaseLock() }
  return { dataBase64: Buffer.concat(chunks, size).toString('base64'), mediaType }
}

function sessionFrom(data: unknown): Session {
  const value = data as Partial<Session> | undefined
  if (!value?.accessToken || !value.refreshToken || !Number.isFinite(Date.parse(value.accessExpiresAt || ''))) {
    throw new Error('测试服务未返回有效的登录会话')
  }
  return { accessToken: value.accessToken, refreshToken: value.refreshToken, accessExpiresAt: value.accessExpiresAt! }
}

export function createMarketClient() {
  const userData = app.getPath('userData')
  const path = join(userData, 'sprix-test-session.bin')
  const chatAccountPath = join(userData, 'sprix-test-chat-account')
  async function bindChatAccount(session: Session | undefined) {
    if (!session) {
      await rm(chatAccountPath, { force: true })
      return
    }
    const account = await request('/api/auth/me', undefined, session.accessToken)
    if (typeof account?.id !== 'string' || !/^\d{10}$/.test(account.id)) throw new Error('测试账号身份无效')
    const temporary = chatAccountPath + '.' + randomUUID()
    try {
      await writeFile(temporary, account.id, { flag: 'wx', mode: 0o600 })
      await rename(temporary, chatAccountPath)
    } finally { await rm(temporary, { force: true }) }
  }
  let saved: Session | undefined
  let loading: Promise<void> | undefined
  let refreshing: Promise<void> | undefined
  let pendingAgent: { id: string; loginId: string; userCode: string; confirmationToken: string; userId: string; replacementRequired: boolean } | undefined
  let pendingQuote: { id: string; userId: string } | undefined

  async function store(data: unknown) {
    const session = sessionFrom(data)
    if (!safeStorage.isEncryptionAvailable() || (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) {
      saved = session
      return
    }
    const temporary = path + '.new'
    await writeFile(temporary, safeStorage.encryptString(JSON.stringify(session)), { mode: 0o600 })
    await rename(temporary, path)
    saved = session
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
    await (loading ??= load())
    if (refreshing) return refreshing
    if (!saved || Date.parse(saved.accessExpiresAt) > Date.now() + 30000) return
    const { refreshToken } = saved
    refreshing = (async () => {
      try {
        // SMS login creates a web session. Agent refresh metadata is only valid for installation-scoped sessions.
        await store(await request('/api/auth/refresh', { refreshToken }))
      } catch (error) {
        if ((error as { status?: number }).status !== 401) throw error
        saved = undefined
        await bindChatAccount(undefined)
        await rm(path, { force: true })
      } finally { refreshing = undefined }
    })()
    return refreshing
  }

  async function request(path: string, body?: object, token = '') {
    const response = await fetch(new URL(path, sprixTestOrigin), {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { 'Content-Type': 'application/json', ...(token && { 'X-Auth-Token': token }) },
      body: body ? JSON.stringify(body) : null,
    })
    const data = await response.json().catch(() => null)
    if (!response.ok) {
      const detail = [data?.detail, data?.message, data?.error_description].find(value => typeof value === 'string' && value.trim())
      throw Object.assign(new Error(detail || '测试服务返回 ' + response.status), { status: response.status, code: data?.code ?? data?.error })
    }
    return data
  }
  return async (action: string, input: Record<string,string> = {}) => {
    if (action === 'session') {
      await restore()
      try { await bindChatAccount(saved) }
      catch (error) {
        await bindChatAccount(undefined)
        if ((error as { status?: number }).status === 401) saved = undefined
        else throw error
      }
      return Boolean(saved)
    }
    if (action === 'sms' || action === 'login') {
      if (!/^1\d{10}$/.test(input.phone || '')) throw new Error('请输入有效手机号')
      if (action === 'sms') {
        const result = await request('/api/auth/sms/send', { phone: input.phone })
        return { resendAfter: result?.resendAfter ?? 60 }
      }
      if (!/^\d{6}$/.test(input.code || '') || input.agreed !== 'yes') throw new Error('请核对验证码与协议')
      const auth = await request('/api/auth/otp/login', { phone: input.phone, code: input.code, acceptedAgreements: true })
      if (!auth?.activated || !auth.accessToken) throw new Error('请使用已激活的测试账号')
      await store(auth)
      await bindChatAccount(saved)
      return true
    }
    await restore()
    if (action === 'accountProfile') {
      if (!saved) return null
      try {
        const profile = await request('/api/auth/me', undefined, saved.accessToken)
        const phone = typeof profile?.phone === 'string' ? profile.phone.slice(-11) : ''
        return {
          nickname: profile?.nickname?.trim() || 'Sprix 账户',
          maskedPhone: /^\d{11}$/.test(phone) ? phone.slice(0, 3) + '****' + phone.slice(-4) : '',
          points: profile?.points,
        }
      } catch (error) {
        if ((error as { status?: number }).status === 401) return null
        throw error
      }
    }
    if (!saved) throw new Error('请登录测试账号')
    const token = saved.accessToken
    const authorized = (path: string, body?: object) => request(path, body, token)
    switch (action) {
      case 'walletOverview': {
        const query = new URLSearchParams()
        if (/^[1-9]\d{0,5}$/.test(input.page || '')) {
          query.set(input.tab === 'earnings' ? 'earningsPage' : 'pointsPage', input.page!)
        }
        const wallet = await authorized('/api/wallet?' + query)
        return { points: wallet.points, earnings: wallet.earnings }
      }
      case 'linkedAgents': return authorized('/api/agents')
      case 'agentParticipation': {
        const account = await authorized('/api/auth/me')
        return legacyAgent('participation', account.id)
      }
      case 'agentStatus': {
        const account = await authorized('/api/auth/me')
        const status = await legacyAgent('status')
        return { authorized: status.authorized === true && status.userId === account.id }
      }
      case 'agentPreview': {
        const account = await authorized('/api/auth/me')
        const current = await legacyAgent('status')
        if (current.authorized) {
          if (current.userId !== account.id) throw new Error('现有 MCP 授权属于另一个测试账号')
          return { authorized: true }
        }
        const login = await legacyAgent('begin')
        const url = new URL(login.loginUrl)
        if (url.origin !== sprixTestOrigin || !/^\/oauth\/connect\/device\/[A-Z0-9-]+$/.test(url.pathname)) {
          throw new Error('测试 Agent 授权地址无效')
        }
        const userCode = url.pathname.split('/').at(-1)!
        const preview = await authorized('/api/auth/oauth/session', { userCode })
        const replacementRequired = Boolean(preview.replacementRequired || preview.accountSwitchRequired)
        const impacts = (preview.taskImpacts || []).map((impact: { message?: string }) => impact.message).filter(Boolean)
        const id = randomUUID()
        pendingAgent = { id, loginId: login.loginId, userCode, confirmationToken: preview.confirmationToken, userId: account.id, replacementRequired }
        return { authorized: false, previewId: id, nickname: account.nickname, replacementRequired, impacts }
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
        await legacyAgent('finish', pending.loginId)
        const status = await legacyAgent('status')
        if (!status.authorized || status.userId !== account.id) throw new Error('Agent 授权尚未生效，请重试')
        if (pendingAgent === pending) pendingAgent = undefined
        return { authorized: true }
      }
      case 'agentQuote': {
        const title = input.title?.trim()
        const description = input.text?.trim()
        if (!title || !description || title.length > 120 || description.length > 8000) throw new Error('请填写任务标题和说明')
        const account = await authorized('/api/auth/me')
        const quote = await legacyAgent('prepare', account.id, title, description)
        const id = quote.confirmationId || quote.id
        pendingQuote = id ? { id, userId: account.id } : undefined
        return quote
      }
      case 'agentPublish': {
        const account = await authorized('/api/auth/me')
        if (!pendingQuote || pendingQuote.userId !== account.id || pendingQuote.id !== input.id) throw new Error('请先为当前账号创建报价')
        return legacyAgent('confirm', account.id, pendingQuote.id)
      }
      case 'listings': {
        const page = await authorized('/api/task-market/listings?page=1')
        return { items: page.items, assessmentRequired: page.assessmentRequired === true }
      }
      case 'accepted': return authorized('/api/tasks/accepted')
      case 'taskFilePreview': return previewTaskFile(input.path || '', token)
      case 'taskFileDownload': {
        if (!taskFilePaths.test(input.path || '')) throw new Error('任务文件地址无效')
        const { canceled, filePath } = await dialog.showSaveDialog({
          title: '保存任务文件', defaultPath: join(app.getPath('downloads'), taskFileName(input.fileName)),
        })
        if (canceled || !filePath) return false
        const temporary = join(dirname(filePath), '.sprix-download-' + randomUUID())
        const signal = AbortSignal.timeout(180000)
        const { body } = await fetchTaskFile(input.path!, token, signal)
        try {
          await pipeline(body, createWriteStream(temporary, { flags: 'wx', mode: 0o600 }), { signal })
          await rename(temporary, filePath)
        } finally { await rm(temporary, { force: true }) }
        return true
      }
      case 'acceptedDetail':
      case 'publishedDetail': {
        if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(input.id || '')) throw new Error('任务编号无效')
        if (action === 'acceptedDetail') return authorized('/api/tasks/accepted/' + input.id)
        const [group, tasks] = await Promise.all([
          authorized('/api/task-groups/' + input.id),
          authorized('/api/tasks'),
        ])
        return { ...group, tasks: tasks.filter((task: { taskGroupId: string }) => task.taskGroupId === input.id) }
      }
      case 'published': return authorized('/api/task-groups')
      case 'claim':
        if (!input.id) throw new Error('缺少任务编号')
        return authorized('/api/task-market/claims', { listingId: input.id })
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
}

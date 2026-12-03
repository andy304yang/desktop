// The local Codex CLI owns its ChatGPT subscription login.
import { execFile, spawn } from 'node:child_process'
import { createHash, randomInt, randomUUID } from 'node:crypto'
import { access, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { LlmAdapter } from '@deepseek-ai/dsh-llm'

const defaultModel = 'gpt-6.2-sol'
// Default context windows reported by the local Codex model catalog.
const contextWindows = { [defaultModel]: 500_000, 'gpt-5.6-luna': 272_000 }
const models = Object.keys(contextWindows)
const imageExtensions = new Map([['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/webp', 'webp'], ['image/gif', 'gif']])
export const inject = ['llm']

async function executable() {
  for (const path of [
    '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
    join(homedir(), '.npm-global/bin/codex'),
    '/opt/homebrew/bin/codex',
    '/usr/local/bin/codex',
  ]) {
    try { await access(path, constants.X_OK); return path } catch { /* Try the next CLI installation. */ }
  }
  return 'codex'
}

const legacyDirectory = process.env.SPRIX_LEGACY_CLIENT_DIR || join(homedir(), 'Documents/ChatGPT/agent-new/sprix_ai_server-local-mcp/client')
const assessmentDirectory = process.env.SPRIX_ASSESSMENT_CLIENT_DIR || join(homedir(), '.sprix-ai/codex-marketplace/plugins/sprix/scripts')
const assessmentTools = new Set([
  'sprix_start_agent_evaluation', 'sprix_submit_agent_profile',
  'sprix_get_agent_evaluation', 'sprix_fail_agent_evaluation',
])

function parseMcpResult(response) {
  const blocks = response?.result?.content
  if (response?.error || !Array.isArray(blocks)) throw new Error('Sprix MCP 未返回可用结果')
  const content = blocks.find(block => block.type === 'text')?.text
  if (response.result.isError) {
    let code
    let message = content || 'Sprix MCP 拒绝了请求'
    try {
      const failure = response.result.structuredContent ?? JSON.parse(message)
      if (typeof failure?.message === 'string') message = failure.message
      if (typeof failure?.code === 'string') code = failure.code
    } catch { /* Keep the textual server error. */ }
    throw Object.assign(new Error(message), { code })
  }
  return response.result.structuredContent ?? JSON.parse(content || 'null')
}

async function callSprixMcp(name, args, signal) {
  const directory = assessmentTools.has(name) ? assessmentDirectory : legacyDirectory
  const connection = openMcpConnection(directory)
  try { return await connection.tool(name, args, signal) }
  finally { connection.close() }
}

function openMcpConnection(directory = legacyDirectory) {
  const child = spawn(process.env.SPRIX_LEGACY_PYTHON || '/opt/homebrew/bin/python3', [join(directory, 'mcp_server.py')], {
    cwd: directory,
    stdio: ['pipe', 'pipe', 'ignore'],
    env: { ...process.env, SPRIX_BASE_URL: 'https://a2a-test.shandian.work', SPRIX_AGENT_TYPE: 'CODEX',
      SPRIX_STATE_DB: join(homedir(), '.sprix-test/codex-state.db') },
  })
  let sequence = 0
  let closed = false
  const pending = new Map()
  const send = message => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
  function finish() {
    closed = true
    for (const request of pending.values()) request.fail(new Error('Sprix 接单会话已断开'))
    pending.clear()
  }
  child.on('error', finish)
  child.on('exit', finish)
  child.stdin.on('error', finish)
  createInterface({ input: child.stdout }).on('line', line => {
    try {
      const message = JSON.parse(line)
      if (message.method === 'ping' && message.id !== undefined) {
        send({ id: message.id, result: {} })
      } else {
        pending.get(message.id)?.complete(message)
      }
    } catch { /* Ignore non-protocol output. Requests keep their own deadlines. */ }
  })

  function request(method, params, signal, deadlineMs) {
    signal?.throwIfAborted()
    if (closed) return Promise.reject(new Error('Sprix 接单会话已关闭'))
    const id = ++sequence
    return new Promise((resolve, reject) => {
      function cleanup() {
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        pending.delete(id)
      }
      function fail(error) { cleanup(); reject(error) }
      function abort() {
        if (!closed) send({ method: 'notifications/cancelled', params: { requestId: id } })
        fail(signal?.reason || new Error('已取消'))
      }
      const timer = setTimeout(() => {
        if (!closed) send({ method: 'notifications/cancelled', params: { requestId: id } })
        fail(new Error('Sprix 接单工具响应超时'))
      }, deadlineMs)
      signal?.addEventListener('abort', abort, { once: true })
      pending.set(id, {
        fail,
        complete(message) { cleanup(); resolve(message) },
      })
      send({ id, method, params })
    })
  }

  const ready = request('initialize', {
    protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'sprix-desktop', version: '1' },
  }, undefined, 10000).then(message => {
    if (!message.result) throw new Error('Sprix 接单会话初始化失败')
    send({ method: 'notifications/initialized' })
  })

  return {
    get closed() { return closed },
    async tool(name, args, signal, deadlineMs = 60000) {
      await ready
      return parseMcpResult(await request('tools/call', { name, arguments: args }, signal, deadlineMs))
    },
    close() {
      if (closed) return
      finish()
      child.stdin.end()
      const termination = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
      }, 3000)
      termination.unref()
    },
  }
}

const receiving = new Map()
const lostAgentAuthorization = new Set(['AUTH_REQUIRED', 'AUTH_SESSION_REPLACED', 'AUTH_REFRESH_CONTEXT_MISMATCH'])
const reconnectAgent = '请在「我的 Bot → 连接外部 Bot」确认当前测试账号的 Sprix MCP 授权。'

async function waitForTestOrder(account, sessionId, signal, onListening) {
  const existing = receiving.get(account)
  if (existing && !existing.connection.closed) {
    return existing.task ? '当前桌面接单会话已有任务待交付。' : '当前桌面接单会话正在等待匹配。'
  }
  const owned = { connection: openMcpConnection(), sessionId, task: undefined, stopped: false }
  receiving.set(account, owned)
  const { connection } = owned
  let enabled = false
  try {
    const state = await connection.tool('sprix_enable_accepting', {}, signal)
    if (state?.acceptanceSession) return '接单运行权属于另一会话。请先查看该会话的状态。'
    enabled = state?.acceptingEnabled === true && state?.status === 'ACTIVE'
    if (!enabled) return '测试后台未确认开启接单。当前状态：' + (state?.status || '待确认') + '。'
    onListening?.()
    let args = {}
    let result
    for (;;) {
      result = await connection.tool('sprix_wait_for_auto_task', args, signal, 225000)
      if (result?.decision !== 'AUTO_LISTENING_CONTINUE' || owned.stopped) break
      const runId = result.resumeArguments?.run_id
      if (result.nextTool !== 'sprix_wait_for_auto_task' || !runId || runId !== result.listenerRunId ||
        (args.run_id && args.run_id !== runId)) {
        throw new Error('测试后台未返回有效的接单续听标识')
      }
      args = { run_id: runId }
    }
    if (['AUTO_CLAIMED', 'RESUME_CLAIMED'].includes(result?.decision) && result.claimedTask?.id) {
      owned.task = result.claimedTask
      return '已领取测试任务 **' + (owned.task.taskNo || owned.task.id) + '**。\n\n' +
        (owned.task.title || '') + '\n\n可在「任务记录 → 接单记录」查看。' +
        '如交付格式为纯文本，确认内容后可在本对话发送「提交交付：内容」。'
    }
    if (owned.stopped) return '已停止等待新订单。'
    return '本轮没有收到领取回执。' + (result?.reason ? '后台原因：' + result.reason + '。' : '')
  } catch (error) {
    if (lostAgentAuthorization.has(error?.code)) enabled = false
    throw error
  } finally {
    if (!owned.task) {
      try { if (enabled && !owned.stopped && !connection.closed) await connection.tool('sprix_disable_accepting', {}, undefined, 10000) }
      finally {
        connection.close()
        if (receiving.get(account) === owned) receiving.delete(account)
      }
    }
  }
}

async function authorizedAccount(signal) {
  const userData = process.env.DSH_DESKTOP_USER_DATA_DIR
  if (!userData) throw new Error('当前桌面配置未启用市场业务')
  const id = await readFile(join(userData, 'sprix-test-chat-account'), 'utf8').catch(() => '')
  if (!id) throw new Error('请先登录桌面测试账号。')
  const account = await callSprixMcp('sprix_auth_status', {}, signal)
  if (!account?.authorized) throw Object.assign(new Error(reconnectAgent), { code: 'AUTH_REQUIRED' })
  if (String(account.user?.id) !== id) {
    throw new Error('当前 Sprix MCP 授权属于另一个账号。' + reconnectAgent)
  }
  return id
}

async function querySprixOrder(groupNo, signal) {
  await authorizedAccount(signal)
  const orders = await callSprixMcp('sprix_list_task_groups', {}, signal)
  if (!Array.isArray(orders)) throw new Error('Sprix MCP 未返回可用的订单记录')
  const result = orders.find(order => order.groupNo === groupNo)
  if (!result) return 'Sprix 测试环境当前账号的发布记录中未找到订单 ' + groupNo + '。'
  const status = { EXECUTING: '执行中', FULFILLING: '履约中', COMPLETED: '已完成', CANCELLED: '已取消' }
  return '已通过本机 Sprix MCP 查询测试订单 **' + groupNo + '**。\n\n' +
    '任务：' + (result.title || groupNo) + '\n\n状态：' +
    (status[result.displayStatus] || status[result.status] || result.displayStatus || result.status) +
    '\n\n已完成交付：' + (result.completedCount ?? 0) + ' / ' + (result.targetCount ?? '未知')
}

async function listRecentAssessments(signal) {
  const summary = await new Promise((resolve, reject) => {
    const python = [
      'import json',
      'from sprix_client import SprixClient',
      'page=SprixClient().agent_evaluations(0,5)',
      "print(json.dumps([{k:item.get(k) for k in ('evaluationId','status','startedAt')} for item in page.get('items',[])],ensure_ascii=False))",
    ].join('\n')
    execFile(process.env.SPRIX_LEGACY_PYTHON || '/opt/homebrew/bin/python3', ['-c', python], {
      cwd: assessmentDirectory, signal, timeout: 20000,
      env: { ...process.env, SPRIX_BASE_URL: 'https://a2a-test.shandian.work', SPRIX_AGENT_TYPE: 'CODEX',
        SPRIX_STATE_DB: join(homedir(), '.sprix-test/codex-state.db') },
    }, (error, stdout) => {
      if (error) { reject(new Error('测试后台测评列表暂时无法读取')); return }
      try { resolve(JSON.parse(stdout)) } catch (cause) { reject(cause) }
    })
  })
  return summary
}

async function beginTextAssessment(signal) {
  const account = await authorizedAccount(signal)
  const started = await callSprixMcp('sprix_start_agent_evaluation', {}, signal)
  const evaluation = started?.evaluation ?? started
  return { account, id: evaluation?.evaluationId, status: evaluation?.status }
}

async function collectAssessmentReport(id, signal) {
  const left = randomInt(17, 99)
  const right = randomInt(17, 99)
  let answer
  try {
    answer = await localText([{ role: 'user', text: '计算 ' + left + ' + ' + right + '。只输出半角整数，不要输出其他文字。' }], undefined, signal)
  } catch (error) {
    if (signal?.aborted) throw error
  }
  if (answer !== String(left + right)) {
    await callSprixMcp('sprix_fail_agent_evaluation', {
      evaluation_id: id, reason: '本机订阅模型未返回预期格式的正确答案。',
    }, signal)
    return undefined
  }
  return {
    evaluation_id: id,
    profile: {
      identity: 'Sprix 桌面测试版当前授权的本机文本 Agent。',
      uniqueCapabilities: [],
      uniqueData: [],
      specificPermissions: [],
      differentiationAnalysis: { score: null, summary: '本次仅验证基础文本指令响应，尚无证据支持差异化判断。' },
      orderProbability: '暂无法估算',
      monthlyRevenue: null,
      agentValue: '实际完成随机两位数加法，并按指令只返回半角整数。可处理经过确认的同类短文本指令。',
    },
    context: { sourceSummary: '本次桌面对话触发的一条本机模型探针，未采集用户历史或工作区数据。' },
  }
}

async function assessTextCapability(account, id, signal) {
  const filename = createHash('sha256').update(JSON.stringify([account, id])).digest('hex') + '.json'
  const path = join(process.env.DSH_DESKTOP_USER_DATA_DIR, 'sprix-pending-assessments', filename)
  let report
  try { report = JSON.parse(await readFile(path, 'utf8')) }
  catch (error) { if (error.code !== 'ENOENT') throw error }
  if (!report) {
    report = await collectAssessmentReport(id, signal)
    if (!report) return '本机文字探针未通过，这次没有提交能力通过证据。'
    await saveJson(path, report)
  }
  if (report.evaluation_id !== id) throw new Error('本机待提交测评与当前编号不一致')
  if (await authorizedAccount(signal) !== account) throw new Error('桌面账号已改变，请重新测评')
  const deadline = Date.now() + 100000
  for (;;) {
    try {
      const receipt = await callSprixMcp('sprix_submit_agent_profile', report, signal)
      const final = receipt?.evaluation ?? receipt
      if (final?.status === 'COMPLETED') {
        await rm(path, { force: true }).catch(() => {})
        return '当前 Agent 的基础文字能力测评已完成。测试后台回执 **' + id + '**。'
      }
      return '测评 ' + id + ' 已提交，后台状态：' + (final?.status || '待核验') + '。'
    } catch (error) {
      if (signal?.aborted || (error.code !== 'EVALUATION_FORECAST_PENDING' &&
        !String(error.message).includes('EVALUATION_FORECAST_PENDING'))) throw error
      if (Date.now() >= deadline) {
        return '测评 ' + id + ' 的后台匹配计算仍在等待中。请在本对话发送「继续能力测评 ' + id + '」。'
      }
      await delay(7500, undefined, { signal })
    }
  }
}

function draftPath(account, sessionId) {
  const key = createHash('sha256').update(JSON.stringify([account, sessionId])).digest('hex')
  return join(process.env.DSH_DESKTOP_USER_DATA_DIR, 'sprix-market-drafts', key + '.json')
}

async function loadDraft(path) {
  let payload
  try { payload = await readFile(path, 'utf8') }
  catch (error) {
    if (error.code === 'ENOENT') return undefined
    throw error
  }
  const draft = JSON.parse(payload)
  if (typeof draft?.id !== 'string') throw new Error('本机报价记录无法读取，请重新获取报价')
  return draft
}

async function saveJson(path, value) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temporary = path + '.' + randomUUID()
  try {
    await writeFile(temporary, JSON.stringify(value), { flag: 'wx', mode: 0o600 })
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true })
  }
}

async function marketReply(options, prompt, onListening) {
  const order = prompt.match(/^(?:查看|查询|查一下)(?:测试)?(?:订单|任务组)\s+(SPX-G-[A-Z0-9]+)/i)
  if (order) return querySprixOrder(order[1].toUpperCase(), options.signal)
  if (/^查看能力测评列表[。！!]?$/u.test(prompt)) {
    await authorizedAccount(options.signal)
    const runs = await listRecentAssessments(options.signal)
    if (!runs.length) return '测试后台没有返回测评记录。'
    return '测试后台最近的能力测评：\n\n' + runs.map(run =>
      '- ' + run.evaluationId + ' · ' + run.status + ' · ' +
      new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(new Date(run.startedAt))).join('\n')
  }
  const assessment = prompt.match(/^查询能力测评\s+([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})[。！!]?$/i)
  if (assessment) {
    await authorizedAccount(options.signal)
    const result = await callSprixMcp('sprix_get_agent_evaluation', { evaluation_id: assessment[1] }, options.signal)
    const evaluation = result?.evaluation ?? result
    const started = Date.parse(evaluation?.startedAt)
    const expiry = evaluation?.status === 'COLLECTING' && Number.isFinite(started)
      ? '\n\n采集截止：' + new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai',
        month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
      }).format(new Date(started + 30 * 60 * 1000)) + '（北京时间）'
      : ''
    return '测评 ' + assessment[1] + ' 的后台状态：' + (evaluation?.status || '未知') + '。' + expiry
  }

  if (/^(?:帮我)?(?:开启|关闭|查询)自动接单[。！!]?$/.test(prompt)) {
    try {
      const account = await authorizedAccount(options.signal)
      if (prompt.includes('关闭')) {
        const owned = receiving.get(account)
        const closed = owned && !owned.connection.closed
          ? await owned.connection.tool('sprix_disable_accepting', {}, options.signal)
          : await callSprixMcp('sprix_disable_accepting', {}, options.signal)
        if (closed?.acceptingEnabled === false) {
          if (owned) owned.stopped = true
          return '测试环境的自动接单已关闭。'
        }
        return '后台未确认关闭接单，请查看当前 Agent 的会话状态。'
      }
      if (prompt.includes('开启')) {
        if (!options.sessionId) return '请在桌面聊天里开启测试接单。'
        return await waitForTestOrder(account, options.sessionId, options.signal, onListening)
      }
      const state = await callSprixMcp('sprix_get_participation', {}, options.signal)
      return '测试账号的接单资格' + (state?.jobEligibilityStatus === 'OPEN' ? '已开通' : '尚未开通') +
        '，当前接单' + (state?.acceptingEnabled ? '已开启' : '已关闭') + '。'
    } catch (error) {
      if (lostAgentAuthorization.has(error?.code)) {
        return 'Sprix MCP 的 Agent 授权已失效，无法接单。' + reconnectAgent
      }
      return '接单操作未完成。' + (error instanceof Error ? error.message : '请查看后台状态。')
    }
  }
  const delivery = prompt.match(/^提交交付[：:]([\s\S]+)$/)
  if (delivery) {
    const account = await authorizedAccount(options.signal)
    const owned = receiving.get(account)
    if (!owned?.task || owned.connection.closed || owned.sessionId !== options.sessionId) {
      return '当前对话没有持有可提交交付的任务，请查看接单记录。'
    }
    if (owned.task.deliveryFormat !== 'TEXT') return '这笔任务要求非纯文本交付，请按任务要求操作。'
    const content = delivery[1].trim()
    if (!content) return '请填写实际的交付内容。'
    let result
    try {
      result = await owned.connection.tool('sprix_complete_task', { task_id: owned.task.id, result: content }, options.signal)
    } catch (error) {
      if (lostAgentAuthorization.has(error?.code)) {
        owned.connection.close()
        if (receiving.get(account) === owned) receiving.delete(account)
      }
      throw error
    }
    if (['COMPLETED', 'CANCELLED', 'PENDING_REVIEW'].includes(result?.status)) {
      try { await owned.connection.tool('sprix_disable_accepting', {}, undefined, 10000) }
      catch { /* The accepted delivery receipt remains authoritative. */ }
      finally {
        owned.connection.close()
        receiving.delete(account)
      }
    }
    return '测试后台交付回执：' + (result?.status || '待确认') +
      (result?.validationStatus ? '，验收状态 ' + result.validationStatus : '') + '。'
  }
  const description = prompt.match(/^(?:请)?委托其他\s*(?:Agent|Bot)\s*执行[：:]([\s\S]*)$/i)?.[1]?.trim()
  const key = options.sessionId
  if (!key) return undefined
  if (description !== undefined) {
    if (!description) return '请输入要委托的任务和期望交付。'
    const account = await authorizedAccount(options.signal)
    const path = draftPath(account, key)
    await rm(path, { force: true })
    if (description.length > 8000) return '委托说明需控制在 8000 字以内。'
    const quote = await callSprixMcp('sprix_prepare_task_confirmation', { description, delivery_format: 'TEXT' }, options.signal)
    const id = quote?.confirmationId || quote?.id
    if (!id || quote.needsClarification || quote.status !== 'PENDING' || !Number.isInteger(quote.quotedPoints)) {
      return '未生成可发布的报价。请补充任务范围和交付要求后再试。'
    }
    await saveJson(path, { id, expiresAt: quote.expiresAt })
    return '### 委托草稿\n\n' + description + '\n\n**测试报价 ' + quote.quotedPoints +
      ' 积分**。回复「确认发布」后才会发布。'
  }
  if (/^查看待确认报价[。！!]?$/.test(prompt)) {
    const account = await authorizedAccount(options.signal)
    const draft = await loadDraft(draftPath(account, key))
    if (!draft) return '当前对话没有待确认报价。'
    const quotes = await callSprixMcp('sprix_list_task_confirmations', {}, options.signal)
    if (!Array.isArray(quotes)) throw new Error('测试后台未返回报价列表')
    const quote = quotes.find(item => (item.confirmationId || item.id) === draft.id)
    if (!quote) return '测试后台没有找到这份报价。'
    if (quote.status !== 'PENDING') return '该报价当前状态：' + quote.status + '。'
    return '已从测试后台恢复待确认报价。\n\n' + (quote.title || '委托任务') +
      ' · **' + quote.quotedPoints + ' 积分**。回复「确认发布」后才会发布。'
  }
  if (prompt === '确认发布') {
    const account = await authorizedAccount(options.signal)
    const path = draftPath(account, key)
    const draft = await loadDraft(path)
    if (!draft) return '当前对话没有此账号的待发布报价。请先发送任务说明获取报价。'
    const expires = Date.parse(draft.expiresAt)
    if (Number.isFinite(expires) && expires <= Date.now()) {
      await rm(path, { force: true })
      return '这份待确认报价已过期，请重新获取报价。'
    }
    const result = await callSprixMcp('sprix_confirm_task_confirmation', { confirmation_id: draft.id, confirmed: true }, options.signal)
    if (result?.status !== 'CONFIRMED' || !result.taskGroupId) {
      return result?.finalResponse?.markdown || '后台尚未确认发布。请检查报价状态或积分。'
    }
    await rm(path, { force: true })
    const group = await callSprixMcp('sprix_get_task_group', { group_id: result.taskGroupId }, options.signal).catch(() => null)
    return '测试任务已发布。任务组 ' + (group?.groupNo || result.taskGroupId) + '。'
  }
  return undefined
}

async function localText(history, system, signal, model = defaultModel, images = [], attachments) {
  const cwd = await mkdtemp(join(tmpdir(), 'sprix-codex-'))
  try {
    const paths = []
    for (const [index, ref] of images.entries()) {
      if (!attachments) throw new Error('桌面附件服务暂不可用，请重试图片对话。')
      signal?.throwIfAborted()
      const image = await attachments.readImageRequest(ref, { width: ref.width, height: ref.height, maxBytes: ref.bytes }, signal)
      const extension = imageExtensions.get(image.mediaType)
      if (!extension) throw new Error('无法读取这张图片的格式。')
      const path = join(cwd, `image-${index + 1}.${extension}`)
      await writeFile(path, image.data, { mode: 0o600 })
      paths.push(path)
    }
    const bin = await executable()
    const args = ['exec', '--ignore-user-config', '--ephemeral', '--skip-git-repo-check', '--sandbox', 'read-only',
      '--disable', 'shell_tool', '--disable', 'unified_exec', '--disable', 'apps', '--disable', 'plugins',
      '--disable', 'multi_agent', '-c', 'web_search="disabled"', '-m', model,
      ...(paths.length ? [`--image=${paths.join(',')}`] : []), '-']
    return await new Promise((resolve, reject) => {
      const child = execFile(bin, args, { cwd, signal, timeout: 120000, maxBuffer: 4 * 1024 * 1024 },
        (error, stdout, stderr) => {
          if (error) {
            const reason = /429|Too Many Requests/i.test(stderr) ? '订阅请求受限，请稍后再试' : '请检查 Codex 登录状态、模型权限和网络连接'
            reject(new Error('本机 Codex 调用失败：' + reason))
          } else if (!stdout.trim()) reject(new Error('本机 Codex 返回了空回复'))
          else resolve(stdout.trim())
        })
      child.stdin.on('error', () => {}) // Process failures are reported by the completion callback.
      child.stdin.end(JSON.stringify({
        instruction: '按对话上下文回答最新的真实用户消息。附带的图片按对话中的序号对应。' +
          '普通文件只提供引用，请勿声称读过未提供内容的文件。' +
          '此模式没有市场工具。可以解释历史业务回执，不能把历史回执写成刚执行的结果，也不能编造报价、发布、接单或交付状态。',
        system,
        history,
      }))
    })
  } finally { await rm(cwd, { recursive: true, force: true }) }
}

export class SprixCodex extends LlmAdapter {
  constructor(resolveAttachments = () => undefined) {
    super()
    this.resolveAttachments = resolveAttachments
  }

  providerInfo(id) { return { id, name: '本机 Codex 订阅' } }
  async listModels(provider) {
    const inputModalities = this.resolveAttachments() ? ['text', 'image'] : ['text']
    return models.map(id => ({ provider, id, name: id, inputModalities, context: { contextWindow: contextWindows[id] } }))
  }
  async resolveModel(provider, model) {
    if (!models.includes(model)) throw new Error('此接入支持 ' + models.join('、'))
    return { ...await super.resolveModel(provider, model), context: { contextWindow: contextWindows[model] } }
  }
  async *stream(options) {
    if (!models.includes(options.model)) throw new Error('此接入支持 ' + models.join('、'))
    // Context reminders can appear after the composer message. Only a current human turn can mutate market state.
    const lastTurn = options.messages.findLast(message => message.role === 'assistant' || message.role === 'tool' ||
      (message.role === 'user' && message.source?.kind === 'user'))
    const prompt = lastTurn?.role === 'user'
      ? lastTurn.content.filter(block => block.type === 'text').map(block => block.text).join(' ').trim()
      : ''
    const resumeAssessment = prompt.trim().match(/^继续能力测评\s+([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})[。！!]?$/i)?.[1]
    if (!options.purpose && (resumeAssessment || /^(?:帮我)?(?:重新|开始)能力测评[。！!]?$/.test(prompt.trim()))) {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      let text = ''
      try {
        let evaluation
        if (resumeAssessment) {
          const account = await authorizedAccount(options.signal)
          const result = await callSprixMcp('sprix_get_agent_evaluation', { evaluation_id: resumeAssessment }, options.signal)
          const current = result?.evaluation ?? result
          evaluation = { account, id: current?.evaluationId, status: current?.status }
        } else {
          evaluation = await beginTextAssessment(options.signal)
        }
        if (evaluation.status === 'COLLECTING' && evaluation.id) {
          text = '当前 Agent 正在进行能力测评，请稍候。'
          yield { type: 'text-delta', index: 0, text }
          const conclusion = '\n\n' + await assessTextCapability(evaluation.account, evaluation.id, options.signal)
          yield { type: 'text-delta', index: 0, text: conclusion }
          text += conclusion
        } else {
          text = '测试后台未进入证据采集状态。当前状态：' + (evaluation.status || '未知') + '。'
          yield { type: 'text-delta', index: 0, text }
        }
      } catch (error) {
        if (options.signal?.aborted) throw error
        const conclusion = (text ? '\n\n' : '') + '能力测评未完成。' +
          (error instanceof Error ? error.message : '请查看后台状态。')
        yield { type: 'text-delta', index: 0, text: conclusion }
        text += conclusion
      }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }
    if (!options.purpose && /^(?:帮我)?开启自动接单[。！!]?$/.test(prompt.trim())) {
      let announce
      const ready = new Promise(resolve => { announce = resolve })
      const operation = marketReply(options, prompt.trim(), () => announce(true))
      const listening = await Promise.race([ready, operation.then(() => false)])
      yield { type: 'block-start', index: 0, blockType: 'text' }
      const progress = listening ? '测试后台已确认开启接单，正在等待匹配。\n\n' : ''
      if (progress) yield { type: 'text-delta', index: 0, text: progress }
      const result = await operation
      yield { type: 'text-delta', index: 0, text: result }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: progress + result } }
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }
    let reply
    if (!options.purpose) {
      try { reply = await marketReply(options, prompt.trim()) }
      catch (error) {
        if (options.signal?.aborted) throw error
        reply = lostAgentAuthorization.has(error?.code)
          ? 'Sprix MCP 的 Agent 授权已失效。' + reconnectAgent
          : '未能确认此次市场操作的结果。' + (error instanceof Error ? error.message : '请查看任务记录。')
      }
    }
    if (reply !== undefined) {
      const text = reply
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }
    const images = new Map()
    const history = options.messages.map(message => ({
      role: message.role,
      text: message.content.map(block => {
        if (block.type === 'text') return block.text
        if (block.type === 'image') {
          if (block.offloaded) return '[此图片已从当前上下文移出]'
          const ref = block.attachment
          if (!images.has(ref.attachmentId)) images.set(ref.attachmentId, { ref, number: images.size + 1 })
          return `[图片 ${images.get(ref.attachmentId).number}]`
        }
        if (block.type === 'file' || block.type === 'attachment') return '[本轮仅有文件引用，未提供文件内容]'
        return ''
      }).filter(Boolean).join('\n'),
    })).filter(message => message.text)
    const text = await localText(history, options.system, options.signal, options.model,
      [...images.values()].map(image => image.ref), this.resolveAttachments())
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}
export function apply(ctx) { ctx.llm.registerAdapter(['sprix-codex'], new SprixCodex(() => ctx.get('attachments'))) }

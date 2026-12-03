import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { mock, test } from 'node:test'

// Run from dsh-desktop-dev with:
// node --experimental-test-module-mocks --test packages/bundle/base/tests/sprix-codex.test.mjs
const fixture = String.raw`
const fs = require('node:fs');
const readline = require('node:readline');
const say = value => console.log(JSON.stringify({ jsonrpc: '2.0', ...value }));
const append = value => fs.appendFileSync(process.env.SPRIX_DESKTOP_FIXTURE_LOG, JSON.stringify({ pid: process.pid, ...value }) + '\n');
const reportPath = process.env.SPRIX_DESKTOP_FIXTURE_LOG + '.report';
const scenario = process.env.SPRIX_DESKTOP_FIXTURE_SCENARIO;
let receiving = false;
let claim = false;
let waitId;
let initialized = false;
let negotiated = false;
function result(id, value) {
  say({ id, result: { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value } });
}
readline.createInterface({ input: process.stdin }).on('line', line => {
  const message = JSON.parse(line);
  const { id, method } = message;
  append(message);
  if (method === 'initialize') {
    negotiated = true;
    say({ id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} } } });
  } else if (method === 'notifications/initialized') {
    initialized = negotiated;
  } else if (id === 'fixture-keepalive' && message.result && waitId) {
    result(waitId, { decision: 'AUTO_LISTENING_CONTINUE', nextTool: 'sprix_wait_for_auto_task',
      listenerRunId: 'fixture-run', resumeArguments: { run_id: 'fixture-run' } });
  } else if (method === 'tools/call') {
    if (!initialized) throw new Error('tool called before MCP initialization');
    const { name, arguments: args } = message.params;
    switch (name) {
      case 'sprix_auth_status':
        if (scenario === 'disconnected') return result(id, { authorized: false });
        return result(id, { authorized: true, user: { id: 'local-fixture-account' } });
      case 'sprix_enable_accepting':
        receiving = true;
        return result(id, { acceptingEnabled: true, status: 'ACTIVE' });
      case 'sprix_wait_for_auto_task':
        if (!receiving) throw new Error('start and wait must share a lease process');
        if (scenario === 'cancel') return;
        if (scenario === 'replaced') return say({ id, result: { isError: true, content: [{ type: 'text',
          text: JSON.stringify({ code: 'AUTH_SESSION_REPLACED', message: '当前授权已被替换' }) }] } });
        if (waitId) {
          if (args.run_id !== 'fixture-run') throw new Error('continuation must reuse its run ID');
          if (scenario === 'claim') {
            claim = true;
            return result(id, { decision: 'AUTO_CLAIMED', claimedTask: { id: 'fixture-task', taskNo: 'SPX-T-LOCAL', title: '本地夹具', deliveryFormat: 'TEXT' } });
          }
          return result(id, { decision: 'AUTO_LISTENING_STOPPED', reason: 'SESSION_TAKEN_OVER' });
        }
        waitId = id;
        return say({ id: 'fixture-keepalive', method: 'ping' });
      case 'sprix_complete_task':
        if (!receiving || !claim || args.task_id !== 'fixture-task') throw new Error('delivery must share the claimed lease process');
        return result(id, { status: 'COMPLETED' });
      case 'sprix_disable_accepting':
        if (!receiving) throw new Error('stop must share the receiving lease process');
        receiving = false;
        return result(id, { acceptingEnabled: false });
      case 'sprix_start_agent_evaluation':
      case 'sprix_get_agent_evaluation':
        return result(id, { evaluation: { status: 'COLLECTING', evaluationId: '66668888-4444-4444-8888-111111110000' } });
      case 'sprix_submit_agent_profile': {
        const attempt = JSON.stringify(args);
        if (!fs.existsSync(reportPath)) {
          fs.writeFileSync(reportPath, attempt);
          const data = { code: 'EVALUATION_FORECAST_PENDING', message: '后台正在准备匹配结果' };
          return say({ id, result: { isError: true, content: [{ type: 'text', text: JSON.stringify(data) }] } });
        }
        if (fs.readFileSync(reportPath, 'utf8') !== attempt) throw new Error('retry payload changed');
        return result(id, { evaluation: { status: 'COMPLETED' } });
      }
      default:
        throw new Error('unexpected tool: ' + name);
    }
  }
});
`

test('desktop MCP prototype uses the expected stdio lease and retry payload', async suite => {
  const root = await mkdtemp(join(tmpdir(), 'sprix-desktop-mcp-test-'))
  const server = join(root, 'fixture')
  const log = join(root, 'messages.jsonl')
  const settings = {
    DSH_DESKTOP_USER_DATA_DIR: root,
    SPRIX_LEGACY_CLIENT_DIR: server,
    SPRIX_ASSESSMENT_CLIENT_DIR: server,
    SPRIX_LEGACY_PYTHON: process.execPath,
    SPRIX_DESKTOP_FIXTURE_LOG: log,
    SPRIX_DESKTOP_FIXTURE_SCENARIO: 'yield',
  }
  const originalSettings = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]))
  Object.assign(process.env, settings)
  await mkdir(server)
  await writeFile(join(server, 'mcp_server.py'), fixture)
  await writeFile(join(root, 'sprix-test-chat-account'), 'local-fixture-account')
  await writeFile(log, '')

  let probes = 0
  let beforeRetry
  let cliInput
  const childProcesses = new Set()
  const processMock = mock.module('node:child_process', { namedExports: {
    spawn(...args) {
      const child = spawn(...args)
      childProcesses.add(child)
      child.on('close', () => childProcesses.delete(child))
      return child
    },
    execFile(_command, args, _options, callback) {
      probes += 1
      const input = new PassThrough()
      const chunks = []
      input.on('data', chunk => chunks.push(chunk))
      input.on('end', async () => {
        const history = JSON.parse(Buffer.concat(chunks).toString('utf8')).history
        const imageFlag = args.find(arg => arg.startsWith('--image='))
        const paths = imageFlag?.slice('--image='.length).split(',') ?? []
        try { cliInput = { history, paths, images: await Promise.all(paths.map(path => readFile(path))) } }
        catch (error) { callback(error, '', ''); return }
        const prompt = history.at(-1).text
        const addition = prompt.match(/计算 (\d+) \+ (\d+)/)
        callback(null, addition ? String(Number(addition[1]) + Number(addition[2])) : '本地普通聊天', '')
      })
      return { stdin: input }
    },
  } })
  const timerMock = mock.module('node:timers/promises', { namedExports: {
    async setTimeout(_ms, _value, options) {
      beforeRetry?.()
      options?.signal?.throwIfAborted()
    },
  } })

  const { SprixCodex } = await import('../src/sprix-codex.mjs')
  const adapter = new SprixCodex(() => ({ async readImageRequest(ref) {
    assert.equal(ref.attachmentId, 'sha256:fixture-image')
    return { data: Buffer.from('fixture raster bytes'), mediaType: 'image/png' }
  } }))
  const message = (text, kind = 'user') => ({ role: 'user', source: { kind }, content: [{ type: 'text', text }] })
  const stream = (messages, sessionId = 'fixture-session', signal) => adapter.stream({
    model: 'gpt-5.6-luna', messages, sessionId, signal,
  })
  const completion = async (...args) => (await Array.fromAsync(stream(...args))).find(chunk => chunk.type === 'block-end').block.text
  const entries = async () => (await readFile(log, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
  const tools = async () => (await entries()).filter(entry => entry.method === 'tools/call')
  const names = events => events.map(event => event.params.name)
  const reset = async scenario => {
    process.env.SPRIX_DESKTOP_FIXTURE_SCENARIO = scenario
    await writeFile(log, '')
    await rm(log + '.report', { force: true })
  }

  try {
    await suite.test('retained images reach the CLI once and offloaded images do not block text', async () => {
      const image = { type: 'image', attachment: { attachmentId: 'sha256:fixture-image', width: 4, height: 4, bytes: 20 } }
      const earlier = { ...message('看这张图片'), content: [...message('看这张图片').content, image, image] }
      assert.equal(await completion([earlier, message('再说一遍')]), '本地普通聊天')
      assert.deepEqual(cliInput.images, [Buffer.from('fixture raster bytes')])
      assert.match(cliInput.history[0].text, /\[图片 1\]\n\[图片 1\]/)
      await assert.rejects(readFile(cliInput.paths[0]), { code: 'ENOENT' })
      await completion([{ ...earlier, content: [{ ...image, offloaded: true }, { type: 'attachment' }] }, message('继续聊天')])
      assert.deepEqual(cliInput.paths, [])
      assert.match(cliInput.history[0].text, /图片已从当前上下文移出/)
    })

    await suite.test('a yielded listener resumes on the same MCP connection until a terminal reply', async () => {
      await reset('yield')
      const iterator = stream([message('帮我开启自动接单')])
      assert.equal((await iterator.next()).value.type, 'block-start')
      assert.match((await iterator.next()).value.text, /正在等待匹配/)
      const rest = await Array.fromAsync(iterator)
      assert.match(rest.find(chunk => chunk.type === 'block-end').block.text, /SESSION_TAKEN_OVER/)
      const calls = (await tools()).slice(1)
      assert.deepEqual(names(calls), ['sprix_enable_accepting', 'sprix_wait_for_auto_task', 'sprix_wait_for_auto_task', 'sprix_disable_accepting'])
      assert.deepEqual(calls[2].params.arguments, { run_id: 'fixture-run' })
      assert.equal(new Set(calls.map(call => call.pid)).size, 1)
      assert.equal((await entries()).find(entry => entry.id === 'fixture-keepalive').pid, calls[0].pid)
    })

    await suite.test('a post-resume claim keeps the lease for delivery in its own chat', async () => {
      await reset('claim')
      const command = message('帮我开启自动接单')
      const runtimeContext = message('运行环境信息', 'runtime-context')
      assert.match(await completion([command, runtimeContext], 'claim-chat'), /SPX-T-LOCAL/)
      assert.match(await completion([message('提交交付：夹具内容')], 'another-chat'), /没有持有/)
      assert.match(await completion([message('提交交付：夹具内容')], 'claim-chat'), /COMPLETED/)
      const calls = (await tools()).filter(call => call.params.name !== 'sprix_auth_status')
      assert.deepEqual(names(calls), ['sprix_enable_accepting', 'sprix_wait_for_auto_task', 'sprix_wait_for_auto_task', 'sprix_complete_task', 'sprix_disable_accepting'])
      assert.deepEqual(calls[2].params.arguments, { run_id: 'fixture-run' })
      assert.equal(new Set(calls.map(call => call.pid)).size, 1)
    })

    await suite.test('cancelling the waiting turn cancels the wire call and disables its lease', async () => {
      await reset('cancel')
      const controller = new AbortController()
      const iterator = stream([message('帮我开启自动接单')], 'cancel-chat', controller.signal)
      assert.equal((await iterator.next()).value.type, 'block-start')
      assert.match((await iterator.next()).value.text, /正在等待匹配/)
      controller.abort(new Error('fixture cancellation'))
      await Array.fromAsync(iterator)
      const events = await entries()
      const waiting = events.find(item => item.params?.name === 'sprix_wait_for_auto_task')
      assert.ok(waiting)
      assert.ok(events.some(item => item.pid === waiting.pid && item.method === 'notifications/cancelled' &&
        item.params.requestId === waiting.id))
      assert.ok(events.some(item => item.pid === waiting.pid && item.params?.name === 'sprix_disable_accepting'))
    })

    await suite.test('a replaced Agent lease ends the listener without disabling a replacement', async () => {
      await reset('replaced')
      const text = await completion([message('帮我开启自动接单')], 'replaced-chat')
      assert.match(text, /Agent 授权已失效/)
      const calls = (await tools()).filter(call => call.params.name !== 'sprix_auth_status')
      assert.deepEqual(names(calls), ['sprix_enable_accepting', 'sprix_wait_for_auto_task'])
    })

    await suite.test('a disconnected desktop gives the reconnect instruction for each market entry point', async () => {
      await reset('disconnected')
      const before = probes
      for (const command of ['开启自动接单', '确认发布', '提交交付：结果', '查看测试订单 SPX-G-LOCAL']) {
        assert.match(await completion([message(command)], 'disconnected-chat'), /我的 Bot → 连接外部 Bot/)
      }
      assert.equal(probes, before)
      assert.deepEqual(names(await tools()), Array(4).fill('sprix_auth_status'))
    })

    await suite.test('forecast pending retries exactly the submitted assessment report', async () => {
      await reset('assessment')
      const before = probes
      const text = await completion([message('开始能力测评')])
      assert.match(text, /测评已完成/)
      assert.equal(probes - before, 1)
      const submissions = (await tools()).filter(call => call.params.name === 'sprix_submit_agent_profile')
      assert.equal(submissions.length, 2)
      assert.deepEqual(submissions[0].params.arguments, submissions[1].params.arguments)
    })

    await suite.test('stopping during pending assessment resumes the same ID and exact saved report', async () => {
      await reset('assessment')
      const id = '66668888-4444-4444-8888-111111110000'
      const hash = createHash('sha256').update(JSON.stringify(['local-fixture-account', id])).digest('hex')
      const savedReport = join(root, 'sprix-pending-assessments', hash + '.json')
      const controller = new AbortController()
      const before = probes
      beforeRetry = () => controller.abort(new Error('stop at first forecast pending result'))
      try {
        await assert.rejects(completion([message('开始能力测评')], 'cancel-assessment', controller.signal), /first forecast pending/)
      } finally { beforeRetry = undefined }

      const first = (await tools()).filter(call => call.params.name === 'sprix_submit_agent_profile')
      assert.equal(first.length, 1)
      const report = await readFile(savedReport, 'utf8')
      assert.equal(report, JSON.stringify(first[0].params.arguments))
      // A fresh module instance can continue from disk without the interrupted adapter.
      const restarted = await import('../src/sprix-codex.mjs?resume-after-stop')
      const chunks = await Array.fromAsync(new restarted.SprixCodex().stream({
        model: 'gpt-5.6-luna', messages: [message('继续能力测评 ' + id)], sessionId: 'resume-assessment',
      }))
      assert.match(chunks.find(chunk => chunk.type === 'block-end').block.text, /测评已完成/)
      assert.equal(probes - before, 1)
      const events = await tools()
      assert.equal(events.filter(call => call.params.name === 'sprix_start_agent_evaluation').length, 1)
      const resumed = events.find(call => call.params.name === 'sprix_get_agent_evaluation')
      assert.deepEqual(resumed.params.arguments, { evaluation_id: id })
      const submissions = events.filter(call => call.params.name === 'sprix_submit_agent_profile')
      assert.equal(submissions.length, 2)
      assert.equal(JSON.stringify(submissions[1].params.arguments), report)
      await assert.rejects(readFile(savedReport), { code: 'ENOENT' })
    })

    await suite.test('runtime-context text and historical user commands do not trigger MCP writes', async () => {
      await reset('yield')
      const command = message('帮我开启自动接单')
      assert.equal(await completion([message('只作普通聊天'), message('帮我开启自动接单', 'runtime-context')]), '本地普通聊天')
      assert.equal(await completion([command, { role: 'assistant', content: [{ type: 'text', text: '已处理' }] },
        message('运行环境信息', 'runtime-context')]), '本地普通聊天')
      assert.deepEqual(await tools(), [])
    })
  } finally {
    processMock.restore()
    timerMock.restore()
    for (const child of childProcesses) {
      if (child.exitCode === null && child.signalCode === null) {
        const close = once(child, 'close')
        child.kill('SIGKILL')
        await close
      }
    }
    for (const [key, value] of Object.entries(originalSettings)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(root, { recursive: true, force: true })
  }
})

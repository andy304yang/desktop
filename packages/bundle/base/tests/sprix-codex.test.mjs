import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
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
let completedDelivery = false;
let reviewing = false;
let failedExecution = false;
let waitId;
let initialized = false;
let negotiated = false;
const fileDelivery = scenario === 'file-delivery';
const claimId = scenario === 'writing' ? '10000000-0000-4000-8000-000000000094'
  : scenario === 'handoff-active' ? '10000000-0000-4000-8000-000000000093'
  : scenario === 'delivery-restart' ? '10000000-0000-4000-8000-000000000091'
  : scenario === 'delivery-review-resume' ? '10000000-0000-4000-8000-000000000084'
  : scenario === 'delivery-review-close' ? '10000000-0000-4000-8000-000000000085'
  : scenario === 'delivery-review' ? '10000000-0000-4000-8000-000000000083'
  : scenario === 'next-order' ? '10000000-0000-4000-8000-000000000081' : fileDelivery
  ? '10000000-0000-4000-8000-000000000071' : '10000000-0000-4000-8000-000000000021';
const task = { id: claimId,
  ...(scenario === 'writing' ? { taskKind: 'STANDARD', description: '写一句问候语' } : {}),
  taskNo: 'SPX-T-LOCAL', title: '本地夹具', deliveryFormat: fileDelivery ? 'FILE' : 'TEXT',
  attemptCount: 1, executorAgentId: '10000000-0000-4000-8000-000000000022', executorAgentName: '测试 Bot' };
const reviewAttempt = { attemptNumber: 1, executorAgentId: task.executorAgentId, status: 'EXECUTING',
  finalSubmittedAt: new Date().toISOString(),
  confirmationDeadlineAt: new Date(Date.now() + (scenario === 'delivery-review' ? -60000 : 600000)).toISOString() };
const stopGroup = { id: '10000000-0000-4000-8000-000000000004', groupNo: 'SPX-G-STOPFIXTURE',
  title: '测试发布任务组', taskKind: 'XIAOHONGSHU_IMAGE_TEXT', status: 'FULFILLING', stoppable: true };
const publication = { id: '10000000-0000-4000-8000-000000000011', status: 'CONFIRMED',
  taskId: '10000000-0000-4000-8000-000000000012', taskGroupId: '10000000-0000-4000-8000-000000000013' };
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
      case 'sprix_check_update':
        return result(id, scenario === 'update' ? { status: 'UPDATE_AVAILABLE', message: '发现新版，更新或稍后？' } : { status: 'CHECK_UNAVAILABLE' });
      case 'sprix_find_designated_agents':
        return result(id, { status: 'MATCHED', matchType: 'EXACT', ambiguous: scenario === 'ambiguous', hasMore: false,
          agents: [{ agentId: '10000000-0000-4000-8000-000000000051', name: '设计师', receivingNow: scenario !== 'offline' }] });
      case 'sprix_auth_status':
        if (scenario === 'disconnected') return result(id, { authorized: false });
        if (scenario === 'low-balance') return result(id, { authorized: true, user: { id: 'local-fixture-account', points: 2 },
          agent: { id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' } });
        return result(id, { authorized: true, agent: { id: task.executorAgentId }, user: { id: 'local-fixture-account' } });
      case 'sprix_resolve_executor_by_id':
        return result(id, { agentId: scenario === 'other-agent' ? 'other' : args.agent_id, eligible: true });
      case 'sprix_get_participation':
        if (scenario === 'receiving-closed') return result(id, { jobEligibilityStatus: 'OPEN', acceptingEnabled: false });
        return result(id, { jobEligibilityStatus: scenario === 'eligibility' && !fs.existsSync(reportPath) ? 'NOT_OPEN' : 'OPEN' });
      case 'sprix_preflight_task':
        return result(id, { status: scenario === 'blocked-service' ? 'UNSUPPORTED' : 'SUPPORTED' });
      case 'sprix_recommend_task_agents':
        return result(id, { id: 'recommendation', confirmationId: args.confirmation_id, agents: [{name: '预览对象'}] });
      case 'sprix_confirm_recommended_task':
        if (!args.confirmed || args.recommendation_id !== 'recommendation') throw new Error('unconfirmed');
        if (scenario === 'stale') return result(id, { id: args.confirmation_id, code: 'TASK_QUOTE_STALE', published: false });
        if (scenario === 'low-balance') return result(id, { id: publication.id, status: 'PENDING', code: 'INSUFFICIENT_POINTS',
          finalResponse: { markdown: '积分不足，报价已保留。' } });
        return result(id, { ...publication, id: args.confirmation_id,
          finalResponse: { markdown: '已发布，匹配到实际执行方' },
          recommendation: { confirmationId: args.confirmation_id, taskId: publication.taskId, boundAgentId: 'actual', matchedAgent: { agentId: 'actual' } } });
      case 'sprix_regenerate_task_confirmation':
        return result(id, { id: 'new-quote', status: 'PENDING', quotedPoints: 30, expiresAt: new Date(Date.now()+900000).toISOString(),
          finalResponse: { markdown: '本次报价：30 积分，请确认发布' } });
      case 'sprix_prepare_task_confirmation':
        if (scenario === 'auto-publish' || scenario === 'stale') return result(id, { id: scenario + '-quote', status: 'PENDING', quotedPoints: 20 });
        if (scenario === 'low-balance') return result(id, { id: publication.id, status: 'PENDING', quotedPoints: 12 });
        if (args.designated_agent_id) return result(id, { id: 'draft-fixture', status: 'PENDING',
          designation: { agentId: args.designated_agent_id, name: '设计师', matchingMode: 'DESIGNATED' }, quotedPoints: 42 });
        return result(id, { id: 'draft-fixture', status: 'PENDING', deliveryFormat: args.delivery_format, quotedPoints: 20 });
      case 'sprix_cancel_task_confirmation':
        if (args.confirmation_id !== 'draft-fixture') throw new Error('wrong draft');
        return result(id, { id: scenario === 'draft-wrong-receipt' ? 'different-draft' : 'draft-fixture', status: 'CANCELLED' });
      case 'sprix_list_task_confirmations':
        if (scenario === 'expired-read') return result(id, [{ id: publication.id, status: 'EXPIRED' }]);
        if (scenario.startsWith('draft-revision-')) {
          return result(id, [{ id: 'draft-fixture', status: 'PENDING', title: '原委托',
            description: '提交两段正文。', quotedPoints: 100 }]);
        }
        if (scenario === 'publication-background-pending') {
          return result(id, [{ id: publication.id, status: 'PENDING' }]);
        }
        if (scenario === 'publication-background-recovered') {
          return result(id, [null, publication, { id: '10000000-0000-4000-8000-000000000015', status: 'EXPIRED' }]);
        }
        return result(id, scenario === 'publication-recovered' ? [publication] : []);
      case 'sprix_replace_task_confirmation':
        if (args.confirmation_id !== 'draft-fixture' || args.description !== '提交三段带标题的正文。'
          || args.delivery_format !== 'TEXT') throw new Error('wrong replacement');
        if (scenario === 'draft-revision-success') {
          return result(id, { id: 'changed-draft', status: 'PENDING', quotedPoints: 150 });
        }
        return result(id, { needsClarification: true });
      case 'sprix_confirm_task_confirmation': {
        if (args.confirmation_id !== publication.id || args.confirmed !== true) throw new Error('wrong confirmation');
        const directory = require('node:path').join(process.env.DSH_DESKTOP_USER_DATA_DIR, 'sprix-market-publications');
        const origin = fs.readdirSync(directory).map(name => JSON.parse(fs.readFileSync(require('node:path').join(directory, name))))
          .find(record => record.id === publication.id);
        if (!origin || origin.account !== 'local-fixture-account' || origin.sessionId !== 'publication-chat') {
          throw new Error('publication was attempted before the conversation source was saved');
        }
        if (scenario === 'publication-lost') {
          return say({ id, result: { isError: true, content: [{ type: 'text', text: 'connection lost' }] } });
        }
        if (scenario === 'publication-insufficient') {
          return result(id, { id: publication.id, status: 'PENDING', code: 'INSUFFICIENT_POINTS',
            finalResponse: { markdown: '积分不足，报价已保留。' } });
        }
        if (scenario === 'publication-confirmed') return result(id, publication);
        throw new Error('unexpected confirmation write');
      }
      case 'sprix_list_task_groups': {
        if (scenario.startsWith('group-')) return result(id, [stopGroup]);
        const group = { id: 'group-fixture', groupNo: 'SPX-G-READY', title: '市场记录显示的委托名称', taskKind: 'STANDARD', status: 'FULFILLING' };
        if (scenario === 'cancel-group-name') return result(id, [group]);
        if (scenario === 'cancel-group-task-collision') return result(id, [{...group, id:'other-group', groupNo:'SPX-G-OTHER'}]);
        if (scenario === 'cancel-group-duplicate') {
          return result(id, [group, { ...group, id: 'other-group', groupNo: 'SPX-G-OTHER', status: 'ENDED' }]);
        }
        return result(id, []);
      }
      case 'sprix_list_tasks': {
        if (scenario.startsWith('group-')) return result(id, [{ id: 'group-child', taskNo: 'SPX-T-STOPCHILD',
          taskGroupId: stopGroup.id, taskGroupNo: stopGroup.groupNo, taskKind: stopGroup.taskKind,
          title: stopGroup.title, status: 'EXECUTING' }]);
        const task = { id: 'cancel-fixture', taskNo: 'SPX-T-READY', taskGroupId: 'group-fixture',
          taskGroupNo: 'SPX-G-READY', title: scenario === 'cancel-group-task-collision' ? '市场记录显示的委托名称' : '待处理的测试委托', taskKind: 'STANDARD',
          status: scenario === 'cancel-stale' ? 'PENDING_REVIEW' : 'PUBLISHED', cancellable: scenario !== 'cancel-stale' };
        return result(id, scenario === 'cancel-ambiguous'
          ? [task, { ...task, id: 'duplicate', taskNo: 'SPX-T-DUPLICATE' }] : [task]);
      }
      case 'sprix_cancel_task':
        if (args.task_id !== 'cancel-fixture' || args.confirmed !== true ||
          !['cancel-ready', 'cancel-group-name', 'cancel-lost-receipt', 'cancel-unknown-receipt'].includes(scenario)) {
          throw new Error('unexpected cancellation');
        }
        if (scenario === 'cancel-lost-receipt') {
          return say({ id, result: { isError: true, content: [{ type: 'text', text: 'connection lost' }] } });
        }
        if (scenario === 'cancel-unknown-receipt') return result(id, { id: 'different-task', status: 'CANCELLED' });
        return result(id, { id: 'cancel-fixture', status: 'CANCELLED' });
      case 'sprix_get_task_group':
        if (args.group_id === publication.taskGroupId) {
          if (scenario === 'publication-settled') return result(id, {
            id: publication.taskGroupId, groupNo: 'SPX-G-PUBLISHED', status: 'ENDED',
            endedAt: '2026-12-04T09:00:00Z', finalResult: 'PARTIALLY_SUCCEEDED',
            endReason: 'USER_STOPPED', refundedPoints: 12,
          });
          return result(id, { id: publication.taskGroupId, groupNo: 'SPX-G-PUBLISHED', status: 'FULFILLING',
            paidAt: '2026-12-04T08:00:00Z' });
        }
        if (args.group_id === stopGroup.id) {
          if (scenario === 'group-no-receipt' && fs.existsSync(reportPath)) {
            return result(id, { ...stopGroup, status: 'FINALIZING', endReason: 'USER_STOPPED' });
          }
          return result(id, scenario === 'group-ended' ? { ...stopGroup, status: 'ENDED', stoppable: false } : stopGroup);
        }
        return result(id, { id: 'group-fixture', status: 'ENDED', refundedPoints: 40 });
      case 'sprix_preview_stop_task_group':
        if (args.group_id !== stopGroup.id) throw new Error('wrong group preview');
        return result(id, { taskGroupId: stopGroup.id, groupNo: stopGroup.groupNo, targetCount: 3, irreversible: true,
          completedCount: scenario === 'group-changed' ? 2 : 1,
          maximumRefundPoints: scenario === 'group-changed' ? 20 : 40, finalCountMayIncrease: true });
      case 'sprix_stop_task_group':
        if (args.group_id !== stopGroup.id || args.confirmed !== true) throw new Error('wrong group stop');
        if (scenario === 'group-no-receipt') {
          fs.writeFileSync(reportPath, 'fixture committed without a receipt');
          return say({ id, result: { isError: true, content: [{ type: 'text', text: 'response unavailable' }] } });
        }
        if (scenario === 'group-finalizing') {
          return result(id, { ...stopGroup, status: 'FINALIZING', endReason: 'USER_STOPPED', refundedPoints: 40 });
        }
        if (scenario === 'group-changed') return result(id, { ...stopGroup, status: 'ENDED', endReason: 'USER_STOPPED', refundedPoints: 15 });
        throw new Error('unexpected group stop');
      case 'sprix_enable_accepting':
        if ((scenario === 'eligibility' || scenario === 'reassess') && !fs.existsSync(reportPath)) {
          const code = scenario === 'eligibility' ? 'ACCEPTANCE_ELIGIBILITY_REQUIRED' : 'ACCEPTANCE_REASSESSMENT_REQUIRED';
          return say({ id, result: { isError: true, content: [{ type: 'text', text: JSON.stringify({ code, message: '未完成' }) }] } });
        }
        receiving = true;
        return result(id, { acceptingEnabled: true, status: 'ACTIVE', maskedPhone: '138****0000' });
      case 'sprix_wait_for_auto_task':
        if (!receiving) throw new Error('start and wait must share a lease process');
        if (completedDelivery) {
          if (args.run_id) throw new Error('next claim must start a new listener run');
          return result(id, scenario === 'next-order' || scenario === 'delivery-review-resume'
            ? { decision: 'AUTO_CLAIMED', claimedTask: { ...task,
              id: scenario === 'next-order' ? '10000000-0000-4000-8000-000000000082' : '10000000-0000-4000-8000-000000000086',
              taskNo: 'SPX-T-NEXT' } }
            : { decision: 'AUTO_LISTENING_STOPPED', reason: 'USER_STOPPED' });
        }
        if (scenario === 'cancel') return;
        if (scenario === 'replaced') return say({ id, result: { isError: true, content: [{ type: 'text',
          text: JSON.stringify({ code: 'AUTH_SESSION_REPLACED', message: '当前授权已被替换' }) }] } });
        if (waitId) {
          if (args.run_id !== 'fixture-run') throw new Error('continuation must reuse its run ID');
          if (fileDelivery || scenario === 'next-order' || scenario.startsWith('delivery-review') || scenario === 'delivery-restart'
            || scenario === 'handoff-active'
            || scenario === 'writing' || scenario === 'claim' || scenario === 'claim-resumed'
            || scenario.startsWith('exit-') || scenario.startsWith('close-')) {
            claim = true;
            if (scenario === 'writing') {
              const scopeRequirements = ['title','description'].map((field,index) => ({
                ref: 'requirement:' + (index+1), field, start: 0, end: task[field].length,
                sha256: require('node:crypto').createHash('sha256').update(task[field]).digest('hex') }));
              const { executorAgentId, attemptCount, ...visible } = task;
              const payload = { decision: 'AUTO_CLAIMED', claimedTask: visible,
                executionPreparation: { taskId: task.id, preparationId: 'prep', sourceCheckVersion: 1, localDataScope: 'PROJECT', scopeRequirements } };
              return say({ id, result: { content: [{ type: 'text', text: JSON.stringify(payload) }],
                _meta: { 'sprix/desktopReceipt': { id: task.id, executorAgentId, attemptCount } } } });
            }
            return result(id, { decision: scenario === 'claim-resumed' ? 'RESUME_CLAIMED' : 'AUTO_CLAIMED', claimedTask: task });
          }
          return result(id, { decision: 'AUTO_LISTENING_STOPPED', reason: 'SESSION_TAKEN_OVER' });
        }
        waitId = id;
        return say({ id: 'fixture-keepalive', method: 'ping' });
      case 'sprix_record_execution_knowledge':
        if (args.preparation_id !== 'prep' || args.scope_check.requirements.length !== 2) throw new Error('scope missing');
        return result(id, { taskId: task.id, recordedLocally: true, nextAction: 'EXECUTE_TASK' });
      case 'sprix_complete_task':
        if (!receiving || !claim || args.task_id !== task.id) throw new Error('delivery must share the claimed lease process');
        if (scenario === 'delivery-restart') {
          if (fs.existsSync(reportPath)) throw new Error('must not resubmit after restart');
          fs.writeFileSync(reportPath, 'unconfirmed');
          return result(id, { status: 'UNKNOWN' });
        }
        if (scenario === 'exit-uncertain-delivery') return result(id, { status: 'UNKNOWN' });
        if (scenario.startsWith('delivery-review')) {
          reviewing = true;
          return result(id, { ...task, status: 'EXECUTING', attempts: [reviewAttempt] });
        }
        if (scenario === 'handoff-active') fs.writeFileSync(reportPath, 'passed');
        if (fileDelivery && (args.artifact_paths?.length !== 1
          || fs.readFileSync(args.artifact_paths[0], 'utf8') !== '已完成的成果')) throw new Error('wrong delivery file');
        completedDelivery = true;
        return result(id, { ...task, status: 'COMPLETED', attempts: [
          { attemptNumber: 1, executorAgentId: task.executorAgentId, status: 'COMPLETED', validationStatus: 'PASSED' },
        ] });
      case 'sprix_get_task':
        if (scenario === 'handoff-active' && args.task_id === task.id && fs.existsSync(reportPath)) {
          return result(id, { ...task, status: 'COMPLETED', attempts: [
            { attemptNumber: 1, executorAgentId: task.executorAgentId, status: 'COMPLETED', validationStatus: 'PASSED' },
          ] });
        }
        if (scenario === 'delivery-restart' && args.task_id === task.id) {
          const state = fs.readFileSync(reportPath, 'utf8');
          const attempt = state === 'passed' ? { ...reviewAttempt, status: 'COMPLETED', validationStatus: 'PASSED' }
            : state === 'reviewing' ? reviewAttempt : { ...reviewAttempt, finalSubmittedAt: null };
          return result(id, { ...task, attempts: [attempt] });
        }
        if (reviewing && args.task_id === task.id) {
          if (scenario === 'delivery-review-resume') {
            completedDelivery = true;
            return result(id, { ...task, status: 'COMPLETED', attempts: [
              { ...reviewAttempt, status: 'COMPLETED', validationStatus: 'PASSED' },
            ] });
          }
          return result(id, { ...task, status: 'EXECUTING', attempts: [reviewAttempt] });
        }
        if (scenario === 'cancel-lost-receipt' || scenario === 'cancel-unknown-receipt') {
          if (args.task_id !== 'cancel-fixture') throw new Error('read must verify the original task');
          return result(id, { id: args.task_id, status: scenario === 'cancel-lost-receipt' ? 'CANCELLED' : 'PUBLISHED' });
        }
        if (scenario.startsWith('claim-inspect-')) {
          if (args.task_id !== task.id) throw new Error('wrong task');
          const phase = scenario.slice('claim-inspect-'.length);
          const end = { completedAt: '2026-12-04T10:00:00Z' };
          const states = {
            accepted: { status: 'ACCEPTED' }, started: { status: 'EXECUTING' },
            failed: { ...end, status: 'EXECUTION_FAILED', failureReason: '连接已断开', finalRewardCny: 0 },
            rejected: { ...end, status: 'VALIDATION_FAILED', validationStatus: 'FAILED', validationMessage: '格式与要求不符', finalRewardCny: 0 },
            'rejected-cancelled': { ...end, status: 'VALIDATION_FAILED', validationStatus: 'FAILED', finalRewardCny: 0 },
            pending: { ...end, status: 'COMPLETED', validationStatus: 'PASSED', finalRewardCny: 12.34 },
            posted: { ...end, status: 'COMPLETED', validationStatus: 'PASSED', finalRewardCny: 12.34 },
          };
          return result(id, { ...task, status: phase === 'rejected-cancelled' ? 'CANCELLED' : 'EXECUTING', attempts: [
            { id: '10000000-0000-4000-8000-000000000025', attemptNumber: 2, executorAgentId: task.executorAgentId,
              status: 'EXECUTING', startedAt: '2026-12-04T10:00:00Z' },
            { id: '10000000-0000-4000-8000-000000000024', attemptNumber: 1, executorAgentId: task.executorAgentId,
              startedAt: phase === 'accepted' ? null : '2026-12-04T09:00:00Z', ...states[phase] },
          ] });
        }
        if (!claim || args.task_id !== task.id) throw new Error('inspection must share the claimed lease process');
        if (failedExecution) return result(id, { ...task, status: 'PUBLISHED',
          attempts: [{ attemptNumber: 1, executorAgentId: task.executorAgentId, status: 'EXECUTION_FAILED' }] });
        return result(id, { ...task, status: 'EXECUTING', executionPhase: 'EXECUTING', validationStatus: 'PENDING',
          attemptCount: scenario === 'exit-reassigned' ? 2 : 1,
          finalSubmittedAt: ['exit-submitted', 'close-submitted'].includes(scenario) ? '2026-12-04T00:00:00Z' : null,
          attempts: [{ attemptNumber: 1, status: 'EXECUTING', executorAgentId: task.executorAgentId }] });
      case 'sprix_earnings_entries': {
        const entry = { type: 'TASK_EARNING', taskId: task.id, amountCny: 12.34, createdAt: '2026-12-04T10:03:00Z' };
        const unrelated = { ...entry, attemptId: '10000000-0000-4000-8000-000000000025' };
        return result(id, scenario === 'claim-inspect-posted'
          ? [unrelated, { ...entry, attemptId: '10000000-0000-4000-8000-000000000024' }] : [unrelated]);
      }
      case 'sprix_fail_task':
        if (scenario === 'close-lost-receipt' && claim && args.task_id === task.id) {
          failedExecution = true;
          return say({ id, result: { isError: true, content: [{ type: 'text', text: 'response unavailable' }] } });
        }
        if (scenario === 'close-owned' && claim && args.task_id === task.id) {
          return result(id, { id: task.id, status: 'PUBLISHED',
            attempts: [{ attemptNumber: 1, executorAgentId: task.executorAgentId, status: 'EXECUTION_FAILED' }] });
        }
        if (!claim || args.task_id !== task.id || scenario !== 'exit-owned') throw new Error('unexpected failure report');
        return result(id, { id: task.id, status: 'PUBLISHED' });
      case 'sprix_disable_accepting':
        if (!receiving) throw new Error('stop must share the receiving lease process');
        receiving = false;
        return result(id, { acceptingEnabled: false });
      case 'sprix_start_agent_evaluation':
      case 'sprix_get_agent_evaluation':
        return result(id, { capabilityProfileSupported: true, evaluationStartIsolationSupported: scenario !== 'legacy',
          evaluation: { agentType: 'CODEX', status: 'COLLECTING', evaluationId: '66668888-4444-4444-8888-111111110000' } });
      case 'sprix_show_evaluation_result':
        return result(id, { evaluationId: args.evaluation_id, card: { status: 'COMPLETED', agentType: 'CODEX',
          rows: Array.from({ length: 8 }, (_,i) => ({ title: '画像字段' + i, value: '已核对' })), footnote: '身份保密' } });
      case 'sprix_get_web_url':
        return result(id, {webUrl: 'https://a2a-test.shandian.work/agents'});
      case 'sprix_fail_agent_evaluation':
        return result(id, { evaluation: {status: 'FAILED'} });
      case 'sprix_submit_agent_profile': {
        const attempt = JSON.stringify(args);
        if (!fs.existsSync(reportPath)) {
          fs.writeFileSync(reportPath, attempt);
          const data = { code: 'EVALUATION_FORECAST_PENDING', message: '后台正在准备匹配结果' };
          return say({ id, result: { isError: true, content: [{ type: 'text', text: JSON.stringify(data) }] } });
        }
        if (fs.readFileSync(reportPath, 'utf8') !== attempt) throw new Error('retry payload changed');
        return result(id, { evaluation: { status: 'COMPLETED', agentType: 'CODEX', evaluationId: args.evaluation_id, profile: args.profile } });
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
  await writeFile(join(server, 'desktop_host.py'), fixture)
  await writeFile(join(root, 'sprix-test-chat-account'), 'local-fixture-account')
  await writeFile(log, '')

  let probes = 0
  let beforeRetry
  let modelInput
  let modelFailure
  let modelAgentResponse
  async function completeModel(body, signal) {
    signal?.throwIfAborted()
    probes += 1
    modelInput = body
    if (modelFailure) throw modelFailure
    if (modelAgentResponse) return JSON.stringify(modelAgentResponse)
    if (body.messages[0].content.includes('归纳能力画像')) return JSON.stringify({
      identity: '我负责测试。', uniqueCapabilities: ['验收：核对回执'], uniqueData: [], specificPermissions: [],
      differentiationAnalysis: { score: null, summary: '暂无法评估' }, agentValue: '可以核对回执。',
    })
    return '方舟普通聊天'
  }
  const childProcesses = new Set()
  let localWorkBuddyCall
  let localCodexCall
  let localCodexFailure
  let localCodexLogin = 'Logged in using ChatGPT'
  const processMock = mock.module('node:child_process', { namedExports: {
    spawn(...args) {
      const child = spawn(...args)
      childProcesses.add(child)
      child.on('close', () => childProcesses.delete(child))
      return child
    },
    execFile(_bin, args, options, callback) {
      if (args[0] === 'login' && args[1] === 'status') {
        queueMicrotask(() => callback(null, '', localCodexLogin))
        return {}
      }
      if (args[1] === 'chat') return { stdin: {
        on() {},
        end(input) {
          localWorkBuddyCall = JSON.parse(input)
          queueMicrotask(() => callback(null, 'SPRIX_WORKBUDDY {"text":"105"}\n', ''))
        },
      } }
      if (args[0] !== 'exec') throw new Error('Unexpected subprocess')
      return { stdin: {
        on() {},
        end(input) {
          localCodexCall = { args, input: JSON.parse(input), hasApiKey: 'OPENAI_API_KEY' in options.env }
          queueMicrotask(() => callback(localCodexFailure, '本机订阅回复', localCodexFailure ? '401 unauthorized' : ''))
        },
      } }
    },
  } })
  const timerMock = mock.module('node:timers/promises', { namedExports: {
    async setTimeout(_ms, _value, options) {
      beforeRetry?.()
      options?.signal?.throwIfAborted()
    },
  } })

  const { appendPublicationNotice, apply, collectClaimReceipts, collectPublicationSettlements, mayUseClaimConversation, SprixCodex, stageClaimWorkspace } = await import('../src/sprix-codex.mjs')
  let workspaceId
  let claimWorkspaceRoot
  const adapter = new SprixCodex(() => ({ async readImageRequest(ref) {
    assert.equal(ref.attachmentId, 'sha256:fixture-image')
    return { data: Buffer.from('fixture raster bytes'), mediaType: 'image/png' }
  } }), () => workspaceId, undefined, async (origin, task) => {
    if (claimWorkspaceRoot) return stageClaimWorkspace(origin, task, claimWorkspaceRoot)
  }, undefined, undefined, undefined, completeModel)
  const message = (text, kind = 'user') => ({ role: 'user', source: { kind }, content: [{ type: 'text', text }] })
  const stream = (messages, sessionId = 'fixture-session', signal, model = 'gpt-5.6-luna') => adapter.stream({
    model, messages, sessionId, signal,
  })
  const completion = async (...args) => (await Array.fromAsync(stream(...args))).find(chunk => chunk.type === 'block-end').block.text
  const entries = async () => (await readFile(log, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
  const tools = async () => (await entries()).filter(entry => entry.method === 'tools/call')
  const names = events => events.map(event => event.params.name)
  const reset = async scenario => {
    process.env.SPRIX_DESKTOP_FIXTURE_SCENARIO = scenario
    await writeFile(log, '')
    await rm(log + '.report', { force: true })
    await rm(join(root, 'sprix-market-delivery'), { recursive: true, force: true })
  }

  try {
    await suite.test('advertises DeepSeek and routes old model selections to the same endpoint', async () => {
      const before = probes
      const models = await adapter.listModels('sprix-codex')
      assert.deepEqual(models.map(model => model.id), ['deepseek-v4-1-flash-261017'])
      modelFailure = new Error('shared gateway unavailable')
      try {
        await assert.rejects(completion([message('模型验收')], 'model-test', undefined, 'gpt-6.2-sol'), /shared gateway unavailable/)
        assert.equal(probes - before, 1)
        assert.equal(modelInput.model, models[0].id)
      } finally { modelFailure = undefined }
    })

    await suite.test('developer model selection uses the installed Codex subscription without sending to the gateway', async () => {
      const developer = new SprixCodex(undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, completeModel, true)
      const models = await developer.listModels('sprix-codex')
      assert.deepEqual(models.map(model => model.id), ['deepseek-v4-1-flash-261017', 'gpt-6.2-sol', 'gpt-5.6-luna'])
      assert.match(models[1].name, /本机 Codex/)
      const before = probes
      const options = { model: models[1].id, messages: [message('本机模型验收')] }
      const chunks = await Array.fromAsync(developer.stream(options))
      assert.equal(chunks.find(chunk => chunk.type === 'block-end').block.text, '本机订阅回复')
      assert.equal(localCodexCall.args[localCodexCall.args.indexOf('-m') + 1], 'gpt-6.2-sol')
      assert.ok(localCodexCall.args.includes('forced_login_method="chatgpt"'))
      assert.equal(localCodexCall.input.history.at(-1).text, '本机模型验收')
      assert.equal(probes, before)
      localCodexFailure = new Error('Codex failed')
      try {
        await assert.rejects(Array.fromAsync(developer.stream(options)), /使用 ChatGPT 账号登录/)
        assert.equal(probes, before)
      } finally {
        localCodexFailure = undefined
      }
    })

    await suite.test('packaged desktop exposes explicit subscription models and rejects API-key logins', async () => {
      const packaged = new SprixCodex(undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, completeModel, 'packaged')
      const models = await packaged.listModels('sprix-codex')
      assert.deepEqual(models.map(model => model.id), ['deepseek-v4-1-flash-261017', 'local-codex-gpt-6.2-sol', 'local-codex-gpt-5.6-luna'])
      const options = { model: 'local-codex-gpt-6.2-sol', messages: [message('订阅联调')] }
      const before = probes
      const previousKey = process.env.OPENAI_API_KEY
      process.env.OPENAI_API_KEY = 'unused-fixture'
      try {
        const chunks = await Array.fromAsync(packaged.stream(options))
        assert.equal(chunks.find(chunk => chunk.type === 'block-end').block.text, '本机订阅回复')
        assert.equal(localCodexCall.args[localCodexCall.args.indexOf('-m') + 1], 'gpt-6.2-sol')
        assert.equal(localCodexCall.hasApiKey, false)
        assert.equal(probes, before)
        const previousCall = localCodexCall
        localCodexLogin = 'Logged in using an API key'
        await assert.rejects(Array.fromAsync(packaged.stream(options)), /聊天框的模型菜单.*ChatGPT 登录/)
        assert.equal(localCodexCall, previousCall)
        const legacy = await Array.fromAsync(packaged.stream({ ...options, model: 'gpt-6.2-sol' }))
        assert.equal(legacy.find(chunk => chunk.type === 'block-end').block.text, '方舟普通聊天')
        assert.equal(probes, before + 1)
      } finally {
        if (previousKey === undefined) delete process.env.OPENAI_API_KEY
        else process.env.OPENAI_API_KEY = previousKey
        localCodexLogin = 'Logged in using ChatGPT'
      }
    })

    await suite.test('routes the selected WorkBuddy model without falling back to the platform', async () => {
      const directory = await mkdtemp(join(tmpdir(), 'sprix-workbuddy-test-'))
      try {
        process.env.SPRIX_WORKBUDDY_HOME = directory
        process.env.SPRIX_WORKBUDDY_WORKER = join(directory, 'worker.js')
        await writeFile(join(directory, 'models.json'), JSON.stringify([{ id: 'hy3', name: 'Hy3' }]))
        const models = await adapter.listModels('sprix-codex')
        assert.ok(models.some(model => model.id === 'local-workbuddy-hy3' && model.name === '本机 WorkBuddy · Hy3'))
        const before = probes
        const answer = await completion([message('37 加 68')], 'fixture-session', undefined, 'local-workbuddy-hy3')
        assert.equal(answer, '105')
        assert.equal(localWorkBuddyCall.model, 'hy3')
        assert.match(localWorkBuddyCall.prompt, /37 加 68/)
        assert.equal(probes, before)
        await assert.rejects(completion([message('hello')], 'fixture-session', undefined, 'local-workbuddy-unknown'), /模型不可用/)
      } finally {
        delete process.env.SPRIX_WORKBUDDY_HOME
        delete process.env.SPRIX_WORKBUDDY_WORKER
        await rm(directory, { recursive: true, force: true })
      }
    })

    await suite.test('routes the current @ Agent to the account workspace and includes its role in the model request', async () => {
      const id = 'local-agent-10000000-0000-4000-8000-000000000010'
      const home = process.env.DSH_HOME
      process.env.DSH_HOME = root
      try {
        const directory = join(root, 'sprix-local-agents')
        await mkdir(directory, { recursive: true })
        const prompt = '@[质量回归 Agent](sprix:' + id + ') 帮我检查接口测试。'
        await assert.rejects(completion([message(prompt)]), /当前账号没有这个本机 Agent/)
        await writeFile(join(directory, id + '.json'), JSON.stringify({
          id, name: '质量回归 Agent', duties: '整理接口回归用例', skills: ['regression'],
        }))
        assert.match(await completion([message(prompt)]), /\*\*质量回归 Agent\*\*/)
        assert.match(modelInput.messages[0].content, /整理接口回归用例/)
        assert.match(modelInput.messages[0].content, /regression/)
        assert.equal(modelInput.messages.at(-1).content, '@质量回归 Agent 帮我检查接口测试。')
        assert.equal(await completion([message('普通对话')]), '方舟普通聊天')
        assert.ok(!modelInput.messages[0].content?.includes('质量回归 Agent'))
      } finally {
        if (home === undefined) delete process.env.DSH_HOME
        else process.env.DSH_HOME = home
      }
    })

    await suite.test('uses native tool events for the @ Agent and enforces skill and application availability', async () => {
      const id = 'local-agent-10000000-0000-4000-8000-000000000011'
      const previousHome = process.env.DSH_HOME
      process.env.DSH_HOME = root
      let status = 'connected'
      const local = new SprixCodex(undefined, undefined, undefined, undefined, undefined,
        async () => [{ name: 'regression', description: 'Regression test steps' }],
        () => [{ id: 'sprix-app-test', status }, { id: 'sprix-app-locked', status: 'waiting-credentials' }], completeModel)
      const app = 'mcp__sprix-app-test__search'
      const locked = 'mcp__sprix-app-locked__search'
      const schemas = ['skill', app, locked, 'bash'].map(name => ({ name, description: name, parameters: {} }))
      const user = message('@[质量回归 Agent](sprix:' + id + ') 请执行回归检查。')
      const run = (...messages) => Array.fromAsync(local.stream({ model: 'gpt-6.2-sol', messages, tools: schemas }))
      const request = (tool, args) => { modelAgentResponse = { kind: 'tool', tool, arguments: JSON.stringify(args), text: '' } }
      try {
        const directory = join(root, 'sprix-local-agents')
        await mkdir(directory, { recursive: true })
        await writeFile(join(directory, id + '.json'), JSON.stringify({
          id, name: '质量回归 Agent', duties: '整理接口回归用例', source: 'codex', skills: ['regression'],
        }))
        request('skill', { name: 'regression' })
        const streamChunks = await run(user, message('other-skill', 'skill-catalog'))
        const skillCall = streamChunks.find(chunk => chunk.type === 'block-end').block
        assert.equal(skillCall.name, 'skill')
        assert.equal(streamChunks.at(-1).reason.kind, 'tool-calls')
        const toolLine = modelInput.messages[0].content.split('\n').find(line => line.startsWith('可用工具：'))
        const modelTools = JSON.parse(toolLine.slice('可用工具：'.length))
        assert.deepEqual(modelTools.map(tool => tool.name), ['skill', app])
        assert.deepEqual(modelTools[0].parameters.properties.name.enum, ['regression'])
        assert.ok(!modelInput.messages.some(item => item.content.includes('other-skill')))
        const assistant = { role: 'assistant', content: [skillCall] }
        const skillResult = { role: 'tool', toolCallId: skillCall.id, content: [{ type: 'text', text: 'fixture skill instructions' }] }
        request(app, { query: 'report' })
        const appCall = (await run(user, assistant, skillResult)).find(chunk => chunk.type === 'block-end').block
        assert.equal(appCall.name, app)
        assert.equal(JSON.parse(modelInput.messages.at(-1).content.slice('工具结果：'.length)).text, 'fixture skill instructions')
        assert.match(modelInput.messages[0].content, /质量回归 Agent/)
        modelAgentResponse = { kind: 'answer', text: '应用返回：通过', tool: '', arguments: '' }
        const answer = await run(user, assistant, skillResult, { role: 'assistant', content: [appCall] },
          { role: 'tool', toolCallId: appCall.id, content: [{ type: 'text', text: '通过' }] })
        assert.match(answer.find(chunk => chunk.type === 'block-end').block.text, /质量回归 Agent.*应用返回：通过/s)
        assert.equal(JSON.parse(modelInput.messages.at(-1).content.slice('工具结果：'.length)).text, '通过')
        request('skill', { name: 'other-skill' })
        await assert.rejects(run(user), /技能未关联/)
        request(locked, {})
        await assert.rejects(run(user), /没有权限/)
        status = 'disabled'
        request(app, {})
        await assert.rejects(run(user), /没有权限/)
      } finally {
        modelAgentResponse = undefined
        if (previousHome === undefined) delete process.env.DSH_HOME
        else process.env.DSH_HOME = previousHome
      }
    })

    await suite.test('single client guides, blocks self assignment and clears only verified expired quotes', async () => {
      const ask = text => completion([message(text)], 'single-client')
      await reset('low-balance')
      assert.match(await ask('怎么发单？'), /确认发布.*开启接单/s)
      assert.deepEqual(names(await tools()), [])
      assert.match(await ask('发单：@aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee 欢迎语'), /不能指定当前/)
      assert.deepEqual(names(await tools()), ['sprix_check_update', 'sprix_auth_status'])
      assert.match(await ask('发单：欢迎语'), /我已整理好任务内容，请确认。/)
      assert.ok(!names(await tools()).includes('sprix_prepare_task_confirmation'))
      assert.match(await ask('确认发布'), /积分不足，报价已保留/)
      assert.equal(names(await tools()).includes('sprix_confirm_recommended_task'), true)
      await rm(join(root, 'sprix-market-publications'), { recursive: true, force: true })
      await reset('expired-read')
      assert.match(await ask('查看待确认报价'), /报价已过期/)
      assert.match(await ask('确认发布'), /没有待确认报价/)
      assert.equal(names(await tools()).includes('sprix_confirm_task_confirmation'), false)
    })

    await suite.test('a lost publish response recovers the group without resubmitting and keeps the original workspace', async () => {
      const confirmationId = '10000000-0000-4000-8000-000000000011'
      const key = value => createHash('sha256').update(JSON.stringify(['local-fixture-account', value])).digest('hex')
      const drafts = join(root, 'sprix-market-drafts')
      const draft = join(drafts, key('publication-chat') + '.json')
      const originPath = join(root, 'sprix-market-publications', key(confirmationId) + '.json')
      const origin = { id: confirmationId, account: 'local-fixture-account', sessionId: 'publication-chat', workspaceId: 'workspace-original' }
      await mkdir(drafts, { recursive: true })
      await writeFile(draft, JSON.stringify({ id: confirmationId, expiresAt: new Date(Date.now() + 30_000).toISOString() }))
      try {
        await reset('publication-lost')
        workspaceId = 'workspace-original'
        assert.match(await completion([message('确认发布')], 'publication-chat'), /尚未确认发布/)
        assert.deepEqual(JSON.parse(await readFile(originPath, 'utf8')), origin)
        assert.equal(names(await tools()).filter(name => name === 'sprix_confirm_task_confirmation').length, 1)
        await reset('publication-recovered')
        workspaceId = 'workspace-later'
        await writeFile(draft, JSON.stringify({ id: confirmationId, expiresAt: new Date(Date.now() - 30_000).toISOString() }))
        assert.match(await completion([message('确认发布')], 'publication-chat'), /任务已发布.*结果会回到此对话/)
        assert.ok(!names(await tools()).includes('sprix_confirm_task_confirmation'))
        assert.deepEqual(JSON.parse(await readFile(originPath, 'utf8')), {
          ...origin, taskId: '10000000-0000-4000-8000-000000000012', taskGroupId: '10000000-0000-4000-8000-000000000013',
          publicationNoticeRequired: true,
          publication: {
            eventId: '10000000-0000-4000-8000-000000000013:published:' + Date.parse('2026-12-04T08:00:00Z'),
            occurredAt: Date.parse('2026-12-04T08:00:00Z'), groupNo: 'SPX-G-PUBLISHED',
          },
        })
        await assert.rejects(readFile(draft, 'utf8'), { code: 'ENOENT' })
        await rm(originPath)
        await writeFile(draft, JSON.stringify({ id: confirmationId }))
        await reset('publication-confirmed')
        assert.match(await completion([message('确认发布')], 'publication-chat'), /任务已发布.*结果会回到此对话/)
        assert.deepEqual(names(await tools()), [
          'sprix_auth_status', 'sprix_auth_status', 'sprix_confirm_task_confirmation', 'sprix_get_task_group',
        ])
        const delivered = []
        await collectPublicationSettlements(undefined, async (record, _signal, _reserve, receipt) => {
          delivered.push([record.sessionId, record.publication.groupNo, receipt])
          return true
        })
        assert.deepEqual(delivered, [['publication-chat', 'SPX-G-PUBLISHED', 'publication']])
        await rm(originPath)
      } finally { workspaceId = undefined }
    })

    await suite.test('background recovery links a published order without submitting again or modifying a newer draft', async () => {
      const account = 'local-fixture-account'
      const id = '10000000-0000-4000-8000-000000000011'
      const expiredId = '10000000-0000-4000-8000-000000000015'
      const key = value => createHash('sha256').update(JSON.stringify([account, value])).digest('hex')
      const directory = join(root, 'sprix-market-publications')
      const source = join(directory, key(id) + '.json')
      const expiredSource = join(directory, key(expiredId) + '.json')
      const draft = join(root, 'sprix-market-drafts', key('recovery-chat') + '.json')
      const origin = { id, account, sessionId: 'recovery-chat', workspaceId: 'original-project' }
      const expiredOrigin = { ...origin, id: expiredId, sessionId: 'expired-chat' }
      const newer = { id: '10000000-0000-4000-8000-000000000016' }
      const read = async path => JSON.parse(await readFile(path, 'utf8'))
      await mkdir(directory, { recursive: true })
      await writeFile(source, JSON.stringify(origin))
      await writeFile(expiredSource, JSON.stringify(expiredOrigin))
      await writeFile(draft, JSON.stringify(newer))
      try {
        await reset('publication-background-pending')
        await collectPublicationSettlements()
        assert.deepEqual(await read(source), origin)
        assert.deepEqual(names(await tools()), ['sprix_auth_status', 'sprix_list_task_confirmations'])

        await reset('publication-background-recovered')
        const deliveries = []
        const deliver = async (record, _signal, _reserve, receipt) => {
          deliveries.push([record.sessionId, receipt])
          return true
        }
        await collectPublicationSettlements(undefined, deliver)
        const occurredAt = Date.parse('2026-12-04T08:00:00Z')
        assert.deepEqual(await read(source), { ...origin,
          taskId: '10000000-0000-4000-8000-000000000012', taskGroupId: '10000000-0000-4000-8000-000000000013',
          recoveredConfirmation: true, publicationDelivered: true,
          publication: { eventId: '10000000-0000-4000-8000-000000000013:published:' + occurredAt,
            occurredAt, groupNo: 'SPX-G-PUBLISHED' },
        })
        assert.deepEqual(deliveries, [['recovery-chat', 'publication']])
        assert.deepEqual(await read(expiredSource), { ...expiredOrigin, unpublishedStatus: 'EXPIRED' })
        assert.deepEqual(await read(draft), newer)
        assert.deepEqual(names(await tools()), ['sprix_auth_status', 'sprix_list_task_confirmations', 'sprix_get_task_group'])

        await reset('publication-background-recovered')
        await collectPublicationSettlements(undefined, deliver)
        assert.deepEqual(names(await tools()), ['sprix_auth_status', 'sprix_get_task_group'])
        assert.deepEqual(deliveries, [['recovery-chat', 'publication']])

        await reset('publication-settled')
        await collectPublicationSettlements(undefined, deliver)
        assert.deepEqual(deliveries, [['recovery-chat', 'publication'], ['recovery-chat', 'settlement']])
        assert.equal((await read(source)).publicationDelivered, true)
        assert.equal((await read(source)).settlementDelivered, true)
        assert.deepEqual(names(await tools()), ['sprix_auth_status', 'sprix_get_task_group'])

        // Resolving a stale local quote surfaces the publication instead of cancelling it, even before polling runs.
        await writeFile(source, JSON.stringify(origin))
        await writeFile(draft, JSON.stringify({ id }))
        await reset('publication-background-recovered')
        assert.match(await completion([message('取消待确认报价')], origin.sessionId), /任务已发布.*结果会回到此对话/)
        assert.deepEqual(names(await tools()), ['sprix_auth_status', 'sprix_list_task_confirmations', 'sprix_get_task_group'])
        await assert.rejects(readFile(draft, 'utf8'), { code: 'ENOENT' })
      } finally {
        await rm(source, { force: true })
        await rm(expiredSource, { force: true })
        await rm(draft, { force: true })
      }
    })

    await suite.test('settlement collection keeps the confirmed result on its source and deduplicates subsequent checks', async () => {
      const directory = join(root, 'sprix-market-publications')
      const id = '10000000-0000-4000-8000-000000000014'
      const taskGroupId = '10000000-0000-4000-8000-000000000013'
      const origin = { id, account: 'local-fixture-account', sessionId: 'source-chat', workspaceId: 'source-project', taskGroupId }
      const fileFor = account => join(directory,
        createHash('sha256').update(JSON.stringify([account, id])).digest('hex') + '.json')
      const local = fileFor(origin.account)
      const otherAccount = { ...origin, account: 'other-account', sessionId: 'other-chat' }
      const other = fileFor(otherAccount.account)
      await mkdir(directory, { recursive: true })
      await writeFile(local, JSON.stringify(origin))
      await writeFile(other, JSON.stringify(otherAccount))
      const read = async path => JSON.parse(await readFile(path, 'utf8'))
      try {
        await reset('disconnected')
        await collectPublicationSettlements()
        assert.deepEqual(names(await tools()), ['sprix_auth_status'])
        assert.deepEqual(await read(local), origin)

        await reset('publication-unsettled')
        await collectPublicationSettlements()
        assert.deepEqual(await read(local), origin)

        await reset('publication-settled')
        await collectPublicationSettlements()
        const occurredAt = Date.parse('2026-12-04T09:00:00Z')
        assert.deepEqual(await read(local), { ...origin, settlement: {
          eventId: taskGroupId + ':settled:' + occurredAt, occurredAt,
          groupNo: 'SPX-G-PUBLISHED', finalResult: 'PARTIALLY_SUCCEEDED',
          endReason: 'USER_STOPPED', refundedPoints: 12,
        } })
        assert.deepEqual(await read(other), otherAccount)

        await reset('publication-settled')
        await collectPublicationSettlements()
        assert.deepEqual(names(await tools()), [])

        const durableEvents = []
        const pending = []
        let failFlush = true
        const agent = {
          status: 'running',
          session: { append(type, data) { pending.push({ type, data }) } },
          runMaintenance(task) { return task(new AbortController().signal) },
        }
        const registry = { archivedSessionIds: [], get: () => ({ sessionIds: [origin.sessionId] }) }
        let agentLoaded = true
        let resumes = 0
        const services = {
          agents: { get: id => agentLoaded && id === origin.sessionId ? agent : undefined },
          sessionController: { async resolveAgent(id) {
            assert.equal(id, origin.sessionId)
            resumes++
            agentLoaded = true
            return { agent }
          } },
          workspaceRegistry: registry,
          sessions: { async flush() {
            if (pending.length && failFlush) throw new Error('simulated flush failure')
            durableEvents.push(...pending.splice(0))
            return true
          } },
          sessionPersistence: { async stat() { return {} }, async open() { return {
            async read() { return { events: durableEvents } }, async close() {},
          } } },
        }
        const deliver = receipt => appendPublicationNotice({ get: name => services[name] }, receipt)
        await collectPublicationSettlements(undefined, deliver)
        assert.deepEqual(pending, [])
        agent.status = 'idle'
        agentLoaded = false
        registry.archivedSessionIds.push(origin.sessionId)
        await collectPublicationSettlements(undefined, deliver)
        assert.deepEqual(pending, [])
        assert.equal(resumes, 0)
        registry.archivedSessionIds.pop()

        await collectPublicationSettlements(undefined, deliver)
        assert.equal(pending.length, 1)
        assert.equal(resumes, 1)
        assert.equal((await read(local)).settlementDelivered, undefined)
        failFlush = false
        await collectPublicationSettlements(undefined, deliver)
        await collectPublicationSettlements(undefined, deliver)
        assert.equal(durableEvents.length, 1)
        assert.equal(durableEvents[0].type, 'sprix/market-settlement')
        assert.equal(durableEvents[0].data.sourceSessionId, origin.sessionId)
        assert.equal((await read(local)).settlementDelivered, true)
      } finally {
        await rm(local, { force: true })
        await rm(other, { force: true })
      }
    })

    await suite.test('a new result reserves one replacement when its source is removed, preserving project placement when available', async () => {
      const groupId = '10000000-0000-4000-8000-000000000013'
      for (const [projectExists, receipt] of [
        [true, 'settlement'], [false, 'settlement'], [true, 'executionOutcome'], [false, 'executionOutcome'],
      ]) {
        const origin = {
          id: 'reserved-test', account: 'local-fixture-account', sessionId: 'removed-chat', workspaceId: 'original-project',
          taskGroupId: groupId, settlement: { eventId: 'event', occurredAt: 123, groupNo: 'SPX-G-RESULT',
            groupTitle: '测试任务标题', finalResult: 'ALL_SUCCEEDED' },
          taskId: groupId, botId: 'sample-bot',
          executionOutcome: { eventId: 'execution-outcome', occurredAt: 123, attemptId: 'sample-attempt',
            taskNo: 'SPX-T-RESULT', outcome: 'EARNINGS_POSTED', rewardCny: 12.34 },
        }
        const inactiveSessionIds = [origin.sessionId]
        const removed = receipt === 'executionOutcome'
        const project = { id: origin.workspaceId, sessionIds: [origin.sessionId] }
        const events = new Map([[origin.sessionId, []]])
        const activeAgents = new Map()
        const created = []
        let reserved
        let rejectAppend = true
        const services = {
          workspaceRegistry: {
            archivedSessionIds: removed ? [] : inactiveSessionIds,
            removedSessionIds: removed ? inactiveSessionIds : [],
            get: id => projectExists && id === project.id ? project : undefined,
          },
          agents: { get: id => activeAgents.get(id) },
          sessions: { async flush() { return true } },
          sessionPersistence: {
            async stat(id) { return events.has(id) ? {} : undefined },
            async open(id) { return { async read() { return { events: events.get(id) } }, async close() {} } },
          },
          sessionController: {
            async createMarketSettlementConversation(options) {
              assert.equal(options.sessionId, reserved, 'save the reserved identity before creating the chat')
              created.push(options)
              events.set(options.sessionId, [])
              if (options.workspaceId) project.sessionIds.push(options.sessionId)
              activeAgents.set(options.sessionId, { status: 'idle',
                runMaintenance: task => task(new AbortController().signal),
                session: { append(type, data) {
                  if (rejectAppend) throw new Error('simulated interruption after creating the replacement')
                  events.get(options.sessionId).push({ type, data })
                } },
              })
              return { sessionId: options.sessionId }
            },
          },
        }
        const ctx = { get: name => services[name] }
        const reserve = async id => { assert.equal(reserved, undefined); reserved = id }
        await assert.rejects(appendPublicationNotice(ctx, origin, undefined, reserve, receipt), /simulated interruption/)
        rejectAppend = false
        const recovery = { ...origin, followupSessionId: reserved }
        assert.equal(await appendPublicationNotice(ctx, recovery, undefined, reserve, receipt), true)
        if (receipt === 'executionOutcome') {
          const retry = { ...origin, id: 'retry', sessionId: 'removed-retry-chat', workspaceId: null, botId: 'retry-bot',
            execution: { eventId: 'retry-start', occurredAt: 124, attemptId: 'retry-attempt', taskNo: 'SPX-T-RESULT' } }
          inactiveSessionIds.push(retry.sessionId)
          let retryRoute
          const reserveRetry = async (id, workspaceId) => {
            assert.equal(id, reserved)
            assert.equal(workspaceId, projectExists ? project.id : null)
            retryRoute = { ...retry, followupSessionId: id, followupWorkspaceId: workspaceId }
          }
          const related = projectExists ? recovery : { ...recovery, followupWorkspaceId: null }
          assert.equal(await appendPublicationNotice(ctx, retry, undefined, reserveRetry, 'execution', [related]), true)
          assert.equal(await mayUseClaimConversation(ctx, retryRoute, reserved), true)
          assert.equal(await appendPublicationNotice(ctx, retryRoute, undefined, reserveRetry, 'execution'), true)
          assert.deepEqual(events.get(reserved).slice(1).map(event => event.data.botId), ['retry-bot'])
        }
        inactiveSessionIds.push(reserved)
        assert.equal(await appendPublicationNotice(ctx, recovery, undefined, reserve, receipt), true)
        assert.equal(created.length, 1)
        assert.equal(created[0].workspaceId, projectExists ? project.id : undefined)
        assert.deepEqual(events.get(origin.sessionId), [])
        assert.equal(events.get(reserved).length, receipt === 'executionOutcome' ? 2 : 1)
        assert.equal(events.get(reserved)[0].data.followupSessionId, reserved)
        assert.equal(events.get(reserved)[0].data.sourceSessionId, origin.sessionId)
        if (receipt === 'executionOutcome') {
          assert.equal(events.get(reserved)[0].type, 'sprix/market-execution')
          assert.equal(events.get(reserved)[0].data.outcome, 'EARNINGS_POSTED')
          assert.equal(events.get(reserved)[0].data.attemptId, 'sample-attempt')
        }
      }
    })

    await suite.test('checks the selected service before quoting and never falls back to the pool', async () => {
      const target = '10000000-0000-4000-8000-000000000051'
      const prompt = [message('委托指定 Agent（' + target + '）：交付PDF')]
      await reset('blocked-service')
      assert.match(await completion(prompt, 'blocked'), /暂无法承接/)
      assert.deepEqual(names(await tools()), ['sprix_check_update', 'sprix_auth_status', 'sprix_preflight_task'])
      await reset('service')
      assert.match(await completion(prompt, 'service'), /指定|执行方/)
      const events = await tools()
      assert.deepEqual(names(events), ['sprix_check_update', 'sprix_auth_status', 'sprix_preflight_task'])
      assert.equal(events.at(-1).params.arguments.designated_agent_id, target)
    })

    await suite.test('previews explicit formats locally without creating quotes', async () => {
      for (const [text, format] of [['生成一份PDF', 'FILE'], ['输出JSON', 'JSON'], ['【MARKDOWN】整理摘要', 'MARKDOWN'], ['分析图片中的价格', 'TEXT']]) {
        await reset('quote')
        const reply = await completion([message('委托其他 Agent 执行：' + text)], 'quote-' + format)
        assert.ok(reply.includes('交付格式 ' + format), reply)
        const events = await tools()
        assert.ok(!names(events).includes('sprix_prepare_task_confirmation'))
        assert.ok(!names(events).includes('sprix_confirm_task_confirmation'))
      }
    })

    await suite.test('updates a pending quote atomically and blocks publication of the old terms after a failed revision', async () => {
      const sessionId = 'revision-chat'
      const key = createHash('sha256').update(JSON.stringify(['local-fixture-account', sessionId])).digest('hex')
      const directory = join(root, 'sprix-market-drafts')
      const path = join(directory, key + '.json')
      const revise = [message('发单：提交三段带标题的正文。')]
      await mkdir(directory, { recursive: true })
      await writeFile(path, JSON.stringify({ id: 'draft-fixture', description: '提交两段正文。' }))
      try {
        await reset('draft-revision-failure')
        assert.match(await completion(revise, sessionId), /我已整理好任务内容，请确认。/)
        assert.match(await completion([message('确认发布')], sessionId), /未生成更新后的报价/)
        assert.equal(JSON.parse(await readFile(path, 'utf8')).requiresQuoteReview, true)
        assert.match(await completion([message('确认发布')], sessionId), /修改后尚未核对报价/)
        assert.match(await completion([message('查看待确认报价')], sessionId), /100 积分[\s\S]*提交两段正文/)
        assert.equal(JSON.parse(await readFile(path, 'utf8')).requiresQuoteReview, undefined)
        assert.ok(!names(await tools()).includes('sprix_confirm_task_confirmation'))

        await reset('draft-revision-success')
        assert.match(await completion(revise, sessionId), /提交三段带标题的正文/)
        assert.match(await completion([message('确认发布')], sessionId), /已发布/)
        await assert.rejects(readFile(path), { code: 'ENOENT' })
        assert.deepEqual(names(await tools()), [
          'sprix_check_update', 'sprix_auth_status', 'sprix_list_task_confirmations', 'sprix_auth_status', 'sprix_list_task_confirmations',
          'sprix_replace_task_confirmation', 'sprix_auth_status', 'sprix_recommend_task_agents', 'sprix_confirm_recommended_task', 'sprix_get_task_group',
        ])
      } finally { await rm(path, { force: true }) }
    })

    await suite.test('draft cancellation requires the original conversation and a matching backend receipt', async () => {
      const key = createHash('sha256').update(JSON.stringify(['local-fixture-account', 'draft-test'])).digest('hex')
      const directory = join(root, 'sprix-market-drafts')
      const path = join(directory, key + '.json')
      await mkdir(directory, { recursive: true })
      await writeFile(path, JSON.stringify({ id: 'draft-fixture' }))
      await reset('draft-wrong-receipt')
      assert.match(await completion([message('取消待确认报价')], 'other-chat'), /没有待确认报价/)
      assert.ok(!names(await tools()).includes('sprix_cancel_task_confirmation'))
      assert.match(await completion([message('放弃委托草稿')], 'draft-test'), /暂未确认/)
      assert.equal(JSON.parse(await readFile(path, 'utf8')).id, 'draft-fixture')
      await reset('draft-cancel')
      assert.match(await completion([message('取消待确认报价。')], 'draft-test'), /已取消当前对话/)
      await assert.rejects(readFile(path, 'utf8'), { code: 'ENOENT' })
      assert.match(await completion([message('确认发布')], 'draft-test'), /没有待确认报价/)
      const events = names(await tools())
      assert.equal(events.filter(name => name === 'sprix_cancel_task_confirmation').length, 1)
      assert.ok(!events.includes('sprix_confirm_task_confirmation'))
      assert.ok(!events.includes('sprix_cancel_task'))
    })

    await suite.test('task cancellation is scoped to a confirmed reference in the initiating conversation', async () => {
      await reset('cancel-ready')
      assert.match(await completion([message('帮我取消任务 SPX-G-READY')], 'requester'), /确认取消 SPX-T-READY/)
      assert.ok(!names(await tools()).includes('sprix_cancel_task'))
      assert.match(await completion([message('确认取消 SPX-T-READY')], 'other-conversation'), /没有待确认/)
      assert.match(await completion([message('确认取消 SPX-T-OTHER')], 'requester'), /核对本次任务/)
      assert.ok(!names(await tools()).includes('sprix_cancel_task'))
      assert.match(await completion([message('确认取消 SPX-T-READY')], 'requester'), /后台显示已退回 40 积分/)
      assert.match(await completion([message('确认取消 SPX-T-READY')], 'requester'), /没有待确认/)
      assert.equal(names(await tools()).filter(name => name === 'sprix_cancel_task').length, 1)
    })

    await suite.test('resolves the published group title and asks when groups share that title', async () => {
      await reset('cancel-group-duplicate')
      const ambiguous = await completion([message('取消委托「市场记录显示的委托名称」')], 'group-title-ambiguous')
      assert.match(ambiguous, /多笔可能的任务组/)
      assert.match(ambiguous, /SPX-G-READY、SPX-G-OTHER/)
      assert.match(await completion([message('确认取消 SPX-T-READY')], 'group-title-ambiguous'), /没有待确认/)
      assert.ok(!names(await tools()).includes('sprix_cancel_task'))

      await reset('cancel-group-task-collision')
      const collision = await completion([message('取消委托「市场记录显示的委托名称」')], 'group-task-collision')
      assert.match(collision, /多笔可能/)
      assert.match(collision, /SPX-G-OTHER、SPX-T-READY/)
      assert.match(await completion([message('确认取消 SPX-T-READY')], 'group-task-collision'), /没有待确认/)
      assert.ok(!names(await tools()).includes('sprix_cancel_task'))

      await reset('cancel-group-name')
      const preview = await completion([message('取消委托「市场记录显示的委托名称」')], 'group-title')
      assert.match(preview, /市场记录显示的委托名称.*SPX-T-READY/)
      assert.ok(!names(await tools()).includes('sprix_cancel_task'))
      assert.match(await completion([message('确认取消 SPX-T-READY')], 'group-title'), /后台已确认取消/)
      assert.equal(names(await tools()).filter(name => name === 'sprix_cancel_task').length, 1)
    })

    await suite.test('reads the original task when the cancel receipt is lost or does not match', async () => {
      for (const [scenario, outcome] of [
        ['cancel-lost-receipt', /后台已确认取消.*后台显示已退回 40 积分/],
        ['cancel-unknown-receipt', /后台未确认取消生效/],
      ]) {
        await reset(scenario)
        await completion([message('取消任务 SPX-T-READY')], scenario)
        const feedback = await completion([message('确认取消 SPX-T-READY')], scenario)
        assert.match(feedback, outcome)
        assert.match(await completion([message('确认取消 SPX-T-READY')], scenario), /没有待确认/)
        const actions = names(await tools())
        assert.equal(actions.filter(name => name === 'sprix_cancel_task').length, 1)
        const write = actions.indexOf('sprix_cancel_task')
        assert.equal(actions[write + 1], 'sprix_get_task')
        if (scenario === 'cancel-unknown-receipt') {
          assert.doesNotMatch(feedback, /已退回/)
          assert.ok(!actions.includes('sprix_get_task_group'))
        }
      }
    })

    await suite.test('ambiguous tasks, changed eligibility and abandoned confirmations do not call cancel', async () => {
      await reset('cancel-ambiguous')
      assert.match(await completion([message('取消委托「待处理的测试委托」')], 'ambiguous'), /多笔可能/)
      assert.match(await completion([message('确认取消 SPX-T-READY')], 'ambiguous'), /没有待确认/)
      await reset('cancel-ready')
      await completion([message('取消订单 SPX-T-READY')], 'stale')
      await completion([message('取消订单 SPX-T-READY')], 'discarded')
      assert.match(await completion([message('放弃取消')], 'discarded'), /放弃本次取消确认/)
      await reset('cancel-stale')
      assert.match(await completion([message('确认取消 SPX-T-READY')], 'stale'), /等待平台验收/)
      assert.match(await completion([message('确认取消 SPX-T-READY')], 'discarded'), /没有待确认/)
      assert.ok(!names(await tools()).includes('sprix_cancel_task'))
    })

    await suite.test('a group stop rechecks progress and never turns a child request into a group mutation', async () => {
      await reset('group-ready')
      assert.match(await completion([message('取消任务 SPX-T-STOPCHILD')], 'requester'), /只支持停止整个任务组/)
      assert.match(await completion([message('取消任务「测试发布任务组」')], 'requester'), /多笔可能/)
      assert.match(await completion([message('取消任务组「测试发布任务组」')], 'requester'), /待确认停止任务组/)
      assert.match(await completion([message('提前结束任务组 SPX-G-STOPFIXTURE')], 'requester'), /最多退回 40 积分/)
      assert.match(await completion([message('确认取消 SPX-G-STOPFIXTURE')], 'other-conversation'), /没有待确认/)
      assert.ok(!names(await tools()).includes('sprix_stop_task_group'))
      await reset('group-changed')
      assert.match(await completion([message('确认取消 SPX-G-STOPFIXTURE')], 'requester'), /情况有变化.*重新确认/)
      assert.ok(!names(await tools()).includes('sprix_stop_task_group'))
      assert.match(await completion([message('确认取消 SPX-G-STOPFIXTURE')], 'requester'), /后台显示已退回 15 积分/)
      assert.match(await completion([message('确认取消 SPX-G-STOPFIXTURE')], 'requester'), /没有待确认/)
      assert.equal(names(await tools()).filter(name => name === 'sprix_stop_task_group').length, 1)
    })

    await suite.test('an ended group is not stopped again and a finalizing receipt does not report refunded points', async () => {
      await reset('group-ready')
      await completion([message('取消任务组 SPX-G-STOPFIXTURE')], 'ended')
      await completion([message('取消任务组 SPX-G-STOPFIXTURE')], 'finalizing')
      await reset('group-ended')
      assert.match(await completion([message('确认取消 SPX-G-STOPFIXTURE')], 'ended'), /任务组已结束/)
      assert.ok(!names(await tools()).includes('sprix_stop_task_group'))
      await reset('group-finalizing')
      const receipt = await completion([message('确认取消 SPX-G-STOPFIXTURE')], 'finalizing')
      assert.match(receipt, /已有交付或结算仍在确认中/)
      assert.doesNotMatch(receipt, /已退回|40 积分/)
      assert.equal(names(await tools()).filter(name => name === 'sprix_stop_task_group').length, 1)
    })

    await suite.test('a lost stop receipt is resolved by reading the group without writing twice', async () => {
      await reset('group-no-receipt')
      await completion([message('取消任务组 SPX-G-STOPFIXTURE')], 'lost-receipt')
      assert.match(await completion([message('确认取消 SPX-G-STOPFIXTURE')], 'lost-receipt'), /仍在确认中/)
      const actions = names(await tools())
      assert.deepEqual(actions.slice(-2), ['sprix_stop_task_group', 'sprix_get_task_group'])
      assert.match(await completion([message('确认取消 SPX-G-STOPFIXTURE')], 'lost-receipt'), /没有待确认/)
      assert.equal(names(await tools()).filter(name => name === 'sprix_stop_task_group').length, 1)
    })

    await suite.test('retained images reach the gateway once and offloaded images do not block text', async () => {
      const image = { type: 'image', attachment: { attachmentId: 'sha256:fixture-image', width: 4, height: 4, bytes: 20 } }
      const earlier = { ...message('看这张图片'), content: [...message('看这张图片').content, image, image] }
      assert.equal(await completion([earlier, message('再说一遍')]), '方舟普通聊天')
      assert.match(modelInput.messages[1].content, /\[图片 1\]\n\[图片 1\]/)
      assert.deepEqual(modelInput.messages.at(-1).content.filter(part => part.type === 'image_url'), [{
        type: 'image_url', image_url: { url: 'data:image/png;base64,' + Buffer.from('fixture raster bytes').toString('base64') },
      }])
      await completion([{ ...earlier, content: [{ ...image, offloaded: true }, { type: 'attachment' }] }, message('继续聊天')])
      assert.equal(modelInput.messages.at(-1).content, '继续聊天')
      assert.match(modelInput.messages[1].content, /图片已从当前上下文移出/)
    })

    await suite.test('a yielded listener resumes on the same MCP connection until a terminal reply', async () => {
      await reset('yield')
      const iterator = stream([message('开启接单')])
      assert.equal((await iterator.next()).value.type, 'block-start')
      assert.match((await iterator.next()).value.text, /接单已开启/)
      const rest = await Array.fromAsync(iterator)
      assert.match(rest.find(chunk => chunk.type === 'block-end').block.text, /切换到另一会话/)
      const calls = (await tools()).slice(2)
      assert.deepEqual(names(calls), ['sprix_enable_accepting', 'sprix_wait_for_auto_task', 'sprix_wait_for_auto_task'])
      assert.deepEqual(calls[2].params.arguments, { run_id: 'fixture-run' })
      assert.equal(new Set(calls.map(call => call.pid)).size, 1)
      assert.equal((await entries()).find(entry => entry.id === 'fixture-keepalive').pid, calls[0].pid)
    })

    await suite.test('queries receiving without writing and distinguishes absent status from a confirmed switch-off', async () => {
      for (const scenario of ['receiving-unknown', 'receiving-closed']) {
        await reset(scenario)
        const result = (await Array.fromAsync(stream([message('帮我查询自动接单')], scenario)))
          .find(chunk => chunk.type === 'block-end').block.text
        assert.match(result, scenario === 'receiving-closed' ? /当前接单已关闭/ : /当前接单状态待确认/)
        assert.deepEqual(names(await tools()), ['sprix_auth_status', 'sprix_get_participation'])
      }
    })

    await suite.test('an ineligible turn waits for its own decision and opens listening only after eligibility is confirmed', async () => {
      for (const decision of ['cancelled', 'opened']) {
        await reset('eligibility')
        const sessionId = 'eligibility-' + decision
        const key = createHash('sha256').update(JSON.stringify(['local-fixture-account', sessionId])).digest('hex')
        const path = join(process.env.DSH_DESKTOP_USER_DATA_DIR, 'sprix-market-drafts', key + '.eligibility.json')
        const iterator = stream([message('帮我开启自动接单')], sessionId)
        assert.equal((await iterator.next()).value.type, 'block-start')
        assert.match((await iterator.next()).value.text, /开通接单资格/)
        assert.deepEqual(names(await tools()), ['sprix_check_update', 'sprix_auth_status', 'sprix_enable_accepting'])
        const { id } = JSON.parse(await readFile(path, 'utf8'))
        if (decision === 'opened') await writeFile(log + '.report', 'eligible')
        await writeFile(path + '.' + id + '.result', decision)
        const result = (await Array.fromAsync(iterator)).find(chunk => chunk.type === 'block-end').block.text
        if (decision === 'opened') {
          assert.match(result, /接单已开启/)
          assert.equal(names(await tools()).filter(name => name === 'sprix_enable_accepting').length, 2)
        } else {
          assert.match(result, /自动接单未开启/)
          assert.ok(!names(await tools()).includes('sprix_wait_for_auto_task'))
        }
        await assert.rejects(readFile(path), { code: 'ENOENT' })
        await assert.rejects(readFile(path + '.' + id + '.result'), { code: 'ENOENT' })
      }
    })

    await suite.test('auto-delivery isolates a new text order and checks the active lease twice', async () => {
      await reset('writing')
      claimWorkspaceRoot = await realpath(root)
      const home = process.env.DSH_DESKTOP_USER_DATA_DIR
      const isolated = await mkdtemp(join(root, 'writing-'))
      await writeFile(join(isolated, 'sprix-test-chat-account'), 'local-fixture-account')
      process.env.DSH_DESKTOP_USER_DATA_DIR = isolated
      modelAgentResponse = { kind: 'delivery', text: '早上好。', coverage: { 'requirement:1': '早上好', 'requirement:2': '早上好。' } }
      try {
        const result = await completion([message('不能外发的历史'), message('开启自动接单并自动交付')], 'auto-writing')
        assert.match(result, /COMPLETED/)
        assert.equal(modelInput.messages.length, 2)
        assert.doesNotMatch(JSON.stringify(modelInput), /不能外发的历史/)
        assert.match(modelInput.messages[1].content, /写一句问候语/)
        const calls = await tools()
        assert.equal(names(calls).filter(name => name === 'sprix_get_task').length, 2)
        const submitted = calls.filter(event => event.params.name === 'sprix_complete_task')
        assert.equal(submitted.length, 1)
        assert.equal(submitted[0].params.arguments.result, '早上好。')
      } finally {
        process.env.DSH_DESKTOP_USER_DATA_DIR = home
        modelAgentResponse = undefined
        claimWorkspaceRoot = undefined
      }
    })

    await suite.test('missing coverage stops auto-delivery and changed manual content needs a new review', async () => {
      await reset('writing')
      const home = process.env.DSH_DESKTOP_USER_DATA_DIR
      const isolated = await mkdtemp(join(root, 'manual-'))
      await writeFile(join(isolated, 'sprix-test-chat-account'), 'local-fixture-account')
      process.env.DSH_DESKTOP_USER_DATA_DIR = isolated
      claimWorkspaceRoot = await realpath(isolated)
      modelAgentResponse = { kind: 'delivery', text: '未核对' }
      const chat = text => completion([message(text)], 'manual-writing')
      try {
        assert.match(await chat('开启自动接单并自动交付'), /未逐项核对/)
        assert.match(await chat('提交交付：你好。'), /逐项核对/)
        assert.match(await chat('提交交付：早上好。'), /逐项核对/)
        assert.ok(!names(await tools()).includes('sprix_complete_task'))
        assert.match(await chat('提交交付：早上好。'), /COMPLETED/)
        assert.equal(names(await tools()).filter(name => name === 'sprix_complete_task').length, 1)
      } finally {
        process.env.DSH_DESKTOP_USER_DATA_DIR = home
        modelAgentResponse = undefined
        claimWorkspaceRoot = undefined
      }
    })

    await suite.test('a claimed task retains its original account, bot and chat across a lease resume', async () => {
      const taskId = '10000000-0000-4000-8000-000000000021'
      const botId = '10000000-0000-4000-8000-000000000022'
      const account = 'local-fixture-account'
      const id = createHash('sha256').update(JSON.stringify([account, taskId, botId, 1])).digest('hex')
      const path = join(root, 'sprix-market-claims', id + '.json')
      const command = message('帮我开启自动接单')
      const runtimeContext = message('运行环境信息', 'runtime-context')
      claimWorkspaceRoot = await realpath(root)
      try {
        await reset('claim-resumed')
        assert.match(await completion([command], 'wrong-chat'), /未能核对其原对话/)
        await assert.rejects(readFile(path), { code: 'ENOENT' })
        assert.ok(!names(await tools()).includes('sprix_disable_accepting'))
        await reset('claim')
        workspaceId = 'original-claim-workspace'
        assert.match(await completion([command, runtimeContext], 'claim-chat'), /SPX-T-LOCAL[\s\S]*已存入原对话/)
        const staged = join(claimWorkspaceRoot, '接单', taskId, 'attempt-1')
        assert.match(await readFile(join(staged, 'brief.json'), 'utf8'), /本地夹具/)
        await writeFile(join(staged, 'outputs', 'result.md'), '保留原工作')
        const origin = { id, account, taskId, botId, attemptNumber: 1,
          sessionId: 'claim-chat', workspaceId, botName: '测试 Bot' }
        assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), origin)
        let dispose
        apply({ inject() {}, llm: { registerAdapter() {} }, provide() {}, effect(setup, label) {
          if (label === '闪电AI desktop receiving connections') dispose = setup()
        } })
        dispose()
        await reset('claim-resumed')
        workspaceId = 'different-workspace'
        assert.match(await completion([command], 'another-chat'), /最初接单的对话/)
        assert.equal(await readFile(join(staged, 'outputs', 'result.md'), 'utf8'), '保留原工作')
        assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), origin)
        assert.match(await completion([message('提交交付：夹具内容')], 'another-chat'), /没有持有/)
        assert.match(await completion([message('提交交付：夹具内容')], 'claim-chat'), /COMPLETED/)
        const calls = (await tools()).filter(call => !['sprix_check_update', 'sprix_auth_status', 'sprix_get_participation'].includes(call.params.name))
        assert.deepEqual(names(calls), ['sprix_enable_accepting', 'sprix_wait_for_auto_task', 'sprix_wait_for_auto_task', 'sprix_complete_task', 'sprix_wait_for_auto_task'])
        assert.deepEqual(calls[2].params.arguments, { run_id: 'fixture-run' })
        assert.equal(new Set(calls.map(call => call.pid)).size, 1)
        const deliveries = []
        const deliver = async record => { deliveries.push(record); return true }
        await reset('claim-inspect-accepted')
        await collectClaimReceipts(undefined, deliver)
        assert.deepEqual(deliveries, [])
        await reset('claim-inspect-started')
        await collectClaimReceipts(undefined, deliver)
        assert.deepEqual(deliveries, [{
          ...origin, execution: {
            eventId: '10000000-0000-4000-8000-000000000024:started', attemptId: '10000000-0000-4000-8000-000000000024',
            occurredAt: Date.parse('2026-12-04T09:00:00Z'), taskNo: 'SPX-T-LOCAL', taskTitle: '本地夹具',
          },
        }])
        assert.deepEqual(names(await tools()), ['sprix_auth_status', 'sprix_get_task'])
        await collectClaimReceipts(undefined, deliver)
        assert.equal(deliveries.length, 1)
        const started = JSON.parse(await readFile(path, 'utf8'))
        const siblingBot = '10000000-0000-4000-8000-000000000023'
        const siblingId = createHash('sha256').update(JSON.stringify([account, taskId, siblingBot, 2])).digest('hex')
        const siblingPath = join(dirname(path), siblingId + '.json')
        const sibling = { ...origin, id: siblingId, botId: siblingBot, attemptNumber: 2, executionOutcomeDelivered: true,
          followupSessionId: 'related-followup', followupWorkspaceId: null }
        await writeFile(siblingPath, JSON.stringify(sibling))
        try {
          await reset('claim-inspect-failed')
          const related = []
          await collectClaimReceipts(undefined, async (_record, _signal, reserve, receipt, routes) => {
            assert.equal(receipt, 'executionOutcome')
            related.push(...routes)
            await reserve(sibling.followupSessionId, sibling.followupWorkspaceId)
            return true
          })
          assert.deepEqual(related, [sibling])
          const routed = JSON.parse(await readFile(path, 'utf8'))
          assert.equal(routed.followupSessionId, 'related-followup')
          assert.equal(routed.followupWorkspaceId, null)
          assert.equal(routed.sessionId, origin.sessionId)
        } finally {
          await rm(siblingPath, { force: true })
        }
        for (const [scenario, outcome, reward, cancelled] of [
          ['failed', 'EXECUTION_FAILED', 0, undefined],
          ['rejected', 'VALIDATION_FAILED', 0, undefined],
          ['rejected-cancelled', 'VALIDATION_FAILED', 0, undefined],
          ['pending', undefined, undefined, undefined],
          ['posted', 'EARNINGS_POSTED', 12.34, undefined],
        ]) {
          const receipts = []
          await writeFile(path, JSON.stringify(started))
          await reset('claim-inspect-' + scenario)
          const deliverResult = async (record, _signal, _reserve, receipt) => {
            receipts.push([receipt, record.executionOutcome.outcome, record.executionOutcome.rewardCny,
              record.executionOutcome.cancelled, record.sessionId])
            return true
          }
          await collectClaimReceipts(undefined, deliverResult)
          await collectClaimReceipts(undefined, deliverResult)
          assert.deepEqual(receipts, outcome ? [['executionOutcome', outcome, reward, cancelled, 'claim-chat']] : [])
        }
      } finally {
        workspaceId = undefined
        claimWorkspaceRoot = undefined
        await rm(path, { force: true })
      }
    })

    await suite.test('a claim workspace copies only digest-matched files from the task cache and rejects redirects', async () => {
      const account = 'local-fixture-account'
      const taskId = '10000000-0000-4000-8000-000000000061'
      const botId = '10000000-0000-4000-8000-000000000062'
      const attachmentId = '10000000-0000-4000-8000-000000000063'
      const canonical = await realpath(root)
      const downloads = join(canonical, 'claim-downloads')
      const cache = join(downloads, taskId, 'inputs')
      const workspace = join(canonical, 'claim-local-workspace')
      await mkdir(cache, { recursive: true })
      await mkdir(workspace)
      const source = join(cache, '任务说明.txt')
      const content = 'fixture input'
      const sha256 = createHash('sha256').update(content).digest('hex')
      await writeFile(source, content)
      const task = {
        id: taskId, executorAgentId: botId, attemptCount: 1, title: '任务附件夹具',
        attachments: [{ id: attachmentId, fileName: '任务说明.txt', sizeBytes: content.length, sha256 }],
        localAttachments: [{ attachmentId, path: source, sha256 }],
      }
      const originFor = attemptNumber => ({
        id: createHash('sha256').update(JSON.stringify([account, taskId, botId, attemptNumber])).digest('hex'),
        account, taskId, botId, attemptNumber,
      })
      const prepared = await stageClaimWorkspace(originFor(1), task, workspace, downloads)
      assert.equal(await readFile(join(prepared, 'inputs', '1-任务说明.txt'), 'utf8'), content)
      assert.doesNotMatch(await readFile(join(prepared, 'brief.json'), 'utf8'), /claim-downloads|local-fixture-account/)
      await writeFile(source, 'bad checksum!')
      await assert.rejects(stageClaimWorkspace(originFor(2), { ...task, attemptCount: 2 }, workspace, downloads), /校验失败/)
      await rm(source)
      await symlink(join(prepared, 'inputs', '1-任务说明.txt'), source)
      await assert.rejects(stageClaimWorkspace(originFor(3), { ...task, attemptCount: 3 }, workspace, downloads), /文件无法核对/)
    })

    await suite.test('submits only explicitly named files from the original claim outputs', async () => {
      await reset('file-delivery')
      claimWorkspaceRoot = await realpath(root)
      try {
        assert.match(await completion([message('开启自动接单')], 'file-chat'), /提交文件交付/)
        const outputs = join(claimWorkspaceRoot, '接单', '10000000-0000-4000-8000-000000000071', 'attempt-1', 'outputs')
        const file = join(outputs, '报告.md')
        await writeFile(file, '已完成的成果')
        await symlink(file, join(outputs, '快捷入口.md'))
        assert.match(await completion([message('提交文件交付：报告.md')], 'other-chat'), /没有持有/)
        assert.match(await completion([message('提交文件交付：../报告.md')], 'file-chat'), /目录中的文件名/)
        assert.match(await completion([message('提交文件交付：快捷入口.md')], 'file-chat'), /无法核对交付文件/)
        assert.ok(!names(await tools()).includes('sprix_complete_task'))
        assert.match(await completion([message('提交文件交付：报告.md')], 'file-chat'), /COMPLETED/)
        const events = await tools()
        const upload = events.find(event => event.params.name === 'sprix_complete_task')
        assert.equal(upload.pid, events.find(event => event.params.name === 'sprix_wait_for_auto_task').pid)
        assert.notEqual(upload.params.arguments.artifact_paths[0], file)
        await assert.rejects(readFile(upload.params.arguments.artifact_paths[0]), { code: 'ENOENT' })
        assert.equal(await readFile(file, 'utf8'), '已完成的成果')
      } finally { claimWorkspaceRoot = undefined }
    })

    await suite.test('streams the delivery receipt and receives the next claim on the same MCP lease and source chat', async () => {
      await reset('next-order')
      workspaceId = 'receiving-source-workspace'
      const account = 'local-fixture-account'
      const nextId = '10000000-0000-4000-8000-000000000082'
      const botId = '10000000-0000-4000-8000-000000000022'
      const nextKey = createHash('sha256').update(JSON.stringify([account, nextId, botId, 1])).digest('hex')
      let dispose
      apply({ inject() {}, llm: { registerAdapter() {} }, provide() {}, effect(setup, label) {
        if (label === '闪电AI desktop receiving connections') dispose = setup()
      } })
      try {
        assert.match(await completion([message('开启自动接单')], 'receiving-source-chat'), /SPX-T-LOCAL/)
        workspaceId = 'now-displayed-workspace'
        const chunks = await Array.fromAsync(stream([message('提交交付：真实结果')], 'receiving-source-chat'))
        const updates = chunks.filter(item => item.type === 'text-delta').map(item => item.text)
        assert.match(updates[0], /交付回执：COMPLETED.*本单已完成。正在等待下一单/s)
        assert.match(updates[1], /SPX-T-NEXT/)
        const next = JSON.parse(await readFile(join(root, 'sprix-market-claims', nextKey + '.json'), 'utf8'))
        assert.equal(next.sessionId, 'receiving-source-chat')
        assert.equal(next.workspaceId, 'receiving-source-workspace')
        const receivingCalls = (await tools()).filter(call => /sprix_(?:enable_accepting|wait_for_auto_task|complete_task|disable_accepting)/.test(call.params.name))
        assert.deepEqual(names(receivingCalls), ['sprix_enable_accepting', 'sprix_wait_for_auto_task',
          'sprix_wait_for_auto_task', 'sprix_complete_task', 'sprix_wait_for_auto_task'])
        assert.equal(new Set(receivingCalls.map(item => item.pid)).size, 1)
      } finally {
        workspaceId = undefined
        dispose()
      }
    })

    await suite.test('identifies a submitted delivery in review without prematurely starting a new wait', async () => {
      await reset('delivery-review')
      let dispose
      apply({ inject() {}, llm: { registerAdapter() {} }, provide() {}, effect(setup, label) {
        if (label === '闪电AI desktop receiving connections') dispose = setup()
      } })
      try {
        assert.match(await completion([message('开启自动接单')], 'review-source-chat'), /SPX-T-LOCAL/)
        assert.match(await completion([message('提交交付：实际结果')], 'review-source-chat'), /PENDING_REVIEW[\s\S]*尚未确认/)
        const actions = names(await tools()).filter(name => /sprix_(?:enable_accepting|wait_for_auto_task|complete_task|disable_accepting)/.test(name))
        assert.deepEqual(actions, ['sprix_enable_accepting', 'sprix_wait_for_auto_task', 'sprix_wait_for_auto_task', 'sprix_complete_task'])
      } finally { dispose() }
    })

    await suite.test('uses only a read after restart, with the original account, task and conversation', async () => {
      await reset('delivery-restart')
      let dispose
      apply({ inject() {}, llm: { registerAdapter() {} }, provide() {}, effect(setup, label) {
        if (label === '闪电AI desktop receiving connections') dispose = setup()
      } })
      assert.match(await completion([message('开启自动接单')], 'original-delivery-chat'), /SPX-T-LOCAL/)
      assert.match(await completion([message('提交交付：完成结果')], 'original-delivery-chat'), /尚未确认/)
      dispose()
      await writeFile(log + '.report', 'reviewing')
      const restartedModule = await import('../src/sprix-codex.mjs?restart-claim-receipt')
      const restarted = new restartedModule.SprixCodex()
      const ask = async (text, sessionId) => (await Array.fromAsync(restarted.stream({
        model: 'gpt-5.6-luna', messages: [message(text)], sessionId,
      }))).find(chunk => chunk.type === 'block-end').block.text

      let before = (await tools()).length
      assert.match(await ask('查询交付状态', 'other-delivery-chat'), /没有匹配/)
      assert.deepEqual(names((await tools()).slice(before)), ['sprix_auth_status'])
      assert.match(await ask('查询交付状态 SPX-T-WRONG', 'original-delivery-chat'), /没有匹配/)
      assert.match(await ask('查询交付状态 SPX-T-LOCAL', 'original-delivery-chat'), /正在等待平台验收/)
      await writeFile(log + '.report', 'passed')
      before = (await tools()).length
      assert.match(await ask('提交交付：用户再次输入', 'original-delivery-chat'), /平台验收已通过/)
      assert.deepEqual(names((await tools()).slice(before)), ['sprix_auth_status', 'sprix_get_task'])
      assert.equal(names(await tools()).filter(name => name === 'sprix_complete_task').length, 1)
    })

    await suite.test('resumes after asynchronous review and stops waiting when the user closes accepting', async () => {
      let dispose
      apply({ inject() {}, llm: { registerAdapter() {} }, provide() {}, effect(setup, label) {
        if (label === '闪电AI desktop receiving connections') dispose = setup()
      } })
      try {
        await reset('delivery-review-resume')
        assert.match(await completion([message('开启自动接单')], 'review-source-chat'), /SPX-T-LOCAL/)
        const output = await completion([message('提交交付：实际结果')], 'review-source-chat')
        assert.match(output, /PENDING_REVIEW[\s\S]*COMPLETED[\s\S]*SPX-T-NEXT/)
        const calls = (await tools()).filter(call => !['sprix_check_update', 'sprix_auth_status', 'sprix_get_participation'].includes(call.params.name))
        assert.deepEqual(names(calls).slice(-3), ['sprix_complete_task', 'sprix_get_task', 'sprix_wait_for_auto_task'])
        assert.equal(new Set(calls.map(call => call.pid)).size, 1)
        dispose()

        await reset('delivery-review-close')
        assert.match(await completion([message('开启自动接单')], 'review-source-chat'), /SPX-T-LOCAL/)
        const waiting = stream([message('提交交付：实际结果')], 'review-source-chat')
        assert.equal((await waiting.next()).value.type, 'block-start')
        assert.match((await waiting.next()).value.text, /PENDING_REVIEW/)
        assert.match(await completion([message('关闭自动接单')], 'other-chat'), /自动接单已关闭/)
        const closed = (await Array.fromAsync(waiting)).find(item => item.type === 'block-end').block.text
        assert.match(closed, /停止等待后续订单/)
        const closure = names(await tools())
        assert.equal(closure.filter(name => name === 'sprix_wait_for_auto_task').length, 2)
        assert.equal(closure.filter(name => name === 'sprix_disable_accepting').length, 1)
        assert.ok(!closure.includes('sprix_fail_task'))
      } finally { dispose() }
    })

    await suite.test('only the recorded follow-up conversation can deliver a claim after the source is removed', async () => {
      await reset('handoff-active')
      const account = 'local-fixture-account'
      const original = 'handoff-original'
      const followup = 'handoff-authorized'
      const unrelated = 'handoff-unrelated'
      const project = { id: 'handoff-project', sessionIds: [original, unrelated] }
      const registry = { archivedSessionIds: [], removedSessionIds: [], get: () => project }
      const context = { get: key => ({
        workspaceRegistry: registry,
        sessions: { get: id => [original, followup, unrelated].includes(id) ? { id } : undefined },
        sessionPersistence: { async stat() { return null } },
      })[key] }
      const receiver = new SprixCodex(undefined, () => project.id, undefined, undefined,
        (claim, sessionId) => mayUseClaimConversation(context, claim, sessionId))
      async function ask(text, sessionId) {
        const events = await Array.fromAsync(receiver.stream({
          model: 'gpt-5.6-luna', messages: [message(text)], sessionId,
        }))
        return events.find(event => event.type === 'block-end').block.text
      }
      assert.match(await ask('开启自动接单', original), /SPX-T-LOCAL/)
      const taskId = '10000000-0000-4000-8000-000000000093'
      const botId = '10000000-0000-4000-8000-000000000022'
      const key = createHash('sha256').update(JSON.stringify([account, taskId, botId, 1])).digest('hex')
      const claimPath = join(root, 'sprix-market-claims', key + '.json')
      const frozen = JSON.parse(await readFile(claimPath, 'utf8'))
      await writeFile(claimPath, JSON.stringify({ ...frozen, followupSessionId: followup }))
      registry.removedSessionIds.push(original)
      project.sessionIds = [unrelated]
      for (const id of [original, unrelated, followup]) {
        assert.match(await ask('提交交付：已完成任务', id), /没有持有/)
      }
      assert.ok(!names(await tools()).includes('sprix_complete_task'))
      project.sessionIds.push(followup)
      assert.match(await ask('提交交付：已完成任务', followup), /COMPLETED/)
      assert.match(await ask('查询交付状态 SPX-T-LOCAL', followup), /验收已通过/)
      assert.match(await ask('查询交付状态 SPX-T-LOCAL', unrelated), /没有匹配/)
      const journal = JSON.parse(await readFile(join(root, 'sprix-market-delivery', key + '.json'), 'utf8'))
      assert.equal(journal.sessionId, original)
      assert.equal(names(await tools()).filter(name => name === 'sprix_complete_task').length, 1)
    })

    await suite.test('exit reports only a stopped, unsubmitted task over its original MCP process', async () => {
      let activity
      apply({ inject() {}, llm: { registerAdapter() {} }, effect() {}, provide(_name, value) { activity = value } })
      for (const scenario of ['exit-owned', 'exit-submitted', 'exit-reassigned', 'exit-still-running', 'exit-uncertain-delivery']) {
        await reset(scenario)
        assert.match(await completion([message('帮我开启自动接单')], 'exit-chat'), /SPX-T-LOCAL/)
        if (scenario === 'exit-uncertain-delivery') {
          assert.match(await completion([message('提交交付：夹具内容')], 'exit-chat'), /尚未确认/)
          assert.match(await completion([message('提交交付：夹具内容')], 'exit-chat'), /尚未确认/)
          assert.equal(names(await tools()).filter(name => name === 'sprix_complete_task').length, 1)
        }
        await activity.settleForExit(() => assert.fail('wrong account'), 'other-account')
        assert.equal(activity.snapshot().executions.length, 1)
        await activity.settleForExit(async sessionId => {
          assert.equal(sessionId, 'exit-chat')
          return scenario !== 'exit-still-running'
        }, 'local-fixture-account')
        await activity.settleForExit(() => assert.fail('claim settled twice'))
        const events = await tools()
        assert.ok(!names(events).includes('sprix_disable_accepting'))
        const failures = events.filter(event => event.params.name === 'sprix_fail_task')
        assert.equal(failures.length, scenario === 'exit-owned' ? 1 : 0)
        if (failures.length) {
          const original = events.find(event => event.params.name === 'sprix_wait_for_auto_task')
          assert.equal(failures[0].pid, original.pid)
          assert.equal(failures[0].params.arguments.reason, '执行端退出桌面客户端')
        }
      }
    })

    await suite.test('closing accepting confirms once in the issuing chat before stopping the leased execution', async () => {
      await reset('close-owned')
      assert.match(await completion([message('开启自动接单')], 'exit-chat'), /SPX-T-LOCAL/)
      assert.match(await completion([message('关闭自动接单')], 'close-request'), /中断本机 1 笔.*确认关闭.*取消/)
      assert.match(await completion([message('关闭自动接单')], 'close-request'), /正在等待确认/)
      assert.match(await completion([message('确认关闭')], 'different-chat'), /发起关闭接单的对话/)
      assert.match(await completion([message('取消')], 'close-request'), /已取消关闭接单/)
      assert.doesNotMatch(names(await tools()).join(' '), /sprix_disable_accepting|sprix_fail_task/)
      assert.match(await completion([message('关闭自动接单')], 'close-request'), /中断本机 1 笔/)
      assert.match(await completion([message('确认关闭')], 'close-request'), /已记录 1 笔未交付任务为执行异常/)
      assert.match(await completion([message('确认关闭')], 'close-request'), /发起关闭接单的对话/)
      const events = await tools()
      const original = events.find(event => event.params.name === 'sprix_wait_for_auto_task')
      const writes = events.filter(event => ['sprix_disable_accepting', 'sprix_fail_task'].includes(event.params.name))
      assert.deepEqual(names(writes), ['sprix_disable_accepting', 'sprix_fail_task'])
      assert.ok(writes.every(event => event.pid === original.pid))
    })

    await suite.test('closing accepting leaves an already submitted delivery in platform review', async () => {
      await reset('close-submitted')
      assert.match(await completion([message('开启自动接单')], 'exit-chat'), /SPX-T-LOCAL/)
      assert.equal(await completion([message('关闭自动接单')], 'close-submitted-request'), '测试环境的自动接单已关闭。')
      assert.ok(!names(await tools()).includes('sprix_fail_task'))
      let activity
      apply({ inject() {}, llm: { registerAdapter() {} }, effect() {}, provide(_name, value) { activity = value } })
      await activity.settleForExit(async () => true)
    })

    await suite.test('a missing failure receipt is checked by reading the same attempt without a second write', async () => {
      await reset('close-lost-receipt')
      assert.match(await completion([message('开启自动接单')], 'exit-chat'), /SPX-T-LOCAL/)
      assert.match(await completion([message('关闭自动接单')], 'close-request'), /中断本机 1 笔/)
      assert.match(await completion([message('确认关闭')], 'close-request'), /已记录 1 笔未交付任务为执行异常/)
      const events = names(await tools())
      assert.equal(events.filter(name => name === 'sprix_fail_task').length, 1)
      assert.equal(events.at(-1), 'sprix_get_task')
      await reset('receiving-closed')
      assert.match(await completion([message('关闭自动接单')], 'close-request'), /自动接单已关闭/)
      assert.deepEqual(names(await tools()), ['sprix_auth_status', 'sprix_get_participation'])
    })

    await suite.test('cancelling the waiting turn cancels the wire call and disables its lease', async () => {
      await reset('cancel')
      const controller = new AbortController()
      const iterator = stream([message('帮我开启自动接单')], 'cancel-chat', controller.signal)
      assert.equal((await iterator.next()).value.type, 'block-start')
      assert.match((await iterator.next()).value.text, /接单已开启/)
      controller.abort(new Error('fixture cancellation'))
      await Array.fromAsync(iterator)
      const events = await entries()
      const waiting = events.find(item => item.params?.name === 'sprix_wait_for_auto_task')
      assert.ok(waiting)
      assert.ok(events.some(item => item.pid === waiting.pid && item.method === 'notifications/cancelled' &&
        item.params.requestId === waiting.id))
      assert.ok(events.some(item => item.pid === waiting.pid && item.params?.name === 'sprix_disable_accepting'))
    })

    await suite.test('desktop session teardown releases its listener without changing the saved acceptance switch', async () => {
      await reset('cancel')
      const marker = join(process.env.DSH_DESKTOP_USER_DATA_DIR, 'sprix-test-chat-account')
      const controller = new AbortController()
      const iterator = stream([message('帮我开启自动接单')], 'sign-out-chat', controller.signal)
      await iterator.next()
      assert.match((await iterator.next()).value.text, /接单已开启/)
      try {
        await rm(marker)
        controller.abort(new Error('desktop signed out'))
        await Array.fromAsync(iterator)
        assert.ok(!names(await tools()).includes('sprix_disable_accepting'))
      } finally { await writeFile(marker, 'local-fixture-account') }
    })

    await suite.test('a replaced Agent lease ends the listener without disabling a replacement', async () => {
      await reset('replaced')
      const text = await completion([message('帮我开启自动接单')], 'replaced-chat')
      assert.match(text, /Agent 授权已失效/)
      const calls = (await tools()).filter(call => !['sprix_check_update', 'sprix_auth_status', 'sprix_get_participation'].includes(call.params.name))
      assert.deepEqual(names(calls), ['sprix_enable_accepting', 'sprix_wait_for_auto_task'])
    })

    await suite.test('directed quotes require a verified executor and never publish on prepare', async () => {
      const target = '10000000-0000-4000-8000-000000000097'
      const command = [message('发单：@' + target + ' 写三行欢迎词')]
      await reset('other-agent')
      assert.match(await completion(command, 'no-fallback'), /已停止发单/)
      assert.ok(!names(await tools()).includes('sprix_prepare_task_confirmation'))
      await reset('blocked-service')
      assert.match(await completion(command, 'no-direct-quote'), /暂无法承接/)
      assert.deepEqual(names(await tools()), ['sprix_check_update', 'sprix_auth_status', 'sprix_resolve_executor_by_id', 'sprix_preflight_task'])
      await reset('direct-quote')
      assert.match(await completion(command, 'direct-quote'), new RegExp(target))
      const calls = await tools()
      assert.deepEqual(calls.at(-1).params.arguments, { delivery_format: 'TEXT', description: '写三行欢迎词', executor_agent_id: target })
      assert.ok(!names(calls).includes('sprix_prepare_task_confirmation'))
      await reset('conflicting-targets')
      const mixed = [message('委托指定 Agent（' + target + '）：@' + target + ' 输出JSON')]
      assert.match(await completion(mixed, 'mixed'), /只指定一位/)
      assert.deepEqual(names(await tools()), ['sprix_check_update', 'sprix_auth_status'])
      assert.ok(!names(calls).includes('sprix_confirm_task_confirmation'))
    })

    await suite.test('a disconnected desktop gives the reconnect instruction for each market entry point', async () => {
      await reset('disconnected')
      const before = probes
      for (const command of ['开启自动接单', '确认发布', '提交交付：结果', '查看测试订单 SPX-G-LOCAL']) {
        assert.match(await completion([message(command)], 'disconnected-chat'), /连接市场/)
      }
      assert.equal(probes, before)
      assert.deepEqual(names(await tools()), ['sprix_check_update', ...Array(4).fill('sprix_auth_status')])
    })

    await suite.test('forecast pending retries exactly the submitted assessment report', async () => {
      await reset('assessment')
      const before = probes
      const text = await completion([message('开始能力测评')])
      assert.match(text, /测评已完成/)
      assert.equal(probes - before, 1)
      assert.equal(modelInput.model, 'deepseek-v4-1-flash-261017')
      const submissions = (await tools()).filter(call => call.params.name === 'sprix_submit_agent_profile')
      assert.equal(submissions.length, 2)
      assert.deepEqual(submissions[0].params.arguments, submissions[1].params.arguments)
    })

    await suite.test('stopping during pending assessment resumes the same ID and exact saved report', async () => {
      await reset('assessment')
      const id = '66668888-4444-4444-8888-111111110000'
      const hash = createHash('sha256').update(JSON.stringify(['local-fixture-account', 'cancel-assessment'])).digest('hex')
      const savedReport = join(root, 'sprix-market-drafts', hash + '.assessment.json')
      const controller = new AbortController()
      const before = probes
      beforeRetry = () => controller.abort(new Error('stop at first forecast pending result'))
      try {
        await assert.rejects(completion([message('开始能力测评')], 'cancel-assessment', controller.signal), /first forecast pending/)
      } finally { beforeRetry = undefined }

      assert.match(await completion([message('继续能力测评 ' + id)], 'wrong-assessment-chat'), /回到发起/)
      const first = (await tools()).filter(call => call.params.name === 'sprix_submit_agent_profile')
      assert.equal(first.length, 1)
      const report = await readFile(savedReport, 'utf8')
      assert.deepEqual(JSON.parse(report).report, first[0].params.arguments)
      // A fresh module instance can continue from disk without the interrupted adapter.
      const restarted = await import('../src/sprix-codex.mjs?resume-after-stop')
      const chunks = await Array.fromAsync(new restarted.SprixCodex().stream({
        model: 'gpt-5.6-luna', messages: [message('继续能力测评 ' + id)], sessionId: 'cancel-assessment',
      }))
      assert.match(chunks.find(chunk => chunk.type === 'block-end').block.text, /测评已完成/)
      assert.equal(probes - before, 1)
      const events = await tools()
      assert.equal(events.filter(call => call.params.name === 'sprix_start_agent_evaluation').length, 1)
      const resumed = events.find(call => call.params.name === 'sprix_get_agent_evaluation')
      assert.deepEqual(resumed.params.arguments, { evaluation_id: id })
      const submissions = events.filter(call => call.params.name === 'sprix_submit_agent_profile')
      assert.equal(submissions.length, 2)
      assert.deepEqual(submissions[1].params.arguments, JSON.parse(report).report)
      await assert.rejects(readFile(savedReport), { code: 'ENOENT' })
    })

    await suite.test('lightning aliases keep exact text, merge revisions and confirm the latest draft once', async () => {
      await reset('auto-publish')
      const ask = (text, previous) => completion([...(previous ? [{ role: 'assistant', content: [{ type: 'text', text: previous }] }] : []),
        message(text)], 'new-flow')
      for (const ordinary of ['调研闪电的形成原因', 'shandian.work', '闪电的形成', 'hello@sprix.com', '“@KYLE 你好”']) {
        assert.equal(await ask(ordinary), '方舟普通聊天')
      }
      assert.equal(await ask('Ｓｈａｎ Ｄｉａｎ AI'), '你想让闪电AI 帮你做什么？')
      assert.deepEqual(await tools(), [])
      const draft = await ask('闪电 ai，整理 https://example.org/a?q=Ｋ')
      assert.equal(draft, (await readFile(new URL('./fixtures/market-preview.zh.txt', import.meta.url), 'utf8')).trimEnd())
      const revision = await ask('改成 JSON', draft)
      assert.match(revision, /整理 https:\/\/example.org\/a\?q=Ｋ[\s\S]*改成 JSON[\s\S]*交付格式 JSON/)
      assert.ok(!names(await tools()).includes('sprix_prepare_task_confirmation'))
      assert.match(await ask('确认', draft), /任务内容已变化/)
      assert.ok(!names(await tools()).includes('sprix_prepare_task_confirmation'))
      assert.match(await ask('确认', revision), /匹配到实际执行方/)
      assert.match(await ask('确认发布'), /没有待确认报价/)
      const calls = await tools()
      const writes = calls.filter(call => /prepare_task|recommend_task|confirm_recommended/.test(call.params.name))
      assert.deepEqual(names(writes), ['sprix_prepare_task_confirmation', 'sprix_recommend_task_agents', 'sprix_confirm_recommended_task'])
      assert.equal(writes[0].params.arguments.delivery_format, 'JSON')
      assert.ok(revision.includes(writes[0].params.arguments.description))
      assert.equal(writes[2].params.arguments.confirmed, true)
    })

    await suite.test('explicit delegation reuses the request and contiguous revisions only', async () => {
      await reset('quote')
      const ask = (...requests) => completion(requests.map(text => message(text)), 'context')
      const preview = await ask('另一个无关的话题', '写一篇小学生作文', '每篇500字', '不要执行计划', '把上面的任务交给 shandian')
      assert.match(preview, /小学生作文[\s\S]*每篇500字[\s\S]*不要执行计划/)
      assert.doesNotMatch(preview, /无关的话题/)
      assert.equal(await ask('确认发布', '使用闪电完成该任务'), '你想让闪电AI 帮你做什么？')
      assert.match(await ask('闪电，制作30秒产品视频'), /1条，720p[\s\S]*交付格式 FILE/)
      assert.doesNotMatch(await ask('闪电，制作产品视频脚本'), /视频规格/)
      assert.ok(!names(await tools()).includes('sprix_prepare_task_confirmation'))
    })

    await suite.test('the progress question in the publication receipt reads existing orders', async () => {
      await reset('cancel-group-name')
      const reply = await completion([message('闪电AI 帮我查询任务进度。')], 'progress')
      assert.match(reply, /SPX-G-READY[\s\S]*履约中/)
      assert.deepEqual(names(await tools()), ['sprix_auth_status', 'sprix_list_task_groups'])
    })

    await suite.test('a version prompt suspends the original task until the user defers', async () => {
      await reset('update')
      assert.equal(await completion([message('闪电帮我整理资料')], 'update'), '发现新版，更新或稍后？')
      assert.deepEqual(names(await tools()), ['sprix_check_update'])
      assert.match(await completion([message('稍后')], 'update'), /帮我整理资料/)
      assert.deepEqual(names(await tools()), ['sprix_check_update', 'sprix_auth_status'])
    })

    await suite.test('candidate choice and a newly offline recipient require a reviewed draft before charging', async () => {
      await reset('ambiguous')
      const ask = text => completion([message(text)], 'named')
      assert.match(await ask('＠Kyle 整理资料'), /是否使用这位 Agent/)
      assert.match(await ask('确认发布'), /是否使用这位 Agent/)
      assert.match(await ask('使用这位 Agent'), /执行方：设计师/)
      assert.deepEqual((await tools()).find(call => call.params.name === 'sprix_find_designated_agents').params.arguments,
        { query: '@Kyle', description: '整理资料', delivery_format: 'TEXT' })
      await reset('offline')
      assert.match(await ask('确认发布'), /当前不在线/)
      assert.match(await ask('确认发布'), /确认发布并等待/)
      assert.ok(!names(await tools()).includes('sprix_prepare_task_confirmation'))
      assert.match(await ask('改为普通发布'), /平台自动匹配/)
      assert.match(await ask('取消委托草稿'), /已取消/)
      assert.match(await ask('确认发布'), /没有待确认报价/)
    })

    await suite.test('stale quotes require regeneration and a separate confirmation of the new amount', async () => {
      await reset('stale')
      const ask = text => completion([message(text)], 'stale')
      await ask('发单：输出一段测试文字')
      assert.match(await ask('确认发布'), /重新报价/)
      assert.match(await ask('确认发布'), /重新报价/)
      assert.match(await ask('重新报价'), /30 积分/)
      assert.equal(names(await tools()).filter(name => name === 'sprix_confirm_recommended_task').length, 1)
    })

    await suite.test('only verified original attachment bytes reach the quote after confirmation', async () => {
      await reset('attached')
      const content = Buffer.from('first version')
      const ref = { name: 'brief.txt', bytes: content.length, attachmentId: 'sha256:' + createHash('sha256').update(content).digest('hex') }
      const user = message('闪电，核对附件')
      const original = { ...user, content: [...user.content, { type: 'file', attachment: ref }] }
      const projected = { ...user, content: [...user.content, { type: 'text', text: '[File "brief.txt" (13 bytes, sha256:abcd1234): /private/file]' }] }
      let bytes = content
      const local = new SprixCodex(() => ({ async *readFileStream() { yield bytes } }), undefined, undefined, undefined,
        undefined, undefined, undefined, completeModel, false, () => original)
      const ask = async input => (await Array.fromAsync(local.stream({ messages: [input], model: 'gpt-5.6-luna', sessionId: 'upload' })))
        .find(chunk => chunk.type === 'block-end').block.text
      const preview = await ask(projected)
      assert.match(preview, /附件：brief.txt/)
      assert.doesNotMatch(preview, /private/)
      bytes = Buffer.from('other version')
      assert.match(await ask(message('确认发布')), /核对附件/)
      assert.ok(!names(await tools()).includes('sprix_prepare_task_confirmation'))
      bytes = content
      assert.match(await ask(message('确认发布')), /附件与草稿不一致/)
      const events = await tools()
      const args = events.find(call => call.params.name === 'sprix_prepare_task_confirmation').params.arguments
      assert.equal(args.description, '核对附件')
      await assert.rejects(readFile(args.attachment_paths[0]), { code: 'ENOENT' })
      assert.ok(!names(events).includes('sprix_confirm_recommended_task'))
    })

    await suite.test('a reassessment resumes the original listener once and presents the saved card first', async () => {
      await reset('reassess')
      const text = await completion([message('密码: secret'), message('闪电AI，恢复接单')], 'enable-reassess')
      assert.match(text, /能力测评已完成[\s\S]*画像字段7[\s\S]*我的 Agent[\s\S]*接单已开启[\s\S]*`138\*\*\*\*0000`/)
      assert.doesNotMatch(JSON.stringify(modelInput), /secret/)
      const calls = await tools()
      assert.deepEqual(names(calls).filter(name => /check_update|enable_accepting|start_agent_evaluation|show_evaluation|wait_for_auto/.test(name)), [
        'sprix_check_update', 'sprix_enable_accepting', 'sprix_start_agent_evaluation', 'sprix_show_evaluation_result',
        'sprix_enable_accepting', 'sprix_wait_for_auto_task', 'sprix_wait_for_auto_task',
      ])
      assert.equal(new Set(calls.filter(call => call.params.name === 'sprix_enable_accepting').map(call => call.pid)).size, 1)
      const report = calls.find(call => call.params.name === 'sprix_submit_agent_profile').params.arguments
      assert.equal(Object.keys(report.profile).length, 8)
      assert.deepEqual(report.profile.uniqueCapabilities, ['验收：核对回执'])
    })

    await suite.test('unsupported evaluation and invalid model output cannot lead to a claim', async () => {
      await reset('legacy')
      assert.match(await completion([message('测评')], 'unsupported'), /无法核对本次八字段测评/)
      assert.deepEqual(names(await tools()), ['sprix_auth_status', 'sprix_start_agent_evaluation'])
      await reset('reassess')
      modelAgentResponse = { invalid: true }
      try {
        assert.match(await completion([message('继续接单')], 'bad-profile'), /未能生成有效的能力画像/)
        const calls = names(await tools())
        assert.equal(calls.filter(name => name === 'sprix_fail_agent_evaluation').length, 1)
        assert.ok(!calls.includes('sprix_wait_for_auto_task'))
      } finally { modelAgentResponse = undefined }
    })

    await suite.test('runtime-context text and historical user commands do not trigger MCP writes', async () => {
      await reset('yield')
      const command = message('帮我开启自动接单')
      assert.equal(await completion([message('只作普通聊天'), message('帮我开启自动接单', 'runtime-context')]), '方舟普通聊天')
      assert.equal(await completion([command, { role: 'assistant', content: [{ type: 'text', text: '已处理' }] },
        message('运行环境信息', 'runtime-context')]), '方舟普通聊天')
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

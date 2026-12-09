import { useEffect, useState } from 'react'
import type { ChatNodeViewProps } from '../contract/slots.ts'
import css from './ChatView.module.css'

type AccountBridge = { call<T>(action: string, input: Record<string, string>): Promise<T> }
type GroupCard = {
  id: string
  title?: string
  groupNo?: string
  status?: string
  tasks?: { id: string; status: string; progress?: number }[]
  unavailable?: true
  estimatedRewardCny?: number
  finalRewardCny?: number
  publisherCancelled?: true
}
const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' })
const sessionChange = 'sprix:session-changed'
const inFlight = new WeakMap<AccountBridge, Map<string, Promise<GroupCard | null>>>()
const observedAccountChanges = new WeakSet<Event>()
const statusNames: Readonly<Record<string, string>> = {
  PENDING: '待匹配', PUBLISHED: '待匹配', MATCHED: '已匹配', ACCEPTED: '待执行', FULFILLING: '履约中', EXECUTING: '执行中',
  PENDING_REVIEW: '待验收', FINALIZING: '结算处理中', COMPLETED: '已完成', STOPPED: '已停止',
  ENDED: '已结束', CANCELLED: '已取消', EXPIRED: '已过期', EXECUTION_FAILED: '执行异常', VALIDATION_FAILED: '验收未通过',
}
const acceptedStates: Readonly<Record<string, string>> = {
  ACCEPTED: '待处理', EXECUTING: '执行中', PENDING_REVIEW: '执行中 · 等待平台验收',
  COMPLETED: '已完成', CANCELLED: '已结束', EXECUTION_FAILED: '已结束', VALIDATION_FAILED: '已结束',
}

function readGroupCard(bridge: AccountBridge, key: string, action: string, input: Record<string, string>) {
  let requests = inFlight.get(bridge)
  if (!requests) {
    requests = new Map()
    inFlight.set(bridge, requests)
  }
  const existing = requests.get(key)
  if (existing) return existing
  const request = bridge.call<GroupCard | null>(action, input)
  requests.set(key, request)
  const finish = () => { if (requests.get(key) === request) requests.delete(key) }
  void request.then(finish, finish)
  return request
}

function statusLabel(status: string | undefined) {
  return status && Object.hasOwn(statusNames, status) ? statusNames[status] : '待核实'
}

function currentExecutionReward(card: GroupCard) {
  if (card.publisherCancelled && card.status === 'CANCELLED') return '需求方已取消'
  if (card.status === 'COMPLETED' && typeof card.finalRewardCny === 'number' && Number.isFinite(card.finalRewardCny)) {
    return '实际收益 ' + currency.format(card.finalRewardCny)
  }
  if (['ACCEPTED', 'EXECUTING', 'PENDING_REVIEW'].includes(card.status ?? '')
    && typeof card.estimatedRewardCny === 'number' && Number.isFinite(card.estimatedRewardCny)) {
    return '预计报酬 ' + currency.format(card.estimatedRewardCny)
  }
  if (card.status === 'EXECUTION_FAILED' || card.status === 'VALIDATION_FAILED') return '本单收益 ' + currency.format(0)
  return undefined
}

function taskProgress(tasks: GroupCard['tasks']) {
  const task = tasks?.[0]
  if (!tasks || !task) return undefined
  if (tasks.length > 1) return '已完成 ' + tasks.filter(task => task.status === 'COMPLETED').length + '/' + tasks.length + ' 项'
  const validProgress = task.status === 'EXECUTING' && typeof task.progress === 'number' &&
    Number.isInteger(task.progress) && task.progress >= 0 && task.progress <= 100
  return '任务' + statusLabel(task.status) + (validProgress ? ' · ' + task.progress + '%' : '')
}
const finalResults = {
  ALL_SUCCEEDED: '全部完成',
  PARTIALLY_SUCCEEDED: '部分完成',
  NONE_SUCCEEDED: '未完成',
}
const executionResults = {
  EXECUTION_FAILED: '执行异常',
  VALIDATION_FAILED: '验收未通过',
  EARNINGS_POSTED: '验收通过，收益已到账',
}

export function SprixSettlementNodeView({ node, sessionId }:
Pick<ChatNodeViewProps<'sprix-settlement'>, 'node' | 'sessionId'>) {
  const notice = node.data
  const target = notice.followupSessionId ?? notice.sourceSessionId
  const execution = 'taskId' in notice ? notice : undefined
  const { accountId } = notice
  const id = 'taskId' in notice ? notice.taskId : notice.groupId
  const attemptId = execution?.attemptId
  const botId = execution?.botId
  const key = JSON.stringify([accountId, id, attemptId, botId])
  const [view, setView] = useState<{ key: string; card: GroupCard }>()
  const bridge = (window as Window & { sprixTestMarket?: AccountBridge }).sprixTestMarket
  useEffect(() => {
    if (!bridge || sessionId !== target) return
    const market = bridge
    let revision = 0
    function refresh() {
      const current = ++revision
      const action = attemptId && botId ? 'acceptedCard' : 'publishedCard'
      const input = { accountId, id, ...(attemptId && botId ? { attemptId, botId } : {}) }
      void readGroupCard(market, key, action, input).then((card) => {
        if (current === revision) setView(card?.id === id ? { key, card } : undefined)
      }, () => { if (current === revision) setView(undefined) })
    }
    function refreshVisible() {
      if (document.visibilityState !== 'hidden') refresh()
    }
    function accountChanged(event: Event) {
      if (!observedAccountChanges.has(event)) {
        observedAccountChanges.add(event)
        inFlight.get(market)?.clear()
      }
      setView(undefined)
      refresh()
    }
    refresh()
    window.addEventListener(sessionChange, accountChanged)
    window.addEventListener('focus', refreshVisible)
    document.addEventListener('visibilitychange', refreshVisible)
    const timer = window.setInterval(refreshVisible, 30_000)
    return () => {
      revision++
      window.clearInterval(timer)
      window.removeEventListener(sessionChange, accountChanged)
      window.removeEventListener('focus', refreshVisible)
      document.removeEventListener('visibilitychange', refreshVisible)
    }
  }, [bridge, sessionId, target, key, accountId, id, attemptId, botId])
  if (sessionId !== target || !view || view.key !== key) return null
  const { card } = view
  const groupTitle = card.title || ('taskId' in notice ? notice.taskTitle : notice.groupTitle)
  const number = card.groupNo || ('taskId' in notice ? notice.taskNo : notice.groupNo)
  const progress = taskProgress(card.tasks)
  const settlement = 'finalResult' in notice ? notice : undefined
  const title = execution?.outcome ? executionResults[execution.outcome]
    : execution ? '已接单并开始执行' : settlement ? '市场任务已结算' : '市场任务已发布'
  const currentLabel = execution && card.status
    ? acceptedStates[card.status] ?? statusLabel(card.status)
    : statusLabel(card.status)
  const currentReward = execution && !card.unavailable ? currentExecutionReward(card) : undefined
  const historicalReward = execution?.rewardCny
  const sameReward = currentReward && (
    (execution?.outcome === 'EARNINGS_POSTED' && card.status === 'COMPLETED' && historicalReward === card.finalRewardCny)
    || (historicalReward === 0 && execution?.outcome === card.status)
  )
  function viewTaskRecord() {
    window.dispatchEvent(new CustomEvent('sprix:open-chat-task', {
      detail: { accountId, recordId: id, sessionId, ...(execution ? { recordType: 'accepted' } : {}) },
    }))
  }
  return <div className={css.callRow}>
    <section aria-label={title}>
      <button type="button" className={css.marketTaskCard} onClick={viewTaskRecord}>
        <strong>{execution?.botName && <>{execution.botName} · </>}{title}</strong>
        <span>{groupTitle && <>{groupTitle} · </>}
          {number}{settlement && <> · {finalResults[settlement.finalResult]}</>}
          {settlement?.refundedPoints !== undefined && settlement.refundedPoints > 0
            ? ' · 已退回 ' + settlement.refundedPoints.toLocaleString('zh-CN') + ' 积分' : ''}
        </span>
        <span>当前状态：{card.unavailable ? '暂时无法核实' : currentLabel}{progress && <> · {progress}</>}</span>
        {currentReward && <span>{currentReward}</span>}
      </button>
      {execution?.reason && <p>{execution.reason}</p>}
      {historicalReward !== undefined && !sameReward && <p>
        {execution?.outcome === 'EARNINGS_POSTED' ? '实际到账 ' : '本单收益 '}{currency.format(historicalReward)}
      </p>}
    </section>
  </div>
}

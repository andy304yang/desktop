/** Quit-time inspection of interruptible work and armed scheduled reminders for the Electron shell. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-workspace'
import type {} from '@deepseek-ai/dsh-schedule'
import { setTimeout as delay } from 'node:timers/promises'
import { hasDesktopActiveTasks } from './update-tasks.ts'

type SprixReceivingSnapshot = {
  readonly managementSessions: readonly string[]
  readonly executions: readonly { readonly sessionId: string; readonly id: string }[]
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    sprixReceivingActivity: {
      snapshot(): SprixReceivingSnapshot
      settleForExit(stopSession: (sessionId: string) => Promise<boolean>, accountId?: string): Promise<void>
    }
  }
}

export async function settleDesktopReceivingForExit(ctx: Context, accountId?: string): Promise<void> {
  await ctx.get('sprixReceivingActivity')?.settleForExit(async sessionId => {
    const agents = ctx.get('agents')
    const jobs = ctx.get('jobs')
    if (!agents || !jobs) return false
    const agent = agents.list().find(candidate => candidate.id === sessionId)
    if (!agent) return false
    if (agent.status === 'running') agent.cancel({ kind: 'user' })
    const ownedJobs = () => jobs.list(agent.id).filter(job => job.owner === agent.id)
    for (const job of ownedJobs()) {
      if (job.status === 'running') jobs.kill(job.id, agent.id, 'desktop exiting')
    }
    const stillRunning = () => agent.status === 'running'
      || ownedJobs().some(job => job.status === 'running' || job.status === 'stopping')
    const deadline = performance.now() + 1500
    while (stillRunning() && performance.now() < deadline) await delay(25)
    return !stillRunning()
  }, accountId)
}

/** What quitting the Host now would affect. */
export interface DesktopQuitInspection {
  /** Work the shared update-restart check also counts: running agents, queued messages, live jobs. */
  readonly activeTasks: boolean
  /** A loaded session holds a scheduled reminder whose timer is armed in this process. */
  readonly scheduledTasks: boolean
  readonly sprixWork?: { readonly localTasks: number; readonly marketExecutions: number }
}

function countSprixWork(ctx: Context, snapshot: SprixReceivingSnapshot): NonNullable<DesktopQuitInspection['sprixWork']> {
  const liveAgents = ctx.agents.list()
  const management = new Set(snapshot.managementSessions)
  const marketSessions = new Set(snapshot.executions.map(execution => execution.sessionId))
  const local = new Set<string>()
  const independentJobs = new Set<string>()
  for (const agent of liveAgents) {
    if (agent.status === 'running' && !management.has(agent.id) && !marketSessions.has(agent.id)) {
      local.add(agent.id)
    }
  }
  for (const owner of [undefined, ...liveAgents.map(agent => agent.id)]) {
    for (const job of ctx.jobs.list(owner)) {
      if (job.status !== 'running' && job.status !== 'stopping') continue
      const sessionId = job.owner ?? owner
      if (sessionId === undefined) independentJobs.add(job.id)
      else if (!marketSessions.has(sessionId)) local.add(sessionId)
    }
  }
  return {
    localTasks: local.size + independentJobs.size,
    marketExecutions: new Set(snapshot.executions.map(execution => execution.id)).size,
  }
}

/**
 * Register the quit inspector on the owning Host context.
 * @param ctx - Booted Desktop profile context; disposal makes the inspector reject.
 * @returns Inspector reporting active tasks together with armed reminders of the loaded sessions
 *   (the `schedule` family of `workspace/session-activity`); reminders in sessions that were never
 *   loaded during this run cannot fire and are not counted.
 */
export function installDesktopQuitInspection(ctx: Context): () => Promise<DesktopQuitInspection> {
  let stopped = false
  ctx.effect(() => () => { stopped = true })
  return async () => {
    if (stopped) throw new Error('desktop quit: Host is stopping')
    const agents = ctx.get('agents')
    const jobs = ctx.get('jobs')
    if (agents === undefined || jobs === undefined) throw new Error('desktop quit: task services are unavailable')
    const liveAgents = agents.list()
    const receiving = ctx.get('sprixReceivingActivity')?.snapshot()
    const sprixWork = receiving === undefined ? undefined : countSprixWork(ctx, receiving)
    const activeTasks = sprixWork === undefined
      ? hasDesktopActiveTasks(liveAgents, jobs)
      : sprixWork.localTasks > 0 || sprixWork.marketExecutions > 0
    let scheduledTasks = false
    for (const agent of liveAgents) {
      const activity = await ctx.waterfall('workspace/session-activity', { sessionId: agent.id }, () => Promise.resolve([]))
      if (activity.some(entry => entry.kind === 'schedule')) { scheduledTasks = true; break }
    }
    return { activeTasks, scheduledTasks, ...(sprixWork === undefined ? {} : { sprixWork }) }
  }
}

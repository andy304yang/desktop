/** Per-turn authorization for native desktop file reads. */
import type { Context } from '@deepseek-ai/cordis'
import { FsError, type FsTarget } from '@deepseek-ai/dsh-fs'
import type { Session, UserMessage } from '@deepseek-ai/dsh-session'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-attachment'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type {} from '@deepseek-ai/dsh-user-approval'

interface ReadExecution {
  readonly agent?: Agent
  readonly signal: AbortSignal
  readonly name: string
  readonly callId: ToolCallId
}

/** Shared access checks for the desktop's native file and search tools. */
export class DesktopReadAccess {
  private readonly active = new WeakMap<Session, Set<string>>()

  constructor(private readonly ctx: Context) {
    ctx.on('session/event', (session, event) => {
      if (event.type === 'turn/start') this.active.set(session, new Set())
      else if (event.type === 'turn/end') this.active.delete(session)
      else if (event.type === 'user/message' && event.surfaceOp === 'append') {
        const selected = this.active.get(session)
        if (selected && event.data.source.kind === 'user' && !('principal' in event.data.source)) {
          this.addSelectedFiles(selected, event.data)
        }
      }
    })
  }

  private addSelectedFiles(selected: Set<string>, message: UserMessage): void {
    const { source } = message
    if ('localReadPaths' in source) {
      for (const path of source.localReadPaths ?? []) selected.add(path)
    }
    const store = this.ctx.get('attachments')
    if (!store) return
    for (const block of message.content) {
      try {
        const hostPath = block.type === 'file' ? store.fileHostPath(block.attachment)
          : block.type === 'image' ? store.imageHostPath(block.attachment) : undefined
        if (hostPath === undefined) continue
        const path = this.ctx.fs.processPathFromHostPath(hostPath)
        if (path !== undefined) selected.add(path)
      } catch {
        // A stale or invalid stored attachment supplies no access.
      }
    }
  }

  /** Authorize the concrete search root and preserve its identity across the subprocess call. */
  async search(requestedPath: string, cwd: string, exec: ReadExecution): Promise<{
    path: string
    verify: () => Promise<void>
    restricted: boolean
  }> {
    const { fs } = this.ctx
    const { signal } = exec
    const scope = this.scope(exec)
    const resolve = () => fs.resolve(requestedPath, { cwd, signal })
    const target = await resolve()
    const type = (await fs.stat(target, signal))?.type
    if (type !== 'directory' && type !== 'file') {
      throw new FsError('The search target must be an accessible file or directory.', 'FS_NOT_FOUND')
    }
    const authorized = await this.authorizeTarget(target, exec, resolve, scope, type === 'file' ? 'search-file' : 'search-directory')
    const verify = async () => {
      const current = await resolve()
      if (current.targetKey !== authorized.targetKey || (await fs.stat(current, signal))?.type !== type) {
        throw new FsError('The search target changed. Start a new search to check its access.', 'FS_STALE_VERSION')
      }
    }
    await verify()
    return { path: fs.processPath(authorized), verify, restricted: scope.policy.mode !== 'danger-full-access' }
  }

  /** Approve one real file and refuse if the requested path resolves elsewhere afterward. */
  authorize(target: FsTarget, exec: ReadExecution, resolveAgain: () => Promise<FsTarget>): Promise<FsTarget> {
    return this.authorizeTarget(target, exec, resolveAgain, this.scope(exec), 'read')
  }

  private scope(exec: ReadExecution) {
    const { agent, signal } = exec
    signal.throwIfAborted()
    const policy = agent && this.ctx.get('sandboxPolicy')?.resolve({ session: agent.session })
    if (!agent || !policy) throw new FsError('Cannot determine the desktop file read scope.', 'FS_SANDBOX_DENIED')
    return { agent, policy }
  }

  private async authorizeTarget(
    target: FsTarget,
    exec: ReadExecution,
    resolveAgain: () => Promise<FsTarget>,
    { agent, policy }: ReturnType<DesktopReadAccess['scope']>,
    operation: 'read' | 'search-file' | 'search-directory',
  ): Promise<FsTarget> {
    const { fs } = this.ctx
    const { signal } = exec
    if (policy.mode === 'danger-full-access') return target
    const path = fs.processPath(target)
    const workspace = await fs.resolve(policy.workspaceRoot, { signal })
    if (fs.contains(workspace, target)
      || (operation !== 'search-directory' && this.active.get(agent.session)?.has(path))) return target

    const displayPath = JSON.stringify(path)
    const displayReason = operation === 'read' ? {
      en: `Read a file outside the workspace\n${displayPath}\nApplies to this file and this read only.`,
      zh: `读取工作区外的文件\n${displayPath}\n只允许读取这个文件一次。`,
    } : operation === 'search-file' ? {
      en: `Search a file outside the workspace\n${displayPath}\nApplies to this file and this search only.`,
      zh: `搜索工作区外的文件\n${displayPath}\n只允许这一次搜索这个文件。`,
    } : {
      en: `Search a folder outside the workspace\n${displayPath}\nApplies to this search in the folder and its subfolders.`,
      zh: `搜索工作区外的文件夹\n${displayPath}\n只允许这一次搜索该文件夹及其子文件夹。`,
    }
    const result = await this.ctx.get('approval')?.request({
      agent,
      toolName: exec.name,
      callId: exec.callId,
      signal,
      reason: displayReason.en,
      displayReason,
    })
    signal.throwIfAborted()
    if (result !== 'allowed-once') {
      throw new FsError('Access was not approved. Do not retry it through another tool.', 'FS_SANDBOX_DENIED')
    }
    const current = await resolveAgain()
    if (current.targetKey !== target.targetKey) {
      throw new FsError('The file path changed after approval. Request approval for the new target.', 'FS_STALE_VERSION')
    }
    return current
  }
}

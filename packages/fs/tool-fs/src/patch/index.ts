/** Internal patch executor; tool registration and persisted result metadata are owned by its caller. */
import type { Context } from '@deepseek-ai/cordis'
import { PatchParseError } from '@deepseek-ai/dsh-fs-patch'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import type { FsSandboxController } from '../sandbox.ts'
import { commitPatch } from './execute.ts'
import { planPatch } from './plan.ts'
import { preflightPatch } from './preflight.ts'
import type { PatchExecutionReport, PatchExecutionRequest, PatchPlan, PlannedOperation } from './types.ts'

export type { PatchExecutionReport, PatchExecutionRequest, PatchFailure, PatchFailureCode, PatchFileChange, PatchOperationOutcome, PatchOperationRecord, PatchRefusal } from './types.ts'

/** Parse and resolve the exact patch paths without editing any file. */
export async function preparePatch(
  ctx: Context, sandbox: FsSandboxController, exec: ToolExecution, request: PatchExecutionRequest,
): Promise<PatchPlan | Extract<PatchExecutionReport, { phase: 'syntax' }>> {
  try { return await planPatch(ctx, sandbox, exec, request) } catch (error) {
    if (!(error instanceof PatchParseError)) throw error
    return { phase: 'syntax', failure: { code: 'PATCH_SYNTAX', message: error.message } }
  }
}

function matchesApprovedTarget(current: PlannedOperation, approved: PlannedOperation | undefined): boolean {
  if (approved === undefined || approved.kind !== current.kind || approved.target.targetKey !== current.target.targetKey) return false
  return current.kind !== 'move' || approved.kind === 'move' && current.destination.targetKey === approved.destination.targetKey
}

/**
 * Preflight a whole patch before sequential guarded mutations; business failures become records.
 * @param ctx - mounted filesystem and observation-policy events.
 * @param sandbox - denial mapper shared with existing filesystem tools.
 * @param exec - session cwd, observation actor, and cancellation signal.
 * @param request - raw patch and policy already resolved by the caller.
 * @returns the syntax failure, the preflight refusals, or ordered commit outcomes.
 * @throws unexpected programming defects without starting further operations.
 */
export async function executePatch(
  ctx: Context, sandbox: FsSandboxController, exec: ToolExecution, request: PatchExecutionRequest,
): Promise<PatchExecutionReport> {
  const plan = await preparePatch(ctx, sandbox, exec, request)
  if ('phase' in plan) return plan
  const { approvedOperations } = request
  if (approvedOperations !== undefined && plan.refusals.length === 0) {
    const changed = plan.operations.find((operation, index) => !matchesApprovedTarget(operation, approvedOperations[index]))
    if (changed !== undefined) {
      return { phase: 'preflight', refusals: [{
        operation: approvedOperations[changed.record.index]?.record ?? changed.record,
        failure: {
          code: 'FS_STALE_VERSION',
          message: 'A file location changed after approval. No part of the patch was applied. Recheck the paths and request approval again.',
        },
      }] }
    }
  }
  const [first, ...rest] = [
    ...plan.refusals,
    ...await preflightPatch(ctx, sandbox, exec, request.sandboxPolicy, plan.operations),
  ].sort((left, right) => left.operation.index - right.operation.index)
  if (first !== undefined) return { phase: 'preflight', refusals: [first, ...rest] }
  return commitPatch(ctx, sandbox, exec, request.sandboxPolicy, plan.operations)
}

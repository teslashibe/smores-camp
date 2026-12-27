import { createHash } from "node:crypto"
import { createWorkStore, type Work, type WorkOrigin, type WorkStorage } from "./work.js"

export interface LocalCheck {
  id: string
  program: string
  args: string[]
  timeout: number
}
function validCheckIds(checks: LocalCheck[]) {
  return (
    Array.isArray(checks) &&
    checks.length > 0 &&
    checks.every((check) => check && typeof check.id === "string" && /^[a-z0-9-]+$/.test(check.id)) &&
    new Set(checks.map((check) => check.id)).size === checks.length
  )
}
export interface EngineeringSpec {
  taskId: string
  repo: string
  base: string
  outcome: string
  files: string[]
  checks: LocalCheck[]
  actions: Array<"read" | "edit" | "check">
  budget: { maxWorkerRuns: number; allowPaid: false }
  issueLinks?: string[]
}
export interface WorkerRef {
  id: string
  attemptId: string
  childSessionId: string
}
export interface LocalEvidence {
  ok: boolean
  reason?: string
  [key: string]: any
}
export interface LocalEngineering {
  approval(id: string, taskId: string): Promise<EngineeringSpec | null> | EngineeringSpec | null
  inspect(id: string, taskId: string): Promise<LocalEvidence>
  prepare(id: string, taskId: string): Promise<LocalEvidence>
  patch(id: string, taskId: string): Promise<LocalEvidence>
  check(id: string, taskId: string, checkId: string): Promise<LocalEvidence>
  cancel(taskId: string): Promise<void> | void
  finish(taskId: string): Promise<void> | void
}
export interface EngineeringAdmission {
  ownerSessionId: string
  approvalId: string
  taskId: string
  workerRun: number
  memberId: string
  parentWorkId: string
  scope: string
  origin: WorkOrigin
  role: "implementer" | "reviewer"
  directory: string
  task: string
  permissions: Array<{ action: string; resource: string; effect: "deny" | "allow" }>
  budget: { maxWorkerRuns: number; allowPaid: false }
  title: string
}
export interface EngineeringJobs {
  admit(request: EngineeringAdmission): Promise<WorkerRef>
  cancel?(request: WorkerRef & { scope: string }): Promise<{ ok: boolean }>
  resume?(request: EngineeringAdmission & WorkerRef): Promise<WorkerRef>
  readResult?(request: WorkerRef & { scope: string }): Promise<{ messageId: string; text: string }>
}
export interface EngineeringTask {
  id: string
  scope: string
  approvalId: string
  parentWorkId: string
  ownerSessionId: string
  reportingSessionId?: string
  origin: WorkOrigin
  status: "preparing" | "implementing" | "checks-failed" | "reviewing" | "needs-decision" | "cancelled" | "done"
  reason?: string
  worktree?: string
  base?: string
  branch?: string
  manifest?: string
  workerRunsUsed: number
  implementation?: WorkerRef
  review?: WorkerRef
  previousReview?: WorkerRef
  patch?: LocalEvidence
  checks: LocalEvidence[]
}
export interface EngineeringDependencies {
  storage: WorkStorage
  scope: string
  memberId: string
  local: LocalEngineering
  jobs: EngineeringJobs
  inspectIssues?(repo: string, links: string[]): Promise<{ ok: boolean; evidence: string[] }>
}
export function engineeringTaskId(scope: string, origin: WorkOrigin) {
  return (
    "engineering-" +
    createHash("sha256")
      .update(JSON.stringify([scope, origin.kind, origin.key]))
      .digest("hex")
      .slice(0, 24)
  )
}
const clean = <T>(value: T): T => JSON.parse(JSON.stringify(value))
export function createEngineeringService(deps: EngineeringDependencies) {
  const work = createWorkStore(deps.storage, deps.scope)
  const prefix = `camp/engineering/${encodeURIComponent(deps.scope)}/`
  let queue = Promise.resolve()
  function run<T>(operation: () => Promise<T>) {
    const result = queue.then(operation)
    queue = result.then(
      () => {},
      () => {},
    )
    return result
  }
  const save = async (task: EngineeringTask) => {
    await deps.storage.set(prefix + encodeURIComponent(task.id), clean(task))
    return task
  }
  async function get(id: string): Promise<EngineeringTask | undefined> {
    return await deps.storage.get(prefix + encodeURIComponent(id))
  }
  async function decision(task: EngineeringTask, reason: string) {
    return save({ ...task, status: "needs-decision", reason })
  }
  async function approved(task: EngineeringTask) {
    const spec = await deps.local.approval(task.approvalId, task.id)
    return spec && spec.taskId === task.id && spec.budget?.allowPaid === false && validCheckIds(spec.checks)
      ? spec
      : null
  }
  async function parentAllowed(parentWorkId: string, sessionId: string) {
    const parent = await work.get(parentWorkId)
    return Boolean(
      parent &&
        parent.scope === deps.scope &&
        parent.memberId === deps.memberId &&
        parent.childSessionId === sessionId &&
        parent.state === "running",
    )
  }
  function request(
    task: EngineeringTask,
    spec: EngineeringSpec,
    role: "implementer" | "reviewer",
  ): EngineeringAdmission {
    if (!task.reportingSessionId) throw new Error("Restore the verified reporting owner before dispatching this task")
    const reads = task.worktree! + "/**"
    const permissions: EngineeringAdmission["permissions"] = [
      { action: "*", resource: "*", effect: "deny" },
      { action: "read", resource: reads, effect: "allow" },
      { action: "question", resource: "*", effect: "allow" },
    ]
    if (task.manifest)
      permissions.push({
        action: "read",
        resource: task.manifest.slice(0, task.manifest.lastIndexOf("/")) + "/**",
        effect: "allow",
      })
    if (role === "implementer")
      for (const file of spec.files)
        permissions.push({
          action: "edit",
          resource: task.worktree + "/" + file + (file.endsWith("/") ? "**" : ""),
          effect: "allow",
        })
    return {
      scope: deps.scope,
      ownerSessionId: task.reportingSessionId,
      approvalId: task.approvalId,
      taskId: task.id,
      workerRun: task.workerRunsUsed + 1,
      memberId: deps.memberId,
      parentWorkId: task.parentWorkId,
      origin: { kind: task.origin.kind, key: `${task.id}/${role}` },
      role,
      directory: task.worktree!,
      permissions,
      budget: { maxWorkerRuns: spec.budget.maxWorkerRuns - task.workerRunsUsed, allowPaid: false },
      title: role === "implementer" ? "Implement local change" : "Review local change",
      task: JSON.stringify({
        role,
        outcome: spec.outcome,
        files: spec.files,
        checks: spec.checks,
        patch: task.patch?.path,
        checkEvidence: task.checks,
        instructions:
          role === "implementer"
            ? "Edit only the approved files in this checkout. Shell, remote writes and paid calls are unavailable. Return the change and its evidence."
            : "Independently review the patch and check evidence without editing. Return JSON with decision approve or request-changes, and findings. Never approve a failing check.",
      }),
    }
  }
  async function admit(task: EngineeringTask, spec: EngineeringSpec, role: "implementer" | "reviewer") {
    if (task.workerRunsUsed >= spec.budget.maxWorkerRuns)
      return decision(task, "The approved local worker-run budget is used, choose how to continue")
    if (!task.worktree || typeof deps.jobs?.admit !== "function")
      return decision(
        task,
        "The tracked engineering helper is unavailable, open the approved worktree to continue locally",
      )
    // Reserve budget before admission. A lost response uses the same origin on
    // retry, so admission must return the already-recorded worker.
    const input = request(task, spec, role)
    const pending = {
      ...task,
      status: role === "implementer" ? ("implementing" as const) : ("reviewing" as const),
      workerRunsUsed: task.workerRunsUsed + 1,
    }
    await save(pending)
    let ref: WorkerRef
    const previous = role === "reviewer" ? task.previousReview : undefined
    try {
      if (previous) {
        if (!deps.jobs.resume) return decision(pending, "Resume the existing review on the board")
        ref = await deps.jobs.resume({ ...input, ...previous })
        if (ref?.id !== previous.id || ref.attemptId === previous.attemptId || ref.childSessionId === previous.childSessionId)
          return decision(pending, "The reviewer needs a fresh attempt and child on the existing card")
      } else ref = await deps.jobs.admit(input)
    } catch {
      return decision(pending, "Worker admission is uncertain, inspect the existing board job before retrying")
    }
    if (!ref?.id || !ref.attemptId || !ref.childSessionId)
      return decision(pending, "The helper returned no bound work ID and child session")
    const latest = await get(task.id)
    if (latest?.status === "cancelled") {
      if (!deps.jobs.cancel || !(await deps.jobs.cancel({ ...ref, scope: deps.scope })).ok)
        return decision(
          { ...latest, [role === "implementer" ? "implementation" : "review"]: ref },
          "The worker was admitted after cancellation, stop that selected worker before continuing",
        )
      return save({ ...latest, [role === "implementer" ? "implementation" : "review"]: ref })
    }
    return save({ ...pending, previousReview: undefined, [role === "implementer" ? "implementation" : "review"]: ref, reason: undefined })
  }
  async function boundResult(ref: WorkerRef, parentWorkId: string): Promise<Work | undefined> {
    const value = await work.get(ref.id)
    return value &&
      value.parentWorkId === parentWorkId &&
      value.childSessionId === ref.childSessionId &&
      value.attemptId === ref.attemptId
      ? value
      : undefined
  }
  return {
    get,
    async start(
      input: { approvalId: string; parentWorkId: string; origin: WorkOrigin },
      context: { sessionId: string },
    ) {
      return run(async () => {
        const id = engineeringTaskId(deps.scope, input.origin)
        const previous = await get(id)
        const task: EngineeringTask = {
          id,
          scope: deps.scope,
          approvalId: input.approvalId,
          parentWorkId: input.parentWorkId,
          ownerSessionId: context.sessionId,
          origin: input.origin,
          status: "preparing",
          workerRunsUsed: 0,
          checks: [],
        }
        if (!(await parentAllowed(input.parentWorkId, context.sessionId)))
          return {
            ...task,
            status: "needs-decision" as const,
            reason: "Local engineering needs Rivet's tracked child session before any action",
          }
        if (
          previous &&
          (previous.implementation ||
            previous.workerRunsUsed > 0 ||
            !["preparing", "needs-decision"].includes(previous.status))
        )
          return previous
        const parent = await work.get(input.parentWorkId)
        task.reportingSessionId = parent!.ownerSessionId
        const spec = await approved(task)
        if (!spec || !spec.actions.includes("edit") || !spec.actions.includes("check"))
          return decision(task, "Approve the selected repository, files, checks and budget in Camp")
        if (typeof deps.jobs?.admit !== "function")
          return decision(
            task,
            "Connect an installed tracked engineering helper, or use the selected repository locally",
          )
        if (spec.issueLinks?.length) {
          if (!deps.inspectIssues)
            return decision(task, "Read the linked issues with an approved repository helper before starting")
          if (!(await deps.inspectIssues(spec.repo, spec.issueLinks)).ok)
            return decision(task, "Existing issue work needs review before a new local task starts")
        }
        const inspected = await deps.local.inspect(task.approvalId, id)
        if (!inspected.ok) return decision(task, inspected.reason || "The selected repository is unavailable")
        await save(task)
        const prepared = await deps.local.prepare(task.approvalId, id)
        if (!prepared.ok) return decision(task, prepared.reason || "The approved worktree could not be prepared")
        return admit(
          {
            ...task,
            worktree: prepared.worktree,
            base: prepared.base,
            branch: prepared.branch,
            manifest: prepared.manifest,
          },
          spec,
          "implementer",
        )
      })
    },
    async advance(id: string, context: { sessionId: string }) {
      return run(async () => {
        const task = await get(id)
        if (task && task.ownerSessionId !== context.sessionId)
          return { ...task, status: "needs-decision" as const, reason: "Open this task from its owning Rivet session" }
        if (
          !task ||
          task.status === "done" ||
          task.status === "cancelled" ||
          task.status === "needs-decision" ||
          task.status === "checks-failed"
        )
          return task
        const spec = await approved(task)
        if (!spec) return decision(task, "Review this task’s access, scope and unique check IDs before continuing")
        const ref = task.status === "reviewing" ? task.review : task.implementation
        if (!ref) return decision(task, "Find the existing worker on the board before continuing")
        const current = await boundResult(ref, task.parentWorkId)
        if (!current) return decision(task, "The worker no longer matches this task, attempt and child session")
        if (current.state === "failed" || current.state === "interrupted")
          return decision(task, "The worker stopped, resume this task to keep its checkout and work history")
        if (current.state !== "done" || !current.result?.verified) return task
        if (task.status === "reviewing") {
          if (!deps.jobs.readResult)
            return decision(task, "Open the bound review result and confirm its decision before completing the task")
          const result = await deps.jobs.readResult({ ...ref, scope: deps.scope })
          if (result.messageId !== current.result.messageId)
            return decision(task, "The review result does not match its recorded source message")
          let review: any
          try {
            review = JSON.parse(result.text)
          } catch {
            return decision(task, "The reviewer must return a clear approve or request-changes decision")
          }
          if (review.decision !== "approve" || !Array.isArray(review.findings) || review.findings.length)
            return save({
              ...task,
              status: "checks-failed",
              reason: "The reviewer requested changes, continue in the same local task",
            })
          const latest = await get(id)
          if (latest?.status === "cancelled") return latest
          await deps.local.finish(id)
          return save({ ...task, status: "done", reason: undefined })
        }
        const patch = await deps.local.patch(task.approvalId, id)
        const afterPatch = await get(id)
        if (afterPatch?.status === "cancelled") return afterPatch
        if (!patch.ok) return decision(task, patch.reason || "Changes exceed the approved local task")
        const checks: LocalEvidence[] = []
        for (const check of spec.checks) {
          const result = await deps.local.check(task.approvalId, id, check.id)
          const latest = await get(id)
          if (latest?.status === "cancelled") return latest
          checks.push(result)
          if (!result.ok || !result.result?.ok)
            return save({
              ...task,
              patch,
              checks,
              status: "checks-failed",
              reason: "An acceptance check failed, continue in the same local task",
            })
        }
        const afterChecks = await deps.local.patch(task.approvalId, id)
        const latest = await get(id)
        if (latest?.status === "cancelled") return latest
        if (!afterChecks.ok || afterChecks.sha256 !== patch.sha256)
          return save({
            ...task,
            patch: afterChecks,
            checks,
            status: "checks-failed",
            reason: "The checks changed the patch, review the same task before checking again",
          })
        return admit({ ...task, patch, checks }, spec, "reviewer")
      })
    },
    async cancel(id: string, context: { sessionId: string }) {
      // Cancellation is independent of the advancing check's promise.
      const task = await get(id)
      if (task && task.ownerSessionId !== context.sessionId)
        return { ...task, status: "needs-decision" as const, reason: "Open this task from its owning Rivet session" }
      if (!task || task.status === "done") return task
      const ref = task.status === "reviewing" ? task.review : task.implementation
      const current = ref ? await boundResult(ref, task.parentWorkId) : undefined
      const activeWorker =
        ref && current?.state !== "done" && current?.state !== "interrupted" && current?.state !== "failed"
      if (activeWorker && !deps.jobs.cancel)
        return decision(task, "Use the selected worker's stop control, this bridge cannot confirm cancellation")
      if (activeWorker && !(await deps.jobs.cancel!({ ...ref, scope: deps.scope })).ok)
        return decision(task, "The selected worker did not confirm cancellation")
      await deps.local.cancel(id)
      return save({ ...task, status: "cancelled", reason: "Partial work and evidence are kept in the same checkout" })
    },
    async resume(id: string, context: { sessionId: string }) {
      return run(async () => {
        const task = await get(id)
        if (!task) return undefined
        if (!["needs-decision", "cancelled", "checks-failed"].includes(task.status)) return task
        if (!(await parentAllowed(task.parentWorkId, context.sessionId)))
          return {
            ...task,
            status: "needs-decision" as const,
            reason: "Resume from the tracked Rivet session that owns this task",
          }
        const spec = await approved(task)
        if (!spec || !task.worktree || !task.implementation)
          return decision(task, "Restore the approved local task and its recorded worker before resuming")
        if (!deps.jobs.resume)
          return decision(task, "Open the existing worker to resume, this bridge cannot confirm a tracked retry")
        if (task.workerRunsUsed >= spec.budget.maxWorkerRuns)
          return decision(task, "Approve more local worker runs before resuming")
        // A cancellation recorded before Resume belongs to the old attempt.
        // A later Stop can still cancel the replacement once it binds.
        const pending = { ...task, status: "implementing" as const, reason: undefined, workerRunsUsed: task.workerRunsUsed + 1 }
        await save(pending)
        let ref: WorkerRef
        try {
          ref = await deps.jobs.resume({ ...request(task, spec, "implementer"), ...task.implementation })
        } catch {
          return decision(pending, "The retry is uncertain, inspect the existing board task before continuing")
        }
        if (!ref?.id || ref.id !== task.implementation.id || !ref.attemptId || !ref.childSessionId ||
            ref.attemptId === task.implementation.attemptId || ref.childSessionId === task.implementation.childSessionId)
          return decision(pending, "The retry must retain the same work card and bind its new attempt")
        const latest = await get(id)
        if (latest?.status === "cancelled") {
          if (!deps.jobs.cancel || !(await deps.jobs.cancel({ ...ref, scope: deps.scope })).ok)
            return decision(
              { ...latest, implementation: ref },
              "The retry started after cancellation, stop that selected worker before continuing",
            )
          return save({ ...latest, implementation: ref })
        }
        return save({
          ...pending,
          implementation: ref,
          previousReview: task.review || task.previousReview,
          review: undefined,
          checks: [],
          status: "implementing",
          reason: undefined,
        })
      })
    },
  }
}

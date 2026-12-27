import { randomUUID } from "node:crypto"
import {
  createEngineeringService,
  engineeringTaskId,
  type EngineeringJobs,
  type LocalEvidence,
  type WorkerRef,
} from "./engineering.js"
import { createWorkStore, type WorkOrigin } from "./work.js"
import type { Binding, Context, Roster } from "./roster.js"

interface RosterAccess {
  binding(sessionID: string): Promise<Binding | undefined>
  read(sessionID: string): Promise<Roster>
}
const object = { type: "object", additionalProperties: true } as const
export const EngineeringRpc = {
  id: "camp-engineering",
  methods: Object.fromEntries(
    ["status", "parents", "plan", "start", "advance", "cancel", "resume", "reply"].map((name) => [
      name,
      { input: object, output: object },
    ]),
  ),
  events: { native: { schema: object } },
}

// Only this authenticated host RPC can ask native code to use an existing grant.
// A native request never asks the user to approve or opens a permission prompt.
export async function installEngineeringRpc(ctx: Context, roster: RosterAccess, jobs?: EngineeringJobs) {
  const services = new Map<string, ReturnType<typeof createEngineeringService>>()
  const pending = new Map<string, { scope: string; resolve(value: any): void }>()
  let registration: Awaited<ReturnType<Context["rpc"]["register"]>>
  async function native(scope: string, operation: string, args: unknown[]): Promise<any> {
    const requestID = randomUUID()
    let timer: ReturnType<typeof setTimeout>
    const result = new Promise((resolve) => {
      pending.set(requestID, { scope, resolve })
      timer = setTimeout(
        () => resolve({ ok: false, reason: "The selected Mac helper did not respond" }),
        operation === "jobs-status" ? 2000 : 120000,
      )
    })
    try {
      await registration.events.emit("native", { scope, requestID, operation, args })
      return await result
    } finally {
      clearTimeout(timer!)
      pending.delete(requestID)
    }
  }
  function nativeJobs(scope: string): EngineeringJobs {
    async function call(operation: string, value: unknown) {
      const result = await native(scope, operation, [value])
      if (result?.error) throw new Error(result.error)
      return result
    }
    function ref(value: any): WorkerRef {
      if (!value?.id || !value.attemptId || !value.childSessionId)
        throw new Error("The native bridge returned no bound engineering child")
      return { id: value.id, attemptId: value.attemptId, childSessionId: value.childSessionId }
    }
    return {
      admit: async (input) => ref(await call("jobs-admit", input)),
      resume: async (input) => ref(await call("jobs-resume", input)),
      cancel: async (input) => {
        const value = await call("jobs-cancel", input)
        return { ok: value?.ok === true }
      },
      readResult: async (input) => {
        const value = await call("jobs-read-result", input)
        if (!value?.messageId || typeof value.text !== "string")
          throw new Error("The native bridge returned no bound review result")
        return { messageId: value.messageId, text: value.text }
      },
    }
  }
  async function available(scope: string) {
    return typeof jobs?.admit === "function" || (await native(scope, "jobs-status", []))?.available === true
  }
  async function access(input: any) {
    if (typeof input?.rootSessionID !== "string" || typeof input.scope !== "string") return
    const bound = await roster.binding(input.rootSessionID)
    if (!bound || bound.scope !== input.scope) return
    const current = await roster.read(input.rootSessionID)
    const member =
      current.available && current.members.find((member) => member.id === input.memberId && member.preset === "rivet")
    if (!member) return
    const key = JSON.stringify([bound.scope, member.id])
    let service = services.get(key)
    if (!service) {
      service = createEngineeringService({
        storage: ctx.storage,
        scope: bound.scope,
        memberId: member.id,
        jobs: jobs || nativeJobs(bound.scope),
        local: {
          approval: async (id, taskId) => {
            const value = await native(bound.scope, "approval", [id, taskId])
            return value?.taskId === taskId ? value : null
          },
          inspect: (id, taskId) => native(bound.scope, "inspect", [id, taskId]) as Promise<LocalEvidence>,
          prepare: (id, taskId) => native(bound.scope, "prepare", [id, taskId]) as Promise<LocalEvidence>,
          patch: (id, taskId) => native(bound.scope, "patch", [id, taskId]) as Promise<LocalEvidence>,
          check: (id, taskId, checkId) => native(bound.scope, "check", [id, taskId, checkId]) as Promise<LocalEvidence>,
          cancel: async (taskId) => {
            const value = await native(bound.scope, "cancel", [taskId])
            if (!value?.ok) throw new Error("The native check did not confirm cancellation")
          },
          finish: async (taskId) => {
            await native(bound.scope, "finish", [taskId])
          },
        },
      })
      services.set(key, service)
    }
    return { scope: bound.scope, member, service }
  }
  const unavailable = {
    ok: false,
    available: false,
    reason: "Local engineering needs a live, scoped Rivet session and an installed tracked job dispatcher",
  }
  registration = await ctx.rpc.register(EngineeringRpc, {
    reply: async (input: any) => {
      const request = pending.get(input?.requestID)
      if (!request || request.scope !== input.scope) return { ok: false }
      pending.delete(input.requestID)
      request.resolve(input.value)
      return { ok: true }
    },
    status: async (input: any) => {
      const value = await access(input)
      if (!value) return unavailable
      const ready = await available(value.scope)
      return {
        ok: true,
        available: ready,
        ...(ready ? {} : { reason: unavailable.reason }),
        task: input.taskId ? ((await value.service.get(input.taskId)) ?? null) : null,
      }
    },
    parents: async (input: any) => {
      const value = await access(input)
      if (!value) return unavailable
      const listed = await createWorkStore(ctx.storage, value.scope).list({
        memberId: value.member.id,
        state: "running",
        limit: 100,
      })
      return {
        ok: true,
        works: listed.items.map((item) => ({ id: item.id, childSessionId: item.childSessionId ?? null })),
      }
    },
    plan,
    start: async (input: any) => {
      const value = await access(input)
      if (!value || !(await available(value.scope)) || typeof input.ownerSessionId !== "string") return unavailable
      const planned = await plan(input)
      if (!("origin" in planned)) return planned
      return {
        ok: true,
        task: await value.service.start(
          { approvalId: input.approvalId, parentWorkId: input.parentWorkId, origin: planned.origin! },
          { sessionId: input.ownerSessionId },
        ),
      }
    },
    ...Object.fromEntries(
      ["advance", "cancel", "resume"].map((method) => [
        method,
        async (input: any) => {
          const value = await access(input)
          if (!value || typeof input.taskId !== "string" || typeof input.ownerSessionId !== "string") return unavailable
          return {
            ok: true,
            task: await value.service[method as "advance" | "cancel" | "resume"](input.taskId, {
              sessionId: input.ownerSessionId,
            }),
          }
        },
      ]),
    ),
  })
  async function plan(input: any) {
    const value = await access(input)
    if (!value || typeof input.parentWorkId !== "string" || typeof input.ownerSessionId !== "string") return unavailable
    const parent = await createWorkStore(ctx.storage, value.scope).get(input.parentWorkId)
    if (
      !parent ||
      parent.memberId !== value.member.id ||
      parent.childSessionId !== input.ownerSessionId ||
      parent.state !== "running"
    )
      return { ...unavailable, reason: "Open Rivet's running board task before approving local engineering" }
    const origin: WorkOrigin = {
      kind: "direct",
      key: `local-engineering/${parent.id}/${String(input.key || "change")}`,
    }
    return {
      ok: true,
      available: await available(value.scope),
      taskId: engineeringTaskId(value.scope, origin),
      origin,
    }
  }
  return async () => {
    for (const request of pending.values()) request.resolve({ ok: false, reason: "The engineering bridge closed" })
    pending.clear()
    await registration.dispose()
  }
}

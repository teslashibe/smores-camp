import { expect, test } from "bun:test"
import { installEngineeringRpc } from "../../bundled/camp-leader/engineering_rpc"
import { createWorkStore } from "../../bundled/camp-leader/work"

test("engineering RPC verifies the leader binding and Rivet parent before any native operation", async () => {
  const values = new Map<string, any>()
  const storage: any = {
    get: async (key: string) => values.get(key),
    set: async (key: string, value: any) => {
      values.set(key, value)
    },
    remove: async (key: string) => values.delete(key),
    scan: async () => ({ entries: [] }),
  }
  let handlers: any,
    nativeCalls = 0,
    jobCalls = 0
  const ctx: any = {
    storage,
    rpc: {
      register: async (definition: any, input: any) => {
        expect(definition.id).toBe("camp-engineering")
        handlers = input
        return {
          dispose: async () => {},
          events: {
            emit: async (_name: string, event: any) => {
              nativeCalls++
              expect((await handlers.reply({ requestID: event.requestID, scope: "another-scope", value: {} })).ok).toBe(
                false,
              )
              await handlers.reply({ requestID: event.requestID, scope: event.scope, value: null })
            },
          },
        }
      },
    },
  }
  const scope = "fixture-local/workspace"
  const roster: any = {
    binding: async (session: string) => (session === "leader" ? { scope, rootSessionID: session } : undefined),
    read: async () => ({ available: true, members: [{ id: "rivet", preset: "rivet" }] }),
  }
  const dispose = await installEngineeringRpc(ctx, roster, {
    admit: async () => {
      jobCalls++
      return { id: "unexpected", attemptId: "attempt", childSessionId: "child" }
    },
  })
  const input = {
    scope,
    rootSessionID: "leader",
    memberId: "rivet",
    parentWorkId: "parent",
    ownerSessionId: "child",
    key: "change",
  }
  expect((await handlers.status({ ...input, scope: "another-scope" })).ok).toBe(false)
  expect((await handlers.plan(input)).ok).toBe(false)
  expect(nativeCalls).toBe(0)
  const store = createWorkStore(storage, scope)
  const parent = await store.create({
    id: "parent",
    memberId: "rivet",
    ownerSessionId: "leader",
    childSessionId: "child",
    attemptId: "first",
    origin: { kind: "leader", key: "parent" },
  })
  await store.apply({
    workId: parent.id,
    attemptId: parent.attemptId,
    sequence: 1,
    eventId: "started",
    type: "started",
    at: Date.now(),
    source: { sessionId: "child", type: "session.execution.started", eventId: "started" },
  })
  const plan = await handlers.plan(input)
  expect(plan.ok).toBe(true)
  expect(plan.taskId).toMatch(/^engineering-[a-f0-9]{24}$/)
  expect((await handlers.plan({ ...input, ownerSessionId: "wrong-child" })).ok).toBe(false)
  const result = await handlers.start({
    ...input,
    approvalId: "missing-grant",
    origin: { kind: "direct", key: "spoof" },
  })
  expect(result.task.status).toBe("needs-decision")
  expect(result.task.id).toBe(plan.taskId)
  expect(nativeCalls).toBe(1)
  expect(jobCalls).toBe(0)
  await dispose()
})

test("engineering status clearly reports a missing dispatcher without prompting or preparing files", async () => {
  let handlers: any,
    emissions = 0
  const ctx: any = {
    storage: {},
    rpc: {
      register: async (_definition: any, input: any) => {
        handlers = input
        return {
          dispose: async () => {},
          events: {
            emit: async (_name: string, event: any) => {
              emissions++
              expect(event.operation).toBe("jobs-status")
              await handlers.reply({ requestID: event.requestID, scope: event.scope, value: { available: false } })
            },
          },
        }
      },
    },
  }
  const roster: any = {
    binding: async () => ({ scope: "fixture", rootSessionID: "leader" }),
    read: async () => ({ available: true, members: [{ id: "rivet", preset: "rivet" }] }),
  }
  const dispose = await installEngineeringRpc(ctx, roster)
  const result = await handlers.status({ rootSessionID: "leader", scope: "fixture", memberId: "rivet" })
  expect(result.ok).toBe(true)
  expect(result.available).toBe(false)
  expect(result.reason).toContain("dispatcher")
  expect((await handlers.start({ rootSessionID: "leader", scope: "fixture", memberId: "rivet" })).available).toBe(false)
  expect(emissions).toBe(2)
  await dispose()
})

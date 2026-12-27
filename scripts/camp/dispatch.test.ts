import { expect, test } from "bun:test"
import { route, createDecisions } from "../../bundled/camp-leader/decisions"
import { createDispatch } from "../../bundled/camp-leader/dispatch"
import { createWorkStore } from "../../bundled/camp-leader/work"

async function fixture() {
  const data = new Map<string, any>()
  const storage = {
    get: async (key: string) => structuredClone(data.get(key)),
    set: async (key: string, value: any) => {
      data.set(key, structuredClone(value))
    },
    remove: async (key: string) => {
      data.delete(key)
    },
    scan: async ({ prefix, after, limit = 100 }: any) => {
      const keys = [...data.keys()].filter((k) => k.startsWith(prefix) && (!after || k > after)).sort()
      return {
        entries: keys.slice(0, limit).map((key) => ({ key, value: structuredClone(data.get(key)) })),
        next: keys.length > limit ? keys[limit - 1] : undefined,
      }
    },
  }
  const scope = "scope-a"
  const db = createWorkStore(storage, scope)
  const location = { directory: "/fixture/scout", workspaceID: "demo" }
  const owner = {
    id: "owner",
    time: {},
    location,
    agent: "scout",
    model: { providerID: "mock", id: "pair", variant: undefined as string | undefined },
    metadata: { campTeam: "scout" },
  }
  const sessions = new Map<string, any>([[owner.id, owner]])
  const delivered = new Map<string, string>()
  const prompts: any[] = []
  const config = {
    foreign: false,
    uncertain: false,
    form: false,
    reads: 0,
    childVariant: undefined as string | undefined,
  }
  const hooks = new Map<string, any>(),
    tools = new Map<string, any>()
  const dispose = async () => {}
  const hook = async (name?: any, callback?: any) => {
    if (typeof name === "string") hooks.set(name, callback)
    return { dispose }
  }
  const ctx: any = {
    storage,
    session: {
      hook,
      get: async ({ sessionID }: any) => sessions.get(sessionID),
      create: async (input: any) => {
        const task = await db.get(input.metadata.campWorkId)
        expect(task?.state).toBe("queued")
        if (!sessions.has(input.id))
          sessions.set(input.id, {
            ...input,
            model: input.model && {
              ...input.model,
              ...(config.childVariant === undefined ? {} : { variant: config.childVariant }),
            },
            location,
            time: {},
            parentID: config.foreign ? "other" : input.parentID,
          })
        return sessions.get(input.id)
      },
      prompt: async ({ id, sessionID, metadata, text }: any) => {
        prompts.push({ id, sessionID, text })
        const card = await db.get(metadata.campWorkId)
        expect(card?.childSessionId).toBe(sessionID)
        expect(card?.attemptId).toBe(metadata.campAttemptId)
        expect(sessionID).not.toBe(owner.id)
        delivered.set(id, sessionID)
        if (config.uncertain) throw new Error("lost response")
        return { type: "user", id, sessionID }
      },
    },
    tool: {
      hook,
      transform: async (callback: any) => {
        callback({ add: (tool: any) => tools.set(tool.name, tool) })
        return { dispose }
      },
    },
    rpc: {
      register: async (_: any, handlers: any) => ({
        dispose,
        events: {
          emit: async (kind: string, payload: any) => {
            if (kind === "request" && payload.method === "execute") {
              config.reads++
              await handlers.reply({
                requestID: payload.requestID,
                value: { receipt: payload.input.receipt, summary: "Read complete" },
              })
            }
            if (kind === "request" && payload.method === "history" && payload.input.formsOnly) {
              const work = await db.get(payload.input.workId)
              expect(work?.attemptId).toBe(payload.input.attemptId)
              expect(work?.childSessionId).toBe(payload.input.childSessionId)
              const questions = config.form ? [{ id: "form_1", text: "Review this example", kind: "form" }] : []
              await handlers.reply({ requestID: payload.requestID, value: { questions } })
            }
            if (kind === "request" && payload.method === "authorize")
              await handlers.reply({
                requestID: payload.requestID,
                value: { agent: "scout", directory: location.directory },
              })
          },
        },
      }),
    },
    event: { async *subscribe() {} },
  }
  const request = {
    scope,
    memberId: "scout",
    ownerSessionId: owner.id,
    origin: { kind: "leader" as const, key: "one" },
    brief: "Review the supplied example",
  }
  const start = (roster:any={}) => createDispatch(ctx, roster)
  return { db, config, delivered, request, start, owner, sessions, hooks, ctx, tools, prompts }
}
test("reserve and bind two independent jobs before dispatching either to its own child", async () => {
  const f = await fixture()
  const jobs = await f.start()
  try {
    const [one, same, two] = await Promise.all([
      jobs.admit(f.request),
      jobs.admit(f.request),
      jobs.admit({ ...f.request, origin: { kind: "leader", key: "two" } }),
    ])
    expect(one.id).toBe(same.id)
    expect(two.id).not.toBe(one.id)
    expect(two.childSessionId).not.toBe(one.childSessionId)
    expect(f.delivered.size).toBe(2)
    expect((await f.db.list({})).items).toHaveLength(2)
  } finally {
    await jobs.dispose()
  }
})
test("an ambiguous submit reuses the same native inbox ID after restart", async () => {
  const f = await fixture()
  const first = await f.start()
  f.config.uncertain = true
  try {
    await expect(first.admit(f.request)).rejects.toThrow()
  } finally {
    await first.dispose()
  }
  expect(f.delivered.size).toBe(1)
  f.config.uncertain = false
  const next = await f.start()
  try {
    await next.admit(f.request)
    expect(f.delivered.size).toBe(1)
    expect((await f.db.list({})).items).toHaveLength(1)
  } finally {
    await next.dispose()
  }
})
test("a child belonging to a different reporting session never receives a prompt", async () => {
  const f = await fixture()
  f.config.foreign = true
  const jobs = await f.start()
  try {
    await expect(jobs.admit(f.request)).rejects.toThrow()
    expect(f.delivered.size).toBe(0)
    expect((await f.db.list({})).items[0].state).toBe("failed")
  } finally {
    await jobs.dispose()
  }
})
test("status and vague approval never dispatch or silently pick between two jobs", async () => {
  const f = await fixture()
  const jobs = await f.start()
  try {
    const first = await jobs.admit({ ...f.request, brief: "Check a receipt" })
    const next = await jobs.admit({ ...f.request, brief: "Check calendar", origin: { kind: "leader", key: "two" } })
    for (const brief of [
      "What shipped?",
      "Did the checks pass?",
      "Is the PR merged?",
      "Has it deployed?",
      "Are the tests green?",
      "How’s it going?",
      "What are you working on?",
      "What is blocking this task?",
    ]) {
      expect((await route(f.db, { intent: "new", brief })).action).toBe("ask")
      expect((await route(f.db, { intent: "new", brief, workId: first.id })).action).toBe("status")
    }
    expect((await route(f.db, { intent: "new", brief: "Run the checks" })).action).toBe("start")
    const ambiguous = await route(f.db, { intent: "new", brief: "Any updates?" })
    expect(ambiguous.action).toBe("ask")
    if (ambiguous.action === "ask") expect(ambiguous.choices).toHaveLength(2)
    expect(await route(f.db, { intent: "status", topic: "receipt" })).toMatchObject({
      action: "status",
      work: { id: first.id },
    })
    expect(await route(f.db, { intent: "status", childSessionId: next.childSessionId })).toMatchObject({
      action: "status",
      work: { id: next.id },
    })
    expect((await route(f.db, { intent: "new", brief: "yes" })).action).not.toBe("start")
    expect((await route(f.db, { intent: "review", workId: first.id, questionId: "expired" })).action).toBe("blocked")
    expect((await route(f.db, { intent: "status", memberId: "other", workId: first.id })).action).toBe("ask")
    expect(f.delivered.size).toBe(2)
  } finally {
    await jobs.dispose()
  }
})

test("a scheduled native question survives restart, then returns to verification without rerunning the adapter", async () => {
  const f = await fixture()
  f.config.form = true
  const jobs = await f.start()
  const first = await jobs.admit({
    ...f.request,
    origin: { kind: "scheduled", key: "day" },
    operation: { mode: "deterministic", routineId: "example" },
  })
  const ref = { scope: first.scope, childSessionId: first.childSessionId! }
  try {
    await jobs.sync(ref)
    const waiting = await f.db.get(first.id)
    expect(waiting?.state).toBe("needs-user")
    expect(waiting?.question?.id).toBe("form_1")
    expect(waiting?.startedEventId).toBeUndefined()
  } finally {
    await jobs.dispose()
  }
  const next = await f.start()
  try {
    expect(await next.recover({ scope: first.scope })).toEqual({ errors: [] })
    expect((await f.db.get(first.id))?.questions).toHaveLength(1)
    f.config.form = false
    expect(await next.recover({ scope: first.scope })).toEqual({ errors: [] })
    const final = await f.db.get(first.id)
    expect(final?.state).toBe("verifying")
    expect(final?.question).toBeUndefined()
    expect(final?.result).toBeUndefined()
    expect(f.config.reads).toBe(1)
    expect(f.delivered.size).toBe(0)
  } finally {
    await next.dispose()
  }
})

test("worker execution requires the exact saved effort and agent with core default equivalence", async () => {
  const f = await fixture()
  f.owner.model.variant = "high"
  const jobs = await f.start()
  try {
    const work = await jobs.admit(f.request)
    expect(
      await jobs.authorize(work, { agent: "scout", model: { providerID: "mock", id: "pair", variant: "high" } }),
    ).toBe(true)
    for (const variant of [undefined, "default", "low", "persistent"]) {
      expect(await jobs.authorize(work, { agent: "scout", model: { providerID: "mock", id: "pair", variant } })).toBe(
        false,
      )
    }
    expect(
      await jobs.authorize(work, { agent: "build", model: { providerID: "mock", id: "pair", variant: "high" } }),
    ).toBe(false)
    const gate = f.hooks.get("model.request")
    await expect(
      gate({
        sessionID: work.childSessionId,
        agent: "scout",
        model: { providerID: "mock", id: "pair", variant: "low" },
      }),
    ).rejects.toThrow("model or approval")
    await gate({
      sessionID: work.childSessionId,
      agent: "scout",
      model: { providerID: "mock", id: "pair", variant: "high" },
    })
  } finally {
    await jobs.dispose()
  }
})
test("default omission matches the explicit default sentinel but never a named effort", async () => {
  const f = await fixture(),
    jobs = await f.start()
  try {
    const work = await jobs.admit(f.request)
    f.sessions.get(work.childSessionId).model.variant = "default"
    expect(
      await jobs.authorize(work, { agent: "scout", model: { providerID: "mock", id: "pair", variant: "default" } }),
    ).toBe(true)
    f.owner.model.variant = "default"
    f.sessions.get(work.childSessionId).model.variant = undefined
    expect(await jobs.authorize(work, { agent: "scout", model: { providerID: "mock", id: "pair" } })).toBe(true)
    expect(
      await jobs.authorize(work, { agent: "scout", model: { providerID: "mock", id: "pair", variant: "medium" } }),
    ).toBe(false)
  } finally {
    await jobs.dispose()
  }
})
test("a mismatched adopted child is never prompted or silently repaired", async () => {
  const f = await fixture()
  f.owner.model.variant = "high"
  f.config.childVariant = "low"
  const jobs = await f.start()
  try {
    await expect(jobs.admit(f.request)).rejects.toThrow("saved child")
    expect(f.delivered.size).toBe(0)
    const child = [...f.sessions.values()].find((session) => session.parentID)
    expect(child.model.variant).toBe("low")
  } finally {
    await jobs.dispose()
  }
})
test("recovery preserves an old child effort and refuses a changed owner instead of upgrading it", async () => {
  const f = await fixture()
  f.owner.model.variant = "high"
  const first = await f.start()
  const work = await first.admit(f.request)
  await first.dispose()
  f.owner.model.variant = "low"
  const restarted = await f.start()
  try {
    expect(await restarted.authorize(work)).toBe(false)
    expect(f.sessions.get(work.childSessionId).model.variant).toBe("high")
    expect(f.delivered.size).toBe(1)
  } finally {
    await restarted.dispose()
  }
})

async function failedWork(f: Awaited<ReturnType<typeof fixture>>, jobs: any) {
  const work = await jobs.admit(f.request)
  return f.db.apply({
    type: "rejected",
    workId: work.id,
    attemptId: work.attemptId,
    sequence: work.lastSequence + 1,
    eventId: "failed-" + work.attemptId,
    at: Date.now(),
    error: "Synthetic free quota limit",
  })
}
test("retry DSL is explicit, references failed work and never follows status, assent or resume", async () => {
  const f = await fixture(),
    jobs = await f.start()
  try {
    const failed = await failedWork(f, jobs)
    expect(await route(f.db, { intent: "retry", workId: failed.id })).toMatchObject({
      action: "retry",
      work: { id: failed.id },
    })
    expect((await route(f.db, { intent: "retry" })).action).toBe("ask")
    expect((await route(f.db, { intent: "resume", workId: failed.id })).action).toBe("blocked")
    for (const brief of ["yes", "Any updates?", "Continue", "retry this task"]) {
      expect((await route(f.db, { intent: "new", workId: failed.id, brief })).action).not.toBe("retry")
    }
    expect((await route(f.db, { intent: "retry", workId: failed.id, attemptId: "old-attempt" })).action).toBe("ask")
    expect((await route(f.db, { intent: "new", memberId: failed.memberId, brief: "Retry the same task" })).action).toBe(
      "ask",
    )
  } finally {
    await jobs.dispose()
  }
})
test("camp_decide explicit retry reuses the failed card and original brief with a fresh model-bound child", async () => {
  const f = await fixture(),
    jobs = await f.start()
  const roster: any = { binding: async (id: string) => (id === "leader" ? { scope: f.request.scope } : undefined) }
  const decisions = await createDecisions(f.ctx, roster, jobs)
  try {
    const failed = await failedWork(f, jobs)
    f.owner.model = { providerID: "fast", id: "fast-model", variant: "high" }
    const decide = f.tools.get("camp_decide"),
      call = { agent: "camp-leader", sessionID: "leader", messageID: "retry-user-message", id: "retry-call" }
    expect(decide.input.properties.intent.enum).toContain("retry")
    expect(
      (await decide.execute({ intent: "retry", workId: failed.id }, { ...call, agent: "build" })).content,
    ).toContain("unavailable")
    expect(f.delivered.size).toBe(1)
    const result = JSON.parse(
      (
        await decide.execute(
          { intent: "retry", workId: failed.id, brief: "retry the same task on the new model" },
          call,
        )
      ).content,
    )
    expect(result.action).toBe("retry")
    expect(result.work.id).toBe(failed.id)
    expect(result.work.attempt).toBe(failed.attempt + 1)
    expect(result.work.childSessionId).not.toBe(failed.childSessionId)
    expect(f.sessions.get(result.work.childSessionId).model).toEqual(f.owner.model)
    expect(f.prompts).toHaveLength(2)
    expect(f.prompts[1].text).toBe(f.request.brief)
    expect((await f.db.list({})).items).toHaveLength(1)
    await decide.execute({ intent: "retry", workId: failed.id }, call)
    expect(f.delivered.size).toBe(2)
    const current = await f.db.get(failed.id)
    await f.db.apply({
      type: "rejected",
      workId: current!.id,
      attemptId: current!.attemptId,
      sequence: current!.lastSequence + 1,
      eventId: "failed-again",
      at: Date.now(),
      error: "Synthetic second failure",
    })
    const replay = JSON.parse((await decide.execute({ intent: "retry", workId: failed.id }, call)).content)
    expect(replay.action).toBe("status")
    expect(f.delivered.size).toBe(2)
  } finally {
    await decisions.dispose()
    await jobs.dispose()
  }
})

test("top-level leader delivery retains its original recipient across a linked retry",async()=>{
 const f=await fixture(),jobs=await f.start({binding:async(id:string)=>id==="original-leader"?{scope:f.request.scope,rootSessionID:id}:undefined})
 try{
  let work=await jobs.admit({...f.request,rootSessionID:"original-leader"})
  const key="dispatch/"+encodeURIComponent(work.scope)+"/record/"+work.id
  expect((await f.ctx.storage.get(key)).leaderSessionId).toBe("original-leader")
  work=await f.db.apply({type:"rejected",workId:work.id,attemptId:work.attemptId,sequence:work.lastSequence+1,eventId:"failed-recipient-fixture",at:Date.now(),error:"Synthetic failure"})
  const next=await jobs.retry({scope:work.scope,id:work.id,attemptId:work.attemptId,childSessionId:work.childSessionId,key:"explicit-retry"})
  expect(next.id).toBe(work.id);expect((await f.ctx.storage.get(key)).leaderSessionId).toBe("original-leader")
  expect([...f.delivered.values()].includes("original-leader")).toBe(false)
 }finally{await jobs.dispose()}
})

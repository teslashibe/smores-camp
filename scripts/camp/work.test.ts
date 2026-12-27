import { expect, test } from "bun:test"
import { createWorkStore, WorkStore, type WorkStorage } from "../../bundled/camp-leader/work"
import { correlateEvent, type WorkEvent } from "../../bundled/camp-leader/events"
class MemoryStorage implements WorkStorage {
  values = new Map<string, any>()
  reads = 0
  scans: string[] = []
  fail?: (key: string) => boolean
  async get(key: string) {
    this.reads++
    return structuredClone(this.values.get(key))
  }
  async set(key: string, value: any) {
    if (this.fail?.(key)) {
      this.fail = undefined
      throw new Error("Interrupted write")
    }
    this.values.set(key, structuredClone(value))
  }
  async remove(key: string) {
    this.values.delete(key)
  }
  async scan({ prefix, after, limit = 100 }: { prefix: string; after?: string; limit?: number }) {
    this.scans.push(prefix)
    const keys = [...this.values.keys()].filter((key) => key.startsWith(prefix) && (!after || key > after)).sort()
    const selected = keys.slice(0, limit)
    return {
      entries: selected.map((key) => ({ key, value: structuredClone(this.values.get(key)) })),
      next: keys.length > selected.length ? selected.at(-1) : undefined,
    }
  }
}
const input = {
  memberId: "scout",
  ownerSessionId: "leader",
  childSessionId: "child",
  attemptId: "attempt-1",
  origin: { kind: "leader" as const, key: "inbox-1" },
}
const result = { verified: true, kind: "answer" as const, messageId: "answer-1" }
function event(work: any, sequence: number, type: WorkEvent["type"], extra: Partial<WorkEvent> = {}): WorkEvent {
  const sources: Record<string, string> = {
    started: "session.execution.started",
    completed: "session.execution.succeeded",
    question: "form.created",
    answered: "form.replied",
    interrupted: "session.execution.interrupted",
    failed: "session.execution.failed",
  }
  return {
    workId: work.id,
    attemptId: work.attemptId,
    sequence,
    eventId: `event-${sequence}`,
    type,
    at: work.createdAt + sequence,
    source: { sessionId: "child", type: sources[type] || "camp", eventId: `source-${sequence}`, after: "source-1" },
    ...extra,
  }
}
test("out-of-order replay keeps unanswered questions across restart", async () => {
  const storage = new MemoryStorage(),
    store = createWorkStore(storage, "profile-a/server-a/workspace-a")
  const work = await store.create(input)
  await store.apply(event(work, 3, "completed", { result }))
  expect((await store.get(work.id))?.state).toBe("queued")
  const restarted = new WorkStore(storage, store.scope)
  await restarted.recover()
  await restarted.apply(event(work, 2, "question", { question: { id: "form-1", text: "Which trip?", kind: "form" } }))
  const waiting = await restarted.apply(event(work, 1, "started"))
  expect(waiting.lastSequence).toBe(3)
  expect(waiting.state).toBe("needs-user")
  expect(waiting.question?.id).toBe("form-1")
  await restarted.apply(event(work, 4, "answered", { questionId: "form-1" }))
  const done = await restarted.apply(event(work, 5, "completed", { result }))
  expect(done.state).toBe("done")
  expect(done.result?.path).toBeUndefined()
  expect(done.result?.messageId).toBe("answer-1")
})
test("idle, unrelated and unverified results never complete work", async () => {
  const store = createWorkStore(new MemoryStorage(), "scope"),
    work = await store.create(input)
  await store.apply(event(work, 1, "started"))
  await store.apply(
    event(work, 2, "completed", {
      source: { type: "session.status", sessionId: "child", eventId: "idle", after: "source-1" },
      result,
    }),
  )
  await store.apply(event(work, 3, "completed", { result: { ...result, verified: false } }))
  await store.apply(
    event(work, 4, "completed", {
      source: { type: "session.execution.succeeded", sessionId: "other", eventId: "other", after: "source-1" },
      result,
    }),
  )
  const current = await store.apply(
    event(work, 5, "completed", {
      source: { type: "session.execution.succeeded", sessionId: "child", eventId: "later", after: "different-start" },
      result,
    }),
  )
  expect(current.state).toBe("running")
})
test("retry retains its card and rejects prior-attempt results", async () => {
  const store = createWorkStore(new MemoryStorage(), "scope"),
    work = await store.create(input)
  await store.apply(event(work, 1, "started"))
  await store.apply(event(work, 2, "interrupted"))
  await store.apply(event(work, 3, "retry", { attemptId: "attempt-2" }))
  await store.apply(event(work, 4, "completed", { result }))
  await store.apply(event(work, 5, "started", { attemptId: "attempt-2" }))
  const done = await store.apply(
    event(work, 6, "completed", {
      attemptId: "attempt-2",
      source: { type: "session.execution.succeeded", sessionId: "child", eventId: "source-6", after: "source-5" },
      result,
    }),
  )
  expect(done.id).toBe(work.id)
  expect(done.attempt).toBe(2)
  expect(done.state).toBe("done")
})
test("interrupted index and event writes recover without duplicate origins", async () => {
  const storage = new MemoryStorage(),
    store = createWorkStore(storage, "scope")
  storage.fail = (key) => key.includes("/index/")
  await expect(store.create({ ...input, id: "original" })).rejects.toThrow("Interrupted write")
  const restarted = new WorkStore(storage, "scope")
  await restarted.recover()
  const recovered = await restarted.create({ ...input, id: "different-retry-id" })
  expect(recovered.id).toBe("original")
  expect((await restarted.list()).items).toHaveLength(1)
  storage.fail = (key) => key.includes("/record/")
  await expect(restarted.apply(event(recovered, 1, "started"))).rejects.toThrow("Interrupted write")
  const again = new WorkStore(storage, "scope")
  await again.recover()
  expect((await again.get(recovered.id))?.state).toBe("running")
  expect((await again.list({ state: "queued" })).items).toHaveLength(0)
  expect((await again.list({ state: "running" })).items).toHaveLength(1)
})
test("duplicate events are idempotent and conflicting sequence reuse is refused", async () => {
  const store = createWorkStore(new MemoryStorage(), "scope"),
    work = await store.create(input),
    started = event(work, 1, "started")
  await store.apply(started)
  expect((await store.apply(started)).history).toHaveLength(1)
  await expect(store.apply({ ...started, eventId: "different" })).rejects.toThrow("another event")
})
test("100-member 1000-task paging reads only its scoped owner/status index", async () => {
  const storage = new MemoryStorage(),
    store = createWorkStore(storage, "scope")
  for (let index = 0; index < 1000; index++)
    await store.create({
      ...input,
      id: `task-${String(index).padStart(4, "0")}`,
      memberId: `member-${index % 100}`,
      origin: { kind: "direct", key: `request-${index}` },
    })
  storage.reads = 0
  storage.scans = []
  const first = await store.list({ memberId: "member-27", state: "queued", limit: 3 })
  expect(first.items).toHaveLength(3)
  expect(first.next).toBeDefined()
  expect(storage.reads).toBe(0)
  expect(storage.scans).toHaveLength(3)
  const next = await store.list({ memberId: "member-27", state: "queued", cursor: first.next, limit: 3 })
  expect(new Set([...first.items, ...next.items].map((item) => item.id)).size).toBe(6)
  const other = createWorkStore(storage, "different-profile")
  expect((await other.list()).items).toHaveLength(0)
  await expect(other.list({ cursor: first.next })).rejects.toThrow("another work query")
})
test("event correlation accepts only the bound child and actual form payloads", () => {
  const correlation = {
    workId: "work",
    attemptId: "attempt",
    childSessionId: "child",
    startedEventId: "started",
    nextSequence: 2,
  }
  expect(
    correlateEvent({ id: "idle", type: "session.status", created: 10, data: { sessionID: "child" } }, correlation),
  ).toBeUndefined()
  expect(
    correlateEvent(
      { id: "other", type: "session.execution.succeeded", created: 10, data: { sessionID: "other" } },
      correlation,
      result,
    ),
  ).toBeUndefined()
  const form = correlateEvent(
    {
      id: "form-event",
      type: "form.created",
      created: 10,
      data: { form: { id: "form", sessionID: "child", title: "Which account?" } },
    },
    correlation,
  )
  expect(form?.question).toEqual({ id: "form", text: "Which account?", kind: "form" })
})

test("answering one blocker preserves other unresolved forms", async () => {
  const store = createWorkStore(new MemoryStorage(), "scope"),
    work = await store.create(input)
  await store.apply(event(work, 1, "started"))
  await store.apply(event(work, 2, "question", { question: { id: "first", text: "Which account?", kind: "form" } }))
  await store.apply(event(work, 3, "question", { question: { id: "second", text: "Which folder?", kind: "form" } }))
  const current = await store.apply(event(work, 4, "answered", { questionId: "first" }))
  expect(current.state).toBe("needs-user")
  expect(current.question?.id).toBe("second")
  expect(current.questions).toHaveLength(1)
})

test("delivery requires the current attempt and child, persists separately and clears on retry", async () => {
  const storage = new MemoryStorage()
  const store = createWorkStore(storage, "delivery")
  const work = await store.create(input)
  const source = { type: "session.inbox.delivered", sessionId: "child", eventId: "msg_camp_attempt-1" }
  expect(work.deliveryMessageId).toBeUndefined()
  for (const [i, bad] of [{ sessionId: "foreign" }, { eventId: "other" }, { type: "session.inbox.queued" }].entries()) {
    const wrong = await store.apply(event(work, i + 1, "delivered", { source: { ...source, ...bad } }))
    expect(wrong.deliveryMessageId).toBeUndefined()
  }
  await store.apply(event(work, 4, "delivered", { source }))
  const restored = await new WorkStore(storage, store.scope).get(work.id)
  expect(restored).toMatchObject({ state: "queued", deliveryMessageId: source.eventId })
  await store.apply(event(work, 5, "rejected"))
  const retry = await store.apply(event(work, 6, "retry", { attemptId: "attempt-2", rebind: true }))
  expect(retry.attempt).toBe(2)
  expect(retry.deliveryMessageId).toBeUndefined()
})

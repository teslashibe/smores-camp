import { createHash } from "node:crypto"
import { normalizeEvent, reduceWork, type WorkEvent, type WorkQuestion, type WorkResult } from "./events.js"

export type WorkState = "verifying" | "queued" | "running" | "needs-user" | "done" | "failed" | "interrupted"
export interface WorkOrigin {
  kind: "leader" | "direct" | "scheduled"
  key: string
}
export interface WorkInput {
  title?: string
  id?: string
  memberId: string
  ownerSessionId: string
  childSessionId?: string
  parentWorkId?: string
  attemptId: string
  origin: WorkOrigin
}
export interface Work extends WorkInput {
  id: string
  scope: string
  state: WorkState
  error?: string
  report?: string
  remote?: { targetId: string; jobId: string; executionId: string }
  attempt: number
  createdAt: number
  updatedAt: number
  deliveryMessageId?: string
  startedAt?: number
  startedEventId?: string
  lastSequence: number
  lastEventId?: string
  question?: WorkQuestion
  questions: WorkQuestion[]
  result?: WorkResult
  sourceLinks: string[]
  history: { eventId: string; type: string; attemptId: string; childSessionId?: string; at: number; state: WorkState }[]
}
export interface WorkSummary {
  title?: string
  attemptId: string
  parentWorkId?: string
  origin: WorkOrigin
  id: string
  memberId: string
  state: WorkState
  error?: string
  report?: string
  attempt: number
  ownerSessionId: string
  childSessionId?: string
  updatedAt: number
  question?: WorkQuestion
  result?: WorkResult
}
export interface WorkStorage {
  get(key: string): Promise<any>
  set(key: string, value: any): Promise<void>
  remove(key: string): Promise<void>
  scan(options: {
    prefix: string
    after?: string
    limit?: number
  }): Promise<{ entries: readonly { key: string; value: any }[]; next?: string }>
}
export interface WorkQuery {
  memberId?: string
  state?: WorkState
  cursor?: string
  limit?: number
}
const part = encodeURIComponent
const summary = (work: Work): WorkSummary => ({
  id: work.id,
  title: work.title,
  error: work.error,
  report: work.report,
  attemptId: work.attemptId,
  origin: work.origin,
  parentWorkId: work.parentWorkId,
  memberId: work.memberId,
  state: work.state,
  attempt: work.attempt,
  ownerSessionId: work.ownerSessionId,
  childSessionId: work.childSessionId,
  updatedAt: work.updatedAt,
  question: work.question,
  result: work.result,
})
const clean = <T>(value: T): T => JSON.parse(JSON.stringify(value))
function same(a: unknown, b: unknown): boolean {
  const ordered = (value: any): any =>
    Array.isArray(value)
      ? value.map(ordered)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((key) => [key, ordered(value[key])]),
          )
        : value
  return JSON.stringify(ordered(clean(a))) === JSON.stringify(ordered(clean(b)))
}
export class WorkStore {
  private readonly prefix: string
  private queue = Promise.resolve()
  constructor(
    private readonly storage: WorkStorage,
    readonly scope: string,
  ) {
    if (!scope) throw new Error("Work requires an owner, server and workspace scope")
    this.prefix = `camp/work/${part(scope)}/`
  }
  private key(id: string) {
    return this.prefix + "record/" + part(id)
  }
  private originKey(origin: WorkOrigin) {
    return this.prefix + "origin/" + part(origin.kind) + "/" + part(origin.key)
  }
  private pending(id: string) {
    return this.prefix + "pending/" + part(id)
  }
  private dirty(id: string) {
    return this.prefix + "dirty/" + part(id)
  }
  private eventKey(id: string, sequence: number) {
    return this.prefix + `event/${part(id)}/${String(sequence).padStart(12, "0")}`
  }
  private indexes(work: Work) {
    const item = `${String(Number.MAX_SAFE_INTEGER - work.updatedAt).padStart(16, "0")}/${part(work.id)}`
    return [
      ...new Set([
        `index/*/*/${item}`,
        `index/${part(work.memberId)}/*/${item}`,
        `index/*/${work.state}/${item}`,
        `index/${part(work.memberId)}/${work.state}/${item}`,
      ]),
    ].map((key) => this.prefix + key)
  }
  private run<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.queue.then(operation)
    this.queue = next.then(
      () => {},
      () => {},
    )
    return next
  }
  async get(id: string): Promise<Work | undefined> {
    return (await this.storage.get(this.key(id))) as Work | undefined
  }
  private async save(work: Work) {
    const before = await this.get(work.id)
    const oldKeys = before ? this.indexes(before) : []
    // The journal contains the full small record plus its old index keys.
    // Recovery repairs local records and indexes. Execution recovery belongs to the caller.
    await this.storage.set(this.dirty(work.id), clean({ work, oldKeys }))
    await this.finish(work, oldKeys)
  }
  private async finish(work: Work, oldKeys: string[]) {
    await this.storage.set(this.key(work.id), clean(work))
    const next = this.indexes(work)
    for (const key of next) await this.storage.set(key, clean(summary(work)))
    for (const key of oldKeys) if (!next.includes(key)) await this.storage.remove(key)
    await this.storage.set(this.originKey(work.origin), work.id)
    await this.storage.remove(this.dirty(work.id))
  }
  private async drain(id: string) {
    let work = await this.get(id)
    if (!work) throw new Error("Unknown work")
    for (;;) {
      const next = (await this.storage.get(this.eventKey(id, work.lastSequence + 1))) as WorkEvent | undefined
      if (!next) break
      work = reduceWork(work, next)
      await this.save(work)
    }
    await this.storage.remove(this.pending(id))
    return work
  }
  private async repair() {
    let after: string | undefined
    do {
      const page = await this.storage.scan({ prefix: this.prefix + "dirty/", after, limit: 100 })
      for (const entry of page.entries) {
        const value = entry.value as { work: Work; oldKeys: string[] }
        if (value.work.scope !== this.scope || value.oldKeys.some((key) => !key.startsWith(this.prefix + "index/")))
          throw new Error("Invalid work recovery record")
        await this.finish(value.work, value.oldKeys)
      }
      after = page.next
    } while (after)
    after = undefined
    do {
      const page = await this.storage.scan({ prefix: this.prefix + "pending/", after, limit: 100 })
      for (const entry of page.entries) await this.drain(entry.value)
      after = page.next
    } while (after)
  }
  async recover() {
    return this.run(() => this.repair())
  }
  async create(input: WorkInput): Promise<Work> {
    return this.run(async () => {
      await this.repair()
      if (
        !input.memberId ||
        !input.ownerSessionId ||
        !input.attemptId ||
        !input.origin?.key ||
        !["leader", "direct", "scheduled"].includes(input.origin.kind)
      )
        throw new Error("Work requires member, owner session, attempt and origin")
      const origin = this.originKey(input.origin)
      const known = await this.storage.get(origin)
      if (known) {
        const work = await this.get(known)
        if (!work) throw new Error("Work origin needs recovery")
        if (work.memberId !== input.memberId || work.ownerSessionId !== input.ownerSessionId)
          throw new Error("Origin already belongs to different work")
        return work
      }
      const id =
        input.id ||
        "work-" +
          createHash("sha256")
            .update(JSON.stringify([this.scope, input.origin.kind, input.origin.key]))
            .digest("hex")
            .slice(0, 24)
      const existing = await this.get(id)
      if (existing) {
        if (
          !same(existing.origin, input.origin) ||
          existing.memberId !== input.memberId ||
          existing.ownerSessionId !== input.ownerSessionId
        )
          throw new Error("Work ID already belongs to another origin")
        await this.storage.set(origin, id)
        return existing
      }
      const now = Date.now()
      const work: Work = {
        id,
        scope: this.scope,
        title: input.title?.slice(0, 120),
        memberId: input.memberId,
        ownerSessionId: input.ownerSessionId,
        childSessionId: input.childSessionId,
        parentWorkId: input.parentWorkId,
        attemptId: input.attemptId,
        origin: { kind: input.origin.kind, key: input.origin.key },
        state: "queued",
        attempt: 1,
        createdAt: now,
        updatedAt: now,
        lastSequence: 0,
        questions: [],
        sourceLinks: [],
        history: [],
      }
      await this.save(work)
      await this.storage.set(origin, id)
      return work
    })
  }
  async apply(input: WorkEvent): Promise<Work> {
    const event = normalizeEvent(input)
    return this.run(async () => {
      await this.repair()
      const work = await this.get(event.workId)
      if (!work) throw new Error("Unknown work")
      if (
        !event.eventId ||
        !event.attemptId ||
        !Number.isSafeInteger(event.sequence) ||
        event.sequence < 1 ||
        !Number.isSafeInteger(event.at)
      )
        throw new Error("Invalid work event")
      const key = this.eventKey(event.workId, event.sequence)
      const saved = await this.storage.get(key)
      if (saved && !same(saved, event)) throw new Error("Work sequence already holds another event")
      await this.storage.set(this.pending(work.id), work.id)
      if (!saved) await this.storage.set(key, clean(event))
      // A missing event holds later ones until its gap arrives.
      return this.drain(work.id)
    })
  }
  async list(query: WorkQuery = {}): Promise<{ items: WorkSummary[]; next?: string }> {
    await this.recover()
    const prefix = this.prefix + `index/${query.memberId ? part(query.memberId) : "*"}/${query.state || "*"}/`
    if (query.cursor && !query.cursor.startsWith(prefix)) throw new Error("Cursor belongs to another work query")
    const page = await this.storage.scan({
      prefix,
      after: query.cursor,
      limit: Math.max(1, Math.min(query.limit || 50, 100)),
    })
    return { items: page.entries.map((entry) => entry.value as WorkSummary), next: page.next }
  }
}
const stores = new WeakMap<WorkStorage, Map<string, WorkStore>>()
export function createWorkStore(storage: WorkStorage, scope: string) {
  let scoped = stores.get(storage)
  if (!scoped) {
    scoped = new Map()
    stores.set(storage, scoped)
  }
  let store = scoped.get(scope)
  if (!store) {
    store = new WorkStore(storage, scope)
    scoped.set(scope, store)
  }
  return store
}

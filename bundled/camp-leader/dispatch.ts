import { createHash, randomUUID } from "node:crypto"
import { route } from "./decisions.js"
import { correlateEvent, TERMINAL, type SessionEvent, type WorkQuestion, type WorkResult } from "./events.js"
import type { Context, createRosterBridge } from "./roster.js"
import { createWorkStore, type Work, type WorkOrigin, type WorkQuery } from "./work.js"

type Registration = { dispose(): Promise<void> }
type Model = { id: string; providerID: string; variant?: string }
type Rule = { action: string; resource: string; effect: "allow" | "deny" | "ask" }
interface Session {
  id: string
  parentID?: string
  fork?: unknown
  time: { archived?: number; busy?: number }
  agent: string
  model?: Model
  location: { directory: string; workspaceID?: string }
  metadata?: Record<string, unknown>
  permissions?: Rule[]
}
export interface DispatchContext extends Context {
  session: Context["session"] & {
    create(input: object): Promise<Session>
    prompt(input: object): Promise<{ id: string; sessionID: string; type: string }>
    interrupt(input: { sessionID: string }): Promise<unknown>
    hook(
      name: string,
      callback: (event: { sessionID: string; agent: string; system: { type: string; text: string }[]; tools: Record<string, unknown> }) => Promise<void>,
    ): Promise<Registration>
  }
  tool: {
    hook(
      name: string,
      callback: (event: { sessionID: string; agent: string; tool: string }) => Promise<void>,
    ): Promise<Registration>
    transform(callback: (editor: { add(value: object): void }) => void): Promise<Registration>
  }
  event: { subscribe(options: { types: string[]; signal: AbortSignal }): AsyncIterable<SessionEvent> }
  location?: { directory: string }
}
export interface DispatchRequest {
  scope: string
  memberId: string
  ownerSessionId: string
  origin: WorkOrigin
  brief: string
  parentWorkId?: string
  operation?: { mode: string; routineId?: string }
  source?: object
  role?: string
  directory?: string
}
interface Ref {
  scope: string
  id: string
  attemptId?: string
  childSessionId?: string
}
interface Delivery {
  request: DispatchRequest
  id: string
  attemptId: string
  childSessionId: string
  messageId: string
  phase: "reserved" | "linked" | "submitting" | "submitted"
}
interface History {
  delivered: boolean
  questions: WorkQuestion[]
  start?: SessionEvent
  terminal?: SessionEvent
  result?: WorkResult
}
type ToolCall = { agent: string; sessionID: string; messageID: string; id: string }
const clean = <T>(value: T): T => JSON.parse(JSON.stringify(value))
const hash = (...parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 24)
const prefix = (scope: string) => "dispatch/" + encodeURIComponent(scope) + "/"
const record = (scope: string, id: string) => prefix(scope) + "record/" + id
const active = (scope: string, id: string) => prefix(scope) + "active/" + id
const observed = (id: string, type: string) => "dispatch/events/" + id + "/" + type
const metadata = (d: Delivery) => ({
  campScope: d.request.scope,
  campMemberId: d.request.memberId,
  campWorkId: d.id,
  campAttemptId: d.attemptId,
})
const object = { type: "object", additionalProperties: true }
const permissions: Rule[] = [
  { action: "*", resource: "*", effect: "deny" },
  { action: "question", resource: "*", effect: "allow" },
]
function restricted(session: Session) {
  return (
    session.permissions?.length === permissions.length &&
    permissions.every(
      (rule, i) =>
        rule.action === session.permissions![i].action &&
        rule.resource === session.permissions![i].resource &&
        rule.effect === session.permissions![i].effect,
    )
  )
}
const coordinator = new Set(["camp_work", "camp_roster", "camp_decide", "camp_dispatch", "question"])
const retry = "Camp could not confirm this handoff. Reconnect and retry the same request."

function matches(session: Session, d: Delivery) {
  return (
    session.id === d.childSessionId &&
    session.parentID === d.request.ownerSessionId &&
    !session.fork &&
    !session.time.archived &&
    restricted(session) &&
    Object.entries(metadata(d)).every(([key, value]) => session.metadata?.[key] === value)
  )
}

export async function createDispatch(ctx: DispatchContext, roster: Awaited<ReturnType<typeof createRosterBridge>>) {
  const store = (scope: string) => createWorkStore(ctx.storage, scope)
  const pending = new Map<string, (response: { value?: unknown; error?: string }) => void>()
  const locks = new Map<string, Promise<unknown>>()
  async function serial<T>(id: string, run: () => Promise<T>) {
    const next = (locks.get(id) || Promise.resolve()).then(run, run)
    locks.set(id, next)
    try {
      return await next
    } finally {
      if (locks.get(id) === next) locks.delete(id)
    }
  }
  // The desktop owns roster, capability and account state. A stale desktop cannot
  // authorize a later call. Replies go back to the issuing plugin's Location.
  async function desktop<T>(method: string, input: object): Promise<T> {
    const requestID = randomUUID()
    let timer: ReturnType<typeof setTimeout>
    const response = new Promise<{ value?: unknown; error?: string }>((resolve) => {
      pending.set(requestID, resolve)
      timer = setTimeout(() => resolve({ error: retry }), 15000)
    })
    try {
      await registration.events.emit("request", clean({ method, input, requestID, directory: ctx.location?.directory }))
      const answer = await response
      if (answer.error || answer.value == null) throw new Error(answer.error || retry)
      return answer.value as T
    } finally {
      clearTimeout(timer!)
      pending.delete(requestID)
    }
  }
  async function parent(request: DispatchRequest, phase: string) {
    const owner: Session = await ctx.session.get({ sessionID: request.ownerSessionId })
    if (
      !owner ||
      owner.parentID ||
      owner.fork ||
      owner.time.archived ||
      owner.id !== request.ownerSessionId ||
      owner.metadata?.campTeam !== request.memberId ||
      !owner.model ||
      !owner.agent
    )
      throw new Error("Open this teammate and check their session and model before retrying.")
    const current = await desktop<{ agent: string; directory: string }>("authorize", {
      request,
      phase,
      model: owner.model,
    })
    if (
      owner.agent !== current.agent ||
      owner.location.directory !== current.directory ||
      (request.directory && request.directory !== current.directory)
    )
      throw new Error("The teammate or work folder changed. Review access before retrying.")
    return owner
  }
  async function save(d: Delivery) {
    await ctx.storage.set(record(d.request.scope, d.id), clean(d))
  }
  async function load(ref: Ref) {
    const d = (await ctx.storage.get(record(ref.scope, ref.id))) as Delivery | undefined
    if (
      !d ||
      d.request.scope !== ref.scope ||
      d.id !== ref.id ||
      (ref.attemptId && ref.attemptId !== d.attemptId) ||
      (ref.childSessionId && ref.childSessionId !== d.childSessionId)
    )
      throw new Error("Refresh this work item.")
    return d
  }
  async function authorize(work: Work) {
    try {
      const d = await load(work)
      const owner = await parent(d.request, "continue")
      const child: Session = await ctx.session.get({ sessionID: d.childSessionId })
      return (
        matches(child, d) &&
        child.agent === owner.agent &&
        child.location.directory === owner.location.directory &&
        child.model?.providerID === owner.model?.providerID &&
        child.model?.id === owner.model?.id
      )
    } catch {
      return false
    }
  }
  async function send(d: Delivery) {
    const { request, id, attemptId, childSessionId } = d
    const db = store(request.scope)
    const work = await db.create({
      id,
      memberId: request.memberId,
      ownerSessionId: request.ownerSessionId,
      attemptId,
      title: request.brief.replace(/\s+/g, " ").trim().slice(0, 120),
      origin: request.origin,
      parentWorkId: request.parentWorkId,
    })
    if (work.id !== id || work.attemptId !== attemptId || work.parentWorkId !== request.parentWorkId)
      throw new Error("Work origin changed.")
    if (work.state !== "queued" || d.phase === "submitted") return work
    let linked = work
    try {
      const owner = await parent(request, "bind")
      const child = await ctx.session.create(
        clean({
          id: childSessionId,
          parentID: owner.id,
          title: work.title,
          agent: owner.agent,
          model: owner.model,
          metadata: metadata(d),
          permissions,
        }),
      )
      // create adopts an existing ID unchanged. Never repair or prompt a foreign child.
      if (
        !matches(child, d) ||
        child.agent !== owner.agent ||
        child.location.directory !== owner.location.directory ||
        child.location.workspaceID !== owner.location.workspaceID ||
        child.model?.id !== owner.model?.id ||
        child.model?.providerID !== owner.model?.providerID
      )
        throw new Error("The saved child does not match this job. Start a new attempt.")
      if (work.childSessionId !== childSessionId)
        linked = await db.apply({
          type: "bound",
          workId: id,
          attemptId,
          childSessionId,
          sequence: work.lastSequence + 1,
          eventId: "bound-" + attemptId,
          at: Date.now(),
        })
      if (linked.childSessionId !== childSessionId || linked.state !== "queued") throw new Error(retry)
    } catch (error) {
      if (d.phase !== "submitting") {
        await db.apply({
          type: "rejected",
          workId: id,
          attemptId,
          sequence: linked.lastSequence + 1,
          eventId: "reject-" + attemptId,
          at: Date.now(),
          error: error instanceof Error ? error.message : retry,
        })
        await ctx.storage.remove(active(request.scope, id))
      }
      throw error
    }
    await ctx.storage.set("dispatch/child/" + childSessionId, { scope: request.scope, id, attemptId })
    if (d.phase === "reserved") {
      d.phase = "linked"
      await save(d)
    }
    await changed(linked)
    if (!(await authorize(linked)))
      throw new Error("This job needs current access and a connected Camp desktop. Retry.")
    // Reconcile an ambiguous response with the *same* native inbox ID. Core
    // returns the first admission even when it has already been delivered.
    d.phase = "submitting"
    await save(d)
    const item = await ctx.session.prompt({
      id: d.messageId,
      sessionID: childSessionId,
      delivery: "queue",
      text: request.brief,
      metadata: metadata(d),
    })
    if (item.id !== d.messageId || item.sessionID !== childSessionId || item.type !== "user") throw new Error(retry)
    d.phase = "submitted"
    await save(d)
    return linked
  }
  async function admit(request: DispatchRequest) {
    if (
      !request.scope ||
      !request.memberId ||
      !request.ownerSessionId ||
      !request.brief?.trim() ||
      request.brief.length > 32000 ||
      !request.origin?.key ||
      !["leader", "direct", "scheduled"].includes(request.origin.kind)
    )
      throw new Error("Choose a saved teammate and describe one task.")
    const { scope, origin } = request
    const id = "work-" + hash(scope, origin.kind, origin.key)
    return serial(id, async () => {
      const db = store(scope)
      await db.recover()
      const saved = (await ctx.storage.get(record(scope, id))) as Delivery | undefined
      if (saved) {
        if (
          saved.request.memberId !== request.memberId ||
          saved.request.ownerSessionId !== request.ownerSessionId ||
          saved.request.parentWorkId !== request.parentWorkId
        )
          throw new Error("That request belongs to another job.")
        return send(saved)
      }
      if (request.parentWorkId) {
        const previous = await db.get(request.parentWorkId)
        if (
          !previous ||
          previous.ownerSessionId !== request.ownerSessionId ||
          previous.memberId !== request.memberId ||
          !previous.childSessionId
        )
          throw new Error("The parent job is unavailable.")
      }
      await parent(request, "reserve")
      const attemptId = hash(id, "1")
      const d: Delivery = {
        request,
        id,
        attemptId,
        childSessionId: "ses_camp_" + attemptId,
        messageId: "msg_camp_" + attemptId,
        phase: "reserved",
      }
      // The intent survives even a kill during the very first card write.
      await ctx.storage.set(active(scope, id), clean(d))
      await save(d)
      return send(d)
    })
  }
  async function changed(work: Work) {
    await registration.events.emit("changed", { scope: work.scope, id: work.id })
  }
  async function replay(d: Delivery, work: Work) {
    const { scope, id, attemptId, childSessionId } = work
    if (!childSessionId || TERMINAL.has(work.state)) return work
    const child: Session = await ctx.session.get({ sessionID: childSessionId })
    if (!matches(child, d)) throw new Error("The original job session is unavailable.")
    const recorded = await ctx.storage.get(observed(d.messageId, "session.execution.started"))
    const history = await desktop<History>("history", {
      scope,
      childSessionId,
      messageId: d.messageId,
      agent: child.agent,
      attemptId,
      repairStart: !recorded && !work.startedEventId,
    })
    const db = store(scope)
    async function apply(event: SessionEvent, evidence?: WorkResult) {
      const change = correlateEvent(
        event,
        {
          workId: id,
          attemptId,
          childSessionId: d.childSessionId,
          startedEventId: work.startedEventId,
          nextSequence: work.lastSequence + 1,
        },
        evidence,
      )
      if (change) work = await db.apply(change)
    }
    const start = recorded || history.start
    if (!work.startedEventId && start) await apply(start)
    if (!work.startedEventId) return work
    // Forms and permissions are ephemeral. Their native pending lists, including
    // requests answered on another device, repair a missed notification.
    for (const q of work.questions) {
      if (history.questions.some((current) => current.id === q.id)) continue
      await apply({
        id: "closed-" + q.id,
        type: q.kind === "form" ? "form.replied" : "permission.replied",
        created: Date.now(),
        data: { sessionID: childSessionId, id: q.id },
      })
    }
    for (const q of history.questions) {
      if (work.questions.some((current) => current.id === q.id)) continue
      await apply({
        id: "asked-" + q.id,
        type: q.kind === "form" ? "form.created" : "permission.asked",
        created: Date.now(),
        data: {
          sessionID: childSessionId,
          id: q.id,
          message: q.text,
          form: { sessionID: childSessionId, id: q.id, title: q.text },
        },
      })
    }
    if (history.terminal && history.delivered && history.terminal.created >= (work.startedAt || 0)) {
      // The exact terminal may have been projected before this plugin saw it.
      // Compare any live receipt with the persisted projection of that event.
      const saved = (await ctx.storage.get(observed(d.messageId, history.terminal.id))) as SessionEvent | undefined
      if (!saved || (saved.type === history.terminal.type && saved.created === history.terminal.created))
        await apply(saved || history.terminal, history.result)
    }
    if (TERMINAL.has(work.state)) await ctx.storage.remove(active(scope, id))
    await changed(work)
    return work
  }
  async function sync(input: { scope: string; childSessionId: string }) {
    const ref = (await ctx.storage.get("dispatch/child/" + input.childSessionId)) as Ref | undefined
    if (!ref || ref.scope !== input.scope) return
    return serial(ref.id, async () => {
      const work = await store(ref.scope).get(ref.id)
      if (work?.childSessionId === input.childSessionId && work.attemptId === ref.attemptId)
        return replay(await load(work), work)
    })
  }
  async function recover({ scope }: { scope: string }) {
    const db = store(scope)
    await db.recover()
    let after: string | undefined
    const errors: string[] = []
    do {
      const page = await ctx.storage.scan({ prefix: prefix(scope) + "active/", after, limit: 50 })
      for (const entry of page.entries) {
        const intent = entry.value as Delivery
        await serial(intent.id, async () => {
          const d = ((await ctx.storage.get(record(scope, intent.id))) as Delivery) || intent
          if (d.request.scope !== scope) throw new Error(retry)
          if (d.phase === "reserved") await save(d)
          const work = await send(d)
          if (TERMINAL.has(work.state)) await ctx.storage.remove(entry.key)
          else await replay(d, work)
        }).catch(() => errors.push(intent.id))
      }
      after = page.next
    } while (after)
    return { errors }
  }
  const api = {
    admit,
    recover,
    sync,
    get: (ref: Ref) => store(ref.scope).get(ref.id),
    list: (input: WorkQuery & { scope: string }) => store(input.scope).list(input),
  }
  const handlers = Object.fromEntries(
    Object.entries(api).map(([name, method]) => [
      name,
      async (input: never) => {
        try {
          const bound = input as { scope: string; rootSessionID: string }
          const binding = bound.rootSessionID && (await roster.binding(bound.rootSessionID))
          if (!binding || binding.scope !== bound.scope) throw new Error(retry)
          return clean({ value: (await method(input)) ?? null })
        } catch (error) {
          return { error: error instanceof Error ? error.message : retry }
        }
      },
    ]),
  )
  const registration = await ctx.rpc.register(
    {
      id: "camp-dispatch",
      methods: Object.fromEntries(
        [...Object.keys(api), "reply"].map((name) => [name, { input: object, output: object }]),
      ),
      events: { request: { schema: object }, changed: { schema: object }, observe: { schema: object } },
    },
    {
      ...handlers,
      async reply(input: { requestID: string; value?: unknown; error?: string }) {
        const resolve = pending.get(input.requestID)
        if (resolve) resolve(input)
        return { ok: Boolean(resolve) }
      },
    },
  )
  // The core event log may be disabled. Keep start receipts in plugin storage
  // before requesting repair from the projected message history.
  const controller = new AbortController()
  const types = [
    "session.execution.started",
    "session.execution.failed",
    "session.execution.interrupted",
    "session.execution.succeeded",
    "form.created",
    "form.replied",
    "form.cancelled",
    "permission.asked",
    "permission.replied",
  ]
  async function observe() {
    for await (const event of ctx.event.subscribe({ types, signal: controller.signal })) {
      const sessionID = event.data.sessionID || (event.data.form as { sessionID?: string })?.sessionID
      if (!sessionID?.startsWith("ses_camp_")) continue
      const ref = (await ctx.storage.get("dispatch/child/" + sessionID)) as Ref | undefined
      if (!ref) continue
      const d = (await ctx.storage.get(record(ref.scope, ref.id))) as Delivery | undefined
      if (!d || d.childSessionId !== sessionID || d.attemptId !== ref.attemptId) continue
      if (event.type.startsWith("session.execution.")) {
        const key = observed(d.messageId, event.type === "session.execution.started" ? event.type : event.id)
        if (!(await ctx.storage.get(key)))
          await ctx.storage.set(key, { id: event.id, created: event.created, type: event.type, data: { sessionID } })
      }
      await registration.events.emit("observe", { scope: ref.scope, childSessionId: sessionID })
    }
  }
  void observe().catch(() => {
    if (!controller.signal.aborted) console.warn("Camp needs to reconnect to work events")
  })
  const hook = await ctx.session.hook("context", async (event) => {
    if (event.sessionID.startsWith("ses_camp_") && (await ctx.storage.get("dispatch/child/" + event.sessionID))) {
      for (const key of Object.keys(event.tools)) if (key !== "question") delete event.tools[key]
    }
    if (event.agent !== "camp-leader" || !(await roster.binding(event.sessionID))) {
      delete event.tools.camp_dispatch
      return
    }
    for (const key of Object.keys(event.tools)) if (!coordinator.has(key)) delete event.tools[key]
  })
  const guard = await ctx.tool.hook("execute.before", async (event) => {
    if (event.agent === "camp-leader" && !coordinator.has(event.tool) && (await roster.binding(event.sessionID)))
      throw new Error("Assign this job to a saved teammate or review its pending request in Camp.")
    if (!event.sessionID.startsWith("ses_camp_")) return
    const ref = (await ctx.storage.get("dispatch/child/" + event.sessionID)) as Ref | undefined
    if (!ref) return
    const work = await store(ref.scope).get(ref.id)
    if (
      !work ||
      work.childSessionId !== event.sessionID ||
      TERMINAL.has(work.state) ||
      event.tool !== "question" ||
      !(await authorize(work))
    )
      throw new Error("This tool is unavailable for this job.")
  })
  const tools = await ctx.tool.transform((editor) =>
    editor.add({
      name: "camp_dispatch",
      options: { codemode: false },
      description:
        "Start one read-only task for one saved member. Returns the board card and child session. Never use for status or approvals.",
      input: {
        type: "object",
        properties: { memberId: { type: "string" }, brief: { type: "string" } },
        required: ["memberId", "brief"],
        additionalProperties: false,
      },
      async execute(input: { memberId: string; brief: string }, call: ToolCall) {
        try {
          const team = await roster.read(call.sessionID)
          const member = team.members.find((m) => m.id === input.memberId)
          if (call.agent !== "camp-leader" || !team.available || !member?.ready || !call.id) throw new Error(retry)
          const outcome = await route(store(team.scope), { intent: "new", memberId: member.id, brief: input.brief })
          if (outcome.action !== "start") return { content: JSON.stringify(outcome) }
          const work = await admit({
            scope: team.scope,
            memberId: member.id,
            ownerSessionId: member.sessionId,
            brief: input.brief,
            origin: { kind: "leader", key: JSON.stringify([call.sessionID, call.messageID, call.id]) },
          })
          return { content: JSON.stringify(work) }
        } catch (error) {
          return { content: error instanceof Error ? error.message + " Retry from Camp." : retry }
        }
      },
    }),
  )
  return {
    ...api,
    authorize,
    async dispose() {
      controller.abort()
      for (const resolve of pending.values()) resolve({ error: retry })
      await Promise.all([tools.dispose(), guard.dispose(), hook.dispose(), registration.dispose()])
    },
  }
}

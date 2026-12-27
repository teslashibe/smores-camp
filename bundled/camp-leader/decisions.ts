import { createHash } from "node:crypto"
import { TERMINAL } from "./events.js"
import type { Context, createRosterBridge } from "./roster.js"
import { createWorkStore, type Work, type WorkStore, type WorkSummary } from "./work.js"

export interface DecisionInput {
  intent?: "status" | "new" | "resume" | "retry" | "review" | "choose"
  brief?: string
  memberId?: string
  workId?: string
  attemptId?: string
  childSessionId?: string
  questionId?: string
  topic?: string
}
type Choice = Pick<WorkSummary, "id" | "memberId" | "title" | "state" | "question" | "updatedAt">
type Route =
  | { action: "start" }
  | { action: "ask"; question: string; choices: Choice[] }
  | { action: "status" | "resume" | "retry" | "review"; work: Work }
  | { action: "blocked"; reason: string }

const blocked = (reason: string): Route => ({ action: "blocked", reason })
const ask = (question: string, choices: Choice[] = []): Route => ({ action: "ask", question, choices })
const choice = (work: WorkSummary, question = work.question): Choice => ({
  id: work.id,
  memberId: work.memberId,
  state: work.state,
  updatedAt: work.updatedAt,
  ...(work.title && { title: work.title }),
  ...(question && { question }),
})
const status =
  /^(?:how(?:'s| is| are)\b.*\b(?:going|doing|progressing)|(?:what(?:'s| is) (?:the )?)?(?:status|progress|updates?)\b|any (?:news|updates?|progress)\b|is .+ (?:done|ready|finished)\b|where (?:is|are|did)\b)/i
const continuation =
  /^(?:continue|resume|carry on|pick up|follow up|keep going|(?:do|handle|take care of) (?:that|it|this))\b/i
const assent = /^(?:yes|approved?|allow(?: once)?|go ahead|proceed)[.!\s]*$/i

// Asking for a delivery outcome is a lookup, even with no matching card.
// Keep direct instructions such as "Run the checks" available for dispatch.
const outcome =
  /^(?:what (?:has |was |got |is )?(?:shipped|merged|deployed|released|finished|completed|done|changed)|(?:did|have|has|are|is|was|were) (?:the |my |our |those )?(?:checks?|tests?|build|ci|pr|pull request|release|deployment|patch|change|it|that|this|work|task|job)\b.*\b(?:pass(?:ed|ing)?|fail(?:ed|ing)?|merged?|ship(?:ped)?|deploy(?:ed)?|live|ready|done|green|finished|completed))\b/i

function intentOf(input: DecisionInput, brief: string) {
  const question = brief.replace(/[’‘]/g, "'")
  if (
    input.intent === "status" ||
    status.test(question) ||
    outcome.test(question) ||
    /^what(?: (?:are you|is .+) working on|(?:'s| is) blocking)\b/i.test(question)
  )
    return "status"
  if (input.intent === "review" || assent.test(brief)) return "review"
  if (input.intent === "retry") return "retry"
  return continuation.test(brief) ? "resume" : input.intent
}

// Resolve references before admission. Recency orders choices, never breaks a tie
// between plausible jobs. Only load a full record once we have a unique match.
export async function route(store: WorkStore, input: DecisionInput): Promise<Route> {
  const brief = (input.brief || "").trim().replace(/^(?:please\s+|can you\s+|could you\s+)+/i, "")
  const intent = intentOf(input, brief)
  const explicit = input.workId || brief.match(/\bwork-[a-f0-9]{24}\b/i)?.[0]
  const topic = input.topic?.trim().toLowerCase()
  if (!brief && !intent && !explicit && !input.childSessionId) return ask("What would you like your teammate to do?")
  await store.recover()
  const candidates: WorkSummary[] = []
  if (!explicit) {
    let cursor: string | undefined
    do {
      const state = !input.childSessionId && intent === "review" ? "needs-user" : undefined
      const page = await store.list({
        memberId: input.memberId,
        state,
        cursor,
        limit: topic || input.childSessionId ? 100 : 2,
      })
      for (const item of page.items) {
        if (input.childSessionId && item.childSessionId !== input.childSessionId) continue
        if (
          !input.childSessionId &&
          topic &&
          ![item.title, item.question?.text, item.result?.summary].some((value) => value?.toLowerCase().includes(topic))
        )
          continue
        candidates.push(item)
        if (candidates.length === 2) break
      }
      cursor = page.next
    } while (cursor && candidates.length < 2)
    if (intent === "new" && /^(?:retry|try again|rerun)\b/i.test(brief))
      return ask(
        "Retry needs the failed work ID and explicit retry intent. Which card did you mean?",
        candidates.map((item) => choice(item)),
      )
    if (intent === "new" && !input.childSessionId && !topic && !input.questionId)
      return brief ? { action: "start" } : ask("What would you like your teammate to do?")
    if (candidates.length > 1)
      return ask(
        "Which job did you mean?",
        candidates.map((item) => choice(item)),
      )
  }
  const id = explicit || candidates[0]?.id
  const work = id && (await store.get(id))
  if (
    !work ||
    (input.memberId && work.memberId !== input.memberId) ||
    (input.childSessionId && work.childSessionId !== input.childSessionId) ||
    (input.attemptId && work.attemptId !== input.attemptId)
  ) {
    if (!explicit && !input.childSessionId && !input.questionId && brief && intent === "new") return { action: "start" }
    return ask("Which job should I look up?")
  }
  if (intent === "status") return { action: "status", work }
  if (intent === "retry") {
    if (!input.workId && !input.childSessionId) return ask("Which failed card should I retry?", [choice(work)])
    if (work.state !== "failed")
      return blocked("Only a failed job can be retried here. Check the existing card before starting another attempt.")
    if (input.questionId) return stale
    return { action: "retry", work }
  }
  if (intent === "resume" && work.state === "failed")
    return blocked(
      "This attempt failed. If the user explicitly asks to retry, use retry with this work ID to create a new attempt on the same card.",
    )

  if (input.questionId && !work.questions.some((q) => q.id === input.questionId)) return stale
  if (work.state === "needs-user" && work.question) {
    if (!input.questionId && work.questions.length > 1)
      return ask(
        "Which request should I open?",
        work.questions.map((question) => choice(work, question)),
      )
    return { action: "review", work }
  }
  if (intent === "review") return blocked("There is no current request to approve. Keep the action on hold.")
  if (intent === "resume" && work.childSessionId) return { action: "resume", work }
  return { action: "status", work }
}

interface NativeRequest {
  id: string
  sessionID: string
  action?: string
  resources?: readonly string[]
  fields?: { options?: { label: string }[] }[]
  metadata?: { expiresAt?: number }
}
interface NativeEvent {
  type: string
  data: Partial<NativeRequest> & { form?: NativeRequest; requestID?: string; reply?: string }
}
interface Evaluation {
  sessionID: string
  action: string
  resources: readonly string[]
  effect: "allow" | "ask" | "deny"
  message?: string
}
type Registration = { dispose(): Promise<void> }
interface DecisionContext extends Context {
  session: Context["session"] & { create?: unknown }
  event?: { subscribe(input: { types: string[]; signal: AbortSignal }): AsyncIterable<NativeEvent> }
  permission?: { hook(name: "evaluate", callback: (input: Evaluation) => Promise<void>): Promise<Registration> }
  tool: { transform(callback: (editor: { add(value: unknown): void }) => void): Promise<Registration> }
}
interface Reference {
  scope: string
  workId: string
  attemptId: string
  childSessionId: string
  questionId: string
}
const digest = (...values: unknown[]) => createHash("sha256").update(JSON.stringify(values)).digest("hex")
const key = (work: Work, id: string) => "camp/decision/" + digest(work.scope, work.id, work.attemptId, id)
const denial = (work: Work, action: string, resources: readonly string[]) =>
  "camp/denied/" + digest(work.scope, work.id, action, [...resources].sort())
const recommendation = "Check the action and every target. Decline if anything is unexpected."
const consequence = "Allow once lets this step proceed. Declining stops the requested action."
const stale = blocked("This request changed or is no longer authorized. Refresh the job before continuing.")

function decision(work: Work, request: NativeRequest, permission: boolean) {
  return {
    id: request.id,
    version: digest(work.attemptId, request),
    actor: "owner",
    scope: work.scope,
    workId: work.id,
    memberId: work.memberId,
    ownerSessionId: work.ownerSessionId,
    attemptId: work.attemptId,
    childSessionId: request.sessionID,
    questionId: request.id,
    kind: permission ? "permission" : "form",
    options: permission
      ? ["reject", "once"]
      : request.fields?.flatMap((f) => f.options?.map((o) => o.label.slice(0, 160)) || []).slice(0, 20) || [],
    recommendation: permission ? recommendation : "Check the requested information and answer only this question.",
    consequence: permission ? consequence : "An answer goes to this job. It grants no permissions.",
    expiresAt: request.metadata?.expiresAt ?? null,
  }
}

async function childWork(ctx: Context, sessionID: string) {
  const info = await ctx.session.get({ sessionID })
  const meta = info?.metadata
  if (info?.id !== sessionID || !meta?.campWorkId || !meta.campScope || info.fork || !info.parentID) return
  const work = await createWorkStore(ctx.storage, meta.campScope).get(meta.campWorkId)
  if (
    work &&
    work.scope === meta.campScope &&
    work.attemptId === meta.campAttemptId &&
    work.memberId === meta.campMemberId &&
    work.childSessionId === sessionID &&
    work.ownerSessionId === info.parentID
  )
    return work
}

// Only the native request service answers. These events are observations, never
// instructions to send another prompt, grant an action or resume a session.
async function observe(ctx: Context, event: NativeEvent) {
  const request = event.data.form || event.data
  const id = event.data.requestID || request.id
  if (!request.sessionID || !id) return
  const work = await childWork(ctx, request.sessionID)
  if (!work) return
  const prefix = key(work, id)
  if (event.type === "permission.asked" || event.type === "form.created") {
    const value = decision(work, request as NativeRequest, event.type === "permission.asked")
    const refused = request.action && denial(work, request.action, request.resources || [])
    await ctx.storage.set(prefix, { ...value, refused: refused || null })
    return
  }
  const state = event.data.reply === "reject" ? "denied" : event.type === "form.cancelled" ? "cancelled" : "answered"
  await ctx.storage.set(prefix + "/settled", state)
  if (state !== "denied") return
  const saved = await ctx.storage.get(prefix)
  if (saved?.refused) await ctx.storage.set(saved.refused, true)
}

const object = { type: "object", additionalProperties: true }
const text = { type: "string", minLength: 1, maxLength: 4096 }
const fields = {
  intent: { type: "string", enum: ["status", "new", "resume", "retry", "review", "choose"] },
  memberId: text,
  workId: text,
  attemptId: text,
  childSessionId: text,
  questionId: text,
  topic: text,
  brief: { ...text, maxLength: 32000 },
}
const identity = { scope: text, rootSessionID: text }
const rpc = {
  id: "camp-decisions",
  methods: {
    route: {
      input: {
        type: "object",
        properties: { ...identity, ...fields },
        required: Object.keys(identity),
        additionalProperties: false,
      },
      output: object,
    },
    inspect: {
      input: {
        type: "object",
        properties: { ...identity, workId: text, attemptId: text, childSessionId: text, questionId: text },
        required: [...Object.keys(identity), "workId", "attemptId", "childSessionId", "questionId"],
        additionalProperties: false,
      },
      output: object,
    },
  },
  events: { review: { schema: object } },
}

export async function createDecisions(
  ctx: DecisionContext,
  roster: Awaited<ReturnType<typeof createRosterBridge>>,
  dispatch: {
    authorize(work: Work): Promise<boolean>
    retry?(ref: { scope: string; id: string; attemptId: string; childSessionId?: string; key: string }): Promise<Work>
  },
) {
  async function inspect(ref: Reference) {
    const work = await childWork(ctx, ref.childSessionId)
    const question = work?.questions.find((item) => item.id === ref.questionId)
    if (
      !work ||
      work.scope !== ref.scope ||
      work.id !== ref.workId ||
      work.attemptId !== ref.attemptId ||
      work.state !== "needs-user" ||
      !question ||
      question.kind === "clarification" ||
      !(await dispatch.authorize(work))
    )
      return
    const prefix = key(work, ref.questionId)
    if (await ctx.storage.get(prefix + "/settled")) return
    const current = await createWorkStore(ctx.storage, ref.scope).get(work.id)
    if (current?.lastSequence !== work.lastSequence || current.attemptId !== work.attemptId) return
    const value =
      (await ctx.storage.get(prefix)) ||
      decision(work, { id: question.id, sessionID: ref.childSessionId }, question.kind === "permission")
    if (
      value.kind !== question.kind ||
      (value.expiresAt !== null && (!Number.isFinite(value.expiresAt) || value.expiresAt <= Date.now()))
    )
      return
    return { ...value, version: digest(value.version, work.lastSequence) }
  }
  async function decide(scope: string, input: DecisionInput) {
    const result = await route(createWorkStore(ctx.storage, scope), input)
    if (result.action === "resume" && !(await dispatch.authorize(result.work))) return stale
    return result
  }
  const controller = new AbortController()
  if (!ctx.session.create) return { route: decide, dispose: async () => {} }
  const registration = await ctx.rpc.register(rpc, {
    route: async (input: DecisionInput & { scope: string; rootSessionID: string }) =>
      (await roster.binding(input.rootSessionID))?.scope === input.scope ? decide(input.scope, input) : stale,
    inspect: async (input: Reference & { rootSessionID: string }) =>
      (await roster.binding(input.rootSessionID))?.scope === input.scope ? (await inspect(input)) || stale : stale,
  })
  const tool = await ctx.tool.transform((editor) => {
    editor.add({
      name: "camp_decide",
      options: { codemode: false },
      description:
        "Find the referenced job, clarify ambiguity or review a pending native approval. Use retry only when the user explicitly asks to retry a failed work ID; it creates a new child attempt on that same card with the original task. Cannot grant permission.",
      input: { type: "object", properties: fields, required: ["intent"], additionalProperties: false },
      async execute(
        input: DecisionInput,
        context: { sessionID: string; agent: string; messageID?: string; id?: string },
      ) {
        const binding = context.agent === "camp-leader" && (await roster.binding(context.sessionID))
        if (!binding) return { content: "Camp decisions unavailable for this session" }
        const result = await decide(binding.scope, input)
        if (result.action === "retry") {
          if (!context.id || !context.messageID || !dispatch.retry)
            return {
              content: JSON.stringify(
                blocked("Retry needs an explicit saved tool call and a connected Camp dispatcher."),
              ),
            }
          const retryKey =
            "camp/decision/retry/" + digest(binding.scope, context.sessionID, context.messageID, context.id)
          const previous = await ctx.storage.get(retryKey)
          if (previous) {
            if (previous.workId !== result.work.id) return { content: JSON.stringify(stale) }
            const current = await createWorkStore(ctx.storage, binding.scope).get(result.work.id)
            return { content: JSON.stringify(current ? { action: "status", work: current } : stale) }
          }
          // Reserve this explicit user request before a potentially uncertain
          // handoff. Replayed tool calls inspect the same card, never retry again.
          await ctx.storage.set(retryKey, { workId: result.work.id, attemptId: result.work.attemptId })
          try {
            const work = await dispatch.retry({
              scope: result.work.scope,
              id: result.work.id,
              attemptId: result.work.attemptId,
              childSessionId: result.work.childSessionId,
              key: retryKey,
            })
            return { content: JSON.stringify({ action: "retry", work }) }
          } catch (error) {
            return {
              content: JSON.stringify(
                blocked(error instanceof Error ? error.message : "Check the same card before another explicit retry."),
              ),
            }
          }
        }
        if (result.action !== "review") return { content: JSON.stringify(result) }
        const work = result.work
        if (!work.childSessionId || !work.question) return { content: JSON.stringify(stale) }
        const value = await inspect({
          scope: work.scope,
          workId: work.id,
          attemptId: work.attemptId,
          childSessionId: work.childSessionId,
          questionId: input.questionId || work.question.id,
        })
        if (!value) return { content: JSON.stringify(stale) }
        await registration.events.emit("review", { ...value, rootSessionID: context.sessionID })
        return {
          content: JSON.stringify({
            action: "review",
            workId: work.id,
            recommendation: value.recommendation,
            consequence: value.consequence,
          }),
        }
      },
    })
  })
  const policy = await ctx.permission?.hook?.("evaluate", async (event) => {
    if (event.effect === "deny") return
    const work = await childWork(ctx, event.sessionID)
    if (!work) return
    if (TERMINAL.has(work.state) || !(await dispatch.authorize(work))) {
      event.effect = "deny"
      event.message = "This job is no longer authorized."
      return
    }
    if (await ctx.storage.get(denial(work, event.action, event.resources))) {
      event.effect = "deny"
      event.message = "This step was declined for this job."
      return
    }
    if (["read", "list", "glob", "grep", "question"].includes(event.action)) return
    event.effect = "ask"
    event.message = [event.message, recommendation, consequence].filter(Boolean).join(" ")
  })
  async function watch() {
    if (!ctx.event) return
    const types = ["permission.asked", "permission.replied", "form.created", "form.replied", "form.cancelled"]
    for await (const event of ctx.event.subscribe({ types, signal: controller.signal })) {
      if (controller.signal.aborted) return
      await observe(ctx, event).catch(() => console.warn("Camp could not record a decision"))
    }
  }
  void watch().catch(() => {
    if (!controller.signal.aborted) console.warn("Camp decision events unavailable")
  })
  return {
    route: decide,
    async dispose() {
      controller.abort()
      await Promise.all([tool.dispose(), registration.dispose(), policy?.dispose()])
    },
  }
}

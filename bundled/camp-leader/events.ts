import type { Work, WorkState } from "./work.js"

export interface WorkQuestion {
  id: string
  text: string
  kind: "form" | "permission" | "clarification"
}
export interface WorkResult {
  verified: boolean
  kind: "answer" | "file"
  messageId: string
  path?: string
  summary?: string
}
export interface WorkSource {
  type: string
  sessionId: string
  eventId: string
  after?: string
}
export interface WorkEvent {
  workId: string
  attemptId: string
  sequence: number
  eventId: string
  error?: string
  report?: string
  remote?: Work["remote"]
  type:
    | "reported"
    | "remote-linked"
    | "rejected"
    | "cancelled"
    | "bound"
    | "delivered"
    | "started"
    | "question"
    | "answered"
    | "completed"
    | "failed"
    | "interrupted"
    | "resume"
    | "retry"
  at: number
  childSessionId?: string
  rebind?: boolean
  question?: WorkQuestion
  questionId?: string
  result?: WorkResult
  source?: WorkSource
  sourceLinks?: string[]
}
// Keep the index and its replay journal to references and short previews.
// Full answers and files remain in their source session and workspace.
export function normalizeEvent(input: WorkEvent): WorkEvent {
  return {
    workId: input.workId,
    attemptId: input.attemptId,
    sequence: input.sequence,
    eventId: input.eventId,
    type: input.type,
    error: input.error?.slice(0, 500),
    report: input.report?.slice(0, 500),
    remote: input.remote,
    at: input.at,
    childSessionId: input.childSessionId,
    rebind: input.rebind,
    questionId: input.questionId,
    question: input.question
      ? { id: input.question.id, kind: input.question.kind, text: input.question.text.slice(0, 2000) }
      : undefined,
    result: input.result
      ? {
          verified: input.result.verified,
          kind: input.result.kind,
          messageId: input.result.messageId,
          path: input.result.path,
          summary: input.result.summary?.slice(0, 2000),
        }
      : undefined,
    source: input.source
      ? {
          type: input.source.type,
          sessionId: input.source.sessionId,
          eventId: input.source.eventId,
          after: input.source.after,
        }
      : undefined,
    sourceLinks: input.sourceLinks?.slice(-64),
  }
}

export const TERMINAL = new Set<WorkState>(["done", "failed", "interrupted"])

// Only correlated execution results may finish work. A session becoming idle or
// a later unrelated assistant reply never supplies completion evidence.
export function reduceWork(work: Work, event: WorkEvent): Work {
  const next = structuredClone(work)
  next.lastSequence = event.sequence
  next.lastEventId = event.eventId
  if (event.at < work.createdAt) return next
  if (event.type === "retry" || event.type === "resume") {
    if (!TERMINAL.has(work.state)) return next
    if (event.type === "retry") {
      if (event.attemptId === work.attemptId) return next
      next.attemptId = event.attemptId
      next.attempt += 1
      if (event.rebind) delete next.childSessionId
      else next.childSessionId = event.childSessionId || work.childSessionId
    } else if (work.attemptId !== event.attemptId || !work.childSessionId) return next
    next.state = "queued"
    delete next.error
    delete next.report
    delete next.remote
    delete next.question
    next.questions = []
    delete next.result
    delete next.deliveryMessageId
    delete next.startedAt
    delete next.startedEventId
  } else {
    if (event.attemptId !== work.attemptId || TERMINAL.has(work.state)) return next
    if (event.type === "remote-linked") {
      if (
        work.state !== "verifying" ||
        work.remote ||
        !event.remote ||
        !work.childSessionId ||
        work.childSessionId !== event.childSessionId
      )
        return next
      next.remote = event.remote
    } else if (event.type === "reported") {
      if (
        work.state !== "queued" ||
        !work.childSessionId ||
        event.childSessionId !== work.childSessionId ||
        !event.report
      )
        return next
      // An adapter receipt has no session.execution.succeeded or assistant
      // message. Surface the report without minting completion evidence.
      next.state = "verifying"
      next.report = event.report
      next.title = event.report.slice(0, 120)
    } else if (event.type === "rejected") {
      if (work.state !== "queued") return next
      next.state = "failed"
      next.error = event.error || "Cannot start this task. Retry from Camp."
    } else if (event.type === "cancelled") {
      next.state = "interrupted"
      next.error = "Cancelled"
      next.questions = []
      delete next.question
    } else if (event.type === "bound") {
      if (work.state !== "queued" || !event.childSessionId) return next
      next.childSessionId = event.childSessionId
    } else {
      const source = event.source
      if (!work.childSessionId || !source || source.sessionId !== work.childSessionId || !source.eventId) return next
      if (event.type === "delivered") {
        if (
          source.type !== "session.inbox.delivered" ||
          !source.eventId.startsWith("msg_camp_") ||
          work.deliveryMessageId
        )
          return next
        next.deliveryMessageId = source.eventId
      } else if (event.type === "started") {
        if (work.state !== "queued" || source.type !== "session.execution.started") return next
        next.state = "running"
        next.startedAt = event.at
        next.startedEventId = source.eventId
      } else {
        const nativeForm =
          work.origin.kind === "scheduled" &&
          !!work.report &&
          !work.startedEventId &&
          (work.state === "verifying" || work.state === "needs-user") &&
          ((event.type === "question" && event.question?.kind === "form" && source.type === "form.created") ||
            (event.type === "answered" && source.type === "form.replied"))
        if (!nativeForm && (!work.startedAt || event.at < work.startedAt || work.startedEventId !== source.after))
          return next
        if (event.type === "question") {
          if (
            !event.question?.id ||
            !event.question.text ||
            !["form.created", "permission.asked", "camp.clarification"].includes(source.type)
          )
            return next
          next.state = "needs-user"
          next.questions = [...work.questions.filter((question) => question.id !== event.question!.id), event.question]
          next.question = next.questions[0]
        } else if (event.type === "answered") {
          if (
            !work.questions.some((question) => question.id === event.questionId) ||
            !["form.replied", "permission.replied", "camp.answer"].includes(source.type)
          )
            return next
          next.questions = work.questions.filter((question) => question.id !== event.questionId)
          next.question = next.questions[0]
          next.state = next.questions.length ? "needs-user" : nativeForm ? "verifying" : "running"
        } else if (event.type === "completed") {
          if (
            work.state !== "running" ||
            work.question ||
            source.type !== "session.execution.succeeded" ||
            !event.result?.verified ||
            !event.result.messageId ||
            (event.result.kind === "file" && !event.result.path)
          )
            return next
          next.state = "done"
          next.result = event.result
        } else if (event.type === "failed") {
          if (source.type !== "session.execution.failed") return next
          next.state = "failed"
        } else if (event.type === "interrupted") {
          if (source.type !== "session.execution.interrupted") return next
          next.state = "interrupted"
        }
      }
    }
  }
  next.updatedAt = Math.max(work.updatedAt, event.at)
  next.sourceLinks = [...new Set([...work.sourceLinks, ...(event.sourceLinks || [])])].slice(-64)
  next.history = [
    ...work.history,
    {
      eventId: event.eventId,
      type: event.type,
      attemptId: event.attemptId,
      at: event.at,
      state: next.state,
      childSessionId: next.childSessionId,
    },
  ].slice(-100)
  return next
}

export interface SessionEvent {
  id: string
  type: string
  created: number
  data: { sessionID?: string; [key: string]: unknown }
}
export interface EventCorrelation {
  workId: string
  attemptId: string
  childSessionId: string
  startedEventId?: string
  nextSequence: number
}
// Callers obtain result evidence from the matching execution's saved message,
// never from model-authored claims or the latest message in another turn.
export function correlateEvent(
  event: SessionEvent,
  correlation: EventCorrelation,
  evidence?: WorkResult,
): WorkEvent | undefined {
  const form = event.data.form as { id: string; sessionID: string; title: string } | undefined
  const sessionId = event.type === "form.created" ? form?.sessionID : event.data.sessionID
  if (sessionId !== correlation.childSessionId) return
  const kinds: Record<string, WorkEvent["type"]> = {
    "session.execution.started": "started",
    "session.execution.succeeded": "completed",
    "session.execution.failed": "failed",
    "session.execution.interrupted": "interrupted",
    "form.created": "question",
    "permission.asked": "question",
    "form.replied": "answered",
    "permission.replied": "answered",
  }
  const type = kinds[event.type]
  if (!type || (type === "completed" && !evidence)) return
  const question =
    event.type === "form.created" && form
      ? { id: form.id, text: form.title, kind: "form" as const }
      : event.type === "permission.asked"
        ? {
            id: String(event.data.id || ""),
            text: String(event.data.message || event.data.action || "Permission needed"),
            kind: "permission" as const,
          }
        : undefined
  return {
    workId: correlation.workId,
    attemptId: correlation.attemptId,
    sequence: correlation.nextSequence,
    eventId: event.id,
    type,
    at: event.created,
    result: evidence,
    question,
    questionId: type === "answered" ? String(event.data.requestID || event.data.id || "") : undefined,
    source: {
      type: event.type,
      sessionId: correlation.childSessionId,
      eventId: event.id,
      after: correlation.startedEventId,
    },
  }
}

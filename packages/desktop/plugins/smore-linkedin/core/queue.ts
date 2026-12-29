import type { EnrollmentRow, RowResult, SequenceReview, SequenceResult } from "../adapter"
import type { ReplyArgs } from "../inbox"
import type { Receipt, Settings } from "./types"

export type Input = Record<string, unknown>
export type ICP = { connection_id: string; icp: string; signals: string[]; sequence_preferences: string; threshold?: number }
export type Card = EnrollmentRow & { connection_id: string; state: RowResult["state"] | "new"; detail: string; key?: string }
type Enrollment = { key: string; sender_urn: string; request: Input; ids: string[] }
export type Activation = {
  revision: number; sender: string; review: SequenceReview; state: "new" | SequenceResult["state"]
  detail: string; key?: string; request?: Input
}
export type Reply = { key: string; args: ReplyArgs; receipt: Receipt }
export type Queue = { cards: Card[]; activations: Activation[]; replies: Reply[]; enrollments: Enrollment[] }
export type Files = { queue: Queue; icp: ICP | null; settings: Settings }
export const blank = (): Queue => ({ cards: [], activations: [], replies: [], enrollments: [] })
export const text = (value: unknown): value is string => typeof value === "string" && !!value.trim()
export const record = (value: unknown): value is Input => !!value && typeof value === "object" && !Array.isArray(value)
export const steps = ["after_accept", "follow_up", "request_email", "thank_you"] as const

export function validICP(value: unknown): value is ICP {
  return record(value) && text(value.connection_id) && text(value.icp) && text(value.sequence_preferences) &&
    Array.isArray(value.signals) && value.signals.length > 0 && value.signals.every(text) &&
    (value.threshold === undefined || (typeof value.threshold === "number" && Number.isSafeInteger(value.threshold) && value.threshold >= 1))
}

function exactRow(c: Card, request: Input, row: Input) {
  if (request.connection_id !== c.connection_id || c.first_message !== row.first_message || row.row_id !== c.row_id) return false
  if (text(request.existing_batch_id)) {
    return request.skip_active === true && text(request.name) && request.account_campaign_id === undefined &&
      Object.keys(row).every(key => key === "row_id" || key === "first_message")
  }
  if (!text(request.account_campaign_id) || !text(c.invitation_note) || c.invitation_note !== row.invitation_note ||
      c.profile_url !== row.profile_url || c.first_name !== row.first_name || (c.first_name ? c.company : undefined) !== row.company ||
      row.last_name !== undefined || row.title !== undefined) return false
  const context = row.signal_context
  if (row.voice_confirmation === undefined) return context === undefined
  return row.voice_confirmation === true && record(context) && c.signal_type === context.signal_type &&
    c.signal_summary === context.signal_summary && c.source_url === context.source_url && c.observed_at === context.observed_at
}

function exactActivation(a: Activation, request: Input) {
  return request.defaults_revision === a.revision && Array.isArray(request.account_ids) &&
    request.account_ids.length === 1 && request.account_ids[0] === a.sender &&
    Object.keys(request).every(field => field === "defaults_revision" || field === "account_ids")
}

export function validFile(value: Files[keyof Files], kind: keyof Files, cited: (v: unknown) => boolean) {
  if (kind === "icp") return validICP(value)
  if (kind === "settings") return !!value && "channel" in value && record(value.channel) && typeof value.learningEnabled === "boolean"
  const q = value as Queue
  if (!q || ![q.cards, q.activations, q.replies, q.enrollments].every(Array.isArray)) return false
  const keys = new Set<string>()
  const ids = new Set<string>()
  function unique(key: string) {
    if (!text(key) || keys.has(key) || !/^[a-zA-Z0-9._:-]{1,128}$/.test(key)) return false
    keys.add(key)
    return true
  }
  const linked = new Map<string, { key: string; request: Input; row: Input }>()
  for (const e of q.enrollments) {
    if (!e || !unique(e.key) || !text(e.sender_urn) || e.request?.idempotency_key !== e.key || !Array.isArray(e.ids) || !e.ids.length ||
        !Array.isArray(e.request.rows) || e.ids.length !== e.request.rows.length) return false
    for (const [i, id] of e.ids.entries()) {
      const row = e.request.rows[i]
      if (!text(id) || linked.has(id) || !record(row) || row.row_id !== id) return false
      linked.set(id, { key: e.key, request: e.request, row })
    }
  }
  for (const c of q.cards) {
    const saved = linked.get(c?.row_id)
    if (!cited(c) || !text(c.row_id) || ids.has(c.row_id) || !text(c.connection_id) || typeof c.detail !== "string" ||
        !["new", "enrolled", "skipped", "blocked", "checking"].includes(c.state) || c.key !== saved?.key ||
        (saved && !exactRow(c, saved.request, saved.row)) ||
        (c.state === "new" && c.key) || (!c.key && !["new", "skipped"].includes(c.state))) return false
    ids.add(c.row_id)
  }
  if ([...linked.keys()].some(id => !ids.has(id))) return false
  const activations = new Set<string>()
  const checking = new Set<string>()
  for (const a of q.activations) {
    if (!a || !text(a.sender) || !a.review || a.review.sender?.connection_id !== a.sender ||
        !text(a.review.sender.member_urn) || a.revision !== a.review.defaults_revision || !Number.isSafeInteger(a.revision) || a.revision < 1 ||
        !Array.isArray(a.review.steps) || !a.review.steps.length || new Set(a.review.steps).size !== a.review.steps.length ||
        !a.review.steps.every(s => steps.includes(s) && text(a.review.templates?.[s]) && text(a.review.previews?.[s])) ||
        !["new", "checking", "blocked", "applied"].includes(a.state) ||
        (a.state === "new" ? a.key !== undefined || a.request !== undefined :
          !a.key || !unique(a.key) || !record(a.request) || !exactActivation(a, a.request))) return false
    const id = JSON.stringify([a.sender, a.revision])
    if (activations.has(id) || (a.state === "checking" && checking.has(a.sender))) return false
    activations.add(id)
    if (a.state === "checking") checking.add(a.sender)
  }
  return q.replies.every(r => r && unique(r.key) && text(r.args?.connection_id) && text(r.args.conversation_urn) &&
    (r.args.additional_message ? r.args.additional_message === true && r.args.expected_inbound_urn === "" && text(r.args.anchor_message_urn) :
      text(r.args.expected_inbound_urn) && r.args.anchor_message_urn === undefined) &&
    text(r.args.body) && ["checking", "queued", "submitted", "blocked", "sent"].includes(r.receipt?.state) &&
    (r.receipt.receiptId === undefined || text(r.receipt.receiptId)) &&
    (r.receipt.runId === undefined || (text(r.receipt.runId) && text(r.receipt.receiptId))) &&
    (["checking", "blocked"].includes(r.receipt.state) || text(r.receipt.runId)))
}

const locked = () => new Error("This approval changed or is already being checked. Review its status before continuing.")

export function lockRows(q: Queue, key: string, request: Input, sender_urn: string) {
  if (!text(sender_urn) || request.idempotency_key !== key || !Array.isArray(request.rows) || !request.rows.length) throw locked()
  const byID = new Map(q.cards.map(c => [c.row_id, c]))
  const ids: string[] = []
  for (const row of request.rows) {
    if (!record(row) || !text(row.row_id)) throw locked()
    const c = byID.get(row.row_id)
    if (!c || c.state !== "new" || c.key || !exactRow(c, request, row)) throw locked()
    ids.push(c.row_id)
    c.state = "checking"
    c.key = key
  }
  q.enrollments.push({ key, sender_urn, request, ids })
}

export function lockActivation(q: Queue, card: Activation, key: string, request: Input) {
  const entry = q.activations.find(a => a.sender === card.sender && a.revision === card.revision)
  if (!entry || entry.state !== "new" || JSON.stringify(entry) !== JSON.stringify(card) || !exactActivation(entry, request) ||
      q.activations.some(a => a.sender === card.sender && a.state === "checking")) throw locked()
  Object.assign(entry, { key, request, state: "checking" })
}

export function settleRows(q: Queue, key: string, results: RowResult[]) {
  const byId = new Map(results.map(r => [r.row_id, r]))
  if (byId.size !== results.length) throw locked()
  for (const c of q.cards) {
    if (c.key !== key || c.state !== "checking") continue
    const r = byId.get(c.row_id)
    if (r) {
      c.state = r.state
      c.detail = r.detail
    }
  }
}

export function pendingReply(q: Queue, id: string, conversation: string) {
  return q.replies.find(r => r.args.connection_id === id && r.args.conversation_urn === conversation &&
    !["sent", "blocked"].includes(r.receipt.state))
}

export function lockReply(q: Queue, key: string, args: ReplyArgs) {
  if (pendingReply(q, args.connection_id, args.conversation_urn) ||
      q.replies.some(r => r.receipt.state === "sent" && r.args.connection_id === args.connection_id &&
        r.args.conversation_urn === args.conversation_urn && r.args.expected_inbound_urn === args.expected_inbound_urn &&
        r.args.anchor_message_urn === args.anchor_message_urn)) throw locked()
  q.replies.unshift({ key, args, receipt: { state: "checking" } })
}

export function QueueStore(write: (q: Queue) => Promise<void>, current: () => boolean, changed: () => void) {
  let queue = blank()
  let writing = Promise.resolve()
  let available = false
  function ready() {
    if (!available || !current()) throw new Error("Reload this workspace to check saved approvals.")
  }
  function update(edit: (draft: Queue) => void) {
    const result = writing.then(async () => {
      ready()
      const copy: Queue = JSON.parse(JSON.stringify(queue))
      edit(copy)
      try {
        await write(copy)
        ready()
        queue = copy
        changed()
      } catch (e) {
        available = false
        throw e
      }
    })
    writing = result.catch(() => {})
    return result
  }
  return { get value() { return queue }, get available() { return available }, update,
    start(q: Queue) { if (available || !current()) throw locked(); queue = q; available = true } }
}

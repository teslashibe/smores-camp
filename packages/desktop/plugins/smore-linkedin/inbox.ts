import type { BeforeSend, Contract, Dispatch, Receipt } from "./core/types"

export const inboxFilters = ["Needs reply", "Waiting on them", "Meeting booked", "All"] as const
export type InboxFilter = typeof inboxFilters[number]
export type InboxSender = { connection_id: string; member_urn?: string; can_send?: boolean }
type InboxGuard = { start(): void; beforeSend: BeforeSend }
export type ConversationMark = "done" | "waiting_on_us"

export interface InvitationContext {
  note: string
  sent_at: string
  source_batch_id?: string
  source_row_id?: string
  provider_message_urn?: string
}

export interface Message {
  urn: string
  conversation_urn: string
  sender_urn: string
  recipient_urn: string
  kind: "human" | "system" | "unknown"
  direction: "inbound" | "outbound" | "unknown"
  provenance?: "invitation" | ""
  body: string
  sent_at: string
  has_attachment: boolean
}

export interface Conversation {
  urn: string
  sender_urn: string
  recipient_urn: string
  latest_at: string
  needs_reply: boolean
  conversation_state: "" | ConversationMark | "meeting_booked"
  conversation_state_at?: string | null
  conversation_state_by?: string
  person: { name: string; first_name: string; title: string; company: string; linkedin_url: string } | null
  last_message?: Message
  invitation_context?: InvitationContext
  pending?: { kind: string; body: string; state: string; queued_at: string; message_urn?: string; run_id?: string }[]
}

export interface Thread {
  sender_urn: string
  conversation_urn: string
  deliveryUncertain: boolean
  invitation_context?: InvitationContext
  messages: Message[]
  newest_urn: string
  inbox_complete: boolean
  checked_at: string | null
}

export type ReplyArgs = Readonly<{
  connection_id: string
  conversation_urn: string
  body: string
  voice_confirmation?: true
} & (
  { expected_inbound_urn: string; additional_message?: never; anchor_message_urn?: never } |
  { expected_inbound_urn: ""; additional_message: true; anchor_message_urn: string }
)>

const nonblank = (value: unknown): value is string => typeof value === "string" && !!value.trim()
const selectSender = "Choose a connected LinkedIn sender in Settings."
const refreshThread = "Refresh the inbox and open the conversation again."

export function conversationKey(row: Conversation) {
  return JSON.stringify([row.sender_urn, row.urn, row.urn ? "" : row.recipient_urn])
}

export function conversationName(row: Conversation) {
  return row.person?.name?.trim() || row.person?.first_name?.trim() || row.recipient_urn || "LinkedIn member"
}

function sameObservation(a?: Message, b?: Message) {
  return !!a && !!b && a.urn === b.urn && a.conversation_urn === b.conversation_urn &&
    a.recipient_urn === b.recipient_urn && a.sender_urn === b.sender_urn && a.direction === b.direction &&
    a.kind === b.kind && (a.provenance ?? "") === (b.provenance ?? "") && a.body === b.body &&
    a.sent_at === b.sent_at && !!a.has_attachment === !!b.has_attachment
}

export function sameMessage(a?: Message, b?: Message) {
  return a?.provenance !== "invitation" && sameObservation(a, b)
}

export function sameAnchor(a: Conversation, b: Conversation) {
  return a.sender_urn === b.sender_urn && a.urn === b.urn && a.recipient_urn === b.recipient_urn &&
    conversationName(a) === conversationName(b) &&
    ((!a.last_message && !b.last_message) || sameObservation(a.last_message, b.last_message))
}

export function messageLabel(message: Message) {
  if (message.provenance === "invitation") return "Invitation"
  if (message.kind === "system") return "System"
  if (message.kind === "human" && message.direction === "outbound") return "You"
  if (message.kind === "human" && message.direction === "inbound") return "Reply"
  return "Unclassified"
}

export function conversationPreview(row: Conversation) {
  const message = row.last_message
  const invite = row.invitation_context
  if (!message || message.provenance === "invitation" || message.urn === invite?.provider_message_urn) {
    const note = invite?.note ?? message?.body
    if (note) return `Invitation: ${note}`
    return invite || message ? "Invitation without a note" : "No messages yet"
  }
  const text = message.body || (message.has_attachment ? "Attachment" : "No text")
  return `${messageLabel(message)}: ${text}`
}

export function inboxStage(row: Conversation): Exclude<InboxFilter, "All"> | "Done" | undefined {
  if (row.conversation_state === "meeting_booked") return "Meeting booked"
  if (row.conversation_state === "done") return "Done"
  if (row.conversation_state === "waiting_on_us" || row.needs_reply) return "Needs reply"
  const last = row.last_message
  if (last?.direction === "outbound" && last.kind === "human" && last.provenance !== "invitation" &&
      last.urn !== row.invitation_context?.provider_message_urn) return "Waiting on them"
}

export function searchConversations(rows: readonly Conversation[], query: string) {
  const term = query.trim().toLowerCase()
  return term ? rows.filter(row => [row.person?.name, row.person?.first_name, row.person?.company]
    .some(field => field?.toLowerCase().includes(term))) : rows
}

export function filterConversations(rows: readonly Conversation[], filter: InboxFilter) {
  return rows.filter(row => filter === "All" || inboxStage(row) === filter)
}

export function inboxCounts(rows: readonly Conversation[]): Record<InboxFilter, number> {
  const counts = { "Needs reply": 0, "Waiting on them": 0, "Meeting booked": 0, All: rows.length }
  for (const row of rows) {
    const filter = inboxStage(row)
    if (filter && filter !== "Done") counts[filter]++
  }
  return counts
}

export function inboxTime(value: string, thread = false, now = new Date()) {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ""
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())
  const age = (day(now) - day(date)) / 86400000
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][date.getDay()]
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][date.getMonth()]
  const calendar = `${month} ${date.getDate()}`
  const hour = date.getHours()
  const time = `${hour % 12 || 12}:${String(date.getMinutes()).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`
  if (thread) return `${weekday}, ${calendar}, ${time}`
  return age < 1 ? time : age < 7 ? `${weekday} ${time}` : calendar
}

type Page<T> = {
  items: T[]
  next_cursor?: string
  invitation_context?: InvitationContext
  inbox_complete?: boolean
  checked_at?: string | null
}

async function* pages<T>(api: Contract, name: string, args: Record<string, string>, dispatch?: Dispatch) {
  const seen = new Set<string>()
  let cursor = ""
  do {
    const page: Page<T> = await api.call<Page<T>>(name, { ...args, limit: 100, ...(cursor ? { cursor } : {}) },
      undefined, undefined, dispatch)
    if (!Array.isArray(page?.items) || (page.next_cursor !== undefined && typeof page.next_cursor !== "string")) {
      throw new Error("Couldn’t read this inbox page. Refresh the inbox.")
    }
    cursor = page.next_cursor ?? ""
    if (cursor && seen.has(cursor)) throw new Error("S’more repeated an inbox page. Refresh the inbox.")
    seen.add(cursor)
    yield page
  } while (cursor)
}

function overlap<T>(page: T[], prior: readonly T[], same: (a: T, b: T) => boolean) {
  if (page.length < 5) return -1
  const suffix = page.slice(-5)
  const at = prior.findIndex(item => same(item, suffix[0]))
  return at >= 0 && at + 5 < prior.length && suffix.every((item, index) => same(item, prior[at + index])) ? at + 5 : -1
}

export type Previous<T> = { items: T[]; reused: boolean }

export async function listConversations(api: Contract, senderUrn: string | undefined, dispatch?: Dispatch,
                                        prior?: Previous<Conversation>): Promise<Conversation[]> {
  if (!nonblank(senderUrn)) throw new Error(selectSender)
  const rows = new Map<string, Conversation>()
  for await (const page of pages<Conversation>(api, "smore_list_linkedin_conversations", { sender_urn: senderUrn }, dispatch)) {
    for (const row of page.items) {
      if (row?.sender_urn !== senderUrn || typeof row.urn !== "string" || (!row.urn && !nonblank(row.recipient_urn))) {
        throw new Error(refreshThread)
      }
      const key = conversationKey(row)
      const prior = rows.get(key)
      if (prior && !sameAnchor(prior, row)) throw new Error(refreshThread)
      if (!prior || row.pending?.some(message => message.state === "send_unknown")) rows.set(key, row)
    }
    if (page.next_cursor && prior) {
      const start = overlap(page.items, prior.items, (a, b) => a.latest_at === b.latest_at && sameAnchor(a, b))
      if (start < 0) continue
      const tail = prior.items.slice(start)
      if (tail.some(row => row.sender_urn !== senderUrn || !row.urn || row.pending?.length || rows.has(conversationKey(row)))) continue
      prior.reused = true
      return [...rows.values(), ...tail]
    }
  }
  return [...rows.values()]
}

export async function readThread(api: Contract, row: Conversation, dispatch?: Dispatch, prior?: Previous<Message>): Promise<Thread> {
  if (!nonblank(row.sender_urn)) throw new Error(selectSender)
  const args = { sender_urn: row.sender_urn, conversation_urn: row.urn }
  const thread: Thread = { ...args, newest_urn: "", messages: [], inbox_complete: false, checked_at: null,
    deliveryUncertain: row.pending?.some(p => p.state === "send_unknown") ?? false }
  if (row.invitation_context) thread.invitation_context = row.invitation_context
  if (!nonblank(row.urn)) return thread
  const seen = new Map<string, Message>()
  let first = true
  for await (const page of pages<Message>(api, "smore_get_linkedin_conversation", args, dispatch)) {
    if (first) {
      thread.inbox_complete = page.inbox_complete === true
      thread.checked_at = page.checked_at ?? null
      if (page.invitation_context) thread.invitation_context = page.invitation_context
      first = false
    }
    for (const message of page.items) {
      if (!nonblank(message?.urn) || message.conversation_urn !== row.urn || message.recipient_urn !== row.recipient_urn ||
          typeof message.body !== "string") throw new Error(refreshThread)
      const prior = seen.get(message.urn)
      if (prior) {
        if (!sameObservation(prior, message)) throw new Error(refreshThread)
        continue
      }
      seen.set(message.urn, message)
      if (!thread.newest_urn) thread.newest_urn = message.urn
      if (message.urn === thread.invitation_context?.provider_message_urn) continue
      if (message.provenance === "invitation") {
        thread.invitation_context ??= { note: message.body, sent_at: message.sent_at, provider_message_urn: message.urn }
        continue
      }
      thread.messages.push(message)
    }
    if (page.next_cursor && prior) {
      const start = overlap(page.items, prior.items, sameMessage)
      if (start < 0) continue
      const tail = prior.items.slice(start)
      if (tail.some(m => m.conversation_urn !== row.urn || m.recipient_urn !== row.recipient_urn ||
          seen.has(m.urn) || m.urn === thread.invitation_context?.provider_message_urn || m.provenance === "invitation")) continue
      prior.reused = true
      thread.messages.push(...tail)
      break
    }
  }
  thread.messages.reverse()
  return thread
}

export function replyMode(thread: Thread): "reply" | "follow-up" | undefined {
  const last = thread.messages.at(-1)
  if (thread.deliveryUncertain || !nonblank(thread.conversation_urn) || !last || last.conversation_urn !== thread.conversation_urn ||
      !nonblank(last.recipient_urn) || last.recipient_urn === thread.sender_urn ||
      !nonblank(last.urn) || last.urn !== thread.newest_urn || last.kind !== "human" ||
      last.provenance === "invitation" || last.urn === thread.invitation_context?.provider_message_urn) return
  if (last.direction === "outbound" && last.sender_urn === thread.sender_urn) return "follow-up"
  if (last.direction === "inbound" && last.sender_urn === last.recipient_urn) return "reply"
}

function checkBody(body: string) {
  if (!nonblank(body)) throw new Error("Write a message first.")
  if (body.length > 1000) throw new Error("Shorten your LinkedIn message to 1,000 characters or fewer.")
}

export function reviewReply(sender: InboxSender, thread: Thread, body: string, voiceConfirmation = false): ReplyArgs {
  if (!nonblank(sender.connection_id) || !nonblank(sender.member_urn) || sender.can_send === false) throw new Error(selectSender)
  if (sender.member_urn !== thread.sender_urn) throw new Error("The sender changed. Reopen this conversation with its original sender.")
  if (thread.deliveryUncertain) throw new Error(uncertain)
  checkBody(body)
  const mode = replyMode(thread)
  if (!mode) throw new Error("There’s no confirmed message to answer yet. Refresh the inbox.")
  const args = { connection_id: sender.connection_id, conversation_urn: thread.conversation_urn, body,
    ...(voiceConfirmation === true ? { voice_confirmation: true as const } : {}) }
  if (mode === "reply") return Object.freeze({ ...args, expected_inbound_urn: thread.newest_urn })
  return Object.freeze({ ...args, expected_inbound_urn: "", additional_message: true, anchor_message_urn: thread.newest_urn } as const)
}

const uncertain = "Delivery is uncertain. Check the conversation in S’more before sending anything else."
const replyFields = new Set(["connection_id", "conversation_urn", "body", "expected_inbound_urn",
  "additional_message", "anchor_message_urn", "voice_confirmation"])

function validAnchor(inbound: unknown, additional: unknown, anchor: unknown) {
  if (additional === true) return inbound === "" && nonblank(anchor)
  return additional === undefined && anchor === undefined && nonblank(inbound)
}

export async function dispatchReply(api: Contract, args: ReplyArgs, key: string, beforeSend?: BeforeSend, dispatch?: Dispatch): Promise<Receipt> {
  if (!nonblank(key) || !/^[A-Za-z0-9._:-]{1,128}$/.test(key)) throw new Error("Save the approval before sending.")
  checkBody(args.body)
  if (Object.keys(args).some(field => !replyFields.has(field)) || !nonblank(args.connection_id) || !nonblank(args.conversation_urn) ||
      (args.voice_confirmation !== undefined && args.voice_confirmation !== true) ||
      !validAnchor(args.expected_inbound_urn, args.additional_message, args.anchor_message_urn)) {
    throw new Error("Review the message and its conversation again.")
  }
  const result = await api.call<{ reply_id: string; run_id: string }>("smore_submit_linkedin_message",
    { ...args, idempotency_key: key }, key, beforeSend, dispatch)
  if (!nonblank(result?.reply_id)) return { state: "checking", detail: uncertain }
  if (!nonblank(result.run_id)) return { state: "checking", receiptId: result.reply_id, detail: uncertain }
  return { state: "queued", receiptId: result.reply_id, runId: result.run_id }
}

export async function pollReply(api: Contract, receiptId: string, args?: ReplyArgs, expectedRunId?: string, dispatch?: Dispatch): Promise<Receipt> {
  if (!nonblank(receiptId)) return { state: "checking", detail: uncertain }
  const result = await api.call<{ reply_id: string; delivery: string; run_id: string; conversation_urn: string; expected_inbound_urn: string }>(
    "smore_get_linkedin_reply", { reply_id: receiptId }, undefined, undefined, dispatch)
  const checking: Receipt = { state: "checking", receiptId, runId: expectedRunId, detail: uncertain }
  if (result?.reply_id !== receiptId || !nonblank(result.conversation_urn) || typeof result.expected_inbound_urn !== "string" ||
      (expectedRunId !== undefined && expectedRunId !== result.run_id) ||
      (args && (result.conversation_urn !== args.conversation_urn || result.expected_inbound_urn !== args.expected_inbound_urn))) {
    return checking
  }
  const runId = nonblank(result.run_id) ? result.run_id : undefined
  if (result.delivery === "failed") return { state: "blocked", receiptId, runId, detail: "Delivery failed. Check this conversation in S’more." }
  if (result.delivery === "cancelled") return { state: "blocked", receiptId, runId, detail: "Delivery was cancelled in S’more." }
  if (!runId) return checking
  if (result.delivery === "sent") return { state: "sent", receiptId, runId }
  if (result.delivery === "queued") return { state: "queued", receiptId, runId }
  if (result.delivery === "sending") return { state: "submitted", receiptId, runId }
  return { ...checking, runId }
}

export async function markConversation(api: Contract, row: Conversation, mark: ConversationMark, guard?: InboxGuard): Promise<Conversation> {
  if (!nonblank(row.urn) || !nonblank(row.sender_urn) || (mark !== "done" && mark !== "waiting_on_us")) {
    throw new Error("Open a tracked conversation before marking it.")
  }
  const result = await api.call<{
    sender_urn: string; conversation_urn: string; conversation_state: ConversationMark
    conversation_state_at: string | null; conversation_state_by: string
  }>("smore_mark_linkedin_conversation", { sender_urn: row.sender_urn, conversation_urn: row.urn, mark },
    undefined, guard?.beforeSend, guard)
  if (result?.sender_urn !== row.sender_urn || result.conversation_urn !== row.urn || result.conversation_state !== mark) {
    throw new Error(refreshThread)
  }
  return { ...row, needs_reply: false, conversation_state: result.conversation_state,
    conversation_state_at: result.conversation_state_at, conversation_state_by: result.conversation_state_by }
}

const refusals: Record<string, string> = {
  duplicate_reply: "This reply was already approved for that message. Check its delivery in S’more.",
  conversation_changed: "The conversation changed. Refresh it and review the latest message before replying.",
  additional_message_unanswered: "A follow-up is already pending or unanswered. Wait for this person to reply.",
  outside_window: "This is outside the sender’s working hours. Check the next sending window in S’more.",
  weekly_invitation_limit: "This sender has reached the weekly invitation limit. Wait for more invitations to become available.",
  monthly_invitation_limit: "This sender has reached the monthly invitation limit. Wait until next month.",
  daily_invitation_number: "This sender has used today’s invitation allowance. Wait for the next sending day.",
  daily_limit: "This sender has used today’s request allowance. Wait for it to reset.",
  credits_exhausted: "Check your workspace’s credit balance before reviewing this message again.",
  insufficient_scope: "Sign in again and approve LinkedIn access for this workspace.",
  missing_scope: "Check LinkedIn access in S’more and sign in again.",
  ended_approval: "The approval ended. Review the current campaign and renew approval in S’more.",
  activity_conflict: "LinkedIn activity changed. Refresh and review the latest details before approving.",
  activity_disabled: "LinkedIn activity is disabled. Check monitoring in S’more.",
  outreach_disabled: "LinkedIn outreach is disabled. Check this workspace’s settings in S’more.",
  account_forbidden: "Choose an account you have permission to use.",
  admin_required: "Ask a workspace owner or admin to manage this LinkedIn account.",
  connection_required: selectSender,
  sender_paused: "Sending is paused. Review the blocked batch in S’more.",
  paused: "Outreach is paused. Check your workspace’s status in S’more.",
  invalid_request: "S’more couldn’t accept these details. Refresh and review them again.",
  not_found: "S’more couldn’t find this item. Check the workspace and refresh.",
  rate_limited: "S’more is limiting requests. Wait before checking again.",
  provider_cooldown: "LinkedIn checks are paused. Wait for the next scheduled check.",
  manual_daily_limit: "Today’s refresh allowance is used up. Wait for the next scheduled check.",
  tracking_disabled: "Turn on LinkedIn monitoring in S’more to refresh this inbox.",
  reauthorization_required: "Reconnect this LinkedIn account in S’more.",
}

function refusalCode(error: unknown) {
  if (!error || typeof error !== "object" || !("code" in error) || typeof error.code !== "string") return
  if (error.code === "activity_conflict" && "reasons" in error && Array.isArray(error.reasons) &&
      error.reasons.includes("additional_message_unanswered")) return "additional_message_unanswered"
  return error.code
}

export function classifyRefusal(error: unknown): string | undefined {
  const code = refusalCode(error)
  if (code && Object.hasOwn(refusals, code)) return refusals[code]
}

type Refresh = { mode: "manual" | "sync" | "stored"; notice: string }

function stored(reason: string): Refresh {
  return { mode: "stored", notice: `${reason} Showing stored conversations.` }
}

function refreshProblem(error: unknown) {
  if (refusalCode(error) === "signed_out") throw error
  return stored(classifyRefusal(error) ?? "S’more couldn’t confirm the refresh.")
}

async function requestRefresh(api: Contract, connection_id: string, guard?: InboxGuard): Promise<Refresh> {
  const available = new Set((await api.tools()).map(tool => tool.name))
  const manual = "smore_refresh_linkedin_inbox"
  const sync = "smore_sync_linkedin_activity"
  if (available.has(manual)) {
    try {
      const result = await api.call<{ state: string; reason?: string; available_at?: string }>(manual, { connection_id },
        undefined, guard?.beforeSend, guard)
      if (result?.state === "queued" || result?.state === "running") {
        return { mode: "manual", notice: "An inbox check is underway. Showing stored conversations until it finishes." }
      }
      const reason = classifyRefusal({ code: result?.reason })
      if (reason) return stored(reason)
      if (result?.available_at) return stored("Wait for the next available inbox check.")
      if (result?.state === "complete") return { mode: "manual", notice: "The last inbox check finished." }
      if (result?.state === "partial") return stored("The last inbox check was incomplete.")
      return stored("An immediate inbox check is unavailable.")
    } catch (error) {
      const unavailable = ["missing_scope", "insufficient_scope", "account_forbidden", "admin_required", "activity_disabled", "not_found", "tool_not_found"]
      if (!available.has(sync) || !unavailable.includes(refusalCode(error) ?? "")) return refreshProblem(error)
    }
  }
  if (available.has(sync)) {
    try {
      const result = await api.call<{ run_id: string; due_at: string; reason: string }>(sync, { connection_id },
        undefined, guard?.beforeSend, guard)
      if (!nonblank(result?.run_id)) return stored("S’more couldn’t confirm the next inbox check.")
      return { mode: "sync", notice: "S’more has scheduled an inbox check. Showing stored conversations until it finishes." }
    } catch (error) {
      return refreshProblem(error)
    }
  }
  return stored("Inbox checks are unavailable in this workspace.")
}

export async function refreshInbox(api: Contract, sender: InboxSender, guard?: InboxGuard): Promise<Refresh & { conversations: Conversation[] }> {
  const { connection_id, member_urn } = sender
  if (!nonblank(connection_id) || !nonblank(member_urn)) throw new Error(selectSender)
  const refresh = await requestRefresh(api, connection_id, guard)
  return { ...refresh, conversations: await listConversations(api, member_urn, guard) }
}

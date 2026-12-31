import type { CampaignChoice, EnrollmentRow, RowResult, Sender, SequenceReview, SequenceResult } from "../adapter"
import type { ReplyArgs } from "../inbox"
import type { Receipt, Settings } from "./types"

export type Input = Record<string, unknown>
export type ICP = { connection_id: string; icp: string; signals: string[]; sequence_preferences: string; threshold?: number }
export const crmStatuses = ["New", "Open", "Working", "Qualified", "Unqualified"] as const
export type CrmStatus = typeof crmStatuses[number]
export type Card = EnrollmentRow & { connection_id: string; state: RowResult["state"] | "new"; detail: string; key?: string; restage?: true
  list?: { id: string; name: string; member: string }; campaign?: CampaignChoice; pendingCampaign?: string; creationKey?: string; crm?: CrmStatus }
type Enrollment = { key: string; sender_urn: string; request: Input; ids: string[] }
export type Activation = {
  revision: number; sender: string; review: SequenceReview; state: "new" | SequenceResult["state"]
  detail: string; key?: string; request?: Input; restage?: true; conflictRevision?: number; offConnection?: string
}
export type Reply = { key: string; args: ReplyArgs; receipt: Receipt; sender_urn?: string }
type ContactStatus = { connection: string; member: string; contact: string; status: CrmStatus }
export type Queue = { cards: Card[]; activations: Activation[]; replies: Reply[]; enrollments: Enrollment[]; statuses?: ContactStatus[] }
export interface ProfileLocks {
  reply(member: string, conversation: string, anchor: string): boolean
  sequence(member: string, revision: number): boolean
}
export type Files = { queue: Queue; icp: ICP | null; settings: Settings }
export const blank = (): Queue => ({ cards: [], activations: [], replies: [], enrollments: [] })
export const text = (value: unknown): value is string => typeof value === "string" && !!value.trim()
export const record = (value: unknown): value is Input => !!value && typeof value === "object" && !Array.isArray(value)
export const steps = ["after_accept", "follow_up", "request_email", "thank_you"] as const

export function sameSender(a: Sender, b?: Sender) {
  return a.connection_id === b?.connection_id && a.member_urn === b.member_urn && a.display_name === b.display_name
}

export function validICP(value: unknown): value is ICP {
  return record(value) && text(value.connection_id) && text(value.icp) && text(value.sequence_preferences) &&
    Array.isArray(value.signals) && value.signals.length > 0 && value.signals.every(text) &&
    (value.threshold === undefined || (typeof value.threshold === "number" && Number.isSafeInteger(value.threshold) && value.threshold >= 1))
}

function exactRow(c: Card, request: Input, row: Input) {
  if (c.pendingCampaign || c.campaign?.id !== request.workspace_campaign_id) return false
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
  if (q.statuses !== undefined && (!Array.isArray(q.statuses) || q.statuses.some(s =>
    !s || !text(s.connection) || !text(s.member) || !text(s.contact) || !crmStatuses.includes(s.status)))) return false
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
        (c.list !== undefined && (!text(c.list?.id) || !text(c.list.name) || !text(c.list.member))) ||
        (c.campaign !== undefined && (!text(c.campaign?.id) || !text(c.campaign.name))) ||
        (c.pendingCampaign !== undefined && (!text(c.pendingCampaign) || !!c.campaign || c.pendingCampaign.length > 200)) ||
        (c.creationKey !== undefined && (!c.pendingCampaign || !text(c.creationKey) || !/^li:[a-zA-Z0-9_-]{1,120}$/.test(c.creationKey))) ||
        (c.crm !== undefined && !crmStatuses.includes(c.crm)) ||
        !["new", "enrolled", "skipped", "blocked", "checking"].includes(c.state) || c.key !== saved?.key ||
        (c.restage !== undefined && (c.restage !== true || c.state !== "blocked")) ||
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
        (a.restage !== undefined && (a.restage !== true || a.state !== "blocked")) ||
        (a.offConnection !== undefined && (!text(a.offConnection) || !a.restage)) ||
        (a.conflictRevision !== undefined && (a.state !== "checking" || !Number.isSafeInteger(a.conflictRevision) || a.conflictRevision < 0)) ||
        (a.state === "new" ? a.key !== undefined || a.request !== undefined :
          !a.key || !unique(a.key) || !record(a.request) || !exactActivation(a, a.request))) return false
    const id = JSON.stringify([a.sender, a.revision])
    if (activations.has(id) || (a.state === "checking" && checking.has(a.sender))) return false
    activations.add(id)
    if (a.state === "checking") checking.add(a.sender)
  }
  return q.replies.every(r => r && unique(r.key) && (r.sender_urn === undefined || text(r.sender_urn)) &&
    text(r.args?.connection_id) && text(r.args.conversation_urn) &&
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

export function activationFor(a: Activation, sender: Sender) {
  return a.sender === sender.connection_id || a.review.sender.member_urn === sender.member_urn
}

export function needsAccountCheck(a: Activation, sender: Sender) {
  return a.state === "blocked" && a.restage && (a.detail === "This account has no sequence. Prepare a new sequence review." ||
    a.detail === "This account has no sequence. Ask Ollie to prepare a new sequence review.") &&
    (a.offConnection ?? a.sender) !== sender.connection_id
}

export function activationBlocked(q: Queue, card: Activation, temporary = (a: Activation) => a.restage === true) {
  return q.activations.some(a => activationFor(a, card.review.sender) && (a.state === "checking" ||
    a.revision > card.revision || a.revision === card.revision && a.state !== "new" &&
    (a.state !== "blocked" || a.review.sender.member_urn !== card.review.sender.member_urn ||
      needsAccountCheck(a, card.review.sender) || !temporary(a))))
}

export function lockActivation(q: Queue, card: Activation, key: string, request: Input, temporary?: (a: Activation) => boolean) {
  const entry = q.activations.find(a => a.sender === card.sender && a.revision === card.revision)
  if (!entry || entry.state !== "new" || JSON.stringify(entry) !== JSON.stringify(card) || !exactActivation(entry, request) ||
      activationBlocked(q, card, temporary)) throw locked()
  Object.assign(entry, { key, request, state: "checking" })
}

function recoverActivations(rows: Activation[]) {
  const latest = new Map<string, number>()
  for (const a of rows) {
    if (a.state === "new") continue
    latest.set(a.sender, a.state === "checking" ? Infinity : Math.max(a.revision, latest.get(a.sender) ?? 0))
  }
  return rows.map((a): Activation => {
    if (a.state !== "blocked" || a.detail !== "The account changed. Ask Ollie to prepare a new sequence review.") return a
    const saved = { ...a, detail: "Check this account’s sequence in S’more." }
    delete saved.restage
    if (latest.get(a.sender) !== a.revision) return saved
    return { ...saved, state: "checking", conflictRevision: 0 }
  })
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
      if (r.state === "blocked" && r.restage) c.restage = true
    }
  }
}

function sameConversation(r: Reply, id: string, conversation: string, member?: string) {
  if (r.args.conversation_urn !== conversation) return false
  if (!member) return r.args.connection_id === id
  return !r.sender_urn || r.sender_urn === member
}

export function pendingReply(q: Queue, id: string, conversation: string, member?: string) {
  return q.replies.find(r => sameConversation(r, id, conversation, member) &&
    !["sent", "blocked"].includes(r.receipt.state))
}

export function blockedReply(q: Queue, id: string, conversation: string, anchor: string, member?: string) {
  const latest = q.replies.find(r => sameConversation(r, id, conversation, member) &&
    (r.args.anchor_message_urn ?? r.args.expected_inbound_urn) === anchor)
  if (latest?.receipt.state === "blocked" && text(latest.receipt.detail)) return latest.receipt.detail
}

export function lockReply(q: Queue, key: string, args: ReplyArgs, sender_urn?: string) {
  if (pendingReply(q, args.connection_id, args.conversation_urn, sender_urn) ||
      q.replies.some(r => r.receipt.state === "sent" && sameConversation(r, args.connection_id, args.conversation_urn, sender_urn) &&
        r.args.expected_inbound_urn === args.expected_inbound_urn &&
        r.args.anchor_message_urn === args.anchor_message_urn)) throw locked()
  q.replies.unshift({ key, args, receipt: { state: "checking" }, ...(sender_urn && { sender_urn }) })
}

export function releaseUnsent(q: Queue, key: string) {
  const reply = q.replies.find(r => r.key === key)
  if (reply) {
    if (reply.receipt.state !== "checking" || reply.receipt.receiptId) throw locked()
    q.replies = q.replies.filter(r => r !== reply)
    return
  }
  const activation = q.activations.find(a => a.key === key)
  if (activation) {
    if (activation.state !== "checking") throw locked()
    activation.state = "new"
    delete activation.key
    delete activation.request
    return
  }
  if (!q.enrollments.some(e => e.key === key)) throw locked()
  for (const card of q.cards) if (card.key === key) {
    if (card.state !== "checking") throw locked()
    card.state = "new"
    delete card.key
  }
  q.enrollments = q.enrollments.filter(e => e.key !== key)
}

export type SaveQueue = (q: Queue, verify?: () => void) => Promise<void | "cancelled" | "unacknowledged">
export type Edit = (q: Queue) => void
export type Settle = (edit: Edit) => Promise<void>

type LocalWrite = (q: Queue, verify?: () => void, merge?: (latest: Queue) => Queue) => ReturnType<SaveQueue>

function shareDraftFields(cards: Card[]) {
  const strings = new Map<string, string>()
  const lists = new Map<string, NonNullable<Card["list"]>>()
  const campaigns = new Map<string, CampaignChoice>()
  function share<T extends string>(value: T): T {
    const found = strings.get(value)
    if (found !== undefined) return found as T
    if (strings.size < 512) strings.set(value, value)
    return value
  }
  for (const card of cards) {
    card.connection_id = share(card.connection_id)
    card.state = share(card.state)
    card.signal_type = share(card.signal_type)
    card.headline = share(card.headline)
    card.company = share(card.company)
    if (card.crm) card.crm = share(card.crm)
    if (card.pendingCampaign) card.pendingCampaign = share(card.pendingCampaign)
    if (card.list) {
      const list = lists.get(card.list.id)
      if (list && JSON.stringify(list) === JSON.stringify(card.list)) card.list = list
      else lists.set(card.list.id, card.list)
    }
    if (card.campaign) {
      const campaign = campaigns.get(card.campaign.id)
      if (campaign && JSON.stringify(campaign) === JSON.stringify(card.campaign)) card.campaign = campaign
      else campaigns.set(card.campaign.id, card.campaign)
    }
  }
}

function copyQueue(queue: Queue, rowId?: string): Queue {
  const { cards, ...other } = queue
  const copy: Queue = JSON.parse(JSON.stringify(other))
  copy.cards = cards.map(card => {
    if (rowId !== undefined && card.row_id !== rowId) return card
    const next = { ...card }
    if (card.list) next.list = { ...card.list }
    if (card.campaign) next.campaign = { ...card.campaign }
    return next
  })
  return copy
}

function settlementSnapshot(queue: Queue) {
  return JSON.stringify({ replies: queue.replies, activations: queue.activations, enrollments: queue.enrollments,
    cards: queue.cards.filter(c => c.state === "checking") })
}

function deferredEdits(before: Queue, after: Queue) {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  const edits: Edit[] = []
  const replies = new Map(after.replies.map(r => [r.key, r]))
  for (const prior of before.replies) {
    const { key, receipt } = prior
    if (receipt.state === "sent" || receipt.state === "blocked") continue
    const next = replies.get(key)
    if (next) {
      if (same(receipt, next.receipt) || !same(prior, { ...next, receipt }) ||
          (receipt.receiptId && receipt.receiptId !== next.receipt.receiptId) ||
          (receipt.runId && receipt.runId !== next.receipt.runId)) continue
    } else if (receipt.state !== "checking" || receipt.receiptId || after.replies.length >= before.replies.length) continue
    edits.push(q => {
      const saved = q.replies.find(r => r.key === key)
      if (!saved || !same(saved, prior)) return
      if (next) saved.receipt = next.receipt
      else releaseUnsent(q, key)
    })
  }
  for (const prior of before.activations) {
    const { key } = prior
    if (!key || prior.state !== "checking") continue
    const next = after.activations.find(a => a.sender === prior.sender && a.revision === prior.revision)
    if (!next || same(next, prior) || !same(next.review, prior.review)) continue
    if (next.state === "new") {
      if (!same(next, { ...prior, state: "new", key: undefined, request: undefined })) continue
    } else if (next.key !== key || !same(next.request, prior.request)) continue
    edits.push(q => {
      const saved = q.activations.find(a => a.key === key)
      if (!saved || !same(saved, prior)) return
      if (next.state === "new") return releaseUnsent(q, key)
      saved.state = next.state
      saved.detail = next.detail
      if (next.restage) saved.restage = true
      if (next.conflictRevision === undefined) delete saved.conflictRevision
      else saved.conflictRevision = next.conflictRevision
    })
  }
  const batches = new Map(after.enrollments.map(e => [e.key, e]))
  const original = new Map(before.cards.map(c => [c.row_id, c]))
  const cards = new Map(after.cards.map(c => [c.row_id, c]))
  for (const batch of before.enrollments) {
    const { key, ids } = batch
    const next = batches.get(key)
    if (next && !same(batch, next)) continue
    const rows = new Map<string, Card>()
    const results: RowResult[] = []
    for (const row_id of ids) {
      const prior = original.get(row_id)
      const card = cards.get(row_id)
      if (prior?.state !== "checking" || !card || same(prior, card)) continue
      const { state, detail, restage } = card
      if (next) {
        if (state === "new" || card.key !== key || !same(card, { ...prior, state, detail, restage })) continue
        results.push({ row_id, state, detail, restage })
      } else if (!same(card, { ...prior, state: "new", key: undefined })) continue
      rows.set(row_id, prior)
    }
    if (!rows.size || (!next && rows.size !== ids.length)) continue
    edits.push(q => {
      if (!same(batch, q.enrollments.find(e => e.key === key))) return
      const matches = new Set(q.cards.filter(c => c.key === key && same(c, rows.get(c.row_id))).map(c => c.row_id))
      if (next) settleRows(q, key, results.filter(r => matches.has(r.row_id)))
      else if (matches.size === ids.length) releaseUnsent(q, key)
    })
  }
  return edits
}

export function LocalQueues() {
  const saving = new Map<string, Promise<void>>()
  const pending = new Map<string, Edit[]>()
  return (key: string, current: () => boolean, read: () => Promise<Queue>, write: LocalWrite) => {
    let version = ""
    async function load() {
      await saving.get(key)
      const value = await read()
      version = settlementSnapshot(value)
      const edits = pending.get(key)
      if (!edits) return value
      const merge = (latest: Queue) => {
        for (const edit of edits) edit(latest)
        return latest
      }
      const next = merge(copyQueue(value))
      if (settlementSnapshot(next) !== version) await save(next, undefined, merge)
      if (current() && pending.get(key) === edits) pending.delete(key)
      return next
    }
    async function save(q: Queue, verify?: () => void, merge?: (latest: Queue) => Queue) {
      const expected = settlementSnapshot(q)
      let attempted = false
      try {
        await write(q, () => { verify?.(); attempted = true }, merge)
      } catch (error) {
        if (!attempted) throw error
        if (current()) {
          try { if (JSON.stringify(await read()) !== JSON.stringify(q)) throw error }
          catch (failure) { if (current()) throw failure }
        }
        version = expected
        return "unacknowledged" as const
      }
      version = expected
    }
    function finishSettlement(schedule: (save: SaveQueue) => Promise<void>) {
      if (!current()) throw locked()
      const result = schedule(async q => {
        const before = version
        let failure
        if (current()) {
          try {
            const result = await save(q)
            if (current() || !result) return result
          }
          catch (error) { failure = error }
        }
        version = settlementSnapshot(q)
        const edits = deferredEdits(JSON.parse(before), q)
        if (edits.length) pending.set(key, [...(pending.get(key) ?? []), ...edits])
        if (failure && current()) throw failure
      })
      const done = Promise.all([saving.get(key), result.catch(() => {})]).then(() => {
        if (saving.get(key) === done) saving.delete(key)
      })
      saving.set(key, done)
      return result
    }
    return { load, save, finishSettlement }
  }
}

export function QueueStore(write: SaveQueue, current: () => boolean, changed: () => void,
    finish?: (schedule: (save: SaveQueue) => Promise<void>) => Promise<void>, history?: { readonly locks?: ProfileLocks }) {
  let queue = blank()
  let writing = Promise.resolve()
  let available = false
  function ready(reserved = false) {
    if (!available || (!reserved && !current())) throw new Error("Reload this workspace to check saved approvals.")
  }
  function schedule(edit: Edit, reserved?: SaveQueue, verify?: () => void, committed?: () => void,
                    clone: (q: Queue) => Queue = copyQueue) {
    const result = writing.then(async () => {
      ready(!!reserved)
      verify?.()
      const copy = clone(queue)
      edit(copy)
      let outcome
      try {
        outcome = await (reserved ?? write)(copy, verify)
      } catch (e) {
        available = false
        throw e
      }
      if (outcome === "cancelled") throw locked()
      queue = copy
      committed?.()
      ready()
      changed()
      if (committed && outcome === "unacknowledged") throw locked()
      verify?.()
    })
    writing = result.catch(() => {})
    return result
  }
  function update(edit: Edit, verify?: () => void, committed?: () => void) { return schedule(edit, undefined, verify, committed) }
  function updateCard(id: string, edit: (card: Card | undefined) => void, verify?: () => void) {
    return schedule(q => edit(q.cards.find(c => c.row_id === id)), undefined, verify, undefined, q => copyQueue(q, id))
  }
  function updateContact({ connection, member, contact, status }: ContactStatus, verify?: () => void) {
    return schedule(q => {
      q.statuses = (q.statuses ?? []).filter(s => s.connection !== connection || s.member !== member || s.contact !== contact)
      q.statuses.push({ connection, member, contact, status })
    }, undefined, verify, undefined, q => ({ ...q }))
  }
  async function reserve<T>(work: (settle: Settle) => Promise<T>) {
    if (!finish) return work(update)
    let result!: T
    await finish(async save => { result = await work(edit => schedule(edit, save)) })
    return result
  }
  function settle(edit: Edit) { return reserve(save => save(edit)) }
  return { get value() { return queue }, get available() { return available }, get locks() { return history?.locks },
    update, updateCard, updateContact, reserve, settle,
    start(q: Queue) {
      if (available || !current()) throw locked()
      shareDraftFields(q.cards)
      queue = { ...q, activations: recoverActivations(q.activations) }
      available = true
    } }
}

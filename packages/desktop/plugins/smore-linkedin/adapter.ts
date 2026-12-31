import type { BeforeSend, Contract, Dispatch, Writing } from "./core/types"
import type { Person } from "./core/dashboard"

type Data = Record<string, unknown>
export type Persist = (key: string, exactRequest: Data) => Promise<void>

export type Lead = {
  profile_url: string
  name: string
  first_name?: string
  headline: string
  company: string
  signal_type: string
  signal_summary: string
  source_url: string
  observed_at: string
  invitation_note: string
  first_message: string
}

export type EnrollmentRow = Lead & { row_id: string }
export type Sender = { connection_id: string; member_urn: string; display_name: string }
export type Policy = {
  connection_id: string
  sender_urn: string
  enabled: boolean
  revision: number
  invitation_note_limit: number
  time_zone: string
  weekly_invitation_limit: number
  daily_limit: number
  windows: { day: number; start: string; end: string }[]
}

type Campaign = { id: string; name: string; revision: number; follow_up_delay_seconds: number }
type Batch = { id: string; name: string }
export type CampaignChoice = { id: string; name: string }
export type EnrollmentReview = {
  sender: Sender
  policy: Policy
  campaign: Campaign
  rows: EnrollmentRow[]
  skipped: EnrollmentRow[]
  track_until: string
  learning: boolean
  learningRowIds?: string[]
  existingBatch?: Batch
  workspaceCampaign?: CampaignChoice
}

type Outcome = { detail: string; restage?: true }
export type RowResult = Outcome & { row_id: string; state: "enrolled" | "skipped" | "blocked" | "checking" }

function record(value: unknown): value is Data {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function text(value: unknown): value is string {
  return typeof value === "string" && !!value.trim() && !/[\u0000\ud800-\udfff]/u.test(value)
}

function integer(value: unknown, min = 1): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min
}

function bytes(value: string) {
  let size = 0
  for (const char of value) {
    const n = char.charCodeAt(0)
    size += n < 128 ? 1 : n < 2048 ? 2 : char.length === 2 ? 4 : 3
  }
  return size
}

function timestamp(value: unknown): value is string {
  if (!text(value)) return false
  const date = /^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value)
  const parsed = Date.parse(value)
  return !!date && Number.isFinite(parsed) && parsed !== Date.parse("0001-01-01T00:00:00Z") &&
    new Date(date[1] + "T00:00:00Z").toISOString().startsWith(date[1])
}

export function profile(value: unknown, stored = false) {
  if (!text(value) || /[\s\\\u0000-\u001f]/.test(value)) return ""
  const simple = /^https:\/\/(?:www\.)?linkedin\.com\/in\/([a-zA-Z0-9_-]{1,128})\/*$/.exec(value)
  if (simple) return simple[1].toLowerCase()
  const address = stored ? value.split("#")[0].replace(/^(?:(?:https?:)?\/\/)?(?:(?:www|[a-z]{2})\.)?linkedin\.com\//i,
    "https://linkedin.com/") : value
  const match = /^https:\/\/(?:www\.)?linkedin\.com\/(in)\/([^/?#]+)\/*(?:\?[^#]*)?$/i.exec(address)
  if (!match || match[1] !== "in" || /%[0-7]/.test(match[2])) return ""
  try {
    const raw = decodeURIComponent(match[2])
    if (/[\u017f\u212a\u0130]|\p{Default_Ignorable_Code_Point}/u.test(raw)) return ""
    const id = Array.from(raw.normalize("NFC"), c => c.toLowerCase()).join("").normalize("NFC")
    return /^[\p{L}\p{Nd}_-][\p{L}\p{Nd}\p{Mn}\p{Mc}_-]{0,127}$/u.test(id) && bytes(id) <= 200 ? id : ""
  } catch {
    return ""
  }
}

function citation(value: unknown) {
  if (!text(value) || /[\s\\\u0000-\u001f\u007f]|%(?![0-9a-f]{2})/i.test(value)) return false
  const match = /^https?:\/\/([a-z0-9.-]+)(?::(\d{1,5}))?(?:[/?#].*)?$/i.exec(value)
  if (!match || (match[2] && (+match[2] === 0 || +match[2] > 65535))) return false
  const labels = match[1].split(".")
  return labels.length > 1 && labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
}

export function citedSignal(value: unknown): value is Lead {
  return record(value) && !!profile(value.profile_url) && text(value.name) &&
    typeof value.headline === "string" && typeof value.company === "string" &&
    (value.first_name === undefined || (text(value.first_name) && text(value.company) &&
      !/[\p{Cc}\p{Cs}]/u.test(value.first_name + value.company) &&
      Array.from(value.first_name).length <= 200 && Array.from(value.company).length <= 300)) &&
    text(value.signal_type) && text(value.signal_summary) && citation(value.source_url) && timestamp(value.observed_at) &&
    typeof value.invitation_note === "string" && typeof value.first_message === "string"
}

function messageProblem(message: string) {
  if (message !== "" && (!text(message) || message.length > 1000)) {
    return "Leave the after-accept message empty or write up to 1,000 characters."
  }
  if (/\{[^{}\n]*\}/.test(message)) return "Fill in the after-accept message for this person."
}

export function validateLead(lead: Lead, noteLimit = 300): string | undefined {
  if (!citedSignal(lead)) return "Check the name, LinkedIn profile, signal, source link and observation time."
  if (!text(lead.invitation_note)) return "Write a short factual invite note before enrolling this person."
  const limit = Math.min(300, noteLimit)
  if (!integer(limit) || lead.invitation_note.length > limit) return `Shorten the invite note to ${limit} characters.`
  if (/\{[^{}\n]*\}/.test(lead.invitation_note)) return "Fill in the invite note for this person."
  return messageProblem(lead.first_message)
}

export function rank<T extends Lead>(leads: readonly T[]): T[] {
  return [...leads].sort((a, b) => Number(a.signal_type === "icp_match") - Number(b.signal_type === "icp_match") ||
    Date.parse(b.observed_at) - Date.parse(a.observed_at))
}

async function* pages(api: Contract, name: string, filter: Data = {}) {
  const seen = new Set<string>()
  let cursor = ""
  do {
    const page = await api.call<Data>(name, { ...filter, limit: 100, ...(cursor && { cursor }) })
    if (!record(page)) throw new Error("Couldn’t read this page from S’more.")
    yield page
    const next = page.next_cursor
    if (next === undefined || next === "") return
    if (!text(next) || seen.has(next)) throw new Error("S’more returned an invalid page cursor.")
    seen.add(next)
    cursor = next
  } while (cursor)
}

function records(value: unknown): Data[] {
  if (!Array.isArray(value) || !value.every(record)) throw new Error("Couldn’t verify the records from S’more.")
  return value
}

export async function dedupe<T extends Lead>(api: Contract, leads: readonly T[]) {
  const byRow = new Map<string, string>()
  const candidates = rank(leads).map(lead => {
    const id = profile(lead.profile_url)
    if (!id) throw new Error("Check the LinkedIn profile before enrollment.")
    if ("row_id" in lead && text(lead.row_id)) byRow.set(lead.row_id, id)
    return { lead, id }
  })
  const available = new Set(candidates.map(row => row.id))
  for await (const page of pages(api, "smore_list_linkedin_people")) {
    for (const person of records(page.items)) {
      if (typeof person.linkedin_url !== "string") throw new Error("Couldn’t verify LinkedIn People.")
      if ((person.state === "not_contacted" || person.state === "invite_failed") &&
          !person.invited_at && !person.accepted_at && !person.messaged_at && !person.replied_at &&
          !person.first_replied_at && !person.email_shared_at && !person.emailed_at && !person.follow_up_due_at &&
          !person.stop_reason && !person.automation_hold &&
          !person.accepted && !person.replied && !person.acceptance_pending && !person.needs_reply &&
          (!person.workflow_state || (person.state === "invite_failed" && person.workflow_state === "awaiting_invitation"))) continue
      available.delete(profile(person.linkedin_url, true))
      if (text(person.row_id)) available.delete(byRow.get(person.row_id) ?? "")
    }
  }
  const rows: T[] = [], skipped: T[] = []
  for (const { lead, id } of candidates) {
    if (available.delete(id)) rows.push(lead)
    else skipped.push(lead)
  }
  return { rows, skipped }
}

function connection(value: unknown, id: string) {
  const list = record(value) ? value.connections : value
  if (!text(id) || !Array.isArray(list)) return
  const matches = list.filter(record).filter(row => row.connection_id === id)
  return matches.length === 1 ? matches[0] : undefined
}

export function confirmedCount(connections: unknown, connectionId: string): number {
  const count = connection(connections, connectionId)?.confirmed_linkedin_sends_count
  return integer(count, 0) ? count : 0
}

export async function readSender(api: Contract, connection_id: string) {
  const row = connection(await api.call("smore_list_linkedin_connections", {}), connection_id)
  if (row?.status !== "connected" || row.can_send !== true || !text(row.member_urn)) {
    throw new Error("Choose a connected LinkedIn sender that can send.")
  }
  const sender = { connection_id, member_urn: row.member_urn, display_name: text(row.display_name) ? row.display_name : row.member_urn }
  return { sender, learningAvailable: integer(row.confirmed_linkedin_sends_count, 0) }
}

export async function senderFor(api: Contract, connection_id: string): Promise<Sender> {
  return (await readSender(api, connection_id)).sender
}

async function policyFor(api: Contract, sender: Sender): Promise<Policy> {
  const { connection_id, member_urn: sender_urn } = sender
  const p = await api.call<Data>("smore_get_linkedin_activity_policy", { connection_id })
  if (p?.connection_id !== connection_id || p.sender_urn !== sender_urn || p.enabled !== true ||
      !integer(p.revision) || !integer(p.invitation_note_limit) || p.invitation_note_limit > 300 ||
      !text(p.time_zone) || !integer(p.weekly_invitation_limit) || !integer(p.daily_limit) ||
      !Array.isArray(p.windows) || !p.windows.length) throw new Error("Check this sender’s active LinkedIn policy in S’more.")
  const windows = records(p.windows).map(({ day, start, end }) => {
    if (!integer(day, 0) || day > 6 || !text(start) || !text(end)) throw new Error("Check the sender’s working hours.")
    return { day, start, end }
  })
  return { connection_id, sender_urn, enabled: true, revision: p.revision, invitation_note_limit: p.invitation_note_limit,
    time_zone: p.time_zone, weekly_invitation_limit: p.weekly_invitation_limit, daily_limit: p.daily_limit, windows }
}

export async function workspaceCampaigns(api: Contract) {
  const result: CampaignChoice[] = []
  const seen = new Set<string>()
  for await (const page of pages(api, "smore_list_workspace_campaigns", { status: "active" })) {
    for (const row of records(page.items)) {
      if (!text(row.id) || !text(row.name) || seen.has(row.id) || row.status !== "active") throw new Error("Check your workspace campaigns.")
      seen.add(row.id)
      result.push({ id: row.id, name: row.name })
    }
  }
  return result
}

export async function senderPeople(api: Contract, sender: Sender, verify: () => void, person: (p: Person) => Person) {
  const contacts = new Map<string, Person>()
  const stamp = (value: unknown) => {
    if (value == null || value === "") return ""
    if (!timestamp(value)) throw new Error("Check the LinkedIn activity dates.")
    return String(value)
  }
  verify()
  for await (const page of pages(api, "smore_list_linkedin_people", { connection_id: sender.connection_id })) {
    verify()
    for (const p of records(page.items)) {
      const c = p.workspace_campaign
      if (!text(p.contact_id) || !text(p.state) || (p.connection_id && p.connection_id !== sender.connection_id) ||
          (p.sender_urn && p.sender_urn !== sender.member_urn)) throw new Error("Check the LinkedIn contact.")
      let campaign: CampaignChoice | undefined
      if (c != null) {
        if (!record(c) || !text(c.id) || !text(c.name)) throw new Error("Check the workspace campaign.")
        campaign = { id: c.id, name: c.name }
      }
      contacts.set(p.contact_id, person({ id: p.contact_id, name: text(p.name) ? p.name : "LinkedIn member",
        title: text(p.title) ? p.title : "", company: text(p.company) ? p.company : "", state: p.state,
        url: text(p.linkedin_url) && profile(p.linkedin_url, true) ? p.linkedin_url : "",
        invited: stamp(p.invited_at), accepted: stamp(p.accepted_at), replied: stamp(p.first_replied_at ?? p.replied_at), campaign }))
    }
    if (contacts.size > 25000) throw new Error("Check this large contact list in S’more.")
  }
  return [...contacts.values()]
}

async function verifyCampaign(api: Contract, choice: CampaignChoice) {
  if (!(await workspaceCampaigns(api)).some(c => c.id === choice.id && c.name === choice.name)) {
    throw new Error("The workspace campaign changed. Choose it again in Lists.")
  }
}

export async function writingMinimum(api: Contract, sender: Sender) {
  const invitations = new Set<string>()
  const messages = new Set<string>()
  const campaign = await accountFor(api, sender)
  for await (const page of pages(api, "smore_list_linkedin_campaign_recipients", { account_campaign_id: campaign.id })) {
    for (const row of records(page.items)) {
      const key = record(row.person) && profile(row.person.linkedin_url, true) || row.member_urn
      if (!text(key) || !timestamp(row.invitation_sent_at) || Date.parse(row.invitation_sent_at) > Date.now()) continue
      if (text(row.invitation_note)) invitations.add(key)
      if (text(row.first_message) && timestamp(row.message_sent_at) && Date.parse(row.message_sent_at) <= Date.now() &&
          Date.parse(row.message_sent_at) >= Date.parse(row.invitation_sent_at)) messages.add(key)
    }
    if (invitations.size >= 100 && messages.size >= 100) return true
  }
  return false
}

export async function accountFor(api: Contract, sender: Sender) {
  const matches: Data[] = []
  for await (const page of pages(api, "smore_list_linkedin_account_campaigns", { sender_urn: sender.member_urn })) {
    for (const row of records(page.items)) {
      if (row.sender_urn === sender.member_urn && row.connection_id === sender.connection_id) matches.push(row)
    }
  }
  const c = matches[0]
  if (matches.length !== 1 || !text(c.status) || !text(c.id) || !text(c.name) ||
      !integer(c.revision) || !integer(c.follow_up_delay_seconds, 0)) {
    throw new Error("Check the active account campaign for this sender in S’more.")
  }
  return { id: c.id, name: c.name, revision: c.revision, follow_up_delay_seconds: c.follow_up_delay_seconds, status: c.status }
}

async function campaignFor(api: Contract, sender: Sender): Promise<Campaign> {
  const { status, ...campaign } = await accountFor(api, sender)
  if (status !== "active") throw new Error("Check the active account campaign for this sender in S’more.")
  return campaign
}

async function checkBatch(api: Contract, sender: Sender, batch: Batch, rows: EnrollmentRow[]) {
  const pending = new Map(rows.map(row => [row.row_id, row]))
  const mismatch = "Check the original invitation batch, sender and recipients in S’more."
  for await (const page of pages(api, "smore_get_linkedin_outreach", { batch_id: batch.id })) {
    if (page.batch_id !== batch.id || !record(page.sender) || page.sender.connection_id !== sender.connection_id ||
        page.sender.member_urn !== sender.member_urn) throw new Error(mismatch)
    for (const original of records(page.rows)) {
      const row = text(original.row_id) && pending.get(original.row_id)
      if (!row) continue
      if (original.action !== "connect" || profile(original.profile_url, true) !== profile(row.profile_url) ||
          typeof original.message !== "string" || (row.invitation_note && row.invitation_note !== original.message)) {
        throw new Error(mismatch)
      }
      row.invitation_note = original.message
      pending.delete(row.row_id)
    }
  }
  if (pending.size) throw new Error(mismatch)
}

const reviews = new WeakMap<object, { api: Contract; snapshot: string; bindings: string }>()

function remember<T extends object>(api: Contract, review: T, bindings = "") {
  reviews.set(review, { api, snapshot: JSON.stringify(review), bindings })
  return review
}

function consume<T extends object>(api: Contract, review: T): T {
  const saved = reviews.get(review)
  reviews.delete(review)
  if (!saved || saved.api !== api || saved.snapshot !== JSON.stringify(review)) {
    throw new Error("Review this request again before approving it.")
  }
  return JSON.parse(saved.snapshot)
}

const day = 86400000

function checkTracking(until: string) {
  const remaining = Date.parse(until) - Date.now()
  if (!timestamp(until) || remaining <= 0 || remaining > 90 * day) throw new Error("Choose a tracking end in the next 90 days.")
}

export async function reviewEnrollment(api: Contract, connectionId: string, rows: readonly EnrollmentRow[],
    options: { learning?: boolean; learningRowIds?: readonly string[]; track_until?: string; existingBatch?: Batch; workspaceCampaign?: CampaignChoice } = {}): Promise<EnrollmentReview> {
  const workspaceCampaign = options.workspaceCampaign && { ...options.workspaceCampaign }
  if (workspaceCampaign && options.existingBatch) throw new Error("Choose a workspace campaign only for new invitations.")
  if (workspaceCampaign) await verifyCampaign(api, workspaceCampaign)
  const track_until = options.track_until ?? new Date(Date.now() + 30 * day).toISOString()
  checkTracking(track_until)
  const existingBatch = options.existingBatch && { id: options.existingBatch.id, name: options.existingBatch.name }
  if (existingBatch && (!text(existingBatch.id) || !text(existingBatch.name) || bytes(existingBatch.name) > 200)) {
    throw new Error("Choose the approved invitation batch and give the enrollment a name.")
  }
  const optIn = !existingBatch && options.learning === true
  const selected = optIn && options.learningRowIds !== undefined ? new Set(options.learningRowIds) : undefined
  const ids = new Set<string>()
  const candidates = rows.map(row => {
    if (!citedSignal(row)) throw new Error("Each lead needs a LinkedIn profile and a cited signal.")
    if (!text(row.row_id) || bytes(row.row_id) > 128 || ids.has(row.row_id)) throw new Error("Each lead needs a unique row ID.")
    ids.add(row.row_id)
    const { row_id, profile_url, name, first_name, headline, company, signal_type, signal_summary, source_url, observed_at,
      invitation_note, first_message } = row
    return { row_id, profile_url, name, ...(!existingBatch && first_name && { first_name }), headline, company, signal_type, signal_summary, source_url, observed_at,
      invitation_note, first_message }
  })
  const { sender, learningAvailable } = await readSender(api, connectionId)
  const [policy, campaign, selection] = await Promise.all([
    policyFor(api, sender), campaignFor(api, sender),
    existingBatch ? { rows: candidates, skipped: [] } : dedupe(api, candidates),
  ])
  for (const row of selection.rows) {
    const problem = existingBatch ? messageProblem(row.first_message) : validateLead(row, policy.invitation_note_limit)
    if (problem) throw new Error(`${row.name}: ${problem}`)
  }
  if (existingBatch) await checkBatch(api, sender, existingBatch, selection.rows)
  const learningRowIds = selected && selection.rows.map(row => row.row_id).filter(id => selected.has(id))
  const learning = optIn && learningAvailable && (!learningRowIds || learningRowIds.length > 0)
  return remember(api, { sender, policy, campaign, ...selection, track_until, learning,
    ...(learningRowIds && { learningRowIds }), ...(existingBatch && { existingBatch }), ...(workspaceCampaign && { workspaceCampaign }) })
}

function checkKey(key: string) {
  if (!text(key) || !/^[A-Za-z0-9._:-]{1,128}$/.test(key)) throw new Error("Choose a valid request key.")
}

function freeze<T>(value: T): T {
  if (record(value) || Array.isArray(value)) {
    for (const child of Object.values(value)) freeze(child)
    Object.freeze(value)
  }
  return value
}

function requestBytes(value: unknown) {
  return bytes(JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, "xxxxxx"))
}

function enrollmentChunks(review: EnrollmentReview, baseKey: string) {
  const { sender, campaign, policy, track_until, learning, existingBatch } = review
  const selected = review.learningRowIds && new Set(review.learningRowIds)
  const chunks: { key: string; revision: number; rows: EnrollmentRow[]; exactRequest: Data }[] = []
  for (let offset = 0; offset < review.rows.length;) {
    const key = `${baseKey}:${chunks.length + 1}`
    if (key.length > 119 || key.startsWith("li-list:")) throw new Error("Choose a shorter, unreserved request key.")
    const revision = campaign.revision + (existingBatch ? 0 : chunks.length)
    const rows: Data[] = []
    const exactRequest = {
      connection_id: sender.connection_id, policy_revision: policy.revision, track_until, idempotency_key: key,
      ...(review.workspaceCampaign && { workspace_campaign_id: review.workspaceCampaign.id }),
      ...(existingBatch ? { existing_batch_id: existingBatch.id, name: existingBatch.name, skip_active: true } :
        { account_campaign_id: campaign.id, expected_revision: revision }), rows,
    }
    let size = requestBytes(exactRequest)
    const start = offset
    while (offset < review.rows.length && rows.length < 100) {
      const { row_id, first_message, profile_url, invitation_note, first_name, company, signal_type, signal_summary, source_url, observed_at } =
        review.rows[offset]
      const consent = learning && (!selected || selected.has(row_id))
      const row = existingBatch ? { row_id, first_message } : { row_id, profile_url, invitation_note, first_message,
        ...(first_name && { first_name, company }),
        ...(consent && { voice_confirmation: true, signal_context: { signal_type, signal_summary, source_url, observed_at } }) }
      size += requestBytes(row) + (rows.length ? 1 : 0)
      if (size > 256 * 1024) break
      rows.push(row)
      offset++
    }
    if (!rows.length) throw new Error("A lead exceeds S’more’s request size. Check its signal and links.")
    chunks.push({ key, revision, rows: review.rows.slice(start, offset), exactRequest: freeze(exactRequest) })
  }
  return chunks
}

async function recheckEnrollment(api: Contract, review: EnrollmentReview, revision: number, rows: EnrollmentRow[], first: boolean) {
  if (review.workspaceCampaign) await verifyCampaign(api, review.workspaceCampaign)
  const { sender, learningAvailable } = await readSender(api, review.sender.connection_id)
  const [policy, campaign] = await Promise.all([policyFor(api, sender), campaignFor(api, sender)])
  if (JSON.stringify(sender) !== JSON.stringify(review.sender) || JSON.stringify(policy) !== JSON.stringify(review.policy) ||
      JSON.stringify(campaign) !== JSON.stringify({ ...review.campaign, revision })) {
    throw new Error("The sender, policy or campaign changed. Review the remaining leads again.")
  }
  if (review.existingBatch) await checkBatch(api, sender, review.existingBatch, rows)
  else if ((await dedupe(api, first ? review.rows : rows)).skipped.length) {
    throw new Error("A recipient is already in LinkedIn People. Review the selection again.")
  }
  checkTracking(review.track_until)
  return learningAvailable
}

const temporaryRefusals = new Map([
  ["weekly_invitation_limit", "This sender has reached the weekly invitation limit."],
  ["monthly_invitation_limit", "This sender has reached the monthly invitation limit."],
  ["daily_invitation_number", "This sender has used today’s invitation allowance."],
  ["daily_limit", "This sender has used today’s request allowance."],
  ["credits_exhausted", "Check your workspace’s credit balance."],
  ["sender_paused", "Sending is paused for this LinkedIn sender."],
  ["paused", "Outreach is paused. Check your workspace’s status in S’more."],
  ["outside_window", "This is outside the sender’s working hours."],
  ["ended_approval", "The LinkedIn approval ended. Renew it in S’more."],
  ["revision_conflict", "The saved settings changed."],
  ["rate_limited", "S’more is limiting requests. Please wait."],
])
const newReview = (detail: string) => `${detail} Prepare a new review when ready.`
const savedRefusals = new Set(["The LinkedIn approval ended. Review it in S’more.",
  ...[...temporaryRefusals.values()].flatMap(detail => [detail, newReview(detail), `${detail} Ask Ollie to prepare a new review when ready.`])])

export function temporaryRefusal(row: { state: string; detail: string; restage?: true }) {
  return row.state === "blocked" && (row.restage === true || savedRefusals.has(row.detail))
}

function refusal(error: unknown): Outcome | undefined {
  const code = record(error) ? error.code : undefined
  const detail = typeof code === "string" && temporaryRefusals.get(code)
  if (detail) return { detail: newReview(detail), restage: true }
  switch (code) {
    case "missing_scope":
    case "insufficient_scope": return { detail: "Sign in again and allow LinkedIn access." }
    case "account_forbidden": return { detail: "Choose a LinkedIn sender you can use." }
    case "activity_disabled": return { detail: "Check LinkedIn monitoring for this sender in S’more." }
    case "outreach_disabled": return { detail: "LinkedIn outreach is disabled for this workspace." }
  }
}

function checking(row_id: string): RowResult {
  return { row_id, state: "checking", detail: "Enrollment is uncertain. Check the campaign before taking any other action." }
}

function enrollmentResult(review: EnrollmentReview, rows: EnrollmentRow[], revision: number, answer: Data): RowResult[] {
  const expected = new Map(rows.map(row => [row.row_id, row]))
  const results = new Map<string, RowResult>()
  function add(ids: unknown, state: RowResult["state"], detail: string) {
    if (!Array.isArray(ids)) throw new Error()
    for (const id of ids) {
      if (!text(id) || !expected.has(id)) throw new Error()
      results.set(id, results.has(id) ? checking(id) : { row_id: id, state, detail })
    }
  }
  if (review.existingBatch) {
    if (!text(answer.id) || answer.account_campaign_id !== review.campaign.id ||
        answer.connection_id !== review.sender.connection_id || answer.sender_urn !== review.sender.member_urn ||
        answer.existing_batch_id !== review.existingBatch.id) throw new Error()
    for (const recipient of records(answer.recipients)) {
      const row = text(recipient.row_id) && expected.get(recipient.row_id)
      if (!row || recipient.first_message !== row.first_message) throw new Error()
      add([row.row_id], "enrolled", "Enrolled from the approved batch.")
    }
    add(answer.skipped_row_ids ?? [], "skipped", "Already active for this sender.")
  } else {
    if (review.workspaceCampaign && (!record(answer.workspace_campaign) ||
        answer.workspace_campaign.id !== review.workspaceCampaign.id || answer.workspace_campaign.name !== review.workspaceCampaign.name)) throw new Error()
    if (answer.campaign_id !== review.campaign.id || !integer(answer.revision, revision + 1) ||
        !Array.isArray(answer.added_row_ids) ||
        (answer.added_row_ids.length && (!text(answer.batch_id) || !text(answer.batch_enrollment_id)))) throw new Error()
    add(answer.added_row_ids, "enrolled", "Enrolled in the account campaign.")
    add(answer.already_present_row_ids, "skipped", "Already in LinkedIn outreach.")
    add(answer.conflicting_row_ids, "blocked", "A different message is already approved for this person.")
    add(answer.blocked_row_ids, "blocked", "S’more blocked this enrollment. Check the person in S’more.")
  }
  return rows.map(({ row_id }) => results.get(row_id) ?? checking(row_id))
}

export async function submitEnrollment(api: Contract, review: EnrollmentReview, baseKey: string, persist: Persist,
    settle: (key: string, results: RowResult[]) => Promise<void>, eligible = () => true,
    verify?: (key: string, retry: boolean, learning: boolean) => Promise<void>, dispatch?: Dispatch): Promise<RowResult[]> {
  const approved = consume(api, review)
  checkKey(baseKey)
  const results: RowResult[] = []
  const tool = approved.existingBatch ? "smore_create_linkedin_campaign" : "smore_append_linkedin_campaign"
  let learning = approved.learning
  for (const { key, revision, rows, exactRequest: request } of enrollmentChunks(approved, baseKey)) {
    const available = await recheckEnrollment(api, approved, revision, rows, !results.length)
    learning = learning && available && eligible()
    const exactRequest = approved.learning && !learning ? freeze({ ...request, rows: records(request.rows).map(
      ({ voice_confirmation, signal_context, ...row }) => row) }) : request
    await persist(key, exactRequest)
    let chunk: RowResult[]
    let stop = false
    try {
      const answer = await api.call<Data>(tool, exactRequest, key, verify ? retry => verify(key, retry, learning) : undefined, dispatch)
      chunk = enrollmentResult(approved, rows, revision, answer)
      stop = chunk.some(row => row.state === "checking")
    } catch (error) {
      if (record(error) && error.code === "approval_changed") throw error
      const refused = refusal(error)
      chunk = rows.map<RowResult>(({ row_id }) => refused ? { row_id, state: "blocked", ...refused } : checking(row_id))
      stop = true
    }
    await settle(key, chunk)
    results.push(...chunk)
    if (stop) break
  }
  return results
}

export async function reconcileEnrollment(api: Contract, request: Data, senderUrn: string): Promise<RowResult[]> {
  const rows = records(request.rows)
  const pending = new Map<string, Data>()
  for (const row of rows) {
    if (!text(row.row_id) || pending.has(row.row_id) || typeof row.first_message !== "string") {
      throw new Error("Check the saved enrollment request.")
    }
    pending.set(row.row_id, row)
  }
  const results = new Map<string, RowResult>()
  const ids = [...pending.keys()]
  try {
    if (!text(request.connection_id)) throw new Error()
    const sender = await senderFor(api, request.connection_id)
    if (sender.member_urn !== senderUrn) return ids.map(checking)
    const campaign = await campaignFor(api, sender)
    const existing = text(request.existing_batch_id)
    if (!existing && campaign.id !== request.account_campaign_id) throw new Error()
    for await (const page of pages(api, "smore_list_linkedin_campaign_recipients", { account_campaign_id: campaign.id })) {
      for (const recipient of records(page.items)) {
        const id = recipient.row_id
        if (!text(id)) continue
        const row = pending.get(id)
        if (!row || recipient.kind === "direct_message" || !text(recipient.batch_enrollment_id) || !text(recipient.batch_id) ||
            recipient.first_message !== row.first_message) continue
        if (existing ? recipient.batch_id !== request.existing_batch_id :
          !record(recipient.person) || !profile(row.profile_url) || profile(recipient.person.linkedin_url, true) !== profile(row.profile_url) ||
          !text(row.invitation_note) || recipient.invitation_note !== row.invitation_note) continue
        if (results.has(id) || recipient.status === "send_unknown") results.set(id, checking(id))
        else if (recipient.state === "invite_failed" || recipient.state === "stopped") {
          results.set(id, { row_id: id, state: "blocked", detail: "Outreach stopped for this person. Check the campaign in S’more." })
        } else if (text(recipient.state) && ["invite_queued", "invite_sent", "accepted", "message_queued", "messaged", "replied",
          "email_shared", "emailed"].includes(recipient.state)) {
          results.set(id, { row_id: id, state: "enrolled", detail: "Verified in the account campaign." })
        } else results.set(id, checking(id))
      }
    }
  } catch {
    return ids.map(checking)
  }
  return ids.map(id => results.get(id) ?? checking(id))
}

const slots = ["after_accept", "follow_up", "request_email", "thank_you"] as const
export type Step = typeof slots[number]
export type Sequence = {
  defaults_revision: number
  person_id: string
  steps: Step[]
  after_accept_delay_seconds: number
  follow_up_delay_seconds: number
  templates: Partial<Record<Step, string>>
}
export type SequenceReview = Sequence & { sender: Sender; previews: Partial<Record<Step, string>> }
export type SequenceResult = Outcome & { state: "applied" | "blocked" | "checking"; conflictRevision?: number }

function stagedSequence(input: Sequence): Sequence {
  if (!integer(input?.defaults_revision) || !text(input.person_id) ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(input.person_id) ||
      !integer(input.after_accept_delay_seconds, 0) || input.after_accept_delay_seconds > 7776000 ||
      !integer(input.follow_up_delay_seconds, 3600) || input.follow_up_delay_seconds > 7776000 ||
      !Array.isArray(input.steps) || !input.steps.length || !record(input.templates)) {
    throw new Error("Check the saved sequence, preview person and delays.")
  }
  const steps = slots.filter(step => input.steps.includes(step))
  if (steps.length !== input.steps.length || Object.keys(input.templates).some(name => !steps.some(step => step === name))) {
    throw new Error("Check the enabled LinkedIn sequence steps.")
  }
  const templates: Sequence["templates"] = {}
  for (const step of steps) {
    const body = input.templates[step]
    if (!text(body) || body.length > 1000 || /[{}]/.test(body.replace(/\{(?:first_name|company)\}/g, ""))) {
      throw new Error("Use up to 1,000 characters and only {first_name} and {company} in each template.")
    }
    templates[step] = body
  }
  const { defaults_revision, person_id, after_accept_delay_seconds, follow_up_delay_seconds } = input
  return { defaults_revision, person_id, after_accept_delay_seconds, follow_up_delay_seconds, steps, templates }
}

async function bindingsFor(api: Contract, sequence: Sequence) {
  const defaults = await api.call<Data>("smore_get_linkedin_automation_defaults", {})
  const changed = "The saved sequence changed. Review the current defaults again."
  if (defaults?.revision !== sequence.defaults_revision || defaults.after_accept_delay_seconds !== sequence.after_accept_delay_seconds ||
      defaults.follow_up_delay_seconds !== sequence.follow_up_delay_seconds || !record(defaults.templates) ||
      JSON.stringify(defaults.steps) !== JSON.stringify(sequence.steps)) throw new Error(changed)
  const templates = defaults.templates
  return sequence.steps.map(name => {
    const revision = templates[name]
    if (!integer(revision)) throw new Error(changed)
    return { name, revision }
  })
}

export async function reviewSequence(api: Contract, connectionId: string, input: Sequence): Promise<SequenceReview> {
  const sequence = stagedSequence(input)
  const [sender, bindings] = await Promise.all([senderFor(api, connectionId), bindingsFor(api, sequence)])
  const previews: SequenceReview["previews"] = {}
  for (const { name, revision } of bindings) {
    const list = await api.call<Data>("smore_list_linkedin_templates", { name, revision })
    const items = records(list.items)
    const body = sequence.templates[name]
    if (items.length !== 1 || items[0].name !== name || items[0].revision !== revision || items[0].text !== body) {
      throw new Error("The template does not match the saved sequence. Review the exact text again.")
    }
    const preview = await api.call<Data>("smore_preview_linkedin_template", { name, person_id: sequence.person_id, text: body })
    if (preview?.name !== name || preview.person_id !== sequence.person_id || !text(preview.text) ||
        !Array.isArray(preview.missing) || preview.missing.length || preview.over_limit !== false || preview.text.length > 1000) {
      throw new Error("Check the preview person’s name and company and the filled message length.")
    }
    previews[name] = preview.text
  }
  return remember(api, { ...sequence, sender, previews }, JSON.stringify(bindings))
}

function uncertainSequence(): SequenceResult {
  return { state: "checking", detail: "Activation is uncertain. Check this account’s sequence in S’more." }
}

async function accountSequence(api: Contract, sender: Sender, revision: number, conflictRevision?: number): Promise<SequenceResult> {
  const account = await api.call<Data>("smore_get_linkedin_account_automation", { connection_id: sender.connection_id })
  if (account?.account_id !== sender.connection_id || account.sender_urn !== sender.member_urn ||
      account.inherits !== true || account.exceptions !== null) return uncertainSequence()
  if (conflictRevision === 0 && account.status === "off" && account.revision === 0 &&
      account.defaults_revision === null && account.defaults_current_revision === revision) {
    return { state: "blocked", restage: true, detail: "This account has no sequence. Prepare a new sequence review." }
  }
  if (account.defaults_revision !== revision ||
      (conflictRevision !== undefined && !integer(account.revision, Math.max(1, conflictRevision)))) return uncertainSequence()
  if (account.status === "active") return { state: "applied", detail: "This sequence is active." }
  if (account.status === "paused") return { state: "blocked", detail: "This sequence is saved and paused in S’more." }
  return uncertainSequence()
}

export async function reconcileSequence(api: Contract, request: Data, reviewed: Sender, conflictRevision?: number,
    selected = reviewed): Promise<SequenceResult> {
  if (!integer(request.defaults_revision) || !Array.isArray(request.account_ids) ||
      request.account_ids.length !== 1 || request.account_ids[0] !== reviewed.connection_id) return uncertainSequence()
  try {
    const sender = await senderFor(api, selected.connection_id)
    if (sender.member_urn === reviewed.member_urn && selected.member_urn === reviewed.member_urn) {
      const result = await accountSequence(api, sender, request.defaults_revision, conflictRevision)
      if (result.state !== "checking") {
        const current = await senderFor(api, selected.connection_id)
        if (current.member_urn === sender.member_urn && current.display_name === sender.display_name) return result
      }
    }
  } catch {}
  return conflictRevision === undefined ? uncertainSequence() : { ...uncertainSequence(), conflictRevision }
}

export async function applySequence(api: Contract, review: SequenceReview, key: string, persist: Persist,
    verify?: BeforeSend, dispatch?: Dispatch): Promise<SequenceResult> {
  const expected = reviews.get(review)?.bindings
  const approved = consume(api, review)
  checkKey(key)
  const [sender, bindings] = await Promise.all([senderFor(api, approved.sender.connection_id), bindingsFor(api, approved)])
  if (JSON.stringify(sender) !== JSON.stringify(approved.sender) || JSON.stringify(bindings) !== expected) {
    throw new Error("The sender or template revisions changed. Review the sequence again.")
  }
  const { defaults_revision } = approved
  const exactRequest = freeze({ defaults_revision, account_ids: [sender.connection_id] })
  await persist(key, exactRequest)
  try {
    const answer = await api.call<Data>("smore_apply_linkedin_automation", exactRequest, undefined, verify, dispatch)
    const results = records(answer.results)
    const account = results[0]
    if (answer.defaults_revision !== defaults_revision || results.length !== 1 || account.account_id !== sender.connection_id ||
        (account.result !== "not_found" && account.sender_urn !== sender.member_urn)) return uncertainSequence()
    switch (account.result) {
      case "activated":
      case "updated": return integer(account.revision) ? { state: "applied", detail: "This sequence is active." } : uncertainSequence()
      case "unchanged": return accountSequence(api, sender, defaults_revision).catch(uncertainSequence)
      case "conflict": {
        const revision = account.revision === undefined ? 0 : account.revision
        return integer(revision, 0) ? { ...uncertainSequence(), conflictRevision: revision } : uncertainSequence()
      }
      case "paused": return { state: "blocked", detail: "S’more saved the sequence and kept this account paused." }
      case "not_found": return { state: "blocked", detail: "Reconnect this LinkedIn sender in S’more." }
      case "needs_authority": return { state: "blocked", detail: "You need approval access for this sender." }
      case "needs_monitoring_policy": return { state: "blocked", detail: "Check monitoring and the sender’s campaign in S’more." }
      case "kept_exceptions": return { state: "blocked", detail: "S’more kept this sender’s custom sequence." }
      default: return uncertainSequence()
    }
  } catch (error) {
    if (record(error) && error.code === "approval_changed") throw error
    const refused = refusal(error)
    return refused ? { state: "blocked", ...refused } : uncertainSequence()
  }
}

type DraftInput = {
  type: "invite" | "message"
  source_text: string
  first_name?: string
  char_limit?: number
  sender_urn?: string
  learning_threshold?: number
}

export async function draftMessage(api: Contract, input: DraftInput, key: string, persist: Persist): Promise<Writing> {
  checkKey(key)
  const { type, source_text, first_name, char_limit, sender_urn, learning_threshold = 100 } = input
  if (key.length < 8 || (type !== "invite" && type !== "message") || !text(source_text) || Array.from(source_text).length > 1000 ||
      (first_name !== undefined && (!text(first_name) || /[\r\n]/.test(first_name) || Array.from(first_name).length > 100)) ||
      (char_limit !== undefined && (!integer(char_limit) || char_limit > (type === "invite" ? 300 : 1000)))) {
    throw new Error("Check the text and length for this LinkedIn draft.")
  }
  if ((sender_urn !== undefined || input.learning_threshold !== undefined) &&
      (!text(sender_urn) || sender_urn.length > 512 || !integer(learning_threshold))) {
    throw new Error("Choose a sender and a learning threshold of at least one confirmed send.")
  }
  const exactRequest = freeze({ type, source_text, idempotency_key: key, ...(first_name && { first_name }),
    ...(char_limit && { char_limit }), ...(sender_urn && { sender_urn, learning_threshold }) })
  await persist(key, exactRequest)
  const draft = await api.call<Writing>("smore_draft_linkedin_message", exactRequest, key)
  if (!text(draft?.draft_id) || draft.platform !== "linkedin" || draft.type !== type ||
      !["queued", "writing", "ready", "failed"].includes(draft.state)) throw new Error("Couldn’t verify this draft in S’more.")
  return draft
}

import { Refusal } from "./core/contract"
import type { Adapter, Contract, Item, Lists, Receipt, Source, Writing } from "./core/types"

export interface Account {
  connectionId: string
  sender: string
  karma: number | null
  ageDays: number | null
}

export interface TrackedPost {
  postFullname: string
  existing?: boolean
  connectionId: string
  sender: string
  subreddit: string
  title?: string
  body?: string
}

export interface PostMetrics {
  postFullname: string
  state: string
  views: number | null
  shares: number | null
  upvotes: number | null
  upvoteRatio: number | null
  comments: number | null
  summary: string
}

export interface RedditHooks {
  tracked(): readonly TrackedPost[]
  queue(): readonly Item[]
  metrics(result: PostMetrics): void
  posted(item: Item, postFullname: string): void
  answered?(postFullname: string, parent: string): void
  reviewed?(item: Item, live: LiveRules): void
}

interface Connection {
  connection_id: string
  username?: string
  status: string
  can_send: boolean
  karma?: { total: number }
  account_age_days?: number | null
}

const postId = /^t3_[a-z0-9]{1,16}$/
const commentId = /^t1_[a-z0-9]{1,32}$/
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
const handle = (name: string) => name.replace(/^\/?u\//i, "")
const value = (n?: number | null) => typeof n === "number" && Number.isFinite(n) ? n : null
const label = (name: string) => name.replace(/_/g, " ")

export async function accounts(api: Contract): Promise<Account[]> {
  const { connections } = await api.call<{ connections: Connection[] }>("smore_list_reddit_connections", {})
  return connections.flatMap(row => {
    const sender = handle(row.username ?? "")
    if (!row.connection_id || row.can_send !== true || row.status !== "connected" || !sender) return []
    return [{ connectionId: row.connection_id, sender, karma: value(row.karma?.total), ageDays: value(row.account_age_days) }]
  })
}

export async function connectedAccounts(api: Contract, current: () => boolean, wait: (seconds: number) => Promise<unknown>) {
  for (const delay of [0, 1, 3]) {
    if (delay) await wait(delay)
    if (!current()) return
    try {
      const choices = await accounts(api)
      return current() ? choices.length > 0 : undefined
    } catch (error) {
      if (!current() || !(error instanceof Refusal) || error.code !== "offline") return
    }
  }
}

export async function restoreAccount(api: Contract, saved: Record<string, string> | undefined, current: () => boolean): Promise<(Pick<Account, "connectionId" | "sender"> & Partial<Account>) | undefined> {
  if (!current()) return
  const connectionId = saved?.connectionId
  const sender = saved?.sender
  if (connectionId && sender) return { connectionId, sender }
  const choices = await accounts(api)
  if (!current()) return
  return choices.length === 1 ? choices[0] : undefined
}

export function draftPost(api: Contract, args: {
  subreddit: string; idempotency_key: string; count: number; plan: object; confirm_rules_allow_ai?: true
}) {
  return api.call("smore_draft_reddit_post", { ...args, model: "ember-v1" }, args.idempotency_key)
}

interface Thing {
  fullname: string
  post_fullname: string
  parent_fullname?: string
  subreddit: string
  author: string
  title?: string
  body?: string
  locked: boolean
  archived: boolean
  removed: boolean
}

interface Template { id: string; text: string; text_editable: boolean; mod_only: boolean }
interface RequirementCheck { ok: boolean; complete: boolean; failures: { field: string; rule: string; values: string[] }[] }
type Requirements = Record<string, string | number | string[] | null>

interface Context {
  connection_id: string
  observed_at: string
  metadata: { name: string; can_submit: boolean | null; is_banned: boolean }
  rules: { short_name: string; description: string }[]
  site_rules: string[]
  flairs: Template[]
  capabilities: {
    flair_required: boolean | null
    link_flair_templates: Template[]
    post_kinds: Record<string, boolean | null>
    post_requirements: Requirements
  }
  requirements: { is_flair_required: boolean }
  karma_minimum: number | null
  karma_minimum_status: string
  account_age_minimum_days: number | null
  account_age_minimum_status: string
  missing?: { part: string; code: string }[] | null
  requirement_check?: RequirementCheck
  thread?: { post: Thing; parent: Thing }
}

interface Benchmarks {
  subreddit: { name: string }
  rules_untrusted: string[]
  ai_policy: { status: string; rule_untrusted: string | null }
  formats: { group: string; label: string; lift: number; posts: number; rate: number }[]
  best_window: { label: string; from: string; to: string; lift: number; rate: number } | null
}

export interface LiveRules {
  account: Account
  observedAt: string
  rules: string[]
  aiPolicy: { status: string; rule: string | null }
  flairs: { id: string; text: string; editable: boolean }[]
  flairRequired: boolean | null
  postKinds: Record<string, boolean | null>
  canSubmit: boolean | null
  canReply: boolean
  missing: { part: string; code: string }[]
  requirements: Requirements
  check: RequirementCheck | null
  karmaMinimum: number | null
  karmaStatus: string
  ageMinimumDays: number | null
  ageStatus: string
  formats: Benchmarks["formats"]
  bestWindow: Benchmarks["best_window"]
  summary: string
}

export class ReviewError extends Error {}

export function trackedPosts(items: readonly Item[]): TrackedPost[] {
  return items.filter(i => i.fields.action === "track" ||
    (i.fields.action === "post" && i.state === "sent" && i.fields.postFullname)).map(item => ({
    connectionId: item.fields.connectionId, sender: item.fields.sender, subreddit: item.fields.subreddit,
    postFullname: item.fields.postFullname, existing: item.fields.action === "track", title: item.title, body: item.body,
  }))
}

export async function existingPost(api: Contract, account: Pick<Account, "connectionId" | "sender">,
                                   subreddit: string, postFullname: string): Promise<Item> {
  if (!postId.test(postFullname) || !/^[a-zA-Z0-9_]{2,21}$/.test(subreddit)) {
    throw new ReviewError("Enter the community and post ID, for example r/gardening t3_abc123.")
  }
  const { connectionId, sender } = account
  const ctx = await api.call<Context>("smore_get_reddit_posting_context",
    { connection_id: connectionId, subreddit, post_fullname: postFullname })
  const post = ctx.thread?.post
  if (!post || post.fullname !== postFullname || post.post_fullname !== postFullname || !same(ctx.metadata.name, subreddit) ||
      ctx.connection_id !== connectionId || !same(post.subreddit, subreddit) || !same(handle(post.author), sender)) {
    throw new ReviewError("Choose a post by your selected account in this community.")
  }
  return { id: postFullname, title: post.title ?? "", body: post.body ?? "", context: "", timestamp: Date.now(),
    state: "pending", fields: { connectionId, sender, subreddit, postFullname, action: "track", learn: "false" } }
}

function content(item: Item) {
  return item.fields.kind === "link" ? { link_url: item.body } : { body: item.body }
}

async function postingContext(api: Contract, item: Item, parent = item.id) {
  const { connectionId, subreddit, action, kind, postFullname } = item.fields
  const input = action === "reply" ? { post_fullname: postFullname, parent_comment_fullname: parent } :
    { kind, ...(item.title.trim() && { title: item.title }), ...(item.body && content(item)) }
  const ctx = await api.call<Context>("smore_get_reddit_posting_context", { connection_id: connectionId, subreddit, ...input })
  if (ctx.connection_id !== connectionId || !same(ctx.metadata.name, subreddit)) {
    throw new ReviewError("The live rules are for a different account or subreddit. Check again.")
  }
  if (action === "reply") {
    const thread = ctx.thread
    if (!thread || thread.post.fullname !== postFullname || thread.parent.fullname !== parent ||
        [thread.post, thread.parent].some(t => t.post_fullname !== postFullname || !same(t.subreddit, subreddit) ||
          t.locked || t.archived || t.removed)) throw new ReviewError("This thread is unavailable for replies.")
  }
  return ctx
}

function minimum(name: string, current: number | null, min: number | null, status: string) {
  const note = status === "stated" && current != null && min != null && current < min ? " · below minimum" : ""
  return `${name}: ${current ?? "unknown"} · minimum: ${min ?? "—"} (${label(status)})${note}`
}

function failures(check: RequirementCheck) {
  return check.failures.map(f => `${label(f.field)} · ${label(f.rule)}: ${f.values.join(", ")}`).join("\n")
}

function describe(r: LiveRules, ctx: Context, item: Item) {
  const lines = [`r/${item.fields.subreddit} · u/${r.account.sender}`]
  if (ctx.metadata.is_banned) lines.push("Account banned from this community.")
  if (item.fields.action === "post") {
    const kinds = Object.entries(r.postKinds).map(([k, v]) => `${k}: ${v == null ? "unknown" : v ? "allowed" : "unavailable"}`)
    lines.push(`Post types · ${kinds.join(" · ")}`, `Flair: ${r.flairRequired == null ? "unknown" : r.flairRequired ? "required" : "optional"}`,
      minimum("Karma", r.account.karma, r.karmaMinimum, r.karmaStatus),
      minimum("Account age (days)", r.account.ageDays, r.ageMinimumDays, r.ageStatus))
    if (r.canSubmit === false) lines.push("This account cannot post here.")
    for (const [k, v] of Object.entries(r.requirements)) {
      if (v != null && String(v)) lines.push(`${label(k)}: ${Array.isArray(v) ? v.join(", ") : v}`)
    }
    if (!r.check) lines.push("Draft requirements have not been checked.")
    else {
      lines.push(r.check.ok ? "No reported requirement failures." : `Requirements failed:\n${failures(r.check)}`)
      if (!r.check.complete) lines.push("Partial check. Review the community rules before sending.")
    }
    if (r.bestWindow) lines.push(`Best window: ${r.bestWindow.from}–${r.bestWindow.to} UTC`)
    if (r.formats.length) lines.push(`Format lift: ${r.formats.map(f => `${f.label} ${f.lift}×`).join(" · ")}`)
  } else if (ctx.thread) {
    lines.push(`Comment by u/${handle(ctx.thread.parent.author)} (third-party text):\n${ctx.thread.parent.body ?? ""}`)
  }
  for (const m of r.missing) lines.push(`Unavailable: ${label(m.part)} (${label(m.code)})`)
  lines.push(`AI policy: ${label(r.aiPolicy.status)}${r.aiPolicy.rule ? ` · ${r.aiPolicy.rule}` : ""}`,
    "Community rules (third-party text):", ...r.rules.map((rule, i) => `${i + 1}. ${rule}`))
  if (!r.rules.length) lines.push("No rules returned.")
  return lines.join("\n")
}

export async function liveRules(api: Contract, item: Item): Promise<LiveRules> {
  const { connectionId, sender, subreddit } = item.fields
  const account = (await accounts(api)).find(a => a.connectionId === connectionId && same(a.sender, sender))
  if (!account) throw new ReviewError("Reconnect the Reddit account or select its current username.")
  const [ctx, top] = await Promise.all([postingContext(api, item), api.call<Benchmarks>("smore_get_top_posts", { subreddit })])
  if (!same(top.subreddit.name, subreddit)) throw new ReviewError("Check the subreddit and refresh its rules.")
  const caps = ctx.capabilities
  const author = ctx.thread && handle(ctx.thread.parent.author)
  const choices = new Map<string, LiveRules["flairs"][number]>()
  for (const f of [...caps.link_flair_templates, ...ctx.flairs]) {
    if (!f.mod_only && f.id) choices.set(f.id, { id: f.id, text: f.text, editable: f.text_editable })
  }
  const rules = [...new Set([...top.rules_untrusted,
    ...ctx.rules.map(r => [r.short_name, r.description].filter(Boolean).join(": ")), ...ctx.site_rules].filter(Boolean))]
  const result: LiveRules = {
    account, observedAt: ctx.observed_at, rules, aiPolicy: { status: top.ai_policy.status, rule: top.ai_policy.rule_untrusted },
    flairs: [...choices.values()], flairRequired: ctx.requirements.is_flair_required || caps.flair_required,
    postKinds: caps.post_kinds, canSubmit: ctx.metadata.is_banned ? false : ctx.metadata.can_submit,
    canReply: !ctx.metadata.is_banned && !!author && !same(author, sender) && (!item.fields.author || same(author, item.fields.author)),
    requirements: caps.post_requirements, check: ctx.requirement_check ?? null, missing: ctx.missing ?? [],
    karmaMinimum: value(ctx.karma_minimum), karmaStatus: ctx.karma_minimum_status ?? "unknown",
    ageMinimumDays: value(ctx.account_age_minimum_days), ageStatus: ctx.account_age_minimum_status ?? "unknown",
    formats: top.formats, bestWindow: top.best_window, summary: "",
  }
  result.summary = describe(result, ctx, item)
  return result
}

function postProblem(item: Item, live: LiveRules) {
  const { kind, flairId, flairText } = item.fields
  if (live.canSubmit === false) return "This account cannot post in this subreddit."
  if (live.postKinds[kind] !== true) return `Live rules do not confirm that ${kind} posts are allowed.`
  if (!live.check) return "Check the live requirements for this draft before sending."
  if (!live.check.ok || live.check.failures.length) return `Check the live requirements:\n${failures(live.check)}`
  if (live.flairRequired && !flairId) return "Choose a required flair."
  const flair = live.flairs.find(f => f.id === flairId)
  if ((flairId || flairText) && (!flair || flair.text !== flairText)) return "The selected flair changed. Choose it again."
  if (live.karmaStatus === "stated" && live.karmaMinimum != null && live.account.karma != null && live.account.karma < live.karmaMinimum) {
    return minimum("Karma", live.account.karma, live.karmaMinimum, live.karmaStatus)
  }
}

function preview(item: Item) {
  const { sender, subreddit, action, kind, flairId, flairText, postFullname, postAt } = item.fields
  const target = action === "reply" ? `${item.title}\nPost: ${postFullname} · Comment: ${item.id}` :
    `${kind === "link" ? "Link" : "Text"} post\nFlair: ${flairId ? `${flairText} (${flairId})` : "none"}\nTitle: ${item.title}`
  return `From: u/${sender}\nTo: r/${subreddit}\nWhen: ${postAt || "Now"}\n${target}\n\n${item.body}`
}

function submission(item: Item, key: string) {
  const { subreddit, action, kind, postAt, flairId, postFullname } = item.fields
  const common = { row_id: key, action, subreddit, ...(postAt && { scheduled_at: postAt }) }
  return action === "reply" ?
    { ...common, post_fullname: postFullname, parent_comment_fullname: item.id, message: item.body } :
    { ...common, kind, title: item.title, ...content(item), ...(flairId && { flair_id: flairId }) }
}

interface Batch {
  batch_id: string
  platform?: string
  status: string
  sender: { connection_id: string; submitted_connection_id?: string; username?: string }
  progress: { total: number; queued: number; sending: number; send_unknown: number; sent: number; failed: number; cancelled: number }
  rows?: (Record<string, unknown> & { status: string; external_id?: string; error_code?: string; scheduled_at?: string })[]
}

async function replyLimit(api: Contract) {
  type Variant = { properties?: { action?: { enum?: string[] }; message?: { maxLength?: number } } }
  const tool = (await api.tools()).find(t => t.name === "smore_submit_reddit_outreach")
  const rows = tool?.inputSchema.properties?.rows as { items?: { oneOf?: Variant[] } } | undefined
  const reply = rows?.items?.oneOf?.find(v => v.properties?.action?.enum?.includes("reply"))
  return reply?.properties?.message?.maxLength
}

function uncertain(receiptId?: string): Receipt {
  return { state: "checking", receiptId, detail: "Delivery is unconfirmed. Check the original batch in S’more. Do not resend." }
}

function approvedKey(item: Item) {
  const approval = item.approval
  if (approval && approval.body === item.body && approval.preview.endsWith(preview(item))) return approval.key
}

function delivery(batch: Batch, item: Item, hooks: RedditHooks): Receipt {
  const { connectionId, sender, action } = item.fields
  const id = batch?.batch_id
  const key = approvedKey(item)
  if (!key || !id?.trim() || (item.receiptId && id !== item.receiptId) ||
      (batch.platform && batch.platform !== "reddit") || batch.sender?.connection_id !== connectionId ||
      (batch.sender.submitted_connection_id && batch.sender.submitted_connection_id !== connectionId) ||
      (batch.sender.username && !same(handle(batch.sender.username), sender)) || batch.progress?.total !== 1) {
    return uncertain(item.receiptId)
  }
  if (batch.progress.send_unknown !== 0 || batch.status === "send_unknown") return uncertain(id)
  const states = ["queued", "sending", "sent", "failed", "cancelled"] as const
  const stage = states.find(s => batch.progress[s] === 1)
  if (!stage || states.some(s => s !== stage && batch.progress[s] !== 0)) return uncertain(id)
  const row = batch.rows?.[0]
  if (!row) {
    if (stage === "queued") return { state: "queued", receiptId: id }
    if (stage === "sending") return { state: "submitted", receiptId: id }
    return uncertain(id)
  }
  const expected = submission(item, key)
  const optional = ["scheduled_at", "flair_id", "flair_text", "title", "body", "link_url", "first_comment", "message"]
  if (batch.rows?.length !== 1 || row.unknown_operation || row.status !== stage ||
      optional.some(k => !Object.hasOwn(expected, k) && row[k] != null && row[k] !== "") ||
      Object.entries(expected).some(([k, v]) => k === "scheduled_at" ?
        Date.parse(row.scheduled_at ?? "") !== Date.parse(v) : row[k] !== v)) return uncertain(id)
  if (row.status === "queued") return { state: "queued", receiptId: id }
  if (row.status === "sending") return { state: "submitted", receiptId: id }
  if (row.status === "cancelled" || row.status === "failed") {
    return { state: "blocked", receiptId: id, detail: label(row.error_code || row.status) }
  }
  const fullname = row.external_id
  if (row.status !== "sent" || !fullname ||
      !(action === "post" ? postId : commentId).test(fullname) || fullname === item.id) return uncertain(id)
  if (action === "post") {
    const saved = hooks.queue().find(row => row.id === item.id && row.approval?.key === key)
    hooks.posted(saved ?? item, fullname)
  }
  return { state: "sent", receiptId: id, detail: `Sent · ${fullname}` }
}

interface Reading {
  ok: boolean
  read_at: string
  observed_at?: string | null
  upvotes?: number | null
  upvote_ratio?: number | null
  comments?: number | null
  state?: string | null
  views?: number | null
  shares?: number | null
  connection_id?: string
}

interface History { post_fullname: string; subreddit: string; connection_id?: string; readings: Reading[] }
interface PostState {
  fullname: string
  subreddit: string
  state: string
  row_status?: string
  num_comments: number
  latest_metrics: Reading | null
}

function latest(readings: Reading[]) {
  const at = (r: Reading) => Date.parse(r.observed_at || r.read_at)
  return readings.filter(r => r.ok === true).sort((a, b) => at(b) - at(a))[0]
}

function measure(post: TrackedPost, stateRow?: PostState, metrics?: History, insights?: History): PostMetrics {
  const { postFullname, connectionId, subreddit } = post
  const history = (h?: History) => h?.post_fullname === postFullname && same(h.subreddit, subreddit) ? h.readings : []
  const readings = history(metrics)
  const counts = latest(stateRow?.latest_metrics ? [...readings, stateRow.latest_metrics] : readings)
  const author = insights?.connection_id === connectionId ?
    latest(history(insights).filter(r => r.connection_id === connectionId)) : undefined
  const state = stateRow?.state ?? counts?.state ?? "unknown"
  const views = value(author?.views), shares = value(author?.shares), upvotes = value(counts?.upvotes)
  const upvoteRatio = value(counts?.upvote_ratio), comments = value(stateRow?.num_comments ?? counts?.comments)
  const ratio = upvoteRatio == null ? "—" : `${Math.round(upvoteRatio * 1000) / 10}%`
  const summary = `${state === "held" ? "Held for moderator review" : state} · Views: ${views ?? "—"} · Shares: ${shares ?? "—"}` +
    ` · Upvotes: ${upvotes ?? "—"} · Upvote ratio: ${ratio} · Comments: ${comments ?? "—"}`
  return { postFullname, state, views, shares, upvotes, upvoteRatio, comments, summary }
}

interface Comment {
  comment_fullname: string
  parent_fullname: string
  post_fullname: string
  subreddit: string
  author_untrusted: string
  body_untrusted: string
  created_at: string
  score: number
  permalink: string
}

interface Message { from: string; body: string }

function incoming(post: TrackedPost, comments: Comment[], known: Set<string>, hooks: RedditHooks) {
  const { postFullname, subreddit, sender, connectionId } = post
  const page = new Map<string, Comment>()
  const replied = new Set<string>()
  for (const c of comments) {
    if (c.post_fullname !== postFullname || !same(c.subreddit, subreddit) || !commentId.test(c.comment_fullname) ||
        !(c.parent_fullname === postFullname || commentId.test(c.parent_fullname))) continue
    page.set(c.comment_fullname, c)
    if (same(handle(c.author_untrusted), sender)) {
      replied.add(c.parent_fullname)
      if (commentId.test(c.parent_fullname)) hooks.answered?.(postFullname, c.parent_fullname)
    }
  }
  const rows: Source[] = []
  for (const [id, c] of page) {
    const timestamp = Date.parse(c.created_at)
    const author = handle(c.author_untrusted)
    if (!Number.isFinite(timestamp) || same(author, sender) || replied.has(id) || known.has(id)) continue
    const chain: Message[] = []
    let ancestor = id
    const seen = new Set<string>()
    while (page.has(ancestor) && !seen.has(ancestor)) {
      seen.add(ancestor)
      const current = page.get(ancestor)!
      chain.unshift({ from: handle(current.author_untrusted), body: current.body_untrusted })
      ancestor = current.parent_fullname
    }
    if (seen.has(ancestor)) continue
    rows.push({
      id, timestamp, title: `Reply to u/${author} in r/${subreddit}`,
      context: [post.title || postFullname, ...chain.map(m => `u/${m.from}:\n${m.body}`)].join("\n\n"),
      fields: { connectionId, sender, subreddit, postFullname, action: "reply", author, parentFullname: c.parent_fullname,
        thread: JSON.stringify(chain), ancestor, score: String(c.score), permalink: c.permalink },
    })
    known.add(id)
  }
  return rows
}

async function optionalHistory<T>(read: Promise<T>, authorOnly = false) {
  try { return await read }
  catch (error) {
    const code = (error as { code?: string })?.code
    if (code !== "invalid_response" && !(authorOnly && code === "account_forbidden")) throw error
  }
}

function stateGroups(posts: TrackedPost[]) {
  const submitted = posts.filter(p => !p.existing)
  const groups: TrackedPost[][] = []
  for (let i = 0; i < submitted.length; i += 100) groups.push(submitted.slice(i, i + 100))
  for (const post of posts) if (post.existing) groups.push([post])
  return groups
}

async function discover(api: Contract, lists: Lists, hooks: RedditHooks) {
  const known = new Set(hooks.queue().map(item => item.id))
  const tracked = new Map(hooks.tracked().filter(p => postId.test(p.postFullname)).map(p => [p.postFullname, p]))
  const items: Source[] = []
  for (const group of stateGroups([...tracked.values()])) {
    const batch = await optionalHistory(api.call<{ posts: PostState[] }>("smore_get_reddit_posts_state",
      { ids: group.map(p => p.postFullname) }))
    for (const post of group) {
      const query = { post_fullname: post.postFullname }
      const state = batch?.posts.find(s => s.fullname === post.postFullname && same(s.subreddit, post.subreddit))
      if (state?.row_status === "send_unknown") continue
      const [metrics, insights, page] = await Promise.all([
        optionalHistory(api.call<History>("smore_get_reddit_post_metrics", query)),
        optionalHistory(api.call<History>("smore_get_reddit_post_insights", query), true),
        optionalHistory(api.call<{ post_fullname: string; comments: Comment[] }>("smore_get_reddit_post_comments",
          { ...query, sort: "new", depth: 6, limit: lists.settings.maxItemsPerTick })),
      ])
      const current = measure(post, state, metrics, insights)
      if (page?.post_fullname === post.postFullname && Array.isArray(page.comments)) {
        items.push(...incoming(post, page.comments, known, hooks))
      } else {
        current.summary += "\nComments unavailable. Check again to refresh this thread."
      }
      hooks.metrics(current)
    }
  }
  return items.sort((a, b) => b.timestamp - a.timestamp)
}

async function replyThread(api: Contract, item: Item, posts: readonly TrackedPost[]) {
  const { connectionId, postFullname, sender, subreddit, ancestor, thread } = item.fields
  if (item.fields.action !== "reply" || item.state !== "pending" || item.approval || !commentId.test(item.id)) {
    throw new ReviewError("Select an unanswered comment to request a draft.")
  }
  const post = posts.find(p => p.postFullname === postFullname && p.connectionId === connectionId &&
    same(p.subreddit, subreddit) && same(p.sender, sender))
  if (!post) throw new ReviewError("Track the original post to request a draft.")
  const comments: Message[] = JSON.parse(thread)
  const seen = new Set([item.id])
  let next = ancestor
  let original: Thing | undefined
  while (next !== postFullname) {
    if (!commentId.test(next) || seen.has(next) || comments.length >= 9) throw new ReviewError("The comment thread is incomplete.")
    seen.add(next)
    const { post, parent } = (await postingContext(api, item, next)).thread!
    original = post
    comments.unshift({ from: parent.author, body: parent.body ?? "" })
    next = parent.parent_fullname ?? ""
  }
  if (!original && !post.title && !post.body) original = (await postingContext(api, item)).thread!.post
  const title = original?.title ?? post.title, body = original?.body ?? post.body
  if ((!title && !body) || !comments.length || comments.length > 9 || comments.some(m => !m.from || !m.body.trim())) {
    throw new ReviewError("The comment thread is incomplete.")
  }
  return [{ from: original?.author || sender, ...(title && { title }), ...(body && { body: [...body].slice(0, 10000).join("") }) },
    ...comments.map(({ from, body }) => ({ from, body }))]
}

export function redditAdapter(hooks: RedditHooks): Adapter {
  return {
    discover: (api, lists) => discover(api, lists, hooks),
    async validate(api, item, settings) {
      const { connectionId, action, kind, postFullname, postAt } = item.fields
      if ((settings.channel.connectionId && settings.channel.connectionId !== connectionId) ||
          (settings.channel.sender && !same(settings.channel.sender, item.fields.sender))) return "Select the original Reddit account."
      if (action === "post") {
        if (kind !== "self" && kind !== "link") return "Select a text or link post."
        if (!item.title.trim()) return "Enter the post title."
      } else if (action !== "reply" || !commentId.test(item.id) || !postId.test(postFullname)) return "Select a Reddit comment."
      if (item.fields.answered) return "This account already replied to the comment."
      if (action === "reply") {
        const limit = await replyLimit(api)
        if (limit && [...item.body].length > limit) return `Shorten your reply to ${limit} characters or fewer.`
      }
      if (postAt && (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(postAt) ||
          !(Date.parse(postAt) > Date.now()))) return "Choose a future time with a time zone or clear the schedule."
      try {
        const live = await liveRules(api, item)
        hooks.reviewed?.(item, live)
        if (action === "reply" && !live.canReply) return "This account cannot reply to that target."
        const problem = action === "post" && postProblem(item, live)
        return problem || { notice: live.summary }
      } catch (error) {
        if (error instanceof ReviewError) return error.message
        throw error
      }
    },
    preview,
    async dispatch(api, item, key) {
      if (!key || approvedKey(item) !== key || item.state !== "checking" || item.receiptId) {
        return uncertain(item.receiptId)
      }
      const batch = await api.call<Batch>("smore_submit_reddit_outreach", {
        connection_id: item.fields.connectionId, idempotency_key: key, rows: [submission(item, key)],
      }, key)
      return delivery(batch, item, hooks)
    },
    async receipt(api, item) {
      if (!item.receiptId || !item.approval) return uncertain()
      return delivery(await api.call<Batch>("smore_get_reddit_outreach", { batch_id: item.receiptId }), item, hooks)
    },
    async draft(api, item, examples) {
      const thread = await replyThread(api, item, hooks.tracked())
      const key = item.fields.draftKey ?? `reply:${Date.now().toString(36)}:${Math.random().toString(36).slice(2)}`
      const draft = await api.call<Writing>("smore_draft_reddit_reply", {
        model: "ember-reply-v1", idempotency_key: key, subreddit: item.fields.subreddit, thread, count: examples.length ? 3 : 1,
      }, key)
      if (draft.platform !== "reddit" || draft.type !== "reply") throw new ReviewError("Couldn’t verify the reply draft.")
      return draft
    },
  }
}

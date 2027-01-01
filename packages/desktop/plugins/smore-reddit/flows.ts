import type { Contract, Item } from "./core/types"
import type { LiveRules } from "./adapter"

type Confirm = (notice: string) => Promise<boolean>
type Row = Record<string, unknown>
type Stage = "collecting" | "indexing" | "ready"

export class FlowError extends Error {}

function check(ok: unknown, message = "Couldn’t verify the response from S’more."): asserts ok {
  if (!ok) throw new FlowError(message)
}

function row(value: unknown): Row {
  check(value && typeof value === "object" && !Array.isArray(value))
  return value as Row
}

function version(value: unknown, expected = 1) {
  const data = row(value)
  check(data.schema_version === expected)
  return data
}

function rows(value: unknown) {
  check(Array.isArray(value))
  return value.map(row)
}

function text(value: unknown) {
  check(typeof value === "string")
  return value
}

function label(value: unknown) {
  const s = text(value)
  check(s.trim())
  return s
}

function strings(value: unknown) {
  check(Array.isArray(value))
  return value.map(text)
}

function flag(value: unknown) {
  check(typeof value === "boolean")
  return value
}

function oneOf<T extends string>(value: unknown, ...allowed: T[]) {
  check(typeof value === "string" && allowed.includes(value as T))
  return value as T
}

function number(value: unknown, min = 0, max = Infinity) {
  check(typeof value === "number" && Number.isFinite(value) && value >= min && value <= max)
  return value
}

function count(value: unknown, min = 0) {
  check(Number.isSafeInteger(value))
  return number(value, min)
}

function rate(value: unknown) {
  return number(value, 0, 1)
}

export function subredditName(value: string) {
  const name = text(value).trim().replace(/^\/?r\//i, "")
  check(/^[A-Za-z0-9_]{2,21}$/.test(name), "Enter a single subreddit name.")
  return name
}

function sameSubreddit(value: unknown, name: string) {
  check(subredditName(text(value)).toLowerCase() === name.toLowerCase(), "The subreddit changed. Refresh this community.")
}

export interface Watched {
  name: string
  stage: Stage
  status: "breaking" | "building" | "quiet" | null
  eta_seconds: number | null
  delayed: boolean
}

export interface Watchlist {
  limit: number
  partial: boolean
  subreddits: Watched[]
}

function watchlist(value: unknown): Watchlist {
  const data = version(value)
  const names = new Set<string>()
  const subreddits = rows(data.subreddits).map(item => {
    const name = subredditName(text(item.name))
    sameSubreddit(item.key, name)
    check(!names.has(name.toLowerCase()))
    names.add(name.toLowerCase())
    return {
      name, stage: oneOf(item.stage, "collecting", "indexing", "ready"),
      status: item.status === null ? null : oneOf(item.status, "breaking", "building", "quiet"),
      eta_seconds: item.eta_seconds === null ? null : number(item.eta_seconds), delayed: flag(item.delayed),
    }
  })
  return { limit: count(data.limit), partial: data.view === "partial", subreddits }
}

export async function getWatching(api: Contract) {
  return watchlist(await api.call("smore_get_watching", { months: false }))
}

export async function setWatching(api: Contract, action: "add" | "remove", name: string, confirm: Confirm) {
  const subreddit = subredditName(name)
  check(action === "add" || action === "remove")
  const verb = action === "add" ? "Watch" : "Stop watching"
  if (await confirm(`${verb} r/${subreddit} for this workspace?`) !== true) return
  const updated = watchlist(await api.call("smore_set_watching", { [action]: [subreddit] }))
  const watched = updated.subreddits.some(item => item.name.toLowerCase() === subreddit.toLowerCase())
  check(watched === (action === "add"), "Refresh the watchlist to verify the change.")
  return updated
}

export interface SearchResult {
  name: string
  state: "watching" | "tracked" | "new" | "invalid"
  stage?: Stage
  records30d?: number
}

export async function searchSubreddits(api: Contract, input: string): Promise<SearchResult[]> {
  const query = input.trim()
  if (!query) return []
  check(encodeURIComponent(query).replace(/%../g, ".").length <= 200, "Use a shorter subreddit name.")
  const data = row(await api.call("smore_search_subreddits", { query }))
  return rows(data.results).map(item => {
    const state = oneOf(item.state, "watching", "tracked", "new", "invalid")
    const name = state === "invalid" ? label(item.name) : subredditName(text(item.name))
    return {
      name, state, stage: item.stage === undefined ? undefined : oneOf(item.stage, "collecting", "indexing", "ready"),
      records30d: item.records30d === undefined ? undefined : count(item.records30d),
    }
  })
}

export interface Trend {
  subreddit: string
  kind: "signal" | "pain_point" | "solution_request"
  label: string
  status: "Breaking" | "Building" | "Quiet" | "rising" | "steady" | "falling"
  detail: string
  context_untrusted: string | null
  examples_untrusted: string[]
}

export interface Trends {
  subreddit: string
  built_at: string
  signals: Trend[]
  painPoints: Trend[]
  requests: Trend[]
}

function examples(item: Row) {
  return rows(item.examples).map(example => text(example.title_untrusted))
}

function percent(share: unknown) {
  return `${Number((rate(share) * 100).toFixed(2))}%`
}

function groups(data: unknown, subreddit: string, kind: "pain_point" | "solution_request"): Trend[] {
  return rows(version(data)[`${kind}s`]).map(item => {
    sameSubreddit(item.subreddit, subreddit)
    const people = count(item.people)
    return {
      subreddit, kind, label: label(item.label), status: oneOf(item.trend, "rising", "steady", "falling"),
      detail: `${people} ${people === 1 ? "person" : "people"} · ${percent(item.then_share)} → ${percent(item.now_share)}`,
      context_untrusted: null, examples_untrusted: examples(item),
    }
  })
}

export async function getTrends(api: Contract, name: string): Promise<Trends> {
  const subreddit = subredditName(name)
  const [signals, pain, requests] = await Promise.all([
    api.call("smore_get_signals", { subreddit }),
    api.call("smore_get_pain_points", { subreddit }),
    api.call("smore_get_solution_requests", { subreddit }),
  ])
  const summary = row(version(signals).summary)
  sameSubreddit(summary.sub, subreddit)
  return {
    subreddit, built_at: label(summary.built_at),
    signals: rows(summary.terms).map(item => {
      sameSubreddit(item.sub, subreddit)
      const mentions = count(item.last_24h)
      return {
        subreddit, kind: "signal", label: label(item.term), status: oneOf(item.status, "Breaking", "Building", "Quiet"),
        detail: `${mentions} ${mentions === 1 ? "mention" : "mentions"} in 24 hours`, examples_untrusted: examples(item),
        context_untrusted: item.context === null ? null : text(item.context),
      }
    }),
    painPoints: groups(pain, subreddit, "pain_point"), requests: groups(requests, subreddit, "solution_request"),
  }
}

export interface AIPolicy {
  status: "no_rule_found" | "unknown" | "possible_ban" | "banned"
  rule_untrusted: string | null
}

function policy(value: unknown): AIPolicy {
  const data = row(value)
  const status = oneOf(data.status, "no_rule_found", "unknown", "possible_ban", "banned")
  const rule = data.rule_untrusted === null ? null : text(data.rule_untrusted)
  check(status !== "possible_ban" || rule?.trim(), "Refresh the community’s AI rule before drafting.")
  return { status, rule_untrusted: rule }
}

export interface Benchmarks {
  subreddit: string
  as_of: string
  partial: boolean
  base_rate: number | null
  eligible_posts: number | null
  formats: { group: string; label: string; posts: number; rate: number; lift: number }[]
  best_window: { label: string; from: string; to: string; rate: number; lift: number } | null
  top_posts: {
    title_untrusted: string; excerpt_untrusted: string; media: string; posted_on: string
    score_36h: number; commenters_36h: number; body_words: number
  }[]
  rules_untrusted: string[]
  ai_policy: AIPolicy
  next: string | null
}

function clock(value: unknown) {
  const time = text(value)
  check(/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))
  return time
}

export async function getTopPosts(api: Contract, name: string): Promise<Benchmarks> {
  const subreddit = subredditName(name)
  const data = version(await api.call("smore_get_top_posts", { subreddit }))
  const community = row(data.subreddit)
  sameSubreddit(community.name, subreddit)
  const window = data.best_window === null ? null : row(data.best_window)
  return {
    subreddit, as_of: label(data.as_of), partial: flag(community.partial),
    base_rate: data.base_rate === null ? null : rate(data.base_rate),
    eligible_posts: data.eligible_posts === null ? null : count(data.eligible_posts),
    formats: rows(data.formats).map(f => ({
      group: label(f.group), label: label(f.label), posts: count(f.posts), rate: rate(f.rate), lift: number(f.lift),
    })),
    best_window: window && {
      label: label(window.label), from: clock(window.from), to: clock(window.to), rate: rate(window.rate), lift: number(window.lift),
    },
    top_posts: rows(data.top_posts).map(p => ({
      title_untrusted: text(p.title_untrusted), excerpt_untrusted: text(p.excerpt_untrusted),
      media: oneOf(p.media, "text", "image", "video", "link"), posted_on: label(p.posted_on),
      score_36h: count(p.score_36h, -Infinity), commenters_36h: count(p.commenters_36h), body_words: count(p.body_words),
    })),
    rules_untrusted: strings(data.rules_untrusted), ai_policy: policy(data.ai_policy),
    next: data.next === null ? null : text(data.next),
  }
}

export interface PostPoint {
  point: string
  evidence: string
}

export interface PostBrief {
  subreddit: string
  prompt?: string
  trend?: Trend
  points: readonly (string | PostPoint)[]
  authorSpecifics: readonly string[]
  lengthWords?: number
  closing?: string
}

export interface PostPlan {
  format: string
  length_words: number
  angle: string
  points: PostPoint[]
  author_specifics: string[]
  closing: string
}

function line(value: string, min: number, max: number, field: string) {
  const s = text(value).trim()
  const length = [...s].length
  check(length >= min && length <= max && !/[\u0000-\u001f\u007f\u2028\u2029]/.test(s),
    `${field} needs ${min} to ${max} characters on one line.`)
  return s
}

export function postPlan(input: PostBrief): PostPlan {
  const subreddit = subredditName(input.subreddit)
  const { trend, points, authorSpecifics, lengthWords = 120 } = input
  const prompt = input.prompt?.trim() ?? ""
  check(!!trend !== !!prompt, "Choose one trend or write your own topic.")
  if (trend) sameSubreddit(trend.subreddit, subreddit)
  check(Array.isArray(points) && points.length >= 2 && points.length <= 8, "Supply two to eight factual points.")
  check(Array.isArray(authorSpecifics) && authorSpecifics.length >= 1 && authorSpecifics.length <= 8,
    "Add one to eight details from your own experience.")
  check(Number.isInteger(lengthWords) && lengthWords >= 80 && lengthWords <= 150, "Choose 80 to 150 words.")
  return {
    format: "text only", length_words: lengthWords,
    angle: line(trend ? `Community topic: ${label(trend.label)}` : prompt, 10, 300, "The topic"),
    points: points.map(item => ({
      point: line(typeof item === "string" ? item : item.point, 3, 300, "Each point"),
      evidence: typeof item === "string" ? "" : line(item.evidence, 0, 300, "Evidence"),
    })),
    author_specifics: authorSpecifics.map(s => line(s, 3, 200, "Each personal detail")),
    closing: line(input.closing ?? "", 0, 300, "The closing"),
  }
}

export interface PostDraftInput extends PostBrief {
  key: string
  benchmarks: Pick<Benchmarks, "subreddit" | "ai_policy">
}

export interface PostDraftArgs {
  subreddit: string
  idempotency_key: string
  count: number
  plan: PostPlan
  confirm_rules_allow_ai?: true
}

export type PostWriter = (api: Contract, args: PostDraftArgs) => Promise<unknown>

interface DraftRef {
  draftId: string
  subreddit: string
  ai_policy: AIPolicy
}

export interface PendingDraft extends DraftRef {
  state: "queued" | "writing" | "reading" | "retry"
  after: number
  retryReason?: "rate_limited" | "offline"
  queuePosition?: number
  capResetsAt?: string
}

export interface FailedDraft extends DraftRef {
  state: "failed"
  code: string
}

const draftID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i

function draftResponse(value: unknown, subreddit: string, reviewed: AIPolicy, id?: string) {
  const data = version(value, 2)
  const draftId = text(data.draft_id)
  check(draftID.test(draftId) && (id === undefined || id === draftId))
  check(data.platform === "reddit" && data.type === "post")
  if (id || data.subreddit !== undefined) sameSubreddit(data.subreddit, subreddit)
  const ai_policy = policy(data.ai_policy)
  check(ai_policy.status !== "banned" && (ai_policy.status !== "possible_ban" ||
    (reviewed.status === "possible_ban" && reviewed.rule_untrusted === ai_policy.rule_untrusted)),
    "The AI rule changed. Check the community’s rules again.")
  const state = oneOf(data.state, "queued", "writing", "ready", "failed")
  const ref = { draftId, subreddit, ai_policy }
  return { data, ref, state }
}

function pending(response: ReturnType<typeof draftResponse>, now: number): PendingDraft {
  const { data, ref, state } = response
  if (state === "ready" || state === "failed") return { ...ref, state: "reading", after: now }
  const delay = count(data.poll_after_s)
  check(Number.isSafeInteger(now + delay * 1000))
  const gpu = data.gpu === undefined ? undefined : row(data.gpu)
  return {
    ...ref, state, after: now + delay * 1000,
    queuePosition: gpu?.queue_position == null ? undefined : count(gpu.queue_position, 1),
    capResetsAt: gpu?.cap_resets_at == null ? undefined : label(gpu.cap_resets_at),
  }
}

export async function startPostDraft(api: Contract, input: PostDraftInput, submit: PostWriter,
                                     confirm?: Confirm, now = Date.now): Promise<PendingDraft | undefined> {
  const subreddit = subredditName(input.subreddit)
  sameSubreddit(input.benchmarks.subreddit, subreddit)
  const reviewed = policy(input.benchmarks.ai_policy)
  check(reviewed.status !== "banned", "This community bans AI-written posts.")
  check(/^[A-Za-z0-9._:-]{8,128}$/.test(text(input.key)), "Use a new draft request key.")
  const args: PostDraftArgs = { subreddit, idempotency_key: input.key, count: 3, plan: postPlan(input) }
  if (reviewed.status === "possible_ban") {
    const notice = `Do the rules of r/${subreddit} allow AI-written posts? Review this rule:\n\n${reviewed.rule_untrusted}`
    if (await confirm?.(notice) !== true) return
    args.confirm_rules_allow_ai = true
  }
  return pending(draftResponse(await submit(api, args), subreddit, reviewed), now())
}

export interface PostText {
  title: string
  body: string
}

export type Option = "A" | "B" | "C"

export interface PostOption extends PostText {
  option: Option
  facts: {
    local_check: "pass" | "fail"
    added_numbers: string[]
    missing_numbers: string[]
    missing_names: string[]
    missing_links: string[]
    closing_question?: "present" | "missing" | "not_asked"
  }
  claims: {
    status: "pass" | "fail" | "unchecked"
    issues: { severity: "major" | "minor"; reason: string; sentence: string; note: string }[]
  }
}

export interface PostChoice extends PostText {
  option: Option
}

export interface ReadyDraft extends DraftRef {
  state: "ready"
  options: PostOption[]
  choice: PostChoice | null
  notes: string[]
  rules_to_check_untrusted: string[]
  fact_check: { how: string; plan_facts: string[] }
}

function postText(value: unknown): PostText {
  const item = row(value)
  const title = label(item.title)
  const body = label(item.body)
  check([...title].length <= 300 && [...body].length <= 40000, "Check the length of the title and body.")
  return { title, body }
}

function optionOf(item: Row): PostOption {
  const f = row(item.facts)
  const facts = {
    local_check: oneOf(f.local_check, "pass", "fail"),
    added_numbers: strings(f.added_numbers), missing_numbers: strings(f.missing_numbers),
    missing_names: strings(f.missing_names), missing_links: f.missing_links === undefined ? [] : strings(f.missing_links),
    closing_question: f.closing_question === undefined ? undefined : oneOf(f.closing_question, "present", "missing", "not_asked"),
  }
  check(facts.local_check === "fail" || (!facts.added_numbers.length && !facts.missing_numbers.length &&
    !facts.missing_names.length && !facts.missing_links.length && facts.closing_question !== "missing"))
  const c = row(item.claims)
  const claims = {
    status: oneOf(c.status, "pass", "fail", "unchecked"),
    issues: rows(c.issues).map(issue => ({
      severity: oneOf(issue.severity, "major", "minor"), reason: label(issue.reason),
      sentence: text(issue.sentence), note: text(issue.note),
    })),
  }
  check((claims.status === "fail") === claims.issues.some(issue => issue.severity === "major"))
  check(claims.status !== "unchecked" || !claims.issues.length)
  return { option: oneOf(item.option, "A", "B", "C"), ...postText(item), facts, claims }
}

export function factsText({ facts, claims }: PostOption) {
  const lines = [`Facts: ${facts.local_check} · Claims: ${claims.status}`]
  if (facts.added_numbers.length) lines.push(`Added numbers: ${facts.added_numbers.join(", ")}`)
  if (facts.missing_numbers.length) lines.push(`Missing numbers: ${facts.missing_numbers.join(", ")}`)
  if (facts.missing_names.length) lines.push(`Missing names: ${facts.missing_names.join(", ")}`)
  if (facts.missing_links.length) lines.push(`Missing links: ${facts.missing_links.join(", ")}`)
  if (facts.closing_question) lines.push(`Closing question: ${facts.closing_question.replace("_", " ")}`)
  for (const issue of claims.issues) {
    lines.push(`${issue.severity} · ${issue.reason.replace(/_/g, " ")}: ${issue.sentence}\n${issue.note}`)
  }
  return lines.join("\n")
}

function choiceOf(value: unknown, options: PostOption[]): PostChoice {
  const choice = row(value)
  const selected = options.find(o => o.option === choice.option)
  check(selected)
  return { option: selected.option, ...postText(choice.edited === undefined ? selected : choice.edited) }
}

export type DraftProgress = PendingDraft | ReadyDraft | FailedDraft

const reads = new WeakMap<PendingDraft, { api: Contract; result: Promise<DraftProgress> }>()

export async function pollPostDraft(api: Contract, job: PendingDraft, now = Date.now): Promise<DraftProgress> {
  check(draftID.test(job.draftId) && Number.isSafeInteger(job.after))
  if (now() < job.after) return job
  const reading = reads.get(job)
  if (reading) {
    check(reading.api === api, "The session changed. Reopen this draft.")
    return reading.result
  }
  const result = readDraft(api, job, now).finally(() => reads.delete(job))
  reads.set(job, { api, result })
  return result
}

async function readDraft(api: Contract, job: PendingDraft, now: () => number): Promise<DraftProgress> {
  let value: unknown
  try {
    value = await api.call("smore_get_draft", { draft_id: job.draftId })
  } catch (error) {
    const code = (error as { code?: string } | null)?.code
    if (code !== "rate_limited" && code !== "offline") throw error
    return { ...job, state: "retry", retryReason: code, after: now() + 30000 }
  }
  const response = draftResponse(value, job.subreddit, job.ai_policy, job.draftId)
  const { state, data, ref } = response
  if (state === "failed") return { ...ref, state, code: label(row(data.error).code) }
  if (state !== "ready") return pending(response, now())
  const items = rows(data.options)
  check(items.length > 0 && items.length <= 3 && data.error === null)
  const options = items.map(optionOf)
  check(new Set(options.map(o => o.option)).size === options.length)
  const facts = row(data.fact_check)
  check(facts.checked_by_smore === "numbers_and_names")
  return {
    ...ref, state, options, choice: data.choice === null ? null : choiceOf(data.choice, options),
    notes: strings(data.notes), rules_to_check_untrusted: strings(data.rules_to_check_untrusted),
    fact_check: { how: label(facts.how), plan_facts: strings(facts.plan_facts) },
  }
}

export interface ScoreTarget {
  kind?: "self" | "link"
  postAt?: string
  flair?: string
  account?: "first_post" | "established"
}

export interface ViralScore {
  lift: number
  p_top10: number
  pct: number
  scored_for: string
}

export interface RankedDraft extends ReadyDraft {
  options: (PostOption & ViralScore)[]
  target: ScoreTarget
}

function timestamp(value: string) {
  const match = /^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/i.exec(value)
  const ms = Date.parse(value)
  check(match && Number.isFinite(ms) && new Date(match[1]).toISOString().startsWith(match[1]), "Use a date and time with a time zone.")
  return ms
}

export function sendTime(input: string, now = Date.now) {
  const text = input.trim()
  if (!text) return ""
  const when = timestamp(text)
  const delay = when - now()
  check(delay > 0, "Choose a future time or clear the schedule.")
  check(delay <= 30 * 86400000, "Choose a send time within the next 30 days.")
  return new Date(when).toISOString()
}

async function scorePost(api: Contract, subreddit: string, option: PostText, target: ScoreTarget): Promise<ViralScore> {
  const data = row(await api.call("predict_viral_score", {
    network: "reddit", subreddit, titles: [option.title],
    ...(target.kind === "link" ? { post_type: "link" } : { post_type: "text", body: option.body }),
    ...(target.postAt ? { post_at: target.postAt } : {}), ...(target.flair ? { flair: target.flair } : {}),
    ...(target.account ? { account: target.account } : {}),
  }))
  check(data.network === "reddit")
  sameSubreddit(row(data.subreddit).name, subreddit)
  const variants = rows(data.variants)
  const result = variants[0]
  check(variants.length === 1 && result.rank === 1 && result.title === option.title.trim())
  const scored_for = text(target.postAt ? data.scored_for : data.scored_at)
  const time = timestamp(scored_for)
  check(target.postAt ? Math.floor(time / 1000) === Math.floor(timestamp(target.postAt) / 1000) : data.scored_for === undefined)
  return { lift: number(result.lift), p_top10: rate(result.p_top10), pct: number(result.pct, 0, 100), scored_for }
}

const scores = new WeakMap<ReadyDraft, { api: Contract; key: string; results: Map<Option, Promise<ViralScore>> }>()

function scoreKey(draft: ReadyDraft, target: ScoreTarget, hour: number) {
  return JSON.stringify([draft.draftId, draft.subreddit, target, target.postAt ? null : hour,
    draft.options.map(o => [o.option, o.title, o.body])])
}

export async function rankPostDraft(api: Contract, draft: ReadyDraft, target: ScoreTarget = {}, now = Date.now): Promise<RankedDraft> {
  check(draft.state === "ready" && draftID.test(draft.draftId) && draft.options.length >= 1 && draft.options.length <= 3)
  const { kind = "self", postAt, flair, account } = target
  const at = now()
  oneOf(kind, "self", "link")
  if (account !== undefined) oneOf(account, "first_post", "established")
  if (flair !== undefined) check([...text(flair)].length <= 64, "Use a flair of up to 64 characters.")
  if (postAt !== undefined) {
    const delay = timestamp(text(postAt)) - at
    check(delay >= -60000 && delay <= 30 * 86400000, "Choose a send time from now through the next 30 days.")
  }
  const snapshot = { kind, postAt, flair, account }
  const hour = Math.floor(at / 3600000)
  const key = scoreKey(draft, snapshot, hour)
  let cache = scores.get(draft)
  if (cache?.api !== api || cache.key !== key) {
    cache = { api, key, results: new Map() }
    scores.set(draft, cache)
  }
  const options: RankedDraft["options"] = []
  for (const option of draft.options) {
    let score = cache.results.get(option.option)
    if (!score) {
      score = scorePost(api, draft.subreddit, option, snapshot).catch(error => {
        cache.results.delete(option.option)
        throw error
      })
      cache.results.set(option.option, score)
    }
    const result = await score
    check(cache === scores.get(draft) && key === scoreKey(draft, snapshot, hour), "The draft or target changed. Score the current options again.")
    options.push({ ...option, ...result })
  }
  options.sort((a, b) => b.lift - a.lift)
  return { ...draft, target: snapshot, options }
}

export async function choosePostDraft(api: Contract, draft: RankedDraft, option: string, edited?: PostText): Promise<PostChoice> {
  check(draft.options.some(o => o.option === option), "Choose one of this draft’s options.")
  check(!draft.choice || draft.choice.option === option, "A different option was already chosen.")
  const changes = edited === undefined ? undefined : postText(edited)
  const answer = version(await api.call("smore_choose_draft", {
    draft_id: draft.draftId, option, ...(changes ? { edited: changes } : {}),
  }), 2)
  const choice = choiceOf(answer.choice, draft.options)
  check(answer.draft_id === draft.draftId && choice.option === option)
  if (changes) check(choice.title === changes.title && choice.body === changes.body)
  draft.choice = choice
  return choice
}

export function postWorkflow(api: Contract, current: () => boolean) {
  const rules = new Map<string, { snapshot: string; value: LiveRules }>()
  const drafts = new Map<string, { ready: ReadyDraft; ranking?: RankedDraft }>()
  const key = (item: Item) => JSON.stringify([item.fields.connectionId, item.fields.subreddit.toLowerCase()])
  const snapshot = (item: Item) => JSON.stringify([item.id, item.fields.kind, item.title, item.body])
  let community = ""
  let watching: Watchlist | undefined
  let results: SearchResult[] | undefined
  let feed: Trends | undefined
  let benchmarks: Benchmarks | undefined

  function hydrate(saved: { watching?: Watchlist; community?: string; feed?: Trends; benchmarks?: Benchmarks }) {
    if (saved.watching) watching = saved.watching
    if (saved.community !== undefined) community = saved.community
    if (saved.feed !== undefined) feed = saved.feed
    if (saved.benchmarks !== undefined) benchmarks = saved.benchmarks
  }
  function updateList(value: Watchlist) {
    watching = value
    results = undefined
    if (!value.subreddits.some(s => s.name.toLowerCase() === community.toLowerCase())) {
      community = ""
      feed = undefined
      benchmarks = undefined
    }
  }
  async function browse(name: string, error: (problem: unknown) => void, saved?: { feed?: Trends; benchmarks?: Benchmarks }) {
    const target = subredditName(name)
    community = target
    feed = saved?.feed
    benchmarks = saved?.benchmarks
    const [trends, top] = await Promise.allSettled([getTrends(api, target), getTopPosts(api, target)])
    if (!current() || target !== community) return false
    if (top.status === "fulfilled") benchmarks = top.value
    if (trends.status === "fulfilled") feed = trends.value
    for (const result of [top, trends]) if (result.status === "rejected") error(result.reason)
    return top.status === "fulfilled" || trends.status === "fulfilled"
  }
  async function search(query: string) {
    const rows = await searchSubreddits(api, query)
    if (current()) results = rows
  }
  function reviewed(item: Item, value: LiveRules) {
    if (current() && item.fields.action === "post" && value.account.connectionId === item.fields.connectionId) {
      rules.set(key(item), { snapshot: snapshot(item), value })
    }
  }
  function review(item: Item) {
    const entry = rules.get(key(item))
    if (entry) return { value: entry.value, stale: entry.snapshot !== snapshot(item) }
  }
  async function rank(item: Item) {
    const draft = drafts.get(item.id)
    if (!draft || item.fields.choice) return
    sameSubreddit(draft.ready.subreddit, item.fields.subreddit)
    draft.ranking = undefined
    const ranking = await rankPostDraft(api, draft.ready, { kind: oneOf(item.fields.kind, "self", "link"),
      postAt: item.fields.postAt || undefined, flair: item.fields.flairText || undefined })
    if (current()) draft.ranking = ranking
  }
  async function read(item: Item) {
    const job: PendingDraft = JSON.parse(item.fields.job)
    check(job.subreddit === item.fields.subreddit)
    const next = await pollPostDraft(api, job)
    if (!current()) return
    if (next.state === "failed") {
      delete item.fields.job
      item.detail = "Ember couldn’t write this post. Review the topic and facts before trying again."
    } else if (next.state === "ready") {
      drafts.set(item.id, { ready: next })
      item.detail = "Draft ready. Compare the options and check the facts."
    } else {
      item.fields.job = JSON.stringify(next)
      item.detail = `Ember · ${next.state}${next.queuePosition ? ` · queue position ${next.queuePosition}` : ""}`
    }
    return next
  }
  return { hydrate, updateList, browse, search, reviewed, review, snapshot, read, rank,
    draft: (item: Item) => drafts.get(item.id),
    get community() { return community }, get watching() { return watching }, get results() { return results },
    get feed() { return feed }, get benchmarks() { return benchmarks } }
}

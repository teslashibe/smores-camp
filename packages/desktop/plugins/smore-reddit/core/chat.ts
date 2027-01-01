import { Refusal } from "./contract"
import { subredditName } from "../flows"
import type { Contract } from "./types"

type Input = Record<string, unknown>

export class RelayError extends Error {
  readonly code: string
  constructor(code: string) {
    super(code)
    this.code = code
  }
}

export interface Call {
  directory: string
  sessionId: string
  workspaceId: string
  method: "tools/list" | "tools/call"
  params: { name?: string; arguments?: Input }
}

export interface Channel {
  take(id: string): Call | null
  session(): string | null
  connected?(): boolean
}

export interface PendingDraft {
  id: string
  type: "post" | "reply"
  state: string
  after: number
  reading?: boolean
}

export interface StageReplyInput {
  connectionId: string
  subreddit: string
  postFullname: string
  commentFullname: string
  body: string
}

export interface StagePostInput {
  connectionId: string
  subreddit: string
  kind: "self" | "link"
  title: string
  body: string
  prompt?: string
}

export interface TrackPostInput {
  connectionId: string
  subreddit: string
  postFullname: string
}

export interface Target {
  drafts: Map<string, PendingDraft>
  stageReply(input: StageReplyInput, api: Contract): Promise<{ staged: true; id: string; subreddit: string; action: "reply" }>
  stagePost(input: StagePostInput, api: Contract): Promise<{ staged: true; id: string; subreddit: string; action: "post" }>
  trackPost(input: TrackPostInput, api: Contract): Promise<{ tracked: true; post_fullname: string }>
  current(): boolean
}

export const chatTools = new Set([
  "smore_list_reddit_connections",
  "smore_get_watching",
  "smore_search_subreddits",
  "smore_get_signals",
  "smore_get_pain_points",
  "smore_get_solution_requests",
  "smore_get_top_posts",
  "smore_get_reddit_posting_context",
  "smore_get_reddit_outreach",
  "smore_get_reddit_posts_state",
  "smore_get_reddit_post_metrics",
  "smore_get_reddit_post_insights",
  "smore_get_reddit_post_comments",
  "smore_draft_reddit_post",
  "smore_draft_reddit_reply",
  "smore_choose_draft",
  "predict_viral_score",
])

const postId = /^t3_[a-z0-9]{1,16}$/
const commentId = /^t1_[a-z0-9]{1,32}$/

function record(value: unknown): value is Input {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function text(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0
}

function normalizeSubreddit(value: unknown) {
  if (!text(value)) throw new RelayError("invalid_request")
  try {
    return subredditName(value)
  } catch {
    throw new RelayError("invalid_request")
  }
}

type DraftAnswer = {
  draft_id?: string
  platform?: string
  type?: string
  state?: string
  poll_after_s?: number | null
  options?: unknown[]
}

function verifyDraft(local: Target, pending: PendingDraft) {
  if (!local.current() || local.drafts.get(pending.id) !== pending) throw new Refusal("account_forbidden")
}

async function pollDraft(api: Contract, local: Target, pending: PendingDraft, until: number, initial?: DraftAnswer) {
  let current = initial
  for (;;) {
    verifyDraft(local, pending)
    if (!current) {
      if (pending.reading) throw new RelayError("activity_conflict")
      pending.reading = true
      try {
        current = await api.call<DraftAnswer>("smore_get_draft", { draft_id: pending.id })
      } finally {
        pending.reading = false
      }
      verifyDraft(local, pending)
    }
    if (current?.draft_id !== pending.id || current.platform !== "reddit" || current.type !== pending.type ||
        !current.state || !["ready", "failed", "queued", "writing"].includes(current.state) ||
        (current !== initial && current.state === "ready" && !Array.isArray(current.options))) {
      local.drafts.delete(pending.id)
      throw new Refusal("invalid_response")
    }
    if (current.state === "failed" || (current.state === "ready" && Array.isArray(current.options))) {
      local.drafts.delete(pending.id)
      return current
    }
    const wait = current.state === "ready" ? 0 : Math.max(1, current.poll_after_s || 2)
    pending.state = current.state
    pending.after = Date.now() + wait * 1000
    if (pending.after >= until) return current
    if (wait) await task.wait(wait)
    current = undefined
  }
}

async function runDraft(api: Contract, name: string, args: Input, local: Target) {
  const until = Date.now() + 75000
  if (name === "rufus_check_draft") {
    if (!text(args.draft_id) || Object.keys(args).length !== 1) throw new RelayError("invalid_request")
    const pending = local.drafts.get(args.draft_id)
    if (!pending) throw new RelayError("not_found")
    verifyDraft(local, pending)
    const remaining = pending.after - Date.now()
    if (remaining > 0) {
      return { draft_id: pending.id, type: pending.type, platform: "reddit", state: pending.state, poll_after_s: Math.ceil(remaining / 1000) }
    }
    return pollDraft(api, local, pending, until)
  }
  if (!text(args.idempotency_key)) throw new RelayError("invalid_request")
  const type = name === "smore_draft_reddit_post" ? "post" : "reply"
  const drafts = local.drafts
  const initial = await api.call<DraftAnswer>(name, { ...args }, args.idempotency_key)
  if (!text(initial?.draft_id) || !text(initial.state) || drafts !== local.drafts) throw new Refusal("invalid_response")
  const pending: PendingDraft = { id: initial.draft_id, type, state: initial.state, after: 0 }
  drafts.set(pending.id, pending)
  return pollDraft(api, local, pending, until, initial)
}

export function Relay(
  ctx: WindowContext,
  workspaceId: string,
  client: Contract,
  current: () => boolean,
  target: (directory: string, sessionId: string, valid: () => boolean, discovery: boolean) => Promise<Target | undefined>,
  detached: () => void,
  campProfile?: string,
  connected?: () => void,
) {
  const contracts = ctx.GetService("Contracts")
  const camp = contracts.Use<Channel>("camp.rufus.mcp")
  const sessions = ctx.GetService("Sessions")
  const sites = new Set<string>()
  const refuse = (site: string) => {
    if (!sites.has(site)) console.warn("smore-reddit: Rufus chat relay signed out at " + site)
    sites.add(site)
    return new Refusal("signed_out")
  }
  const pending = new Map<string, { generation: number; answer?: string; expiry: TaskHandle }>()
  let binding = ""
  let epoch = 0
  let disposed = false

  async function handle(request: Call, live: () => boolean, deadline: number) {
    const { directory, sessionId, method, params } = request
    if (request.workspaceId !== workspaceId || !live() || !text(directory) || !/^ses_camp_team_(?:[\w-]+_)?rufus$/.test(sessionId)) {
      throw refuse("request")
    }
    const generation = camp.Generation()
    const connection = epoch
    const member = () => {
      if (disposed || connection !== epoch || !current() || camp.Generation() !== generation || camp.Get()?.session() !== sessionId) return false
      const expectedAgent = "camp-team-" + sessionId.slice("ses_camp_team_".length).replace(/_rufus$/, "-rufus")
      const active = sessions.Get?.(sessionId, "local")
      return !active || (!active.parentId && active.serverId === "local" &&
        (!active.directory || active.directory === directory) &&
        (!active.agent || active.agent === expectedAgent))
    }
    if (!member()) throw refuse("member")
    const key = JSON.stringify([directory, sessionId])
    const fresh = key !== binding
    if (fresh) {
      if (method !== "tools/list") throw refuse("fresh-call")
      binding = key
    }
    const local = await target(directory, sessionId, member, method === "tools/list")
    const check = () => {
      if (!live() || !member() || (local && !local.current()) || binding !== key) {
        throw refuse(!live() ? "live" : !member() ? "member-late" : binding !== key ? "binding" : "target")
      }
      if (Date.now() >= deadline) throw new Refusal("offline")
    }
    check()
    if (fresh && local) local.drafts = new Map()
    if (method === "tools/list") {
      const tools = await client.tools().catch(error => {
        if (error instanceof Refusal && error.code === "signed_out") throw refuse("tools")
        throw error
      })
      check()
      return tools.filter(tool => chatTools.has(tool.name))
    }
    const checked: Contract = {
      async tools() {
        check()
        const value = await client.tools()
        check()
        return value
      },
      async call<T>(tool: string, data: Input, idempotency?: string) {
        check()
        const value = await client.call<T>(tool, data, idempotency)
        check()
        return value
      },
    }
    const name = params?.name
    const args = params?.arguments ?? {}
    if (method !== "tools/call" || !text(name) || !record(args)) throw new RelayError("invalid_request")
    if (name === "smore_draft_reddit_post" || name === "smore_draft_reddit_reply" || name === "rufus_check_draft") {
      const tools = await checked.tools()
      if (!tools.some(t => t.name === "smore_get_draft") ||
          (name !== "rufus_check_draft" && !tools.some(t => t.name === name))) {
        throw new Refusal("missing_scope")
      }
      if (!local) throw new RelayError("connection_required")
      return runDraft(checked, name, args, local)
    }
    if (chatTools.has(name)) {
      const keyArg = text(args.idempotency_key) ? args.idempotency_key : undefined
      return checked.call(name, { ...args }, keyArg)
    }
    if (!local || !text(args.connection_id)) throw new RelayError("connection_required")
    if (name === "rufus_stage_reply") {
      const subreddit = normalizeSubreddit(args.subreddit)
      if (!text(args.post_fullname) || !postId.test(args.post_fullname) ||
          !text(args.comment_fullname) || !commentId.test(args.comment_fullname) ||
          typeof args.body !== "string" || [...args.body].length > 10000) {
        throw new RelayError("invalid_request")
      }
      return local.stageReply({
        connectionId: args.connection_id,
        subreddit,
        postFullname: args.post_fullname,
        commentFullname: args.comment_fullname,
        body: args.body,
      }, checked)
    }
    if (name === "rufus_stage_post") {
      const subreddit = normalizeSubreddit(args.subreddit)
      if ((args.kind !== "self" && args.kind !== "link") ||
          typeof args.title !== "string" || [...args.title].length > 300 ||
          typeof args.body !== "string" || [...args.body].length > 40000 ||
          (args.prompt !== undefined && (typeof args.prompt !== "string" || [...args.prompt].length > 300))) {
        throw new RelayError("invalid_request")
      }
      return local.stagePost({
        connectionId: args.connection_id,
        subreddit,
        kind: args.kind,
        title: args.title,
        body: args.body,
        ...(typeof args.prompt === "string" ? { prompt: args.prompt } : {}),
      }, checked)
    }
    if (name === "rufus_track_post") {
      const subreddit = normalizeSubreddit(args.subreddit)
      if (!text(args.post_fullname) || !postId.test(args.post_fullname)) throw new RelayError("invalid_request")
      return local.trackPost({
        connectionId: args.connection_id,
        subreddit,
        postFullname: args.post_fullname,
      }, checked)
    }
    throw new Refusal("missing_scope")
  }

  function remove(id: string) {
    pending.get(id)?.expiry.cancel()
    pending.delete(id)
  }

  function disconnect() {
    epoch++
    for (const id of pending.keys()) remove(id)
    const had = !!binding
    binding = ""
    if (had && !disposed && current()) task.defer(() => { if (!disposed && !binding && current()) detached() })
  }

  const listener = camp.Changed.Connect(disconnect)
  const contribution = contracts.Provide("smore-reddit.rufus", {
    workspaceId,
    profile: campProfile,
    disconnect,
    connected() {
      if (!disposed && binding && current()) connected?.()
    },
    request(id: string) {
      if (disposed || !current() || !text(id) || pending.has(id)) return false
      const generation = camp.Generation()
      const deadline = Date.now() + 120000
      pending.set(id, { generation, expiry: task.delay(120, () => remove(id)) })
      task.defer(async () => {
        const item = pending.get(id)
        const live = () => !disposed && current() && generation === camp.Generation() && !!item && pending.get(id) === item
        if (!item || !live()) return
        try {
          const request = camp.Get()?.take(id)
          if (!request) throw new Refusal("signed_out")
          const value = await handle(request, live, deadline)
          if (live()) item.answer = JSON.stringify({ ok: true, value })
        } catch (e) {
          const code = e instanceof Refusal || e instanceof RelayError ? e.code : "invalid_request"
          if (live()) item.answer = JSON.stringify({ ok: false, error: code })
        }
      })
      return true
    },
    take(id: string) {
      const item = pending.get(id)
      if (!item?.answer || disposed || !current() || camp.Generation() !== item.generation) return null
      remove(id)
      return item.answer
    },
  })

  return {
    dispose() {
      disposed = true
      listener.Disconnect()
      disconnect()
      contribution.Withdraw()
    },
  }
}

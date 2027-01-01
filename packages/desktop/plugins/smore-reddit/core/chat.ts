import { Refusal } from "./contract"

interface Call {
  directory: string
  sessionId: string
  workspaceId: string
  method: "tools/list" | "tools/call"
  params: { name?: string; arguments?: Record<string, unknown> }
}
interface Channel {
  take(id: string): Call | null
  session(): string | null
}
export interface Target {
  current(): boolean
  stagePost(args: { subreddit: string; topic: string; points: string[]; authorSpecifics: string[]; key: string }): Promise<string>
  stageReply(args: { postFullname: string; commentFullname: string; subreddit: string; body: string; key: string }): Promise<string>
  checkDraft(itemId: string): Promise<string>
}

export const readTools: readonly string[] = [
  "smore_get_watching", "smore_search_subreddits", "smore_set_watching", "smore_get_signals", "smore_get_pain_points",
  "smore_get_solution_requests", "smore_get_top_posts", "smore_list_reddit_connections", "smore_get_reddit_posting_context",
  "smore_get_reddit_outreach", "smore_get_reddit_posts_state", "smore_get_reddit_post_metrics", "smore_get_reddit_post_insights",
  "smore_get_reddit_post_comments", "smore_get_draft",
]
export const stageTools = new Set<string>(["rufus_stage_post", "rufus_stage_reply", "rufus_check_draft"])
export const chatTools = new Set<string>([...readTools, ...stageTools])
export const virtualTools = [
  {
    name: "rufus_stage_post",
    description: "Stage a text post draft in /smore-reddit for review. Nothing is published. Ember writes the options from the topic, facts and your experience.",
    inputSchema: {
      type: "object",
      properties: {
        subreddit: { type: "string", pattern: "^[A-Za-z0-9_]{2,21}$", description: "Community name without the r/ prefix." },
        topic: { type: "string", minLength: 10, maxLength: 300, description: "What the post is about, in one line." },
        points: { type: "array", minItems: 2, maxItems: 8, items: { type: "string", minLength: 3, maxLength: 300 }, description: "Two to eight factual points." },
        author_specifics: { type: "array", minItems: 1, maxItems: 8, items: { type: "string", minLength: 3, maxLength: 200 }, description: "One to eight details from your own experience." },
        idempotency_key: { type: "string", pattern: "^[A-Za-z0-9._:-]{8,128}$" },
      },
      required: ["subreddit", "topic", "points", "author_specifics", "idempotency_key"],
    },
  },
  {
    name: "rufus_stage_reply",
    description: "Stage a reply to a comment on a tracked post in /smore-reddit for review. Nothing is sent.",
    inputSchema: {
      type: "object",
      properties: {
        subreddit: { type: "string", pattern: "^[A-Za-z0-9_]{2,21}$" },
        post_fullname: { type: "string", pattern: "^t3_[a-z0-9]{1,16}$" },
        comment_fullname: { type: "string", pattern: "^t1_[a-z0-9]{1,32}$" },
        body: { type: "string", minLength: 1, maxLength: 10000 },
        idempotency_key: { type: "string", pattern: "^[A-Za-z0-9._:-]{8,128}$" },
      },
      required: ["subreddit", "post_fullname", "comment_fullname", "body", "idempotency_key"],
    },
  },
  {
    name: "rufus_check_draft",
    description: "Check the Ember draft staged in /smore-reddit for an item. Use the item_id returned by rufus_stage_post or rufus_stage_reply.",
    inputSchema: { type: "object", properties: { item_id: { type: "string", minLength: 1, maxLength: 64 } }, required: ["item_id"] },
  },
]
const subreddit = { type: "string", pattern: "^[A-Za-z0-9_]{2,21}$" }
const restricted = new Map<string, Record<string, unknown>>([
  ["smore_get_draft", { type: "object", properties: { draft_id: { type: "string", minLength: 1 } }, required: ["draft_id"] }],
  ["smore_set_watching", {
    type: "object", minProperties: 1,
    properties: { add: { type: "array", minItems: 1, maxItems: 20, items: subreddit }, remove: { type: "array", minItems: 1, maxItems: 20, items: subreddit } },
    required: [],
  }],
])

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value)
const text = (value: unknown): value is string => typeof value === "string" && !!value.trim()

type Rule = Record<string, unknown>
function fits(rule: Rule, value: unknown): boolean {
  if (rule.type === "string") {
    if (typeof value !== "string") return false
    if (rule.pattern && !new RegExp(String(rule.pattern)).test(value)) return false
    if (rule.enum && !(rule.enum as unknown[]).includes(value)) return false
    if (rule.minLength !== undefined && value.trim().length < Number(rule.minLength)) return false
    if (rule.maxLength !== undefined && value.length > Number(rule.maxLength)) return false
    return true
  }
  if (rule.type === "array") {
    if (!Array.isArray(value)) return false
    if (rule.minItems !== undefined && value.length < Number(rule.minItems)) return false
    if (rule.maxItems !== undefined && value.length > Number(rule.maxItems)) return false
    const item = rule.items as Rule | undefined
    return !item || value.every(entry => fits(item, entry))
  }
  return rule.enum === undefined || (rule.enum as unknown[]).includes(value)
}

export function chatArgs(name: string, args: unknown): Record<string, unknown> {
  if (!record(args)) throw new Refusal("invalid_response")
  const schema = virtualTools.find(tool => tool.name === name)?.inputSchema ?? restricted.get(name)
  if (!schema) return args
  const { properties, required = [], minProperties = 0 } = schema as { properties: Record<string, Rule>; required?: string[]; minProperties?: number }
  if (!required.every(key => Object.hasOwn(args, key)) || !Object.keys(args).every(key => Object.hasOwn(properties, key)) ||
      Object.keys(args).length < minProperties) {
    throw new Refusal("invalid_response")
  }
  for (const [key, rule] of Object.entries(properties)) {
    if (args[key] !== undefined && !fits(rule, args[key])) throw new Refusal("invalid_response")
  }
  return args
}

const safe = (value: unknown): boolean => {
  if (typeof value === "string") return !/\bbearer\s+\S|(?:access_token|refresh_token|client_secret)\s*["']?\s*[:=]/i.test(value)
  if (!value || typeof value !== "object") return true
  return Object.keys(value).every(key => !/^(?:__proto__|constructor|prototype|authorization|cookie|headers|access[_-]?token|refresh[_-]?token|client[_-]?secret|code[_-]?verifier|password)$/i.test(key) && safe((value as Record<string, unknown>)[key]))
}

type Listed = { name: string; description?: unknown; inputSchema: unknown }
function listed(tool: unknown): tool is Listed {
  return record(tool) && text(tool.name) && chatTools.has(tool.name) && safe(tool) && record(tool.inputSchema)
}
function list(value: unknown) {
  if (!Array.isArray(value)) throw new Refusal("invalid_response")
  return value.filter(listed).map(tool => ({
    name: tool.name, description: typeof tool.description === "string" ? tool.description : tool.name.replaceAll("_", " "),
    inputSchema: restricted.get(tool.name) ?? tool.inputSchema,
  }))
}

export function Relay(ctx: WindowContext, workspaceId: string, client: { tools(): Promise<readonly unknown[]>; call<T>(name: string, args: Record<string, unknown>, key?: string): Promise<T> },
    current: () => boolean, profile: string | undefined,
    target: (directory: string, sessionId: string, valid: () => boolean, discovery: boolean) => Promise<Target | undefined>,
    detached: () => void, attached: () => void) {
  const contracts = ctx.GetService("Contracts")
  const camp = contracts.Use<Channel>("camp.rufus.mcp")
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
      const active = ctx.GetService("Sessions").Get(sessionId, "local")
      return !active || (!active.parentId && active.serverId === "local" &&
        (!active.directory || active.directory === directory) && (!active.agent || active.agent === expectedAgent))
    }
    if (!member()) throw refuse("member")
    const key = JSON.stringify([directory, sessionId])
    const fresh = key !== binding
    if (fresh) {
      if (method !== "tools/list") throw refuse("fresh-call")
      binding = key
      attached()
    }
    const name = method === "tools/call" ? params?.name : undefined
    const local = await target(directory, sessionId, member, method === "tools/list")
    const check = () => {
      if (!live() || !member() || (local && !local.current()) || binding !== key) {
        throw refuse(!live() ? "live" : !member() ? "member-late" : binding !== key ? "binding" : "target")
      }
      if (Date.now() >= deadline) throw new Refusal("offline")
    }
    check()
    if (method === "tools/list") {
      const tools = await client.tools().catch(error => {
        if (error instanceof Refusal && error.code === "signed_out") throw refuse("tools")
        throw error
      })
      check()
      return [...list(tools), ...virtualTools]
    }
    const api = {
      async tools() { check(); const value = await client.tools(); check(); return value },
      async call<T>(tool: string, data: Record<string, unknown>, stable?: string) {
        check()
        const value = await client.call<T>(tool, data, stable)
        check()
        return value
      },
    }
    const args = params?.arguments ?? {}
    if (method !== "tools/call" || !text(name) || !record(args) || !safe(args)) throw new Refusal("invalid_response")
    const input = chatArgs(name, args)
    if (stageTools.has(name)) {
      if (!local) throw new Refusal("connection_required")
      check()
      let value: unknown
      if (name === "rufus_stage_post") {
        value = { staged: true as const, item_id: await local.stagePost({
          subreddit: String(input.subreddit), topic: String(input.topic), points: input.points as string[],
          authorSpecifics: input.author_specifics as string[], key: String(input.idempotency_key),
        }) }
      } else if (name === "rufus_stage_reply") {
        value = { staged: true as const, item_id: await local.stageReply({
          postFullname: String(input.post_fullname), commentFullname: String(input.comment_fullname), subreddit: String(input.subreddit),
          body: String(input.body), key: String(input.idempotency_key),
        }) }
      } else {
        const state = await local.checkDraft(String(input.item_id))
        if (!state) throw new Refusal("invalid_response")
        value = { item_id: String(input.item_id), state }
      }
      check()
      return value
    }
    if (!chatTools.has(name) || stageTools.has(name)) throw new Refusal("missing_scope")
    return api.call(name, input)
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
    profile,
    disconnect,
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
          if (live()) item.answer = JSON.stringify({ ok: false, error: e instanceof Refusal ? e.code : "invalid_request" })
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
  return { dispose() {
    disposed = true
    listener.Disconnect()
    disconnect()
    contribution.Withdraw()
  } }
}

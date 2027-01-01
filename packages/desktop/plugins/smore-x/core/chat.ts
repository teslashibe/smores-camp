import { due } from "../lists"
import { displayStatus, issue, locked, postID, replyLength, status, visibleItems } from "../queue"
import type { OutreachItem } from "../types"

type Input = Record<string, unknown>
interface Call {
  directory: string
  sessionId: string
  workspaceId: string
  method: "tools/list" | "tools/call"
  params: { name?: string; arguments?: Input }
}
interface Channel {
  take(id: string): Call | null
  session(): string | null
}
export interface Staged {
  id: string
  mode: "reply" | "dm"
  reply: string
  notes?: string
}
export interface Target {
  current(): boolean
  list(filter: string): { id: string; handle: string; name: string; post_url: string; status: string; mode: string; list: string }[]
  stage(value: Staged): Promise<{ id: string; mode: "reply" | "dm"; status: string }>
  refresh(): Promise<{ lists: { name: string; added: number }[]; added: number }>
  check(): Promise<{ checked: number; delivered: number; pending: number; failed: number }>
}

export class Refusal extends Error {
  code: string
  constructor(code: string) {
    super(code)
    this.code = code
  }
}

const text = { type: "string", minLength: 1 }
const object = (properties: Record<string, unknown>, required: string[] = Object.keys(properties)) =>
  ({ type: "object", properties, required, additionalProperties: false })
const tools = [
  {
    name: "tweety_list_posts", description: "List saved X posts from the outbox with their review status. Read-only.",
    inputSchema: object({ status: { type: "string", enum: ["pending", "sent", "skipped", "all"] } }, []),
  },
  {
    name: "tweety_stage_reply", description: "Stage a public reply or a follow-up DM draft on a saved post for review in /smore-x. This sends nothing.",
    inputSchema: object({
      id: { ...text, description: "The post ID or x.com status URL from tweety_list_posts." },
      reply: { type: "string", minLength: 1, maxLength: 4000 },
      mode: { type: "string", enum: ["reply", "dm"] },
      notes: { type: "string", maxLength: 2000 },
    }, ["id", "reply"]),
  },
  {
    name: "tweety_refresh_lists", description: "Refresh the lists marked Tick hourly once, keeping the saved post and credit limits. Nothing is sent.",
    inputSchema: object({}),
  },
  {
    name: "tweety_check_replies", description: "Check delivery of replies that are still unconfirmed. Read-only: nothing is sent or submitted again.",
    inputSchema: object({}),
  },
]
const names = new Set(tools.map(tool => tool.name))
const allowed = new Set(["pending", "sent", "skipped", "all"])
const string = (value: unknown, max: number) => typeof value === "string" && !!value.trim() && value.length <= max

function stageArgs(args: Input): Staged {
  if (Object.keys(args).some(key => !["id", "reply", "mode", "notes"].includes(key)) || !string(args.id, 512) ||
      !string(args.reply, 4000) || (args.mode !== undefined && args.mode !== "reply" && args.mode !== "dm") ||
      (args.notes !== undefined && !string(args.notes, 2000))) throw new Refusal("invalid_request")
  const mode = args.mode ?? "reply"
  if (mode === "reply" && replyLength(args.reply as string) > 280) throw new Refusal("invalid_request")
  return { id: args.id as string, mode: mode as "reply" | "dm", reply: args.reply as string, ...(args.notes !== undefined ? { notes: args.notes as string } : {}) }
}

export function Relay(ctx: WindowContext, workspaceId: string, current: () => boolean,
    target: (directory: string, sessionId: string, valid: () => boolean, discovery: boolean) => Promise<Target | undefined>,
    detached: () => void, campProfile?: string) {
  const contracts = ctx.GetService("Contracts")
  const camp = contracts.Use<Channel>("camp.ollie.mcp")
  const sessions = ctx.GetService("Sessions")
  const sites = new Set<string>();
  const refuse = (site: string) => {
    if (!sites.has(site)) console.warn("smore-x: Tweety chat relay signed out at " + site);
    sites.add(site);
    return new Refusal("signed_out")
  }
  const pending = new Map<string, { generation: number; answer?: string; expiry: TaskHandle }>()
  let binding = ""
  let epoch = 0
  let disposed = false

  async function handle(request: Call, live: () => boolean, deadline: number) {
    const { directory, sessionId, method, params } = request
    if (request.workspaceId !== workspaceId || !live() || !directory || !/^ses_camp_team_(?:[\w-]+_)?tweety$/.test(sessionId)) {
      throw refuse("request")
    }
    const generation = camp.Generation()
    const connection = epoch
    const member = () => {
      if (disposed || connection !== epoch || !current() || camp.Generation() !== generation || camp.Get()?.session() !== sessionId) return false
      const expectedAgent = "camp-team-" + sessionId.slice("ses_camp_team_".length).replace(/_tweety$/, "-tweety")
      const active = sessions.Get(sessionId, "local")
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
    if (method === "tools/list") return tools
    if (!local) throw new Refusal("connection_required")
    const name = params?.name
    const args = params?.arguments ?? {}
    if (method !== "tools/call" || typeof name !== "string" || !names.has(name) || !args || typeof args !== "object" || Array.isArray(args)) {
      throw new Refusal("invalid_request")
    }
    if (name === "tweety_refresh_lists") {
      if (Object.keys(args).length) throw new Refusal("invalid_request")
      const result = await local.refresh()
      check()
      return result
    }
    if (name === "tweety_check_replies") {
      if (Object.keys(args).length) throw new Refusal("invalid_request")
      const result = await local.check()
      check()
      return result
    }
    if (name === "tweety_list_posts") {
      if (Object.keys(args).some(k => k !== "status") || (args.status !== undefined && !allowed.has(args.status as string))) {
        throw new Refusal("invalid_request")
      }
      return { items: local.list((args.status as string) ?? "pending") }
    }
    const value = stageArgs(args)
    const result = await local.stage(value)
    check()
    return { staged: true, ...result }
  }

  function remove(id: string) {
    pending.get(id)?.expiry.cancel()
    pending.delete(id)
  }
  function disconnect() {
    epoch++
    for (const id of pending.keys()) remove(id)
    binding = ""
    if (!disposed && current()) task.defer(() => { if (!disposed && !binding && current()) detached() })
  }
  const listener = camp.Changed.Connect(disconnect)
  const contribution = contracts.Provide("smore-x.tweety", {
    workspaceId,
    profile: campProfile,
    disconnect,
    request(id: string) {
      if (disposed || !current() || !id || pending.has(id)) return false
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

export function pendingPosts(items: OutreachItem[], filter: string) {
  const visible = visibleItems(items, filter === "pending" ? "pending" : filter === "sent" ? "sent" : filter === "skipped" ? "skipped" : "all")
  return visible.slice(0, 50).map(item => ({
    id: item.id, handle: item.handle, name: item.name, post_url: item.postUrl,
    status: displayStatus(item), mode: item.mode, list: item.matchReason || item.topic,
  }))
}

export function stagedPost(items: OutreachItem[], value: Staged) {
  const key = postID(value.id) || value.id
  const item = items.find(i => i.id === key || postID(i.postUrl) === key)
  if (!item) throw new Refusal("not_found")
  if (value.mode === "reply" && issue({ ...item, replyText: value.reply }, "reply")) throw new Refusal("invalid_request")
  if (locked(status(item, value.mode))) throw new Refusal("activity_conflict")
  return item
}

export function hourlyLists<T extends { cadence: "off" | "hourly"; lastTickedAt?: string }>(lists: T[], now: number) {
  return lists.filter(list => due(list, now))
}

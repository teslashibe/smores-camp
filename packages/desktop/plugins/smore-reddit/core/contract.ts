import type { Blueprint, Contract as API, Failure, Tool } from "./types"
import type { Transport } from "./transport"

const words: Record<Failure, string> = {
  missing_scope: "Sign in again and allow the access this sidebar needs.",
  account_forbidden: "Choose an account you have permission to use.",
  credits_exhausted: "Check your workspace’s credit balance and spending limits.",
  charge_pending: "A lookup charge is unconfirmed. Scheduled checks are off. Verify the charge before checking again.",
  rate_limited: "Please wait before trying again.",
  signed_out: "Sign in to S’more to continue.",
  offline: "Can’t reach S’more. Check your connection.",
  invalid_response: "Couldn’t verify the response from S’more.",
  connection_required: "Open the Reddit panel in this session to review drafts before staging them from chat.",
}

export class Refusal extends Error {
  readonly code: Failure
  constructor(code: Failure) {
    super(words[code])
    this.code = code
  }
}

function record(data: unknown): data is Record<string, unknown> {
  return !!data && typeof data === "object" && !Array.isArray(data)
}

export function refusal(value: unknown): Refusal {
  if (value instanceof Refusal) return value
  const error = record(value) ? value : {}
  const data = record(error.data) ? error.data : {}
  const field = record(data.error) ? data.error : data
  const code = String(field.code || error.code || error.message || value).toLowerCase().split(":")[0]
  const status = Number(error.status ?? field.status ?? error.code)
  if (["missing_scope", "insufficient_scope", "tool_not_found", "-32601"].includes(code)) return new Refusal("missing_scope")
  if (status === 401 || ["signed_out", "unauthorized", "invalid_token"].includes(code)) return new Refusal("signed_out")
  if (code === "charge_pending") return new Refusal("charge_pending")
  if (status === 402 || ["credits_required", "credits_exhausted", "insufficient_credits"].includes(code)) return new Refusal("credits_exhausted")
  if (status === 403 || ["account_forbidden", "forbidden", "admin_required", "team_member_not_allowed"].includes(code)) {
    return new Refusal("account_forbidden")
  }
  if (status === 429 || ["rate_limited", "rate_limit_exceeded", "provider_rate_limited", "account_read_budget"].includes(code)) {
    return new Refusal("rate_limited")
  }
  if (status === 0 || status >= 500 || ["offline", "timeout", "unavailable", "credits_unavailable", "posting_context_timeout",
    "platform_unavailable", "lookup_unavailable"].includes(code)) return new Refusal("offline")
  return new Refusal("invalid_response")
}

function isTool(value: unknown): value is Tool {
  return record(value) && typeof value.name === "string" && /^[a-zA-Z0-9_.-]{1,128}$/.test(value.name) &&
    record(value.inputSchema) && value.inputSchema.type === "object" &&
    (value.inputSchema.required === undefined || (Array.isArray(value.inputSchema.required) &&
      value.inputSchema.required.every(field => typeof field === "string")))
}

function unpack(result: unknown) {
  if (!record(result)) throw new Refusal("invalid_response")
  const text = Array.isArray(result.content) && result.content[0]?.type === "text" ? result.content[0].text : undefined
  if (result.isError) {
    const details = result.structuredContent
    throw refusal(record(details) && details.code ? details : text)
  }
  if ("structuredContent" in result) return result.structuredContent
  if (typeof text !== "string") throw new Refusal("invalid_response")
  return JSON.parse(text)
}

export function Contract(blueprint: Blueprint, transport: ReturnType<typeof Transport>): API {
  let cache: { revision: number; tools: Promise<readonly Tool[]> } | undefined

  async function discover() {
    if (!transport.workspace) throw new Refusal("signed_out")
    if (blueprint.scopes.some(scope => !transport.scopes.includes(scope))) throw new Refusal("missing_scope")
    const names = new Map<string, Tool>()
    const pages = new Set<string>()
    let cursor = ""
    do {
      if (pages.has(cursor) || pages.size >= 64) throw new Refusal("invalid_response")
      pages.add(cursor)
      const result = await transport.rpc("tools/list", cursor ? { cursor } : {})
      if (!record(result) || !Array.isArray(result.tools)) throw new Refusal("invalid_response")
      for (const tool of result.tools) {
        if (!isTool(tool) || names.has(tool.name)) throw new Refusal("invalid_response")
        names.set(tool.name, tool)
      }
      if (result.nextCursor !== undefined && typeof result.nextCursor !== "string") throw new Refusal("invalid_response")
      cursor = typeof result.nextCursor === "string" ? result.nextCursor : ""
    } while (cursor)
    if (blueprint.requiredTools.some(name => !names.has(name))) throw new Refusal("missing_scope")
    return [...names.values()]
  }

  function tools() {
    const revision = transport.revision
    if (cache?.revision === revision) return cache.tools
    const list = discover().catch(error => {
      if (cache?.tools === list) cache = undefined
      throw refusal(error)
    })
    cache = { revision, tools: list }
    return list
  }

  async function call<T>(name: string, args: Record<string, unknown>, key?: string): Promise<T> {
    const revision = transport.revision
    const tool = (await tools()).find(item => item.name === name)
    if (revision !== transport.revision) throw new Refusal("signed_out")
    if (!tool) throw new Refusal("missing_scope")
    if (tool.inputSchema.required?.some(field => !Object.hasOwn(args, field) || args[field] === undefined)) {
      throw new Refusal("invalid_response")
    }
    try {
      const result = await transport.rpc("tools/call", { name, arguments: args }, key)
      return unpack(result) as T
    } catch (error) {
      const problem = refusal(error)
      if (problem.code === "missing_scope") cache = undefined
      throw problem
    }
  }
  return { tools, call }
}

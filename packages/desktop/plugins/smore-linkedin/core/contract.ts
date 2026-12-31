import type { BeforeSend, Blueprint, Contract as API, Dispatch, Failure, Tool } from "./types"
import type { Transport } from "./transport"

const words: Record<Failure, string> = {
  missing_scope: "This feature isn’t available. Check workspace access or sign in again with full permissions.",
  insufficient_scope: "S’more needs more permission for this action. Sign in again or ask your workspace admin for access.",
  account_forbidden: "Choose an account you have permission to use.",
  credits_exhausted: "Check your workspace’s credit balance and spending limits.",
  charge_pending: "A lookup charge is unconfirmed. Scheduled checks are off. Verify the charge before checking again.",
  rate_limited: "Please wait before trying again.",
  signed_out: "Sign in to S’more to continue.",
  offline: "Can’t reach S’more. Check your connection and any pending sends.",
  invalid_response: "Couldn’t verify S’more’s response. Check the latest status before approving again.",
  duplicate_reply: "This reply was already submitted. Refresh the conversation to check its status.",
  additional_message_unanswered: "A follow-up is still unanswered. Wait for the person to reply before sending another.",
  conversation_changed: "The conversation changed. Refresh it and review the latest message before replying.",
  approval_changed: "Couldn’t confirm the sender or learning settings. Check Settings and review again.",
  outside_window: "It’s outside this sender’s working hours. Check the next sending window in Settings.",
  weekly_invitation_limit: "This sender has reached the weekly invitation limit. Check when it resets in S’more.",
  monthly_invitation_limit: "This sender has reached the monthly invitation limit. Check next month’s sending schedule.",
  daily_invitation_number: "Today’s invitations are allocated. Check the next sending day in S’more.",
  daily_limit: "This sender has reached the daily request limit. Wait for the daily reset.",
  ended_approval: "The campaign’s approval ended. Ask a workspace admin to review the campaign and renew approval in S’more.",
  activity_conflict: "LinkedIn activity changed. Refresh and review the latest details before approving.",
  revision_conflict: "These settings changed. Refresh and review the current version before approving.",
  idempotency_conflict: "This approval belongs to a different request. Check the original submission in S’more.",
  recipient_contacted: "This workspace already contacted this person. Check their history before continuing.",
  sender_paused: "Sending is paused for this account. Review the paused batch in S’more.",
  paused: "Outreach is paused. Check your workspace’s status in S’more.",
  activity_disabled: "LinkedIn activity is unavailable. Check the sender’s monitoring settings in S’more.",
  outreach_disabled: "Outreach is unavailable. Ask your workspace admin to check LinkedIn access.",
  automation_not_ready: "The sequence isn’t ready. Check its templates, delays and sender in S’more before approving.",
  send_unknown: "Delivery is uncertain. Check the original submission in S’more before sending anything else.",
  invalid_request: "S’more couldn’t accept these details. Refresh and check your selections.",
  invalid_row: "Check the selected profiles, invitation notes and messages before enrolling.",
  connection_required: "Choose a connected LinkedIn sender or reconnect the account in S’more.",
  not_found: "This item is unavailable. Check your workspace and refresh.",
  paid_required: "Ask your workspace admin to check the plan for automated outreach.",
  result_too_large: "The response was too large. Request smaller pages from S’more.",
  campaign_stopped: "This campaign has stopped. Review its status in S’more.",
  provider_cooldown: "LinkedIn checks are paused. Wait for the next scheduled check.",
  manual_daily_limit: "Today’s refresh allowance is used up. Wait for the next scheduled check.",
  tracking_disabled: "Turn on LinkedIn monitoring in S’more to refresh this inbox.",
  reauthorization_required: "Reconnect this LinkedIn account in S’more.",
}

const aliases: Record<string, Failure> = {
  tool_not_found: "missing_scope", "-32601": "missing_scope", invalid_scope: "insufficient_scope",
  unauthorized: "signed_out", invalid_token: "signed_out",
  credits_required: "credits_exhausted", insufficient_credits: "credits_exhausted",
  forbidden: "account_forbidden", admin_required: "account_forbidden", owner_required: "account_forbidden",
  team_member_not_allowed: "account_forbidden", linkedin_own_account_only: "account_forbidden",
  rate_limit_exceeded: "rate_limited", provider_rate_limited: "rate_limited", account_read_budget: "rate_limited",
  account_limit: "rate_limited", timeout: "offline", unavailable: "offline", credits_unavailable: "offline",
  posting_context_timeout: "offline", platform_unavailable: "offline", lookup_unavailable: "offline",
  approval_ended: "ended_approval", waiting_on_ended_approval: "ended_approval", ended_approval_changed: "ended_approval",
  connection_not_found: "connection_required", needs_sign_in: "connection_required",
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

function named(value: unknown): Failure | undefined {
  if (value === -32601) return "missing_scope"
  if (typeof value !== "string") return
  const code = value.trim().toLowerCase()
  if (code === "approval_changed") return
  if (Object.hasOwn(words, code)) return code as Failure
  if (Object.hasOwn(aliases, code)) return aliases[code]
}

function statusCode(value: unknown): Failure | undefined {
  const status = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value
  if (status === 401) return "signed_out"
  if (status === 402) return "credits_exhausted"
  if (status === 403) return "account_forbidden"
  if (status === 404) return "not_found"
  if (status === 429) return "rate_limited"
  if (status === 0 || (typeof status === "number" && status >= 500)) return "offline"
}

function toolText(result: Record<string, unknown>) {
  if (!Array.isArray(result.content)) return
  const part = result.content.find(item => item?.type === "text" && typeof item.text === "string")
  return part?.text as string | undefined
}

function serviceCode(value: unknown, seen: Set<object>): Failure | undefined {
  if (typeof value === "string") {
    const text = value.trim()
    if (text.startsWith("{")) {
      try { return serviceCode(JSON.parse(text), seen) } catch { return }
    }
    const code = named(text.split(":", 1)[0])
    if (code && code !== "activity_conflict" && code !== "automation_not_ready") return code
    return named(/\breasons?:\s*([a-z_]+)\b/i.exec(text)?.[1]) ?? code
  }
  if (!record(value) || seen.has(value)) return
  seen.add(value)
  const code = named(value.code)
  if (code && code !== "activity_conflict" && code !== "automation_not_ready") return code
  if (Array.isArray(value.reasons)) {
    for (const reason of value.reasons) {
      const specific = named(reason)
      if (specific) return specific
    }
  }
  return named(value.reason) ?? serviceCode(value.structuredContent, seen) ?? serviceCode(value.data, seen) ??
    serviceCode(value.error, seen) ?? serviceCode(value.details, seen) ?? serviceCode(value.message, seen) ??
    serviceCode(toolText(value), seen) ?? code ?? statusCode(value.status ?? value.code)
}

export function refusal(value: unknown): Refusal {
  if (value instanceof Refusal) return value
  try { return new Refusal(serviceCode(value, new Set()) ?? "invalid_response") }
  catch { return new Refusal("invalid_response") }
}

function isTool(value: unknown): value is Tool {
  return record(value) && typeof value.name === "string" && /^[a-zA-Z0-9_.-]{1,128}$/.test(value.name) &&
    record(value.inputSchema) && value.inputSchema.type === "object" &&
    (value.inputSchema.required === undefined || (Array.isArray(value.inputSchema.required) &&
      value.inputSchema.required.every(field => typeof field === "string")))
}

function unpack(result: unknown) {
  if (!record(result)) throw new Refusal("invalid_response")
  if (result.isError) throw refusal(result)
  if ("structuredContent" in result) return result.structuredContent
  const text = toolText(result)
  if (typeof text !== "string") throw new Refusal("invalid_response")
  try { return JSON.parse(text) } catch { throw refusal(text) }
}

export function linkedInWorkspace(result: unknown, base: string) {
  const listing = unpack(result)
  if (!record(listing) || !Array.isArray(listing.connections) || typeof listing.connect_url !== "string") return ""
  const prefix = base + "/app/settings?"
  if (!listing.connect_url.startsWith(prefix)) return ""
  const parts = listing.connect_url.slice(prefix.length).split("&")
  if (parts.length !== 2 || !parts.includes("platform=linkedin")) return ""
  return parts.find(part => part.startsWith("workspace_id="))?.slice("workspace_id=".length) ?? ""
}

function snapshot(args: Record<string, unknown>) {
  let input: unknown
  try { input = JSON.parse(JSON.stringify(args)) } catch { throw new Refusal("invalid_request") }
  if (!record(input)) throw new Refusal("invalid_request")
  return input
}

export function Contract(blueprint: Blueprint, transport: ReturnType<typeof Transport>): API {
  const receipts = new Set(["smore_submit_linkedin_message", "smore_get_linkedin_reply",
    "smore_append_linkedin_campaign", "smore_create_linkedin_campaign", "smore_apply_linkedin_automation"])
  const required = blueprint.scopes.filter(scope => !blueprint.optionalScopes?.includes(scope))
  const toolScopes = new Map<string, string[]>(Object.entries(blueprint.toolScopes ?? {}))
  let cache: { session: string; tools: Promise<readonly Tool[]> } | undefined

  function session() {
    if (!transport.workspace) throw new Refusal("signed_out")
    const scopes = transport.scopes
    if (!scopes.length || required.some(scope => !scopes.includes(scope)) ||
        scopes.some(scope => !blueprint.scopes.includes(scope))) throw new Refusal("missing_scope")
    return JSON.stringify([transport.revision, transport.workspace, [...scopes].sort()])
  }

  async function discover(start: string) {
    const names = new Map<string, Tool>()
    const pages = new Set<string>()
    let cursor = ""
    do {
      if (pages.has(cursor)) throw new Refusal("invalid_response")
      pages.add(cursor)
      const result = await transport.rpc("tools/list", cursor ? { cursor } : {})
      if (start !== session()) throw new Refusal("signed_out")
      if (!record(result) || !Array.isArray(result.tools)) throw new Refusal("invalid_response")
      for (const tool of result.tools) {
        if (!isTool(tool) || names.has(tool.name)) throw new Refusal("invalid_response")
        names.set(tool.name, Object.freeze({ ...tool }))
      }
      if (result.nextCursor !== undefined && typeof result.nextCursor !== "string") throw new Refusal("invalid_response")
      cursor = typeof result.nextCursor === "string" ? result.nextCursor : ""
    } while (cursor)
    const scopes = transport.scopes
    for (const [name, permissions] of toolScopes) {
      if (permissions.some(scope => !scopes.includes(scope))) names.delete(name)
    }
    for (const name of names.keys()) if (blueprint.permits?.(name, scopes) === false) names.delete(name)
    if (blueprint.requiredTools.some(name => !names.has(name))) throw new Refusal("missing_scope")
    return Object.freeze([...names.values()])
  }

  async function tools(refresh = false) {
    const start = session()
    if (!refresh && cache?.session === start) return cache.tools
    const list = discover(start).catch(error => {
      if (cache?.tools === list) cache = undefined
      throw refusal(error)
    })
    cache = { session: start, tools: list }
    return list
  }

  async function call<T>(name: string, args: Record<string, unknown>, key?: string, beforeSend?: BeforeSend, dispatch?: Dispatch): Promise<T> {
    if (dispatch?.receipt && !receipts.has(name)) throw new Refusal("invalid_request")
    const start = session()
    const input = snapshot(args)
    const tool = (await tools()).find(item => item.name === name)
    if (start !== session()) throw new Refusal("signed_out")
    if (!tool) throw new Refusal("missing_scope")
    if (tool.inputSchema.required?.some(field => !Object.hasOwn(input, field))) {
      throw new Refusal("invalid_response")
    }
    try {
      const result = await transport.rpc("tools/call", { name, arguments: input }, key, beforeSend, dispatch)
      if (!dispatch?.receipt && start !== session()) throw new Refusal("signed_out")
      return unpack(result) as T
    } catch (error) {
      const problem = refusal(error)
      if (cache?.session === start && (problem.code === "missing_scope" || problem.code === "insufficient_scope")) cache = undefined
      throw problem
    }
  }
  return { tools, call }
}

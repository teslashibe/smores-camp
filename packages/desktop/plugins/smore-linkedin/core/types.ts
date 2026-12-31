export interface Teammate {
  id: string
  pluginId: string
  name: string
  role: string
  faceSvg: string
  line: string
  says: string
  panelId: string
  slash: string
  requiresSmoreAuth: boolean
  jobs: { id: string; title: string; line: string; choices: string[]; prompt: string }[]
}

export interface WorkspaceDiscovery {
  tool: string
  scope: string
  arguments?: Record<string, string>
}

export interface Blueprint {
  id: string
  name: string
  role: string
  slash: string
  shortcut: string
  scopes: string[]
  optionalScopes?: string[]
  requiredTools: string[]
  workspaceDiscovery?: WorkspaceDiscovery
  toolScopes?: Record<string, string[]>
  permits?(name: string, scopes: readonly string[]): boolean
  listHelp?: string
  notices?: Record<string, string>
  settings?: { key: string; label: string; initial: string }[]
  teammate?: Teammate
  developmentOrigin?: string
}

export interface Settings {
  learningEnabled: boolean
  learningThreshold: number
  tickCadence: number
  microphone: string
  channel: Record<string, string>
}

export interface Source {
  id: string
  title: string
  context: string
  timestamp: number
  fields: Record<string, string>
}

export interface Receipt {
  state: "checking" | "queued" | "submitted" | "sent" | "blocked"
  receiptId?: string
  runId?: string
  detail?: string
}

export interface Item extends Source {
  state: "pending" | "skipped" | Receipt["state"]
  body: string
  edited?: boolean
  suggestion?: { id: string; platform: string; type: string; after: number }
  withdrawal?: string
  approval?: { key: string; preview: string; body: string; options?: Record<string, string> }
  receiptId?: string
  detail?: string
}

export interface Sample {
  key: string
  body: string
}

export interface Lists {
  settings: Settings
  sources: string[]
}

export interface Tool {
  name: string
  inputSchema: { type: string; properties?: Record<string, unknown>; required?: string[] }
}

export type BeforeSend = (retry: boolean) => Promise<void>
export type Dispatch = { start(): void; unauthorized?(): void; receipt?: true }

export interface Contract {
  tools(refresh?: boolean): Promise<readonly Tool[]>
  call<T>(name: string, args: Record<string, unknown>, key?: string, beforeSend?: BeforeSend, dispatch?: Dispatch): Promise<T>
}

export interface Adapter {
  setup?(api: Contract, sources: string[], confirm: (notice: string) => Promise<boolean>): Promise<boolean>
  idempotencyKey?(item: Item): string | undefined
  discover(api: Contract, lists: Lists): Promise<Source[]>
  validate(api: Contract, item: Item, settings: Settings): Promise<string | { notice: string; options?: Record<string, string> } | undefined>
  preview(item: Item): string
  dispatch(api: Contract, item: Item, key: string): Promise<Receipt>
  receipt(api: Contract, item: Item): Promise<Receipt>
  draft(api: Contract, item: Item, examples: readonly string[]): Promise<string | Writing>
  withdraw?(api: Contract, item: Item, key: string): Promise<string>
}

export interface Writing {
  draft_id: string
  platform: string
  type: string
  state: string
  poll_after_s: number | null
  ai_policy?: { status: string }
  options?: {
    body: string
    facts: { local_check: string }
    claims?: { status: string }
    checks?: { clean: boolean }
    guard?: { ran: boolean; passed: boolean; failed: string[] }
  }[]
}

export interface RpcRequest {
  jsonrpc: "2.0"
  id: number
  method: "tools/list" | "tools/call"
  params: Record<string, unknown>
}

export interface Result {
  status: number
  withheld?: unknown
  json?: unknown
  text?: string
  headers?: Record<string, string>
}

export interface Session {
  readonly revision: number
  readonly scopes: readonly string[]
  readonly workspace: string
  post(request: RpcRequest, key?: string, current?: () => boolean, beforeSend?: BeforeSend, dispatch?: Dispatch): Promise<Result>
}

export type Failure = "missing_scope" | "insufficient_scope" | "account_forbidden" | "credits_exhausted" | "charge_pending" |
  "rate_limited" | "signed_out" | "offline" | "invalid_response" | "duplicate_reply" | "additional_message_unanswered" |
  "approval_changed" | "conversation_changed" | "outside_window" | "weekly_invitation_limit" | "monthly_invitation_limit" |
  "daily_invitation_number" | "daily_limit" | "ended_approval" | "activity_conflict" | "revision_conflict" |
  "idempotency_conflict" | "recipient_contacted" | "sender_paused" | "paused" | "activity_disabled" |
  "outreach_disabled" | "automation_not_ready" | "send_unknown" | "invalid_request" | "invalid_row" |
  "connection_required" | "not_found" | "paid_required" | "result_too_large" | "campaign_stopped" |
  "provider_cooldown" | "manual_daily_limit" | "tracking_disabled" | "reauthorization_required"
export type Phase = "signed_out" | "waiting" | "workspace" | "ready" | "expired" | "error"
export type Filter = "New" | "Replied" | "Skipped" | "All"
export type Page = "queue" | "compose" | "settings"

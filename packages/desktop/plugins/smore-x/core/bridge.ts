import { parseQueue, postLink } from "../queue"
import type { XList } from "../lists"
import type { Settings } from "../settings"
import type { ConnectedSender, OutreachQueue } from "../types"

type Input = Record<string, unknown>

export interface RelayCall {
  directory: string
  sessionId: string
  workspaceId: string
  method: "tools/list" | "tools/call"
  params: { name?: string; arguments?: Input }
}

interface ChannelBridgeImpl {
  take: (idOrChannel: string, maybeId?: string) => RelayCall | null
  session: (channel?: string) => string | null
}

export interface ChannelBridge {
  take?: (idOrChannel: string, maybeId?: string) => RelayCall | null
  session?: (channel?: string) => string | null
  relay?: {
    take?: (idOrChannel: string, maybeId?: string) => RelayCall | null
    session?: (channel?: string) => string | null
  }
}

export interface FolderIO {
  read(path: string): Promise<string>
  write(path: string, before: string, value: unknown, active: () => boolean): Promise<string>
}

export interface XRelayTarget {
  settings(): Settings
  sender(): ConnectedSender | undefined
  account(): string
  canSearch(): boolean
  search(query: string, count: number, cursor: string | undefined, valid: () => boolean | Promise<boolean>): Promise<unknown>
  beginTick(directory: string, list: XList): { current: () => boolean; finish: () => void }
  folder(directory: string, active: () => boolean): FolderIO
  notify(directory: string): Promise<void> | void
}

type FailureCode = "signed_out" | "invalid_request" | "invalid_row" | "connection_required" | "activity_conflict" | "offline" | "missing_scope"

export class RelayError extends Error {
  readonly code: FailureCode
  constructor(code: FailureCode) {
    super(code)
    this.code = code
  }
}

export const controls = /[\u0000\u202a-\u202e\u2066-\u2069]/
export const lineControls = /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/

export function isRecord(value: unknown): value is Input {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

export function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0
}

export function validDirectory(path: unknown): path is string {
  if (typeof path !== "string" || /[\u0000-\u001f]/.test(path)) return false
  const normalized = /^[A-Za-z]:[\\/]/.test(path) ? path.slice(2).replaceAll("\\", "/") : path
  return normalized.startsWith("/") && normalized.slice(1).split("/").every(part => part && part !== "." && part !== ".." && !/[\\:]/.test(part))
}

function schemaObject(properties: Record<string, unknown>, required: string[] = []) {
  return { type: "object", properties, required, additionalProperties: false }
}

export const tweetyTools = [
  {
    name: "tweety_list_outbox",
    description: "Read saved X lists, staged Outbox drafts and the active X sender without changing or sending anything.",
    inputSchema: schemaObject({
      filter: { type: "string", enum: ["all", "pending", "sent", "skipped"] },
    }),
  },
  {
    name: "tweety_stage_reply",
    description: "Stage an X reply draft in the Outbox panel for review. Sends nothing.",
    inputSchema: schemaObject({
      post_url: { type: "string", minLength: 1 },
      handle: { type: "string" },
      name: { type: "string" },
      post_text: { type: "string" },
      post_date: { type: "string" },
      reply_text: { type: "string", maxLength: 280 },
      dm_text: { type: "string", maxLength: 4000 },
      notes: { type: "string", maxLength: 2000 },
      match_reason: { type: "string", maxLength: 240 },
    }, ["post_url", "reply_text"]),
  },
  {
    name: "tweety_stage_dm",
    description: "Stage a follow-up direct message draft in the Outbox panel for review. Sends nothing.",
    inputSchema: schemaObject({
      post_url: { type: "string", minLength: 1 },
      handle: { type: "string" },
      name: { type: "string" },
      post_text: { type: "string" },
      post_date: { type: "string" },
      dm_text: { type: "string", minLength: 1, maxLength: 4000 },
      notes: { type: "string", maxLength: 2000 },
    }, ["post_url", "dm_text"]),
  },
  {
    name: "tweety_refresh_lists",
    description: "Refresh due hourly X search lists within the saved query and post limits and stage new posts in Outbox. Sends nothing.",
    inputSchema: schemaObject({
      list_id: { type: "string" },
      posts: {
        type: "array",
        items: schemaObject({
          post_url: { type: "string", minLength: 1 },
          handle: { type: "string" },
          name: { type: "string" },
          post_text: { type: "string", minLength: 1 },
          post_date: { type: "string" },
          query: { type: "string" },
        }, ["post_url", "post_text"]),
      },
    }),
  },
] as const

const directoryScript = String.raw`
import fcntl, json, os, secrets, stat, sys

os.umask(0o077)
spec = json.load(sys.stdin)
root = spec["directory"]
if not os.path.isabs(root) or os.path.realpath(root) != root:
    sys.exit(1)
rel = spec["path"]
if rel not in (".opencode/outreach-queue.json", ".opencode/outreach-lists.json", ".opencode/outreach-context.json"):
    sys.exit(1)
name = rel.split("/", 1)[1]
flags = os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY
parent = os.open(root, flags)
try:
    os.mkdir(".opencode", mode=0o700, dir_fd=parent)
except FileExistsError:
    pass
folder = os.open(".opencode", flags, dir_fd=parent)
fcntl.flock(folder, fcntl.LOCK_EX)
if not os.path.samestat(os.stat(".opencode", dir_fd=parent, follow_symlinks=False), os.fstat(folder)):
    sys.exit(1)

def read_current():
    try:
        fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=folder)
    except FileNotFoundError:
        return ""
    with os.fdopen(fd, "rb") as f:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            sys.exit(1)
        return f.read().decode("utf-8")

disk = read_current()
if spec["op"] == "read":
    print(json.dumps({"text": disk}))
    sys.exit(0)
if disk != spec["before"]:
    print(json.dumps({"conflict": True}))
    sys.exit(0)
temp = "." + name + ".pending-" + secrets.token_hex(16)
with os.fdopen(os.open(temp, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600, dir_fd=folder), "wb") as out:
    try:
        out.write(spec["content"].encode("utf-8"))
        out.flush()
        os.fsync(out.fileno())
    except OSError:
        os.unlink(temp, dir_fd=folder)
        raise
os.replace(temp, name, src_dir_fd=folder, dst_dir_fd=folder)
os.fsync(folder)
print(json.dumps({"text": spec["content"]}))
`

export function processFolderIO(process: ProcessService, directory: string): FolderIO {
  async function run(spec: object) {
    const out = await process.RunAsync({
      program: "openwork-python",
      args: ["-I", "-S", "-B", "-c", directoryScript],
      stdin: JSON.stringify({ directory, ...spec }),
      timeout: 20,
    })
    if (!out.ok || !out.stdout) throw new RelayError("activity_conflict")
    return JSON.parse(out.stdout) as { text?: string; conflict?: boolean }
  }
  return {
    async read(path: string) {
      const res = await run({ op: "read", path })
      return typeof res.text === "string" ? res.text : ""
    },
    async write(path: string, before: string, value: unknown, active: () => boolean) {
      if (!active()) throw new RelayError("signed_out")
      const content = JSON.stringify(value, null, 2) + "\n"
      if (before === content) return content
      const res = await run({ op: "write", path, before, content })
      if (res.conflict || typeof res.text !== "string") throw new RelayError("activity_conflict")
      return res.text
    },
  }
}

export function authorFromUrl(url: string) {
  if (!postLink(url)) return ""
  const match = /^https:\/\/(?:www\.)?(?:x|twitter)\.com\/(?!i\/)(\w{1,15})\/status\/([1-9]\d{0,29})(?:[?#]|$)/i.exec(url)
  return match ? match[1] : ""
}

export function normalizeUrl(url: string, handle: string, id: string) {
  return `https://x.com/${handle.replace(/^@/, "")}/status/${id}`
}

export function cleanPostDate(value: unknown) {
  if (typeof value !== "string" || !value.trim()) return new Date().toISOString()
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : ""
}

export function openQueue(raw: string, campaign: string, sender?: ConnectedSender): OutreachQueue {
  if (raw) {
    const parsed = parseQueue(raw)
    if (parsed.delivery === "manual") throw new RelayError("activity_conflict")
    return parsed
  }
  if (sender) {
    return {
      schemaVersion: 1,
      campaign,
      model: "prose-1",
      channel: "x",
      updatedAt: new Date().toISOString(),
      sender: { handle: sender.handle, connectionId: sender.connectionId, accountId: sender.accountId },
      items: [],
    }
  }
  return {
    schemaVersion: 1,
    campaign,
    model: "prose-1",
    channel: "x",
    delivery: "direct",
    updatedAt: new Date().toISOString(),
    items: [],
  }
}

const hostPausedRoutines = new WeakMap<object, Map<string, string[]>>()

export function pausedMapFor(key: object) {
  let map = hostPausedRoutines.get(key)
  if (!map) {
    map = new Map()
    hostPausedRoutines.set(key, map)
  }
  return map
}

export function useBridge(contracts: ContractsService, name: string): Live<ChannelBridge> | undefined {
  try { return contracts.Use<ChannelBridge>(name) }
  catch { return undefined }
}

export function extractBridgeImpl(value: ChannelBridge | null | undefined): ChannelBridgeImpl | undefined {
  if (typeof value?.take === "function" && typeof value.session === "function") {
    return value as ChannelBridgeImpl
  }
  if (typeof value?.relay?.take === "function" && typeof value.relay.session === "function") {
    return value.relay as ChannelBridgeImpl
  }
  return undefined
}

export function hasBridgeSession(impl: ChannelBridgeImpl | undefined, sessionId: string): boolean {
  if (typeof impl?.session !== "function" || !sessionId) return false
  try {
    return impl.session("tweety") === sessionId ||
      impl.session("smore-x") === sessionId ||
      impl.session("x") === sessionId
  } catch {
    return false
  }
}

export function takeCall(impl: ChannelBridgeImpl, id: string): RelayCall | null {
  if (impl.take.length >= 2) {
    const byTeammate = impl.take("tweety", id)
    if (byTeammate) return byTeammate
    const byPlugin = impl.take("smore-x", id)
    if (byPlugin) return byPlugin
    const byChannel = impl.take("x", id)
    if (byChannel) return byChannel
  }
  return impl.take(id)
}

import type { ConnectedSender, Context, Field, FilterTab, OutreachItem, OutreachMode, OutreachQueue, OutreachStatus, RelatedPost, SendRecord } from "./types"

export const queuePath = ".opencode/outreach-queue.json"
export const contextPath = ".opencode/outreach-context.json"
export const limit = 280
export const dmLimit = 4000

export function workspaceFiles(workspace: WorkspaceService, store: StoreService, system: SystemService) {
  const lock = store.Memory("outbox-write", { id: "", until: 0 })
  async function read(path: string, current?: () => boolean) {
    if (current && !current()) throw new Error("The folder changed.")
    const file = await workspace.ReadFileAsync(path)
    if (current && !current()) throw new Error("The folder changed.")
    if (!file.error && file.text) return file.text
    if (!(await workspace.StatAsync(path)).exists) {
      if (current && !current()) throw new Error("The folder changed.")
      return ""
    }
    throw new Error(`Couldn’t read ${path}. Check the file before reloading.`)
  }
  async function write(path: string, before: string, value: unknown, current: () => boolean, selected?: string, onCommit?: () => void) {
    if (!current()) throw new Error("The folder changed.")
    if (lock.Get().until > Date.now()) throw new Error("Another window is saving. Reload before continuing.")
    const id = system.RandomId()
    lock.Set({ id, until: Date.now() + 30000 })
    try {
      const disk = await read(path, current)
      if (!current() || lock.Get().id !== id) throw new Error("The folder changed.")
      const serialize = () => JSON.stringify(value, null, 2) + "\n"
      if (disk === serialize()) return disk
      if (disk !== before && (!selected || !before || !disk || !mergeUpdates(value as OutreachQueue, selected, before, disk)))
        throw new Error("The file changed on disk. Copy any unsaved edits before reloading.")
      if (!current() || lock.Get().id !== id) throw new Error("The folder changed.")
      const raw = serialize()
      onCommit?.()
      if (!(await workspace.WriteFileAsync(path, raw, { createDirs: true })).ok)
        throw new Error(`Couldn’t save ${path}. Check folder permissions.`)
      return raw
    } finally {
      if (lock.Get().id === id) lock.Set({ id: "", until: 0 })
    }
  }
  return { read, write }
}

export function text(item: OutreachItem, field: Field) {
  return field === "reply" ? item.replyText : field === "dm" ? item.dmText : item.notes
}

export function status(item: OutreachItem, mode: OutreachMode = item.mode): OutreachStatus {
  return mode === "dm" ? item.dmStatus || "pending" : item.status
}

export function locked(state: OutreachStatus) {
  return state === "checking" || state === "queued" || state === "submitted" || state === "sent"
}

export function displayStatus(item: OutreachItem, mode: OutreachMode = item.mode) {
  const s = status(item, mode)
  return s === "pending" && item.mode === mode && item.handoffId ? "blocked" : s
}

export function archiveHandoff(item: OutreachItem) {
  const id = item.send?.key || item.handoffId
  if (!id) return
  const history = item.previousHandoffs ??= []
  history.push({ id, mode: item.mode, text: text(item, item.mode), status: status(item),
    ...(item.batchId ? { batchId: item.batchId } : {}) })
  delete item.send
  delete item.handoffId
  delete item.batchId
}

export function setState(item: OutreachItem, state: OutreachStatus) {
  if (item.mode === "dm") item.dmStatus = state
  else item.status = state
  if (state !== "approved") delete item.approvedText
}

export function update(item: OutreachItem, field: Field, value: string) {
  if (value === text(item, field) || (field !== "notes" && locked(status(item, field)))) return false
  if (field === item.mode) archiveHandoff(item)
  if (field === "reply") item.replyText = value
  else if (field === "dm") item.dmText = value
  else item.notes = value
  if (field === item.mode && status(item) === "approved") setState(item, "pending")
  return true
}

export function visibleItems(items: OutreachItem[], filter: FilterTab, oldest = false) {
  const visible = items.filter(i => {
    if (filter === "all") return true
    if (filter === "sent") return i.status === "sent"
    if (filter === "pending") return i.status !== "sent" && i.status !== "skipped"
    return filter === "history" ? locked(status(i)) : displayStatus(i) === filter
  })
  return visible.sort((a, b) => {
    const x = Date.parse(a.postDate), y = Date.parse(b.postDate)
    if (!Number.isFinite(x) || !Number.isFinite(y)) return Number.isFinite(x) ? -1 : Number.isFinite(y) ? 1 : 0
    return oldest ? x - y : y - x
  })
}

export function postLink(url: string) {
  return /^https:\/\/(?:www\.)?(?:x|twitter)\.com\/(?:\w+|i\/web)\/status\/\d+(?:[?#].*)?$/i.test(url)
}

export function postID(url: string) {
  return postLink(url) ? /\/status\/([1-9]\d{0,29})(?:[?#]|$)/.exec(url)?.[1] || "" : ""
}

export function replyLength(value: string) {
  let n = 0
  for (const char of value) {
    const cp = char.codePointAt(0)!
    n += cp <= 0x10ff || (cp >= 0x2000 && cp <= 0x200d) || (cp >= 0x2010 && cp <= 0x201f) ||
      (cp >= 0x2032 && cp <= 0x2037) ? 1 : 2
  }
  return n
}

export function issue(item: OutreachItem, field: OutreachMode) {
  const value = text(item, field)
  if (!value.trim()) return "Write a message first"
  const author = /^https:\/\/(?:www\.)?(?:x|twitter)\.com\/(\w+)\/status\//i.exec(item.postUrl)?.[1]
  if (!postLink(item.postUrl) || !author || `@${author.toLowerCase()}` !== item.handle.toLowerCase())
    return "Check the post link and recipient"
  if (field === "dm") {
    if (item.status !== "sent" || !item.optedInAt || !Number.isFinite(Date.parse(item.optedInAt)))
      return "Waiting for a sent reply and recipient opt-in"
    if (Array.from(value).length > dmLimit) return "Shorten this DM to 4,000 characters"
  } else {
    if (replyLength(value) > limit) return `Shorten by ${replyLength(value) - limit} characters`
    if (/\b(?:https?:\/\/|www\.|[\w-]+\.(?:com|co|io|ai|org|net|dev)\b)/i.test(value)) return "Keep links in the follow-up DM"
  }
  return ""
}

function snapshot(queue: OutreachQueue, item: OutreachItem) {
  if (!queue.sender) return undefined
  return JSON.stringify([queue.sender.handle, queue.sender.connectionId, queue.sender.accountId,
    item.id, item.postUrl, item.handle, item.mode, text(item, item.mode), item.mode === "dm" ? item.optedInAt : ""])
}

function relatedPosts(thread: unknown): RelatedPost[] {
  if (!Array.isArray(thread)) return []
  return thread.filter(p => p && typeof p.text === "string" && typeof p.postUrl === "string" && postLink(p.postUrl) &&
    typeof p.handle === "string" && /^@\w{1,15}$/.test(p.handle) && Array.isArray(p.links || []) &&
    ["root", "parent", "quote", "followup", "reply"].includes(p.kind))
}

export function contextFor(item: OutreachItem, saved: Record<string, Context>): Context {
  const post = saved[item.postUrl]
  if (post?.handle === item.handle && post.postUrl === item.postUrl && typeof post.text === "string" && post.text)
    return { ...post, links: Array.isArray(post.links) ? post.links : [], thread: relatedPosts(post.thread) }
  return { name: item.name, handle: item.handle, postDate: item.postDate, postUrl: item.postUrl,
    text: item.originalPost, thread: relatedPosts(item.thread) }
}

export function parseQueue(raw: string): OutreachQueue {
  const q = JSON.parse(raw) as OutreachQueue
  if (q?.channel !== "x" || !Array.isArray(q.items)) throw new Error("Invalid X outbox")
  if (q.delivery === "manual" || q.delivery === "direct") {
    if (q.sender !== undefined) throw new Error("Unexpected sender details")
  } else if ((q.delivery !== undefined && q.delivery !== "smore") || !/^@\w{1,15}$/.test(q.sender?.handle) ||
      !q.sender.connectionId || !q.sender.accountId) throw new Error("Invalid X sender")
  const ids = new Set<string>()
  const posts = new Set<string>()
  for (const i of q.items) {
    if (!i || typeof i.postUrl !== "string" || typeof i.handle !== "string") throw new Error("Missing post or handle")
    const post = postID(i.postUrl) || /\/status\/(\d+)/.exec(i.postUrl)?.[1] || i.postUrl
    if (typeof i.id !== "string" || !i.id || ids.has(i.id) || !i.handle || !i.postUrl || posts.has(post) ||
        typeof i.replyText !== "string" || (typeof i.dmText !== "string" && !(q.delivery === "manual" && i.dmText === undefined))) throw new Error("Missing or duplicate draft")
    ids.add(i.id)
    posts.add(post)
    if (q.delivery === "manual" && (typeof i.originalPost !== "string" || !i.originalPost.trim())) throw new Error("Missing post text")
    i.status ??= "pending"
    i.dmText ??= ""
    i.name ??= i.handle
    i.postDate ??= ""
    i.originalPost ??= ""
    i.topic ??= i.originalPost
    i.originalReply ??= i.replyText
    i.originalDm ??= i.dmText
    i.notes ??= ""
    if ([i.name, i.postDate, i.originalPost, i.topic, i.originalReply, i.originalDm, i.notes, i.matchReason ?? ""].some(v => typeof v !== "string"))
      throw new Error("Invalid post text")
    if (i.thread) i.thread = relatedPosts(i.thread)
    i.mode = i.status === "sent" && i.optedInAt && i.mode === "dm" ? "dm" : "reply"
    if (i.send && (i.send.mode !== i.mode || !locked(status(i)) || !/^smore-x:[\w-]{8,100}$/.test(i.send.key) ||
        !/^[1-9]\d{0,29}$/.test(i.send.userId) || !/^@\w{1,15}$/.test(i.send.handle) || !i.send.connectionId))
      throw new Error("Invalid delivery record")
    if (status(i) === "approved" && (!q.sender || i.approvedText !== snapshot(q, i) || issue(i, i.mode))) setState(i, "pending")
  }
  return q
}

export function mergeUpdates(q: OutreachQueue, selected: string, before: string, latest: string) {
  const base = parseQueue(before)
  const disk = parseQueue(latest)
  const metadata = ({ items, updatedAt, ...rest }: OutreachQueue) => JSON.stringify(rest)
  if (metadata(base) !== metadata(disk) || disk.items.length !== base.items.length) return false
  const replacements: number[] = []
  for (let index = 0; index < disk.items.length; index++) {
    const prior = base.items[index]
    const next = disk.items[index]
    if (prior.id !== next.id || prior.postUrl !== next.postUrl || prior.handle !== next.handle) return false
    if (JSON.stringify(prior) === JSON.stringify(next)) continue
    if (next.id === selected || JSON.stringify(q.items[index]) !== JSON.stringify(prior)) return false
    replacements.push(index)
  }
  for (const index of replacements) q.items[index] = disk.items[index]
  return true
}

export function matchesSender(q: OutreachQueue, sender: ConnectedSender) {
  if (q.delivery === "manual") return false
  if (q.delivery === "direct") return true
  return !!q.sender && q.sender.connectionId === sender.connectionId && q.sender.handle.toLowerCase() === sender.handle.toLowerCase() &&
    (q.sender.accountId === sender.accountId || q.sender.accountId === sender.userId)
}

export function submission(item: OutreachItem, sender: ConnectedSender, key: string, context: Context, learning: boolean) {
  const mode = item.mode
  const id = postID(item.postUrl)
  const message = text(item, mode)
  if (issue(item, mode) || !id || !/^@\w{1,15}$/.test(item.handle) || /[\u0000\u202a-\u202e\u2066-\u2069]/.test(message + item.postUrl) ||
      !["pending", "approved"].includes(status(item)) || item.send || (mode === "dm" && item.replySender && item.replySender !== sender.userId))
    throw new Error("Check the draft, sender and post before sending.")
  const send: SendRecord = { key, mode, userId: sender.userId, handle: sender.handle, connectionId: sender.connectionId }
  const thread = context.thread.map(post => `${post.handle}: ${post.text}`).join("\n\n")
  const voice = learning && mode === "reply" ? {
    row_id: id, final_reply_text: message, sender_user_id: send.userId, confirmed: true, learn: true,
    thread_context: Array.from(thread).slice(0, 8000).join(""), notes: item.notes,
  } : undefined
  if (voice && (Array.from(voice.notes).length > 2000 || /[\u0000\r\u202a-\u202e\u2066-\u2069]/.test(voice.notes + voice.thread_context + message)))
    throw new Error("Keep notes under 2,001 characters and remove invalid characters before learning.")
  const body = {
    connection_id: send.connectionId, idempotency_key: key,
    reviewed_sender: { x_user_id: send.userId, handle: send.handle.slice(1) },
    rows: [{ row_id: id, action: mode, handle: item.handle.slice(1), message, ...(mode === "reply" ? { reply_url: item.postUrl } : {}) }],
    ...(voice ? { voice_confirmation: voice } : {}),
  }
  const detail = voice ? "Next, approve in your browser. After delivery, save this reply, the post, thread and notes for voice learning."
    : mode === "dm" ? "Send a private message only if they asked for one." : "Learning is off."
  return { send, body, modal: {
    title: `Send ${mode === "reply" ? "public reply" : "DM"} to ${item.handle}?`,
    message, sender: send.handle, url: item.postUrl, detail,
    notes: voice?.notes, thread: voice?.thread_context, confirmLabel: voice ? "Send & learn" : "Send now",
  } }
}

interface Receipt {
  batch_id: string
  sender: { x_user_id: string; submitted_connection_id: string; handle: string }
  rows?: { row_id: string; action: string; handle: string; message: string; reply_url?: string; status: string;
    receipt_url?: string; external_id?: string }[]
}

export function applyReceipt(item: OutreachItem, value: unknown) {
  const batch = value as Receipt
  const send = item.send
  const sender = batch?.sender
  if (!send || status(item) !== "checking" || send.mode !== item.mode || typeof batch?.batch_id !== "string" || !batch.batch_id ||
      (item.batchId && item.batchId !== batch.batch_id) || sender?.x_user_id !== send.userId ||
      sender.submitted_connection_id !== send.connectionId || sender.handle?.toLowerCase() !== send.handle.slice(1).toLowerCase() ||
      !Array.isArray(batch.rows) || batch.rows.length !== 1) return "unknown"
  const row = batch.rows[0]
  if (row?.row_id !== postID(item.postUrl) || row.action !== item.mode || row.handle !== item.handle.slice(1) ||
      row.message !== text(item, item.mode) || (item.mode === "reply" && row.reply_url !== item.postUrl)) return "unknown"
  if (row.status === "failed" || row.status === "cancelled") {
    item.batchId = batch.batch_id
    archiveHandoff(item)
    setState(item, "pending")
    return "failed"
  }
  if (row.status !== "sent" || (item.mode === "reply" && (!row.external_id || !/^[1-9]\d{0,29}$/.test(row.external_id))))
    return row.status === "queued" || row.status === "sending" ? "pending" : "unknown"
  item.batchId = batch.batch_id
  if (item.mode === "reply") {
    item.replySender = send.userId
    item.replyUrl = row.receipt_url && postID(row.receipt_url) === row.external_id
      ? row.receipt_url : `https://x.com/i/web/status/${row.external_id}`
  }
  setState(item, "sent")
  return "sent"
}

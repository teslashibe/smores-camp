import type { Field, FilterTab, OutreachEditDiff, OutreachItem, OutreachMode, OutreachQueue, OutreachStatus } from "./types"

export const queuePath = ".opencode/outreach-queue.json"
export const contextPath = ".opencode/outreach-context.json"
export const limit = 280
export const dmLimit = 4000

export function text(item: OutreachItem, field: Field) {
  return field === "reply" ? item.replyText : field === "dm" ? item.dmText : item.notes
}

export function edited(item: OutreachItem) {
  return item.replyText !== item.originalReply || item.dmText !== item.originalDm || !!item.notes.trim()
}

export function status(item: OutreachItem, mode: OutreachMode = item.mode): OutreachStatus {
  return mode === "dm" ? item.dmStatus || "pending" : item.status
}

export function locked(state: OutreachStatus) {
  return state === "checking" || state === "queued" || state === "submitted" || state === "sent"
}

// A confirmed block returns to pending on disk with its handoff intact.
// That is a previous attempt, never authority to submit again.
export function displayStatus(item: OutreachItem, mode: OutreachMode = item.mode) {
  const s = status(item, mode)
  return s === "pending" && item.mode === mode && item.handoffId ? "blocked" : s
}

export function archiveHandoff(item: OutreachItem) {
  if (!item.handoffId) return
  const history = item.previousHandoffs ??= []
  history.push({ id: item.handoffId, mode: item.mode, text: text(item, item.mode), status: status(item),
    ...(item.batchId ? { batchId: item.batchId } : {}) })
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

export function visibleItems(items: OutreachItem[], filter: FilterTab) {
  return items.filter(i => filter === "all" || (filter === "history" ? locked(status(i)) : displayStatus(i) === filter))
}

export function postLink(url: string) {
  // The outreach API returns /i/web/status/<id> for confirmed public replies.
  return /^https:\/\/(?:www\.)?(?:x|twitter)\.com\/(?:\w+|i\/web)\/status\/\d+(?:[?#].*)?$/i.test(url)
}

// X assigns two units to most non-Latin characters. Count conservatively for
// compound emoji. Public outreach never includes links.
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
  if (queue.delivery === "manual") return undefined
  return JSON.stringify([queue.sender.handle, queue.sender.connectionId, queue.sender.accountId,
    item.id, item.postUrl, item.handle, item.mode, text(item, item.mode), item.mode === "dm" ? item.optedInAt : ""])
}

export function approve(queue: OutreachQueue, item: OutreachItem, mode: OutreachMode) {
  if (queue.delivery === "manual" || mode !== item.mode || status(item) !== "pending" || issue(item, mode)) return false
  setState(item, "approved")
  item.approvedText = snapshot(queue, item)
  return true
}

export function approved(queue: OutreachQueue) {
  if (queue.delivery === "manual") return []
  return queue.items.filter(i => status(i) === "approved" && i.approvedText === snapshot(queue, i) && !issue(i, i.mode))
}

export function parseQueue(raw: string): OutreachQueue {
  const q = JSON.parse(raw) as OutreachQueue
  if (q?.channel !== "x" || !Array.isArray(q.items)) throw new Error("Invalid X outbox")
  if (q.delivery === "manual") {
    if (q.sender !== undefined) throw new Error("Remove sender details from a manual outbox")
  } else if ((q.delivery !== undefined && q.delivery !== "smore") || !/^@\w{1,15}$/.test(q.sender?.handle) ||
      !q.sender.connectionId || !q.sender.accountId) throw new Error("Invalid X sender")
  const ids = new Set<string>()
  const posts = new Set<string>()
  for (const i of q.items) {
    if (!i || typeof i.postUrl !== "string" || typeof i.handle !== "string") throw new Error("Missing post or handle")
    const post = /\/status\/(\d+)/.exec(i.postUrl)?.[1] || i.postUrl
    if (!i.id || ids.has(i.id) || !i.handle || !i.postUrl || posts.has(post) ||
        typeof i.replyText !== "string" || (typeof i.dmText !== "string" && !(q.delivery === "manual" && i.dmText === undefined))) throw new Error("Missing or duplicate draft")
    ids.add(i.id)
    posts.add(post)
    if (q.delivery === "manual") {
      i.status ??= "pending"
      i.dmText ??= ""
      i.name ??= i.handle
      i.postDate ??= ""
      i.topic ??= i.originalPost
      if (typeof i.originalPost !== "string" || !i.originalPost.trim()) throw new Error("Missing post text")
    }
    i.originalReply ??= i.replyText
    i.originalDm ??= i.dmText
    i.notes ??= ""
    // A legacy combined choice never counts as consent to send either message.
    i.mode = i.status === "sent" && i.optedInAt && i.mode === "dm" ? "dm" : "reply"
    if (status(i) === "approved" && (q.delivery === "manual" || i.approvedText !== snapshot(q, i) || issue(i, i.mode))) setState(i, "pending")
  }
  return q
}

// An agent can report delivery for an earlier reply while the next is being
// edited. Accept only changes on other, locally untouched recipients.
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

export function handoff(queue: OutreachQueue, item: OutreachItem) {
  return approved(queue).filter(i => i === item).map(i => ({
    id: i.id, handle: i.handle, postUrl: i.postUrl, mode: i.mode,
    ...(i.mode === "reply" ? { replyText: i.replyText } : { dmText: i.dmText, optedInAt: i.optedInAt }),
  }))
}

export function feedback(items: OutreachItem[]) {
  const diffs: OutreachEditDiff[] = []
  const notes: { id: string; notes: string }[] = []
  for (const item of items) {
    if (item.notes.trim()) notes.push({ id: item.id, notes: item.notes })
    for (const field of ["reply", "dm"] as const) {
      const before = field === "reply" ? item.originalReply : item.originalDm
      const after = text(item, field)
      if (before !== after) diffs.push({ id: item.id, handle: item.handle, field, before, after, notes: item.notes })
    }
  }
  return { diffs, notes }
}

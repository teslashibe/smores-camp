import { postID, visibleItems } from "./queue"
import type { OutreachItem, OutreachQueue, Post, RelatedPost } from "./types"

export const listsPath = ".opencode/outreach-lists.json"

export interface XList {
  id: string
  name: string
  queries: string[]
  cadence: "off" | "hourly"
  lastTickedAt?: string
}

const maxCalls = 5
const controls = /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/
type Row = Record<string, unknown>

function record(value: unknown): value is Row {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function line(value: unknown, limit: number): value is string {
  return typeof value === "string" && !!value && value.length <= limit && value === value.trim() && !controls.test(value)
}

function timestamp(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value))
    return NaN
  const day = value.slice(0, 10)
  const midnight = Date.parse(day + "T00:00:00Z")
  return Number.isFinite(midnight) && new Date(midnight).toISOString().startsWith(day) ? Date.parse(value) : NaN
}

function checkedList(value: unknown): XList {
  if (!record(value) || Object.keys(value).some(k => !["id", "name", "queries", "cadence", "lastTickedAt"].includes(k)))
    throw new Error("Check the saved X list format")
  const { id, name, queries, cadence, lastTickedAt } = value
  if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new Error("Invalid X list ID")
  if (!line(name, 80)) throw new Error("Enter a list name on one line, up to 80 characters")
  if (!Array.isArray(queries) || !queries.length || queries.length > maxCalls || new Set(queries).size !== queries.length)
    throw new Error(`Enter 1 to ${maxCalls} distinct searches, one per line`)
  if (!queries.every(q => line(q, 512))) throw new Error("Use up to 512 characters per search")
  if (cadence !== "off" && cadence !== "hourly") throw new Error("Choose Off or Hourly for this list")
  if (lastTickedAt !== undefined && (typeof lastTickedAt !== "string" || !Number.isFinite(timestamp(lastTickedAt))))
    throw new Error("Check the last tick time for this list")
  return { id, name, queries: [...queries], cadence, ...(typeof lastTickedAt === "string" ? { lastTickedAt } : {}) }
}

export function makeList(id: string, name: string, queries: string, cadence: XList["cadence"]): XList {
  if (typeof name !== "string" || typeof queries !== "string") throw new Error("Enter a list name and searches")
  const lines = queries.split(/[\r\n\u2028\u2029]/).map(q => q.trim()).filter(Boolean)
  return checkedList({ id, name: name.trim(), queries: [...new Set(lines)], cadence })
}

export function parseLists(raw: string): XList[] {
  if (raw === "") return []
  let file: unknown
  try { file = JSON.parse(raw) } catch { throw new Error("Check the JSON in the saved X lists file") }
  if (!record(file) || file.schemaVersion !== 1 || !Array.isArray(file.lists) || Object.keys(file).length !== 2)
    throw new Error("Check the saved X lists file format and version")
  const lists = file.lists.map(checkedList)
  if (new Set(lists.map(list => list.id)).size !== lists.length) throw new Error("Each X list needs a unique ID")
  return lists
}

export function due(list: XList, now: number): boolean {
  return list.cadence === "hourly" && Number.isFinite(now) &&
    (list.lastTickedAt === undefined || now - timestamp(list.lastTickedAt) >= 3_600_000)
}

function invalidPage(): never {
  throw new Error("Couldn’t verify X search results. Check credit usage before ticking again.")
}

function postText(row: Row) {
  return row.fullText ?? row.full_text ?? row.text ?? row.originalPost
}

function searchPage(raw: unknown) {
  const output = record(raw) && "output" in raw ? raw.output : raw
  const data = record(output) && "data" in output ? output.data : output
  let next: string | undefined
  let found: boolean | undefined
  for (const part of [raw, output, data]) {
    if (!record(part)) continue
    if (part.error || part.isError || ("success" in part && part.success !== true) || ("ok" in part && part.ok !== true)) invalidPage()
    if (part.found !== undefined) {
      if (typeof part.found !== "boolean" || (found !== undefined && found !== part.found)) invalidPage()
      found = part.found
    }
    const cursor = part.nextCursor ?? part.next_cursor
    if (cursor != null && cursor !== "") {
      if (!line(cursor, 4096) || (next && next !== cursor)) invalidPage()
      next = cursor
    }
  }
  let rows: unknown
  if (record(data) && "tweets" in data) rows = data.tweets
  else if (Array.isArray(data)) rows = data
  else if (data === null && record(output) && "data" in output) rows = []
  else if (record(data) && found === false && data === output && !("text" in data)) rows = []
  else if (record(raw) && raw.items === 0 && record(output) && !Object.keys(output).length) rows = []
  else rows = [data]
  if (!Array.isArray(rows) || !rows.every(record) || (found !== undefined && found !== !!rows.length)) invalidPage()
  if (rows.some(row => typeof postText(row) !== "string")) invalidPage()
  return { rows, next }
}

function postDate(value: unknown) {
  if (typeof value !== "string" && typeof value !== "number") return ""
  let date = String(value)
  if (/^\d{10}(\d{3})?$/.test(date)) return new Date(Number(date) * (date.length === 10 ? 1000 : 1)).toISOString()
  const x = /^\w{3} (\w{3}) +(\d{1,2}) (\d\d:\d\d:\d\d) ([+-]\d\d)(\d\d) (\d{4})$/.exec(date)
  if (x) {
    const month = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ").indexOf(x[1]) + 1
    date = `${x[6]}-${String(month).padStart(2, "0")}-${x[2].padStart(2, "0")}T${x[3]}${x[4]}:${x[5]}`
  }
  const time = timestamp(date)
  return Number.isFinite(time) ? new Date(time).toISOString() : ""
}

function readPost(row: Row): Post | undefined {
  const url = row.postUrl ?? row.tweetUrl ?? row.url ?? row.twitterUrl
  const linkedID = typeof url === "string" ? postID(url.split(/[?#]/, 1)[0]) : ""
  const value = row.id_str ?? row.tweetId ?? row.tweet_id ?? row.postId ?? row.rest_id ?? row.id ?? linkedID
  const id = typeof value === "string" || Number.isSafeInteger(value) ? String(value) : ""
  if (!/^[1-9]\d{0,19}$/.test(id) || (url != null && linkedID !== id)) return
  const author = record(row.author) ? row.author : record(row.user) ? row.user : {}
  const linkedHandle = typeof url === "string" ? /^https:\/\/(?:www\.)?(?:x|twitter)\.com\/(?!i\/)(\w+)\/status\//i.exec(url)?.[1] : undefined
  const username = author.userName ?? author.username ?? author.screen_name ?? author.screenName ?? author.handle ??
    row.authorUsername ?? row.authorHandle ?? row.userName ?? row.username ?? row.screenName ?? row.screen_name ??
    row.handle ?? linkedHandle ?? row.author
  const handle = typeof username === "string" ? username.trim().replace(/^@/, "") : ""
  if (!/^\w{1,15}$/.test(handle) || (linkedHandle && linkedHandle.toLowerCase() !== handle.toLowerCase())) return
  const text = postText(row)
  if (typeof text !== "string" || !text.trim()) return
  const name = author.name ?? author.displayName ?? row.authorName ?? row.name
  return {
    name: line(name, 100) ? name : `@${handle}`, handle: `@${handle}`, postUrl: `https://x.com/${handle}/status/${id}`,
    postDate: postDate(row.createdAt ?? row.created_at ?? row.postDate ?? row.timestamp ?? row.createdUtc), text,
  }
}

function relatedPosts(row: Row, id: string) {
  const thread: RelatedPost[] = []
  const seen = new Set([id])
  function add(value: unknown, kind: unknown) {
    if (!record(value) || (kind !== "root" && kind !== "parent" && kind !== "quote" && kind !== "followup" && kind !== "reply")) return
    const post = readPost(value)
    if (!post) return
    const key = postID(post.postUrl)
    if (seen.has(key)) return
    seen.add(key)
    thread.push({ ...post, kind })
  }
  if (Array.isArray(row.thread)) for (const part of row.thread.slice(0, 10)) add(part, part?.kind)
  add(row.parent ?? row.inReplyToTweet, "parent")
  add(row.quotedTweet ?? row.quoted_tweet ?? row.quoted_status, "quote")
  return thread
}

export async function collect(list: XList, maxPosts: number,
  search: (query: string, limit: number, cursor?: string) => Promise<unknown>): Promise<OutreachItem[]> {
  if (!Number.isInteger(maxPosts) || maxPosts < 1 || maxPosts > 100) throw new Error("Choose 1 to 100 posts per tick")
  const { id: listId, name, queries } = checkedList(list)
  const pending = queries.map(query => ({ query, cursor: undefined as string | undefined, seen: new Set<string>() }))
  const posts = new Map<string, OutreachItem>()
  let remaining = maxPosts
  for (let calls = 0; calls < maxCalls && pending.length && remaining > 0; calls++) {
    const firstPagesLeft = Math.max(1, queries.length - calls)
    const limit = Math.min(50, Math.ceil(remaining / firstPagesLeft))
    const { query, cursor, seen } = pending.shift()!
    const { rows, next } = searchPage(await search(query, limit, cursor))
    const before = posts.size
    for (const row of rows) {
      const post = readPost(row)
      if (!post) continue
      const id = postID(post.postUrl)
      if (posts.has(id)) continue
      const { text, ...source } = post
      const thread = relatedPosts(row, id)
      posts.set(id, {
        id, listId, ...source, originalPost: text, topic: [...text.replace(/\s+/g, " ").trim()].slice(0, 120).join(""),
        matchReason: `${name} · ${query}`, ...(thread.length ? { thread } : {}),
        mode: "reply", status: "pending", originalReply: "", replyText: "", originalDm: "", dmText: "", notes: "",
      })
    }
    const added = posts.size - before
    remaining = firstPagesLeft > 1 ? remaining - Math.min(limit, added) : maxPosts - posts.size
    if (next && added && !seen.has(next)) {
      seen.add(next)
      pending.push({ query, cursor: next, seen })
    }
  }
  return visibleItems([...posts.values()], "all").slice(0, maxPosts)
}

export function mergePosts(queue: OutreachQueue, posts: OutreachItem[]): number {
  const ids = new Set(queue.items.map(item => item.id))
  const existing = new Set(queue.items.map(item => postID(item.postUrl) || /\/status\/(\d+)/.exec(item.postUrl)?.[1]))
  const added: OutreachItem[] = []
  for (const item of posts) {
    const key = postID(item.postUrl)
    if (!key) throw new Error("Check the X post link before adding it")
    if (existing.has(key)) continue
    if (!item.id || ids.has(item.id)) throw new Error("Each draft needs a unique ID")
    ids.add(item.id)
    existing.add(key)
    added.push(item)
  }
  queue.items.push(...added)
  return added.length
}

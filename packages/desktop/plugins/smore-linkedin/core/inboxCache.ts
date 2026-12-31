import type { Conversation, Thread } from "../inbox"

type Saved<T> = { at: number; full: number; value: T }
type History = Saved<Thread> & { recipient: string }
type Entry = { key: string; list: Saved<Conversation[]>; threads: History[] }
type Storage = Pick<AppService, "ReadDataFileAsync" | "WriteDataFileAsync">
const path = "inbox-v1.json"
const hour = 3600000
const recent = (at: number, max = 7 * 24 * hour) => Number.isSafeInteger(at) && at <= Date.now() && Date.now() - at < max

export function InboxCache(app: Storage, lock: StoreValue<boolean>, scope: string, connection: string, member: string) {
  const key = JSON.stringify([scope, connection, member])
  let entry: Entry | undefined
  async function entries(): Promise<Entry[]> {
    const data = JSON.parse(await app.ReadDataFileAsync(path) || "[]")
    if (!Array.isArray(data)) return []
    return data.filter(e => typeof e?.key === "string" && recent(e.list?.at) && Array.isArray(e.list.value) && Array.isArray(e.threads))
  }
  function thread(row: Conversation) {
    return entry?.threads.find(t => recent(t?.at) && t.recipient === row.recipient_urn && t.value?.sender_urn === member &&
      t.value.conversation_urn === row.urn && Array.isArray(t.value.messages) && t.value.messages.every(m =>
        m?.conversation_urn === row.urn && m.recipient_urn === row.recipient_urn && typeof m.body === "string" && !!m.urn))
  }
  async function load() {
    try {
      const found = (await entries()).find(e => e.key === key)
      if (!found || !found.list.value.every(c => c?.sender_urn === member && typeof c.urn === "string" && !!c.recipient_urn &&
        (!c.pending || Array.isArray(c.pending)) && (!c.person || [c.person.name, c.person.company, c.person.first_name].every(
          field => field == null || typeof field === "string")))) return
      entry = found
      return found.list
    } catch { return }
  }
  async function save(active: () => boolean) {
    if (!entry || !active() || lock.Get()) return
    lock.Set(true)
    try {
      const others = await entries().catch(() => [])
      if (!active() || others.some(e => e.key === key && e.list.at > entry!.list.at)) return
      const next = [entry, ...others.filter(e => e.key !== key)].slice(0, 4)
      let data = JSON.stringify(next)
      while (data.length > 4000000 && next.length > 1) {
        next.pop()
        data = JSON.stringify(next)
      }
      while (data.length > 4000000 && entry.threads.length) {
        entry.threads.pop()
        data = JSON.stringify(next)
      }
      if (data.length <= 4000000) await app.WriteDataFileAsync(path, data)
    } catch { return }
    finally { lock.Set(false) }
  }
  function list(value: Conversation[], reused: boolean, active: () => boolean) {
    const at = Date.now()
    const threads = entry?.threads.filter(t => recent(t?.at) && value.some(row =>
      row.urn === t.value?.conversation_urn && row.recipient_urn === t.recipient)) ?? []
    entry = { key, list: { at, full: reused ? entry?.list.full ?? 0 : at, value }, threads }
    return save(active)
  }
  function store(row: Conversation, value: Thread, reused: boolean, active: () => boolean) {
    if (!entry || !row.urn || !active()) return
    const at = Date.now()
    const full = reused ? thread(row)?.full ?? 0 : at
    entry.threads = [{ recipient: row.recipient_urn, at, full, value },
      ...entry.threads.filter(t => t.value.conversation_urn !== row.urn)].slice(0, 20)
    return save(active)
  }
  return { load, list, thread, store, incremental: (full: number) => recent(full, hour) }
}

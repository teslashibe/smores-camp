import type { Item, Lists, Sample, Source } from "./types"

export function merge(saved: Item[], sources: Source[]): Item[] {
  const rows = new Map(saved.map(item => [item.id, item]))
  for (const source of sources) {
    if (!source.id.trim() || !Number.isFinite(source.timestamp)) continue
    const old = rows.get(source.id)
    if (old && (old.timestamp >= source.timestamp || old.approval || old.body || old.edited || old.suggestion || old.state !== "pending")) continue
    rows.set(source.id, { id: source.id, title: source.title, timestamp: source.timestamp,
      fields: { ...source.fields }, context: source.context, state: "pending", body: "" })
  }
  return [...rows.values()].sort((a, b) => b.timestamp - a.timestamp)
}

interface Files {
  lists: Lists
  queue: Item[]
  voice: Sample[]
}

export type Disk = Pick<WorkspaceService, "ReadFileAsync" | "WriteFileAsync" | "StatAsync">
type Storage = Pick<AppService, "ReadDataFileAsync" | "WriteDataFileAsync" | "ListDataDirAsync">
const writes = new WeakMap<Disk, Promise<void>>()
const privateDisks = new WeakMap<Storage, Disk>()

export function privateDisk(app: Storage): Disk {
  const existing = privateDisks.get(app)
  if (existing) return existing
  const file = (path: string) => {
    if (!/^\.opencode\/smore-linkedin-(settings|icp|queue)\.json$/.test(path)) throw new Error("Unknown plugin file")
    return path.slice(".opencode/".length)
  }
  const disk: Disk = {
    async StatAsync(path) {
      const entries = await app.ListDataDirAsync()
      if (!entries) throw new Error("Couldn’t inspect plugin storage.")
      const item = entries.find(entry => entry.name === file(path))
      return { exists: !!item, isDir: !!item?.isDir, size: item?.size ?? 0, modified: item?.modified ?? 0 }
    },
    async ReadFileAsync(path) {
      const text = await app.ReadDataFileAsync(file(path))
      if (text === null) throw new Error("Couldn’t read plugin storage.")
      return { text }
    },
    WriteFileAsync: (path, data) => app.WriteDataFileAsync(file(path), data),
  }
  privateDisks.set(app, disk)
  return disk
}

function valid(value: Files[keyof Files], kind: keyof Files) {
  const text = (s: unknown) => typeof s === "string"
  if (kind === "lists") {
    const data = value as Lists
    return Array.isArray(data?.sources) && data.sources.every(text) && !!data.settings &&
      typeof data.settings === "object" && !Array.isArray(data.settings)
  }
  if (!Array.isArray(value)) return false
  if (kind === "voice") {
    const samples = value as Sample[]
    return samples.every(s => s && text(s.key) && s.key && text(s.body) && s.body.trim()) &&
      new Set(samples.map(s => s.key)).size === samples.length
  }
  const items = value as Item[]
  const states = ["pending", "skipped", "checking", "queued", "submitted", "sent", "blocked"]
  return items.every(row => row && text(row.id) && row.id.trim() && text(row.title) && text(row.context) &&
    Number.isFinite(row.timestamp) && text(row.body) && row.fields && typeof row.fields === "object" &&
    !Array.isArray(row.fields) && Object.values(row.fields).every(text) && states.includes(row.state) &&
    (row.receiptId === undefined ? row.state !== "sent" : text(row.receiptId) && row.receiptId.trim()) &&
    (row.detail === undefined || text(row.detail)) &&
    (row.edited === undefined || typeof row.edited === "boolean") &&
    (row.withdrawal === undefined || text(row.withdrawal)) &&
    (row.suggestion === undefined || (row.suggestion && text(row.suggestion.id) && text(row.suggestion.platform) &&
      text(row.suggestion.type) && Number.isFinite(row.suggestion.after))) &&
    (row.state === "pending" || row.state === "skipped" ? row.approval === undefined :
      row.approval && text(row.approval.key) && row.approval.key && text(row.approval.preview) && row.approval.body === row.body &&
      (row.approval.options === undefined || (row.approval.options && typeof row.approval.options === "object" &&
        !Array.isArray(row.approval.options) && Object.values(row.approval.options).every(text))))) &&
    new Set(items.map(row => row.id)).size === items.length
}

export function Ledger(disk: Disk, plugin: string, session: string, current: () => boolean) {
  return Folder<Files>(disk, plugin, session, current, valid)
}

type Version = string | { head: string; cards: unknown[]; tail: string }
type Revision = { prefix: string; version: Version; suffix: string }

function copyFields(value: unknown): unknown {
  if (!value || typeof value !== "object") return value
  if (Array.isArray(value)) return value.map(copyFields)
  const copy: Record<string, unknown> = { ...value }
  for (const key of Object.keys(copy)) {
    if (typeof copy[key] === "object") copy[key] = copyFields(copy[key])
  }
  return copy
}

function capture(value: unknown): Version {
  if (!value || typeof value !== "object" || !Object.hasOwn(value, "cards") ||
      !("cards" in value) || !Array.isArray(value.cards) || value.cards.length < 128) return JSON.stringify(value)
  const fields = Object.entries(value)
  const index = fields.findIndex(([key]) => key === "cards")
  const before = JSON.stringify(Object.fromEntries(fields.slice(0, index))).slice(1, -1)
  const after = JSON.stringify(Object.fromEntries(fields.slice(index + 1))).slice(1, -1)
  return { head: `{${before && before + ","}"cards":[`, cards: value.cards.map(copyFields), tail: `]${after && "," + after}}` }
}

function* pieces(version: Version) {
  if (typeof version === "string") {
    yield version
    return
  }
  yield version.head
  for (let i = 0; i < version.cards.length; i += 128) {
    if (i) yield ","
    yield JSON.stringify(version.cards.slice(i, i + 128)).slice(1, -1)
  }
  yield version.tail
}

function matches(text: string, revision: Revision) {
  if (!text.startsWith(revision.prefix) || !text.endsWith(revision.suffix)) return false
  let at = revision.prefix.length
  for (const part of pieces(revision.version)) {
    if (!text.startsWith(part, at)) return false
    at += part.length
  }
  return at + revision.suffix.length === text.length
}

function sameVersion(a: Version, b?: Version) {
  if (a === b) return true
  if (typeof a === "string" || typeof b !== "object") return false
  const right = pieces(b)
  for (const part of pieces(a)) if (right.next().value !== part) return false
  return right.next().done
}

export function Folder<F extends object>(disk: Disk, plugin: string, session: string, current: () => boolean,
    validate: (value: F[keyof F], kind: keyof F) => boolean, lock?: (file: string) => StoreValue<boolean>) {
  if (!/^smore-[a-z0-9-]+$/.test(plugin) || !session) throw new Error("Missing session")
  const path = (kind: keyof F) => {
    if (typeof kind !== "string" || !/^[a-z0-9-]+$/.test(kind)) throw new Error("Invalid file")
    return `.opencode/${plugin}-${kind}.json`
  }
  const versions = new Map<keyof F, Revision>()
  function revision(sessions: Record<string, unknown>): Revision {
    const before: string[] = [], after: string[] = []
    let entries = before
    for (const key of Object.keys(sessions)) {
      if (key === session) entries = after
      else entries.push(`${JSON.stringify(key)}:${JSON.stringify(sessions[key])}`)
    }
    const prefix = `{"version":1,"sessions":{${before.length ? before.join(",") + "," : ""}${JSON.stringify(session)}:`
    const suffix = after.length ? `,${after.join(",")}}}` : "}}"
    return { prefix, suffix, version: Object.hasOwn(sessions, session) ? capture(sessions[session]) : "" }
  }
  function check() {
    if (!current()) throw new Error("Session changed")
  }

  async function snapshot(kind: keyof F, known?: Revision) {
    check()
    const file = path(kind)
    const stat = await disk.StatAsync(file)
    check()
    if (stat.exists === false) return { sessions: {} as Record<string, unknown>, saved: revision({}) }
    if (!stat.exists || stat.isDir) throw new Error("Cannot inspect drafts")
    const result = await disk.ReadFileAsync(file)
    check()
    if (result.error || !result.text) throw new Error("Couldn’t read drafts")
    if (known?.version && matches(result.text, known)) {
      return { sessions: {} as Record<string, unknown>, saved: known }
    }
    const data = JSON.parse(result.text)
    if (data?.version !== 1 || !data.sessions || typeof data.sessions !== "object" || Array.isArray(data.sessions)) {
      throw new Error("Unknown file format")
    }
    const sessions: Record<string, unknown> = data.sessions
    return { sessions, saved: revision(sessions) }
  }

  async function read<K extends keyof F>(kind: K, fallback: F[K], remember = true): Promise<F[K]> {
    await writes.get(disk)
    const { sessions, saved } = await snapshot(kind)
    if (remember) versions.set(kind, saved)
    if (!saved.version) return fallback
    const value = sessions[session] as F[K]
    if (!validate(value, kind)) throw new Error("Invalid saved data")
    return value
  }

  function write<K extends keyof F>(kind: K, value: F[K], verify?: () => void, merge?: (latest: F[K]) => F[K]) {
    const version = capture(value)
    const checked = !merge && kind === "queue" && validate(value, kind)
    function prepare(previous: Revision) {
      if (checked) return version
      const saved = JSON.parse([...pieces(merge && previous.version ? previous.version : version)].join(""))
      const data = merge ? merge(saved) : saved
      if (!validate(data, kind)) throw new Error("Invalid saved data")
      return merge ? capture(data) : version
    }
    async function commit() {
      const { saved: previous } = await snapshot(kind, versions.get(kind))
      if (!sameVersion(previous.version, versions.get(kind)?.version)) throw new Error("Saved drafts changed. Reload before continuing.")
      const expected = prepare(previous)
      check()
      verify?.()
      if (kind === "queue") {
        versions.delete(kind)
        previous.version = expected
      }
      try {
        const contents = [previous.prefix, ...pieces(expected), previous.suffix].join("")
        const saved = await disk.WriteFileAsync(path(kind), contents, { createDirs: true })
        if (!saved.ok) throw new Error("Couldn’t save changes")
      } catch (error) {
        if (kind !== "settings" || !sameVersion((await snapshot(kind)).saved.version, expected)) throw error
      }
      versions.set(kind, { ...previous, version: expected })
      check()
    }
    const result = (writes.get(disk) ?? Promise.resolve()).then(async () => {
      check()
      const busy = lock?.(path(kind))
      if (busy?.Get()) throw new Error("Another window is saving. Reload before continuing.")
      busy?.Set(true)
      try { await commit() }
      finally { busy?.Set(false) }
    })
    writes.set(disk, result.catch(() => {}))
    return result
  }
  async function migrate(source: Pick<WorkspaceService, "StatAsync" | "ReadFileAsync" | "DeleteFileAsync">, kinds: (keyof F)[]) {
    for (const kind of kinds) {
      check()
      const file = path(kind)
      const stat = await source.StatAsync(file)
      check()
      if (!stat.exists) continue
      if (stat.isDir) throw new Error("Invalid saved data")
      const original = await source.ReadFileAsync(file)
      check()
      if (original.error || !original.text) throw new Error("Couldn’t read saved data.")
      const data = JSON.parse(original.text)
      if (data?.version !== 1 || !data.sessions || typeof data.sessions !== "object" || Array.isArray(data.sessions)) {
        throw new Error("Invalid saved data")
      }
      if (!Object.hasOwn(data.sessions, session)) continue
      const value = data.sessions[session]
      if (!validate(value, kind)) throw new Error("Invalid saved data")
      const existing = await snapshot(kind)
      if (!existing.saved.version) {
        versions.set(kind, existing.saved)
        await write(kind, value)
      }
      const copy = await snapshot(kind)
      if (!sameVersion(copy.saved.version, capture(value))) {
        if (!existing.saved.version) throw new Error("Couldn’t verify the copy of your saved data.")
        continue
      }
      if (Object.keys(data).length !== 2 || !Object.keys(data.sessions).every(k => Object.hasOwn(copy.sessions, k) &&
          JSON.stringify(copy.sessions[k]) === JSON.stringify(data.sessions[k]))) continue
      const latest = await source.ReadFileAsync(file)
      check()
      if (latest.error || latest.text !== original.text) throw new Error("Saved data changed. Reload before continuing.")
      const removed = await source.DeleteFileAsync(file)
      if (!removed.ok) throw new Error("Couldn’t remove the old copy of your saved data.")
    }
  }
  return { read, write, migrate }
}

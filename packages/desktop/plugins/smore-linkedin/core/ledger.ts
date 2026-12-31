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

export function Folder<F extends object>(disk: Disk, plugin: string, session: string, current: () => boolean,
    validate: (value: F[keyof F], kind: keyof F) => boolean, lock?: (file: string) => StoreValue<boolean>) {
  if (!/^smore-[a-z0-9-]+$/.test(plugin) || !session) throw new Error("Missing session")
  const path = (kind: keyof F) => {
    if (typeof kind !== "string" || !/^[a-z0-9-]+$/.test(kind)) throw new Error("Invalid file")
    return `.opencode/${plugin}-${kind}.json`
  }
  const versions = new Map<keyof F, string>()
  const prefix = `{"version":1,"sessions":{${JSON.stringify(session)}:`
  function check() {
    if (!current()) throw new Error("Session changed")
  }

  async function snapshot(kind: keyof F, known?: string) {
    check()
    const file = path(kind)
    const stat = await disk.StatAsync(file)
    check()
    if (stat.exists === false) return { sessions: {} as Record<string, unknown>, version: "" }
    if (!stat.exists || stat.isDir) throw new Error("Cannot inspect drafts")
    const result = await disk.ReadFileAsync(file)
    check()
    if (result.error || !result.text) throw new Error("Couldn’t read drafts")
    if (known && result.text.length === prefix.length + known.length + 2 && result.text.startsWith(prefix) &&
        result.text.startsWith(known, prefix.length) && result.text.endsWith("}}")) {
      return { sessions: {} as Record<string, unknown>, version: known }
    }
    const data = JSON.parse(result.text)
    if (data?.version !== 1 || !data.sessions || typeof data.sessions !== "object" || Array.isArray(data.sessions)) {
      throw new Error("Unknown file format")
    }
    const sessions: Record<string, unknown> = data.sessions
    return { sessions, version: Object.hasOwn(sessions, session) ? JSON.stringify(sessions[session]) : "" }
  }

  async function read<K extends keyof F>(kind: K, fallback: F[K], remember = true): Promise<F[K]> {
    await writes.get(disk)
    const { sessions, version } = await snapshot(kind)
    if (remember) versions.set(kind, version)
    if (!version) return fallback
    const value = sessions[session] as F[K]
    if (!validate(value, kind)) throw new Error("Invalid saved data")
    return value
  }

  function write<K extends keyof F>(kind: K, value: F[K], verify?: () => void, merge?: (latest: F[K]) => F[K]) {
    const version = JSON.stringify(value)
    async function commit() {
      const file = await snapshot(kind, versions.get(kind))
      if (file.version !== versions.get(kind)) throw new Error("Saved drafts changed. Reload before continuing.")
      const data = merge ? merge(JSON.parse(file.version || version)) : JSON.parse(version)
      if (!validate(data, kind)) throw new Error("Invalid saved data")
      file.sessions[session] = data
      check()
      verify?.()
      const expected = merge ? JSON.stringify(data) : version
      try {
        const contents = Object.keys(file.sessions).length === 1 ? prefix + expected + "}}" : JSON.stringify({ version: 1, sessions: file.sessions })
        const saved = await disk.WriteFileAsync(path(kind), contents, { createDirs: true })
        if (!saved.ok) throw new Error("Couldn’t save changes")
      } catch (error) {
        if (kind !== "settings" || (await snapshot(kind)).version !== expected) throw error
      }
      versions.set(kind, expected)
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
      if (!existing.version) {
        versions.set(kind, "")
        await write(kind, value)
      }
      const copy = await snapshot(kind)
      if (copy.version !== JSON.stringify(value)) {
        if (!existing.version) throw new Error("Couldn’t verify the copy of your saved data.")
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

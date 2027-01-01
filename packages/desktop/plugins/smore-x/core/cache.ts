import type { XList } from "../lists"
import type { ConnectedSender, Context, OutreachQueue } from "../types"

export interface CachedXSnapshot {
  at: number
  lists: XList[]
  queue: OutreachQueue | null
  context: Record<string, Context>
  senders: ConnectedSender[]
}

const maxEntries = 16
const maxAge = 7 * 24 * 3600000

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value))
}

function cacheKey(workspaceId: string, account: string, directory: string) {
  if (!directory) return ""
  const ws = workspaceId.trim() || "local"
  const acc = account.trim() || "local"
  return JSON.stringify([ws, acc, directory])
}

export function XCache() {
  const entries = new Map<string, CachedXSnapshot>()

  function read(workspaceId: string, account: string, directory: string): CachedXSnapshot | undefined {
    const key = cacheKey(workspaceId, account, directory)
    if (!key) return undefined
    const found = entries.get(key)
    if (!found) return undefined
    if (Date.now() - found.at >= maxAge) {
      entries.delete(key)
      return undefined
    }
    entries.delete(key)
    entries.set(key, found)
    return clone(found)
  }

  function write(workspaceId: string, account: string, directory: string, data: Omit<CachedXSnapshot, "at">) {
    const key = cacheKey(workspaceId, account, directory)
    if (!key) return
    entries.delete(key)
    entries.set(key, { at: Date.now(), ...clone(data) })
    while (entries.size > maxEntries) {
      const oldest = entries.keys().next().value
      if (oldest === undefined) break
      entries.delete(oldest)
    }
  }

  function clear(workspaceId?: string, account?: string) {
    if (workspaceId === undefined && account === undefined) {
      entries.clear()
      return
    }
    for (const key of [...entries.keys()]) {
      try {
        const [ws, acc] = JSON.parse(key) as [string, string]
        if ((workspaceId === undefined || ws === (workspaceId.trim() || "local")) &&
            (account === undefined || acc === (account.trim() || "local"))) {
          entries.delete(key)
        }
      } catch {
        entries.delete(key)
      }
    }
  }

  return { read, write, clear, size: () => entries.size }
}

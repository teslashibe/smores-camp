import type { XList } from "../lists"
import type { Context, OutreachQueue } from "../types"

export type Saved = {
  lists: XList[]
  listsRaw: string
  queue: OutreachQueue | null
  queueRaw: string
  context: Record<string, Context>
}

const capacity = 12

export function Cache() {
  const entries = new Map<string, Saved>()
  return {
    key(account: string, workspace: string, directory: string) {
      return JSON.stringify([account, workspace, directory])
    },
    get(key: string) {
      const saved = entries.get(key)
      if (!saved) return undefined
      entries.delete(key)
      entries.set(key, saved)
      return saved
    },
    set(key: string, saved: Saved) {
      entries.delete(key)
      entries.set(key, saved)
      for (const oldest of entries.keys()) {
        if (entries.size <= capacity) break
        entries.delete(oldest)
      }
    },
    drop(key: string) {
      entries.delete(key)
    },
    clear() {
      entries.clear()
    },
  }
}

export type CacheStore = ReturnType<typeof Cache>

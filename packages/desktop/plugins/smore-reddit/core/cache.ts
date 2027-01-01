import type { Benchmarks, Trends, Watchlist } from "../flows"
import type { Item } from "./types"

export interface CachedCommunity {
  at: number
  feed?: Trends
  benchmarks?: Benchmarks
}

export interface CachedTrends {
  at: number
  watching?: Watchlist
  community?: string
  feed?: Trends
  benchmarks?: Benchmarks
}

interface Entry {
  workspace: string
  account: string
  watching?: { at: number; value: Watchlist }
  community?: string
  communities: Map<string, CachedCommunity>
  posts?: { at: number; value: Item[] }
}

function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value))
}

export function RedditCache(now: () => number = Date.now) {
  let activeWorkspace = ""
  const entries = new Map<string, Entry>()

  function syncWorkspace(workspace: string) {
    const normalized = workspace.trim()
    if (!normalized || normalized !== activeWorkspace) {
      entries.clear()
      activeWorkspace = normalized
    }
  }

  function keyOf(workspace: string, account: string) {
    return JSON.stringify([workspace.trim(), account])
  }

  function ensure(workspace: string, account: string) {
    const normalized = workspace.trim()
    if (!normalized) return
    syncWorkspace(normalized)
    const key = keyOf(normalized, account)
    let entry = entries.get(key)
    if (!entry) {
      entry = { workspace: normalized, account, communities: new Map() }
      entries.set(key, entry)
    }
    return entry
  }

  function find(workspace: string, account: string) {
    const normalized = workspace.trim()
    if (!normalized || normalized !== activeWorkspace) return
    return entries.get(keyOf(normalized, account))
  }

  return {
    syncWorkspace,
    clear() {
      entries.clear()
      activeWorkspace = ""
    },
    trends(workspace: string, account: string, community?: string): CachedTrends | undefined {
      const entry = find(workspace, account)
      if (!entry) return
      const target = (community || entry.community || "").trim()
      const saved = target ? entry.communities.get(target.toLowerCase()) : undefined
      if (!entry.watching && !saved) return
      return {
        at: saved?.at ?? entry.watching?.at ?? now(),
        ...(entry.watching ? { watching: copy(entry.watching.value) } : {}),
        ...(target ? { community: target } : {}),
        ...(saved?.feed ? { feed: copy(saved.feed) } : {}),
        ...(saved?.benchmarks ? { benchmarks: copy(saved.benchmarks) } : {}),
      }
    },
    saveWatching(workspace: string, account: string, watching: Watchlist) {
      const entry = ensure(workspace, account)
      if (!entry) return
      const at = now()
      entry.watching = { at, value: copy(watching) }
      const names = new Set(watching.subreddits.map(s => s.name.toLowerCase()))
      for (const name of [...entry.communities.keys()]) {
        if (!names.has(name)) entry.communities.delete(name)
      }
      if (entry.community && !names.has(entry.community.toLowerCase())) entry.community = undefined
    },
    saveCommunity(workspace: string, account: string, community: string, data: { feed?: Trends; benchmarks?: Benchmarks }) {
      const name = community.trim()
      if (!name || (!data.feed && !data.benchmarks)) return
      const entry = ensure(workspace, account)
      if (!entry) return
      const key = name.toLowerCase()
      const prior = entry.communities.get(key)
      entry.community = name
      entry.communities.set(key, {
        at: now(),
        feed: data.feed ? copy(data.feed) : prior?.feed,
        benchmarks: data.benchmarks ? copy(data.benchmarks) : prior?.benchmarks,
      })
    },
    posts(workspace: string, account: string): { at: number; value: Item[] } | undefined {
      const saved = find(workspace, account)?.posts
      if (!saved) return
      return { at: saved.at, value: copy(saved.value) }
    },
    savePosts(workspace: string, account: string, items: readonly Item[]) {
      const entry = ensure(workspace, account)
      if (!entry) return
      entry.posts = { at: now(), value: copy(items.filter(item => item.fields.action !== "reply")) }
    },
  }
}

export type RedditCacheStore = ReturnType<typeof RedditCache>

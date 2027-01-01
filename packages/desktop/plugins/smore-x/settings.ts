import type { XList } from "./lists"

export interface Settings {
  learning: boolean
  threshold: number
  cadence: XList["cadence"]
  maxPostsPerTick: number
}

export const defaults: Settings = { learning: true, threshold: 100, cadence: "off", maxPostsPerTick: 25 }

export function settings(input: Settings): Settings {
  if (!Number.isSafeInteger(input.threshold) || input.threshold < 1)
    throw new Error("Enter a whole number of confirmed replies, at least 1.")
  if (!Number.isSafeInteger(input.maxPostsPerTick) || input.maxPostsPerTick < 1 || input.maxPostsPerTick > 100)
    throw new Error("Enter a whole number from 1 to 100 for posts per tick.")
  if (typeof input.learning !== "boolean" || (input.cadence !== "off" && input.cadence !== "hourly"))
    throw new Error("Check the learning and auto-tick settings.")
  return { learning: input.learning, threshold: input.threshold, cadence: input.cadence, maxPostsPerTick: input.maxPostsPerTick }
}

export function preferences(store: StoreService) {
  const saved = store.Value("settings", defaults)
  const ticking = store.Memory<{ folder: string; account: string; list: string; id: string; until: number }[]>("ticking", [])
  return {
    read(): Settings {
      try { return settings(saved.Get()) }
      catch { return { ...defaults, learning: false } }
    },
    save(value: Settings) { saved.Set(settings(value)) },
    changed: saved.Changed,
    beginTick(folder: string, account: string, list: XList, id: string) {
      const active = ticking.Get().filter(t => t.until > Date.now())
      if (active.some(t => t.folder === folder && t.list === list.id)) throw new Error("Tick in progress")
      ticking.Set([...active, { folder, account, list: list.id, id, until: Date.now() + 300000 }])
      const current = () => ticking.Get().some(t => t.id === id && t.until > Date.now())
      return {
        current,
        finish() {
          ticking.Set(ticking.Get().filter(t => t.id !== id))
        },
      }
    },
    stopAccount(account?: string) {
      ticking.Set(account === undefined ? [] : ticking.Get().filter(t => t.account !== account))
    },
  }
}

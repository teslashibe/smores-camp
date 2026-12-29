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
  const hourly = store.Value<string[]>("hourly", [])
  const ticking = store.Memory<{ folder: string; list: string; id: string; until: number }[]>("ticking", [])
  const key = (folder: string, account: string, list: XList) =>
    JSON.stringify([folder, account, list.id, list.name, list.queries, list.lastTickedAt])
  const permissions = () => {
    const saved = hourly.Get()
    return Array.isArray(saved) && saved.every(k => typeof k === "string") ? saved : []
  }
  function authorize(folder: string, account: string, list: XList, enable: boolean) {
    const next = permissions().filter(value => {
      try {
        const [dir, user, id] = JSON.parse(value)
        return folder !== dir || account !== user || list.id !== id
      } catch { return false }
    })
    if (enable && account && list.cadence === "hourly") next.push(key(folder, account, list))
    hourly.Set(next)
  }
  const enabled = (folder: string, account: string, list: XList) =>
    !!account && list.cadence === "hourly" && permissions().includes(key(folder, account, list))
  return {
    read(): Settings {
      try { return settings(saved.Get()) }
      catch { return { ...defaults, learning: false } }
    },
    save(value: Settings) { saved.Set(settings(value)) },
    changed: saved.Changed,
    enabled,
    authorize(folder: string, account: string, list: XList, enable: boolean) {
      ticking.Set(ticking.Get().filter(t => t.folder !== folder || t.list !== list.id))
      authorize(folder, account, list, enable)
    },
    beginTick(folder: string, account: string, list: XList, id: string) {
      const active = ticking.Get().filter(t => t.until > Date.now())
      if (active.some(t => t.folder === folder && t.list === list.id)) throw new Error("Tick in progress")
      const resume = enabled(folder, account, list)
      ticking.Set([...active, { folder, list: list.id, id, until: Date.now() + 300000 }])
      if (resume) authorize(folder, account, list, false)
      const current = () => ticking.Get().some(t => t.id === id && t.until > Date.now())
      return {
        current,
        finish(updated?: XList) {
          if (current() && updated && resume) authorize(folder, account, updated, true)
          ticking.Set(ticking.Get().filter(t => t.id !== id))
        },
      }
    },
    stopAll() { ticking.Set([]); hourly.Set([]) },
  }
}

export type Saved<T> = { at: number; value: T }
export const savedCaption = "Showing saved data · Refresh for updates"
export const checkingCaption = "Showing saved data · Checking for updates"

export function Cache<T>(workspace: string, account: string, limit = 12) {
  let scope = JSON.stringify([workspace, account])
  let entries = new Map<string, Saved<T>>()
  function align(next: string) {
    if (next === scope) return false
    scope = next
    entries = new Map()
    return true
  }
  return {
    get scope() { return scope },
    saved(key: string): Saved<T> | undefined {
      return entries.get(key)
    },
    keep(key: string, value: T, now = Date.now()) {
      entries.delete(key)
      entries.set(key, { at: now, value })
      while (entries.size > limit) entries.delete(entries.keys().next().value as string)
    },
    drop(key: string) {
      entries.delete(key)
    },
    rebind(workspace: string, account: string) {
      return align(JSON.stringify([workspace, account]))
    },
    clear() {
      entries = new Map()
    },
  }
}

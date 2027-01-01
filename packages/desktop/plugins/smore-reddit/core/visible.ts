import type { Filter, Item } from "./types"

export function visible(items: readonly Item[], filter: Filter) {
  return items.filter(item => {
    if (filter === "Replied") return item.state === "sent"
    if (filter === "Skipped") return item.state === "skipped"
    if (filter === "New") return item.state === "pending"
    return true
  }).sort((a, b) => b.timestamp - a.timestamp)
}

export function filterCounts(items: readonly Item[]): Record<Filter, number> {
  let pending = 0
  let replied = 0
  let skipped = 0
  for (const item of items) {
    if (item.state === "pending") pending++
    else if (item.state === "sent") replied++
    else if (item.state === "skipped") skipped++
  }
  return { New: pending, Replied: replied, Skipped: skipped, All: items.length }
}

import type { Adapter, Contract, Item, Receipt, Settings } from "./types"

export function locked(item: Item) {
  return !!item.approval || item.state !== "pending"
}

export function skip(item: Item) {
  if (!locked(item)) item.state = "skipped"
}

export function reconcile(item: Item, answer: Receipt) {
  if (!item.approval || !["checking", "queued", "submitted"].includes(item.state)) return
  if (!answer || !["checking", "queued", "submitted", "sent", "blocked"].includes(answer.state)) return
  if (item.receiptId && item.receiptId !== answer.receiptId) return
  if (answer.state === "sent" && !answer.receiptId?.trim()) return
  if (answer.state === "queued" && item.state === "submitted") return
  item.state = answer.state
  item.receiptId = answer.receiptId ?? item.receiptId
  item.detail = answer.detail
}

export function Guard(api: Contract, adapter: Adapter, save: () => Promise<void>, current: () => boolean) {
  const reviewing = new Set<string>()
  async function send(item: Item, settings: Settings,
                      confirm: (preview: string, parts: { notice?: string; exact: string }) => Promise<boolean>) {
    if (!current() || locked(item) || reviewing.has(item.id)) return
    if (!item.body.trim()) return "Write a message first."
    reviewing.add(item.id)
    const before = JSON.stringify(item)
    const unchanged = () => current() && !locked(item) && before === JSON.stringify(item)
    try {
      await api.tools()
      if (!unchanged()) return
      const review = await adapter.validate(api, item, settings)
      if (typeof review === "string") return review
      if (!unchanged()) return
      const exact = adapter.preview(item)
      if (!exact.includes(item.body) || !exact.includes(item.title)) return "Check the recipient and full message."
      const options = review?.options && { ...review.options }
      const preview = review ? `${review.notice}\n\n${exact}` : exact
      if (!await confirm(preview, { notice: review?.notice, exact })) return
      if (!unchanged() || exact !== adapter.preview(item)) return "The draft changed. Review it again."
      const key = adapter.idempotencyKey?.(item) ??
        `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`
      if (!/^[A-Za-z0-9._:-]{1,128}$/.test(key) || !unchanged()) return "Check the destination before sending."
      delete item.suggestion
      delete item.detail
      item.approval = { key, preview, body: item.body }
      if (options) item.approval.options = options
      item.state = "checking"
      const approved = JSON.stringify(item)
      await save()
      if (!current() || approved !== JSON.stringify(item)) return
      try {
        const answer = await adapter.dispatch(api, JSON.parse(approved), key)
        if (current()) reconcile(item, answer)
      } catch {
        item.detail = "Delivery is uncertain. Check the receipt before taking any other action."
      }
      if (current()) await save()
    } finally {
      reviewing.delete(item.id)
    }
  }

  async function withdraw(item: Item, confirm: (preview: string) => Promise<boolean>) {
    if (!current() || !adapter.withdraw || item.fields.withdraw !== "true" || item.state !== "sent" ||
        !item.approval || !item.receiptId || item.withdrawal || reviewing.has(item.id)) return
    const before = JSON.stringify(item)
    reviewing.add(item.id)
    try {
      if (!await confirm(item.approval.preview) || !current() || before !== JSON.stringify(item)) return
      item.withdrawal = "Withdrawal is uncertain. Check the original invitation before taking any other action."
      await save()
      if (!current()) return
      const result = await adapter.withdraw(api, JSON.parse(before), item.approval.key + ":withdraw")
      if (!current()) return
      item.withdrawal = result
      await save()
    } finally { reviewing.delete(item.id) }
  }
  return { send, withdraw }
}

import { applySequence, reconcileEnrollment, reconcileSequence, reviewEnrollment, reviewSequence, senderFor, submitEnrollment } from "../adapter"
import { classifyRefusal, conversationName, dispatchReply, listConversations, pollReply, reviewReply } from "../inbox"
import { Refusal } from "./contract"
import type { Contract, Receipt } from "./types"
import { lockActivation, lockReply, lockRows, pendingReply, settleRows, type Activation, type Card, type QueueStore, type Reply } from "./queue"
import { noPersonalMessage, policySummary, sequenceSummary, type Panel } from "./panel"

export function Approvals(api: Contract, panel: Panel, store: ReturnType<typeof QueueStore>, random: () => string,
    current: () => boolean, decide: (title: string, exact: string, accept: string, notice: string) => Promise<boolean>) {
  const updated = () => new Error("The sender or approval changed. Review it again.")
  const canLearn = () => panel.settings.learningEnabled && panel.sender?.confirmed_linkedin_sends_count !== undefined
  const active = (id: string, urn: string, learning = canLearn()) => {
    if (!current() || !store.available || id !== panel.sender?.connection_id || urn !== panel.sender?.member_urn ||
        !panel.sender.can_send || learning !== canLearn()) throw updated()
  }
  const keys = () => `li:${random()}`
  const consent = (enabled: boolean) => enabled ? "Use the exact text for learning only after confirmed delivery." : "Learning is off."

  async function enroll(cards: Card[]) {
    const sender = panel.sender
    const learning = canLearn()
    if (!sender || !cards.length || cards.some(c => c.state !== "new" || c.connection_id !== sender.connection_id)) throw updated()
    const id = sender.connection_id
    const review = await reviewEnrollment(api, id, cards, { learning })
    active(id, review.sender.member_urn, learning)
    if (!review.rows.length) {
      await store.update(q => {
        const skip = new Set(review.skipped.map(r => r.row_id))
        for (const card of q.cards) if (skip.has(card.row_id) && card.state === "new") {
          card.state = "skipped"
          card.detail = "Already in LinkedIn People."
        }
      })
      panel.message = "These people are already in LinkedIn outreach."
      return
    }
    const exact = [
      `From ${review.sender.display_name} · ${review.sender.member_urn}`,
      `${review.rows.length} ${review.rows.length === 1 ? "recipient" : "recipients"} · ${review.campaign.name}\n${policySummary(review.policy)}`,
      `Track until ${review.track_until}. Personal message delay: ${review.campaign.follow_up_delay_seconds} seconds after acceptance.`,
      ...review.rows.map(c => [
        `${c.name} · ${c.profile_url}`,
        c.first_name ? `Add to workspace contacts if new: ${c.first_name} · ${c.company}` : "",
        `Invite note\n${c.invitation_note}\nAfter acceptance\n${c.first_message || noPersonalMessage}`,
      ].filter(Boolean).join("\n")),
      ...review.skipped.map(c => `Skip ${c.name} · ${c.profile_url} (already present)`),
    ].join("\n\n")
    if (!await decide("Review & enroll", exact, `Enroll ${review.rows.length}`, consent(learning))) return
    active(id, review.sender.member_urn, learning)
    const results = await submitEnrollment(api, review, keys(), (key, request) => store.update(q => {
      active(id, review.sender.member_urn, learning)
      lockRows(q, key, request, review.sender.member_urn)
    }), (key, rows) => store.update(q => settleRows(q, key, rows)))
    if (review.skipped.length) {
      const skip = new Set(review.skipped.map(c => c.row_id))
      await store.update(q => {
        for (const card of q.cards) if (skip.has(card.row_id) && card.state === "new") {
          card.state = "skipped"
          card.detail = "Already in LinkedIn People."
        }
      })
    }
    const n = results.filter(r => r.state === "enrolled").length
    panel.message = `${n} enrolled. ${results.find(r => r.state === "checking" || r.state === "blocked")?.detail ?? "See All for details."}`
    panel.filter = "All"
  }

  async function activate(card: Activation) {
    active(card.sender, card.review.sender.member_urn)
    if (card.state !== "new" || store.value.activations.some(a => a.sender === card.sender && a.state === "checking")) throw updated()
    const review = await reviewSequence(api, card.sender, card.review)
    if (JSON.stringify(review) !== JSON.stringify(card.review)) throw updated()
    const exact = `From ${review.sender.display_name} · ${review.sender.member_urn}\nRevision ${card.revision}\n\n${sequenceSummary(card)}`
    if (!await decide("Activate this sequence?", exact, "Approve sequence",
      "S’more schedules the approved steps, keeps account exceptions and stops on reply.")) return
    active(card.sender, review.sender.member_urn)
    const result = await applySequence(api, review, keys(), (key, request) => store.update(q => {
      active(card.sender, review.sender.member_urn)
      lockActivation(q, card, key, request)
    }))
    await store.update(q => {
      const entry = q.activations.find(a => a.sender === card.sender && a.revision === card.revision)
      if (!entry || entry.state !== "checking") throw updated()
      Object.assign(entry, result)
    })
    panel.message = result.detail
  }

  async function settle(key: string, receipt: Receipt) {
    await store.update(q => {
      const reply = q.replies.find(r => r.key === key)
      if (!reply || ["sent", "blocked"].includes(reply.receipt.state) ||
          (reply.receipt.runId && reply.receipt.runId !== receipt.runId) ||
          (reply.receipt.receiptId && reply.receipt.receiptId !== receipt.receiptId)) throw updated()
      reply.receipt = receipt
    })
  }

  async function poll(reply: Reply) {
    const { key, args, receipt } = reply
    if (!receipt.receiptId || ["sent", "blocked"].includes(receipt.state)) return
    const result = await pollReply(api, receipt.receiptId, args, receipt.runId)
    await settle(key, result)
    return result
  }

  async function send() {
    const { selected, thread, sender } = panel
    const learning = canLearn()
    if (!selected || !thread || !sender || pendingReply(store.value, sender.connection_id, thread.conversation_urn)) throw updated()
    const args = reviewReply(sender, thread, panel.reply.Text(), learning)
    const exact = `From ${sender.display_name} · ${sender.member_urn}\nTo ${conversationName(selected)} · ${selected.recipient_urn}\n\n${args.body}`
    if (!await decide(args.additional_message ? "Send a follow-up?" : "Send this reply?", exact,
      args.additional_message ? "Send follow-up" : "Send reply", consent(learning))) return
    active(sender.connection_id, sender.member_urn, learning)
    const confirmed = await senderFor(api, sender.connection_id)
    active(sender.connection_id, confirmed.member_urn, learning)
    if (confirmed.member_urn !== sender.member_urn || confirmed.display_name !== sender.display_name ||
        thread !== panel.thread || args.body !== panel.reply.Text() || selected !== panel.selected) throw updated()
    const inbox = await listConversations(api, sender.member_urn)
    active(sender.connection_id, sender.member_urn, learning)
    if (thread !== panel.thread || args.body !== panel.reply.Text() || selected !== panel.selected) throw updated()
    const latest = inbox.find(row => row.urn === args.conversation_urn && row.recipient_urn === selected.recipient_urn)
    const anchor = thread.messages.at(-1)
    const last = latest?.last_message
    if (latest?.pending?.some(message => message.state === "send_unknown")) {
      panel.conversations = inbox
      panel.selected = latest
      panel.thread = { ...thread, deliveryUncertain: true }
      throw new Refusal("send_unknown")
    }
    if (!last || !anchor || conversationName(latest) !== conversationName(selected) || last.urn !== anchor.urn ||
        last.conversation_urn !== args.conversation_urn || last.recipient_urn !== selected.recipient_urn ||
        last.direction !== anchor.direction || last.sender_urn !== anchor.sender_urn || last.kind !== anchor.kind ||
        last.provenance === "invitation" || last.body !== anchor.body) throw new Refusal("conversation_changed")
    const key = keys()
    await store.update(q => lockReply(q, key, args))
    active(sender.connection_id, sender.member_urn, learning)
    let result: Receipt
    try {
      result = await dispatchReply(api, args, key)
    } catch (e) {
      const detail = classifyRefusal(e)
      if (detail) await settle(key, { state: "blocked", detail })
      throw e
    }
    await settle(key, result)
    panel.reply.SetText("")
    const pending = store.value.replies.find(r => r.key === key)
    if (pending?.receipt.receiptId) result = await poll(pending) ?? result
    panel.message = result.detail || (result.state === "sent" ? "Delivered." : "Checking delivery. No need to send again.")
  }

  async function check(id: string) {
    for (const entry of store.value.enrollments) {
      if (entry.request.connection_id !== id || !store.value.cards.some(c => c.key === entry.key && c.state === "checking")) continue
      const rows = await reconcileEnrollment(api, entry.request, entry.sender_urn)
      await store.update(q => settleRows(q, entry.key, rows))
    }
    for (const a of store.value.activations) {
      if (a.sender !== id || a.state !== "checking" || !a.request) continue
      const result = await reconcileSequence(api, a.request, a.review.sender)
      await store.update(q => {
        const entry = q.activations.find(row => row.key === a.key && row.state === "checking")
        if (entry) Object.assign(entry, result)
      })
    }
    for (const reply of store.value.replies) {
      if (reply.args.connection_id === id) await poll(reply)
    }
  }
  return { enroll, activate, send, check }
}

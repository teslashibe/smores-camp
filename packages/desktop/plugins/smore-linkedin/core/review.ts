import { applySequence, readSender, reconcileEnrollment, reconcileSequence, reviewEnrollment, reviewSequence, submitEnrollment, temporaryRefusal, workspaceCampaigns, type Sender } from "../adapter"
import { classifyRefusal, conversationName, dispatchReply, listConversations, pollReply, reviewReply, sameMessage } from "../inbox"
import { Refusal } from "./contract"
import type { Contract, Dispatch, Receipt } from "./types"
import { activationBlocked, lockActivation, lockReply, lockRows, needsAccountCheck, pendingReply, record, releaseUnsent, sameSender, settleRows, type Activation, type Card, type Edit, type QueueStore, type Reply, type Settle } from "./queue"
import { noPersonalMessage, policySummary, sequenceSummary, type Panel } from "./panel"

export function Approvals(api: Contract, panel: Panel, store: ReturnType<typeof QueueStore>, random: () => string,
    revision: () => number | undefined, decide: (title: string, exact: string, accept: string, notice: string) => Promise<boolean>,
    availability: () => number, verifyLearning: () => Promise<void>) {
  const updated = () => new Error("The sender or approval changed. Review it again.")
  type Lock = (key: string, edit: Edit) => Promise<void>
  function submission<T>(verify: () => void, work: (lock: Lock, save: Settle, dispatch: Dispatch) => Promise<T>) {
    return store.reserve(async settle => {
      let key: string | undefined
      let sent = false
      const lock: Lock = (id, edit) => store.update(edit, undefined, () => { key = id; sent = false })
      const dispatch: Dispatch = {
        receipt: true,
        start() {
          if (!key || sent) throw updated()
          verify()
          sent = true
        },
        unauthorized() { sent = false },
      }
      const save = (edit: Edit) => {
        if (!sent) throw new Refusal("approval_changed")
        return settle(edit)
      }
      try { return await work(lock, save, dispatch) }
      finally {
        const unsent = key
        if (unsent && !sent) await settle(q => releaseUnsent(q, unsent))
      }
    })
  }
  function approval(sender: Sender, unchanged = () => true) {
    const before = revision()
    const version = availability()
    const enabled = panel.settings.learningEnabled && panel.sender?.confirmed_linkedin_sends_count !== undefined
    const eligible = () => enabled && version === availability() && panel.settings.learningEnabled &&
      panel.sender?.confirmed_linkedin_sends_count !== undefined
    let personalRequest = false
    function active(account = sender) {
      if (before === undefined || before !== revision() || !store.available || !unchanged() ||
          account.connection_id !== sender.connection_id || account.member_urn !== sender.member_urn ||
          account.display_name !== sender.display_name || sender.connection_id !== panel.sender?.connection_id ||
          sender.member_urn !== panel.sender.member_urn || sender.display_name !== panel.sender.display_name) throw updated()
    }
    async function verify() {
      const latest = await readSender(api, sender.connection_id)
      active(latest.sender)
      return latest.learningAvailable
    }
    async function beforeSend(personal: boolean, recheck?: () => Promise<void>) {
      try {
        personalRequest = personal
        active()
        const available = await verify()
        if (personal && (!available || !eligible())) throw updated()
        await recheck?.()
        if (personal) {
          await verifyLearning()
          if (!eligible()) throw updated()
        }
        active()
      } catch {
        throw new Refusal("approval_changed")
      }
    }
    active()
    function start() {
      active()
      if (personalRequest && !eligible()) throw updated()
    }
    return { active, verify, beforeSend, enabled, eligible, start }
  }
  const keys = () => `li:${random()}`
  const consent = (enabled: boolean) => enabled ? "Use the exact text for learning only after confirmed delivery." : "Learning is off."

  async function enroll(cards: Card[]) {
    const sender = panel.sender
    if (!sender || !cards.length || cards.some(c => c.state !== "new" || c.crm === "Unqualified" || c.connection_id !== sender.connection_id)) throw updated()
    const { active, beforeSend, enabled, eligible, start } = approval(sender)
    const id = sender.connection_id
    const first = cards[0]
    if (cards.some(c => c.list?.id !== first.list?.id || (c.list && c.list.member !== sender.member_urn) ||
        c.campaign?.id !== first.campaign?.id || c.campaign?.name !== first.campaign?.name ||
        c.pendingCampaign !== first.pendingCampaign)) {
      throw new Error("Choose one lead list and campaign before reviewing.")
    }
    if (cards.some(c => c.creationKey)) throw new Error("Check the pending workspace campaign in Lists before enrolling.")
    const matches = first.pendingCampaign ? (await workspaceCampaigns(api)).filter(c => c.name === first.pendingCampaign) : []
    if (matches.length > 1) throw new Error("Choose a specific campaign in Lists. Several campaigns have this name.")
    const workspaceCampaign = first.campaign ?? matches[0]
    active()
    const review = await reviewEnrollment(api, id, cards, { learning: enabled, workspaceCampaign })
    active(review.sender)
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
      ...(first.list ? [`List: ${first.list.name}`] : []),
      ...(review.workspaceCampaign ? [`Workspace campaign: ${review.workspaceCampaign.name} · ${review.workspaceCampaign.id}`] :
        first.pendingCampaign ? [`Local campaign: ${first.pendingCampaign}\nAccount campaign only. No workspace campaign will be created.`] : ["Account campaign only"]),
      `${review.rows.length} ${review.rows.length === 1 ? "recipient" : "recipients"} · ${review.campaign.name}\n${policySummary(review.policy)}`,
      `Track until ${review.track_until}. Personal message delay: ${review.campaign.follow_up_delay_seconds} seconds after acceptance.`,
      ...review.rows.map(c => [
        `${c.name} · ${c.profile_url}`,
        c.first_name ? `Add to workspace contacts if new: ${c.first_name} · ${c.company}` : "",
        `Invite note\n${c.invitation_note}\nAfter acceptance\n${c.first_message || noPersonalMessage}`,
      ].filter(Boolean).join("\n")),
      ...review.skipped.map(c => `Skip ${c.name} · ${c.profile_url} (already present)`),
    ].join("\n\n")
    if (enabled) await verifyLearning()
    if (!await decide("Review & enroll", exact, `Enroll ${review.rows.length}`, consent(review.learning && eligible()))) return
    active()
    if (enabled) await verifyLearning()
    const results = await submission(start, (lock, save, dispatch) => submitEnrollment(api, review, keys(), async (key, request) => {
      const personal = Array.isArray(request.rows) && request.rows.some(row => record(row) && row.voice_confirmation === true)
      if (personal) await verifyLearning()
      await lock(key, q => {
        active()
        if (personal && !eligible()) throw updated()
        const expected = new Map(cards.map(c => [c.row_id, c]))
        const ids = new Set(Array.isArray(request.rows) ? request.rows.map(row => row.row_id) : [])
        for (const saved of q.cards) if (ids.has(saved.row_id)) {
          if (JSON.stringify(saved) !== JSON.stringify(expected.get(saved.row_id))) throw updated()
          if (saved.pendingCampaign) {
            saved.campaign = review.workspaceCampaign
            delete saved.pendingCampaign
          }
        }
        lockRows(q, key, request, review.sender.member_urn)
      })
    }, (key, rows) => save(q => settleRows(q, key, rows)), eligible, (_, _retry, personal) => beforeSend(personal), dispatch))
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
    const { active, beforeSend } = approval(card.review.sender, () => !store.locks?.sequence(card.review.sender.member_urn, card.revision))
    if (card.state !== "new" || activationBlocked(store.value, card, temporaryRefusal)) throw updated()
    const review = await reviewSequence(api, card.sender, card.review)
    if (JSON.stringify(review) !== JSON.stringify(card.review)) throw updated()
    active(review.sender)
    const exact = `From ${review.sender.display_name} · ${review.sender.member_urn}\nRevision ${card.revision}\n\n${sequenceSummary(card)}`
    if (!await decide("Activate this sequence?", exact, "Approve sequence",
      "S’more schedules the approved steps, keeps account exceptions and stops on reply.")) return
    active()
    const key = keys()
    const outcome = await submission(active, async (lock, save, dispatch) => {
      const result = await applySequence(api, review, key, (id, request) => lock(id, q => {
        active()
        lockActivation(q, card, id, request, temporaryRefusal)
      }), () => beforeSend(false), dispatch)
      await save(q => {
        const entry = q.activations.find(a => a.key === key)
        if (!entry || entry.state !== "checking") throw updated()
        Object.assign(entry, result)
      })
      return result
    })
    panel.message = outcome.detail
    if (outcome.conflictRevision !== undefined) {
      const saved = store.value.activations.find(a => a.key === key)
      if (saved) {
        await checkActivation(saved)
        panel.message = store.value.activations.find(a => a.key === key)?.detail ?? outcome.detail
      }
    }
  }

  async function settle(save: Settle, key: string, receipt: Receipt) {
    await save(q => {
      const reply = q.replies.find(r => r.key === key)
      if (!reply || ["sent", "blocked"].includes(reply.receipt.state) ||
          (reply.receipt.runId && reply.receipt.runId !== receipt.runId) ||
          (reply.receipt.receiptId && reply.receipt.receiptId !== receipt.receiptId)) throw updated()
      reply.receipt = receipt
    })
  }

  const polling = new Set<string>()
  async function poll(reply: Reply) {
    const { key, args, receipt } = reply
    if (!receipt.receiptId || ["sent", "blocked"].includes(receipt.state) || polling.has(key)) return
    polling.add(key)
    try {
      const id = receipt.receiptId
      return await store.reserve(async save => {
        const result = await pollReply(api, id, args, receipt.runId, { start() {}, receipt: true })
        await settle(save, key, result)
        return result
      })
    } finally { polling.delete(key) }
  }

  async function send() {
    const { selected, thread, sender } = panel
    if (!selected || !thread || !sender || pendingReply(store.value, sender.connection_id, thread.conversation_urn, sender.member_urn)) throw updated()
    const preview = reviewReply(sender, thread, panel.reply.Text())
    const { active, verify, beforeSend, enabled, eligible, start } = approval(sender, () =>
      thread === panel.thread && preview.body === panel.reply.Text() && selected === panel.selected &&
      !store.locks?.reply(sender.member_urn, thread.conversation_urn, thread.newest_urn))
    if (enabled) await verifyLearning()
    const optedIn = enabled && await verify() && eligible()
    const exact = `From ${sender.display_name} · ${sender.member_urn}\nTo ${conversationName(selected)} · ${selected.recipient_urn}\n\n${preview.body}`
    if (!await decide(preview.additional_message ? "Send a follow-up?" : "Send this reply?", exact,
      preview.additional_message ? "Send follow-up" : "Send reply", consent(optedIn))) return
    active()
    if (enabled) await verifyLearning()
    const available = await verify()
    const args = optedIn && available && eligible() ? reviewReply(sender, thread, preview.body, true) : preview
    const anchor = thread.messages.at(-1)
    const checkConversation = async () => {
      const inbox = await listConversations(api, sender.member_urn, { start })
      active()
      const latest = inbox.find(row => row.urn === args.conversation_urn && row.recipient_urn === selected.recipient_urn)
      const last = latest?.last_message
      if (latest?.pending?.some(message => message.state === "send_unknown")) {
        panel.conversations = inbox
        panel.selected = latest
        panel.thread = { ...thread, deliveryUncertain: true }
        throw new Refusal("send_unknown")
      }
      if (!last || conversationName(latest) !== conversationName(selected) || !sameMessage(last, anchor) ||
          last.conversation_urn !== args.conversation_urn || last.recipient_urn !== selected.recipient_urn ||
          last.urn === latest.invitation_context?.provider_message_urn) {
        panel.thread = undefined
        throw new Refusal("conversation_changed")
      }
    }
    await checkConversation()
    const key = keys()
    if (args.voice_confirmation) await verifyLearning()
    let result = await submission(start, async (lock, save, dispatch) => {
      await lock(key, q => {
        active()
        if (args.voice_confirmation && !eligible()) throw updated()
        lockReply(q, key, args, sender.member_urn)
      })
      let receipt: Receipt
      let withheld: unknown
      try {
        receipt = await dispatchReply(api, args, key, () => beforeSend(!!args.voice_confirmation, async () => {
          try { await checkConversation() }
          catch (error) { withheld = error; throw error }
        }), dispatch)
      } catch (e) {
        if (withheld) throw withheld
        if (panel.thread === thread && e instanceof Refusal && (e.code === "conversation_changed" || e.code === "activity_conflict")) {
          panel.thread = undefined
          panel.reply.SetText("")
        }
        const detail = classifyRefusal(e)
        if (detail) await settle(save, key, { state: "blocked", detail })
        throw e
      }
      await settle(save, key, receipt)
      return receipt
    })
    if (panel.thread === thread) panel.reply.SetText("")
    const pending = store.value.replies.find(r => r.key === key)
    if (pending?.receipt.receiptId) result = await poll(pending) ?? result
    panel.message = result.detail || (result.state === "sent" ? "Delivered." : "Checking delivery. No need to send again.")
  }

  async function checkReplies(sender: Sender) {
    const pending = store.value.replies.filter(r => r.receipt.receiptId && !["sent", "blocked"].includes(r.receipt.state) &&
      (r.sender_urn ? r.sender_urn === sender.member_urn : r.args.connection_id === sender.connection_id ||
        (panel.thread?.sender_urn === sender.member_urn && r.args.conversation_urn === panel.thread.conversation_urn)))
    const results = await Promise.allSettled(pending.map(poll))
    for (const result of results) if (result.status === "rejected") throw result.reason
  }

  const checking = new Set<string>()
  async function check(sender: Sender) {
    const key = JSON.stringify([sender.member_urn, sender.connection_id, revision()])
    if (checking.has(key)) return
    checking.add(key)
    try { await reconcile(sender) }
    finally { checking.delete(key) }
  }
  async function checkActivation(a: Activation, sender = a.review.sender) {
    const before = revision()
    const current = () => before !== undefined && before === revision() && sameSender(sender, panel.sender)
    const changed = needsAccountCheck(a, sender)
    if ((!changed && a.state !== "checking") || !a.request || !current()) return
    const superseded = (rows: Activation[]) => changed && rows.some(row => row.key !== a.key &&
      row.review.sender.member_urn === sender.member_urn && (row.state === "checking" || row.revision > a.revision ||
        row.revision === a.revision && row.state !== "new" && !temporaryRefusal(row)))
    if (superseded(store.value.activations)) return
    const result = await reconcileSequence(api, a.request, a.review.sender, changed ? 0 : a.conflictRevision, sender)
    if (!current()) return
    await store.update(q => {
      const entry = q.activations.find(row => row.key === a.key)
      if (!entry || JSON.stringify(entry) !== JSON.stringify(a) || superseded(q.activations) ||
          (!changed && result.state === "checking")) return
      delete entry.conflictRevision
      delete entry.restage
      delete entry.offConnection
      Object.assign(entry, result)
      if (result.restage) entry.offConnection = sender.connection_id
    }, () => { if (!current()) throw updated() })
  }
  async function reconcile(sender: Sender) {
    const { enrollments, cards, activations } = store.value
    const pending = new Set(cards.filter(c => c.state === "checking").map(c => c.key))
    for (const entry of enrollments) {
      if (entry.request.connection_id !== sender.connection_id || !pending.has(entry.key)) continue
      const rows = await reconcileEnrollment(api, entry.request, entry.sender_urn)
      await store.settle(q => settleRows(q, entry.key, rows))
    }
    for (const a of activations) if (a.review.sender.member_urn === sender.member_urn) await checkActivation(a, sender)
  }
  return { enroll, activate, send, check, checkReplies }
}

import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import type { BeforeSend, Blueprint, Contract as API, Dispatch, Teammate } from "./types"
import { Grant, loopback, origin, workspaceTitle, type CampAccount } from "./grant"
import { Transport } from "./transport"
import { Contract, Refusal } from "./contract"
import { Folder } from "./ledger"
import { OllieFolder, pendingTargeting } from "./ollieFolder"
import { Tick } from "./tick"
import { Voice } from "./voice"
import { Settings, allowed } from "./settings"
import { Tokens, tokens } from "./tokens"
import { Relay, type Target } from "./chat"
import { activationBlocked, blank, blockedReply, LocalQueues, pendingReply, QueueStore, sameSender, text, validFile, type Files, type ICP } from "./queue"
import { Approvals } from "./review"
import { LinkedInView } from "./linkedInView"
import type { Action, Filter, Panel, SenderChoice, Tab } from "./panel"
import { citedSignal, rank, temporaryRefusal, validateLead, type Policy } from "../adapter"
import { classifyRefusal, conversationKey, conversationName, inboxCounts, listConversations, markConversation, readThread,
  refreshInbox, replyMode, sameAnchor, sameMessage, type Conversation, type InboxFilter, type Message } from "../inbox"

type SetupCode = "signed_out" | "checking" | "no_sender" | "connected"
type SetupStatus = { state: "ready" | "needs_setup" | "checking"; code: SetupCode; summary: string; workspaceId?: string }

interface Team {
  register(teammate: Teammate): string
  unregister(handle: string): void
  setBadge(handle: string, count: number): void
  setSetup?(handle: string, status: SetupStatus): boolean
}

function hasConnectedLinkedInSender(rows: unknown) {
  return Array.isArray(rows) && rows.some(row => row?.status === "connected" && text(row.connection_id) && text(row.member_urn))
}

function teammate(live: Live<Team>, descriptor: Teammate) {
  let bound: { team: Team; handle: string } | undefined
  let count = 0
  let latest: SetupStatus | undefined
  let applied: SetupStatus | undefined
  let disposed = false
  function unbind() {
    try { if (bound) bound.team.unregister(bound.handle) } catch {}
    bound = undefined
    applied = undefined
  }
  function pushSetup() {
    if (!bound || !latest) return
    try {
      const ok = bound.team.setSetup ? bound.team.setSetup(bound.handle, latest) !== false : true
      applied = ok ? latest : undefined
    } catch (error) {
      console.warn("smore-linkedin: camp.teammates setSetup failed:", error)
      unbind()
    }
  }
  function bind() {
    if (disposed) return
    unbind()
    const team = live.Get()
    if (!team) return
    try {
      bound = { team, handle: team.register(descriptor) }
      team.setBadge(bound.handle, count)
      pushSetup()
    } catch (error) {
      console.warn("smore-linkedin: camp.teammates registration failed:", error)
      unbind()
    }
  }
  bind()
  const listener = live.Changed.Connect(bind)
  return {
    dispose() { disposed = true; listener.Disconnect(); unbind() },
    badge(next: number) {
      if (count === next) return
      count = next
      try { if (bound) bound.team.setBadge(bound.handle, count) } catch (error) {
        console.warn("smore-linkedin: camp.teammates setBadge failed:", error)
        unbind()
      }
    },
    setup(next: SetupStatus) {
      if (disposed) return
      const normalized: SetupStatus = { state: next.state, code: next.code, summary: next.summary, ...(next.workspaceId ? { workspaceId: next.workspaceId } : {}) }
      latest = normalized
      if (applied && applied.state === normalized.state && applied.code === normalized.code && applied.summary === normalized.summary && applied.workspaceId === normalized.workspaceId) return
      pushSetup()
    },
  }
}

type Auth = ReturnType<typeof Grant>
type Accounts = { connect_url: string; connections: SenderChoice[] }
type Location = { directory: string; id: string; member?: () => boolean }
const localOptOut = new Set<string>()
const rebindGrace = 15000

function session(ctx: WindowContext, blueprint: Blueprint, auth: Auth, location: Location, localQueues: ReturnType<typeof LocalQueues>, current: () => boolean,
                 refresh: () => void, reload: () => void, reportSenders?: (connected: boolean) => void) {
  const layout = ctx.GetService("Layout")
  const dialog = ctx.GetService("Dialog")
  const system = ctx.GetService("System")
  const directory = location.directory
  const revision = auth.revision
  const workspace = auth.workspace
  const ready = () => current() && auth.phase === "ready" && auth.workspace === workspace && auth.revision === revision
  const identity = [workspace, directory, location.id]
  const key = JSON.stringify(identity)
  const legacy = auth.camp ? JSON.stringify([...identity, auth.camp.profile]) : undefined
  const validate = (value: Files[keyof Files], kind: keyof Files) => validFile(value, kind, citedSignal)
  const member = location.member ? OllieFolder(ctx.GetService("Process"), directory, key, ready, validate, legacy) : undefined
  const standalone = !member && !auth.camp ? Folder<Files>(ctx.GetService("Workspace"), blueprint.id, key, ready, validate,
    file => ctx.GetService("Store").Memory(JSON.stringify([directory, file]), false)) : undefined
  const local = standalone && localQueues(key, ready, () => standalone.read("queue", blank()),
    (q, verify, merge) => standalone.write("queue", q, verify, merge))
  const disk = member ?? standalone
  const reconnectAfter = disk ? 0 : Date.now() + rebindGrace
  if (!disk) task.delay(rebindGrace / 1000, () => { if (!disposed) refresh() })
  const api = watch(Contract(blueprint, Transport(auth, current)))
  const settings = Settings(blueprint)
  const state: Panel = {
    phase: auth.phase, authMessage: "", waiting: false, get waitingForOllie() { return !disk && Date.now() >= reconnectAfter }, limited: false, removalFailed: false,
    workspace, settings, senders: [], canConnect: false, tools: new Set<string>(), message: "", busy: true, recording: false,
    tab: "Outreach", filter: "New", inboxFilter: "Waiting on you", cards: [], activations: [], conversations: [],
    note: ctx.CreateEditor(), after: ctx.CreateEditor(), reply: ctx.CreateEditor(), badge: 0,
  }
  let connect = ""
  let version = 0
  let inboxVersion = 0
  let replyAnchor: { name: string; message?: Message } | undefined
  let requested = 0
  let observed = 0
  let latestListing: unknown
  let senderRevision = 0
  let unavailable = 0
  let belowThreshold = 0
  type Connection = SenderChoice & { since: number }
  let connections = new Map<string, Connection | undefined>()
  let writing = false
  let disposed = false
  const queue = QueueStore(local?.save ?? (async (q, verify) => {
    if (!member) throw new Refusal("connection_required")
    return member.write("queue", q, verify)
  }), ready, redraw, member?.finishSettlement ?? local?.finishSettlement, member)
  function redraw() {
    if (!current() || disposed) return
    const sender = state.sender
    const id = sender?.connection_id
    state.cards = rank(queue.value.cards.filter(row => row.connection_id === id))
    state.activations = sender ? queue.value.activations.filter(a => a.state === "new" ?
      sameSender(a.review.sender, sender) && !queue.locks?.sequence(sender.member_urn, a.revision) &&
      !activationBlocked(queue.value, a, temporaryRefusal) :
      a.review.sender.member_urn === sender.member_urn) : []
    state.pending = id && state.thread ? pendingReply(queue.value, id, state.thread.conversation_urn, sender.member_urn) : undefined
    state.earlierReply = !!(sender && state.thread && queue.locks?.reply(sender.member_urn, state.thread.conversation_urn, state.thread.newest_urn))
    state.blocked = id && state.thread && !state.pending ?
      blockedReply(queue.value, id, state.thread.conversation_urn, state.thread.newest_urn, sender.member_urn) : undefined
    state.badge = ready() ? state.cards.filter(c => c.state === "new").length + inboxCounts(state.conversations)["Waiting on you"] : 0
    refresh()
  }
  const visible = () => ready() && !disposed && layout.PanelState("main") === "visible"
  const editable = () => visible() && queue.available && !state.review && !state.pending && !state.earlierReply && state.tab === "Inbox" &&
    !!state.thread && !!replyMode(state.thread) && !!state.sender?.can_send && state.tools.has("smore_submit_linkedin_message")
  const voice = Voice(ctx.GetService("Audio"), ctx.GetService("Server"), directory, editable, () => {
    state.recording = voice.recording
    redraw()
  })

  function close() {
    version++
    state.review?.decide(false)
    voice.cancel()
  }
  function clearSelection() {
    replyAnchor = undefined
    state.thread = undefined
    state.selected = undefined
    state.editing = undefined
    state.reply.SetText("")
    state.note.SetText("")
    state.after.SetText("")
  }
  function review(title: string, exact: string, accept: string, notice: string) {
    const before = version
    if (state.review || !visible()) return Promise.resolve(false)
    return new Promise<boolean>(resolve => {
      function decide(value: boolean) {
        if (state.review?.decide !== decide) return
        state.review = undefined
        resolve(value && visible() && version === before)
        redraw()
      }
      state.review = { title, notice, exact, accept, decide }
      redraw()
    })
  }
  function connected(sender: SenderChoice) {
    const row = connections.get(sender.connection_id)
    if (row?.member_urn === sender.member_urn && row.status === "connected") return row
  }
  function selectedSender() {
    const sender = state.sender
    if (sender ? !connected(sender) : settings.channel.sender) throw new Refusal("connection_required")
    if (sender) return { ...sender, revision: senderRevision }
  }
  function guardSender(sender: SenderChoice) {
    const row = connected(sender)
    if (!row || !sameSender(sender, row)) throw new Refusal("connection_required")
    return () => {
      if (!ready() || connected(sender)?.since !== row.since) throw new Refusal("connection_required")
    }
  }
  function approvalRevision() {
    const sender = state.sender
    const row = sender && connected(sender)
    if (ready() && sender?.can_send && row?.can_send === true && sameSender(sender, row)) return senderRevision
  }
  function countFor(sender: SenderChoice) {
    const count = connected(sender)?.confirmed_linkedin_sends_count
    if (typeof count === "number" && Number.isSafeInteger(count) && count >= 0) return count
  }
  function watch(client: API): API {
    return {
      tools: client.tools,
      async call<T>(name: string, input: Record<string, unknown>, key?: string, beforeSend?: BeforeSend, dispatch?: Dispatch) {
        if (name !== "smore_list_linkedin_connections") return client.call<T>(name, input, key, beforeSend, dispatch)
        let order = 0
        const value = await client.call<T>(name, input, key, beforeSend, { start() { order = ++requested } })
        if (!ready() || order < observed) return value
        observed = order
        latestListing = value
        const latest = new Map<string, Connection | undefined>()
        const rows = (value as Accounts)?.connections
        reportSenders?.(hasConnectedLinkedInSender(rows))
        if (Array.isArray(rows)) for (const row of rows) {
          if (!text(row?.connection_id)) continue
          const id = row.connection_id
          const account = { ...row, display_name: text(row.display_name) ? row.display_name : row.member_urn }
          const prior = connections.get(id)
          const since = prior && sameSender(account, prior) && prior.status === row.status && prior.can_send === row.can_send ?
            prior.since : order
          latest.set(id, latest.has(id) ? undefined : { ...account, since })
        }
        const sender = state.sender
        if (sender && connections.get(sender.connection_id)?.since !== latest.get(sender.connection_id)?.since) senderRevision++
        connections = latest
        if (sender) {
          if (!connected(sender)) target.drafts = new Map()
          const count = countFor(sender)
          if (count === undefined) unavailable++
          if (count === undefined || count < settings.learningThreshold) {
            belowThreshold++
            for (const [id, draft] of target.drafts) if (draft.threshold !== undefined) target.drafts.delete(id)
          }
          sender.confirmed_linkedin_sends_count = count
          redraw()
        }
        return value
      },
    }
  }
  async function verifyLearning() {
    if (!disk || !ready() || !settings.learningEnabled) throw new Refusal("account_forbidden")
    const saved = await disk.read("settings", Settings(blueprint), false)
    if (!ready() || !settings.learningEnabled || !saved.learningEnabled || saved.learningThreshold !== settings.learningThreshold ||
        (saved.channel.sender && saved.channel.sender !== state.sender?.connection_id)) {
      if (!saved.learningEnabled) settings.learningEnabled = false
      target.drafts = new Map()
      redraw()
      throw new Refusal("account_forbidden")
    }
  }
  const approvals = Approvals(api, state, queue, () => system.RandomId(), approvalRevision, review, () => unavailable, verifyLearning)
  const base = origin(blueprint.developmentOrigin)
  async function readAccounts(preferred = settings.channel.sender, client = api) {
    const tools = new Set((await client.tools()).map(t => t.name))
    const result = await client.call<Accounts>("smore_list_linkedin_connections", {})
    if (!Array.isArray(result?.connections)) throw new Refusal("invalid_response")
    const senders: SenderChoice[] = []
    const ids = new Set<string>()
    for (const row of result.connections) {
      if (row?.status !== "connected" || !text(row.connection_id) || !text(row.member_urn)) continue
      if (ids.has(row.connection_id)) throw new Refusal("invalid_response")
      ids.add(row.connection_id)
      senders.push({ connection_id: row.connection_id, member_urn: row.member_urn,
        display_name: text(row.display_name) ? row.display_name : row.member_urn, status: row.status,
        can_send: row.can_send === true && auth.scopes.includes("linkedin:outreach:send"),
        confirmed_linkedin_sends_count: countFor(row) })
    }
    const url = text(result.connect_url) && result.connect_url.startsWith(base + "/app/") ? result.connect_url : ""
    const chosen = senders.find(s => s.connection_id === preferred) ?? (!preferred && senders.length === 1 ? senders[0] : undefined)
    return { chosen, url, tools, senders, listing: result }
  }
  function choose({ chosen, url, tools, senders }: Awaited<ReturnType<typeof readAccounts>>) {
    if (chosen) guardSender(chosen)
    connect = url
    state.canConnect = !!connect
    state.tools = tools
    state.senders = senders
    if (chosen?.connection_id !== state.sender?.connection_id || chosen?.member_urn !== state.sender?.member_urn) {
      senderRevision++
      target.drafts = new Map()
      clearSelection()
      state.conversations = []
      state.policy = undefined
    }
    state.sender = chosen
    if (chosen) {
      chosen.confirmed_linkedin_sends_count = countFor(chosen)
      settings.channel.sender = chosen.connection_id
    }
  }
  function committedSender(accounts: Awaited<ReturnType<typeof readAccounts>>, verify: () => void) {
    if (!ready() || !accounts.chosen) throw new Refusal("signed_out")
    settings.channel.sender = accounts.chosen.connection_id
    try { verify() } catch {
      choose({ ...accounts, chosen: undefined, senders: [] })
      state.message = "The saved sender changed. Reload to check the latest account."
      throw new Error(state.message)
    }
    choose(accounts)
  }
  async function verifySender() {
    const sender = state.sender
    if (!sender) throw new Refusal("connection_required")
    const { chosen } = await readAccounts(sender.connection_id)
    const active = state.sender
    if (!ready() || active?.connection_id !== sender.connection_id || active.member_urn !== sender.member_urn ||
        chosen?.member_urn !== sender.member_urn || !connected(sender)) throw new Refusal("connection_required")
    return active
  }
  async function refreshCount() {
    const before = unavailable
    const sender = await verifySender()
    return before === unavailable ? sender.confirmed_linkedin_sends_count : undefined
  }
  async function readPolicy(sender: SenderChoice, client = api) {
    const p = await client.call<Policy>("smore_get_linkedin_activity_policy", { connection_id: sender.connection_id })
    if (p?.connection_id !== sender.connection_id || p.sender_urn !== sender.member_urn || !Array.isArray(p.windows)) {
      throw new Refusal("invalid_response")
    }
    return p
  }
  async function policy() {
    state.policy = undefined
    const sender = state.sender
    if (!sender) return
    const before = senderRevision
    const latest = await readPolicy(sender)
    if (state.sender === sender && before === senderRevision) state.policy = latest
  }
  async function persistSettings(next: Files["settings"], optOut = false, verify?: () => void) {
    if (!ready() || !disk || !queue.available) throw new Refusal("signed_out")
    const cadence = settings.tickCadence
    if (member && optOut) {
      if (await member.optOut(next) === "reload") {
        if (ready()) reload()
        return
      }
    }
    else {
      if (optOut) localOptOut.add(key)
      await disk.write("settings", next, verify)
      if (standalone) localOptOut.delete(key)
    }
    if (!ready()) return
    Object.assign(settings, next, { tickCadence: cadence === settings.tickCadence ? next.tickCadence : settings.tickCadence })
    tick.schedule()
  }
  async function pauseTicks() {
    if (!ready() || !disk || !queue.available) return
    if (member) {
      if (await member.pauseTicks(settings) === "reload" && ready()) reload()
      return
    }
    return standalone?.write("settings", settings, undefined, latest => ({ ...latest, tickCadence: 0 }))
  }
  function problem(error: unknown) {
    if (!current()) return
    if (error instanceof Refusal && error.code === "charge_pending" && settings.tickCadence) {
      settings.tickCadence = 0
      tick.schedule()
      void pauseTicks().catch(() => {})
    }
    state.message = disk && !queue.available && ready() ? "Couldn’t verify saved approvals. Reload before continuing." :
      classifyRefusal(error) || (error instanceof Refusal ? error.message :
        error instanceof Error && /^(?:Check|Choose|Review|Write|Use |The |This |Each |Leave|Shorten|Open |Fill |Save |There’s|Couldn’t)/.test(error.message) ?
          error.message : "Couldn’t verify this action. Check the latest status in S’more before continuing.")
    redraw()
  }
  async function inbox(before = inboxVersion) {
    const sender = state.sender
    if (!sender) return
    const revision = senderRevision
    const active = () => ready() && sender === state.sender && before === inboxVersion && revision === senderRevision
    try {
      const rows = await listConversations(api, sender.member_urn, {
        start() { if (!active()) throw new Refusal("connection_required") },
      })
      if (active()) displayInbox(rows)
    } catch (error) {
      if (active()) throw error
    }
  }
  function displayInbox(rows: Conversation[]) {
    state.conversations = rows
    const selected = state.selected
    if (!selected || !state.thread) return
    const latest = rows.find(row => conversationKey(row) === conversationKey(selected) && row.recipient_urn === selected.recipient_urn)
    if (latest?.pending?.some(p => p.state === "send_unknown")) {
      state.selected = latest
      state.thread = { ...state.thread, deliveryUncertain: true }
    }
  }
  async function refreshSender(before = inboxVersion) {
    const sender = state.sender
    if (!sender || !connected(sender)) return
    if (ready() && queue.available) {
      void approvals.checkReplies(sender).catch(problem)
      void approvals.check(sender).catch(problem)
    }
    const results = await Promise.allSettled([policy(), inbox(before)])
    for (const result of results) if (result.status === "rejected") problem(result.reason)
  }
  async function synchronize() {
    const previous = state.sender
    const before = inboxVersion
    const accounts = await readAccounts()
    if (!ready() || writing || previous !== state.sender || accounts.listing !== latestListing) return
    choose(accounts)
    await refreshSender(previous?.member_urn === accounts.chosen?.member_urn ? before : inboxVersion)
  }
  const tick = Tick(api, { async discover() {
    if (!state.review && !state.recording && !writing) await synchronize()
    return []
  } }, { settings, sources: [] }, () => ready() && queue.available, async () => redraw(),
    (seconds, fn, ...args) => task.delay(seconds, fn, ...args), problem)
  async function load() {
    try {
      if (!ready()) return
      if (!disk) return await synchronize()
      const saved = await disk.read("settings", settings)
      Object.assign(settings, Settings(blueprint, saved))
      if (standalone && !settings.learningEnabled) localOptOut.delete(key)
      if ((member?.optOutFailed() || (standalone && localOptOut.has(key))) && settings.learningEnabled) {
        settings.learningEnabled = false
        state.message = "Couldn’t save your opt-out. Learning is off here. Check your saved preferences before continuing."
      }
      if (text(saved.channel.sender)) settings.channel.sender = saved.channel.sender
      const icp = await disk.read("icp", null)
      if (icp && !settings.channel.sender) settings.channel.sender = icp.connection_id
      queue.start(await (local ? local.load() : disk.read("queue", blank())))
      tick.schedule()
      await tick.now()
    } catch (e) { problem(e) }
    finally { state.busy = false; redraw() }
  }
  async function saveICP(input: ICP, client: API, deadline: number) {
    if (state.busy || state.review || state.recording || !ready() || !member || !queue.available) throw new Refusal("activity_conflict")
    state.busy = true
    writing = true
    redraw()
    try {
      const selected = state.senders.find(s => s.connection_id === input.connection_id)
      if (!selected) throw new Refusal("connection_required")
      const accounts = await readAccounts(input.connection_id, client)
      const sender = accounts.chosen
      if (!sender || sender.member_urn !== selected.member_urn) throw new Refusal("connection_required")
      const verify = guardSender(sender)
      const [policy, rows] = await Promise.all([readPolicy(sender, client), listConversations(client, sender.member_urn, { start: verify })])
      if (!ready() || !queue.available) throw new Refusal("activity_conflict")
      verify()
      try {
        await member.saveTargeting({ ...settings, channel: { ...settings.channel, sender: sender.connection_id } }, input, deadline, verify)
      } catch {
        state.message = "Couldn’t save targeting. Reload to check the latest sender and preferences."
        throw new Refusal("activity_conflict")
      }
      committedSender(accounts, verify)
      state.policy = policy
      displayInbox(rows)
    } finally { writing = false; state.busy = false; redraw() }
  }
  async function openThread(row: Conversation) {
    const guard = inboxSender(row.sender_urn)
    const thread = await readThread(api, row, guard)
    guard.start()
    clearSelection()
    state.selected = row
    state.thread = thread
    replyAnchor = { name: conversationName(row), message: thread.messages.at(-1) }
  }
  function inboxSender(member: string) {
    const sender = state.sender
    const before = senderRevision
    if (!sender || sender.member_urn !== member) throw new Refusal("connection_required")
    const verify = guardSender(sender)
    function start() {
      verify()
      if (before !== senderRevision) throw new Refusal("connection_required")
    }
    return { start, async beforeSend() { start(); await verifySender() } }
  }
  async function perform(action: Action, id?: string) {
    if (action === "reload") return reload()
    if (action === "signIn" || action === "limited") return auth.start(action === "limited" ? "limited" : "full")
    if (action === "reopen") return auth.reopen()
    if (action === "cancel") return auth.phase === "workspace" || auth.removalFailed ? auth.signOut() : auth.cancel()
    if (action === "paste") {
      const url = await dialog.PromptAsync({ title: "Paste the complete return address", secret: true })
      if (url && current()) await auth.accept(url)
      return
    }
    if (action === "choose") {
      const id = auth.camp?.workspaceId ?? await dialog.PromptAsync({ title: "Workspace ID", body: "Copy the approved workspace ID from S’more Settings → General." })
      if (id && current()) await auth.choose(id.trim().toLowerCase(), api.tools)
      return
    }
    if (!ready()) return
    if (action === "signOut") return auth.signOut()
    if (action === "reconnect") {
      if (auth.limited) {
        await auth.signOut()
        if (auth.phase === "signed_out") await auth.start("full")
        return
      }
      if (auth.camp) return auth.openAccount()
      return reload()
    }
    if (action === "workspace") {
      if (auth.camp) return auth.openAccount()
      if (!await dialog.ConfirmAsync({ title: "Switch workspace?", body: "Sign out here, then approve another workspace in your browser." }) || !ready()) return
      await auth.signOut()
      if (auth.phase === "signed_out") await auth.start()
      return
    }
    if (action === "tab" && id) { clearSelection(); state.tab = id as Tab; return }
    if (action === "filter" && id) { state.filter = id as Filter; return }
    if (action === "inboxFilter" && id) { clearSelection(); state.inboxFilter = id as InboxFilter; return }
    if (action === "back") return clearSelection()
    if (action === "settings") return system.OpenExternal(`${base}/app/settings?platform=linkedin&workspace_id=${encodeURIComponent(workspace)}`)
    if (action === "connect" && connect) return system.OpenExternal(connect)
    if (!disk && action === "sender" && id) {
      const accounts = await readAccounts(id)
      if (!ready() || accounts.listing !== latestListing) return
      choose(accounts)
      await Promise.all([policy(), inbox()])
      return
    }
    if (action === "thread" && (queue.available || !disk)) {
      const row = state.conversations.find(row => conversationKey(row) === id)
      if (row) await openThread(row)
      return
    }
    if (action === "tick") return disk ? tick.now() : synchronize()
    if (!queue.available) throw new Refusal("invalid_response")
    if (action === "check") {
      const sender = await verifySender()
      if (!ready() || !queue.available) return
      const check = state.tab === "Inbox" ? approvals.checkReplies : approvals.check
      void check(sender).catch(problem)
      return
    }
    const card = state.cards.find(c => c.row_id === id)
    if (card && (action === "source" || action === "profile") && citedSignal(card)) {
      return system.OpenExternal(action === "source" ? card.source_url : card.profile_url)
    }
    if (action === "edit" && card?.state === "new") {
      state.editing = card
      state.note.SetText(card.invitation_note)
      state.after.SetText(card.first_message)
      return
    }
    if (action === "skip" || action === "save") {
      const before = action === "save" ? state.editing : card ?? state.editing
      if (!before) return
      await queue.update(q => {
        const row = q.cards.find(c => c.row_id === before.row_id)
        if (!row || row.state !== "new" || row.key || JSON.stringify(row) !== JSON.stringify(before)) throw new Refusal("activity_conflict")
        if (action === "skip") row.state = "skipped"
        else {
          row.invitation_note = state.note.Text()
          row.first_message = state.after.Text()
          const error = validateLead(row, state.policy?.invitation_note_limit)
          if (error) throw new Error(error)
        }
      })
      clearSelection()
      return
    }
    if (action === "batch" || action === "enroll" || action === "sequence" || action === "reply") {
      writing = true
      try {
        if (action === "reply") await approvals.send()
        else if (action === "sequence") {
          const a = state.activations.find(a => a.state === "new" && String(a.revision) === id)
          if (a) await approvals.activate(a)
        } else if (action === "batch") await approvals.enroll(state.cards.filter(c => c.state === "new"))
        else if (card) await approvals.enroll([card])
      } finally { writing = false }
      return
    }
    if (action === "dictate" && editable()) {
      try { await voice.toggle(state.reply, settings.microphone) }
      catch { state.message = "Check your microphone and the local dictation plugin." }
      return
    }
    if (action === "mark" && state.selected && (id === "done" || id === "waiting_on_us")) {
      const selected = state.selected
      const guard = inboxSender(selected.sender_urn)
      const latest = () => {
        guard.start()
        const row = state.conversations.find(c => conversationKey(c) === conversationKey(selected))
        if (!row || !sameAnchor(selected, row) || state.selected !== selected) throw new Refusal("conversation_changed")
        if (id === "done" && row.pending?.some(p => p.state === "send_unknown")) throw new Refusal("send_unknown")
        return row
      }
      const marked = await markConversation(api, selected, id, { ...guard, start: latest })
      const row = { ...latest(), conversation_state: marked.conversation_state, needs_reply: marked.needs_reply,
        conversation_state_at: marked.conversation_state_at, conversation_state_by: marked.conversation_state_by }
      inboxVersion++
      state.conversations = state.conversations.map(c => conversationKey(c) === conversationKey(row) ? row : c)
      state.selected = row
      return
    }
    if (action === "refresh" && state.sender) {
      const guard = inboxSender(state.sender.member_urn)
      inboxVersion++
      state.thread = undefined
      const result = await refreshInbox(api, state.sender, guard)
      guard.start()
      inboxVersion++
      state.conversations = result.conversations
      state.message = result.notice
      const selected = state.selected
      if (selected) {
        const next = state.conversations.find(c => conversationKey(c) === conversationKey(selected) && c.recipient_urn === selected.recipient_urn)
        if (!next) return clearSelection()
        const thread = await readThread(api, next, guard)
        guard.start()
        const anchor = thread.messages.at(-1)
        const name = conversationName(next)
        if (name !== replyAnchor?.name || !sameMessage(anchor, replyAnchor.message) ||
            thread.newest_urn !== anchor?.urn || !sameMessage(anchor, next.last_message)) state.reply.SetText("")
        replyAnchor = { name, message: anchor }
        state.thread = thread
        state.selected = next
      }
      return
    }
    if (action === "sender" && id) {
      const selected = state.senders.find(row => row.connection_id === id)
      if (!selected) throw new Refusal("connection_required")
      writing = true
      try {
        const accounts = await readAccounts(id)
        if (accounts.chosen?.member_urn !== selected.member_urn) throw new Refusal("connection_required")
        const verify = guardSender(accounts.chosen)
        await persistSettings({ ...settings, channel: { ...settings.channel, sender: id } }, false, verify)
        if (!ready()) return
        committedSender(accounts, verify)
        await refreshSender()
      } finally { writing = false }
      return
    }
    const next = { ...settings }
    if (action === "cadence") next.tickCadence = settings.tickCadence ? 0 : 60
    else if (action === "learning") {
      if (!settings.learningEnabled && await refreshCount() === undefined) return
      target.drafts = new Map()
      next.learningEnabled = !settings.learningEnabled
      if (!next.learningEnabled) settings.learningEnabled = false
    }
    else if (action === "microphone") {
      const result = await voice.choose(dialog, settings.microphone)
      if (result == null || !ready()) return
      next.microphone = result
    } else if (action === "threshold") {
      const result = await dialog.PromptAsync({ title: "Learn after how many confirmed sends?", initial: String(settings.learningThreshold) })
      if (result == null || !ready()) return
      if (!/^[0-9]+$/.test(result) || !allowed("learningThreshold", Number(result))) {
        state.message = "Choose a whole number of at least one."
        return
      }
      next.learningThreshold = Number(result)
      if (next.learningThreshold !== settings.learningThreshold) target.drafts = new Map()
    } else return
    if (action !== "cadence") next.tickCadence = settings.tickCadence
    try { await persistSettings(next, action === "learning" && !next.learningEnabled) } catch {
      throw new Error("Couldn’t save preferences. Reload and check your settings before continuing.")
    }
  }
  async function act(action: Action, id?: string) {
    if (!current() || disposed) return
    if (action === "open") return layout.OpenPanel("main")
    if (state.busy || (state.recording && action !== "dictate")) return
    state.message = ""
    state.busy = true
    redraw()
    try { await perform(action, id) } catch (e) { problem(e) }
    finally { state.busy = false; redraw() }
  }
  state.reply.KeyPressed.Connect(key => {
    if (key === "Escape") voice.cancel()
    else if (editable()) void act("dictate")
  })
  for (const editor of [state.note, state.after, state.reply]) editor.Changed.Connect(() => { if (!disposed && current()) refresh() })
  const target: Target = { queue, saveICP, watch, refreshCount, verifyLearning, eligibility: () => belowThreshold,
    sender: selectedSender, drafts: new Map(), settings, current: ready }
  return {
    load, state, current, editable, close, target, location,
    dictate: () => act("dictate"),
    view(view: View) {
      Object.assign(state, { phase: auth.phase, authMessage: auth.message, limited: auth.limited, waiting: auth.waiting,
        removalFailed: auth.removalFailed, campWorkspace: auth.camp === null ? null : auth.camp?.workspaceId,
        campWorkspaceName: workspaceTitle(auth.camp?.workspaceName ?? auth.camp?.name), workspaceName: auth.workspaceName })
      return LinkedInView(ui, Tokens(view.dark), state, act)
    },
    dispose() { disposed = true; tick.dispose(); close() },
  }
}

export function mountPlugin(blueprint: Blueprint & { teammate: Teammate }) {
  return plugin.defineWindow(ctx => {
    const layout = ctx.GetService("Layout")
    const server = ctx.GetService("Server")
    const sessions = ctx.GetService("Sessions")
    const signal = ctx.CreateSignal<[]>()
    const contracts = ctx.GetService("Contracts")
    const camp = contracts.Use<{
      account: (CampAccount & { label?: string; workspace?: { name?: string } }) | null
      standalone?: boolean
      workspaceName?: string
      workspace?: { name?: string }
      openAccount(): void
    }>("camp.smore.mcp.linkedin")
    const roster = contracts.Use<Team>("camp.teammates")
    const team = teammate(roster, blueprint.teammate)
    let integrated = !!roster.Get()
    function account() {
      try {
        const channel = camp.Get()
        if (!channel) {
          if (roster.Get()) integrated = true
          return integrated ? null : undefined
        }
        integrated = true
        const info = channel.account
        if (info === null && channel.standalone) return undefined
        if (!info || !text(info.profile) || !text(info.workspaceId)) return null
        const label = workspaceTitle(info.workspaceName ?? info.name ?? info.label ?? info.workspace?.name ??
          channel.workspaceName ?? channel.workspace?.name)
        if (!label || label === info.workspaceName) return info
        return { ...info, workspaceName: label }
      } catch { return null }
    }
    let active: ReturnType<typeof session> | undefined
    const localQueues = LocalQueues()
    let loading: Promise<void> | undefined
    let owner: Location | undefined
    let relay: ReturnType<typeof Relay> | undefined
    let signed = -1
    let heldBadge = 0
    let heldRevision = -1
    let holdUntil = 0
    let checkedRevision = -1
    let senderState: "checking" | "ready" | "needs_setup" = "checking"
    let restoring = true
    let workspaceClient: API | undefined
    let workspaceValid: (() => boolean) | undefined
    let generation = 0
    let disposed = false
    let scope = ""
    const auth = Grant(blueprint, ctx.GetService("Secrets"), ctx.GetService("Http"), loopback(ctx.GetService("Process")),
      url => ctx.GetService("System").OpenExternal(url), () => route(false), account, () => camp.Get()?.openAccount(), ctx.GetService("Store"))
    function currentSetup(): SetupStatus {
      const workspaceId = auth.phase === "ready" ? auth.workspace : undefined
      if (auth.phase === "waiting" || (restoring && auth.phase !== "ready" && auth.camp === undefined)) {
        return { state: "checking", code: "checking", summary: "Checking connected LinkedIn sender.", workspaceId }
      }
      if (auth.phase !== "ready" || !server.IsLocal()) {
        return { state: "needs_setup", code: "signed_out", summary: "Sign in to S’more and choose a workspace in Settings → S’more account." }
      }
      if (senderState === "checking") {
        return { state: "checking", code: "checking", summary: "Checking connected LinkedIn sender.", workspaceId }
      }
      if (senderState === "ready") {
        return { state: "ready", code: "connected", summary: "LinkedIn sender connected.", workspaceId }
      }
      return { state: "needs_setup", code: "no_sender", summary: "Connect a LinkedIn sender in Ollie · LinkedIn (/smore-linkedin).", workspaceId }
    }
    function probeWorkspaceSenders(revision: number) {
      if (revision === -1 || checkedRevision === revision || senderState !== "checking" || !workspaceClient || !workspaceValid) return
      checkedRevision = revision
      const check = workspaceValid
      void workspaceClient.call<Accounts>("smore_list_linkedin_connections", {}).then(res => {
        if (check() && senderState === "checking") {
          senderState = hasConnectedLinkedInSender(res?.connections) ? "ready" : "needs_setup"
          redraw()
        }
      }).catch(() => {
        if (check() && senderState === "checking") {
          senderState = "needs_setup"
          redraw()
        }
      })
    }
    function redraw() {
      if (disposed) return
      const revision = auth.phase === "ready" && server.IsLocal() ? auth.revision : -1
      if (revision !== heldRevision) {
        heldRevision = revision
        heldBadge = 0
        holdUntil = 0
      }
      const live = active?.target.current() === true ? active : undefined
      if (live) {
        heldBadge = live.state.badge
        holdUntil = 0
      } else if (heldBadge && !holdUntil) {
        holdUntil = Date.now() + rebindGrace
        task.delay(rebindGrace / 1000, () => {
          if (!disposed && holdUntil && Date.now() >= holdUntil) {
            heldBadge = 0
            holdUntil = 0
            redraw()
          }
        })
      }
      team.badge(live ? live.state.badge : holdUntil && Date.now() < holdUntil ? heldBadge : 0)
      team.setup(currentSetup())
      signal.Fire()
    }
    async function bind(directory: string, id: string, member: () => boolean, discovery: boolean) {
      if (!member()) return
      if (!owner || owner.directory !== directory || owner.id !== id || !owner.member?.()) {
        owner = { directory, id, member }
        route(true)
      }
      if (discovery) await pendingTargeting(directory)
      else await loading
      if (member() && active?.location === owner && active?.current()) return active.target
    }
    function detach() {
      if (!owner) return
      owner = undefined
      route(true)
    }
    function route(force: boolean) {
      if (disposed) return
      const routed = sessions.Routed()
      const revision = auth.phase === "ready" && server.IsLocal() ? auth.revision : -1
      if (revision !== signed) {
        signed = revision
        checkedRevision = -1
        senderState = "checking"
        workspaceClient = undefined
        workspaceValid = undefined
        owner = undefined
        relay?.dispose()
        relay = undefined
        if (revision !== -1) {
          const valid = () => !disposed && auth.phase === "ready" && auth.revision === revision && server.IsLocal() && auth.aligned()
          const client = Contract(blueprint, Transport(auth, valid))
          workspaceClient = client
          workspaceValid = valid
          relay = Relay(ctx, auth.workspace, client, valid, bind, detach, auth.scopes.includes("research:read"), auth.camp?.profile)
        }
      }
      if (owner && !owner.member?.()) owner = undefined
      const gate = !routed && auth.phase !== "ready" ? { directory: "", id: "" } : undefined
      const local: Location | undefined = server.IsLocal() && (!routed || routed.serverId === "local") ?
        owner ?? (routed?.directory ? routed : gate) : undefined
      const next = local ? JSON.stringify([local.directory, local.id, revision, auth.workspace, !!local.member]) : ""
      if (!force && next === scope) {
        if (!local) probeWorkspaceSenders(revision)
        return redraw()
      }
      scope = next
      const id = ++generation
      active?.dispose()
      active = undefined
      loading = undefined
      if (local) {
        const current = () => {
          if (disposed || generation !== id || !server.IsLocal() || !auth.aligned()) return false
          if (local.member) return local.member()
          const now = sessions.Routed()
          if (local === gate) return !now && auth.phase !== "ready"
          return !!now && now.id === local.id && now.directory === local.directory && now.serverId === "local"
        }
        active = session(ctx, blueprint, auth, local, localQueues, current, redraw, () => route(true), connected => {
          if (!disposed && auth.revision === revision && auth.aligned() && server.IsLocal()) {
            checkedRevision = revision
            senderState = connected ? "ready" : "needs_setup"
            redraw()
          }
        })
        loading = active.load().finally(() => {
          if (!disposed && generation === id && auth.phase === "ready" && auth.revision === revision && auth.aligned() && server.IsLocal() && senderState === "checking") {
            senderState = "needs_setup"
            redraw()
          }
        })
      } else {
        probeWorkspaceSenders(revision)
      }
      redraw()
    }
    function render(view: View, part: "panel" | "sidebar") {
      signal.Version()
      if (active?.current()) return active.view(view)[part]()
      if (part === "sidebar") return null
      const t = Tokens(view.dark)
      return ui.col({ w: "full", grow: 1, minH: 0, fill: t.surface, pad: t.space.l, gap: t.space.s }, [
        ui.text("Ollie · LinkedIn", { ...t.type.heading, role: "heading", color: t.text, wrap: true }),
        ui.text("Open a local session to review LinkedIn outreach.", { ...t.type.body, color: t.secondary, wrap: true }),
      ])
    }
    ctx.AddPanel({ id: "main", title: "Ollie · LinkedIn", description: blueprint.role, icon: "share", order: 26,
      width: tokens.panel.width, mobile: { title: "Ollie · LinkedIn", kind: "drawer", icon: "share", order: 26 },
      render: view => render(view, "panel"),
      onClose: ({ sessionId }) => { if (sessionId === sessions.Routed()?.id) active?.close() } })
    ctx.AddSlot({ id: "sidebar", at: "sidebar.section", order: 26, render: view => {
      roster.Generation()
      if (roster.Get()) return null
      return render(view, "sidebar")
    } })
    ctx.AddSlot({ id: "header", at: "session.header", render(view, props) {
      signal.Version()
      const current = () => {
        const routed = sessions.Routed()
        return !disposed && server.IsLocal() && routed?.serverId === "local" && routed.id === props.sessionId &&
          (!props.directory || routed.directory === props.directory) &&
          Boolean(routed.agent?.endsWith("-ollie"))
      }
      if (props.active === false || (props.server && props.server !== "local") || !current()) return null
      return ui.button({
        key: "linkedin", text: props.compact ? undefined : "Ollie · LinkedIn", icon: "share", size: "small",
        variant: "ghost", label: `Toggle ${blueprint.name}`, help: `${blueprint.slash} · Alt+Shift+L`,
        pressed: layout.PanelState("main", props.sessionId) === "visible",
        onPress: view.Handler(() => { if (current()) layout.TogglePanel("main", { sessionId: props.sessionId }) }),
      })
    } })
    ctx.AddCommand({ id: "open", title: blueprint.name, group: blueprint.name, section: "session", requiresSession: true,
      bind: blueprint.shortcut, slash: { name: blueprint.slash.slice(1) }, run: () => layout.TogglePanel("main") })
    ctx.AddCommand({ id: "dictate", title: `Dictate in ${blueprint.name}`, group: blueprint.name, section: "session",
      requiresSession: true, bind: "mod+alt+m", editable: true, enabled: () => !!active?.editable(), run: () => active?.dictate() })
    sessions.RoutedChanged.Connect(() => { active?.close(); route(false) })
    camp.Changed.Connect(() => { if (!disposed) auth.rebind() })
    roster.Changed.Connect(() => { if (!disposed) { auth.rebind(); redraw() } })
    ctx.Disposing.Connect(() => { disposed = true; relay?.dispose(); active?.dispose(); team.dispose(); auth.dispose() })
    route(true)
    void auth.restore().finally(() => { restoring = false; redraw() })
  })
}

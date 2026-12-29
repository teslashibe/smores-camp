import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import type { Blueprint, Contract as API, Teammate } from "./types"
import { Grant, loopback, origin, type CampAccount } from "./grant"
import { Transport } from "./transport"
import { Contract, Refusal } from "./contract"
import { Folder } from "./ledger"
import { OllieFolder } from "./ollieFolder"
import { Tick } from "./tick"
import { Voice } from "./voice"
import { Settings, allowed } from "./settings"
import { Tokens, tokens } from "./tokens"
import { Relay, type Target } from "./chat"
import { blank, pendingReply, QueueStore, text, validFile, type Files, type ICP } from "./queue"
import { Approvals } from "./review"
import { LinkedInView } from "./linkedInView"
import type { Action, Filter, Panel, SenderChoice, Tab } from "./panel"
import { citedSignal, confirmedCount, rank, validateLead, type Policy } from "../adapter"
import { classifyRefusal, conversationKey, inboxCounts, listConversations, markConversation, readThread, refreshInbox,
  replyMode, type Conversation, type InboxFilter } from "../inbox"

interface Team {
  register(teammate: Teammate): string
  unregister(handle: string): void
  setBadge(handle: string, count: number): void
}

function teammate(ctx: WindowContext, descriptor: Teammate) {
  const live = ctx.GetService("Contracts").Use<Team>("camp.teammates")
  let bound: { team: Team; handle: string } | undefined
  let count = 0
  let disposed = false
  function unbind() {
    try { if (bound) bound.team.unregister(bound.handle) } catch {}
    bound = undefined
  }
  function bind() {
    if (disposed) return
    unbind()
    const team = live.Get()
    if (!team) return
    try {
      bound = { team, handle: team.register(descriptor) }
      team.setBadge(bound.handle, count)
    } catch { unbind() }
  }
  bind()
  const listener = live.Changed.Connect(bind)
  return { dispose() { disposed = true; listener.Disconnect(); unbind() }, badge(next: number) {
    if (count === next) return
    count = next
    try { if (bound) bound.team.setBadge(bound.handle, count) } catch { unbind() }
  } }
}

type Auth = ReturnType<typeof Grant>
type Accounts = { connect_url: string; connections: SenderChoice[] }
type Location = { directory: string; id: string; member?: () => boolean }

function session(ctx: WindowContext, blueprint: Blueprint, auth: Auth, location: Location, current: () => boolean,
                 refresh: () => void, reload: () => void) {
  const layout = ctx.GetService("Layout")
  const dialog = ctx.GetService("Dialog")
  const system = ctx.GetService("System")
  const directory = location.directory
  const revision = auth.revision
  const workspace = auth.workspace
  const ready = () => current() && auth.phase === "ready" && auth.workspace === workspace && auth.revision === revision
  const key = JSON.stringify([workspace, directory, location.id, ...(!location.member && auth.camp ? [auth.camp.profile] : [])])
  const validate = (value: Files[keyof Files], kind: keyof Files) => validFile(value, kind, citedSignal)
  const disk = location.member ? OllieFolder(ctx.GetService("Process"), directory, key, ready, validate) :
    Folder<Files>(ctx.GetService("Workspace"), blueprint.id, key, ready, validate)
  const api: API = Contract(blueprint, Transport(auth, current))
  const settings = Settings(blueprint)
  const state: Panel = {
    phase: auth.phase, authMessage: "", waiting: false, limited: false, removalFailed: false,
    workspace, settings, senders: [], canConnect: false, tools: new Set<string>(), message: "", busy: true, recording: false,
    tab: "Outreach", filter: "New", inboxFilter: "Waiting on you", cards: [], activations: [], conversations: [],
    note: ctx.CreateEditor(), after: ctx.CreateEditor(), reply: ctx.CreateEditor(), badge: 0,
  }
  let connect = ""
  let version = 0
  let writing = false
  let disposed = false
  const queue = QueueStore(q => disk.write("queue", q), ready, redraw)
  function redraw() {
    if (!current() || disposed) return
    const id = state.sender?.connection_id
    state.cards = rank(queue.value.cards.filter(row => row.connection_id === id))
    state.activations = queue.value.activations.filter(a => a.sender === id)
    state.pending = id && state.thread ? pendingReply(queue.value, id, state.thread.conversation_urn) : undefined
    state.badge = ready() ? state.cards.filter(c => c.state === "new").length + inboxCounts(state.conversations)["Waiting on you"] : 0
    refresh()
  }
  const visible = () => ready() && !disposed && layout.PanelState("main") === "visible"
  const editable = () => visible() && !state.review && !state.pending && state.tab === "Inbox" &&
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
  const approvals = Approvals(api, state, queue, () => system.RandomId(), ready, review)
  const base = origin(blueprint.developmentOrigin)
  async function accounts(preferred = settings.channel.sender) {
    const tools = new Set((await api.tools()).map(t => t.name))
    const result = await api.call<Accounts>("smore_list_linkedin_connections", {})
    if (!Array.isArray(result?.connections)) throw new Refusal("invalid_response")
    const senders: SenderChoice[] = []
    for (const row of result.connections) {
      if (row?.status !== "connected" || !text(row.connection_id) || !text(row.member_urn)) continue
      if (senders.some(s => s.connection_id === row.connection_id)) throw new Refusal("invalid_response")
      const count = confirmedCount(result, row.connection_id)
      senders.push({ connection_id: row.connection_id, member_urn: row.member_urn,
        display_name: text(row.display_name) ? row.display_name : row.member_urn, status: row.status,
        can_send: row.can_send === true && auth.scopes.includes("linkedin:outreach:send"),
        confirmed_linkedin_sends_count: row.confirmed_linkedin_sends_count === count ? count : undefined })
    }
    connect = text(result.connect_url) && result.connect_url.startsWith(base + "/app/") ? result.connect_url : ""
    state.canConnect = !!connect
    state.tools = tools
    state.senders = senders
    const chosen = senders.find(s => s.connection_id === preferred) ?? (!preferred && senders.length === 1 ? senders[0] : undefined)
    if (chosen?.connection_id !== state.sender?.connection_id || chosen?.member_urn !== state.sender?.member_urn) {
      target.drafts = new Map()
      clearSelection()
      state.conversations = []
      state.policy = undefined
    }
    state.sender = chosen
    if (chosen) settings.channel.sender = chosen.connection_id
  }
  async function policy() {
    state.policy = undefined
    const sender = state.sender
    if (!sender) return
    const p = await api.call<Policy>("smore_get_linkedin_activity_policy", { connection_id: sender.connection_id })
    if (p?.connection_id !== sender.connection_id || p.sender_urn !== sender.member_urn || !Array.isArray(p.windows)) {
      throw new Refusal("invalid_response")
    }
    if (state.sender === sender) state.policy = p
  }
  async function persistSettings(next = settings) {
    if (!ready() || !queue.available) throw new Refusal("signed_out")
    await disk.write("settings", next)
    if (!ready()) return
    Object.assign(settings, next)
    tick.schedule()
  }
  function problem(error: unknown) {
    if (!current()) return
    if (error instanceof Refusal && error.code === "charge_pending" && settings.tickCadence) {
      settings.tickCadence = 0
      tick.schedule()
      void persistSettings().catch(() => {})
    }
    state.message = !queue.available && ready() ? "Couldn’t verify saved approvals. Reload before continuing." :
      classifyRefusal(error) || (error instanceof Refusal ? error.message :
        error instanceof Error && /^(?:Check|Choose|Review|Write|Use |The |This |Each |Leave|Shorten|Open |Fill |Save |There’s|Couldn’t)/.test(error.message) ?
          error.message : "Couldn’t verify this action. Check the latest status in S’more before continuing.")
    redraw()
  }
  async function inbox() {
    const sender = state.sender
    if (!sender) return
    const rows = await listConversations(api, sender.member_urn)
    if (sender !== state.sender) return
    state.conversations = rows
    const selected = state.selected
    if (!selected || !state.thread) return
    const latest = rows.find(row => conversationKey(row) === conversationKey(selected) && row.recipient_urn === selected.recipient_urn)
    if (latest?.pending?.some(p => p.state === "send_unknown")) {
      state.selected = latest
      state.thread = { ...state.thread, deliveryUncertain: true }
    }
  }
  async function synchronize() {
    await accounts()
    const sender = state.sender
    if (!sender) return
    const results = await Promise.allSettled([policy(), inbox(), approvals.check(sender.connection_id)])
    for (const result of results) if (result.status === "rejected") problem(result.reason)
  }
  const tick = Tick(api, { async discover() {
    if (!state.review && !state.recording && !writing) await synchronize()
    return []
  } }, { settings, sources: [] }, () => ready() && queue.available, async () => redraw(),
    (seconds, fn, ...args) => task.delay(seconds, fn, ...args), problem)
  async function load() {
    try {
      if (!ready()) return
      const saved = await disk.read("settings", settings)
      Object.assign(settings, Settings(blueprint, saved))
      if (text(saved.channel.sender)) settings.channel.sender = saved.channel.sender
      const icp = await disk.read("icp", null)
      if (icp && !settings.channel.sender) settings.channel.sender = icp.connection_id
      queue.start(await disk.read("queue", blank()))
      tick.schedule()
      await tick.now()
    } catch (e) { problem(e) }
    finally { state.busy = false; redraw() }
  }
  async function saveICP(input: ICP) {
    if (state.busy || state.review || state.recording || !ready() || !queue.available) throw new Refusal("activity_conflict")
    state.busy = true
    redraw()
    try {
      if (!state.senders.some(s => s.connection_id === input.connection_id)) throw new Refusal("connection_required")
      await disk.write("icp", input)
      await accounts(input.connection_id)
      if (!state.sender) throw new Refusal("connection_required")
      await persistSettings()
      await Promise.all([policy(), inbox()])
    } finally { state.busy = false; redraw() }
  }
  async function openThread(row: Conversation) {
    const thread = await readThread(api, row)
    if (row.sender_urn !== state.sender?.member_urn) throw new Refusal("connection_required")
    clearSelection()
    state.selected = row
    state.thread = thread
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
    if (action === "tick" || action === "check") return tick.now()
    if (!queue.available) throw new Refusal("invalid_response")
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
          const a = state.activations.find(a => String(a.revision) === id)
          if (a) await approvals.activate(a)
        } else if (action === "batch") await approvals.enroll(state.cards.filter(c => c.state === "new"))
        else if (card) await approvals.enroll([card])
      } finally { writing = false }
      return
    }
    if (action === "thread") {
      const row = state.conversations.find(row => conversationKey(row) === id)
      if (row) await openThread(row)
      return
    }
    if (action === "dictate" && editable()) {
      try { await voice.toggle(state.reply, settings.microphone) }
      catch { state.message = "Check your microphone and the local dictation plugin." }
      return
    }
    if (action === "mark" && state.selected && (id === "done" || id === "waiting_on_us")) {
      const row = await markConversation(api, state.selected, id)
      state.conversations = state.conversations.map(c => conversationKey(c) === conversationKey(row) ? row : c)
      state.selected = row
      return
    }
    if (action === "refresh" && state.sender) {
      const result = await refreshInbox(api, state.sender)
      state.conversations = result.conversations
      state.message = result.notice
      const selected = state.selected
      if (selected) {
        const next = state.conversations.find(c => conversationKey(c) === conversationKey(selected) && c.recipient_urn === selected.recipient_urn)
        if (next) { state.thread = await readThread(api, next); state.selected = next }
        else clearSelection()
      }
      return
    }
    if (action === "sender" && id) {
      if (!state.senders.some(row => row.connection_id === id)) throw new Refusal("connection_required")
      await accounts(id)
      await persistSettings()
      return tick.now()
    }
    const next = { ...settings }
    if (action === "cadence") next.tickCadence = settings.tickCadence ? 0 : 60
    else if (action === "learning") {
      if (!settings.learningEnabled && state.sender?.confirmed_linkedin_sends_count === undefined) return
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
    try { await persistSettings(next) } catch {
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
  const target: Target = { queue, saveICP, sender: () => state.sender, drafts: new Map(), settings, current: ready }
  return {
    load, state, current, editable, close, target, location,
    dictate: () => act("dictate"),
    view(view: View) {
      Object.assign(state, { phase: auth.phase, authMessage: auth.message, limited: auth.limited, waiting: auth.waiting,
        removalFailed: auth.removalFailed, campWorkspace: auth.camp === null ? null : auth.camp?.workspaceId })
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
    const team = teammate(ctx, blueprint.teammate)
    const contracts = ctx.GetService("Contracts")
    const camp = contracts.Use<{ account: CampAccount | null; openAccount(): void }>("camp.smore.mcp")
    const roster = contracts.Use("camp.teammates")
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
        return info && text(info.profile) && text(info.workspaceId) ? info : null
      } catch { return null }
    }
    let active: ReturnType<typeof session> | undefined
    let loading: Promise<void> | undefined
    let owner: Location | undefined
    let relay: ReturnType<typeof Relay> | undefined
    let signed = -1
    let generation = 0
    let disposed = false
    let scope = ""
    function redraw() {
      if (disposed) return
      team.badge(active?.state.badge ?? 0)
      signal.Fire()
    }
    const auth = Grant(blueprint, ctx.GetService("Secrets"), ctx.GetService("Http"), loopback(ctx.GetService("Process")),
      url => ctx.GetService("System").OpenExternal(url), () => route(false), account, () => camp.Get()?.openAccount())
    async function bind(directory: string, id: string, member: () => boolean) {
      if (!member()) return
      if (!owner || owner.directory !== directory || owner.id !== id || !owner.member?.()) {
        owner = { directory, id, member }
        route(true)
      }
      await loading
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
        owner = undefined
        relay?.dispose()
        relay = undefined
        if (revision !== -1) {
          const valid = () => !disposed && auth.phase === "ready" && auth.revision === revision && server.IsLocal() && auth.aligned()
          const client = Contract(blueprint, Transport(auth, valid))
          relay = Relay(ctx, auth.workspace, client, valid, bind, detach, auth.camp?.profile)
        }
      }
      if (owner && !owner.member?.()) owner = undefined
      const gate = !routed && auth.phase !== "ready" ? { directory: "", id: "" } : undefined
      const local: Location | undefined = server.IsLocal() && (!routed || routed.serverId === "local") ?
        owner ?? (routed?.directory ? routed : gate) : undefined
      const next = local ? JSON.stringify([local.directory, local.id, revision, auth.workspace, !!local.member]) : ""
      if (!force && next === scope) return redraw()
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
        active = session(ctx, blueprint, auth, local, current, redraw, () => route(true))
        loading = active.load()
      }
      redraw()
    }
    function render(view: View, part: "panel" | "sidebar") {
      signal.Version()
      if (active?.current()) return active.view(view)[part]()
      return ui.text("Open a local session to review LinkedIn outreach.", { color: Tokens(view.dark).secondary })
    }
    ctx.AddPanel({ id: "main", title: blueprint.name, description: blueprint.role, icon: "speech-bubble",
      width: tokens.panel.width, render: view => render(view, "panel"), onClose: () => active?.close() })
    ctx.AddSlot({ id: "sidebar", at: "sidebar.section", render: view => render(view, "sidebar") })
    ctx.AddSlot({ id: "header", at: "session.header", render(view, props) {
      signal.Version()
      const current = () => {
        const routed = sessions.Routed()
        return !disposed && server.IsLocal() && routed?.serverId === "local" && routed.id === props.sessionId &&
          (!props.directory || routed.directory === props.directory) &&
          (!routed.agent?.startsWith("camp-team-") || routed.agent.endsWith("-ollie"))
      }
      if (props.active === false || (props.server && props.server !== "local") || !current()) return null
      return ui.button({
        key: "linkedin", text: props.compact ? undefined : blueprint.slash, icon: "speech-bubble", size: "small",
        variant: "ghost", label: `Toggle ${blueprint.name}`, help: `${blueprint.slash} · Alt+Shift+L`,
        pressed: layout.PanelState("main") === "visible", onPress: view.Handler(() => { if (current()) layout.TogglePanel("main") }),
      })
    } })
    ctx.AddCommand({ id: "open", title: blueprint.name, group: blueprint.name, section: "session", requiresSession: true,
      bind: blueprint.shortcut, slash: { name: blueprint.slash.slice(1) }, run: () => layout.TogglePanel("main") })
    ctx.AddCommand({ id: "dictate", title: `Dictate in ${blueprint.name}`, group: blueprint.name, section: "session",
      requiresSession: true, bind: "mod+alt+m", editable: true, enabled: () => !!active?.editable(), run: () => active?.dictate() })
    sessions.RoutedChanged.Connect(() => { active?.close(); route(false) })
    camp.Changed.Connect(() => { if (!disposed) auth.rebind() })
    roster.Changed.Connect(() => { if (!disposed) auth.rebind() })
    ctx.Disposing.Connect(() => { disposed = true; relay?.dispose(); active?.dispose(); team.dispose(); auth.dispose() })
    route(true)
    void auth.restore()
  })
}

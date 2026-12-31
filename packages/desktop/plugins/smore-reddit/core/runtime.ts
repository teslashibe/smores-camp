import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import type { Adapter, Blueprint, Contract as API, Filter, Item, Page, Teammate } from "./types"
import { Grant, loopback } from "./grant"
import { Transport, pollReceipt } from "./transport"
import { Contract, Refusal } from "./contract"
import { Ledger, merge } from "./ledger"
import { Guard, locked, skip, reconcile } from "./guard"
import { Tick } from "./tick"
import { Voice, examples, learn, suggest } from "./voice"
import { Settings, allowed, titles, settingsView, type Setting } from "./settings"
import { Surface, type ViewState, type Action } from "./surface"
import { Tokens, tokens } from "./tokens"

type SetupCode = "signed_out" | "checking" | "no_sender" | "connected"
type SetupStatus = { state: "ready" | "needs_setup" | "checking"; code: SetupCode; summary: string; workspaceId?: string }

interface Team {
  register(teammate: Teammate): string
  unregister(handle: string): void
  setBadge(handle: string, count: number): void
  setSetup?(handle: string, status: SetupStatus): boolean
  Generation(): void
}

function teammate(ctx: WindowContext, descriptor?: Teammate) {
  if (!descriptor) return { badge(_count: number) {}, setup(_next: SetupStatus) {}, dispose() {} }
  const live = ctx.GetService("Contracts").Use<Team>("camp.teammates")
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
    } catch { unbind() }
  }
  function bind() {
    if (disposed) return
    unbind()
    const team = live.Get()
    if (!team || !descriptor) return
    try {
      bound = { team, handle: team.register(descriptor) }
      team.setBadge(bound.handle, count)
      pushSetup()
    } catch (error) {
      console.warn("smore-reddit: camp.teammates registration failed:", error)
      unbind()
    }
  }
  bind()
  const listener = live.Changed.Connect(bind)
  return {
    dispose() { disposed = true; listener.Disconnect(); unbind() },
    badge(next: number) {
      if (disposed || count === next) return
      count = next
      try { if (bound) bound.team.setBadge(bound.handle, count) } catch { unbind() }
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

function session(ctx: WindowContext, blueprint: Blueprint, adapter: Adapter, auth: ReturnType<typeof Grant>,
                 directory: string, store: ReturnType<typeof Ledger>, current: () => boolean, redraw: () => void, reload: () => void) {
  const layout = ctx.GetService("Layout")
  const dialog = ctx.GetService("Dialog")
  const server = ctx.GetService("Server")
  const editor = ctx.CreateEditor()
  const state: ViewState = {
    page: "queue", filter: "New", items: [], selected: "", samples: [], lists: { settings: Settings(blueprint), sources: [] },
    manual: false, setup: false, message: "", busy: true, recording: false, editor, sources: ctx.CreateEditor(),
  }
  const ready = () => current() && auth.phase === "ready"
  const client = Contract(blueprint, Transport(auth, current))
  const api: API = {
    async tools() {
      if (!current()) throw new Refusal("signed_out")
      return client.tools()
    },
    async call(name, args, key) {
      if (!ready()) throw new Refusal("signed_out")
      return client.call(name, args, key)
    },
  }
  const item = () => state.items.find(row => row.id === state.selected)
  const editable = () => {
    const row = item()
    return current() && !state.review && state.page === "compose" && !!row && !locked(row) && layout.PanelState("main") === "visible"
  }
  const voice = Voice(ctx.GetService("Audio"), server, directory, editable, () => {
    state.recording = voice.recording
    if (current()) redraw()
  })
  let failed = false
  function error(problem: unknown) {
    if (!current()) return
    if (problem instanceof Refusal && problem.code === "charge_pending" && state.lists.settings.tickCadence) {
      state.lists.settings.tickCadence = 0
      tick.schedule()
      void persist("lists").catch(storageError)
    }
    const notice = problem instanceof Error && blueprint.notices && Object.hasOwn(blueprint.notices, problem.message)
      ? blueprint.notices[problem.message] : ""
    state.message = problem instanceof Refusal ? problem.message : notice || "Couldn’t complete that action. Check the workspace and reload."
    redraw()
  }
  function storageError() {
    failed = true
    if (!current()) return
    state.message = "Saved data changed or couldn’t be read or written. Copy any unsaved text before reloading."
    redraw()
  }
  async function persist(kind: "lists" | "queue" | "voice") {
    if (failed) throw new Error()
    try {
      if (kind === "queue") await store.write("queue", state.items)
      else if (kind === "lists") await store.write("lists", state.lists)
      else await store.write("voice", state.samples)
    } catch (problem) { storageError(); throw problem }
  }
  const save = () => persist("queue")
  const guard = Guard(api, adapter, save, () => ready() && !failed)
  const tick = Tick(api, adapter, state.lists, () => ready() && !failed, async rows => {
    state.items = merge(state.items, rows)
    await save()
    if (current()) redraw()
  }, task.delay, error)

  async function load() {
    try {
      const lists = await store.read("lists", state.lists)
      state.lists.settings = Settings(blueprint, lists.settings)
      state.lists.sources = lists.sources
      state.items = await store.read("queue", [])
      state.samples = await store.read("voice", [])
      const confirmed = new Map(state.items.filter(row => row.fields.learn !== "false" && row.state === "sent" && row.receiptId && row.approval)
        .map(row => [row.approval!.key, row.body]))
      if (state.samples.some(s => confirmed.get(s.key) !== s.body)) throw new Error("Unverified learning data")
      if (current() && ready()) tick.schedule()
    } catch {
      storageError()
    } finally {
      state.busy = false
      if (current()) redraw()
    }
  }

  function update() {
    const row = item()
    if (!current() || !row || locked(row) || editor.Text() === row.body) return
    row.body = editor.Text()
    row.edited = true
    if (row.suggestion) {
      delete row.suggestion
      delete row.detail
    }
    void save().catch(storageError)
    redraw()
  }
  editor.Changed.Connect(update)

  function select(row: Item) {
    state.selected = row.id
    state.page = "compose"
    editor.SetText(row.body)
    redraw()
  }

  function change(page: Page, filter: Filter) {
    if (!current() || state.busy || state.recording) return
    state.page = page
    state.filter = filter
    redraw()
  }

  let panelVersion = 0
  function review(version: number, title: string, exact: string, accept: string, cancel: string, notice?: string) {
    const visible = () => version === panelVersion && ready() && !failed && layout.PanelState("main") === "visible"
    if (state.review || !visible()) return Promise.resolve(false)
    return new Promise<boolean>(resolve => {
      function decide(value: boolean) {
        if (state.review?.decide !== decide) return
        state.review = undefined
        resolve(value && visible())
        if (current()) redraw()
      }
      state.review = { title, notice, exact, accept, cancel, decide }
      redraw()
    })
  }

  function close() {
    panelVersion++
    state.review?.decide(false)
    voice.cancel()
  }

  async function check(row: Item) {
    if (!row.approval || !ready() || !["checking", "queued", "submitted"].includes(row.state)) return
    await pollReceipt(async () => {
      const result = await adapter.receipt(api, row)
      if (ready()) {
        reconcile(row, result)
        await save()
        redraw()
      }
      return result
    }, seconds => task.wait(seconds), ready)
  }

  async function perform(action: Action, id?: string) {
    const version = panelVersion
    if (action === "reload") return reload()
    if (action === "manual") { state.manual = true; return }
    if (action === "signIn") { state.manual = false; return auth.start() }
    if (action === "reopen") return auth.reopen()
    if (action === "cancel") return auth.phase === "workspace" || auth.removalFailed ? auth.signOut() : auth.cancel()
    if (action === "paste") {
      const url = await dialog.PromptAsync({ title: "Paste the complete return address", secret: true })
      if (url && current()) await auth.accept(url)
      return
    }
    if (action === "choose") {
      const workspace = await dialog.PromptAsync({ title: "Workspace ID", body: "In the workspace you approved, open S’more Settings → General. Copy the Workspace ID and paste it here." })
      if (workspace && current()) await auth.choose(workspace.trim().toLowerCase(), api.tools)
      return
    }
    if (action === "select") {
      const row = state.items.find(entry => entry.id === id)
      if (row) select(row)
      return
    }
    if (failed) return storageError()
    if (action === "tick") return tick.now()
    if (action === "setup") {
      state.setup = !state.setup
      if (state.setup) state.sources.SetText(state.lists.sources.join("\n"))
      return
    }
    if (action === "saveList") {
      const sources = [...new Set(state.sources.Text().split(/\r?\n/).map(s => s.trim()).filter(Boolean))]
      if (ready() && adapter.setup && !await adapter.setup(api, sources, body =>
        review(version, "Update watched lists?", body, "Update lists", "Keep editing"))) return
      if (!current()) return
      state.lists.sources = sources
      await persist("lists")
      state.setup = false
      return
    }
    if (action === "new") {
      const name = await dialog.PromptAsync({ title: "Name this local draft" })
      if (!name?.trim() || !current()) return
      const row: Item = { id: `local:${Date.now()}`, title: name.trim(), context: "", body: "", timestamp: Date.now(),
        fields: { local: "true" }, state: "pending" }
      state.items.unshift(row)
      select(row)
      return save()
    }
    const row = item()
    if (!row) return
    const settings = state.lists.settings
    if (action === "skip") {
      skip(row)
      await save()
      state.page = "queue"
      return
    }
    if (action === "dictate" && !locked(row)) {
      try { await voice.toggle(editor, settings.microphone) }
      catch { state.message = "Check your microphone and the local dictation plugin." }
      return
    }
    if (!ready() || row.fields.local === "true") return
    if (action === "draft" && !locked(row)) {
      const before = row.body
      const draft = await suggest(api, adapter, row, examples(state.samples, settings))
      const same = () => ready() && row === item() && before === row.body && !locked(row)
      if (!same()) return
      row.suggestion = draft.pending
      row.detail = draft.message
      if (draft.text && draft.text !== before && await review(version, "Use this suggestion?", draft.text,
        "Use suggestion", "Keep my text", "Check the names, numbers and claims before sending.") && same()) {
        editor.SetText(draft.text)
        return update()
      }
      if (same()) await save()
    }
    if (action === "send") {
      const problem = await guard.send(row, settings, (_, parts) =>
        review(version, `Send with ${blueprint.name}?`, parts.exact, "Send exactly this", "Keep editing", parts.notice))
      if (problem) state.message = problem
      else if (row.approval) await check(row)
    }
    if (action === "receipt") await check(row)
    if (action === "withdraw") await guard.withdraw(row, body =>
      review(version, "Withdraw this invitation and stop future invitations?", body, "Withdraw and stop", "Keep invitation",
        "This permanently stops invitations to this person from this workspace."))
    if (action === "learn" && learn(state.samples, row, settings)) await persist("voice")
  }

  async function configure(key: Setting, field?: string) {
    const settings = state.lists.settings
    if (key === "signOut") return auth.signOut()
    if (key === "workspace") {
      if (auth.removalFailed) {
        state.manual = false
        return
      }
      if (ready()) {
        const ok = await dialog.ConfirmAsync({ title: "Switch workspace?", body: "Sign out here, then approve another workspace in your browser." })
        if (!ok || !current()) return
        const signingOut = auth.signOut()
        const revision = auth.revision
        await signingOut
        if (revision !== auth.revision) return
      }
      state.manual = false
      if (auth.phase === "signed_out" || auth.phase === "error" || auth.phase === "expired") await auth.start()
      return
    }
    if (failed) return storageError()
    if (key === "learningEnabled") settings.learningEnabled = !settings.learningEnabled
    else if (key === "microphone") {
      const choice = await voice.choose(dialog, settings.microphone)
      if (choice == null) return
      settings.microphone = choice
    } else if (key === "channel") {
      const spec = blueprint.settings?.find(entry => entry.key === field)
      if (!spec) return
      const value = await dialog.PromptAsync({ title: spec.label, initial: settings.channel[spec.key] })
      if (value == null) return
      settings.channel[spec.key] = value.trim()
    } else {
      const value = await dialog.PromptAsync({ title: titles[key], initial: String(settings[key]) })
      if (value == null) return
      if (!/^\d+$/.test(value) || !allowed(key, Number(value))) {
        state.message = "Choose a whole number within the allowed range."
        return
      }
      settings[key] = Number(value)
    }
    if (!current()) return
    await persist("lists")
    if (ready()) tick.schedule()
  }

  async function run(work: () => Promise<void>) {
    if (state.busy || !current()) return
    if (!failed) state.message = ""
    state.busy = true
    redraw()
    try { await work() } catch (problem) { if (!failed) error(problem) }
    finally { state.busy = false; if (current()) redraw() }
  }
  const act = (action: Action, id?: string) => {
    if (!current()) return
    if (action === "open") layout.OpenPanel("main")
    else if (!state.recording || action === "dictate") void run(() => perform(action, id))
  }
  editor.KeyPressed.Connect(key => {
    if (key === "Escape") voice.cancel()
    else if (editable()) act("dictate")
  })
  return { load, state, current, editable, dictate: () => act("dictate"), close,
    surface: (view: View) => Surface(ui, Tokens(view.dark), blueprint, state, auth, act, change, settingsView,
      (key, field) => { if (!state.recording) void run(() => configure(key, field)) }),
    dispose() { tick.dispose(); close() },
  }
}

export function mountPlugin(blueprint: Blueprint, adapter: Adapter) {
  return plugin.defineWindow(ctx => {
    const layout = ctx.GetService("Layout")
    const sessions = ctx.GetService("Sessions")
    const server = ctx.GetService("Server")
    const disk = ctx.GetService("Workspace")
    const signal = ctx.CreateSignal<[]>()
    const team = teammate(ctx, blueprint.teammate)
    const roster = ctx.GetService("Contracts").Use<Team>("camp.teammates")
    const integrated = ctx.GetService("App").PluginOptions?.().campSharedLogin === true || !!roster.Get()
    let active: ReturnType<typeof session> | undefined
    let accountState: "checking" | "ready" | "needs_setup" = "checking"
    let checkedRevision = -1
    let restoring = true
    let generation = 0
    let scope = ""
    let disposed = false

    const auth = Grant(blueprint, ctx.GetService("Secrets"), ctx.GetService("Http"), loopback(ctx.GetService("Process")),
      url => ctx.GetService("System").OpenExternal(url), () => route(false))

    function currentSetup(): SetupStatus {
      if (auth.phase === "waiting" || (restoring && auth.phase !== "ready")) {
        return { state: "checking", code: "checking", summary: "Checking connected Reddit account." }
      }
      if (auth.phase !== "ready" || !server.IsLocal()) {
        return { state: "needs_setup", code: "signed_out", summary: "Sign in to S’more and choose a workspace in Settings → S’more account." }
      }
      if (accountState === "checking") {
        return { state: "checking", code: "checking", summary: "Checking connected Reddit account.", workspaceId: auth.workspace }
      }
      if (accountState === "ready") {
        return { state: "ready", code: "connected", summary: "Reddit account connected.", workspaceId: auth.workspace }
      }
      return { state: "needs_setup", code: "no_sender", summary: "Connect or select a Reddit account in Rufus · Reddit (/smore-reddit).", workspaceId: auth.workspace }
    }

    function redraw() {
      if (disposed) return
      team.badge(active?.state.items.filter(row => row.state === "pending").length ?? 0)
      team.setup(currentSetup())
      signal.Fire()
    }

    function route(force: boolean) {
      if (disposed) return
      if (auth.phase !== "ready" || !server.IsLocal()) {
        checkedRevision = -1
        accountState = "checking"
      } else if (auth.revision !== checkedRevision) {
        const rev = auth.revision
        checkedRevision = rev
        accountState = "checking"
        const valid = () => !disposed && auth.phase === "ready" && auth.revision === rev && server.IsLocal()
        const checkApi = Contract({ ...blueprint, requiredTools: ["smore_list_reddit_connections"] }, Transport(auth, valid))
        void checkApi.call<{ connections?: { connection_id?: string; username?: string; status?: string; can_send?: boolean }[] }>("smore_list_reddit_connections", {}).then(res => {
          if (!valid()) return
          const ok = Array.isArray(res?.connections) && res.connections.some(row =>
            Boolean(row?.connection_id && row.can_send === true && row.status === "connected" && row.username?.replace(/^\/?u\//i, "")))
          accountState = ok ? "ready" : "needs_setup"
          redraw()
        }).catch(() => {
          if (!valid()) return
          accountState = "needs_setup"
          redraw()
        })
      }
      const routed = sessions.Routed()
      const local = routed && routed.serverId === "local" && server.IsLocal() && routed.directory
      const next = local ? JSON.stringify([routed.serverId, routed.directory, routed.id, auth.phase === "ready" ? auth.workspace : ""]) : ""
      if (!force && next === scope) return redraw()
      scope = next
      const id = ++generation
      active?.dispose()
      active = undefined
      if (routed && local) {
        const { id: sessionId, directory } = routed
        function current() {
          if (disposed || generation !== id) return false
          const now = sessions.Routed()
          return !!now && server.IsLocal() && now.id === sessionId && now.directory === directory && now.serverId === "local"
        }
        const store = Ledger(disk, blueprint.id, next, current)
        active = session(ctx, blueprint, adapter, auth, directory, store, current, redraw, () => route(true))
        void active.load()
      }
      redraw()
    }
    function render(view: View, part: "panel" | "sidebar") {
      signal.Version()
      if (active?.current()) return active.surface(view)[part]()
      return ui.text("Open a local session to review drafts.", { color: Tokens(view.dark).secondary })
    }
    ctx.AddPanel({ id: "main", title: "Rufus · Reddit", description: blueprint.role, icon: "globe", order: 27,
      width: tokens.panel.width, mobile: { title: "Rufus · Reddit", kind: "drawer", icon: "globe", order: 27 },
      render: view => render(view, "panel"), onClose: () => active?.close() })
    ctx.AddSlot({ id: "sidebar", at: "sidebar.section", order: 27, render: view => {
      roster.Generation()
      if (integrated || roster.Get() || !active?.current()) return null
      return render(view, "sidebar")
    } })
    ctx.AddCommand({ id: "open", title: blueprint.name, group: blueprint.name, section: "session", requiresSession: true,
      bind: blueprint.shortcut, slash: { name: blueprint.slash.slice(1) }, run: () => layout.TogglePanel("main") })
    ctx.AddCommand({ id: "dictate", title: `Dictate in ${blueprint.name}`, group: blueprint.name, section: "session",
      requiresSession: true, bind: "mod+alt+m", editable: true, enabled: () => !!active?.editable(), run: () => active?.dictate() })
    sessions.RoutedChanged.Connect(() => route(false))
    ctx.Disposing.Connect(() => { disposed = true; active?.dispose(); team.dispose(); auth.dispose() })
    route(true)
    void auth.restore().finally(() => { restoring = false; redraw() })
  })
}

import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import { createActions } from "./action"
import { createAPI, type CampChannel } from "./api"
import { XCache } from "./core/cache"
import { Debug, type Inspector } from "./core/debug"
import { SignInWeb } from "./core/signInWeb"
import { Tokens, tokens } from "./core/tokens"
import { due, type XList } from "./lists"
import { renderOfflinePanel, renderPanel, renderSidebar, sendDialog } from "./panel"
import { displayStatus, locked, matchesSender, postLink, status, visibleItems, workspaceFiles } from "./queue"
import { createSession } from "./session"
import { preferences } from "./settings"
import {
  createViewQueries, matchesListQuery, parseCampBinding, registerTeammate, tweetyTeammate,
  type Runtime, type State, type Team,
} from "./teammate"
import type { Field, FilterTab, ListFilter, OutreachViewState, Screen, Tab } from "./types"
import { createVoice, type MicSettings } from "./voice"

export { filterToOutbox, matchesItemQuery, matchesListQuery, outboxToFilter, tweetyTeammate, type State } from "./teammate"
export type OutreachEnv = ReturnType<typeof setup>

const rebindGrace = 15000

export function setup(ctx: WindowContext, api = createAPI(ctx)) {
  const app = ctx.GetService("App")
  const layout = ctx.GetService("Layout")
  const sessions = ctx.GetService("Sessions")
  const server = ctx.GetService("Server")
  const workspace = ctx.GetService("Workspace")
  const dialog = ctx.GetService("Dialog")
  const confirmation = sendDialog(ctx)
  const system = ctx.GetService("System")
  const menu = ctx.GetService("Menu")
  const store = ctx.GetService("Store")
  const contracts = ctx.GetService("Contracts")
  const files = workspaceFiles(workspace, store, system)
  const prefs = preferences(store)
  const cache = XCache()
  const mic = store.Value<MicSettings>("microphone", { deviceId: "", live: false })
  const views = store.SessionValue<OutreachViewState>("view-state", { tab: "Dashboard", selectedId: "", filter: "all" })
  const roster = contracts.Use<Team>("camp.teammates")
  const campChannel = contracts.Use<CampChannel>("camp.smore.mcp.x")
  const bundled = app.PluginOptions?.().campSharedLogin === true
  const integrated = bundled || !!roster.Get() || !!campChannel.Get()
  const team = registerTeammate(roster, tweetyTeammate)
  const changed = ctx.CreateSignal<[]>()
  let heldBadge = 0
  let heldIdentity = ""
  let holdUntil = 0

  const editors = {
    reply: ctx.CreateEditor(),
    dm: ctx.CreateEditor(),
    notes: ctx.CreateEditor(),
    name: ctx.CreateEditor(),
    queries: ctx.CreateEditor(),
    threshold: ctx.CreateEditor(),
    maxPostsPerTick: ctx.CreateEditor(),
    search: ctx.CreateEditor(),
    comment: ctx.CreateEditor(),
  }

  const initialSettings = prefs.read()
  const state: State = {
    tab: "Dashboard",
    listFilter: "All",
    outboxListId: "",
    detailOpen: false,
    listDetailOpen: false,
    queue: null,
    context: {},
    selectedId: "",
    filter: "all",
    screen: "list",
    field: "reply",
    expanded: false,
    loading: false,
    cached: false,
    dirty: false,
    busy: false,
    error: "",
    local: false,
    localReview: false,
    usesCamp: integrated,
    campWorkspace: integrated ? null : undefined,
    workspaceName: "Local review",
    workspaceId: "",
    signedIn: false,
    signingIn: false,
    senders: [],
    oldest: false,
    settings: initialSettings,
    lists: [],
    listId: "",
    sheet: false,
    cadence: initialSettings.cadence,
    autoEnabled: false,
    routinesPaused: false,
    form: { ...initialSettings },
    formError: "",
  }

  let session!: ReturnType<typeof createSession>
  let actions!: ReturnType<typeof createActions>

  const currentRoute = () => {
    const s = sessions.Routed()
    return !rt.disposed && !!rt.sid && s?.id === rt.sid && s.serverId === rt.serverId && s.directory === rt.directory && server.IsLocal()
  }
  const routedToFolder = (targetDir: string, atFolder = rt.folderEpoch) => {
    const s = sessions.Routed()
    return !rt.disposed && !!rt.sid && atFolder === rt.folderEpoch && server.IsLocal() &&
      !!targetDir && s?.serverId === rt.serverId && s?.directory === targetDir && rt.directory === targetDir
  }
  const { searchQuery, clearSearch, visibleOutboxItems, syncVisibleList, selectFromQueue } = createViewQueries(
    state,
    editors,
    value => { rt.syncing = value },
  )
  const redraw = () => {
    if (rt.disposed) return
    const identity = server.IsLocal() ? session.currentIdentity() : ""
    if (identity !== heldIdentity) {
      heldIdentity = identity
      heldBadge = 0
      holdUntil = 0
    }
    const pending = state.signedIn && state.queue ? visibleItems(state.queue.items, "pending", state.oldest).length : 0
    if (state.signedIn && !state.loading) {
      heldBadge = pending
      holdUntil = 0
    } else if (identity && heldBadge && !holdUntil) {
      holdUntil = Date.now() + rebindGrace
      task.delay(rebindGrace / 1000, () => {
        if (!rt.disposed && holdUntil && Date.now() >= holdUntil) {
          heldBadge = 0
          holdUntil = 0
          redraw()
        }
      })
    }
    const badge = state.signedIn && !state.loading ? pending : identity && holdUntil && Date.now() < holdUntil ? heldBadge : 0
    team.badge(badge)
    team.setup(session.currentSetup())
    changed.Fire()
  }
  const scheduleReceipts = () => {
    rt.receiptTimer?.cancel()
    rt.receiptTimer = undefined
    const list = rt.selectedList()
    state.autoEnabled = rt.onlineQueue() && !!list && list.cadence === "hourly" && !state.routinesPaused
    if (!currentRoute() || !rt.onlineQueue()) return
    const pending = state.queue?.items.find(i => i.send && status(i) === "checking" && (rt.attempts.get(i.send.key) ?? 8) < 8)
    if (!pending?.send) return
    const count = rt.attempts.get(pending.send.key) || 0
    rt.receiptTimer = task.delay(Math.min(60, 2 ** count), () => {
      rt.receiptTimer = undefined
      if (rt.frozen() || state.dirty || !state.queue?.items.includes(pending)) return scheduleReceipts()
      return actions.checkDelivery(pending, true)
    })
  }

  const signInWeb = SignInWeb(ctx, ui, () => currentRoute() && !state.signedIn && !state.localReview, redraw)
  const debug = Debug(
    ctx,
    ui,
    { get directory() { return rt.directory }, get id() { return rt.sid } },
    currentRoute,
    redraw,
    signInWeb.describe,
    editors.comment,
  )
  const panelVisible = () => currentRoute() && !debug.active() && layout.PanelState("main") === "visible"
  const voice = createVoice(
    server,
    () => panelVisible() && state.tab === "Outbox" && !!rt.current(),
    redraw,
    () => actions.flush(),
    ctx.GetService("Audio"),
    mic,
  )

  const rt: Runtime = {
    ctx, api, server, workspace, dialog, confirmation, system, store, files, prefs, cache, views,
    roster, campChannel, sessions, signInWeb, debug, voice, editors, state,
    watchers: [],
    attempts: new Map(),
    unsaved: new Map(),
    workspaceRoutineState: new Map(),
    pausedRoutineIds: new Map(),
    integrated,
    relay: undefined,
    relayKey: "",
    accountsChecked: false,
    checkingAccounts: false,
    sid: "",
    serverId: "",
    directory: "",
    binding: "",
    epoch: 0,
    folderEpoch: 0,
    reading: 0,
    revision: 0,
    accountRead: 0,
    accountVersion: 0,
    lastRaw: null,
    listsRaw: "",
    disposed: false,
    syncing: false,
    saveTask: undefined,
    saveTimer: undefined,
    receiptTimer: undefined,
    previousTab: "Dashboard",
    currentRoute,
    routedToFolder,
    recording: () => voice.state.phase !== "idle",
    current: () => state.queue?.items.find(i => i.id === state.selectedId),
    selectedList: () => state.lists.find(l => l.id === state.listId),
    valid: (route: number) => route === rt.epoch && currentRoute(),
    frozen: () => !currentRoute() || debug.active() || state.busy || state.signingIn || rt.recording(),
    canSend: () => !!(rt.binding && rt.lastRaw !== null && !state.cached && state.signedIn && state.sender && state.queue &&
      matchesSender(state.queue, state.sender) &&
      (rt.current()?.mode !== "dm" || !rt.current()?.replySender || rt.current()?.replySender === state.sender.userId)),
    onlineQueue: () => !!rt.binding && rt.lastRaw !== null && !state.cached && state.queue?.delivery !== "manual" && !state.error,
    searchQuery,
    clearSearch,
    visibleOutboxItems,
    syncVisibleList,
    selectFromQueue,
    clearProgress: () => { if (state.receipt?.kind === "working") state.receipt = undefined },
    notice: (kind, message) => { state.receipt = { kind, text: message }; redraw() },
    persistViewState: () => { if (rt.sid) views.Set(rt.sid, { tab: state.tab, selectedId: state.selectedId, filter: state.filter }) },
    redraw,
    scheduleReceipts,
  }

  session = createSession(rt, {
    bind: (item, field, persist) => actions.bind(item, field, persist),
    flush: () => actions.flush(),
    save: () => actions.save(),
  })
  actions = createActions(rt, session)

  for (const e of [editors.reply, editors.dm, editors.notes]) e.Changed.Connect(() => actions.flush())
  editors.search.Changed.Connect(() => {
    if (rt.disposed || rt.syncing) return
    if (!rt.frozen()) {
      actions.flush()
      state.listDetailOpen = false
      state.detailOpen = false
      syncVisibleList()
      if (state.queue) {
        const visible = visibleOutboxItems()
        if (visible.length && !visible.some(i => i.id === state.selectedId)) {
          actions.bind(visible[0])
          scheduleReceipts()
          return
        }
      }
      scheduleReceipts()
    }
    redraw()
  })
  for (const editor of [editors.reply, editors.dm, editors.notes]) {
    editor.KeyPressed.Connect(key => {
      if (key === "Escape") voice.cancel()
      else if (editor === editors[state.field]) void actions.dictate()
    })
  }
  for (const editor of [editors.name, editors.queries, editors.threshold, editors.maxPostsPerTick]) {
    editor.Changed.Connect(() => { if (!rt.disposed && !rt.syncing) redraw() })
  }
  for (const editor of [editors.name, editors.queries]) {
    editor.KeyPressed.Connect(key => {
      if (key === "Escape" && state.sheet && !rt.frozen()) {
        state.sheet = false
        state.listDetailOpen = false
        redraw()
      }
    })
  }
  prefs.changed.Connect(() => { state.settings = prefs.read(); redraw() })

  function setTab(next: Tab) {
    if (rt.frozen()) return
    actions.flush()
    if (next === "Settings" && state.tab !== "Settings") {
      rt.previousTab = state.tab
      state.form = { learning: state.settings.learning, cadence: state.settings.cadence }
      state.formError = ""
      editors.threshold.SetText(String(state.settings.threshold))
      editors.maxPostsPerTick.SetText(String(state.settings.maxPostsPerTick))
    }
    if (next !== state.tab) {
      state.sheet = false
      state.detailOpen = false
      state.listDetailOpen = false
      if (next !== "Outbox") state.outboxListId = ""
    }
    state.tab = next
    state.screen = next === "Settings" ? "settings" : next === "Outbox" ? "draft" : "list"
    if (next === "Lists") { syncVisibleList(); scheduleReceipts() }
    if (next === "Outbox" && state.queue) {
      const visible = visibleOutboxItems()
      if (visible.length && !visible.some(i => i.id === state.selectedId)) {
        actions.bind(visible.find(i => displayStatus(i) === "pending") || visible[0])
        return
      }
    }
    rt.persistViewState()
    redraw()
  }

  const screen = (next: Screen) => setTab(next === "settings" ? "Settings" : next === "draft" ? "Outbox" : "Lists")
  const env = {
    state, editors, voice,
    dictate: actions.dictate,
    select: actions.select,
    reload: session.reload,
    decide: actions.decide,
    consent: actions.consent,
    copyDraft: actions.copyDraft,
    screen, setTab,
    signIn: session.signIn,
    signOut: () => session.signOut(actions.run),
    switchWorkspace: () => session.switchWorkspace(actions.run),
    cancelSignIn: session.cancelSignIn,
    enterLocalReview: () => { if (!rt.frozen()) { state.localReview = true; signInWeb.close(); redraw() } },
    openSettingsUrl: () => {
      const ws = state.workspaceId ? `&workspace_id=${encodeURIComponent(state.workspaceId)}` : ""
      system.OpenExternal(`https://app.makesmores.com/app/settings?platform=x${ws}`)
    },
    checkingAccounts: () => !rt.accountsChecked,
    canSend: rt.canSend,
    draft: actions.draft,
    checkDelivery: () => actions.checkDelivery(),
    tick: (id?: string) => actions.tick(id),
    saveSettings: actions.saveSettings,
    flipLearning: actions.flipLearning,
    flipDefaultCadence: actions.flipDefaultCadence,
    promptThreshold: actions.promptThreshold,
    promptMaxPosts: actions.promptMaxPosts,
    createList: actions.createList,
    toggleAuto: (id?: string) => actions.toggleAuto(id),
    toggleSheet: () => {
      if (rt.frozen()) return
      actions.flush()
      state.sheet = !state.sheet
      if (state.sheet) {
        state.tab = "Lists"
        state.screen = "list"
        state.detailOpen = false
        state.outboxListId = ""
        state.listDetailOpen = true
        state.cadence = state.settings.cadence
        rt.persistViewState()
      } else state.listDetailOpen = false
      redraw()
    },
    toggleCadence: () => { if (!rt.frozen()) { state.cadence = state.cadence === "off" ? "hourly" : "off"; redraw() } },
    toggleSetting: (key: "learning" | "cadence") => key === "learning" ? actions.flipLearning() : actions.flipDefaultCadence(),
    closeSettings: () => setTab(rt.previousTab),
    toggleSort: () => { if (!rt.frozen()) { actions.flush(); state.oldest = !state.oldest; redraw() } },
    chooseSender: (id: string) => { if (!rt.frozen()) { session.chooseAccount(id); redraw() } },
    chooseList: (id: string) => {
      if (rt.frozen()) return
      actions.flush()
      if (!id) { state.listDetailOpen = false; redraw(); return }
      const list = state.lists.find(l => l.id === id)
      if (!list) return
      if ((state.listFilter === "Hourly" && list.cadence !== "hourly") || (state.listFilter === "Off" && list.cadence !== "off")) {
        state.listFilter = "All"
      }
      if (!matchesListQuery(list, searchQuery())) clearSearch()
      state.tab = "Lists"
      state.screen = "list"
      state.detailOpen = false
      state.outboxListId = ""
      state.listId = id
      state.listDetailOpen = true
      state.sheet = false
      rt.persistViewState()
      scheduleReceipts()
      redraw()
    },
    openListOutbox: (id: string) => {
      if (rt.frozen()) return
      actions.flush()
      state.outboxListId = id
      state.filter = "all"
      state.detailOpen = false
      if (id && searchQuery() && state.queue && !visibleOutboxItems().length && state.queue.items.some(i => i.listId === id)) {
        clearSearch()
      }
      setTab("Outbox")
      if (state.queue) {
        const visible = visibleOutboxItems()
        if (visible.length && !visible.some(i => i.id === state.selectedId)) {
          actions.bind(visible.find(i => displayStatus(i) === "pending") || visible[0])
        }
      }
    },
    setListFilter: (next: ListFilter) => {
      if (rt.frozen()) return
      state.listFilter = next
      state.listDetailOpen = false
      syncVisibleList()
      scheduleReceipts()
      redraw()
    },
    dismissReceipt: () => { state.receipt = undefined; redraw() },
    chooseMic: (anchorKey = "mic-options") => {
      if (!rt.frozen()) void voice.chooseMic(menu, anchorKey, () => panelVisible() && (state.signedIn || state.localReview))
    },
    version: () => [changed.Version(), ...Object.values(editors).map(e => e.Version())].join(":"),
    open: () => layout.OpenPanel("main"),
    link: (url: string) => {
      if (!debug.active() && (postLink(url) || /^https:\/\/(?:github\.com\/[\w.-]+\/[\w.-]+\/?|(?:app\.)?makesmores\.com(?:\/\S*)?)$/.test(url))) {
        system.OpenExternal(url)
      }
    },
    field: (field: Field) => { if (!rt.frozen()) { actions.flush(); voice.state.message = ""; state.field = field; redraw() } },
    filter: (filter: FilterTab) => {
      if (rt.frozen()) return
      actions.flush()
      state.filter = filter
      state.detailOpen = false
      if (state.queue) {
        const visible = visibleOutboxItems()
        if (visible.length && !visible.some(i => i.id === state.selectedId)) { actions.bind(visible[0]); return }
      }
      rt.persistViewState()
      redraw()
    },
    expand: () => { state.expanded = !state.expanded; redraw() },
    reset: () => {
      const item = rt.current()
      const key = state.field
      if (!item || rt.frozen() || state.cached || rt.lastRaw === null || key === "notes" || locked(status(item, key))) return
      const editor = editors[key]
      editor.SelectAll()
      editor.Insert(key === "dm" ? item.originalDm : item.originalReply)
      actions.flush()
    },
    routineState: (wsId = state.workspaceId) => rt.workspaceRoutineState.get(wsId),
    dueLists: (now = Date.now()) => state.lists.filter(l => due(l, now)),
    web: signInWeb.render,
    inspector: (view: View, props: PanelProps): Inspector => {
      const palette = Tokens(!!view.dark)
      const page = !state.signedIn && !state.localReview ? "Sign in" as const : undefined
      return debug.view(view, palette, props, state.tab, page, rt.recording())
    },
  }

  ctx.AddPanel({
    id: "main",
    title: "Tweety · X",
    description: "Find X posts, write replies and review follow-up DMs",
    icon: "speech-bubble",
    order: 25,
    width: tokens.panel.width,
    mobile: { title: "Tweety · X", kind: "drawer", icon: "speech-bubble", order: 25 },
    render: (view, props) => {
      env.version()
      return !state.local ? renderOfflinePanel(view) : renderPanel(view, env, props)
    },
    onClose: ({ sessionId }) => {
      if (sessionId !== rt.sid) return
      debug.clear()
      signInWeb.close()
      confirmation.cancel()
      state.receipt?.cancelReview?.()
      if (rt.recording()) voice.cancel()
      actions.flush()
      void actions.save()
    },
    onFocus: ({ sessionId }) => {
      if (sessionId !== rt.sid) return
      confirmation.check()
      if (!state.busy && !state.signingIn) { void session.load(); if (currentRoute()) void session.accounts(rt.epoch) }
    },
  })

  ctx.AddSlot({ id: "sidebar", at: "sidebar.section", order: 25, render: view => {
    roster.Generation()
    if (app.PluginOptions?.().campSharedLogin === true || rt.integrated || roster.Get()) return null
    return renderSidebar(view, env)
  } })

  ctx.AddSlot({ id: "header", at: "session.header", render(view, props) {
    changed.Version()
    const isCurrent = () => {
      const routed = sessions.Routed()
      return !rt.disposed && server.IsLocal() && routed?.serverId === "local" && routed.id === props.sessionId &&
        (!props.directory || routed.directory === props.directory) && Boolean(routed.agent?.endsWith("-tweety"))
    }
    if (props.active === false || (props.server && props.server !== "local") || !isCurrent()) return null
    return ui.button({
      key: "x",
      text: props.compact ? undefined : "Tweety · X",
      icon: "speech-bubble",
      size: "small",
      variant: "ghost",
      label: "Toggle Tweety · X",
      help: "/smore-x · Alt+Shift+X",
      pressed: layout.PanelState("main", props.sessionId) === "visible",
      onPress: view.Handler(() => { if (isCurrent()) layout.TogglePanel("main", { sessionId: props.sessionId }) }),
    })
  } })

  ctx.AddCommand({
    id: "open",
    title: "Toggle S’more X",
    group: "S’more X",
    section: "session",
    bind: "alt+shift+x",
    slash: { name: "smore-x" },
    requiresSession: true,
    keywords: "lists outbox outreach x dm reply smore camp tweety",
    run: () => layout.TogglePanel("main"),
  })

  ctx.AddCommand({
    id: "dictate",
    title: "Start or stop dictation",
    group: "S’more X",
    section: "session",
    bind: "mod+alt+m",
    requiresSession: true,
    editable: true,
    enabled: () => layout.PanelState("main") === "visible" && !debug.active() && state.tab === "Outbox" && !!rt.current(),
    run: () => { void actions.dictate() },
  })

  roster.Changed.Connect(() => { if (!rt.disposed) { session.resolveCampState(); redraw() } })
  campChannel.Changed.Connect(() => { if (!rt.disposed) { session.resolveCampState(); session.syncRelay(); redraw() } })

  ctx.Disposing.Connect(() => {
    rt.disposed = true
    rt.folderEpoch++
    rt.pausedRoutineIds.clear()
    rt.relay?.dispose()
    rt.relay = undefined
    team.dispose()
    session.cleanup()
    for (const editor of Object.values(editors)) { editor.Blur?.(); editor.SetText("") }
  })

  api.accountChanged.Connect(() => {
    rt.accountRead++
    const prevCamp = parseCampBinding(rt.binding)
    const nextChannel = campChannel.Get()?.account
    const sameWorkspace = !!(prevCamp && nextChannel && prevCamp.profile === nextChannel.profile?.trim() &&
      prevCamp.workspaceId === nextChannel.workspaceId?.trim())
    if (!sameWorkspace) {
      rt.accountsChecked = false
      rt.checkingAccounts = false
      confirmation.cancel()
      session.cancelSignIn()
      state.sender = undefined
      state.signedIn = false
      state.senders = []
      session.setAccount("")
    }
    session.resolveCampState()
    session.syncRelay()
    if (!currentRoute()) {
      redraw()
      if (server.IsLocal()) void session.probeAccounts(rt.epoch)
      return
    }
    scheduleReceipts()
    redraw()
    void session.accounts(rt.epoch)
  })

  sessions.RoutedChanged.Connect(session.route)
  session.route()
  return env
}

export default plugin.defineWindow(ctx => { setup(ctx) })

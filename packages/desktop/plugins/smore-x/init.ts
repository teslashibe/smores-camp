import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import { createAPI, SubmitRejected, type CampChannel } from "./api"
import { XCache } from "./core/cache"
import { processFolderIO, Relay, type FolderIO } from "./core/chat"
import { Debug, type Inspector } from "./core/debug"
import { SignInWeb } from "./core/signInWeb"
import { Tokens, tokens } from "./core/tokens"
import { collect, due, listsPath, makeList, mergePosts, parseLists, type XList } from "./lists"
import { renderOfflinePanel, renderPanel, renderSidebar, sendDialog } from "./panel"
import {
  applyReceipt, archiveHandoff, contextFor, contextPath, displayStatus, issue, locked, matchesSender,
  mergeUpdates, parseQueue, postLink, queuePath, setState, status, submission, text, update, visibleItems, workspaceFiles,
} from "./queue"
import { preferences, type Settings } from "./settings"
import type {
  ConnectedSender, Context, Field, FilterTab, ListFilter, OutboxFilter, OutreachItem, OutreachQueue,
  OutreachViewState, Screen, Tab,
} from "./types"
import { createVoice, type MicSettings } from "./voice"

interface Teammate {
  id: string
  pluginId: string
  name: string
  role: string
  faceSvg: string
  line: string
  says: string
  panelId: string
  slash: string
  requiresSmoreAuth: boolean
  jobs: { id: string; title: string; line: string; choices: string[]; prompt: string }[]
}

type SetupCode = "signed_out" | "checking" | "no_sender" | "connected"
type SetupStatus = { state: "ready" | "needs_setup" | "checking"; code: SetupCode; summary: string; workspaceId?: string }

interface Team {
  register(teammate: Teammate): string
  unregister(handle: string): void
  setBadge(handle: string, count: number): void
  setSetup?(handle: string, status: SetupStatus): boolean
}

const rebindGrace = 15000

const birdFace = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
  <rect width="24" height="24" rx="12" fill="#E6ECDD"/>
  <path d="M16.2 12.2L20.5 6.4Q21.6 6.8 21.1 8.1L17.9 14.1Z" fill="#2C3C31"/>
  <path d="M17.7 10.6L20.2 7.2" fill="none" stroke="#F5F4EE" stroke-width=".6" stroke-linecap="round"/>
  <ellipse cx="12.5" cy="14.2" rx="6.2" ry="4.6" fill="#4B6753"/>
  <path d="M6.8 14.6Q7.6 18.4 12.4 18.8Q14.8 18.8 15.8 17.6Q12.2 16.6 9.8 13.6Q7.6 13.1 6.8 14.6Z" fill="#F2CB5E"/>
  <path d="M10.5 13.2Q13.6 12.1 17.2 13.4Q18.4 14.6 16.9 15.9Q14.1 16.5 11.4 15.2Q10.1 14.2 10.5 13.2Z" fill="#2C3C31"/>
  <path d="M12.2 13.9L16.3 14.4M12.8 15.2L16.1 15.5" fill="none" stroke="#F5F4EE" stroke-width=".55" stroke-linecap="round"/>
  <circle cx="9.6" cy="9.4" r="4.1" fill="#4B6753"/>
  <path d="M5.6 8.9Q6.5 5.3 9.9 5.3Q13.1 5.3 13.7 8.4Q10.2 7.5 5.6 8.9Z" fill="#2C3C31"/>
  <path d="M6.1 9.5L2.7 10.7L6.2 11.4Z" fill="#2C3C31"/>
  <circle cx="8.2" cy="9.3" r="1.05" fill="#1E2A22"/>
  <circle cx="7.9" cy="9" r=".35" fill="#FFF8F1"/>
  <path d="M10.5 18.6L10.2 21M12.6 18.6L12.6 21M9.2 21L13.8 21" fill="none" stroke="#8B5632" stroke-width=".85" stroke-linecap="round"/>
</svg>`

export const tweetyTeammate: Teammate = {
  id: "tweety",
  pluginId: "smore-x",
  name: "Tweety",
  role: "X outreach",
  faceSvg: birdFace,
  line: "Finds X posts worth replying to and tracks follow-up DMs",
  says: "Open /smore-x to review posts waiting for a reply.",
  panelId: "smore-x:main",
  slash: "/smore-x",
  requiresSmoreAuth: true,
  jobs: [
    {
      id: "list-refresh",
      title: "List refresh",
      line: "Refresh due X lists within saved search limits and stage matching posts",
      choices: ["hourly", "twice", "wd-0900"],
      prompt: "Run tweety_refresh_lists to refresh due hourly X lists within the saved query and post limits. Summarize new posts staged in Outbox and point me to /smore-x to review them. Never send or approve anything.",
    },
    {
      id: "reply-check",
      title: "Reply check",
      line: "Summarize X conversations and replies waiting for your answer",
      choices: ["twice", "hourly", "wd-0900"],
      prompt: "Read my X conversations in S’more and run tweety_list_outbox in read-only mode. Summarize who replied, what needs an answer and any opted-in follow-ups, then point me to Outbox in /smore-x. Change nothing and never send anything.",
    },
  ],
}

function sameSetup(a: SetupStatus | undefined, b: SetupStatus) {
  return !!a && a.state === b.state && a.code === b.code && a.summary === b.summary && a.workspaceId === b.workspaceId
}

function parseCampBinding(value: string): { profile: string; workspaceId: string } | undefined {
  if (!value.startsWith("camp:")) return undefined
  const raw = value.slice(5)
  if (!raw.startsWith("[")) return undefined
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed) && typeof parsed[0] === "string" && parsed[0].trim() &&
        typeof parsed[1] === "string" && parsed[1].trim()) {
      return { profile: parsed[0].trim(), workspaceId: parsed[1].trim() }
    }
  } catch {}
  return undefined
}

function campWorkspaceId(value: string) {
  return parseCampBinding(value)?.workspaceId
}

function workspaceDisplayName(value?: string) {
  const trimmed = value?.trim()
  return trimmed && !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(trimmed) ? trimmed : "Current Camp workspace"
}

function editorText(editor: Editor) {
  return typeof editor.Text === "function" ? editor.Text() : ""
}

function registerTeammate(live: Live<Team>, descriptor: Teammate) {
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
      console.warn("smore-x: camp.teammates setSetup failed:", error)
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
      console.warn("smore-x: camp.teammates registration failed:", error)
      unbind()
    }
  }
  bind()
  const listener = live.Changed.Connect(bind)
  return {
    badge(next: number) {
      if (disposed || count === next) return
      count = next
      try { if (bound) bound.team.setBadge(bound.handle, count) } catch (error) {
        console.warn("smore-x: camp.teammates setBadge failed:", error)
        unbind()
      }
    },
    setup(next: SetupStatus) {
      if (disposed) return
      const normalized: SetupStatus = next.workspaceId
        ? { state: next.state, code: next.code, summary: next.summary, workspaceId: next.workspaceId }
        : { state: next.state, code: next.code, summary: next.summary }
      latest = normalized
      if (sameSetup(applied, normalized)) return
      pushSetup()
    },
    dispose() { disposed = true; listener?.Disconnect(); unbind() },
  }
}

export interface State extends OutreachViewState {
  tab: Tab
  listFilter: ListFilter
  outboxListId: string
  detailOpen: boolean
  listDetailOpen: boolean
  queue: OutreachQueue | null
  context: Record<string, Context>
  screen: Screen
  field: Field
  expanded: boolean
  loading: boolean
  cached: boolean
  dirty: boolean
  busy: boolean
  error: string
  receipt?: { kind: "working" | "success" | "warning"; text: string; cancelReview?: () => void }
  local: boolean
  localReview: boolean
  usesCamp: boolean
  campWorkspace?: string | null
  workspaceName: string
  workspaceId: string
  signedIn: boolean
  signingIn: boolean
  sender?: ConnectedSender
  senders: ConnectedSender[]
  oldest: boolean
  settings: Settings
  lists: XList[]
  listId: string
  sheet: boolean
  cadence: XList["cadence"]
  autoEnabled: boolean
  routinesPaused: boolean
  form: Pick<Settings, "learning" | "cadence">
  formError: string
}

export type OutreachEnv = ReturnType<typeof setup>

const validTabs: readonly Tab[] = ["Dashboard", "Lists", "Outbox", "Settings"]

export function filterToOutbox(filter: FilterTab): OutboxFilter {
  if (filter === "pending") return "New"
  if (filter === "sent") return "Replied"
  if (filter === "skipped") return "Skipped"
  return "All"
}

export function outboxToFilter(tab: OutboxFilter): FilterTab {
  if (tab === "New") return "pending"
  if (tab === "Replied") return "sent"
  if (tab === "Skipped") return "skipped"
  return "all"
}

export function matchesItemQuery(item: OutreachItem, query: string) {
  if (!query) return true
  return [
    item.name,
    item.handle,
    item.originalPost,
    item.topic,
    item.matchReason,
    item.replyText,
    item.dmText,
    item.notes,
  ].some(value => value?.toLowerCase().includes(query))
}

export function matchesListQuery(list: XList, query: string) {
  if (!query) return true
  return list.name.toLowerCase().includes(query) || list.queries.some(q => q.toLowerCase().includes(query))
}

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
  let integrated = bundled || !!roster.Get() || !!campChannel.Get()
  const team = registerTeammate(roster, tweetyTeammate)
  const changed = ctx.CreateSignal<[]>()
  const workspaceRoutineState = new Map<string, { paused: boolean; listIds: string[] }>()
  const pausedRoutineIds = new Map<string, string[]>()
  let relay: ReturnType<typeof Relay> | undefined
  let relayKey = ""
  let accountsChecked = false
  let checkingAccounts = false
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

  let sid = "", serverId = "", directory = "", binding = ""
  let epoch = 0, folderEpoch = 0, reading = 0, revision = 0, accountRead = 0, accountVersion = 0
  let lastRaw: string | null = null, listsRaw = ""
  let disposed = false, syncing = false
  let saveTask: Promise<boolean> | undefined
  let saveTimer: TaskHandle | undefined
  let receiptTimer: TaskHandle | undefined
  let previousTab: Tab = "Dashboard"
  const watchers: WatchHandle[] = []
  const attempts = new Map<string, number>()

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

  function resolveCampState() {
    if (roster.Get() || campChannel.Get()) integrated = true
    const viaApi = (api as Partial<ReturnType<typeof createAPI>>).campInfo?.()
    if (viaApi !== undefined) {
      state.usesCamp = true
      state.campWorkspace = viaApi ? viaApi.workspaceName : null
      state.workspaceId = viaApi?.workspaceId || ""
      state.workspaceName = viaApi ? viaApi.workspaceName : "Local review"
      return viaApi
    }
    const channel = campChannel.Get()
    const parsed = parseCampBinding(binding)
    if (integrated || channel || parsed) {
      state.usesCamp = true
      const acct = channel?.account
      const wsId = acct?.workspaceId?.trim() || parsed?.workspaceId || ""
      const prof = acct?.profile?.trim() || parsed?.profile || ""
      if (wsId && prof && state.signedIn) {
        const name = workspaceDisplayName(acct?.workspaceName ?? channel?.workspaceName)
        state.campWorkspace = name
        state.workspaceId = wsId
        state.workspaceName = name
        return { profile: prof, workspaceId: wsId, workspaceName: name, binding }
      }
      state.campWorkspace = null
      state.workspaceId = wsId
      state.workspaceName = "Local review"
      return null
    }
    state.usesCamp = false
    state.campWorkspace = undefined
    state.workspaceId = ""
    state.workspaceName = state.signedIn ? "Approved workspace" : "Local review"
    return undefined
  }

  function openCampAccount() {
    const fn = (api as Partial<ReturnType<typeof createAPI>>).openAccount
    if (typeof fn === "function") fn()
    else campChannel.Get()?.openAccount?.()
  }

  function currentIdentity() {
    const info = resolveCampState()
    if (info) return JSON.stringify([info.profile, info.workspaceId])
    return state.signedIn && binding ? binding : ""
  }

  function currentSetup(): SetupStatus {
    const workspaceId = campWorkspaceId(binding) || state.workspaceId || undefined
    if (!server.IsLocal()) {
      return { state: "needs_setup", code: "signed_out", summary: "Sign in to S’more and choose a workspace in Settings → S’more account." }
    }
    if (state.signingIn || !accountsChecked) {
      return { state: "checking", code: "checking", summary: "Checking connected X account.", ...(workspaceId ? { workspaceId } : {}) }
    }
    if (!state.signedIn) {
      return { state: "needs_setup", code: "signed_out", summary: "Sign in to S’more and choose a workspace in Settings → S’more account." }
    }
    if (state.senders.some(s => (s as ConnectedSender & { connected?: boolean }).connected !== false)) {
      return { state: "ready", code: "connected", summary: "X account connected.", ...(workspaceId ? { workspaceId } : {}) }
    }
    return { state: "needs_setup", code: "no_sender", summary: "Connect an X account in Tweety · X (/smore-x).", ...(workspaceId ? { workspaceId } : {}) }
  }

  const redraw = () => {
    if (disposed) return
    const identity = server.IsLocal() ? currentIdentity() : ""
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
        if (!disposed && holdUntil && Date.now() >= holdUntil) {
          heldBadge = 0
          holdUntil = 0
          redraw()
        }
      })
    }
    const badge = state.signedIn && !state.loading ? pending : identity && holdUntil && Date.now() < holdUntil ? heldBadge : 0
    team.badge(badge)
    team.setup(currentSetup())
    changed.Fire()
  }

  function currentRoute() {
    const session = sessions.Routed()
    return !disposed && !!sid && session?.id === sid && session.serverId === serverId && session.directory === directory && server.IsLocal()
  }

  function routedToFolder(targetDir: string, atFolder = folderEpoch) {
    const session = sessions.Routed()
    return !disposed && !!sid && atFolder === folderEpoch && server.IsLocal() &&
      !!targetDir && session?.serverId === serverId && session?.directory === targetDir && directory === targetDir
  }

  const signInWeb = SignInWeb(ctx, ui, () => currentRoute() && !state.signedIn && !state.localReview, redraw)
  const debugLocation = {
    get directory() { return directory },
    get id() { return sid },
  }
  const debug = Debug(ctx, ui, debugLocation, currentRoute, redraw, signInWeb.describe, editors.comment)

  const panelVisible = () => currentRoute() && !debug.active() && layout.PanelState("main") === "visible"
  const voice = createVoice(
    server,
    () => panelVisible() && state.tab === "Outbox" && !!current(),
    redraw,
    flush,
    ctx.GetService("Audio"),
    mic,
  )
  const recording = () => voice.state.phase !== "idle"
  const unsaved = new Map<string, { queue: OutreachQueue; context: State["context"]; raw: string; lists: XList[]; listsRaw: string }>()
  const current = () => state.queue?.items.find(i => i.id === state.selectedId)
  const selectedList = () => state.lists.find(l => l.id === state.listId)
  const valid = (route: number) => route === epoch && currentRoute()
  const frozen = () => !currentRoute() || debug.active() || state.busy || state.signingIn || recording()
  const canSend = () => !!(binding && lastRaw !== null && !state.cached && state.signedIn && state.sender && state.queue && matchesSender(state.queue, state.sender) &&
    (current()?.mode !== "dm" || !current()?.replySender || current()?.replySender === state.sender.userId))
  const onlineQueue = () => !!binding && lastRaw !== null && !state.cached && state.queue?.delivery !== "manual" && !state.error

  function searchQuery() {
    return editorText(editors.search).trim().toLowerCase()
  }

  function visibleOutboxItems(items = state.queue?.items || []) {
    const q = searchQuery()
    const scoped = items.filter(i => (!state.outboxListId || i.listId === state.outboxListId) && matchesItemQuery(i, q))
    return visibleItems(scoped, state.filter, state.oldest)
  }

  function visibleListsForState(lists = state.lists) {
    const q = searchQuery()
    const matching = lists.filter(l => matchesListQuery(l, q))
    if (state.listFilter === "Hourly") return matching.filter(l => l.cadence === "hourly")
    if (state.listFilter === "Off") return matching.filter(l => l.cadence === "off")
    return matching
  }

  function syncVisibleList() {
    const visible = visibleListsForState()
    if (visible.length && !visible.some(l => l.id === state.listId)) {
      state.listId = visible[0].id
    } else if (!state.lists.some(l => l.id === state.listId)) {
      state.listId = state.lists[0]?.id || ""
    }
  }

  function selectFromQueue(queue: OutreachQueue, saved?: OutreachViewState) {
    state.filter = saved?.filter && ["pending", "sent", "skipped"].includes(saved.filter) ? saved.filter : "all"
    if (!visibleItems(queue.items, state.filter).length) state.filter = "all"
    const visible = visibleOutboxItems(queue.items)
    const pool = visible.length ? visible : visibleItems(queue.items, state.filter, state.oldest)
    return pool.find(i => i.id === saved?.selectedId) || pool.find(i => displayStatus(i) === "pending") || pool[0]
  }

  function syncRelay() {
    const campInfo = resolveCampState()
    const nextKey = !disposed && server.IsLocal() && campInfo?.workspaceId
      ? JSON.stringify([campInfo.workspaceId, campInfo.profile])
      : ""
    if (nextKey === relayKey) return
    if (relayKey) {
      const [oldWs] = JSON.parse(relayKey) as [string, string]
      const record = workspaceRoutineState.get(oldWs)
      if (record) record.paused = true
    }
    relay?.dispose()
    relay = undefined
    relayKey = nextKey
    if (!nextKey || !campInfo) {
      state.routinesPaused = true
      return
    }
    const existing = workspaceRoutineState.get(campInfo.workspaceId)
    if (existing) existing.paused = false
    else workspaceRoutineState.set(campInfo.workspaceId, { paused: false, listIds: [] })
    state.routinesPaused = false
    const expectedKey = nextKey
    relay = Relay(
      ctx,
      campInfo.workspaceId,
      campInfo.profile,
      () => !disposed && server.IsLocal() && relayKey === expectedKey,
      {
        settings: () => prefs.read(),
        sender: () => state.sender,
        account: () => binding,
        canSearch: () => !!binding && !binding.startsWith("camp:") && typeof (api as Partial<ReturnType<typeof createAPI>>).search === "function",
        search: (query, count, cursor, stillValid) => api.search(binding, query, count, cursor, stillValid),
        beginTick: (dir, list) => prefs.beginTick(dir, binding || campInfo.workspaceId, list, system.RandomId()),
        folder(dir: string, active: () => boolean): FolderIO {
          const processIo = processFolderIO(ctx.GetService("Process"), dir)
          return {
            async read(path) {
              if (!active()) throw new Error("Inactive")
              while (routedToFolder(dir)) {
                if (!active()) throw new Error("Inactive")
                const atFolder = folderEpoch
                if (state.dirty && !(await save())) throw new Error("Unsaved edits")
                if (!routedToFolder(dir, atFolder)) continue
                try {
                  return await files.read(path, () => active() && routedToFolder(dir, atFolder))
                } catch (err) {
                  if (routedToFolder(dir, atFolder)) throw err
                }
              }
              if (unsaved.has(dir)) throw new Error("Unsaved edits")
              if (!active()) throw new Error("Inactive")
              return processIo.read(path)
            },
            async write(path, before, value, ok) {
              const allowed = () => active() && ok()
              if (!allowed()) throw new Error("Inactive")
              while (routedToFolder(dir)) {
                if (!allowed()) throw new Error("Inactive")
                const atFolder = folderEpoch
                if (state.dirty && !(await save())) throw new Error("Unsaved edits")
                if (!routedToFolder(dir, atFolder)) continue
                let committed = false
                try {
                  return await files.write(
                    path,
                    before,
                    value,
                    () => allowed() && routedToFolder(dir, atFolder),
                    undefined,
                    () => { committed = true },
                  )
                } catch (err) {
                  if (routedToFolder(dir, atFolder) || committed) throw err
                }
              }
              if (unsaved.has(dir)) throw new Error("Unsaved edits")
              if (!allowed()) throw new Error("Inactive")
              return processIo.write(path, before, value, allowed)
            },
          }
        },
        async notify(dir: string) {
          if (currentRoute() && directory === dir && !state.dirty && !state.busy && !recording()) {
            await load()
          }
        },
      },
      undefined,
      pausedRoutineIds,
    )
  }

  function cacheIdentity() {
    const info = resolveCampState()
    if (info) return { workspaceId: info.workspaceId, account: `camp:${info.profile}` }
    const parsed = parseCampBinding(binding)
    if (parsed) return { workspaceId: parsed.workspaceId, account: `camp:${parsed.profile}` }
    if (binding) return { workspaceId: state.workspaceId || "standalone", account: binding }
    if (state.localReview) return { workspaceId: "local", account: "local" }
    return undefined
  }

  function updateCache() {
    const id = directory ? cacheIdentity() : undefined
    if (!id) return
    cache.write(id.workspaceId, id.account, directory, {
      lists: state.lists,
      queue: state.queue,
      context: state.context,
      senders: state.senders,
    })
  }

  function hydrateCache(saved?: OutreachViewState) {
    if (state.dirty || lastRaw !== null) return false
    const id = directory ? cacheIdentity() : undefined
    if (!id) return false
    const snapshot = cache.read(id.workspaceId, id.account, directory)
    if (!snapshot) return false
    let hydrated = false
    if (!state.lists.length && snapshot.lists.length) {
      state.lists = snapshot.lists
      hydrated = true
    }
    if (!state.queue && snapshot.queue) {
      state.queue = snapshot.queue
      state.context = snapshot.context
      hydrated = true
      bind(selectFromQueue(snapshot.queue, saved ?? (sid ? views.Get(sid) : undefined)), undefined, false)
    }
    if (!state.senders.length && snapshot.senders.length && state.signedIn) {
      state.senders = snapshot.senders
      chooseAccount()
    }
    syncVisibleList()
    const hasSaved = state.lists.length > 0 || (state.queue?.items.length ?? 0) > 0
    if (hydrated && hasSaved) state.cached = true
    return hydrated && hasSaved
  }

  function recordWorkspaceLists() {
    if (!state.workspaceId) return
    const hourlyIds = state.lists.filter(l => l.cadence === "hourly").map(l => l.id)
    workspaceRoutineState.set(state.workspaceId, { paused: false, listIds: hourlyIds })
  }

  function setAccount(account: string) {
    if (binding === account) {
      syncRelay()
      return
    }
    const previous = binding
    binding = account
    accountVersion++
    attempts.clear()
    if (previous) prefs.stopAccount(previous)
    if (account) {
      state.localReview = false
      signInWeb.close()
    }
    syncRelay()
  }

  function activeAccount() {
    const version = accountVersion
    return () => version === accountVersion && onlineQueue()
  }

  function clearProgress() {
    if (state.receipt?.kind === "working") state.receipt = undefined
  }

  function notice(kind: "working" | "success" | "warning", message: string) {
    state.receipt = { kind, text: message }
    redraw()
  }

  function persistViewState() {
    if (sid) views.Set(sid, { tab: state.tab, selectedId: state.selectedId, filter: state.filter })
  }

  function bind(item?: OutreachItem, field?: Field, persist = true) {
    syncing = true
    try {
      voice.state.message = ""
      state.selectedId = item?.id || ""
      state.field = field || item?.mode || "reply"
      state.expanded = false
      for (const key of ["reply", "dm", "notes"] as const) editors[key].SetText(item ? text(item, key) : "")
      if (persist) persistViewState()
    } finally {
      syncing = false
    }
    redraw()
  }

  function dirty(immediate = false) {
    if (!state.queue) return
    revision++
    state.queue.updatedAt = new Date().toISOString()
    state.dirty = true
    saveTimer?.cancel()
    saveTimer = task.delay(immediate ? 0 : 0.28, () => {
      saveTimer = undefined
      return save()
    })
    redraw()
  }

  function flush() {
    const item = current()
    if (syncing || state.cached || lastRaw === null || !item || !currentRoute() || state.busy || recording()) return
    let modified = false
    for (const key of ["reply", "dm", "notes"] as const) {
      if (update(item, key, editorText(editors[key]))) modified = true
    }
    if (modified) dirty()
  }
  for (const e of [editors.reply, editors.dm, editors.notes]) e.Changed.Connect(flush)
  editors.search.Changed.Connect(() => {
    if (disposed || syncing) return
    if (!frozen()) {
      flush()
      state.listDetailOpen = false
      state.detailOpen = false
      syncVisibleList()
      if (state.queue) {
        const visible = visibleOutboxItems()
        if (visible.length && !visible.some(i => i.id === state.selectedId)) {
          bind(visible[0])
          scheduleReceipts()
          return
        }
      }
      scheduleReceipts()
    }
    redraw()
  })

  async function writeChanges(route: number) {
    try {
      while (state.dirty && state.queue && valid(route)) {
        if (state.cached || lastRaw === null) return false
        const raw = await files.write(queuePath, lastRaw, state.queue, () => valid(route), state.selectedId)
        if (!valid(route)) return false
        lastRaw = raw
        state.dirty = JSON.stringify(state.queue, null, 2) + "\n" !== raw
        state.error = ""
        updateCache()
      }
      return valid(route) && !state.dirty
    } catch (e) {
      if (valid(route)) state.error = e instanceof Error ? e.message : "Couldn’t save edits."
      return false
    } finally {
      if (route === epoch) { saveTask = undefined; redraw() }
    }
  }

  async function save() {
    saveTimer?.cancel()
    saveTimer = undefined
    if (!state.dirty) return true
    if (!currentRoute()) return false
    if (!saveTask) saveTask = writeChanges(epoch)
    return saveTask
  }

  async function run(work: (route: number) => Promise<void>, fallback: string) {
    if (frozen() || state.loading) return
    flush()
    const route = epoch
    state.busy = true
    state.receipt = undefined
    redraw()
    try {
      if (await save() && valid(route)) await work(route)
    } catch {
      if (valid(route)) notice("warning", fallback)
    } finally {
      if (valid(route)) {
        clearProgress()
        state.busy = false
        scheduleReceipts()
        redraw()
      }
    }
  }

  function chooseAccount(preferred?: string) {
    const match = preferred || state.queue?.sender?.connectionId
    state.sender = state.senders.find(s => s.connectionId === match) ||
      (!match && state.senders.length === 1 ? state.senders[0] : undefined)
  }

  async function accounts(route: number) {
    const read = ++accountRead
    const active = () => valid(route) && read === accountRead
    checkingAccounts = true
    redraw()
    try {
      const account = await api.session()
      if (!active()) return
      const prior = binding === account ? state.sender?.connectionId : undefined
      const senders = account ? await api.connections(account) : []
      if (!active() || (account && await api.session() !== account) || !active()) return
      setAccount(account)
      state.signedIn = !!account
      state.senders = senders
      chooseAccount(prior)
      accountsChecked = true
      resolveCampState()
      if (account && state.loading && lastRaw === null && !state.error) hydrateCache()
      if (!state.error && !state.cached && lastRaw !== null) updateCache()
    } catch {
      if (!active()) return
      setAccount("")
      state.signedIn = false
      state.senders = []
      state.sender = undefined
      accountsChecked = true
      resolveCampState()
      notice("warning", "Couldn’t verify your S’more account. Reload or sign in again.")
    } finally {
      if (read === accountRead) checkingAccounts = false
    }
    scheduleReceipts()
    redraw()
  }

  async function probeAccounts(route: number) {
    if (disposed || !server.IsLocal()) return
    const read = ++accountRead
    const active = () => !disposed && route === epoch && read === accountRead && server.IsLocal()
    checkingAccounts = true
    redraw()
    try {
      const account = await api.session()
      if (!active()) return
      const prior = binding === account ? state.sender?.connectionId : undefined
      const senders = account ? await api.connections(account) : []
      if (!active() || (account && await api.session() !== account) || !active()) return
      setAccount(account)
      state.signedIn = !!account
      state.senders = senders
      chooseAccount(prior)
      accountsChecked = true
      resolveCampState()
    } catch {
      if (!active()) return
      setAccount("")
      state.signedIn = false
      state.senders = []
      state.sender = undefined
      accountsChecked = true
      resolveCampState()
    } finally {
      if (read === accountRead) {
        checkingAccounts = false
        redraw()
      }
    }
  }

  async function signIn() {
    if (frozen() || state.loading) return
    resolveCampState()
    if (state.usesCamp) {
      const route = epoch
      const hasApiOpen = typeof (api as Partial<ReturnType<typeof createAPI>>).openAccount === "function"
      const account = await api.signIn()
      if (!account) {
        if (!hasApiOpen) openCampAccount()
        redraw()
        return
      }
      if (valid(route)) await accounts(route)
      return
    }
    const route = epoch
    accountRead++
    state.signingIn = true
    state.localReview = false
    notice("working", "Approve both permissions in your browser with the same S’more account and workspace.")
    try {
      const account = await api.signIn()
      if (!valid(route) || !state.signingIn) return
      if (!account) return notice("warning", "Finish signing in to Camp, then sign in here to approve X access.")
      state.receipt = undefined
      await accounts(route)
    } catch {
      if (valid(route) && state.signingIn) notice("warning", "Sign-in didn’t finish. Check Keychain and your browser, then try again.")
    } finally {
      if (valid(route)) { state.signingIn = false; redraw() }
    }
  }

  function cancelSignIn() {
    if (!state.signingIn) return
    state.signingIn = false
    state.receipt = undefined
    api.cancel()
    redraw()
  }

  function signOut() {
    if (state.usesCamp) {
      openCampAccount()
      return Promise.resolve()
    }
    return run(async route => {
      accountRead++
      prefs.stopAccount()
      setAccount("")
      state.sender = undefined
      state.signedIn = false
      state.localReview = false
      state.senders = []
      accountsChecked = true
      checkingAccounts = false
      await api.signOut()
      if (valid(route)) notice("success", "Signed out of S’more X.")
    }, "Couldn’t clear Keychain. Check your S’more connections.")
  }

  async function switchWorkspace() {
    if (frozen() || state.loading) return
    resolveCampState()
    if (state.usesCamp) {
      openCampAccount()
      return
    }
    if (!state.signedIn) {
      state.localReview = false
      signInWeb.close()
      await signIn()
      return
    }
    const route = epoch
    const confirmed = await dialog.ConfirmAsync({
      title: "Switch workspace?",
      body: "Sign out here, then approve another workspace in your browser.",
      confirmLabel: "Switch workspace",
      cancelLabel: "Cancel",
    })
    if (!confirmed || !valid(route)) return
    await signOut()
    if (valid(route) && !state.signedIn) await signIn()
  }

  async function load(force = false) {
    if (!currentRoute() || state.busy || recording() || state.loading || (state.dirty && !force)) return
    const route = epoch
    const attempt = ++reading
    const before = revision
    const active = () => valid(route) && attempt === reading && !state.busy && !recording() && revision === before
    if (lastRaw === null && !state.dirty && !state.error) {
      hydrateCache()
      state.cached = state.lists.length > 0 || (state.queue?.items.length ?? 0) > 0
    }
    state.loading = lastRaw === null || force
    redraw()
    try {
      const [raw, lists] = await Promise.all([files.read(queuePath, active), files.read(listsPath, active)])
      if (!active()) return
      const next = parseLists(lists)
      if (!raw && state.queue) throw new Error()
      const queue = raw ? parseQueue(raw) : null
      state.lists = next
      listsRaw = lists
      syncVisibleList()
      recordWorkspaceLists()
      if (!force && lastRaw !== null && raw === lastRaw && !state.error) {
        state.cached = false
        updateCache()
        return
      }
      const context: Record<string, Context> = {}
      if (queue) {
        try {
          const file = await workspace.ReadFileAsync(contextPath)
          const parsedContext = JSON.parse(file.text || "{}")
          for (const item of queue.items) {
            if (parsedContext?.[item.postUrl]) context[item.postUrl] = contextFor(item, parsedContext)
          }
        } catch {}
      }
      if (!active()) return
      const previous = !state.cached ? current() : undefined
      const first = lastRaw === null
      state.queue = queue
      lastRaw = raw
      state.context = context
      state.error = ""
      state.dirty = false
      state.cached = false
      if (queue?.delivery === "manual") state.localReview = true
      updateCache()
      if (!queue) {
        bind(undefined, undefined, false)
        return
      }
      const saved = previous ? state : views.Get(sid)
      const selected = selectFromQueue(queue, saved)
      if (first && queue.sender) chooseAccount(queue.sender.connectionId)
      const editorsOutOfSync = selected
        ? (["reply", "dm", "notes"] as const).some(key => editorText(editors[key]) !== text(selected, key))
        : false
      if (!previous || previous.id !== selected?.id || JSON.stringify(previous) !== JSON.stringify(selected) || editorsOutOfSync) {
        bind(selected, selected?.id === state.selectedId ? state.field : undefined)
      }
    } catch {
      if (active()) {
        state.cached = false
        state.error = "Couldn’t read this folder. Check outreach-queue.json and outreach-lists.json."
      }
    } finally {
      if (valid(route) && attempt === reading) {
        state.loading = false
        if (lastRaw !== null || state.error) state.cached = false
        scheduleReceipts()
        redraw()
      }
    }
  }

  async function reload() {
    if (frozen() || state.loading) return
    flush()
    const route = epoch
    if (state.dirty && !(await save())) {
      if (!valid(route)) return
      const discard = await dialog.ConfirmAsync({
        title: "Discard unsaved edits?",
        body: state.error,
        confirmLabel: "Reload from disk",
        cancelLabel: "Keep editing",
      })
      if (!discard || !valid(route)) return
    }
    if (valid(route)) {
      await Promise.all([load(true), accounts(route)])
    }
  }

  function cleanup() {
    debug.clear()
    signInWeb.close()
    confirmation.cancel()
    state.receipt?.cancelReview?.()
    if (recording()) voice.cancel()
    cancelSignIn()
    for (const watcher of watchers.splice(0)) watcher.Close()
    saveTimer?.cancel()
    receiptTimer?.cancel()
    saveTimer = receiptTimer = undefined
    saveTask = undefined
    attempts.clear()
    epoch++
  }

  function route() {
    const session = sessions.Routed()
    if (session?.id === sid && session.directory === directory && session.serverId === serverId) return
    const local = !!session?.directory && server.IsLocal()
    const sameFolder = local && session.directory === directory && session.serverId === serverId
    cleanup()
    if (!sameFolder) folderEpoch++
    if (!sameFolder && directory && state.dirty && state.queue && lastRaw !== null) {
      unsaved.set(directory, { queue: state.queue, context: state.context, raw: lastRaw, lists: state.lists, listsRaw })
    }
    sid = session?.id || ""
    serverId = session?.serverId || ""
    directory = session?.directory || ""
    state.local = local
    state.busy = state.loading = false
    state.receipt = undefined
    if (!sameFolder) {
      const held = local ? unsaved.get(directory) : undefined
      if (local) unsaved.delete(directory)
      const saved = sid ? views.Get(sid) : undefined
      const initialTab = saved?.tab && validTabs.includes(saved.tab) ? saved.tab : "Dashboard"
      state.tab = initialTab
      state.screen = initialTab === "Settings" ? "settings" : initialTab === "Outbox" ? "draft" : "list"
      state.listFilter = "All"
      state.outboxListId = ""
      state.detailOpen = false
      state.listDetailOpen = false
      state.queue = held?.queue || null
      state.context = held?.context || {}
      lastRaw = held ? held.raw : null
      state.dirty = !!held
      state.error = ""
      state.filter = saved?.filter && ["pending", "sent", "skipped"].includes(saved.filter) ? saved.filter : "all"
      state.sheet = state.autoEnabled = state.oldest = false
      state.lists = held ? held.lists : []
      listsRaw = held ? held.listsRaw : ""
      state.listId = ""
      state.cached = false
      syncing = true
      try {
        editors.name.SetText("")
        editors.queries.SetText("")
        editors.search.SetText("")
      } finally {
        syncing = false
      }
      if (!server.IsLocal()) {
        setAccount("")
        state.sender = undefined
        state.signedIn = false
        state.senders = []
        accountsChecked = false
      }
      resolveCampState()
      if (local) {
        if (!held) hydrateCache(saved)
        else {
          syncVisibleList()
          recordWorkspaceLists()
        }
        chooseAccount()
      }
      if (held) {
        bind(selectFromQueue(held.queue, saved), undefined, false)
      } else if (!state.queue) {
        bind(undefined, undefined, false)
      }
    } else {
      resolveCampState()
      redraw()
    }
    syncRelay()
    if (!sid || !local) {
      redraw()
      if (server.IsLocal() && !accountsChecked && !checkingAccounts) void probeAccounts(epoch)
      return
    }
    for (const path of [queuePath, listsPath]) {
      try {
        const watcher = workspace.WatchPath(path)
        watchers.push(watcher)
        watcher.Changed.Connect(() => { if (!state.dirty && !state.busy && !recording()) void load() })
      } catch {}
    }
    if (!accountsChecked && !checkingAccounts) void accounts(epoch)
    if (state.dirty) void save().then(ok => { if (ok) void load() })
    else void load()
  }

  function setTab(next: Tab) {
    if (frozen()) return
    flush()
    if (next === "Settings" && state.tab !== "Settings") {
      previousTab = state.tab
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
    if (next === "Lists") {
      syncVisibleList()
      scheduleReceipts()
    }
    if (next === "Outbox" && state.queue) {
      const visible = visibleOutboxItems()
      if (visible.length && !visible.some(i => i.id === state.selectedId)) {
        bind(visible.find(i => displayStatus(i) === "pending") || visible[0])
        return
      }
    }
    persistViewState()
    redraw()
  }

  function select(id: string, field?: Field) {
    if (frozen()) return
    flush()
    if (!id) {
      state.detailOpen = false
      redraw()
      return
    }
    const item = state.queue?.items.find(i => i.id === id)
    if (!item) return
    if (!visibleItems([item], state.filter).length) state.filter = "all"
    if (state.outboxListId && item.listId !== state.outboxListId) state.outboxListId = ""
    if (!matchesItemQuery(item, searchQuery())) {
      syncing = true
      try { editors.search.SetText("") } finally { syncing = false }
    }
    state.sheet = false
    state.listDetailOpen = false
    state.tab = "Outbox"
    state.screen = "draft"
    state.detailOpen = true
    bind(item, field)
  }

  function decide(action: "approve" | "skip" | "restore") {
    if (frozen() || state.cached || lastRaw === null || !state.queue) return
    flush()
    const item = current()
    if (!item || item.mode !== state.field || locked(status(item))) return
    if (action === "approve") return review(item)
    archiveHandoff(item)
    setState(item, action === "skip" ? "skipped" : "pending")
    state.filter = "all"
    const scoped = visibleOutboxItems(state.queue.items)
    const items = scoped.includes(item) ? scoped : visibleItems(state.queue.items, "all", state.oldest)
    const index = items.indexOf(item)
    const next = action === "skip" && [...items.slice(index + 1), ...items.slice(0, index)].find(i => displayStatus(i) === "pending")
    const target = next || item
    if (!visibleOutboxItems(state.queue.items).some(i => i.id === target.id)) {
      state.outboxListId = ""
      if (!matchesItemQuery(target, searchQuery())) {
        syncing = true
        try { editors.search.SetText("") } finally { syncing = false }
      }
    }
    bind(target)
    dirty(true)
  }

  async function consent() {
    const item = current()
    const route = epoch
    if (frozen() || state.cached || lastRaw === null || item?.status !== "sent" || state.field !== "dm" || item.optedInAt || locked(status(item, "dm"))) return
    const ok = await dialog.ConfirmAsync({
      title: `Did ${item.handle} ask for a DM?`,
      body: "Only continue if they explicitly agreed to a private follow-up. You’ll review the DM separately.",
      confirmLabel: "They opted in",
      cancelLabel: "Cancel",
    })
    if (!ok || !valid(route) || item !== current() || frozen() || state.cached || lastRaw === null || state.field !== "dm" || item.optedInAt) return
    item.optedInAt = new Date().toISOString()
    archiveHandoff(item)
    item.mode = "dm"
    item.dmStatus = "pending"
    state.filter = "all"
    bind(item)
    dirty(true)
  }

  function copyDraft() {
    if (frozen() || state.cached || lastRaw === null || state.error || canSend()) return
    flush()
    const item = current()
    if (!item || state.field !== item.mode || status(item) !== "pending" || issue(item, item.mode)) return
    system.CopyText(text(item, item.mode))
    notice("success", item.mode === "reply" ? "Reply copied" : "DM copied")
  }

  async function review(item: OutreachItem) {
    const queue = state.queue
    const sender = state.sender
    const user = binding
    const active = activeAccount()
    if (!queue || !sender || !canSend() || state.error || issue(item, item.mode) || status(item) === "skipped") return
    const learning = state.settings.learning
    await run(async route => {
      const exact = JSON.stringify(item)
      const { send, body, modal } = submission(item, sender, `smore-x:${system.RandomId()}`, contextFor(item, state.context), learning)
      const same = () => valid(route) && active() && sender === state.sender && item === current() &&
        state.field === item.mode && editorText(editors[item.mode]) === text(item, item.mode) && prefs.read().learning === learning
      if (!same() || !await confirmation.ask(modal) || !valid(route)) return
      const unchanged = async () => {
        const disk = await files.read(queuePath)
        if (!valid(route)) return false
        if (!same() || JSON.stringify(item) !== exact || lastRaw === null || (disk !== lastRaw && !mergeUpdates(queue, item.id, lastRaw, disk))) {
          state.error = "The draft or sender changed. Reload and review again."
          return false
        }
        lastRaw = disk
        return true
      }
      if (!await unchanged()) return
      let payload: object = body
      if (body.voice_confirmation) {
        let cancelled = false
        let releaseCancel: (() => void) | undefined
        const cancelSignal = new Promise<undefined>(resolve => { releaseCancel = () => resolve(undefined) })
        state.receipt = {
          kind: "working",
          text: "Approve this reply and learning in your browser.",
          cancelReview() {
            if (cancelled) return
            cancelled = true
            notice("warning", "Review cancelled. Nothing was sent.")
            releaseCancel?.()
          },
        }
        redraw()
        try {
          const approvalPromise = api.reviewReply(user, body, () => !cancelled && same())
          void approvalPromise.catch(() => {})
          const approval_id = await Promise.race([approvalPromise, cancelSignal])
          if (cancelled || !approval_id || !valid(route) || !await unchanged()) return
          payload = { ...body, voice_confirmation: { ...body.voice_confirmation, approval_id } }
        } catch {
          if (valid(route)) {
            notice("warning", cancelled
              ? "Review cancelled. Nothing was sent."
              : "Browser approval didn’t finish. Nothing was sent. Review again when ready.")
          }
          return
        }
        clearProgress()
      }
      archiveHandoff(item)
      item.send = send
      setState(item, "checking")
      dirty()
      if (!await save() || !valid(route)) return
      const reserved = lastRaw ?? ""
      const verified = await files.read(queuePath)
      if (!valid(route)) return
      if (reserved !== verified) {
        state.error = "The saved draft changed. Nothing was submitted. Check the file before reloading."
        return
      }
      notice("working", "Submitting the reviewed message…")
      try {
        const response = await api.submit(user, payload, async () =>
          same() && await files.read(queuePath) === reserved && same()) as { batch_id?: string }
        if (!valid(route)) return
        if (typeof response?.batch_id === "string" && response.batch_id) {
          item.batchId = response.batch_id
          dirty()
          if (!await save() || !valid(route)) return
        }
      } catch (e) {
        if (!valid(route)) return
        if (e instanceof SubmitRejected) {
          archiveHandoff(item)
          setState(item, "pending")
          dirty()
          await save()
          if (valid(route)) notice("warning", "S’more declined the message. Check the sender and review again.")
          return
        }
      }
      if (active()) {
        attempts.set(send.key, 0)
        await reconcile(item, route)
      }
    }, "Couldn’t finish the review. Check the saved draft and your connection.")
  }

  async function reconcile(item: OutreachItem, route: number) {
    const send = item.send
    if (!send || !binding || status(item) !== "checking") return
    const active = activeAccount()
    const count = attempts.get(send.key)
    if (count !== undefined) attempts.set(send.key, count + 1)
    let result: ReturnType<typeof applyReceipt> = "unknown"
    try {
      const receipt = await api.receipt(binding, `key:${send.userId}:${send.key}`)
      if (!valid(route) || !active() || item.send !== send) return
      result = applyReceipt(item, receipt)
    } catch {}
    if (!valid(route) || !active()) return
    if (result === "unknown" || result === "pending") {
      notice("warning", result === "pending" ? "Waiting for delivery. This message is locked." :
        "Delivery is uncertain. This message stays locked. Check delivery without sending again.")
      return
    }
    attempts.delete(send.key)
    dirty()
    if (!await save() || !valid(route)) return
    if (item === current() && !visibleItems([item], state.filter).length) state.filter = "all"
    if (result === "failed") {
      notice("warning", "Delivery failed. Review the message again before sending.")
      return
    }
    notice("success", `${send.mode === "reply" ? "Reply" : "DM"} sent to ${item.handle}.`)
    if (send.mode === "reply") await accounts(route)
  }

  function checkDelivery(item = current(), automatic = false) {
    if (!item?.send || status(item) !== "checking" || !onlineQueue()) return
    const active = activeAccount()
    return run(async route => {
      if (active() && item.send && (!automatic || attempts.has(item.send.key))) await reconcile(item, route)
    }, "Delivery is still unconfirmed. The message stays locked.")
  }

  async function draft() {
    const item = current()
    const sender = state.sender
    if (!item || !sender || !canSend() || state.error || state.field !== "reply" || state.tab !== "Outbox" ||
        item.replyText || item.status !== "pending" || !state.settings.learning || sender.sentRepliesCount < state.settings.threshold) return
    const context = contextFor(item, state.context)
    if (!context.text.trim()) return notice("warning", "This draft needs the original post text.")
    const threshold = state.settings.threshold
    await run(async route => {
      const safe = () => valid(route) && item === current() && !editorText(editors.reply) && !item.replyText &&
        prefs.read().learning && prefs.read().threshold === threshold && state.sender === sender
      const fact = await dialog.PromptAsync({
        title: "Draft in my voice",
        body: "What point should the reply make? S’more uses the post, your point and confirmed replies. Drafting uses credits.",
        placeholder: "One detail to include, up to 300 characters",
        confirmLabel: "Create draft",
        cancelLabel: "Cancel",
      })
      if (!fact?.trim() || !safe()) return
      if (Array.from(fact).length > 300 || /[\r\n]/.test(fact)) return notice("warning", "Use one line of up to 300 characters.")
      const thread = [...context.thread.filter(p => p.kind === "root" || p.kind === "parent").slice(-5), context]
        .map(p => ({ from: p.handle.slice(1), body: Array.from(p.text).slice(0, 1000).join("") }))
      notice("working", "Drafting a reply in your voice…")
      const id = await api.draft(binding, {
        idempotency_key: `smore-x-${system.RandomId()}`,
        platform: "x",
        type: "reply",
        model: "prose-1",
        count: 1,
        thread,
        goal: "Respond directly to the last post, without links.",
        facts: [fact.trim()],
        sender_user_id: sender.userId,
        learning_threshold: threshold,
      }, async () => safe() && await files.read(queuePath) === lastRaw && safe())
      for (let i = 0; i < 12 && safe(); i++) {
        const result = await api.getDraft(binding, id) as {
          draft_id: string; platform: string; type: string; state: string; poll_after_s?: number
          options?: { body: string; facts?: { local_check: string } }[]
        }
        if (!safe()) return
        if (result.draft_id !== id || result.platform !== "x" || result.type !== "reply") throw new Error()
        if (result.state === "ready") {
          const option = result.options?.find(o => o.facts?.local_check === "pass" && typeof o.body === "string" &&
            !issue({ ...item, replyText: o.body }, "reply"))
          if (!option || await files.read(queuePath) !== lastRaw || !safe()) throw new Error()
          editors.reply.SetText(option.body)
          update(item, "reply", option.body)
          dirty()
          if (await save() && valid(route)) notice("success", "Draft ready. Check the facts and edit before sending.")
          return
        }
        if (result.state !== "queued" && result.state !== "writing") throw new Error()
        await task.wait(Math.min(30, Math.max(1, result.poll_after_s || 5)))
      }
      if (safe()) notice("warning", "The draft is still running. Check S’more before requesting another.")
    }, "Couldn’t load a checked draft. Your reply is unchanged.")
  }

  function scheduleReceipts() {
    receiptTimer?.cancel()
    receiptTimer = undefined
    const list = selectedList()
    state.autoEnabled = onlineQueue() && !!list && list.cadence === "hourly" && !state.routinesPaused
    if (!currentRoute() || !onlineQueue()) return
    const pending = state.queue?.items.find(i => i.send && status(i) === "checking" && (attempts.get(i.send.key) ?? 8) < 8)
    if (!pending?.send) return
    const count = attempts.get(pending.send.key) || 0
    receiptTimer = task.delay(Math.min(60, 2 ** count), () => {
      receiptTimer = undefined
      if (frozen() || state.dirty || !state.queue?.items.includes(pending)) return scheduleReceipts()
      return checkDelivery(pending, true)
    })
  }

  async function saveLists(route: number, lists: XList[], active: () => boolean) {
    const next = { schemaVersion: 1, lists }
    parseLists(JSON.stringify(next))
    const raw = await files.write(listsPath, listsRaw, next, () => valid(route) && active())
    if (!valid(route) || !active()) return false
    listsRaw = raw
    state.lists = lists
    recordWorkspaceLists()
    updateCache()
    return true
  }

  function allowHourly(list: XList) {
    return dialog.ConfirmAsync({
      title: `Refresh ${list.name} in List refresh?`,
      body: `When the List refresh routine runs in Tweety’s chat (/tweety-routines), each search uses S’more credits, even if it finds no new posts.\n\n${list.queries.join("\n")}`,
      confirmLabel: "Enable hourly",
      cancelLabel: "Cancel",
    })
  }

  function createList() {
    if (!onlineQueue()) return
    const active = activeAccount()
    return run(async route => {
      let list: XList
      try { list = makeList(system.RandomId(), editorText(editors.name), editorText(editors.queries), state.cadence) }
      catch (e) { return notice("warning", e instanceof Error ? e.message : "Check the list name and queries.") }
      if (list.cadence === "hourly" && (!await allowHourly(list) || !valid(route))) return
      if (!active() || !await saveLists(route, [...state.lists, list], active)) return
      if ((state.listFilter === "Hourly" && list.cadence !== "hourly") ||
          (state.listFilter === "Off" && list.cadence !== "off")) {
        state.listFilter = "All"
      }
      syncing = true
      try {
        if (!matchesListQuery(list, searchQuery())) editors.search.SetText("")
        editors.name.SetText("")
        editors.queries.SetText("")
      } finally {
        syncing = false
      }
      state.tab = "Lists"
      state.screen = "list"
      state.detailOpen = false
      state.outboxListId = ""
      state.listId = list.id
      state.sheet = false
      state.listDetailOpen = true
      persistViewState()
      notice("success", "List saved. Choose Tick now or schedule List refresh in /tweety-routines.")
    }, "Couldn’t save the list. Reload and check the folder.")
  }

  function toggleAuto(id?: string) {
    const list = id ? state.lists.find(l => l.id === id) : selectedList()
    if (!onlineQueue() || !list) return
    const active = activeAccount()
    const enable = list.cadence !== "hourly"
    return run(async route => {
      if (enable && (!await allowHourly(list) || !valid(route))) return
      if (!active()) return
      const updated: XList = { ...list, cadence: enable ? "hourly" : "off" }
      if (!await saveLists(route, state.lists.map(l => l === list ? updated : l), active)) return
      if (state.listId === updated.id &&
          ((state.listFilter === "Hourly" && updated.cadence !== "hourly") ||
           (state.listFilter === "Off" && updated.cadence !== "off"))) {
        state.listFilter = "All"
      }
      syncVisibleList()
      notice("success", enable ? "Hourly cadence saved for /tweety-routines." : "Hourly cadence turned off.")
    }, "Couldn’t save the cadence. Reload this folder.")
  }

  function tick(id?: string) {
    const list = id ? state.lists.find(l => l.id === id) : selectedList()
    if (!onlineQueue() || !list) return
    const user = binding
    if (user.startsWith("camp:")) {
      notice("warning", "Ask Tweety in chat or use /tweety-routines to run X searches for this list.")
      return
    }
    const active = activeAccount()
    return run(async route => {
      const before = listsRaw
      const [definitions, existing] = await Promise.all([files.read(listsPath), files.read(queuePath)])
      if (!valid(route) || definitions !== before || lastRaw === null || existing !== lastRaw || !active() || !state.lists.includes(list)) {
        throw new Error()
      }
      const lease = prefs.beginTick(directory, user, list, system.RandomId())
      const safe = () => valid(route) && active() && lease.current()
      async function maySearch() {
        if (!safe()) return false
        const [raw, lists] = await Promise.all([files.read(queuePath), files.read(listsPath)])
        return safe() && lists === before && (raw ? parseQueue(raw).delivery !== "manual" : !lastRaw)
      }
      try {
        notice("working", `Looking for posts in ${list.name}…`)
        const posts = await collect(list, state.settings.maxPostsPerTick, async (query, pageLimit, cursor) => {
          if (!safe()) throw new Error()
          return api.search(user, query, pageLimit, cursor, maySearch)
        })
        if (!safe()) return
        const [raw, lists] = await Promise.all([files.read(queuePath), files.read(listsPath)])
        if (!safe() || lists !== before || (!raw && lastRaw)) throw new Error()
        const queue: OutreachQueue = raw ? parseQueue(raw) : {
          schemaVersion: 1,
          channel: "x",
          delivery: "direct",
          campaign: list.name,
          updatedAt: "",
          model: "prose-1",
          items: [],
        }
        if (queue.delivery === "manual") throw new Error()
        const added = mergePosts(queue, posts)
        queue.updatedAt = new Date().toISOString()
        const saved = await files.write(queuePath, raw, queue, safe)
        if (!safe()) return
        const selected = state.selectedId
        lastRaw = saved
        state.queue = queue
        state.filter = "all"
        bind(queue.items.find(i => i.id === selected) || visibleItems(queue.items, "all", state.oldest)[0])
        const updated = { ...list, lastTickedAt: queue.updatedAt }
        if (!await saveLists(route, state.lists.map(l => l === list ? updated : l), safe)) return
        updateCache()
        notice("success", `${list.name} · ${added} new ${added === 1 ? "post" : "posts"}.`)
      } finally {
        lease.finish()
      }
    }, "Tick stopped. Check S’more usage before trying again.")
  }

  function screen(next: Screen) {
    if (next === "settings") setTab("Settings")
    else if (next === "draft") setTab("Outbox")
    else setTab("Lists")
  }

  function saveSettings() {
    if (frozen() || state.tab !== "Settings") return
    const parseNum = (editor: Editor) => /^\d+$/.test(editorText(editor).trim()) ? Number(editorText(editor).trim()) : NaN
    try {
      prefs.save({ ...state.form, threshold: parseNum(editors.threshold), maxPostsPerTick: parseNum(editors.maxPostsPerTick) })
      state.settings = prefs.read()
      state.formError = ""
      notice("success", "Settings saved.")
    } catch (e) {
      state.formError = e instanceof Error ? e.message : "Check the settings."
      redraw()
    }
  }

  function flipLearning() {
    if (frozen()) return
    const next = { ...state.settings, learning: !state.settings.learning }
    prefs.save(next)
    state.settings = prefs.read()
    state.form.learning = state.settings.learning
    redraw()
  }

  function flipDefaultCadence() {
    if (frozen()) return
    const next = { ...state.settings, cadence: (state.settings.cadence === "off" ? "hourly" : "off") as XList["cadence"] }
    prefs.save(next)
    state.settings = prefs.read()
    state.form.cadence = state.settings.cadence
    redraw()
  }

  async function promptThreshold() {
    if (frozen()) return
    const route = epoch
    const raw = await dialog.PromptAsync({
      title: "Confirmed reply threshold",
      body: "Confirmed replies before personalized drafts. Minimum 1.",
      initial: String(state.settings.threshold),
    })
    if (raw == null || !valid(route)) return
    try {
      const value = /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : NaN
      prefs.save({ ...state.settings, threshold: value })
      state.settings = prefs.read()
      editors.threshold.SetText(String(state.settings.threshold))
      state.formError = ""
      redraw()
    } catch (e) {
      state.formError = e instanceof Error ? e.message : "Enter a whole number of at least 1."
      redraw()
    }
  }

  async function promptMaxPosts() {
    if (frozen()) return
    const route = epoch
    const raw = await dialog.PromptAsync({
      title: "Max posts per tick",
      body: "Choose a whole number from 1 to 100.",
      initial: String(state.settings.maxPostsPerTick),
    })
    if (raw == null || !valid(route)) return
    try {
      const value = /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : NaN
      prefs.save({ ...state.settings, maxPostsPerTick: value })
      state.settings = prefs.read()
      editors.maxPostsPerTick.SetText(String(state.settings.maxPostsPerTick))
      state.formError = ""
      redraw()
    } catch (e) {
      state.formError = e instanceof Error ? e.message : "Enter a whole number from 1 to 100."
      redraw()
    }
  }

  function dictate() {
    if (voice.state.phase === "recording") return voice.stop()
    if (voice.state.phase === "starting") return voice.cancel()
    const item = current()
    const field = state.field
    if (frozen() || state.cached || lastRaw === null || !item || state.tab !== "Outbox" || (field !== "notes" && locked(status(item, field)))) return
    flush()
    return voice.start(editors[field], directory)
  }

  for (const editor of [editors.reply, editors.dm, editors.notes]) {
    editor.KeyPressed.Connect(key => {
      if (key === "Escape") voice.cancel()
      else if (editor === editors[state.field]) void dictate()
    })
  }
  for (const editor of [editors.name, editors.queries, editors.threshold, editors.maxPostsPerTick]) {
    editor.Changed.Connect(() => {
      if (!disposed && !syncing) redraw()
    })
  }
  for (const editor of [editors.name, editors.queries]) {
    editor.KeyPressed.Connect(key => {
      if (key === "Escape" && state.sheet && !frozen()) {
        state.sheet = false
        state.listDetailOpen = false
        redraw()
      }
    })
  }

  prefs.changed.Connect(() => { state.settings = prefs.read(); redraw() })
  const toggleCadenceVal = (cadence: XList["cadence"]): XList["cadence"] => cadence === "off" ? "hourly" : "off"

  const env = {
    state,
    editors,
    voice,
    dictate,
    select,
    reload,
    decide,
    consent,
    copyDraft,
    screen,
    setTab,
    signIn,
    signOut,
    switchWorkspace,
    cancelSignIn,
    enterLocalReview: () => {
      if (frozen()) return
      state.localReview = true
      signInWeb.close()
      redraw()
    },
    openSettingsUrl: () => {
      const ws = state.workspaceId ? `&workspace_id=${encodeURIComponent(state.workspaceId)}` : ""
      system.OpenExternal(`https://app.makesmores.com/app/settings?platform=x${ws}`)
    },
    checkingAccounts: () => !accountsChecked,
    canSend,
    draft,
    checkDelivery: () => checkDelivery(),
    tick: (id?: string) => tick(id),
    saveSettings,
    flipLearning,
    flipDefaultCadence,
    promptThreshold,
    promptMaxPosts,
    createList,
    toggleAuto: (id?: string) => toggleAuto(id),
    toggleSheet: () => {
      if (frozen()) return
      flush()
      state.sheet = !state.sheet
      if (state.sheet) {
        state.tab = "Lists"
        state.screen = "list"
        state.detailOpen = false
        state.outboxListId = ""
        state.listDetailOpen = true
        state.cadence = state.settings.cadence
        persistViewState()
      } else {
        state.listDetailOpen = false
      }
      redraw()
    },
    toggleCadence: () => { if (!frozen()) { state.cadence = toggleCadenceVal(state.cadence); redraw() } },
    toggleSetting: (key: "learning" | "cadence") => {
      if (key === "learning") flipLearning()
      else flipDefaultCadence()
    },
    closeSettings: () => setTab(previousTab),
    toggleSort: () => {
      if (frozen()) return
      flush()
      state.oldest = !state.oldest
      redraw()
    },
    chooseSender: (id: string) => { if (!frozen()) { chooseAccount(id); redraw() } },
    chooseList: (id: string) => {
      if (frozen()) return
      flush()
      if (!id) {
        state.listDetailOpen = false
        redraw()
        return
      }
      const list = state.lists.find(l => l.id === id)
      if (!list) return
      if ((state.listFilter === "Hourly" && list.cadence !== "hourly") ||
          (state.listFilter === "Off" && list.cadence !== "off")) {
        state.listFilter = "All"
      }
      if (!matchesListQuery(list, searchQuery())) {
        syncing = true
        try { editors.search.SetText("") } finally { syncing = false }
      }
      state.tab = "Lists"
      state.screen = "list"
      state.detailOpen = false
      state.outboxListId = ""
      state.listId = id
      state.listDetailOpen = true
      state.sheet = false
      persistViewState()
      scheduleReceipts()
      redraw()
    },
    openListOutbox: (id: string) => {
      if (frozen()) return
      flush()
      state.outboxListId = id
      state.filter = "all"
      state.detailOpen = false
      if (id && searchQuery() && state.queue && !visibleOutboxItems().length &&
          state.queue.items.some(i => i.listId === id)) {
        syncing = true
        try { editors.search.SetText("") } finally { syncing = false }
      }
      setTab("Outbox")
      if (state.queue) {
        const visible = visibleOutboxItems()
        if (visible.length && !visible.some(i => i.id === state.selectedId)) {
          bind(visible.find(i => displayStatus(i) === "pending") || visible[0])
        }
      }
    },
    setListFilter: (next: ListFilter) => {
      if (frozen()) return
      state.listFilter = next
      state.listDetailOpen = false
      syncVisibleList()
      scheduleReceipts()
      redraw()
    },
    dismissReceipt: () => { state.receipt = undefined; redraw() },
    chooseMic: (anchorKey = "mic-options") => {
      if (!frozen()) void voice.chooseMic(menu, anchorKey, () => panelVisible() && (state.signedIn || state.localReview))
    },
    version: () => [changed.Version(), ...Object.values(editors).map(e => e.Version())].join(":"),
    open: () => layout.OpenPanel("main"),
    link: (url: string) => {
      if (!debug.active() && (postLink(url) || /^https:\/\/(?:github\.com\/[\w.-]+\/[\w.-]+\/?|(?:app\.)?makesmores\.com(?:\/\S*)?)$/.test(url))) {
        system.OpenExternal(url)
      }
    },
    field: (field: Field) => {
      if (frozen()) return
      flush()
      voice.state.message = ""
      state.field = field
      redraw()
    },
    filter: (filter: FilterTab) => {
      if (frozen()) return
      flush()
      state.filter = filter
      state.detailOpen = false
      if (state.queue) {
        const visible = visibleOutboxItems()
        if (visible.length && !visible.some(i => i.id === state.selectedId)) {
          bind(visible[0])
          return
        }
      }
      persistViewState()
      redraw()
    },
    expand: () => { state.expanded = !state.expanded; redraw() },
    reset: () => {
      const item = current()
      const key = state.field
      if (!item || frozen() || state.cached || lastRaw === null || key === "notes" || locked(status(item, key))) return
      const editor = editors[key]
      editor.SelectAll()
      editor.Insert(key === "dm" ? item.originalDm : item.originalReply)
      flush()
    },
    routineState: (wsId = state.workspaceId) => workspaceRoutineState.get(wsId),
    dueLists: (now = Date.now()) => state.lists.filter(l => due(l, now)),
    web: signInWeb.render,
    inspector: (view: View, props: PanelProps): Inspector => {
      const palette = Tokens(!!view.dark)
      const page = !state.signedIn && !state.localReview ? "Sign in" as const : undefined
      return debug.view(view, palette, props, state.tab, page, recording())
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
      if (!state.local) return renderOfflinePanel(view)
      return renderPanel(view, env, props)
    },
    onClose: ({ sessionId }) => {
      if (sessionId !== sid) return
      debug.clear()
      signInWeb.close()
      confirmation.cancel()
      state.receipt?.cancelReview?.()
      if (recording()) voice.cancel()
      flush()
      void save()
    },
    onFocus: ({ sessionId }) => {
      if (sessionId !== sid) return
      confirmation.check()
      if (!state.busy && !state.signingIn) { void load(); if (currentRoute()) void accounts(epoch) }
    },
  })

  ctx.AddSlot({ id: "sidebar", at: "sidebar.section", order: 25, render: view => {
    roster.Generation()
    if (app.PluginOptions?.().campSharedLogin === true || integrated || roster.Get()) return null
    return renderSidebar(view, env)
  } })

  ctx.AddSlot({ id: "header", at: "session.header", render(view, props) {
    changed.Version()
    const isCurrent = () => {
      const routed = sessions.Routed()
      return !disposed && server.IsLocal() && routed?.serverId === "local" && routed.id === props.sessionId &&
        (!props.directory || routed.directory === props.directory) &&
        Boolean(routed.agent?.endsWith("-tweety"))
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
    enabled: () => layout.PanelState("main") === "visible" && !debug.active() && state.tab === "Outbox" && !!current(),
    run: () => { void dictate() },
  })

  roster.Changed.Connect(() => { if (!disposed) { resolveCampState(); redraw() } })
  campChannel.Changed.Connect(() => {
    if (disposed) return
    resolveCampState()
    syncRelay()
    redraw()
  })

  ctx.Disposing.Connect(() => {
    disposed = true
    folderEpoch++
    pausedRoutineIds.clear()
    relay?.dispose()
    relay = undefined
    team.dispose()
    cleanup()
    for (const editor of Object.values(editors)) {
      editor.Blur?.()
      editor.SetText("")
    }
  })

  api.accountChanged.Connect(() => {
    accountRead++
    const prevCamp = parseCampBinding(binding)
    const nextChannel = campChannel.Get()?.account
    const sameWorkspace = !!(prevCamp && nextChannel && prevCamp.profile === nextChannel.profile?.trim() &&
      prevCamp.workspaceId === nextChannel.workspaceId?.trim())
    if (!sameWorkspace) {
      accountsChecked = false
      checkingAccounts = false
      confirmation.cancel()
      cancelSignIn()
      state.sender = undefined
      state.signedIn = false
      state.senders = []
      setAccount("")
    }
    resolveCampState()
    syncRelay()
    if (!currentRoute()) {
      redraw()
      if (server.IsLocal()) void probeAccounts(epoch)
      return
    }
    scheduleReceipts()
    redraw()
    void accounts(epoch)
  })

  sessions.RoutedChanged.Connect(route)
  route()
  return env
}

export default plugin.defineWindow(ctx => { setup(ctx) })

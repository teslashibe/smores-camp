import type { createAPI, CampChannel } from "./api"
import type { XCache } from "./core/cache"
import { processFolderIO, Relay, type FolderIO } from "./core/chat"
import type { Debug } from "./core/debug"
import type { SignInWeb } from "./core/signInWeb"
import type { XList } from "./lists"
import type { sendDialog } from "./panel"
import { displayStatus, visibleItems, type workspaceFiles } from "./queue"
import type { preferences, Settings } from "./settings"
import type {
  ConnectedSender, Context, Field, FilterTab, ListFilter, OutboxFilter, OutreachItem, OutreachQueue,
  OutreachViewState, Screen, Tab,
} from "./types"
import type { createVoice } from "./voice"

export interface Teammate {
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

export type SetupCode = "signed_out" | "checking" | "no_sender" | "connected"
export type SetupStatus = { state: "ready" | "needs_setup" | "checking"; code: SetupCode; summary: string; workspaceId?: string }

export interface Team {
  register(teammate: Teammate): string
  unregister(handle: string): void
  setBadge(handle: string, count: number): void
  setSetup?(handle: string, status: SetupStatus): boolean
}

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

export function sameSetup(a: SetupStatus | undefined, b: SetupStatus) {
  return !!a && a.state === b.state && a.code === b.code && a.summary === b.summary && a.workspaceId === b.workspaceId
}

export function parseCampBinding(value: string): { profile: string; workspaceId: string } | undefined {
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

export function campWorkspaceId(value: string) {
  return parseCampBinding(value)?.workspaceId
}

export function workspaceDisplayName(value?: string) {
  const trimmed = value?.trim()
  return trimmed && !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(trimmed) ? trimmed : "Current Camp workspace"
}

export function editorText(editor: Editor) {
  return typeof editor.Text === "function" ? editor.Text() : ""
}

export function registerTeammate(live: Live<Team>, descriptor: Teammate) {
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

export const validTabs: readonly Tab[] = ["Dashboard", "Lists", "Outbox", "Settings"]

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

export function createViewQueries(state: State, editors: Editors, setSyncing: (value: boolean) => void) {
  const searchQuery = () => editorText(editors.search).trim().toLowerCase()
  const clearSearch = () => {
    setSyncing(true)
    try { editors.search.SetText("") } finally { setSyncing(false) }
  }
  const visibleOutboxItems = (items = state.queue?.items || []) => {
    const q = searchQuery()
    return visibleItems(items.filter(i => (!state.outboxListId || i.listId === state.outboxListId) && matchesItemQuery(i, q)), state.filter, state.oldest)
  }
  const syncVisibleList = () => {
    const q = searchQuery()
    const matching = state.lists.filter(l => matchesListQuery(l, q))
    const visible = state.listFilter === "Hourly" ? matching.filter(l => l.cadence === "hourly")
      : state.listFilter === "Off" ? matching.filter(l => l.cadence === "off") : matching
    if (visible.length && !visible.some(l => l.id === state.listId)) state.listId = visible[0].id
    else if (!state.lists.some(l => l.id === state.listId)) state.listId = state.lists[0]?.id || ""
  }
  const selectFromQueue = (queue: OutreachQueue, saved?: OutreachViewState) => {
    state.filter = saved?.filter && ["pending", "sent", "skipped"].includes(saved.filter) ? saved.filter : "all"
    if (!visibleItems(queue.items, state.filter).length) state.filter = "all"
    const visible = visibleOutboxItems(queue.items)
    const pool = visible.length ? visible : visibleItems(queue.items, state.filter, state.oldest)
    return pool.find(i => i.id === saved?.selectedId) || pool.find(i => displayStatus(i) === "pending") || pool[0]
  }
  return { searchQuery, clearSearch, visibleOutboxItems, syncVisibleList, selectFromQueue }
}

export interface Editors {
  reply: Editor
  dm: Editor
  notes: Editor
  name: Editor
  queries: Editor
  threshold: Editor
  maxPostsPerTick: Editor
  search: Editor
  comment: Editor
}

export interface HeldFolder {
  queue: OutreachQueue
  context: State["context"]
  raw: string
  lists: XList[]
  listsRaw: string
}

export interface CampStateInfo {
  profile: string
  workspaceId: string
  workspaceName: string
  binding: string
}

export interface Runtime {
  ctx: WindowContext
  api: ReturnType<typeof createAPI>
  server: ServerService
  workspace: WorkspaceService
  dialog: DialogService
  confirmation: ReturnType<typeof sendDialog>
  system: SystemService
  store: StoreService
  files: ReturnType<typeof workspaceFiles>
  prefs: ReturnType<typeof preferences>
  cache: ReturnType<typeof XCache>
  views: SessionStoreValue<OutreachViewState>
  roster: Live<Team>
  campChannel: Live<CampChannel>
  sessions: SessionsService
  signInWeb: ReturnType<typeof SignInWeb>
  debug: ReturnType<typeof Debug>
  voice: ReturnType<typeof createVoice>
  editors: Editors
  state: State
  watchers: WatchHandle[]
  attempts: Map<string, number>
  unsaved: Map<string, HeldFolder>
  workspaceRoutineState: Map<string, { paused: boolean; listIds: string[] }>
  pausedRoutineIds: Map<string, string[]>
  integrated: boolean
  relay: ReturnType<typeof Relay> | undefined
  relayKey: string
  accountsChecked: boolean
  checkingAccounts: boolean
  sid: string
  serverId: string
  directory: string
  binding: string
  epoch: number
  folderEpoch: number
  reading: number
  revision: number
  accountRead: number
  accountVersion: number
  lastRaw: string | null
  listsRaw: string
  disposed: boolean
  syncing: boolean
  saveTask: Promise<boolean> | undefined
  saveTimer: TaskHandle | undefined
  receiptTimer: TaskHandle | undefined
  previousTab: Tab
  currentRoute: () => boolean
  routedToFolder: (targetDir: string, atFolder?: number) => boolean
  recording: () => boolean
  current: () => OutreachItem | undefined
  selectedList: () => XList | undefined
  valid: (route: number) => boolean
  frozen: () => boolean
  canSend: () => boolean
  onlineQueue: () => boolean
  searchQuery: () => string
  clearSearch: () => void
  visibleOutboxItems: (items?: OutreachItem[]) => OutreachItem[]
  syncVisibleList: () => void
  selectFromQueue: (queue: OutreachQueue, saved?: OutreachViewState) => OutreachItem | undefined
  clearProgress: () => void
  notice: (kind: "working" | "success" | "warning", message: string) => void
  persistViewState: () => void
  redraw: () => void
  scheduleReceipts: () => void
}

export function createRelaySync(
  rt: Runtime,
  resolveCampState: () => CampStateInfo | null | undefined,
  save: () => Promise<boolean>,
  load: (force?: boolean) => Promise<void>,
) {
  return function syncRelay() {
    const campInfo = resolveCampState()
    const nextKey = !rt.disposed && rt.server.IsLocal() && campInfo?.workspaceId
      ? JSON.stringify([campInfo.workspaceId, campInfo.profile])
      : ""
    if (nextKey === rt.relayKey) return
    if (rt.relayKey) {
      const [oldWs] = JSON.parse(rt.relayKey) as [string, string]
      const record = rt.workspaceRoutineState.get(oldWs)
      if (record) record.paused = true
    }
    rt.relay?.dispose()
    rt.relay = undefined
    rt.relayKey = nextKey
    if (!nextKey || !campInfo) {
      rt.state.routinesPaused = true
      return
    }
    const existing = rt.workspaceRoutineState.get(campInfo.workspaceId)
    if (existing) existing.paused = false
    else rt.workspaceRoutineState.set(campInfo.workspaceId, { paused: false, listIds: [] })
    rt.state.routinesPaused = false
    const expectedKey = nextKey
    rt.relay = Relay(
      rt.ctx,
      campInfo.workspaceId,
      campInfo.profile,
      () => !rt.disposed && rt.server.IsLocal() && rt.relayKey === expectedKey,
      {
        settings: () => rt.prefs.read(),
        sender: () => rt.state.sender,
        account: () => rt.binding,
        canSearch: () => !!rt.binding && !rt.binding.startsWith("camp:") && typeof (rt.api as Partial<typeof rt.api>).search === "function",
        search: (query, count, cursor, stillValid) => rt.api.search(rt.binding, query, count, cursor, stillValid),
        beginTick: (dir, list) => rt.prefs.beginTick(dir, rt.binding || campInfo.workspaceId, list, rt.system.RandomId()),
        folder(dir: string, active: () => boolean): FolderIO {
          const processIo = processFolderIO(rt.ctx.GetService("Process"), dir)
          return {
            async read(path) {
              if (!active()) throw new Error("Inactive")
              while (rt.routedToFolder(dir)) {
                if (!active()) throw new Error("Inactive")
                const atFolder = rt.folderEpoch
                if (rt.state.dirty && !(await save())) throw new Error("Unsaved edits")
                if (!rt.routedToFolder(dir, atFolder)) continue
                try {
                  return await rt.files.read(path, () => active() && rt.routedToFolder(dir, atFolder))
                } catch (err) {
                  if (rt.routedToFolder(dir, atFolder)) throw err
                }
              }
              if (rt.unsaved.has(dir)) throw new Error("Unsaved edits")
              if (!active()) throw new Error("Inactive")
              return processIo.read(path)
            },
            async write(path, before, value, ok) {
              const allowed = () => active() && ok()
              if (!allowed()) throw new Error("Inactive")
              while (rt.routedToFolder(dir)) {
                if (!allowed()) throw new Error("Inactive")
                const atFolder = rt.folderEpoch
                if (rt.state.dirty && !(await save())) throw new Error("Unsaved edits")
                if (!rt.routedToFolder(dir, atFolder)) continue
                let committed = false
                try {
                  return await rt.files.write(
                    path,
                    before,
                    value,
                    () => allowed() && rt.routedToFolder(dir, atFolder),
                    undefined,
                    () => { committed = true },
                  )
                } catch (err) {
                  if (rt.routedToFolder(dir, atFolder) || committed) throw err
                }
              }
              if (rt.unsaved.has(dir)) throw new Error("Unsaved edits")
              if (!allowed()) throw new Error("Inactive")
              return processIo.write(path, before, value, allowed)
            },
          }
        },
        async notify(dir: string) {
          if (rt.currentRoute() && rt.directory === dir && !rt.state.dirty && !rt.state.busy && !rt.recording()) {
            await load()
          }
        },
      },
      undefined,
      rt.pausedRoutineIds,
    )
  }
}

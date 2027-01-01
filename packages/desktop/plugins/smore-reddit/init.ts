import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import { Grant, loopback, origin, shortWorkspaceId, workspaceTitle, type CampAccount } from "./core/grant"
import { Contract, Refusal } from "./core/contract"
import { Transport, pollReceipt } from "./core/transport"
import { Guard, locked, skip, reconcile } from "./core/guard"
import { Ledger, merge } from "./core/ledger"
import { Tick } from "./core/tick"
import { Settings, allowed, titles, type Numeric } from "./core/settings"
import { Voice, examples, learn, suggest } from "./core/voice"
import { filterCounts, visible } from "./core/visible"
import { FieldGuide } from "./core/fieldGuide"
import { SignInWeb, type SignInRenderer } from "./core/signInWeb"
import { Debug, pickAction, type DebugTab, type Inspector } from "./core/debug"
import { RedditCache, type RedditCacheStore } from "./core/cache"
import { Relay, RelayError, type Channel as RelayChannel, type PendingDraft as RelayDraft, type StagePostInput, type StageReplyInput, type Target, type TrackPostInput } from "./core/chat"
import { Tokens, tokens, type Palette } from "./core/tokens"
import type { Contract as API, Filter, Item, Lists, Sample, Teammate } from "./core/types"
import { blueprint } from "./blueprint"
import { accounts, connectedAccounts, draftPost, existingPost, liveRules, redditAdapter, ReviewError, trackedPosts, type Account as DiscoveredAccount, type LiveRules } from "./adapter"
import {
  choosePostDraft, factsText, FlowError, getTopPosts, getWatching, postWorkflow, sendTime,
  setWatching, startPostDraft, subredditName, type RankedDraft, type Trend,
} from "./flows"

type SetupCode = "signed_out" | "checking" | "no_sender" | "connected"
type SetupStatus = { state: "ready" | "needs_setup" | "checking"; code: SetupCode; summary: string; workspaceId?: string }

interface Team {
  register(teammate: Teammate): string
  unregister(handle: string): void
  setBadge(handle: string, count: number): void
  setSetup?(handle: string, status: SetupStatus): boolean
}

function register(provider: Live<Team>) {
  let bound: { team: Team; handle: string } | undefined
  let count = 0
  let latest: SetupStatus | undefined
  let applied: SetupStatus | undefined
  let disposed = false
  function release() {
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
      console.warn("smore-reddit: camp.teammates setSetup failed:", error)
      release()
    }
  }
  function bind() {
    if (disposed) return
    release()
    const team = provider.Get()
    if (!team || !blueprint.teammate) return
    try {
      bound = { team, handle: team.register(blueprint.teammate) }
      team.setBadge(bound.handle, count)
      pushSetup()
    } catch (error) {
      console.warn("smore-reddit: camp.teammates registration failed:", error)
      release()
    }
  }
  bind()
  const listener = provider.Changed.Connect(bind)
  return {
    badge(value: number) {
      if (count === value || disposed) return
      count = value
      try { bound?.team.setBadge(bound.handle, count) } catch (error) {
        console.warn("smore-reddit: camp.teammates setBadge failed:", error)
        release()
      }
    },
    setup(value: SetupStatus) {
      if (disposed) return
      const normalized: SetupStatus = { state: value.state, code: value.code, summary: value.summary, ...(value.workspaceId ? { workspaceId: value.workspaceId } : {}) }
      latest = normalized
      if (applied && applied.state === normalized.state && applied.code === normalized.code && applied.summary === normalized.summary && applied.workspaceId === normalized.workspaceId) return
      pushSetup()
    },
    dispose() { disposed = true; listener.Disconnect(); release() },
  }
}

const rebindGrace = 15000
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

function formatStamp(value: number | string) {
  const ms = typeof value === "number" ? value : Date.parse(value)
  if (!Number.isFinite(ms)) return String(value)
  const d = new Date(ms)
  const hh = String(d.getHours()).padStart(2, "0")
  const mm = String(d.getMinutes()).padStart(2, "0")
  const year = d.getFullYear() === new Date().getFullYear() ? "" : `, ${d.getFullYear()}`
  return `${months[d.getMonth()]} ${d.getDate()}${year} · ${hh}:${mm}`
}

function avatarLabel(raw: string) {
  const cleaned = raw.replace(/^\/?[ur]\//i, "").replace(/[_-]+/g, " ").trim()
  return cleaned || raw || "R"
}

function previewLine(text: string) {
  return text.replace(/\s+/g, " ").trim()
}

type PostFilter = "New" | "Sent" | "Skipped" | "All"
type Action = () => Promise<unknown> | void
type Page = DebugTab
type Account = { connectionId: string; sender: string }
type Review = { title: string; exact: string; notice?: string; accept: string; decide: (yes: boolean) => void }
type Editors = {
  search: Editor
  communitySearch: Editor
  body: Editor
  headline: Editor
  prompt: Editor
  points: Editor
  personal: Editor
  comment: Editor
}

const navPages: readonly Page[] = ["Trends", "Posts", "Threads", "Settings"]
const commentFilters: readonly Filter[] = ["New", "Replied", "Skipped", "All"]
const postFilters: readonly PostFilter[] = ["New", "Sent", "Skipped", "All"]
const stateLabels: Record<Item["state"], string> = {
  pending: "New",
  checking: "Checking delivery",
  queued: "Queued",
  submitted: "Submitted",
  sent: "Sent",
  skipped: "Skipped",
  blocked: "Blocked",
}

function createEditors(ctx: WindowContext): Editors {
  return {
    search: ctx.CreateEditor(),
    communitySearch: ctx.CreateEditor(),
    body: ctx.CreateEditor(),
    headline: ctx.CreateEditor(),
    prompt: ctx.CreateEditor(),
    points: ctx.CreateEditor(),
    personal: ctx.CreateEditor(),
    comment: ctx.CreateEditor(),
  }
}

function safeDisk(workspace: WorkspaceService) {
  return {
    async StatAsync(path: string): Promise<StatResult> {
      if (typeof workspace.StatAsync === "function") {
        try { return await workspace.StatAsync(path) } catch { return { exists: false, isDir: false, size: 0, modified: 0 } }
      }
      try {
        const read = await workspace.ReadFileAsync(path)
        if (read && !read.error && typeof read.text === "string") return { exists: true, isDir: false, size: read.text.length, modified: 0 }
      } catch {}
      return { exists: false, isDir: false, size: 0, modified: 0 }
    },
    async ReadFileAsync(path: string): Promise<ReadResult> {
      try { return await workspace.ReadFileAsync(path) } catch { return { text: "", error: "unreadable" } }
    },
    async WriteFileAsync(path: string, content: string | Uint8Array, opts?: WriteFileOptions): Promise<WriteFileResult> {
      try {
        const res = await workspace.WriteFileAsync(path, content, opts)
        return res ?? { ok: true }
      } catch {
        return { ok: false, error: "write_failed" }
      }
    },
  }
}

function filterPosts(items: readonly Item[], filter: PostFilter) {
  return items.filter(item => {
    if (filter === "Sent") return item.state === "sent"
    if (filter === "Skipped") return item.state === "skipped"
    if (filter === "New") return item.state === "pending"
    return true
  }).sort((a, b) => b.timestamp - a.timestamp)
}

function postCounts(items: readonly Item[]): Record<PostFilter, number> {
  let pending = 0
  let sent = 0
  let skipped = 0
  for (const item of items) {
    if (item.state === "pending") pending++
    else if (item.state === "sent") sent++
    else if (item.state === "skipped") skipped++
  }
  return { New: pending, Sent: sent, Skipped: skipped, All: items.length }
}

interface PostingThreadContext {
  connection_id: string
  metadata: { name: string; is_banned: boolean }
  thread?: {
    post: { fullname: string; post_fullname: string; subreddit: string; author: string; title?: string; body?: string; locked: boolean; archived: boolean; removed: boolean }
    parent: { fullname: string; post_fullname: string; parent_fullname?: string; subreddit: string; author: string; body?: string; locked: boolean; archived: boolean; removed: boolean }
  }
}

function redditSession(
  ctx: WindowContext,
  client: API,
  workspace: string,
  scopeKey: string,
  location: { directory: string; id: string },
  editors: Editors,
  cache: RedditCacheStore,
  campSharedLogin: boolean,
  openExternal: (url: string) => void,
  switchWorkspace: () => Promise<void> | void,
  signOutAction: () => Promise<void> | void,
  onAccountStatus: (ready: boolean | undefined) => void,
  current: () => boolean,
  redraw: () => void,
  reload: () => void,
) {
  const disk = safeDisk(ctx.GetService("Workspace"))
  const rootStore = Ledger(disk, blueprint.id, scopeKey, current)
  const dialog = ctx.GetService("Dialog")
  const layout = ctx.GetService("Layout")
  const system = ctx.GetService("System")
  const baseUrl = origin(blueprint.developmentOrigin)

  let accountStore: ReturnType<typeof Ledger> | undefined
  let account: Account | undefined
  let accountChoices: DiscoveredAccount[] = []
  let accountsChecked = false
  let lists: Lists = { settings: Settings(blueprint), sources: [] }
  let items: Item[] = []
  let savedPostItems: Item[] = []
  let samples: Sample[] = []
  let page: Page = "Trends"
  let filter: Filter = "New"
  let postFilter: PostFilter = "New"
  let selected: Item | undefined
  let review: Review | undefined
  let failed = false
  let busy = true
  let trendsLoading = false
  let cachedTrends = false
  let cachedPosts = false
  let message = ""
  let chargeNotice = ""
  let panelVersion = 0
  let actionVersion = 0
  let accountEpoch = 0
  let poll: TaskHandle | undefined
  let tick: ReturnType<typeof Tick> | undefined
  let guard: ReturnType<typeof Guard> | undefined
  let switching = false
  let disposed = false
  const relayDrafts = new Map<string, RelayDraft>()

  const { search: searchEditor, communitySearch, body, headline, prompt, points, personal } = editors
  const active = () => !disposed && !failed && current()
  const accountKey = (acc = account) => acc ? `${acc.connectionId}:${acc.sender.toLowerCase()}` : ""

  const api: API = {
    tools: client.tools,
    async call<T>(name: string, args: Record<string, unknown>, idempotency?: string) {
      try {
        return await client.call<T>(name, args, idempotency)
      } catch (problem) {
        if (problem instanceof Refusal && problem.code === "charge_pending" && active()) {
          chargeNotice = problem.message
          if (lists.settings.tickCadence) {
            lists.settings.tickCadence = 0
            tick?.schedule()
            if (accountStore) void save("lists").catch(storageError)
          }
          redraw()
        }
        throw problem
      }
    },
  }

  const workflow = postWorkflow(api, active)
  const initialTrends = cache.trends(workspace, "")
  if (initialTrends) {
    workflow.hydrate(initialTrends)
    cachedTrends = true
  }

  const open = () => active() && layout.PanelState("main") === "visible"
  const editing = () => open() && page === "Threads" && !!selected && !locked(selected) && !review
  const voice = Voice(ctx.GetService("Audio"), ctx.GetService("Server"), location.directory, editing, redraw)

  function storageError() {
    failed = true
    message = "Couldn’t save or verify your local data. Copy any unsaved text, then reload."
    review?.decide(false)
    if (current()) redraw()
  }

  async function save(kind: "queue" | "lists" | "voice" = "queue") {
    if (!active() || !accountStore) throw new Error()
    try {
      if (kind === "queue") {
        await accountStore.write(kind, items)
        if (account) cache.savePosts(workspace, accountKey(account), items)
      } else if (kind === "voice") {
        await accountStore.write(kind, samples)
      } else {
        await accountStore.write(kind, lists)
      }
    } catch (problem) {
      storageError()
      throw problem
    }
  }

  function error(problem: unknown) {
    if (!active()) return
    message = problem instanceof Refusal || problem instanceof ReviewError || problem instanceof FlowError
      ? problem.message
      : "Couldn’t verify this result. Check the account and try again."
    redraw()
  }

  async function run(work: Action, recording = false) {
    if (busy || !active() || (voice.recording && !recording)) return
    actionVersion = panelVersion
    busy = true
    message = ""
    redraw()
    try {
      await work()
    } catch (problem) {
      error(problem)
    } finally {
      busy = false
      if (current()) redraw()
    }
  }

  function confirm(titleText: string, exact: string, accept: string, noticeText?: string) {
    const valid = () => open() && panelVersion === actionVersion
    if (!valid() || review) return Promise.resolve(false)
    return new Promise<boolean>(resolve => {
      function decide(yes: boolean) {
        if (review?.decide !== decide) return
        review = undefined
        resolve(yes && valid())
        if (current()) redraw()
      }
      review = { title: titleText, exact, notice: noticeText, accept, decide }
      redraw()
    })
  }

  function close() {
    panelVersion++
    poll?.cancel()
    review?.decide(false)
    voice.cancel()
  }

  function clearEditors() {
    switching = true
    headline.SetText("")
    body.SetText("")
    prompt.SetText("")
    points.SetText("")
    personal.SetText("")
    switching = false
  }

  function navigate(next: Page) {
    if (next !== page) {
      selected = undefined
      poll?.cancel()
      clearEditors()
    }
    page = next
    if (next === "Trends" && !workflow.watching && !trendsLoading) {
      void loadTrends(false)
    }
  }

  function select(item: Item) {
    switching = true
    selected = item
    page = item.fields.action === "reply" ? "Threads" : "Posts"
    headline.SetText(item.title)
    body.SetText(item.body)
    prompt.SetText(item.fields.prompt ?? "")
    points.SetText(item.fields.points ?? "")
    personal.SetText(item.fields.personal ?? "")
    switching = false
  }

  function edit() {
    const item = selected
    if (switching || !active() || !item || locked(item) || review) return
    const nextTitle = item.fields.action === "post" ? headline.Text() : item.title
    if (item.body === body.Text() && item.title === nextTitle) return
    item.title = nextTitle
    item.body = body.Text()
    item.edited = true
    delete item.suggestion
    delete item.detail
    void save().catch(storageError)
    redraw()
  }

  const listeners = [
    headline.Changed.Connect(edit),
    body.Changed.Connect(edit),
    body.KeyPressed.Connect(key => {
      if (key === "Escape") voice.cancel()
      else if (editing()) dictate()
    }),
    searchEditor.Changed.Connect(() => {
      if (!disposed && current()) redraw()
    }),
    communitySearch.Changed.Connect(() => {
      if (!disposed && current()) redraw()
    }),
    ...([["prompt", prompt], ["points", points], ["personal", personal]] as const).map(([name, editor]) =>
      editor.Changed.Connect(() => {
        if (switching || !active() || !selected || locked(selected) || selected.fields.action !== "post" || review) return
        if (selected.fields[name] === editor.Text()) return
        selected.fields[name] = editor.Text()
        delete selected.fields.draftKey
        void save().catch(storageError)
      }),
    ),
  ]

  function dictate() {
    if (editing()) void run(async () => {
      try { await voice.toggle(body, lists.settings.microphone); edit() }
      catch { message = "Check your microphone and the local dictation plugin." }
    }, true)
  }

  const tracked = () => trackedPosts(items)
  const replies = () => items.filter(item => item.fields.action === "reply")
  const postItems = () => (cachedPosts && !items.length ? savedPostItems : items).filter(item => item.fields.action === "post")
  const unread = () => replies().filter(item => item.state === "pending").length

  const adapter = redditAdapter({
    tracked,
    queue: () => items,
    posted(item, fullname) { if (active()) item.fields.postFullname = fullname },
    metrics(row) {
      const item = items.find(i => i.fields.action !== "reply" && i.fields.postFullname === row.postFullname)
      if (active() && item) item.fields.metrics = `${row.summary}\nChecked ${new Date().toISOString()}`
    },
    answered(post, id) {
      const item = items.find(i => i.id === id && i.fields.postFullname === post)
      if (!active() || !item || locked(item)) return
      item.fields.answered = "true"
      item.detail = "Your account has already replied to this comment."
      skip(item)
      if (item === selected) {
        review?.decide(false)
        if (voice.recording) voice.cancel()
      }
    },
    reviewed: workflow.reviewed,
  })

  async function saveDelivery(item?: Item) {
    await save()
    if (!active()) return
    if (item?.fields.action === "reply" && learn(samples, item, lists.settings)) await save("voice")
  }

  async function browseCommunity(name: string) {
    const target = subredditName(name)
    const key = accountKey()
    const saved = cache.trends(workspace, key, target) ?? cache.trends(workspace, "", target)
    if (saved?.feed || saved?.benchmarks) cachedTrends = true
    trendsLoading = true
    redraw()
    try {
      const ok = await workflow.browse(target, error, saved ? { feed: saved.feed, benchmarks: saved.benchmarks } : undefined)
      if (!active() || workflow.community.toLowerCase() !== target.toLowerCase()) return
      if (ok) {
        cachedTrends = false
        const payload = { feed: workflow.feed, benchmarks: workflow.benchmarks }
        if (key) cache.saveCommunity(workspace, key, target, payload)
        cache.saveCommunity(workspace, "", target, payload)
      }
    } finally {
      trendsLoading = false
      if (current()) redraw()
    }
  }

  async function loadTrends(reportErrors = true) {
    if (!active() || trendsLoading) return
    trendsLoading = true
    const key = accountKey()
    const saved = (key ? cache.trends(workspace, key) : undefined) ?? cache.trends(workspace, "")
    if (saved && !workflow.watching && !workflow.feed) {
      workflow.hydrate(saved)
      cachedTrends = true
      redraw()
    }
    try {
      const list = await getWatching(api)
      if (!active()) return
      workflow.updateList(list)
      if (key) cache.saveWatching(workspace, key, list)
      cache.saveWatching(workspace, "", list)
      const pickName = workflow.community || saved?.community || list.subreddits[0]?.name || ""
      if (pickName && list.subreddits.some(s => s.name.toLowerCase() === pickName.toLowerCase())) {
        const subSaved = (key ? cache.trends(workspace, key, pickName) : undefined) ?? cache.trends(workspace, "", pickName)
        if (subSaved?.feed || subSaved?.benchmarks) cachedTrends = true
        const ok = await workflow.browse(pickName, reportErrors ? error : () => {}, subSaved ? { feed: subSaved.feed, benchmarks: subSaved.benchmarks } : undefined)
        if (active() && ok) {
          cachedTrends = false
          const payload = { feed: workflow.feed, benchmarks: workflow.benchmarks }
          if (key) cache.saveCommunity(workspace, key, pickName, payload)
          cache.saveCommunity(workspace, "", pickName, payload)
        }
      } else {
        cachedTrends = false
      }
    } catch (problem) {
      if (reportErrors) error(problem)
    } finally {
      trendsLoading = false
      if (current()) redraw()
    }
  }

  async function mountAccount(next: Account, epoch: number) {
    tick?.dispose()
    tick = undefined
    selected = undefined
    poll?.cancel()
    clearEditors()
    items = []
    samples = []
    lists = { settings: Settings(blueprint), sources: [] }
    account = next
    const key = accountKey(next)

    const cachedPostEntry = cache.posts(workspace, key)
    if (cachedPostEntry) {
      savedPostItems = cachedPostEntry.value
      cachedPosts = true
    } else {
      savedPostItems = []
      cachedPosts = false
    }

    const cachedTrendEntry = cache.trends(workspace, key) ?? cache.trends(workspace, "")
    if (cachedTrendEntry) {
      workflow.hydrate(cachedTrendEntry)
      cachedTrends = true
    }
    redraw()

    const validAccount = () => active() && accountEpoch === epoch && account?.connectionId === next.connectionId && account.sender === next.sender
    const store = Ledger(disk, blueprint.id, JSON.stringify([scopeKey, next.connectionId, next.sender]), validAccount)
    accountStore = store
    guard = Guard(api, adapter, () => saveDelivery(selected), validAccount)
    tick = Tick(api, {
      ...adapter,
      async discover(c, options) {
        for (const item of items) {
          if (!validAccount()) return []
          if (item.receiptId && !(Date.parse(item.fields.postAt) > Date.now())) await check(item, 1)
        }
        return adapter.discover(c, options)
      },
    }, lists, validAccount, async rows => {
      items = merge(items, rows)
      await save()
      if (validAccount()) redraw()
    }, task.delay, error)

    const saved = await store.read("lists", lists)
    if (!validAccount()) return
    lists.settings = Settings(blueprint, saved.settings)
    lists.settings.channel = { ...next }
    lists.sources = saved.sources
    const loadedItems = await store.read("queue", [])
    if (!validAccount()) return
    if (loadedItems.some(i => i.fields.connectionId !== next.connectionId || i.fields.sender !== next.sender ||
      !["track", "post", "reply"].includes(i.fields.action) || !Number.isFinite(new Date(i.timestamp).getTime()))) {
      throw new Error("Invalid queue items")
    }
    const loadedSamples = await store.read("voice", [])
    if (!validAccount()) return
    const sent = new Map(loadedItems.filter(i => i.fields.action === "reply" && i.state === "sent" && i.approval && i.receiptId)
      .map(i => [i.approval!.key, i.body]))
    if (loadedSamples.some(s => sent.get(s.key) !== s.body)) throw new Error("Invalid voice samples")

    items = loadedItems
    samples = loadedSamples
    savedPostItems = []
    cachedPosts = false
    cache.savePosts(workspace, key, items)
    if (validAccount()) tick.schedule()
  }

  async function discoverAccounts() {
    for (const delay of [0, 1, 3]) {
      if (delay) await task.wait(delay)
      if (!active()) return undefined
      try {
        return await accounts(api)
      } catch (problem) {
        if (!active() || !(problem instanceof Refusal) || problem.code !== "offline") throw problem
      }
    }
    return undefined
  }

  async function selectAccount(connectionId: string) {
    const chosen = accountChoices.find(c => c.connectionId === connectionId)
    if (!chosen || (account?.connectionId === chosen.connectionId && account.sender === chosen.sender)) return
    const epoch = ++accountEpoch
    const savedRoot = await rootStore.read("lists", { settings: Settings(blueprint), sources: [] }).catch(() => ({ settings: Settings(blueprint), sources: [] }))
    if (!active() || epoch !== accountEpoch) return
    const rootSettings = Settings(blueprint, savedRoot.settings)
    rootSettings.channel = { connectionId: chosen.connectionId, sender: chosen.sender }
    await rootStore.write("lists", { settings: rootSettings, sources: savedRoot.sources }).catch(() => {})
    if (!active() || epoch !== accountEpoch) return
    await mountAccount({ connectionId: chosen.connectionId, sender: chosen.sender }, epoch)
    onAccountStatus(true)
  }

  async function load() {
    const epoch = ++accountEpoch
    try {
      const savedRoot = await rootStore.read("lists", { settings: Settings(blueprint), sources: [] }).catch(() => ({ settings: Settings(blueprint), sources: [] }))
      if (!active() || epoch !== accountEpoch) return
      const rootSettings = Settings(blueprint, savedRoot.settings)
      const savedConnectionId = rootSettings.channel.connectionId?.trim() ?? ""
      const savedSender = rootSettings.channel.sender?.trim() ?? ""

      let discovered: DiscoveredAccount[] | undefined
      try {
        discovered = await discoverAccounts()
      } catch (problem) {
        if (!savedConnectionId || !savedSender) throw problem
      }
      if (!active() || epoch !== accountEpoch) return
      if (discovered) {
        accountChoices = discovered
        accountsChecked = true
        onAccountStatus(discovered.length > 0)
      }

      const matched = discovered
        ? (savedConnectionId ? discovered.find(c => c.connectionId === savedConnectionId) : undefined) ??
          (discovered.length === 1 ? discovered[0] : undefined)
        : (savedConnectionId && savedSender ? { connectionId: savedConnectionId, sender: savedSender } : undefined)

      if (matched) {
        if (rootSettings.channel.connectionId !== matched.connectionId || rootSettings.channel.sender !== matched.sender) {
          rootSettings.channel = { connectionId: matched.connectionId, sender: matched.sender }
          await rootStore.write("lists", { settings: rootSettings, sources: savedRoot.sources }).catch(() => {})
          if (!active() || epoch !== accountEpoch) return
        }
        const mounted = mountAccount({ connectionId: matched.connectionId, sender: matched.sender }, epoch)
        void loadTrends(false)
        await mounted
      } else {
        void loadTrends(false)
      }
    } catch (problem) {
      error(problem)
    } finally {
      busy = false
      if (current()) redraw()
    }
  }

  async function refreshAccountsAndCurrent() {
    const discovered = await discoverAccounts()
    if (!active() || !discovered) return
    accountChoices = discovered
    accountsChecked = true
    onAccountStatus(discovered.length > 0)
    if (account && !discovered.some(c => c.connectionId === account!.connectionId)) {
      account = undefined
      accountStore = undefined
      tick?.dispose()
      tick = undefined
      items = []
      selected = undefined
    } else if (!account && discovered.length === 1) {
      await selectAccount(discovered[0].connectionId)
    }
  }

  async function configure(setting: Numeric) {
    const settings = lists.settings
    const input = await dialog.PromptAsync({ title: titles[setting], initial: String(settings[setting]) })
    if (input === null || !active()) return
    if (!/^\d+$/.test(input) || !allowed(setting, Number(input))) {
      message = "Enter a whole number in range: 1–100 comments, 0–1440 minutes or 1–10000 examples."
      return
    }
    settings[setting] = Number(input)
    if (setting === "tickCadence") chargeNotice = ""
    await save("lists")
    tick?.schedule()
  }

  async function refreshList() {
    const list = await getWatching(api)
    if (!active()) return
    workflow.updateList(list)
    cachedTrends = false
    const key = accountKey()
    if (key) cache.saveWatching(workspace, key, list)
    cache.saveWatching(workspace, "", list)
  }

  async function changeList(action: "add" | "remove", name: string) {
    const list = await setWatching(api, action, name, text => confirm("Change watched subreddits?", text,
      action === "add" ? "Watch" : "Stop watching", "This changes the list for everyone in your S’more workspace."))
    if (list && active()) {
      workflow.updateList(list)
      const key = accountKey()
      if (key) cache.saveWatching(workspace, key, list)
      cache.saveWatching(workspace, "", list)
    }
  }

  async function searchCommunities() {
    const typed = communitySearch.Text().trim()
    const name = typed || (dialog.PromptAsync ? await dialog.PromptAsync({ title: "Search subreddits" }) : "")
    if (name?.trim() && active()) await workflow.search(name)
  }

  async function inspect(item: Item) {
    const before = workflow.snapshot(item)
    const value = await liveRules(api, item)
    if (before === workflow.snapshot(item)) workflow.reviewed(item, value)
  }

  async function compose(kind: "self" | "link", trend?: Trend) {
    if (!account) {
      message = "Choose a Reddit account first."
      return
    }
    const name = trend?.subreddit ?? (workflow.community || await dialog.PromptAsync({ title: "Subreddit name", body: "For example, r/gardening" }))
    if (!name || !active()) return
    const subreddit = subredditName(name)
    const id = `post:${system.RandomId()}`
    const item: Item = {
      id, title: "", body: "", context: "", state: "pending", timestamp: Date.now(),
      fields: {
        ...account, subreddit, kind, action: "post", learn: "false", postAt: "", flairId: "", flairText: "",
        prompt: trend ? `Community topic: ${trend.label}` : "",
      },
    }
    items.unshift(item)
    select(item)
    await save()
    await inspect(item)
  }

  async function schedule(item: Item) {
    const value = await dialog.PromptAsync({
      title: "Schedule post", initial: item.fields.postAt,
      body: "Use a future time with a zone, e.g. 2030-01-02T18:00:00Z. Leave blank for immediate posting.",
    })
    if (value == null || !open() || locked(item)) return
    item.fields.postAt = sendTime(value)
    await targetChanged(item)
  }

  async function flair(item: Item, live: LiveRules) {
    const choice = await dialog.SelectAsync({
      title: "Post flair", value: item.fields.flairId,
      options: [{ value: "", label: "No flair" }, ...live.flairs.map(f => ({ value: f.id, label: f.text || f.id }))],
    })
    if (choice == null || !open() || locked(item)) return
    const picked = live.flairs.find(f => f.id === choice)
    item.fields.flairId = picked?.id ?? ""
    item.fields.flairText = picked?.text ?? ""
    await targetChanged(item)
  }

  async function targetChanged(item: Item) {
    await save()
    await workflow.rank(item)
  }

  async function readDraft(item: Item, attempt = 0) {
    poll?.cancel()
    if (!item.fields.job || locked(item)) return
    const next = await workflow.read(item)
    if (!next) return
    await save()
    if (next.state === "failed" || !open() || item !== selected) return
    if (next.state === "ready") return workflow.rank(item)
    if (attempt < 20 && next.state !== "retry") {
      poll = task.delay(Math.max(1, (next.after - Date.now()) / 1000), () => {
        if (selected === item && !locked(item)) void run(() => readDraft(item, attempt + 1))
      })
    }
  }

  async function writePost(item: Item) {
    const { subreddit } = item.fields
    const lines = (editor: Editor) => editor.Text().split(/\r?\n/).map(s => s.trim()).filter(Boolean)
    const top = await getTopPosts(api, subreddit)
    if (!open() || selected !== item || locked(item)) return
    const key = item.fields.draftKey ?? `draft:${system.RandomId()}`
    const job = await startPostDraft(api, {
      subreddit, key, benchmarks: top, prompt: prompt.Text(),
      points: lines(points), authorSpecifics: lines(personal),
    }, async (c, args) => {
      item.fields.draftKey = key
      await save()
      return draftPost(c, args)
    }, text => confirm("Review the AI policy", text, "Rules allow this"))
    if (!job || !active()) return
    delete item.fields.draftKey
    item.fields.job = JSON.stringify(job)
    await save()
    await readDraft(item)
  }

  async function choose(item: Item, draft: RankedDraft, option: string) {
    const link = item.fields.kind === "link"
    if ((item.title || (!link && item.body)) && !await confirm("Replace your draft?",
      link ? item.title : `${item.title}\n\n${item.body}`, `Use ${option}`, "This replaces the text below.")) return
    const choice = draft.choice ?? await choosePostDraft(api, draft, option)
    if (!active() || choice.option !== option || locked(item)) return
    item.title = choice.title
    if (!link) item.body = choice.body
    item.fields.choice = option
    item.detail = `Option ${option} chosen. Edit freely before reviewing.`
    delete item.fields.job
    select(item)
    await save()
  }

  async function replySuggestion(item: Item) {
    const before = item.body
    if (!item.suggestion && !item.fields.draftKey) {
      item.fields.draftKey = `reply:${system.RandomId()}`
      await save()
    }
    const draft = await suggest(api, adapter, item, examples(samples, lists.settings))
    const same = () => open() && item === selected && !locked(item) && item.body === before
    if (!same()) return
    delete item.fields.draftKey
    item.suggestion = draft.pending
    item.detail = draft.message
    if (draft.text && await confirm("Use this suggestion?", draft.text, "Use draft", "Review the facts before sending.") && same()) {
      body.SetText(draft.text)
      edit()
    }
    await save()
  }

  const checking = new Set<string>()
  async function check(item: Item, attempts = 4) {
    if (!item.approval || !item.receiptId || !["checking", "queued", "submitted"].includes(item.state) || checking.has(item.id)) return
    checking.add(item.id)
    try {
      await pollReceipt(async () => {
        const answer = await adapter.receipt(api, item)
        if (active()) {
          reconcile(item, answer)
          await saveDelivery(item)
          redraw()
        }
        return answer
      }, seconds => task.wait(seconds), active, attempts)
    } finally { checking.delete(item.id) }
  }

  async function send(item: Item) {
    if (!guard) return
    const action = item.fields.action === "reply" ? "Send reply" : item.fields.postAt ? "Schedule post" : "Publish post"
    const problem = await guard.send(item, lists.settings, async (_, parts) => {
      if (!await confirm(`${action}?`, parts.exact, action, parts.notice)) return false
      if (item.fields.postAt) sendTime(item.fields.postAt)
      return true
    })
    if (problem) message = problem
    else if (active() && item.approval) await check(item, item.fields.postAt ? 1 : 4)
  }

  async function track() {
    if (!account) return
    const raw = await dialog.PromptAsync({
      title: "Track an existing post",
      body: `Enter the subreddit and post ID for a post by u/${account.sender}, e.g. r/gardening t3_abc123.`,
    })
    if (!raw?.trim() || !open()) return
    const [name, id, extra] = raw.trim().split(/\s+/)
    if (extra || !id) throw new ReviewError("Enter the community followed by the post ID.")
    if (tracked().some(p => p.postFullname === id)) {
      message = "You’re already tracking this post."
      return
    }
    const post = await existingPost(api, account, subredditName(name), id)
    if (!open()) return
    items.push(post)
    await save()
    message = "Post added. Check comments to load new replies."
  }

  async function ensureRelayAccount(connectionId: string, relayApi: API): Promise<Account> {
    if (account?.connectionId === connectionId) return account
    if (!account) {
      const choices = accountChoices.length ? accountChoices : await accounts(relayApi)
      accountChoices = choices
      accountsChecked = true
      const found = choices.find(c => c.connectionId === connectionId)
      if (found) {
        await selectAccount(found.connectionId)
        if (account?.connectionId === connectionId) return account
      }
    }
    throw new RelayError("connection_required")
  }

  const target: Target = {
    drafts: relayDrafts,
    current: active,
    async stageReply(input: StageReplyInput, relayApi: API) {
      const selectedAccount = await ensureRelayAccount(input.connectionId, relayApi)
      if (!active() || !accountStore) throw new RelayError("connection_required")
      const existing = items.find(i => i.id === input.commentFullname && i.fields.action === "reply")
      if (existing) {
        if (locked(existing)) throw new RelayError("activity_conflict")
        if (existing.fields.postFullname !== input.postFullname ||
            existing.fields.subreddit.toLowerCase() !== input.subreddit.toLowerCase()) {
          throw new RelayError("invalid_request")
        }
        existing.body = input.body
        existing.edited = true
        delete existing.suggestion
        delete existing.detail
        select(existing)
        await save("queue")
        redraw()
        return { staged: true as const, id: existing.id, subreddit: existing.fields.subreddit, action: "reply" as const }
      }
      const ctxData = await relayApi.call<PostingThreadContext>("smore_get_reddit_posting_context", {
        connection_id: selectedAccount.connectionId,
        subreddit: input.subreddit,
        post_fullname: input.postFullname,
        parent_comment_fullname: input.commentFullname,
      })
      const thread = ctxData?.thread
      const cleanAuthor = (name: string) => name.replace(/^\/?u\//i, "")
      if (!thread || ctxData.connection_id !== selectedAccount.connectionId ||
          ctxData.metadata?.name?.toLowerCase() !== input.subreddit.toLowerCase() ||
          ctxData.metadata.is_banned ||
          thread.post.fullname !== input.postFullname || thread.parent.fullname !== input.commentFullname ||
          thread.parent.post_fullname !== input.postFullname ||
          thread.post.locked || thread.post.archived || thread.post.removed ||
          thread.parent.locked || thread.parent.archived || thread.parent.removed) {
        throw new RelayError("invalid_request")
      }
      const author = cleanAuthor(thread.parent.author)
      if (!author || author.toLowerCase() === selectedAccount.sender.toLowerCase()) {
        throw new RelayError("account_forbidden")
      }
      const parentFullname = thread.parent.parent_fullname || input.postFullname
      const parentBody = thread.parent.body ?? ""
      const postTitle = thread.post.title || input.postFullname
      const staged: Item = {
        id: input.commentFullname,
        timestamp: Date.now(),
        title: `Reply to u/${author} in r/${input.subreddit}`,
        context: [postTitle, `u/${author}:\n${parentBody}`].join("\n\n"),
        body: input.body,
        edited: Boolean(input.body),
        state: "pending",
        fields: {
          connectionId: selectedAccount.connectionId,
          sender: selectedAccount.sender,
          subreddit: input.subreddit,
          postFullname: input.postFullname,
          action: "reply",
          author,
          parentFullname,
          thread: JSON.stringify([{ from: author, body: parentBody }]),
          ancestor: parentFullname,
        },
      }
      if (!active()) throw new RelayError("connection_required")
      items.unshift(staged)
      select(staged)
      await save("queue")
      redraw()
      return { staged: true as const, id: staged.id, subreddit: input.subreddit, action: "reply" as const }
    },
    async stagePost(input: StagePostInput, relayApi: API) {
      const selectedAccount = await ensureRelayAccount(input.connectionId, relayApi)
      if (!active() || !accountStore) throw new RelayError("connection_required")
      const id = `post:${system.RandomId()}`
      const staged: Item = {
        id,
        title: input.title,
        body: input.body,
        edited: Boolean(input.title || input.body),
        context: "",
        state: "pending",
        timestamp: Date.now(),
        fields: {
          connectionId: selectedAccount.connectionId,
          sender: selectedAccount.sender,
          subreddit: input.subreddit,
          kind: input.kind,
          action: "post",
          learn: "false",
          postAt: "",
          flairId: "",
          flairText: "",
          prompt: input.prompt ?? "",
        },
      }
      items.unshift(staged)
      select(staged)
      await save("queue")
      redraw()
      return { staged: true as const, id, subreddit: input.subreddit, action: "post" as const }
    },
    async trackPost(input: TrackPostInput, relayApi: API) {
      const selectedAccount = await ensureRelayAccount(input.connectionId, relayApi)
      if (!active() || !accountStore) throw new RelayError("connection_required")
      if (!tracked().some(p => p.postFullname === input.postFullname)) {
        const post = await existingPost(relayApi, selectedAccount, input.subreddit, input.postFullname)
        if (!active()) throw new RelayError("connection_required")
        items.push(post)
        await save("queue")
        redraw()
      }
      return { tracked: true as const, post_fullname: input.postFullname }
    },
  }

  function render(
    view: View,
    t: Palette,
    props: PanelProps | undefined,
    paused: boolean,
    reconnecting: boolean,
    workspaceName: string | undefined,
    web: SignInRenderer | undefined,
    inspector: Inspector | undefined,
  ) {
    const pick = inspector?.pick
    const liveControl = () => !inspector || inspector.live()
    const guide = FieldGuide(ui, t, props, url => { if (liveControl()) openExternal(url) }, web, pick)
    const { heading, title, note, caption, card } = guide
    const width = props?.width ?? t.panel.width
    const split = width >= t.panel.splitAt
    const inline = width >= 800
    const short = (props?.height ?? 720) < 640
    const disabled = busy || paused || voice.recording || failed
    const navDisabled = !!review || voice.recording || failed
    const hover = (fn: () => void) => (event: UiEvent) => { if (event.entered && inspector?.hovering?.()) fn() }

    const nativeButton = (options: UiButtonProps & { onHover?: UiHandler }) => {
      const { onHover, ...btn } = options
      const node = ui.button(btn)
      return pick ? ui.row({ onHover, cursor: "crosshair" }, [node]) : node
    }

    const actionButton = (
      actionKey: string,
      text: string,
      work: Action,
      options: { primary?: boolean; disabled?: boolean; icon?: IconName } = {},
    ) => {
      const off = !pick && (disabled || !!options.disabled)
      return nativeButton({
        key: actionKey,
        text,
        icon: options.icon,
        size: t.button.size,
        variant: options.primary ? t.button.accent : t.button.normal,
        disabled: off,
        onHover: pick ? hover(() => pickAction(pick, actionKey)) : undefined,
        onPress() {
          if (pick) return pickAction(pick, actionKey)
          if (!disabled && !options.disabled && liveControl()) void run(work)
        },
      })
    }

    const row = (...nodes: (UiNode | null)[]) => ui.row({ gap: t.space.s, align: "center", wrap: true, w: "full" }, nodes)
    const notice = (text: string) => ui.col({ role: "status", w: "full", fill: t.banner.bg, radius: t.radius.s, pad: t.space.s }, [
      ui.text(text, { ...t.type.body, color: t.banner.fg, wrap: true, selectable: true }),
    ])
    const field = (fieldKey: string, editor: Editor, label: string, placeholder: string, multiline = false, keys?: string[]) =>
      ui.col({ key: fieldKey, gap: t.space.xs, w: "full" }, [
        title(label),
        pick ? ui.col({
          key: `${fieldKey}:input`, w: "full", minH: multiline ? t.panel.minEditorHeight : 36, pad: t.space.s, ...guide.frame,
          role: "button", label, focusable: true, cursor: "crosshair", hover: t.highlight,
          onHover: hover(() => pick(label, "function render(")),
          onPress: () => pick(label, "function render("),
        }, [note(editor.Text() || placeholder)]) : ui.field({
          key: `${fieldKey}:input`, editor, label, placeholder, multiline, readOnly: disabled, w: "full",
          minH: multiline ? t.panel.minEditorHeight : 36, keys,
        }),
      ])

    function confirmation(choice: Review) {
      const decide = (confirmed: boolean) => nativeButton({
        key: confirmed ? "confirm" : "cancel",
        text: confirmed ? choice.accept : "Cancel",
        autofocus: !confirmed && !pick,
        variant: confirmed ? t.button.accent : t.button.normal,
        onHover: pick ? hover(() => pick(confirmed ? "Confirm approval" : "Cancel approval", "function confirmation(")) : undefined,
        onPress() {
          if (pick) pick(confirmed ? "Confirm approval" : "Cancel approval", "function confirmation(")
          else if (liveControl()) choice.decide(confirmed)
        },
      })
      return ui.frame({
        key: "review", direction: "col", keys: ["Escape"], onKey: () => choice.decide(false),
        role: "region", label: choice.title, grow: 1, minH: 0, w: "full", fill: t.surface, pad: t.space.l, gap: t.space.m,
      }, [
        heading(choice.title),
        ui.col({ w: "full", grow: 1, minH: 0, scrollY: true, gap: t.space.m }, [
          choice.notice ? notice(choice.notice) : null,
          card("exact", [ui.text(choice.exact, { ...t.type.body, w: "full", color: t.text, wrap: true, selectable: true })]),
        ]),
        row(decide(false), decide(true), inspector?.toggle ?? null),
      ])
    }

    if (review) {
      const viewNode = confirmation(review)
      if (!inspector) return viewNode
      return ui.col({ w: "full", grow: 1, minH: 0, fill: t.surface }, [inspector.bar, inspector.overlay(() => viewNode)])
    }

    const optionsList = account && !accountChoices.some(a => a.connectionId === account!.connectionId)
      ? [{ connectionId: account.connectionId, sender: account.sender, karma: null, ageDays: null }, ...accountChoices]
      : accountChoices

    function accountSelect(full: boolean) {
      if (pick) {
        return nativeButton({
          key: "account",
          text: account ? `u/${account.sender}` : "Choose an account",
          variant: "ghost",
          size: "small",
          onHover: hover(() => pickAction(pick, "account")),
          onPress: () => pickAction(pick, "account"),
        })
      }
      return ui.select({
        key: "account",
        label: "Reddit account",
        w: full ? "full" : Math.min(200, Math.floor(width * 0.4)),
        value: account?.connectionId,
        placeholder: "Choose an account",
        options: optionsList.map(a => ({ value: a.connectionId, label: `u/${a.sender}` })),
        disabled,
        onChange: event => {
          if (!disabled && liveControl() && event.value) void run(() => selectAccount(event.value!))
        },
      })
    }

    function accountPicker() {
      if (!optionsList.length) {
        return card("connect", [
          title(busy && !accountsChecked ? "Checking Reddit accounts…" : "No Reddit account connected"),
          note("Connect a Reddit account in S’more Settings → Connections, then reload to choose it here."),
          row(
            actionButton("openSettings", "Open S’more Settings", () => openExternal(`${baseUrl}/app/settings/connections?workspace_id=${encodeURIComponent(workspace)}`), { primary: true, icon: "arrow-up-right" }),
            actionButton("reload", "Reload", () => refreshAccountsAndCurrent()),
          ),
        ])
      }
      return card("account", [
        title("Reddit account"),
        ui.col({ ...guide.frame, radius: t.radius.m, px: t.space.xs, minH: 36, justify: "center", w: "full" }, [accountSelect(true)]),
        account ? caption(`Posting and replying as u/${account.sender}`) : note("Choose an account inline to draft posts and review comments."),
      ])
    }

    function refreshButton() {
      const work = page === "Trends"
        ? () => (workflow.community ? browseCommunity(workflow.community) : loadTrends(true))
        : page === "Threads"
          ? () => (tick ? tick.now() : refreshAccountsAndCurrent())
          : () => refreshAccountsAndCurrent()
      return nativeButton({
        key: "refresh",
        label: "Refresh",
        help: `Refresh ${page}`,
        icon: "refresh",
        variant: "ghost",
        disabled: !pick && disabled,
        onHover: pick ? hover(() => pickAction(pick, "refresh")) : undefined,
        onPress() {
          if (pick) return pickAction(pick, "refresh")
          if (!disabled && liveControl()) void run(work)
        },
      })
    }

    function listRowCard(
      actionKey: "selectPost" | "selectComment",
      id: string,
      avatarSource: string,
      rowTitle: string,
      subtitle: string,
      meta: string,
      activeRow: boolean,
      onOpen: () => void,
    ) {
      return card(`${actionKey}:${id}`, [
        ui.row({
          key: `${actionKey}-row:${id}`,
          role: "button",
          label: `Open ${rowTitle}`,
          focusable: true,
          disabled: !pick && disabled,
          w: "full",
          align: "center",
          gap: t.space.m,
          pad: t.space.xs,
          radius: t.radius.m,
          fill: activeRow ? t.active : undefined,
          hover: t.highlight,
          cursor: pick ? "crosshair" : disabled ? "not-allowed" : "pointer",
          onHover: pick ? hover(() => pickAction(pick, actionKey)) : undefined,
          onPress() {
            if (pick) return pickAction(pick, actionKey)
            if (!disabled && liveControl()) onOpen()
          },
        }, [
          guide.avatar(avatarLabel(avatarSource)),
          ui.col({ grow: 1, minW: 0, gap: t.space.xs }, [
            title(rowTitle),
            subtitle ? ui.text(subtitle, { ...t.type.body, color: t.secondary, wrap: true, maxLines: 2 }) : null,
            meta ? caption(meta) : null,
          ]),
          ui.icon("chevron-right", { size: t.size.m, color: t.secondary }),
        ]),
      ])
    }

    const query = searchEditor.Text().trim().toLowerCase()

    function deliveryCard(item: Item) {
      return card(`delivery:${item.id}`, [
        title(item.state === "checking" ? "Checking delivery" : stateLabels[item.state]),
        item.detail ? note(item.detail) : null,
        item.approval ? note(item.approval.preview) : note(item.body),
        item.receiptId ? caption(`Receipt: ${item.receiptId}`) : null,
        item.state === "checking" ? note("Delivery is uncertain. This draft is locked to prevent another send.") : null,
        item.receiptId && ["checking", "queued", "submitted"].includes(item.state)
          ? actionButton("receipt", "Check receipt", () => check(item))
          : null,
      ])
    }

    function trends() {
      const { watching, community, feed, benchmarks: top } = workflow
      const matchesTrend = (tr: Trend) => !query || [tr.label, tr.detail, tr.subreddit, tr.context_untrusted ?? "", ...tr.examples_untrusted]
        .some(part => part.toLowerCase().includes(query))
      const matchesSub = (name: string) => !query || name.toLowerCase().includes(query) || community.toLowerCase() === name.toLowerCase()
      const filteredSubs = (watching?.subreddits ?? []).filter(s => matchesSub(s.name) || !!feed)
      const signals = (feed?.signals ?? []).filter(matchesTrend)
      const painPoints = (feed?.painPoints ?? []).filter(matchesTrend)
      const requests = (feed?.requests ?? []).filter(matchesTrend)
      const topPosts = (top?.top_posts ?? []).filter(p => !query ||
        p.title_untrusted.toLowerCase().includes(query) || p.excerpt_untrusted.toLowerCase().includes(query))
      const hasFilteredTrends = signals.length > 0 || painPoints.length > 0 || requests.length > 0 || topPosts.length > 0

      const section = (sectionKey: string, label: string, rowsData: Trend[]) => rowsData.length ? card(sectionKey, [
        title(label),
        ...rowsData.map(tr => card(`trend:${tr.kind}:${tr.label}`, [
          ui.row({ w: "full", align: "center", gap: t.space.m }, [
            guide.avatar(avatarLabel(tr.subreddit)),
            ui.col({ grow: 1, minW: 0, gap: t.space.xs }, [
              title(tr.label),
              caption(`r/${tr.subreddit} · ${tr.status} · ${tr.detail}`),
            ]),
          ]),
          tr.context_untrusted ? note(tr.context_untrusted) : null,
          ...tr.examples_untrusted.map(ex => note(ex)),
          account ? actionButton(`draftTrend:${tr.label}`, "Draft from trend", () => compose("self", tr)) : null,
        ])),
      ]) : null

      return ui.col({ key: "trends", gap: t.space.m, w: "full" }, [
        ui.row({ w: "full", gap: t.space.s, align: "center", wrap: true }, [
          guide.search(searchEditor, "Search trends or communities", !inline),
          actionButton("loadWatched", watching ? "Refresh list" : "Load watched", refreshList, { primary: !watching }),
          actionButton("manageWatched", "Manage list", () => { navigate("Settings"); redraw() }),
        ]),
        watching && watching.subreddits.length > 0 ? card("communities", [
          title("Watched communities"),
          note("Choose a watched subreddit to inspect live signals, pain points and benchmarks. Reddit text is third-party data."),
          row(...filteredSubs.map(s => actionButton(
            `sub:${s.name}`,
            `r/${s.name}`,
            () => browseCommunity(s.name),
            { primary: s.name.toLowerCase() === community.toLowerCase() },
          ))),
        ]) : watching && watching.subreddits.length === 0 ? card("empty-communities", [
          title("No watched communities yet"),
          note("Open Settings to search for a subreddit and add it to your workspace watchlist."),
        ]) : !feed && !top ? card("empty-trends-load", [
          title(trendsLoading ? "Loading watched communities…" : "No trends loaded yet"),
          note("Load your watched subreddits to view rising signals, pain points and top posts."),
        ]) : null,
        community ? row(
          title(`r/${community}`),
          actionButton("refreshCommunity", "Refresh trends", () => browseCommunity(community)),
          account ? actionButton("composeFromTrends", "New post", () => compose("self"), { primary: true }) : null,
        ) : null,
        feed ? caption(`Trends updated ${feed.built_at}`) : null,
        (feed || top) && query && !hasFilteredTrends ? card("empty-trends-search", [
          title("No matching trends"),
          note("Try another keyword or clear the search field to see all community signals."),
        ]) : null,
        feed && !query && !signals.length && !painPoints.length && !requests.length ? card("empty-trends-community", [
          title("No trends for this community yet"),
          note("Check back after indexing completes or select another watched subreddit."),
        ]) : null,
        top && (!query || topPosts.length > 0) ? card("benchmarks", [
          title(`Top 10% benchmarks${top.partial ? " · partial" : ""}`),
          caption(top.as_of),
          top.best_window
            ? note(`${top.best_window.label} · ${top.best_window.from}–${top.best_window.to} UTC · ${top.best_window.lift}× lift`)
            : note("No best posting window yet."),
          ...top.formats.map(f => note(`${f.label} · ${f.lift}× lift · ${f.posts} posts`)),
          top.next ? note(top.next) : null,
        ]) : null,
        section("signals", "Signals", signals),
        section("pain-points", "Pain points", painPoints),
        section("requests", "Solution requests", requests),
        top && !query ? card("community-rules", [
          title("Community rules · third-party text"),
          note(`AI policy: ${top.ai_policy.status.replace(/_/g, " ")}`),
          top.ai_policy.rule_untrusted ? note(top.ai_policy.rule_untrusted) : null,
          ...top.rules_untrusted.map(r => note(r)),
        ]) : null,
        ...topPosts.map((p, idx) => card(`top:${idx}`, [
          title(p.title_untrusted),
          note(p.excerpt_untrusted),
          caption(`${p.posted_on} · ${p.media} · ${p.score_36h} points · ${p.commenters_36h} commenters`),
        ])),
      ])
    }

    function composer(item: Item) {
      const f = item.fields
      const cached = workflow.review(item)
      const live = cached?.value
      const draft = workflow.draft(item)
      const ranked = draft?.ranking
      const link = f.kind === "link"
      return ui.col({ key: `composer:${item.id}`, w: "full", gap: t.space.m }, [
        row(
          !split ? actionButton("back", "Posts", () => { selected = undefined; poll?.cancel(); redraw() }, { icon: "arrow-left" }) : null,
          guide.avatar(avatarLabel(f.subreddit)),
          ui.col({ grow: 1, minW: 0 }, [
            title(`${link ? "Link" : "Text"} post · r/${f.subreddit}`),
            caption(`From u/${f.sender}`),
          ]),
        ),
        locked(item) ? deliveryCard(item) : ui.col({ w: "full", gap: t.space.m }, [
          card("post-editor", [
            field("headline", headline, "Title", "Write a title…"),
            field("body", body, link ? "Link URL" : "Post text", link ? "https://…" : "Write your post…", !link),
            caption(`When: ${f.postAt || "Now"} · Flair: ${f.flairText || f.flairId || "none"}`),
            row(
              actionButton("schedulePost", f.postAt ? "Change time" : "Set time", () => schedule(item)),
              live ? actionButton("flairPost", live.flairRequired ? "Choose required flair" : "Choose flair", () => flair(item, live)) : null,
            ),
            row(
              actionButton("checkRules", "Check live rules", () => inspect(item)),
              actionButton("sendPost", "Review post", () => send(item), { primary: true, disabled: !item.title.trim() || !item.body.trim() }),
            ),
          ]),
          live ? card("live-rules", [
            title("Live rules"),
            caption(`Checked ${live.observedAt}`),
            cached?.stale ? note("The draft has changed. Check again to update the results.") : null,
            note(live.summary),
          ]) : null,
          item.detail ? note(item.detail) : null,
          f.choice ? null : !f.job ? card("ember", [
            title("Write with Ember"),
            note(link ? "Choose a suggested title and keep your link." : "Ember uses your topic and facts to write three options."),
            field("prompt", prompt, "Topic", "What do you want to share?"),
            field("points", points, "Facts · 2–8 lines", "One point per line, including evidence", true),
            field("personal", personal, "Your experience · 1–8 lines", "Include only details you can verify", true),
            actionButton("writeEmber", "Draft with Ember", () => writePost(item), { primary: true }),
          ]) : !draft ? actionButton("checkDraft", "Check draft", () => readDraft(item)) : !ranked ? actionButton("rankDraft", "Rank options", () => workflow.rank(item)) :
            card("ranked", [
              title(link ? "Link titles ranked by Viral Score" : "Ranked by Viral Score"),
              note(ranked.fact_check.how),
              link ? note("Only the title is scored. The checks cover Ember’s full draft. Your URL stays unchanged.") : null,
              ...ranked.notes.map(n => note(n)),
              ...ranked.rules_to_check_untrusted.map(r => note(r)),
              ...ranked.options.map(o => card(`opt:${o.option}`, [
                title(`${o.option} · ${o.lift}× lift · Percentile ${o.pct}`),
                caption(`Scored for ${o.scored_for}`),
                title(o.title),
                link ? null : note(o.body),
                note(factsText(o)),
                actionButton(`choose:${o.option}`, `Choose ${o.option}`, () => choose(item, ranked, o.option), {
                  disabled: !!ranked.choice && ranked.choice.option !== o.option,
                }),
              ])),
            ]),
        ]),
      ])
    }

    function posts() {
      if (!account && !cachedPosts) return accountPicker()
      const allPosts = postItems()
      const matching = allPosts.filter(item => !query || [
        item.title, item.body, item.fields.subreddit, item.fields.prompt ?? "", stateLabels[item.state],
      ].some(part => part.toLowerCase().includes(query)))
      const counts = postCounts(matching)
      const rows = filterPosts(matching, postFilter)
      const activePost = selected?.fields.action === "post"
        ? selected
        : (split && !cachedPosts ? rows[0] : undefined)
      if (!split && selected?.fields.action === "post") return composer(selected)

      const tabsNode = ui.row({ scrollX: true, minW: 0, grow: inline ? 1 : undefined, w: inline ? undefined : "full" }, [
        guide.countedTabs("postFilter", "Post status", postFilters, counts, postFilter, disabled, id => {
          if (!disabled && liveControl()) {
            selected = undefined
            postFilter = id as PostFilter
            redraw()
          }
        }, width < 550 || (inline && width < 880)),
      ])
      const searchNode = guide.search(searchEditor, "Search posts or subreddits", !inline)
      const listColumn = ui.col({
        key: `posts-list:${postFilter}`,
        w: split ? t.panel.listWidth : "full",
        h: split ? "full" : undefined,
        minH: 0,
        scrollY: split,
        gap: t.space.s,
      }, [
        row(
          actionButton("composeSelf", "Text post", () => compose("self"), { primary: true, disabled: cachedPosts }),
          actionButton("composeLink", "Link post", () => compose("link"), { disabled: cachedPosts }),
        ),
        ...rows.map(item => listRowCard(
          "selectPost",
          item.id,
          item.fields.subreddit || item.fields.sender,
          item.title || item.fields.prompt || "Untitled post",
          item.body ? previewLine(item.body) : `Draft for r/${item.fields.subreddit}`,
          `r/${item.fields.subreddit} · ${stateLabels[item.state]}${item.fields.postAt ? ` · ${item.fields.postAt}` : ""}`,
          activePost?.id === item.id,
          () => {
            if (cachedPosts) return
            select(item)
            redraw()
            if (!locked(item) && !workflow.review(item)) void run(() => inspect(item))
          },
        )),
        !rows.length ? card("empty-posts", [
          title(query ? "No matching posts" : postFilter === "All" || postFilter === "New" ? "No post drafts yet" : `No ${postFilter.toLowerCase()} posts`),
          note(query ? "Try another title or subreddit." : "Start a text or link post, or ask Rufus in chat to stage a draft."),
        ]) : null,
      ])

      return ui.col({ key: "posts", w: "full", grow: split ? 1 : undefined, minH: 0, gap: t.space.l }, [
        inline ? ui.row({ w: "full", gap: t.space.m, align: "center" }, [tabsNode, searchNode])
          : ui.col({ w: "full", gap: t.space.xs }, [searchNode, tabsNode]),
        split ? ui.row({ w: "full", grow: 1, minH: 0, gap: t.space.l }, [
          listColumn,
          ui.col({ key: activePost?.id ?? "post-empty", grow: 1, minW: 0, h: "full", minH: 0, scrollY: true, pad: t.space.l, ...guide.frame }, [
            activePost && !cachedPosts ? composer(activePost) : ui.col({ gap: t.space.xs }, [
              title(rows.length ? "Select a post draft" : "No post selected"),
              note("Choose a post draft on the left or create a new post to check subreddit rules."),
            ]),
          ]),
        ]) : listColumn,
      ])
    }

    function replyDetail(item: Item) {
      const author = item.fields.author || item.fields.subreddit || item.title
      return ui.col({ key: `reply:${item.id}`, w: "full", gap: t.space.m }, [
        row(
          !split ? actionButton("back", "Threads", () => { selected = undefined; redraw() }, { icon: "arrow-left" }) : null,
          guide.avatar(avatarLabel(author)),
          ui.col({ grow: 1, minW: 0 }, [
            title(item.title),
            caption(`r/${item.fields.subreddit} · ${formatStamp(item.timestamp)}`),
          ]),
        ),
        card(`comment-context:${item.id}`, [
          caption("Reddit comment · third-party text"),
          ui.text(item.context, { ...t.type.body, w: "full", color: t.text, wrap: true, selectable: true }),
        ]),
        locked(item) ? deliveryCard(item) : card(`reply-compose:${item.id}`, [
          field("reply-body", body, "Your reply", "Write or dictate a reply…", true, ["Mod+Alt+M", "Escape"]),
          item.detail ? note(item.detail) : null,
          row(
            nativeButton({
              key: "dictate",
              text: voice.recording ? "Stop dictation" : "Dictate",
              icon: voice.recording ? "stop" : "mic",
              variant: "outline",
              size: "small",
              disabled: !pick && busy,
              onHover: pick ? hover(() => pickAction(pick, "dictate")) : undefined,
              onPress: () => {
                if (pick) pickAction(pick, "dictate")
                else if (liveControl()) dictate()
              },
            }),
            actionButton("suggestReply", item.suggestion ? "Check suggestion" : "Draft with Ember", () => replySuggestion(item)),
            actionButton("skipReply", "Skip", async () => { skip(item); await save(); selected = undefined }),
          ),
          actionButton("sendReply", "Review reply", () => send(item), { primary: true, disabled: !item.body.trim() }),
        ]),
      ])
    }

    function threads() {
      if (!account) return accountPicker()
      const allReplies = replies()
      const matching = allReplies.filter(item => !query || [
        item.title, item.context, item.body, item.fields.author ?? "", item.fields.subreddit ?? "", item.fields.postFullname ?? "",
      ].some(part => part.toLowerCase().includes(query)))
      const counts = filterCounts(matching)
      const queue = visible(matching, filter)
      const trackedList = tracked().filter(p => !query || [p.title ?? "", p.subreddit, p.postFullname].some(part => part.toLowerCase().includes(query)))
      const activeReply = selected?.fields.action === "reply" ? selected : undefined
      if (!split && activeReply) return replyDetail(activeReply)

      const tabsNode = ui.row({ scrollX: true, minW: 0, grow: inline ? 1 : undefined, w: inline ? undefined : "full" }, [
        guide.countedTabs("filter", "Comment status", commentFilters, counts, filter, disabled, id => {
          if (!disabled && liveControl()) {
            selected = undefined
            filter = id as Filter
            redraw()
          }
        }, width < 550 || (inline && width < 880)),
      ])
      const searchNode = guide.search(searchEditor, "Search comments or authors", !inline)
      const listColumn = ui.col({
        key: `threads-list:${filter}`,
        w: split ? t.panel.listWidth : "full",
        h: split ? "full" : undefined,
        minH: 0,
        scrollY: split,
        gap: t.space.s,
      }, [
        row(
          actionButton("tick", "Check comments", () => tick ? tick.now() : Promise.resolve(), { primary: true }),
          actionButton("track", "Track a post", track),
        ),
        ...trackedList.map(post => {
          const savedPost = items.find(i => i.fields.action !== "reply" && i.fields.postFullname === post.postFullname)
          return card(`tracked:${post.postFullname}`, [
            title(post.title || post.postFullname),
            caption(`r/${post.subreddit} · ${post.postFullname}`),
            note(savedPost?.fields.metrics ?? "No readings yet."),
          ])
        }),
        ...queue.map(item => listRowCard(
          "selectComment",
          item.id,
          item.fields.author || item.fields.subreddit || item.title,
          item.title,
          previewLine(item.context),
          `${formatStamp(item.timestamp)} · ${item.state === "sent" ? "Replied" : stateLabels[item.state]}`,
          activeReply?.id === item.id,
          () => {
            select(item)
            redraw()
          },
        )),
        !queue.length ? card("empty-threads", [
          title(query ? "No matching comments" : filter === "New" ? "No comments waiting for a reply" : filter === "All" ? "No comments yet" : `No ${filter.toLowerCase()} comments`),
          note(query ? "Try another author, subreddit or keyword." : "Track a post and check comments, or choose All to view earlier replies."),
        ]) : null,
      ])

      return ui.col({ key: "threads", w: "full", grow: split ? 1 : undefined, minH: 0, gap: t.space.l }, [
        inline ? ui.row({ w: "full", gap: t.space.m, align: "center" }, [tabsNode, searchNode])
          : ui.col({ w: "full", gap: t.space.xs }, [searchNode, tabsNode]),
        split ? ui.row({ w: "full", grow: 1, minH: 0, gap: t.space.l }, [
          listColumn,
          ui.col({ key: activeReply?.id ?? "thread-empty", grow: 1, minW: 0, h: "full", minH: 0, scrollY: true, pad: t.space.l, ...guide.frame }, [
            activeReply ? replyDetail(activeReply) : ui.col({ gap: t.space.xs }, [
              title(queue.length ? "Select a comment" : "No comment selected"),
              note("Open a comment on the left to read its thread and write or dictate a reply."),
            ]),
          ]),
        ]) : listColumn,
      ])
    }

    function preferences() {
      const settings = lists.settings
      return ui.col({ gap: t.space.m, w: "full" }, [
        card("learning", [
          ui.row({ w: "full", align: "center", justify: "between", gap: t.space.s }, [
            title("Learn from confirmed sends"),
            pick ? nativeButton({
              key: "learning", text: settings.learningEnabled ? "On" : "Off", size: "small",
              onHover: hover(() => pickAction(pick, "learning")),
              onPress: () => pickAction(pick, "learning"),
            }) : ui.switch({
              key: "learning", label: "Learn from confirmed sends", checked: settings.learningEnabled, disabled: disabled || !account,
              onChange: () => {
                if (disabled || !account || !liveControl()) return
                void run(() => {
                  settings.learningEnabled = !settings.learningEnabled
                  return save("lists")
                })
              },
            }),
          ]),
          note(`${samples.length} / ${settings.learningThreshold} confirmed replies`),
          caption("After the threshold, recent confirmed replies help rank suggestions locally. Posts and unsent drafts are excluded."),
          actionButton("learningThreshold", `Learning threshold: ${settings.learningThreshold}`, () => configure("learningThreshold"), { disabled: !account }),
        ]),
        card("checks", [
          title("Checks and dictation"),
          note("Scheduled checks use workspace credits. Set the interval to 0 for manual checks."),
          actionButton("cadence", `Minutes between checks: ${settings.tickCadence || "Manual"}`, () => configure("tickCadence"), { disabled: !account }),
          actionButton("maxItems", `Max comments per check: ${settings.maxItemsPerTick}`, () => configure("maxItemsPerTick"), { disabled: !account }),
          row(
            actionButton("microphone", "Choose microphone", async () => {
              const choice = await voice.choose(dialog, settings.microphone)
              if (choice == null || !active()) return
              settings.microphone = choice
              await save("lists")
            }, { icon: "mic", disabled: !account }),
            caption(settings.microphone ? "Custom input" : "System default"),
          ),
        ]),
      ])
    }

    function communities() {
      const { watching, results } = workflow
      const listRow = (rowKey: string, labelText: string, actionNode: UiNode | null) =>
        ui.row({ key: rowKey, w: "full", minW: 0, align: "center", gap: t.space.s }, [
          ui.text(labelText, { ...t.type.body, color: t.secondary, grow: 1, shrink: true, minW: 0, truncate: true, help: labelText }),
          actionNode,
        ])
      return card("watched-subreddits", [
        title("Watched subreddits"),
        note("Workspace owners and admins can change this list."),
        field("community-search", communitySearch, "Find a subreddit", "Search subreddit name…"),
        row(
          actionButton("refreshWatched", watching ? "Refresh list" : "Load watched", refreshList, { primary: !watching }),
          actionButton("searchSubreddits", "Search subreddits", searchCommunities),
        ),
        ...(results ?? []).map(r => listRow(`res:${r.name}`, `r/${r.name} · ${r.state}`,
          r.state === "invalid" || r.state === "watching" ? null : actionButton(`watch:${r.name}`, "Watch", () => changeList("add", r.name)))),
        results?.length === 0 ? note("No matching subreddits.") : null,
        watching ? caption(`${watching.subreddits.length} / ${watching.limit}${watching.partial ? " · partial list" : ""}`) : null,
        ...(watching?.subreddits ?? []).map(s => listRow(`watch:${s.name}`, `r/${s.name} · ${s.stage}`,
          actionButton(`unwatch:${s.name}`, "Stop watching", () => changeList("remove", s.name)))),
      ])
    }

    function settingsView() {
      const resolved = workspaceTitle(workspaceName) || workspaceTitle(workspace)
      const shortId = shortWorkspaceId(workspace)
      return ui.col({ key: "settings", gap: t.space.m, w: "full" }, [
        accountPicker(),
        preferences(),
        communities(),
        card("workspace", [
          title("S’more workspace"),
          ui.text(resolved || "Connected workspace", { ...t.type.body, w: "full", color: t.text, wrap: true, selectable: true }),
          workspace && workspace !== resolved ? caption(`ID · ${shortId}`) : null,
          row(
            actionButton("workspace", "Switch workspace", switchWorkspace),
            campSharedLogin ? null : actionButton("signOut", "Sign out", signOutAction),
          ),
        ]),
      ])
    }

    const feed = workflow.feed
    const watching = workflow.watching
    const trendCount = feed
      ? feed.signals.length + feed.painPoints.length + feed.requests.length
      : watching
        ? watching.subreddits.length
        : undefined
    const pendingPostsCount = postItems().filter(i => i.state === "pending").length
    const pendingRepliesCount = unread()

    const subtitles: Record<Page, string> = {
      Trends: "Signals, pain points and benchmarks from watched communities",
      Posts: "Drafts, live rules and viral score checks",
      Threads: "Comments on your tracked Reddit posts",
      Settings: "Account, voice learning and watched communities",
    }
    const splitPage = split && (page === "Posts" || page === "Threads") && !!account && !(!split && !!selected)
    const hideHeaderOnDetail = !split && !!selected && (page === "Posts" || page === "Threads")

    const bodyContent = () => ui.col({
      key: "panel",
      grow: 1,
      minH: 0,
      w: "full",
      fill: t.surface,
      gap: t.space.m,
      pad: t.space.l,
    }, [
      guide.navigation("Reddit views", navPages.map(id => ({
        id,
        label: id,
        count: id === "Trends" ? trendCount : id === "Posts" ? pendingPostsCount : id === "Threads" ? pendingRepliesCount : undefined,
      })), page, navDisabled, id => {
        if (!navDisabled && liveControl()) {
          navigate(id as Page)
          redraw()
        }
      }, width),
      hideHeaderOnDetail ? null : page === "Settings"
        ? row(heading("Settings"), busy ? caption("Working…") : null, inspector?.toggle ?? null)
        : ui.row({
          key: `heading:${page}`,
          enter: "none",
          exit: "none",
          layout: false,
          w: "full",
          gap: t.space.s,
          align: "center",
          wrap: true,
        }, [
          ui.col({ grow: 1, minW: 112, gap: t.space.xs }, [
            heading(page),
            !short ? note(subtitles[page]) : null,
          ]),
          ui.row({ gap: t.space.xs, align: "center" }, [
            optionsList.length ? ui.col({ ...guide.frame, radius: t.radius.m, px: t.space.xs, minH: 36, justify: "center" }, [accountSelect(false)]) : null,
            refreshButton(),
            inspector?.toggle ?? null,
          ]),
        ]),
      page === "Trends" && cachedTrends
        ? caption(trendsLoading || busy ? "Showing saved data · Refreshing trends…" : "Showing saved data · Refresh for updates")
        : null,
      page === "Posts" && cachedPosts
        ? caption(busy ? "Showing saved data · Checking for updates" : "Showing saved data · Refresh for updates")
        : null,
      reconnecting ? notice("Reconnecting Rufus’s chat relay…") : null,
      chargeNotice && chargeNotice !== message ? notice(chargeNotice) : null,
      message ? ui.col({ gap: t.space.xs, w: "full" }, [
        notice(message),
        actionButton("reloadPanel", "Reload", reload, { icon: "refresh" }),
      ]) : null,
      busy && page !== "Settings" && !cachedTrends && !cachedPosts ? caption("Working…") : null,
      splitPage
        ? ui.col({ key: `page:${page}`, enter: "none", exit: "none", layout: false, grow: 1, minH: 0, w: "full" }, [
          page === "Posts" ? posts() : threads(),
        ])
        : ui.col({ key: `scroll:${page}:${selected?.id ?? ""}`, scrollY: true, grow: 1, minH: 0, w: "full" }, [
          page === "Trends" ? trends() : page === "Posts" ? posts() : page === "Threads" ? threads() : settingsView(),
        ]),
    ])

    if (!inspector) return bodyContent()
    return ui.col({ w: "full", grow: 1, minH: 0, fill: t.surface }, [
      inspector.bar,
      inspector.overlay(bodyContent),
    ])
  }

  return {
    load,
    render,
    close,
    unread,
    editing,
    dictate,
    target,
    location,
    get page() { return page },
    get hasReview() { return !!review },
    get recording() { return voice.recording },
    busy: () => busy || voice.recording,
    dispose() {
      disposed = true
      for (const listener of listeners) listener.Disconnect()
      tick?.dispose()
      close()
    },
  }
}

export default plugin.defineWindow(ctx => {
  const sessions = ctx.GetService("Sessions")
  const layout = ctx.GetService("Layout")
  const server = ctx.GetService("Server")
  const dialog = ctx.GetService("Dialog")
  const system = ctx.GetService("System")
  const signal = ctx.CreateSignal<[]>()
  const contracts = ctx.GetService("Contracts")
  const roster = contracts.Use<Team>("camp.teammates")
  const rufusBridge = contracts.Use<RelayChannel>("camp.rufus.mcp")
  const camp = contracts.Use<{
    account: (CampAccount & { label?: string; workspace?: { name?: string } }) | null
    workspaceName?: string
    workspace?: { name?: string }
    openAccount(): void
  }>("camp.smore.mcp.reddit")

  const campSharedLogin = ctx.GetService("App").PluginOptions?.().campSharedLogin === true
  let integrated = campSharedLogin || !!roster.Get()
  const editors = createEditors(ctx)
  const cache = RedditCache()

  function campAccount(): CampAccount | null | undefined {
    try {
      const channel = camp.Get()
      if (!channel) {
        if (roster.Get()) integrated = true
        return integrated ? null : undefined
      }
      integrated = true
      const info = channel.account
      if (!info || !info.profile?.trim() || !info.workspaceId?.trim()) return null
      const label = workspaceTitle(info.workspaceName ?? info.name ?? info.label ?? info.workspace?.name ??
        channel.workspaceName ?? channel.workspace?.name)
      if (!label || label === info.workspaceName) return info
      return { ...info, workspaceName: label }
    } catch { return null }
  }

  const team = register(roster)
  let session: ReturnType<typeof redditSession> | undefined
  let loading: Promise<void> | undefined
  let owner: { directory: string; id: string; member: () => boolean } | undefined
  let relay: ReturnType<typeof Relay> | undefined
  let signedRevision = -1
  let api: API
  let accountState: "checking" | "ready" | "needs_setup" = "checking"
  let checkedRevision = -1
  let accountProbe = 0
  let restoring = true
  let generation = 0
  let scope = ""
  let disposed = false
  let busy = false
  let message = ""
  let heldBadge = 0
  let heldRevision = -1
  let holdUntil = 0
  let hadRelay = false
  let reconnectUntil = 0
  let reconnectTimer: TaskHandle | undefined

  const auth = Grant(blueprint, ctx.GetService("Secrets"), ctx.GetService("Http"), loopback(ctx.GetService("Process")),
    url => system.OpenExternal(url), () => route(), campAccount, () => camp.Get()?.openAccount())

  const signIn = SignInWeb(ctx, ui, () => !disposed && auth.phase !== "ready", () => signal.Fire())
  let debugLocation = { directory: "", id: "" }
  const debug = Debug(
    ctx,
    ui,
    { get directory() { return debugLocation.directory }, get id() { return debugLocation.id } },
    () => !disposed && server.IsLocal(),
    () => signal.Fire(),
    signIn.describe,
    editors.comment,
  )

  function clearReconnect() {
    reconnectUntil = 0
    reconnectTimer?.cancel()
    reconnectTimer = undefined
  }

  function startReconnectHold() {
    if (disposed || auth.phase !== "ready" || !server.IsLocal()) return
    if (rufusBridge.Get()?.session()) {
      clearReconnect()
      return
    }
    if (!reconnectUntil || Date.now() >= reconnectUntil) {
      reconnectUntil = Date.now() + rebindGrace
      reconnectTimer?.cancel()
      reconnectTimer = task.delay(rebindGrace / 1000, () => {
        reconnectTimer = undefined
        if (!disposed && reconnectUntil && Date.now() >= reconnectUntil) {
          reconnectUntil = 0
          redraw()
        }
      })
    }
  }

  function isReconnecting() {
    if (auth.phase !== "ready" || !server.IsLocal() || !reconnectUntil) return false
    if (rufusBridge.Get()?.session()) {
      clearReconnect()
      return false
    }
    if (Date.now() >= reconnectUntil) {
      clearReconnect()
      return false
    }
    return true
  }

  function currentSetup(): SetupStatus {
    if (auth.phase === "waiting" || (restoring && auth.phase !== "ready" && auth.camp === undefined)) {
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
    const revision = auth.phase === "ready" && server.IsLocal() ? auth.revision : -1
    if (revision !== heldRevision) {
      heldRevision = revision
      heldBadge = 0
      holdUntil = 0
    }
    const liveCount = session ? session.unread() : undefined
    if (liveCount !== undefined && revision !== -1) {
      heldBadge = liveCount
      holdUntil = 0
    } else if (heldBadge && !holdUntil && revision !== -1) {
      holdUntil = Date.now() + rebindGrace
      task.delay(rebindGrace / 1000, () => {
        if (!disposed && holdUntil && Date.now() >= holdUntil) {
          heldBadge = 0
          holdUntil = 0
          redraw()
        }
      })
    }
    team.badge(liveCount !== undefined && revision !== -1 ? liveCount : holdUntil && Date.now() < holdUntil ? heldBadge : 0)
    team.setup(currentSetup())
    signal.Fire()
  }

  function syncAccounts() {
    if (auth.phase !== "ready" || !server.IsLocal()) {
      accountProbe++
      checkedRevision = -1
      accountState = "checking"
      return
    }
    if (auth.revision === checkedRevision) return
    const rev = auth.revision
    const attempt = ++accountProbe
    checkedRevision = rev
    accountState = "checking"
    const valid = () => !disposed && accountProbe === attempt && auth.phase === "ready" && auth.revision === rev && server.IsLocal() && auth.aligned()
    const checkApi = Contract({
      ...blueprint,
      scopes: auth.camp ? auth.scopes : blueprint.scopes,
      requiredTools: ["smore_list_reddit_connections"],
    }, Transport(auth, valid))
    void connectedAccounts(checkApi, valid, seconds => task.wait(seconds)).then(connected => {
      if (!valid()) return
      if (connected === undefined) checkedRevision = -1
      accountState = connected ? "ready" : "needs_setup"
      redraw()
    })
  }

  function activeLocation() {
    if (!server.IsLocal()) return undefined
    const now = sessions.Routed()
    if (now && now.serverId !== "local") return undefined
    if (owner && owner.member()) {
      if (!now || !now.directory || (now.id === owner.id && now.directory === owner.directory)) {
        return { directory: owner.directory, id: owner.id }
      }
    }
    if (now?.directory) return { directory: now.directory, id: now.id }
    if (!now && auth.phase !== "ready") return { directory: "", id: "" }
    return undefined
  }

  async function bindRelay(directory: string, id: string, member: () => boolean, _discovery: boolean): Promise<Target | undefined> {
    if (!member()) return undefined
    hadRelay = true
    clearReconnect()
    if (session && session.location.directory === directory && session.location.id === id) {
      await loading
      return member() ? session.target : undefined
    }
    owner = { directory, id, member }
    route(false)
    await loading
    if (member() && session && session.location.directory === directory && session.location.id === id) {
      return session.target
    }
    return undefined
  }

  function detachRelay() {
    if (hadRelay) startReconnectHold()
    if (owner) {
      const now = sessions.Routed()
      const sameAsRouted = now?.serverId === "local" && now.id === owner.id && now.directory === owner.directory
      owner = undefined
      if (!sameAsRouted) route(false)
      else redraw()
    } else {
      redraw()
    }
  }

  function route(force = false) {
    if (disposed) return
    cache.syncWorkspace(auth.phase === "ready" ? auth.workspace : "")
    if (auth.phase === "ready") signIn.close()
    syncAccounts()

    const revision = auth.phase === "ready" && server.IsLocal() ? auth.revision : -1
    if (revision !== signedRevision) {
      signedRevision = revision
      owner = undefined
      hadRelay = false
      clearReconnect()
      relay?.dispose()
      relay = undefined
      if (revision !== -1) {
        const validRelay = () => !disposed && auth.phase === "ready" && auth.revision === revision && server.IsLocal() && auth.aligned()
        const relayClient = Contract(blueprint, Transport(auth, validRelay))
        relay = Relay(ctx, auth.workspace, relayClient, validRelay, bindRelay, detachRelay, auth.camp?.profile)
      }
    }

    if (owner && !owner.member()) owner = undefined
    const loc = activeLocation()
    if (loc) debugLocation = loc
    const next = loc && loc.directory ? JSON.stringify([loc.directory, loc.id, auth.phase === "ready" ? auth.workspace : ""]) : ""
    if (!force && next === scope) return redraw()
    scope = next
    const id = ++generation
    debug.clear()
    session?.dispose()
    session = undefined
    loading = undefined
    busy = false
    message = ""

    if (loc && loc.directory) {
      const current = () => {
        if (disposed || generation !== id || !server.IsLocal() || !auth.aligned()) return false
        const latest = activeLocation()
        return !!latest && latest.directory === loc.directory && latest.id === loc.id &&
          JSON.stringify([latest.directory, latest.id, auth.phase === "ready" ? auth.workspace : ""]) === next
      }
      api = Contract(blueprint, Transport(auth, current))
      if (auth.phase === "ready") {
        session = redditSession(
          ctx,
          api,
          auth.workspace,
          next,
          loc,
          editors,
          cache,
          campSharedLogin || auth.camp !== undefined,
          url => system.OpenExternal(url),
          async () => {
            if (auth.camp !== undefined) return auth.openAccount()
            if (!await dialog.ConfirmAsync({ title: "Switch workspace?", body: "Sign out here, then approve another workspace in your browser." })) return
            await auth.signOut()
            if (auth.phase === "signed_out") await auth.start()
          },
          () => auth.signOut(),
          connected => {
            if (!current() || connected === undefined) return
            accountProbe++
            checkedRevision = auth.revision
            accountState = connected ? "ready" : "needs_setup"
          },
          current,
          redraw,
          () => route(true),
        )
        loading = session.load()
      }
    }
    redraw()
  }

  async function runAuth(action: Action) {
    if (busy || !server.IsLocal() || session?.busy()) return
    const id = generation
    busy = true
    message = ""
    redraw()
    try {
      await action()
    } catch (problem) {
      if (id === generation) message = problem instanceof Refusal ? problem.message : "Couldn’t load your account. Reload to try again."
    } finally {
      if (id === generation) { busy = false; redraw() }
    }
  }

  function gate(t: Palette, props: PanelProps | undefined, inspector: Inspector | undefined) {
    const pick = inspector?.pick
    const liveControl = () => !inspector || inspector.live()
    const guide = FieldGuide(
      ui,
      t,
      props,
      url => { if (liveControl()) system.OpenExternal(url) },
      signIn.render,
      pick,
    )
    const id = generation
    const campWs = auth.camp
    const campLabel = campWs
      ? workspaceTitle(campWs.workspaceName ?? campWs.name) || shortWorkspaceId(campWs.workspaceId) || "Current Camp workspace"
      : undefined
    const authAction = (key: string, label: string, work: Action, primary = false, extraDisabled = false) =>
      guide.authButton(key, label, () => {
        if (pick) pickAction(pick, key)
        else if (!busy && !extraDisabled && liveControl()) void runAuth(work)
      }, primary, !pick && (busy || extraDisabled))

    const noticeText = [auth.message, message].filter(Boolean).join(" ")

    const page = auth.removalFailed
      ? guide.signInPage({
        key: "removal",
        title: "Saved sign-in still present",
        lede: noticeText || "Remove the saved credentials before continuing.",
        actions: [authAction("cancel", "Retry removal", auth.signOut, true)],
      })
      : auth.phase === "waiting"
        ? guide.signInPage({
          key: "waiting",
          step: 2,
          title: "Finish sign-in in your browser",
          lede: noticeText || "Approve access to your workspace, then return here",
          actions: [
            authAction("reopen", "Open again", auth.reopen, true, !auth.waiting),
            authAction("paste", "Paste return address", async () => {
              const url = await dialog.PromptAsync({ title: "Paste the complete return address", secret: true })
              if (url && id === generation) await auth.accept(url)
            }, false, !auth.waiting),
            authAction("cancel", "Cancel", () => auth.cancel()),
          ],
        })
        : auth.phase === "workspace"
          ? guide.signInPage({
            key: "workspace",
            step: 3,
            title: "Choose your workspace",
            lede: noticeText || (campWs
              ? "Confirm that your browser approval matches this Camp workspace"
              : "Copy the approved workspace’s ID from S’more Settings → General"),
            workspace: campLabel,
            actions: [
              authAction("choose", campWs ? "Use Camp workspace" : "Enter workspace ID", async () => {
                const value = campWs?.workspaceId ?? await dialog.PromptAsync({
                  title: "Workspace ID",
                  body: "Copy the approved workspace’s ID from S’more Settings → General.",
                })
                if (value && id === generation && api) await auth.choose(value.trim().toLowerCase(), api.tools)
              }, true),
              authAction("cancel", "Sign out", auth.signOut),
            ],
          })
          : guide.signInStart(
            blueprint.name,
            campWs === undefined ? undefined : !!campWs,
            noticeText,
            !pick && busy,
            () => {
              if (pick) pickAction(pick, "signIn")
              else if (!busy && liveControl()) void runAuth(auth.start)
            },
          )

    if (!inspector) return page
    return ui.col({ w: "full", grow: 1, minH: 0, fill: t.surface }, [
      inspector.bar,
      inspector.overlay(() => page),
      inspector.toggle ? ui.row({ pin: { right: t.space.l, top: t.space.m }, raise: true }, [inspector.toggle]) : null,
    ])
  }

  function render(view: View, props?: PanelProps) {
    signal.Version()
    const t = Tokens(view.dark)
    const loc = activeLocation()
    if (!loc) {
      const guide = FieldGuide(ui, t, props)
      return ui.col({ w: "full", grow: 1, minH: 0, fill: t.surface, pad: t.space.l, gap: t.space.s }, [
        guide.heading("Rufus · Reddit"),
        guide.note("Open a local session to use Rufus."),
      ])
    }
    const inspector = props && debug.view(
      view,
      t,
      props,
      session?.page ?? "Trends",
      auth.phase !== "ready" ? "Sign in" : session?.hasReview ? "Review" : undefined,
      session?.recording ?? false,
    )
    if (auth.phase !== "ready") return gate(t, props, inspector)
    if (!session) {
      const guide = FieldGuide(ui, t, props)
      return ui.col({ w: "full", grow: 1, minH: 0, fill: t.surface, pad: t.space.l, gap: t.space.s }, [
        guide.heading("Rufus · Reddit"),
        guide.note("Open a local session to use Rufus."),
      ])
    }
    return session.render(view, t, props, busy, isReconnecting(), auth.workspaceName, undefined, inspector)
  }

  ctx.AddPanel({
    id: "main",
    title: "Rufus · Reddit",
    description: blueprint.role,
    icon: "globe",
    order: 27,
    width: tokens.panel.splitWidth,
    mobile: { title: "Rufus · Reddit", kind: "drawer", icon: "globe", order: 27 },
    render: (view, props) => render(view, props),
    onClose: ({ sessionId }) => {
      if (!sessionId || sessionId === sessions.Routed()?.id) {
        debug.clear()
        signIn.close()
        session?.close()
      }
    },
  })

  ctx.AddSlot({
    id: "sidebar",
    at: "sidebar.section",
    order: 27,
    render(view) {
      roster.Generation()
      if (integrated || roster.Get()) return null
      signal.Version()
      if (!scope) return null
      const t = Tokens(view.dark)
      const guide = FieldGuide(ui, t)
      const count = session?.unread()
      return ui.col({
        role: "button", label: blueprint.name, onPress: () => layout.OpenPanel("main"), gap: t.space.xs,
        pad: t.space.s, radius: t.radius.s, hover: t.highlight, w: "full",
      }, [
        guide.title("Rufus · Reddit"),
        guide.caption(count === undefined ? "Open Reddit" : `${count} new comments`),
      ])
    },
  })

  ctx.AddSlot({
    id: "header",
    at: "session.header",
    render(view, props) {
      signal.Version()
      const current = () => {
        const routed = sessions.Routed()
        return !disposed && server.IsLocal() && routed?.serverId === "local" && routed.id === props.sessionId &&
          (!props.directory || routed.directory === props.directory) &&
          (!routed.agent?.startsWith("camp-team-") || routed.agent.endsWith("-rufus"))
      }
      if (props.active === false || (props.server && props.server !== "local") || !current()) return null
      return ui.button({
        key: "reddit",
        text: props.compact ? undefined : "Rufus · Reddit",
        icon: "globe",
        size: "small",
        variant: "ghost",
        label: `Toggle ${blueprint.name}`,
        help: `${blueprint.slash} · Alt+Shift+R`,
        pressed: layout.PanelState("main", props.sessionId) === "visible",
        onPress: view.Handler(() => { if (current()) layout.TogglePanel("main", { sessionId: props.sessionId }) }),
      })
    },
  })

  ctx.AddCommand({
    id: "open", title: blueprint.name, group: blueprint.name, section: "session", requiresSession: true,
    bind: blueprint.shortcut, slash: { name: blueprint.slash.slice(1) }, run: () => layout.TogglePanel("main"),
  })
  ctx.AddCommand({
    id: "dictate", title: "Dictate a Reddit reply", group: blueprint.name, section: "session",
    requiresSession: true, bind: "mod+alt+m", editable: true, enabled: () => !!session?.editing(), run: () => session?.dictate(),
  })

  rufusBridge.Changed.Connect(() => {
    if (disposed) return
    if (rufusBridge.Get()?.session()) {
      hadRelay = true
      clearReconnect()
      redraw()
    } else if (hadRelay && auth.phase === "ready") {
      startReconnectHold()
      redraw()
    }
  })

  server.Connected.Connect(up => {
    if (disposed) return
    accountProbe++
    checkedRevision = -1
    if (!up && hadRelay && auth.phase === "ready") startReconnectHold()
    if (up) syncAccounts()
    redraw()
  })

  sessions.RoutedChanged.Connect(() => {
    debug.clear()
    session?.close()
    route()
  })
  camp.Changed.Connect(() => { if (!disposed) auth.rebind() })
  roster.Changed.Connect(() => { if (!disposed) { auth.rebind(); redraw() } })
  ctx.Disposing.Connect(() => {
    disposed = true
    clearReconnect()
    debug.clear()
    signIn.close()
    relay?.dispose()
    session?.dispose()
    cache.clear()
    team.dispose()
    auth.dispose()
    for (const editor of Object.values(editors)) {
      editor.Blur()
      editor.SetText("")
    }
  })

  route(true)
  void auth.restore().finally(() => { restoring = false; redraw() })
})

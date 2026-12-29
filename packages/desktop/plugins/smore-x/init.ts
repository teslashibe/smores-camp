import plugin from "@opencode/plugin"
import { createAPI, SubmitRejected } from "./api"
import { collect, due, listsPath, makeList, mergePosts, parseLists, type XList } from "./lists"
import { renderPanel, renderSidebar, sendDialog } from "./panel"
import { applyReceipt, archiveHandoff, contextFor, contextPath, displayStatus, issue, locked, matchesSender,
  mergeUpdates, parseQueue, postLink, queuePath, setState, status, submission, text, update, visibleItems, workspaceFiles } from "./queue"
import { preferences, type Settings } from "./settings"
import type { ConnectedSender, Context, Field, FilterTab, OutreachItem, OutreachQueue, OutreachViewState, Screen } from "./types"
import { createVoice, type MicSettings } from "./voice"

export interface State extends OutreachViewState {
  queue: OutreachQueue | null
  context: Record<string, Context>
  screen: Screen
  field: Field
  expanded: boolean
  loading: boolean
  dirty: boolean
  busy: boolean
  error: string
  receipt?: { kind: "working" | "success" | "warning"; text: string; cancelReview?: () => void }
  local: boolean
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
  form: Pick<Settings, "learning" | "cadence">
  formError: string
}

export type OutreachEnv = ReturnType<typeof setup>

export function setup(ctx: WindowContext, api = createAPI(ctx)) {
  const layout = ctx.GetService("Layout")
  const sessions = ctx.GetService("Sessions")
  const server = ctx.GetService("Server")
  const workspace = ctx.GetService("Workspace")
  const dialog = ctx.GetService("Dialog")
  const confirmation = sendDialog(ctx)
  const system = ctx.GetService("System")
  const menu = ctx.GetService("Menu")
  const store = ctx.GetService("Store")
  const files = workspaceFiles(workspace, store, system)
  const prefs = preferences(store)
  const mic = store.Value<MicSettings>("microphone", { deviceId: "", live: false })
  const views = store.SessionValue<OutreachViewState>("view-state", { selectedId: "", filter: "all" })
  const changed = ctx.CreateSignal<[]>()
  const redraw = () => changed.Fire()
  const editors = {
    reply: ctx.CreateEditor(), dm: ctx.CreateEditor(), notes: ctx.CreateEditor(),
    name: ctx.CreateEditor(), queries: ctx.CreateEditor(), threshold: ctx.CreateEditor(), maxPostsPerTick: ctx.CreateEditor(),
  }
  const settings = prefs.read()
  const state: State = {
    queue: null, context: {}, selectedId: "", filter: "all", screen: "list", field: "reply",
    expanded: false, loading: false, dirty: false, busy: false, error: "", local: false,
    signedIn: false, signingIn: false, senders: [], oldest: false, settings,
    lists: [], listId: "", sheet: false, cadence: settings.cadence, autoEnabled: false, form: { ...settings }, formError: "",
  }
  const voice = createVoice(server,
    () => currentRoute() && state.screen === "draft" && layout.PanelState("main") === "visible", redraw, flush,
    ctx.GetService("Audio"), mic)
  const recording = () => voice.state.phase !== "idle"
  const unsaved = new Map<string, { queue: OutreachQueue; context: State["context"]; raw: string }>()
  let sid = "", serverId = "", directory = "", binding = ""
  let epoch = 0, reading = 0, revision = 0, accountRead = 0, accountVersion = 0
  let lastRaw = "", listsRaw = ""
  let disposed = false, syncing = false
  let saveTask: Promise<boolean> | undefined
  let saveTimer: TaskHandle | undefined
  let autoTimer: TaskHandle | undefined
  let receiptTimer: TaskHandle | undefined
  let previousScreen: Screen = "list"
  const watchers: WatchHandle[] = []
  const attempts = new Map<string, number>()
  const current = () => state.queue?.items.find(i => i.id === state.selectedId)
  const selectedList = () => state.lists.find(l => l.id === state.listId)
  function currentRoute() {
    const session = sessions.Routed()
    return !disposed && !!sid && session?.id === sid && session.serverId === serverId && session.directory === directory && server.IsLocal()
  }
  const valid = (route: number) => route === epoch && currentRoute()
  const frozen = () => !currentRoute() || state.busy || state.signingIn || state.loading || recording()
  const canSend = () => !!(binding && state.signedIn && state.sender && state.queue && matchesSender(state.queue, state.sender) &&
    (current()?.mode !== "dm" || !current()?.replySender || current()?.replySender === state.sender.userId))
  const onlineQueue = () => !!binding && state.queue?.delivery !== "manual" && !state.error
  function setAccount(account: string) {
    if (binding === account) return
    binding = account
    accountVersion++
    attempts.clear()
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

  function bind(item?: OutreachItem, field?: Field) {
    syncing = true
    try {
      voice.state.message = ""
      state.selectedId = item?.id || ""
      state.field = field || item?.mode || "reply"
      state.expanded = false
      for (const key of ["reply", "dm", "notes"] as const) editors[key].SetText(item ? text(item, key) : "")
      if (sid && item) views.Set(sid, { selectedId: state.selectedId, filter: state.filter })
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
    if (syncing || !item || !currentRoute() || state.busy || recording()) return
    let modified = false
    for (const key of ["reply", "dm", "notes"] as const) {
      if (update(item, key, editors[key].Text())) modified = true
    }
    if (modified) dirty()
  }
  for (const e of [editors.reply, editors.dm, editors.notes]) e.Changed.Connect(flush)

  async function writeChanges(route: number) {
    try {
      while (state.dirty && state.queue && valid(route)) {
        const raw = await files.write(queuePath, lastRaw, state.queue, () => valid(route), state.selectedId)
        if (!valid(route)) return false
        lastRaw = raw
        state.dirty = JSON.stringify(state.queue, null, 2) + "\n" !== raw
        state.error = ""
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
    if (frozen()) return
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
        schedule()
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
    try {
      const account = await api.session()
      if (!active()) return
      const prior = binding === account ? state.sender?.connectionId : undefined
      const senders = account ? await api.connections(account) : []
      if (!active()) return
      setAccount(account)
      state.signedIn = !!account
      state.senders = senders
      chooseAccount(prior)
    } catch {
      if (!active()) return
      setAccount("")
      state.signedIn = false
      state.senders = []
      state.sender = undefined
      notice("warning", "Couldn’t verify your S’more account. Reload or sign in again.")
    }
    schedule()
    redraw()
  }

  async function signIn() {
    if (frozen()) return
    const route = epoch
    accountRead++
    state.signingIn = true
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
    return run(async route => {
      accountRead++
      prefs.stopAll()
      setAccount("")
      state.sender = undefined
      state.signedIn = false
      state.senders = []
      await api.signOut()
      if (valid(route)) notice("success", "Signed out of S’more X. Hourly ticks stopped.")
    }, "Couldn’t clear Keychain. Check your S’more connections.")
  }

  async function load(force = false) {
    if (!currentRoute() || state.busy || recording() || state.loading || (state.dirty && !force)) return
    const route = epoch
    const attempt = ++reading
    const before = revision
    const active = () => valid(route) && attempt === reading && !state.busy && !recording() && revision === before
    state.loading = !state.queue || force
    if (state.loading) redraw()
    try {
      const [raw, lists] = await Promise.all([files.read(queuePath), files.read(listsPath)])
      if (!active()) return
      const next = parseLists(lists)
      state.lists = next
      listsRaw = lists
      if (!selectedList()) state.listId = next[0]?.id || ""
      if (!force && raw === lastRaw && !state.error) return
      if (!raw && state.queue) throw new Error()
      const queue = raw ? parseQueue(raw) : null
      const context: Record<string, Context> = {}
      if (queue) {
        try {
          const file = await workspace.ReadFileAsync(contextPath)
          const cached = JSON.parse(file.text || "{}")
          for (const item of queue.items) {
            if (cached?.[item.postUrl]) context[item.postUrl] = contextFor(item, cached)
          }
        } catch {}
      }
      if (!active()) return
      const previous = current()
      const first = !state.queue
      state.queue = queue
      lastRaw = raw
      state.context = context
      state.error = ""
      state.dirty = false
      if (!queue) return
      const saved = previous ? state : views.Get(sid)
      state.filter = ["pending", "sent", "skipped"].includes(saved?.filter) ? saved.filter : "all"
      if (!visibleItems(queue.items, state.filter).length) state.filter = "all"
      const visible = visibleItems(queue.items, state.filter, state.oldest)
      const selected = visible.find(i => i.id === saved?.selectedId) || visible.find(i => displayStatus(i) === "pending") || visible[0]
      if (first && queue.delivery !== "direct" && selected && state.screen !== "settings") state.screen = "draft"
      if (first && queue.sender) chooseAccount(queue.sender.connectionId)
      if (force || !previous || JSON.stringify(previous) !== JSON.stringify(selected))
        bind(selected, selected?.id === state.selectedId ? state.field : undefined)
    } catch {
      if (active()) state.error = "Couldn’t read this folder. Check outreach-queue.json and outreach-lists.json."
    } finally {
      if (valid(route) && attempt === reading) {
        state.loading = false
        schedule()
        redraw()
      }
    }
  }

  async function reload() {
    if (frozen()) return
    flush()
    const route = epoch
    if (state.dirty && !(await save())) {
      if (!valid(route)) return
      const discard = await dialog.ConfirmAsync({ title: "Discard unsaved edits?", body: state.error,
        confirmLabel: "Reload from disk", cancelLabel: "Keep editing" })
      if (!discard || !valid(route)) return
    }
    if (valid(route)) {
      await Promise.all([load(true), accounts(route)])
    }
  }

  function cleanup() {
    confirmation.cancel()
    if (recording()) voice.cancel()
    cancelSignIn()
    for (const watcher of watchers.splice(0)) watcher.Close()
    saveTimer?.cancel()
    autoTimer?.cancel()
    receiptTimer?.cancel()
    saveTimer = autoTimer = receiptTimer = undefined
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
    if (!sameFolder && state.dirty && state.queue)
      unsaved.set(directory, { queue: state.queue, context: state.context, raw: lastRaw })
    sid = session?.id || ""
    serverId = session?.serverId || ""
    directory = session?.directory || ""
    state.local = local
    state.busy = state.loading = false
    state.receipt = undefined
    if (!sameFolder) {
      const held = local ? unsaved.get(directory) : undefined
      if (local) unsaved.delete(directory)
      state.queue = held?.queue || null
      state.context = held?.context || {}
      lastRaw = held?.raw || ""
      state.dirty = !!held
      state.error = ""
      state.filter = "all"
      state.screen = "list"
      state.sheet = state.autoEnabled = state.oldest = false
      state.lists = []
      state.listId = listsRaw = ""
      setAccount("")
      state.sender = undefined
      state.signedIn = false
      state.senders = []
      editors.name.SetText("")
      editors.queries.SetText("")
      const saved = views.Get(sid)
      bind(held?.queue.items.find(i => i.id === saved?.selectedId) || held?.queue.items[0])
    } else redraw()
    if (!sid || !local) return
    for (const path of [queuePath, listsPath]) {
      try {
        const watcher = workspace.WatchPath(path)
        watchers.push(watcher)
        watcher.Changed.Connect(() => { if (!state.dirty && !state.busy && !recording()) void load() })
      } catch {}
    }
    void accounts(epoch)
    if (state.dirty) void save().then(ok => { if (ok) void load() })
    else void load()
  }

  function select(id: string, field?: Field) {
    if (frozen()) return
    flush()
    const item = state.queue?.items.find(i => i.id === id)
    if (!item) return
    if (!visibleItems([item], state.filter).length) state.filter = "all"
    state.screen = "draft"
    bind(item, field)
  }

  function decide(action: "approve" | "skip" | "restore") {
    if (frozen() || state.screen !== "draft" || !state.queue) return
    flush()
    const item = current()
    if (!item || item.mode !== state.field || locked(status(item))) return
    if (action === "approve") return review(item)
    archiveHandoff(item)
    setState(item, action === "skip" ? "skipped" : "pending")
    const items = visibleItems(state.queue.items, "all", state.oldest)
    const index = items.indexOf(item)
    const next = action === "skip" && [...items.slice(index + 1), ...items.slice(0, index)].find(i => displayStatus(i) === "pending")
    state.filter = "all"
    bind(next || item)
    dirty(true)
  }

  async function consent() {
    const item = current()
    const route = epoch
    if (frozen() || item?.status !== "sent" || state.field !== "dm" || item.optedInAt || locked(status(item, "dm"))) return
    const ok = await dialog.ConfirmAsync({ title: `Did ${item.handle} ask for a DM?`,
      body: "Only continue if they explicitly agreed to a private follow-up. You’ll review the DM separately.",
      confirmLabel: "They opted in", cancelLabel: "Cancel" })
    if (!ok || !valid(route) || item !== current() || frozen() || state.field !== "dm" || item.optedInAt) return
    item.optedInAt = new Date().toISOString()
    archiveHandoff(item)
    item.mode = "dm"
    item.dmStatus = "pending"
    state.filter = "all"
    bind(item)
    dirty(true)
  }

  function copyDraft() {
    if (frozen() || state.error || state.screen !== "draft" || canSend()) return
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
        state.field === item.mode && editors[item.mode].Text() === text(item, item.mode) && prefs.read().learning === learning
      if (!same() || !await confirmation.ask(modal) || !valid(route)) return
      const unchanged = async () => {
        const disk = await files.read(queuePath)
        if (!valid(route)) return false
        if (!same() || JSON.stringify(item) !== exact || (disk !== lastRaw && !mergeUpdates(queue, item.id, lastRaw, disk))) {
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
        state.receipt = { kind: "working", text: "Approve this reply and learning in your browser.",
          cancelReview() { cancelled = true; notice("warning", "Review cancelled. Nothing was sent.") } }
        redraw()
        try {
          const approval_id = await api.reviewReply(user, body, () => !cancelled && same())
          if (!approval_id || !valid(route) || !await unchanged() || cancelled) return
          payload = { ...body, voice_confirmation: { ...body.voice_confirmation, approval_id } }
        } catch {
          if (valid(route)) notice("warning", "Browser approval didn’t finish. Nothing was sent. Review again when ready.")
          return
        }
        clearProgress()
      }
      archiveHandoff(item)
      item.send = send
      setState(item, "checking")
      dirty()
      if (!await save() || !valid(route)) return
      const reserved = lastRaw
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
    if (!item || !sender || !canSend() || state.error || state.field !== "reply" || state.screen !== "draft" ||
        item.replyText || item.status !== "pending" || !state.settings.learning || sender.sentRepliesCount < state.settings.threshold) return
    const context = contextFor(item, state.context)
    if (!context.text.trim()) return notice("warning", "This draft needs the original post text.")
    const threshold = state.settings.threshold
    await run(async route => {
      const safe = () => valid(route) && item === current() && !editors.reply.Text() && !item.replyText &&
        prefs.read().learning && prefs.read().threshold === threshold && state.sender === sender
      const fact = await dialog.PromptAsync({ title: "Draft with prose-1",
        body: "What point should the reply make? S’more uses the post, your point and confirmed replies. Drafting uses credits.",
        placeholder: "One detail to include, up to 300 characters", confirmLabel: "Create draft", cancelLabel: "Cancel" })
      if (!fact?.trim() || !safe()) return
      if (Array.from(fact).length > 300 || /[\r\n]/.test(fact)) return notice("warning", "Use one line of up to 300 characters.")
      const thread = [...context.thread.filter(p => p.kind === "root" || p.kind === "parent").slice(-5), context]
        .map(p => ({ from: p.handle.slice(1), body: Array.from(p.text).slice(0, 1000).join("") }))
      notice("working", "Drafting a reply with prose-1…")
      const id = await api.draft(binding, { idempotency_key: `smore-x-${system.RandomId()}`, platform: "x", type: "reply",
        model: "prose-1", count: 1, thread, goal: "Respond directly to the last post, without links.", facts: [fact.trim()],
        sender_user_id: sender.userId, learning_threshold: threshold }, async () => safe() && await files.read(queuePath) === lastRaw && safe())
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

  function schedule() {
    autoTimer?.cancel()
    receiptTimer?.cancel()
    autoTimer = receiptTimer = undefined
    const list = selectedList()
    state.autoEnabled = onlineQueue() && !!list && prefs.enabled(directory, binding, list)
    if (!currentRoute() || !onlineQueue()) return
    const scheduled = state.lists.filter(l => prefs.enabled(directory, binding, l))
    if (scheduled.length) {
      autoTimer = task.delay(60, () => {
        autoTimer = undefined
        const ready = scheduled.find(l => due(l, Date.now()) && prefs.enabled(directory, binding, l))
        if (!ready || frozen() || state.dirty || state.screen === "settings") return schedule()
        return tick(ready, true)
      })
    }
    const pending = state.queue?.items.find(i => i.send && status(i) === "checking" && (attempts.get(i.send.key) ?? 8) < 8)
    if (!pending?.send) return
    const count = attempts.get(pending.send.key) || 0
    receiptTimer = task.delay(Math.min(60, 2 ** count), () => {
      receiptTimer = undefined
      if (frozen() || state.dirty || !state.queue?.items.includes(pending)) return schedule()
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
    return true
  }

  function allowHourly(list: XList) {
    return dialog.ConfirmAsync({ title: `Tick ${list.name} hourly?`,
      body: `While this folder is active, each search uses S’more credits, even if it finds no new posts.\n\n${list.queries.join("\n")}`,
      confirmLabel: "Enable hourly", cancelLabel: "Cancel" })
  }

  function createList() {
    if (!onlineQueue()) return
    const active = activeAccount()
    return run(async route => {
      let list: XList
      try { list = makeList(system.RandomId(), editors.name.Text(), editors.queries.Text(), state.cadence) }
      catch (e) { return notice("warning", e instanceof Error ? e.message : "Check the list name and queries.") }
      if (list.cadence === "hourly" && (!await allowHourly(list) || !valid(route))) return
      if (!active() || !await saveLists(route, [...state.lists, list], active)) return
      prefs.authorize(directory, binding, list, list.cadence === "hourly")
      state.listId = list.id
      state.sheet = false
      editors.name.SetText("")
      editors.queries.SetText("")
      notice("success", "List saved. Choose Tick now to find posts.")
    }, "Couldn’t save the list. Reload and check the folder.")
  }

  function toggleAuto() {
    const list = selectedList()
    if (!onlineQueue() || !list) return
    const active = activeAccount()
    const enable = !state.autoEnabled
    return run(async route => {
      if (enable && (!await allowHourly(list) || !valid(route))) return
      if (!active()) return
      const updated: XList = { ...list, cadence: enable ? "hourly" : "off" }
      if (!enable) prefs.authorize(directory, binding, list, false)
      if (!await saveLists(route, state.lists.map(l => l === list ? updated : l), active)) return
      prefs.authorize(directory, binding, updated, enable)
      notice("success", enable ? "Hourly ticks enabled." : "Hourly ticks stopped.")
    }, "Couldn’t save the cadence. Reload this folder.")
  }

  function tick(list = selectedList(), automatic = false) {
    if (!onlineQueue() || !list) return
    const user = binding
    const active = activeAccount()
    return run(async route => {
      const before = listsRaw
      const [definitions, existing] = await Promise.all([files.read(listsPath), files.read(queuePath)])
      if (!valid(route) || definitions !== before || existing !== lastRaw || !active() || !state.lists.includes(list))
        throw new Error()
      if (automatic && (!prefs.enabled(directory, user, list) || !due(list, Date.now()))) return
      const tick = prefs.beginTick(directory, user, list, system.RandomId())
      const safe = () => valid(route) && active() && tick.current()
      async function maySearch() {
        if (!safe()) return false
        const [raw, lists] = await Promise.all([files.read(queuePath), files.read(listsPath)])
        return safe() && lists === before && (raw ? parseQueue(raw).delivery !== "manual" : !lastRaw)
      }
      let completed: XList | undefined
      try {
        notice("working", `Looking for posts in ${list.name}…`)
        const posts = await collect(list, state.settings.maxPostsPerTick, async (query, limit, cursor) => {
          if (!safe()) throw new Error()
          return api.search(user, query, limit, cursor, maySearch)
        })
        if (!safe()) return
        const [raw, lists] = await Promise.all([files.read(queuePath), files.read(listsPath)])
        if (!safe() || lists !== before || (!raw && lastRaw)) throw new Error()
        const queue: OutreachQueue = raw ? parseQueue(raw) : { schemaVersion: 1, channel: "x", delivery: "direct",
          campaign: list.name, updatedAt: "", model: "prose-1", items: [] }
        if (queue.delivery === "manual") throw new Error()
        const added = mergePosts(queue, posts)
        queue.updatedAt = new Date().toISOString()
        const saved = await files.write(queuePath, raw, queue, safe)
        if (!safe()) return
        const selected = state.selectedId
        lastRaw = saved
        state.queue = queue
        if (!automatic) { state.filter = "all"; state.screen = "list" }
        bind(queue.items.find(i => i.id === selected) || visibleItems(queue.items, "all", state.oldest)[0], automatic ? state.field : undefined)
        const updated = { ...list, lastTickedAt: queue.updatedAt }
        if (!await saveLists(route, state.lists.map(l => l === list ? updated : l), safe)) return
        completed = updated
        notice("success", `${list.name} · ${added} new ${added === 1 ? "post" : "posts"}.`)
      } finally {
        tick.finish(safe() ? completed : undefined)
      }
    }, "Tick stopped. Check S’more usage before trying again. Hourly ticks for this list are paused.")
  }

  function screen(next: Screen) {
    if (frozen()) return
    flush()
    if (next === "settings") {
      if (state.screen !== "settings") previousScreen = state.screen
      state.form = { learning: state.settings.learning, cadence: state.settings.cadence }
      state.formError = ""
      editors.threshold.SetText(String(state.settings.threshold))
      editors.maxPostsPerTick.SetText(String(state.settings.maxPostsPerTick))
    }
    state.screen = next
    redraw()
  }

  function saveSettings() {
    if (frozen() || state.screen !== "settings") return
    const number = (editor: Editor) => /^\d+$/.test(editor.Text().trim()) ? Number(editor.Text()) : NaN
    try {
      prefs.save({ ...state.form, threshold: number(editors.threshold), maxPostsPerTick: number(editors.maxPostsPerTick) })
      state.settings = prefs.read()
      screen(previousScreen)
      notice("success", "Settings saved.")
    } catch (e) {
      state.formError = e instanceof Error ? e.message : "Check the settings."
      redraw()
    }
  }

  function dictate() {
    if (voice.state.phase === "recording") return voice.stop()
    if (voice.state.phase === "starting") return voice.cancel()
    const item = current()
    const field = state.field
    if (frozen() || !item || state.screen !== "draft" || (field !== "notes" && locked(status(item, field)))) return
    flush()
    return voice.start(editors[field], directory)
  }
  for (const editor of [editors.reply, editors.dm, editors.notes]) {
    editor.KeyPressed.Connect(key => {
      if (key === "Escape") voice.cancel()
      else if (editor === editors[state.field]) void dictate()
    })
  }
  prefs.changed.Connect(() => { state.settings = prefs.read(); redraw() })
  const toggle = (cadence: XList["cadence"]) => cadence === "off" ? "hourly" : "off"
  const env = {
    state, editors, voice, dictate, select, reload, decide, consent, copyDraft, screen, signIn, signOut, cancelSignIn,
    canSend, draft, checkDelivery: () => checkDelivery(), tick: () => tick(), saveSettings, createList, toggleAuto,
    toggleSheet: () => {
      if (frozen()) return
      state.sheet = !state.sheet
      if (state.sheet) state.cadence = state.settings.cadence
      redraw()
    },
    toggleCadence: () => { if (!frozen()) { state.cadence = toggle(state.cadence); redraw() } },
    toggleSetting: (key: "learning" | "cadence") => {
      if (frozen()) return
      if (key === "learning") state.form.learning = !state.form.learning
      else state.form.cadence = toggle(state.form.cadence)
      redraw()
    },
    closeSettings: () => screen(previousScreen),
    toggleSort: () => { if (!frozen()) { state.oldest = !state.oldest; redraw() } },
    chooseSender: (id: string) => { if (!frozen()) { chooseAccount(id); redraw() } },
    chooseList: (id: string) => {
      if (frozen() || !state.lists.some(l => l.id === id)) return
      state.listId = id
      schedule()
      redraw()
    },
    dismissReceipt: () => { state.receipt = undefined; redraw() },
    chooseMic: () => { if (!frozen()) void voice.chooseMic(menu) },
    version: () => [changed.Version(), ...Object.values(editors).map(e => e.Version())].join(":"),
    open: () => layout.OpenPanel("main"),
    link: (url: string) => { if (postLink(url) || /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(url)) system.OpenExternal(url) },
    field: (field: Field) => {
      if (frozen()) return
      flush()
      voice.state.message = ""
      state.field = field
      redraw()
    },
    filter: (filter: FilterTab) => {
      if (frozen()) return
      state.filter = filter
      views.Set(sid, { selectedId: state.selectedId, filter })
      redraw()
    },
    expand: () => { state.expanded = !state.expanded; redraw() },
    reset: () => {
      const item = current()
      const key = state.field
      if (!item || frozen() || key === "notes" || locked(status(item, key))) return
      const editor = editors[key]
      editor.SelectAll()
      editor.Insert(key === "dm" ? item.originalDm : item.originalReply)
      flush()
    },
  }

  ctx.AddPanel({
    id: "main", title: "S’more X", description: "Find X posts, write replies and review follow-up DMs",
    icon: "speech-bubble", order: 26, width: 500,
    mobile: { title: "S’more X", kind: "drawer", icon: "speech-bubble", order: 26 },
    render: (view, props) => renderPanel(view, env, props),
    onClose: () => { confirmation.cancel(); state.receipt?.cancelReview?.(); if (recording()) voice.cancel(); flush(); void save() },
    onFocus: () => {
      confirmation.check()
      if (!state.busy && !state.signingIn) { void load(); if (currentRoute()) void accounts(epoch) }
    },
  })
  ctx.AddSlot({ id: "sidebar", at: "sidebar.section", order: 24, render: view => renderSidebar(view, env) })
  ctx.AddCommand({
    id: "open", title: "Toggle S’more X", group: "S’more X", section: "session",
    bind: "alt+shift+o", slash: { name: "smore-x" }, requiresSession: true,
    keywords: "lists outbox outreach x twitter dm reply smore camp prose",
    run: () => layout.TogglePanel("main"),
  })
  ctx.AddCommand({
    id: "dictate", title: "Start or stop dictation", group: "S’more X", section: "session",
    bind: "mod+alt+m", requiresSession: true, editable: true,
    enabled: () => layout.PanelState("main") === "visible" && state.screen === "draft" && !!current(),
    run: () => { void dictate() },
  })
  ctx.Disposing.Connect(() => { disposed = true; cleanup() })
  api.accountChanged.Connect(() => {
    if (!currentRoute()) return
    confirmation.cancel()
    cancelSignIn()
    state.sender = undefined
    state.signedIn = false
    state.senders = []
    setAccount("")
    schedule()
    redraw()
    void accounts(epoch)
  })
  sessions.RoutedChanged.Connect(route)
  route()
  return env
}

export default plugin.defineWindow(ctx => { setup(ctx) })

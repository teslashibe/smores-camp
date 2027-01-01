import { listsPath, parseLists } from "./lists"
import { contextFor, contextPath, parseQueue, queuePath, text } from "./queue"
import {
  campWorkspaceId, createRelaySync, editorText, parseCampBinding, validTabs, workspaceDisplayName,
  type CampStateInfo, type Runtime, type SetupStatus,
} from "./teammate"
import type { ConnectedSender, Context, Field, OutreachItem, OutreachViewState } from "./types"

export interface SessionHooks {
  bind(item?: OutreachItem, field?: Field, persist?: boolean): void
  flush(): void
  save(): Promise<boolean>
}

export function createSession(rt: Runtime, hooks: SessionHooks) {
  function resolveCampState(): CampStateInfo | null | undefined {
    if (rt.roster.Get() || rt.campChannel.Get()) rt.integrated = true
    const viaApi = (rt.api as Partial<typeof rt.api>).campInfo?.()
    if (viaApi !== undefined) {
      rt.state.usesCamp = true
      rt.state.campWorkspace = viaApi ? viaApi.workspaceName : null
      rt.state.workspaceId = viaApi?.workspaceId || ""
      rt.state.workspaceName = viaApi ? viaApi.workspaceName : "Local review"
      return viaApi
    }
    const channel = rt.campChannel.Get()
    const parsed = parseCampBinding(rt.binding)
    if (rt.integrated || channel || parsed) {
      rt.state.usesCamp = true
      const acct = channel?.account
      const wsId = acct?.workspaceId?.trim() || parsed?.workspaceId || ""
      const prof = acct?.profile?.trim() || parsed?.profile || ""
      if (wsId && prof && rt.state.signedIn) {
        const name = workspaceDisplayName(acct?.workspaceName ?? channel?.workspaceName)
        rt.state.campWorkspace = name
        rt.state.workspaceId = wsId
        rt.state.workspaceName = name
        return { profile: prof, workspaceId: wsId, workspaceName: name, binding: rt.binding }
      }
      rt.state.campWorkspace = null
      rt.state.workspaceId = wsId
      rt.state.workspaceName = "Local review"
      return null
    }
    rt.state.usesCamp = false
    rt.state.campWorkspace = undefined
    rt.state.workspaceId = ""
    rt.state.workspaceName = rt.state.signedIn ? "Approved workspace" : "Local review"
    return undefined
  }

  function openCampAccount() {
    const fn = (rt.api as Partial<typeof rt.api>).openAccount
    if (typeof fn === "function") fn()
    else rt.campChannel.Get()?.openAccount?.()
  }

  function currentIdentity() {
    const info = resolveCampState()
    if (info) return JSON.stringify([info.profile, info.workspaceId])
    return rt.state.signedIn && rt.binding ? rt.binding : ""
  }

  function currentSetup(): SetupStatus {
    const workspaceId = campWorkspaceId(rt.binding) || rt.state.workspaceId || undefined
    if (!rt.server.IsLocal()) {
      return { state: "needs_setup", code: "signed_out", summary: "Sign in to S’more and choose a workspace in Settings → S’more account." }
    }
    if (rt.state.signingIn || !rt.accountsChecked) {
      return { state: "checking", code: "checking", summary: "Checking connected X account.", ...(workspaceId ? { workspaceId } : {}) }
    }
    if (!rt.state.signedIn) {
      return { state: "needs_setup", code: "signed_out", summary: "Sign in to S’more and choose a workspace in Settings → S’more account." }
    }
    if (rt.state.senders.some(s => (s as ConnectedSender & { connected?: boolean }).connected !== false)) {
      return { state: "ready", code: "connected", summary: "X account connected.", ...(workspaceId ? { workspaceId } : {}) }
    }
    return { state: "needs_setup", code: "no_sender", summary: "Connect an X account in Tweety · X (/smore-x).", ...(workspaceId ? { workspaceId } : {}) }
  }

  function cacheIdentity() {
    const info = resolveCampState()
    if (info) return { workspaceId: info.workspaceId, account: `camp:${info.profile}` }
    const parsed = parseCampBinding(rt.binding)
    if (parsed) return { workspaceId: parsed.workspaceId, account: `camp:${parsed.profile}` }
    if (rt.binding) return { workspaceId: rt.state.workspaceId || "standalone", account: rt.binding }
    if (rt.state.localReview) return { workspaceId: "local", account: "local" }
    return undefined
  }

  function updateCache() {
    const id = rt.directory ? cacheIdentity() : undefined
    if (!id) return
    rt.cache.write(id.workspaceId, id.account, rt.directory, {
      lists: rt.state.lists,
      queue: rt.state.queue,
      context: rt.state.context,
      senders: rt.state.senders,
    })
  }

  function chooseAccount(preferred?: string) {
    const match = preferred || rt.state.queue?.sender?.connectionId
    rt.state.sender = rt.state.senders.find(s => s.connectionId === match) ||
      (!match && rt.state.senders.length === 1 ? rt.state.senders[0] : undefined)
  }

  function hydrateCache(saved?: OutreachViewState) {
    if (rt.state.dirty || rt.lastRaw !== null) return false
    const id = rt.directory ? cacheIdentity() : undefined
    if (!id) return false
    const snapshot = rt.cache.read(id.workspaceId, id.account, rt.directory)
    if (!snapshot) return false
    let hydrated = false
    if (!rt.state.lists.length && snapshot.lists.length) {
      rt.state.lists = snapshot.lists
      hydrated = true
    }
    if (!rt.state.queue && snapshot.queue) {
      rt.state.queue = snapshot.queue
      rt.state.context = snapshot.context
      hydrated = true
      hooks.bind(rt.selectFromQueue(snapshot.queue, saved ?? (rt.sid ? rt.views.Get(rt.sid) : undefined)), undefined, false)
    }
    if (!rt.state.senders.length && snapshot.senders.length && rt.state.signedIn) {
      rt.state.senders = snapshot.senders
      chooseAccount()
    }
    rt.syncVisibleList()
    const hasSaved = rt.state.lists.length > 0 || (rt.state.queue?.items.length ?? 0) > 0
    if (hydrated && hasSaved) rt.state.cached = true
    return hydrated && hasSaved
  }

  function recordWorkspaceLists() {
    if (!rt.state.workspaceId) return
    const hourlyIds = rt.state.lists.filter(l => l.cadence === "hourly").map(l => l.id)
    rt.workspaceRoutineState.set(rt.state.workspaceId, { paused: false, listIds: hourlyIds })
  }

  function setAccount(account: string) {
    if (rt.binding === account) {
      syncRelay()
      return
    }
    const previous = rt.binding
    rt.binding = account
    rt.accountVersion++
    rt.attempts.clear()
    if (previous) rt.prefs.stopAccount(previous)
    if (account) {
      rt.state.localReview = false
      rt.signInWeb.close()
    }
    syncRelay()
  }

  function activeAccount() {
    const version = rt.accountVersion
    return () => version === rt.accountVersion && rt.onlineQueue()
  }

  async function fetchAccounts(route: number, interactive: boolean) {
    if (!interactive && (rt.disposed || !rt.server.IsLocal())) return
    const read = ++rt.accountRead
    const active = () => interactive
      ? rt.valid(route) && read === rt.accountRead
      : !rt.disposed && route === rt.epoch && read === rt.accountRead && rt.server.IsLocal()
    rt.checkingAccounts = true
    rt.redraw()
    try {
      const account = await rt.api.session()
      if (!active()) return
      const prior = rt.binding === account ? rt.state.sender?.connectionId : undefined
      const senders = account ? await rt.api.connections(account) : []
      if (!active() || (account && await rt.api.session() !== account) || !active()) return
      setAccount(account)
      rt.state.signedIn = !!account
      rt.state.senders = senders
      chooseAccount(prior)
      rt.accountsChecked = true
      resolveCampState()
      if (interactive) {
        if (account && rt.state.loading && rt.lastRaw === null && !rt.state.error) hydrateCache()
        if (!rt.state.error && !rt.state.cached && rt.lastRaw !== null) updateCache()
      }
    } catch {
      if (!active()) return
      setAccount("")
      rt.state.signedIn = false
      rt.state.senders = []
      rt.state.sender = undefined
      rt.accountsChecked = true
      resolveCampState()
      if (interactive) rt.notice("warning", "Couldn’t verify your S’more account. Reload or sign in again.")
    } finally {
      if (read === rt.accountRead) {
        rt.checkingAccounts = false
        if (!interactive) rt.redraw()
      }
    }
    if (interactive) {
      rt.scheduleReceipts()
      rt.redraw()
    }
  }

  const accounts = (route: number) => fetchAccounts(route, true)
  const probeAccounts = (route: number) => fetchAccounts(route, false)

  async function signIn() {
    if (rt.frozen() || rt.state.loading) return
    resolveCampState()
    if (rt.state.usesCamp) {
      const route = rt.epoch
      const hasApiOpen = typeof (rt.api as Partial<typeof rt.api>).openAccount === "function"
      const account = await rt.api.signIn()
      if (!account) {
        if (!hasApiOpen) openCampAccount()
        rt.redraw()
        return
      }
      if (rt.valid(route)) await accounts(route)
      return
    }
    const route = rt.epoch
    rt.accountRead++
    rt.state.signingIn = true
    rt.state.localReview = false
    rt.notice("working", "Approve both permissions in your browser with the same S’more account and workspace.")
    try {
      const account = await rt.api.signIn()
      if (!rt.valid(route) || !rt.state.signingIn) return
      if (!account) return rt.notice("warning", "Finish signing in to Camp, then sign in here to approve X access.")
      rt.state.receipt = undefined
      await accounts(route)
    } catch {
      if (rt.valid(route) && rt.state.signingIn) rt.notice("warning", "Sign-in didn’t finish. Check Keychain and your browser, then try again.")
    } finally {
      if (rt.valid(route)) { rt.state.signingIn = false; rt.redraw() }
    }
  }

  function cancelSignIn() {
    if (!rt.state.signingIn) return
    rt.state.signingIn = false
    rt.state.receipt = undefined
    rt.api.cancel()
    rt.redraw()
  }

  async function signOut(run: (work: (route: number) => Promise<void>, fallback: string) => Promise<void>) {
    if (rt.state.usesCamp) {
      openCampAccount()
      return
    }
    return run(async route => {
      rt.accountRead++
      rt.prefs.stopAccount()
      setAccount("")
      rt.state.sender = undefined
      rt.state.signedIn = false
      rt.state.localReview = false
      rt.state.senders = []
      rt.accountsChecked = true
      rt.checkingAccounts = false
      await rt.api.signOut()
      if (rt.valid(route)) rt.notice("success", "Signed out of S’more X.")
    }, "Couldn’t clear Keychain. Check your S’more connections.")
  }

  async function switchWorkspace(run: (work: (route: number) => Promise<void>, fallback: string) => Promise<void>) {
    if (rt.frozen() || rt.state.loading) return
    resolveCampState()
    if (rt.state.usesCamp) {
      openCampAccount()
      return
    }
    if (!rt.state.signedIn) {
      rt.state.localReview = false
      rt.signInWeb.close()
      await signIn()
      return
    }
    const route = rt.epoch
    const confirmed = await rt.dialog.ConfirmAsync({
      title: "Switch workspace?",
      body: "Sign out here, then approve another workspace in your browser.",
      confirmLabel: "Switch workspace",
      cancelLabel: "Cancel",
    })
    if (!confirmed || !rt.valid(route)) return
    await signOut(run)
    if (rt.valid(route) && !rt.state.signedIn) await signIn()
  }

  async function load(force = false) {
    if (!rt.currentRoute() || rt.state.busy || rt.recording() || rt.state.loading || (rt.state.dirty && !force)) return
    const route = rt.epoch
    const attempt = ++rt.reading
    const before = rt.revision
    const active = () => rt.valid(route) && attempt === rt.reading && !rt.state.busy && !rt.recording() && rt.revision === before
    if (rt.lastRaw === null && !rt.state.dirty && !rt.state.error) {
      hydrateCache()
      rt.state.cached = rt.state.lists.length > 0 || (rt.state.queue?.items.length ?? 0) > 0
    }
    rt.state.loading = rt.lastRaw === null || force
    rt.redraw()
    try {
      const [raw, lists] = await Promise.all([rt.files.read(queuePath, active), rt.files.read(listsPath, active)])
      if (!active()) return
      const next = parseLists(lists)
      if (!raw && rt.state.queue) throw new Error()
      const queue = raw ? parseQueue(raw) : null
      rt.state.lists = next
      rt.listsRaw = lists
      rt.syncVisibleList()
      recordWorkspaceLists()
      if (!force && rt.lastRaw !== null && raw === rt.lastRaw && !rt.state.error) {
        rt.state.cached = false
        updateCache()
        return
      }
      const context: Record<string, Context> = {}
      if (queue) {
        try {
          const file = await rt.workspace.ReadFileAsync(contextPath)
          const parsedContext = JSON.parse(file.text || "{}")
          for (const item of queue.items) {
            if (parsedContext?.[item.postUrl]) context[item.postUrl] = contextFor(item, parsedContext)
          }
        } catch {}
      }
      if (!active()) return
      const previous = !rt.state.cached ? rt.current() : undefined
      const first = rt.lastRaw === null
      rt.state.queue = queue
      rt.lastRaw = raw
      rt.state.context = context
      rt.state.error = ""
      rt.state.dirty = false
      rt.state.cached = false
      if (queue?.delivery === "manual") rt.state.localReview = true
      updateCache()
      if (!queue) {
        hooks.bind(undefined, undefined, false)
        return
      }
      const saved = previous ? rt.state : rt.views.Get(rt.sid)
      const selected = rt.selectFromQueue(queue, saved)
      if (first && queue.sender) chooseAccount(queue.sender.connectionId)
      const editorsOutOfSync = selected
        ? (["reply", "dm", "notes"] as const).some(key => editorText(rt.editors[key]) !== text(selected, key))
        : false
      if (!previous || previous.id !== selected?.id || JSON.stringify(previous) !== JSON.stringify(selected) || editorsOutOfSync) {
        hooks.bind(selected, selected?.id === rt.state.selectedId ? rt.state.field : undefined)
      }
    } catch {
      if (active()) {
        rt.state.cached = false
        rt.state.error = "Couldn’t read this folder. Check outreach-queue.json and outreach-lists.json."
      }
    } finally {
      if (rt.valid(route) && attempt === rt.reading) {
        rt.state.loading = false
        if (rt.lastRaw !== null || rt.state.error) rt.state.cached = false
        rt.scheduleReceipts()
        rt.redraw()
      }
    }
  }

  async function reload() {
    if (rt.frozen() || rt.state.loading) return
    hooks.flush()
    const route = rt.epoch
    if (rt.state.dirty && !(await hooks.save())) {
      if (!rt.valid(route)) return
      const discard = await rt.dialog.ConfirmAsync({
        title: "Discard unsaved edits?",
        body: rt.state.error,
        confirmLabel: "Reload from disk",
        cancelLabel: "Keep editing",
      })
      if (!discard || !rt.valid(route)) return
    }
    if (rt.valid(route)) {
      await Promise.all([load(true), accounts(route)])
    }
  }

  function cleanup() {
    rt.debug.clear()
    rt.signInWeb.close()
    rt.confirmation.cancel()
    rt.state.receipt?.cancelReview?.()
    if (rt.recording()) rt.voice.cancel()
    cancelSignIn()
    for (const watcher of rt.watchers.splice(0)) watcher.Close()
    rt.saveTimer?.cancel()
    rt.receiptTimer?.cancel()
    rt.saveTimer = rt.receiptTimer = undefined
    rt.saveTask = undefined
    rt.attempts.clear()
    rt.epoch++
  }

  const syncRelay = createRelaySync(rt, resolveCampState, hooks.save, load)

  function route() {
    const session = rt.sessions.Routed()
    if (session?.id === rt.sid && session.directory === rt.directory && session.serverId === rt.serverId) return
    const local = !!session?.directory && rt.server.IsLocal()
    const sameFolder = local && session.directory === rt.directory && session.serverId === rt.serverId
    cleanup()
    if (!sameFolder) rt.folderEpoch++
    if (!sameFolder && rt.directory && rt.state.dirty && rt.state.queue && rt.lastRaw !== null) {
      rt.unsaved.set(rt.directory, { queue: rt.state.queue, context: rt.state.context, raw: rt.lastRaw, lists: rt.state.lists, listsRaw: rt.listsRaw })
    }
    rt.sid = session?.id || ""
    rt.serverId = session?.serverId || ""
    rt.directory = session?.directory || ""
    rt.state.local = local
    rt.state.busy = rt.state.loading = false
    rt.state.receipt = undefined
    if (!sameFolder) {
      const held = local ? rt.unsaved.get(rt.directory) : undefined
      if (local) rt.unsaved.delete(rt.directory)
      const saved = rt.sid ? rt.views.Get(rt.sid) : undefined
      const initialTab = saved?.tab && validTabs.includes(saved.tab) ? saved.tab : "Dashboard"
      rt.state.tab = initialTab
      rt.state.screen = initialTab === "Settings" ? "settings" : initialTab === "Outbox" ? "draft" : "list"
      rt.state.listFilter = "All"
      rt.state.outboxListId = ""
      rt.state.detailOpen = false
      rt.state.listDetailOpen = false
      rt.state.queue = held?.queue || null
      rt.state.context = held?.context || {}
      rt.lastRaw = held ? held.raw : null
      rt.state.dirty = !!held
      rt.state.error = ""
      rt.state.filter = saved?.filter && ["pending", "sent", "skipped"].includes(saved.filter) ? saved.filter : "all"
      rt.state.sheet = rt.state.autoEnabled = rt.state.oldest = false
      rt.state.lists = held ? held.lists : []
      rt.listsRaw = held ? held.listsRaw : ""
      rt.state.listId = ""
      rt.state.cached = false
      rt.syncing = true
      try {
        rt.editors.name.SetText("")
        rt.editors.queries.SetText("")
        rt.editors.search.SetText("")
      } finally {
        rt.syncing = false
      }
      if (!rt.server.IsLocal()) {
        setAccount("")
        rt.state.sender = undefined
        rt.state.signedIn = false
        rt.state.senders = []
        rt.accountsChecked = false
      }
      resolveCampState()
      if (local) {
        if (!held) hydrateCache(saved)
        else {
          rt.syncVisibleList()
          recordWorkspaceLists()
        }
        chooseAccount()
      }
      if (held) {
        hooks.bind(rt.selectFromQueue(held.queue, saved), undefined, false)
      } else if (!rt.state.queue) {
        hooks.bind(undefined, undefined, false)
      }
    } else {
      resolveCampState()
      rt.redraw()
    }
    syncRelay()
    if (!rt.sid || !local) {
      rt.redraw()
      if (rt.server.IsLocal() && !rt.accountsChecked && !rt.checkingAccounts) void probeAccounts(rt.epoch)
      return
    }
    for (const path of [queuePath, listsPath]) {
      try {
        const watcher = rt.workspace.WatchPath(path)
        rt.watchers.push(watcher)
        watcher.Changed.Connect(() => { if (!rt.state.dirty && !rt.state.busy && !rt.recording()) void load() })
      } catch {}
    }
    if (!rt.accountsChecked && !rt.checkingAccounts) void accounts(rt.epoch)
    if (rt.state.dirty) void hooks.save().then(ok => { if (ok) void load() })
    else void load()
  }

  return {
    resolveCampState,
    openCampAccount,
    currentIdentity,
    currentSetup,
    updateCache,
    hydrateCache,
    recordWorkspaceLists,
    setAccount,
    activeAccount,
    chooseAccount,
    accounts,
    probeAccounts,
    signIn,
    cancelSignIn,
    signOut,
    switchWorkspace,
    load,
    reload,
    cleanup,
    route,
    syncRelay,
  }
}

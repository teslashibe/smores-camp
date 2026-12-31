import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import type { BeforeSend, Blueprint, Contract as API, Dispatch, Teammate } from "./types"
import { Grant, loopback, origin, type CampAccount } from "./grant"
import { Transport } from "./transport"
import { Contract, linkedInWorkspace, Refusal } from "./contract"
import { Folder, privateDisk } from "./ledger"
import { InboxCache } from "./inboxCache"
import { DashboardCache } from "./dashboardCache"
import { importDrafts, listKey } from "./outbox"
import { campaignAccess, createCampaign } from "./campaign"
import { cardCampaign, campaignRows, matchesLead, overview, sharedPersonFields, type Directory, type Overview, type Period } from "./dashboard"
import { OllieFolder, pendingTargeting } from "./ollieFolder"
import { Tick } from "./tick"
import { Voice } from "./voice"
import { Settings, allowed } from "./settings"
import { Tokens, tokens } from "./tokens"
import { Relay, type Target } from "./chat"
import { activationBlocked, blank, blockedReply, crmStatuses, LocalQueues, pendingReply, QueueStore, sameSender, text, validFile, type CrmStatus, type Files, type ICP } from "./queue"
import { Approvals } from "./review"
import { LinkedInView } from "./linkedInView"
import { SignInWeb } from "./signInWeb"
import { Debug } from "./debug"
import type { Action, Filter, Panel, SenderChoice, Tab } from "./panel"
import { accountFor, citedSignal, profile, rank, senderPeople, temporaryRefusal, validateLead, workspaceCampaigns, type Policy } from "../adapter"
import { classifyRefusal, conversationKey, conversationName, filterConversations, inboxCounts, listConversations, markConversation, readThread,
  refreshInbox, replyMode, sameAnchor, sameMessage, searchConversations, type Conversation, type InboxFilter, type Message } from "../inbox"

type Setup = { state: "needs_setup" | "checking" | "ready"; code: "signed_out" | "checking" | "connected" | "no_sender"; summary: string; workspaceId?: string }

interface Team {
  register(teammate: Teammate): string
  unregister(handle: string): void
  setBadge(handle: string, count: number): void
  setSetup?(handle: string, status: Setup): boolean
}

function teammate(ctx: WindowContext, descriptor: Teammate) {
  const live = ctx.GetService("Contracts").Use<Team>("camp.teammates")
  let bound: { team: Team; handle: string } | undefined
  let count = 0
  let setup: Setup | undefined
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
      if (setup) team.setSetup?.(bound.handle, setup)
    } catch { unbind() }
  }
  bind()
  const listener = live.Changed.Connect(bind)
  return { dispose() { disposed = true; listener.Disconnect(); unbind() }, setup(next: Setup) {
    if (next.code === setup?.code && next.workspaceId === setup.workspaceId) return
    setup = next
    if (bound) bound.team.setSetup?.(bound.handle, next)
  }, badge(next: number) {
    if (count === next) return
    count = next
    try { if (bound) bound.team.setBadge(bound.handle, count) } catch { unbind() }
  } }
}

type Auth = ReturnType<typeof Grant>
type Accounts = { connect_url: string; connections: SenderChoice[] }
type Location = { directory: string; id: string; member?: () => boolean }
const localOptOut = new Set<string>()
const rebindGrace = 15000

function windowEditors(ctx: WindowContext) {
  return { search: ctx.CreateEditor(), leadSearch: ctx.CreateEditor(), note: ctx.CreateEditor(),
    after: ctx.CreateEditor(), reply: ctx.CreateEditor(), comment: ctx.CreateEditor() }
}

function session(ctx: WindowContext, blueprint: Blueprint, auth: Auth, location: Location,
                 editors: ReturnType<typeof windowEditors>, localQueues: ReturnType<typeof LocalQueues>, current: () => boolean,
                 refresh: () => void, reload: () => void) {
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
  const app = ctx.GetService("App")
  const standalone = !member && auth.camp === undefined ? Folder<Files>(privateDisk(app), blueprint.id, key, ready, validate,
    file => ctx.GetService("Store").Memory(JSON.stringify([blueprint.id, file]), false)) : undefined
  let cache: ReturnType<typeof InboxCache> | undefined
  let dashboardCache: ReturnType<typeof DashboardCache> | undefined
  let dashboardHydrated = false
  let dashboardLoading: Promise<void> | undefined
  const local = standalone && localQueues(key, ready, () => standalone.read("queue", blank()),
    (q, verify, merge) => standalone.write("queue", q, verify, merge))
  const disk = member ?? standalone
  const api = watch(Contract(blueprint, Transport(auth, current)))
  const settings = Settings(blueprint)
  const state: Panel = {
    campSharedLogin: app.PluginOptions?.().campSharedLogin === true,
    phase: auth.phase, authMessage: "", waiting: false, waitingForOllie: !disk, limited: false, removalFailed: false,
    workspace, settings, senders: [], canConnect: false, tools: new Set<string>(), message: "", busy: true, recording: false,
    dataDirectory: standalone && !auth.readOnly ? app.PluginDataDir() : undefined,
    tab: "Dashboard", filter: "New", inboxFilter: "Needs reply", search: editors.search, cards: [], activations: [], conversations: [],
    note: editors.note, after: editors.after, reply: editors.reply, leadSearch: editors.leadSearch, badge: 0,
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
  let overviews = new Map<Period, Overview>()
  const savedPeriods = new Set<Period>()
  let ranked: { value: Files["queue"]; connection?: string; member?: string; fresh: number } | undefined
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
    if (ranked?.value !== queue.value || ranked.connection !== id || ranked.member !== sender?.member_urn) {
      state.cards = rank(queue.value.cards.filter(row => row.connection_id === id && (!row.list || row.list.member === sender?.member_urn)))
      state.contactCrm = Object.fromEntries((queue.value.statuses ?? [])
        .filter(row => row.connection === id && row.member === sender?.member_urn).map(row => [row.contact, row.status]))
      state.localCampaigns = [...new Set(state.cards.flatMap(c => c.pendingCampaign ? [c.pendingCampaign] : []))]
        .map(name => ({ id: `local:${name}`, name }))
      ranked = { value: queue.value, connection: id, member: sender?.member_urn, fresh: state.cards.filter(c => c.state === "new").length }
    }
    state.activations = sender ? queue.value.activations.filter(a => a.state === "new" ?
      sameSender(a.review.sender, sender) && !queue.locks?.sequence(sender.member_urn, a.revision) &&
      !activationBlocked(queue.value, a, temporaryRefusal) :
      a.review.sender.member_urn === sender.member_urn) : []
    state.pending = id && state.thread ? pendingReply(queue.value, id, state.thread.conversation_urn, sender.member_urn) : undefined
    state.earlierReply = !!(sender && state.thread && queue.locks?.reply(sender.member_urn, state.thread.conversation_urn, state.thread.newest_urn))
    state.blocked = id && state.thread && !state.pending ?
      blockedReply(queue.value, id, state.thread.conversation_urn, state.thread.newest_urn, sender.member_urn) : undefined
    state.badge = ready() ? ranked.fresh + inboxCounts(state.conversations)["Needs reply"] : 0
    refresh()
  }
  const visible = () => ready() && !disposed && layout.PanelState("main") === "visible"
  const signIn = SignInWeb(ctx, ui, () => current() && !disposed && auth.phase !== "ready", refresh)
  const debug = Debug(ctx, ui, location, () => current() && !disposed, refresh, signIn.describe, editors.comment)
  const editable = () => visible() && !debug.active() && queue.available && !state.cachedThread && !state.cachedInbox && !state.review && !state.pending && !state.earlierReply && state.tab === "Inbox" &&
    !!state.thread && !!replyMode(state.thread) && !!state.sender?.can_send && state.tools.has("smore_submit_linkedin_message")
  const voice = Voice(ctx.GetService("Audio"), ctx.GetService("Server"), directory, editable, () => {
    state.recording = voice.recording
    redraw()
  })

  function close() {
    debug.clear()
    signIn.close()
    version++
    state.review?.decide(false)
    state.authorizingCampaign?.cancel()
    voice.cancel()
  }
  function clearSelection() {
    state.cachedThread = false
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
      state.search.SetText("")
      state.leadSearch?.SetText("")
      state.selectedList = state.selectedLead = state.listFilter = undefined
      state.personId = state.personFilter = state.campaignFilter = undefined
      state.overview = state.directory = undefined
      overviews = new Map()
      savedPeriods.clear()
      state.inboxLoaded = false
      state.inboxFilter = "Needs reply"
      state.conversations = []
      state.listId = state.campaigns = state.account = state.defaults = undefined
      state.cachedInbox = false
      state.partialInbox = false
      state.cachedOverview = state.cachedDirectory = false
      dashboardHydrated = false
      dashboardLoading = undefined
      cache = standalone && chosen && !auth.readOnly ? InboxCache(app, ctx.GetService("Store").Memory("inbox-saving", false),
        key, chosen.connection_id, chosen.member_urn) : undefined
      dashboardCache = standalone && chosen && !auth.readOnly && !auth.limited ?
        DashboardCache(app, ctx.GetService("Store").Memory("dashboard-saving", false),
          key, chosen.connection_id, chosen.member_urn, () => system.RandomId()) : undefined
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
  function resolveLocalCampaign(id: string | undefined) {
    if (!id?.startsWith("local:")) return
    const name = id.slice(6)
    const card = state.cards.find(c => c.pendingCampaign === name)
    if (card) return cardCampaign(card, state.campaigns)
  }
  function setCampaigns(campaigns: NonNullable<Panel["campaigns"]>) {
    state.campaigns = campaigns
    if (state.directory) state.directory.campaigns = campaigns
    state.campaignFilter = resolveLocalCampaign(state.campaignFilter?.id) ?? state.campaignFilter
  }
  async function listSettings(refreshing = false) {
    const sender = state.sender
    if (!sender) return
    const verify = guardSender(sender)
    if (!refreshing) await hydrateDashboard()
    if (!ready() || sender !== state.sender) return
    const loading = state.directory?.loading
    const [account, campaigns, defaults] = await Promise.allSettled([
      refreshing || !state.account && !loading ? accountFor(api, sender) : undefined,
      refreshing || !state.campaigns && !loading ? workspaceCampaigns(api) : undefined,
      refreshing || !state.defaults ? api.call<Panel["defaults"]>("smore_get_linkedin_automation_defaults", {}) : undefined,
    ])
    verify()
    if (sender !== state.sender) return
    if (account.status === "fulfilled" && account.value) state.account = account.value
    if (campaigns.status === "fulfilled" && campaigns.value) setCampaigns(campaigns.value)
    const config = defaults.status === "fulfilled" ? defaults.value : undefined
    if (Array.isArray(config?.steps) && config.steps.every(text)) state.defaults = config
  }
  function hydrateDashboard() {
    if (dashboardLoading || dashboardHydrated) return dashboardLoading
    dashboardHydrated = true
    const cache = dashboardCache
    if (!cache) return
    const revision = senderRevision
    const active = () => ready() && !disposed && cache === dashboardCache && revision === senderRevision
    const loading = cache.load(active, sharedPersonFields()).then(saved => {
      if (!active() || !saved) return
      if (saved.directory && state.tools.has("smore_list_linkedin_people") && state.tools.has("smore_list_workspace_campaigns")) {
        state.directory = { people: saved.directory.people, campaigns: saved.directory.campaigns, loading: false }
        setCampaigns(saved.directory.campaigns)
        state.cachedDirectory = true
      }
      if (saved.account && state.tools.has("smore_list_linkedin_account_campaigns")) {
        state.account = saved.account.value
        state.cachedDirectory = true
      }
      if (state.tools.has("smore_get_linkedin_outbound_stats")) {
        for (const period of [7, 30, 90] as Period[]) {
          const entry = saved.overviews[period]
          if (!entry) continue
          overviews.set(period, entry.value)
          savedPeriods.add(period)
        }
      }
      state.overview = overviews.get(state.period ?? 30)
      state.cachedOverview = savedPeriods.has(state.period ?? 30)
      redraw()
    }).catch(() => {}).finally(() => {
      if (dashboardLoading === loading) dashboardLoading = undefined
    })
    dashboardLoading = loading
    return loading
  }
  async function loadOverview(refreshing = false) {
    const sender = state.sender
    if (!sender || !visible() || !connected(sender) || (state.tab !== "Dashboard" && state.tab !== "Leads")) return
    const revision = senderRevision
    const active = () => ready() && !disposed && revision === senderRevision && !!connected(sender)
    const loading = hydrateDashboard()
    if (loading) await loading
    if (!active() || !visible() || (state.tab !== "Dashboard" && state.tab !== "Leads")) return
    if (!state.directory || refreshing && !state.directory.loading) {
      const directory: Directory = { people: state.directory?.people, campaigns: state.directory?.campaigns ?? state.campaigns, loading: true }
      state.directory = directory
      const valid = () => active() && state.directory === directory
      const verify = () => {
        if (!valid()) throw new Refusal("connection_required")
      }
      const account = !refreshing && state.account ? Promise.resolve(state.account) : accountFor(api, sender).then(value => {
        if (valid()) {
          state.account = value
          void dashboardCache?.account(value, valid)
          redraw()
        }
        return value
      })
      const campaigns = !refreshing && state.campaigns ? Promise.resolve(state.campaigns) : workspaceCampaigns(api).then(value => {
        if (valid() && !directory.people) {
          setCampaigns(value)
          redraw()
        }
        return value
      })
      const people = senderPeople(api, sender, verify, sharedPersonFields(directory.people))
      void Promise.allSettled([account, campaigns, people]).then(([status, choices, contacts]) => {
        if (!valid()) return
        directory.loading = false
        if (contacts.status === "fulfilled" && choices.status === "fulfilled") {
          setCampaigns(choices.value)
          directory.people = contacts.value
          state.cachedDirectory = status.status === "rejected" && !!state.account
          void dashboardCache?.directory({ people: contacts.value, campaigns: choices.value }, valid)
        } else if (directory.people) state.cachedDirectory = true
        else if (contacts.status === "fulfilled") directory.people = contacts.value
        redraw()
      })
    }
    if (state.tab === "Dashboard") {
      const period = state.period ?? 30
      const previous = overviews.get(period)
      state.cachedOverview = savedPeriods.has(period)
      if (previous && (!refreshing || !previous.loaded)) {
        state.overview = previous
        return
      }
      const pending: Overview = { period, zone: state.policy?.time_zone || "UTC",
        current: previous?.current, prior: previous?.prior }
      overviews.set(period, pending)
      state.overview = pending
      void overview(api, sender.member_urn, period, pending.zone).catch(() => undefined).then(result => {
        if (!active() || overviews.get(period) !== pending) return
        const next: Overview = result?.current ? { ...result, loaded: true } : previous ?? { period, zone: pending.zone, loaded: true }
        overviews.set(period, next)
        if (result?.current) {
          savedPeriods.delete(period)
          void dashboardCache?.overview(period, next, active)
        } else if (previous?.current) savedPeriods.add(period)
        if (period === (state.period ?? 30)) {
          state.overview = next
          state.cachedOverview = savedPeriods.has(period)
          redraw()
        }
      })
    }
  }
  async function loadDrafts() {
    const sender = state.sender
    if (!standalone || auth.readOnly || !sender || !queue.available || !/^ses_[a-zA-Z0-9_-]{1,120}$/.test(location.id)) return 0
    const check = guardSender(sender)
    const verify = () => {
      check()
      if (state.sender !== sender) throw new Refusal("connection_required")
    }
    return importDrafts(app, api, queue, workspace, location.id, sender, verify, () => system.RandomId(),
      state.policy?.invitation_note_limit ?? 200)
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
      const saved = await cache?.load()
      if (!active()) return
      if (saved && !state.conversations.length && !state.selected) {
        state.conversations = saved.value
        state.cachedInbox = true
        redraw()
      }
      const prior = saved && cache?.incremental(saved.full) ? { items: saved.value, reused: false } : undefined
      const rows = await listConversations(api, sender.member_urn, {
        start() { if (!active()) throw new Refusal("connection_required") },
      }, prior)
      if (active()) {
        state.cachedInbox = false
        state.partialInbox = !!prior?.reused
        displayInbox(rows)
        redraw()
        await cache?.list(rows, !!prior?.reused, active)
      }
    } catch (error) {
      if (active()) throw error
    }
  }
  function displayInbox(rows: Conversation[]) {
    state.conversations = rows
    state.inboxLoaded = true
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
    if (!debug.active() && !state.review && !state.recording && !writing) await synchronize()
    return []
  } }, { settings, sources: [] }, () => ready() && queue.available, async () => redraw(),
    (seconds, fn, ...args) => task.delay(seconds, fn, ...args), problem)
  async function load() {
    try {
      if (!ready()) return
      if (!disk) return await synchronize()
      if (standalone && !auth.readOnly) await standalone.migrate(ctx.GetService("Workspace"), ["queue", "icp", "settings"])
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
      if (ready() && standalone && !auth.readOnly) await loadDrafts()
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
    const stored = cache?.thread(row)
    if (stored) {
      clearSelection()
      state.selected = row
      state.thread = stored.value
      state.cachedThread = true
      redraw()
    }
    const prior = stored && cache?.incremental(stored.full) ? { items: [...stored.value.messages].reverse(), reused: false } : undefined
    const thread = await readThread(api, row, guard, prior)
    guard.start()
    clearSelection()
    state.selected = row
    state.thread = thread
    replyAnchor = { name: conversationName(row), message: thread.messages.at(-1) }
    await cache?.store(row, thread, !!prior?.reused, ready)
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
  async function perform(action: Action, id?: string): Promise<void> {
    if (action === "reload") return reload()
    if (action === "signIn") return auth.start()
    if (action === "reopen") return auth.reopen()
    if (action === "cancel") return auth.phase === "workspace" || auth.removalFailed ? auth.signOut() : auth.cancel()
    if (action === "paste") {
      const url = await dialog.PromptAsync({ title: "Paste the complete return address", secret: true })
      if (url && current()) await auth.accept(url)
      return
    }
    if (action === "choose") {
      return auth.camp ? auth.choose(auth.camp.workspaceId, api.tools) : auth.discover(linkedInWorkspace, api.tools)
    }
    if (!ready()) return
    if ((state.cachedThread || state.cachedInbox) && ["mark", "reply", "dictate"].includes(action)) throw new Refusal("conversation_changed")
    if (action === "signOut") return auth.signOut()
    if (action === "workspace") {
      if (auth.camp) return auth.openAccount()
      if (!await dialog.ConfirmAsync({ title: "Switch workspace?", body: "Sign out here, then approve another workspace in your browser." }) || !ready()) return
      await auth.signOut()
      if (auth.phase === "signed_out") await auth.start()
      return
    }
    if (action === "overview") {
      state.personId = undefined
      loadOverview(true)
      if (state.tab === "Dashboard") {
        state.inboxLoaded = false
        await inbox(++inboxVersion)
      }
      return
    }
    if (action === "period" && id && ["7", "30", "90"].includes(id)) {
      const nextPeriod = Number(id) as Period
      state.period = nextPeriod
      state.overview = overviews.get(nextPeriod)
      loadOverview()
      return
    }
    if (action === "person") { state.personId = id; return }
    if (action === "personProfile" || action === "personThread") {
      const contact = state.directory?.people?.find(p => p.id === id)
      const slug = profile(contact?.url, true)
      if (!slug || state.tab !== "Leads") throw new Refusal("activity_conflict")
      if (action === "personProfile") return system.OpenExternal(`https://www.linkedin.com/in/${encodeURIComponent(slug)}`)
      const rows = state.conversations.filter(c => profile(c.person?.linkedin_url, true) === slug)
      if (rows.length !== 1) throw new Refusal("conversation_changed")
      await perform("tab", "Inbox")
      if (!ready()) return
      state.inboxFilter = "All"
      state.search.SetText("")
      return perform("thread", conversationKey(rows[0]))
    }
    if (action === "personFilter") { state.personFilter = id; state.personId = undefined; return }
    if (action === "needsReply") {
      state.search.SetText("")
      state.inboxFilter = "Needs reply"
      return perform("tab", "Inbox")
    }
    if (action === "campaignLeads") {
      const allCampaigns = campaignRows(state.directory ?? { loading: false }, state.cards, state.localCampaigns)
      const campaign = allCampaigns.find(c => c.id === id) ?? resolveLocalCampaign(id)
      if (id !== undefined && !campaign) throw new Refusal("activity_conflict")
      await perform("tab", "Leads")
      if (!ready()) return
      state.campaignFilter = resolveLocalCampaign(id) ?? (campaign && { id: campaign.id, name: campaign.name })
      state.personFilter = state.personId = undefined
      state.leadSearch?.SetText("")
      return
    }
    if (action === "crm" && id && !auth.readOnly && state.sender) {
      if (!queue.available) throw new Refusal("invalid_response")
      const sender = state.sender
      const verify = guardSender(sender)
      const [targetId, status] = JSON.parse(id) as [string, CrmStatus]
      if (!crmStatuses.includes(status)) return
      if (targetId.startsWith("contact:")) {
        const contact = targetId.slice("contact:".length)
        if (!state.directory?.people?.some(p => p.id === contact)) throw new Refusal("activity_conflict")
        const { connection_id: connection, member_urn: member } = sender
        await queue.updateContact({ connection, member, contact, status }, verify)
        return
      }
      const rowId = targetId.startsWith("draft:") ? targetId.slice("draft:".length) : targetId
      const card = state.cards.find(c => c.row_id === rowId)
      if (!card || card.state === "checking") return
      await queue.updateCard(rowId, saved => {
        if (!saved || JSON.stringify(saved) !== JSON.stringify(card)) throw new Refusal("activity_conflict")
        const reopen = saved.crm === "Unqualified" && !saved.key && !saved.detail
        saved.crm = status
        if (status === "Unqualified" && saved.state === "new") saved.state = "skipped"
        else if (reopen && (status === "New" || status === "Open") && saved.state === "skipped") saved.state = "new"
      }, verify)
      return
    }
    if (action === "queueLeads" && state.tab === "Leads") {
      const filter = state.campaignFilter
      const query = state.leadSearch?.Text() ?? ""
      const status = state.personFilter
      await perform("tab", "Outreach")
      if (!ready()) return
      state.campaignFilter = resolveLocalCampaign(filter?.id) ?? filter
      state.personFilter = status
      state.leadSearch?.SetText(query)
      state.filter = "New"
      return
    }
    if (action === "localCampaign" && state.sender && !auth.readOnly && queue.available) {
      const sender = state.sender
      const before = version
      const guard = guardSender(sender)
      const verify = () => {
        guard()
        if (!visible() || before !== version || !sameSender(sender, state.sender)) throw new Refusal("approval_changed")
      }
      const rows = id && state.cards.some(c => c.row_id === id && c.state === "new") ?
        state.cards.filter(c => c.row_id === id && c.state === "new") :
        state.cards.filter(c => (!id || listKey(c) === id) && c.state === "new" && (state.tab !== "Leads" || matchesLead(c, state)))
      if (!rows.length) return
      const initial = rows[0].pendingCampaign ?? rows[0].campaign?.name ?? rows[0].list?.name ?? ""
      const requested = (await dialog.PromptAsync({ title: "Campaign name", initial }))?.trim()
      if (!requested) return
      if (requested.length > 200 || /[\p{Cc}]/u.test(requested)) throw new Error("Choose a campaign name up to 200 characters.")
      verify()
      const choices = state.campaigns?.filter(c => c.name === requested) ?? []
      if (choices.length > 1) throw new Error("Choose a specific campaign in Lists. Several campaigns have this name.")
      const upstream = choices[0]
      if (rows.length > 1 && !await dialog.ConfirmAsync({ title: "Assign campaign?",
        body: `Assign ${rows.length} drafts to “${requested}”? This replaces their current assignments. No invitations will be sent.` })) return
      const listId = system.RandomId()
      const expected = new Map(rows.map(r => [r.row_id, r]))
      await queue.update(q => {
        for (const saved of q.cards) if (expected.has(saved.row_id)) {
          if (JSON.stringify(saved) !== JSON.stringify(expected.get(saved.row_id))) throw new Refusal("activity_conflict")
          saved.campaign = upstream
          saved.pendingCampaign = upstream ? undefined : requested
          saved.creationKey = undefined
          saved.list ??= { id: listId, name: requested.slice(0, 160), member: sender.member_urn }
        }
      }, verify)
      return
    }
    if (action === "tab" && id) {
      const targetTab = (id === "Lead lists" ? "Lists" : id === "Outbox" ? "Outreach" : id) as Tab
      if (state.tab === targetTab) return
      clearSelection()
      state.tab = targetTab
      state.selectedLead = state.selectedList = state.listFilter = undefined
      state.personId = state.personFilter = state.campaignFilter = undefined
      state.leadSearch?.SetText("")
      state.listId = undefined
      if (targetTab === "Lists") await listSettings()
      if (targetTab === "Dashboard" || targetTab === "Leads") loadOverview()
      return
    }
    if (action === "filter" && id) { state.selectedLead = undefined; state.filter = id as Filter; return }
    if (action === "listFilter" && id) { state.selectedList = undefined; state.listFilter = id; return }
    if (action === "defaults") { state.showDefaults = !state.showDefaults; return }
    if (action === "showList") { state.selectedList = id; return }
    if (action === "showLead") {
      if ((state.tab === "Lists" || state.tab === "Leads") && id) {
        const lead = state.cards.find(c => c.row_id === id)
        if (!lead) throw new Refusal("activity_conflict")
        state.tab = "Outreach"
        state.campaignFilter = state.personFilter = undefined
        state.listId = listKey(lead)
        state.selectedList = undefined
        state.leadSearch?.SetText("")
        state.filter = "All"
      }
      state.selectedLead = id
      return
    }
    if (action === "inboxFilter" && id && state.inboxFilter !== id) { clearSelection(); state.inboxFilter = id as InboxFilter; return }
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
      if (row && (state.cachedThread || !state.selected || !state.thread || !sameAnchor(row, state.selected))) await openThread(row)
      return
    }
    if (action === "tick") return disk ? tick.now() : synchronize()
    if (!queue.available) throw new Refusal("invalid_response")
    if (action === "refreshLists") return Promise.all([listSettings(true), policy()]).then(() => {})
    if (action === "list") {
      state.campaignFilter = state.personFilter = undefined
      if (id && !state.cards.some(c => listKey(c) === id)) throw new Refusal("activity_conflict")
      state.listId = id
      state.selectedLead = state.selectedList = undefined
      state.leadSearch?.SetText("")
      state.tab = "Outreach"
      state.filter = "All"
      return
    }
    if (action === "campaignName" && auth.camp !== undefined) return
    if ((action === "campaign" || action === "renameList" || action === "campaignName") && state.sender && !auth.readOnly) {
      const sender = state.sender
      const before = version
      const guard = guardSender(sender)
      const verify = () => {
        guard()
        if (!visible() || version !== before || !sameSender(sender, state.sender) || !queue.available) throw new Refusal("approval_changed")
      }
      const [key, campaignId] = action === "campaign" ? JSON.parse(id!) as string[] : [id]
      const selected = () => state.cards.filter(c => listKey(c) === key && c.state === "new")
      let rows = selected()
      if (!rows.length) throw new Refusal("activity_conflict")
      if (action === "campaign" && campaignId?.startsWith("local:")) {
        const localName = campaignId.slice("local:".length)
        await queue.update(q => {
          for (const row of rows) {
            const saved = q.cards.find(c => c.row_id === row.row_id)
            if (!saved || JSON.stringify(saved) !== JSON.stringify(row)) throw new Refusal("activity_conflict")
            saved.campaign = undefined
            saved.pendingCampaign = localName
            saved.creationKey = undefined
          }
        }, verify)
        return
      }
      const name = action === "renameList" ? (await dialog.PromptAsync({ title: "Lead list name", initial: rows[0].list?.name ?? "" }))?.trim() : undefined
      if (action === "renameList" && !name) return
      if (name && (name.length > 160 || /[\p{Cc}]/u.test(name))) throw new Error("Choose a list name up to 160 characters.")
      const requested = action === "campaignName" ? (await dialog.PromptAsync({ title: "New workspace campaign",
        initial: rows[0].pendingCampaign ?? rows[0].list?.name ?? "" }))?.trim() : undefined
      if (action === "campaignName" && !requested) return
      if (requested && (requested.length > 200 || /[\p{Cc}]/u.test(requested))) throw new Error("Choose a campaign name up to 200 characters.")
      verify()
      const choices = requested || campaignId && campaignId !== "default" ? await workspaceCampaigns(api) : []
      const matches = choices.filter(c => requested ? c.name === requested : c.id === campaignId)
      if (matches.length > 1) throw new Error("Choose a specific campaign from the list. Several have the same name.")
      let campaign = matches[0]
      if (requested) setCampaigns(choices)
      if (campaignId && campaignId !== "default" && (!campaign || !state.campaigns?.some(c => c.id === campaign.id && c.name === campaign.name))) {
        throw new Error("The campaign changed. Refresh Lists.")
      }
      if (requested && !campaign) {
        if (!await review("Create workspace campaign?", `${requested}\n\nLead list: ${rows[0].list?.name ?? "Unfiled leads"}\nSender: ${sender.display_name}\nWorkspace: ${workspace}`,
          "Continue in browser", "S’more requires admin write and LinkedIn read access. The plugin discards this separate sign-in after creating the empty campaign. You may need to revoke it in S’more Settings. Nobody will be enrolled or messaged.")) return
        verify()
        const valid = () => {
          try { verify(); return true } catch { return false }
        }
        const access = campaignAccess(blueprint, workspace, ctx.GetService("Http"), loopback(ctx.GetService("Process")),
          url => system.OpenExternal(url), valid, redraw, () => {
            state.manualRevoke = true
            redraw()
          })
        state.authorizingCampaign = {
          name: requested, get waiting() { return access.waiting }, cancel: access.cancel, reopen: access.reopen,
          async paste() {
            const url = await dialog.PromptAsync({ title: "Paste the complete return address", secret: true })
            if (url && valid() && access.waiting) await access.paste(url)
          },
        }
        try {
          const admin = await access.authorize()
          if (!admin) return
          state.authorizingCampaign = undefined
          redraw()
          verify()
          const latest = await workspaceCampaigns(api)
          if (latest.some(c => c.name === requested)) {
            setCampaigns(latest)
            throw new Error("This campaign now exists. Choose it from the list.")
          }
          const token = rows[0].pendingCampaign === requested && rows[0].creationKey || `li:${system.RandomId()}`
          await queue.update(q => {
            for (const row of rows) {
              const saved = q.cards.find(c => c.row_id === row.row_id)
              if (!saved || JSON.stringify(saved) !== JSON.stringify(row)) throw new Refusal("activity_conflict")
              saved.campaign = undefined
              saved.pendingCampaign = requested
              saved.creationKey = token
            }
          }, verify)
          rows = selected()
          const check = () => {
            verify()
            if (!rows.length || rows.some(c => c.creationKey !== token || c.pendingCampaign !== requested) ||
                JSON.stringify(rows) !== JSON.stringify(selected())) throw new Refusal("activity_conflict")
          }
          campaign = await createCampaign(admin, requested, token, check)
          const live = await workspaceCampaigns(api)
          check()
          if (!live.some(c => c.id === campaign.id && c.name === requested)) throw new Error("Check the new campaign in S’more, then refresh Lists.")
          setCampaigns(live)
        } finally {
          state.authorizingCampaign = undefined
          access.cancel()
        }
      }
      verify()
      const list = name && { id: rows[0].list?.id ?? system.RandomId(), name, member: sender.member_urn }
      await queue.update(q => {
        for (const row of rows) {
          const saved = q.cards.find(c => c.row_id === row.row_id)
          if (!saved || JSON.stringify(saved) !== JSON.stringify(row)) throw new Refusal("activity_conflict")
          if (list) saved.list = list
          else {
            saved.campaign = campaign
            saved.pendingCampaign = undefined
            saved.creationKey = undefined
          }
        }
      }, verify)
      return
    }
    if (action === "import" && standalone && !auth.readOnly && state.sender) {
      const added = await loadDrafts()
      if (!ready()) return
      if (added) {
        state.selectedList = state.listFilter = undefined
        state.leadSearch?.SetText("")
      }
      state.filter = "New"
      state.message = added ? `${added} new prospects ready for review.` : "No new drafts to import for this session."
      return
    }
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
      await queue.updateCard(before.row_id, row => {
        if (!row || row.state !== "new" || row.key || JSON.stringify(row) !== JSON.stringify(before)) throw new Refusal("activity_conflict")
        if (action === "skip") row.state = "skipped"
        else {
          row.invitation_note = state.note.Text()
          row.first_message = state.after.Text()
          const error = validateLead(row, state.policy?.invitation_note_limit)
          if (error) throw new Error(error)
        }
      })
      if (ready()) clearSelection()
      return
    }
    if (action === "batch" || action === "enroll" || action === "sequence" || action === "reply") {
      writing = true
      try {
        if (action === "reply") await approvals.send()
        else if (action === "sequence") {
          const a = state.activations.find(a => a.state === "new" && String(a.revision) === id)
          if (a) await approvals.activate(a)
        } else if (action === "batch") await approvals.enroll(state.cards.filter(c => c.state === "new" && matchesLead(c, state) && (!state.listId || listKey(c) === state.listId)))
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
      state.inboxLoaded = true
      state.cachedInbox = state.cachedThread = state.partialInbox = false
      await cache?.list(result.conversations, false, ready)
      guard.start()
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
        await cache?.store(next, thread, false, ready)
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
        if (!standalone || !auth.readOnly) {
          await persistSettings({ ...settings, channel: { ...settings.channel, sender: id } }, false, verify)
        }
        if (!ready()) return
        committedSender(accounts, verify)
        await refreshSender()
        if (state.tab === "Lists") await listSettings()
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
  const quiet = new Set<Action>(["tab", "filter", "listFilter", "personFilter", "inboxFilter", "showLead", "showList",
    "person", "defaults", "back", "needsReply", "campaignLeads", "period"])
  async function act(action: Action, id?: string) {
    if (!current() || disposed) return
    if (action === "open") return layout.OpenPanel("main")
    if (debug.active()) return
    if (state.busy || (state.recording && action !== "dictate")) return
    state.message = ""
    const spin = !quiet.has(action) || (action === "tab" && id === "Lists" && !state.campaigns && !state.account)
    if (spin) {
      state.busy = true
      redraw()
    }
    try { await perform(action, id) } catch (e) { problem(e) }
    finally { if (spin) state.busy = false; redraw() }
  }
  const editorListeners = [
    state.reply.KeyPressed.Connect(key => {
      if (key === "Escape") voice.cancel()
      else if (editable()) void act("dictate")
    }),
    state.leadSearch?.Changed.Connect(() => {
      state.selectedLead = state.selectedList = undefined
      state.personId = undefined
      if (!disposed && current()) refresh()
    }),
    ...[state.note, state.after, state.reply, state.search].map(editor =>
      editor.Changed.Connect(() => { if (!disposed && current()) refresh() })),
  ]
  let wide = false
  function firstConversation() {
    if (!wide || debug.active() || state.tab !== "Inbox" || state.selected || state.busy || state.review || state.message || !state.sender ||
        (disk && !queue.available) || !state.tools.has("smore_get_linkedin_conversation")) return
    const matches = searchConversations(state.conversations, state.search.Text())
    return filterConversations(matches, state.inboxFilter)[0]
  }
  const target: Target = { queue, saveICP, watch, refreshCount, verifyLearning, eligibility: () => belowThreshold,
    sender: selectedSender, drafts: new Map(), settings, current: ready }
  return {
    load, state, current, editable, close, target, location,
    dictate: () => act("dictate"),
    view(view: View, props?: PanelProps) {
      if (props) {
        wide = props.active && props.width >= tokens.panel.splitAt
        if (props.active && !debug.active() && !state.busy && state.sender && (state.tab === "Dashboard" && (!state.overview || !state.directory) ||
            state.tab === "Leads" && !state.directory)) void Promise.resolve().then(() => {
          if (!debug.active() && !state.busy && current() && !disposed) loadOverview()
        })
        const first = firstConversation()
        if (first) task.defer(() => {
          if (current() && !disposed && visible() && first === firstConversation()) void act("thread", conversationKey(first))
        })
      }
      const label = auth.camp?.workspaceName?.trim()
      Object.assign(state, { phase: auth.phase, authMessage: auth.message, limited: auth.limited, readOnly: auth.readOnly, waiting: auth.waiting,
        removalFailed: auth.removalFailed, campWorkspace: auth.camp ? label && !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(label)
          ? label : "Current Camp workspace" : auth.camp })
      const palette = Tokens(view.dark)
      const inspector = props && debug.view(view, palette, props, state.tab, state.review ? "Review" : state.authorizingCampaign ?
        "Campaign access" : state.phase !== "ready" ? "Sign in" : undefined, state.recording)
      return LinkedInView(ui, palette, state, act, props, url => {
        if (current() && !disposed && !debug.active()) system.OpenExternal(url)
      }, auth.camp === undefined ? signIn.render : undefined, inspector)
    },
    dispose() {
      if (disposed) return
      disposed = true
      for (const listener of editorListeners) listener?.Disconnect()
      tick.dispose()
      close()
      state.thread = undefined
      for (const editor of Object.values(editors)) {
        editor.Blur()
        editor.SetText("")
      }
    },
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
    const camp = contracts.Use<{ account: CampAccount | null; openAccount(): void }>("camp.smore.mcp.linkedin")
    const roster = contracts.Use("camp.teammates")
    const bundled = ctx.GetService("App").PluginOptions?.().campSharedLogin === true
    let integrated = bundled || !!roster.Get()
    function account() {
      try {
        const channel = camp.Get()
        if (!channel) {
          if (roster.Get()) integrated = true
          return integrated ? null : undefined
        }
        integrated = true
        const info = channel.account
        if (bundled && (typeof info?.sidebarRequest !== "function" || typeof info.result !== "function")) return null
        return info && text(info.profile) && text(info.workspaceId) ? info : null
      } catch { return null }
    }
    let active: ReturnType<typeof session> | undefined
    const editors = windowEditors(ctx)
    const localQueues = LocalQueues()
    let loading: Promise<void> | undefined
    let owner: Location | undefined
    let relay: ReturnType<typeof Relay> | undefined
    let signed = -1
    let heldBadge = 0
    let heldRevision = -1
    let holdUntil = 0
    let generation = 0
    let disposed = false
    let scope = ""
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
        if (typeof task !== "undefined") task.delay(rebindGrace / 1000, () => {
          if (!disposed && holdUntil && Date.now() >= holdUntil) {
            heldBadge = 0
            holdUntil = 0
            redraw()
          }
        })
      }
      team.badge(live ? live.state.badge : holdUntil && Date.now() < holdUntil ? heldBadge : 0)
      if (auth.phase !== "ready" || !server.IsLocal()) {
        team.setup({ state: "needs_setup", code: "signed_out", summary: "Sign in to S’more and choose a workspace in Settings → S’more account." })
      } else if (active?.state.senders.length) {
        team.setup({ state: "ready", code: "connected", summary: "LinkedIn sender connected.", workspaceId: auth.workspace })
      } else if (active?.state.busy) {
        team.setup({ state: "checking", code: "checking", summary: "Checking connected LinkedIn sender.", workspaceId: auth.workspace })
      } else {
        team.setup({ state: "needs_setup", code: "no_sender", summary: "Connect a LinkedIn sender in Ollie · LinkedIn (/smore-linkedin).", workspaceId: auth.workspace })
      }
      signal.Fire()
    }
    const auth = Grant(blueprint, ctx.GetService("Secrets"), ctx.GetService("Http"), loopback(ctx.GetService("Process")),
      url => ctx.GetService("System").OpenExternal(url), () => route(false), account, () => camp.Get()?.openAccount(), ctx.GetService("Store"))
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
        owner = undefined
        relay?.dispose()
        relay = undefined
        if (revision !== -1) {
          const valid = () => !disposed && auth.phase === "ready" && auth.revision === revision && server.IsLocal() && auth.aligned()
          const client = Contract(blueprint, Transport(auth, valid))
          relay = Relay(ctx, auth.workspace, client, valid, bind, detach, auth.scopes.includes("research:read"), auth.camp?.profile)
        }
      }
      if (owner && !owner.member?.()) owner = undefined
      const gate = !routed && auth.phase !== "ready" ? { directory: "", id: "" } : undefined
      const local: Location | undefined = server.IsLocal() && (!routed || routed.serverId === "local") ?
        owner ?? (routed?.directory ? routed : gate) : undefined
      if (local && auth.phase === "workspace" && auth.camp === undefined && !auth.message && !auth.workspace) {
        const client = Contract(blueprint, Transport(auth, () => !disposed && server.IsLocal()))
        void auth.discover(linkedInWorkspace, client.tools)
      }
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
        active = session(ctx, blueprint, auth, local, editors, localQueues, current, redraw, () => route(true))
        loading = active.load()
      }
      redraw()
    }
    function render(view: View, part: "panel" | "sidebar", props?: PanelProps) {
      signal.Version()
      if (active?.current()) return active.view(view, props)[part]()
      if (part === "sidebar") return null
      return ui.text("Open a local session to review LinkedIn outreach.", { color: Tokens(view.dark).secondary })
    }
    ctx.AddPanel({ id: "main", title: blueprint.name, description: blueprint.role, icon: "speech-bubble",
      width: tokens.panel.splitWidth, render: (view, props) => render(view, "panel", props), onClose: () => active?.close() })
    ctx.AddSlot({ id: "sidebar", at: "sidebar.section", order: 26, render: view => {
      roster.Generation?.()
      if (integrated || roster.Get()) return null
      return render(view, "sidebar")
    } })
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
    roster.Changed.Connect(() => { if (!disposed) { auth.rebind(); redraw() } })
    ctx.Disposing.Connect(() => { disposed = true; relay?.dispose(); active?.dispose(); team.dispose(); auth.dispose() })
    route(true)
    void auth.restore()
  })
}

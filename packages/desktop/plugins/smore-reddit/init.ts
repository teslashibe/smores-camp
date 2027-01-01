import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import { Grant, loopback, shortWorkspaceId, workspaceTitle, type CampAccount } from "./core/grant"
import { Contract, Refusal } from "./core/contract"
import { Transport, pollReceipt } from "./core/transport"
import { Guard, locked, skip, reconcile } from "./core/guard"
import { Ledger, merge } from "./core/ledger"
import { Tick } from "./core/tick"
import { Settings, allowed, titles, type Numeric } from "./core/settings"
import { Voice, examples, learn, suggest } from "./core/voice"
import { counts, emptyState, filters, fromTab, pages, searchHelp, tabName, visible, type Page } from "./core/visible"
import { Cache, checkingCaption, savedCaption } from "./core/cache"
import { Tokens, tokens, type Palette } from "./core/tokens"
import { FieldGuide } from "./core/fieldGuide"
import { SignInWeb } from "./core/signInWeb"
import { Debug, type Inspector } from "./core/debug"
import { Relay, type Target } from "./core/chat"
import type { Contract as API, Filter, Item, Lists, Sample, Teammate } from "./core/types"
import { blueprint } from "./blueprint"
import { accounts, connectedAccounts, draftPost, existingPost, liveRules, redditAdapter, restoreAccount, ReviewError, trackedPosts, type LiveRules } from "./adapter"
import {
  choosePostDraft, factsText, FlowError, getTopPosts, getWatching, postWorkflow, sendTime,
  setWatching, startPostDraft, subredditName, type Benchmarks, type RankedDraft, type Trends, type Trend,
} from "./flows"

type SetupCode = "signed_out" | "checking" | "no_sender" | "connected"
type SetupStatus = { state: "ready" | "needs_setup" | "checking"; code: SetupCode; summary: string; workspaceId?: string }
type Account = { connectionId: string; sender: string }
type Action = () => Promise<unknown> | void
type Review = { title: string; exact: string; notice?: string; accept: string; decide: (yes: boolean) => void }
type Workspace = { id: string; name?: string }
type Choice = { connectionId: string; sender: string }
const rebindGrace = 15000
const states: Record<Item["state"], string> = {
  pending: "New", checking: "Checking delivery", queued: "Queued", submitted: "Submitted", sent: "Replied", skipped: "Skipped", blocked: "Blocked",
}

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

type Guide = ReturnType<typeof FieldGuide>
type Controls = {
  t: Palette
  guide: Guide
  avatar: Guide["avatar"]
  button: (text: string, work: Action, primary?: boolean, disabled?: boolean) => UiNode
  note: Guide["note"]
  caption: Guide["caption"]
  title: Guide["title"]
  heading: Guide["heading"]
  row: (...nodes: (UiNode | null)[]) => UiNode
  card: (...nodes: (UiNode | null)[]) => UiNode
  field: (editor: Editor, label: string, placeholder: string, multiline?: boolean, keys?: string[]) => UiNode
  workspaceRows: (id: string, name?: string, fallback?: string) => (UiNode | null)[]
  empty: (title: string, text: string) => UiNode
}

function controls(t: Palette, busy: boolean, run: (work: Action) => void, guide: Guide): Controls {
  const { heading, title, note, caption } = guide
  const button = (text: string, work: Action, primary = false, disabled = false) => ui.button({
    text, variant: primary ? t.button.accent : t.button.normal, size: t.button.size,
    disabled: disabled || busy, onPress: () => { if (!disabled && !busy) run(work) },
  })
  const row = (...nodes: (UiNode | null)[]) => ui.row({ gap: t.space.s, align: "center", wrap: true, w: "full" }, nodes)
  const card = (...nodes: (UiNode | null)[]) => guide.card(undefined, nodes)
  const field = (editor: Editor, label: string, placeholder: string, multiline = false, keys?: string[]) => ui.col({ gap: t.space.xs, w: "full" }, [
    title(label), ui.field({ editor, label, placeholder, multiline, readOnly: busy, w: "full",
      minH: multiline ? t.panel.minEditorHeight : 34, keys }),
  ])
  const workspaceRows = (id: string, name?: string, fallback = "Camp workspace") => {
    const resolved = workspaceTitle(name) || workspaceTitle(id)
    const short = shortWorkspaceId(id)
    const detail = id && id !== resolved ? ui.text(`ID · ${short}`, { ...t.type.caption, color: t.secondary, tabular: true, help: id }) : null
    if (resolved) return [ui.text(resolved, { ...t.type.body, w: "full", color: t.text, wrap: true, selectable: true }), detail]
    if (id) return [ui.text(fallback, { ...t.type.body, w: "full", color: t.text, wrap: true, selectable: true }), detail]
    return []
  }
  const empty = (text: string, help: string) => ui.col({ key: "empty", w: "full", pad: t.space.l, gap: t.space.xs }, [title(text), note(help)])
  return { t, guide, avatar: guide.avatar, button, note, caption, title, heading, row, card, field, workspaceRows, empty }
}

export function accountSession(ctx: WindowContext, client: API, workspace: Workspace, at: { directory: string; id: string }, key: string, account: Account,
                         choices: () => Choice[], current: () => boolean, redraw: () => void, reload: (next?: Choice) => void) {
  const store = Ledger(ctx.GetService("Workspace"), blueprint.id, key, current)
  const dialog = ctx.GetService("Dialog")
  const layout = ctx.GetService("Layout")
  const system = ctx.GetService("System")
  const lists: Lists = { settings: Settings(blueprint), sources: [] }
  const cache = Cache<{ feed?: Trends; benchmarks?: Benchmarks }>(workspace.id, account.connectionId)
  let items: Item[] = []
  let samples: Sample[] = []
  let page: Page = "Trends"
  let filter: Filter = "New"
  let selected: Item | undefined
  let review: Review | undefined
  let failed = false
  let busy = true
  let message = ""
  let chargeNotice = ""
  let panelVersion = 0
  let actionVersion = 0
  const body = ctx.CreateEditor()
  const headline = ctx.CreateEditor()
  const prompt = ctx.CreateEditor()
  const points = ctx.CreateEditor()
  const personal = ctx.CreateEditor()
  const search = ctx.CreateEditor()
  const comment = ctx.CreateEditor()
  let poll: TaskHandle | undefined
  let switching = false
  const active = () => !failed && current()
  const api: API = {
    tools: client.tools,
    async call<T>(name: string, args: Record<string, unknown>, idempotency?: string) {
      try { return await client.call<T>(name, args, idempotency) }
      catch (problem) {
        if (problem instanceof Refusal && problem.code === "charge_pending" && active()) {
          chargeNotice = problem.message
          if (lists.settings.tickCadence) {
            lists.settings.tickCadence = 0
            tick.schedule()
            void save("lists").catch(storageError)
          }
          redraw()
        }
        throw problem
      }
    },
  }
  const workflow = postWorkflow(api, active)
  const open = () => active() && layout.PanelState("main") === "visible"
  const editing = () => open() && page === "Threads" && !!selected && !locked(selected) && !review
  const voice = Voice(ctx.GetService("Audio"), ctx.GetService("Server"), at.directory, editing, redraw)

  function storageError() {
    failed = true
    message = "Couldn’t save or verify your local data. Copy any unsaved text, then reload."
    review?.decide(false)
    if (current()) redraw()
  }
  async function save(kind: "queue" | "lists" | "voice" = "queue") {
    if (!active()) throw new Error()
    try {
      if (kind === "queue") await store.write(kind, items)
      else if (kind === "voice") await store.write(kind, samples)
      else await store.write(kind, lists)
    } catch (problem) {
      storageError()
      throw problem
    }
  }
  function error(problem: unknown) {
    if (!active()) return
    message = problem instanceof Refusal || problem instanceof ReviewError || problem instanceof FlowError ? problem.message :
      "Couldn’t verify this result. Check the account and try again."
    redraw()
  }
  async function run(work: Action, recording = false) {
    if (busy || !open() || (voice.recording && !recording)) return
    actionVersion = panelVersion
    busy = true
    message = ""
    redraw()
    try { await work() } catch (problem) { error(problem) }
    finally { busy = false; if (current()) redraw() }
  }
  function confirm(title: string, exact: string, accept: string, notice?: string) {
    const valid = () => open() && panelVersion === actionVersion
    if (!valid() || review) return Promise.resolve(false)
    return new Promise<boolean>(resolve => {
      function decide(yes: boolean) {
        if (review?.decide !== decide) return
        review = undefined
        resolve(yes && valid())
        if (current()) redraw()
      }
      review = { title, exact, notice, accept, decide }
      redraw()
    })
  }
  function close() {
    panelVersion++
    poll?.cancel()
    review?.decide(false)
    voice.cancel()
  }
  function navigate(next: Page) {
    if (next !== page) {
      selected = undefined
      poll?.cancel()
    }
    page = next
  }
  function select(item: Item) {
    switching = true
    selected = item
    page = item.fields.action === "reply" ? "Threads" : "Post"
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
    const title = item.fields.action === "post" ? headline.Text() : item.title
    if (item.body === body.Text() && item.title === title) return
    item.title = title
    item.body = body.Text()
    item.edited = true
    delete item.suggestion
    delete item.detail
    void save().catch(storageError)
    redraw()
  }
  search.Changed.Connect(() => { if (current()) redraw() })
  headline.Changed.Connect(edit)
  body.Changed.Connect(edit)
  body.KeyPressed.Connect(key => {
    if (key === "Escape") voice.cancel()
    else if (editing()) dictate()
  })
  for (const [name, editor] of [["prompt", prompt], ["points", points], ["personal", personal]] as const) {
    editor.Changed.Connect(() => {
      if (switching || !active() || !selected || locked(selected) || selected.fields.action !== "post" || review) return
      if (selected.fields[name] === editor.Text()) return
      selected.fields[name] = editor.Text()
      delete selected.fields.draftKey
      void save().catch(storageError)
    })
  }
  function dictate() {
    if (editing()) void run(async () => {
      try { await voice.toggle(body, lists.settings.microphone); edit() }
      catch { message = "Check your microphone and the local dictation plugin." }
    }, true)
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
    tick.schedule()
  }
  function preferences({ card, button, title, note, t }: Controls, disabled: boolean) {
    const settings = lists.settings
    return ui.col({ gap: t.space.m, w: "full" }, [
      card(
        title("Voice learning"),
        ui.row({ w: "full", align: "center", justify: "between", gap: t.space.s }, [
          ui.text("Learn from confirmed sends", { ...t.type.row, color: t.text, grow: 1, minW: 0, shrink: true, wrap: true }),
          ui.switch({
            key: "learning", label: "Learn from confirmed sends", checked: settings.learningEnabled, disabled,
            onChange: () => {
              if (disabled) return
              void run(() => {
                settings.learningEnabled = !settings.learningEnabled
                return save("lists")
              })
            },
          }),
        ]),
        note(`${samples.length} / ${settings.learningThreshold} confirmed replies`),
        note("After the threshold, recent confirmed replies help rank suggestions locally. Posts and unsent drafts are excluded."),
        button(`Learning threshold: ${settings.learningThreshold}`, () => configure("learningThreshold")),
      ),
      card(
        title("Checks and dictation"),
        note("Scheduled checks use workspace credits. Set the interval to 0 for manual checks."),
        button(`Minutes between checks: ${settings.tickCadence || "Manual"}`, () => configure("tickCadence")),
        button(`Max comments per check: ${settings.maxItemsPerTick}`, () => configure("maxItemsPerTick")),
        button("Choose microphone", async () => {
          const choice = await voice.choose(dialog, settings.microphone)
          if (choice == null || !active()) return
          settings.microphone = choice
          await save("lists")
        }),
      ),
    ])
  }

  async function refreshList() { workflow.updateList(await getWatching(api)) }
  async function changeList(action: "add" | "remove", name: string) {
    const list = await setWatching(api, action, name, text => confirm("Change watched subreddits?", text,
      action === "add" ? "Watch" : "Stop watching", "This changes the list for everyone in your S’more workspace."))
    if (list && active()) workflow.updateList(list)
  }
  async function searchSubreddits() {
    const name = await dialog.PromptAsync({ title: "Search subreddits" })
    if (name?.trim() && open()) await workflow.search(name)
  }
  function communities({ title, card, button, note, t }: Controls, disabled: boolean) {
    const { watching, results } = workflow
    const listRow = (key: string, label: string, action: UiNode | null) => ui.row({ key, w: "full", minW: 0, align: "center", gap: t.space.s }, [
      ui.text(label, { ...t.type.body, color: t.secondary, grow: 1, shrink: true, minW: 0, truncate: true, help: label }),
      action,
    ])
    return card(title("Watched subreddits"),
      note("Workspace owners and admins can change this list."),
      ui.row({ w: "full", align: "center", gap: t.space.s, wrap: true }, [
        button(watching ? "Refresh list" : "Load watched", refreshList, !watching),
        button("Search subreddits", searchSubreddits),
      ]),
      ...(results ?? []).map(r => listRow(`res:${r.name}`, `r/${r.name} · ${r.state}`,
        r.state === "invalid" || r.state === "watching" ? null : ui.button({
          text: "Watch", variant: "outline", size: "small", disabled,
          onPress: () => { if (!disabled) void run(() => changeList("add", r.name)) },
        }))),
      results?.length === 0 ? note("No matching subreddits.") : null,
      watching ? note(`${watching.subreddits.length} / ${watching.limit}${watching.partial ? " · partial list" : ""}`) : null,
      ...(watching?.subreddits ?? []).map(s => listRow(`watch:${s.name}`, `r/${s.name} · ${s.stage}`, ui.button({
        text: "Stop watching", variant: "ghost", size: "small", disabled,
        onPress: () => { if (!disabled) void run(() => changeList("remove", s.name)) },
      }))))
  }
  async function loadTrends(name: string) {
    const pending = workflow.browse(name, error)
    redraw()
    const { feed, benchmarks } = await pending
    const before = cache.saved(workflow.community)?.value
    const kept = { feed: feed ?? before?.feed, benchmarks: benchmarks ?? before?.benchmarks }
    if (kept.feed || kept.benchmarks) cache.keep(workflow.community, kept)
  }
  const browse = (name: string) => run(() => loadTrends(name))
  function communityRow(s: { name: string; status?: string | null; stage: string; delayed: boolean; eta_seconds: number | null },
                       community: string, c: Controls) {
    const live = s.name === community
    return ui.row({ key: `community:${s.name}`, w: "full", align: "center", gap: c.t.space.s }, [
      ui.col({ grow: 1, minW: 0, gap: c.t.space.xs }, [
        ui.text(`r/${s.name}`, { ...c.t.type.row, color: c.t.text, wrap: true }),
        c.note([s.status ?? s.stage, s.delayed ? "delayed" : "", s.eta_seconds ? `${s.eta_seconds}s` : ""].filter(Boolean).join(" · ")),
      ]),
      ui.button({ text: live ? "Showing" : "Browse", variant: live ? "ghost" : "outline", size: "small", disabled: live || busy,
        onPress: () => browse(s.name) }),
    ])
  }
  function trends(c: Controls, saved: boolean) {
    const { card, note, button, row, title } = c
    const { watching, community, feed, benchmarks: top } = workflow
    const cached = community ? cache.saved(community) : undefined
    const show = feed ?? cached?.value.feed
    const posts = top ?? cached?.value.benchmarks
    const section = (label: string, rows: Trend[]) => card(title(label),
      rows.length ? null : note("No results for this community."),
      ...rows.map(trend => card(title(trend.label), note(`${trend.status} · ${trend.detail}`),
        trend.context_untrusted ? note(trend.context_untrusted) : null,
        ...trend.examples_untrusted.map(note), button("Draft from trend", () => compose("self", trend)))))
    const empty = !show && !posts && !busy && !saved
    return ui.col({ gap: c.t.space.m, w: "full" }, [
      card(title("Choose a community"),
        note("Load a watched subreddit to see its trends and top posts. Text from Reddit is third-party data."),
        row(button(watching ? "Refresh list" : "Load watched", refreshList, !watching),
          button("Manage list", () => navigate("Settings"))),
        watching?.subreddits.length === 0 ? note("Search for a subreddit in Settings to start watching it.") : null,
        ...(watching?.subreddits ?? []).map(s => communityRow(s, community, c))),
      community ? row(title(`r/${community}`), button("Refresh trends", () => loadTrends(community)),
        button("New post", () => compose("self"), true)) : null,
      posts ? card(title(`Top 10% benchmarks${posts.partial ? " · partial" : ""}`), note(posts.as_of),
        posts.best_window ? note(`${posts.best_window.label} · ${posts.best_window.from}–${posts.best_window.to} UTC · ${posts.best_window.lift}× lift`) :
          note("No best posting window yet."),
        ...posts.formats.map(f => note(`${f.label} · ${f.lift}× lift · ${f.posts} posts`)),
        posts.next ? note(posts.next) : null) : null,
      show ? note(`Trends updated ${show.built_at}`) : null,
      show ? section("Signals", show.signals) : null,
      show ? section("Pain points", show.painPoints) : null,
      show ? section("Solution requests", show.requests) : null,
      posts ? card(title("Community rules · third-party text"),
        note(`AI policy: ${posts.ai_policy.status.replace(/_/g, " ")}`), posts.ai_policy.rule_untrusted ? note(posts.ai_policy.rule_untrusted) : null,
        ...posts.rules_untrusted.map(note)) : null,
      ...(posts?.top_posts ?? []).map(p => card(title(p.title_untrusted), note(p.excerpt_untrusted),
        note(`${p.posted_on} · ${p.media} · ${p.score_36h} points · ${p.commenters_36h} commenters`))),
      empty ? c.empty(community ? "No trends for this community yet" : "Choose a community",
        community ? "Refresh trends to load its signals, pain points and top posts." : "Browse a watched subreddit to see what it is talking about.") : null,
    ])
  }

  async function inspect(item: Item) {
    const before = workflow.snapshot(item)
    const value = await liveRules(api, item)
    if (before === workflow.snapshot(item)) workflow.reviewed(item, value)
  }
  async function compose(kind: "self" | "link", trend?: Trend, staged?: { subreddit: string; topic: string; key: string }) {
    const name = staged?.subreddit ?? trend?.subreddit ?? (workflow.community || await dialog.PromptAsync({ title: "Subreddit name", body: "For example, r/gardening" }))
    if (!name || !open()) return
    const subreddit = subredditName(name)
    const id = `post:${system.RandomId()}`
    const item: Item = { id, title: "", body: "", context: "", state: "pending", timestamp: Date.now(),
      fields: { ...account, subreddit, kind, action: "post", learn: "false", postAt: "", flairId: "", flairText: "",
        prompt: trend ? `Community topic: ${trend.label}` : staged ? `Community topic: ${staged.topic}` : "",
        ...(staged ? { draftKey: staged.key } : {}) } }
    items.unshift(item)
    select(item)
    await save()
    await inspect(item)
  }
  async function schedule(item: Item) {
    const value = await dialog.PromptAsync({ title: "Schedule post", initial: item.fields.postAt,
      body: "Use a future time with a zone, e.g. 2030-01-02T18:00:00Z. Leave blank for immediate posting." })
    if (value == null || !open() || locked(item)) return
    item.fields.postAt = sendTime(value)
    await targetChanged(item)
  }
  async function flair(item: Item, live: LiveRules) {
    const choice = await dialog.SelectAsync({ title: "Post flair", value: item.fields.flairId,
      options: [{ value: "", label: "No flair" }, ...live.flairs.map(f => ({ value: f.id, label: f.text || f.id }))] })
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
  const writing = new Set<string>()
  async function writePost(item: Item, input = { prompt: prompt.Text(), points: lines(points), personal: lines(personal) }) {
    writing.add(item.id)
    try { await draftItem(item, input) } finally { writing.delete(item.id) }
  }
  async function draftItem(item: Item, input: { prompt: string; points: string[]; personal: string[] }) {
    const { subreddit } = item.fields
    const top = await getTopPosts(api, subreddit)
    if (!active() || locked(item)) return
    const key = item.fields.draftKey ?? `draft:${system.RandomId()}`
    const job = await startPostDraft(api, {
      subreddit, key, benchmarks: top, prompt: input.prompt,
      points: input.points, authorSpecifics: input.personal,
    }, async (client, args) => {
      item.fields.draftKey = key
      await save()
      return draftPost(client, args)
    }, async (notice: string) => item === selected && !!await confirm("Review the AI policy", notice, "Rules allow this"))
    if (!job || !active()) return
    delete item.fields.draftKey
    item.fields.job = JSON.stringify(job)
    await save()
    if (open() && item === selected) await readDraft(item)
  }
  function lines(editor: Editor) {
    return editor.Text().split(/\r?\n/).map(s => s.trim()).filter(Boolean)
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
  function composer(item: Item, c: Controls) {
    const { card, button, row, note, title, field, t } = c
    const f = item.fields
    const cached = workflow.review(item)
    const live = cached?.value
    const draft = workflow.draft(item)
    const ranked = draft?.ranking
    const link = f.kind === "link"
    const draftButton = (label: string, work: Action, primary = false, disabled = false) =>
      ui.button({ key: `draft:${item.id}`, text: label, variant: primary ? t.button.accent : t.button.normal, size: t.button.size,
        disabled: disabled || busy || failed, onPress: () => { if (!disabled && !busy && !failed) run(work) } })
    return ui.col({ w: "full", gap: t.space.m }, [
      ui.row({ key: "back-button", w: "full", align: "center", gap: t.space.s }, [
        ui.button({ text: "Back", icon: "arrow-left", variant: "ghost", size: t.button.size, disabled: busy || failed,
          onPress: () => { if (!busy && !failed) { selected = undefined; poll?.cancel(); redraw() } } }),
        title(`${link ? "Link" : "Text"} post · r/${f.subreddit}`),
      ]),
      locked(item) ? delivery(item, c) : ui.col({ w: "full", gap: t.space.m }, [
        card(field(headline, "Title", "Write a title…"),
          field(body, link ? "Link URL" : "Post text", link ? "https://…" : "Write your post…", !link),
          note(`When: ${f.postAt || "Now"} · Flair: ${f.flairText || f.flairId || "none"}`),
          row(button(f.postAt ? "Change time" : "Set time", () => schedule(item)),
            live ? button(live.flairRequired ? "Choose required flair" : "Choose flair", () => flair(item, live)) : null),
          row(button("Check live rules", () => inspect(item)),
            button("Review post", () => send(item), true, !item.title.trim() || !item.body.trim()))),
        live ? card(title("Live rules"), note(`Checked ${live.observedAt}`),
          cached!.stale ? note("The draft has changed. Check again to update the results.") : null,
          note(live.summary)) : null,
        item.detail ? note(item.detail) : null,
        f.choice ? null : !f.job ? card(title("Write with Ember"),
          note(link ? "Choose a suggested title and keep your link." : "Ember uses your topic and facts to write three options."),
          field(prompt, "Topic", "What do you want to share?"),
          field(points, "Facts · 2–8 lines", "One point per line, including evidence", true),
          field(personal, "Your experience · 1–8 lines", "Include only details you can verify", true),
          draftButton("Draft with Ember", () => writePost(item), true)) :
          !draft ? draftButton("Check draft", () => readDraft(item)) : !ranked ? draftButton("Rank options", () => workflow.rank(item)) :
          card(title(link ? "Link titles ranked by Viral Score" : "Ranked by Viral Score"), note(ranked.fact_check.how),
            link ? note("Only the title is scored. The checks cover Ember’s full draft. Your URL stays unchanged.") : null,
            ...ranked.notes.map(note), ...ranked.rules_to_check_untrusted.map(note),
            ...ranked.options.map(o => card(title(`${o.option} · ${o.lift}× lift · Percentile ${o.pct}`),
              note(`Scored for ${o.scored_for}`), title(o.title), link ? null : note(o.body), note(factsText(o)),
              button(`Choose ${o.option}`, () => choose(item, ranked, o.option), false, !!ranked.choice && ranked.choice.option !== o.option)))),
      ]),
    ])
  }
  function draftRow(item: Item, c: Controls) {
    const { t } = c
    const { title, note, caption } = c
    return ui.row({
      key: `draft:${item.id}`, role: "button", label: `Open ${item.title || "untitled post"}`, focusable: true, w: "full",
      pad: t.space.m, gap: t.space.m, radius: t.radius.m, fill: t.raised, hover: t.highlight,
      onPress: () => { if (!busy && !failed) void run(() => openDraft(item)) },
    }, [
      c.avatar(`r/${item.fields.subreddit}`),
      ui.col({ grow: 1, minW: 0, gap: t.space.xs }, [
        title(item.title || item.fields.prompt || "Untitled"),
        note(`r/${item.fields.subreddit}${item.fields.postAt ? ` · ${item.fields.postAt}` : ""}`),
        caption(states[item.state]),
      ]),
      ui.icon("arrow-right", { size: t.size.m, color: t.secondary }),
    ])
  }
  async function openDraft(item: Item) {
    select(item)
    redraw()
    if (!locked(item) && !workflow.review(item)) await inspect(item)
  }
  function posts(c: Controls, split: boolean) {
    const { t, guide } = c
    if (selected && !split) return composer(selected, c)
    const { note, title, row, button, empty } = c
    const { community } = workflow
    const drafts = visible(items.filter(i => i.fields.action === "post"), "All", search.Text())
    const emptyView = emptyState("Posts", search.Text(), "All", true)
    const list = ui.col({ key: `drafts:${community}`, w: split ? t.panel.listWidth : "full", ...(split ? { h: "full" as const } : {}),
      minH: 0, scrollY: split, gap: split ? t.space.xs : t.space.m, pad: split ? t.space.s : 0, ...(split ? guide.frame : {}) }, [
      row(title(community ? `Post to r/${community}` : "Start a post"),
        button("Text post", () => compose("self"), true), button("Link post", () => compose("link"))),
      note(community ? "Choose a different community in Trends." : "Enter a subreddit or select one in Trends."),
      ...drafts.map(item => draftRow(item, c)),
      !drafts.length ? empty(emptyView.title, emptyView.note) : null,
    ])
    if (!split) return list
    return ui.row({ w: "full", grow: 1, minH: 0, gap: t.space.l }, [
      list,
      ui.col({ key: selected?.id ?? "draft-detail", grow: 1, minW: 0, h: "full", minH: 0, scrollY: true, pad: t.space.l, ...guide.frame }, [
        selected ? composer(selected, c) : note("Select a draft to keep writing, or start a new post."),
      ]),
    ])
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
    const action = item.fields.action === "reply" ? "Send reply" : item.fields.postAt ? "Schedule post" : "Publish post"
    const problem = await guard.send(item, lists.settings, async (_, parts) => {
      if (!await confirm(`${action}?`, parts.exact, action, parts.notice)) return false
      if (item.fields.postAt) sendTime(item.fields.postAt)
      return true
    })
    if (problem) message = problem
    else if (active() && item.approval) await check(item, item.fields.postAt ? 1 : 4)
  }

  function delivery(item: Item, { note, card, title, button }: Controls) {
    return card(title(item.state === "checking" ? "Checking delivery" : states[item.state]),
      item.detail ? note(item.detail) : null,
      item.approval ? note(item.approval.preview) : note(item.body),
      item.receiptId ? note(`Receipt: ${item.receiptId}`) : null,
      item.state === "checking" ? note("Delivery is uncertain. This draft is locked to prevent another send.") : null,
      item.receiptId && ["checking", "queued", "submitted"].includes(item.state) ?
        button("Check receipt", () => check(item)) : null)
  }

  function reply(item: Item, c: Controls) {
    const { card, note, title, button, row, field, t } = c
    return card(ui.row({ key: "back-button", w: "full", align: "center", gap: t.space.s }, [
      ui.button({ text: "Back", icon: "arrow-left", variant: "ghost", size: t.button.size, disabled: busy || failed,
        onPress: () => { if (!busy && !failed) { selected = undefined; redraw() } } }),
      title(item.title),
    ]),
      note("Reddit comment · third-party text"), note(item.context),
      locked(item) ? delivery(item, c) : ui.col({ key: "reply-controls", gap: t.space.s, w: "full" }, [
        field(body, "Your reply", "Write or dictate a reply…", true, ["Mod+Alt+M", "Escape"]),
        item.detail ? note(item.detail) : null,
        row(ui.button({ text: voice.recording ? "Stop dictation" : "Dictate", icon: voice.recording ? "stop" : "mic",
          variant: "outline", size: "small", disabled: busy, onPress: dictate }),
          button(item.suggestion ? "Check suggestion" : "Draft with Ember", () => replySuggestion(item)),
          button("Skip", async () => { skip(item); await save(); selected = undefined; redraw() })),
        button("Review reply", () => send(item), true, !item.body.trim()),
      ]))
  }

  const tracked = () => trackedPosts(items)
  async function track() {
    const raw = await dialog.PromptAsync({ title: "Track an existing post",
      body: `Enter the subreddit and post ID for a post by u/${account.sender}, e.g. r/gardening t3_abc123.` })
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
    message = "Post added. Use Check now to load comments."
  }
  function trackedCards({ card, title, note }: Controls) {
    return tracked().map(post => {
      const saved = items.find(i => i.fields.action !== "reply" && i.fields.postFullname === post.postFullname)
      return card(title(post.title || post.postFullname), note(`r/${post.subreddit} · ${post.postFullname}`),
        note(saved?.fields.metrics ?? "No readings yet."))
    })
  }
  const adapter = redditAdapter({
    tracked, queue: () => items,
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
  const replies = () => items.filter(item => item.fields.action === "reply")
  const unread = () => replies().filter(item => item.state === "pending").length
  const guard = Guard(api, adapter, () => saveDelivery(selected), active)
  const tick = Tick(api, { ...adapter, async discover(client, options) {
    for (const item of items) {
      if (!active()) return []
      if (item.receiptId && !(Date.parse(item.fields.postAt) > Date.now())) await check(item, 1)
    }
    return adapter.discover(client, options)
  } }, lists, active, async rows => {
    items = merge(items, rows)
    await save()
    if (active()) redraw()
  }, task.delay, error)

  async function saveDelivery(item?: Item) {
    await save()
    if (!active()) return
    if (item?.fields.action === "reply" && learn(samples, item, lists.settings)) await save("voice")
  }
  async function load() {
    try {
      const saved = await store.read("lists", lists)
      lists.settings = Settings(blueprint, saved.settings)
      lists.settings.channel = { ...account }
      lists.sources = saved.sources
      items = await store.read("queue", [])
      if (items.some(i => i.fields.connectionId !== account.connectionId || i.fields.sender !== account.sender ||
        !["track", "post", "reply"].includes(i.fields.action) || !Number.isFinite(new Date(i.timestamp).getTime()))) throw new Error()
      samples = await store.read("voice", [])
      const sent = new Map(replies().filter(i => i.state === "sent" && i.approval && i.receiptId)
        .map(i => [i.approval!.key, i.body]))
      if (samples.some(s => sent.get(s.key) !== s.body)) throw new Error()
      if (active()) tick.schedule()
    } catch { storageError() }
    finally { busy = false; if (current()) redraw() }
  }

  function commentRow(item: Item, c: Controls) {
    const { t } = c
    const author = item.fields.author || "Commenter"
    const preview = item.context.split("\n\n").slice(1).join("\n\n") || item.context
    return ui.row({
      key: `comment:${item.id}`, role: "button", label: `Open ${item.title}`, focusable: true, w: "full",
      pad: t.space.m, gap: t.space.m, radius: t.radius.m, fill: t.raised, hover: t.highlight,
      onPress: () => { if (!busy && !failed) { select(item); redraw() } },
    }, [
      c.avatar(author, true),
      ui.col({ grow: 1, minW: 0, gap: t.space.xs }, [
        ui.text(`u/${author} · r/${item.fields.subreddit}`, { ...t.type.row, color: t.text, wrap: true }),
        ui.text(preview, { ...t.type.body, color: t.secondary, wrap: true, maxLines: 2 }),
        c.caption(`${formatStamp(item.timestamp)} · ${states[item.state]}`),
      ]),
      ui.icon("arrow-right", { size: t.size.m, color: t.secondary }),
    ])
  }
  function threads(c: Controls, disabled: boolean, split: boolean) {
    const { row, button, note, empty, guide, t } = c
    if (selected && !split) return reply(selected, c)
    const query = search.Text()
    const all = replies()
    const queue = visible(all, filter, query)
    const emptyView = emptyState("Threads", query, filter, true)
    const tally = Object.fromEntries(filters.map(id => [id, visible(all, id, query).length]))
    const list = ui.col({ key: `comments:${filter}`, w: split ? t.panel.listWidth : "full", ...(split ? { h: "full" as const } : {}),
      minH: 0, scrollY: split, gap: split ? t.space.xs : t.space.m, pad: split ? t.space.s : 0, ...(split ? guide.frame : {}) }, [
      ui.row({ key: "action-bar", w: "full", align: "center", gap: t.space.s, wrap: true }, [
        button("Check now", () => tick.now(), true), button("Track a post", track)]),
      ...trackedCards(c),
      guide.tabs("filter", "Comment status", filters.map(id => ({ id, label: id, count: tally[id] })), filter, disabled, id => {
        if (filters.includes(id as Filter)) { filter = id as Filter; redraw() }
      }),
      note("Newest first · Reddit text is third-party data."),
      ...queue.map(item => commentRow(item, c)),
      !queue.length ? empty(emptyView.title, emptyView.note) : null,
    ])
    if (!split) return list
    return ui.row({ w: "full", grow: 1, minH: 0, gap: t.space.l }, [
      list,
      ui.col({ key: selected?.id ?? "comment-detail", grow: 1, minW: 0, h: "full", minH: 0, scrollY: true, pad: t.space.l, ...guide.frame }, [
        selected ? reply(selected, c) : note("Select a comment to read the thread and write a reply."),
      ]),
    ])
  }
  function confirmation(choice: Review, c: Controls) {
    const { t } = c
    return ui.frame({
      key: "review", direction: "col", keys: ["Escape"], onKey: () => choice.decide(false),
      role: "region", label: choice.title, grow: 1, minH: 0, w: "full", fill: t.surface, pad: t.space.l, gap: t.space.m,
    }, [
      c.heading(choice.title),
      ui.col({ w: "full", grow: 1, minH: 0, scrollY: true, gap: t.space.m }, [
        choice.notice ? c.card(c.note(choice.notice)) : null,
        c.card(ui.text(choice.exact, { ...t.type.body, w: "full", color: t.text, wrap: true, selectable: true })),
      ]),
      c.row(c.button("Cancel", () => choice.decide(false)), ui.button({
        text: choice.accept, variant: t.button.accent, size: t.button.size, onPress: () => choice.decide(true),
      })),
    ])
  }

  async function pickAccount(id: string) {
    const next = choices().find(a => a.connectionId === id)
    if (next && (account.connectionId !== next.connectionId || account.sender !== next.sender)) reload(next)
  }
  function accountSelect(disabled: boolean, full: boolean, c: Controls, props?: PanelProps) {
    const { t } = c
    return ui.select({
      key: "account-select", label: "Reddit account", w: full ? "full" : Math.min(220, Math.floor((props?.width ?? t.panel.width) * 0.45)),
      value: account.connectionId, placeholder: "Choose a Reddit account",
      options: choices().map(a => ({ value: a.connectionId, label: `u/${a.sender}` })), disabled,
      onChange: event => { if (!disabled && event.value) void pickAccount(event.value) },
    })
  }
  function content(view: View, props: PanelProps | undefined, paused: boolean, banner: UiNode | null, signOut: UiNode, inspector?: Inspector): UiNode {
    const t = Tokens(view.dark)
    const disabled = busy || paused || voice.recording || failed
    const guide = FieldGuide(ui, t, props, url => system.OpenExternal(url), undefined, inspector?.pick)
    const c = controls(t, disabled, run, guide)
    if (review) return confirmation(review, c)
    const notice = (text: string) => ui.col({ role: "status", fill: t.banner.bg, radius: t.radius.s, pad: t.space.s, w: "full" }, [
      ui.text(text, { ...t.type.body, color: t.banner.fg, wrap: true, selectable: true }),
    ])
    const tally = counts(replies(), items.filter(i => i.fields.action === "post"))
    const cached = workflow.community ? cache.saved(workflow.community) : undefined
    const saved = page === "Trends" && !!cached && (!workflow.feed || !workflow.benchmarks)
    const width = props?.width ?? t.panel.width
    const split = width >= t.panel.splitAt
    const heading = page === "Trends" ? "Trends" : page === "Post" ? "Drafts" : page === "Threads" ? "Comments" : "Settings"
    const subtitle = page === "Trends" ? "What your communities are talking about" : page === "Post" ? "Posts you are writing" :
      page === "Threads" ? "New comments on your tracked posts" : "Preferences and watched subreddits"
    const picker = ui.col({ ...guide.frame, radius: t.radius.m, px: t.space.xs, minH: 36, justify: "center", w: "full" }, [accountSelect(disabled, false, c, props)])
    const body = page === "Trends" ? trends(c, saved) : page === "Threads" ? threads(c, disabled, split) : page === "Post" ? posts(c, split) :
      ui.col({ gap: t.space.m, w: "full" }, [
        c.card(c.title("Reddit account"), accountSelect(disabled, true, c, props),
          c.note("Choose the account to post and reply from. Drafts stay with the account that wrote them.")),
        c.card(c.title("S’more workspace"), ...c.workspaceRows(workspace.id, workspace.name, "Connected workspace"), signOut),
        preferences(c, disabled),
        communities(c, disabled),
      ])
    return ui.col({ key: "panel", grow: 1, minH: 0, w: "full", fill: t.surface, gap: t.space.m, pad: t.space.l }, [
      guide.navigation("Reddit views", pages.map(id => ({ id: tabName(id), label: tabName(id), count: tally[id] || undefined })),
        tabName(page), disabled, id => { const next = fromTab(id); if (next) { navigate(next); redraw() } }, width),
      ui.row({ key: `heading:${page}`, w: "full", gap: t.space.s, align: "center", justify: "between", wrap: true }, [
        ui.col({ grow: 1, minW: 112, gap: t.space.xs }, [c.heading(heading), c.note(subtitle)]),
        inspector?.toggle ?? null,
      ]),
      page !== "Settings" && choices().length > 1 ? picker : null,
      saved ? c.caption(busy ? checkingCaption : savedCaption) : null,
      page === "Threads" || page === "Post" ? guide.search(search, searchHelp, true) : null,
      chargeNotice && chargeNotice !== message ? c.card(c.note(chargeNotice)) : null,
      banner,
      message ? ui.col({ key: "session-message", w: "full", gap: t.space.xs }, [
        notice(message),
        failed ? c.button("Reload", () => reload()) : null,
      ]) : null,
      busy ? c.caption("Working…") : null,
      !split || page === "Trends" || page === "Settings" ?
        ui.col({ key: `page:${page}`, scrollY: true, grow: 1, minH: 0, w: "full" }, [body]) :
        ui.col({ key: `page:${page}`, grow: 1, minH: 0, w: "full" }, [body]),
    ])
  }
  function target(): Target {
    return {
      current: () => active(),
      async stagePost(args) {
        if (!active()) throw new Refusal("signed_out")
        const id = `post:${system.RandomId()}`
        const item: Item = { id, title: "", body: "", context: "Drafted in Rufus’s chat. Review the facts before posting.", state: "pending", timestamp: Date.now(),
          fields: { ...account, subreddit: args.subreddit, kind: "self", action: "post", learn: "false", postAt: "", flairId: "", flairText: "",
            prompt: `Community topic: ${args.topic}`, points: args.points.join("\n"), personal: args.authorSpecifics.join("\n"), draftKey: args.key } }
        items.unshift(item)
        await save()
        if (active()) redraw()
        void writePost(item, { prompt: item.fields.prompt, points: args.points, personal: args.authorSpecifics }).catch(error)
        return id
      },
      async stageReply(args) {
        if (!active()) throw new Refusal("signed_out")
        const post = tracked().find(p => p.postFullname === args.postFullname && p.subreddit === args.subreddit)
        if (!post) throw new Refusal("invalid_response")
        const found = items.find(i => i.id === args.commentFullname)
        if (found && (found.fields.postFullname !== args.postFullname || (locked(found) && found.state !== "skipped"))) throw new Refusal("invalid_response")
        if (found) {
          found.state = "pending"
          found.body = args.body
          found.title = `Reply to a comment in r/${args.subreddit}`
          found.detail = "Drafted in Rufus’s chat. Open the thread to read the comment before sending."
          delete found.fields.draftKey
        } else {
          items.unshift({ id: args.commentFullname, title: `Reply to a comment in r/${args.subreddit}`,
            context: "Drafted in Rufus’s chat. Open the thread to read the comment before sending.",
            state: "pending", body: args.body, timestamp: Date.now(),
            fields: { ...account, subreddit: args.subreddit, postFullname: args.postFullname, action: "reply" } })
        }
        await save()
        if (active()) redraw()
        return args.commentFullname
      },
      async checkDraft(id) {
        const item = items.find(i => i.id === id)
        if (!item || locked(item)) return ""
        const done = () => item.fields.action === "reply" || !!item.fields.choice || !!workflow.draft(item)
        if (done()) return "ready"
        if (!item.fields.job) return writing.has(id) ? "writing" : "failed"
        const next = await workflow.read(item)
        if (!active()) return ""
        await save()
        redraw()
        return done() ? "ready" : next.state
      },
    }
  }
  return { load, content, close, target, unread, editing, dictate,
    get page() { return page }, reviewing: () => !!review, recording: () => voice.recording,
    busy: () => busy || voice.recording, dispose() { tick.dispose(); close() } }
}

export default plugin.defineWindow(ctx => {
  const sessions = ctx.GetService("Sessions")
  const layout = ctx.GetService("Layout")
  const server = ctx.GetService("Server")
  const dialog = ctx.GetService("Dialog")
  const signal = ctx.CreateSignal<[]>()
  const contracts = ctx.GetService("Contracts")
  const roster = contracts.Use<Team>("camp.teammates")
  const camp = contracts.Use<{
    account: (CampAccount & { label?: string; workspace?: { name?: string } }) | null
    workspaceName?: string
    workspace?: { name?: string }
    openAccount(): void
  }>("camp.smore.mcp.reddit")
  let integrated = ctx.GetService("App").PluginOptions?.().campSharedLogin === true || !!roster.Get()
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
  const here = { directory: "", id: "" }
  const comment = ctx.CreateEditor()
  const signIn = SignInWeb(ctx, ui, () => !disposed && auth.phase !== "ready", () => redraw())
  let debug: ReturnType<typeof Debug> | undefined
  let session: ReturnType<typeof accountSession> | undefined
  let selection: ReturnType<typeof Ledger> | undefined
  let api: API
  let account: Account | undefined
  let choices: Choice[] = []
  let accountState: "checking" | "ready" | "needs_setup" = "checking"
  let checkedRevision = -1
  let accountProbe = 0
  let restoring = true
  let generation = 0
  let scope = ""
  let disposed = false
  let busy = false
  let message = ""
  let holdUntil = 0
  let relayUntil = 0
  let held = 0
  let relay: ReturnType<typeof Relay> | undefined
  let signed = -1
  let loading: Promise<void> | undefined
  let owner: { directory: string; id: string; member: () => boolean } | undefined
  const auth = Grant(blueprint, ctx.GetService("Secrets"), ctx.GetService("Http"), loopback(ctx.GetService("Process")),
    url => ctx.GetService("System").OpenExternal(url), () => route(), campAccount, () => camp.Get()?.openAccount())
  const workspace = (): Workspace => ({ id: auth.workspace, ...(auth.workspaceName ? { name: auth.workspaceName } : {}) })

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
    if (revision !== signed) rebind(revision)
    const live = session && ready() ? session.unread() : undefined
    if (live !== undefined) {
      held = live
      holdUntil = 0
    } else if (held && !holdUntil) {
      holdUntil = Date.now() + rebindGrace
      task.delay(rebindGrace / 1000, () => {
        if (!disposed && holdUntil && Date.now() >= holdUntil) { held = 0; holdUntil = 0; redraw() }
      })
    }
    team.badge(live ?? (holdUntil && Date.now() < holdUntil ? held : 0))
    team.setup(currentSetup())
    signal.Fire()
  }
  function detached() {
    relayUntil = Date.now() + rebindGrace
    task.delay(rebindGrace / 1000, () => {
      if (!disposed && relayUntil && Date.now() >= relayUntil) { relayUntil = 0; redraw() }
    })
    if (owner) { owner = undefined; route(true) } else redraw()
  }
  function attached() { if (relayUntil) { relayUntil = 0; redraw() } }
  function rebind(revision: number) {
    signed = revision
    owner = undefined
    holdUntil = 0
    relay?.dispose()
    relay = undefined
    if (revision === -1) return
    const valid = () => !disposed && auth.phase === "ready" && auth.revision === revision && server.IsLocal() && auth.aligned()
    const client = Contract(blueprint, Transport(auth, valid))
    relay = Relay(ctx, auth.workspace, client, valid, auth.camp?.profile, bind, detached, attached)
  }
  async function bind(directory: string, id: string, member: () => boolean, discovery: boolean) {
    if (!member()) return
    if (!owner || owner.directory !== directory || owner.id !== id || !owner.member()) {
      owner = { directory, id, member }
      route(true)
    }
    if (discovery) await loading
    if (member() && owner && session && locationKey(owner) === scope) return session.target()
    return undefined
  }
  function locationKey(at: { directory: string; id: string }) {
    return JSON.stringify([at.directory, at.id, auth.phase === "ready" ? auth.workspace : ""])
  }
  function syncAccounts() {
    if (auth.phase !== "ready" || !server.IsLocal()) {
      accountProbe++
      checkedRevision = -1
      accountState = "checking"
      choices = []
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
    void connectedAccounts(checkApi, valid, seconds => task.wait(seconds)).then(async connected => {
      if (!valid()) return
      if (connected === undefined) checkedRevision = -1
      accountState = (connected ?? !!account) ? "ready" : "needs_setup"
      if (connected) {
        const list = await accounts(checkApi).catch(() => [])
        if (!valid()) return
        choices = list
      }
      redraw()
    })
  }
  function local() {
    if (owner) return owner.member() ? locationKey(owner) : ""
    const now = sessions.Routed()
    if (!now?.directory || !server.IsLocal() || now.serverId !== "local") return ""
    return JSON.stringify([now.directory, now.id, auth.phase === "ready" ? auth.workspace : ""])
  }
  function ready() { return !disposed && !!scope && scope === local() }
  function route(force = false) {
    if (disposed) return
    syncAccounts()
    const next = local()
    if (!force && next === scope) return redraw()
    scope = next
    const id = ++generation
    session?.dispose()
    session = undefined
    account = undefined
    selection = undefined
    loading = undefined
    busy = false
    message = ""
    const at = owner ?? sessions.Routed()
    here.directory = at?.directory ?? ""
    here.id = at?.id ?? ""
    if (next && at?.directory) {
      const current = () => generation === id && ready()
      api = Contract(blueprint, Transport(auth, current))
      if (auth.phase === "ready") {
        const pref = Ledger(ctx.GetService("Workspace"), blueprint.id, next, current)
        selection = pref
        busy = true
        const restore = async () => {
          const saved = await pref.read("lists", { settings: Settings(blueprint), sources: [] })
          if (!current()) return
          const settings = Settings(blueprint, saved.settings)
          let restored: Account | undefined
          try { restored = await restoreAccount(api, settings.channel, current) } catch { restored = undefined }
          if (!current()) return
          if (!restored && settings.channel.connectionId && settings.channel.sender) {
            restored = { connectionId: settings.channel.connectionId, sender: settings.channel.sender }
          }
          if (!restored) return
          if (settings.channel.connectionId !== restored.connectionId || settings.channel.sender !== restored.sender) {
            settings.channel = { sender: restored.sender, connectionId: restored.connectionId }
            await pref.write("lists", { settings, sources: saved.sources })
            if (!current()) return
          }
          account = restored
          session = accountSession(ctx, api, workspace(), { directory: at.directory, id: at.id }, JSON.stringify([next, restored.connectionId, restored.sender]),
            restored, () => choices, current, redraw, reload)
          void session.load()
        }
        loading = restore().catch(() => { if (current()) message = "Couldn’t read this session’s account. Reload to try again." })
          .finally(() => { if (current()) { busy = false; redraw() } })
      }
    }
    redraw()
  }

  async function run(action: Action) {
    if (busy || !ready() || session?.busy()) return
    const id = generation
    busy = true
    message = ""
    redraw()
    try { await action() }
    catch (error) {
      if (id === generation) message = error instanceof Refusal ? error.message : "Couldn’t load your account. Reload to try again."
    } finally {
      if (id === generation) { busy = false; redraw() }
    }
  }

  function gate(guide: Guide) {
    const action = (key: string, text: string, onPress: () => void, primary = false, disabled = false) => guide.authButton(key, text, onPress, primary, disabled)
    const disabled = busy
    if (auth.removalFailed) return guide.signInPage({
      key: "removal", title: "Saved sign-in still present", lede: auth.message || "Remove the saved credentials before continuing.",
      actions: [action("cancel", "Retry removal", auth.signOut, true)],
    })
    if (auth.phase === "waiting") return guide.signInPage({
      key: "waiting", step: 2, title: "Finish sign-in in your browser",
      lede: auth.message || "Approve access to your workspace, then return here",
      actions: [
        action("reopen", "Open again", auth.reopen, true, !auth.waiting),
        action("paste", "Paste return address", async () => {
          const url = await dialog.PromptAsync({ title: "Paste the complete return address", secret: true })
          if (url && ready()) await auth.accept(url)
        }, false, !auth.waiting),
        action("cancel", "Cancel", auth.cancel),
      ],
    })
    const client = () => Contract(blueprint, Transport(auth, () => !disposed && server.IsLocal()))
    if (auth.phase === "workspace" && !auth.camp) return guide.signInPage({
      key: "workspace", step: 3,
      title: auth.message ? "Workspace unavailable" : "Checking your workspace…",
      lede: auth.message || "Verifying the workspace you approved in S’more",
      actions: [auth.message ? action("choose", "Try again", async () => {
        const value = await dialog.PromptAsync({ title: "Workspace ID", body: "Copy the approved workspace’s ID from S’more Settings → General." })
        if (value && ready()) await auth.choose(value.trim().toLowerCase(), client().tools)
      }, true) : null, action("cancel", "Sign out", auth.signOut)],
    })
    if (auth.phase === "workspace") return guide.signInPage({
      key: "workspace", step: 3, title: "Choose your workspace",
      lede: auth.message || "Confirm that your Camp workspace matches the browser approval",
      workspace: workspaceTitle(auth.workspaceName) || auth.workspace,
      actions: [action("choose", "Use Camp workspace", () => auth.choose(auth.workspace, client().tools), true), action("cancel", "Sign out", auth.signOut)],
    })
    return guide.signInStart(blueprint.name, auth.camp === null ? false : auth.camp ? true : undefined, auth.message,
      disabled, () => { if (!disabled) void auth.start() })
  }

  function render(view: View, props?: PanelProps) {
    signal.Version()
    const t = Tokens(view.dark)
    if (!ready()) return ui.col({ w: "full", grow: 1, minH: 0, fill: t.surface, pad: t.space.l, gap: t.space.s }, [
      ui.text("Rufus · Reddit", { ...t.type.heading, role: "heading", color: t.text }),
      ui.text("Open a local session to use Rufus.", { ...t.type.body, color: t.secondary }),
    ])
    const gatePage = auth.phase !== "ready"
    const shown = gatePage ? "Sign in" : session?.reviewing() ? "Review" : undefined
    const inspector = props ? debug.view(view, t, props, session?.page ?? "Settings", shown, session?.recording() ?? false) : undefined
    if (gatePage) {
      const guide = FieldGuide(ui, t, props, url => ctx.GetService("System").OpenExternal(url), auth.camp === undefined ? signIn.render : undefined, inspector?.pick)
      const page = gate(guide)
      return ui.col({ w: "full", grow: 1, minH: 0, fill: t.surface }, [
        inspector?.bar ?? null, inspector ? inspector.overlay(() => page) : page,
        inspector?.toggle ? ui.row({ pin: { right: t.space.l, top: t.space.m }, raise: true }, [inspector.toggle]) : null,
      ])
    }
    const disabled = busy || !!session?.busy()
    const notice = (text: string) => ui.col({ role: "status", fill: t.banner.bg, radius: t.radius.s, pad: t.space.s }, [
      ui.text(text, { ...t.type.body, color: t.banner.fg, wrap: true, selectable: true }),
    ])
    const banner = message ? ui.col({ key: "reload-button", w: "full", gap: t.space.xs }, [
      notice(message),
      ui.button({ text: "Reload", icon: "refresh", variant: "outline", size: "small", disabled,
        onPress: () => { if (!disabled) void run(() => route(true)) } }),
    ]) : null
    const reconnect = relayUntil > Date.now() ? notice("Rufus’s chat is reconnecting. Routines pause until it is back.") : null
    const signOut = ui.button({ text: "Sign out", variant: t.button.normal, size: t.button.size, disabled, onPress: () => void auth.signOut() })
    if (!session) {
      const guide = FieldGuide(ui, t, props, url => system.OpenExternal(url), undefined, inspector?.pick)
      const missing = !busy && accountState === "needs_setup" && !choices.length
      const page = ui.col({ key: "account", grow: 1, minH: 0, scrollY: true, w: "full", fill: t.surface, gap: t.space.m, pad: t.space.l }, [
        reconnect, banner,
        ui.text("Rufus · Reddit", { ...t.type.heading, role: "heading", color: t.text }),
        missing ? guide.card("no-account", [
          guide.title("No Reddit account connected"),
          guide.note("Connect a Reddit account in S’more Settings → Connections, then reload and choose it here."),
          ui.row({ gap: t.space.s, align: "center", wrap: true }, [
            ui.button({ text: "Open S’more Settings", icon: "arrow-up-right", variant: t.button.normal, size: t.button.size, disabled,
              onPress: () => { if (!disabled) void auth.openAccount() } }),
            ui.button({ text: "Reload", icon: "refresh", variant: t.button.normal, size: t.button.size, disabled,
              onPress: () => { if (!disabled) void run(() => route(true)) } }),
          ]),
        ]) : null,
        ui.text(busy || accountState === "checking" ? "Checking connected Reddit accounts…" : "Choose the account to post and reply from.",
          { ...t.type.body, color: t.secondary }),
        ui.select({ key: "account-select", label: "Reddit account", w: "full", value: account?.connectionId, placeholder: "Choose a Reddit account",
          options: choices.map(a => ({ value: a.connectionId, label: `u/${a.sender}` })), disabled: disabled || !choices.length,
          onChange: e => { if (!disabled && e.value) void pick(e.value) } }),
        signOut,
      ])
      return ui.col({ w: "full", grow: 1, minH: 0, fill: t.surface }, [
        inspector?.bar ?? null, inspector ? inspector.overlay(() => page) : page,
      ])
    }
    const body = session.content(view, props, busy, reconnect ?? banner, signOut, inspector)
    return ui.col({ w: "full", grow: 1, minH: 0, fill: t.surface }, [
      inspector?.bar ?? null, inspector ? inspector.overlay(() => body) : body,
    ])
  }
  function reload(next?: Choice) {
    if (next) void pick(next.connectionId)
    else route(true)
  }
  async function pick(id: string) {
    const next = choices.find(a => a.connectionId === id)
    if (!next || !selection || !ready()) return
    const settings = Settings(blueprint)
    settings.channel = { sender: next.sender, connectionId: next.connectionId }
    await selection.write("lists", { settings, sources: [] })
    if (ready()) route(true)
  }
  ctx.AddPanel({ id: "main", title: "Rufus · Reddit", description: blueprint.role, icon: "globe", order: 27,
    width: tokens.panel.splitWidth, mobile: { title: "Rufus · Reddit", kind: "drawer", icon: "globe", order: 27 },
    render, onClose: ({ sessionId }) => { if (sessionId === sessions.Routed()?.id) session?.close() } })
  ctx.AddSlot({ id: "sidebar", at: "sidebar.section", order: 27, render(view) {
    roster.Generation()
    if (integrated || roster.Get()) return null
    signal.Version()
    if (!ready()) return null
    const t = Tokens(view.dark)
    const count = session?.unread()
    return ui.row({ role: "button", label: blueprint.name, onPress: () => layout.OpenPanel("main"), gap: t.space.s, w: "full", align: "center",
      pad: t.space.s, radius: t.radius.s, hover: t.highlight }, [
      ui.col({ grow: 1, minW: 0, gap: t.space.xs }, [
        ui.text("Rufus · Reddit", { ...t.type.row, color: t.text }),
        ui.text(count === undefined ? "Open Reddit" : `${count} new comments`, { ...t.type.caption, color: t.secondary }),
      ]),
    ])
  } })
  ctx.AddSlot({ id: "header", at: "session.header", render(view, props) {
    signal.Version()
    const current = () => {
      const routed = sessions.Routed()
      return !disposed && server.IsLocal() && routed?.serverId === "local" && routed.id === props.sessionId &&
        (!props.directory || routed.directory === props.directory) &&
        (!routed.agent?.startsWith("camp-team-") || routed.agent.endsWith("-rufus"))
    }
    if (props.active === false || (props.server && props.server !== "local") || !current()) return null
    return ui.button({
      key: "reddit", text: props.compact ? undefined : "Rufus · Reddit", icon: "globe", size: "small",
      variant: "ghost", label: `Toggle ${blueprint.name}`, help: `${blueprint.slash} · Alt+Shift+R`,
      pressed: layout.PanelState("main", props.sessionId) === "visible",
      onPress: view.Handler(() => { if (current()) layout.TogglePanel("main", { sessionId: props.sessionId }) }),
    })
  } })
  ctx.AddCommand({ id: "open", title: blueprint.name, group: blueprint.name, section: "session", requiresSession: true,
    bind: blueprint.shortcut, slash: { name: blueprint.slash.slice(1) }, run: () => layout.TogglePanel("main") })
  ctx.AddCommand({ id: "dictate", title: "Dictate a Reddit reply", group: blueprint.name, section: "session",
    requiresSession: true, bind: "mod+alt+m", editable: true, enabled: () => !!session?.editing(), run: () => session?.dictate() })
  debug = Debug(ctx, ui, here, () => !disposed && ready(), () => redraw(), signIn.describe, comment)
  server.Connected.Connect(up => {
    if (disposed) return
    accountProbe++
    checkedRevision = -1
    if (up) syncAccounts()
  })
  sessions.RoutedChanged.Connect(() => { session?.close(); route() })
  camp.Changed.Connect(() => { if (!disposed) auth.rebind() })
  roster.Changed.Connect(() => { if (!disposed) { auth.rebind(); redraw() } })
  ctx.Disposing.Connect(() => { disposed = true; session?.dispose(); relay?.dispose(); signIn.close(); debug?.clear(); team.dispose(); auth.dispose() })
  route(true)
  void auth.restore().finally(() => { restoring = false; redraw() })
})

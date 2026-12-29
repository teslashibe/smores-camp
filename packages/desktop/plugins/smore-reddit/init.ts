import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import { Grant, loopback } from "./core/grant"
import { Contract, Refusal } from "./core/contract"
import { Transport, pollReceipt } from "./core/transport"
import { Guard, locked, skip, reconcile } from "./core/guard"
import { Ledger, merge } from "./core/ledger"
import { Tick } from "./core/tick"
import { Settings, allowed, titles, type Numeric } from "./core/settings"
import { Voice, examples, learn, suggest } from "./core/voice"
import { visible } from "./core/surface"
import { Tokens, tokens, type Palette } from "./core/tokens"
import type { Contract as API, Filter, Item, Lists, Sample, Teammate } from "./core/types"
import { blueprint } from "./blueprint"
import { accounts, draftPost, existingPost, liveRules, redditAdapter, ReviewError, trackedPosts, type LiveRules } from "./adapter"
import {
  choosePostDraft, factsText, FlowError, getTopPosts, getWatching, postWorkflow, sendTime,
  setWatching, startPostDraft, subredditName, type RankedDraft, type Trend,
} from "./flows"

interface Team {
  register(teammate: Teammate): string
  unregister(handle: string): void
  setBadge(handle: string, count: number): void
}

function register(ctx: WindowContext) {
  const provider = ctx.GetService("Contracts").Use<Team>("camp.teammates")
  let bound: { team: Team; handle: string } | undefined
  let count = 0
  let disposed = false
  function release() {
    try { if (bound) bound.team.unregister(bound.handle) } catch {}
    bound = undefined
  }
  function bind() {
    if (disposed) return
    release()
    const team = provider.Get()
    if (!team || !blueprint.teammate) return
    try {
      bound = { team, handle: team.register(blueprint.teammate) }
      team.setBadge(bound.handle, count)
    } catch { release() }
  }
  bind()
  provider.Changed.Connect(bind)
  return {
    badge(value: number) {
      if (count === value || disposed) return
      count = value
      try { bound?.team.setBadge(bound.handle, count) } catch { release() }
    },
    dispose() { disposed = true; release() },
  }
}

type Action = () => Promise<unknown> | void
type Page = "Trends" | "Post" | "Threads" | "Settings"
type Account = { connectionId: string; sender: string }
type Review = { title: string; exact: string; notice?: string; accept: string; decide: (yes: boolean) => void }

function controls(t: Palette, busy: boolean, run: (work: Action) => void) {
  const note = (text: string) => ui.text(text, { ...t.type.body, color: t.secondary, wrap: true, selectable: true })
  const title = (text: string) => ui.text(text, { ...t.type.row, color: t.text, wrap: true, selectable: true })
  const heading = (text: string) => ui.text(text, { ...t.type.heading, color: t.text, wrap: true })
  const button = (text: string, work: Action, primary = false, disabled = false) => ui.button({
    text, variant: primary ? t.button.accent : t.button.normal, size: t.button.size,
    disabled: disabled || busy, onPress: () => { if (!disabled && !busy) run(work) },
  })
  const row = (...nodes: (UiNode | null)[]) => ui.row({ gap: t.space.s, align: "center", wrap: true, w: "full" }, nodes)
  const card = (...nodes: (UiNode | null)[]) => ui.col({ gap: t.space.s, w: "full", pad: t.space.m,
    fill: t.raised, radius: t.radius.m, border: t.border, borderWidth: 1 }, nodes)
  const panel = (key: string, ...nodes: (UiNode | null)[]) => ui.col({
    key, grow: 1, minH: 0, scrollY: true, w: "full", fill: t.surface, gap: t.space.m, pad: t.space.l,
  }, nodes)
  const field = (editor: Editor, label: string, placeholder: string, multiline = false) => ui.col({ gap: t.space.xs, w: "full" }, [
    title(label), ui.field({ editor, label, placeholder, multiline, readOnly: busy, w: "full", minH: multiline ? t.panel.minEditorHeight : 34 }),
  ])
  return { button, note, title, heading, row, card, panel, field }
}

type Controls = ReturnType<typeof controls>

function accountSession(ctx: WindowContext, client: API, directory: string, key: string, account: Account,
                        current: () => boolean, redraw: () => void, reload: () => void) {
  const store = Ledger(ctx.GetService("Workspace"), blueprint.id, key, current)
  const dialog = ctx.GetService("Dialog")
  const layout = ctx.GetService("Layout")
  const lists: Lists = { settings: Settings(blueprint), sources: [] }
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
  const voice = Voice(ctx.GetService("Audio"), ctx.GetService("Server"), directory, editing, redraw)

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
    if (next !== page) selected = undefined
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
  headline.Changed.Connect(edit)
  body.Changed.Connect(edit)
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
  function preferences({ card, button, title, note }: Controls) {
    const settings = lists.settings
    return card(title("Checks and dictation"),
      note("Scheduled checks use workspace credits. Set the interval to 0 for manual checks."),
      button(`Minutes between checks: ${settings.tickCadence || "Manual"}`, () => configure("tickCadence")),
      button(`Max comments per check: ${settings.maxItemsPerTick}`, () => configure("maxItemsPerTick")),
      button("Choose microphone", async () => {
        const choice = await voice.choose(dialog, settings.microphone)
        if (choice == null || !active()) return
        settings.microphone = choice
        await save("lists")
      }),
      title("Learn from my replies"), note(`${samples.length} / ${settings.learningThreshold} confirmed replies`),
      note("After the threshold, recent confirmed replies help rank suggestions locally. Posts and unsent drafts are excluded."),
      button(settings.learningEnabled ? "Turn learning off" : "Turn learning on", () => {
        settings.learningEnabled = !settings.learningEnabled
        return save("lists")
      }), button(`Learning threshold: ${settings.learningThreshold}`, () => configure("learningThreshold")))
  }

  async function refreshList() { workflow.updateList(await getWatching(api)) }
  async function changeList(action: "add" | "remove", name: string) {
    const list = await setWatching(api, action, name, text => confirm("Change watched subreddits?", text,
      action === "add" ? "Watch" : "Stop watching", "This changes the list for everyone in your S’more workspace."))
    if (list && active()) workflow.updateList(list)
  }
  async function search() {
    const name = await dialog.PromptAsync({ title: "Search subreddits" })
    if (name?.trim() && open()) await workflow.search(name)
  }
  function communities({ title, row, card, button, note }: Controls) {
    const { watching, results } = workflow
    return card(title("Watched subreddits"),
      note("Workspace owners and admins can change this list."),
      row(button(watching ? "Refresh list" : "Load watched", refreshList, !watching),
        button("Search subreddits", search)),
      ...(results ?? []).map(r => row(note(`r/${r.name} · ${r.state}`), r.state === "invalid" || r.state === "watching" ?
        null : button("Watch", () => changeList("add", r.name)))),
      results?.length === 0 ? note("No matching subreddits.") : null,
      watching ? note(`${watching.subreddits.length} / ${watching.limit}${watching.partial ? " · partial list" : ""}`) : null,
      ...(watching?.subreddits ?? []).map(s => row(note(`r/${s.name} · ${s.stage}`),
        button("Stop watching", () => changeList("remove", s.name)))))
  }
  function trends(c: Controls) {
    const { card, note, button, row, title } = c
    const { watching, community, feed, benchmarks: top } = workflow
    const browse = (name: string) => workflow.browse(name, error)
    const section = (heading: string, rows: Trend[]) => card(title(heading),
      rows.length ? null : note("No results for this community."),
      ...rows.map(trend => card(title(trend.label), note(`${trend.status} · ${trend.detail}`),
        trend.context_untrusted ? note(trend.context_untrusted) : null,
        ...trend.examples_untrusted.map(note), button("Draft from trend", () => compose("self", trend)))))
    return ui.col({ gap: tokens.space.m, w: "full" }, [
      card(title("Choose a community"),
        note("Load a watched subreddit to see its trends and top posts. Text from Reddit is third-party data."),
        row(button(watching ? "Refresh list" : "Load watched", refreshList, !watching),
          button("Manage list", () => navigate("Settings"))),
        watching?.subreddits.length === 0 ? note("Search for a subreddit in Settings to start watching it.") : null,
        ...(watching?.subreddits ?? []).map(s => row(button(`r/${s.name}`, () => browse(s.name), s.name === community),
          note([s.status ?? s.stage, s.delayed ? "delayed" : "", s.eta_seconds ? `${s.eta_seconds}s` : ""].filter(Boolean).join(" · "))))),
      community ? row(title(`r/${community}`), button("Refresh trends", () => browse(community)),
        button("New post", () => compose("self"), true)) : null,
      top ? card(title(`Top 10% benchmarks${top.partial ? " · partial" : ""}`), note(top.as_of),
        top.best_window ? note(`${top.best_window.label} · ${top.best_window.from}–${top.best_window.to} UTC · ${top.best_window.lift}× lift`) :
          note("No best posting window yet."),
        ...top.formats.map(f => note(`${f.label} · ${f.lift}× lift · ${f.posts} posts`)),
        top.next ? note(top.next) : null) : null,
      feed ? note(`Trends updated ${feed.built_at}`) : null,
      feed ? section("Signals", feed.signals) : null,
      feed ? section("Pain points", feed.painPoints) : null,
      feed ? section("Solution requests", feed.requests) : null,
      top ? card(title("Community rules · third-party text"),
        note(`AI policy: ${top.ai_policy.status.replace(/_/g, " ")}`), top.ai_policy.rule_untrusted ? note(top.ai_policy.rule_untrusted) : null,
        ...top.rules_untrusted.map(note)) : null,
      ...(top?.top_posts ?? []).map(p => card(title(p.title_untrusted), note(p.excerpt_untrusted),
        note(`${p.posted_on} · ${p.media} · ${p.score_36h} points · ${p.commenters_36h} commenters`))),
    ])
  }

  async function inspect(item: Item) {
    const before = workflow.snapshot(item)
    const value = await liveRules(api, item)
    if (before === workflow.snapshot(item)) workflow.reviewed(item, value)
  }
  async function compose(kind: "self" | "link", trend?: Trend) {
    const name = trend?.subreddit ?? (workflow.community || await dialog.PromptAsync({ title: "Subreddit name", body: "For example, r/gardening" }))
    if (!name || !open()) return
    const subreddit = subredditName(name)
    const id = `post:${ctx.GetService("System").RandomId()}`
    const item: Item = { id, title: "", body: "", context: "", state: "pending", timestamp: Date.now(),
      fields: { ...account, subreddit, kind, action: "post", learn: "false", postAt: "", flairId: "", flairText: "",
        prompt: trend ? `Community topic: ${trend.label}` : "" } }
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
  async function writePost(item: Item) {
    const { subreddit } = item.fields
    const lines = (editor: Editor) => editor.Text().split(/\r?\n/).map(s => s.trim()).filter(Boolean)
    const top = await getTopPosts(api, subreddit)
    if (!open() || selected !== item || locked(item)) return
    const key = item.fields.draftKey ?? `draft:${ctx.GetService("System").RandomId()}`
    const job = await startPostDraft(api, {
      subreddit, key, benchmarks: top, prompt: prompt.Text(),
      points: lines(points), authorSpecifics: lines(personal),
    }, async (client, args) => {
      item.fields.draftKey = key
      await save()
      return draftPost(client, args)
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
  function composer(item: Item, c: Controls) {
    const { card, button, row, note, title, field } = c
    const f = item.fields
    const cached = workflow.review(item)
    const live = cached?.value
    const draft = workflow.draft(item)
    const ranked = draft?.ranking
    const link = f.kind === "link"
    return ui.col({ w: "full", gap: tokens.space.m }, [
      row(button("Back to posts", () => { selected = undefined; poll?.cancel() }),
        title(`${link ? "Link" : "Text"} post · r/${f.subreddit}`)),
      locked(item) ? delivery(item, c) : ui.col({ w: "full", gap: tokens.space.m }, [
        card(field(headline, "Title", "Write a title…"),
          field(body, link ? "Link URL" : "Post text", link ? "https://…" : "Write your post…", !link),
          note(`When: ${f.postAt || "Now"} · Flair: ${f.flairText || f.flairId || "none"}`),
          row(button(f.postAt ? "Change time" : "Set time", () => schedule(item)),
            live ? button(live.flairRequired ? "Choose required flair" : "Choose flair", () => flair(item, live)) : null),
          row(button("Check live rules", () => inspect(item)),
            button("Review post", () => send(item), true, !item.title.trim() || !item.body.trim()))),
        live ? card(title("Live rules"), note(`Checked ${live.observedAt}`),
          cached.stale ? note("The draft has changed. Check again to update the results.") : null,
          note(live.summary)) : null,
        item.detail ? note(item.detail) : null,
        f.choice ? null : !f.job ? card(title("Write with Ember"),
          note(link ? "Choose a suggested title and keep your link." : "Ember uses your topic and facts to write three options."),
          field(prompt, "Topic", "What do you want to share?"),
          field(points, "Facts · 2–8 lines", "One point per line, including evidence", true),
          field(personal, "Your experience · 1–8 lines", "Include only details you can verify", true),
          button("Draft with Ember", () => writePost(item), true)) :
          !draft ? button("Check draft", () => readDraft(item)) : !ranked ? button("Rank options", () => workflow.rank(item)) :
          card(title(link ? "Link titles ranked by Viral Score" : "Ranked by Viral Score"), note(ranked.fact_check.how),
            link ? note("Only the title is scored. The checks cover Ember’s full draft. Your URL stays unchanged.") : null,
            ...ranked.notes.map(note), ...ranked.rules_to_check_untrusted.map(note),
            ...ranked.options.map(o => card(title(`${o.option} · ${o.lift}× lift · Percentile ${o.pct}`),
              note(`Scored for ${o.scored_for}`), title(o.title), link ? null : note(o.body), note(factsText(o)),
              button(`Choose ${o.option}`, () => choose(item, ranked, o.option), false, !!ranked.choice && ranked.choice.option !== o.option)))),
      ]),
    ])
  }
  function posts(c: Controls) {
    if (selected) return composer(selected, c)
    const { card, row, button, title, note } = c
    const { community } = workflow
    return ui.col({ gap: tokens.space.m, w: "full" }, [
      title(community ? `Post to r/${community}` : "Start a post"),
      note(community ? "Choose a different community in Trends." : "Enter a subreddit or select one in Trends."),
      row(button("Text post", () => compose("self"), true), button("Link post", () => compose("link"))),
      ...items.filter(i => i.fields.action === "post").map(item => card(title(item.title || item.fields.prompt || "Untitled"),
        note(`r/${item.fields.subreddit} · ${item.state}${item.fields.postAt ? ` · ${item.fields.postAt}` : ""}`),
        button(locked(item) ? "View delivery" : "Continue draft", async () => {
          select(item)
          if (!locked(item) && !workflow.review(item)) await inspect(item)
        }))),
    ])
  }

  async function replySuggestion(item: Item) {
    const before = item.body
    if (!item.suggestion && !item.fields.draftKey) {
      item.fields.draftKey = `reply:${ctx.GetService("System").RandomId()}`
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

  function delivery(item: Item, { note, button, card, title }: Controls) {
    return card(title(item.state === "checking" ? "Checking delivery" : item.state),
      item.detail ? note(item.detail) : null,
      item.approval ? note(item.approval.preview) : note(item.body),
      item.receiptId ? note(`Receipt: ${item.receiptId}`) : null,
      item.state === "checking" ? note("Delivery is uncertain. This draft is locked to prevent another send.") : null,
      item.receiptId && ["checking", "queued", "submitted"].includes(item.state) ?
        button("Check receipt", () => check(item)) : null)
  }

  function reply(item: Item, c: Controls) {
    const { card, note, title, button, row, field } = c
    return card(button("Back to comments", () => { selected = undefined }), title(item.title),
      note("Reddit comment · third-party text"), note(item.context),
      locked(item) ? delivery(item, c) : ui.col({ gap: tokens.space.s, w: "full" }, [
        field(body, "Your reply", "Write or dictate a reply…", true),
        item.detail ? note(item.detail) : null,
        row(ui.button({ text: voice.recording ? "Stop dictation" : "Dictate", disabled: busy, onPress: dictate }),
          button(item.suggestion ? "Check suggestion" : "Draft with Ember", () => replySuggestion(item)),
          button("Skip", async () => { skip(item); await save(); selected = undefined })),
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
    message = "Post added. Use Tick now to load comments."
  }
  function trackedCards({ title, note, card }: Controls) {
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

  function threads(c: Controls) {
    if (selected) return reply(selected, c)
    const { card, note, row, button, title } = c
    const queue = visible(replies(), filter)
    return ui.col({ gap: tokens.space.m, w: "full" }, [
      row(button("Tick now", () => tick.now(), true), button("Track a post", track)),
      ...trackedCards(c),
      title("Comments"), note("Newest first · Reddit text is third-party data."),
      row(...(["New", "Replied", "Skipped", "All"] as const).map(f => button(f, () => { filter = f }, filter === f))),
      !queue.length ? note("No comments in this view.") : null,
      ...queue.map(item => card(title(item.title), note(item.context), note(`${new Date(item.timestamp).toISOString()} · ${item.state}`),
        button(locked(item) ? "View reply" : item.body ? "Continue reply" : "Reply", () => select(item)))),
    ])
  }

  function render(t: Palette, paused: boolean, banner: UiNode | null, picker: UiNode, signOut: UiNode, workspace: string) {
    const c = controls(t, busy || paused || voice.recording || failed, run)
    const { panel, heading, title, note, button, row, card } = c
    if (review) {
      const choice = review
      const decision = controls(t, false, work => { void work() }).button
      return panel("review", heading(choice.title), choice.notice ? card(note(choice.notice)) : null,
        card(ui.text(choice.exact, { ...t.type.body, w: "full", color: t.text, wrap: true, selectable: true })),
        row(decision("Cancel", () => choice.decide(false)), decision(choice.accept, () => choice.decide(true), true)))
    }
    return panel(page + (selected?.id ?? ""), heading("Rufus · Reddit"), picker, banner,
      row(...(["Trends", "Post", "Threads", "Settings"] as const).map(tab =>
        button(tab === "Threads" && unread() ? `Threads (${unread()})` : tab, () => navigate(tab), tab === page))),
      chargeNotice && chargeNotice !== message ? card(note(chargeNotice)) : null,
      message ? card(note(message), failed ? ui.button({ text: "Reload", onPress: reload }) : null) : null,
      busy ? note("Working…") : null,
      page === "Trends" ? trends(c) : page === "Threads" ? threads(c) : page === "Post" ? posts(c) :
        ui.col({ gap: t.space.m, w: "full" }, [
          card(title("S’more workspace"), note(workspace), signOut), communities(c), preferences(c),
        ]))
  }
  return { load, render, close, unread, editing, dictate, busy: () => busy || voice.recording,
    dispose() { tick.dispose(); close() } }
}

export default plugin.defineWindow(ctx => {
  const sessions = ctx.GetService("Sessions")
  const layout = ctx.GetService("Layout")
  const server = ctx.GetService("Server")
  const dialog = ctx.GetService("Dialog")
  const signal = ctx.CreateSignal<[]>()
  const team = register(ctx)
  let session: ReturnType<typeof accountSession> | undefined
  let selection: ReturnType<typeof Ledger> | undefined
  let api: API
  let account: Account | undefined
  let generation = 0
  let scope = ""
  let disposed = false
  let busy = false
  let message = ""
  const auth = Grant(blueprint, ctx.GetService("Secrets"), ctx.GetService("Http"), loopback(ctx.GetService("Process")),
    url => ctx.GetService("System").OpenExternal(url), () => route())

  function redraw() {
    if (disposed) return
    team.badge(session?.unread() ?? 0)
    signal.Fire()
  }
  function local() {
    const now = sessions.Routed()
    if (!now?.directory || !server.IsLocal() || now.serverId !== "local") return ""
    return JSON.stringify([now.directory, now.id, auth.phase === "ready" ? auth.workspace : ""])
  }
  function ready() { return !disposed && !!scope && scope === local() }
  function route(force = false) {
    if (disposed) return
    const next = local()
    if (!force && next === scope) return redraw()
    scope = next
    const id = ++generation
    session?.dispose()
    session = undefined
    account = undefined
    selection = undefined
    busy = false
    message = ""
    if (next) {
      const current = () => generation === id && ready()
      api = Contract(blueprint, Transport(auth, current))
      if (auth.phase === "ready") {
        const pref = Ledger(ctx.GetService("Workspace"), blueprint.id, next, current)
        selection = pref
        busy = true
        void pref.read("lists", { settings: Settings(blueprint), sources: [] }).then(saved => {
          if (!current()) return
          const { connectionId, sender } = Settings(blueprint, saved.settings).channel
          if (connectionId && sender) {
            account = { connectionId, sender }
            session = accountSession(ctx, api, sessions.Routed()!.directory, JSON.stringify([next, connectionId, sender]),
              account, current, redraw, () => route(true))
            void session.load()
          }
        }).catch(() => { if (current()) message = "Couldn’t read this session’s account. Reload to try again." })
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
  async function pick() {
    const pref = selection
    if (!pref) return
    const choices = await accounts(api)
    if (pref !== selection || !ready()) return
    if (!choices.length) {
      message = "Connect a Reddit account in S’more Settings → Connections, then try again."
      return
    }
    const value = await dialog.SelectAsync({ title: "Reddit account", value: account?.connectionId,
      options: choices.map(a => ({ value: a.connectionId, label: `u/${a.sender}` })) })
    const next = choices.find(a => a.connectionId === value)
    if (!next || pref !== selection || !ready()) return
    const settings = Settings(blueprint)
    settings.channel = { sender: next.sender, connectionId: next.connectionId }
    await pref.write("lists", { settings, sources: [] })
    if (pref === selection && ready()) route(true)
  }

  function render(view: View) {
    signal.Version()
    const t = Tokens(view.dark)
    const { button, title, note, heading, panel, row, card } = controls(t, busy || !!session?.busy(), run)
    if (!ready()) return note("Open a local session to use Rufus.")
    const banner = message ? card(note(message), button("Reload", () => route(true))) : null
    if (auth.phase !== "ready") {
      const id = generation
      return panel("connect", heading("Rufus · Reddit"), note(auth.message || "Sign in to find trends and follow your posts."),
        banner, auth.removalFailed ? button("Retry removal", auth.signOut, true) :
          auth.phase === "waiting" ? card(title("Finish sign-in in your browser"),
            row(button("Open again", auth.reopen, true, !auth.waiting), button("Paste return address", async () => {
              const url = await dialog.PromptAsync({ title: "Paste the complete return address", secret: true })
              if (url && id === generation && ready()) await auth.accept(url)
            }, false, !auth.waiting)), button("Cancel", auth.cancel)) :
          auth.phase === "workspace" ? row(button("Enter workspace ID", async () => {
            const value = await dialog.PromptAsync({ title: "Workspace ID", body: "Copy the approved workspace’s ID from S’more Settings → General." })
            if (value && id === generation && ready()) await auth.choose(value.trim().toLowerCase(), api.tools)
          }, true), button("Sign out", auth.signOut)) : button("Sign in to S’more", auth.start, true))
    }
    const picker = button(account ? `u/${account.sender} · Switch account` : "Choose a Reddit account", pick, !account)
    const signOut = button("Sign out", auth.signOut)
    if (!session) return panel("account", heading("Rufus · Reddit"), banner, note(busy ? "Loading…" : "Choose the account to post and reply from."), picker, signOut)
    return session.render(t, busy, banner, picker, signOut, auth.workspace)
  }
  ctx.AddPanel({ id: "main", title: blueprint.name, description: blueprint.role, icon: "speech-bubble", width: tokens.panel.width,
    render, onClose: () => session?.close() })
  ctx.AddSlot({ id: "sidebar", at: "sidebar.section", render(view) {
    signal.Version()
    const t = Tokens(view.dark)
    const count = ready() ? session?.unread() : undefined
    return ui.col({ role: "button", label: blueprint.name, onPress: () => layout.OpenPanel("main"), gap: t.space.xs,
      pad: t.space.s, radius: t.radius.s, hover: t.highlight, w: "full" }, [
      ui.text("Rufus · Reddit", { ...t.type.row, color: t.text }),
      ui.text(count === undefined ? "Open Reddit" : `${count} new comments`, { ...t.type.caption, color: t.secondary }),
    ])
  } })
  ctx.AddCommand({ id: "open", title: blueprint.name, group: blueprint.name, section: "session", requiresSession: true,
    bind: blueprint.shortcut, slash: { name: blueprint.slash.slice(1) }, run: () => layout.TogglePanel("main") })
  ctx.AddCommand({ id: "dictate", title: "Dictate a Reddit reply", group: blueprint.name, section: "session",
    requiresSession: true, bind: "mod+alt+m", editable: true, enabled: () => !!session?.editing(), run: () => session?.dictate() })
  sessions.RoutedChanged.Connect(() => route())
  ctx.Disposing.Connect(() => { disposed = true; session?.dispose(); team.dispose(); auth.dispose() })
  route(true)
  void auth.restore()
})

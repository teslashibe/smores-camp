import ui from "@opencode/ui"
import type { Inspector } from "./core/debug"
import type { OutreachEnv } from "./init"
import type { XList } from "./lists"
import { contextFor, dmLimit, displayStatus, issue, limit, locked, postLink, replyLength, status, text, visibleItems, type submission } from "./queue"
import type { SignInRenderer } from "./signInWeb"
import { FieldGuide } from "./fieldGuide"
import { Tokens, tokens, type Palette } from "./tokens"
import type { Field, FilterTab, OutreachItem, OutreachStatus, Post, RelatedPost, Tab } from "./types"

type XListItem = Pick<XList, "id" | "name" | "queries" | "cadence" | "lastTickedAt">

const labels = {
  pending: "New", approved: "For review", skipped: "Skipped", checking: "Pending",
  queued: "Pending", submitted: "Pending", sent: "Replied", blocked: "Unsent",
}
const breakableUrl = (url: string) => url.replace(/\S{24}(?=\S)/g, "$&\u200b")
const filters: [FilterTab, string][] = [["pending", "New"], ["sent", "Replied"], ["skipped", "Skipped"], ["all", "All"]]
const filterFor = (label: string) => filters.find(([, name]) => name === label)?.[0] ?? "all"
const labelFor = (filter: FilterTab) => filters.find(([id]) => id === filter)?.[1] ?? "All"
const relation = { root: "Thread starter", parent: "Replying to", quote: "Quoted post", followup: "Follow-up", reply: "Reply" }
const tabs: Tab[] = ["Dashboard", "Lists", "Outbox", "Settings"]
const sections: Record<Tab, string> = { Dashboard: "dashboard", Lists: "lists", Outbox: "outbox", Settings: "settings" }
const subtitles: Record<Tab, string> = {
  Dashboard: "Replies and lists to review", Lists: "Searches that find posts for you",
  Outbox: "Replies and follow-up DMs to review", Settings: "Workspace, learning and lists",
}
const cost = "Each tick uses workspace credits per query and per extra page, even with no matches."

function statusLabel(s: OutreachStatus | "blocked", dm: boolean) {
  if (!dm) return labels[s]
  if (s === "pending") return "DM draft"
  return s === "sent" ? "DM sent" : `DM · ${labels[s]}`
}
function badge(s: OutreachStatus | "blocked", dm: boolean) {
  return ui.badge({ text: statusLabel(s, dm), variant: s === "sent" ? "success"
    : s === "checking" || s === "blocked" ? "warning" : s === "queued" || s === "submitted" ? "accent" : "subtle" })
}
function stamp(s: string) {
  const date = /^(\d{4})-(\d\d)-(\d\d)[ T](\d\d:\d\d)(?::[\d.]+)?(.*)$/.exec(s)
  if (!date) return s
  const month = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[Number(date[2]) - 1]
  return `${month} ${Number(date[3])} · ${date[4]}${date[5] === "Z" ? " UTC" : date[5]}`
}
function lastTick(list: XListItem) {
  return list.lastTickedAt ? `Last tick ${stamp(list.lastTickedAt)}` : "Never ticked"
}
function savedCaption(loading: boolean, what: string) {
  return loading ? `Showing saved ${what} · Loading fresh data` : `Showing saved ${what} · Refresh for updates`
}

type Review = ReturnType<typeof submission>["modal"]

export function sendDialog(ctx: WindowContext, dark: () => boolean) {
  const dialog = ctx.GetService("Dialog")
  let pending: { review: Review; resolve: (accepted: boolean) => void } | undefined
  function finish(accepted: boolean, close = true) {
    const request = pending
    if (!request) return
    pending = undefined
    const visible = close && dialog.IsOpen("review")
    if (visible) dialog.Close()
    request.resolve(visible && accepted)
  }
  ctx.AddDialog({
    id: "review", title: "Review & send", size: "normal",
    onDismiss: () => finish(false, false),
    render() {
      const request = pending
      if (!request) return null
      const { review } = request
      const t = Tokens(dark())
      const { space, type, radius } = t
      const heading = (value: string) => ui.text(value, { ...type.row, role: "heading", color: t.text, wrap: true })
      const muted = (value: string) => ui.text(value, { ...type.body, color: t.secondary, wrap: true })
      const decide = (accepted: boolean) => { if (pending === request) finish(accepted) }
      return ui.col({ w: "full", minW: 0, gap: space.l, pad: space.l }, [
        heading(review.title),
        ui.col({ w: "full", gap: space.xs }, [heading(`From ${review.sender}`), muted(breakableUrl(review.url))]),
        ui.frame({ key: "review-message", w: "full", pad: space.m, radius: radius.l, fill: t.raised, border: t.border, borderWidth: 1 }, [
          ui.text(review.message, { ...type.message, w: "full", wrap: true, selectable: true, dir: "auto", color: t.text }),
        ]),
        muted(review.detail),
        review.notes && ui.col({ w: "full", gap: space.xs }, [heading("Notes to save"), muted(review.notes)]),
        review.thread && ui.col({ w: "full", gap: space.xs }, [heading("Thread to save"), muted(review.thread)]),
        muted("Submitting and up to 8 automatic delivery checks use credits."),
        ui.row({ w: "full", gap: space.s, wrap: true }, [
          ui.box({ grow: 1, minW: 0 }),
          ui.button({ key: "keep-editing", text: "Keep editing", variant: "ghost", onPress: () => decide(false) }),
          ui.button({ key: "confirm-send", text: review.confirmLabel, variant: "primary", onPress: () => decide(true) }),
        ]),
      ])
    },
  })
  return {
    ask(review: Review) {
      if (pending || dialog.AnyOpen()) return Promise.resolve(false)
      return new Promise<boolean>(resolve => {
        pending = { review, resolve }
        try { dialog.Open("review") } catch { finish(false, false) }
      })
    },
    check() { if (pending && !dialog.IsOpen("review")) finish(false, false) },
    cancel() { finish(false) },
  }
}

export function renderSidebar(view: View, env: OutreachEnv) {
  const { local, queue } = env.state
  if (!local) return null
  return view.Memo("tweety-sidebar", `${env.version()}:${view.dark}`, () => {
    const t = Tokens(view.dark)
    const pending = queue ? visibleItems(queue.items, "pending").length : 0
    const status = env.state.signedIn ? `${pending} to review` : "Sign in to S’more"
    return ui.row({
      role: "button", label: `Tweety · X · ${status}`, w: "full", align: "center", gap: t.space.s,
      pad: t.space.s, radius: t.radius.s, hover: t.highlight, onPress: env.open,
    }, [
      ui.col({ grow: 1, minW: 0, gap: t.space.xs }, [
        ui.text("Tweety · X", { ...t.type.row, color: t.text }),
        ui.text(env.state.signedIn ? "New posts and replies" : status, { ...t.type.caption, color: t.secondary }),
      ]),
      env.state.signedIn ? ui.badge({ text: String(pending), label: status, variant: pending ? "accent" : "subtle" }) : null,
    ])
  })
}

export function renderPanel(view: View, env: OutreachEnv, props: PanelProps) {
  const { state, debug, web } = env
  const version = `${props.sessionId}:${props.width}:${props.height}:${props.active}:${view.dark}:${env.version()}`
  return view.Memo("tweety-panel", version, () => {
    const t = Tokens(view.dark)
    state.dark = view.dark
    state.wide = props.width >= tokens.panel.splitAt
    if (!state.local) return ui.col({ w: "full", h: "full", fill: t.surface, pad: t.space.l, gap: t.space.m }, [
      ui.text("Open a local session to review X outreach.", { ...t.type.body, color: t.secondary, wrap: true }),
    ])
    const gate = !state.signedIn && !env.manual() ? "Sign in" : undefined
    if (gate) state.signInPage = true
    else if (state.signInPage) { state.signInPage = false; web.close() }
    const inspector = debug.view(view, t, props, state.tab, gate, env.voice.state.phase !== "idle")
    const x = XView(ui, t, env, props, inspector, gate ? web.render : undefined)
    return ui.col({ w: "full", grow: 1, minH: 0, fill: t.surface }, [
      inspector.bar, inspector.overlay(x.content),
      gate && inspector.toggle ? ui.row({ pin: { right: t.space.l, top: t.space.m }, raise: true }, [inspector.toggle]) : null,
    ])
  })
}

function XView(ui: UiLibrary, t: Palette, env: OutreachEnv, props: PanelProps, debug: Inspector, web?: SignInRenderer) {
  const { state, editors, voice } = env
  const { space, type } = t
  const pick = debug.pick
  const live = () => debug.live()
  const section = () => `function ${sections[state.tab]}(`
  const hover = (select: () => void) => (event: UiEvent) => { if (event.entered && debug.hovering?.()) select() }
  const guide = FieldGuide(ui, t, props, url => { if (live()) env.openUrl(url) }, web, pick)
  const { heading, title, note, caption, card } = guide
  const region = (name: string, at: string): UiBoxProps => pick ? {
    role: "button", label: name, focusable: true, cursor: "crosshair", hover: t.highlight, onPress: () => pick(name, at),
    onHover: hover(() => pick(name, at)),
  } : {}
  const width = props?.width ?? t.panel.width
  const split = width >= t.panel.splitAt
  const short = (props?.height ?? 720) < 640
  const body = (value: string) => ui.text(value, { ...type.body, w: "full", color: t.text, wrap: true, selectable: true })
  const row = (...children: (UiNode | null)[]) => ui.row({ gap: space.s, align: "center", wrap: true }, children)
  const space_ = () => ui.box({ grow: 1, minW: 0 })
  const notice = (value: string) => ui.col({ role: "status", fill: t.banner.bg, radius: t.radius.s, pad: space.s }, [
    ui.text(value, { ...type.body, color: t.banner.fg, wrap: true, selectable: true }),
  ])
  const divider = () => ui.col({ h: 1, w: "full", fill: t.border }, [])
  const alert = (value: string) => ui.text(value, { role: "alert", w: "full", wrap: true, ...type.body, color: t.bad.fg })
  const busy = () => state.busy || state.loading || state.signingIn || voice.state.phase !== "idle" || env.checkingAccounts()
  const manual = env.manual()
  const items = state.queue?.items ?? []
  const pending = visibleItems(items, "pending").length
  const detail = (key: string, children: UiNode[]) => ui.col({ key, grow: 1, minW: 0, h: "full", minH: 0,
    scrollY: true, pad: space.l, ...guide.frame }, children)

  function press(name: string, at: string, disabled: boolean, onPress: () => void) {
    return {
      disabled: !pick && disabled,
      onPress() {
        if (pick) return pick(name, at)
        if (!disabled && live()) onPress()
      },
    }
  }
  const picking = (name: string, at: string) => pick ? { onHover: hover(() => pick(name, at)) } : {}
  function button(key: string, label: string, onPress: () => void, options: { primary?: boolean; disabled?: boolean; icon?: IconName; small?: boolean; help?: string } = {}) {
    return ui.button({
      key, text: label, icon: options.icon, help: options.help, size: options.small ? "small" : t.button.size,
      variant: options.primary ? t.button.accent : t.button.normal,
      ...press(label, `button("${key}"`, !!options.disabled, onPress),
    })
  }
  function iconButton(key: string, icon: IconName, label: string, onPress: () => void, disabled = false) {
    return ui.iconButton({ key, icon, label, help: label, size: "small", variant: "ghost-muted",
      ...press(label, `iconButton("${key}"`, disabled, onPress) })
  }
  function toggle(key: string, label: string, checked: boolean, disabled: boolean, onChange: () => void) {
    return ui.switch({ key, label, checked, disabled: !pick && disabled, onChange: () => { if (!pick && !disabled && live()) onChange() } })
  }
  function link(key: string, label: string, onPress: () => void) {
    const at = `link("${key}"`
    return ui.col({ key, role: "link", label, focusable: true, cursor: pick ? "crosshair" : "pointer", hover: t.tint,
      ...picking(label, at),
      onPress: () => { if (pick) pick(label, at); else if (live()) onPress() } }, [
      ui.row({ gap: space.xs, align: "center" }, [
        ui.icon("arrow-up-right", { size: type.body.size, color: t.secondary }),
        ui.text(label, { ...type.body, weight: "medium", color: t.secondary, wrap: true }),
      ]),
    ])
  }
  function senderSelect(full: boolean) {
    return ui.select({
      key: "sender", label: "X sender", w: full ? "full" : Math.min(200, Math.floor(width * 0.4)),
      value: state.sender?.connectionId, placeholder: "Choose an account",
      options: state.senders.map(s => ({ value: s.connectionId, label: s.handle })),
      disabled: busy(),
      onChange: event => { if (event.value && !busy() && live()) env.chooseSender(event.value) },
    })
  }
  function senderCard() {
    return card("connect", [
      title(busy() ? "Checking X connections…" : "No X account connected"),
      note("Connect an X account in S’more, then reload to choose it here."),
      row(button("open-account", "Open S’more account", () => env.openAccount(), { primary: true, icon: "arrow-up-right" }),
        button("reload", "Reload", env.reload)),
    ])
  }
  function workspaceCard() {
    const workspace = env.workspace()
    const shared = env.shared() === true
    return card("workspace", [
      title("S’more workspace"),
      body(workspace ? workspace.name || "Current Camp workspace" : "Approved workspace"),
      caption(workspace ? `Workspace ${workspace.id}` : "Sign in to S’more to choose a workspace"),
      row(button("workspace", "Switch workspace", env.switchWorkspace), shared ? null : button("sign-out", "Sign out", env.signOut)),
    ])
  }
  function navigation() {
    return guide.navigation("Tweety views", tabs.map(id => ({
      id, label: id, count: id === "Outbox" ? pending : undefined,
    })), state.tab, busy(), id => { if (!busy()) env.tab(id as Tab) }, width)
  }
  function gate() {
    const message = state.error || state.receipt?.text || ""
    const disabled = busy()
    const action = (key: string, label: string, onPress: () => void, primary = false, off = disabled) => {
      const props = press(label, "function gate(", off, onPress)
      return guide.authButton(key, label, props.onPress, primary, props.disabled)
    }
    if (state.signingIn) return guide.signInPage({
      key: "waiting", step: 2, title: "Finish sign-in in your browser",
      lede: state.receipt?.text || "Approve access to your workspace, then return here",
      actions: [action("cancel-sign-in", "Cancel", env.cancelSignIn, false, false)],
    })
    return guide.signInStart("Tweety · X", env.shared() === true ? false : undefined, message, disabled, env.signIn,
      manual ? env.signInLocally : undefined)
  }

  function listRow(list: XListItem, active: boolean) {
    return ui.row({
      key: `list:${list.id}`, role: "button", label: `Open ${list.name}`, focusable: true, w: "full",
      pad: space.m, gap: space.m, radius: t.radius.m, fill: active ? t.active : t.raised, hover: t.highlight,
      ...press(list.name, "function listRow(", false, () => env.chooseList(list.id)),
      ...picking(list.name, "function listRow("),
    }, [
      ui.icon("folder", { size: 20, color: t.secondary }),
      ui.col({ grow: 1, minW: 0, gap: space.xs }, [
        title(list.name),
        ui.text(`${list.queries.length} ${list.queries.length === 1 ? "search" : "searches"} · ${list.cadence === "hourly" ? "Tick hourly" : "Manual"} · ${lastTick(list)}`,
          { ...type.body, color: t.secondary, wrap: true, maxLines: 2 }),
      ]),
    ])
  }
  function postRow(item: OutreachItem, active: boolean) {
    const s = displayStatus(item)
    return ui.row({
      key: item.id, role: "button", label: `Open ${item.handle} · ${statusLabel(s, item.mode === "dm")}`, focusable: true,
      w: "full", pad: space.m, gap: space.m, radius: t.radius.m, fill: active ? t.active : t.raised, hover: t.highlight,
      ...press(`${item.handle} post`, "function postRow(", false, () => env.select(item.id)),
      ...picking(`${item.handle} post`, "function postRow("),
    }, [
      guide.avatar(item.name, true),
      ui.col({ grow: 1, minW: 0, gap: space.xs }, [
        row(ui.text(item.handle, { ...type.row, color: t.text, wrap: true }), badge(s, item.mode === "dm")),
        ui.text(item.originalPost || item.matchReason || item.topic, { ...type.body, color: t.secondary, wrap: true, maxLines: 2 }),
        item.matchReason ? caption(item.matchReason) : null,
      ]),
    ])
  }
  function metric(label: string, amount: number, detail: string) {
    return ui.col({ key: label, grow: 1, w: 0, minW: 0, minH: 136, pad: space.l, gap: space.xs, ...guide.frame,
      ...region(label, `metric("${label}"`) }, [
      note(label),
      ui.text(String(amount), { ...type.heading, size: 32, color: t.text, tabular: true }),
      caption(detail),
    ])
  }
  function dashboard() {
    const line = (parts: UiNode[]) => ui.row({ w: "full", gap: space.m, align: "stretch" }, parts)
    const sent = items.filter(i => status(i) === "sent").slice(-3).reverse()
    const hourly = state.lists.filter(l => l.cadence === "hourly").length
    const saved = state.saved || state.loading
    const results = [
      metric("To review", pending, "Replies waiting for you"),
      metric("Replied", visibleItems(items, "sent").length, "Delivered replies and DMs"),
      metric("Unsent", items.filter(i => displayStatus(i) === "blocked").length, "Need another look"),
      metric("Lists", state.lists.length, hourly ? `${hourly} tick hourly` : "None tick hourly"),
    ]
    return ui.col({ key: "dashboard", grow: 1, minH: 0, w: "full", scrollY: true, gap: space.l }, [
      pending || state.lists.length ? ui.row({ key: "dashboard-actions", gap: space.s, align: "center", wrap: !split, w: "full",
        fill: t.active, pad: space.m, radius: t.radius.m }, [
        ui.col({ grow: 1, minW: 120 }, [
          title(pending ? `${pending} ${pending === 1 ? "draft" : "drafts"} ready to review` : `${state.lists.length} ${state.lists.length === 1 ? "list" : "lists"} saved`),
        ]),
        row(pending ? button("tab", `Open Outbox (${pending})`, () => env.tab("Outbox")) : null,
          !manual ? button("lists", state.lists.length ? "Open Lists" : "New list", () => { env.tab("Lists"); if (!state.lists.length) env.toggleSheet() }) : null),
      ]) : null,
      width >= 765 ? line(results) : ui.col({ w: "full", gap: space.m }, [line(results.slice(0, 2)), line(results.slice(2))]),
      manual ? note("This folder holds saved drafts for local review. Sign in to S’more to tick lists and send replies.") : null,
      !manual ? ui.row({ w: "full", align: "center", gap: space.s, wrap: true }, [
        ui.col({ grow: 1, minW: 112 }, [ui.text("Lists", { ...type.subhead, role: "heading", color: t.text })]),
        button("new-list", "New list", env.toggleSheet, { icon: "plus" }),
      ]) : null,
      !manual && state.lists.length ? ui.col({ key: "lists", w: "full", role: "group", label: "Lists", gap: space.s }, [
        ...state.lists.slice(0, 4).map(list => listRow(list, false)),
        ui.col({ pad: space.xs }, [link("lists", `All lists (${state.lists.length})`, () => env.tab("Lists"))]),
      ]) : null,
      !manual && !state.lists.length ? note("Create a list of searches to find posts worth a reply. Each tick uses S’more credits.") : null,
      ui.col({ key: "replies", w: "full", role: "group", label: "Replied posts", gap: space.s }, [
        ui.row({ w: "full", gap: space.s, align: "center", justify: "between", wrap: true }, [
          title("Recent replies"), saved ? caption(savedCaption(state.loading || env.checkingAccounts(), "replies")) : caption("Saved drafts"),
        ]),
        ...sent.map(item => postRow(item, false)),
        !sent.length ? note("No replies sent yet. Review the drafts in Outbox.") : null,
      ]),
      state.sender ? card("sender-health", [
        ui.row({ w: "full", align: "center", justify: "between", gap: space.s, wrap: true }, [
          row(guide.avatar(state.sender.handle, true), title(state.sender.handle), ui.badge({ text: "Connected", variant: "success" })),
          caption(!state.settings.learning ? "Voice learning off" : `${state.sender.sentRepliesCount} / ${state.settings.threshold} confirmed replies learned`),
        ]),
      ]) : senderCard(),
      saved && state.lists.length ? caption(savedCaption(state.loading || env.checkingAccounts(), "lists and replies")) : null,
    ])
  }
  function listSetup() {
    const disabled = busy()
    const queryLines = editors.queries.Text().split(/\r?\n/).map(s => s.trim()).filter(Boolean)
    const tooMany = queryLines.length > 5
    const empty = !editors.name.Text().trim() || !queryLines.length
    return card("list-setup", [
      row(ui.text("New list", { ...type.name, color: t.text, grow: 1 }),
        !split ? button("back", "Back to lists", env.toggleSheet, { icon: "arrow-left", small: true }) : null),
      ui.field({ key: "list-name", label: "List name", editor: editors.name, w: "full", minW: 0, placeholder: "List name",
        keys: ["Escape"], disabled }),
      note("Search queries · One per line, up to 5"),
      ui.field({ key: "list-queries", label: "Search queries, one per line", editor: editors.queries, w: "full", minW: 0,
        minH: 64, multiline: true, invalid: tooMany, keys: ["Escape"], placeholder: "Offline maps\nTrail planning", disabled }),
      tooMany ? alert(`Enter up to 5 search queries (currently ${queryLines.length}).`) : null,
      row(ui.text("Tick hourly", { grow: 1, minW: 0, shrink: true, wrap: true, ...type.row, color: t.text }),
        toggle("list-cadence", "Tick hourly", state.cadence === "hourly", disabled, env.toggleCadence)),
      note(cost),
      !state.signedIn ? note("Sign in to S’more to save this list.") : null,
      button("create-list", "Create list", env.createList, { primary: true, small: true,
        disabled: disabled || empty || tooMany || !env.online() || !!state.error }),
    ])
  }
  function listDetails(list: XListItem) {
    const disabled = busy() || !!state.error
    const hourly = list.cadence === "hourly"
    return ui.col({ key: `list:${list.id}`, gap: space.m, w: "full" }, [
      ui.text(list.name, { ...type.name, grow: 1, minW: 120, color: t.text, wrap: true }),
      caption(`${list.queries.length} ${list.queries.length === 1 ? "search" : "searches"} · ${lastTick(list)}`),
      divider(),
      ui.col({ w: "full", gap: space.xs, pad: space.m, radius: t.radius.m, fill: t.raised, border: t.border, borderWidth: 1 }, [
        ...list.queries.map(q => ui.text(q, { ...type.body, color: t.text, wrap: true, selectable: true })),
      ]),
      divider(),
      row(button("tick", "Tick now", () => env.tick(list.id), { primary: true, disabled: disabled || !env.online() || !state.signedIn }),
        link("account", "Open S’more account", () => env.openAccount())),
      ui.row({ w: "full", minW: 0, gap: space.s, align: "center" }, [
        ui.col({ grow: 1, minW: 0, gap: space.xs }, [
          ui.text(hourly ? "Included in the List refresh routine" : "Manual list", { ...type.row, color: t.text, wrap: true }),
          ui.text("Schedule the routine with /tweety-routines. Each tick uses credits.", { ...type.caption, color: t.secondary, wrap: true }),
        ]),
        toggle("auto-tick", "Tick hourly", hourly, disabled || !state.signedIn, () => env.toggleHourly(list.id)),
      ]),
      note(cost),
    ])
  }
  function lists() {
    if (manual) return ui.col({ w: "full", grow: 1, minH: 0, scrollY: true, gap: space.m }, [
      card("manual", [title("Saved drafts"), note("This folder holds drafts for local review. Tick lists and send replies in a folder with online delivery.")]),
    ])
    const query = editors.search.Text().trim().toLowerCase()
    const visible = state.lists.filter(l => !query || l.name.toLowerCase().includes(query) || l.queries.some(q => q.toLowerCase().includes(query)))
    const chosen = visible.find(l => l.id === state.listId)
    const selected = split ? chosen ?? visible[0] : chosen
    const inline = width >= 800
    const search = guide.search(editors.search, "Search lists", !inline)
    const narrow = !split && (state.listOpen || state.sheet)
    const column = ui.col({
      key: `lists:${query}`, w: split ? t.panel.listWidth : "full", h: "full", minH: 0, scrollY: true, gap: space.xs, pad: space.s, ...guide.frame,
    }, [
      row(ui.text("Lists", { ...type.row, color: t.text, grow: 1 }), button("new-list", "New list", env.toggleSheet, { icon: "plus", small: true })),
      ...visible.map(list => listRow(list, !!state.listOpen && chosen?.id === list.id)),
      !visible.length ? ui.col({ key: "empty", pad: space.m, gap: space.xs }, [
        title(state.lists.length ? "No matching lists" : "No lists yet"),
        note(state.lists.length ? "Try another name or search." : "Create a list of searches to find posts worth a reply."),
      ]) : null,
      state.saved ? caption(savedCaption(state.loading, "lists")) : null,
    ])
    const page = state.sheet ? listSetup() : selected && (split || state.listOpen) ? listDetails(selected) : note("Select a list to see its searches.")
    return ui.col({ w: "full", grow: 1, minH: 0, gap: space.l }, [
      narrow ? row(button("back", "Lists", () => { if (state.sheet) env.toggleSheet(); else env.closeList() }, { icon: "arrow-left" })) :
        inline ? ui.row({ w: "full", gap: space.m, align: "center" }, [search]) : ui.col({ w: "full", gap: space.xs }, [search]),
      ui.row({ w: "full", grow: 1, minH: 0, gap: space.l }, [
        narrow ? null : column,
        narrow || split ? detail(`detail:${state.sheet ? "new" : selected?.id ?? "none"}`, [page]) : null,
      ]),
    ])
  }
  function matches(item: OutreachItem, query: string) {
    return !query || [item.name, item.handle, item.originalPost, item.matchReason, item.notes, text(item, "reply"), text(item, "dm")]
      .some(value => value?.toLowerCase().includes(query))
  }
  function outbox() {
    const query = editors.search.Text().trim().toLowerCase()
    const found = items.filter(i => matches(i, query))
    const counts = Object.fromEntries(filters.map(([id, label]) => [label, id === "all" ? found.length : visibleItems(found, id).length]))
    const visible = visibleItems(found, state.filter, state.oldest)
    const selected = visible.find(i => i.id === state.selectedId) ?? (split ? visible[0] : undefined)
    if (selected && selected.id !== state.selectedId) env.select(selected.id)
    const inline = width >= 800
    const views = ui.row({ scrollX: true, minW: 0, grow: inline ? 1 : undefined, w: inline ? undefined : "full" }, [
      guide.countedTabs("filter", "Show posts", filters.map(([, label]) => label), counts, labelFor(state.filter), busy(),
        label => env.filter(filterFor(label)), width < 550 || inline && width < 880),
    ])
    const search = guide.search(editors.search, "Search posts or replies", !inline)
    const narrow = !split && !!selected && state.picked
    const index = selected ? visible.indexOf(selected) : -1
    const column = ui.col({
      key: `posts:${state.filter}:${query}`, w: split ? t.panel.listWidth : "full", h: "full", minH: 0, scrollY: true, gap: space.xs, pad: space.s, ...guide.frame,
    }, [
      row(ui.text("Posts", { ...type.row, color: t.text, grow: 1 }),
        button("sort", state.oldest ? "Oldest first" : "Newest first", env.toggleSort, {
          small: true, help: state.oldest ? "Show newest posts first" : "Show oldest posts first" })),
      ...visible.map(item => postRow(item, selected?.id === item.id)),
      !visible.length ? ui.col({ key: "empty", pad: space.m, gap: space.xs }, [
        title(state.loading ? "Loading posts…" : query ? "No matching posts" : `No ${labelFor(state.filter).toLowerCase()} posts`),
        state.loading ? null : note(query ? "Try a handle, a list or a few words of the post." : manual ? "This folder holds saved drafts to review." :
          !env.online() ? "Sign in to find posts or open a folder with saved drafts." : "Tick a list in Lists to look for posts."),
        query || state.filter !== "all" ? button("show-all", "Show all posts", () => { editors.search.SetText(""); env.filter("all") }, { small: true }) : null,
      ]) : null,
      state.saved ? caption(savedCaption(state.loading, "replies")) : null,
    ])
    return ui.col({ w: "full", grow: 1, minH: 0, gap: space.l }, [
      narrow ? row(button("back", "Posts", env.back, { icon: "arrow-left" }), space_(),
        iconButton("prev", "chevron-left", "Previous post", () => env.select(visible[index - 1].id), busy() || index <= 0),
        ui.text(`${index + 1} / ${visible.length}`, { ...type.caption, tabular: true, color: t.secondary }),
        iconButton("next", "chevron-right", "Next post", () => env.select(visible[index + 1].id), busy() || index >= visible.length - 1)) :
        inline ? ui.row({ w: "full", align: "center", gap: space.m }, [views, search]) :
          ui.col({ w: "full", gap: space.xs }, [search, views]),
      ui.row({ w: "full", grow: 1, minH: 0, gap: space.l }, [
        narrow ? null : column,
        narrow || split ? detail(`detail:${selected?.id ?? state.filter}`, [selected ? compose(selected) : note("Select a post to review its reply.")]) : null,
      ]),
    ])
  }
  function postBody(post: Post, small: boolean) {
    const lines: UiNode[] = []
    for (const paragraph of post.text.replace(/\r\n/g, "\n").split(/\n[ \t]*\n+/)) {
      if (paragraph.trim()) lines.push(ui.text(paragraph, { key: `p${lines.length}`, w: "full", minW: 0, wrap: true, selectable: true,
        dir: "auto", size: small ? type.caption.size : type.body.size, lineHeight: small ? type.caption.lineHeight : type.body.lineHeight,
        color: small ? t.secondary : t.text }))
    }
    if (post.mediaCount) lines.push(ui.row({ key: "media", gap: space.xs + 1, align: "center" }, [
      ui.icon("photo", { size: type.caption.size, color: t.secondary }), note("Media in the original post"),
    ]))
    for (const url of post.links || []) {
      if (typeof url !== "string" || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(url)) continue
      lines.push(link(`source-${url}`, url.slice(19), () => env.link(url)))
    }
    return ui.col({ w: "full", minW: 0, gap: small ? space.s : space.m }, lines)
  }
  function related(post: RelatedPost) {
    return ui.frame({ key: post.postUrl, w: "full", direction: "col", gap: space.xs + 2, pl: space.m,
      border: t.border, borderSides: [0, 0, 0, 2] }, [
      ui.row({ w: "full", gap: space.xs, align: "center" }, [
        ui.text(`${relation[post.kind]} ${post.handle}`, { ...type.caption, color: t.secondary, shrink: true, minW: 0, wrap: true, grow: 1 }),
        link(`source-${post.postUrl}`, `Open ${post.handle} on X`, () => env.link(post.postUrl)),
      ]),
      postBody(post, true), post.postDate ? caption(stamp(post.postDate)) : null,
    ])
  }
  function conversation(item: OutreachItem) {
    const full = contextFor(item, state.context)
    const thread = (full.thread.length ? full.thread : item.thread || []).filter(p => p.text && postLink(p.postUrl))
    const parents = thread.filter(p => p.kind === "root" || p.kind === "parent")
    const others = thread.filter(p => p.kind !== "root" && p.kind !== "parent")
    const nearest = parents[parents.length - 1] || others[0]
    const children: UiNode[] = []
    if (nearest) {
      const label = `${relation[nearest.kind]} ${nearest.handle}${thread.length > 1 ? `  +${thread.length - 1}` : ""}`
      children.push(ui.row({ key: "thread", w: "full", align: "center", gap: space.xs + 2, role: "button", focusable: true,
        label: state.expanded ? "Hide thread context" : `Show thread: ${label}`, hover: t.highlight, radius: t.radius.xs,
        onPress: () => { if (live()) env.expand() }, py: space.xs }, [
        ui.icon("branch", { color: t.secondary, size: type.body.size }),
        ui.text(state.expanded ? "Hide thread context" : label, { ...type.caption, shrink: true, minW: 0, wrap: true,
          color: t.secondary, weight: "medium" }),
        ui.icon(state.expanded ? "chevron-down" : "chevron-right", { size: type.caption.size, color: t.secondary }),
      ]))
      if (state.expanded) for (const post of parents) children.push(related(post))
    }
    const meta = [item.name !== item.handle && item.handle, item.postDate && stamp(item.postDate)].filter(Boolean).join(" · ")
    children.push(ui.row({ key: "author", w: "full", align: "center", gap: space.m }, [
      guide.avatar(item.name),
      ui.col({ grow: 1, minW: 0, shrink: true, gap: space.xs }, [
        title(item.name),
        meta ? ui.text(meta, { ...type.caption, color: t.secondary, wrap: true }) : null,
      ]),
      !postLink(item.postUrl) ? null : link("open-post", "Open on X", () => env.link(item.postUrl)),
    ]))
    const topic = item.topic !== item.originalPost ? item.topic : ""
    if (item.matchReason || topic) children.push(caption((item.matchReason || topic).replace(/\s+/g, " ").trim()))
    if (full.text) children.push(postBody(full, false))
    else children.push(note("Post text unavailable"))
    if (state.expanded) for (const post of others) children.push(related(post))
    return ui.col({ key: `context-${item.id}-${state.expanded}`, w: "full", minW: 0, gap: space.m }, children)
  }
  function voiceControls() {
    const { phase, seconds, desktop, name, heard, level } = voice.state
    const recording = phase === "recording"
    const silent = desktop && !heard && seconds >= 2
    const controls = ui.row({ w: "full", gap: space.xs + 2, align: "center", wrap: true }, [
      ui.icon("waveform", { size: t.size.l, color: recording ? t.bad.fg : t.secondary }),
      note(recording ? `${desktop ? "Recording" : "Live"}  ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
        : phase === "starting" ? "Starting mic…" : "Transcribing locally…"),
      space_(),
      button("cancel-voice", "Discard", voice.cancel, { small: true, help: "Discard recording and restore the draft" }),
      ...(recording ? [button("stop-voice", "Stop & insert", () => { void voice.stop() }, { icon: "stop", small: true, primary: true })] : []),
    ])
    if (!recording) return controls
    return ui.col({ w: "full", gap: space.s }, [
      ui.row({ key: "input-level", w: "full", gap: space.m, align: "center" }, [
        ui.text(name, { ...type.caption, color: t.secondary, truncate: true, minW: 0, grow: 1, shrink: true }),
        ...(desktop ? [ui.row({ key: "meter", label: `Input level ${Math.round(level * 100)}%`, gap: 2 },
          Array.from({ length: 16 }, (_, i) =>
            ui.box({ key: `level-${i}`, w: 4, h: 9, radius: 1, fill: i < level * 16 ? t.good.fg : t.border }))) ] : []),
      ]),
      controls,
      ...(silent ? [note("No input yet. If the meter stays flat, discard and choose another mic")] : []),
    ])
  }
  function compose(item: OutreachItem) {
    const field = state.field
    const voiceActive = voice.state.phase !== "idle"
    const disabled = busy()
    const notes = field === "notes"
    const readOnly = !notes && locked(status(item, field))
    const editor = editors[field]
    const changed = !notes && text(item, field) !== (field === "reply" ? item.originalReply : item.originalDm)
    const length = field === "reply" ? replyLength(editor.Text()) : Array.from(editor.Text()).length
    const error = !notes && !readOnly && length && (field === "reply" || item.optedInAt) ? issue(item, field) : ""
    const current = displayStatus(item, field)
    const children: UiNode[] = [conversation(item)]
    children.push(ui.row({ w: "full", align: "center", gap: space.xs + 2, wrap: true }, [
      guide.tabs("fields", "Draft fields", [
        { id: "reply", label: "Public reply" }, { id: "dm", label: "Follow-up DM" }, { id: "notes", label: "Notes" },
      ], field, disabled, id => env.field(id as Field), true),
      space_(),
      !notes && current !== "pending" ? badge(current, field === "dm") : null,
    ]))
    if (notes && state.settings.learning && item.mode === "reply" && !locked(item.status) && env.canSend())
      children.push(note("Send & learn saves these notes with your delivered reply. Personalized drafts use your final replies."))
    if (field === "dm" && !item.optedInAt) children.push(ui.row({ gap: space.xs + 2, align: "center", w: "full" }, [
      ui.icon("lock", { size: type.body.size, color: t.secondary }),
      ui.text(item.status === "sent" ? "Confirm they asked for a DM before continuing" : "Draft only until they opt in after your public reply",
        { ...type.caption, color: t.secondary, shrink: true, minW: 0, wrap: true }),
    ]))
    if (!notes && current === "blocked") children.push(note("This message wasn’t sent. Check the recipient and text before continuing."))
    if (readOnly) {
      children.push(ui.text(editor.Text(), { ...type.message, w: "full", wrap: true, selectable: true }))
      if (status(item, field) !== "sent") children.push(note("Delivery is unconfirmed. This message is locked to prevent a duplicate."))
      else if (field === "reply" && item.replyUrl && postLink(item.replyUrl)) children.push(
        button("view-reply", "View sent reply", () => env.link(item.replyUrl!), { small: true }))
    } else {
      children.push(ui.field({
        key: `${field}-${item.id}`, label: notes ? "Drafting notes" : field === "dm" ? "Follow-up DM" : "Public reply",
        w: "full", minW: 0, minH: 64, editor, multiline: true, readOnly: disabled, invalid: !!error && !voiceActive,
        keys: voiceActive ? ["Mod+Alt+M", "Escape"] : ["Mod+Alt+M"],
        placeholder: notes ? "Add a note…" : field === "reply" ? "Write or dictate a reply…" : "Write or dictate a DM…",
      }))
      if (voiceActive) children.push(voiceControls())
      else {
        const tools: UiNode[] = [
          button("dictate", voice.state.live ? "Dictate live" : "Dictate", () => { void env.dictate() }, {
            icon: "mic", small: true, help: "⌘⌥M · Dictate at the cursor or replace selected text", disabled }),
          iconButton("mic-options", "chevron-down", "Choose microphone or transcription mode", env.chooseMic, disabled),
          ui.keybind({ keys: "mod+alt+m" }),
        ]
        if (changed) tools.push(iconButton("reset", "outline-undo", "Restore original draft", env.reset, disabled))
        tools.push(space_())
        if (state.dirty) tools.push(note(state.error ? "Unsaved" : "Saving…"))
        else if (changed) tools.push(note("Edited"))
        if (!notes) tools.push(ui.text(`${length} / ${field === "reply" ? limit : dmLimit}`,
          { ...type.caption, color: error ? t.bad.fg : t.secondary, tabular: true }))
        children.push(ui.row({ w: "full", align: "center", gap: space.s, wrap: true }, tools))
        if (field === "reply" && item.mode === "reply" && displayStatus(item) === "pending" && !item.replyText && !editor.Text() &&
            state.settings.learning && state.sender && state.sender.sentRepliesCount >= state.settings.threshold && env.canSend()) {
          children.push(button("draft", "Draft in my voice", () => { void env.draft() }, { small: true, disabled: disabled || !!state.error }))
        }
        if (voice.state.message) children.push(ui.row({ key: "mic-help", w: "full", gap: space.xs + 2, align: "center" }, [
          ui.text(voice.state.message, { role: "alert", wrap: true, minW: 0, shrink: true, grow: 1, ...type.caption, color: t.secondary }),
          button("mic-settings", "Mic settings", env.chooseMic, { small: true }),
          iconButton("dismiss-voice", "close", "Dismiss dictation message", voice.dismiss),
        ]))
        if (error) children.push(alert(error))
      }
    }
    children.push(actions(item))
    return ui.col({ key: `compose-${item.id}`, w: "full", minW: 0, gap: space.l }, children)
  }
  function actions(item: OutreachItem) {
    const { field } = state
    const disabled = busy()
    const buttons: UiNode[] = []
    if (field === "notes") {
      buttons.push(note("Notes save with this draft"), space_(),
        button("back-to-draft", "Back to draft", () => env.field(item.mode), { small: true }))
    } else if (field === "dm" && !item.optedInAt && !locked(status(item, field))) {
      if (item.status === "sent") buttons.push(space_(), button("consent", "Confirm opt-in", env.consent, { disabled: disabled || !!state.error }))
      else buttons.push(button("back-to-reply", "Back to reply", () => env.field("reply"), { icon: "arrow-left", small: true }), space_())
    } else if (field === item.mode && (status(item) === "pending" || status(item) === "approved")) {
      const invalid = disabled || !!issue(item, field) || !!state.error
      buttons.push(button("skip", "Skip", () => env.decide("skip"), { small: true }), space_())
      if (!env.canSend()) {
        buttons.push(button("copy-draft", field === "reply" ? "Copy reply" : "Copy DM", env.copyDraft, { icon: "copy", primary: true,
          disabled: invalid || status(item) !== "pending" }))
      } else buttons.push(button("approve", "Review & send", () => env.decide("approve"), { icon: "arrow-right", primary: true,
        help: "Check the sender, recipient and exact text before sending", disabled: invalid }))
    } else {
      const current = status(item, field)
      if (field === item.mode && current === "skipped") buttons.push(button("restore", "Restore draft", () => env.decide("restore"), { small: true }))
      else if (field === "reply" && item.status === "sent") buttons.push(button("view-dm", "View DM", () => env.field("dm"), { small: true }))
      else if (field === item.mode && item.send && current === "checking") {
        buttons.push(button("check-delivery", "Check delivery", env.checkDelivery, { small: true,
          help: state.signedIn ? "Use credits to look up the receipt without sending again" : "Sign in to check delivery",
          disabled: disabled || !state.signedIn || !!state.error }))
      }
      buttons.push(space_(), button("all-posts", "Back to posts", env.back, { small: true }))
    }
    return ui.frame({ key: "actions", w: "full", direction: "row", align: "center", gap: space.xs + 2, wrap: true, px: space.xs, py: space.m,
      border: t.border, borderSides: [1, 0, 0, 0] }, buttons)
  }
  function numberField(key: string, label: string, editor: Editor) {
    return ui.field({ key, label, editor, w: 70, size: "small", disabled: busy() })
  }
  function settings() {
    const disabled = busy()
    const sender = state.sender
    return ui.col({ key: "settings", w: "full", grow: 1, minH: 0, scrollY: true, gap: space.m }, [
      workspaceCard(),
      state.senders.length ? card("sender", [
        title("X account"),
        senderSelect(true),
        sender ? caption(`${sender.handle} · ${sender.sentRepliesCount} confirmed replies`) : note("Choose an account to send replies from."),
      ]) : senderCard(),
      card("learning", [
        title("Learn from confirmed sends"),
        toggle("learning", "Voice learning", state.form.learning, disabled, () => env.toggleSetting("learning")),
        note(state.form.learning ? "Only replies you confirm and send count." : "Learning and personalized drafts are off."),
        row(ui.text("Reply threshold", { ...type.row, color: t.text, grow: 1 }),
          numberField("threshold", "Confirmed reply threshold", editors.threshold)),
        note("Confirmed replies before personalized drafts. Minimum 1."),
      ]),
      card("lists", [
        title("Lists"),
        toggle("default-cadence", "Tick new lists hourly", state.form.cadence === "hourly", disabled, () => env.toggleSetting("cadence")),
        note("Default for new lists. Each tick uses credits."),
        row(ui.text("Max posts per tick", { ...type.row, color: t.text, grow: 1 }),
          numberField("max-posts", "Max posts per tick", editors.maxPostsPerTick)),
        note("Choose 1 to 100."),
      ]),
      card("routines", [
        title("Routines"),
        note("List refresh refreshes the lists marked Tick hourly. Reply check reads delivery receipts. Both start off and never send anything."),
        caption("Choose a schedule or pause a routine with /tweety-routines"),
      ]),
      state.formError ? alert(state.formError) : null,
      row(button("cancel-settings", "Cancel", env.closeSettings, { small: true }), space_(),
        button("save-settings", "Save settings", env.saveSettings, { small: true, primary: true })),
    ])
  }
  function content() {
    if (!state.signedIn && !manual) return ui.col({ key: "panel", grow: 1, minH: 0, w: "full", fill: t.surface }, [gate()])
    const page = state.tab === "Settings" ? settings() : state.tab === "Dashboard" ? dashboard() : state.tab === "Lists" ? lists() : outbox()
    return ui.col({ key: "panel", grow: 1, minH: 0, w: "full", fill: t.surface, gap: space.m, pad: space.l }, [
      navigation(),
      ui.row({ key: `heading:${state.tab}`, enter: "none", exit: "none", layout: false, w: "full", gap: space.s, align: "center", wrap: true }, [
        ui.col({ grow: 1, minW: 112, gap: space.xs }, [
          heading(state.tab), !short ? note(subtitles[state.tab]) : null,
        ]),
        ui.row({ gap: space.xs, align: "center" }, [
          state.senders.length > 1 ? ui.col({ ...guide.frame, radius: t.radius.m, px: space.xs, minH: t.control.height, justify: "center" }, [senderSelect(false)]) : null,
          button("reload", "Refresh", env.reload, { icon: "refresh", help: "Reload lists, posts and connections" }),
          debug.toggle,
        ]),
      ]),
      state.receipt ? ui.col({ key: "receipt", role: "status", gap: space.xs }, [
        notice(state.receipt.text),
        row(state.receipt.cancelReview ? button("cancel-review", "Cancel", state.receipt.cancelReview, { small: true }) : null,
          button("dismiss-receipt", "Dismiss", env.dismissReceipt, { small: true })),
      ]) : null,
      state.error ? ui.col({ gap: space.xs }, [notice(state.error), button("reload-error", "Reload", env.reload, { small: true })]) : null,
      !state.sender && !manual && state.tab !== "Settings" ? caption(state.senders.length ? "Choose an X account to send replies" : "Connect X in S’more to send replies") : null,
      ui.col({ key: `page:${state.tab}`, enter: "none", exit: "none", layout: false, grow: 1, minH: 0, w: "full" }, [page]),
    ])
  }
  return { content }
}

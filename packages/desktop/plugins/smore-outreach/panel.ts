import ui from "@opencode/ui"
import type { OutreachEnv } from "./init"
import type { Field, FilterTab, OutreachItem, OutreachStatus, Post, RelatedPost } from "./types"
import { displayStatus, dmLimit, edited, issue, limit, locked, postLink, replyLength, status, text, visibleItems } from "./queue"

const labels = {
  pending: "Draft", approved: "Approved", skipped: "Skipped", checking: "Check chat",
  queued: "In chat", submitted: "In S’more", sent: "Sent on X", blocked: "Blocked",
}
const relation = { root: "Thread starter", parent: "Replying to", quote: "Quoted post", followup: "Follow-up", reply: "Reply" }

function muted(value: string) {
  return ui.text(value, { size: 12, color: "text-base", lineHeight: 17, wrap: true })
}
function heading(value: string) {
  return ui.text(value, { size: 14, weight: "semibold", color: "text-strong", shrink: true, minW: 0, truncate: true })
}
function chip(s: OutreachStatus | "blocked") {
  return ui.badge({ text: labels[s], variant: s === "approved" || s === "sent" ? "success"
    : s === "checking" || s === "blocked" ? "warning" : s === "queued" || s === "submitted" ? "accent" : "subtle" })
}
function avatar(name: string) {
  const words = name.trim().split(/\s+/)
  const initials = (words[0].slice(0, 1) + (words.length > 1 ? words[words.length - 1].slice(0, 1) : "")).toUpperCase()
  const colors: Color[] = ["avatar-blue", "avatar-green", "avatar-purple", "avatar-cyan", "avatar-orange"]
  return ui.col({ w: 34, h: 34, radius: 17, fill: colors[(name.charCodeAt(0) || 0) % colors.length],
    align: "center", justify: "center" }, [
    ui.text(initials, { color: "avatar-text", weight: "semibold", size: 13 }),
  ])
}
function stamp(s: string) {
  const date = /^(\d{4})-(\d\d)-(\d\d) (.+)$/.exec(s)
  if (!date) return s
  const month = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[Number(date[2]) - 1]
  return `${month} ${Number(date[3])} · ${date[4]}`
}
function icon(key: string, name: string, label: string, action: () => void, disabled = false) {
  return ui.iconButton({ key, icon: name, label, help: label, size: "small", variant: "ghost-muted",
    disabled, onPress: action })
}
function bar(children: UiNode[], pad: number, footer = false) {
  return ui.frame({ w: "full", direction: "row", align: "center", gap: 8, px: pad, py: footer ? 12 : 10,
    border: "border-weak", borderSides: footer ? [1, 0, 0, 0] : [0, 0, 1, 0] }, children)
}
const space = () => ui.box({ grow: 1, minW: 0 })

export function renderSidebar(view: View, env: OutreachEnv) {
  const q = env.state.queue
  const version = env.version()
  if (!q?.items.length) return null
  const counts: [FilterTab, string][] = [["pending", "to review"], ["blocked", "blocked"], ["checking", "to check"],
    ["approved", "approved"], ["queued", "in chat"], ["submitted", "in S’more"], ["sent", "sent"], ["skipped", "skipped"]]
  const summary = counts.map(([key, label]) => {
    const n = visibleItems(q.items, key).length
    return n ? `${n} ${label}` : ""
  }).filter(Boolean).join(" · ")
  return view.Memo("outreach-sidebar", `${version}:${summary}`, () =>
    ui.col({ key: "outbox", role: "button", label: "Open X outbox", onPress: env.open,
      w: "full", gap: 3, px: 10, py: 7, radius: 6, hover: "surface-hover" }, [
      ui.row({ w: "full", align: "center", gap: 8 }, [
        ui.icon("speech-bubble", { size: 15, color: "icon-base" }),
        ui.text("X outbox", { size: 13, weight: "medium", color: "text-chrome" }),
        space(), ui.icon("chevron-right", { size: 12, color: "icon-weak" }),
      ]), muted(summary),
    ]))
}

function pinBar(env: OutreachEnv, pad: number) {
  const { state } = env
  if (state.queue?.delivery === "manual") return bar([
    ui.icon("check", { size: 14, color: "icon-base" }), muted("Manual review · Nothing is sent to chat or X"),
  ], pad)
  const session = state.destination
  const busy = state.busy || state.loading || env.voice.state.phase !== "idle"
  return ui.frame({ key: "destination", w: "full", direction: "row", align: "center", gap: 7, px: pad, py: 5,
    border: "border-weak", borderSides: [0, 0, 1, 0] }, [
    ui.icon("speech-bubble", { size: 14, color: "icon-base" }),
    ui.text(session ? `Pinned: ${session.title}` : state.pinMessage, { minW: 0, grow: 1, shrink: true, size: 12,
      truncate: !!session, wrap: !session, help: session ? `${session.title} · ${session.id}` : state.pinMessage,
      color: session ? "text-base" : "text-strong" }),
    ...(session ? [icon("open-pin", "arrow-up-right", "Open pinned session", env.openPin, busy)] : []),
    ui.button({ key: "change-pin", text: session ? "Change" : "Pin session", variant: "outline",
      size: "small", disabled: busy, onPress: env.changePin }),
  ])
}

function postBody(post: Post, env: OutreachEnv, small: boolean) {
  const lines: UiNode[] = []
  // Separate paragraph nodes preserve X's blank lines in the native text renderer.
  for (const paragraph of post.text.replace(/\r\n/g, "\n").split(/\n[ \t]*\n+/)) {
    if (paragraph.trim()) lines.push(ui.text(paragraph, { key: `p${lines.length}`, w: "full", minW: 0, wrap: true, selectable: true,
      dir: "auto", size: small ? 13 : 14, lineHeight: small ? 19 : 21, color: small ? "text-base" : "text-strong" }))
  }
  if (post.mediaCount) lines.push(ui.row({ key: "media", gap: 5, align: "center" }, [
    ui.icon("photo", { size: 13, color: "icon-weak" }), muted("Media in the original post"),
  ]))
  for (const url of post.links || []) {
    if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(url)) continue
    lines.push(ui.row({ key: url, role: "link", help: url, gap: 6, align: "center", onPress: () => env.link(url) }, [
      ui.icon("github", { size: 14 }),
      ui.text(url.slice(19), { size: 12, color: "text-interactive", wrap: true, shrink: true, minW: 0 }),
    ]))
  }
  return ui.col({ w: "full", minW: 0, gap: small ? 7 : 10 }, lines)
}

function related(post: RelatedPost, env: OutreachEnv) {
  return ui.frame({ key: post.postUrl, w: "full", direction: "col", gap: 6, pl: 11,
    border: "border-base", borderSides: [0, 0, 0, 2] }, [
    ui.row({ w: "full", gap: 5, align: "center" }, [
      ui.text(`${relation[post.kind]} ${post.handle}`, { size: 12, weight: "medium", color: "text-base",
        shrink: true, minW: 0, wrap: true }), space(),
      icon(`source-${post.postUrl}`, "arrow-up-right", `Open ${post.handle} on X`, () => env.link(post.postUrl)),
    ]),
    postBody(post, env, true), muted(stamp(post.postDate)),
  ])
}

function conversation(item: OutreachItem, env: OutreachEnv, narrow: boolean) {
  const { context, expanded } = env.state
  const cached = context[item.postUrl]
  const full = cached?.text && cached.handle === item.handle && cached.postUrl === item.postUrl ? cached : undefined
  const thread = (full?.thread || []).filter(p => p.text && postLink(p.postUrl))
  const parents = thread.filter(p => p.kind === "root" || p.kind === "parent")
  const others = thread.filter(p => p.kind !== "root" && p.kind !== "parent")
  const nearest = parents[parents.length - 1] || others[0]
  const name = item.name || item.handle
  const children: UiNode[] = []
  if (nearest) {
    const label = `${relation[nearest.kind]} ${nearest.handle}${thread.length > 1 ? `  +${thread.length - 1}` : ""}`
    children.push(ui.row({ key: "thread", w: "full", align: "center", gap: 6, role: "button",
      label: expanded ? "Hide thread context" : `Show thread: ${label}`, onPress: env.expand, py: 4,
      hover: "surface-hover", radius: 4 }, [
      ui.icon("branch", { color: "icon-weak", size: 14 }),
      ui.text(expanded ? "Hide thread context" : label, { shrink: true, minW: 0, wrap: true, size: 12,
        color: "text-interactive", weight: "medium" }),
      ui.icon(expanded ? "chevron-down" : "chevron-right", { size: 12, color: "icon-weak" }),
    ]))
    if (expanded) for (const post of parents) children.push(related(post, env))
  }
  children.push(ui.row({ key: "author", w: "full", align: "center", gap: 10 }, [
    avatar(name),
    ui.col({ minW: 0, shrink: true, grow: 1, gap: 2 }, [
      heading(name),
      ui.text(narrow || !item.postDate ? item.handle : `${item.handle}  ·  ${stamp(item.postDate)}`,
        { size: 12, color: "text-base", wrap: true, w: "full" }),
    ]),
    narrow ? icon("open-post", "arrow-up-right", "Open thread on X", () => env.link(item.postUrl))
      : ui.button({ key: "open-post", text: "Open on X", icon: "arrow-up-right", size: "small", variant: "ghost",
        help: item.postUrl, onPress: () => env.link(item.postUrl) }),
  ]))
  if (narrow && item.postDate) children.push(muted(stamp(item.postDate)))
  if (full) children.push(postBody(full, env, false))
  else {
    children.push(muted("Saved excerpt · Open X for the full conversation"))
    if (item.originalPost) children.push(postBody({ ...item, text: item.originalPost }, env, false))
  }
  if (expanded) for (const post of others) children.push(related(post, env))
  return ui.col({ w: "full", minW: 0, gap: 12 }, children)
}

function voiceControls(env: OutreachEnv, narrow: boolean) {
  const { voice } = env
  const { phase, seconds, desktop, name, heard, level } = voice.state
  const recording = phase === "recording"
  const silent = desktop && !heard && seconds >= 2
  const controls = ui.row({ w: "full", gap: 6, align: "center", wrap: true }, [
    ui.icon("waveform", { size: 16, color: recording ? "status-danger" : "icon-weak" }),
    muted(recording ? `${desktop ? "Recording" : "Live"}  ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
      : phase === "starting" ? "Starting mic…" : "Transcribing locally…"),
    space(),
    ui.button({ key: "cancel-voice", text: "Discard", help: "Discard recording and restore the draft",
      variant: "ghost", size: "small", onPress: voice.cancel }),
    ...(recording ? [ui.button({ key: "stop-voice", text: narrow ? "Stop" : "Stop & insert", icon: "stop", size: "small", variant: "primary",
      onPress: () => { void voice.stop() } })] : []),
  ])
  if (!recording) return controls
  const meter = ui.row({ key: "input-level", w: "full", gap: 10, align: "center" }, [
    ui.text(name, { size: 12, color: "text-base", truncate: true, minW: 0, grow: 1, shrink: true }),
    ...(desktop ? [ui.row({ key: "meter", label: `Input level ${Math.round(level * 100)}%`, gap: 2 },
      Array.from({ length: narrow ? 10 : 16 }, (_, i) =>
        ui.box({ key: `level-${i}`, w: 4, h: 9, radius: 1, fill: i < level * (narrow ? 10 : 16) ? "status-success" : "border-base" })))
    ] : []),
  ])
  return ui.col({ w: "full", gap: 7 }, [meter, controls,
    ...(silent ? [muted("No input yet. If the meter stays flat, discard and choose another mic")] : []),
  ])
}

function compose(item: OutreachItem, env: OutreachEnv, narrow: boolean) {
  const { state, editors, voice } = env
  const field = state.field
  const voiceActive = voice.state.phase !== "idle"
  const disabled = state.busy || state.loading || voiceActive
  const notes = field === "notes"
  const readOnly = !notes && locked(status(item, field))
  const editor = editors[field]
  const changed = !notes && text(item, field) !== (field === "reply" ? item.originalReply : item.originalDm)
  const length = field === "reply" ? replyLength(editor.Text()) : Array.from(editor.Text()).length
  const error = !notes && !readOnly && (field === "reply" || item.optedInAt) ? issue(item, field) : ""
  const children: UiNode[] = []
  children.push(ui.row({ w: "full", align: "center", gap: 6 }, [
    ui.tabs({ key: "fields", value: field, size: "small", variant: "underline", items: [
      { id: "reply", label: narrow ? "Reply" : "Public reply" },
      { id: "dm", label: narrow ? "DM" : "Follow-up DM" }, { id: "notes", label: "Notes" },
    ], onChange: (e: UiEvent) => { if (e.value) env.field(e.value as Field) } }),
    space(),
    ...(!notes && displayStatus(item, field) !== "pending" ? [chip(displayStatus(item, field))] : []),
  ]))
  if (notes) children.push(muted(state.queue?.delivery === "manual" ? "Notes stay in this folder"
    : "What should prose-1 change next time? Notes stay private to your workspace and chat"))
  if (field === "dm" && !item.optedInAt) children.push(ui.row({ gap: 6, align: "center", w: "full" }, [
    ui.icon("lock", { size: 14, color: "icon-weak" }),
    ui.text(item.status === "sent" ? "Confirm they asked for a DM before approving" : "Draft only until they opt in after your public reply",
      { size: 12, color: "text-base", shrink: true, minW: 0, wrap: true }),
  ]))
  if (!notes && displayStatus(item, field) === "blocked")
    children.push(muted("Approved but unsent. Check the reason in chat before approving again"))
  if (readOnly) {
    children.push(ui.text(editor.Text(), { w: "full", wrap: true, selectable: true, size: 14, lineHeight: 21 }))
    if (status(item, field) === "submitted") children.push(muted("Waiting for S’more to confirm delivery"))
    else if (status(item, field) !== "sent") children.push(muted("Check chat for delivery confirmation"))
    else if (field === "reply" && item.replyUrl && postLink(item.replyUrl)) children.push(
      ui.button({ key: "view-reply", text: "View sent reply", size: "small", variant: "outline", onPress: () => env.link(item.replyUrl!) }))
  } else {
    children.push(ui.field({
      key: `${field}-${item.id}`, label: notes ? "Drafting notes" : field === "dm" ? "Follow-up DM" : "Public reply",
      w: "full", minW: 0, editor, multiline: true, readOnly: state.busy || voiceActive, invalid: !!error && !voiceActive,
      keys: voiceActive ? ["Mod+Alt+M", "Escape"] : ["Mod+Alt+M"],
      placeholder: notes ? "Shorter openings, more specific questions…" : "Type or dictate a message…",
    }))
    const tools: UiNode[] = []
    if (voiceActive) {
      children.push(voiceControls(env, narrow))
      return ui.col({ w: "full", minW: 0, gap: 9 }, children)
    }
    tools.push(ui.row({ key: "mic-buttons", align: "center", gap: 2 }, [
      ui.button({ key: "dictate", text: voice.state.live ? "Dictate live" : "Dictate", icon: "mic", size: "small",
        variant: "outline", help: "⌘⌥M · Dictate at the cursor or replace selected text",
        disabled, onPress: () => { void env.dictate() } }),
      icon("mic-options", "chevron-down", "Choose microphone or transcription mode", env.chooseMic, disabled),
    ]))
    if (!narrow) tools.push(muted("⌘⌥M"))
    if (changed && !voiceActive) tools.push(icon("reset", "outline-undo", "Restore original draft", env.reset, disabled))
    tools.push(space())
    if (state.dirty) tools.push(muted(state.error ? "Unsaved" : "Saving…"))
    else if (!narrow && changed) tools.push(muted("Edited"))
    if (!notes) tools.push(ui.text(`${length} / ${field === "reply" ? limit : dmLimit}`,
      { size: 12, color: error ? "status-danger" : "text-base", tabular: true }))
    children.push(ui.row({ w: "full", align: "center", gap: 7 }, tools))
    if (voice.state.message) children.push(ui.row({ key: "mic-help", w: "full", gap: 6, align: "center" }, [
      ui.text(voice.state.message, { role: "alert", wrap: true, minW: 0, shrink: true, grow: 1, size: 12, color: "text-base" }),
      ui.button({ key: "mic-settings", text: "Mic settings", variant: "outline", size: "small", disabled, onPress: env.chooseMic }),
      icon("dismiss-voice", "close", "Dismiss dictation message", voice.dismiss),
    ]))
    if (error) children.push(ui.text(error, { role: "alert", w: "full", wrap: true, size: 12, color: "status-danger" }))
  }
  return ui.col({ w: "full", minW: 0, gap: 9 }, children)
}

function actions(item: OutreachItem, env: OutreachEnv, pad: number, narrow: boolean) {
  const { state } = env
  const { field, queue } = state
  const busy = state.busy || state.loading || env.voice.state.phase !== "idle"
  const buttons: UiNode[] = []
  if (field === "notes" && queue?.delivery === "manual") {
    buttons.push(muted("Notes save with this draft"), space(),
      ui.button({ text: "Back to draft", variant: "outline", size: "small", onPress: () => env.field(item.mode) }))
  } else if (field === "notes") {
    buttons.push(muted(`${queue!.items.filter(edited).length} edited`), space(),
      ui.button({ text: "Refine with prose-1", variant: "primary", disabled: busy || !state.destination || !queue!.items.some(edited) || !!state.error,
        onPress: () => env.toChat("feedback") }))
  } else if (field === "dm" && !item.optedInAt) {
    if (item.status === "sent") buttons.push(space(), ui.button({ text: "Confirm opt-in", variant: "outline",
      disabled: busy, onPress: env.consent }))
    else buttons.push(ui.button({ text: "Back to reply", icon: "arrow-left", variant: "ghost", disabled: busy,
      onPress: () => env.field("reply") }), space())
  } else if (field === item.mode && (status(item) === "pending" || status(item) === "approved")) {
    buttons.push(ui.button({ key: "skip", text: "Skip", variant: "ghost-muted", size: "small", disabled: busy,
      onPress: () => env.decide("skip") }), space())
    if (queue?.delivery === "manual") {
      buttons.push(ui.button({ key: "copy-draft", text: field === "reply" ? "Copy reply" : "Copy DM", variant: "primary",
        disabled: busy || !!issue(item, field) || !!state.error, onPress: env.copyDraft }))
    } else buttons.push(ui.button({ key: "approve", text: "Review & send…",
      icon: narrow ? undefined : "arrow-right", size: narrow ? "small" : "normal", variant: "primary",
      help: "Review the message, then approve it for the agent to send",
      disabled: busy || !state.destination || !!issue(item, field) || !!state.error, onPress: () => env.decide("approve") }))
  } else {
    if (!locked(status(item, field))) buttons.push(ui.button({ text: status(item) === "skipped" ? "Restore draft" : "Undo approval",
      variant: "ghost", size: "small", disabled: busy, onPress: () => env.decide("restore") }))
    else if (field === "reply" && item.status === "sent") buttons.push(ui.button({ text: "View DM", variant: "ghost",
      size: "small", disabled: busy, onPress: () => env.field("dm") }))
    else buttons.push(muted(labels[status(item, field)]))
    buttons.push(space())
    buttons.push(ui.button({ text: "All drafts", variant: "outline", size: "small", disabled: busy, onPress: () => env.screen("list") }))
  }
  return bar(buttons, pad, true)
}

function listView(env: OutreachEnv, pad: number, narrow: boolean) {
  const { state } = env
  const q = state.queue!
  const items = visibleItems(q.items, state.filter)
  const filters: [FilterTab, string][] = [["all", "All"], ["pending", "Drafts"], ["blocked", "Blocked"],
    ["checking", "Check chat"], ["queued", "In chat"], ["submitted", "In S’more"], ["sent", "Sent"],
    ["approved", "Approved"], ["skipped", "Skipped"], ["history", "History"]]
  const rows = items.map(item => ui.col({ key: item.id, w: "full", gap: 8, px: 12, py: 12,
    radius: 8, role: "button", hover: "surface-hover", fill: state.selectedId === item.id ? "surface-selected" : undefined,
    onPress: () => env.select(item.id) }, [
    ui.row({ w: "full", gap: 9, align: "center" }, [
      avatar(item.name || item.handle),
      ui.col({ grow: 1, minW: 0, shrink: true, gap: 2 }, [heading(item.name || item.handle), muted(item.handle)]),
      chip(displayStatus(item)), ui.icon("chevron-right", { size: 14, color: "icon-weak" }),
    ]),
    ui.text(item.topic, { lineHeight: 20, w: "full", wrap: true, size: 13, color: "text-base" }),
  ]))
  const header = bar([
    icon("back", "arrow-left", "Back to draft", () => {
      if (state.selectedId) env.select(state.selectedId, state.field)
      else env.screen("draft")
    }),
    heading("Outbox"), space(),
    ui.select({ key: "filter", value: state.filter, w: narrow ? 125 : 155,
      options: filters.map(([value, title]) => ({ value, label: `${title} (${visibleItems(q.items, value).length})` })),
      onChange: (ev: UiEvent) => env.filter(ev.value as FilterTab) }),
  ], pad)
  const intro = q.delivery === "manual" ? q.campaign || "X drafts" : `${q.sender.handle} · ${q.model}`
  const button = q.delivery === "manual" ? null : ui.button({ text: "Refine with prose-1", variant: "outline",
    disabled: !state.destination || !q.items.some(edited) || state.busy || !!state.error, onPress: () => env.toChat("feedback") })
  return [header, pinBar(env, pad), ui.col({ key: `list-${state.screen}-${state.filter}`, grow: 1, minH: 0, scrollY: true, w: "full", pad, gap: 10 }, [
    muted(intro), ...rows, ...(rows.length ? [] : [heading("No drafts here"),
      ui.button({ text: "Show all drafts", variant: "outline", onPress: () => { env.filter("all"); env.screen("list") } })]),
  ]), bar([muted(`${items.length} ${items.length === 1 ? "message" : "messages"}`), space(), ...(button ? [button] : [])], pad, true)]
}

export function renderPanel(view: View, env: OutreachEnv, props: PanelProps) {
  const { state } = env
  const version = `${props.sessionId}:${props.width}:${props.height}:${env.version()}`
  return view.Memo("outbox-panel", version, () => {
    const q = state.queue
    const receipt = state.receipt
    const narrow = props.width < 400
    const pad = narrow ? 12 : 18
    const root = (nodes: UiNode[]) => ui.col({ w: "full", h: "full", fill: "bg-base", minW: 0 }, [
      ...(receipt ? [ui.row({ key: "chat-receipt", w: "full", align: "center", gap: 8, px: pad, py: 7,
        fill: receipt.kind === "warning" ? "status-warning-bg" : "surface-1" }, [
        ui.icon(receipt.kind === "success" ? "check" : "speech-bubble", {
          size: 15, color: receipt.kind === "success" ? "status-success" : "icon-base",
        }),
        ui.text(receipt.text, { role: receipt.kind === "warning" ? "alert" : "status", size: 12, wrap: true,
          minW: 0, shrink: true, grow: 1, color: "text-base" }),
        ...(receipt.kind === "working" ? [] : [icon("dismiss-chat", "close", "Dismiss chat status", env.dismissReceipt)]),
      ])] : []),
      ...(state.error ? [ui.row({ w: "full", align: "center", gap: 8, pad: 10, fill: "status-warning-bg" }, [
        ui.text(state.error, { role: "alert", shrink: true, minW: 0, wrap: true, size: 12 }),
        ui.button({ text: "Reload", variant: "outline", size: "small", onPress: env.reload }),
      ])] : []), ...nodes,
    ])
    if (!q?.items.length) return root([ui.col({ w: "full", grow: 1, pad: 20, gap: 12, align: "center", justify: "center" }, [
      ui.icon("speech-bubble", { size: 24, color: "icon-weak" }), heading(state.loading ? "Loading outbox…" : "No drafts in this folder"),
      muted("Open a local workspace with .opencode/outreach-queue.json"),
      ui.button({ text: "Reload drafts", variant: "outline", disabled: state.loading, onPress: env.reload }),
    ])])
    const visible = visibleItems(q.items, state.filter)
    const index = visible.findIndex(i => i.id === state.selectedId)
    const item = visible[index]
    if (state.screen !== "draft" || !item) return root(listView(env, pad, narrow))
    const busy = state.busy || state.loading || env.voice.state.phase !== "idle"
    const header = bar([
      ui.button({ text: "Outbox", key: "list", icon: "bullet-list", variant: "ghost", size: "small",
        onPress: () => env.screen("list"), disabled: busy }),
      ...(!narrow ? [ui.text(q.delivery === "manual" ? q.campaign || "X drafts" : q.sender.handle, { size: 12, color: "text-base", shrink: true, minW: 0,
        truncate: true, help: q.delivery === "manual" ? "Manual review" : `${q.campaign} · ${q.model}` })] : []),
      space(),
      icon("reload", "refresh", "Reload drafts and thread context", env.reload, busy),
      icon("prev", "chevron-left", "Previous draft", () => env.select(visible[index - 1].id), busy || index === 0),
      ui.text(`${index + 1} / ${visible.length}`, { size: 12, tabular: true, color: "text-base" }),
      icon("next", "chevron-right", "Next draft", () => env.select(visible[index + 1].id), busy || index === visible.length - 1),
    ], pad)
    const split = props.height >= 520
    const post = ui.col({ key: `context-${item.id}-${state.expanded}`, w: "full", minW: 0, pad,
      ...(split ? { grow: 1, minH: 0, scrollY: true } : {}) }, [conversation(item, env, narrow)])
    const draft = ui.frame({ key: `compose-${item.id}`, direction: "col", w: "full", minW: 0,
      border: "border-weak", borderSides: [1, 0, 0, 0], px: pad, py: 12,
      ...(split ? { maxH: Math.round(props.height * 0.55), scrollY: true } : {}) }, [compose(item, env, narrow)])
    const body = split ? [post, draft] : [ui.col({ key: `body-${item.id}`, grow: 1, minH: 0, w: "full", scrollY: true }, [post, draft])]
    return root([header, pinBar(env, pad), ...body, actions(item, env, pad, narrow)])
  })
}

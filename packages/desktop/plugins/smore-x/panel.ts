import ui from "@opencode/ui"
import type { OutreachEnv } from "./init"
import type { Field, FilterTab, OutreachItem, OutreachStatus, Post, RelatedPost } from "./types"
import { contextFor, displayStatus, dmLimit, issue, limit, locked, postLink, replyLength, status, text, visibleItems, type submission } from "./queue"

const labels = {
  pending: "New", approved: "For review", skipped: "Skipped", checking: "Pending",
  queued: "Pending", submitted: "Pending", sent: "Replied", blocked: "Unsent",
}
const breakableUrl = (url: string) => url.replace(/\S{24}(?=\S)/g, "$&\u200b")
const filters: [FilterTab, string][] = [["pending", "New"], ["sent", "Replied"], ["skipped", "Skipped"], ["all", "All"]]
const relation = { root: "Thread starter", parent: "Replying to", quote: "Quoted post", followup: "Follow-up", reply: "Reply" }

function busy(env: OutreachEnv) {
  return env.state.busy || env.state.loading || env.state.signingIn || env.voice.state.phase !== "idle"
}
function muted(value: string) {
  return ui.text(value, { size: 12, color: "text-base", lineHeight: 17, minW: 0, shrink: true, wrap: true })
}
function heading(value: string) {
  return ui.text(value, { size: 14, weight: "semibold", color: "text-strong", shrink: true, minW: 0, truncate: true })
}
function brandHeading(value: string) {
  return ui.text(value, { role: "heading", size: 16, lineHeight: 22, weight: "semibold", color: "text-strong",
    shrink: true, minW: 0, truncate: true, noWrap: true })
}
function alert(value: string) {
  return ui.text(value, { role: "alert", w: "full", wrap: true, size: 12, color: "status-danger" })
}
function statusLabel(s: OutreachStatus | "blocked", dm: boolean) {
  if (!dm) return labels[s]
  if (s === "pending") return "DM draft"
  return s === "sent" ? "DM sent" : `DM · ${labels[s]}`
}
function chip(s: OutreachStatus | "blocked", dm: boolean) {
  return ui.badge({ text: statusLabel(s, dm), variant: s === "sent" ? "success"
    : s === "checking" || s === "blocked" ? "warning" : s === "queued" || s === "submitted" ? "accent" : "subtle" })
}
function avatar(name: string) {
  const words = name.trim().replace(/^@/, "").split(/\s+/)
  const initials = (words[0].slice(0, 1) + (words.length > 1 ? words[words.length - 1].slice(0, 1) : "")).toUpperCase()
  const colors: Color[] = ["avatar-blue", "avatar-green", "avatar-purple", "avatar-cyan", "avatar-orange"]
  return ui.col({ w: 34, h: 34, radius: 17, fill: colors[(words[0].charCodeAt(0) || 0) % colors.length],
    align: "center", justify: "center" }, [
    ui.text(initials, { color: "avatar-text", weight: "semibold", size: 13 }),
  ])
}
function stamp(s: string) {
  const date = /^(\d{4})-(\d\d)-(\d\d)[ T](\d\d:\d\d)(?::[\d.]+)?(.*)$/.exec(s)
  if (!date) return s
  const month = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[Number(date[2]) - 1]
  return `${month} ${Number(date[3])} · ${date[4]}${date[5] === "Z" ? " UTC" : date[5]}`
}
function author(item: OutreachItem, compact = false) {
  const name = item.name || item.handle
  const meta = [name !== item.handle && item.handle, item.postDate && stamp(item.postDate)].filter(Boolean).join(" · ")
  return ui.row({ grow: 1, shrink: true, minW: 0, gap: 9, align: "center" }, [
    avatar(name),
    ui.col({ grow: 1, minW: 0, shrink: true, gap: 2 }, [
      heading(name),
      meta ? ui.text(meta, { size: 12, color: "text-base", w: "full", wrap: !compact, truncate: compact, help: meta }) : null,
    ]),
  ])
}
function icon(key: string, name: string, label: string, action: () => void, disabled = false) {
  return ui.iconButton({ key, icon: name, label, help: label, size: "small", variant: "ghost-muted",
    disabled, onPress: action })
}
function bar(children: (UiNode | false | undefined)[], pad: number, footer = false, wrap = footer) {
  return ui.frame({ w: "full", direction: "row", align: "center", gap: 6, wrap, px: pad, py: footer ? 12 : 8,
    border: "border-weak", borderSides: footer ? [1, 0, 0, 0] : [0, 0, 1, 0] }, children)
}
const space = () => ui.box({ grow: 1, minW: 0 })

type Review = ReturnType<typeof submission>["modal"]

export function sendDialog(ctx: WindowContext) {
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
      const decide = (accepted: boolean) => { if (pending === request) finish(accepted) }
      return ui.col({ w: "full", minW: 0, gap: 12, pad: 16 }, [
        heading(review.title),
        ui.col({ w: "full", gap: 4 }, [heading(`From ${review.sender}`), muted(breakableUrl(review.url))]),
        ui.frame({ key: "review-message", w: "full", pad: 12, radius: 8, fill: "surface-1" }, [
          ui.text(review.message, { w: "full", wrap: true, selectable: true, dir: "auto", size: 15, lineHeight: 22 }),
        ]),
        muted(review.detail),
        review.notes && ui.col({ w: "full", gap: 4 }, [heading("Notes to save"), muted(review.notes)]),
        review.thread && ui.col({ w: "full", gap: 4 }, [heading("Thread to save"), muted(review.thread)]),
        muted("Submitting and up to 8 automatic delivery checks use credits."),
        ui.row({ w: "full", gap: 8, wrap: true }, [
          space(),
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
  const version = env.version()
  const { local, queue, oldest } = env.state
  if (!local) return null
  return view.Memo("outreach-sidebar", version, () => {
    const items = queue?.items || []
    const summary = items.length ? `${visibleItems(items, "pending", oldest).length} new · ${items.length} total` : "Lists and replies"
    return ui.col({ key: "outbox", role: "button", focusable: true, label: `Open S’more X · ${summary}`, onPress: env.open,
      w: "full", gap: 3, px: 10, py: 7, radius: 6, hover: "surface-hover" }, [
      ui.row({ w: "full", align: "center", gap: 8 }, [
        ui.icon("speech-bubble", { size: 15, color: "icon-base" }),
        ui.text("S’more X", { size: 13, weight: "medium", color: "text-chrome" }),
        space(), ui.icon("chevron-right", { size: 12, color: "icon-weak" }),
      ]), muted(summary),
    ])
  })
}

function account(env: OutreachEnv, pad: number) {
  const { signedIn, signingIn, sender, senders, queue, settings } = env.state
  const manual = queue?.delivery === "manual"
  const disabled = busy(env)
  const row: UiNode[] = []
  const details: UiNode[] = []
  if (signingIn) {
    row.push(muted("Waiting for sign-in…"), space(),
      ui.button({ key: "cancel-sign-in", text: "Cancel", label: "Cancel sign-in", size: "small", variant: "ghost", onPress: env.cancelSignIn }))
  } else if (!signedIn && env.checkingAccounts()) {
    row.push(muted("Checking S’more account…"))
  } else if (!signedIn) {
    row.push(ui.button({ key: "sign-in", text: "Sign in to S’more", size: "small", variant: "outline", disabled, onPress: env.signIn }))
    if (queue?.items.length) row.push(space(), muted(manual ? "Manual review · Copy only" : "Local review · Copy only"))
  } else {
    if (manual) row.push(muted("Manual review · Copy only"), space())
    else if (!senders.length) row.push(muted("Connect X in S’more to send replies"), space())
    else {
      row.push(muted("From"))
      if (senders.length === 1 && sender) row.push(heading(sender.handle), space())
      else row.push(ui.select({ key: "sender", label: "X sender", placeholder: "Choose an account", value: sender?.connectionId,
        grow: 1, shrink: true, minW: 0, disabled, options: senders.map(s => ({ value: s.connectionId, label: s.handle })),
        onChange: e => { if (e.value) env.chooseSender(e.value) } }))
      if (queue?.sender && !env.canSend()) details.push(muted(`Choose the connection for ${queue.sender.handle} to send these drafts.`))
      else if (queue && sender && !env.canSend()) details.push(muted("Choose the account that sent the public reply to send a DM."))
      if (!settings.learning) details.push(muted("Voice learning is off"))
      else if (sender) details.push(muted(`${sender.sentRepliesCount} / ${settings.threshold} confirmed replies learned`))
    }
    row.push(ui.button({ key: "sign-out", text: "Sign out", variant: "ghost-muted", size: "small", disabled, onPress: env.signOut }))
  }
  return ui.frame({ key: "account", w: "full", gap: 4, px: pad, py: 7,
    border: "border-weak", borderSides: [0, 0, 1, 0] }, [
    ui.row({ w: "full", minW: 0, gap: 8, align: "center", wrap: true }, row), ...details,
  ])
}

function postBody(post: Post, env: OutreachEnv, small: boolean) {
  const lines: UiNode[] = []
  for (const paragraph of post.text.replace(/\r\n/g, "\n").split(/\n[ \t]*\n+/)) {
    if (paragraph.trim()) lines.push(ui.text(paragraph, { key: `p${lines.length}`, w: "full", minW: 0, wrap: true, selectable: true,
      dir: "auto", size: small ? 13 : 14, lineHeight: small ? 19 : 21, color: small ? "text-base" : "text-strong" }))
  }
  if (post.mediaCount) lines.push(ui.row({ key: "media", gap: 5, align: "center" }, [
    ui.icon("photo", { size: 13, color: "icon-weak" }), muted("Media in the original post"),
  ]))
  for (const url of post.links || []) {
    if (typeof url !== "string" || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(url)) continue
    lines.push(ui.row({ key: url, role: "link", focusable: true, label: `Open ${url.slice(19)}`, help: url, gap: 6, align: "center",
      onPress: () => env.link(url) }, [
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
    postBody(post, env, true), post.postDate ? muted(stamp(post.postDate)) : null,
  ])
}

function reason(item: OutreachItem) {
  const topic = item.topic !== item.originalPost ? item.topic : ""
  const value = (item.matchReason || topic || "Saved post").replace(/\s+/g, " ").trim()
  return ui.text(value, { w: "full", minW: 0, size: 12, color: "text-weak", truncate: true, noWrap: true, help: value })
}

function conversation(item: OutreachItem, env: OutreachEnv, narrow: boolean) {
  const { context, expanded } = env.state
  const full = contextFor(item, context)
  const thread = (full.thread.length ? full.thread : item.thread || []).filter(p => p.text && postLink(p.postUrl))
  const parents = thread.filter(p => p.kind === "root" || p.kind === "parent")
  const others = thread.filter(p => p.kind !== "root" && p.kind !== "parent")
  const nearest = parents[parents.length - 1] || others[0]
  const children: UiNode[] = []
  if (nearest) {
    const label = `${relation[nearest.kind]} ${nearest.handle}${thread.length > 1 ? `  +${thread.length - 1}` : ""}`
    children.push(ui.row({ key: "thread", w: "full", align: "center", gap: 6, role: "button", focusable: true,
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
    author(item),
    !postLink(item.postUrl) ? null : narrow ? icon("open-post", "arrow-up-right", "Open thread on X", () => env.link(item.postUrl))
      : ui.button({ key: "open-post", text: "Open on X", icon: "arrow-up-right", size: "small", variant: "ghost",
        help: item.postUrl, onPress: () => env.link(item.postUrl) }),
  ]))
  if (item.matchReason) children.push(reason(item))
  if (full.text) children.push(postBody(full, env, false))
  else children.push(muted("Post text unavailable"))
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
  const disabled = busy(env)
  const notes = field === "notes"
  const readOnly = !notes && locked(status(item, field))
  const editor = editors[field]
  const changed = !notes && text(item, field) !== (field === "reply" ? item.originalReply : item.originalDm)
  const length = field === "reply" ? replyLength(editor.Text()) : Array.from(editor.Text()).length
  const error = !notes && !readOnly && length && (field === "reply" || item.optedInAt) ? issue(item, field) : ""
  const children: UiNode[] = []
  children.push(ui.row({ w: "full", align: "center", gap: 6, wrap: true }, [
    ui.tabs({ key: "fields", label: "Draft fields", value: field, size: "small", variant: "underline", items: [
      { id: "reply", label: narrow ? "Reply" : "Public reply", disabled },
      { id: "dm", label: narrow ? "DM" : "Follow-up DM", disabled }, { id: "notes", label: "Notes", disabled },
    ], onChange: (e: UiEvent) => { if (e.value) env.field(e.value as Field) } }),
    space(),
    !notes && displayStatus(item, field) !== "pending" && chip(displayStatus(item, field), field === "dm"),
  ]))
  if (notes && state.settings.learning && item.mode === "reply" && !locked(item.status) && env.canSend())
    children.push(muted("Send & learn saves these notes with your delivered reply. Personalized drafts use your final replies."))
  if (field === "dm" && !item.optedInAt) children.push(ui.row({ gap: 6, align: "center", w: "full" }, [
    ui.icon("lock", { size: 14, color: "icon-weak" }),
    ui.text(item.status === "sent" ? "Confirm they asked for a DM before continuing" : "Draft only until they opt in after your public reply",
      { size: 12, color: "text-base", shrink: true, minW: 0, wrap: true }),
  ]))
  if (!notes && displayStatus(item, field) === "blocked")
    children.push(muted("This message wasn’t sent. Check the recipient and text before continuing."))
  if (readOnly) {
    children.push(ui.text(editor.Text(), { w: "full", wrap: true, selectable: true, size: 14, lineHeight: 21 }))
    if (status(item, field) !== "sent") children.push(muted("Delivery is unconfirmed. This message is locked to prevent a duplicate."))
    else if (field === "reply" && item.replyUrl && postLink(item.replyUrl)) children.push(
      ui.button({ key: "view-reply", text: "View sent reply", size: "small", variant: "outline", onPress: () => env.link(item.replyUrl!) }))
  } else {
    children.push(ui.field({
      key: `${field}-${item.id}`, label: notes ? "Drafting notes" : field === "dm" ? "Follow-up DM" : "Public reply",
      w: "full", minW: 0, minH: 64, editor, multiline: true, readOnly: disabled, invalid: !!error && !voiceActive,
      keys: voiceActive ? ["Mod+Alt+M", "Escape"] : ["Mod+Alt+M"],
      placeholder: notes ? "Add a note…" : field === "reply" ? "Write or dictate a reply…" : "Write or dictate a DM…",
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
    if (changed) tools.push(icon("reset", "outline-undo", "Restore original draft", env.reset, disabled))
    tools.push(space())
    if (state.dirty) tools.push(muted(state.error ? "Unsaved" : "Saving…"))
    else if (!narrow && changed) tools.push(muted("Edited"))
    if (!notes) tools.push(ui.text(`${length} / ${field === "reply" ? limit : dmLimit}`,
      { size: 12, color: error ? "status-danger" : "text-base", tabular: true }))
    children.push(ui.row({ w: "full", align: "center", gap: 7, wrap: true }, tools))
    if (field === "reply" && item.mode === "reply" && displayStatus(item) === "pending" && !item.replyText && !editor.Text() &&
        state.settings.learning && state.sender && state.sender.sentRepliesCount >= state.settings.threshold && env.canSend()) {
      children.push(ui.button({ key: "draft", text: "Draft in my voice", size: "small", variant: "outline",
        disabled: disabled || !!state.error, onPress: env.draft }))
    }
    if (voice.state.message) children.push(ui.row({ key: "mic-help", w: "full", gap: 6, align: "center" }, [
      ui.text(voice.state.message, { role: "alert", wrap: true, minW: 0, shrink: true, grow: 1, size: 12, color: "text-base" }),
      ui.button({ key: "mic-settings", text: "Mic settings", variant: "outline", size: "small", disabled, onPress: env.chooseMic }),
      icon("dismiss-voice", "close", "Dismiss dictation message", voice.dismiss),
    ]))
    if (error) children.push(alert(error))
  }
  return ui.col({ w: "full", minW: 0, gap: 9 }, children)
}

function actions(item: OutreachItem, env: OutreachEnv, pad: number, narrow: boolean) {
  const { state } = env
  const { field, queue } = state
  const disabled = busy(env)
  const buttons: UiNode[] = []
  if (field === "notes") {
    buttons.push(muted("Notes save with this draft"), space(),
      ui.button({ key: "back-to-draft", text: "Back to draft", variant: "outline", size: "small", disabled, onPress: () => env.field(item.mode) }))
  } else if (field === "dm" && !item.optedInAt && !locked(status(item, field))) {
    if (item.status === "sent") buttons.push(space(), ui.button({ key: "consent", text: "Confirm opt-in", variant: "outline",
      disabled: disabled || !!state.error, onPress: env.consent }))
    else buttons.push(ui.button({ key: "back-to-reply", text: "Back to reply", icon: "arrow-left", variant: "ghost", disabled,
      onPress: () => env.field("reply") }), space())
  } else if (field === item.mode && (status(item) === "pending" || status(item) === "approved")) {
    const invalid = disabled || !!issue(item, field) || !!state.error
    buttons.push(ui.button({ key: "skip", text: "Skip", variant: "ghost-muted", size: "small", disabled,
      onPress: () => env.decide("skip") }), space())
    if (!env.canSend()) {
      buttons.push(ui.button({ key: "copy-draft", text: field === "reply" ? "Copy reply" : "Copy DM", variant: "primary", icon: "copy",
        size: narrow ? "small" : "normal", disabled: invalid || status(item) !== "pending", onPress: env.copyDraft }))
    } else buttons.push(ui.button({ key: "approve", text: "Review & send",
      icon: narrow ? undefined : "arrow-right", size: narrow ? "small" : "normal", variant: "primary",
      help: "Check the sender, recipient and exact text before sending",
      disabled: invalid, onPress: () => env.decide("approve") }))
  } else {
    const current = status(item, field)
    if (field === item.mode && current === "skipped") buttons.push(ui.button({ key: "restore", text: "Restore draft",
      variant: "ghost", size: "small", disabled, onPress: () => env.decide("restore") }))
    else if (field === "reply" && item.status === "sent") buttons.push(ui.button({ key: "view-dm", text: "View DM", variant: "ghost",
      size: "small", disabled, onPress: () => env.field("dm") }))
    else if (field === item.mode && item.send && current === "checking" && queue?.delivery !== "manual") {
      buttons.push(ui.button({ key: "check-delivery", text: "Check delivery", size: "small", variant: "outline",
        help: state.signedIn ? "Use credits to look up the receipt without sending again" : "Sign in to check delivery",
        disabled: disabled || !state.signedIn || !!state.error, onPress: env.checkDelivery }))
    }
    buttons.push(space())
    buttons.push(ui.button({ key: "all-posts", text: "Back to lists", variant: "ghost", size: "small", disabled, onPress: () => env.screen("list") }))
  }
  return bar(buttons, pad, true)
}

function headerTools(env: OutreachEnv) {
  const disabled = busy(env)
  return ui.row({ key: "header-tools", gap: 4, align: "center", shrink: false }, [
    icon("reload", "refresh", "Reload lists, posts and connections", env.reload, disabled),
    icon("settings", "settings-gear", "Settings", () => env.screen("settings"), disabled),
  ])
}

function settingsView(env: OutreachEnv, pad: number) {
  const { form, formError } = env.state
  const disabled = busy(env)
  return [
    bar([icon("back-settings", "arrow-left", "Close settings", env.closeSettings, disabled), brandHeading("Tweety · Settings")], pad),
    ui.col({ key: "settings-body", w: "full", grow: 1, minH: 0, scrollY: true, pad, gap: 16 }, [
      ui.settingsList({ title: "Voice learning", w: "full" }, [
        ui.settingsRow({ id: "learning", title: "Learn from confirmed sends", description: form.learning
          ? "Only replies you confirm and send count." : "Learning and personalized drafts are off." },
          ui.switch({ key: "learning", label: "Voice learning", checked: form.learning, disabled,
            onChange: () => env.toggleSetting("learning") })),
        ui.settingsRow({ id: "threshold", title: "Reply threshold", description: "Confirmed replies before personalized drafts. Minimum 1." },
          ui.field({ key: "threshold", label: "Confirmed reply threshold", editor: env.editors.threshold, w: 70, size: "small", disabled })),
      ]),
      ui.settingsList({ title: "Lists", w: "full" }, [
        ui.settingsRow({ id: "cadence", title: "Hourly auto-tick", description: "Default for new lists. Each query uses credits." },
          ui.switch({ key: "default-cadence", label: "Tick new lists hourly by default", checked: form.cadence === "hourly",
            disabled, onChange: () => env.toggleSetting("cadence") })),
        ui.settingsRow({ id: "max-posts", title: "Max posts per tick", description: "Choose 1 to 100." },
          ui.field({ key: "max-posts", label: "Max posts per tick", editor: env.editors.maxPostsPerTick, w: 70, size: "small", disabled })),
      ]),
      formError ? alert(formError) : null,
    ]),
    bar([ui.button({ key: "cancel-settings", text: "Cancel", size: "small", variant: "ghost", disabled, onPress: env.closeSettings }),
      space(), ui.button({ key: "save-settings", text: "Save settings", size: "small", variant: "primary", disabled, onPress: env.saveSettings })], pad, true),
  ]
}

function hourly(key: string, label: string, checked: boolean, disabled: boolean, toggle: () => void) {
  return ui.row({ w: "full", minW: 0, gap: 8, align: "center" }, [
    ui.text(label, { grow: 1, minW: 0, shrink: true, wrap: true, weight: "medium" }),
    ui.switch({ key, label, checked, disabled, onChange: toggle }),
  ])
}

const cost = "Each tick uses workspace credits per query and per extra page, even with no matches."

function listSetup(env: OutreachEnv) {
  const { state, editors } = env
  const disabled = busy(env)
  const queryLines = editors.queries.Text().split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  const tooMany = queryLines.length > 5
  const empty = !editors.name.Text().trim() || !queryLines.length
  return ui.frame({ key: "list-setup", w: "full", minW: 0, gap: 9, pad: 12, radius: 8, fill: "surface-1", focusReturn: "new-list",
    keys: ["Escape"], onKey: () => { if (state.sheet && !disabled) env.toggleSheet() } }, [
    heading("New list"),
    ui.field({ key: "list-name", label: "List name", editor: editors.name, w: "full", minW: 0, placeholder: "List name",
      keys: ["Escape"], disabled }),
    muted("Search queries · One per line, up to 5"),
    ui.field({ key: "list-queries", label: "Search queries, one per line", editor: editors.queries, w: "full", minW: 0,
      minH: 64, multiline: true, invalid: tooMany, keys: ["Escape"], placeholder: "Offline maps\nTrail planning", disabled }),
    tooMany ? alert(`Enter up to 5 search queries (currently ${queryLines.length}).`) : null,
    hourly("list-cadence", "Tick hourly", state.cadence === "hourly", disabled, env.toggleCadence),
    muted(cost),
    !state.signedIn && muted("Sign in to save this list."),
    ui.button({ key: "create-list", text: "Create list", size: "small", variant: "primary",
      disabled: disabled || empty || tooMany || !state.signedIn || !!state.error, onPress: env.createList }),
  ])
}

function listControls(env: OutreachEnv) {
  const { state } = env
  const selected = state.lists.find(list => list.id === state.listId)
  const disabled = busy(env) || !!state.error
  const paused = selected?.cadence === "hourly" && !state.autoEnabled
  return ui.col({ key: "list-controls", w: "full", minW: 0, gap: 8, pad: 12, radius: 8, fill: "surface-1" }, [
    ui.row({ w: "full", minW: 0, gap: 8, align: "center" }, [
      ui.select({ key: "list-picker", label: "List to refresh", value: state.listId, placeholder: "Choose a list", disabled,
        minW: 0, shrink: true, grow: 1, options: state.lists.map(list => ({ value: list.id, label: list.name })),
        onChange: e => { if (e.value) env.chooseList(e.value) } }),
      ui.button({ key: "tick", text: "Tick now", size: "small", variant: "primary",
        disabled: disabled || !state.signedIn || !selected, onPress: env.tick }),
    ]),
    selected && ui.col({ w: "full", maxH: 90, scrollY: true }, [
      ui.text(selected.queries.join("\n"), { w: "full", wrap: true, size: 13, lineHeight: 18, selectable: true }),
    ]),
    selected && muted(selected.lastTickedAt ? `Last tick: ${stamp(selected.lastTickedAt)}` : "Last tick: Never"),
    selected && hourly("auto-tick", paused ? "Enable hourly ticks in this folder" : "Tick hourly", state.autoEnabled,
      disabled || !state.signedIn, env.toggleAuto),
    muted(cost),
  ])
}

function postRow(item: OutreachItem, env: OutreachEnv, narrow: boolean) {
  const s = displayStatus(item)
  return ui.col({ key: item.id, w: "full", minW: 0, gap: 7, pad: 10, radius: 8, role: "button", focusable: true,
    label: `${item.handle} · ${statusLabel(s, item.mode === "dm")} · ${item.matchReason || item.topic}`, hover: "surface-hover",
    selected: env.state.selectedId === item.id, disabled: busy(env), onPress: () => env.select(item.id) }, [
    ui.row({ w: "full", gap: 8, align: "center" }, [
      author(item, true),
      chip(s, item.mode === "dm"),
      !narrow && ui.icon("chevron-right", { size: 14, color: "icon-weak" }),
    ]),
    item.originalPost ? ui.text(item.originalPost, { dir: "auto", w: "full", wrap: true, maxLines: 2, size: 13, lineHeight: 19 }) : null,
    reason(item),
  ])
}

function listView(env: OutreachEnv, items: OutreachItem[], pad: number, narrow: boolean) {
  const { state } = env
  const disabled = busy(env)
  const manual = state.queue?.delivery === "manual"
  const header = bar([
    !!state.selectedId && icon("back", "arrow-left", "Back to draft", () => env.select(state.selectedId, state.field), disabled),
    brandHeading("Tweety · X"), space(),
    headerTools(env),
  ], pad)
  const content: UiNode[] = []
  if (!manual) {
    content.push(ui.row({ key: "lists-bar", w: "full", minW: 0, align: "center", gap: 8, wrap: true }, [
      heading("Lists"), space(),
      ui.button({ key: "new-list", text: state.sheet ? "Cancel" : "New list", icon: state.sheet ? undefined : "plus",
        variant: "outline", size: "small", disabled, onPress: env.toggleSheet }),
    ]))
  }
  if (!manual && state.sheet) content.push(listSetup(env))
  else if (!manual && state.lists.length) content.push(listControls(env))
  if (state.queue?.items.length) {
    content.push(ui.row({ w: "full", gap: 8, wrap: true, align: "center" }, [
      !narrow && heading("Posts"),
      ui.select({ key: "filter", label: "Filter posts", value: state.filter, w: 110, disabled,
        options: filters.map(([value, label]) => ({ value, label })),
        onChange: e => { if (e.value) env.filter(e.value as FilterTab) } }),
      space(),
      ui.button({ key: "sort", text: state.oldest ? "Oldest first" : "Newest first", variant: "ghost", size: "small",
        help: state.oldest ? "Show newest posts first" : "Show oldest posts first", disabled, onPress: env.toggleSort }),
    ]))
    if (items.length) content.push(ui.frame({ key: "posts", w: "full", role: "list", label: "Posts", focusGroup: true, gap: 3 },
      items.map(item => postRow(item, env, narrow))))
    else content.push(muted("No posts match this filter."), ui.button({ key: "show-all", text: "Show all posts", size: "small",
      variant: "outline", disabled, onPress: () => env.filter("all") }))
  } else if (!state.sheet) {
    content.push(heading(state.loading ? "Loading posts…" : "No posts yet"))
    if (!state.loading) content.push(muted(manual ? "Open a folder with saved drafts to review them."
      : !state.signedIn ? (env.checkingAccounts() ? "Checking S’more account…" : "Sign in to find posts or open a folder with saved drafts.")
      : state.lists.length ? "Choose Tick now to look for posts." : "Create a list of searches or open a folder with saved drafts."))
  }
  return [header, account(env, pad), ui.col({ key: `list-${state.filter}-${state.sheet}`, grow: 1, minH: 0, minW: 0,
    scrollY: true, w: "full", pad, gap: 12 }, content)]
}

export function renderPanel(view: View, env: OutreachEnv, props: PanelProps) {
  const { state } = env
  const version = `${props.sessionId}:${props.width}:${props.height}:${env.version()}`
  return view.Memo("outbox-panel", version, () => {
    const receipt = state.receipt
    const narrow = props.width < 400
    const pad = narrow ? 12 : 18
    if (!state.local) return ui.col({ w: "full", h: "full", pad, gap: 10 }, [
      brandHeading("Tweety · X"), muted("Open a local folder to use S’more X."),
    ])
    const disabled = busy(env)
    const root = ([header, ...body]: UiNode[]) => ui.col({ w: "full", h: "full", fill: "bg-base", minW: 0 }, [
      header,
      receipt && ui.row({ key: "receipt", w: "full", align: "center", gap: 8, px: pad, py: 7,
        fill: receipt.kind === "warning" ? "status-warning-bg" : "surface-1" }, [
        ui.icon(receipt.kind === "success" ? "check" : receipt.kind === "warning" ? "warning" : "clock", {
          size: 15, color: receipt.kind === "success" ? "status-success" : "icon-base",
        }),
        ui.text(receipt.text, { role: receipt.kind === "warning" ? "alert" : "status", size: 12, wrap: true,
          minW: 0, shrink: true, grow: 1, color: "text-base" }),
        receipt.kind !== "working" && icon("dismiss-receipt", "close", "Dismiss status", env.dismissReceipt),
        receipt.cancelReview && ui.button({ key: "cancel-review", text: "Cancel", size: "small", variant: "ghost", onPress: receipt.cancelReview }),
      ]),
      state.error ? ui.row({ w: "full", align: "center", gap: 8, pad: 10, fill: "status-warning-bg" }, [
        ui.text(state.error, { role: "alert", shrink: true, minW: 0, wrap: true, size: 12 }),
        ui.button({ key: "reload-error", text: "Reload", variant: "outline", size: "small", disabled, onPress: env.reload }),
      ]) : null, ...body,
    ])
    if (state.screen === "settings") return root(settingsView(env, pad))
    const visible = visibleItems(state.queue?.items || [], state.filter, state.oldest)
    const index = visible.findIndex(i => i.id === state.selectedId)
    const item = visible[index]
    if (state.screen !== "draft" || !item) return root(listView(env, visible, pad, narrow))
    const header = bar([
      ui.button({ text: "Lists", key: "list", icon: "bullet-list", variant: "ghost", size: "small",
        onPress: () => env.screen("list"), disabled }),
      space(),
      ui.row({ gap: 4, align: "center" }, [
        icon("prev", "chevron-left", "Previous post", () => env.select(visible[index - 1].id), disabled || index === 0),
        ui.text(`${index + 1} / ${visible.length}`, { size: 12, tabular: true, color: "text-base" }),
        icon("next", "chevron-right", "Next post", () => env.select(visible[index + 1].id), disabled || index === visible.length - 1),
      ]),
      space(),
      headerTools(env),
    ], pad)
    const split = props.height >= 580 && !state.error
    const post = ui.col({ key: `context-${item.id}-${state.expanded}`, w: "full", minW: 0, pad,
      ...(split ? { grow: 1, minH: 0, scrollY: true } : {}) }, [conversation(item, env, narrow)])
    const draft = ui.frame({ key: `compose-${item.id}`, direction: "col", w: "full", minW: 0,
      border: "border-weak", borderSides: [1, 0, 0, 0], px: pad, py: 12,
      ...(split ? { maxH: Math.round(props.height * 0.48), scrollY: true } : {}) }, [compose(item, env, narrow)])
    const body = split ? [post, draft] : [ui.col({ key: `body-${item.id}`, grow: 1, minH: 0, w: "full", scrollY: true }, [post, draft])]
    return root([header, account(env, pad), ...body, actions(item, env, pad, narrow)])
  })
}

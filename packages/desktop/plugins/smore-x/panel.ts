import ui from "@opencode/ui"
import { pickAction, type DebugAction, type Inspector } from "./core/debug"
import { FieldGuide } from "./core/fieldGuide"
import { Tokens, type Palette } from "./core/tokens"
import { filterToOutbox, matchesItemQuery, matchesListQuery, outboxToFilter, type OutreachEnv } from "./init"
import type { XList } from "./lists"
import {
  contextFor, displayStatus, dmLimit, issue, limit, locked, postLink, replyLength, status, text, visibleItems,
  type submission,
} from "./queue"
import type { Field, ListFilter, OutboxFilter, OutreachItem, OutreachStatus, Post, RelatedPost, Tab } from "./types"

const labels = {
  pending: "New",
  approved: "For review",
  skipped: "Skipped",
  checking: "Pending",
  queued: "Pending",
  submitted: "Pending",
  sent: "Replied",
  blocked: "Unsent",
}

const navTabs: readonly Tab[] = ["Dashboard", "Lists", "Outbox", "Settings"]
const outboxFilters: readonly OutboxFilter[] = ["New", "Replied", "Skipped", "All"]
const listFilters: readonly ListFilter[] = ["All", "Hourly", "Off"]
const relation = {
  root: "Thread starter",
  parent: "Replying to",
  quote: "Quoted post",
  followup: "Follow-up",
  reply: "Reply",
}

const breakableUrl = (url: string) => url.replace(/\S{24}(?=\S)/g, "$&\u200b")
const cost = "Each search uses workspace credits per query and per extra page, even with no matches."

function editorValue(editor: Editor) {
  return typeof editor.Text === "function" ? editor.Text() : ""
}

function busy(env: OutreachEnv) {
  return env.state.busy || env.state.signingIn || env.voice.state.phase !== "idle"
}

function statusLabel(s: OutreachStatus | "blocked", dm: boolean) {
  if (!dm) return labels[s]
  if (s === "pending") return "DM draft"
  return s === "sent" ? "DM sent" : `DM · ${labels[s]}`
}

function chip(s: OutreachStatus | "blocked", dm: boolean) {
  return ui.badge({
    text: statusLabel(s, dm),
    variant: s === "sent" ? "success"
      : s === "checking" || s === "blocked" ? "warning"
      : s === "queued" || s === "submitted" ? "accent"
      : "subtle",
  })
}

function avatarName(raw: string) {
  const cleaned = raw.trim().replace(/^@/, "")
  return cleaned || "X"
}

function stamp(s: string) {
  const date = /^(\d{4})-(\d\d)-(\d\d)[ T](\d\d:\d\d)(?::[\d.]+)?(.*)$/.exec(s)
  if (!date) return s
  const month = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[Number(date[2]) - 1]
  return `${month} ${Number(date[3])} · ${date[4]}${date[5] === "Z" ? " UTC" : date[5]}`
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
    id: "review",
    title: "Review & send",
    size: "normal",
    onDismiss: () => finish(false, false),
    render(view) {
      const request = pending
      if (!request) return null
      const t = Tokens(!!view?.dark)
      const guide = FieldGuide(ui, t)
      const { review } = request
      const decide = (accepted: boolean) => { if (pending === request) finish(accepted) }
      return ui.col({ w: "full", minW: 0, gap: t.space.m, pad: t.space.l, fill: t.surface }, [
        guide.title(review.title),
        ui.col({ w: "full", gap: t.space.xs }, [
          guide.title(`From ${review.sender}`),
          guide.caption(breakableUrl(review.url)),
        ]),
        guide.card("review-message", [
          ui.text(review.message, { ...t.type.message, w: "full", wrap: true, selectable: true, dir: "auto", color: t.text }),
        ]),
        guide.note(review.detail),
        review.notes ? ui.col({ w: "full", gap: t.space.xs }, [guide.title("Notes to save"), guide.note(review.notes)]) : null,
        review.thread ? ui.col({ w: "full", gap: t.space.xs }, [guide.title("Thread to save"), guide.note(review.thread)]) : null,
        guide.caption("Submitting and up to 8 automatic delivery checks use credits."),
        ui.row({ w: "full", gap: t.space.s, wrap: true }, [
          space(),
          ui.button({ key: "keep-editing", text: "Keep editing", variant: "ghost", size: t.button.size, onPress: () => decide(false) }),
          ui.button({ key: "confirm-send", text: review.confirmLabel, variant: t.button.accent, size: t.button.size, onPress: () => decide(true) }),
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

export function renderOfflinePanel(view: View) {
  const t = Tokens(!!view?.dark)
  const guide = FieldGuide(ui, t)
  return ui.col({ w: "full", h: "full", fill: t.surface, pad: t.space.l, gap: t.space.s }, [
    guide.heading("Tweety · X"),
    guide.note("Open a local session to use S’more X."),
  ])
}

export function renderSidebar(view: View, env: OutreachEnv) {
  const version = env.version()
  const { local, signedIn, localReview, queue, oldest } = env.state
  if (!local) return null
  return view.Memo("outreach-sidebar", version, () => {
    const t = Tokens(!!view?.dark)
    const guide = FieldGuide(ui, t)
    const live = signedIn || localReview
    const items = queue?.items || []
    const pendingCount = visibleItems(items, "pending", oldest).length
    const statusText = live ? `${pendingCount} to review` : "Sign in to S’more"
    return ui.row({
      key: "outbox",
      role: "button",
      focusable: true,
      label: `S’more X · ${statusText}`,
      onPress: env.open,
      w: "full",
      align: "center",
      gap: t.space.s,
      pad: t.space.s,
      radius: t.radius.s,
      hover: t.highlight,
    }, [
      ui.col({ grow: 1, minW: 0, gap: t.space.xs }, [
        guide.title("S’more X"),
        guide.caption(live ? "Lists and replies" : statusText),
      ]),
      live ? ui.badge({ text: String(pendingCount), label: statusText, variant: pendingCount ? "accent" : "subtle" }) : null,
    ])
  })
}

export function renderPanel(view: View, env: OutreachEnv, props: PanelProps) {
  const t = Tokens(!!view?.dark)
  const debug: Inspector = env.inspector(view, props)
  const pick = debug.pick
  const liveControl = () => debug.live()

  const guide = FieldGuide(
    ui,
    t,
    props,
    url => { if (liveControl()) env.link(url) },
    env.web,
    pick,
  )
  const { heading, title, note, caption, card } = guide
  const { space: sp, type } = t

  const width = props.width || t.panel.width
  const split = width >= t.panel.splitAt
  const inline = width >= t.panel.splitAt + 96
  const compactTabs = width < 550 || (inline && width < 880)
  const short = (props.height || 720) < 640

  const hover = (select: () => void) => (event: UiEvent) => {
    if (event.entered && debug.hovering?.()) select()
  }

  const region = (name: string, anchor: string): UiBoxProps => pick ? {
    role: "button",
    label: name,
    focusable: true,
    cursor: "crosshair",
    hover: t.highlight,
    onPress: () => pick(name, anchor),
    onHover: hover(() => pick(name, anchor)),
  } : {}

  const nativeButton = (options: UiButtonProps & { onHover?: UiHandler }) => {
    const { onHover, ...btn } = options
    const node = ui.button(btn)
    return pick ? ui.row({ onHover, cursor: "crosshair" }, [node]) : node
  }

  function control(action: DebugAction, run: () => void, disabled = false, allowWhileBusy = false) {
    const blocked = disabled || (allowWhileBusy ? env.state.signingIn || env.voice.state.phase !== "idle" : busy(env))
    return {
      disabled: !pick && blocked,
      onHover: pick ? hover(() => pickAction(pick, action)) : undefined,
      onPress() {
        if (pick) return pickAction(pick, action)
        if (!blocked && liveControl()) run()
      },
    }
  }

  function button(
    action: DebugAction,
    label: string,
    run: () => void,
    options: { key?: string; primary?: boolean; disabled?: boolean; icon?: IconName; ghost?: boolean; help?: string; allowWhileBusy?: boolean } = {},
  ) {
    return nativeButton({
      key: options.key ?? action,
      text: label,
      icon: options.icon,
      help: options.help,
      size: t.button.size,
      variant: options.primary ? t.button.accent : options.ghost ? "ghost" : t.button.normal,
      ...control(action, run, options.disabled, options.allowWhileBusy),
    })
  }

  function iconBtn(action: DebugAction, key: string, iconName: IconName, label: string, run: () => void, disabled = false) {
    const props = control(action, run, disabled)
    const node = ui.iconButton({
      key,
      icon: iconName,
      label,
      help: label,
      size: "small",
      variant: "ghost",
      disabled: props.disabled,
      onPress: props.onPress,
    })
    return pick ? ui.row({ onHover: props.onHover, cursor: "crosshair" }, [node]) : node
  }

  const bodyText = (value: string) => ui.text(value, { ...type.body, w: "full", color: t.text, wrap: true, selectable: !pick })
  const banner = (value: string, danger = false) => ui.col({
    role: danger ? "alert" : "status",
    w: "full",
    fill: danger ? t.bad.bg : t.banner.bg,
    radius: t.radius.s,
    pad: sp.s,
  }, [
    ui.text(value, { ...type.body, color: danger ? t.bad.fg : t.banner.fg, wrap: true, selectable: !pick }),
  ])
  const row = (...children: (UiNode | null)[]) => ui.row({ gap: sp.s, align: "center", wrap: true }, children)
  const divider = () => ui.col({ h: 1, w: "full", fill: t.border }, [])

  function gate() {
    const { state } = env
    const disabled = busy(env)
    if (state.signingIn) {
      return guide.signInPage({
        key: "waiting",
        step: 2,
        title: "Finish sign-in in your browser",
        lede: state.receipt?.text || "Approve access to your workspace, then return here",
        actions: [
          guide.authButton("cancel", "Cancel", () => {
            if (pick) pickAction(pick, "cancel")
            else if (liveControl()) env.cancelSignIn()
          }, false, false),
        ],
      })
    }
    const warning = state.receipt?.kind === "warning" ? state.receipt.text : ""
    const hasLocalItems = (state.queue?.items.length ?? 0) > 0
    const manual = !state.usesCamp || hasLocalItems ? () => {
      if (pick) pickAction(pick, "manual")
      else if (liveControl()) env.enterLocalReview()
    } : undefined
    return guide.signInStart(
      "S’more X",
      state.campWorkspace === undefined ? undefined : !!state.campWorkspace,
      warning,
      !pick && disabled,
      () => {
        if (pick) pickAction(pick, "signIn")
        else if (liveControl() && !disabled) void env.signIn()
      },
      manual,
    )
  }

  function senderSelect(full: boolean) {
    const { sender, senders } = env.state
    if (pick) {
      return button("sender", sender?.handle ?? "Choose an X sender", () => {}, { ghost: true })
    }
    return ui.select({
      key: "sender",
      label: "X sender",
      w: full ? "full" : Math.min(200, Math.floor(width * 0.4)),
      value: sender?.connectionId,
      placeholder: "Choose an X sender",
      options: senders.map(s => ({ value: s.connectionId, label: s.handle })),
      disabled: busy(env),
      onChange: event => { if (liveControl() && !busy(env) && event.value) env.chooseSender(event.value) },
    })
  }

  function refreshButton() {
    return nativeButton({
      key: "reload",
      label: "Refresh",
      help: `Refresh ${env.state.tab}`,
      icon: "refresh",
      size: t.button.size,
      variant: "ghost",
      ...control("reload", () => { void env.reload() }, env.state.loading),
    })
  }

  function navigation(pendingCount: number, listCount: number) {
    const disabled = busy(env)
    return guide.navigation(
      "X views",
      navTabs.map(id => ({
        id,
        label: id,
        count: id === "Outbox" ? pendingCount : id === "Lists" ? listCount : undefined,
      })),
      env.state.tab,
      disabled,
      id => { if (liveControl()) env.setTab(id as Tab) },
      width,
    )
  }

  function cachedCaption() {
    const { cached, lists, queue } = env.state
    const hasSaved = lists.length > 0 || (queue?.items.length ?? 0) > 0
    if (!cached || !hasSaved) return null
    return caption("Showing saved lists and replies · Loading fresh data…")
  }

  function authorHeader(item: OutreachItem, compact = false) {
    const display = item.name || item.handle
    const meta = [display !== item.handle && item.handle, item.postDate && stamp(item.postDate)].filter(Boolean).join(" · ")
    return ui.row({ grow: 1, shrink: true, minW: 0, gap: sp.s, align: "center" }, [
      guide.avatar(avatarName(display), compact),
      ui.col({ grow: 1, minW: 0, shrink: true, gap: sp.xs }, [
        title(display),
        meta ? ui.text(meta, { ...type.caption, color: t.secondary, w: "full", wrap: !compact, truncate: compact, help: meta }) : null,
      ]),
    ])
  }

  function postBody(post: Post, small: boolean) {
    const lines: UiNode[] = []
    for (const paragraph of post.text.replace(/\r\n/g, "\n").split(/\n[ \t]*\n+/)) {
      if (paragraph.trim()) {
        lines.push(ui.text(paragraph, {
          key: `p${lines.length}`,
          ...(small ? type.body : type.message),
          w: "full",
          minW: 0,
          wrap: true,
          selectable: !pick,
          dir: "auto",
          color: small ? t.secondary : t.text,
        }))
      }
    }
    if (post.mediaCount) {
      lines.push(ui.row({ key: "media", gap: sp.xs, align: "center" }, [
        ui.icon("photo", { size: t.size.s, color: t.secondary }),
        caption("Media in the original post"),
      ]))
    }
    for (const url of post.links || []) {
      if (typeof url !== "string" || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(url)) continue
      lines.push(ui.row({
        key: url,
        role: "link",
        focusable: true,
        label: `Open ${url.slice(19)}`,
        help: url,
        gap: sp.xs,
        align: "center",
        radius: t.radius.xs,
        hover: t.highlight,
        ...control("link", () => env.link(url)),
      }, [
        ui.icon("github", { size: t.size.m, color: t.secondary }),
        ui.text(url.slice(19), { ...type.caption, weight: "medium", color: t.secondary, wrap: true, shrink: true, minW: 0 }),
      ]))
    }
    return ui.col({ w: "full", minW: 0, gap: sp.s }, lines)
  }

  function related(post: RelatedPost) {
    return ui.col({
      key: post.postUrl,
      w: "full",
      gap: sp.xs,
      pad: sp.m,
      radius: t.radius.m,
      fill: t.surface,
      border: t.border,
      borderWidth: 1,
    }, [
      ui.row({ w: "full", gap: sp.xs, align: "center" }, [
        ui.text(`${relation[post.kind]} ${post.handle}`, { ...type.caption, weight: "medium", color: t.secondary, shrink: true, minW: 0, wrap: true }),
        space(),
        iconBtn("link", `source-${post.postUrl}`, "arrow-up-right", `Open ${post.handle} on X`, () => env.link(post.postUrl)),
      ]),
      postBody(post, true),
      post.postDate ? caption(stamp(post.postDate)) : null,
    ])
  }

  function reason(item: OutreachItem) {
    const topic = item.topic !== item.originalPost ? item.topic : ""
    const value = (item.matchReason || topic || "Saved post").replace(/\s+/g, " ").trim()
    return ui.text(value, { ...type.caption, w: "full", minW: 0, color: t.secondary, truncate: true, noWrap: true, help: value })
  }

  function conversation(item: OutreachItem) {
    const { context, expanded } = env.state
    const full = contextFor(item, context)
    const thread = (full.thread.length ? full.thread : item.thread || []).filter(p => p.text && postLink(p.postUrl))
    const parents = thread.filter(p => p.kind === "root" || p.kind === "parent")
    const others = thread.filter(p => p.kind !== "root" && p.kind !== "parent")
    const nearest = parents[parents.length - 1] || others[0]
    const children: UiNode[] = []
    if (nearest) {
      const label = `${relation[nearest.kind]} ${nearest.handle}${thread.length > 1 ? `  +${thread.length - 1}` : ""}`
      children.push(ui.row({
        key: "thread",
        w: "full",
        align: "center",
        gap: sp.xs,
        role: "button",
        focusable: true,
        label: expanded ? "Hide thread context" : `Show thread: ${label}`,
        py: sp.xs,
        px: sp.s,
        hover: t.highlight,
        radius: t.radius.s,
        ...control("expand", env.expand),
      }, [
        ui.icon("branch", { color: t.secondary, size: t.size.m }),
        ui.text(expanded ? "Hide thread context" : label, { ...type.caption, weight: "medium", shrink: true, minW: 0, wrap: true, color: t.text }),
        ui.icon(expanded ? "chevron-down" : "chevron-right", { size: t.size.xs, color: t.secondary }),
      ]))
      if (expanded) for (const post of parents) children.push(related(post))
    }
    children.push(ui.row({ key: "author", w: "full", align: "center", gap: sp.s }, [
      authorHeader(item),
      !postLink(item.postUrl) ? null : button("link", "Open on X", () => env.link(item.postUrl), {
        key: "open-post",
        icon: "arrow-up-right",
        ghost: true,
        help: item.postUrl,
      }),
    ]))
    if (item.matchReason) children.push(reason(item))
    if (full.text) children.push(postBody(full, false))
    else children.push(note("Post text unavailable"))
    if (expanded) for (const post of others) children.push(related(post))
    return ui.col({ w: "full", minW: 0, gap: sp.m }, children)
  }

  function voiceControls() {
    const { voice } = env
    const { phase, seconds, desktop, name, heard, level } = voice.state
    const activeRec = phase === "recording"
    const silent = desktop && !heard && seconds >= 2
    const barCount = width < 400 ? 10 : 16
    const controlsRow = ui.row({ w: "full", gap: sp.s, align: "center", wrap: true }, [
      ui.icon("waveform", { size: t.size.l, color: activeRec ? t.bad.fg : t.secondary }),
      caption(activeRec ? `${desktop ? "Recording" : "Live"}  ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
        : phase === "starting" ? "Starting mic…" : "Transcribing locally…"),
      space(),
      ui.button({
        key: "cancel-voice",
        text: "Discard",
        help: "Discard recording and restore the draft",
        variant: "ghost",
        size: t.button.size,
        onPress: voice.cancel,
      }),
      activeRec ? ui.button({
        key: "stop-voice",
        text: "Stop & insert",
        icon: "stop",
        size: t.button.size,
        variant: t.button.accent,
        onPress: () => { void voice.stop() },
      }) : null,
    ])
    if (!activeRec) return controlsRow
    const meter = ui.row({ key: "input-level", w: "full", gap: sp.s, align: "center" }, [
      ui.text(name, { ...type.caption, color: t.secondary, truncate: true, minW: 0, grow: 1, shrink: true }),
      desktop ? ui.row({ key: "meter", label: `Input level ${Math.round(level * 100)}%`, gap: sp.xs },
        Array.from({ length: barCount }, (_, i) =>
          ui.box({
            key: `level-${i}`,
            w: sp.xs,
            h: sp.s,
            radius: t.radius.xs,
            fill: i < level * barCount ? t.secondary : t.border,
          }))) : null,
    ])
    return ui.col({ w: "full", gap: sp.s }, [
      meter,
      controlsRow,
      silent ? caption("No input yet. If the meter stays flat, discard and choose another mic") : null,
    ])
  }

  function compose(item: OutreachItem) {
    const { state, editors, voice } = env
    const field = state.field
    const voiceActive = voice.state.phase !== "idle"
    const disabled = busy(env)
    const isNotes = field === "notes"
    const readOnly = !isNotes && locked(status(item, field))
    const editor = editors[field]
    const currentText = editorValue(editor)
    const changed = !isNotes && text(item, field) !== (field === "reply" ? item.originalReply : item.originalDm)
    const length = field === "reply" ? replyLength(currentText) : Array.from(currentText).length
    const fieldError = !isNotes && !readOnly && length && (field === "reply" || item.optedInAt) ? issue(item, field) : ""
    const children: (UiNode | null)[] = []

    children.push(ui.row({ w: "full", align: "center", gap: sp.s, wrap: true }, [
      guide.tabs("fields", "Draft fields", [
        { id: "reply", label: "Public reply" },
        { id: "dm", label: "Follow-up DM" },
        { id: "notes", label: "Notes" },
      ], field, disabled, id => {
        if (pick) pickAction(pick, "field")
        else if (liveControl()) env.field(id as Field)
      }, true),
      space(),
      !isNotes && displayStatus(item, field) !== "pending" ? chip(displayStatus(item, field), field === "dm") : null,
    ]))

    if (isNotes && state.settings.learning && item.mode === "reply" && !locked(item.status) && env.canSend()) {
      children.push(note("Send & learn saves these notes with your delivered reply. Personalized drafts use your final replies."))
    }
    if (field === "dm" && !item.optedInAt) {
      children.push(ui.row({ gap: sp.xs, align: "center", w: "full" }, [
        ui.icon("lock", { size: t.size.m, color: t.secondary }),
        caption(item.status === "sent" ? "Confirm they asked for a DM before continuing" : "Draft only until they opt in after your public reply"),
      ]))
    }
    if (!isNotes && displayStatus(item, field) === "blocked") {
      children.push(banner("This message wasn’t sent. Check the recipient and text before continuing."))
    }

    if (readOnly) {
      children.push(bodyText(currentText))
      if (status(item, field) !== "sent") {
        children.push(note("Delivery is unconfirmed. This message is locked to prevent a duplicate."))
      } else if (field === "reply" && item.replyUrl && postLink(item.replyUrl)) {
        children.push(button("link", "View sent reply", () => env.link(item.replyUrl!), { key: "view-reply", icon: "arrow-up-right" }))
      }
    } else {
      const placeholder = isNotes ? "Add a note…" : field === "reply" ? "Write or dictate a reply…" : "Write or dictate a DM…"
      children.push(pick
        ? ui.col({
            key: `${field}-${item.id}`,
            w: "full",
            minH: t.panel.minEditorHeight,
            pad: sp.s,
            ...guide.frame,
            ...region(isNotes ? "Notes field" : field === "dm" ? "DM field" : "Reply field", "function compose("),
          }, [note(currentText || placeholder)])
        : ui.field({
            key: `${field}-${item.id}`,
            label: isNotes ? "Drafting notes" : field === "dm" ? "Follow-up DM" : "Public reply",
            w: "full",
            minW: 0,
            minH: t.panel.minEditorHeight,
            editor,
            multiline: true,
            readOnly: disabled || state.cached,
            invalid: !!fieldError && !voiceActive,
            keys: voiceActive ? ["Mod+Alt+M", "Escape"] : ["Mod+Alt+M"],
            placeholder,
          }))

      if (voiceActive) {
        children.push(voiceControls())
      } else {
        const tools: (UiNode | null)[] = [
          ui.row({ key: "mic-buttons", align: "center", gap: sp.xs }, [
            button("dictate", voice.state.live ? "Dictate live" : "Dictate", () => { void env.dictate() }, {
              icon: "mic",
              help: "⌘⌥M · Dictate at the cursor or replace selected text",
              disabled: state.cached,
            }),
            iconBtn("chooseMic", "mic-options", "chevron-down", "Choose microphone or transcription mode", () => env.chooseMic("mic-options")),
          ]),
          ui.keybind({ keys: "mod+alt+m" }),
          changed ? iconBtn("reset", "reset", "outline-undo", "Restore original draft", env.reset, state.cached) : null,
          space(),
          state.dirty ? caption(state.error ? "Unsaved" : "Saving…") : changed ? caption("Edited") : null,
          !isNotes ? ui.text(`${length} / ${field === "reply" ? limit : dmLimit}`, {
            ...type.caption,
            color: fieldError ? t.bad.fg : t.secondary,
            tabular: true,
          }) : null,
        ]
        children.push(ui.row({ w: "full", align: "center", gap: sp.s, wrap: true }, tools))
        if (field === "reply" && item.mode === "reply" && displayStatus(item) === "pending" && !item.replyText && !currentText &&
            state.settings.learning && state.sender && state.sender.sentRepliesCount >= state.settings.threshold && env.canSend()) {
          children.push(button("draft", "Draft in my voice", () => { void env.draft() }, { disabled: !!state.error }))
        }
        if (voice.state.message) {
          children.push(ui.row({ key: "mic-help", w: "full", gap: sp.xs, align: "center" }, [
            ui.text(voice.state.message, { ...type.caption, role: "alert", wrap: true, minW: 0, shrink: true, grow: 1, color: t.secondary }),
            button("chooseMic", "Mic settings", () => env.chooseMic("mic-settings"), { key: "mic-settings" }),
            iconBtn("chooseMic", "dismiss-voice", "close", "Dismiss dictation message", voice.dismiss),
          ]))
        }
        if (fieldError) children.push(banner(fieldError, true))
      }
    }

    return ui.col({ key: "compose", w: "full", minW: 0, pad: sp.l, gap: sp.s, radius: t.radius.l, fill: t.active }, [
      ...children,
      composeActions(item),
    ])
  }

  function composeActions(item: OutreachItem) {
    const { state } = env
    const { field, queue, cached } = state
    const buttons: (UiNode | null)[] = []
    if (field === "notes") {
      buttons.push(
        caption("Notes save with this draft"),
        space(),
        button("field", "Back to draft", () => env.field(item.mode), { key: "back-to-draft" }),
      )
    } else if (field === "dm" && !item.optedInAt && !locked(status(item, field))) {
      if (item.status === "sent") {
        buttons.push(space(), button("consent", "Confirm opt-in", () => { void env.consent() }, { disabled: cached || !!state.error }))
      } else {
        buttons.push(button("field", "Back to reply", () => env.field("reply"), { key: "back-to-reply", icon: "arrow-left", ghost: true }), space())
      }
    } else if (field === item.mode && (status(item) === "pending" || status(item) === "approved")) {
      const invalid = cached || !!issue(item, field) || !!state.error
      buttons.push(button("decide", "Skip", () => env.decide("skip"), { key: "skip", ghost: true, disabled: cached }), space())
      if (!env.canSend()) {
        buttons.push(button("copyDraft", field === "reply" ? "Copy reply" : "Copy DM", env.copyDraft, {
          key: "copy-draft",
          primary: true,
          icon: "copy",
          disabled: invalid || status(item) !== "pending",
        }))
      } else {
        buttons.push(button("decide", "Review & send", () => env.decide("approve"), {
          key: "approve",
          primary: true,
          icon: "arrow-right",
          help: "Check the sender, recipient and exact text before sending",
          disabled: invalid,
        }))
      }
    } else {
      const cur = status(item, field)
      if (field === item.mode && cur === "skipped") {
        buttons.push(button("decide", "Restore draft", () => env.decide("restore"), { key: "restore", ghost: true, disabled: cached }))
      } else if (field === "reply" && item.status === "sent") {
        buttons.push(button("field", "View DM", () => env.field("dm"), { key: "view-dm", ghost: true }))
      } else if (field === item.mode && item.send && cur === "checking" && queue?.delivery !== "manual") {
        buttons.push(button("checkDelivery", "Check delivery", () => { void env.checkDelivery() }, {
          key: "check-delivery",
          help: state.signedIn ? "Use credits to look up the receipt without sending again" : "Sign in to check delivery",
          disabled: cached || !state.signedIn || !!state.error,
        }))
      }
      buttons.push(space())
    }
    return ui.row({ w: "full", gap: sp.s, align: "center", wrap: true }, buttons)
  }

  function postSummary(item: OutreachItem, active: boolean) {
    const s = displayStatus(item)
    const display = item.name || item.handle
    const subtitle = (item.originalPost || item.topic).replace(/\s+/g, " ").trim()
    return ui.row({
      key: `select:${item.id}`,
      role: "button",
      label: `Open ${item.handle} · ${statusLabel(s, item.mode === "dm")}`,
      focusable: true,
      w: "full",
      pad: sp.m,
      gap: sp.m,
      radius: t.radius.m,
      fill: active ? t.active : t.raised,
      hover: t.highlight,
      ...control("select", () => env.select(item.id)),
    }, [
      guide.avatar(avatarName(display), true),
      ui.col({ grow: 1, minW: 0, gap: sp.xs }, [
        ui.row({ w: "full", gap: sp.s, align: "center" }, [
          ui.text(display, { ...type.row, color: t.text, grow: 1, minW: 0, truncate: true, noWrap: true, help: display }),
          chip(s, item.mode === "dm"),
        ]),
        subtitle ? ui.text(subtitle, { ...type.body, color: t.secondary, wrap: true, maxLines: 2, dir: "auto" }) : null,
        reason(item),
      ]),
    ])
  }

  function listSummary(list: XList, outboxCount: number, active: boolean) {
    const queryPreview = list.queries.join(" · ")
    const statusText = [
      list.cadence === "hourly" ? "Hourly" : "Off",
      `${list.queries.length} ${list.queries.length === 1 ? "query" : "queries"}`,
      outboxCount ? `${outboxCount} in Outbox` : "",
    ].filter(Boolean).join(" · ")
    return ui.row({
      key: `list:${list.id}`,
      role: "button",
      label: `Open ${list.name}`,
      focusable: true,
      w: "full",
      pad: sp.m,
      gap: sp.m,
      radius: t.radius.m,
      fill: active ? t.active : t.raised,
      hover: t.highlight,
      ...control("chooseList", () => env.chooseList(list.id)),
    }, [
      ui.col({ w: t.control.small, h: t.control.small, radius: t.radius.m, fill: t.active, align: "center", justify: "center" }, [
        ui.icon("folder", { size: t.size.m, color: t.secondary }),
      ]),
      ui.col({ grow: 1, minW: 0, gap: sp.xs }, [
        title(list.name),
        ui.text(queryPreview, { ...type.body, color: t.secondary, wrap: true, maxLines: 2 }),
        caption(statusText),
      ]),
    ])
  }

  function listSetup() {
    const { state, editors } = env
    const disabled = busy(env)
    const nameText = editorValue(editors.name)
    const queriesText = editorValue(editors.queries)
    const queryLines = queriesText.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
    const tooMany = queryLines.length > 5
    const empty = !nameText.trim() || !queryLines.length
    return ui.col({ key: "list-setup", w: "full", minW: 0, gap: sp.s }, [
      title("New list"),
      pick
        ? ui.col({
            key: "list-name",
            w: "full",
            minH: t.control.height,
            px: sp.m,
            justify: "center",
            ...guide.frame,
            ...region("List name field", "function listSetup("),
          }, [note(nameText || "List name")])
        : ui.field({
            key: "list-name",
            label: "List name",
            editor: editors.name,
            w: "full",
            minW: 0,
            h: t.control.height,
            placeholder: "List name",
            keys: ["Escape"],
            disabled,
          }),
      caption("Search queries · One per line, up to 5"),
      pick
        ? ui.col({
            key: "list-queries",
            w: "full",
            minH: t.panel.minEditorHeight,
            pad: sp.s,
            ...guide.frame,
            ...region("Search queries field", "function listSetup("),
          }, [note(queriesText || "Offline maps\nTrail planning")])
        : ui.field({
            key: "list-queries",
            label: "Search queries, one per line",
            editor: editors.queries,
            w: "full",
            minW: 0,
            minH: t.panel.minEditorHeight,
            multiline: true,
            invalid: tooMany,
            keys: ["Escape"],
            placeholder: "Offline maps\nTrail planning",
            disabled,
          }),
      tooMany ? banner(`Enter up to 5 search queries (currently ${queryLines.length}).`, true) : null,
      ui.row({ w: "full", align: "center", justify: "between", gap: sp.s }, [
        title("Include in hourly List refresh"),
        pick
          ? button("toggleCadence", state.cadence === "hourly" ? "Hourly" : "Off", env.toggleCadence)
          : ui.switch({
              key: "list-cadence",
              label: "Include in hourly List refresh",
              checked: state.cadence === "hourly",
              disabled,
              onChange: () => { if (liveControl() && !disabled) env.toggleCadence() },
            }),
      ]),
      caption(cost),
      !state.signedIn ? note("Sign in to save this list.") : null,
      row(
        button("newList", "Cancel", env.toggleSheet, { key: "cancel-list", ghost: true }),
        button("createList", "Create list", () => { void env.createList() }, {
          key: "create-list",
          primary: true,
          disabled: empty || tooMany || state.cached || !state.signedIn || !!state.error,
        }),
      ),
    ])
  }

  function dashboard() {
    const { state } = env
    const items = state.queue?.items || []
    const pendingItems = visibleItems(items, "pending", state.oldest)
    const sentItems = visibleItems(items, "sent", state.oldest)
    const dmItems = items.filter(i => i.optedInAt || status(i, "dm") === "sent")
    const hourlyLists = state.lists.filter(l => l.cadence === "hourly")
    const dueLists = env.dueLists()

    const metric = (label: string, amount: number, sub: string) => ui.col({
      key: `metric:${label}`,
      grow: 1,
      w: 0,
      minW: 0,
      minH: t.panel.minEditorHeight,
      pad: sp.l,
      gap: sp.xs,
      ...guide.frame,
      ...region(label, `metric("${label}"`),
    }, [
      note(label),
      ui.text(String(amount), { ...type.heading, color: t.text, tabular: true }),
      caption(sub),
    ])

    const metrics = [
      metric("Ready to review", pendingItems.length, pendingItems.length === 1 ? "1 post in Outbox" : `${pendingItems.length} posts in Outbox`),
      metric("Replied", sentItems.length, state.sender ? `${state.sender.sentRepliesCount} confirmed total` : "Sent from Outbox"),
      metric("Follow-up DMs", dmItems.length, dmItems.length ? "Opted-in conversations" : "After public replies"),
      metric("Lists", state.lists.length, hourlyLists.length ? `${hourlyLists.length} on List refresh` : "Manual searches"),
    ]
    const metricLine = (nodes: UiNode[]) => ui.row({ w: "full", gap: sp.m, align: "stretch" }, nodes)
    const pendingHandles = pendingItems.slice(0, 3).map(i => i.handle).join(", ")

    return ui.col({ key: "dashboard", grow: 1, minH: 0, w: "full", scrollY: true, gap: sp.l }, [
      pendingItems.length || dueLists.length ? ui.row({
        key: "dashboard-actions",
        gap: sp.s,
        align: "center",
        wrap: !split,
        w: "full",
        fill: t.active,
        pad: sp.m,
        radius: t.radius.m,
      }, [
        ui.row({ grow: 1, minW: 120, align: "center", gap: sp.m, help: pendingHandles || undefined }, [
          title(pendingItems.length
            ? `${pendingItems.length} ${pendingItems.length === 1 ? "reply" : "replies"} ready to review`
            : `${dueLists.length} ${dueLists.length === 1 ? "list" : "lists"} due to refresh`),
          pendingHandles && width >= 460 ? ui.col({ grow: 1, w: 0, minW: 0 }, [
            ui.text(pendingHandles, { ...type.body, color: t.secondary, wrap: true, maxLines: 1 }),
          ]) : null,
        ]),
        row(
          pendingItems.length ? button("tab", `Open Outbox (${pendingItems.length})`, () => env.setTab("Outbox"), { key: "open-outbox", primary: true }) : null,
          dueLists.length ? button("tab", "Open Lists", () => env.setTab("Lists"), { key: "open-lists", icon: "arrow-right" }) : null,
        ),
      ]) : null,

      state.signedIn && !state.senders.length && state.queue?.delivery !== "manual" ? card("connect", [
        title(env.checkingAccounts() ? "Checking X connections…" : "No X sender connected"),
        note("Connect an X account in S’more Settings, then reload to send replies."),
        row(
          button("settings", "Open S’more Settings", env.openSettingsUrl, { primary: true, icon: "arrow-up-right" }),
          button("reload", "Reload", () => { void env.reload() }),
        ),
      ]) : null,

      width >= 765 ? metricLine(metrics) : ui.col({ w: "full", gap: sp.m }, [metricLine(metrics.slice(0, 2)), metricLine(metrics.slice(2))]),

      ui.col({ key: "today-replies", w: "full", gap: sp.s }, [
        ui.row({ w: "full", align: "center", justify: "between", gap: sp.s, wrap: true }, [
          ui.text("Replies to review", { ...type.subhead, role: "heading", color: t.text }),
          pendingItems.length ? button("tab", "View all in Outbox", () => env.setTab("Outbox"), { key: "all-outbox", ghost: true }) : null,
        ]),
        ...(pendingItems.length
          ? pendingItems.slice(0, 4).map(item => postSummary(item, state.selectedId === item.id))
          : [card("empty-replies", [
              title(state.loading ? "Loading Outbox…" : "No replies waiting right now"),
              note(state.lists.length
                ? "Ask Tweety in chat to draft replies or schedule List refresh with /tweety-routines."
                : "Create an X search list in Lists or ask Tweety in chat to stage a reply."),
            ])]),
      ]),

      ui.col({ key: "dashboard-lists", w: "full", gap: sp.s }, [
        ui.row({ w: "full", align: "center", justify: "between", gap: sp.s, wrap: true }, [
          ui.text("Lists to review", { ...type.subhead, role: "heading", color: t.text }),
          state.queue?.delivery !== "manual"
            ? button("newList", "New list", env.toggleSheet, { key: "dash-new-list", icon: "plus" })
            : null,
        ]),
        ...(state.lists.length
          ? state.lists.map(list => {
              const count = items.filter(i => i.listId === list.id && displayStatus(i) === "pending").length
              return ui.row({
                key: `dash-list:${list.id}`,
                w: "full",
                pad: sp.m,
                gap: sp.m,
                align: "center",
                ...guide.frame,
                role: "button",
                focusable: true,
                label: `Open list ${list.name}`,
                hover: t.highlight,
                ...control("chooseList", () => env.chooseList(list.id)),
              }, [
                ui.col({ w: t.control.height, h: t.control.height, radius: t.radius.m, fill: t.active, align: "center", justify: "center" }, [
                  ui.icon("folder", { size: t.size.m, color: t.text }),
                ]),
                ui.col({ grow: 1, minW: 0, gap: sp.xs }, [
                  title(list.name),
                  caption([
                    `${list.queries.length} ${list.queries.length === 1 ? "query" : "queries"}`,
                    list.cadence === "hourly" ? "Hourly routine" : "Manual",
                    list.lastTickedAt ? `Last tick ${stamp(list.lastTickedAt)}` : "Never ticked",
                  ].join(" · ")),
                ]),
                count ? ui.badge({ text: `${count} ready`, variant: "accent" }) : null,
                ui.icon("arrow-right", { size: t.size.m, color: t.secondary }),
              ])
            })
          : [card("empty-lists", [
              title("No search lists yet"),
              note("Save up to 5 X search queries per list to monitor topics and stage replies."),
            ])]),
      ]),

      state.sender ? card("sender-health", [
        ui.row({ w: "full", align: "center", justify: "between", gap: sp.s, wrap: true }, [
          row(
            guide.avatar(avatarName(state.sender.handle), true),
            title(state.sender.handle),
            ui.badge({ text: "Connected", variant: "success" }),
          ),
          caption(state.settings.learning
            ? `${state.sender.sentRepliesCount} / ${state.settings.threshold} confirmed replies learned`
            : "Voice learning off"),
        ]),
      ]) : null,
    ])
  }

  function listsView() {
    const { state } = env
    const query = editorValue(env.editors.search).trim().toLowerCase()
    const items = state.queue?.items || []
    const matching = state.lists.filter(l => matchesListQuery(l, query))
    const hourly = matching.filter(l => l.cadence === "hourly")
    const manualLists = matching.filter(l => l.cadence === "off")
    const counts: Record<string, number> = {
      All: matching.length,
      Hourly: hourly.length,
      Off: manualLists.length,
    }
    const visibleLists = state.listFilter === "Hourly" ? hourly : state.listFilter === "Off" ? manualLists : matching
    const explicit = visibleLists.find(l => l.id === state.listId)
    const selected = state.sheet ? undefined : explicit
    const narrowDetail = !split && (state.sheet || (state.listDetailOpen && !!explicit))

    const views = ui.row({ scrollX: true, minW: 0, grow: inline ? 1 : undefined, w: inline ? undefined : "full" }, [
      guide.countedTabs(
        "listFilter",
        "Show X lists",
        listFilters,
        counts,
        state.listFilter,
        busy(env),
        id => { if (liveControl()) env.setListFilter(id as ListFilter) },
        compactTabs,
      ),
    ])
    const searchField = guide.search(env.editors.search, "Search lists or queries", !inline)

    const listRows: (UiNode | null)[] = [
      state.queue?.delivery !== "manual" ? ui.row({ w: "full", pad: sp.xs, justify: "between", align: "center" }, [
        caption(`${state.lists.length} saved`),
        button("newList", state.sheet ? "Close form" : "New list", env.toggleSheet, { icon: state.sheet ? undefined : "plus" }),
      ]) : null,
      ...visibleLists.map(l => {
        const count = items.filter(i => i.listId === l.id).length
        return listSummary(l, count, selected?.id === l.id)
      }),
      !visibleLists.length ? ui.col({ pad: sp.m, gap: sp.xs }, [
        title(state.lists.length || query ? "No matching lists" : "No lists yet"),
        note(query ? "Try another list name or query." : "Create a list of up to 5 searches to find X posts."),
      ]) : null,
    ]

    function listDetail(list: XList) {
      const listPosts = items.filter(i => i.listId === list.id)
      const pending = listPosts.filter(i => displayStatus(i) === "pending")
      return ui.col({ key: `detail:${list.id}`, w: "full", gap: sp.m }, [
        ui.row({ w: "full", gap: sp.s, align: "center", wrap: true }, [
          ui.text(list.name, { ...type.name, grow: 1, minW: 120, color: t.text, wrap: true }),
          ui.badge({ text: list.cadence === "hourly" ? "Hourly" : "Off", variant: list.cadence === "hourly" ? "accent" : "subtle" }),
        ]),
        caption(list.lastTickedAt ? `Last tick: ${stamp(list.lastTickedAt)}` : "Last tick: Never"),
        divider(),
        title("Search queries"),
        ...list.queries.map((q, idx) => ui.col({ key: `q:${idx}`, w: "full", pad: sp.s, radius: t.radius.s, fill: t.surface }, [
          bodyText(q),
        ])),
        divider(),
        ui.row({ w: "full", align: "center", justify: "between", gap: sp.s }, [
          title("Include in hourly List refresh"),
          pick
            ? button("toggleAuto", list.cadence === "hourly" ? "Hourly" : "Off", () => { void env.toggleAuto(list.id) })
            : ui.switch({
                key: "auto-tick",
                label: "Include in hourly List refresh",
                checked: list.cadence === "hourly",
                disabled: busy(env) || state.cached || !state.signedIn || !!state.error,
                onChange: () => { if (liveControl() && !busy(env)) void env.toggleAuto(list.id) },
              }),
        ]),
        caption("Schedule or pause List refresh from /tweety-routines in Tweety’s chat."),
        caption(cost),
        row(
          !state.usesCamp ? button("tick", "Tick now", () => { void env.tick(list.id) }, {
            primary: true,
            disabled: state.cached || !state.signedIn || !!state.error,
          }) : null,
          listPosts.length ? button("open", `Open in Outbox (${pending.length || listPosts.length})`, () => env.openListOutbox(list.id), {
            key: `open-list:${list.id}`,
            primary: state.usesCamp,
          }) : null,
        ),
        listPosts.length ? divider() : null,
        ...listPosts.slice(0, 4).map(post => postSummary(post, state.selectedId === post.id)),
      ])
    }

    const detailNode = state.sheet ? listSetup() : selected ? listDetail(selected) : note("Select a list to inspect its queries and cadence.")

    return ui.col({ w: "full", grow: 1, minH: 0, gap: sp.l }, [
      narrowDetail
        ? row(button("back", "Lists", () => { if (state.sheet) env.toggleSheet(); else env.chooseList("") }, { icon: "arrow-left" }))
        : inline
          ? ui.row({ w: "full", gap: sp.m, align: "center" }, [views, searchField])
          : ui.col({ w: "full", gap: sp.xs }, [searchField, views]),
      ui.row({ w: "full", grow: 1, minH: 0, gap: sp.l }, [
        narrowDetail ? null : ui.col({
          key: `lists:${state.listFilter}`,
          w: split ? t.panel.listWidth : "full",
          h: "full",
          minH: 0,
          scrollY: true,
          gap: sp.xs,
          pad: sp.s,
          ...guide.frame,
        }, listRows),
        split || narrowDetail ? ui.col({
          key: state.sheet ? "new-list" : selected?.id ?? "empty-list",
          grow: 1,
          minW: 0,
          h: "full",
          minH: 0,
          scrollY: true,
          pad: sp.l,
          ...guide.frame,
        }, [detailNode]) : null,
      ]),
    ])
  }

  function outboxView() {
    const { state } = env
    const query = editorValue(env.editors.search).trim().toLowerCase()
    const allItems = (state.queue?.items || []).filter(i => (!state.outboxListId || i.listId === state.outboxListId) && matchesItemQuery(i, query))
    const newItems = visibleItems(allItems, "pending", state.oldest)
    const sentItems = visibleItems(allItems, "sent", state.oldest)
    const skippedItems = visibleItems(allItems, "skipped", state.oldest)
    const allSorted = visibleItems(allItems, "all", state.oldest)

    const counts: Record<string, number> = {
      New: newItems.length,
      Replied: sentItems.length,
      Skipped: skippedItems.length,
      All: allSorted.length,
    }
    const activeOutboxFilter = filterToOutbox(state.filter)
    const visible = activeOutboxFilter === "New" ? newItems
      : activeOutboxFilter === "Replied" ? sentItems
      : activeOutboxFilter === "Skipped" ? skippedItems
      : allSorted

    const explicitIndex = visible.findIndex(i => i.id === state.selectedId)
    const explicit = explicitIndex >= 0 ? visible[explicitIndex] : undefined
    const selected = explicit
    const selectedIndex = explicitIndex
    const narrowDetail = !split && state.detailOpen && !!selected

    const views = ui.row({ scrollX: true, minW: 0, grow: inline ? 1 : undefined, w: inline ? undefined : "full" }, [
      guide.countedTabs(
        "filter",
        "Post status",
        outboxFilters,
        counts,
        activeOutboxFilter,
        busy(env),
        id => { if (liveControl()) env.filter(outboxToFilter(id as OutboxFilter)) },
        compactTabs,
      ),
    ])
    const searchField = guide.search(env.editors.search, "Search posts or handles", !inline)

    const scopedList = state.outboxListId ? state.lists.find(l => l.id === state.outboxListId) : undefined
    const listPane = ui.col({
      key: `outbox:${activeOutboxFilter}:${state.outboxListId}`,
      w: split ? t.panel.listWidth : "full",
      h: "full",
      minH: 0,
      scrollY: true,
      gap: sp.xs,
      pad: sp.s,
      ...guide.frame,
    }, [
      scopedList ? row(
        title(scopedList.name),
        button("showAll", "Show all lists", () => env.openListOutbox(""), { ghost: true }),
      ) : null,
      allSorted.length > 1 ? ui.row({ w: "full", px: sp.xs, align: "center", justify: "between" }, [
        caption(`${visible.length} ${visible.length === 1 ? "post" : "posts"}`),
        button("sort", state.oldest ? "Oldest first" : "Newest first", env.toggleSort, { ghost: true }),
      ]) : null,
      ...visible.map(item => postSummary(item, selected?.id === item.id)),
      !visible.length ? ui.col({ key: "empty-outbox", pad: sp.m, gap: sp.xs }, [
        title(query ? "No matching posts" : state.loading ? "Loading posts…" : activeOutboxFilter === "All" ? "No posts yet" : `No ${activeOutboxFilter.toLowerCase()} posts`),
        note(query
          ? "Try another handle or keyword, or look under All."
          : activeOutboxFilter !== "All" && allSorted.length
            ? "Choose All to see posts in other stages."
            : "Ask Tweety in chat to draft a reply or create a search list in Lists."),
      ]) : null,
    ])

    const detailPane = selected ? ui.col({
      key: `draft:${selected.id}`,
      grow: 1,
      minW: 0,
      h: "full",
      minH: 0,
      scrollY: true,
      pad: sp.l,
      gap: sp.l,
      ...guide.frame,
    }, [
      visible.length > 1 ? ui.row({ w: "full", align: "center", justify: "between", gap: sp.s }, [
        caption(`Post ${selectedIndex + 1} of ${visible.length}`),
        ui.row({ gap: sp.xs, align: "center" }, [
          iconBtn("select", "prev", "chevron-left", "Previous post", () => env.select(visible[selectedIndex - 1].id), selectedIndex <= 0),
          iconBtn("select", "next", "chevron-right", "Next post", () => env.select(visible[selectedIndex + 1].id), selectedIndex >= visible.length - 1),
        ]),
      ]) : null,
      conversation(selected),
      compose(selected),
    ]) : ui.col({
      key: "empty-detail",
      grow: 1,
      minW: 0,
      h: "full",
      align: "center",
      justify: "center",
      pad: sp.l,
      ...guide.frame,
    }, [
      note(visible.length ? "Select a post to review or edit its reply." : "No post selected."),
    ])

    return ui.col({ w: "full", grow: 1, minH: 0, gap: sp.l }, [
      narrowDetail
        ? row(
            button("back", "Outbox", () => env.select(""), { icon: "arrow-left" }),
            space(),
            visible.length > 1 ? caption(`${selectedIndex + 1} / ${visible.length}`) : null,
          )
        : inline
          ? ui.row({ w: "full", gap: sp.m, align: "center" }, [views, searchField])
          : ui.col({ w: "full", gap: sp.xs }, [searchField, views]),
      ui.row({ w: "full", grow: 1, minH: 0, gap: sp.l }, [
        narrowDetail ? null : listPane,
        split || narrowDetail ? detailPane : null,
      ]),
    ])
  }

  function settingsView() {
    const { state } = env
    const { settings, sender, senders, formError } = state
    const disabled = busy(env)
    const hourlyDefault = settings.cadence === "hourly"

    const senderCard = !state.signedIn
      ? card("sender", [
          title("X sender"),
          note("Local review mode · Copy only. Sign in to connect an X sender."),
        ])
      : !senders.length
        ? card("connect", [
            title(env.checkingAccounts() ? "Checking X connections…" : "No X sender connected"),
            note("Connect an account in S’more, then reload to choose it here."),
            row(
              button("settings", "Connect X in S’more", env.openSettingsUrl, { primary: true, icon: "arrow-up-right" }),
              button("reload", "Reload", () => { void env.reload() }),
            ),
          ])
        : card("sender", [
            title("X sender"),
            senderSelect(true),
            sender ? caption(`${sender.handle} · ID ${sender.userId}`) : note("Choose an account to send replies and follow-up DMs."),
            state.queue?.sender && !env.canSend()
              ? caption(`Choose the connection for ${state.queue.sender.handle} to send these drafts.`)
              : null,
          ])

    return ui.col({ key: "settings", w: "full", gap: sp.m }, [
      senderCard,
      card("learning", [
        ui.row({ w: "full", align: "center", justify: "between", gap: sp.s }, [
          title("Learn from confirmed sends"),
          pick
            ? button("learning", settings.learning ? "On" : "Off", env.flipLearning)
            : ui.switch({
                key: "learning",
                label: "Learn from confirmed sends",
                checked: settings.learning,
                disabled,
                onChange: () => { if (liveControl() && !disabled) env.flipLearning() },
              }),
        ]),
        sender
          ? note(`${sender.sentRepliesCount} / ${settings.threshold} confirmed replies`)
          : note("Choose a sender to check confirmed reply count."),
        caption("Only replies you confirm and send count toward personalized drafts."),
        button("threshold", `Reply threshold: ${settings.threshold}`, () => { void env.promptThreshold() }),
      ]),
      card("preferences", [
        ui.row({ w: "full", align: "center", justify: "between", gap: sp.s }, [
          title(`Hourly default: ${hourlyDefault ? "Hourly" : "Off"}`),
          pick
            ? button("cadence", hourlyDefault ? "Hourly" : "Off", env.flipDefaultCadence)
            : ui.switch({
                key: "default-cadence",
                label: "Include new lists in hourly List refresh by default",
                checked: hourlyDefault,
                disabled,
                onChange: () => { if (liveControl() && !disabled) env.flipDefaultCadence() },
              }),
        ]),
        note("Default cadence for new lists. Manage scheduled List refresh and Reply check in chat with /tweety-routines."),
        button("maxPosts", `Max posts per tick: ${settings.maxPostsPerTick}`, () => { void env.promptMaxPosts() }),
        row(
          button("chooseMic", "Choose microphone", () => env.chooseMic("chooseMic"), { icon: "mic" }),
          caption(env.voice.state.live ? "Live preview" : "Insert on stop"),
        ),
      ]),
      card("workspace", [
        title("S’more workspace"),
        bodyText(state.workspaceName),
        row(
          button("workspace", state.signedIn ? "Switch workspace" : "Sign in to S’more", () => { void env.switchWorkspace() }),
          !state.usesCamp && state.signedIn ? button("signOut", "Sign out", () => { void env.signOut() }) : null,
        ),
      ]),
      formError ? banner(formError, true) : null,
    ])
  }

  function content() {
    const { state } = env
    const live = state.signedIn || state.localReview
    if (!live) return gate()

    const items = state.queue?.items || []
    const pendingCount = visibleItems(items, "pending", state.oldest).length
    const listCount = state.lists.length
    const paired = state.tab !== "Settings"
    const subtitle = state.tab === "Dashboard" ? "Replies, follow-up DMs and search lists"
      : state.tab === "Lists" ? "Saved X searches and refresh cadence"
      : "Posts and follow-up DMs to review"
    const receipt = state.receipt
    const savedLine = paired ? cachedCaption() : null
    const page = state.tab === "Settings" ? settingsView()
      : state.tab === "Dashboard" ? dashboard()
      : state.tab === "Lists" ? listsView()
      : outboxView()

    return ui.col({
      key: "panel",
      grow: 1,
      minH: 0,
      w: "full",
      fill: t.surface,
      gap: sp.m,
      pad: sp.l,
    }, [
      navigation(pendingCount, listCount),
      paired ? ui.row({
        key: `heading:${state.tab}`,
        enter: "none",
        exit: "none",
        layout: false,
        w: "full",
        gap: sp.s,
        align: "center",
        wrap: true,
      }, [
        ui.col({ grow: 1, minW: 112, gap: sp.xs }, [
          heading(state.tab),
          !short && (state.tab !== "Dashboard" || width >= 800) ? note(subtitle) : null,
        ]),
        ui.row({ gap: sp.xs, align: "center" }, [
          state.senders.length ? ui.col({ ...guide.frame, radius: t.radius.m, px: sp.xs, minH: t.control.height, justify: "center" }, [
            senderSelect(false),
          ]) : null,
          refreshButton(),
          debug.toggle,
        ]),
      ]) : row(heading("Settings"), state.busy || state.loading ? caption("Working…") : null, space(), debug.toggle),
      savedLine,
      receipt ? ui.row({
        key: "receipt",
        w: "full",
        align: "center",
        gap: sp.s,
        pad: sp.s,
        radius: t.radius.s,
        fill: receipt.kind === "warning" ? t.banner.bg : receipt.kind === "success" ? t.good.bg : t.active,
      }, [
        ui.icon(receipt.kind === "success" ? "check" : receipt.kind === "warning" ? "warning" : "clock", {
          size: t.size.m,
          color: receipt.kind === "warning" ? t.banner.fg : receipt.kind === "success" ? t.good.fg : t.text,
        }),
        ui.text(receipt.text, {
          ...type.body,
          role: receipt.kind === "warning" ? "alert" : "status",
          wrap: true,
          minW: 0,
          shrink: true,
          grow: 1,
          color: receipt.kind === "warning" ? t.banner.fg : receipt.kind === "success" ? t.good.fg : t.text,
        }),
        receipt.kind !== "working" ? iconBtn("reload", "dismiss-receipt", "close", "Dismiss status", env.dismissReceipt) : null,
        receipt.cancelReview ? button("cancel", "Cancel", receipt.cancelReview, { key: "cancel-review", ghost: true, allowWhileBusy: true }) : null,
      ]) : null,
      state.error ? ui.col({ gap: sp.xs, w: "full" }, [
        banner(state.error, true),
        button("reload", "Reload", () => { void env.reload() }, { key: "reload-error" }),
      ]) : null,
      paired
        ? ui.col({ key: `page:${state.tab}`, enter: "none", exit: "none", layout: false, grow: 1, minH: 0, w: "full" }, [page])
        : ui.col({ key: "page:settings", scrollY: true, grow: 1, minH: 0, w: "full" }, [page]),
    ])
  }

  const accountGate = !env.state.signedIn && !env.state.localReview
  return ui.col({ w: "full", grow: 1, minH: 0, fill: t.surface }, [
    debug.bar,
    debug.overlay(content),
    accountGate && debug.toggle ? ui.row({ pin: { right: sp.l, top: sp.m }, raise: true }, [debug.toggle]) : null,
  ])
}

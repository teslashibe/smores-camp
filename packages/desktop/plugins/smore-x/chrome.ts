import ui from "@opencode/ui"
import { pickAction, type DebugAction, type DebugFile, type Inspector } from "./core/debug"
import { FieldGuide } from "./core/fieldGuide"
import { Tokens, type Palette } from "./core/tokens"
import type { OutreachEnv } from "./init"
import { contextFor, postLink, visibleItems, type submission } from "./queue"
import type { ListFilter, OutboxFilter, OutreachItem, OutreachStatus, Post, RelatedPost, Tab } from "./types"

export const labels = {
  pending: "New",
  approved: "For review",
  skipped: "Skipped",
  checking: "Pending",
  queued: "Pending",
  submitted: "Pending",
  sent: "Replied",
  blocked: "Unsent",
}

export const navTabs: readonly Tab[] = ["Dashboard", "Lists", "Outbox", "Settings"]
export const outboxFilters: readonly OutboxFilter[] = ["New", "Replied", "Skipped", "All"]
export const listFilters: readonly ListFilter[] = ["All", "Hourly", "Off"]
export const relation = {
  root: "Thread starter",
  parent: "Replying to",
  quote: "Quoted post",
  followup: "Follow-up",
  reply: "Reply",
}

export const breakableUrl = (url: string) => url.replace(/\S{24}(?=\S)/g, "$&\u200b")
export const cost = "Each search uses workspace credits per query and per extra page, even with no matches."

export function editorValue(editor: Editor) {
  return typeof editor.Text === "function" ? editor.Text() : ""
}

export function busy(env: OutreachEnv) {
  return env.state.busy || env.state.signingIn || env.voice.state.phase !== "idle"
}

export function statusLabel(s: OutreachStatus | "blocked", dm: boolean) {
  if (!dm) return labels[s]
  if (s === "pending") return "DM draft"
  return s === "sent" ? "DM sent" : `DM · ${labels[s]}`
}

export function chip(s: OutreachStatus | "blocked", dm: boolean) {
  return ui.badge({
    text: statusLabel(s, dm),
    variant: s === "sent" ? "success"
      : s === "checking" || s === "blocked" ? "warning"
      : s === "queued" || s === "submitted" ? "accent"
      : "subtle",
  })
}

export function avatarName(raw: string) {
  const cleaned = raw.trim().replace(/^@/, "")
  return cleaned || "X"
}

export function stamp(s: string) {
  const date = /^(\d{4})-(\d\d)-(\d\d)[ T](\d\d:\d\d)(?::[\d.]+)?(.*)$/.exec(s)
  if (!date) return s
  const month = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[Number(date[2]) - 1]
  return `${month} ${Number(date[3])} · ${date[4]}${date[5] === "Z" ? " UTC" : date[5]}`
}

export const space = () => ui.box({ grow: 1, minW: 0 })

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

export type Guide = ReturnType<typeof FieldGuide>

export function createChrome(env: OutreachEnv, t: Palette, guide: Guide, props: PanelProps, debug: Inspector) {
  const pick = debug.pick
  const liveControl = () => debug.live()
  const { title, note, caption } = guide
  const { space: sp, type } = t

  const width = props.width || t.panel.width
  const split = width >= t.panel.splitAt
  const inline = width >= t.panel.splitAt + 96
  const compactTabs = width < 550 || (inline && width < 880)
  const short = (props.height || 720) < 640

  const hover = (select: () => void) => (event: UiEvent) => {
    if (event.entered && debug.hovering?.()) select()
  }

  const region = (name: string, anchor: string, file: DebugFile = "panel"): UiBoxProps => pick ? {
    role: "button",
    label: name,
    focusable: true,
    cursor: "crosshair",
    hover: t.highlight,
    onPress: () => pick(name, anchor, file),
    onHover: hover(() => pick(name, anchor, file)),
  } : {}

  const nativeButton = (options: UiButtonProps & { onHover?: UiHandler }) => {
    const { onHover, ...btn } = options
    const node = ui.button(btn)
    return pick ? ui.row({ onHover, cursor: "crosshair" }, [node]) : node
  }

  function control(
    action: DebugAction,
    run: () => void,
    disabled = false,
    allowWhileBusy = false,
    file: DebugFile = "panel",
    anchor?: string,
  ) {
    const blocked = disabled || (allowWhileBusy ? env.state.signingIn || env.voice.state.phase !== "idle" : busy(env))
    return {
      disabled: !pick && blocked,
      onHover: pick ? hover(() => pickAction(pick, action, file, anchor)) : undefined,
      onPress() {
        if (pick) return pickAction(pick, action, file, anchor)
        if (!blocked && liveControl()) run()
      },
    }
  }

  function button(
    action: DebugAction,
    label: string,
    run: () => void,
    options: { key?: string; primary?: boolean; disabled?: boolean; icon?: IconName; ghost?: boolean; help?: string; allowWhileBusy?: boolean } = {},
    file: DebugFile = "panel",
  ) {
    return nativeButton({
      key: options.key ?? action,
      text: label,
      icon: options.icon,
      help: options.help,
      size: t.button.size,
      variant: options.primary ? t.button.accent : options.ghost ? "ghost" : t.button.normal,
      ...control(action, run, options.disabled, options.allowWhileBusy, file),
    })
  }

  function iconBtn(
    action: DebugAction,
    key: string,
    iconName: IconName,
    label: string,
    run: () => void,
    disabled = false,
    file: DebugFile = "panel",
  ) {
    const props = control(action, run, disabled, false, file, `iconBtn("${action}", "${key}"`)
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
            if (pick) pick("Cancel", "function gate(", "chrome")
            else if (liveControl()) env.cancelSignIn()
          }, false, false),
        ],
      })
    }
    const warning = state.receipt?.kind === "warning" ? state.receipt.text : ""
    const hasLocalItems = (state.queue?.items.length ?? 0) > 0
    const manual = !state.usesCamp || hasLocalItems ? () => {
      if (pick) pick("Manual", "function gate(", "chrome")
      else if (liveControl()) env.enterLocalReview()
    } : undefined
    return guide.signInStart(
      "S’more X",
      state.campWorkspace === undefined ? undefined : !!state.campWorkspace,
      warning,
      !pick && disabled,
      () => {
        if (pick) pick("Sign in", "function gate(", "chrome")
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

  return {
    pick, liveControl, width, split, inline, compactTabs, short,
    region, nativeButton, control, button, iconBtn, bodyText, banner, row, divider,
    gate, senderSelect, navigation, cachedCaption, authorHeader, postBody, related, reason, conversation, voiceControls,
  }
}

export type Chrome = ReturnType<typeof createChrome>

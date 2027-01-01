import ui from "@opencode/ui"
import {
  avatarName, busy, cost, createChrome, editorValue, listFilters, space, stamp,
} from "./chrome"
import { createCompose } from "./compose"
import type { Inspector } from "./core/debug"
import { FieldGuide } from "./core/fieldGuide"
import { Tokens } from "./core/tokens"
import { matchesListQuery, type OutreachEnv } from "./init"
import type { XList } from "./lists"
import { displayStatus, status, visibleItems } from "./queue"
import type { ListFilter } from "./types"

export { renderOfflinePanel, renderSidebar, sendDialog } from "./chrome"

export function renderPanel(view: View, env: OutreachEnv, props: PanelProps) {
  const t = Tokens(!!view?.dark)
  const debug: Inspector = env.inspector(view, props)
  const guide = FieldGuide(
    ui,
    t,
    props,
    url => { if (debug.live()) env.link(url) },
    env.web,
    debug.pick,
  )
  const chrome = createChrome(env, t, guide, props, debug)
  const { postSummary, listSummary, listSetup, outboxView } = createCompose(env, t, guide, chrome)
  const { heading, title, note, caption, card } = guide
  const { space: sp, type } = t
  const {
    pick, liveControl, width, split, inline, compactTabs, short, region, nativeButton, control, button, iconBtn,
    bodyText, banner, row, divider, gate, senderSelect, navigation, cachedCaption,
  } = chrome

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

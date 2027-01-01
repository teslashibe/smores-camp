import ui from "@opencode/ui"
import {
  avatarName, busy, chip, cost, editorValue, outboxFilters, space, statusLabel,
  type Chrome, type Guide,
} from "./chrome"
import { pickAction, type DebugAction } from "./core/debug"
import type { Palette } from "./core/tokens"
import { filterToOutbox, matchesItemQuery, outboxToFilter, type OutreachEnv } from "./init"
import type { XList } from "./lists"
import {
  displayStatus, dmLimit, issue, limit, locked, postLink, replyLength, status, text, visibleItems,
} from "./queue"
import type { Field, OutboxFilter, OutreachItem } from "./types"

export function createCompose(env: OutreachEnv, t: Palette, guide: Guide, chrome: Chrome) {
  const { title, note, caption } = guide
  const { space: sp, type } = t
  const {
    pick, liveControl, split, inline, compactTabs,
    bodyText, banner, row, reason, conversation, voiceControls,
  } = chrome
  const region = (name: string, anchor: string) => chrome.region(name, anchor, "compose")
  const control = (action: DebugAction, run: () => void, disabled = false, allowWhileBusy = false) =>
    chrome.control(action, run, disabled, allowWhileBusy, "compose")
  const button = (
    action: DebugAction,
    label: string,
    run: () => void,
    options: Parameters<Chrome["button"]>[3] = {},
  ) => chrome.button(action, label, run, options, "compose")
  const iconBtn = (
    action: DebugAction,
    key: string,
    iconName: IconName,
    label: string,
    run: () => void,
    disabled = false,
  ) => chrome.iconBtn(action, key, iconName, label, run, disabled, "compose")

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
        if (pick) pickAction(pick, "field", "compose")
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

  return { compose, composeActions, postSummary, listSummary, listSetup, outboxView }
}

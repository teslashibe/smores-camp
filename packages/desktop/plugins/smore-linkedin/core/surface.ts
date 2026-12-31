import type { Blueprint, Filter, Item, Lists, Page, Phase, Sample } from "./types"
import type { Palette } from "./tokens"
import type { settingsView, Setting } from "./settings"
import { FieldGuide } from "./fieldGuide"
import type { SignInRenderer } from "./signInWeb"
import type { CampAccount } from "./grant"

export interface ViewState {
  page: Page
  filter: Filter
  items: Item[]
  lists: Lists
  samples: Sample[]
  selected: string
  manual: boolean
  setup: boolean
  message: string
  busy: boolean
  recording: boolean
  editor: Editor
  sources: Editor
  review?: { title: string; notice?: string; exact: string; accept: string; cancel: string; decide(value: boolean): void }
}

export type Action = "open" | "signIn" | "paste" | "reopen" | "cancel" | "choose" | "manual" | "tick" |
  "setup" | "saveList" | "select" | "skip" | "draft" | "send" | "learn" | "receipt" | "dictate" | "reload" | "new" | "withdraw"

export function visible(items: Item[], filter: Filter) {
  return items.filter(item => {
    if (filter === "Replied") return item.state === "sent"
    if (filter === "Skipped") return item.state === "skipped"
    if (filter === "New") return item.state === "pending"
    return true
  }).sort((a, b) => b.timestamp - a.timestamp)
}

const labels = {
  pending: "New", checking: "Checking delivery", queued: "Queued", submitted: "Submitted",
  sent: "Replied", skipped: "Skipped", blocked: "Blocked",
}

export function Surface(ui: UiLibrary, t: Palette, blueprint: Blueprint, state: ViewState,
                        auth: { phase: Phase; message: string; workspace: string; waiting: boolean; removalFailed?: boolean
                          camp?: CampAccount | null; canDiscover?: boolean; readOnly?: boolean; limited?: boolean },
                        run: (action: Action, id?: string) => void, change: (page: Page, filter: Filter) => void,
                        settings: typeof settingsView, configure: (key: Setting, field?: string) => void,
                        props?: PanelProps, open?: (url: string) => void, web?: SignInRenderer) {
  const { space, type } = t
  const guide = FieldGuide(ui, t, props, open, web)
  const live = auth.phase === "ready"
  const busy = state.busy || state.recording
  const { note, title } = guide
  const button = (action: Action, text: string, primary = false, disabled = false) => ui.button({
    key: action, text, variant: primary ? t.button.accent : t.button.normal, size: t.button.size,
    disabled: disabled || state.busy || (state.recording && action !== "dictate"), onPress: () => run(action),
  })
  const card = (children: (UiNode | null)[]) => guide.card(undefined, children)
  const row = (...children: (UiNode | null)[]) => ui.row({ gap: space.s, wrap: true, align: "center" }, children)
  const count = state.items.filter(item => item.state === "pending").length

  function sidebar() {
    return ui.col({ role: "button", label: blueprint.name, onPress: () => run("open"), gap: space.xs,
      pad: space.s, radius: t.radius.s, hover: t.highlight, w: "full" }, [
      title(blueprint.name), note(live || state.manual ? `${count} to review` : "Sign in or review locally"),
    ])
  }

  function gate() {
    const action = (key: Action, text: string, primary = false, disabled = false) =>
      guide.authButton(key, text, () => run(key), primary, busy || disabled)
    if (auth.removalFailed) return guide.signInPage({
      key: "removal",
      title: "Saved sign-in still present", lede: auth.message || "Remove the saved credentials before continuing.",
      actions: [action("cancel", "Retry removal", true), action("manual", "Review locally")],
    })
    if (auth.phase === "waiting") return guide.signInPage({
      key: "waiting", step: 2, title: "Finish sign-in in your browser",
      lede: auth.message || "Approve access to your workspace, then return here",
      actions: [
        action("reopen", "Open again", true, !auth.waiting),
        action("paste", "Paste return address", false, !auth.waiting),
        action("cancel", "Cancel"),
      ],
    })
    if (auth.phase === "workspace" && auth.canDiscover) return guide.signInPage({
      key: "workspace", step: 3,
      title: auth.camp ? "Verify your Camp workspace" : "Verify your workspace",
      lede: auth.message || "Checking access to the workspace you approved…",
      workspace: auth.camp?.workspaceId,
      actions: [auth.message ? action("choose", "Try again", true) : null, action("cancel", "Sign out")],
    })
    if (auth.phase === "workspace") return guide.signInPage({
      key: "workspace", step: 3, title: "Choose your workspace",
      lede: auth.message || "Copy the Workspace ID from Settings → General in the workspace you just approved",
      actions: [action("choose", "Enter workspace ID", true), action("cancel", "Sign out")],
    })
    return guide.signInStart(blueprint.name, auth.camp === undefined ? undefined : !!auth.camp,
      auth.message, busy, () => run("signIn"), () => run("manual"))
  }

  function queue() {
    const items = visible(state.items, state.filter)
    return ui.col({ w: "full", gap: space.s }, [
      row(button("tick", "Tick now", true, !live), button("setup", "Set up lists"), button("new", "Local draft")),
      state.setup ? card([title("Lists to watch"), note(blueprint.listHelp || "Use one entry per line."),
        ui.field({ editor: state.sources, label: "Lists", multiline: true, readOnly: busy, w: "full" }),
        row(button("saveList", "Save lists", true), button("setup", "Cancel"))]) : null,
      ui.segmented({ value: state.filter, items: ["New", "Replied", "Skipped", "All"].map(id => ({ id, label: id })),
        onChange: (event: UiEvent) => { if (!busy && event.value) change("queue", event.value as Filter) } }),
      !items.length ? note(live ? "Nothing here yet. Check for new items or set up a list." : "Create a local draft to get started.") : null,
      ...items.map(item => ui.col({ key: item.id, role: "button", label: item.title, w: "full", gap: space.xs,
        pad: space.m, radius: t.radius.m, fill: t.raised, hover: t.highlight, disabled: busy, onPress: () => run("select", item.id) }, [
        title(item.title), note(item.context), note(labels[item.state]),
      ])),
    ])
  }

  function compose() {
    const item = state.items.find(row => row.id === state.selected)
    if (!item) return card([note("Select an item from the queue or start a local draft."), button("new", "Local draft")])
    const frozen = !!item.approval || item.state !== "pending"
    const local = !live || item.fields.local === "true"
    const check = ["checking", "queued", "submitted"].includes(item.state)
    const learned = state.samples.some(sample => sample.key === item.approval?.key)
    return card([
      title(item.title), note(item.context), note(labels[item.state]),
      item.detail ? note(item.detail) : null,
      ui.field({ key: item.id, editor: state.editor, multiline: true, label: "Message", w: "full",
        minH: t.panel.minEditorHeight, readOnly: frozen || busy, placeholder: "Write or dictate a message…",
        keys: ["Mod+Alt+M", "Escape"] }),
      frozen ? null : row(button("dictate", state.recording ? "Stop dictation" : "Dictate"),
        button("draft", item.suggestion ? "Check suggestion" : "Suggest a draft", false, local), button("skip", "Skip")),
      local ? note("Local draft. Nothing will be sent.") : null,
      !frozen && !local && !auth.readOnly ? button("send", "Review before sending", true, !item.body.trim()) : null,
      check ? button("receipt", "Check receipt", false, !live) : null,
      item.withdrawal ? note(item.withdrawal) : item.state === "sent" && item.fields.withdraw === "true" && !local && !auth.readOnly ?
        button("withdraw", "Withdraw invitation") : null,
      item.state === "sent" && item.fields.learn !== "false" && state.lists.settings.learningEnabled && !learned ?
        button("learn", "Use this message for learning") : null,
    ])
  }

  function panel() {
    const review = state.review
    if (review) {
      const decision = (approve: boolean) => ui.button({
        key: approve ? "confirm" : "cancel", text: approve ? review.accept : review.cancel,
        variant: approve ? t.button.accent : t.button.normal, onPress: () => review.decide(approve),
      })
      return ui.col({ key: "review", grow: 1, minH: 0, scrollY: true, w: "full", fill: t.surface, gap: space.m, pad: space.l }, [
        ui.text(review.title, { ...type.heading, color: t.text, wrap: true }),
        review.notice ? card([note(review.notice)]) : null,
        card([ui.text(review.exact, { ...type.body, w: "full", color: t.text, wrap: true, selectable: true })]),
        row(decision(false), decision(true)),
      ])
    }
    const gated = !live && (!state.manual || auth.phase === "waiting" || auth.phase === "workspace")
    return ui.col({ key: "panel", grow: 1, minH: 0, scrollY: !gated, w: "full", fill: t.surface, gap: space.m, pad: gated ? 0 : space.l }, [
      gated ? null : guide.heading(blueprint.name), gated ? null : note(blueprint.role),
      live && auth.readOnly ? note("Read-only access") : live && auth.limited ? note("Limited access") : null,
      state.message ? ui.col({ fill: t.banner.bg, pad: space.s, radius: t.radius.s, gap: space.s }, [
        ui.text(state.message, { ...type.body, color: t.banner.fg, wrap: true }), button("reload", "Reload"),
      ]) : null,
      gated ? gate() : null,
      gated ? null : guide.tabs("page", "Views", [
        { id: "queue", label: "Queue" }, { id: "compose", label: "Compose" }, { id: "settings", label: "Settings" },
      ], state.page, busy, value => change(value as Page, state.filter)),
      gated ? null : state.page === "queue" ? queue() : state.page === "compose" ? compose() :
        settings(ui, t, blueprint, state.lists.settings, state.samples.length, auth.workspace, configure),
    ])
  }
  return { sidebar, panel }
}

import { profile, validateLead } from "../adapter"
import { blueprint } from "../blueprint"
import { conversationKey, conversationName, conversationPreview, filterConversations, inboxCounts, inboxFilters, inboxStage, inboxTime, searchConversations,
  messageLabel, replyMode, type Conversation, type Message } from "../inbox"
import { noPersonalMessage, policySummary, sequenceSummary, type Act, type Action, type Decision, type Filter, type Panel, type Tab } from "./panel"
import { crmStatuses, type Activation, type Card } from "./queue"
import type { Palette } from "./tokens"
import { FieldGuide } from "./fieldGuide"
import type { SignInRenderer } from "./signInWeb"
import { pickAction, type Inspector } from "./debug"
import { listGroups, listKey } from "./outbox"
import { cardCampaign, cardStatus, campaignGroups, matchesLead, meetings, personStatus, type Directory, type Person } from "./dashboard"

const tabs: Tab[] = ["Dashboard", "Leads", "Lists", "Outreach", "Inbox", "Settings"]
const filters: Filter[] = ["New", "Enrolled", "Skipped", "All"]
const leadStatus = { new: "New", enrolled: "Enrolled", skipped: "Skipped", checking: "Checking enrollment", blocked: "Blocked" }
const sequenceStatus = { new: "Needs approval", checking: "Checking activation", applied: "Active", blocked: "Blocked" }
const delivery = { checking: "Checking delivery", queued: "Queued", submitted: "Sending", sent: "Delivered", blocked: "Blocked" }
const date = (value: string) => value ? value.replace("T", " ").replace(/:\d\d(?:\.\d+)?Z$/, " UTC") : "Date unavailable"
let listVersion = 0
const campaignTables = new WeakMap<Directory, {
  cards: Card[]; local: Panel["localCampaigns"]; people: Directory["people"]; campaigns: Directory["campaigns"]
  rows: ReturnType<typeof campaignGroups>
}>()

function dashboardCampaigns({ directory, cards, localCampaigns: local }: Panel) {
  if (!directory) return campaignGroups({ loading: true }, cards, local)
  const { people, campaigns } = directory
  const previous = campaignTables.get(directory)
  if (previous && previous.cards === cards && previous.local === local && previous.people === people &&
      previous.campaigns === campaigns) return previous.rows
  const rows = campaignGroups(directory, cards, local)
  campaignTables.set(directory, { people, campaigns, cards, local, rows })
  return rows
}

export function LinkedInView(ui: UiLibrary, t: Palette, state: Panel, dispatch: Act, props?: Pick<PanelProps, "width" | "height">,
                             open?: (url: string) => void, web?: SignInRenderer, debug?: Inspector): { panel(): UiNode; sidebar(): UiNode } {
  const { space, type } = t
  const pick = debug?.pick
  const liveControl = () => !debug || debug.live()
  const act: Act = (action, id) => {
    if (pick) pickAction(pick, action)
    else if (liveControl()) {
      if (id === undefined) dispatch(action)
      else dispatch(action, id)
    }
  }
  const guide = FieldGuide(ui, t, props, open && (url => { if (liveControl()) open(url) }), web, pick)
  const { heading, title, note, caption, card } = guide
  const hover = (select: () => void) => (event: UiEvent) => { if (event.entered && debug?.hovering?.()) select() }
  const region = (name: string, anchor: string): UiBoxProps => pick ? {
    role: "button", label: name, focusable: true, cursor: "crosshair", hover: t.highlight, onPress: () => pick(name, anchor),
    onHover: hover(() => pick(name, anchor)),
  } : {}
  const nativeButton = (options: UiButtonProps & { onHover?: UiHandler }) => {
    const { onHover, ...button } = options
    const node = ui.button(button)
    return pick ? ui.row({ onHover, cursor: "crosshair" }, [node]) : node
  }
  const width = props?.width ?? t.panel.width
  const split = width >= t.panel.splitAt
  const short = (props?.height ?? 720) < 640
  const body = (text: string) => ui.text(text, { ...type.body, w: "full", color: t.text, wrap: true, selectable: true })
  const row = (...children: (UiNode | null)[]) => ui.row({ gap: space.s, align: "center", wrap: true }, children)
  const notice = (text: string) => ui.col({ role: "status", fill: t.banner.bg, radius: t.radius.s, pad: space.s }, [
    ui.text(text, { ...type.body, color: t.banner.fg, wrap: true, selectable: true }),
  ])
  const tools: Partial<Record<Action, string>> = {
    batch: "smore_append_linkedin_campaign", enroll: "smore_append_linkedin_campaign", sequence: "smore_apply_linkedin_automation",
    mark: "smore_mark_linkedin_conversation", reply: "smore_submit_linkedin_message", dictate: "smore_submit_linkedin_message",
  }
  const locked = (action: Action) => {
    if ((state.cachedInbox || state.cachedThread) && ["mark", "reply", "dictate"].includes(action)) return true
    const required = tools[action]
    if (state.waitingForOllie && (required || ["refresh", "learning", "threshold", "cadence", "microphone"].includes(action))) return true
    if (action === "learning" && !state.settings.learningEnabled && state.sender?.confirmed_linkedin_sends_count === undefined) return true
    return !!state.review || (state.recording ? action !== "dictate" : state.busy || (!!required && !state.tools.has(required)))
  }

  function control(action: Action, id?: string, disabled = false) {
    return {
      disabled: !pick && (disabled || locked(action)),
      onHover: pick ? hover(() => pickAction(pick, action)) : undefined,
      onPress() {
        if (pick) return pickAction(pick, action)
        if (disabled || locked(action)) return
        if (id === undefined) act(action)
        else act(action, id)
      },
    }
  }

  function button(action: Action, text: string, options: { id?: string; primary?: boolean; disabled?: boolean; icon?: IconName } = {}) {
    return nativeButton({
      key: options.id ? `${action}:${options.id}` : action, text, icon: options.icon, size: t.button.size,
      variant: options.primary ? t.button.accent : t.button.normal, ...control(action, options.id, options.disabled),
    })
  }

  function navigation(fresh: number) {
    return guide.navigation("LinkedIn views", tabs.map(id => ({
      id, label: id === "Outreach" ? "Outbox" : id, count: id === "Outreach" ? fresh :
        id === "Inbox" ? inboxCounts(state.conversations)["Needs reply"] : undefined,
    })), state.tab, locked("tab"), id => { if (!locked("tab")) act("tab", id) }, width)
  }

  function sidebar() {
    const live = state.phase === "ready"
    const status = live ? `${state.badge} to review` : "Sign in to S’more"
    return ui.row({
      role: "button", label: `${blueprint.name} · ${status}`, w: "full", align: "center", gap: space.s,
      pad: space.s, radius: t.radius.s, hover: t.highlight, ...control("open"),
    }, [
      ui.col({ grow: 1, minW: 0, gap: space.xs }, [
        title(blueprint.name), caption(live ? "New leads and replies" : status),
      ]),
      live ? ui.badge({ text: String(state.badge), label: status, variant: state.badge ? "accent" : "subtle" }) : null,
    ])
  }

  function gate() {
    if (state.campSharedLogin) return ui.col({ key: "camp-login", w: "full", gap: space.m, pad: space.l }, [
      title("Connect through Camp"),
      note("LinkedIn opens automatically when your S’more workspace is ready."),
      button("signIn", "Open Camp account", { primary: true }),
    ])
    const action = (key: Action, text: string, primary = false, disabled = false) => {
      const props = control(key, undefined, disabled)
      return guide.authButton(key, text, props.onPress, primary, props.disabled)
    }
    if (state.removalFailed) return guide.signInPage({
      key: "removal",
      title: "Saved sign-in still present", lede: state.authMessage || "Remove the saved credentials before continuing.",
      actions: [action("cancel", "Retry removal", true)],
    })
    if (state.phase === "waiting") return guide.signInPage({
      key: "waiting", step: 2, title: "Finish sign-in in your browser",
      lede: state.authMessage || "Approve access to your workspace, then return here",
      actions: [
        action("reopen", "Open again", true, !state.waiting),
        action("paste", "Paste return address", false, !state.waiting),
        action("cancel", "Cancel"),
      ],
    })
    if (state.phase === "workspace" && !state.campWorkspace) return guide.signInPage({
      key: "workspace", step: 3,
      title: state.authMessage ? "Workspace unavailable" : "Checking your workspace…",
      lede: state.authMessage || "Verifying the workspace you approved in S’more",
      actions: [state.authMessage ? action("choose", "Try again", true) : null, action("cancel", "Sign out")],
    })
    if (state.phase === "workspace") return guide.signInPage({
      key: "workspace", step: 3, title: "Choose your workspace",
      lede: state.authMessage || "Confirm that your browser approval matches this Camp workspace",
      workspace: state.campWorkspace ?? undefined,
      actions: [action("choose", "Use Camp workspace", true), action("cancel", "Sign out")],
    })
    const signIn = control("signIn")
    return guide.signInStart(blueprint.name, state.campWorkspace === undefined ? undefined : !!state.campWorkspace,
      state.authMessage, signIn.disabled, signIn.onPress)
  }

  function link(c: Card, action: "profile" | "source") {
    const url = action === "profile" ? c.profile_url : c.source_url
    const label = action === "profile" ? "LinkedIn profile" : "Source"
    return ui.row({
      key: action, role: "link", label: `${label} for ${c.name}: ${url}`, help: url, focusable: true,
      align: "center", gap: space.xs, radius: t.radius.xs, hover: t.highlight, ...control(action, c.row_id),
    }, [
      ui.icon("arrow-up-right", { size: t.size.s, color: t.secondary }),
      ui.text(action === "source" ? "View source" : label, {
        ...type.body, weight: "medium", color: t.secondary, shrink: true, minW: 0, wrap: true, dir: "ltr",
      }),
    ])
  }

  function prospect(c: Card) {
    const work = [c.headline, c.company].filter(Boolean).join(" · ")
    const match = c.signal_type === "icp_match"
    const signal = match ? c.signal_type : c.signal_type.replaceAll("_", " ").replace(/^linkedin /, "LinkedIn ")
    return ui.col({ w: "full", gap: space.s }, [
      row(guide.avatar(c.name), ui.text(c.name, { ...type.name, color: t.text, wrap: true }), ui.badge({ text: leadStatus[c.state],
        variant: c.state === "checking" ? "warning" : c.state === "blocked" ? "danger" : c.state === "enrolled" ? "success" : "subtle" })),
      work ? note(work) : null, row(link(c, "profile"), link(c, "source")),
      ui.col({ gap: space.xs, pad: space.s, fill: t.surface, radius: t.radius.s }, [
        row(ui.badge({ text: signal, help: match ? "Matches your target profile" : c.signal_type, variant: match ? "neutral" : "accent" }),
          caption(`Observed ${date(c.observed_at)}`)),
        body(c.signal_summary),
      ]),
    ])
  }

  function crmPicker(targetId: string, activeStatus: string) {
    if (state.readOnly) return null
    return ui.row({ gap: space.xs, align: "center", wrap: true }, crmStatuses.map(status => {
      const active = activeStatus === status
      return nativeButton({
        key: `crm:${targetId}:${status}`, text: status, size: "small",
        variant: active ? t.button.accent : t.button.normal,
        ...control("crm", JSON.stringify([targetId, status]), active),
      })
    }))
  }

  function qualityChecks(c: Card) {
    const limit = Math.min(300, state.policy?.invitation_note_limit ?? 300)
    const first = c.name.trim().split(/\s+/)[0] ?? ""
    const checks = [
      { label: "First name", ok: !!first && c.invitation_note.toLowerCase().includes(first.toLowerCase()) },
      { label: `${limit} characters`, ok: !!c.invitation_note.trim() && c.invitation_note.length <= limit },
      { label: "Source attached", ok: !!c.signal_summary.trim() && !!c.source_url.trim() },
    ]
    return ui.row({ gap: space.m, align: "center", wrap: true }, checks.map(item =>
      ui.row({ key: item.label, gap: space.xs, align: "center" }, [
        ui.icon(item.ok ? "check" : "x", { size: t.size.s, color: item.ok ? t.secondary : t.banner.fg }),
        caption(item.label),
      ])))
  }

  function lead(c: Card) {
    const id = c.row_id
    const problem = c.state === "new" ? validateLead(c, state.policy?.invitation_note_limit) : undefined
    const activeCampaign = cardCampaign(c)
    return ui.col({ key: `lead:${id}`, w: "full", gap: space.m }, [
      prospect(c),
      ui.row({ gap: space.s, align: "center", wrap: true }, [
        ui.badge({ text: activeCampaign ? `Campaign: ${activeCampaign.name}` : "Account campaign only", variant: activeCampaign ? "accent" : "subtle" }),
        c.list && c.list.name !== activeCampaign?.name ? caption(`List: ${c.list.name}`) : null,
        c.state === "new" && !state.readOnly ? button("localCampaign", "Set campaign", { id }) : null,
      ]),
      c.state === "checking" ? null : crmPicker(id, cardStatus(c)),
      qualityChecks(c),
      ui.col({ w: "full", gap: space.s, fill: t.active, radius: t.radius.m, pad: space.m }, [
        row(title("Invite note"), caption(`${c.invitation_note.length} / ${Math.min(300, state.policy?.invitation_note_limit ?? 300)}`)),
        c.invitation_note ? body(c.invitation_note) : note("No note yet"),
      ]),
      ui.col({ gap: space.xs, w: "full" }, [title("After-accept message"), c.first_message ? body(c.first_message) : note(noPersonalMessage)]),
      c.detail ? note(c.detail.replaceAll("Ask Ollie", `Ask ${blueprint.name}`)) : null, problem ? notice(problem) : null,
      c.state === "checking" ? button("check", "Check status") : null,
      c.state === "new" ? row(button("edit", "Edit", { id, icon: "edit" }), button("skip", "Skip", { id }),
        button("enroll", "Review & enroll", { id, primary: true, disabled: !!problem || !state.sender?.can_send })) : null,
    ])
  }

  function field(key: "note" | "after" | "reply", label: string, limit: number, placeholder: string, frozen = false) {
    const editor = state[key]
    const length = editor.Text().length
    const voice = key === "reply"
    return ui.col({ key, w: "full", gap: space.xs }, [
      row(title(label), caption(`${length} / ${limit === 1000 ? "1,000" : limit}`)),
      pick ? ui.col({ key: `${key}:input`, w: "full", minH: t.panel.minEditorHeight, pad: space.s, ...guide.frame,
        ...region(voice ? "Reply field" : key === "note" ? "Invitation field" : "After-accept field", "function field(") },
        [note(editor.Text() || placeholder)]) : ui.field({
        key: `${key}:input`, editor, label, placeholder, multiline: true, w: "full", minH: t.panel.minEditorHeight,
        readOnly: frozen || state.busy || state.recording, invalid: length > limit,
        keys: voice ? ["Mod+Alt+M", "Escape"] : undefined,
      }),
    ])
  }

  function edit(c: Card) {
    const limit = Math.min(300, state.policy?.invitation_note_limit ?? 300)
    const problem = validateLead({ ...c, invitation_note: state.note.Text(), first_message: state.after.Text() }, limit)
    return card(`edit:${c.row_id}`, [
      prospect(c),
      field("note", "Invite note", limit, "Write a short, factual opener…"),
      field("after", "After-accept message", 1000, "Optional message after they accept…"),
      state.after.Text() ? null : note(noPersonalMessage),
      problem ? notice(problem) : null,
      row(button("back", "Cancel"), button("save", "Save changes", { primary: true, disabled: !!problem })),
    ])
  }

  function activation(a: Activation, checking: boolean) {
    return card(`sequence:${a.sender}:${a.revision}`, [
      row(title("Outreach sequence"), ui.badge({ text: sequenceStatus[a.state], variant: a.state === "new" ? "accent" : "subtle" })),
      caption(`${a.review.sender.display_name} · Revision ${a.revision}`), body(sequenceSummary(a)),
      a.detail ? note(a.detail.replaceAll("Ask Ollie", `Ask ${blueprint.name}`)) : null,
      a.state === "checking" ? button("check", "Check status") : null,
      a.state === "new" ? button("sequence", "Approve sequence", {
        id: String(a.revision), primary: true, disabled: checking || !state.sender?.can_send,
      }) : null,
    ])
  }

  const divider = () => ui.col({ h: 1, w: "full", fill: t.border }, [])
  const query = (state.leadSearch ?? state.search).Text().trim().toLowerCase()
  const contains = (c: Card) => !query || [c.name, c.company, c.headline, c.list?.name, c.pendingCampaign, c.campaign?.name]
    .some(value => value?.toLowerCase().includes(query))

  function listRows<T>(key: string, items: readonly T[], id: (item: T) => string, render: (item: T) => UiNode,
                       estimatedRowHeight = 108, gap: number = space.xs) {
    if (items.length <= 24) return items.map(render)
    return [ui.virtualList({ key, w: "full", scrollY: false, gap, count: items.length, estimatedRowHeight,
      version: ++listVersion, rowKey: index => id(items[index]), renderRow: index => render(items[index]) })]
  }

  function browse(action: "filter" | "listFilter" | "personFilter", labels: readonly string[], counts: Record<string, number>, current: string,
                  rows: (UiNode | null)[], detail: UiNode | null, selected: boolean) {
    const lists = action === "listFilter"
    const people = action === "personFilter"
    const back = lists ? "showList" : people ? "person" : "showLead"
    const inline = width >= 800
    const views = ui.row({ scrollX: true, minW: 0, grow: inline ? 1 : undefined, w: inline ? undefined : "full" }, [
      guide.countedTabs(action, lists ? "Show lead lists" : "Lead status", labels, counts, current, locked(action),
        id => { if (!locked(action)) act(action, id) }, width < 550 || inline && width < 880),
    ])
    const search = guide.search(state.leadSearch ?? state.search, lists ? "Search lists or prospects" : "Search people or companies", !inline)
    const narrowDetail = !split && selected
    return ui.col({ w: "full", grow: 1, minH: 0, gap: space.l }, [
      narrowDetail ? row(button(back, lists ? "Lists" : people ? "Leads" : "Outbox", { icon: "arrow-left" })) :
        inline ? ui.row({ w: "full", gap: space.m, align: "center" }, [views, search]) : ui.col({ w: "full", gap: space.xs }, [search, views]),
      ui.row({ w: "full", grow: 1, minH: 0, gap: space.l }, [
        narrowDetail ? null : ui.col({ key: `${action}:${current}:${state.listId ?? ""}`, w: split ? t.panel.listWidth : "full",
          h: "full", minH: 0, scrollY: true, gap: space.xs, pad: space.s, ...guide.frame }, [
          ...rows, !split && lists && !selected ? detail : null,
        ]),
        split || narrowDetail ? ui.col({ key: state.personId ?? state.selectedLead ?? state.selectedList ?? current, grow: 1, minW: 0,
          h: "full", minH: 0, scrollY: true, pad: space.l, ...guide.frame }, [detail ?? note(people ? "Select a lead to see their activity." : "Select a prospect to review their invitation.")]) : null,
      ]),
    ])
  }

  function summary(action: "showLead" | "showList" | "person", id: string, name: string, subtitle: string, status: string, active: boolean) {
    return ui.row({ key: `${action}:${id}`, role: "button", label: `Open ${name}`, focusable: true, w: "full",
      pad: space.m, gap: space.m, radius: t.radius.m, fill: active ? t.active : t.raised, hover: t.highlight, ...control(action, id) }, [
      action !== "showList" ? guide.avatar(name, true) : ui.icon("folder", { size: 20, color: t.secondary }),
      ui.col({ grow: 1, minW: 0, gap: space.xs }, [
        title(name), subtitle ? ui.text(subtitle, { ...type.body, color: t.secondary, wrap: true, maxLines: 2 }) : null,
        caption(status),
      ]),
    ])
  }

  function periodPicker() {
    const current = state.period ?? 30
    return ui.row({ key: "period-picker", role: "group", label: "Activity period", radius: t.radius.m, fill: t.highlight, pad: 2,
      enter: "none", exit: "none", layout: false },
      [7, 30, 90].map(days => ui.row({
        key: `period:${days}`, label: `Last ${days} days`, role: "tab", selected: current === days, focusable: true,
        px: space.s, h: 30, align: "center", justify: "center", grow: width < 704 ? 1 : undefined, radius: t.radius.s, hover: t.active,
        fill: days === current ? t.raised : undefined, border: t.border, borderWidth: days === current ? 1 : 0,
        ...control("period", String(days), current === days),
      }, [ui.text(`${days} days`, { ...type.body, weight: "medium", color: days === current ? t.text : t.secondary })])))
  }

  function dashboard() {
    const { directory, overview, account, policy } = state
    const current = overview?.current
    const prior = overview?.prior
    const metric = (label: string, amount?: number, before?: number, ratio = false, sub = "") => {
      const change = amount !== undefined && before !== undefined ? amount - before : undefined
      const pct = sub || (ratio && current?.invited && amount !== undefined ? `${Math.round(100 * amount / current.invited)}% of invites` : "")
      return ui.col({ key: label, grow: 1, w: 0, minW: 0, minH: 136, pad: space.l, gap: space.xs, ...guide.frame,
        ...region(label, `metric("${label}"`) }, [
        note(label),
        row(ui.text(amount === undefined ? "—" : String(amount), { ...type.heading, size: 32, color: t.text, tabular: true }),
          pct ? caption(pct) : null),
        caption(!current && !overview?.loaded ? "Loading…" : change === undefined ? amount === undefined ? "Unavailable" : "No comparison" :
          `${change > 0 ? "+" : ""}${change} vs prior period`),
      ])
    }
    const booked = (activity: typeof current) => state.inboxLoaded && !state.cachedInbox ? meetings(state.conversations, activity) : undefined
    const results = [
      metric("Invited", current?.invited, prior?.invited), metric("Accepted", current?.accepted, prior?.accepted, true),
      metric("Replied", current?.replied, prior?.replied, true),
      metric("Meetings booked", booked(current), booked(prior), false, booked(current) !== undefined ? "Marked from the Inbox" : ""),
    ]
    const line = (items: UiNode[]) => ui.row({ w: "full", gap: space.m, align: "stretch" }, items)
    const waitingRows = filterConversations(state.conversations, "Needs reply")
    const waiting = waitingRows.length
    const waitingNames = waitingRows.slice(0, 3).map(conversationName).join(", ")
    const pending = state.cards.filter(c => c.state === "new" && c.crm !== "Unqualified").length
    const { ready, other } = dashboardCampaigns(state)
    const empty = !ready.length && !other.length
    const stat = (label: string, n: number, readyStat = false) => ui.col({ w: 62, align: "end", gap: space.xs }, [
      ui.text(directory?.people || readyStat ? String(n) : "—", { ...type.name, tabular: true, color: t.text }), caption(label),
    ])
    const campaignSection = (key: string, label: string, rows: typeof ready) => ui.col({
      key, w: "full", role: "group", label, gap: space.s, enter: "none", exit: "none", layout: false,
    }, [
      ui.row({ w: "full", gap: space.s, align: "center", justify: "between", wrap: true }, [
        title(label),
        key === "other-campaigns" && ready.length ? null : caption(state.cachedDirectory || state.cachedOverview ?
          "Showing saved activity · Refresh for updates" : "All time"),
      ]),
      ...listRows(`${key}:rows`, rows, c => `campaignLeads:${c.id}`, c => {
        const name = ui.col({ minW: 0, grow: split ? 1 : undefined, w: split ? undefined : "full", gap: space.xs }, [
          title(c.name), caption(directory?.people || c.outbox ? [
            `${c.people} ${c.people === 1 ? "person" : "people"}`,
            c.outbox ? `${c.outbox} ready in Outbox` : "",
          ].filter(Boolean).join(" · ") : directory?.loading ? "Checking people…" : "Totals unavailable"),
        ])
        const numbers = ui.row({ gap: space.m, align: "center" }, [
          c.outbox ? stat("Outbox", c.outbox, true) : null,
          stat("Invited", c.invited), stat("Accepted", c.accepted), stat("Replied", c.replied),
        ])
        return ui.row({ key: `campaignLeads:${c.id}`, w: "full", pad: space.m, gap: space.m, align: "center",
          ...guide.frame, role: "button", focusable: true, label: `View leads in ${c.name}`, hover: t.highlight,
          ...control("campaignLeads", c.id, !directory?.people && !c.outbox) }, [
          split ? ui.col({ w: 36, h: 36, radius: t.radius.m, fill: t.active, align: "center", justify: "center" }, [
            ui.icon("folder", { size: t.size.m, color: t.text }),
          ]) : null,
          split ? name : ui.col({ minW: 0, minH: 96, grow: 1, gap: space.s }, [name, numbers]),
          split ? numbers : null,
          ui.icon("arrow-right", { size: t.size.m, color: t.secondary }),
        ])
      }, split ? 68 : 120, space.s),
    ])
    const bars = current?.daily ?? []
    const stride = bars.length === 90 ? 7 : 1
    const values = Array.from({ length: Math.ceil(bars.length / stride) }, (_, i) =>
      bars.slice(i * stride, (i + 1) * stride).reduce((a, b) => a + b, 0))
    const max = Math.max(1, ...values)
    const funnelRows = current ? [
      { label: "Invited", count: current.invited, pct: 100 },
      { label: "Accepted", count: current.accepted, pct: current.invited ? Math.min(100, Math.round(100 * current.accepted / current.invited)) : 0 },
      { label: "Replied", count: current.replied, pct: current.invited ? Math.min(100, Math.round(100 * current.replied / current.invited)) : 0 },
      { label: "Meetings booked", count: booked(current) ?? 0, pct: current.invited && booked(current) ? Math.min(100, Math.round(100 * (booked(current) ?? 0) / current.invited)) : 0 },
    ] : []
    return ui.col({ key: "dashboard", grow: 1, minH: 0, w: "full", scrollY: true, gap: space.l }, [
      waiting || pending ? ui.row({ key: "dashboard-actions", gap: space.s, align: "center", wrap: !split, w: "full",
        fill: t.active, pad: space.m, radius: t.radius.m }, [
        ui.row({ grow: 1, minW: 120, align: "center", gap: space.m, help: waitingNames || undefined }, [
          title(waiting ? `${waiting} new ${waiting === 1 ? "reply" : "replies"}` :
            `${pending} ${pending === 1 ? "draft" : "drafts"} ready to review`),
          waitingNames && width >= (pending ? 560 : 450) ? ui.col({ grow: 1, w: 0, minW: 0 }, [
            ui.text(waitingNames, { ...type.body, color: t.secondary, wrap: true, maxLines: 1 }),
          ]) : null,
        ]),
        row(pending ? button("tab", waiting ? `Outbox (${pending})` : "Open Outbox", { id: "Outreach" }) : null,
          waiting ? button("needsReply", "Open Inbox", { icon: "arrow-right" }) : null),
      ]) : null,
      width >= 765 ? line(results) : ui.col({ w: "full", gap: space.m }, [line(results.slice(0, 2)), line(results.slice(2))]),
      ui.row({ w: "full", align: "center", gap: space.s, wrap: true }, [
        ui.col({ grow: 1, minW: 112 }, [ui.text("Campaigns", { ...type.name, size: 20, role: "heading", color: t.text })]),
        account ? ui.badge({ text: `Sending ${account.status}`, label: `Sending ${account.status}`, variant: account.status === "paused" ? "warning" : "subtle" }) : null,
        !state.readOnly && state.cards.some(c => c.state === "new") ? button("localCampaign", "New campaign") : null,
      ]),
      ready.length ? campaignSection("ready-campaigns", "Ready in Outbox", ready) : null,
      other.length ? campaignSection("other-campaigns", ready.length ? "Other campaigns" : "All campaigns", other) : null,
      empty ? note(!directory || directory.loading ? "Loading campaign activity…" : !directory.people ?
        "Couldn’t load LinkedIn People. Refresh to check campaign totals." : "No campaigns to show for this sender.") : null,
      !current && overview?.loaded ? note("Couldn’t load activity for this period. Refresh to try again.") : null,
      current ? ui.row({ w: "full", gap: space.m, wrap: !split, align: "stretch" }, [
        ui.col({ grow: 1, minW: split ? 260 : undefined, w: split ? 0 : "full", pad: space.l, gap: space.m, ...guide.frame,
          ...region("Funnel", 'title("Funnel")') }, [
          row(title("Funnel"), caption(`Last ${overview?.period ?? 30} days`)),
          ...funnelRows.map(f => ui.row({ key: f.label, w: "full", align: "center", gap: space.s }, [
            ui.col({ w: 104 }, [caption(f.label)]),
            ui.col({ grow: 1, h: 12, radius: t.radius.xs, fill: t.highlight }, [
              ui.col({ w: `${Math.max(2, f.pct)}%` as "full", h: "full", radius: t.radius.xs, fill: t.secondary }, []),
            ]),
            ui.col({ w: 68, align: "end" }, [caption(`${f.count}${f.label === "Invited" ? "" : ` (${f.pct}%)`}`)]),
          ])),
        ]),
        values.length ? ui.col({ key: "activity", grow: 1, minW: split ? 260 : undefined, w: split ? 0 : "full", pad: space.l, gap: space.m, ...guide.frame,
          ...region("Invitations chart", 'key: "activity"') }, [
          row(title("Invitations sent"), caption(`${stride === 1 ? "Daily" : "Weekly"} · ${overview?.zone}`)),
          ui.row({ h: 68, align: "end", gap: space.xs, w: "full" }, values.map((n, i) => ui.col({
            grow: 1, w: 0, h: n ? Math.max(3, Math.round(66 * n / max)) : 1, radius: 2,
            fill: n ? t.secondary : t.border, help: `${stride === 1 ? "Day" : "Week"} ${i + 1}: ${n} invited`,
          }, []))),
          ui.row({ w: "full", justify: "between" }, [caption(`Last ${overview?.period} days`), caption("Today")]),
        ]) : null,
      ]) : null,
      state.sender ? card("sender-health", [
        ui.row({ w: "full", align: "center", justify: "between", gap: space.s, wrap: true }, [
          row(guide.avatar(state.sender.display_name, true), title(state.sender.display_name),
            ui.badge({ text: account?.status === "paused" ? "Paused" : "Connected", variant: account?.status === "paused" ? "warning" : "success" })),
          policy ? caption(`${policy.weekly_invitation_limit} invites/wk · ${policy.time_zone}`) : null,
        ]),
      ]) : null,
    ])
  }

  function leads() {
    if (state.editing) return ui.col({ w: "full", grow: 1, minH: 0, scrollY: true }, [edit(state.editing)])
    const { directory, campaignFilter } = state
    type Entry = Card | Person
    const current = state.personFilter ?? "All"
    const visible: Entry[] = []
    const counts: Record<string, number> = { All: 0, ...Object.fromEntries(crmStatuses.map(s => [s, 0])), Accepted: 0, Replied: 0 }
    const id = (e: Entry) => "row_id" in e ? `draft:${e.row_id}` : `contact:${e.id}`
    let first: Entry | undefined
    let readyInView = 0
    function include(entry: Entry, crm: string, accepted = false, replied = false) {
      counts.All++
      counts[crm]++
      if (accepted) counts.Accepted++
      if (replied) counts.Replied++
      if (current !== "All" && crm !== current && !(current === "Accepted" && accepted) && !(current === "Replied" && replied)) return
      visible.push(entry)
      if (state.personId && id(entry) === state.personId) first = entry
      if ("row_id" in entry && entry.state === "new" && crm !== "Unqualified") readyInView++
    }
    const profiles = new Set<string>()
    for (const c of state.cards) {
      if (campaignFilter && (cardCampaign(c, state.campaigns)?.id ?? "") !== campaignFilter.id) continue
      profiles.add(profile(c.profile_url))
      if (contains(c)) include(c, cardStatus(c))
    }
    for (const p of directory?.people ?? []) {
      if (campaignFilter && (campaignFilter.id ? p.campaign?.id !== campaignFilter.id : p.campaign || !p.invited)) continue
      if (query && ![p.name, p.company, p.title, p.campaign?.name].some(str => str?.toLowerCase().includes(query))) continue
      if (profiles.size && p.url && profiles.has(profile(p.url, true))) continue
      include(p, personStatus(p, state.contactCrm?.[p.id]), !!p.accepted, !!p.replied)
    }
    const subtitle = (e: Entry) => ["row_id" in e ? e.headline : e.title, e.company].filter(Boolean).join(" · ")
    const status = (e: Entry) => {
      if ("row_id" in e) return `${cardStatus(e)} · ${e.state === "new" ? "Ready in Outbox" : leadStatus[e.state]}`
      const stage = e.replied ? "Replied" : e.accepted ? "Accepted" : e.invited ? "Invited" : e.state.replaceAll("_", " ")
      return `${personStatus(e, state.contactCrm?.[e.id])} · ${stage}`
    }
    if (split) first ??= visible[0]
    const person = first && "id" in first ? first : undefined
    const slug = profile(person?.url, true)
    const thread = slug && state.conversations.filter(c => profile(c.person?.linkedin_url, true) === slug).length === 1
    const detail = first && "row_id" in first ? lead(first) : person ? ui.col({ gap: space.m, w: "full" }, [
      row(guide.avatar(person.name), ui.text(person.name, { ...type.name, color: t.text, wrap: true }),
        ui.badge({ text: personStatus(person, state.contactCrm?.[person.id]), variant: "subtle" })),
      subtitle(person) ? note(subtitle(person)) : null, title(person.campaign?.name ?? "Account campaign only"),
      crmPicker(`contact:${person.id}`, personStatus(person, state.contactCrm?.[person.id])),
      slug ? row(button("personProfile", "LinkedIn profile", { id: person.id, icon: "arrow-up-right" }),
        thread ? button("personThread", "Open conversation", { id: person.id }) : null) : null,
      divider(), title("LinkedIn activity"),
      ...[["Invited", person.invited], ["Accepted", person.accepted], ["First reply", person.replied]].map(([label, stamp]) =>
        ui.row({ w: "full", justify: "between", wrap: true, gap: space.s }, [note(label), title(stamp ? inboxTime(stamp, true) : "—")])),
      caption(`Status: ${person.state.replaceAll("_", " ")}`),
    ]) : null
    return browse("personFilter", Object.keys(counts), counts, current, [
        campaignFilter ? ui.col({ pad: space.s, gap: space.s }, [
          title(campaignFilter.name),
          row(button("campaignLeads", "All leads"), readyInView ? button("queueLeads", `Open in Outbox (${readyInView})`, { id: `campaign:${campaignFilter.id}`, primary: true }) : null),
        ]) : readyInView && !state.readOnly ? ui.col({ pad: space.s, gap: space.xs }, [
          row(button("queueLeads", `Open in Outbox (${readyInView})`, { primary: true }), button("localCampaign", "Set campaign")),
        ]) : null,
        ...listRows("people", visible, e => `person:${id(e)}`, e => summary("person", id(e), e.name, subtitle(e), status(e), first === e)),
        (!directory || directory.loading) && !counts.All ? note("Loading LinkedIn People…") :
          !directory?.people && !counts.All ? note("Couldn’t load LinkedIn People. Refresh to try again.") :
          !visible.length ? ui.col({ pad: space.m, gap: space.s }, [title(counts.All || query ? "No matching leads" : "No leads yet"),
            note(query ? "Try another name or company." : "Ask S’more LinkedIn to find prospects for a new list.")]) : null,
      ], detail, !!first)
  }

  function leadLists() {
    const groups = listGroups(state.cards).filter(group => !query || group.name.toLowerCase().includes(query) || group.rows.some(contains))
    const filter = state.listFilter ?? "All"
    const review = groups.filter(g => g.rows.some(c => c.state === "new"))
    const enrolled = groups.filter(g => g.rows.some(c => c.state === "enrolled"))
    const visible = filter === "Needs review" ? review : filter === "Enrolled" ? enrolled : groups
    const selected = visible.find(g => g.id === state.selectedList) ?? (split ? visible[0] : undefined)
    const { account, defaults, policy } = state
    const delay = (s: number) => s % 86400 === 0 && s ? `${s / 86400} d` : s % 3600 === 0 && s ? `${s / 3600} h` : `${s} s`
    const settings = ui.col({ w: "full", gap: space.s }, [
      account?.status === "paused" ? note("Sending is paused. You can still edit drafts.") : null,
      state.manualRevoke ? note("To revoke the separate campaign permission, remove “S’more LinkedIn campaign creation” in S’more Settings → Connections → MCP and API.") : null,
      ui.collapsible({ key: "defaults", title: "S’more defaults", w: "full", open: !!state.showDefaults, ghost: true,
        arrow: "end", onToggle: () => { if (pick || !locked("defaults")) act("defaults") } }, [
        ui.col({ w: "full", gap: space.s, pad: space.s }, [
          account ? note(`${account.name} · ${account.status}`) : caption("Account status unavailable"),
          policy ? note(`Activity policy: ${policySummary(policy)}`) : caption("Activity policy unavailable"),
          account ? note(`Personal message delay: ${delay(account.follow_up_delay_seconds)}`) : null,
          defaults ? note(defaults.steps.length ? `Sequence: ${defaults.steps.map(s => s.replaceAll("_", " ")).join(", ")}\nAfter acceptance: ${delay(defaults.after_accept_delay_seconds)} · Follow-up: ${delay(defaults.follow_up_delay_seconds)}` : "No automatic sequence") :
            caption("Sequence defaults unavailable"),
          caption("30 days of tracking · Existing sender exceptions apply"),
          row(button("settings", "Edit in S’more Settings", { icon: "arrow-up-right" })),
        ]),
      ]),
    ])
    const lists = [
      ...listRows("lists", visible, group => `showList:${group.id}`, ({ id, name, rows }) => {
        const fresh = rows.filter(c => c.state === "new")
        const first = fresh[0] ?? rows[0]
        const campaign = first.campaign?.name
        return summary("showList", id, first.list?.name ?? name, campaign && campaign !== (first.list?.name ?? name) ? campaign : "",
          `${rows.length} ${rows.length === 1 ? "person" : "people"} · ${fresh.length} to review`, selected?.id === id)
      }),
      !visible.length ? ui.col({ pad: space.m, gap: space.xs }, [
        title(state.cards.length ? "No matching lists" : "No lead lists yet"),
        note(state.cards.length ? "Try another name or look under All." : `Ask ${blueprint.name} to find active prospects who match your best campaigns.`),
      ]) : null,
      state.dataDirectory ? ui.col({ pad: space.s }, [button("import", "Import drafts")]) : null,
    ]
    function details({ id, rows, name }: ReturnType<typeof listGroups>[number]) {
        const pending = rows.filter(c => c.state === "new")
        const campaign = pending[0]?.campaign
        const requested = pending[0]?.pendingCampaign
        const disabled = !!state.readOnly || !pending.length
        const ready = pending.filter(c => !validateLead(c, policy?.invitation_note_limit)).length
        return ui.col({ key: id, gap: space.m, w: "full" }, [
          ui.row({ w: "full", gap: space.s, align: "center", wrap: true }, [
            ui.text(pending[0]?.list?.name ?? name, { ...type.name, grow: 1, minW: 120, color: t.text, wrap: true }),
            disabled ? null : button("renameList", "Rename", { id, icon: "edit" }),
          ]),
          caption([ready && `${ready} ${ready === 1 ? "draft" : "drafts"} to review`,
            pending.length > ready && `${pending.length - ready} need writing`,
            rows.some(c => c.state === "enrolled") && `${rows.filter(c => c.state === "enrolled").length} enrolled`].filter(Boolean).join(" · ") || "No new invitations"),
          divider(),
          ...rows.slice(0, 4).map(c => ui.row({ key: `showLead:${c.row_id}`, w: "full", align: "center", gap: space.m,
            role: "button", focusable: true, label: `Open ${c.name} in Outbox`, pad: space.s, radius: t.radius.m,
            hover: t.highlight, ...control("showLead", c.row_id) }, [
            guide.avatar(c.name), ui.col({ grow: 1, minW: 0, gap: space.xs }, [
              row(title(c.name), caption(c.company || c.headline)),
              ui.text(c.invitation_note || "Write an invitation", { ...type.body, color: t.secondary, wrap: true, maxLines: 2 }),
            ]), c.state !== "new" ? caption(leadStatus[c.state]) : null, ui.icon("arrow-right", { size: t.size.m, color: t.secondary }),
          ])),
          rows.length > 4 ? caption(`+ ${rows.length - 4} more`) : null,
          divider(), pending.length ? title("Campaign") : null,
          pending.length && state.campaigns ? ui.col({ ...guide.frame, radius: t.radius.m, px: space.xs, minH: 36, justify: "center", w: "full" }, [
            pick ? nativeButton({ key: `campaign:${id}`, text: requested ?? campaign?.name ?? "Account campaign only",
              variant: "ghost", ...control("campaign") }) : ui.select({
            key: `campaign:${id}`, w: "full", label: `Campaign for ${name}`,
            value: requested ? `local:${requested}` : campaign?.id ?? "default",
            placeholder: "Choose a campaign",
            options: [
              { value: "default", label: "Account campaign only" },
              ...(requested && !state.campaigns.some(c => c.name === requested) ? [{ value: `local:${requested}`, label: `${requested} (local)` }] : []),
              ...(state.localCampaigns ?? []).filter(c => c.name !== requested && !state.campaigns?.some(u => u.name === c.name))
                .map(c => ({ value: c.id, label: `${c.name} (local)` })),
              ...state.campaigns.map(c => ({ value: c.id, label: c.name })),
            ],
            disabled: disabled || locked("campaign"),
            onChange: e => { if (e.value && !disabled && !locked("campaign")) act("campaign", JSON.stringify([id, e.value])) },
          })]) : pending.length ? caption(requested ?? campaign?.name ?? "Account campaign only") : null,
          requested ? caption(`Active local campaign: “${requested}”`) : null,
          campaign && state.campaigns && !state.campaigns.some(c => c.id === campaign.id && c.name === campaign.name) ?
            notice("The campaign changed. Choose it again before enrolling.") : null,
          row(button("list", "Open in Outbox", { id, primary: true }),
            disabled ? null : button("localCampaign", "Set campaign", { id }),
            disabled ? null : state.campWorkspace !== undefined ? caption("Create new campaigns in S’more, then refresh Lists") : button("campaignName", "Create campaign", { id }),
            disabled || !requested ? null : nativeButton({ key: `accountOnly:${id}`, text: "Use account only", size: t.button.size,
              ...control("campaign", JSON.stringify([id, "default"])) })),
          divider(),
        ])
    }
    return browse("listFilter", ["All", "Needs review", "Enrolled"],
      { All: groups.length, "Needs review": review.length, Enrolled: enrolled.length }, filter, lists,
      ui.col({ w: "full", gap: space.m }, [selected ? details(selected) : null, settings]), !!selected)
  }

  function outreach() {
    if (state.editing) return ui.col({ w: "full", grow: 1, minH: 0, scrollY: true }, [edit(state.editing)])
    const scoped = state.campaignFilter || (state.personFilter && state.personFilter !== "All")
    const cards = state.cards.filter(c => (!state.listId || listKey(c) === state.listId) && (!scoped || matchesLead(c, state)))
    const matches = cards.filter(contains)
    const visible = matches.filter(c => state.filter === "All" || leadStatus[c.state] === state.filter)
    const selected = visible.find(c => c.row_id === state.selectedLead) ?? (split ? visible[0] : undefined)
    const pending = cards.filter(c => c.state === "new")
    const fresh = pending.length
    const batch = !query && fresh > 0 && listGroups(pending).length === 1 &&
      pending.every(c => c.campaign?.id === pending[0].campaign?.id && c.pendingCampaign === pending[0].pendingCampaign) &&
      (state.filter === "New" || state.filter === "All")
    const checking = cards.some(c => c.state === "checking") && selected?.state !== "checking"
    const sequences = state.listId || scoped ? [] : state.activations.filter(a => a.state === "new" || a.state === "checking" || state.filter === "All")
    const activating = sequences.some(a => a.state === "checking")
    const counts = Object.fromEntries(filters.map(id => [id, id === "All" ? matches.length : matches.filter(c => leadStatus[c.state] === id).length]))
    return browse("filter", filters, counts, state.filter, [
      scoped ? row(title([state.campaignFilter?.name, state.personFilter !== "All" ? state.personFilter : ""].filter(Boolean).join(" · ")),
        button("list", "Show all drafts")) : null,
      state.listId ? row(title(cards[0]?.list?.name ?? "Unfiled leads"), button("list", "Show all lists"),
        !state.readOnly && fresh ? button("localCampaign", "Set campaign", { id: state.listId }) : null) : null,
      batch ? row(button("batch", `Review & enroll all new (${fresh})`, { primary: true, disabled: !state.sender?.can_send })) : null,
      checking ? row(note(state.filter === "All" ? "Checking enrollment" : "Checking enrollment. See All for details."), button("check", "Check status")) : null,
      ...sequences.map(a => activation(a, activating)),
      ...listRows("drafts", visible, c => `showLead:${c.row_id}`, c => summary("showLead", c.row_id, c.name, [c.headline, c.company].filter(Boolean).join(" · "),
        c.state === "new" ? validateLead(c, state.policy?.invitation_note_limit) ?
          "Needs writing" : "Ready for review" : leadStatus[c.state], selected?.row_id === c.row_id)),
      !visible.length ? ui.col({ key: "empty", pad: space.m, gap: space.xs }, [
        title(query ? "No matching prospects" : state.filter === "All" ? "No leads yet" : `No ${state.filter.toLowerCase()} leads`),
        state.filter === "New" || state.filter === "All" ? note(`Ask ${blueprint.name} to find active prospects who fit your audience.`) :
          note("Choose All to see leads in other stages."),
      ]) : null,
      ui.col({ w: "full", pad: space.m }, [caption("Write your first 100 invitations and 100 after-accept messages yourself. After that, you can request batch drafts.")]),
    ], selected ? lead(selected) : null, !!selected)
  }

  function conversation(c: Conversation) {
    const id = conversationKey(c)
    const name = conversationName(c)
    const status = state.inboxFilter === "All" ? inboxStage(c) : undefined
    const active = state.selected && conversationKey(state.selected) === id
    return ui.row({
      key: id, role: "button", label: `Open conversation with ${name}`, w: "full", pad: space.m, gap: space.m,
      fill: active ? t.active : t.raised, hover: t.highlight, radius: t.radius.m, focusable: true, ...control("thread", id),
    }, [
      guide.avatar(name, true),
      ui.col({ grow: 1, minW: 0, gap: space.xs }, [
        ui.row({ w: "full", gap: space.s, align: "center" }, [
          ui.text(name, { ...type.row, color: t.text, grow: 1, minW: 0, wrap: true, help: name }),
          c.latest_at ? caption(inboxTime(c.latest_at)) : null,
        ]),
        ui.text(conversationPreview(c).replace(/^Reply: /, "").trim().replace(/\s+/g, " "), { ...type.body, color: t.secondary, maxLines: 2, wrap: true }),
        status ? ui.badge({ text: status, variant: status === "Meeting booked" ? "success" : status === "Needs reply" ? "warning" : "subtle" }) : null,
      ]),
    ])
  }

  function inbox() {
    if (!split && state.selected) return thread(state.selected)
    const query = state.search.Text().trim()
    const matches = searchConversations(state.conversations, query)
    const rows = filterConversations(matches, state.inboxFilter)
    const empty = { "Needs reply": "No one is waiting for a reply", "Waiting on them": "No replies pending",
      "Meeting booked": "No meetings booked", All: "No conversations yet" }
    const inline = width >= 800
    const views = ui.row({ scrollX: true, minW: 0, grow: inline ? 1 : undefined, w: inline ? undefined : "full" }, [
      guide.countedTabs("inboxFilter", "Show conversations", inboxFilters, inboxCounts(matches), state.inboxFilter,
        locked("inboxFilter"), id => { if (!locked("inboxFilter")) act("inboxFilter", id) }, width < 550 || inline && width < 880),
    ])
    const search = guide.search(state.search, "Search people or companies", !inline)
    const list = ui.col({
      key: `list:${state.sender?.connection_id}:${state.inboxFilter}`, w: split ? t.panel.listWidth : "full",
      h: "full", minH: 0, scrollY: true, gap: space.xs, pad: space.s, ...guide.frame,
    }, [
      ...listRows("conversations", rows, conversationKey, conversation, 96),
      !rows.length ? ui.col({ key: "empty", pad: space.m, gap: space.xs }, [
        title(state.busy ? "Loading conversations…" : query ? "No matching conversations" : empty[state.inboxFilter]),
        !state.busy ? note(query ? "Try a name or company, or look under All." : "Refresh to check for new messages.") : null,
      ]) : null,
    ])
    return ui.col({ w: "full", grow: 1, minH: 0, gap: space.l }, [
      inline ? ui.row({ w: "full", align: "center", gap: space.m }, [views, search]) :
        ui.col({ w: "full", gap: space.xs }, [search, views]),
      ui.row({ w: "full", grow: 1, minH: 0, gap: space.l }, [
        list, split && state.selected ? thread(state.selected) : null,
        split && !state.selected ? ui.col({ grow: 1, minW: 0, align: "center", justify: "center", h: "full", ...guide.frame },
          [note(rows.length ? "Select a conversation" : "No conversation selected")]) : null,
      ]),
    ])
  }

  function message(m: Message, name: string) {
    const label = messageLabel(m)
    const theirs = label === "Reply"
    return ui.col({ key: m.urn, w: "full", pl: label === "You" ? 40 : 0, pr: theirs ? 40 : 0,
      ...region("Message bubble", "function message(") }, [
      ui.col({ w: "full", gap: space.xs, px: space.l, py: space.m, radius: t.radius.m,
        fill: theirs ? t.active : t.sheet, border: theirs ? undefined : t.border, borderWidth: theirs ? 0 : 1 }, [
        row(caption(theirs ? name : label), caption(inboxTime(m.sent_at, true))),
        m.body ? ui.text(m.body, { ...type.message, w: "full", color: t.text, wrap: true, selectable: !pick }) : null,
        m.has_attachment ? caption("Attachment") : null,
      ]),
    ])
  }

  function composer() {
    const { pending, thread, recording } = state
    if (state.waitingForOllie) return null
    if (pending) return card("pending", [
      title(delivery[pending.receipt.state]),
      pending.sender_urn || pending.args.connection_id === state.sender?.connection_id ? body(pending.args.body) :
        note("A previous connection has a pending reply in this conversation."),
      note(pending.receipt.detail || "Waiting for delivery confirmation. Check the status before sending again."),
      button("check", "Check delivery", { icon: "refresh" }),
    ])
    if (state.earlierReply) return note("An earlier reply may have been sent. Check delivery in S’more before continuing.")
    if (!thread) return note("Refresh to read the latest message before replying.")
    if (thread.deliveryUncertain) return note("An earlier message has uncertain delivery. Refresh the thread before sending again.")
    const mode = replyMode(thread)
    const frozen = !mode || !state.sender?.can_send || !state.tools.has("smore_submit_linkedin_message")
    const text = state.reply.Text()
    return ui.col({ key: "compose", w: "full", pad: space.l, gap: space.s, radius: t.radius.l, fill: t.active }, [
      state.blocked && state.blocked !== state.message ? notice(state.blocked) : null,
      field("reply", mode === "follow-up" ? "Follow-up" : "Reply", 1000, "Write or dictate a message…", frozen),
      !mode ? note("Refresh to check for a message you can answer.") : null,
      row(button("dictate", recording ? "Stop dictation" : "Dictate", {
        icon: recording ? "stop" : "mic", disabled: !recording && frozen,
      }), ui.keybind({ keys: "mod+alt+m" }),
      button("reply", mode === "follow-up" ? "Review follow-up" : "Review reply", {
        primary: true, disabled: frozen || !text.trim() || text.length > 1000,
      })),
    ])
  }

  function threadHeader(c: Conversation) {
    const name = conversationName(c)
    return ui.row({ gap: space.s, align: "center", w: "full" }, [
      !split ? button("back", "Inbox", { icon: "arrow-left" }) : null,
      guide.avatar(name),
      ui.col({ grow: 1, minW: 0 }, [
        ui.text(name, { ...type.name, w: "full", color: t.text, truncate: true, noWrap: true, help: name }),
        c.person?.title || c.person?.company ? ui.text([c.person.title, c.person.company].filter(Boolean).join(", "),
          { ...type.body, color: t.secondary, wrap: true, maxLines: 2 }) : null,
      ]),
      !split ? refreshButton() : null,
      !split ? debug?.toggle : null,
    ])
  }

  function thread(c: Conversation) {
    const invite = state.thread?.invitation_context ?? c.invitation_context
    const messages = state.thread?.messages ?? []
    const checked = state.thread?.checked_at
    const name = conversationName(c)
    const stacked = short || !!state.message || !!state.pending || !!state.blocked
    const history = ui.col({ key: "history", w: "full", grow: stacked ? undefined : 1, minH: 0,
      scrollY: !stacked, stickBottom: !stacked, gap: space.m }, [
      invite ? card("invitation", [
        row(title("Invitation"), caption(date(invite.sent_at))), invite.note ? body(invite.note) : note("Invitation without a note"),
      ]) : null,
      ...listRows("messages", messages, m => m.urn, m => message(m, name), 100, space.m),
      !messages.length ? note("No messages yet.") : null,
      ...(c.pending ?? []).map((p, index) => {
        const status = p.state === "failed" ? "Delivery failed" : p.state === "sent" ? "Sent" :
          p.state === "send_unknown" ? "Checking delivery" : "Pending"
        return card(`outbound:${p.run_id || index}`, [
          row(title(p.kind === "after_accept" ? "After-accept message" : "Reply"), ui.badge({ text: status })),
          caption(`Queued ${date(p.queued_at)}`), body(p.body),
        ])
      }),
      checked ? caption(`Last checked ${date(checked)}${state.thread?.inbox_complete ? "" : " · Some messages may be missing"}`) : null,
    ])
    const content = [
      ui.col({ ...guide.frame, grow: stacked ? undefined : 1, minH: 0, w: "full", pad: space.l, gap: space.m }, [
        stacked ? null : threadHeader(c), stacked ? null : ui.col({ h: 1, w: "full", fill: t.border }, []), history,
        row(button("mark", "Mark done", { id: "done", icon: "check", disabled: !c.urn || c.conversation_state === "done" }),
          button("mark", "Needs reply", { id: "waiting_on_us", disabled: !c.urn || c.conversation_state === "waiting_on_us" })),
      ]),
      composer(),
    ]
    return ui.col({ key: `thread:${conversationKey(c)}`, grow: 1, minW: 0, minH: 0, w: split ? undefined : "full",
      h: split ? "full" : undefined, gap: stacked ? space.s : space.l }, stacked ? [
      threadHeader(c),
      ui.col({ key: "thread-scroll", w: "full", grow: 1, minH: 0, gap: space.l, scrollY: true, stickBottom: true }, content),
    ] : content)
  }

  function refreshButton() {
    const action = state.tab === "Lists" ? "refreshLists" : state.tab === "Outreach" ? "tick" :
      state.tab === "Dashboard" || state.tab === "Leads" ? "overview" : "refresh"
    return nativeButton({ key: action, label: "Refresh", help: `Refresh ${state.tab === "Outreach" ? "Outbox" : state.tab}`,
      icon: "refresh", variant: "ghost", ...control(action) })
  }

  function senderSelect(full: boolean) {
    if (pick) return nativeButton({ key: "sender", text: state.sender?.display_name ?? "Choose a sender", variant: "ghost",
      size: "small", ...control("sender") })
    return ui.select({
      key: "sender", label: "LinkedIn sender", w: full ? "full" : Math.min(200, Math.floor(width * 0.4)),
      value: state.sender?.connection_id, placeholder: "Choose a sender",
      options: state.senders.map(s => ({ value: s.connection_id, label: s.display_name + (s.can_send ? "" : " · View only") })),
      disabled: locked("sender"),
      onChange: event => { if (!locked("sender") && event.value) act("sender", event.value) },
    })
  }

  function senderPicker() {
    if (!state.senders.length) return card("connect", [
      title(state.busy ? "Checking LinkedIn connections…" : "No LinkedIn sender connected"),
      note("Connect an account in S’more, then reload to choose it here."),
      row(state.canConnect ? button("connect", "Connect LinkedIn in S’more", { primary: true, icon: "arrow-up-right" }) :
        button("settings", "Open S’more Settings", { icon: "arrow-up-right" }), button("reload", "Reload")),
    ])
    if (!state.sender && state.tab !== "Settings" && state.senders.length <= 4) return card("sender", [
      title("Choose a LinkedIn sender"),
      ...state.senders.map(s => button("sender", s.display_name + (s.can_send ? "" : " · View only"), { id: s.connection_id })),
    ])
    return card("sender", [
      title("LinkedIn sender"),
      senderSelect(true),
      state.sender ? caption(state.sender.member_urn) : note("Choose an account to see its outreach and inbox."),
    ])
  }

  function toggle(action: "learning" | "cadence", label: string, checked: boolean) {
    return ui.row({ w: "full", align: "center", justify: "between", gap: space.s }, [
      title(label), pick ? nativeButton({ key: action, text: checked ? "On" : "Off", size: "small", ...control(action) }) :
        ui.switch({ key: action, label, checked, disabled: locked(action),
        onChange: () => { if (!locked(action)) act(action) } }),
    ])
  }

  function settings() {
    const { settings: prefs, sender, policy } = state
    const hourly = prefs.tickCadence === 60
    return ui.col({ w: "full", gap: space.m }, [
      senderPicker(),
      sender ? card("policy", [
        title("LinkedIn activity policy"), policy ? body(policySummary(policy)) : note("Policy unavailable. Check this account in S’more."),
        button("settings", "Edit in S’more Settings", { icon: "arrow-up-right" }),
      ]) : null,
      card("learning", [
        toggle("learning", "Learn from confirmed sends", prefs.learningEnabled),
        sender?.confirmed_linkedin_sends_count !== undefined ?
          note(`${sender.confirmed_linkedin_sends_count} / ${prefs.learningThreshold} confirmed sends`) :
          note(sender ? "Learning is unavailable for this sender. Your preference is saved." : "Choose a sender to check learning availability."),
        caption("Only approved invitations and messages with confirmed delivery count toward learning."),
        button("threshold", `Learning threshold: ${prefs.learningThreshold}`),
      ]),
      card("preferences", [
        toggle("cadence", `Auto-tick: ${hourly ? "Hourly" : "Off"}`, hourly),
        note("Check outreach and inbox activity every hour while this session is open."),
        row(button("microphone", "Choose microphone", { icon: "mic" }), caption(prefs.microphone ? "Custom input" : "System default")),
        state.dataDirectory ? title("Draft folder") : null,
        state.dataDirectory ? body(state.dataDirectory) : null,
      ]),
      card("workspace", [
        title("S’more workspace"), body(state.campWorkspace || "Approved workspace"),
        state.readOnly ? note("This session is read-only. To send replies or approve outreach, sign out and sign in again.") :
          state.limited ? note("Some actions may require more permissions. Sign out and sign in again to request full access.") : null,
        row(button("workspace", "Switch workspace"), state.campSharedLogin ? null : button("signOut", "Sign out")),
      ]),
    ])
  }

  function confirmation(review: Decision) {
    const decide = (confirmed: boolean) => nativeButton({
      key: confirmed ? "confirm" : "cancel", text: confirmed ? review.accept : "Cancel", autofocus: !confirmed && !pick,
      onHover: pick ? hover(() => pick(confirmed ? "Confirm approval" : "Cancel approval", "function confirmation(")) : undefined,
      variant: confirmed ? t.button.accent : t.button.normal, onPress() {
        if (pick) pick(confirmed ? "Confirm approval" : "Cancel approval", "function confirmation(")
        else if (liveControl()) review.decide(confirmed)
      },
    })
    return ui.col({ key: "review", role: "region", label: review.title, grow: 1, minH: 0, w: "full",
      fill: t.surface, pad: space.l, gap: space.m }, [
      heading(review.title),
      ui.col({ w: "full", grow: 1, minH: 0, scrollY: true, gap: space.m }, [
        review.notice ? notice(review.notice) : null, card("exact", [body(review.exact)]),
      ]),
      row(decide(false), decide(true), debug?.toggle ?? null),
    ])
  }

  function content() {
    if (state.review) return confirmation(state.review)
    const access = state.authorizingCampaign
    if (access) return guide.signInPage({
      key: "campaign-access", step: 2, title: "Create campaign", lede: access.name,
      detail: note(access.waiting ? "Approve access in your browser for this workspace. Your usual LinkedIn sign-in stays connected." : "Verifying campaign access…"),
      actions: [
        access.waiting ? guide.authButton("reopen", "Open again", access.reopen, true) : null,
        access.waiting ? guide.authButton("paste", "Paste return address", access.paste) : null,
        guide.authButton("cancel", "Cancel", access.cancel),
      ],
    })
    const live = state.phase === "ready"
    const fresh = live ? state.cards.filter(c => c.state === "new").length : 0
    const home = live && state.tab === "Inbox" && !!state.sender
    const paired = live && !!state.sender && state.tab !== "Settings"
    const label = state.tab === "Outreach" ? "Outbox" : state.tab
    const subtitle = home ? "Replies to your invites" : state.tab === "Lists" ? "Prospects by campaign" :
      state.tab === "Dashboard" ? "Invites, accepted connections and replies" :
      state.tab === "Leads" ? "Prospects and LinkedIn activity" : "Invitations to review"
    const detail = home && state.selected && !split
    const page = !live ? gate() : state.tab === "Settings" ? settings() : !state.sender ? senderPicker() :
      state.tab === "Dashboard" ? dashboard() : state.tab === "Leads" ? leads() :
      state.tab === "Outreach" ? outreach() : state.tab === "Lists" ? leadLists() : inbox()
    const key = !live ? state.phase : state.editing?.row_id ?? `${state.tab}:${state.sender?.connection_id}:${state.filter}`
    return ui.col({ key: "panel", grow: 1, minH: 0, w: "full", fill: t.surface, gap: space.m, pad: live ? space.l : 0 }, [
      live ? navigation(fresh) : null,
      !live ? null : paired ? detail ? null : ui.row({ key: `heading:${state.tab}`, enter: "none", exit: "none", layout: false,
        w: "full", gap: space.s, align: "center", wrap: true }, [
        ui.col({ grow: 1, minW: 112, gap: space.xs }, [
          heading(label), !short && (state.tab !== "Dashboard" || width >= 800) ? note(subtitle) : null,
        ]),
        ui.row({ gap: space.xs, align: "center" }, [
          ui.col({ ...guide.frame, radius: t.radius.m, px: space.xs, minH: 36, justify: "center" }, [senderSelect(false)]),
          state.tab === "Dashboard" && width >= 704 ? periodPicker() : null,
          refreshButton(), debug?.toggle,
        ]),
      ]) : row(heading(state.tab === "Outreach" ? "Outbox" : state.tab), state.busy ? caption("Working…") : null, debug?.toggle ?? null),
      paired && state.tab === "Dashboard" && width < 704 ? periodPicker() : null,
      paired && state.tab === "Leads" && state.cachedDirectory ?
        caption("Showing saved activity · Refresh for updates") : null,
      home && (state.cachedInbox || state.cachedThread) ? caption(state.busy ? "Showing saved messages · Checking for updates" :
        "Saved messages · Refresh before replying") : home && state.partialInbox ? caption("Older conversations from cache · Refresh to check all") : null,
      live && state.sender && (!paired || state.limited || !state.sender.can_send) ?
        row(caption(`Sender: ${state.sender.display_name}${state.sender.can_send ? "" : " · View only"}`),
          state.limited ? ui.badge({ text: state.readOnly ? "Read-only session" : "Limited access", variant: "warning" }) : null) : null,
      live && state.waitingForOllie ? notice("Reconnect your Camp teammate to check saved approvals and resume sending.") : null,
      state.message ? ui.col({ gap: space.xs }, [notice(state.message), button("reload", "Reload")]) : null,
      paired ? ui.col({ key: `page:${state.tab}`, enter: "none", exit: "none", layout: false, grow: 1, minH: 0, w: "full" }, [page]) :
        !live ? page : ui.col({ key, scrollY: true, grow: 1, minH: 0, w: "full" }, [page]),
    ])
  }
  function panel() {
    const account = state.phase !== "ready" || state.authorizingCampaign
    if (!debug) return content()
    return ui.col({ w: "full", grow: 1, minH: 0, fill: t.surface }, [
      debug.bar, debug.overlay(content),
      account && debug.toggle ? ui.row({ pin: { right: space.l, top: space.m }, raise: true }, [debug.toggle]) : null,
    ])
  }
  return { panel, sidebar }
}

import { validateLead } from "../adapter"
import { blueprint } from "../blueprint"
import { shortWorkspaceId, workspaceTitle } from "./grant"
import { conversationKey, conversationName, conversationPreview, filterConversations, inboxCounts, inboxFilters,
  messageLabel, replyMode, type Conversation, type Message } from "../inbox"
import { noPersonalMessage, policySummary, sequenceSummary, type Act, type Action, type Decision, type Filter, type Panel, type Tab } from "./panel"
import type { Activation, Card } from "./queue"
import type { Palette } from "./tokens"

const tabs: Tab[] = ["Outreach", "Inbox", "Settings"]
const filters: Filter[] = ["New", "Enrolled", "Skipped", "All"]
const leadStatus = { new: "New", enrolled: "Enrolled", skipped: "Skipped", checking: "Checking enrollment", blocked: "Blocked" }
const sequenceStatus = { new: "Needs approval", checking: "Checking activation", applied: "Active", blocked: "Blocked" }
const delivery = { checking: "Checking delivery", queued: "Queued", submitted: "Sending", sent: "Delivered", blocked: "Blocked" }
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
function date(value: string) {
  if (!value) return "Date unavailable"
  const parsed = Date.parse(value)
  if (Number.isFinite(parsed)) {
    const d = new Date(parsed)
    const hh = String(d.getHours()).padStart(2, "0")
    const mm = String(d.getMinutes()).padStart(2, "0")
    const year = d.getFullYear() === new Date().getFullYear() ? "" : `, ${d.getFullYear()}`
    return `${months[d.getMonth()]} ${d.getDate()}${year} · ${hh}:${mm}`
  }
  const match = /^(\d{4})-(\d\d)-(\d\d)[ T](\d\d:\d\d)/.exec(value)
  return match ? `${months[Number(match[2]) - 1]} ${Number(match[3])}, ${match[1]} · ${match[4]}` : value
}
const breakableUrl = (url: string) => url.replace(/\S{24}(?=\S)/g, "$&\u200b")

export function LinkedInView(ui: UiLibrary, t: Palette, state: Panel, act: Act): { panel(): UiNode; sidebar(): UiNode } {
  const { space, type } = t
  const heading = (text: string) => ui.text(text, { ...type.heading, role: "heading", color: t.text, wrap: true })
  const title = (text: string) => ui.text(text, { ...type.row, color: t.text, wrap: true })
  const body = (text: string) => ui.text(text, { ...type.body, w: "full", color: t.text, wrap: true, selectable: true })
  const note = (text: string) => ui.text(text, { ...type.body, color: t.secondary, wrap: true })
  const caption = (text: string) => ui.text(text, { ...type.caption, color: t.secondary, wrap: true, tabular: true })
  const row = (...children: (UiNode | null)[]) => ui.row({ gap: space.s, align: "center", wrap: true }, children)
  const card = (key: string, children: (UiNode | null)[]) => ui.col({
    key, w: "full", pad: space.m, gap: space.s, radius: t.radius.m, fill: t.raised, border: t.border,
  }, children)
  const notice = (text: string, action?: UiNode) => ui.col({ role: "status", w: "full", fill: t.banner.bg, radius: t.radius.s, pad: space.s, gap: space.xs }, [
    ui.text(text, { ...type.body, color: t.banner.fg, wrap: true, selectable: true }),
    action ?? null,
  ])
  const tools: Partial<Record<Action, string>> = {
    batch: "smore_append_linkedin_campaign", enroll: "smore_append_linkedin_campaign", sequence: "smore_apply_linkedin_automation",
    mark: "smore_mark_linkedin_conversation", reply: "smore_submit_linkedin_message", dictate: "smore_submit_linkedin_message",
  }
  const locked = (action: Action) => {
    const required = tools[action]
    if (state.waitingForOllie && (required || ["refresh", "learning", "threshold", "cadence", "microphone"].includes(action))) return true
    if (action === "learning" && !state.settings.learningEnabled && state.sender?.confirmed_linkedin_sends_count === undefined) return true
    return !!state.review || (state.recording ? action !== "dictate" : state.busy || (!!required && !state.tools.has(required)))
  }

  function control(action: Action, id?: string, disabled = false) {
    return {
      disabled: disabled || locked(action),
      onPress() {
        if (disabled || locked(action)) return
        if (id === undefined) act(action)
        else act(action, id)
      },
    }
  }

  function button(action: Action, text: string, options: { id?: string; primary?: boolean; disabled?: boolean; icon?: IconName } = {}) {
    return ui.button({
      key: options.id ? `${action}:${options.id}` : action, text, icon: options.icon, size: t.button.size,
      variant: options.primary ? t.button.accent : t.button.normal, ...control(action, options.id, options.disabled),
    })
  }

  function choices(action: "tab" | "filter" | "inboxFilter", label: string, items: readonly string[], value: string,
                   counts: Record<string, number> = {}) {
    return ui.tabs({
      key: action, label, value, w: action === "inboxFilter" ? undefined : "full", variant: action === "tab" ? "underline" : "pill",
      size: action === "tab" ? "normal" : "small",
      items: items.map(id => ({ id, label: id, disabled: locked(action), badge: counts[id] ? String(counts[id]) : undefined })),
      onChange: event => { if (!locked(action) && event.value && items.includes(event.value)) act(action, event.value) },
    })
  }

  function workspaceRows(id: string, name?: string, fallback = "Camp workspace") {
    const resolved = workspaceTitle(name) || workspaceTitle(id)
    const short = shortWorkspaceId(id)
    const detail = id && id !== resolved ? ui.text(`ID · ${short}`, {
      ...type.caption, color: t.secondary, wrap: true, tabular: true, help: id,
    }) : null
    if (resolved) return [body(resolved), detail]
    if (id) return [body(fallback), detail]
    return []
  }

  function sidebar() {
    const live = state.phase === "ready"
    const status = live ? `${state.badge} to review` : "Sign in to S’more"
    return ui.row({
      role: "button", label: `${blueprint.name} · ${status}`, w: "full", align: "center", gap: space.s,
      pad: space.s, radius: t.radius.s, hover: t.highlight, ...control("open"),
    }, [
      ui.col({ grow: 1, minW: 0, gap: space.xs }, [
        title("Ollie · LinkedIn"), caption(live ? "New leads and replies" : status),
      ]),
      live ? ui.badge({ text: String(state.badge), label: status, variant: state.badge ? "accent" : "subtle" }) : null,
    ])
  }

  function gate() {
    if (state.removalFailed) return card("removal", [
      title("Saved sign-in still present"), note(state.authMessage), button("cancel", "Retry removal", { primary: true }),
    ])
    if (state.phase === "waiting") return card("waiting", [
      title("Finish sign-in in your browser"), note(state.authMessage || "Return here after approving access."),
      row(button("reopen", "Open again", { primary: true, disabled: !state.waiting }),
        button("paste", "Paste return address", { disabled: !state.waiting }), button("cancel", "Cancel")),
    ])
    if (state.phase === "workspace") return card("workspace", [
      title("Choose your workspace"),
      note(state.authMessage || (state.campWorkspace ? "Confirm that your browser approval matches this Camp workspace." :
        "Copy the workspace ID from S’more Settings → General in the workspace you approved.")),
      ...(state.campWorkspace ? workspaceRows(state.campWorkspace, state.campWorkspaceName ?? state.workspaceName, "Camp workspace") : []),
      row(button("choose", state.campWorkspace ? "Use Camp workspace" : "Enter workspace ID", { primary: true }), button("cancel", "Sign out")),
    ])
    if (state.campWorkspace === null) return card("sign-in", [
      title("Sign in to S’more"), note("Sign in to Camp and choose a workspace to connect LinkedIn."),
      button("signIn", "Open Camp account", { primary: true }),
    ])
    return card("sign-in", [
      title("Sign in to S’more"), note("Review the leads Ollie finds and answer your LinkedIn messages here."),
      state.authMessage ? notice(state.authMessage) : null,
      row(button("signIn", "Sign in", { primary: true }), button("limited", "Limited sign-in")),
      caption("Limited sign-in requests read access to LinkedIn outreach, activity and inbox."),
    ])
  }

  function link(c: Card, action: "profile" | "source") {
    const url = action === "profile" ? c.profile_url : c.source_url
    const label = action === "profile" ? "LinkedIn profile" : "Source"
    return ui.row({
      key: action, role: "link", label: `${label} for ${c.name}: ${url}`, help: url, focusable: true,
      align: "center", gap: space.xs, radius: t.radius.xs, hover: t.highlight, ...control(action, c.row_id),
    }, [
      ui.icon("arrow-up-right", { size: t.size.s, color: t.secondary }),
      ui.text(action === "source" ? `Source: ${breakableUrl(url)}` : label, {
        ...type.body, weight: "medium", color: t.secondary, shrink: true, minW: 0, wrap: true, dir: "ltr",
      }),
    ])
  }

  function prospect(c: Card) {
    const work = [c.headline, c.company].filter(Boolean).join(" · ")
    const match = c.signal_type === "icp_match"
    const signal = match ? c.signal_type : c.signal_type.replaceAll("_", " ").replace(/^linkedin /, "LinkedIn ")
    return ui.col({ w: "full", gap: space.s }, [
      row(title(c.name), ui.badge({ text: leadStatus[c.state],
        variant: c.state === "checking" ? "warning" : c.state === "blocked" ? "danger" : c.state === "enrolled" ? "success" : "subtle" })),
      work ? note(work) : null, link(c, "profile"),
      ui.col({ gap: space.xs, pad: space.s, fill: t.surface, radius: t.radius.s }, [
        row(ui.badge({ text: signal, help: match ? "Matches your target profile" : c.signal_type, variant: match ? "neutral" : "accent" }),
          caption(`Observed ${date(c.observed_at)}`)),
        body(c.signal_summary), link(c, "source"),
      ]),
    ])
  }

  function lead(c: Card) {
    const id = c.row_id
    const problem = c.state === "new" ? validateLead(c, state.policy?.invitation_note_limit) : undefined
    return card(`lead:${id}`, [
      prospect(c),
      title("Invite note"), c.invitation_note ? body(c.invitation_note) : note("No note yet"),
      title("After-accept message"), c.first_message ? body(c.first_message) : note(noPersonalMessage),
      c.detail ? note(c.detail) : null, problem ? notice(problem) : null,
      c.state === "checking" ? button("check", "Check status") : null,
      c.state === "new" ? row(button("edit", "Edit", { id, icon: "edit" }), button("skip", "Skip", { id }),
        button("enroll", "Review & enroll", { id, primary: true, disabled: !!problem || !state.sender?.can_send })) : null,
    ])
  }

  function field(key: "note" | "after" | "reply", label: string, limit: number, placeholder: string, frozen = false) {
    const editor = state[key]
    const length = [...editor.Text()].length
    const voice = key === "reply"
    return ui.col({ key, w: "full", gap: space.xs }, [
      row(title(label), caption(`${length} / ${limit === 1000 ? "1,000" : limit}`)),
      ui.field({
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
      a.detail ? note(a.detail) : null,
      a.state === "checking" ? button("check", "Check status") : null,
      a.state === "new" ? button("sequence", "Approve sequence", {
        id: String(a.revision), primary: true, disabled: checking || !state.sender?.can_send,
      }) : null,
    ])
  }

  function outreach(fresh: number) {
    if (state.editing) return edit(state.editing)
    const visible = state.cards.filter(c => state.filter === "All" || leadStatus[c.state] === state.filter)
    const batch = fresh > 0 && (state.filter === "New" || state.filter === "All")
    const checking = state.filter !== "All" && state.cards.some(c => c.state === "checking")
    const sequences = state.activations.filter(a => a.state === "new" || a.state === "checking" || state.filter === "All")
    const activating = sequences.some(a => a.state === "checking")
    return ui.col({ w: "full", gap: space.m }, [
      choices("filter", "Lead status", filters, state.filter),
      row(button("tick", "Tick now", { icon: "refresh" }),
        batch ? button("batch", `Review & enroll all new (${fresh})`, { primary: true, disabled: !state.sender?.can_send }) : null),
      checking ? row(note("Checking enrollment. See All for details."), button("check", "Check status")) : null,
      ...sequences.map(a => activation(a, activating)),
      !visible.length ? card("empty", [
        title(state.filter === "All" ? "No leads yet" : `No ${state.filter.toLowerCase()} leads`),
        state.filter === "New" || state.filter === "All" ? note("Ask Ollie to run Signal hunt. Leads will appear here for review.") :
          note("Choose All to see leads in other stages."),
      ]) : null,
      ...visible.map(lead),
    ])
  }

  function conversation(c: Conversation) {
    const id = conversationKey(c)
    const name = conversationName(c)
    const status = c.conversation_state === "done" ? "Done" :
      c.conversation_state === "waiting_on_us" || c.needs_reply ? "Waiting on you" : ""
    return ui.col({
      key: id, role: "button", label: `Open conversation with ${name}`, w: "full", pad: space.m, gap: space.xs,
      fill: t.raised, hover: t.highlight, radius: t.radius.m, border: t.border, ...control("thread", id),
    }, [
      row(title(name), status ? ui.badge({ text: status, variant: status === "Done" ? "subtle" : "accent" }) : null),
      ui.text(conversationPreview(c), { ...type.body, color: t.text, maxLines: 2, wrap: true }),
      c.latest_at ? caption(date(c.latest_at)) : null,
    ])
  }

  function inbox() {
    const rows = filterConversations(state.conversations, state.inboxFilter)
    const empty = { "Waiting on you": "No one is waiting for a reply", All: "No conversations yet", Done: "No completed conversations" }
    return ui.col({ w: "full", gap: space.s }, [
      ui.row({ gap: space.s, align: "center", justify: "between", wrap: true, w: "full" }, [
        ui.box({ minW: 0, shrink: true }, [choices("inboxFilter", "Inbox filter", inboxFilters, state.inboxFilter)]),
        button("refresh", "Refresh", { icon: "refresh" }),
      ]),
      ...rows.map(conversation),
      !rows.length ? card("empty", [title(empty[state.inboxFilter]), note("Refresh to check for new messages.")]) : null,
    ])
  }

  function message(m: Message, name: string) {
    const label = messageLabel(m)
    return ui.col({
      key: m.urn, w: "full", gap: space.xs, pad: space.s, radius: t.radius.s, fill: label === "You" ? t.highlight : t.raised,
    }, [
      row(title(label === "Reply" ? name : label), caption(date(m.sent_at))),
      m.body ? body(m.body) : null, m.has_attachment ? caption("Attachment") : null,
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
    const length = [...text].length
    return card("compose", [
      state.blocked && state.blocked !== state.message ? notice(state.blocked) : null,
      field("reply", mode === "follow-up" ? "Follow-up" : "Reply", 1000, "Write or dictate a message…", frozen),
      !mode ? note("Refresh to check for a message you can answer.") : null,
      row(button("dictate", recording ? "Stop dictation" : "Dictate", {
        icon: recording ? "stop" : "mic", disabled: !recording && frozen,
      }), ui.keybind({ keys: "mod+alt+m" }),
      button("reply", mode === "follow-up" ? "Review follow-up" : "Review reply", {
        primary: true, disabled: frozen || !text.trim() || length > 1000,
      })),
    ])
  }

  function threadHeader(c: Conversation) {
    const name = conversationName(c)
    return ui.row({ gap: space.s, align: "center", wrap: true, w: "full" }, [
      button("back", "Inbox", { icon: "arrow-left" }),
      ui.box({ grow: 1, shrink: true, minW: 88 }, [
        ui.text(name, { ...type.row, color: t.text, w: "full", minW: 0, truncate: true, noWrap: true, help: name }),
      ]),
      button("refresh", "Refresh", { icon: "refresh" }),
    ])
  }

  function thread(c: Conversation) {
    const work = [c.person?.title, c.person?.company].filter(Boolean).join(" · ")
    const invite = state.thread?.invitation_context ?? c.invitation_context
    const messages = state.thread?.messages ?? []
    const checked = state.thread?.checked_at
    const name = conversationName(c)
    return ui.col({ w: "full", gap: space.s }, [
      work ? note(work) : null,
      checked ? caption(`Last checked ${date(checked)}${state.thread?.inbox_complete ? "" : " · Some messages may be missing"}`) : null,
      invite ? card("invitation", [
        row(title("Invitation"), caption(date(invite.sent_at))), invite.note ? body(invite.note) : note("Invitation without a note"),
      ]) : null,
      ...messages.map(m => message(m, name)),
      !messages.length ? note("No messages yet.") : null,
      ...(c.pending ?? []).map((p, index) => {
        const status = p.state === "failed" ? "Delivery failed" : p.state === "sent" ? "Sent" :
          p.state === "send_unknown" ? "Checking delivery" : "Pending"
        return card(`outbound:${p.run_id || index}`, [
          row(title(p.kind === "after_accept" ? "After-accept message" : "Reply"), ui.badge({ text: status })),
          caption(`Queued ${date(p.queued_at)}`), body(p.body),
        ])
      }),
      row(button("mark", "Mark done", { id: "done", icon: "check", disabled: !c.urn || c.conversation_state === "done" }),
        button("mark", "Waiting on you", { id: "waiting_on_us", disabled: !c.urn || c.conversation_state === "waiting_on_us" })),
      composer(),
    ])
  }

  function senderPicker() {
    if (!state.senders.length) return card("connect", [
      title(state.busy ? "Checking LinkedIn connections…" : "No LinkedIn sender connected"),
      note("Connect an account in S’more, then reload to choose it here."),
      row(state.canConnect ? button("connect", "Connect LinkedIn in S’more", { primary: true, icon: "arrow-up-right" }) :
        button("settings", "Open S’more Settings", { icon: "arrow-up-right" }), button("reload", "Reload")),
    ])
    return card("sender", [
      title("LinkedIn sender"),
      ui.select({
        key: "sender", label: "LinkedIn sender", w: "full", value: state.sender?.connection_id, placeholder: "Choose a sender",
        options: state.senders.map(s => ({ value: s.connection_id, label: s.display_name + (s.can_send ? "" : " · View only") })),
        disabled: locked("sender"),
        onChange: event => { if (!locked("sender") && event.value) act("sender", event.value) },
      }),
      state.sender ? caption(state.sender.can_send ? `Connected as ${state.sender.display_name}` : `${state.sender.display_name} · View only`) :
        note("Choose an account to see its outreach and inbox."),
    ])
  }

  function toggle(action: "learning" | "cadence", label: string, checked: boolean) {
    return ui.row({ w: "full", align: "center", justify: "between", gap: space.s }, [
      title(label), ui.switch({ key: action, label, checked, disabled: locked(action),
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
      ]),
      card("workspace", [
        title("S’more workspace"),
        ...workspaceRows(state.workspace, state.workspaceName ?? state.campWorkspaceName, "Connected workspace"),
        state.limited ? note("Some actions may require more permissions. Sign out and sign in again to request full access.") : null,
        row(button("workspace", "Switch workspace"), button("signOut", "Sign out")),
      ]),
    ])
  }

  function confirmation(review: Decision) {
    const decide = (confirmed: boolean) => ui.button({
      key: confirmed ? "confirm" : "cancel", text: confirmed ? review.accept : "Cancel", autofocus: !confirmed,
      variant: confirmed ? t.button.accent : t.button.normal, onPress: () => review.decide(confirmed),
    })
    return ui.frame({ key: "review", direction: "col", keys: ["Escape"], onKey: () => review.decide(false),
      role: "region", label: review.title, grow: 1, minH: 0, w: "full",
      fill: t.surface, pad: space.l, gap: space.m }, [
      heading(review.title),
      ui.col({ w: "full", grow: 1, minH: 0, scrollY: true, gap: space.m }, [
        review.notice ? notice(review.notice) : null, card("exact", [body(review.exact)]),
      ]),
      row(decide(false), decide(true)),
    ])
  }

  function panel() {
    if (state.review) return confirmation(state.review)
    const live = state.phase === "ready"
    const fresh = live ? state.cards.filter(c => c.state === "new").length : 0
    const selected = live && state.tab === "Inbox" ? state.selected : undefined
    const page = !live ? gate() : state.tab === "Settings" ? settings() : !state.sender ? senderPicker() :
      state.tab === "Outreach" ? outreach(fresh) : selected ? thread(selected) : inbox()
    const key = !live ? state.phase : selected ? conversationKey(selected) : state.editing?.row_id ??
      `${state.tab}:${state.sender?.connection_id}:${state.filter}:${state.inboxFilter}`
    return ui.col({ key: "panel", grow: 1, minH: 0, w: "full", fill: t.surface, gap: space.m, pad: space.l }, [
      row(heading("Ollie · LinkedIn"), live && state.limited ? ui.badge({ text: "Limited access", variant: "warning" }) : null,
        state.busy ? caption("Working…") : null),
      live && state.sender ? caption(`Sender: ${state.sender.display_name}${state.sender.can_send ? "" : " · View only"}`) : null,
      live && state.waitingForOllie ? notice(
        "Reconnect Ollie to check saved approvals and resume sending.",
        row(button("reconnect", "Reconnect", { primary: true })),
      ) : live && state.limited ? notice(
        "Limited access — reconnect with full permissions to enroll leads and send replies.",
        row(button("reconnect", "Reconnect")),
      ) : null,
      live ? choices("tab", "LinkedIn views", tabs, state.tab, {
        Outreach: fresh, Inbox: inboxCounts(state.conversations)["Waiting on you"],
      }) : null,
      selected ? threadHeader(selected) : null,
      state.message ? ui.col({ gap: space.xs }, [notice(state.message), button("reload", "Reload")]) : null,
      ui.col({ key, scrollY: true, stickBottom: !!selected, grow: 1, minH: 0, w: "full" }, [page]),
    ])
  }
  return { panel, sidebar }
}

import { chatTools, Evidence } from "./evidence"
import { Refusal } from "./contract"
import { activationBlocked, activationFor, record, sameSender, steps, text, validICP, type Activation, type ICP, type Input, type QueueStore } from "./queue"
import { citedSignal, dedupe, profile, reviewSequence, temporaryRefusal, writingMinimum, type Lead, type Sender, type Sequence, type SequenceReview, type Step } from "../adapter"
import type { BeforeSend, Contract, Dispatch, Settings, Writing } from "./types"

interface Call {
  directory: string
  sessionId: string
  workspaceId: string
  method: "tools/list" | "tools/call"
  params: { name?: string; arguments?: Input }
}
interface Channel {
  take(id: string): Call | null
  session(): string | null
}
export interface Target {
  queue: ReturnType<typeof QueueStore>
  saveICP(input: ICP, api: Contract, deadline: number): Promise<void>
  watch(client: Contract): Contract
  refreshCount(): Promise<number | undefined>
  verifyLearning(): Promise<void>
  eligibility(): number
  sender(): (Sender & { revision: number; confirmed_linkedin_sends_count?: number }) | undefined
  drafts: Map<string, PendingDraft>
  settings: Settings
  current(): boolean
}

function slot(value: unknown): value is Step {
  return steps.some(name => name === value)
}

function template(name: string, args: Input) {
  if (name.endsWith("_linkedin_template") || name.endsWith("_linkedin_templates")) {
    if (!slot(args.name) || Object.keys(args).some(key => !["name", "expected_revision", "person_id", "text", "revision"].includes(key))) return false
    if (args.text !== undefined && (!text(args.text) || /[{}]/.test(args.text.replace(/\{(?:first_name|company)\}/g, "")))) return false
  }
  if (name === "smore_set_linkedin_automation_defaults") {
    if (!Array.isArray(args.steps) || !args.steps.every(slot) || !record(args.templates) || !Object.keys(args.templates).every(slot)) return false
  }
  return true
}

async function sequence(api: Contract, id: string, revision: unknown, person_id: string) {
  const saved = await api.call<{
    revision: number; steps: Step[]; templates: Record<Step, number>
    after_accept_delay_seconds: number; follow_up_delay_seconds: number
  }>("smore_get_linkedin_automation_defaults", {})
  if (!person_id || saved.revision !== revision || !Array.isArray(saved.steps) || !saved.steps.every(slot)) throw new Refusal("revision_conflict")
  const templates: Sequence["templates"] = {}
  for (const name of saved.steps) {
    const revision = saved.templates[name]
    if (!Number.isSafeInteger(revision) || revision < 1) throw new Refusal("invalid_response")
    const list = await api.call<{ items: { name: string; revision: number; text: string }[] }>("smore_list_linkedin_templates", { name, revision })
    const item = list.items?.[0]
    if (list.items?.length !== 1 || item?.name !== name || item.revision !== revision || !text(item.text)) throw new Refusal("revision_conflict")
    templates[name] = item.text
  }
  return reviewSequence(api, id, { templates, steps: saved.steps, person_id, defaults_revision: saved.revision,
    after_accept_delay_seconds: saved.after_accept_delay_seconds, follow_up_delay_seconds: saved.follow_up_delay_seconds })
}

function correctedPreview(before: SequenceReview, after: SequenceReview) {
  return before.after_accept_delay_seconds === after.after_accept_delay_seconds &&
    before.follow_up_delay_seconds === after.follow_up_delay_seconds && before.steps.length === after.steps.length &&
    before.steps.every((step, i) => step === after.steps[i] && before.templates[step] === after.templates[step]) &&
    (before.person_id !== after.person_id || before.steps.some(step => before.previews[step] !== after.previews[step]))
}

function contactPreview(person = "") {
  return { person, staged: new Set<string>() }
}

type PendingDraft = { id: string; type: string; state: string; after: number; threshold?: number; reading?: boolean }

function verifyDraft(local: Target, pending: PendingDraft) {
  const { id, threshold } = pending
  if (!local.current() || local.drafts.get(id) !== pending) throw new Refusal("account_forbidden")
  if (threshold !== undefined && (!local.settings.learningEnabled || local.settings.learningThreshold !== threshold ||
      (local.sender()?.confirmed_linkedin_sends_count ?? 0) < threshold)) {
    local.drafts.delete(id)
    throw new Refusal("account_forbidden")
  }
}

async function suggestion(api: Contract, local: Target, pending: PendingDraft, until: number, initial?: Writing) {
  const { id, type } = pending
  let writing = initial
  for (;;) {
    verifyDraft(local, pending)
    if (!writing) {
      if (pending.reading) throw new Refusal("activity_conflict")
      pending.reading = true
      try {
        const check = async () => {
          await local.refreshCount()
          await local.verifyLearning()
          verifyDraft(local, pending)
        }
        writing = await api.call<Writing>("smore_get_draft", { draft_id: id }, undefined,
          pending.threshold === undefined ? undefined : check, { start: () => verifyDraft(local, pending) })
        if (pending.threshold !== undefined) await local.verifyLearning()
      }
      finally { pending.reading = false }
      verifyDraft(local, pending)
    }
    if (writing?.draft_id !== id || writing.platform !== "linkedin" || writing.type !== type ||
        !["ready", "failed", "queued", "writing"].includes(writing.state) ||
        (writing !== initial && writing.state === "ready" && !Array.isArray(writing.options))) {
      local.drafts.delete(id)
      throw new Refusal("invalid_response")
    }
    if (writing.state === "failed" || (writing.state === "ready" && Array.isArray(writing.options))) {
      local.drafts.delete(id)
      return writing
    }
    const wait = writing.state === "ready" ? 0 : Math.max(1, writing.poll_after_s || 2)
    pending.state = writing.state
    pending.after = Date.now() + wait * 1000
    if (pending.after >= until) return writing
    if (wait) await task.wait(wait)
    writing = undefined
  }
}

async function draft(api: Contract, args: Input, local: Target, resume: boolean) {
  const until = Date.now() + 75000
  if (resume) {
    if (!text(args.draft_id) || Object.keys(args).length !== 1) throw new Refusal("invalid_request")
    const pending = local.drafts.get(args.draft_id)
    if (!pending) throw new Refusal("not_found")
    verifyDraft(local, pending)
    const { id, type, state, after } = pending
    const remaining = after - Date.now()
    if (remaining > 0) return { draft_id: id, type, platform: "linkedin", state, poll_after_s: Math.ceil(remaining / 1000) }
    return suggestion(api, local, pending, until)
  }
  const sender = local.sender()
  const input = { ...args }
  delete input.learning_threshold
  delete input.sender_urn
  if (args.sender_urn !== undefined && (!local.settings.learningEnabled || !sender || args.sender_urn !== sender.member_urn)) {
    throw new Refusal("account_forbidden")
  }
  if (!text(input.idempotency_key) || (input.type !== "invite" && input.type !== "message")) throw new Refusal("invalid_request")
  const drafts = local.drafts
  if (!sender || !await writingMinimum(api, sender) || sender.revision !== local.sender()?.revision ||
      !sameSender(sender, local.sender()) || drafts !== local.drafts) throw new Refusal("account_forbidden")
  const threshold = local.settings.learningThreshold
  const eligibility = local.eligibility()
  if (local.settings.learningEnabled && sender) {
    const count = await local.refreshCount()
    await local.verifyLearning()
    if (drafts !== local.drafts || !local.settings.learningEnabled || threshold !== local.settings.learningThreshold) {
      throw new Refusal("account_forbidden")
    }
    if (count !== undefined && count >= threshold && eligibility === local.eligibility()) {
      input.sender_urn = sender.member_urn
      input.learning_threshold = threshold
    }
  }
  const start = () => {
    if (drafts !== local.drafts) throw new Refusal("connection_required")
    if (input.learning_threshold === undefined) return
    if (!local.settings.learningEnabled || eligibility !== local.eligibility() || threshold !== local.settings.learningThreshold ||
        input.sender_urn !== local.sender()?.member_urn) throw new Refusal("account_forbidden")
  }
  const check = async (retry: boolean) => {
    start()
    if (input.learning_threshold === undefined) return
    if (retry) await local.refreshCount()
    await local.verifyLearning()
    start()
  }
  const initial = await api.call<Writing>("smore_draft_linkedin_message", input, input.idempotency_key, check, { start })
  if (input.learning_threshold !== undefined) {
    await local.verifyLearning()
    if (eligibility !== local.eligibility()) throw new Refusal("account_forbidden")
  }
  if (!text(initial?.draft_id) || drafts !== local.drafts) throw new Refusal("invalid_response")
  const pending = { id: initial.draft_id, type: input.type, state: initial.state, after: 0,
    threshold: typeof input.learning_threshold === "number" ? input.learning_threshold : undefined }
  drafts.set(pending.id, pending)
  return suggestion(api, local, pending, until, initial)
}

export function Relay(ctx: WindowContext, workspaceId: string, client: Contract, current: () => boolean,
    target: (directory: string, sessionId: string, valid: () => boolean, discovery: boolean) => Promise<Target | undefined>,
    detached: () => void, research: boolean, campProfile?: string) {
  const contracts = ctx.GetService("Contracts")
  const camp = contracts.Use<Channel>("camp.ollie.mcp")
  const system = ctx.GetService("System")
  const sessions = ctx.GetService("Sessions")
  const sites = new Set<string>();
  const refuse = (site: string) => {
    if (!sites.has(site)) console.warn("smore-linkedin: Ollie chat relay signed out at " + site);
    sites.add(site);
    return new Refusal("signed_out");
  };
  const pending = new Map<string, { generation: number; answer?: string; expiry: TaskHandle }>()
  let binding = ""
  let epoch = 0
  let evidence = Evidence()
  let latestPreview = contactPreview()
  let disposed = false

  async function handle(request: Call, live: () => boolean, deadline: number) {
    const { directory, sessionId, method, params } = request
    if (request.workspaceId !== workspaceId || !live() || !text(directory) || !/^ses_camp_team_(?:[\w-]+_)?ollie$/.test(sessionId)) {
      throw refuse("request")
    }
    const generation = camp.Generation()
    const connection = epoch
    const member = () => {
      if (disposed || connection !== epoch || !current() || camp.Generation() !== generation || camp.Get()?.session() !== sessionId) return false
      const expectedAgent = "camp-team-" + sessionId.slice("ses_camp_team_".length).replace(/_ollie$/, "-ollie")
      const active = sessions.Get(sessionId, "local")
      return !active || (!active.parentId && active.serverId === "local" &&
        (!active.directory || active.directory === directory) &&
        (!active.agent || active.agent === expectedAgent))
    }
    if (!member()) throw refuse("member")
    const key = JSON.stringify([directory, sessionId])
    const fresh = key !== binding
    if (fresh) {
      if (method !== "tools/list") throw refuse("fresh-call")
      binding = key
      evidence = Evidence()
    }
    const name = method === "tools/call" ? params?.name : undefined
    const previewing = name === "smore_preview_linkedin_template"
    if (fresh || previewing) latestPreview = contactPreview()
    const preview = latestPreview
    const local = await target(directory, sessionId, member, method === "tools/list")
    const check = () => {
      if (!live() || !member() || (local && !local.current()) || binding !== key) {
        throw refuse(!live() ? "live" : !member() ? "member-late" : binding !== key ? "binding" : "target")
      }
      if (Date.now() >= deadline) throw new Refusal("offline")
      if (name === "ollie_stage_sequence" && preview !== latestPreview) throw new Refusal("revision_conflict")
    }
    check()
    if (fresh && local) local.drafts = new Map()
    if (method === "tools/list") {
      let tools = await client.tools(fresh).catch(error => {
        if (error instanceof Refusal && error.code === "signed_out") throw refuse("tools")
        throw error
      })
      check()
      if (fresh && research) {
        const latestStart = deadline - 30000
        for (const delay of [1, 2, 4, 8]) {
          if (tools.some(tool => evidence.lookup(tool.name)) || Date.now() + delay * 1000 >= latestStart) break
          await task.wait(delay)
          check()
          if (Date.now() >= latestStart) break
          tools = await client.tools(true)
          check()
        }
      }
      return tools.filter(tool => chatTools.has(tool.name))
    }
    const checked: Contract = {
      async tools() { check(); const value = await client.tools(); check(); return value },
      async call<T>(tool: string, data: Input, stable?: string, beforeSend?: BeforeSend, dispatch?: Dispatch) {
        check()
        const value = await client.call<T>(tool, data, stable, async retry => {
          check()
          if (beforeSend) await beforeSend(retry)
          check()
        }, { start() { check(); dispatch?.start() } })
        check()
        return value
      },
    }
    const api = local ? local.watch(checked) : checked
    const args = params?.arguments ?? {}
    if (method !== "tools/call" || !text(name) || !record(args)) throw new Refusal("invalid_request")
    if (name === "smore_draft_linkedin_message" || name === "ollie_check_draft") {
      const tools = await api.tools()
      if (!tools.some(t => t.name === "smore_draft_linkedin_message") || !tools.some(t => t.name === "smore_get_draft")) {
        throw new Refusal("missing_scope")
      }
      if (!local?.queue.available) throw new Refusal("connection_required")
      return draft(api, args, local, name === "ollie_check_draft")
    }
    if (chatTools.has(name)) {
      if (!template(name, args)) throw new Refusal("invalid_request")
      const input = { ...args }
      if (name === "smore_list_linkedin_people" && !(await api.tools()).find(t => t.name === name)?.inputSchema.properties?.skip_active) {
        delete input.skip_active
      }
      const result = await api.call(name, input)
      if (previewing && preview === latestPreview && args.text === undefined && text(args.person_id) && record(result) &&
          result.person_id === args.person_id && result.name === args.name && typeof result.revision === "number" &&
          Number.isSafeInteger(result.revision) && result.revision > 0 && text(result.text) && result.over_limit === false &&
          Array.isArray(result.missing) && !result.missing.length) latestPreview = contactPreview(args.person_id)
      if (evidence.lookup(name)) return evidence.observe(name, result)
      return result
    }
    if (!local?.queue.available || !text(args.connection_id)) throw new Refusal("connection_required")
    const id = args.connection_id
    if (name === "ollie_save_icp" && validICP(args)) {
      const { connection_id, icp, signals, sequence_preferences, threshold } = args
      await local.saveICP({ connection_id, icp, signals, sequence_preferences, threshold }, api, deadline)
      return { saved: true }
    }
    const selected = local.sender()
    if (selected?.connection_id !== id) throw new Refusal("connection_required")
    const verify = () => {
      check()
      const sender = local.sender()
      if (sender?.revision !== selected.revision || !sameSender(selected, sender)) throw new Refusal("connection_required")
    }
    if (name === "ollie_stage_leads") {
      if (!Array.isArray(args.leads) || !args.leads.length) throw new Refusal("invalid_row")
      const leads = args.leads.map((lead: unknown): Lead => {
        if (!citedSignal(lead) || !evidence.supports(lead) || lead.invitation_note.length > 300 || lead.first_message.length > 1000) {
          throw new Refusal("invalid_row")
        }
        const { profile_url, name, headline, company, signal_type, signal_summary, source_url, observed_at, invitation_note, first_message } = lead
        const first_name = evidence.firstName(lead)
        return { profile_url, name, headline, company, ...(first_name && { first_name }),
          signal_type, signal_summary, source_url, observed_at, invitation_note, first_message }
      })
      if (leads.some(row => row.invitation_note || row.first_message) && !await writingMinimum(api, selected)) {
        throw new Refusal("account_forbidden")
      }
      verify()
      const { rows } = await dedupe(api, leads)
      let staged = 0
      await local.queue.update(q => {
        const enrollments = new Map(q.enrollments.map(e => [e.key, e]))
        const known = new Set<string>()
        for (const card of q.cards) {
          const prior = card.key && enrollments.get(card.key)
          if (prior && text(prior.sender_urn) && prior.sender_urn === selected.member_urn &&
              text(card.connection_id) && prior.request.connection_id === card.connection_id &&
              temporaryRefusal(card.connection_id === id ? card : { state: card.state, detail: card.detail })) continue
          known.add(profile(card.profile_url))
        }
        for (const row of rows) {
          const key = profile(row.profile_url)
          if (known.has(key)) continue
          known.add(key)
          q.cards.push({ ...row, connection_id: id, row_id: system.RandomId(), state: "new", detail: "" })
          staged++
        }
      }, verify)
      return { staged, skipped: leads.length - staged }
    }
    if (name === "ollie_stage_sequence") {
      const before = local.queue.value.activations.find(a => a.sender === id && a.revision === args.defaults_revision)
      const review = await sequence(api, id, args.defaults_revision, preview.person)
      const revision = review.defaults_revision
      const card: Activation = { sender: id, revision, review, state: "new", detail: "" }
      await local.queue.update(q => {
        if (!sameSender(review.sender, selected)) throw new Refusal("connection_required")
        if (local.queue.locks?.sequence(selected.member_urn, revision) || activationBlocked(q, card, temporaryRefusal)) {
          throw new Refusal("revision_conflict")
        }
        const prior = q.activations.find(a => a.sender === id && a.revision === revision)
        if (JSON.stringify(prior) !== JSON.stringify(before)) throw new Refusal("revision_conflict")
        if (prior) {
          const replaced = prior.state === "new" && (!sameSender(prior.review.sender, review.sender) ||
            (!preview.staged.has(id) && correctedPreview(prior.review, review)))
          const refused = temporaryRefusal(prior) && prior.review.sender.member_urn === review.sender.member_urn
          if (!replaced && !refused) throw new Refusal("revision_conflict")
        }
        q.activations = q.activations.filter(a => a !== prior && (a.state !== "new" || !activationFor(a, selected)))
        q.activations.unshift(card)
      }, verify)
      preview.staged.add(id)
      return { staged: true, defaults_revision: revision }
    }
    throw new Refusal("missing_scope")
  }

  function remove(id: string) {
    pending.get(id)?.expiry.cancel()
    pending.delete(id)
  }
  function disconnect() {
    epoch++
    for (const id of pending.keys()) remove(id)
    const had = !!binding
    binding = ""
    latestPreview = contactPreview()
    evidence = Evidence()
    if (had && !disposed && current()) task.defer(() => { if (!disposed && !binding && current()) detached() })
  }
  const listener = camp.Changed.Connect(disconnect)
  const contribution = contracts.Provide("smore-linkedin.ollie", {
    workspaceId,
    profile: campProfile,
    disconnect,
    request(id: string) {
      if (disposed || !current() || !text(id) || pending.has(id)) return false
      const generation = camp.Generation()
      const deadline = Date.now() + 120000
      pending.set(id, { generation, expiry: task.delay(120, () => remove(id)) })
      task.defer(async () => {
        const item = pending.get(id)
        const live = () => !disposed && current() && generation === camp.Generation() && !!item && pending.get(id) === item
        if (!item || !live()) return
        try {
          const request = camp.Get()?.take(id)
          if (!request) throw new Refusal("signed_out")
          const value = await handle(request, live, deadline)
          if (live()) item.answer = JSON.stringify({ ok: true, value })
        } catch (e) {
          if (live()) item.answer = JSON.stringify({ ok: false, error: e instanceof Refusal ? e.code : "invalid_request" })
        }
      })
      return true
    },
    take(id: string) {
      const item = pending.get(id)
      if (!item?.answer || disposed || !current() || camp.Generation() !== item.generation) return null
      remove(id)
      return item.answer
    },
  })
  return { dispose() {
    disposed = true
    listener.Disconnect()
    disconnect()
    contribution.Withdraw()
  } }
}

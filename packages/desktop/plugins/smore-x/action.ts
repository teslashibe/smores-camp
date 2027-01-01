import { SubmitRejected } from "./api"
import { collect, listsPath, makeList, mergePosts, parseLists, type XList } from "./lists"
import {
  applyReceipt, archiveHandoff, contextFor, displayStatus, issue, locked, mergeUpdates, parseQueue,
  queuePath, setState, status, submission, text, update, visibleItems,
} from "./queue"
import { editorText, matchesItemQuery, matchesListQuery, type Runtime } from "./teammate"
import type { Field, OutreachItem, OutreachQueue } from "./types"

interface SessionDeps {
  accounts(route: number): Promise<void>
  activeAccount(): () => boolean
  recordWorkspaceLists(): void
  updateCache(): void
}

export function createActions(rt: Runtime, session: SessionDeps) {
  function bind(item?: OutreachItem, field?: Field, persist = true) {
    rt.syncing = true
    try {
      rt.voice.state.message = ""
      rt.state.selectedId = item?.id || ""
      rt.state.field = field || item?.mode || "reply"
      rt.state.expanded = false
      for (const key of ["reply", "dm", "notes"] as const) rt.editors[key].SetText(item ? text(item, key) : "")
      if (persist) rt.persistViewState()
    } finally {
      rt.syncing = false
    }
    rt.redraw()
  }

  function dirty(immediate = false) {
    if (!rt.state.queue) return
    rt.revision++
    rt.state.queue.updatedAt = new Date().toISOString()
    rt.state.dirty = true
    rt.saveTimer?.cancel()
    rt.saveTimer = task.delay(immediate ? 0 : 0.28, () => {
      rt.saveTimer = undefined
      return save()
    })
    rt.redraw()
  }

  function flush() {
    const item = rt.current()
    if (rt.syncing || rt.state.cached || rt.lastRaw === null || !item || !rt.currentRoute() || rt.state.busy || rt.recording()) return
    let modified = false
    for (const key of ["reply", "dm", "notes"] as const) {
      if (update(item, key, editorText(rt.editors[key]))) modified = true
    }
    if (modified) dirty()
  }

  async function writeChanges(route: number) {
    try {
      while (rt.state.dirty && rt.state.queue && rt.valid(route)) {
        if (rt.state.cached || rt.lastRaw === null) return false
        const raw = await rt.files.write(queuePath, rt.lastRaw, rt.state.queue, () => rt.valid(route), rt.state.selectedId)
        if (!rt.valid(route)) return false
        rt.lastRaw = raw
        rt.state.dirty = JSON.stringify(rt.state.queue, null, 2) + "\n" !== raw
        rt.state.error = ""
        session.updateCache()
      }
      return rt.valid(route) && !rt.state.dirty
    } catch (e) {
      if (rt.valid(route)) rt.state.error = e instanceof Error ? e.message : "Couldn’t save edits."
      return false
    } finally {
      if (route === rt.epoch) { rt.saveTask = undefined; rt.redraw() }
    }
  }

  async function save() {
    rt.saveTimer?.cancel()
    rt.saveTimer = undefined
    if (!rt.state.dirty) return true
    if (!rt.currentRoute()) return false
    if (!rt.saveTask) rt.saveTask = writeChanges(rt.epoch)
    return rt.saveTask
  }

  async function run(work: (route: number) => Promise<void>, fallback: string) {
    if (rt.frozen() || rt.state.loading) return
    flush()
    const route = rt.epoch
    rt.state.busy = true
    rt.state.receipt = undefined
    rt.redraw()
    try {
      if (await save() && rt.valid(route)) await work(route)
    } catch {
      if (rt.valid(route)) rt.notice("warning", fallback)
    } finally {
      if (rt.valid(route)) {
        rt.clearProgress()
        rt.state.busy = false
        rt.scheduleReceipts()
        rt.redraw()
      }
    }
  }

  function select(id: string, field?: Field) {
    if (rt.frozen()) return
    flush()
    if (!id) {
      rt.state.detailOpen = false
      rt.redraw()
      return
    }
    const item = rt.state.queue?.items.find(i => i.id === id)
    if (!item) return
    if (!visibleItems([item], rt.state.filter).length) rt.state.filter = "all"
    if (rt.state.outboxListId && item.listId !== rt.state.outboxListId) rt.state.outboxListId = ""
    if (!matchesItemQuery(item, rt.searchQuery())) rt.clearSearch()
    rt.state.sheet = false
    rt.state.listDetailOpen = false
    rt.state.tab = "Outbox"
    rt.state.screen = "draft"
    rt.state.detailOpen = true
    bind(item, field)
  }

  function decide(action: "approve" | "skip" | "restore") {
    if (rt.frozen() || rt.state.cached || rt.lastRaw === null || !rt.state.queue) return
    flush()
    const item = rt.current()
    if (!item || item.mode !== rt.state.field || locked(status(item))) return
    if (action === "approve") return review(item)
    archiveHandoff(item)
    setState(item, action === "skip" ? "skipped" : "pending")
    rt.state.filter = "all"
    const scoped = rt.visibleOutboxItems(rt.state.queue.items)
    const items = scoped.includes(item) ? scoped : visibleItems(rt.state.queue.items, "all", rt.state.oldest)
    const index = items.indexOf(item)
    const next = action === "skip" && [...items.slice(index + 1), ...items.slice(0, index)].find(i => displayStatus(i) === "pending")
    const target = next || item
    if (!rt.visibleOutboxItems(rt.state.queue.items).some(i => i.id === target.id)) {
      rt.state.outboxListId = ""
      if (!matchesItemQuery(target, rt.searchQuery())) rt.clearSearch()
    }
    bind(target)
    dirty(true)
  }

  async function consent() {
    const item = rt.current()
    const route = rt.epoch
    if (rt.frozen() || rt.state.cached || rt.lastRaw === null || item?.status !== "sent" || rt.state.field !== "dm" || item.optedInAt || locked(status(item, "dm"))) return
    const ok = await rt.dialog.ConfirmAsync({
      title: `Did ${item.handle} ask for a DM?`,
      body: "Only continue if they explicitly agreed to a private follow-up. You’ll review the DM separately.",
      confirmLabel: "They opted in",
      cancelLabel: "Cancel",
    })
    if (!ok || !rt.valid(route) || item !== rt.current() || rt.frozen() || rt.state.cached || rt.lastRaw === null || rt.state.field !== "dm" || item.optedInAt) return
    item.optedInAt = new Date().toISOString()
    archiveHandoff(item)
    item.mode = "dm"
    item.dmStatus = "pending"
    rt.state.filter = "all"
    bind(item)
    dirty(true)
  }

  function copyDraft() {
    if (rt.frozen() || rt.state.cached || rt.lastRaw === null || rt.state.error || rt.canSend()) return
    flush()
    const item = rt.current()
    if (!item || rt.state.field !== item.mode || status(item) !== "pending" || issue(item, item.mode)) return
    rt.system.CopyText(text(item, item.mode))
    rt.notice("success", item.mode === "reply" ? "Reply copied" : "DM copied")
  }

  async function review(item: OutreachItem) {
    const queue = rt.state.queue
    const sender = rt.state.sender
    const user = rt.binding
    const active = session.activeAccount()
    if (!queue || !sender || !rt.canSend() || rt.state.error || issue(item, item.mode) || status(item) === "skipped") return
    const learning = rt.state.settings.learning
    await run(async route => {
      const exact = JSON.stringify(item)
      const { send, body, modal } = submission(item, sender, `smore-x:${rt.system.RandomId()}`, contextFor(item, rt.state.context), learning)
      const same = () => rt.valid(route) && active() && sender === rt.state.sender && item === rt.current() &&
        rt.state.field === item.mode && editorText(rt.editors[item.mode]) === text(item, item.mode) && rt.prefs.read().learning === learning
      if (!same() || !await rt.confirmation.ask(modal) || !rt.valid(route)) return
      const unchanged = async () => {
        const disk = await rt.files.read(queuePath)
        if (!rt.valid(route)) return false
        if (!same() || JSON.stringify(item) !== exact || rt.lastRaw === null || (disk !== rt.lastRaw && !mergeUpdates(queue, item.id, rt.lastRaw, disk))) {
          rt.state.error = "The draft or sender changed. Reload and review again."
          return false
        }
        rt.lastRaw = disk
        return true
      }
      if (!await unchanged()) return
      let payload: object = body
      if (body.voice_confirmation) {
        let cancelled = false
        let releaseCancel: (() => void) | undefined
        const cancelSignal = new Promise<undefined>(resolve => { releaseCancel = () => resolve(undefined) })
        rt.state.receipt = {
          kind: "working",
          text: "Approve this reply and learning in your browser.",
          cancelReview() {
            if (cancelled) return
            cancelled = true
            rt.notice("warning", "Review cancelled. Nothing was sent.")
            releaseCancel?.()
          },
        }
        rt.redraw()
        try {
          const approvalPromise = rt.api.reviewReply(user, body, () => !cancelled && same())
          void approvalPromise.catch(() => {})
          const approval_id = await Promise.race([approvalPromise, cancelSignal])
          if (cancelled || !approval_id || !rt.valid(route) || !await unchanged()) return
          payload = { ...body, voice_confirmation: { ...body.voice_confirmation, approval_id } }
        } catch {
          if (rt.valid(route)) {
            rt.notice("warning", cancelled
              ? "Review cancelled. Nothing was sent."
              : "Browser approval didn’t finish. Nothing was sent. Review again when ready.")
          }
          return
        }
        rt.clearProgress()
      }
      archiveHandoff(item)
      item.send = send
      setState(item, "checking")
      dirty()
      if (!await save() || !rt.valid(route)) return
      const reserved = rt.lastRaw ?? ""
      const verified = await rt.files.read(queuePath)
      if (!rt.valid(route)) return
      if (reserved !== verified) {
        rt.state.error = "The saved draft changed. Nothing was submitted. Check the file before reloading."
        return
      }
      rt.notice("working", "Submitting the reviewed message…")
      try {
        const response = await rt.api.submit(user, payload, async () =>
          same() && await rt.files.read(queuePath) === reserved && same()) as { batch_id?: string }
        if (!rt.valid(route)) return
        if (typeof response?.batch_id === "string" && response.batch_id) {
          item.batchId = response.batch_id
          dirty()
          if (!await save() || !rt.valid(route)) return
        }
      } catch (e) {
        if (!rt.valid(route)) return
        if (e instanceof SubmitRejected) {
          archiveHandoff(item)
          setState(item, "pending")
          dirty()
          await save()
          if (rt.valid(route)) rt.notice("warning", "S’more declined the message. Check the sender and review again.")
          return
        }
      }
      if (active()) {
        rt.attempts.set(send.key, 0)
        await reconcile(item, route)
      }
    }, "Couldn’t finish the review. Check the saved draft and your connection.")
  }

  async function reconcile(item: OutreachItem, route: number) {
    const send = item.send
    if (!send || !rt.binding || status(item) !== "checking") return
    const active = session.activeAccount()
    const count = rt.attempts.get(send.key)
    if (count !== undefined) rt.attempts.set(send.key, count + 1)
    let result: ReturnType<typeof applyReceipt> = "unknown"
    try {
      const receipt = await rt.api.receipt(rt.binding, `key:${send.userId}:${send.key}`)
      if (!rt.valid(route) || !active() || item.send !== send) return
      result = applyReceipt(item, receipt)
    } catch {}
    if (!rt.valid(route) || !active()) return
    if (result === "unknown" || result === "pending") {
      rt.notice("warning", result === "pending" ? "Waiting for delivery. This message is locked." :
        "Delivery is uncertain. This message stays locked. Check delivery without sending again.")
      return
    }
    rt.attempts.delete(send.key)
    dirty()
    if (!await save() || !rt.valid(route)) return
    if (item === rt.current() && !visibleItems([item], rt.state.filter).length) rt.state.filter = "all"
    if (result === "failed") {
      rt.notice("warning", "Delivery failed. Review the message again before sending.")
      return
    }
    rt.notice("success", `${send.mode === "reply" ? "Reply" : "DM"} sent to ${item.handle}.`)
    if (send.mode === "reply") await session.accounts(route)
  }

  function checkDelivery(item = rt.current(), automatic = false) {
    if (!item?.send || status(item) !== "checking" || !rt.onlineQueue()) return
    const active = session.activeAccount()
    return run(async route => {
      if (active() && item.send && (!automatic || rt.attempts.has(item.send.key))) await reconcile(item, route)
    }, "Delivery is still unconfirmed. The message stays locked.")
  }

  async function draft() {
    const item = rt.current()
    const sender = rt.state.sender
    if (!item || !sender || !rt.canSend() || rt.state.error || rt.state.field !== "reply" || rt.state.tab !== "Outbox" ||
        item.replyText || item.status !== "pending" || !rt.state.settings.learning || sender.sentRepliesCount < rt.state.settings.threshold) return
    const context = contextFor(item, rt.state.context)
    if (!context.text.trim()) return rt.notice("warning", "This draft needs the original post text.")
    const threshold = rt.state.settings.threshold
    await run(async route => {
      const safe = () => rt.valid(route) && item === rt.current() && !editorText(rt.editors.reply) && !item.replyText &&
        rt.prefs.read().learning && rt.prefs.read().threshold === threshold && rt.state.sender === sender
      const fact = await rt.dialog.PromptAsync({
        title: "Draft in my voice",
        body: "What point should the reply make? S’more uses the post, your point and confirmed replies. Drafting uses credits.",
        placeholder: "One detail to include, up to 300 characters",
        confirmLabel: "Create draft",
        cancelLabel: "Cancel",
      })
      if (!fact?.trim() || !safe()) return
      if (Array.from(fact).length > 300 || /[\r\n]/.test(fact)) return rt.notice("warning", "Use one line of up to 300 characters.")
      const thread = [...context.thread.filter(p => p.kind === "root" || p.kind === "parent").slice(-5), context]
        .map(p => ({ from: p.handle.slice(1), body: Array.from(p.text).slice(0, 1000).join("") }))
      rt.notice("working", "Drafting a reply in your voice…")
      const id = await rt.api.draft(rt.binding, {
        idempotency_key: `smore-x-${rt.system.RandomId()}`,
        platform: "x",
        type: "reply",
        model: "prose-1",
        count: 1,
        thread,
        goal: "Respond directly to the last post, without links.",
        facts: [fact.trim()],
        sender_user_id: sender.userId,
        learning_threshold: threshold,
      }, async () => safe() && await rt.files.read(queuePath) === rt.lastRaw && safe())
      for (let i = 0; i < 12 && safe(); i++) {
        const result = await rt.api.getDraft(rt.binding, id) as {
          draft_id: string; platform: string; type: string; state: string; poll_after_s?: number
          options?: { body: string; facts?: { local_check: string } }[]
        }
        if (!safe()) return
        if (result.draft_id !== id || result.platform !== "x" || result.type !== "reply") throw new Error()
        if (result.state === "ready") {
          const option = result.options?.find(o => o.facts?.local_check === "pass" && typeof o.body === "string" &&
            !issue({ ...item, replyText: o.body }, "reply"))
          if (!option || await rt.files.read(queuePath) !== rt.lastRaw || !safe()) throw new Error()
          rt.editors.reply.SetText(option.body)
          update(item, "reply", option.body)
          dirty()
          if (await save() && rt.valid(route)) rt.notice("success", "Draft ready. Check the facts and edit before sending.")
          return
        }
        if (result.state !== "queued" && result.state !== "writing") throw new Error()
        await task.wait(Math.min(30, Math.max(1, result.poll_after_s || 5)))
      }
      if (safe()) rt.notice("warning", "The draft is still running. Check S’more before requesting another.")
    }, "Couldn’t load a checked draft. Your reply is unchanged.")
  }

  async function saveLists(route: number, lists: XList[], active: () => boolean) {
    const next = { schemaVersion: 1, lists }
    parseLists(JSON.stringify(next))
    const raw = await rt.files.write(listsPath, rt.listsRaw, next, () => rt.valid(route) && active())
    if (!rt.valid(route) || !active()) return false
    rt.listsRaw = raw
    rt.state.lists = lists
    session.recordWorkspaceLists()
    session.updateCache()
    return true
  }

  function allowHourly(list: XList) {
    return rt.dialog.ConfirmAsync({
      title: `Refresh ${list.name} in List refresh?`,
      body: `When the List refresh routine runs in Tweety’s chat (/tweety-routines), each search uses S’more credits, even if it finds no new posts.\n\n${list.queries.join("\n")}`,
      confirmLabel: "Enable hourly",
      cancelLabel: "Cancel",
    })
  }

  function createList() {
    if (!rt.onlineQueue()) return
    const active = session.activeAccount()
    return run(async route => {
      let list: XList
      try { list = makeList(rt.system.RandomId(), editorText(rt.editors.name), editorText(rt.editors.queries), rt.state.cadence) }
      catch (e) { return rt.notice("warning", e instanceof Error ? e.message : "Check the list name and queries.") }
      if (list.cadence === "hourly" && (!await allowHourly(list) || !rt.valid(route))) return
      if (!active() || !await saveLists(route, [...rt.state.lists, list], active)) return
      if ((rt.state.listFilter === "Hourly" && list.cadence !== "hourly") ||
          (rt.state.listFilter === "Off" && list.cadence !== "off")) {
        rt.state.listFilter = "All"
      }
      rt.syncing = true
      try {
        if (!matchesListQuery(list, rt.searchQuery())) rt.editors.search.SetText("")
        rt.editors.name.SetText("")
        rt.editors.queries.SetText("")
      } finally {
        rt.syncing = false
      }
      rt.state.tab = "Lists"
      rt.state.screen = "list"
      rt.state.detailOpen = false
      rt.state.outboxListId = ""
      rt.state.listId = list.id
      rt.state.sheet = false
      rt.state.listDetailOpen = true
      rt.persistViewState()
      rt.notice("success", "List saved. Choose Tick now or schedule List refresh in /tweety-routines.")
    }, "Couldn’t save the list. Reload and check the folder.")
  }

  function toggleAuto(id?: string) {
    const list = id ? rt.state.lists.find(l => l.id === id) : rt.selectedList()
    if (!rt.onlineQueue() || !list) return
    const active = session.activeAccount()
    const enable = list.cadence !== "hourly"
    return run(async route => {
      if (enable && (!await allowHourly(list) || !rt.valid(route))) return
      if (!active()) return
      const updated: XList = { ...list, cadence: enable ? "hourly" : "off" }
      if (!await saveLists(route, rt.state.lists.map(l => l === list ? updated : l), active)) return
      if (rt.state.listId === updated.id &&
          ((rt.state.listFilter === "Hourly" && updated.cadence !== "hourly") ||
           (rt.state.listFilter === "Off" && updated.cadence !== "off"))) {
        rt.state.listFilter = "All"
      }
      rt.syncVisibleList()
      rt.notice("success", enable ? "Hourly cadence saved for /tweety-routines." : "Hourly cadence turned off.")
    }, "Couldn’t save the cadence. Reload this folder.")
  }

  function tick(id?: string) {
    const list = id ? rt.state.lists.find(l => l.id === id) : rt.selectedList()
    if (!rt.onlineQueue() || !list) return
    const user = rt.binding
    if (user.startsWith("camp:")) {
      rt.notice("warning", "Ask Tweety in chat or use /tweety-routines to run X searches for this list.")
      return
    }
    const active = session.activeAccount()
    return run(async route => {
      const before = rt.listsRaw
      const [definitions, existing] = await Promise.all([rt.files.read(listsPath), rt.files.read(queuePath)])
      if (!rt.valid(route) || definitions !== before || rt.lastRaw === null || existing !== rt.lastRaw || !active() || !rt.state.lists.includes(list)) {
        throw new Error()
      }
      const lease = rt.prefs.beginTick(rt.directory, user, list, rt.system.RandomId())
      const safe = () => rt.valid(route) && active() && lease.current()
      async function maySearch() {
        if (!safe()) return false
        const [raw, lists] = await Promise.all([rt.files.read(queuePath), rt.files.read(listsPath)])
        return safe() && lists === before && (raw ? parseQueue(raw).delivery !== "manual" : !rt.lastRaw)
      }
      try {
        rt.notice("working", `Looking for posts in ${list.name}…`)
        const posts = await collect(list, rt.state.settings.maxPostsPerTick, async (query, pageLimit, cursor) => {
          if (!safe()) throw new Error()
          return rt.api.search(user, query, pageLimit, cursor, maySearch)
        })
        if (!safe()) return
        const [raw, lists] = await Promise.all([rt.files.read(queuePath), rt.files.read(listsPath)])
        if (!safe() || lists !== before || (!raw && rt.lastRaw)) throw new Error()
        const queue: OutreachQueue = raw ? parseQueue(raw) : {
          schemaVersion: 1,
          channel: "x",
          delivery: "direct",
          campaign: list.name,
          updatedAt: "",
          model: "prose-1",
          items: [],
        }
        if (queue.delivery === "manual") throw new Error()
        const added = mergePosts(queue, posts)
        queue.updatedAt = new Date().toISOString()
        const saved = await rt.files.write(queuePath, raw, queue, safe)
        if (!safe()) return
        const selected = rt.state.selectedId
        rt.lastRaw = saved
        rt.state.queue = queue
        rt.state.filter = "all"
        bind(queue.items.find(i => i.id === selected) || visibleItems(queue.items, "all", rt.state.oldest)[0])
        const updated = { ...list, lastTickedAt: queue.updatedAt }
        if (!await saveLists(route, rt.state.lists.map(l => l === list ? updated : l), safe)) return
        session.updateCache()
        rt.notice("success", `${list.name} · ${added} new ${added === 1 ? "post" : "posts"}.`)
      } finally {
        lease.finish()
      }
    }, "Tick stopped. Check S’more usage before trying again.")
  }

  function saveSettings() {
    if (rt.frozen() || rt.state.tab !== "Settings") return
    const parseNum = (editor: Editor) => /^\d+$/.test(editorText(editor).trim()) ? Number(editorText(editor).trim()) : NaN
    try {
      rt.prefs.save({ ...rt.state.form, threshold: parseNum(rt.editors.threshold), maxPostsPerTick: parseNum(rt.editors.maxPostsPerTick) })
      rt.state.settings = rt.prefs.read()
      rt.state.formError = ""
      rt.notice("success", "Settings saved.")
    } catch (e) {
      rt.state.formError = e instanceof Error ? e.message : "Check the settings."
      rt.redraw()
    }
  }

  function flipSetting<K extends "learning" | "cadence">(key: K, value: Runtime["state"]["settings"][K]) {
    if (rt.frozen()) return
    rt.prefs.save({ ...rt.state.settings, [key]: value })
    rt.state.settings = rt.prefs.read()
    rt.state.form[key] = rt.state.settings[key]
    rt.redraw()
  }

  const flipLearning = () => flipSetting("learning", !rt.state.settings.learning)
  const flipDefaultCadence = () => flipSetting("cadence", (rt.state.settings.cadence === "off" ? "hourly" : "off") as XList["cadence"])

  async function promptNumber(field: "threshold" | "maxPostsPerTick", title: string, body: string, fallback: string) {
    if (rt.frozen()) return
    const route = rt.epoch
    const raw = await rt.dialog.PromptAsync({ title, body, initial: String(rt.state.settings[field]) })
    if (raw == null || !rt.valid(route)) return
    try {
      const value = /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : NaN
      rt.prefs.save({ ...rt.state.settings, [field]: value })
      rt.state.settings = rt.prefs.read()
      rt.editors[field].SetText(String(rt.state.settings[field]))
      rt.state.formError = ""
      rt.redraw()
    } catch (e) {
      rt.state.formError = e instanceof Error ? e.message : fallback
      rt.redraw()
    }
  }

  const promptThreshold = () => promptNumber(
    "threshold", "Confirmed reply threshold", "Confirmed replies before personalized drafts. Minimum 1.", "Enter a whole number of at least 1.",
  )
  const promptMaxPosts = () => promptNumber(
    "maxPostsPerTick", "Max posts per tick", "Choose a whole number from 1 to 100.", "Enter a whole number from 1 to 100.",
  )

  function dictate() {
    if (rt.voice.state.phase === "recording") return rt.voice.stop()
    if (rt.voice.state.phase === "starting") return rt.voice.cancel()
    const item = rt.current()
    const field = rt.state.field
    if (rt.frozen() || rt.state.cached || rt.lastRaw === null || !item || rt.state.tab !== "Outbox" || (field !== "notes" && locked(status(item, field)))) return
    flush()
    return rt.voice.start(rt.editors[field], rt.directory)
  }

  return {
    bind, dirty, flush, writeChanges, save, run, select, decide, consent, copyDraft, review, reconcile,
    checkDelivery, draft, saveLists, createList, toggleAuto, tick, saveSettings, flipLearning,
    flipDefaultCadence, promptThreshold, promptMaxPosts, dictate,
  }
}

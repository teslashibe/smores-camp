import {
  authorFromUrl,
  cleanPostDate,
  controls,
  extractBridgeImpl,
  hasBridgeSession,
  isRecord,
  lineControls,
  nonEmpty,
  normalizeUrl,
  openQueue,
  pausedMapFor,
  RelayError,
  takeCall,
  tweetyTools,
  useBridge,
  validDirectory,
  type ChannelBridge,
  type FolderIO,
  type RelayCall,
  type XRelayTarget,
} from "./bridge"
import { collect, due, listsPath, mergePosts, parseLists, type XList } from "../lists"
import { archiveHandoff, displayStatus, dmLimit, issue, limit, locked, parseQueue, postID, queuePath, replyLength, setState, status, visibleItems } from "../queue"
import type { FilterTab, OutreachItem } from "../types"

export { processFolderIO, tweetyTools, type FolderIO, type RelayCall, type XRelayTarget } from "./bridge"

export function Relay(ctx: WindowContext, workspaceId: string, campProfile: string | undefined,
                      current: () => boolean, target: XRelayTarget, detached?: () => void,
                      pausedRoutines = pausedMapFor(ctx.GetService("Contracts") ?? ctx)) {
  const contracts = ctx.GetService("Contracts")
  const sessions = ctx.GetService("Sessions")
  const bridgeNames = ["camp.tweety.mcp", "camp.channel.mcp", "camp.x.mcp", "camp.smore.mcp.x", "camp.smore.mcp"]
  const bridges = bridgeNames.map(name => useBridge(contracts, name)).filter((b): b is Live<ChannelBridge> => !!b)
  const pending = new Map<string, { handle: Live<ChannelBridge>; generation: number; answer?: string; expiry: TaskHandle }>()
  const routineScope = campProfile ? JSON.stringify([campProfile, workspaceId]) : workspaceId
  let activeBridge: { handle: Live<ChannelBridge>; generation: number } | undefined
  let binding = ""
  let epoch = 0
  let disposed = false

  function resolveBridge() {
    if (activeBridge) {
      const impl = extractBridgeImpl(activeBridge.handle.Get())
      const generation = activeBridge.handle.Generation?.() ?? 0
      if (impl && generation === activeBridge.generation) {
        return { handle: activeBridge.handle, impl, generation }
      }
    }
    for (const handle of bridges) {
      const impl = extractBridgeImpl(handle.Get())
      if (impl) return { handle, impl, generation: handle.Generation?.() ?? 0 }
    }
    return undefined
  }

  async function handle(request: RelayCall, live: () => boolean, deadline: number, expectedSession: () => boolean) {
    const { directory, sessionId, method, params } = request
    if (request.workspaceId !== workspaceId || !live() || !validDirectory(directory) ||
        !/^ses_camp_team_(?:[\w-]+_)?tweety$/.test(sessionId)) {
      throw new RelayError("signed_out")
    }
    const connection = epoch
    const member = () => {
      if (disposed || connection !== epoch || !current() || !expectedSession()) return false
      const expectedAgent = "camp-team-" + sessionId.slice("ses_camp_team_".length).replace(/_tweety$/, "-tweety")
      const active = sessions.Get?.(sessionId, "local")
      return !active || (!active.parentId && active.serverId === "local" &&
        (!active.directory || active.directory === directory) &&
        (!active.agent || active.agent === expectedAgent))
    }
    if (!member()) throw new RelayError("signed_out")
    const key = JSON.stringify([directory, sessionId])
    if (key !== binding) {
      if (method !== "tools/list") throw new RelayError("signed_out")
      binding = key
    }
    const check = () => {
      if (!live() || !member() || binding !== key) throw new RelayError("signed_out")
      if (Date.now() >= deadline) throw new RelayError("offline")
    }
    check()
    if (method === "tools/list") {
      return tweetyTools.map(tool => ({ ...tool }))
    }
    const name = params?.name
    const args = params?.arguments ?? {}
    if (method !== "tools/call" || !nonEmpty(name) || !isRecord(args)) throw new RelayError("invalid_request")
    const rawIo = target.folder(directory, () => live() && member() && Date.now() < deadline)
    const io: FolderIO = {
      async read(path) {
        check()
        try { return await rawIo.read(path) }
        catch (err) {
          check()
          throw err instanceof RelayError ? err : new RelayError("activity_conflict")
        }
      },
      async write(path, before, value, active) {
        check()
        if (!active()) throw new RelayError("activity_conflict")
        try { return await rawIo.write(path, before, value, () => live() && member() && Date.now() < deadline && active()) }
        catch (err) {
          check()
          throw err instanceof RelayError ? err : new RelayError("activity_conflict")
        }
      },
    }

    if (name === "tweety_list_outbox" || name === "list_outbox" || name === "tweety_check_replies") {
      const [rawQueue, rawLists] = await Promise.all([io.read(queuePath), io.read(listsPath)])
      check()
      const lists = parseLists(rawLists)
      const queue = rawQueue ? parseQueue(rawQueue) : null
      const items = queue?.items ?? []
      const filterArg = typeof args.filter === "string" && ["all", "pending", "sent", "skipped"].includes(args.filter)
        ? (args.filter as FilterTab)
        : "all"
      const filtered = visibleItems(items, filterArg)
      const sender = target.sender()
      const settings = target.settings()
      const now = Date.now()
      return {
        sender: sender ? { handle: sender.handle, connection_id: sender.connectionId } : null,
        limits: { max_queries_per_list: 5, max_calls_per_list: 5, max_posts_per_tick: settings.maxPostsPerTick },
        counts: {
          total: items.length,
          pending: visibleItems(items, "pending").length,
          sent: visibleItems(items, "sent").length,
          skipped: visibleItems(items, "skipped").length,
        },
        lists: lists.map(l => ({
          id: l.id,
          name: l.name,
          queries: l.queries,
          cadence: l.cadence,
          last_ticked_at: l.lastTickedAt ?? null,
          due: due(l, now),
        })),
        items: filtered.slice(0, 50).map(i => ({
          id: i.id,
          handle: i.handle,
          name: i.name,
          post_url: i.postUrl,
          post_date: i.postDate,
          post_text: i.originalPost,
          mode: i.mode,
          status: displayStatus(i),
          dm_status: i.dmStatus ?? null,
          opted_in_at: i.optedInAt ?? null,
          reply_text: i.replyText,
          dm_text: i.dmText,
          notes: i.notes,
          match_reason: i.matchReason ?? "",
        })),
      }
    }

    if (name === "tweety_stage_reply" || name === "stage_reply" || name === "tweety_stage_replies") {
      const rawUrl = typeof args.post_url === "string" ? args.post_url.trim() : ""
      const urlAuthor = authorFromUrl(rawUrl)
      const id = postID(rawUrl)
      if (!urlAuthor || !id) throw new RelayError("invalid_row")
      const handleArg = typeof args.handle === "string" && args.handle.trim() ? "@" + args.handle.trim().replace(/^@/, "") : `@${urlAuthor}`
      if (handleArg.toLowerCase() !== `@${urlAuthor.toLowerCase()}`) throw new RelayError("invalid_row")
      if (typeof args.reply_text !== "string" || controls.test(args.reply_text)) throw new RelayError("invalid_row")
      const replyText = args.reply_text
      if (replyLength(replyText) > limit) throw new RelayError("invalid_row")
      const dmText = args.dm_text === undefined ? undefined : typeof args.dm_text === "string" ? args.dm_text : null
      if (dmText === null || (dmText !== undefined && (controls.test(dmText) || Array.from(dmText).length > dmLimit))) {
        throw new RelayError("invalid_row")
      }
      const notes = args.notes === undefined ? undefined : typeof args.notes === "string" ? args.notes : null
      if (notes === null || (notes !== undefined && (/[\u0000\r\u202a-\u202e\u2066-\u2069]/.test(notes) || Array.from(notes).length > 2000))) {
        throw new RelayError("invalid_row")
      }
      const postUrl = normalizeUrl(rawUrl, urlAuthor, id)
      const before = await io.read(queuePath)
      check()
      const queue = openQueue(before, "Tweety", target.sender())
      let item = queue.items.find(i => postID(i.postUrl) === id || i.id === id)
      if (item) {
        if (locked(status(item, "reply"))) throw new RelayError("activity_conflict")
        const candidate: OutreachItem = { ...item, postUrl, handle: item.handle, replyText }
        if (replyText.trim() && issue(candidate, "reply")) throw new RelayError("invalid_row")
        archiveHandoff(item)
        item.replyText = replyText
        if (!item.originalReply) item.originalReply = replyText
        if (dmText !== undefined && !locked(status(item, "dm"))) {
          item.dmText = dmText
          if (!item.originalDm) item.originalDm = dmText
        }
        if (notes !== undefined) item.notes = notes
        item.mode = "reply"
        setState(item, "pending")
      } else {
        const postText = typeof args.post_text === "string" ? args.post_text.trim() : ""
        if (!postText || controls.test(postText)) throw new RelayError("invalid_row")
        const authorName = typeof args.name === "string" && args.name.trim() && !lineControls.test(args.name.trim())
          ? args.name.trim().slice(0, 100)
          : `@${urlAuthor}`
        const postDate = cleanPostDate(args.post_date)
        if (args.post_date !== undefined && !postDate) throw new RelayError("invalid_row")
        const matchReason = typeof args.match_reason === "string" && !lineControls.test(args.match_reason.trim())
          ? args.match_reason.trim().slice(0, 240)
          : ""
        const created: OutreachItem = {
          id,
          name: authorName,
          handle: `@${urlAuthor}`,
          postUrl,
          postDate,
          topic: [...postText.replace(/\s+/g, " ").trim()].slice(0, 120).join(""),
          originalPost: postText,
          ...(matchReason ? { matchReason } : {}),
          mode: "reply",
          status: "pending",
          originalReply: replyText,
          replyText,
          originalDm: dmText ?? "",
          dmText: dmText ?? "",
          notes: notes ?? "",
        }
        if (replyText.trim() && issue(created, "reply")) throw new RelayError("invalid_row")
        queue.items.push(created)
        item = created
      }
      queue.updatedAt = new Date().toISOString()
      parseQueue(JSON.stringify(queue))
      await io.write(queuePath, before, queue, () => live() && member() && Date.now() < deadline)
      await target.notify(directory)
      return { staged: true, id: item.id, handle: item.handle, post_url: item.postUrl, mode: "reply", status: "pending" }
    }

    if (name === "tweety_stage_dm" || name === "stage_dm") {
      const rawUrl = typeof args.post_url === "string" ? args.post_url.trim() : ""
      const urlAuthor = authorFromUrl(rawUrl)
      const id = postID(rawUrl)
      if (!urlAuthor || !id) throw new RelayError("invalid_row")
      const handleArg = typeof args.handle === "string" && args.handle.trim() ? "@" + args.handle.trim().replace(/^@/, "") : `@${urlAuthor}`
      if (handleArg.toLowerCase() !== `@${urlAuthor.toLowerCase()}`) throw new RelayError("invalid_row")
      if (typeof args.dm_text !== "string" || !args.dm_text.trim() || controls.test(args.dm_text) || Array.from(args.dm_text).length > dmLimit) {
        throw new RelayError("invalid_row")
      }
      const notes = args.notes === undefined ? undefined : typeof args.notes === "string" ? args.notes : null
      if (notes === null || (notes !== undefined && (/[\u0000\r\u202a-\u202e\u2066-\u2069]/.test(notes) || Array.from(notes).length > 2000))) {
        throw new RelayError("invalid_row")
      }
      const postUrl = normalizeUrl(rawUrl, urlAuthor, id)
      const before = await io.read(queuePath)
      check()
      const queue = openQueue(before, "Tweety", target.sender())
      let item = queue.items.find(i => postID(i.postUrl) === id || i.id === id)
      if (item) {
        if (locked(status(item, "dm"))) throw new RelayError("activity_conflict")
        if (item.mode === "dm") archiveHandoff(item)
        item.dmText = args.dm_text
        if (!item.originalDm) item.originalDm = args.dm_text
        if (notes !== undefined) item.notes = notes
        item.dmStatus = "pending"
        if (item.status === "sent" && item.optedInAt) item.mode = "dm"
      } else {
        const postText = typeof args.post_text === "string" ? args.post_text.trim() : ""
        if (!postText || controls.test(postText)) throw new RelayError("invalid_row")
        const authorName = typeof args.name === "string" && args.name.trim() && !lineControls.test(args.name.trim())
          ? args.name.trim().slice(0, 100)
          : `@${urlAuthor}`
        const postDate = cleanPostDate(args.post_date)
        if (args.post_date !== undefined && !postDate) throw new RelayError("invalid_row")
        item = {
          id,
          name: authorName,
          handle: `@${urlAuthor}`,
          postUrl,
          postDate,
          topic: [...postText.replace(/\s+/g, " ").trim()].slice(0, 120).join(""),
          originalPost: postText,
          mode: "reply",
          status: "pending",
          dmStatus: "pending",
          originalReply: "",
          replyText: "",
          originalDm: args.dm_text,
          dmText: args.dm_text,
          notes: notes ?? "",
        }
        queue.items.push(item)
      }
      queue.updatedAt = new Date().toISOString()
      parseQueue(JSON.stringify(queue))
      await io.write(queuePath, before, queue, () => live() && member() && Date.now() < deadline)
      await target.notify(directory)
      return {
        staged: true,
        id: item.id,
        handle: item.handle,
        post_url: item.postUrl,
        mode: "dm",
        status: "pending",
        requires_opt_in: !item.optedInAt,
      }
    }

    if (name === "tweety_refresh_lists" || name === "refresh_lists") {
      const [beforeLists, beforeQueue] = await Promise.all([io.read(listsPath), io.read(queuePath)])
      check()
      const allLists = parseLists(beforeLists)
      const now = Date.now()
      const requestedId = typeof args.list_id === "string" && args.list_id.trim() ? args.list_id.trim() : ""
      const candidates = requestedId
        ? allLists.filter(l => l.id === requestedId && due(l, now))
        : allLists.filter(l => due(l, now))
      if (!candidates.length) {
        return { refreshed: 0, added: 0, due_lists: [] }
      }
      const settings = target.settings()
      const maxPosts = Math.min(100, Math.max(1, settings.maxPostsPerTick))
      const suppliedPosts = Array.isArray(args.posts) ? args.posts : undefined
      if (!suppliedPosts && !target.canSearch()) {
        return {
          refreshed: 0,
          added: 0,
          needs_lookup: true,
          max_calls_per_list: 5,
          max_posts_per_tick: maxPosts,
          due_lists: candidates.map(l => ({ id: l.id, name: l.name, queries: l.queries.slice(0, 5) })),
        }
      }
      let queueRaw = beforeQueue
      let currentListsRaw = beforeLists
      let currentLists = allLists
      let refreshed = 0
      let totalAdded = 0
      for (const list of candidates) {
        check()
        const lease = target.beginTick(directory, list)
        try {
          let collected: OutreachItem[]
          if (suppliedPosts) {
            if (!requestedId && candidates.length > 1) throw new RelayError("invalid_request")
            const staged: OutreachItem[] = []
            const seen = new Set<string>()
            for (const raw of suppliedPosts) {
              if (staged.length >= maxPosts) break
              if (!isRecord(raw)) throw new RelayError("invalid_row")
              const url = typeof raw.post_url === "string" ? raw.post_url.trim() : ""
              const author = authorFromUrl(url)
              const postId = postID(url)
              const text = typeof raw.post_text === "string" ? raw.post_text.trim() : ""
              if (!author || !postId || !text || controls.test(text)) throw new RelayError("invalid_row")
              const handleArg = typeof raw.handle === "string" && raw.handle.trim() ? "@" + raw.handle.trim().replace(/^@/, "") : `@${author}`
              if (handleArg.toLowerCase() !== `@${author.toLowerCase()}`) throw new RelayError("invalid_row")
              const postDate = cleanPostDate(raw.post_date)
              if (raw.post_date !== undefined && !postDate) throw new RelayError("invalid_row")
              if (seen.has(postId)) continue
              seen.add(postId)
              const query = typeof raw.query === "string" && list.queries.includes(raw.query) ? raw.query : list.queries[0]
              const authorName = typeof raw.name === "string" && raw.name.trim() && !lineControls.test(raw.name.trim())
                ? raw.name.trim().slice(0, 100)
                : `@${author}`
              staged.push({
                id: postId,
                listId: list.id,
                name: authorName,
                handle: `@${author}`,
                postUrl: normalizeUrl(url, author, postId),
                postDate,
                originalPost: text,
                topic: [...text.replace(/\s+/g, " ").trim()].slice(0, 120).join(""),
                matchReason: `${list.name} · ${query}`,
                mode: "reply",
                status: "pending",
                originalReply: "",
                replyText: "",
                originalDm: "",
                dmText: "",
                notes: "",
              })
            }
            collected = visibleItems(staged, "all").slice(0, maxPosts)
          } else {
            try {
              collected = await collect(list, maxPosts, (query, pageLimit, cursor) => {
                check()
                if (!lease.current()) throw new RelayError("activity_conflict")
                return target.search(query, pageLimit, cursor, () => live() && member() && lease.current())
              })
            } catch (err) {
              const paused = currentLists.map(l => l.id === list.id ? { ...l, cadence: "off" as const } : l)
              const nextLists = { schemaVersion: 1, lists: paused }
              parseLists(JSON.stringify(nextLists))
              await io.write(listsPath, currentListsRaw, nextLists, () => live() && member()).catch(() => {})
              await target.notify(directory)
              throw err instanceof RelayError ? err : new RelayError("offline")
            }
          }
          check()
          if (!lease.current()) throw new RelayError("activity_conflict")
          const queue = openQueue(queueRaw, list.name, target.sender())
          const added = mergePosts(queue, collected)
          const stamped = new Date().toISOString()
          queue.updatedAt = stamped
          parseQueue(JSON.stringify(queue))
          queueRaw = await io.write(queuePath, queueRaw, queue, () => live() && member() && lease.current())
          const updatedList: XList = { ...list, lastTickedAt: stamped }
          currentLists = currentLists.map(l => l.id === list.id ? updatedList : l)
          const nextLists = { schemaVersion: 1, lists: currentLists }
          parseLists(JSON.stringify(nextLists))
          currentListsRaw = await io.write(listsPath, currentListsRaw, nextLists, () => live() && member())
          refreshed++
          totalAdded += added
        } finally {
          lease.finish()
        }
      }
      await target.notify(directory)
      return { refreshed, added: totalAdded, due_lists: candidates.map(l => l.id) }
    }

    throw new RelayError("missing_scope")
  }

  function remove(id: string) {
    pending.get(id)?.expiry.cancel()
    pending.delete(id)
  }

  function disconnect() {
    epoch++
    activeBridge = undefined
    for (const id of [...pending.keys()]) remove(id)
    const had = !!binding
    binding = ""
    if (had && !disposed && current()) {
      task.defer(() => { if (!disposed && !binding && current()) detached?.() })
    }
  }

  const listeners = bridges.map(b => b.Changed.Connect(() => {
    if (activeBridge?.handle === b || [...pending.values()].some(item => item.handle === b)) {
      disconnect()
    }
  }))
  const contribution = contracts.Provide("smore-x.tweety", {
    workspaceId,
    profile: campProfile,
    disconnect,
    pauseRoutines(ids: string[]) {
      if (!Array.isArray(ids)) return
      const clean = ids.filter((id): id is string => typeof id === "string" && id.length > 0).slice(0, 32)
      if (clean.length) pausedRoutines.set(routineScope, clean)
      else pausedRoutines.delete(routineScope)
    },
    resumedRoutines() {
      return [...(pausedRoutines.get(routineScope) ?? [])]
    },
    request(id: string) {
      const resolved = resolveBridge()
      if (disposed || !current() || !nonEmpty(id) || pending.has(id) || !resolved) return false
      if (activeBridge && (activeBridge.handle !== resolved.handle || activeBridge.generation !== resolved.generation)) {
        disconnect()
      }
      const { handle: bridgeHandle, generation } = resolved
      activeBridge = { handle: bridgeHandle, generation }
      const deadline = Date.now() + 120000
      pending.set(id, { handle: bridgeHandle, generation, expiry: task.delay(120, () => remove(id)) })
      task.defer(async () => {
        const item = pending.get(id)
        const live = () => !disposed && current() && !!item && pending.get(id) === item &&
          (bridgeHandle.Generation?.() ?? 0) === generation && !!extractBridgeImpl(bridgeHandle.Get())
        if (!item || !live()) return
        try {
          const impl = extractBridgeImpl(bridgeHandle.Get())
          const call = impl ? takeCall(impl, id) : null
          if (!call) throw new RelayError("signed_out")
          const expectedSession = () => {
            const latest = extractBridgeImpl(bridgeHandle.Get())
            return (bridgeHandle.Generation?.() ?? 0) === generation && hasBridgeSession(latest, call.sessionId)
          }
          const value = await handle(call, live, deadline, expectedSession)
          if (live()) item.answer = JSON.stringify({ ok: true, value })
        } catch (e) {
          if (live()) item.answer = JSON.stringify({ ok: false, error: e instanceof RelayError ? e.code : "invalid_request" })
        }
      })
      return true
    },
    take(id: string) {
      const item = pending.get(id)
      if (!item?.answer || disposed || !current() || (item.handle.Generation?.() ?? 0) !== item.generation ||
          !extractBridgeImpl(item.handle.Get())) return null
      remove(id)
      return item.answer
    },
  })

  return {
    dispose() {
      disposed = true
      for (const listener of listeners) listener?.Disconnect()
      disconnect()
      contribution.Withdraw()
    },
  }
}

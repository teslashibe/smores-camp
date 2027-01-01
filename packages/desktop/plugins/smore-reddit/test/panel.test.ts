import { describe, expect, mock, test } from "bun:test"
import { blueprint } from "../blueprint"
import { Cache, checkingCaption, savedCaption } from "../core/cache"
import { chatArgs, chatTools, readTools, Relay, stageTools, virtualTools, type Target } from "../core/chat"
import { counts, emptyState, fromTab, pages, tabName, visible } from "../core/visible"
import { Debug } from "../core/debug"
import { Tokens } from "../core/tokens"
import type { Item } from "../core/types"

type Node = { kind: string; text?: string; props: Record<string, unknown>; children: Node[] }
const ui = new Proxy({}, { get: (_target, kind: string | symbol) => (props: unknown, children?: unknown) => ({
  kind: String(kind), ...(typeof props === "string" ? { text: props, props: (children ?? {}) as Record<string, unknown> } : { props: (props ?? {}) as Record<string, unknown> }),
  children: (Array.isArray(children) ? children : Array.isArray(props) && typeof props[0] === "object" ? props : []).filter((n: unknown) => !!n),
}) }) as unknown as UiLibrary
mock.module("@opencode/plugin", () => ({ default: { defineWindow: (setup: unknown) => setup } }))
mock.module("@opencode/ui", () => ({ default: ui }))
const { accountSession } = await import("../init")

function find(node: unknown, match: (node: Node) => boolean): Node | undefined {
  if (!node || typeof node !== "object") return undefined
  const item = node as Node
  if (match(item)) return item
  for (const child of item.children ?? []) {
    const hit = find(child, match)
    if (hit) return hit
  }
  return undefined
}
const findAll = (node: unknown, match: (node: Node) => boolean): Node[] => {
  const hits: Node[] = []
  const walk = (item: unknown) => {
    if (!item || typeof item !== "object") return
    if (match(item as Node)) hits.push(item as Node)
    for (const child of (item as Node).children ?? []) walk(child)
  }
  walk(node)
  return hits
}
const texts = (node: unknown) => findAll(node, n => n.kind === "text" && !!n.text).map(n => n.text)
const flush = () => new Promise(resolve => setTimeout(resolve, 0))
const handle = { cancel() {} } as unknown as TaskHandle
const taskStub = {
  signal: new AbortController().signal,
  spawn: (fn: () => unknown) => { void Promise.resolve().then(fn); return handle },
  defer: (fn: () => unknown) => { void Promise.resolve().then(fn); return handle },
  delay: (seconds: number, fn?: () => unknown) => { if (fn && seconds < 5) setTimeout(fn, seconds * 1000); return handle },
  wait: () => new Promise<number>(resolve => setTimeout(() => resolve(0), 0)),
  cancel() {},
}
globalThis.task = taskStub as unknown as TaskLibrary

function editor() {
  let value = ""
  const changed: ((text: string) => void)[] = []
  return {
    get value() { return value },
    Text: () => value,
    SetText(next: string) { value = next; for (const fn of changed) fn(next) },
    Focus() {}, Blur() {},
    Changed: { Connect: (fn: (text: string) => void) => { changed.push(fn); return { Disconnect() {} } } },
    KeyPressed: { Connect: () => ({ Disconnect() {} }) },
  } as unknown as Editor
}

function item(id: string, action: "post" | "reply", state: Item["state"], title = "", extra: Record<string, string> = {}): Item {
  return { id, title, body: "", context: "", state, timestamp: Date.parse("2026-12-31T10:00:00Z"),
    fields: { connectionId: "c1", sender: "ada", subreddit: "gardening", action, ...extra } }
}

describe("counted tabs", () => {
  test("the four views keep their order and the Post view is labelled Posts", () => {
    expect(pages.map(tabName)).toEqual(["Trends", "Posts", "Threads", "Settings"])
    expect(fromTab("Posts")).toBe("Post")
    expect(fromTab("Inbox")).toBeUndefined()
  })
  test("counts come from the data each view already loads", () => {
    const replies = [item("t1_a", "reply", "pending"), item("t1_b", "reply", "sent"), item("t1_c", "reply", "pending")]
    const drafts = [item("p1", "post", "pending"), item("p2", "post", "skipped")]
    expect(counts(replies, drafts)).toEqual({ Trends: 0, Post: 1, Threads: 2, Settings: 0 })
    expect(counts([], [])).toEqual({ Trends: 0, Post: 0, Threads: 0, Settings: 0 })
    expect(counts(replies, drafts).Post).toBe(1)
  })
})

describe("list rows", () => {
  const replies = [
    item("t1_a", "reply", "pending", "Reply to u/bob", { author: "bob" }),
    item("t1_b", "reply", "sent", "Reply to u/cyd", { author: "cyd" }),
    item("t1_c", "reply", "skipped", "Reply to u/dan", { author: "dan" }),
  ]
  test("the status filter narrows the rows", () => {
    expect(visible(replies, "New").map(i => i.id)).toEqual(["t1_a"])
    expect(visible(replies, "Replied").map(i => i.id)).toEqual(["t1_b"])
    expect(visible(replies, "Skipped").map(i => i.id)).toEqual(["t1_c"])
    expect(visible(replies, "All")).toHaveLength(3)
  })
  test("the search field filters the visible list by title, author and community", () => {
    expect(visible(replies, "All", "bob").map(i => i.id)).toEqual(["t1_a"])
    expect(visible(replies, "All", "GARDENING")).toHaveLength(3)
    expect(visible(replies, "New", "cyd")).toEqual([])
    expect(visible(replies, "All", "  ")).toHaveLength(3)
  })
  test("rows sort newest first", () => {
    const old = { ...replies[2], timestamp: 1 }
    expect(visible([old, replies[0]], "All").map(i => i.id)).toEqual(["t1_a", "t1_c"])
  })
  test("each empty view has a title and a note", () => {
    expect(emptyState("Threads", "", "New", true)).toEqual({ title: "No new comments", note: expect.any(String) })
    expect(emptyState("Posts", "", "All", true).title).toBe("No drafts yet")
    expect(emptyState("Posts", "roses", "All", true).title).toBe("No matching drafts")
    expect(emptyState("Threads", "roses", "New", true).title).toBe("No matching comments")
    for (const filter of ["New", "Replied", "Skipped", "All"] as const) {
      const state = emptyState("Threads", "", filter, true)
      expect(state.title.length).toBeGreaterThan(0)
      expect(state.note.length).toBeGreaterThan(0)
    }
  })
})

describe("saved data", () => {
  test("trends and posts show their last result with a caption until fresh data replaces it", () => {
    const cache = Cache<{ feed: string }>("work", "ada")
    expect(cache.saved("gardening")).toBeUndefined()
    cache.keep("gardening", { feed: "first" }, 1000)
    expect(cache.saved("gardening")).toEqual({ at: 1000, value: { feed: "first" } })
    cache.keep("gardening", { feed: "second" }, 2000)
    expect(cache.saved("gardening")).toEqual({ at: 2000, value: { feed: "second" } })
    expect(savedCaption).toBe("Showing saved data · Refresh for updates")
    expect(checkingCaption).toBe("Showing saved data · Checking for updates")
  })
  test("the cache is keyed by workspace and account and cleared on a workspace change", () => {
    const cache = Cache<number>("work", "ada")
    cache.keep("a", 1)
    expect(cache.rebind("work", "ada")).toBe(false)
    expect(cache.saved("a")?.value).toBe(1)
    expect(cache.rebind("other", "ada")).toBe(true)
    expect(cache.saved("a")).toBeUndefined()
    cache.keep("a", 2)
    expect(cache.rebind("other", "grace")).toBe(true)
    expect(cache.saved("a")).toBeUndefined()
    cache.keep("a", 3)
    cache.clear()
    expect(cache.saved("a")).toBeUndefined()
  })
  test("a failed refresh keeps the saved result and the cache stays bounded", () => {
    const cache = Cache<number>("work", "ada", 2)
    cache.keep("a", 1)
    cache.keep("b", 2)
    cache.keep("c", 3)
    expect(cache.saved("a")).toBeUndefined()
    expect([cache.saved("b")?.value, cache.saved("c")?.value]).toEqual([2, 3])
    cache.drop("b")
    expect(cache.saved("b")).toBeUndefined()
  })
})

describe("routines", () => {
  test("Rufus starts with a trend scan and a comment check, both off", () => {
    const jobs = blueprint.teammate!.jobs
    expect(jobs.map(j => j.id)).toEqual(["trend-scan", "comment-check"])
    expect(jobs.every(j => j.title && j.line && j.prompt && j.choices.length)).toBe(true)
  })
})

describe("chat relay", () => {
  test("the chat catalog exposes reads and staging tools and never a send", () => {
    expect(virtualTools.map(t => t.name)).toEqual([...stageTools])
    expect(readTools).toContain("smore_get_signals")
    expect(readTools).not.toContain("smore_submit_reddit_outreach")
    expect(chatTools.has("smore_submit_reddit_outreach")).toBe(false)
    expect(virtualTools.every(t => JSON.stringify(t.inputSchema).includes("idempotency_key") || t.name === "rufus_check_draft")).toBe(true)
  })
  test("a staged reply needs a tracked comment shape and a body", () => {
    const base = { subreddit: "gardening", post_fullname: "t3_abc123", comment_fullname: "t1_xyz", body: "Thanks!", idempotency_key: "chat-0001" }
    expect(chatArgs("rufus_stage_reply", base)).toEqual(base)
    expect(() => chatArgs("rufus_stage_reply", { ...base, comment_fullname: "nope" })).toThrow()
    expect(() => chatArgs("rufus_stage_reply", { ...base, body: "" })).toThrow()
    expect(() => chatArgs("rufus_stage_reply", { ...base, extra: "1" })).toThrow()
    expect(() => chatArgs("rufus_stage_reply", { ...base, idempotency_key: "short" })).toThrow()
    expect(() => chatArgs("rufus_stage_reply", { ...base, body: ["Thanks!"] })).toThrow()
    expect(() => chatArgs("rufus_stage_reply", { ...base, idempotency_key: 7 })).toThrow()
  })
  test("a staged post needs two to eight points and one to eight personal details", () => {
    const base = { subreddit: "gardening", topic: "How I fixed clay soil over three seasons", points: ["a fact", "another"],
      author_specifics: ["my own garden"], idempotency_key: "chat-0001" }
    expect(chatArgs("rufus_stage_post", base)).toEqual(base)
    expect(() => chatArgs("rufus_stage_post", { ...base, points: ["only one"] })).toThrow()
    expect(() => chatArgs("rufus_stage_post", { ...base, author_specifics: [] })).toThrow()
    expect(() => chatArgs("rufus_stage_post", { ...base, topic: "short" })).toThrow()
    expect(() => chatArgs("rufus_stage_post", { ...base, subreddit: "r/gardening" })).toThrow()
    expect(() => chatArgs("rufus_stage_post", { ...base, topic: 42 })).toThrow()
    expect(() => chatArgs("rufus_stage_post", { ...base, topic: { length: 400 } })).toThrow()
    expect(() => chatArgs("rufus_stage_post", { ...base, points: "a fact" })).toThrow()
    expect(() => chatArgs("rufus_stage_post", { ...base, points: ["a fact", 2] })).toThrow()
    expect(() => chatArgs("rufus_stage_post", { ...base, item_id: "x" })).toThrow()
  })
  test("read-only tools pass their arguments through unchanged and the watchlist takes add or remove lists", () => {
    const args = { subreddit: "gardening", q: "soil" }
    expect(chatArgs("smore_get_signals", args)).toBe(args)
    expect(() => chatArgs("smore_get_draft", { draft_id: "x", extra: true })).toThrow()
    expect(() => chatArgs("smore_get_draft", {})).toThrow()
    expect(() => chatArgs("smore_get_draft", { draft_id: ["x"] })).toThrow()
    expect(chatArgs("smore_set_watching", { add: ["gardening"] })).toEqual({ add: ["gardening"] })
    expect(chatArgs("smore_set_watching", { remove: ["gardening"] })).toEqual({ remove: ["gardening"] })
    expect(() => chatArgs("smore_set_watching", { action: "add", subreddit: "gardening" })).toThrow()
    expect(() => chatArgs("smore_set_watching", {})).toThrow()
    expect(() => chatArgs("smore_set_watching", { add: ["r/gardening"] })).toThrow()
  })
})

function harness(target?: Partial<Target>, local = true) {
  const calls: { name: string; args: Record<string, unknown> }[] = []
  const queued: Record<string, unknown>[] = []
  const events: string[] = []
  let provided: Record<string, (id: string) => unknown> | undefined
  const sessionId = "ses_camp_team_abc_rufus"
  const host = { take: (id: string) => queued.find(q => q.id === id) ?? null, session: () => sessionId }
  const contracts = {
    Use: () => ({ Generation: () => 1, Get: () => host, Changed: { Connect: () => ({ Disconnect() {} }) } }),
    Provide: (_name: string, api: Record<string, (id: string) => unknown>) => { provided = api; return { Withdraw() {} } },
  }
  const ctx = {
    GetService: (name: string) => name === "Contracts" ? contracts : name === "Sessions" ? { Get: () => undefined } : {},
  } as unknown as WindowContext
  const client = {
    tools: async () => [...readTools, "smore_submit_reddit_outreach", "smore_draft_reddit_post"].map(name => ({ name, inputSchema: { type: "object" } })),
    async call<T>(name: string, args: Record<string, unknown>) { calls.push({ name, args }); return { name, args } as T },
  }
  const relay = Relay(ctx, "work", client, () => true, "profile-1",
    async () => local ? {
      current: () => true,
      async stagePost(args) { events.push("post:" + args.subreddit + ":" + args.points.join("|") + ":" + args.key); return "post:1" },
      async stageReply(args) { events.push("reply:" + args.commentFullname + ":" + args.key); return args.commentFullname },
      async checkDraft(id) { return id === "t1_xyz" ? "ready" : "writing" },
      ...target,
    } : undefined, () => events.push("detached"), () => events.push("attached"))
  const request = (method: "tools/list" | "tools/call", params: Record<string, unknown> = {}, session = sessionId) => {
    const id = "req" + queued.length
    queued.push({ id, directory: "/work", sessionId: session, workspaceId: "work", method, params })
    if (provided?.request(id) !== true) return Promise.resolve(undefined)
    return new Promise(resolve => setTimeout(resolve, 0)).then(() => {
      const answer = provided?.take(id)
      return typeof answer === "string" ? JSON.parse(answer) as { ok: boolean; value?: unknown; error?: string } : undefined
    })
  }
  return { relay, request, calls, events, get provided() { return provided } }
}

describe("chat relay contract", () => {
  test("the catalog lists the read tools and the staged tools and narrows the watchlist schema", async () => {
    const h = harness()
    const listed = await h.request("tools/list")
    expect(listed?.ok).toBe(true)
    const tools = (listed?.value as { name: string; inputSchema: Record<string, unknown> }[])
    expect(tools.map(t => t.name).sort()).toEqual([...readTools, ...stageTools].sort())
    const watching = tools.find(t => t.name === "smore_set_watching")
    expect(Object.keys(watching!.inputSchema.properties as object).sort()).toEqual(["add", "remove"])
    expect(h.events).toEqual(["attached"])
    expect(await h.request("tools/call", {}, "ses_camp_team_other")).toEqual({ ok: false, error: "signed_out" })
  })
  test("staging tools reach the panel target and send nothing", async () => {
    const h = harness()
    expect((await h.request("tools/list"))?.ok).toBe(true)
    const post = await h.request("tools/call", { name: "rufus_stage_post", arguments: {
      subreddit: "gardening", topic: "How I fixed clay soil over three seasons", points: ["a fact", "another"],
      author_specifics: ["my own garden"], idempotency_key: "chat-0001",
    } })
    expect(post).toEqual({ ok: true, value: { staged: true, item_id: "post:1" } })
    expect(h.events[1]).toBe("post:gardening:a fact|another:chat-0001")
    const reply = await h.request("tools/call", { name: "rufus_stage_reply", arguments: {
      subreddit: "gardening", post_fullname: "t3_abc123", comment_fullname: "t1_xyz", body: "Thanks!", idempotency_key: "chat-0001",
    } })
    expect(reply).toEqual({ ok: true, value: { staged: true, item_id: "t1_xyz" } })
    const check = await h.request("tools/call", { name: "rufus_check_draft", arguments: { item_id: "t1_xyz" } })
    expect(check).toEqual({ ok: true, value: { item_id: "t1_xyz", state: "ready" } })
    const writing = await h.request("tools/call", { name: "rufus_check_draft", arguments: { item_id: "post:1" } })
    expect(writing).toEqual({ ok: true, value: { item_id: "post:1", state: "writing" } })
    expect(h.calls).toEqual([])
  })
  test("a read tool passes its checked arguments to S’more and a send tool is refused", async () => {
    const h = harness()
    await h.request("tools/list")
    const watched = await h.request("tools/call", { name: "smore_set_watching", arguments: { add: ["gardening"] } })
    expect(watched?.ok).toBe(true)
    expect(h.calls).toEqual([{ name: "smore_set_watching", args: { add: ["gardening"] } }])
    const refused = await h.request("tools/call", { name: "smore_submit_reddit_outreach", arguments: { rows: [] } })
    expect(refused).toEqual({ ok: false, error: "missing_scope" })
    const invalid = await h.request("tools/call", { name: "smore_set_watching", arguments: { action: "add" } })
    expect(invalid).toEqual({ ok: false, error: "invalid_response" })
  })
  test("staging needs the panel’s session and a disconnect tells the panel", async () => {
    const h = harness(undefined, false)
    expect((await h.request("tools/list"))?.ok).toBe(true)
    const staged = await h.request("tools/call", { name: "rufus_stage_reply", arguments: {
      subreddit: "gardening", post_fullname: "t3_abc123", comment_fullname: "t1_xyz", body: "Thanks!", idempotency_key: "chat-0001",
    } })
    expect(staged).toEqual({ ok: false, error: "connection_required" })
    const other = await h.request("tools/call", { name: "smore_get_signals", arguments: {} }, "ses_camp_team_other_rufus")
    expect(other).toEqual({ ok: false, error: "signed_out" })
    h.relay.dispose()
    expect(h.events).toEqual(["attached"])
  })
  test("the host relay dropping its contract tells the panel, and the next list binds again", async () => {
    const h = harness()
    await h.request("tools/list")
    h.provided!.disconnect!("")
    await flush()
    expect(h.events).toEqual(["attached", "detached"])
    const refused = await h.request("tools/call", { name: "smore_get_signals", arguments: {} })
    expect(refused).toEqual({ ok: false, error: "signed_out" })
    expect((await h.request("tools/list"))?.ok).toBe(true)
    expect(h.events).toEqual(["attached", "detached", "attached"])
    h.relay.dispose()
  })
})

describe("debug toolbar", () => {
  const source = ["function posts(c, split) {", "function draftRow(item) {", "  return item", "}"].join("\n")
  function harness() {
    const quotes: { label: string; source: string; text: string }[] = []
    const services: Record<string, unknown> = {
      Sessions: { Routed: () => ({ id: "ses1", directory: "/work", serverId: "local" }) },
      Layout: { PanelState: () => "visible" },
      Workspace: { ReadFileAsync: async (path: string) => ({ text: path.endsWith("plugin.toml") ? 'id = "smore-reddit"' : source }) },
      Composer: { Active: () => true, Directory: () => "/work", Quotable: () => true, AttachQuote: (quote: typeof quotes[number]) => quotes.push(quote), Focus() {} },
    }
    const pen = editor()
    const ctx = { GetService: (name: string) => services[name], CreateEditor: () => pen } as unknown as WindowContext
    const debug = Debug(ctx, ui, { directory: "/work", id: "ses1" }, () => true, () => {}, async () => {})
    const view = { dark: false, Memo: (_key: string, _version: unknown, build: () => UiNode) => build() } as unknown as View
    const props = { width: 864, height: 600, active: true } as PanelProps
    const t = Tokens(false)
    const render = (page: "Post" | "Settings" = "Post") => debug.view(view, t, props, page, undefined, false)
    return { debug, render, quotes, comment: pen }
  }
  test("the Debug button opens the toolbar and Comment attaches the quote to the current chat", async () => {
    const h = harness()
    const closed = h.render()
    expect(closed.bar).toBeNull()
    expect(closed.toggle).toBeDefined()
    ;(closed.toggle!.props.onPress as () => void)()
    const open = h.render()
    expect(open.toggle).toBeNull()
    expect(find(open.bar, n => n.kind === "button" && n.props.key === "comment")).toBeDefined()
    const comment = find(open.bar, n => n.props.key === "comment")!
    ;(comment.props.onPress as () => void)()
    const picking = h.render()
    expect(picking.pick).toBeDefined()
    expect(find(picking.bar, n => n.props.key === "add-comment")).toBeDefined()
    expect(texts(picking.bar).join(" ")).toContain("Pick a control or drag over the panel")
    h.comment.SetText("Check the radius here")
    ;(find(h.render().bar, n => n.props.key === "add-comment")!.props.onPress as () => void)()
    await flush()
    await flush()
    expect(h.quotes).toHaveLength(1)
    expect(h.quotes[0].text).toContain("Check the radius here")
    expect(h.quotes[0].text).toContain("gui/init.ts:1")
    expect(h.quotes[0].label).toContain("Posts")
    const after = h.render()
    expect(find(after.bar, n => n.props.key === "add-comment")).toBeUndefined()
    expect(find(after.bar, n => n.props.key === "comment")).toBeDefined()
  })
  test("picking a control resolves its place in the plugin source and the Posts tab maps to the posts view", async () => {
    const h = harness()
    ;(h.render().toggle!.props.onPress as () => void)()
    ;(find(h.render().bar, n => n.props.key === "comment")!.props.onPress as () => void)()
    const picking = h.render()
    picking.pick!("Draft row", "function draftRow(")
    await flush()
    h.comment.SetText("Here")
    ;(find(h.render().bar, n => n.props.key === "add-comment")!.props.onPress as () => void)()
    await flush()
    await flush()
    expect(h.quotes[0].source).toContain("gui/init.ts · Posts")
    expect(h.quotes[0].label).toBe("Draft row")
    expect(h.quotes[0].text).toContain("gui/init.ts:2")
  })
})

describe("panel", () => {
  const track: Item = { id: "t3_abc123", title: "My post", body: "", context: "", state: "pending", timestamp: 1,
    fields: { connectionId: "c1", sender: "ada1", subreddit: "gardening", action: "track", postFullname: "t3_abc123" } }
  function harness(count = 2, saved: Item[] = [track], respond?: (name: string) => unknown) {
    const calls: { name: string; args: Record<string, unknown> }[] = []
    const reloaded: unknown[] = []
    const captions: string[] = []
    let redraws = 0
    const files: Record<string, unknown> = {
      "lists": { settings: {}, sources: [] }, "queue": saved, "voice": [],
    }
    const disk = {
      StatAsync: async (path: string) => ({ exists: path.slice(".opencode/smore-reddit-".length, -5) in files }),
      ReadFileAsync: async (path: string) => {
        const kind = path.slice(".opencode/smore-reddit-".length, -5)
        return { text: JSON.stringify({ version: 1, sessions: { key: files[kind] } }) }
      },
      WriteFileAsync: async (path: string, content: string) => {
        files[path.slice(".opencode/smore-reddit-".length, -5)] = JSON.parse(content).sessions.key
        return { ok: true }
      },
    }
    const services: Record<string, unknown> = {
      Workspace: disk,
      Dialog: { PromptAsync: async () => "gardening", SelectAsync: async () => null, ConfirmAsync: async () => false },
      Layout: { PanelState: () => "visible" },
      System: { RandomId: () => "rnd" + Math.random().toString(36).slice(2, 8) },
      Audio: {}, Server: {},
    }
    const ctx = {
      GetService: (name: string) => services[name], CreateEditor: editor,
      CreateSignal: () => ({ Connect: () => ({ Disconnect() {} }), Fire() {} }),
    } as unknown as WindowContext
    const client = {
      tools: async () => [],
      async call<T>(name: string, args: Record<string, unknown>) {
        calls.push({ name, args })
        if (!respond) throw new Error("offline")
        return respond(name) as T
      },
    }
    const choices = Array.from({ length: count }, (_, i) => ({ connectionId: "c" + (i + 1), sender: "ada" + (i + 1) }))
    const view = { dark: false } as unknown as View
    const props = { width: 864, height: 600, active: true } as PanelProps
    const render = () => session.content(view, props, false, null, null)
    const caption = () => find(render(), n => n.kind === "text" && typeof n.text === "string" && n.text.startsWith("Showing saved data"))
    const session = accountSession(ctx, client, { id: "work" }, { directory: "/work", id: "ses1" }, "key", { connectionId: "c1", sender: "ada1" },
      () => choices, () => true, () => { redraws++; const found = caption(); if (found) captions.push(found.text!) }, next => reloaded.push(next))
    const renderPage = (page?: "Trends" | "Post" | "Threads" | "Settings") => {
      if (page) {
        const tab = find(session.content(view, props, false, null, null), n => n.props.role === "tab" && n.props.key === `tab-${tabName(page)}`)
        ;(tab!.props.onPress as () => void)()
      }
      return session.content(view, props, false, null, null)
    }
    return { session, render: renderPage, caption, captions, calls, choices, reloaded, get redraws() { return redraws },
      notice: (page?: "Trends" | "Post" | "Threads" | "Settings") => texts(find(renderPage(page), n => n.props.role === "status")) }
  }
  test("the four views are counted tabs and the account picker is inline outside Settings", async () => {
    const h = harness()
    await h.session.load()
    const trends = h.render()
    const tabs = findAll(trends, n => n.props.role === "tab")
    expect(tabs.map(n => n.props.label)).toEqual(["Trends", "Posts", "Threads", "Settings"])
    expect(findAll(trends, n => n.kind === "field" && n.props.key === "search")).toHaveLength(0)
    const picker = find(trends, n => n.kind === "select" && n.props.key === "account-select")
    expect(picker).toBeDefined()
    expect(picker!.props.w).not.toBe("full")
    expect((picker!.props.options as { label: string }[]).map(o => o.label)).toEqual(["u/ada1", "u/ada2"])
    ;(picker!.props.onChange as (event: { value: string }) => void)({ value: "c2" })
    expect(h.reloaded).toEqual([{ connectionId: "c2", sender: "ada2" }])
    const settings = h.render("Settings")
    const selects = findAll(settings, n => n.kind === "select" && n.props.key === "account-select")
    expect(selects).toHaveLength(1)
    expect(selects[0].props.w).toBe("full")
    expect(h.session.page).toBe("Settings")
    const single = harness(1)
    await single.session.load()
    expect(find(single.render(), n => n.kind === "select" && n.props.key === "account-select")).toBeUndefined()
  })
  test("threads show counted rows with avatars and empty states carry a title and a note", async () => {
    const h = harness()
    await h.session.load()
    const empty = h.render("Threads")
    expect(find(empty, n => n.props.key === "search")).toBeDefined()
    const blank = find(empty, n => n.props.key === "empty")
    expect(texts(blank).length).toBeGreaterThanOrEqual(2)
    expect(texts(blank)[0].length).toBeGreaterThan(0)
    const staged = await h.session.target().stageReply({ postFullname: "t3_abc123", commentFullname: "t1_xyz", subreddit: "gardening", body: "Thanks!", key: "chat-0001" })
    expect(staged).toBe("t1_xyz")
    expect(h.redraws).toBeGreaterThan(0)
    const threads = h.render("Threads")
    expect(find(threads, n => n.props.role === "tab" && n.props.key === "tab-Threads")!.props.label).toBe("Threads (1)")
    const row = find(threads, n => n.props.key === "comment:t1_xyz")
    expect(row).toBeDefined()
    expect(row!.props.role).toBe("button")
    const avatar = find(row, n => n.kind === "col" && n.props.w === 24 && n.props.h === 24)
    expect(texts(avatar)).toEqual(["C"])
    expect(find(row, n => n.kind === "icon")).toBeDefined()
    expect(findAll(threads, n => n.props.key === "empty")).toHaveLength(0)
    ;(row!.props.onPress as () => void)()
    expect(h.session.page).toBe("Threads")
    await expect(h.session.target().stageReply({ postFullname: "t3_zzz", commentFullname: "t1_q", subreddit: "gardening", body: "x", key: "chat-0002" }))
      .rejects.toThrow()
    expect(await h.session.target().checkDraft("t1_xyz")).toBe("ready")
    expect(await h.session.target().checkDraft("missing")).toBe("")
  })
  test("a staged post appears as a draft row with an avatar, counts on the Posts tab and keeps its chat state", async () => {
    const h = harness()
    await h.session.load()
    const id = await h.session.target().stagePost({ subreddit: "gardening", topic: "Clay soil over three seasons", points: ["a", "b"], authorSpecifics: ["c"], key: "chat-0001" })
    const posts = h.render("Post")
    expect(find(posts, n => n.props.role === "tab" && n.props.key === "tab-Posts")!.props.label).toBe("Posts (1)")
    const row = find(posts, n => n.props.key === `draft:${id}`)
    expect(row).toBeDefined()
    expect(find(row, n => n.kind === "col" && n.props.w === 32 && n.props.h === 32)).toBeDefined()
    expect(find(row, n => n.kind === "icon" && n.text === "arrow-right")).toBeDefined()
    expect(await h.session.target().checkDraft(id)).toBe("writing")
    await flush()
    await flush()
    expect(await h.session.target().checkDraft(id)).toBe("failed")
    expect(h.calls.some(c => c.name === "smore_get_top_posts")).toBe(true)
    expect(h.notice("Post")).toContain("Couldn’t verify this result. Check the account and try again.")
    const search = find(posts, n => n.kind === "field" && n.props.key === "search")!.props.editor as Editor
    search.SetText("nothing matches this")
    expect(texts(find(h.render(), n => n.props.key === "empty"))[0]).toBe("No matching drafts")
    expect(find(h.render(), n => n.props.key === `draft:${id}`)).toBeUndefined()
    search.SetText("")
    expect(find(h.render(), n => n.props.key === `draft:${id}`)).toBeDefined()
    ;(row!.props.onPress as () => void)()
    await flush()
    expect(h.session.page).toBe("Post")
    expect(find(h.render(), n => n.kind === "button" && n.props.key === `draft:${id}` && n.props.text === "Draft with Ember")).toBeDefined()
  })
  test("a refresh shows the saved trends with a caption while checking and keeps them when part of the refresh fails", async () => {
    const trend = { key: "gardening", name: "gardening", stage: "ready", status: "quiet", eta_seconds: null, delayed: false }
    const signals = { schema_version: 1, summary: { sub: "gardening", built_at: "Dec 31", terms: [] } }
    const h = harness(2, [track], name => {
      if (name === "smore_get_watching") return { schema_version: 1, limit: 10, view: "full", subreddits: [trend] }
      if (name === "smore_get_signals") return signals
      if (name === "smore_get_pain_points") return { schema_version: 1, pain_points: [] }
      if (name === "smore_get_solution_requests") return { schema_version: 1, solution_requests: [] }
      throw new Error("offline")
    })
    await h.session.load()
    const press = (text: string) => (find(h.render(), n => n.kind === "button" && n.props.text === text)!.props.onPress as () => void)()
    press("Load watched")
    await flush()
    expect(find(h.render(), n => n.kind === "button" && n.props.text === "Browse")).toBeDefined()
    press("Browse")
    await flush()
    await flush()
    expect(h.caption()?.text).toContain(savedCaption)
    expect(texts(h.render()).join(" ")).toContain("Trends updated Dec 31")
    expect(h.notice()).toContain("Couldn’t verify this result. Check the account and try again.")
    expect(h.captions.every(c => c.includes(savedCaption))).toBe(true)
    press("Refresh trends")
    await flush()
    await flush()
    expect(h.caption()?.text).toContain(savedCaption)
    expect(h.captions.some(c => c.includes(checkingCaption))).toBe(true)
    expect(texts(h.render()).join(" ")).toContain("Trends updated Dec 31")
    expect(h.calls.filter(c => c.name === "smore_get_signals")).toHaveLength(2)
  })
})

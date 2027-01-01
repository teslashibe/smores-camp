import { describe, expect, test } from "bun:test"
import { blueprint } from "../blueprint"
import { Cache, checkingCaption, savedCaption } from "../core/cache"
import { chatArgs, chatTools, readTools, stageTools, virtualTools } from "../core/chat"
import { counts, emptyState, fromTab, pages, tabName, visible } from "../core/visible"
import type { Item } from "../core/types"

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
    expect(counts(replies, drafts)).toEqual({ Trends: 0, Posts: 1, Threads: 2, Settings: 0 })
    expect(counts([], [])).toEqual({ Trends: 0, Posts: 0, Threads: 0, Settings: 0 })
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
    expect(emptyState("Posts", "roses", "All", true).title).toBe("No matching comments")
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
  })
  test("a staged post needs two to eight points and one to eight personal details", () => {
    const base = { subreddit: "gardening", topic: "How I fixed clay soil over three seasons", points: ["a fact", "another"],
      author_specifics: ["my own garden"], idempotency_key: "chat-0001" }
    expect(chatArgs("rufus_stage_post", base)).toEqual(base)
    expect(() => chatArgs("rufus_stage_post", { ...base, points: ["only one"] })).toThrow()
    expect(() => chatArgs("rufus_stage_post", { ...base, author_specifics: [] })).toThrow()
    expect(() => chatArgs("rufus_stage_post", { ...base, topic: "short" })).toThrow()
    expect(() => chatArgs("rufus_stage_post", { ...base, subreddit: "r/gardening" })).toThrow()
  })
  test("read-only tools pass their arguments through unchanged", () => {
    const args = { subreddit: "gardening", q: "soil" }
    expect(chatArgs("smore_get_signals", args)).toBe(args)
    expect(() => chatArgs("smore_get_draft", { draft_id: "x", extra: true })).toThrow()
    expect(() => chatArgs("smore_get_draft", {})).toThrow()
  })
})

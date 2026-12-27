import { test, expect } from "bun:test"
import { mkdtemp, mkdir, writeFile, symlink, rm, realpath } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createBoardBridge } from "../../bundled/camp-leader/board"
import { createWorkStore } from "../../bundled/camp-leader/work"
async function fixture() {
  const values = new Map<string, any>()
  let handlers: any
  let authorized = true
  const root = await mkdtemp(join(tmpdir(), "camp-board-"))
  await mkdir(join(root, "child"))
  const sessions: Record<string, any> = {
    leader: { location: { directory: root } },
    child: { parentID: "owner", location: { directory: join(root, "child") } },
  }
  const storage = {
    get: async (key: string) => structuredClone(values.get(key)),
    set: async (key: string, value: any) => {
      values.set(key, structuredClone(value))
    },
    remove: async (key: string) => {
      values.delete(key)
    },
    scan: async ({ prefix, after, limit = 100 }: any) => {
      const keys = [...values.keys()].filter((key) => key.startsWith(prefix) && (!after || key > after)).sort()
      return {
        entries: keys.slice(0, limit).map((key) => ({ key, value: structuredClone(values.get(key)) })),
        next: keys.length > limit ? keys[limit - 1] : undefined,
      }
    },
  }
  const ctx: any = {
    storage,
    session: { get: async ({ sessionID }: any) => sessions[sessionID] },
    rpc: {
      register: async (_: any, input: any) => {
        handlers = input
        return { dispose: async () => {}, events: { emit: async () => {} } }
      },
    },
  }
  await createBoardBridge(ctx, {
    binding: async (id) =>
      authorized && id === "leader" ? { scope: "owner/workspace", rootSessionID: id } : undefined,
  })
  const store = createWorkStore(storage, "owner/workspace")
  const work = await store.create({
    memberId: "scout",
    ownerSessionId: "owner",
    childSessionId: "child",
    attemptId: "attempt",
    origin: { kind: "direct", key: "first" },
  })
  return {
    handlers,
    store,
    work,
    values,
    root,
    sessions,
    revoke: () => {
      authorized = false
    },
    input: { scope: "owner/workspace", rootSessionID: "leader" },
    cleanup: () => rm(root, { recursive: true, force: true }),
  }
}
test("board reads scoped durable IDs and paginates two jobs from one teammate", async () => {
  const f = await fixture()
  try {
    await f.store.create({
      memberId: "scout",
      ownerSessionId: "owner",
      childSessionId: "child",
      attemptId: "another",
      origin: { kind: "direct", key: "second" },
    })
    const page = await f.handlers.list({ ...f.input, limit: 1 })
    expect(page.items).toHaveLength(2)
    expect(page.next).toBeTruthy()
    const next = await f.handlers.list({ ...f.input, cursor: page.next })
    expect(next.items).toHaveLength(2)
    expect(next.next).toBeNull()
    const opened = await f.handlers.open({ ...f.input, workId: f.work.id })
    expect(opened.available).toBe(true)
    expect(opened).not.toHaveProperty("messageId")
    expect(new Set(next.items.map((item: any) => item.id)).size).toBe(2)
    expect((await f.handlers.list({ ...f.input, scope: "other-owner" })).available).toBe(false)
    await expect(f.handlers.list({ ...f.input, cursor: "camp/work/other/index" })).rejects.toThrow()
    f.revoke()
    expect((await f.handlers.open({ ...f.input, workId: f.work.id })).available).toBe(false)
  } finally {
    await f.cleanup()
  }
})
test("exact child and canonical file paths reject missing files, URLs and escaping symlinks", async () => {
  const f = await fixture()
  try {
    const recordKey = [...f.values.keys()].find((key) => key.includes("/record/"))!
    const record = f.values.get(recordKey)
    record.result = { verified: true, kind: "file", path: "answer.txt", messageId: "answer-message" }
    f.values.set(recordKey, record)
    await writeFile(join(f.root, "child", "answer.txt"), "synthetic")
    const open = () => f.handlers.open({ ...f.input, workId: f.work.id, result: true })
    expect(await open()).toMatchObject({
      sessionId: "child",
      messageId: "answer-message",
      path: await realpath(join(f.root, "child", "answer.txt")),
    })
    await rm(join(f.root, "child", "answer.txt"))
    expect(await open()).toMatchObject({ sessionId: "child", messageId: "answer-message", reason: expect.any(String) })
    await writeFile(join(f.root, "outside.txt"), "synthetic")
    await symlink(join(f.root, "outside.txt"), join(f.root, "child", "answer.txt"))
    expect((await open()).path).toBeUndefined()
    record.result.path = "https://outside.example/file"
    f.values.set(recordKey, record)
    expect((await open()).path).toBeUndefined()
    f.sessions.child.parentID = "foreign-root"
    expect((await open()).available).toBe(false)
  } finally {
    await f.cleanup()
  }
})

test("unverified native work remains visible when newer jobs fill the page", async () => {
  const f = await fixture()
  try {
    await f.store.apply({ workId: f.work.id, attemptId: f.work.attemptId, childSessionId: f.work.childSessionId,
      type: "reported", report: "Awaiting verification", sequence: f.work.lastSequence + 1, eventId: "native", at: Date.now() })
    for (const key of ["newer", "latest"]) {
      const later = await f.store.create({ memberId: "scout", ownerSessionId: "owner", attemptId: key, origin: { kind: "direct", key } })
      await f.store.apply({ workId: later.id, attemptId: key, eventId: key, type: "rejected", sequence: 1, at: Date.now() + 2 })
    }
    const page = await f.handlers.list({ ...f.input, limit: 1 })
    expect(page.items.filter((item: any) => item.id === f.work.id && item.state === "verifying")).toHaveLength(1)
  } finally { await f.cleanup() }
})

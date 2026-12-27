import { expect, test } from "bun:test"
import { mkdtemp, mkdir, writeFile, symlink, link, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { installTeamJobs, permitted, workerTools } from "../../bundled/camp-leader/team-jobs"
import type { DispatchRequest } from "../../bundled/camp-leader/dispatch"

test("new member conversations route real prompts and automation once per input, ignoring receipts and child sessions", async () => {
  const hooks = new Map<string, (arg: any) => Promise<void>>()
  const calls: any[] = []
  async function hook(name: string, callback: (arg: any) => Promise<void>) {
    hooks.set(name, callback)
    return { async dispose() { hooks.delete(name) } }
  }
  const ctx: any = {
    tool: { hook },
    session: { hook, get: async ({ sessionID }: any) => ({
      id: sessionID, metadata: { campTeam: "new-member" }, parentID: sessionID === "child" ? "owner" : undefined,
    }) },
  }
  const reg = await installTeamJobs(ctx, { direct: async request => {
    calls.push(request)
    return { id: "work-" + request.key, childSessionId: "worker" }
  } })
  const prompt: any = { sessionID: "owner", messageID: "msg_1", prompt: {} }
  await hooks.get("prompt")!(prompt)
  const turn: any = { sessionID: "owner", tools: { edit: {} }, system: [], messages: [
    { id: "msg_1", role: "user", content: [{ type: "text", text: "Review the example" }], metadata: prompt.metadata },
    { id: "msg_2", role: "user", content: [{ type: "text", text: "Progress" }], metadata: { campWorkId: "saved", campDirect: "msg_2" } },
    { id: "msg_job_2", role: "user", content: [{ type: "text", text: "Check" }], metadata: { source: "automation", automation: { id: "job", run: 2, trigger: "manual", dueAt: 42 } } },
  ] }
  await hooks.get("context")!(turn)
  expect(calls.map(c => c.key)).toEqual(["msg_1", "msg_job_2"])
  expect(calls[0].memberId).toBe("new-member")
  expect(calls[1].automation.trigger).toBe("manual")
  expect(turn.tools).toEqual({})
  expect(turn.messages[0].content[0].text).toContain("work-msg_1")
  await expect(hooks.get("execute.before")!({ sessionID: "owner" })).rejects.toThrow()
  await hooks.get("context")!({ ...turn, sessionID: "child" })
  expect(calls).toHaveLength(2)
  await reg.dispose()
  expect(hooks.size).toBe(0)
})

test("local child access follows the reviewed worktree and role, even after a file is replaced", async () => {
  const root = await mkdtemp(join(tmpdir(), "camp-admission-"))
  try {
    await mkdir(join(root, "src"))
    await writeFile(join(root, "src/a"), "example")
    await writeFile(join(root, "private"), "fixture")
    const request: DispatchRequest = {
      scope: "s", memberId: "rivet", ownerSessionId: "owner", brief: "Review the example",
      origin: { kind: "leader", key: "a" }, parentWorkId: "parent", directory: root,
      permissions: { read: ["src"], write: ["src/a"] }, role: "worker", operation: { mode: "local" },
    }
    expect(await permitted(request, "read", { path: "src/a" })).toBe(true)
    expect(await permitted(request, "edit", { path: "src/a" })).toBe(true)
    expect(await permitted(request, "write", { path: "src/b" })).toBe(false)
    expect(await permitted({ ...request, role: "reviewer" }, "edit", { path: "src/a" })).toBe(false)
    expect(await permitted(request, "read", { path: "src/../private" })).toBe(false)
    const tree = { ...request, task: JSON.stringify({ role: "implementer", files: ["src/"] }), permissions: { read: [], write: ["src"] } }
    expect(await permitted(tree, "write", { path: "src/new" })).toBe(true)
    expect(await permitted(tree, "write", { path: "src/.git/config" })).toBe(false)
    expect(await permitted(tree, "write", { path: "src-extra" })).toBe(false)
    await rm(join(root, "src/a"))
    await symlink("../private", join(root, "src/a"))
    await link(join(root, "private"), join(root, "src/b"))
    expect(await permitted(request, "edit", { path: "src/a" })).toBe(false)
    expect(await permitted(request, "read", { path: "src/b" })).toBe(false)
    expect(workerTools({ ...request, operation: { mode: "cloud" } })).toEqual([])
    expect(workerTools({ ...request, operation: { mode: "deterministic" } })).toEqual([])
  } finally { await rm(root, { recursive: true, force: true }) }
})

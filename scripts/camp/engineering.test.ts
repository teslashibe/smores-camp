import { expect, test, setDefaultTimeout } from "bun:test"
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, existsSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawn, spawnSync } from "node:child_process"
import vm from "node:vm"
import {
  createEngineeringService,
  engineeringTaskId,
  type EngineeringAdmission,
  type WorkerRef,
} from "../../bundled/camp-leader/engineering"
import { createWorkStore, type Work, type WorkStorage } from "../../bundled/camp-leader/work"
setDefaultTimeout(60000)

class Storage implements WorkStorage {
  values = new Map<string, any>()
  async get(key: string) {
    return structuredClone(this.values.get(key))
  }
  async set(key: string, value: any) {
    this.values.set(key, structuredClone(value))
  }
  async remove(key: string) {
    this.values.delete(key)
  }
  async scan({ prefix, after, limit = 100 }: any) {
    const keys = [...this.values.keys()].filter((key) => key.startsWith(prefix) && (!after || key > after)).sort()
    const selected = keys.slice(0, limit)
    return {
      entries: selected.map((key) => ({ key, value: structuredClone(this.values.get(key)) })),
      next: keys.length > limit ? selected.at(-1) : undefined,
    }
  }
}
function signal() {
  const handlers: any[] = []
  return {
    Connect(fn: any) {
      handlers.push(fn)
    },
    Fire(...args: any[]) {
      for (const fn of handlers) fn(...args)
    },
  }
}
function git(repo: string, ...args: string[]) {
  const result = spawnSync("git", ["-c", "core.hooksPath=/dev/null", "-C", repo, ...args], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
  })
  if (result.status) throw new Error(result.stderr)
  return result.stdout.trim()
}
async function fixture(slow = false) {
  const root = mkdtempSync(join(tmpdir(), "camp-engineering-")),
    repo = join(root, "repo"),
    profile = join(root, "profile")
  mkdirSync(repo)
  mkdirSync(profile)
  git(repo, "init", "-b", "main")
  git(repo, "config", "user.name", "Fixture")
  git(repo, "config", "user.email", "fixture@example.com")
  writeFileSync(join(repo, "hello.txt"), "before\n")
  writeFileSync(join(repo, "notes.txt"), "original\n")
  writeFileSync(join(repo, ".gitignore"), "*.flag\n")
  writeFileSync(
    join(repo, "check.cjs"),
    `const fs=require('node:fs'); if(fs.readFileSync('hello.txt','utf8')!=='after\\n')process.exit(2); ${slow ? "fs.writeFileSync('started.flag','yes');setTimeout(()=>fs.writeFileSync('finished.flag','yes'),800)" : "console.log('fixture passed')"}`,
  )
  git(repo, "add", ".")
  git(repo, "commit", "-m", "fixture")
  writeFileSync(join(repo, "notes.txt"), "unrelated dirty bytes\n")
  writeFileSync(join(repo, "untracked.txt"), "keep these bytes\n")
  const original = {
    head: git(repo, "rev-parse", "HEAD"),
    index: readFileSync(join(repo, ".git/index")),
    hello: readFileSync(join(repo, "hello.txt")),
    notes: readFileSync(join(repo, "notes.txt")),
    untracked: readFileSync(join(repo, "untracked.txt")),
  }
  const scope = "profile/server/workspace",
    values = new Map<string, any>()
  const Store = {
    Value(key: string, initial: any) {
      if (!values.has(key)) values.set(key, structuredClone(initial))
      return {
        Get: () => structuredClone(values.get(key)),
        Set: (value: any) => values.set(key, structuredClone(value)),
      }
    },
  }
  let processCalls = 0
  const Process = {
    RunAsync: async (spec: any) => {
      processCalls++
      const result = spawnSync("python3", spec.args, {
        input: spec.stdin,
        encoding: "utf8",
        env: { PATH: process.env.PATH, RUNE_DIRS_ROOT: profile },
        timeout: spec.timeout * 1000,
      })
      return { ok: result.status === 0, stdout: result.stdout, stderr: result.stderr }
    },
    Spawn: (spec: any) => {
      processCalls++
      const child = spawn("python3", spec.args, {
        env: { PATH: process.env.PATH, RUNE_DIRS_ROOT: profile },
        stdio: ["pipe", "pipe", "pipe"],
      })
      const Output = signal(),
        Exited = signal()
      let running = true,
        killed = false
      child.stdout.on("data", (text) => Output.Fire("stdout", String(text)))
      child.stderr.on("data", (text) => Output.Fire("stderr", String(text)))
      child.on("close", (code) => {
        running = false
        Exited.Fire({ code, killed })
      })
      child.stdin.end(spec.stdin)
      return {
        Output,
        Exited,
        Running: () => running,
        Kill() {
          killed = true
          child.kill("SIGTERM")
        },
      }
    },
  }
  const module = { exports: {} as any }
  vm.runInNewContext(
    "(function(module,exports,task){" +
      readFileSync(new URL("../../packages/desktop/plugins/smore-openwork/rivet_local.js", import.meta.url), "utf8") +
      "\n})",
  )(module, module.exports, { defer: queueMicrotask })
  const local = module.exports.create(
    { GetService: (key: string) => (({ Process, Store }) as any)[key] },
    { scope: () => scope },
  )
  const storage = new Storage(),
    work = createWorkStore(storage, scope)
  const parent = await work.create({
    id: "parent",
    memberId: "rivet",
    ownerSessionId: "leader",
    childSessionId: "rivet-task",
    attemptId: "parent-attempt",
    origin: { kind: "leader", key: "parent" },
  })
  await work.apply({
    workId: parent.id,
    attemptId: parent.attemptId,
    sequence: 1,
    eventId: "parent-start",
    type: "started",
    at: parent.createdAt + 1,
    source: { type: "session.execution.started", eventId: "parent-start", sessionId: "rivet-task" },
  })
  const origin = { kind: "direct" as const, key: "local-change" },
    taskId = engineeringTaskId(scope, origin)
  const spec = {
    taskId,
    repo,
    base: "HEAD",
    outcome: "Change hello to after",
    files: ["hello.txt"],
    checks: [{ id: "fixture", program: process.execPath, args: ["check.cjs"], timeout: 5 }],
    actions: ["read", "edit", "check"],
    budget: { maxWorkerRuns: 5, allowPaid: false },
  }
  const requests: EngineeringAdmission[] = []
  let count = 0
  const jobs = {
    async admit(request: EngineeringAdmission) {
      requests.push(request)
      count++
      const value = await work.create({
        memberId: "rivet",
        ownerSessionId: request.ownerSessionId,
        childSessionId: `worker-${count}`,
        attemptId: `attempt-${count}`,
        parentWorkId: request.parentWorkId,
        origin: request.origin,
      })
      return { id: value.id, attemptId: value.attemptId, childSessionId: value.childSessionId! }
    },
    async cancel(ref: WorkerRef) {
      const value = (await work.get(ref.id))!
      if (value.state === "queued") await started(value)
      const current = (await work.get(ref.id))!
      await work.apply({
        workId: current.id,
        attemptId: current.attemptId,
        sequence: current.lastSequence + 1,
        eventId: `stop-${count}`,
        type: "interrupted",
        at: Date.now() + 10,
        source: {
          type: "session.execution.interrupted",
          eventId: `stop-${count}`,
          sessionId: current.childSessionId!,
          after: current.startedEventId,
        },
      })
      return { ok: true }
    },
    async resume(request: EngineeringAdmission & WorkerRef) {
      count++
      const current = (await work.get(request.id))!
      const next = await work.apply({
        workId: current.id,
        attemptId: `attempt-${count}`,
        childSessionId: `worker-${count}`,
        sequence: current.lastSequence + 1,
        eventId: `retry-${count}`,
        type: "retry",
        at: Date.now() + 10,
      })
      return { id: next.id, attemptId: next.attemptId, childSessionId: next.childSessionId! }
    },
    async readResult(ref: WorkerRef) {
      return { messageId: (await work.get(ref.id))!.result!.messageId, text: '{"decision":"approve","findings":[]}' }
    },
  }
  async function started(value: Work) {
    return work.apply({
      workId: value.id,
      attemptId: value.attemptId,
      sequence: value.lastSequence + 1,
      eventId: `start-${value.childSessionId}`,
      type: "started",
      at: Date.now() + 1,
      source: {
        type: "session.execution.started",
        eventId: `start-${value.childSessionId}`,
        sessionId: value.childSessionId!,
      },
    })
  }
  async function complete(ref: WorkerRef) {
    let value = (await work.get(ref.id))!
    if (value.state === "queued") value = await started(value)
    return work.apply({
      workId: value.id,
      attemptId: value.attemptId,
      sequence: value.lastSequence + 1,
      eventId: `done-${value.childSessionId}`,
      type: "completed",
      at: Date.now() + 20,
      source: {
        type: "session.execution.succeeded",
        eventId: `done-${value.childSessionId}`,
        sessionId: value.childSessionId!,
        after: value.startedEventId,
      },
      result: { verified: true, kind: "answer", messageId: `message-${value.childSessionId}` },
    })
  }
  const service = createEngineeringService({ storage, scope, memberId: "rivet", local, jobs })
  const context = { sessionId: "rivet-task" }
  return {
    root,
    storage,
    nativeValues: values,
    scope,
    repo,
    local,
    service,
    spec,
    origin,
    context,
    requests,
    work,
    jobs,
    complete,
    calls: () => processCalls,
    async approve() {
      const approved = await local.approve(spec, async () => true)
      expect(approved.ok).toBe(true)
      return approved.approvalId as string
    },
    unchanged() {
      expect(git(repo, "rev-parse", "HEAD")).toBe(original.head)
      expect(readFileSync(join(repo, ".git/index"))).toEqual(original.index)
      expect(readFileSync(join(repo, "hello.txt"))).toEqual(original.hello)
      expect(readFileSync(join(repo, "notes.txt"))).toEqual(original.notes)
      expect(readFileSync(join(repo, "untracked.txt"))).toEqual(original.untracked)
    },
    cleanup() {
      rmSync(root, { recursive: true, force: true })
    },
  }
}

test("approved local engineering preserves a dirty original and records independent review evidence", async () => {
  const f = await fixture()
  try {
    const approvalId = await f.approve()
    const task = await f.service.start({ approvalId, parentWorkId: "parent", origin: f.origin }, f.context)
    expect(task.status).toBe("implementing")
    expect(f.requests).toHaveLength(1)
    expect(f.requests[0].permissions.some((rule) => rule.action === "shell" && rule.effect === "allow")).toBe(false)
    expect(f.requests[0].budget.allowPaid).toBe(false)
    writeFileSync(join(task.worktree!, "hello.txt"), "after\n")
    await f.complete(task.implementation!)
    const reviewing = (await f.service.advance(task.id, f.context))!
    expect(reviewing.status).toBe("reviewing")
    expect(f.requests).toHaveLength(2)
    expect(f.requests[1].permissions.some((rule) => rule.action === "edit" && rule.effect === "allow")).toBe(false)
    expect(readFileSync(reviewing.patch!.path, "utf8")).toContain("+after")
    expect(readFileSync(reviewing.checks[0].result.path, "utf8")).toContain("fixture passed")
    await f.complete(reviewing.review!)
    expect((await f.service.advance(task.id, f.context))!.status).toBe("done")
    f.unchanged()
  } finally {
    f.cleanup()
  }
})

test("a failed check resumes the same task, work card and checkout", async () => {
  const f = await fixture()
  try {
    const task = await f.service.start(
      { approvalId: await f.approve(), parentWorkId: "parent", origin: f.origin },
      f.context,
    )
    await f.complete(task.implementation!)
    const failed = (await f.service.advance(task.id, f.context))!
    expect(failed.status).toBe("checks-failed")
    const resumed = (await f.service.resume(task.id, f.context))!
    expect(resumed.implementation!.id).toBe(task.implementation!.id)
    expect(resumed.implementation!.attemptId).not.toBe(task.implementation!.attemptId)
    expect(resumed.worktree).toBe(task.worktree)
    writeFileSync(join(resumed.worktree!, "hello.txt"), "after\n")
    await f.complete(resumed.implementation!)
    expect((await f.service.advance(task.id, f.context))!.status).toBe("reviewing")
    f.unchanged()
  } finally {
    f.cleanup()
  }
})

test("approval, tracked-parent and budget gates run before local changes", async () => {
  const f = await fixture()
  try {
    const before = f.calls()
    expect((await f.local.approve(f.spec, async () => false)).ok).toBe(false)
    expect(
      (await f.local.approve({ ...f.spec, budget: { maxWorkerRuns: 0, allowPaid: false } }, async () => true)).ok,
    ).toBe(false)
    expect(f.calls()).toBe(before)
    const approvalId = await f.approve()
    const denied = await f.service.start(
      { approvalId, parentWorkId: "parent", origin: f.origin },
      { sessionId: "unrelated" },
    )
    expect(denied.status).toBe("needs-decision")
    expect(f.requests).toHaveLength(0)
    const task = await f.service.start({ approvalId, parentWorkId: "parent", origin: f.origin }, f.context)
    f.local.revoke(approvalId)
    expect((await f.service.advance(task.id, f.context))!.status).toBe("needs-decision")
    f.unchanged()
  } finally {
    f.cleanup()
  }
})

test("cancelling a selected check kills its child and keeps partial work for resume", async () => {
  const f = await fixture(true)
  try {
    const task = await f.service.start(
      { approvalId: await f.approve(), parentWorkId: "parent", origin: f.origin },
      f.context,
    )
    writeFileSync(join(task.worktree!, "hello.txt"), "after\n")
    await f.complete(task.implementation!)
    const advancing = f.service.advance(task.id, f.context)
    const until = Date.now() + 3000
    while (!existsSync(join(task.worktree!, "started.flag")) && Date.now() < until)
      await new Promise((resolve) => setTimeout(resolve, 20))
    expect(existsSync(join(task.worktree!, "started.flag"))).toBe(true)
    expect((await f.service.cancel(task.id, f.context))!.status).toBe("cancelled")
    expect((await advancing)!.status).toBe("cancelled")
    await new Promise((resolve) => setTimeout(resolve, 900))
    expect(existsSync(join(task.worktree!, "finished.flag"))).toBe(false)
    const resumed = (await f.service.resume(task.id, f.context))!
    expect(resumed.status).toBe("implementing")
    expect(resumed.implementation?.attemptId).not.toBe(task.implementation?.attemptId)
    expect((await f.work.get(resumed.implementation!.id))?.state).toBe("queued")
    expect(resumed.worktree).toBe(task.worktree)
    expect(readFileSync(join(task.worktree!, "hello.txt"), "utf8")).toBe("after\n")
    f.unchanged()
  } finally {
    f.cleanup()
  }
})

test("duplicate starts retain the worker and changes outside the native grant stop before review", async () => {
  const f = await fixture()
  try {
    const input = { approvalId: await f.approve(), parentWorkId: "parent", origin: f.origin }
    const task = await f.service.start(input, f.context)
    expect((await f.service.start(input, f.context)).implementation).toEqual(task.implementation)
    expect(f.requests.length).toBe(1)
    writeFileSync(join(task.worktree!, "notes.txt"), "outside the selected file\n")
    await f.complete(task.implementation!)
    const result = (await f.service.advance(task.id, f.context))!
    expect(result.status).toBe("needs-decision")
    expect(result.reason).toContain("exceed")
    expect(f.requests.length).toBe(1)
    f.unchanged()
  } finally {
    f.cleanup()
  }
})

test("an unbound review message cannot complete a checked engineering task", async () => {
  const f = await fixture()
  try {
    const task = await f.service.start(
      { approvalId: await f.approve(), parentWorkId: "parent", origin: f.origin },
      f.context,
    )
    writeFileSync(join(task.worktree!, "hello.txt"), "after\n")
    await f.complete(task.implementation!)
    const reviewed = (await f.service.advance(task.id, f.context))!
    await f.complete(reviewed.review!)
    f.jobs.readResult = async () => ({ messageId: "unrelated-message", text: '{"decision":"approve","findings":[]}' })
    const result = (await f.service.advance(task.id, f.context))!
    expect(result.status).toBe("needs-decision")
    expect(result.reason).toContain("source message")
    f.unchanged()
  } finally {
    f.cleanup()
  }
})

test("the coordinator and native grant adapter complete a synthetic worker and reviewer through the tracked contract", async () => {
  const f = await fixture()
  try {
    const values = new Map<string, any>()
    let authorization: any
    const module = { exports: {} as any }
    vm.runInNewContext(
      readFileSync(
        join(import.meta.dir, "../../packages/desktop/plugins/smore-openwork/rivet_engineering_jobs.js"),
        "utf8",
      ),
      { module, exports: module.exports, task: { defer: queueMicrotask } },
    )
    const nativeJobs = module.exports.install(
      {
        ctx: {
          GetService: () => ({
            Value: (key: string, initial: any) => ({
              Get: () => values.get(key) || initial,
              Set: (value: any) => values.set(key, value),
            }),
          }),
        },
        team: { roster: { scope: () => f.scope } },
        jobs: {
          register: (_name: string, value: any) => {
            authorization = value
          },
          admit: async (request: any) => {
            expect(await authorization.authorize(request, "admit")).toBe(true)
            expect(request.ownerSessionId).toBe("leader")
            return f.jobs.admit(request)
          },
          readResult: f.jobs.readResult,
        },
      },
      f.local,
    )
    const service = createEngineeringService({
      storage: f.storage,
      scope: f.scope,
      memberId: "rivet",
      local: f.local,
      jobs: nativeJobs,
    })
    const started = await service.start(
      { approvalId: await f.approve(), parentWorkId: "parent", origin: f.origin },
      f.context,
    )
    expect(started.status).toBe("implementing")
    writeFileSync(join(started.worktree!, "hello.txt"), "after\n")
    await f.complete(started.implementation!)
    const reviewing = (await service.advance(started.id, f.context))!
    expect(reviewing.status).toBe("reviewing")
    expect((f.requests[1] as any).permissions.write).toEqual([])
    await f.complete(reviewing.review!)
    expect((await service.advance(started.id, f.context))!.status).toBe("done")
    f.unchanged()
  } finally {
    f.cleanup()
  }
})

test("native verification rejects an existing nested symlink outside the approved checkout", async () => {
  const f = await fixture()
  try {
    const approvalId = await f.approve()
    const started = await f.service.start({ approvalId, parentWorkId: "parent", origin: f.origin }, f.context)
    mkdirSync(join(started.worktree!, "nested"))
    const outside = join(f.root, "outside-fixture.txt")
    writeFileSync(outside, "Synthetic outside bytes")
    symlinkSync(outside, join(started.worktree!, "nested", "link"))
    const result = await f.local.verify(approvalId, started.id)
    expect(result.ok).toBe(false)
    expect(result.reason).toContain("symlink")
    f.unchanged()
  } finally {
    f.cleanup()
  }
})

for (const ids of [["duplicate", "duplicate"], [""], []]) {
  test(`invalid check IDs ${JSON.stringify(ids)} are rejected before native approval or worker admission`, async () => {
    const f = await fixture()
    try {
      const checks = ids.map((id) => ({ ...f.spec.checks[0], id }))
      let prompts = 0
      expect(
        (
          await f.local.approve({ ...f.spec, checks }, async () => {
            prompts++
            return true
          })
        ).ok,
      ).toBe(false)
      expect(prompts).toBe(0)
      expect(f.calls()).toBe(0)
      f.local.approval = () => ({ ...f.spec, checks })
      const result = await f.service.start(
        { approvalId: "invalid-grant", parentWorkId: "parent", origin: f.origin },
        f.context,
      )
      expect(result.status).toBe("needs-decision")
      expect(f.requests.length).toBe(0)
      expect(f.calls()).toBe(0)
      f.unchanged()
    } finally {
      f.cleanup()
    }
  })
  test(`invalid check IDs ${JSON.stringify(ids)} cannot execute or advance an already admitted task`, async () => {
    const f = await fixture()
    try {
      const started = await f.service.start(
        { approvalId: await f.approve(), parentWorkId: "parent", origin: f.origin },
        f.context,
      )
      writeFileSync(join(started.worktree!, "hello.txt"), "after\n")
      await f.complete(started.implementation!)
      const before = f.calls()
      f.local.approval = () => ({ ...f.spec, checks: ids.map((id) => ({ ...f.spec.checks[0], id })) })
      const result = (await f.service.advance(started.id, f.context))!
      expect(result.status).toBe("needs-decision")
      expect(f.requests.length).toBe(1)
      expect(f.calls()).toBe(before)
      f.unchanged()
    } finally {
      f.cleanup()
    }
  })
}

test("a stored native grant with duplicate check IDs cannot rerun the first command and hide the second", async () => {
  const f = await fixture()
  try {
    const approvalId = await f.approve()
    const started = await f.service.start({ approvalId, parentWorkId: "parent", origin: f.origin }, f.context)
    const saved = f.nativeValues.get("rivet-local-approvals")
    saved[approvalId].spec.checks.push({ ...saved[approvalId].spec.checks[0], args: ["must-not-be-skipped.cjs"] })
    f.nativeValues.set("rivet-local-approvals", saved)
    const before = f.calls()
    expect(f.local.approval(approvalId, started.id)).toBe(null)
    expect((await f.local.check(approvalId, started.id, "fixture")).ok).toBe(false)
    expect(f.calls()).toBe(before)
    f.unchanged()
  } finally {
    f.cleanup()
  }
})

test("a second independent review binds a fresh child and cannot consume the prior findings", async () => {
  const f = await fixture()
  try {
    const task = await f.service.start({ approvalId: await f.approve(), parentWorkId: "parent", origin: f.origin }, f.context)
    writeFileSync(join(task.worktree!, "hello.txt"), "after\n")
    await f.complete(task.implementation!)
    const first = (await f.service.advance(task.id, f.context))!
    await f.complete(first.review!)
    const approve = f.jobs.readResult
    f.jobs.readResult = async (ref) => ({ ...await approve(ref), text: JSON.stringify({ decision: "request-changes", findings: ["check the change"] }) })
    expect((await f.service.advance(task.id, f.context))?.status).toBe("checks-failed")
    f.jobs.readResult = approve
    const next = (await f.service.resume(task.id, f.context))!
    expect(next.status).toBe("implementing")
    await f.complete(next.implementation!)
    const review = (await f.service.advance(task.id, f.context))!
    expect(review.status).toBe("reviewing")
    expect(review.review?.id).toBe(first.review?.id)
    expect(review.review?.attemptId).not.toBe(first.review?.attemptId)
    expect(review.review?.childSessionId).not.toBe(first.review?.childSessionId)
    expect((await f.service.advance(task.id, f.context))?.status).toBe("reviewing")
    await f.complete(review.review!)
    expect((await f.service.advance(task.id, f.context))?.status).toBe("done")
    f.unchanged()
  } finally { f.cleanup() }
})

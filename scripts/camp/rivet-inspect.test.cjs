const { test } = require("node:test")
const assert = require("node:assert/strict")
const { execFileSync, spawnSync } = require("node:child_process")
const { join } = require("node:path")
const { tmpdir } = require("node:os")
const fs = require("node:fs")
const plugin = { exports: {} }
const file = join(__dirname, "../../packages/desktop/plugins/smore-openwork/rivet_inspect.js")
require("node:vm").runInNewContext(fs.readFileSync(file, "utf8"), { module: plugin })
const { inspect } = plugin.exports

function fixture(repo, options = {}) {
  const bound = { scope: "scope", memberId: "rivet", rootSessionID: "leader" }
  const member = { id: "rivet", preset: "rivet", sessionId: "owner" }
  const work = { scope: "scope", id: "card", memberId: "rivet", ownerSessionId: "owner", childSessionId: "child",
    attemptId: "attempt", origin: { kind: "leader" }, state: "done", lastSequence: 4, updatedAt: 1, ...options.work }
  const sent = [], notices = [], runs = [], previews = []
  const services = {
    Workspace: { PickDirectoryAsync: async () => repo },
    Toast: { Info: (text) => notices.push(text) },
    Dialog: {
      SelectAsync: async (args) => {
        if (args.title === "Continue a Rivet task") return args.options[0].value
        previews.push(args)
        return options.review === false ? null : "continue"
      },
      PromptAsync: async () => options.term || "SidebarToggle",
      ConfirmAsync: async () => {
        options.change?.(work, bound, member)
        return options.approve !== false
      },
    },
    Process: { RunAsync: async (request) => {
      runs.push(request)
      assert.equal(request.program, "openwork-python")
      if (options.stub) return { ok: true, stdout: JSON.stringify({ source: { "x.ts": "text" }, revision: "abc" }) }
      const result = spawnSync("python3", request.args, { input: request.stdin, encoding: "utf8" })
      return { ok: result.status === 0, stdout: result.stdout }
    } },
  }
  const camp = {
    ctx: { GetService: (name) => services[name] },
    team: { read: () => ({ members: [{ ...member }] }) },
    dispatch: { list: async () => ({ items: [{ ...work }] }), get: async () => ({ ...work }) },
    jobs: { resume: async (ref) => { sent.push(ref); return { ...work } } },
  }
  return { run: () => inspect(camp, () => ({ ...bound })), sent, notices, runs, previews }
}

test("inspects only committed source and matching history on the existing card", { skip: process.platform !== "darwin" }, async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), "rivet snapshot "))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const git = (...args) => execFileSync("/usr/bin/git", ["-C", dir, ...args], { encoding: "utf8" }).trim()
  git("init", "-q", "-b", "main")
  const write = (name, data) => fs.writeFileSync(join(dir, name), data)
  const commit = (message) => {
    git("add", ".")
    git("-c", "commit.gpgSign=false", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "-m", message)
  }
  write("view.ts", "const SidebarToggle = true")
  write(".env", "SidebarToggle=hidden")
  write("secrets.js", "const SidebarToggle = 'sensitive'")
  fs.mkdirSync(join(dir, ".private"))
  write(".private/hidden.js", "SidebarToggle=private")
  fs.symlinkSync(".env", join(dir, "link.js"))
  commit("Add sidebar")
  write("view.ts", "const SidebarToggle = false")
  commit("Hide sidebar")
  const head = git("rev-parse", "HEAD")
  write("view.ts", "const SidebarToggle = 'dirty'")
  write("other.js", "const SidebarToggle = 'untracked'")
  const before = git("status", "--porcelain")
  const f = fixture(dir)
  await f.run()
  assert.equal(f.sent.length, 1, f.notices.join(" "))
  const { brief, ...ref } = f.sent[0]
  assert.deepEqual(ref, { scope: "scope", id: "card", attemptId: "attempt", childSessionId: "child", key: "inspect-4" })
  assert.match(brief, /Hide sidebar/)
  assert.match(brief, /1 const SidebarToggle = false/)
  assert.ok(brief.includes(head))
  assert.doesNotMatch(brief, /hidden|private|sensitive|untracked|dirty|fixture@example/)
  assert.ok(!brief.includes(dir))
  assert.match(JSON.stringify(f.previews), /Hide sidebar/)
  assert.equal(git("status", "--porcelain"), before)
  assert.equal(git("rev-parse", "HEAD"), head)
  for (const [path, term] of [[join(dir, ".private"), "SidebarToggle"], [dir, "nothingHere"]]) {
    const denied = fixture(path, { term })
    await denied.run()
    assert.equal(denied.sent.length, 0)
  }
})

test("never submits after cancel, rebind, changed attempt or new activity", async () => {
  for (const options of [
    { review: false }, { approve: false }, { change: (_, b) => b.scope = "other" },
    { change: (_, b) => b.rootSessionID = "other" }, { change: (_, b, m) => m.sessionId = "other" },
    { change: (w) => w.childSessionId = "other" }, { change: (w) => w.attemptId = "other" },
    { change: (w) => w.lastSequence++ }, { change: (w) => w.state = "running" },
  ]) {
    const f = fixture("/tmp", { stub: true, ...options })
    await f.run()
    assert.equal(f.previews.length, 1)
    assert.equal(f.sent.length, 0)
  }
})

test("rejects unrelated, automated, remote, nested or active work and unsafe searches before reading", async () => {
  for (const work of [{ memberId: "scout" }, { ownerSessionId: "other" }, { origin: { kind: "scheduled" } },
    { parentWorkId: "nested" }, { remote: {} }, { state: "running" }, { childSessionId: null }]) {
    const f = fixture("/tmp", { work, stub: true })
    await f.run()
    assert.equal(f.runs.length, 0)
  }
  for (const term of ["--help", "foo;exit", "foo/../bar", "x".repeat(81)]) {
    const f = fixture("/tmp", { term, stub: true })
    await f.run()
    assert.equal(f.runs.length, 0)
  }
})

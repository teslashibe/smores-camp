const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const vm = require("node:vm")
const root = path.resolve(__dirname, "../../packages/desktop/plugins/smore-openwork")
const modules = new Map()
function load(name) {
  if (name === "config") return { write: async () => ({ ok: true }) }
  if (name === "migration") return { prepareWorkspaceFolderAsync: async () => ({ ok: true, path: "/fixture" }) }
  if (modules.has(name)) return modules.get(name).exports
  const module = { exports: {} }
  modules.set(name, module)
  const source = fs.readFileSync(path.join(root, name + ".js"), "utf8")
  vm.runInNewContext("(function(require,module,exports,task){" + source + "\n})", { console, setTimeout }, { filename: name })(
    (relative) => load(relative.replace("./", "")), module, module.exports, { spawn() {}, wait: async () => {} },
  )
  return module.exports
}
function signal() {
  const listeners = []
  return { Connect(fn) { listeners.push(fn) }, Fire(...args) { for (const fn of listeners) fn(...args) } }
}
const team = load("camp_team")
const roster = load("camp_roster")
async function main() {
  const rivet = team.PRESETS.filter((p) => p.id === "rivet")
  assert.equal(rivet.length, 1)
  assert.equal(rivet[0].role, "Engineering Manager")
  assert.equal(rivet[0].face, "raccoon")
  assert.equal(rivet[0].jobs.length, 0)
  assert.equal(team.PRESETS.some((p) => p.id === "miles" || p.face === "hare"), false)
  assert.ok(load("camp_faces").SVG[rivet[0].face])

  const extension = { preset: { id: "fixture", name: "Fixture", role: "Research", jobs: [] }, setup: async () => ({ ok: false, error: "Connect an account" }), routine: async () => ({ ok: true }) }
  team.register(extension)
  team.register(extension)
  assert.equal(team.PRESETS.filter((p) => p.id === "fixture").length, 1)
  const fixture = team.memberFromPreset(team.presetById("fixture"))
  const Server = {
    IsLive: () => true, EncodeUri: encodeURIComponent, Invalidate() {}, Connected: signal(), OnEvent: signal,
    RequestAsync: async (method, url, body) => {
      if (method === "GET" && url.startsWith("/api/session/")) return { ok: false, status: 404 }
      return { ok: true, json: { data: { id: body && body.id || "fixture-session" } } }
    },
  }
  const Process = { RunAsync: async (request) => {
    const input = JSON.parse(request.stdin)
    return { stdout: JSON.stringify({ ok: true, root: "/fixture", dirs: Object.fromEntries(input.members.map((m) => [m.id, "/fixture/" + m.id])) }) }
  } }
  const failed = await team.applyAsync({ Server, Process, scope: "owner-a", previous: { members: [] } }, { members: [fixture] })
  assert.equal(failed.ok, false)
  assert.equal(failed.team.members[0].ready, false)
  extension.setup = async () => ({ ok: true, capabilities: ["receipts.read"] })
  const ready = await team.applyAsync({ Server, Process, scope: "owner-a", previous: { members: [] } }, { members: [fixture] })
  assert.equal(ready.ok, true)
  assert.equal(ready.team.members[0].ready, true)
  assert.equal(ready.team.members[0].capabilities[0], "receipts.read")

  // A saved session can still be bound to Build. Repair it through switchAgent,
  // since PATCHing session metadata cannot change the agent.
  const originalRequest = Server.RequestAsync
  let boundAgent = "build"
  let refuseBinding = false
  const bindings = []
  Server.RequestAsync = async (method, url, body, options) => {
    if (method === "GET" && url.startsWith("/api/session/")) return { ok: true, json: { data: { id: ready.team.members[0].sessionId, agent: boundAgent } } }
    if (method === "PATCH") assert.equal(Object.hasOwn(body, "agent"), false)
    if (method === "POST" && url.endsWith("/agent")) {
      bindings.push({ url, body, options })
      if (refuseBinding) return { ok: false, status: 503 }
      boundAgent = body.agent
    }
    return { ok: true, json: { data: [] } }
  }
  const rebound = await team.applyAsync({ Server, Process, scope: "owner-a", previous: ready.team }, ready.team)
  assert.equal(rebound.ok, true)
  assert.equal(boundAgent, team.agentId(rebound.team.members[0]))
  assert.equal(bindings.length, 1)
  assert.equal(bindings[0].url, `/api/session/${encodeURIComponent(ready.team.members[0].sessionId)}/agent`)
  assert.equal(bindings[0].options.directory, rebound.team.members[0].dir)
  const retained = await team.applyAsync({ Server, Process, scope: "owner-a", previous: rebound.team }, rebound.team)
  assert.equal(retained.ok, true)
  assert.equal(bindings.length, 1)
  boundAgent = "build"
  refuseBinding = true
  const refused = await team.applyAsync({ Server, Process, scope: "owner-a", previous: ready.team }, ready.team)
  assert.equal(refused.ok, false)
  assert.equal(refused.team.members[0].ready, false)
  Server.RequestAsync = originalRequest
  assert.notEqual(team.agentId({ id: "scout", scope: "owner-a" }), team.agentId({ id: "scout", scope: "owner-b" }))
  assert.notEqual(team.fixedSessionId({ id: "scout", preset: "scout", scope: "owner-a" }), team.fixedSessionId({ id: "scout", preset: "scout", scope: "owner-b" }))
  let deferred = false
  const values = new Map()
  const Store = { Value(key, initial) {
    if (!values.has(key)) {
      let value = structuredClone(initial)
      const Changed = signal()
      values.set(key, { Get: () => value, Set(next) { value = next; if (!deferred) Changed.Fire() }, Changed })
    }
    return values.get(key)
  } }
  let server = "local"
  const services = { Store, Server, Servers: { Current: () => server, Changed: signal() } }
  const ctx = { GetService: (key) => services[key], CreateSignal: signal, Disposing: signal() }
  const store = Store.Value("camp", { stage: "done", members: [] })
  const live = roster.install(ctx, store)
  store.Set({ ...ready.team, rosterScope: live.scope() })
  const first = live.read()
  assert.equal(first.members.length, 1)
  assert.equal(first.members[0].ready, true)
  const renamed = { ...live.team(), members: [{ ...store.Get().members[0], name: "New name" }] }
  store.Set(renamed)
  assert.equal(live.read().members[0].id, first.members[0].id)
  assert.equal(live.read().revision, first.revision + 1)
  const before = live.read().revision
  store.Set(renamed)
  assert.equal(live.read().revision, before)
  Store.Value("account", {}).Set({ workspaceId: "second" })
  assert.equal(live.read().members.length, 0)
  Store.Value("account", {}).Set({})
  assert.equal(live.read().members[0].name, "New name")
  server = "remote"
  services.Servers.Changed.Fire()
  assert.equal(live.read().members.length, 0)
  server = "local"
  services.Servers.Changed.Fire()
  assert.equal(live.read().members.length, 1)
  store.Set({ stage: "done", members: [] })
  assert.equal(live.read().members.length, 0)
  const entry = Store.Value("camp-rosters", {}).Get().contexts[live.scope()]
  assert.equal(entry.removed[0].id, "fixture")
  // The native host signals changes after the command returns, without a payload.
  deferred = true
  const both = { ...live.team(), members: [renamed.members[0], { ...renamed.members[0], id: "rivet", name: "Rivet" }] }
  assert.equal(live.save(both), true)
  assert.deepEqual(Array.from(live.read().members, (m) => m.id), ["fixture", "rivet"])
  const committed = live.read().revision
  store.Changed.Fire()
  assert.equal(live.read().revision, committed)
  assert.equal(live.save({ ...both, rosterScope: "other" }), false)
  const check = live.refresh()
  assert.equal(live.save(renamed), true)
  await check
  assert.equal(live.read().members.length, 1)
  // Same-profile cold restore after a missing notification recovers the latest edit.
  store.Set(both)
  ctx.Disposing.Fire()
  const reopened = roster.install(ctx, store)
  assert.equal(reopened.read().members.length, 2)
  server = "other"
  assert.equal(reopened.read().members.length, 0)
  store.Changed.Fire()
  server = "local"
  assert.equal(reopened.read().members.length, 2)
  const duplicated = roster.project({ members: [{ id: "a", name: "Sam" }, { id: "b", name: "sam" }] }, 1, true)
  assert.equal(duplicated.members[0].ambiguous, true)
  assert.equal(roster.project(ready.team, 1, false).members[0].ready, false)
  console.log("PASS registered setup/routine, failed readiness, direct agent rebinding/refusal, scoped IDs, revisions, rename/removal, workspace/server isolation and duplicate-name disambiguation")
}
main().catch((error) => { console.error(error); process.exitCode = 1 })

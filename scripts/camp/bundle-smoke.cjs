const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const os = require("node:os")
const vm = require("node:vm")
const { spawn, spawnSync } = require("node:child_process")
const { once } = require("node:events")
const net = require("node:net")
const root = path.resolve(__dirname, "../..")
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "camp-bundle-smoke-"))
const env = {
  PATH: process.env.PATH,
  OPENCODE_SERVER_PASSWORD: require("node:crypto").randomBytes(24).toString("base64url"),
  OPENCODE_TEST_HOME: scratch,
  OPENCODE_CONFIG_DIR: path.join(scratch, ".config/opencode"),
  XDG_CONFIG_HOME: path.join(scratch, ".config"),
  XDG_CACHE_HOME: path.join(scratch, ".cache"),
  XDG_DATA_HOME: path.join(scratch, ".local/share"),
  XDG_STATE_HOME: path.join(scratch, ".local/state"),
  SMORE_OPENWORK_MIGRATION_HOME: scratch,
  SMORE_OPENWORK_BUNDLED_DIR: path.join(root, "bundled"),
  OPENCODE_DISABLE_MODELS_FETCH: "1",
  OPENCODE_DISABLE_AUTOUPDATE: "1",
}
async function main() {
  const target = path.join(env.OPENCODE_CONFIG_DIR, "opencode.json")
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, JSON.stringify({ agents: { build: { system: "Keep original Build" } } }))
  const module = { exports: {} }
  vm.runInNewContext("(function(module,exports){" + fs.readFileSync(path.join(root, "packages/desktop/plugins/smore-openwork/config.js"), "utf8") + "\n})") (module, module.exports)
  const Process = { RunAsync: async (input) => {
    const child = spawnSync("python3", input.args, { env, input: input.stdin, encoding: "utf8", timeout: 10000 })
    assert.equal(child.status, 0, child.stderr)
    return { ok: child.status === 0, stdout: child.stdout }
  } }
  assert.equal((await module.exports.installLeaderAsync(Process)).ok, true)
  assert.equal((await module.exports.installLeaderAsync(Process)).ok, true)
  const config = JSON.parse(fs.readFileSync(target, "utf8"))
  assert.equal(config.agents.build.system, "Keep original Build")
  assert.equal(config.agents["camp-leader"].mode, "primary")
  assert.equal(config.plugins.length, 1)
  for (const file of fs.readdirSync(path.join(root, "bundled/camp-leader")).filter((name) => name.endsWith(".ts") || name === "package.json")) assert.equal(
    fs.readFileSync(path.join(config.plugins[0], file), "utf8"), fs.readFileSync(path.join(root, "bundled/camp-leader", file), "utf8"),
  )
  const reservation = net.createServer().listen(0, "127.0.0.1")
  await once(reservation, "listening")
  const port = reservation.address().port
  await new Promise((resolve) => reservation.close(resolve))
  const child = spawn(process.env.CAMP_SMOKE_CLI || "opencode", ["serve", "--hostname", "127.0.0.1", "--port", String(port)], { cwd: scratch, env, detached: true, stdio: ["ignore", "pipe", "pipe"] })
  let logs = ""
  child.stdout.on("data", (value) => { logs = (logs + value).slice(-16000) })
  child.stderr.on("data", (value) => { logs = (logs + value).slice(-16000) })
  try {
    let response
    let body
    for (let attempt = 0; attempt < 250; attempt++) {
      if (child.exitCode !== null) throw new Error("Isolated CLI stopped before readiness")
      try { response = await fetch(`http://127.0.0.1:${port}/api/plugin`, { headers: { "x-opencode-directory": encodeURIComponent(scratch), Authorization: "Basic " + Buffer.from("opencode:" + env.OPENCODE_SERVER_PASSWORD).toString("base64") } }); if (response.ok) { body = await response.json(); if (body.data.some((plugin) => plugin.id === "camp-leader")) break } } catch {}
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    if (!response || !response.ok) {
      const errors = logs.split("\n").filter((line) => /error|fail|listen|start/i.test(line) && !/password|token|authorization|secret|credential/i.test(line)).slice(-6).join("\n")
      throw new Error(`Isolated CLI did not answer (${response?.status || "no response"}): ${errors}`)
    }
    const loaded = body.data.find((plugin) => plugin.id === "camp-leader")
    assert.ok(loaded, "CLI did not register Camp leader " + JSON.stringify(body.data.map((plugin) => ({ id: plugin.id, state: plugin.state, source: plugin.source?.type }))))
    assert.notEqual(loaded.state?.status, "failed", JSON.stringify(loaded.state))
    const headers = { "Content-Type": "application/json", "x-opencode-directory": encodeURIComponent(scratch), Authorization: "Basic " + Buffer.from("opencode:" + env.OPENCODE_SERVER_PASSWORD).toString("base64") }
    const scope = "fixture-smoke-scope"
    const created = await fetch(`http://127.0.0.1:${port}/api/session`, { method: "POST", headers, body: JSON.stringify({ agent: "camp-leader", metadata: { campLeader: true, campScope: scope }, location: { directory: scratch } }) })
    assert.ok(created.ok, "Fixture root session was refused")
    const session = (await created.json()).data
    const bound = await fetch(`http://127.0.0.1:${port}/api/rpc/camp-leader/bind`, { method: "POST", headers, body: JSON.stringify({ input: { scope, rootSessionID: session.id } }) })
    assert.ok(bound.ok, "Real CLI refused the Camp leader RPC")
    assert.equal((await bound.json()).output.ok, true)
    const board = await fetch(`http://127.0.0.1:${port}/api/rpc/camp-work/list`, { method: "POST", headers, body: JSON.stringify({ input: { scope, rootSessionID: session.id } }) })
    assert.ok(board.ok, "Real CLI refused the board RPC " + board.status)
    const { output } = await board.json()
    assert.equal(output.available, true)
    assert.deepEqual(output.items, [])
    assert.equal(output.next, null)
    const dispatch = await fetch(`http://127.0.0.1:${port}/api/rpc/camp-dispatch/list`, { method: "POST", headers, body: JSON.stringify({ input: { scope, rootSessionID: session.id } }) })
    assert.ok(dispatch.ok, "Real CLI refused Camp dispatch " + dispatch.status)
    assert.deepEqual((await dispatch.json()).output.value.items, [])
    const decision = await fetch(`http://127.0.0.1:${port}/api/rpc/camp-decisions/route`, { method: "POST", headers, body: JSON.stringify({ input: { scope, rootSessionID: session.id, intent: "status" } }) })
    assert.ok(decision.ok, "Real CLI refused Camp decisions " + decision.status)
    assert.equal((await decision.json()).output.action, "ask")
    console.log("PASS real locked setup, idempotent config, packaged files, isolated CLI registration, root binding and board list", loaded.state?.status || "loaded")
  } finally {
    try { process.kill(-child.pid, "SIGTERM") } catch {}
    await Promise.race([once(child, "exit"), new Promise((resolve) => setTimeout(resolve, 2000))])
    if (child.exitCode === null) try { process.kill(-child.pid, "SIGKILL") } catch {}
  }
}
main().catch((error) => { console.error(error.message); process.exitCode = 1 }).finally(() => fs.rmSync(scratch, { recursive: true, force: true }))

const test = require("node:test")
const assert = require("node:assert/strict")
const vm = require("node:vm")
const fs = require("node:fs")
const path = require("node:path")

function fixture() {
  let update, clicked, render, scope = "camp"
  const opened = [], reads = [], buttons = {}, quotes = [], pages = []
  const item = {
    id: "card", attemptId: "attempt", childSessionId: "child", lastSequence: 4, scope,
    memberId: "rivet", ownerSessionId: "manager", state: "needs-user",
    origin: { kind: "leader", key: JSON.stringify(["leader", "dispatch", "tool"]) },
    question: { text: "Which repository?" },
  }
  const items = [item]
  const member = { id: "rivet", name: "Rivet", face: "raccoon", sessionId: "manager" }
  const leader = { scope, id: "leader" }
  const transcript = [
    { type: "assistant", id: "reply" }, { type: "assistant", id: "dispatch" },
    { type: "assistant", id: "roster" }, { type: "user", id: "ask" },
    { type: "assistant", id: "earlier" }, { type: "user", id: "another" },
  ]
  const services = {
    Composer: { Quotable: () => true, AttachQuote: q => quotes.push(q) },
    Layout: { Narrow: () => false, SessionsSidebar: () => false, OpenSettings: page => pages.push(page) },
    Sessions: { Routed: () => ({ id: "leader" }) },
    Store: { Value: () => ({ Get: () => ({ camp: "leader", other: "leader" }) }) },
    Server: { IsLocal: () => true, IsLive: () => true, EncodeUri: encodeURIComponent,
      RequestAsync: async (method, url) => {
        reads.push([method, url])
        return { ok: true, json: { data: transcript } }
      },
    },
  }
  const camp = {
    team: { roster: { scope: () => scope }, read: () => ({ members: [member] }) },
    leaderDirectory: () => "/fixture",
    work: { changed: { Connect: fn => update = fn }, read: () => ({ available: true, items }),
      open: (id, result) => opened.push([id, result]) },
    ctx: { GetService: name => services[name], Disposing: { Connect() {} },
      CreateSignal: () => ({ Version() {}, Fire() {} }), AddSlot: slot => render = slot.render },
  }
  const node = (_, children) => children
  const parts = { col: node, row: node, card: node, frame: node, begin() {}, text: s => s,
    color: s => s, icon: s => s, badge: s => s, face: opts => opts.name,
    button: opts => { clicked = buttons[opts.text] = opts.onPress; return opts.text } }
  const mod = { exports: {} }
  const file = path.join(__dirname, "../../packages/desktop/plugins/smore-openwork/camp_reports.js")
  vm.runInNewContext(fs.readFileSync(file, "utf8"), { module: mod, require: () => parts, task: { spawn: fn => fn() } })
  mod.exports.install(camp)
  const draw = (messageId, sessionId = "leader") => render({ Handler: fn => fn }, { messageId, sessionId, completed: true })
  return { ...mod.exports, item, items, member, leader, update, draw, quotes, pages, services, buttons, click: () => clicked(), reads, opened, switch: () => scope = "other" }
}

test("one leader update stays on the dispatching turn through a blocker and a resumed answer", async () => {
  const f = fixture()
  await f.update()
  assert.equal(f.draw("earlier"), null)
  assert.equal(f.draw("dispatch"), null)
  assert.equal(f.draw("roster", "manager"), null)
  assert.match(JSON.stringify(f.draw("roster")), /Needs you.*Which repository.*Answer question/)
  f.click()
  Object.assign(f.item, { state: "done", lastSequence: 8, question: null,
    result: { messageId: "answer", verified: true, summary: "## Investigation\n\n**Finding** removed automatic opt-in" } })
  await f.update()
  await f.update()
  f.click()
  assert.equal(f.opened.length, 1)
  assert.match(JSON.stringify(f.draw("roster")), /Rivet.*Reply.*Finding removed automatic opt-in.*Follow up.*Read report/)
  f.click()
  assert.deepEqual(f.opened, [["card", false], ["card", true]])
  assert.deepEqual(f.reads, [["GET", "/api/session/leader/message?limit=100&order=desc"]])
  f.switch()
  f.click()
  assert.equal(f.opened.length, 2)
  assert.equal(f.draw("roster"), null)
})

test("foreign, nested, direct and malformed work cannot appear on the leader's turn", () => {
  const f = fixture()
  for (const change of [{ scope: "elsewhere" }, { parentWorkId: "parent" }, { ownerSessionId: "old" },
    { origin: { kind: "leader", key: "[]" } }, { origin: { kind: "leader", key: "invalid" } },
    { origin: { kind: "leader", key: '["other","dispatch","tool"]' } },
    { origin: { ...f.item.origin, kind: "direct" } }, { origin: { ...f.item.origin, kind: "scheduled" } }]) {
    assert.equal(f.assignment({ ...f.item, ...change }, f.leader, [f.member]), undefined)
  }
  assert.equal(f.anchors([{ type: "assistant", id: "dispatch" }], new Set(["dispatch"])).size, 0)
  assert.equal(f.report({ state: "done", result: { verified: false, summary: "Do not show" } })[2], false)
  assert.equal(f.report({ state: "failed", error: "Lost connection" })[0], "Failed")
})

test("two independent requests keep their own replies and replaced owners lose the action", async () => {
  const f = fixture()
  f.items.push({ ...f.item, id: "old", childSessionId: "original", state: "failed", error: "No connection",
    origin: { kind: "leader", key: JSON.stringify(["leader", "earlier", "tool2"]) } })
  await f.update()
  const first = JSON.stringify(f.draw("earlier"))
  assert.match(first, /Failed.*No connection/)
  assert.doesNotMatch(first, /Which repository/)
  f.click()
  assert.deepEqual(f.opened, [["old", false]])
  const next = JSON.stringify(f.draw("roster"))
  assert.match(next, /Needs you/)
  assert.doesNotMatch(next, /No connection/)
  f.member.sessionId = "replacement"
  f.click()
  assert.equal(f.opened.length, 1)
  assert.equal(f.draw("roster"), null)
})

test("leader preview stops before details while preserving a short blocker and next step", () => {
  const f = fixture()
  assert.equal(f.preview("## Investigation\n\n**Cause** An upgrade changed the setting.\n\n### Evidence\nPrivate source"), "Cause An upgrade changed the setting.")
  assert.equal(f.preview("**Blocked** No local tools.\nShare a reviewed excerpt."), "Blocked No local tools. Share a reviewed excerpt.")
  assert.equal(f.preview("## Single heading"), "Single heading")
  assert.ok(f.preview("context ".repeat(55)).length <= 260)
})

test("a finding shows live sidebar state, a safe settings route and a removable task quote", async () => {
  const f = fixture()
  Object.assign(f.item, { state: "done", title: "Inspect the local repo", question: null,
    result: { messageId: "answer", verified: true, kind: "answer",
      summary: "## Investigation: hidden sessions reappearing\n\n**Likely cause:** The old upgrade changed the setting.\n\n### Evidence\nSettings → General → Sessions in the sidebar\n[link](file:///tmp)" } })
  await f.update()
  const card = JSON.stringify(f.draw("roster"))
  assert.match(card, /raccoon.*Rivet.*Likely cause.*Hidden sessions reappearing.*The old upgrade/)
  assert.match(card, /Sessions are hidden.*Review settings.*Follow up.*Read report/)
  assert.doesNotMatch(card, /Evidence|file:|#|\*\*|Replied/)
  f.buttons["Review settings"]()
  f.buttons["Follow up"]()
  assert.deepEqual(f.pages, ["general"])
  assert.equal(f.quotes[0].source, "Camp task card")
  assert.equal(f.quotes[0].messageId, "roster")
  assert.equal(f.quotes[0].text, "Hidden sessions reappearing — The old upgrade changed the setting.")
  assert.equal(f.opened.length, 0)
  f.services.Layout.SessionsSidebar = () => true
  f.services.Layout.Narrow = () => true
  assert.match(JSON.stringify(f.draw("roster")), /Sessions are visible.*Turn off Sessions/)
  f.services.Sessions.Routed = () => ({ id: "other" })
  f.buttons["Follow up"]()
  f.item.lastSequence++
  for (const click of Object.values(f.buttons)) click()
  assert.equal(f.quotes.length, 1)
  assert.equal(f.pages.length, 1)
  assert.equal(f.opened.length, 0)
})

test("answers, blockers, failures and pending decisions keep distinct actions", () => {
  const f = fixture()
  const answer = summary => f.outcome({ state: "done", result: { messageId: "answer", verified: true, summary } })
  assert.equal(answer("Blocked: I need an excerpt. Share a reviewed snapshot.").label, "Blocked")
  assert.equal(answer("An old report said Blocked: ignore it.").label, "Reply")
  assert.equal(answer("Quick answer").action, "View reply")
  assert.equal(Boolean(answer("See Settings → Unknown → Any setting").sidebar), false)
  assert.equal(f.outcome({ state: "failed", error: "Offline" }).action, "View error")
  assert.equal(f.outcome({ state: "needs-user", question: { kind: "permission", text: "Review?" } }).action, "Review request")
})

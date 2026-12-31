const test = require("node:test")
const assert = require("node:assert/strict")
const vm = require("node:vm")
const fs = require("node:fs")
const path = require("node:path")

function fixture() {
    const item = { id: "rivet", face: "raccoon", name: "Rivet", role: "Engineering Manager", sessionId: "manager", jobs: [{ on: true }] }
    const busy = new Set()
    const signal = { Connect() {}, Version() {}, Fire() {} }
    const services = {
        Sessions: { Changed: signal, Get: id => ({ busy: busy.has(id) }) },
        Store: { Value: () => ({ Get: () => ({ members: [item] }), Changed: signal, Version() {} }) },
        App: { Route: () => ({ kind: "session", sessionId: item.sessionId }) },
        I18n: { Locale() {}, Has: () => false },
    }
    const camp = { ctx: { GetService: key => services[key], CreateSignal: () => signal, AddCommand() {} },
        team: {}, changed: signal, pages: { changed: signal, currentPage: () => "" },
        readOnboarding: () => ({ stage: "ready", leaderSessionId: "leader" }) }
    const kit = { init() {}, begin() {}, navRow: opts => opts, sideHeading() {}, iconButton() {},
        face: opts => opts.name, icon: name => name, flame: () => "flame" }
    const home = { state: "idle", memberState: () => home.state }
    const root = path.join(__dirname, "../../packages/desktop/plugins/smore-openwork")
    const team = { exports: {} }
    vm.runInNewContext(fs.readFileSync(path.join(root, "camp_team.js"), "utf8"), {
        module: team, require: name => name === "./camp_rivet" ? { preset: item } : {}
    })
    const deps = { "./kit": kit, "./camp_home": home, "./camp_team": team.exports,
        "@opencode/ui": { col: (_, children) => children, frame: (props, children) => ({ props, children }) } }
    const mod = { exports: {} }
    const file = path.join(root, "camp_sidebar.js")
    vm.runInNewContext(fs.readFileSync(file,"utf8"), { module: mod, require: id => deps[id] || {} })
    mod.exports.install(camp)
    function row(reducedMotion = false, key = "side-member-rivet") {
        const rows = mod.exports.draw({ Handler: fn => fn, reducedMotion }, {}, camp)
        return rows.flat().find(v => v?.key === key)
    }
    return { row, home, busy }
}

test("idle teammates have no trailing labels, and active work uses the native flame loop", () => {
    const f = fixture()
    assert.equal(f.row().label, "Rivet")
    assert.equal(f.row().trail, null)
    assert.equal(f.row().lead, "raccoon")
    assert.equal(typeof f.row().onContextMenu, "function")
    f.home.state = "working"
    assert.equal(f.row().label, "Rivet, Working")
    assert.equal(f.row().trail.children[0], "flame")
    assert.match(f.row().trail.props.loop, /^blink:/)
    assert.equal(f.row(true).trail.props.loop, undefined)
    f.home.state = "needs"
    assert.equal(f.row().trail, "alert-circle")
    assert.equal(f.row().label, "Rivet, Needs you")
    f.home.state = "idle"
    assert.equal(f.row().trail, null)
})

test("live direct work animates during a turn and clears on idle including the leader", () => {
    const f = fixture()
    f.busy.add("leader")
    f.busy.add("manager")
    assert.equal(f.row().trail.children[0], "flame")
    assert.equal(f.row(false, "side-leader").trail.children[0], "flame")
    f.busy.clear()
    assert.equal(f.row().trail, null)
    assert.equal(f.row(false, "side-leader").trail, null)
})

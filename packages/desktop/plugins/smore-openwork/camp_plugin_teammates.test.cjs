const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");
const { randomUUID } = require("node:crypto");

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
    <rect width="24" height="24" rx="12" fill="#DCE4DA"/>
    <g fill="#4B6753"><path d="M1 1L4 2Q5 6 8 9Z"/><circle cx="7" cy="8" r="1"/>
    <ellipse cx="9" cy="12" rx="2" ry="1"/><polygon points="0,3 5,0 5,3"/></g>
</svg>`;
function descriptor(id = "lake") {
    return {
        id, pluginId: `smore-${id}`, name: id[0].toUpperCase() + id.slice(1), role: "Community review",
        faceSvg: svg, line: "Reviews the queue", says: "Ready to review",
        panelId: `smore-${id}:main`, slash: `/smore-${id}`, requiresSmoreAuth: true,
        jobs: [{ id: "review", title: "Check queue", line: "Check for pending items", choices: ["wd-0730", "hourly"],
            prompt: "Review the queue in the panel." }],
    };
}
const clone = (value) => JSON.parse(JSON.stringify(value));

function fixture() {
    const events = [];
    const cache = new Map();
    const node = (props, children) => ({ ...props, children });
    const kit = {
        init() {}, begin() {}, navRow: node, sideHeading: node, iconButton: node,
        face: node, badge: (text, tone) => ({ text, tone }), icon: (name) => name,
    };
    const mocks = {
        "@opencode/ui": { row: node, col: node }, "./kit": kit, "./camp_home": {}, "./camp_leader": {},
        "./config": {}, "./migration": {},
    };
    function load(id) {
        if (Object.hasOwn(mocks, id)) return mocks[id];
        if (cache.has(id)) return cache.get(id).exports;
        const mod = { exports: {} };
        cache.set(id, mod);
        const file = join(__dirname, `${id}.js`);
        vm.runInNewContext(readFileSync(file, "utf8"), {
            module: mod, exports: mod.exports, require: load, task: { spawn: (fn) => fn() },
        }, { filename: file });
        return mod.exports;
    }
    let api;
    let dispose;
    const signal = { Version() {}, Connect() {}, Fire() { events.push("redraw"); } };
    const team = load("./camp_team");
    const saved = team.PRESETS.map((preset) => ({ ...team.memberFromPreset(preset), sessionId: `local-${preset.id}` }));
    const services = {
        Contracts: { Provide(name, contract) {
            assert.equal(name, "camp.teammates");
            api = contract;
            return { Withdraw: () => events.push("withdraw") };
        } },
        System: { RandomId: randomUUID },
        Layout: { OpenPanel: (panel) => events.push(["panel", panel]), PanelState: () => "hidden" },
        Sessions: { Changed: signal, Get: () => ({}), SetOwner: (id, value) => events.push(["owner", id, value]) },
        Store: { Value: (key) => ({ Get: () => key === "camp" ? { members: saved } : {}, Changed: signal, Version() {} }) },
        I18n: { Locale() {}, Has: () => false },
        Tabs: { Open: ({ sessionId }) => { events.push(["session", sessionId]); return true; } },
        Toast: { Info: (text) => events.push(["toast", text]) },
        App: { Route: () => ({}) }, Server: {}, Commands: {},
        Dialog: { async SelectAsync(spec) { events.push(["menu", spec]); return "panel"; } },
    };
    const ctx = {
        GetService(name) {
            if (!Object.hasOwn(services, name)) throw new Error(`Unexpected service ${name}`);
            return services[name];
        },
        CreateSignal: () => signal, AddCommand() {}, Disposing: { Connect: (fn) => { dispose = fn; } },
    };
    const camp = {
        ctx, changed: signal, pages: { changed: signal, currentPage: () => "" },
        team: { roster: { scope: () => "local", isCurrent: (scope) => scope === "local" } },
        readOnboarding: () => ({ stage: "ready" }),
    };
    const bridge = load("./camp_plugin_teammates");
    bridge.install({ forced: true });
    assert.equal(api, undefined);
    bridge.install(camp);
    const sidebar = load("./camp_sidebar");
    sidebar.install(camp);
    const draw = () => sidebar.draw({ Handler: (fn) => fn }, {}, camp);
    function find(key, tree = draw()) {
        if (tree?.key === key) return tree;
        for (const child of tree?.children || []) {
            if (!child) continue;
            const result = find(key, child);
            if (result) return result;
        }
    }
    return { api, events, dispose, saved, team, ctx, services, find, owners: load("./camp_owners"), faces: load("./camp_faces") };
}

test("registration adds a preset with optional reminders, isolated copies and a private disposer", () => {
    const f = fixture();
    assert.deepEqual(Object.keys(f.api).sort(), ["list", "register", "setBadge", "unregister"]);
    const input = descriptor();
    const original = clone(input);
    const handle = f.api.register(input);
    assert.equal(typeof handle, "string");
    input.jobs[0].choices[0] = "changed";
    f.api.list()[0].jobs[0].title = "replaced";
    assert.deepEqual(clone(f.api.list()), [{ ...original, badge: 0 }]);
    assert.ok(!JSON.stringify(f.api.list()).includes(handle));
    const preset = f.team.presetById(original.id);
    assert.equal(f.faces.SVG[preset.face], svg);
    const member = f.team.memberFromPreset(preset);
    assert.equal(member.jobs[0].on, false);
    assert.equal(member.jobs[0].schedule, "wd-0730");
    assert.notEqual(member.jobs[0].prompt, original.jobs[0].prompt);
    assert.deepEqual(clone(member.tools), []);
    assert.equal(f.saved.length, 4);
    assert.equal(f.api.unregister(original.id), false);
    assert.equal(f.api.unregister(handle), true);
    assert.equal(f.api.unregister(handle), false);
    assert.equal(f.team.presetById(original.id), null);
    assert.equal(f.faces.SVG[preset.face], undefined);
    assert.equal(f.find("side-panel-lake"), undefined);
    const next = f.api.register(original);
    assert.notEqual(next, handle);
    assert.notEqual(f.team.presetById(original.id).face, preset.face);
    assert.equal(f.api.setBadge(handle, 19), false);
    assert.equal(f.api.list()[0].badge, 0);
});

test("invalid descriptors, duplicate ids and attempts to replace built-ins never alter the team", () => {
    const f = fixture();
    const original = descriptor();
    f.api.register(original);
    for (const key of Object.keys(original)) {
        const data = descriptor("maple");
        delete data[key];
        assert.throws(() => f.api.register(data));
    }
    for (const patch of [
        { id: "lake" }, { id: "scout" }, { id: "rivet" }, { id: "own-3" }, { id: "leader" }, { id: "__proto__" },
        { name: "Scout" }, { name: "   " }, { name: 7 }, { role: {} }, { line: "bad\nline" }, { requiresSmoreAuth: "true" },
        { slash: "no-slash" }, { slash: original.slash }, { panelId: original.panelId }, { panelId: "smore-maple:../main" },
        { panelId: "main" }, { pluginId: "browser", panelId: "browser:main" }, { sessionId: "local-scout" },
        { access_token: "unused" }, { jobs: {} }, { jobs: [null] }, { jobs: original.jobs.concat(original.jobs) },
        { jobs: [{ ...original.jobs[0], choices: ["unknown"] }] }, { jobs: [{ ...original.jobs[0], on: true }] },
    ]) assert.throws(() => f.api.register({ ...descriptor("maple"), ...patch }));
    assert.deepEqual(clone(f.team.PRESETS.map((p) => p.id)), ["scout", "hoot", "penny", "rivet", "lake"]);
    assert.equal(f.api.list().length, 1);
    assert.deepEqual(f.events, ["redraw"]);
});

test("SVG accepts only balanced, static geometry with literal paints", () => {
    const f = fixture();
    const wrap = (body) => `<svg viewBox="0 0 24 24">${body}</svg>`;
    const bad = [
        "<script/>", "<image href='file:/x'/>", "<use xlink:href='#x'/>", "<foreignObject/>", "<animate/>", "<svg/>",
        "<path d='M1 1Z' onload='x'/>", "<circle oNclick='x'/>", "<g style='fill:red'/>", "<rect fill='url(#a)'/>",
        "<rect fill='https://invalid.example/a'/>", "<rect fill='&#35;fff'/>", "<g><rect/></path>", "<g><rect/>",
        "<circle r='1' r='2'/>", "<rect xmlns='http://invalid.example'/>", "<polygon points='x'/>", "text",
        "<path d='M1 2'/>tail", "<g>".repeat(18) + "<path d='M1 2'/>" + "</g>".repeat(18),
    ];
    for (const faceSvg of [...bad.map((s) => wrap("<rect/>" + s)), svg + svg, "", "<!DOCTYPE svg>" + svg, svg.repeat(80)]) {
        assert.throws(() => f.api.register({ ...descriptor(), faceSvg }), /SVG/);
    }
    assert.equal(f.api.list().length, 0);
    assert.equal(Object.keys(f.faces.SVG).length, 6);
});

test("signed-out users can open every built-in chat and review each plugin inside its own panel", async () => {
    const f = fixture();
    const lake = f.api.register(descriptor());
    f.api.register(descriptor("maple"));
    for (const member of f.saved) {
        await f.find(`side-member-${member.id}`).onPress();
        assert.deepEqual(f.events.at(-1), ["session", member.sessionId]);
    }
    assert.equal(f.api.setBadge(lake, 4), true);
    const row = f.find("side-panel-lake");
    assert.equal(row.trail.text, "4");
    assert.equal(f.find("side-panel-maple").trail, null);
    assert.equal(f.faces.SVG[row.lead.name], svg);
    row.onPress();
    assert.deepEqual(f.events.at(-1), ["panel", "smore-lake:main"]);
    await f.find("side-menu-maple").onPress();
    assert.equal(f.events.at(-2)[0], "menu");
    assert.deepEqual(f.events.at(-1), ["panel", "smore-maple:main"]);
    const count = f.events.length;
    for (const invalid of [-1, "2", 0.1, Infinity, NaN]) assert.equal(f.api.setBadge(lake, invalid), false);
    assert.equal(f.api.setBadge(lake, 4), true);
    assert.equal(f.events.length, count);
    assert.equal(f.api.setBadge(lake, 0), true);
    assert.equal(f.events.at(-1), "redraw");
    assert.equal(f.find("side-panel-lake").trail, null);
    f.dispose();
    assert.equal(f.events.at(-1), "withdraw");
    assert.equal(f.team.PRESETS.length, 4);
    assert.equal(f.api.list().length, 0);
    assert.throws(() => f.api.register(descriptor()));
    row.onPress();
    assert.equal(f.events.at(-1)[0], "toast");
});

test("opt-in team sessions retain their own identity, and a menu cannot route a stale selection", async () => {
    const f = fixture();
    const handle = f.api.register(descriptor());
    const member = f.team.memberFromPreset(f.team.presetById("lake"));
    member.sessionId = "local-lake";
    f.saved.push(member);
    const original = clone(f.saved);
    const rows = f.team.sidebarMembers(f.saved);
    assert.equal(rows.length, 5);
    f.owners.install(f.ctx);
    f.owners.mark({ members: rows });
    const [action, session, owner] = f.events.at(-1);
    assert.equal(action, "owner");
    assert.equal(session, member.sessionId);
    assert.equal(owner.note, "/smore-lake");
    assert.equal(owner.badge, member.role);
    f.services.Dialog.SelectAsync = async () => "chat";
    await f.find("side-menu-lake").onPress();
    assert.deepEqual(f.events.at(-1), ["session", member.sessionId]);
    f.services.Dialog.SelectAsync = async () => { f.api.unregister(handle); return "panel"; };
    await f.find("side-menu-lake").onPress();
    assert.equal(f.events.at(-1)[0], "toast");
    assert.deepEqual(clone(f.saved), original);
    assert.equal(f.find("side-panel-lake"), undefined);
    await f.find("side-member-lake").onPress();
    assert.deepEqual(f.events.at(-1), ["session", member.sessionId]);
});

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

const channels = [
    { id: "ollie", name: "Ollie", network: "LinkedIn", panelId: "smore-linkedin:main" },
    { id: "rufus", name: "Rufus", network: "Reddit", panelId: "smore-reddit:main" },
    { id: "tweety", name: "Tweety", network: "X", panelId: "smore-x:main" },
];

function registerChannels(f, entries = channels) {
    for (const { id, name, network } of entries) {
        const plugin = descriptor(network.toLowerCase());
        const jobs = id === "ollie" ? ["signal-hunt", "inbox-check"].map((id) => ({ ...plugin.jobs[0], id })) : [];
        f.api.register({ ...plugin, id, name, role: `${network} outreach`, jobs });
    }
}

function channelWorkspace() {
    return new Map([
        ["onboarding", { stage: "done", userId: "user", account: "in", workspaceDir: "/one", leaderSessionId: "leader" }],
        ["account", { workspaceId: "one" }],
    ]);
}

function signal() {
    let version = 0;
    const listeners = [];
    return {
        Version: () => version,
        Connect: (fn) => listeners.push(fn),
        Fire(...args) { version++; for (const fn of listeners) fn(...args); },
    };
}

function fixture(disk = new Map()) {
    const events = [];
    const cache = new Map();
    const timers = new Set();
    const task = {
        spawn: (fn) => fn(),
        wait: async () => {},
        delay(_seconds, fn) {
            const fire = () => { timers.delete(fire); fn(); };
            timers.add(fire);
            return fire;
        },
        cancel: (fn) => timers.delete(fn),
    };
    const node = (props, children) => ({ ...props, children });
    const kit = {
        init() {}, begin() {}, navRow: node, sideHeading: node, iconButton: node,
        face: node, badge: (text, tone) => ({ text, tone }), icon: (name) => name,
    };
    const mocks = {
        "@opencode/ui": { row: node, col: node }, "./kit": kit, "./camp_home": {},
        "./camp_leader": { openLeader: (camp) => services.Tabs.Open({ sessionId: camp.readOnboarding().leaderSessionId }) },
        "./config": {}, "./migration": {},
    };
    function load(id) {
        if (Object.hasOwn(mocks, id)) return mocks[id];
        if (cache.has(id)) return cache.get(id).exports;
        const mod = { exports: {} };
        cache.set(id, mod);
        const file = join(__dirname, `${id}.js`);
        vm.runInNewContext(readFileSync(file, "utf8"), {
            module: mod, exports: mod.exports, require: load, task,
        }, { filename: file });
        return mod.exports;
    }
    let api;
    const values = new Map();
    function Value(key, initial) {
        if (!disk.has(key)) disk.set(key, clone(initial));
        if (!values.has(key)) {
            let version = 0;
            const Changed = signal();
            values.set(key, {
                Get: () => clone(disk.get(key)),
                Set(value, defer = false) {
                    if (JSON.stringify(value) === JSON.stringify(disk.get(key))) return;
                    disk.set(key, clone(value));
                    version++;
                    if (!defer) Changed.Fire();
                },
                Version: () => version, Changed,
            });
        }
        return values.get(key);
    }
    const team = load("./camp_team");
    const members = team.PRESETS.map((preset) => ({ ...team.memberFromPreset(preset), sessionId: `local-${preset.id}` }));
    const store = Value("camp", { stage: "done", members });
    const account = Value("account", {});
    const onboarding = Value("onboarding", { stage: "ready", workspaceDir: "/one" });
    const panels = new Map();
    let route = {};
    function focus(sessionId) {
        route = { kind: "session", sessionId };
        services.App.RouteChanged.Fire(route);
    }
    const services = {
        Contracts: { Provide(name, contract) {
            assert.equal(name, "camp.teammates");
            api = contract;
            return { Withdraw: () => events.push("withdraw") };
        } },
        System: { RandomId: randomUUID }, Process: {},
        Layout: {
            OpenPanel(panel, ...args) {
                events.push(["panel", panel, ...clone(args)]);
                panels.set(args[0]?.sessionId ?? route.sessionId, panel);
            },
            PanelState: (panel, sessionId = route.sessionId) => panels.get(sessionId) === panel ? "visible" : "hidden",
        },
        Sessions: { Changed: signal(), Get: () => ({}), SetOwner: (id, value) => events.push(["owner", id, value]) },
        Store: { Value, Memory: Value },
        I18n: { Locale() {}, Has: () => false, T: key => key },
        Tabs: { Open: ({ sessionId }) => { events.push(["session", sessionId]); focus(sessionId); return true; } },
        Toast: { Info: (text) => events.push(["toast", text]) },
        App: { Route: () => route, RouteChanged: signal() }, Commands: {},
        Server: { IsLive: () => false, IsLocal: () => true, CanWrite: () => true, Connected: signal(), OnEvent: signal, EncodeUri: encodeURIComponent },
        Servers: { Current: () => "local", Changed: signal() },
        Dialog: { async SelectAsync(spec) { events.push(["menu", spec]); return "panel"; } },
    };
    const ctx = {
        GetService(name) {
            if (!Object.hasOwn(services, name)) throw new Error(`Unexpected service ${name}`);
            return services[name];
        },
        CreateSignal: signal, AddCommand() {}, Disposing: signal(),
    };
    const roster = load("./camp_roster").install(ctx, store);
    const owners = load("./camp_owners");
    owners.install(ctx);
    owners.mark(roster.team());
    store.Changed.Connect(() => owners.mark(roster.team()));
    const startup = events.splice(0);
    const camp = {
        ctx, changed: signal(), pages: { changed: signal(), currentPage: () => "" },
        team: { roster, read: roster.team, state: { phase: "closed" }, changed: signal() }, readOnboarding: onboarding.Get,
        models: { usable: () => null, cannotRun: () => false },
    };
    camp.changed.Connect(() => events.push("redraw"));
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
    function addSession() {
        const member = team.memberFromPreset(team.presetById("lake"));
        member.sessionId = "local-lake";
        member.scope = roster.scope();
        member.dir = "/one/Lake";
        assert.equal(roster.save({ ...roster.team(), members: [...roster.team().members, member] }), true);
        return member;
    }
    return {
        api, events, startup, dispose: ctx.Disposing.Fire, team, ctx, services, find, owners, faces: load("./camp_faces"),
        focus, panels, config: mocks["./config"], migration: mocks["./migration"],
        roster, account, onboarding, store, timers, addSession, get saved() { return roster.team().members; },
    };
}

function channelBackend(f) {
    const sessions = new Map();
    const agents = new Map();
    const Server = {
        IsLive: () => true, EncodeUri: encodeURIComponent, Invalidate() {},
        async RequestAsync(method, url, body) {
            const path = url.replace(/^local:/, "");
            if (method === "GET" && path === "/api/session?limit=1") return { ok: true, json: { data: [] } };
            if (method === "POST" && path === "/api/experimental/automation") {
                assert.ok(sessions.has(body.sessionID));
                return { ok: true, json: { data: { id: randomUUID() } } };
            }
            if (method === "GET" && path.startsWith("/api/agent/")) return { ok: true };
            if (method === "GET" && path.startsWith("/api/session/")) return { ok: false, status: 404 };
            if (method === "POST" && path === "/api/session") {
                assert.ok(body.id && !sessions.has(body.id));
                sessions.set(body.id, clone(body));
                return { ok: true, json: { data: clone(body) } };
            }
            const bind = /^\/api\/session\/([^/]+)\/agent$/.exec(path);
            assert.equal(method, "POST");
            assert.ok(bind, path);
            assert.equal(sessions.get(bind[1]).agent, body.agent);
            return { ok: true };
        },
    };
    const root = `/one/Team/${f.team.scopeId(f.roster.scope())}`;
    f.migration.prepareWorkspaceFolderAsync = async () => ({ ok: true, path: "/one" });
    const Process = {
        async RunAsync({ stdin }) {
            const dirs = Object.fromEntries(JSON.parse(stdin).members.map(({ id, name, dir }) => [id, dir || `${root}/${name}`]));
            return { ok: true, stdout: JSON.stringify({ ok: true, root, dirs }) };
        },
    };
    f.config.write = async (_process, _script, payload) => {
        for (const id of payload.remove) agents.delete(id);
        for (const agent of payload.members) agents.set(agent.agentId, agent);
        return { ok: true };
    };
    return { Server, Process, sessions, agents };
}

async function provisionChannels(f) {
    const scope = f.roster.scope();
    const { Server, Process, agents, sessions } = channelBackend(f);
    Object.assign(f.services.Server, Server);
    Object.assign(f.services.Process, Process);
    assert.equal(f.roster.save({ stage: "done", rosterScope: scope, members: f.saved }), true);
    f.roster.changed.Fire();
    await new Promise(setImmediate);
    f.services.Server.IsLive = () => false;
    assert.equal(sessions.size, channels.length);
    const ids = {};
    for (const { id, name, network } of channels) {
        assert.equal(f.team.isPanelOnlyPlugin(f.team.presetById(id)), false);
        const member = f.saved.find((m) => m.id === id);
        assert.equal(member.ready, true);
        assert.equal(member.scope, scope);
        const session = sessions.get(member.sessionId);
        ids[id] = member.sessionId;
        assert.equal(session.title, name);
        assert.equal(session.metadata.campTeam, id);
        assert.equal(session.agent, f.team.agentId(member));
        const shared = session.permissions.filter(rule => rule.action.startsWith("smore_") && rule.effect === "allow")
            .map(rule => rule.action);
        const expected = {
            ollie: ["smore_list_linkedin_campaigns", "smore_draft_linkedin_message"],
            rufus: ["smore_get_reddit_campaign", "smore_draft_reddit_reply", "smore_get_research_evidence"],
            tweety: ["smore_list_x_campaigns", "smore_draft_x_reply", "smore_get_research_evidence"],
        };
        assert.ok(shared.every(action => /^smore_[a-z0-9_]+$/.test(action)));
        assert.ok(expected[id].every(action => shared.includes(action)));
        for (const [other, actions] of Object.entries(expected)) {
            if (other !== id) assert.ok(actions.slice(0, 2).every(action => !shared.includes(action)));
        }
        assert.ok(!shared.some(action => /_(submit|send|approve|enroll|apply|set|save|cancel)_/.test(action)));
        assert.ok(session.permissions.some((rule) => rule.action === "*" && rule.effect === "deny"));
        const { system } = agents.get(session.agent);
        assert.match(system, new RegExp(`\\b${network}\\b`));
        assert.match(system, /MCP tools/);
        assert.ok(system.includes(`/smore-${network.toLowerCase()}`));
        const tools = [{ kind: "mcp", name: "smore" }];
        if (id === "ollie") tools.unshift({ kind: "mcp", name: "smore-linkedin" });
        assert.deepEqual(clone(member.tools), tools);
    }
    return ids;
}

function assertPinned(f, selected = "") {
    const list = f.find("side-members");
    for (const { id, name } of channels) {
        assert.equal(list.children.filter((row) => row.key === `side-member-${id}`).length, 1, name);
        const entry = f.find(`side-panel-${id}`, list);
        assert.equal(entry.text, name);
        assert.equal(entry.on, id === selected, name);
    }
}

function navigationSince(f, start) {
    return f.events.slice(start).filter(([event]) => event === "session" || event === "panel");
}

async function openChannel(f, { id, panelId }, sessionId) {
    const start = f.events.length;
    await f.find(`side-panel-${id}`).onPress();
    assertPinned(f, id);
    assert.deepEqual(navigationSince(f, start), [["session", sessionId], ["panel", panelId, { sessionId }]]);
    assert.equal(f.services.App.Route().sessionId, sessionId);
}

test("Ollie, Rufus and Tweety open and highlight their own chat with a session-scoped channel panel", async () => {
    const f = fixture(channelWorkspace());
    registerChannels(f);
    const sessions = await provisionChannels(f);
    f.focus("ordinary");
    assertPinned(f);
    for (const channel of channels) await openChannel(f, channel, sessions[channel.id]);
    assert.deepEqual([...f.panels], channels.map(({ id, panelId }) => [sessions[id], panelId]));
    for (const { id, panelId } of channels) {
        const sessionId = sessions[id];
        f.panels.delete(sessionId);
        const start = f.events.length;
        f.focus(sessionId);
        assertPinned(f, id);
        assert.deepEqual(navigationSince(f, start), [["panel", panelId, { sessionId }]]);
        assert.equal(f.services.Layout.PanelState(panelId), "visible");
    }
    for (const [key, sessionId] of [["side-leader", "leader"], ["side-member-scout", "local-scout"], ["side-member-hoot", "local-hoot"]]) {
        const start = f.events.length;
        await f.find(key).onPress();
        assert.equal(f.find(key).on, true);
        assertPinned(f);
        assert.deepEqual(navigationSince(f, start), [["session", sessionId]]);
        assert.equal(f.panels.has(sessionId), false);
    }
    for (const sessionId of [undefined, "new-session"]) {
        const start = f.events.length;
        f.focus(sessionId);
        assertPinned(f);
        assert.deepEqual(navigationSince(f, start), []);
        assert.equal(f.panels.has(sessionId), false);
    }
    for (const { panelId } of channels) {
        f.services.Layout.OpenPanel(panelId, { sessionId: "new-session" });
        assertPinned(f);
    }
});

test("channel rows survive a workspace switch and restart without reusing another workspace's chats", async () => {
    const disk = channelWorkspace();
    const f = fixture(disk);
    registerChannels(f);
    const first = await provisionChannels(f);
    const stale = channels.map(({ id }) => f.find(`side-panel-${id}`));
    f.account.Set({ workspaceId: "two" });
    assertPinned(f);
    const start = f.events.length;
    for (const row of stale) await row.onPress();
    assert.deepEqual(navigationSince(f, start), []);
    const second = await provisionChannels(f);
    assert.equal(new Set([...Object.values(first), ...Object.values(second)]).size, 6);
    for (const channel of channels) await openChannel(f, channel, second[channel.id]);
    f.account.Set({ workspaceId: "one" });
    assertPinned(f);
    for (const channel of channels) await openChannel(f, channel, first[channel.id]);
    f.dispose();
    const restored = fixture(disk);
    registerChannels(restored);
    assertPinned(restored);
    for (const channel of channels) await openChannel(restored, channel, first[channel.id]);
    restored.account.Set({ workspaceId: "two" });
    for (const channel of channels) await openChannel(restored, channel, second[channel.id]);
});

test("editing the rest of the team cannot archive pinned channel chats or remove their agents", async () => {
    const f = fixture(channelWorkspace());
    registerChannels(f);
    const { Server, Process, agents } = channelBackend(f);
    const scope = f.roster.scope();
    const members = channels.map(({ id }) => f.team.memberFromPreset(f.team.presetById(id)));
    const initial = await f.team.applyAsync({ Server, Process, scope }, { stage: "done", members });
    assert.equal(initial.ok, true, initial.error);
    const before = clone(initial.team.members);
    const edited = await f.team.applyAsync({ Server, Process, scope, previous: initial.team }, { stage: "done", members: [] });
    assert.equal(edited.ok, true, edited.error);
    assert.deepEqual(clone(edited.team.members), before);
    for (const member of before) assert.ok(agents.has(f.team.agentId(member)));
});

test("the first channel click in an empty workspace preserves the starter team and provisions all three chats once", async () => {
    const disk = channelWorkspace();
    disk.set("camp", { stage: "new", members: [] });
    const f = fixture(disk);
    assert.equal(f.roster.team().stage, "new");
    const { Server, Process, sessions } = channelBackend(f);
    Object.assign(f.services.Server, Server);
    Object.assign(f.services.Process, Process);
    f.focus("leader");
    registerChannels(f);
    const start = f.events.length;
    await f.find("side-panel-tweety").onPress();
    await new Promise(setImmediate);
    assert.equal(f.roster.team().stage, "done");
    assert.deepEqual(clone(f.saved.map(m => m.id)).sort(), ["hoot", "ollie", "rufus", "scout", "tweety"]);
    assert.equal(sessions.size, f.saved.length);
    for (const member of f.saved) {
        assert.ok(member.ready && sessions.has(member.sessionId), member.id);
        assert.equal(member.scope, f.roster.scope());
    }
    const { sessionId } = f.saved.find(m => m.id === "tweety");
    assert.deepEqual(navigationSince(f, start), [["session", sessionId], ["panel", "smore-x:main", { sessionId }]]);
    assertPinned(f, "tweety");
});

test("a first click joins channel setup and the menu reuses that chat without opening a panel on the leader", async () => {
    const f = fixture(channelWorkspace());
    const rufus = channels.find(({ id }) => id === "rufus");
    const { Server, Process, sessions } = channelBackend(f);
    Object.assign(f.services.Server, Server);
    Object.assign(f.services.Process, Process);
    f.focus("leader");
    const start = f.events.length;
    registerChannels(f, [rufus]);
    await f.find("side-panel-rufus").onPress();
    const sessionId = f.saved.find((m) => m.id === "rufus").sessionId;
    const expected = [["session", sessionId], ["panel", rufus.panelId, { sessionId }]];
    assert.deepEqual(navigationSince(f, start), expected);
    f.focus("leader");
    const menu = f.events.length;
    await f.find("side-menu-rufus").onPress();
    assert.deepEqual(navigationSince(f, menu), expected);
    assert.equal(sessions.size, 1);
    assert.equal(f.panels.has("leader"), false);
});

test("a failed channel chat open never falls back to a panel on the current session", async () => {
    const f = fixture(channelWorkspace());
    registerChannels(f);
    await provisionChannels(f);
    f.focus("ordinary");
    f.services.Tabs.Open = () => false;
    const start = f.events.length;
    for (const { id } of channels) await f.find(`side-panel-${id}`).onPress();
    assert.deepEqual(navigationSince(f, start), []);
    assert.equal(f.panels.size, 0);
    assertPinned(f);
});

test("a pending channel probe cannot take over a new session or another workspace", async () => {
    for (const interruption of ["session", "workspace"]) {
        const f = fixture(channelWorkspace());
        registerChannels(f);
        const sessions = await provisionChannels(f);
        const probe = Promise.withResolvers();
        const requests = [];
        f.services.Sessions.Get = () => null;
        f.services.Server.IsLive = () => true;
        f.services.Server.RequestAsync = (method, path) => {
            requests.push([method, path]);
            return probe.promise;
        };
        const start = f.events.length;
        const pending = channels.map(({ id }) => f.find(`side-panel-${id}`).onPress());
        assert.deepEqual(requests, channels.map(({ id }) => ["GET", `/api/session/${sessions[id]}`]));
        f.services.Server.IsLive = () => false;
        if (interruption === "workspace") f.account.Set({ workspaceId: "two" });
        else f.focus("new-session");
        probe.resolve({ ok: true });
        await Promise.all(pending);
        assert.deepEqual(navigationSince(f, start), []);
        assertPinned(f);
    }
});

test("custom teammate prompts honor the saved S’more MCP choice and distinguish a plugin with the same title", () => {
    const { team } = fixture();
    const make = (tools) => team.customMember({ members: [] }, { name: "Analyst", does: "Review campaigns", tools });
    const selected = make([{ kind: "mcp", name: "S’more MCP" }]);
    assert.deepEqual(clone(selected.tools), [{ kind: "mcp", name: "smore" }]);
    assert.match(team.systemPrompt(selected), /Never send outreach from chat/);
    assert.match(team.systemPrompt(make()), /Use S’more MCP/);
    assert.doesNotMatch(team.systemPrompt(make([])), /Use S’more MCP/);
    assert.doesNotMatch(team.systemPrompt(make([{ kind: "plugin", name: "S’more MCP" }])), /Use S’more MCP/);
});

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
    const closed = f.events.length;
    row.onPress();
    assert.equal(f.events.length, closed);
});

test("opt-in team sessions retain their own identity, and a menu cannot route a stale selection", async () => {
    const f = fixture();
    const handle = f.api.register(descriptor());
    const member = f.addSession();
    const original = clone(f.saved);
    const rows = f.team.sidebarMembers(f.saved);
    assert.equal(rows.length, 5);
    f.owners.mark({ ...f.roster.team(), members: rows });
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

test("a workspace switch invalidates open menus and previously drawn rows even after returning", async () => {
    for (const defer of [false, true]) {
        const f = fixture();
        f.api.register(descriptor());
        f.addSession();
        const before = f.roster.read();
        const panel = f.find("side-panel-lake");
        const scout = f.find("side-member-scout");
        const choice = Promise.withResolvers();
        f.services.Dialog.SelectAsync = () => choice.promise;
        const menu = f.find("side-menu-lake").onPress();
        f.account.Set({ workspaceId: "two" }, defer);
        if (!defer) {
            assert.equal(f.roster.read().members.length, 0);
            assert.ok(f.find("side-panel-lake"));
            assert.equal(f.find("side-member-scout"), undefined);
        }
        f.account.Set({}, defer);
        const start = f.events.length;
        choice.resolve("chat");
        await menu;
        panel.onPress();
        await scout.onPress();
        assert.deepEqual(f.events.slice(start).map(([event]) => event), ["toast", "toast", "toast"]);
        assert.deepEqual(clone(f.roster.read()), clone(before));
        f.find("side-panel-lake").onPress();
        assert.deepEqual(f.events.at(-1), ["panel", "smore-lake:main"]);
        await f.find("side-member-scout").onPress();
        assert.deepEqual(f.events.at(-1), ["session", "local-scout"]);
    }
});

test("late session probes cannot open tabs after a switch, replacement, unregistration or disposal", async () => {
    for (const id of ["lake", "scout", "penny"]) {
        for (const interruption of ["switch", "replace", "dispose", ...(id === "lake" ? ["unregister"] : [])]) {
            const f = fixture();
            const handle = f.api.register(descriptor());
            f.addSession();
            const probe = Promise.withResolvers();
            const started = Promise.withResolvers();
            f.services.Dialog.SelectAsync = async () => "chat";
            f.services.Sessions.Get = () => null;
            f.services.Server.IsLive = () => true;
            f.services.Server.RequestAsync = (method, path) => {
                assert.equal(method, "GET");
                assert.equal(path, `/api/session/local-${id}`);
                f.services.Server.IsLive = () => false;
                started.resolve();
                return probe.promise;
            };
            const pending = f.find(id === "lake" ? "side-menu-lake" : `side-member-${id}`).onPress();
            await started.promise;
            if (interruption === "switch") {
                f.account.Set({ workspaceId: "two" });
                f.account.Set({});
            } else if (interruption === "replace") {
                const next = f.roster.team();
                next.members.find((m) => m.id === id).sessionId = "new-session";
                assert.equal(f.roster.save(next), true);
            } else if (interruption === "unregister") {
                f.api.unregister(handle);
                f.api.register(descriptor());
            } else f.dispose();
            const start = f.events.length;
            probe.resolve({ ok: true });
            await pending;
            assert.deepEqual(f.events.slice(start).map(([event]) => event), interruption === "dispose" ? [] : ["toast"], `${id}: ${interruption}`);
        }
    }
});

test("stale owner notifications and reminder timers never assign an old session to a new folder", () => {
    const f = fixture();
    f.api.register(descriptor());
    f.addSession();
    const first = f.roster.team();
    first.members.at(-1).jobs[0].on = true;
    assert.equal(f.roster.save(first), true);
    assert.equal(f.timers.size, 1);
    const [remark] = f.timers;
    const start = f.events.length;
    f.onboarding.Set({ stage: "ready", workspaceDir: "/two" }, true);
    remark();
    f.onboarding.Changed.Fire();
    f.owners.mark(first);
    assert.equal(f.roster.save(first), false);
    assert.deepEqual(f.events.slice(start), []);
    f.onboarding.Set({ stage: "ready", workspaceDir: "/one" });
    assert.equal(f.timers.size, 1);
    const [late] = f.timers;
    f.dispose();
    assert.equal(f.timers.size, 0);
    const closed = f.events.length;
    late();
    f.owners.mark(first);
    assert.equal(f.events.length, closed);
});

test("a cold restart recovers one signed-out preset session without storing a badge or repeating setup", async () => {
    const disk = new Map();
    const original = fixture(disk);
    const old = original.api.register(descriptor());
    const member = original.addSession();
    const initial = clone(original.roster.read());
    const saved = clone([...disk]);
    original.api.setBadge(old, 3);
    original.dispose();
    assert.equal(original.api.setBadge(old, 8), false);
    assert.equal(original.api.unregister(old), false);
    const reopened = fixture(disk);
    assert.equal(reopened.startup.at(-1)[2].icon, "face:bird");
    assert.equal(reopened.find("side-panel-lake"), undefined);
    await reopened.find("side-member-lake").onPress();
    assert.deepEqual(reopened.events.at(-1), ["session", member.sessionId]);
    const fresh = reopened.api.register(descriptor());
    assert.notEqual(fresh, old);
    assert.equal(reopened.api.setBadge(old, 9), false);
    const panel = reopened.find("side-panel-lake");
    assert.equal(panel.trail, null);
    const owners = reopened.events.filter(([event]) => event === "owner");
    assert.equal(owners.length, 1);
    assert.equal(owners[0][1], member.sessionId);
    assert.equal(owners[0][2].icon, `face:${panel.lead.name}`);
    assert.equal(owners[0][2].note, "/smore-lake");
    assert.equal(reopened.team.sidebarMembers(reopened.saved).length, initial.members.length);
    assert.equal(reopened.api.unregister(fresh), true);
    const fallback = reopened.events.filter(([event]) => event === "owner").at(-1);
    assert.equal(fallback[2].icon, "face:bird");
    assert.equal(fallback[2].note, undefined);
    assert.deepEqual(clone(reopened.roster.read()), initial);
    assert.deepEqual(clone([...disk]), saved);
});

test("a missing session owner cannot strand a registration or its face during restart", () => {
    const disk = new Map();
    const first = fixture(disk);
    first.api.register(descriptor());
    first.addSession();
    first.dispose();
    const restored = fixture(disk);
    restored.services.Sessions.SetOwner = () => { throw new Error("Session not loaded"); };
    const handle = restored.api.register(descriptor());
    const face = restored.find("side-panel-lake").lead.name;
    assert.equal(restored.faces.SVG[face], svg);
    assert.equal(restored.api.unregister(handle), true);
    assert.equal(restored.faces.SVG[face], undefined);
    assert.equal(restored.api.list().length, 0);
    assert.equal(restored.team.presetById("lake"), null);
});

test("registration and pending readiness checks leave the restored roster and pending cleanup intact", async () => {
    for (const action of ["switch", "return", "dispose"]) {
        const f = fixture();
        const handle = f.api.register(descriptor());
        const member = f.addSession();
        const pending = f.services.Store.Value("camp-team-pending", { scope: member.scope, members: [member] });
        const reply = Promise.withResolvers();
        const asked = Promise.withResolvers();
        f.services.Server.IsLive = () => true;
        f.services.Server.RequestAsync = async (method, path) => {
            assert.equal(method, "GET");
            if (path === `/api/session/${member.sessionId}`) {
                f.services.Server.IsLive = () => false;
                asked.resolve();
                return reply.promise;
            }
            return { ok: true };
        };
        const check = f.roster.refresh();
        await asked.promise;
        if (action === "dispose") f.dispose();
        else {
            f.account.Set({ workspaceId: "two" });
            f.api.unregister(handle);
            f.api.register(descriptor());
            if (action === "return") f.account.Set({});
        }
        const version = f.store.Version();
        const start = f.events.length;
        reply.resolve({ ok: true, json: { data: { agent: f.team.agentId(member) } } });
        await check;
        assert.equal(f.store.Version(), version);
        assert.equal(f.events.length, start);
        assert.equal(pending.Version(), 0);
        assert.deepEqual(clone(pending.Get()), clone({ scope: member.scope, members: [member] }));
    }
});

test("unready or previously removed Ollie entries recover cleanly and legacy wildcard channel sessions upgrade permissions", async () => {
    const f = fixture(channelWorkspace());
    registerChannels(f);
    const scope = f.roster.scope();
    const { Server, Process, sessions } = channelBackend(f);
    Object.assign(f.services.Server, Server);
    Object.assign(f.services.Process, Process);

    const olliePreset = f.team.presetById("ollie");
    const rufusPreset = f.team.presetById("rufus");
    const unreadyOllie = {
        ...f.team.memberFromPreset(olliePreset),
        scope,
        dir: `/one/Team/${f.team.scopeId(scope)}/Ollie`,
        sessionId: f.team.fixedSessionId({ id: "ollie", preset: "ollie", scope }),
        ready: false,
    };
    const readyRufus = {
        ...f.team.memberFromPreset(rufusPreset),
        scope,
        dir: `/one/Team/${f.team.scopeId(scope)}/Rufus`,
        sessionId: f.team.fixedSessionId({ id: "rufus", preset: "rufus", scope }),
        ready: false,
    };
    sessions.set(readyRufus.sessionId, {
        id: readyRufus.sessionId,
        title: "Rufus",
        agent: f.team.agentId(readyRufus),
        metadata: { campTeam: "rufus", campMemberId: "rufus" },
        location: { directory: readyRufus.dir },
        permissions: [
            { action: "*", resource: "*", effect: "deny" },
            { action: "question", resource: "*", effect: "allow" },
            { action: "smore_*", resource: "*", effect: "allow" },
        ],
    });
    const origRequest = f.services.Server.RequestAsync;
    f.services.Server.RequestAsync = async (method, url, body) => {
        const path = url.replace(/^local:/, "");
        const getMatch = /^\/api\/session\/([^/]+)$/.exec(path);
        if (getMatch && method === "GET" && sessions.has(getMatch[1])) {
            return { ok: true, json: { data: clone(sessions.get(getMatch[1])) } };
        }
        if (getMatch && method === "PATCH" && sessions.has(getMatch[1])) {
            const cur = sessions.get(getMatch[1]);
            Object.assign(cur, clone(body));
            return { ok: true, json: { data: clone(cur) } };
        }
        return origRequest(method, url, body);
    };

    assert.equal(f.roster.save({ stage: "done", rosterScope: scope, members: [unreadyOllie, readyRufus] }), true);
    const rosters = f.services.Store.Value("camp-rosters", { contexts: {} });
    const stored = rosters.Get();
    stored.contexts[scope].removed = [{ id: "ollie" }];
    rosters.Set(stored);
    f.roster.changed.Fire();
    for (let i = 0; i < 6; i++) await new Promise(setImmediate);

    const recoveredOllie = f.saved.find((m) => m.id === "ollie");
    const recoveredRufus = f.saved.find((m) => m.id === "rufus");
    assert.equal(recoveredOllie.ready, true);
    assert.equal(recoveredRufus.ready, true);
    const rufusPerms = sessions.get(readyRufus.sessionId).permissions;
    assert.equal(rufusPerms.some((r) => r.action === "smore_*"), false);
    assert.equal(rufusPerms.some((r) => r.action === "smore_get_reddit_campaign" && r.effect === "allow"), true);
    assert.equal(require("./camp_smore_mcp").channelActions("unknown-channel"), undefined);
});

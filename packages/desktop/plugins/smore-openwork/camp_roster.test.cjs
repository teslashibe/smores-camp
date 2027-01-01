const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

function fixture() {
    function signal() {
        const handlers = [];
        return { Connect(fn) { handlers.push(fn); }, Fire(...args) { for (const fn of handlers) fn(...args); } };
    }
    const values = new Map();
    function Value(id, initial) {
        if (!values.has(id)) {
            let value = initial;
            const Changed = signal();
            values.set(id, { Get: () => value, Set(next) { value = next; Changed.Fire(); }, Changed });
        }
        return values.get(id);
    }
    const account = Value("account", { workspaceId: "original" });
    Value("onboarding", { workspaceDir: "/work" });
    const calls = [], tasks = [], waits = [];
    const state = { live: false, server: "local", request: async () => ({ ok: true }) };
    const Server = {
        EncodeUri: encodeURIComponent, IsLive: () => state.live, Connected: signal(), OnEvent: signal,
        async RequestAsync(method, path, body, options) {
            calls.push({ method, path, options });
            return state.request(path);
        },
    };
    const Servers = { Current: () => state.server, Changed: signal() };
    const services = { Store: { Value }, Server, Servers };
    const ctx = { GetService: key => services[key], CreateSignal: signal, Disposing: signal() };
    const task = {
        spawn(fn) { tasks.push(fn); },
        async wait(delay) { waits.push(delay); state.wait?.(); },
    };
    const mod = {};
    const source = readFileSync(require.resolve("./camp_roster"), "utf8");
    vm.runInNewContext(source, { module: mod, task, require: () => ({ agentId: member => "camp-team-" + member.id }) });
    const roster = mod.exports.install(ctx, Value("team", { stage: "done", members: [] }));
    return { state, calls, waits, account, Server, Servers, ctx, roster, start: tasks[0] };
}

test("a warm server restores the roster after early requests fail without a new connection event", async () => {
    const f = fixture();
    f.state.wait = () => { f.state.live = true; };
    f.state.request = async () => {
        if (f.calls.length === 1) throw new Error("Starting");
        return { ok: f.calls.length > 2 };
    };
    await f.start();
    assert.equal(f.calls.length, 3);
    assert.ok(f.calls.every(c => c.path === "/api/session?limit=1" && c.options.directory === "/work"));
    assert.equal(f.roster.read().available, true);
});

test("a concurrent team edit does not cancel the connectivity result or revert the edit", async () => {
    const f = fixture();
    f.state.live = true;
    let finish;
    f.state.request = () => new Promise(resolve => { finish = resolve; });
    const started = f.start();
    f.roster.save({ ...f.roster.team(), stage: "edited" });
    finish({ ok: true });
    await started;
    assert.equal(f.roster.read().available, true);
    assert.equal(f.roster.team().stage, "edited");
});

test("late successes cannot restore a disconnected, switched or disposed roster", async () => {
    for (const cancel of [f => f.Server.Connected.Fire(false), f => f.account.Set({ workspaceId: "other" }), f => f.ctx.Disposing.Fire()]) {
        const f = fixture();
        f.state.live = true;
        f.state.request = async () => { cancel(f); return { ok: true }; };
        await f.start();
        assert.equal(f.roster.read().available, false);
        assert.equal(f.calls.length, 1);
    }
});

test("retries stop when the server stays unavailable and never send a local directory to another server", async () => {
    const f = fixture();
    f.state.live = true;
    f.state.server = "remote";
    f.Servers.Changed.Fire();
    f.state.request = async () => ({ ok: false });
    await f.roster.refresh();
    assert.equal(f.calls.length, 5);
    assert.ok(f.calls.every(c => c.options.server === "remote" && !("directory" in c.options)));
    assert.equal(f.roster.read().available, false);
});

function teammate(f, failure, session = { agent: "camp-team-hoot" }) {
    f.state.live = true;
    f.roster.save({ ...f.roster.team(), members: [{ id: "hoot", name: "Hoot", dir: "/work/Team/Hoot", sessionId: "hoot-chat" }] });
    let requests = 0;
    f.state.request = async path => {
        if (path === "/api/session?limit=1") return { ok: true };
        if (path === "/api/session/hoot-chat") return { ok: true, json: { data: session } };
        assert.equal(path, "/api/agent/camp-team-hoot");
        return failure(++requests);
    };
    return () => requests;
}

test("an existing session becomes ready once the server loads its agent", async () => {
    const f = fixture();
    const calls = teammate(f, n => n < 3 ? { ok: false, status: 404 } : { ok: true, status: 200 });
    await f.start();
    assert.equal(calls(), 3);
    assert.equal(f.roster.read().members[0].ready, true);
    assert.ok(f.calls.slice(1).every(c => c.options.directory === "/work/Team/Hoot"));
});

test("genuinely missing, forbidden, archived and mismatched teammates stay unavailable", async () => {
    for (const [status, session, count] of [
        [404, undefined, 5], [403, undefined, 1],
        [404, { agent: "camp-team-hoot", time: { archived: 1 } }, 1], [200, { agent: "other" }, 1],
    ]) {
        const f = fixture();
        const calls = teammate(f, () => ({ ok: status === 200, status }), session);
        await f.start();
        assert.equal(calls(), count);
        assert.equal(f.roster.read().members[0].ready, false);
    }
});

test("a member check never overwrites an edit made while waiting for registration", async () => {
    const f = fixture();
    const calls = teammate(f, () => ({ ok: false, status: 404 }));
    f.state.wait = () => f.roster.save({ ...f.roster.team(), members: [] });
    await f.start();
    assert.equal(calls(), 1);
    assert.equal(f.roster.read().members.length, 0);
});

test("sidebarVisibility marks Penny and Rivet as hidden by design until opted in", () => {
    const mod = {};
    const source = readFileSync(require.resolve("./camp_roster"), "utf8");
    vm.runInNewContext(source, { module: mod, task: { spawn() {}, wait: async () => {} }, require: () => ({}) });
    const { sidebarVisibility, OPT_IN_TEAM } = mod.exports;
    assert.ok(OPT_IN_TEAM.penny);
    assert.ok(OPT_IN_TEAM.rivet);
    assert.deepEqual(JSON.parse(JSON.stringify(sidebarVisibility({ id: "penny" }, []))), {
        visible: false,
        hiddenByDesign: true,
        reason: OPT_IN_TEAM.penny,
    });
    assert.deepEqual(JSON.parse(JSON.stringify(sidebarVisibility({ id: "rivet" }, []))), {
        visible: false,
        hiddenByDesign: true,
        reason: OPT_IN_TEAM.rivet,
    });
    assert.deepEqual(JSON.parse(JSON.stringify(sidebarVisibility({ id: "penny" }, [{ id: "penny", preset: "penny" }]))), {
        visible: true,
        hiddenByDesign: false,
        reason: "saved",
    });
});

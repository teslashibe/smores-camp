const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { mkdtempSync, readFileSync, realpathSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const vm = require("node:vm");

const passthrough = ["smore_get_watching", "smore_get_signals", "smore_get_top_posts", "smore_get_reddit_post_comments", "smore_get_draft"];
const virtual = ["rufus_stage_post", "rufus_stage_reply", "rufus_check_draft"];
const denied = ["smore_submit_reddit_outreach", "smore_draft_reddit_post", "smore_get_linkedin_activity_policy"];
const endpoint = "local:/api/experimental/mcp/smore-reddit";
const automation = "local:/api/experimental/automation";
const clone = (value) => JSON.parse(JSON.stringify(value));
const next = () => new Promise((resolve) => setImmediate(resolve));
const descriptor = {
    id: "rufus", name: "Rufus", role: "Reddit outreach", line: "Find community trends", says: "Which communities?",
    faceSvg: '<svg viewBox="0 0 24 24"><circle cx="8" cy="8" r="6"/></svg>',
    pluginId: "smore-reddit", panelId: "smore-reddit:main", slash: "/smore-reddit", requiresSmoreAuth: true,
    jobs: ["trend-scan", "comment-check"].map((id) => ({ id, title: id, line: id, choices: ["hourly"], prompt: `Run ${id}` })),
};

function signal() {
    const callbacks = [];
    return {
        Connect: (fn) => callbacks.push(fn),
        Fire(...args) { for (const fn of callbacks) fn(...args); },
    };
}

function fixture(t) {
    const folder = mkdtempSync(join(realpathSync(tmpdir()), "camp-rufus-"));
    const trace = [], requests = [], changes = [], tools = [], childSpecs = [], local = [], children = [], runs = [];
    const methods = new Map(), values = new Map(), live = new Map(), answers = new Map();
    const commands = new Map(), events = new Map(), jobs = new Map(), choices = [], notices = [];
    const task = {
        spawn: (fn) => Promise.resolve().then(fn),
        defer: (fn) => Promise.resolve().then(fn),
        delay: (s, fn) => setTimeout(fn, s * 1000),
        cancel: clearTimeout,
        wait: () => new Promise((resolve) => setTimeout(resolve, 1)),
    };
    const modules = new Map();
    function load(id) {
        if (modules.has(id)) return modules.get(id).exports;
        const file = join(__dirname, `${id}.js`);
        const mod = { exports: {} };
        modules.set(id, mod);
        vm.runInNewContext(readFileSync(file, "utf8"), { module: mod, exports: mod.exports, require: load, task, console, Date }, { filename: file });
        return mod.exports;
    }
    const team = load("./camp_team");
    const campRoster = load("./camp_roster");
    function value(key, initial) {
        let data = clone(initial);
        const Changed = signal();
        if (!values.has(key)) values.set(key, {
            Get: () => clone(data), Changed,
            Set(input) {
                if (JSON.stringify(input) === JSON.stringify(data)) return;
                data = clone(input);
                Changed.Fire();
            },
        });
        return values.get(key);
    }
    const state = { workspaceId: "work", server: "local", session: null, hold: false };
    const members = team.PRESETS.map((preset) => ({
        ...team.memberFromPreset(preset), sessionId: `ses_${preset.id}`, dir: `${folder}/${preset.name}`, ready: true,
    }));
    const scope = campRoster.context({}, { workspaceId: state.workspaceId }, "local", "profile-1");
    value("camp-profile-id", "profile-1");
    const store = value("camp", { stage: "done", rosterScope: scope, members });
    const account = value("account", { workspaceId: state.workspaceId });
    function use(name) {
        if (!live.has(name)) live.set(name, { Changed: signal(), Generation: () => live.get(name).generation,
            Get: () => methods.get(name) || null, generation: 0 });
        return live.get(name);
    }
    function provide(name, api) {
        const entry = use(name);
        methods.set(name, api);
        entry.generation++;
        entry.Changed.Fire("active");
        return { Changed: entry.Changed, Withdraw() {
            methods.delete(name);
            entry.generation++;
            entry.Changed.Fire("pending");
        } };
    }
    let profile = "profile-1";
    const channelAccount = provide("camp.smore.mcp.reddit", {
        get account() { return state.hold ? null : { workspaceId: state.workspaceId, profile }; },
        openAccount() { state.dialog = "workspaces"; },
    });
    const server = {
        EncodeUri: encodeURIComponent, Connected: signal(), IsLocal: () => state.server === "local",
        IsLive: () => true, CanWrite: () => true, Invalidate() {},
        OnEvent(kind) {
            if (!events.has(kind)) events.set(kind, signal());
            return events.get(kind);
        },
        async RequestAsync(method, path, body, options) {
            if (path.startsWith("local:")) local.push(clone({ method, path, body, options }));
            else {
                if (path === "/api/session?limit=1") return { ok: true };
                if (path.startsWith("/api/agent/")) return { ok: true };
                const id = path.startsWith("/api/session/") ? decodeURIComponent(path.slice("/api/session/".length)) : "";
                const member = members.find((m) => m.sessionId === id);
                if (member) return { ok: true, json: { data: { id, agent: team.agentId(member) } } };
            }
            if (path === "local:/api/mcp") {
                const data = state.mcp ? [{ name: "smore-reddit", status: { status: state.mcp } }] : [];
                return { ok: true, json: { location: { directory: state.location || options.directory }, data } };
            }
            if (path === endpoint) {
                changes.push(clone({ method, body, options }));
                if (method === "PUT" && state.onPut) await state.onPut();
                state.mcp = method === "PUT" ? state.status || "connected" : null;
                return { ok: true, status: 204 };
            }
            if (path === automation) {
                if (method === "GET") return { ok: true, json: { data: clone([...jobs.values()]) } };
                const job = { ...clone(body), directory: options.directory, id: randomUUID(), status: "active" };
                jobs.set(job.id, job);
                return { ok: true, json: { data: clone(job) } };
            }
            if (path.startsWith(automation + "/")) {
                const [id, action] = path.slice(automation.length + 1).split("/");
                const job = jobs.get(id);
                if (!job) return { ok: false, status: 404 };
                if (method === "PATCH") Object.assign(job, clone(body));
                if (method === "POST") job.status = action === "pause" ? "paused" : "active";
                return { ok: true, json: { data: clone(job) } };
            }
            if (path.startsWith("local:/api/agent/")) return { ok: true };
            if (path === "local:/api/session" && method === "POST") {
                state.session = clone({ ...body, time: { created: 1 } });
            } else if (!state.session) return { ok: false, status: 404 };
            else if (method === "PATCH" || method === "POST") Object.assign(state.session, clone(body));
            return { ok: true, json: { data: clone(state.session) } };
        },
    };
    const services = {
        Contracts: { Provide: provide, Use: use },
        Store: { Value: value, Memory: value }, System: { RandomId: randomUUID }, Server: server,
        Servers: { Current: () => state.server, Changed: signal() },
        Dialog: {
            async SelectAsync({ options }) {
                const choice = choices.shift();
                assert.ok(options.some((o) => o.value === choice));
                return choice;
            },
            async ConfirmAsync() { return choices.shift(); },
        },
        Toast: { Info(text) { notices.push(text); } },
        Process: {
            async RunAsync(spec) {
                runs.push(clone(spec));
                return { ok: true, stdout: JSON.stringify({ ok: true, path: folder, dirs: { rufus: folder } }) };
            },
            Spawn(spec) {
                childSpecs.push(clone(spec));
                const child = spawn("python3", spec.args, { cwd: folder, env: { PATH: process.env.PATH } });
                children.push(child);
                const Output = signal(), Exited = signal();
                child.stdout.on("data", (chunk) => {
                    const text = chunk.toString();
                    Output.Fire("stdout", text.slice(0, 5));
                    Output.Fire("stdout", text.slice(5));
                });
                child.stderr.on("data", () => Output.Fire("stderr", "ignored"));
                child.on("exit", () => Exited.Fire());
                child.stdin.write(spec.stdin);
                return {
                    Output, Exited, Running: () => !child.killed && child.exitCode === null,
                    Kill: () => child.kill(), Write(text) { child.stdin.write(text); return true; },
                };
            },
        },
    };
    const ctx = {
        GetService: (name) => services[name], Disposing: signal(), CreateSignal: signal,
        AddCommand(spec) {
            commands.set(spec.id, spec);
            return { Withdraw: () => commands.delete(spec.id) };
        },
    };
    const roster = campRoster.install(ctx, store);
    const camp = {
        ctx, changed: signal(), team: { roster, state: { phase: "closed" }, changed: signal() },
        models: { usable: () => null, cannotRun: () => false },
        readOnboarding: () => ({ account: "in", userId: "person" }),
        account: { state: () => ({ phase: "ready", workspace: { id: state.workspaceId } }) },
    };
    load("./camp_plugin_teammates").install(camp);
    const relay = load("./camp_channel_relay");
    relay.install({ forced: true });
    assert.equal(methods.has("camp.rufus.mcp"), false);
    relay.install(camp);
    const teammates = methods.get("camp.teammates");
    const handle = teammates.register(descriptor);
    const bridge = () => methods.get("camp.rufus.mcp");
    function connect(workspaceId = state.workspaceId, prof = profile) {
        return provide("smore-reddit.rufus", {
            workspaceId, profile: prof,
            disconnect() { state.disconnected = true; },
            request(id) {
                trace.push(["request", id]);
                queueMicrotask(() => {
                    trace.push(["take", id]);
                    const job = bridge().take(id);
                    if (!job) return;
                    requests.push(clone(job));
                    const names = [...passthrough, ...denied];
                    let value = names.map((name) => ({ name, description: name, inputSchema: { type: "object" } }));
                    if (job.method === "tools/call") {
                        const { name, arguments: args } = job.params;
                        tools.push(clone({ name, args, id }));
                        value = name === "rufus_stage_reply" ? { staged: true, item_id: args.comment_fullname } : { name, args };
                        if (name === "smore_get_watching") value = { subreddits: [] };
                    }
                    answers.set(id, JSON.stringify(state.answer || { ok: true, value }));
                });
                return true;
            },
            take(id) {
                trace.push(["result", id]);
                if (state.hold || !answers.has(id)) return null;
                const answer = answers.get(id);
                answers.delete(id);
                return answer;
            },
        });
    }
    let closed = false;
    function dispose() {
        if (closed) return;
        closed = true;
        ctx.Disposing.Fire();
    }
    t.after(async () => {
        dispose();
        for (const child of children) if (!child.killed && child.exitCode === null) child.kill();
        await next();
        rmSync(folder, { recursive: true, force: true });
    });
    async function until(done) {
        const deadline = Date.now() + 10000;
        while (!done()) {
            if (Date.now() > deadline) assert.fail("Rufus did not reach the expected state");
            await new Promise((resolve) => setTimeout(resolve, 5));
        }
    }
    async function ready(count = 1) {
        await until(() => changes.filter((r) => r.method === "PUT").length === count);
        return changes.at(-1).body.config;
    }
    function send(body, extra = {}) {
        const config = changes.filter((r) => r.method === "PUT").at(-1).body.config;
        return fetch(config.url, {
            method: "POST", headers: { "Content-Type": "application/json", ...config.headers, ...extra },
            body: JSON.stringify({ jsonrpc: "2.0", ...body }), signal: AbortSignal.timeout(5000),
        });
    }
    async function call(name, args, sessionId = state.session.id) {
        const response = await send({ id: 8, method: "tools/call", params: { name, arguments: args, _meta: { "ai.opencode/sessionID": sessionId } } });
        assert.equal(response.status, 200);
        return (await response.json()).result;
    }
    const parked = () => values.get("camp-rosters").Get().contexts[scope]?.team;
    const workspace = (id) => {
        state.workspaceId = id;
        account.Set({ workspaceId: id });
        channelAccount.Changed.Fire();
    };
    return { trace, requests, changes, tools, childSpecs, local, children, runs, state, members: clone(members), store, camp, relay, scope,
        connect, roster, parked, workspace, get bridge() { return bridge(); }, channelAccount, profile: (p) => { profile = p; },
        ready, until, send, call, dispose, methods, services, account, folder, team, commands, choices, jobs, notices,
        unregister: () => teammates.unregister(handle) };
}

test("a signed-out or mismatched context leaves every session alone until the sidebar and Camp agree", async (t) => {
    const f = fixture(t);
    assert.deepEqual(Object.keys(f.bridge), ["take", "session"]);
    assert.equal(f.bridge.session(), null);
    assert.equal(f.bridge.take("unknown"), null);
    await next();
    assert.deepEqual(f.store.Get().members, f.members);
    const sessions = () => f.local.filter((r) => r.path === "local:/api/session" && r.method === "POST").length;
    const wrong = f.connect("another-workspace");
    await next();
    wrong.Withdraw();
    assert.equal(sessions(), 0);
    assert.equal(f.commands.size, 0);
    f.state.hold = true;
    const grant = f.connect();
    await next();
    assert.equal(sessions(), 0);
    assert.equal(f.bridge.session(), null);
    f.state.hold = false;
    f.channelAccount.Changed.Fire();
    await f.until(() => f.commands.has("rufus-routines"));
    assert.equal(sessions(), 1);
    f.state.hold = true;
    f.channelAccount.Changed.Fire();
    assert.equal(f.bridge.session(), null);
    assert.ok(f.children[0].killed);
    assert.equal(f.commands.size, 0);
    f.state.hold = false;
    f.channelAccount.Changed.Fire();
    await f.until(() => f.commands.has("rufus-routines"));
    f.profile("profile-2");
    f.channelAccount.Changed.Fire();
    assert.equal(f.bridge.session(), null);
    assert.equal(f.commands.size, 0);
    grant.Withdraw();
    f.dispose();
});

test("a real Rufus preset and scoped root receive a private, runtime-only loopback endpoint", async (t) => {
    const f = fixture(t);
    const grant = f.connect();
    const config = await f.ready();
    const saved = f.store.Get();
    const rufus = saved.members.at(-1);
    assert.deepEqual(saved.members.slice(0, -1), f.members);
    assert.equal(rufus.id, "rufus");
    assert.equal(rufus.sessionId, f.team.fixedSessionId(rufus));
    assert.equal(f.bridge.session(), rufus.sessionId);
    assert.equal(f.state.session.agent, f.team.agentId(rufus));
    assert.equal(f.state.session.metadata.campTeam, "rufus");
    assert.equal(f.state.session.location.directory, f.folder);
    assert.deepEqual(clone(rufus.tools), [{ kind: "mcp", name: "smore-reddit" }, { kind: "mcp", name: "smore" }]);
    assert.deepEqual(rufus.jobs.map((j) => j.id), ["trend-scan", "comment-check"]);
    assert.ok(rufus.jobs.every((j) => !j.on && !j.automationId && j.prompt === `Run ${j.id}`));
    assert.match(f.team.systemPrompt(rufus), /nothing is published or sent from this chat/i);
    assert.match(f.team.systemPrompt(rufus), /\/rufus-routines/);
    assert.ok(f.state.session.permissions.some((rule) => rule.action === "*" && rule.effect === "deny"));
    assert.ok(!f.state.session.permissions.some((rule) => /submit_reddit/.test(rule.action)));
    assert.equal(f.childSpecs[0].program, "openwork-python");
    assert.equal(f.childSpecs[0].keepStdin, true);
    assert.equal(config.type, "remote");
    assert.equal(config.oauth, false);
    assert.equal(config.headers["X-Camp-Relay-Pid"], String(f.children[0].pid));
    assert.match(config.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    assert.match(config.headers["X-Camp-Rufus"], /^[\w-]{43}$/);
    assert.equal(f.changes[0].options.directory, f.folder);
    assert.ok(f.local.every((r) => r.path.startsWith("local:") && r.options.directory === f.folder));
    assert.ok(!JSON.stringify(f.runs).includes(config.headers["X-Camp-Rufus"]));
    assert.equal((await f.send({ method: "ping", id: 1 }, { "X-Camp-Rufus": "wrong" })).status, 403);
    assert.equal((await f.send({ method: "ping", id: 1 }, { Origin: "https://example.org" })).status, 403);
    const init = await (await f.send({ method: "initialize", id: 1, params: { protocolVersion: "2025-11-25" } })).json();
    assert.equal(init.result.serverInfo.name, "smore-reddit");
    assert.match(init.result.instructions, /rufus_stage_post/);
    const catalog = await (await f.send({ method: "tools/list", id: 2 })).json();
    assert.deepEqual(catalog.result.tools.map((tool) => tool.name).sort(), [...passthrough, ...virtual].sort());
    const staged = await f.call("rufus_stage_reply", {
        subreddit: "gardening", post_fullname: "t3_abc123", comment_fullname: "t1_xyz", body: "Thanks", idempotency_key: "chat-0001",
    });
    assert.deepEqual(JSON.parse(staged.content[0].text), { staged: true, item_id: "t1_xyz" });
    const read = await f.call("smore_get_watching", { limit: 5 });
    assert.deepEqual(JSON.parse(read.content[0].text), { subreddits: [] });
    assert.ok(f.requests.every((r) => r.sessionId === rufus.sessionId && r.directory === rufus.dir && r.workspaceId === "work"));
    assert.ok(f.trace.every(([, id]) => /^[a-f0-9-]{36}$/.test(id)));
    assert.equal((await f.call("smore_submit_reddit_outreach", { rows: [] })).isError, true);
    assert.equal((await f.call("rufus_stage_reply", { subreddit: "gardening" })).isError, true);
    assert.equal((await f.call("ollie_unknown", {})).isError, true);
    assert.equal(f.tools.length, 2);
    grant.Withdraw();
    assert.equal(f.bridge.session(), null);
    assert.ok(f.children[0].killed);
    assert.equal(f.commands.size, 0);
    await f.until(() => f.changes.length === 2);
    assert.deepEqual(f.changes[1], { method: "DELETE", body: null, options: { directory: rufus.dir, timeout: 20 } });
    f.connect();
    assert.notEqual((await f.ready(2)).headers["X-Camp-Rufus"], config.headers["X-Camp-Rufus"]);
    f.dispose();
    assert.ok(f.children[1].killed);
    assert.equal(f.methods.has("camp.rufus.mcp"), false);
});

test("only the chat’s own session can call a tool and every other session is refused", async (t) => {
    const f = fixture(t);
    f.connect();
    await f.ready();
    for (const member of f.members) assert.equal((await f.call("smore_get_signals", { subreddit: "gardening" }, member.sessionId)).isError, true);
    const noOwner = await f.send({ method: "tools/call", id: 1, params: { name: "smore_get_signals", arguments: {} } });
    assert.equal((await noOwner.json()).result.isError, true);
    assert.equal(f.tools.length, 0);
    assert.equal((await f.call("smore_get_signals", { subreddit: "gardening" })).isError, false);
    f.dispose();
});

test("a pre-existing Rufus session with empty permissions is patched before the relay mounts", async (t) => {
    const f = fixture(t);
    const rufus = f.team.memberFromPreset(descriptor);
    rufus.scope = f.scope;
    const rules = f.relay.permissions();
    f.state.session = { id: f.team.fixedSessionId(rufus), title: "Rufus", agent: f.team.agentId(rufus), permissions: [],
        metadata: { campTeam: "rufus" }, location: { directory: f.folder }, time: { created: 1 } };
    assert.equal(f.relay.limited(f.state.session.permissions), false);
    f.connect();
    await f.until(() => f.commands.has("rufus-routines"));
    assert.equal(JSON.stringify(f.state.session.permissions), JSON.stringify(rules));
    assert.ok(f.local.some((r) => r.method === "PATCH" && JSON.stringify(r.body?.permissions) === JSON.stringify(rules)));
    assert.equal(f.local.filter((r) => r.path === "local:/api/session" && r.method === "POST").length, 0);
    f.dispose();
});

test("enabling a routine requires explicit confirmation, targets Rufus alone and can be paused", async (t) => {
    const f = fixture(t);
    f.connect();
    await f.until(() => f.commands.has("rufus-routines"));
    const command = f.commands.get("rufus-routines");
    assert.equal(command.slash?.name, "rufus-routines");
    assert.equal(command.slash?.description, "Schedule or pause Trend scan and Comment check");
    const schedule = (...choices) => {
        f.choices.push(...choices);
        return command.run();
    };
    await schedule("trend-scan", "hourly", false);
    assert.equal(f.jobs.size, 0);
    await schedule("trend-scan", "hourly", true);
    assert.equal(f.jobs.size, 1);
    const saved = f.store.Get().members.at(-1);
    const first = f.jobs.get(saved.jobs[0].automationId);
    assert.equal(first.sessionID, f.state.session.id);
    assert.equal(first.action.to.session, f.state.session.id);
    assert.equal(first.action.prompt, saved.jobs[0].prompt);
    assert.equal(first.trigger.cron, f.team.scheduleOf("hourly").cron);
    assert.equal(first.status, "active");
    assert.equal(saved.jobs[1].on, false);
    await schedule("comment-check", "hourly", true);
    await schedule("trend-scan", "off");
    assert.equal(first.status, "paused");
    assert.equal(f.jobs.size, 2);
    assert.deepEqual(f.store.Get().members.at(-1).jobs.map((j) => j.on), [false, true]);
    assert.deepEqual(f.store.Get().members.slice(0, -1), f.members);
    first.sessionID = f.members[0].sessionId;
    await schedule("comment-check", "hourly", true);
    assert.equal(first.status, "paused");
    assert.equal(f.store.Get().members.at(-1).jobs[1].on, true);
});

test("a workspace change pauses routines and the same workspace coming back resumes them", async (t) => {
    const f = fixture(t);
    const grant = f.connect();
    await f.until(() => f.commands.has("rufus-routines"));
    const command = f.commands.get("rufus-routines");
    for (const name of ["trend-scan", "comment-check"]) {
        f.choices.push(name, "hourly", true);
        await command.run();
    }
    const [mine, moved] = f.store.Get().members.at(-1).jobs.map((j) => f.jobs.get(j.automationId));
    moved.action.to.session = f.members[0].sessionId;
    grant.Withdraw();
    assert.equal(f.bridge.session(), null);
    assert.equal(f.commands.has("rufus-routines"), false);
    await f.until(() => f.store.Get().members.at(-1).jobs[0].paused === true);
    assert.equal(mine.status, "paused");
    assert.equal(moved.status, "active");
    assert.deepEqual(f.store.Get().members.at(-1).jobs.map((j) => [j.on, j.paused]), [[true, true], [true, false]]);
    assert.deepEqual(f.store.Get().members.slice(0, -1), f.members);
    assert.equal(f.local.filter((r) => r.path.endsWith("/pause")).length, 1);
    moved.action.to.session = f.state.session.id;
    f.connect();
    await f.until(() => f.commands.has("rufus-routines"));
    await f.until(() => mine.status === "active");
    assert.equal(f.store.Get().members.at(-1).jobs[0].paused, false);
    assert.equal(f.jobs.size, 2);
    assert.equal(f.local.filter((r) => r.path.endsWith("/resume")).length, 1);
    assert.deepEqual(f.store.Get().members.at(-1).jobs.map((j) => j.on), [true, true]);
    f.dispose();
});

test("a different Camp workspace pauses routines, parks the pause in that workspace’s roster and resumes them when it returns", async (t) => {
    const f = fixture(t);
    const grant = f.connect();
    await f.until(() => f.commands.has("rufus-routines"));
    f.choices.push("trend-scan", "hourly", true);
    await f.commands.get("rufus-routines").run();
    const [job] = f.jobs.values();
    assert.equal(f.roster.isCurrent(f.scope), true);
    f.workspace("another");
    await f.until(() => job.status === "paused");
    assert.equal(f.roster.isCurrent(f.scope), false);
    assert.deepEqual(f.store.Get().members, []);
    assert.equal(f.bridge.session(), null);
    assert.equal(f.commands.has("rufus-routines"), false);
    const parked = f.parked().members.at(-1).jobs[0];
    assert.equal(parked.on, true);
    assert.equal(parked.paused, true);
    assert.ok(!f.notices.some((text) => /could not be confirmed/.test(text)));
    assert.equal(f.local.filter((r) => r.path.endsWith("/resume")).length, 0);
    grant.Withdraw();
    f.workspace("work");
    f.connect();
    await f.until(() => job.status === "active");
    await f.until(() => f.store.Get().members.at(-1)?.jobs[0].paused === false);
    await f.until(() => f.commands.has("rufus-routines"));
    assert.equal(f.parked().members.at(-1).jobs[0].paused, false);
    assert.equal(f.local.filter((r) => r.path.endsWith("/resume")).length, 1);
    f.dispose();
});

test("an existing MCP entry is left intact, a failed connection is withdrawn and the wait grows between failures", async (t) => {
    const f = fixture(t);
    f.state.mcp = "disabled";
    f.connect();
    await f.until(() => f.children[0]?.killed);
    assert.deepEqual(f.changes, []);
    assert.equal(f.commands.size, 0);
    f.state.mcp = null;
    f.state.status = "failed";
    await f.until(() => f.changes.length === 2);
    assert.deepEqual(f.changes.map((r) => r.method), ["PUT", "DELETE"]);
    assert.ok(f.children[1].killed);
    assert.equal(f.commands.size, 0);
    assert.equal(f.children.length, 2);
    f.dispose();
});

test("a removed teammate loses its endpoint, routines command and relay", async (t) => {
    const f = fixture(t);
    const grant = f.connect();
    await f.until(() => f.commands.has("rufus-routines"));
    f.unregister();
    await f.until(() => !f.commands.has("rufus-routines"));
    assert.equal(f.bridge.session(), null);
    assert.ok(f.children[0].killed);
    grant.Withdraw();
    await f.until(() => f.changes.length === 2);
    f.dispose();
});

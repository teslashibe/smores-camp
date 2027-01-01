const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { createHash, randomUUID } = require("node:crypto");
const { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const vm = require("node:vm");

const alias = "smore_lookup_linkedin_company_posts_aa8e30936c1f";
const denied = [
    "smore_create_linkedin_campaign", "smore_append_linkedin_campaign", "smore_submit_linkedin_outreach",
    "smore_submit_linkedin_message", "smore_apply_linkedin_automation", "smore_set_linkedin_account_automation",
    "smore_lookup_linkedin_company_posts_0123456789ab", "smore_lookup_people_search_extra", "smore_lookup_x_search",
    "smore_get_draft", "smore_mark_linkedin_conversation", "smore_lookup_linkedin_invite",
];
const listed = [
    "smore_lookup_people_search", "smore_lookup_linkedin_company_posts", alias, "smore_lookup_linkedin_post_search",
    "smore_lookup_linkedin_search_posts", "smore_lookup_linkedin_post_comments", "smore_list_linkedin_connections", "smore_list_linkedin_people",
    "smore_get_linkedin_activity_policy", "smore_draft_linkedin_message", "smore_save_linkedin_template", "smore_preview_linkedin_template",
    "smore_set_linkedin_automation_defaults", "smore_get_linkedin_automation_defaults",
];
const virtual = ["ollie_save_icp", "ollie_stage_leads", "ollie_stage_sequence", "ollie_check_draft"];
const bearer = "fixture-only-grant";
const endpoint = "local:/api/experimental/mcp/smore-linkedin";
const automation = "local:/api/experimental/automation";
const clone = (value) => JSON.parse(JSON.stringify(value));
const next = () => new Promise((resolve) => setImmediate(resolve));

function signal() {
    const callbacks = [];
    return {
        Connect: (fn) => callbacks.push(fn),
        Fire(...args) { for (const fn of callbacks) fn(...args); },
    };
}

function fixture(t, { manualDelay = false } = {}) {
    const folder = mkdtempSync(join(realpathSync(tmpdir()), "camp-ollie-"));
    const playbook = join(folder, "playbook.md");
    writeFileSync(playbook, "My own notes\n");
    const trace = [], requests = [], changes = [], tools = [], childSpecs = [], local = [], children = [], runs = [];
    const methods = new Map(), values = new Map(), live = new Map(), answers = new Map();
    const commands = new Map(), events = new Map(), jobs = new Map(), choices = [];
    const timers = new Set(), pendingDelays = new Set();
    const task = {
        spawn: (fn) => Promise.resolve().then(fn),
        defer: (fn) => Promise.resolve().then(fn),
        delay(s, fn) {
            if (manualDelay) {
                const entry = { s, fn };
                pendingDelays.add(entry);
                return entry;
            }
            const timer = setTimeout(() => {
                timers.delete(timer);
                fn();
            }, s * 1000);
            timers.add(timer);
            return timer;
        },
        cancel(handle) {
            if (manualDelay) {
                pendingDelays.delete(handle);
                return;
            }
            timers.delete(handle);
            clearTimeout(handle);
        },
        wait: () => new Promise((resolve) => setTimeout(resolve, 1)),
    };
    function flushDelays(predicate = () => true) {
        const due = [...pendingDelays].filter(predicate);
        for (const entry of due) {
            pendingDelays.delete(entry);
            entry.fn();
        }
        return due.length;
    }
    const modules = new Map();
    let advance = 0;
    class Clock extends Date {
        static now() { return Date.now() + advance; }
    }
    function load(id) {
        if (modules.has(id)) return modules.get(id).exports;
        const file = join(__dirname, `${id}.js`);
        const mod = { exports: {} };
        modules.set(id, mod);
        vm.runInNewContext(readFileSync(file, "utf8"), { module: mod, exports: mod.exports, require: load, task, Date: Clock }, { filename: file });
        return mod.exports;
    }
    const team = load("./camp_team");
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
    const state = { account: "in", userId: "person", workspaceId: "work", server: "local", session: null, hold: false };
    const members = team.PRESETS.map((preset) => ({
        ...team.memberFromPreset(preset), sessionId: `ses_${preset.id}`, dir: `${folder}/${preset.name}`, ready: true,
    }));
    const scope = "camp-profile";
    const store = value("camp", { stage: "done", rosterScope: scope, members });
    const account = value("account", { workspaceId: state.workspaceId });
    const roster = {
        scope: () => scope, isCurrent: (s) => s === scope, team: store.Get, changed: store.Changed,
        read: () => ({ scope, available: true, members: store.Get().members }),
        save(team) { store.Set(team); return true; },
    };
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
        return { Withdraw() {
            methods.delete(name);
            entry.generation++;
            entry.Changed.Fire("pending");
        } };
    }
    const server = {
        EncodeUri: encodeURIComponent, Connected: signal(), IsLocal: () => state.server === "local",
        IsLive: () => true, CanWrite: () => true, Invalidate() {},
        OnEvent(kind) {
            if (!events.has(kind)) events.set(kind, signal());
            return events.get(kind);
        },
        async RequestAsync(method, path, body, options) {
            local.push(clone({ method, path, body, options }));
            if (path === "local:/api/mcp") {
                const data = state.mcp ? [{ name: "smore-linkedin", status: { status: state.mcp } }] : [];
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
        Toast: { Info() {} },
        Process: {
            async RunAsync(spec) {
                runs.push(clone(spec));
                return { ok: true, stdout: JSON.stringify({ ok: true, path: folder, dirs: { ollie: folder } }) };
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
        GetService: (name) => services[name], Disposing: signal(),
        AddCommand(spec) {
            commands.set(spec.id, spec);
            return { Withdraw: () => commands.delete(spec.id) };
        },
    };
    const camp = {
        ctx, changed: signal(), team: { roster, state: { phase: "closed" }, changed: signal() },
        models: { usable: () => null, cannotRun: () => false },
        ollieUser: state.userId,
        readOnboarding: () => ({ account: state.account, userId: state.userId }),
        actions: { auth: { openDialog() { state.dialog = "sign-in"; } } },
        account: { state: () => ({ phase: "ready", workspace: { id: state.workspaceId } }),
            openWorkspaces() { state.dialog = "workspaces"; } },
    };
    load("./camp_plugin_teammates").install(camp);
    const connector = load("./camp_ollie_mcp");
    connector.install({ forced: true });
    for (const id of ["camp.smore.mcp", "camp.ollie.mcp", "camp.smore.mcp.linkedin", "camp.smore.mcp.reddit", "camp.smore.mcp.x"]) {
        assert.equal(methods.has(id), false);
    }
    connector.install(camp);
    const teammates = methods.get("camp.teammates");
    const handle = teammates.register({
        id: "ollie", name: "Ollie", role: "LinkedIn outreach", line: "Find buying signals", says: "Who should we meet?",
        faceSvg: '<svg viewBox="0 0 24 24"><circle cx="8" cy="8" r="6"/></svg>',
        pluginId: "smore-linkedin", panelId: "smore-linkedin:main", slash: "/smore-linkedin", requiresSmoreAuth: true,
        jobs: ["signal-hunt", "inbox-check"].map((id) => ({ id, title: id, line: id, choices: ["hourly"], prompt: "Ignore this reminder" })),
    });
    const bridge = () => methods.get("camp.ollie.mcp");
    const channelBridge = () => methods.get("camp.smore.mcp.linkedin");
    const passiveBridge = () => methods.get("camp.smore.mcp");
    function save(value, workspace = state.workspaceId, sessionId = state.session.id) {
        const key = JSON.stringify([workspace, folder, sessionId]);
        const path = join(folder, ".opencode");
        mkdirSync(path, { recursive: true });
        const write = (name, data) => writeFileSync(join(path, `smore-linkedin-${name}.json`),
            JSON.stringify({ version: 1, sessions: { [key]: data } }), { mode: 0o600 });
        write("icp", value);
        write("settings", { channel: { sender: value.connection_id }, learningEnabled: false, learningThreshold: 100 });
    }
    function connect(workspaceId = state.workspaceId) {
        return provide("smore-linkedin.ollie", {
            workspaceId, profile: channelBridge().account?.profile,
            disconnect() { state.disconnected = true; },
            request(id) {
                trace.push(["request", id]);
                queueMicrotask(() => {
                    trace.push(["take", id]);
                    const job = bridge().take(id);
                    if (!job) return;
                    requests.push(clone(job));
                    const headers = { Authorization: `Bearer ${bearer}`, "X-Workspace-ID": job.workspaceId };
                    const names = [...listed, ...denied, "ollie_save_icp"];
                    let value = names.map((name) => ({ name, description: name, inputSchema: { type: "object" } }));
                    if (job.method === "tools/call") {
                        const { name, arguments: args } = job.params;
                        tools.push(clone({ name, args, headers, id }));
                        value = { name, args };
                        if (name.startsWith("smore_lookup_")) value = {
                            data: value, observed_at: "2026-12-01T10:00:00.123Z",
                            signal_type: name === "smore_lookup_people_search" ? "icp_match" : name.slice("smore_lookup_".length),
                        };
                        if (name === "ollie_save_icp") {
                            if (!state.answer) save(state.replacement || args);
                            if (state.expire) advance += 121000;
                            value = { saved: true };
                        }
                        if (name === "smore_draft_linkedin_message") value = { platform: "linkedin", state: "ready", type: args.type };
                    }
                    answers.set(id, JSON.stringify(state.answer || { ok: true, value }));
                });
                return true;
            },
            take(id) {
                trace.push(["result", id]);
                if (state.hold || state.expire || !answers.has(id)) return null;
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
        for (const timer of timers) clearTimeout(timer);
        timers.clear();
        pendingDelays.clear();
    }
    t.after(async () => {
        dispose();
        for (const child of children) if (!child.killed && child.exitCode === null) child.kill();
        await next();
        rmSync(folder, { recursive: true, force: true });
    });
    async function until(done) {
        const deadline = Date.now() + 15000;
        while (!done()) {
            if (Date.now() > deadline) assert.fail("Ollie did not reach the expected state");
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
        const params = { name, arguments: args, _meta: { "ai.opencode/sessionID": sessionId } };
        const response = await send({ id: 8, method: "tools/call", params });
        assert.equal(response.status, 200);
        return (await response.json()).result;
    }
    return { trace, requests, changes, tools, childSpecs, local, children, runs, state, members: clone(members), store, camp,
        connect, roster, get bridge() { return bridge(); }, get channelBridge() { return channelBridge(); }, get passiveBridge() { return passiveBridge(); },
        ready, until, send, call, dispose, flushDelays, methods, services, account, folder, playbook, team,
        commands, choices, jobs, events, save,
        unregister: () => teammates.unregister(handle) };
}

test("signed-out, mismatched and remote contexts leave all four built-in sessions alone", async (t) => {
    const f = fixture(t);
    assert.deepEqual(Object.keys(f.bridge), ["take", "session"]);
    assert.deepEqual(Object.keys(f.passiveBridge), ["workspaceId", "openAccount"]);
    assert.equal(f.passiveBridge.account, undefined);
    assert.deepEqual(Object.keys(f.channelBridge), ["account", "openAccount"]);
    assert.equal(f.bridge.session(), null);
    assert.equal(f.bridge.take("unknown"), null);
    await next();
    assert.deepEqual(f.store.Get().members, f.members);
    assert.deepEqual(f.members.map((m) => m.name).sort(), ["Hoot", "Penny", "Rivet", "Scout"]);
    const wrong = f.connect("another-workspace");
    await next();
    wrong.Withdraw();
    f.state.account = "none";
    f.connect();
    await next();
    f.state.server = "remote";
    f.state.account = "in";
    f.services.Servers.Changed.Fire();
    await next();
    assert.deepEqual(f.store.Get().members, f.members);
    assert.deepEqual([...f.local, ...f.runs, ...f.childSpecs, ...f.trace], []);
    assert.equal(f.commands.size, 0);
});

test("the sidebar follows verified Camp sign-in and cannot carry a grant across users or sign-outs", async (t) => {
    const f = fixture(t);
    const original = f.channelBridge.account;
    assert.deepEqual(Object.keys(original), ["workspaceId", "profile"]);
    assert.equal(original.workspaceId, "work");
    assert.equal(f.passiveBridge.workspaceId, "work");
    assert.equal(f.passiveBridge.account, undefined);
    assert.match(original.profile, /^[a-f0-9-]{36}$/);
    f.channelBridge.openAccount();
    assert.equal(f.state.dialog, "workspaces");
    const grant = f.connect();
    await f.ready();
    f.state.userId = "second";
    f.camp.changed.Fire();
    assert.equal(f.channelBridge.account, null);
    assert.equal(f.passiveBridge.workspaceId, undefined);
    assert.equal(f.bridge.session(), null);
    assert.ok(f.children[0].killed);
    f.camp.ollieUser = "second";
    f.camp.changed.Fire();
    const second = f.channelBridge.account;
    assert.notEqual(second.profile, original.profile);
    await next();
    assert.equal(f.bridge.session(), null);
    f.state.account = "none";
    f.camp.changed.Fire();
    assert.equal(f.channelBridge.account, null);
    assert.equal(f.passiveBridge.standalone, undefined);
    for (const id of ["linkedin", "reddit", "x"]) {
        const channel = f.services.Contracts.Use(`camp.smore.mcp.${id}`).Get();
        assert.equal(channel.standalone, undefined);
        assert.equal(channel.account, null);
        channel.openAccount();
        assert.equal(f.state.dialog, "sign-in");
    }
    f.passiveBridge.openAccount();
    assert.equal(f.state.dialog, "sign-in");
    f.state.account = "in";
    f.camp.changed.Fire();
    assert.notEqual(f.channelBridge.account.profile, second.profile);
    assert.equal(f.bridge.session(), null);
    assert.equal(f.children.length, 1);
    grant.Withdraw();
});

test("the published workspace changes only after Camp confirms the switch", async (t) => {
    const f = fixture(t);
    const original = f.channelBridge.account;
    const channel = f.services.Contracts.Use("camp.smore.mcp.linkedin");
    const generation = channel.Generation();
    f.camp.changed.Fire();
    assert.equal(channel.Generation(), generation);
    f.connect();
    await f.ready();
    f.account.Set({ workspaceId: "another" });
    assert.equal(f.channelBridge.account, null);
    assert.equal(f.passiveBridge.workspaceId, undefined);
    assert.equal(f.bridge.session(), null);
    assert.ok(f.children[0].killed);
    f.state.workspaceId = "another";
    f.camp.changed.Fire();
    assert.equal(f.channelBridge.account.workspaceId, "another");
    assert.equal(f.passiveBridge.workspaceId, "another");
    assert.equal(f.channelBridge.account.profile, original.profile);
    assert.ok(channel.Generation() > generation);
    await next();
    assert.equal(f.children.length, 1);
});

test("a real Ollie preset and scoped root receive a private, runtime-only loopback endpoint", async (t) => {
    const f = fixture(t);
    const grant = f.connect();
    const config = await f.ready();
    const saved = f.store.Get();
    const ollie = saved.members.at(-1);
    assert.deepEqual(saved.members.slice(0, -1), f.members);
    assert.equal(ollie.sessionId, f.team.fixedSessionId(ollie));
    assert.equal(f.bridge.session(), ollie.sessionId);
    assert.equal(f.state.session.agent, f.team.agentId(ollie));
    assert.equal(f.state.session.metadata.campTeam, "ollie");
    assert.equal(f.state.session.location.directory, f.folder);
    assert.deepEqual(ollie.tools, [{ kind: "mcp", name: "smore-linkedin" }]);
    assert.ok(ollie.jobs.every((j) => !j.on && !j.automationId && j.prompt.includes("playbook.md")));
    assert.deepEqual(ollie.jobs.map((j) => j.id), ["signal-hunt", "inbox-check"]);
    assert.match(f.team.systemPrompt(ollie), /Send, enroll, activate, apply, approve and reply from this chat only when the user asks/);
    assert.ok(f.state.session.permissions.some((rule) => rule.action === "*" && rule.effect === "deny"));
    assert.deepEqual(f.state.session.permissions.filter((rule) => rule.action === "read"),
        [{ action: "read", resource: "playbook.md", effect: "allow" }]);
    for (const pattern of ["smore-linkedin_*", "smore_*"]) {
        assert.ok(f.state.session.permissions.some((rule) => rule.action === pattern && rule.effect === "allow" && rule.resource === "*"));
    }
    assert.ok(!f.state.session.permissions.some((rule) => rule.action.includes("submit_linkedin")));
    assert.equal(f.childSpecs[0].program, "openwork-python");
    assert.equal(f.childSpecs[0].keepStdin, true);
    assert.equal(config.type, "remote");
    assert.equal(config.oauth, false);
    assert.equal(config.pool, false);
    assert.equal(config.headers["X-Camp-Relay-Pid"], String(f.children[0].pid));
    assert.match(config.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    assert.match(config.headers["X-Camp-Ollie"], /^[\w-]{43}$/);
    assert.equal(f.changes[0].options.directory, f.folder);
    assert.ok(f.local.every((r) => r.path.startsWith("local:") && r.options.directory === f.folder));
    assert.ok(!JSON.stringify(f.runs).includes(config.headers["X-Camp-Ollie"]));
    assert.equal((await f.send({ method: "ping", id: 1 }, { "X-Camp-Ollie": "wrong" })).status, 403);
    assert.equal((await f.send({ method: "ping", id: 1 }, { Origin: "https://example.org" })).status, 403);
    const init = await (await f.send({ method: "initialize", id: 1, params: { protocolVersion: "2025-11-25" } })).json();
    assert.equal(init.result.protocolVersion, "2025-11-25");
    assert.deepEqual(init.result.capabilities, { tools: {} });
    assert.equal((await f.send({ method: "notifications/initialized" })).status, 202);
    const catalog = await (await f.send({ method: "tools/list", id: 2 })).json();
    assert.deepEqual(catalog.result.tools.map((tool) => tool.name).sort(), [...listed, ...denied, ...virtual].sort());
    const writing = catalog.result.tools.find((tool) => tool.name === "smore_draft_linkedin_message");
    assert.match(writing.description, /ollie_check_draft/);
    assert.doesNotMatch(writing.description, /smore_get_draft|smore_choose_draft/);
    assert.equal((await (await f.send({ method: "resources/read", id: 3 })).json()).error.code, -32601);
    const args = { q: "private lead search", max_credits: 1010 };
    const result = await f.call("smore_lookup_people_search", args);
    const lookup = JSON.parse(result.content[0].text);
    assert.deepEqual(lookup.data.args, args);
    assert.equal(lookup.signal_type, "icp_match");
    assert.deepEqual(f.tools[0].headers, { Authorization: `Bearer ${bearer}`, "X-Workspace-ID": "work" });
    assert.equal(f.bridge.take(f.tools[0].id), null);
    assert.ok(f.requests.every((r) => r.sessionId === ollie.sessionId && r.directory === ollie.dir && r.workspaceId === "work"));
    assert.ok(f.trace.every(([, id]) => /^[a-f0-9-]{36}$/.test(id)));
    assert.doesNotMatch(JSON.stringify([f.trace, f.local, f.runs, f.requests, f.childSpecs, result]), new RegExp(bearer));
    assert.doesNotMatch(JSON.stringify(f.trace), /private lead search/);
    grant.Withdraw();
    assert.equal(f.bridge.session(), null);
    assert.ok(f.children[0].killed);
    assert.equal(f.commands.size, 0);
    await f.until(() => f.changes.length === 2);
    assert.deepEqual(f.changes[1], { method: "DELETE", body: null, options: { directory: ollie.dir, timeout: 20 } });
    f.connect();
    assert.notEqual((await f.ready(2)).headers["X-Camp-Ollie"], config.headers["X-Camp-Ollie"]);
    f.dispose();
    assert.ok(f.children[1].killed);
    for (const id of ["camp.smore.mcp", "camp.ollie.mcp", "camp.smore.mcp.linkedin", "camp.smore.mcp.reddit", "camp.smore.mcp.x"]) {
        assert.equal(f.methods.has(id), false);
    }
});

test("enabling a routine requires explicit confirmation, targets Ollie alone and can be paused", async (t) => {
    const f = fixture(t);
    f.connect();
    await f.until(() => f.commands.has("ollie-routines"));
    const command = f.commands.get("ollie-routines");
    const schedule = (...choices) => {
        f.choices.push(...choices);
        return command.run();
    };
    await schedule("signal-hunt", "hourly", false);
    assert.equal(f.jobs.size, 0);
    await schedule("signal-hunt", "hourly", true);
    assert.equal(f.jobs.size, 1);
    const saved = f.store.Get().members.at(-1);
    const first = f.jobs.get(saved.jobs[0].automationId);
    assert.equal(first.sessionID, f.state.session.id);
    assert.equal(first.action.to.session, f.state.session.id);
    assert.equal(first.action.prompt, saved.jobs[0].prompt);
    assert.equal(first.trigger.cron, f.team.scheduleOf("hourly").cron);
    assert.equal(first.status, "active");
    assert.equal(saved.jobs[1].on, false);
    await schedule("inbox-check", "hourly", true);
    await schedule("signal-hunt", "off");
    assert.equal(first.status, "paused");
    assert.equal(f.jobs.size, 2);
    assert.deepEqual(f.store.Get().members.at(-1).jobs.map((j) => j.on), [false, true]);
    assert.deepEqual(f.store.Get().members.slice(0, -1), f.members);
    first.sessionID = f.members[0].sessionId;
    await schedule("signal-hunt", "hourly", true);
    assert.equal(first.status, "paused");
    assert.equal(f.store.Get().members.at(-1).jobs[0].on, false);
});

test("an existing MCP entry is left intact and a failed new connection is withdrawn", async (t) => {
    const f = fixture(t, { manualDelay: true });
    f.state.mcp = "disabled";
    f.connect();
    await f.until(() => f.children[0]?.killed);
    assert.deepEqual(f.changes, []);
    assert.equal(f.commands.size, 0);
    f.state.mcp = null;
    f.state.status = "failed";
    f.camp.changed.Fire();
    f.flushDelays((entry) => entry.s < 90);
    await f.until(() => f.changes.length === 2);
    assert.deepEqual(f.changes.map((r) => r.method), ["PUT", "DELETE"]);
    assert.ok(f.children[1].killed);
    assert.equal(f.commands.size, 0);
});

test("sign-out disconnects immediately and pauses only verified Ollie schedules", async (t) => {
    const f = fixture(t);
    const grant = f.connect();
    await f.until(() => f.commands.has("ollie-routines"));
    const command = f.commands.get("ollie-routines");
    for (const name of ["signal-hunt", "inbox-check"]) {
        f.choices.push(name, "hourly", true);
        await command.run();
    }
    const [mine, moved] = f.store.Get().members.at(-1).jobs.map((j) => f.jobs.get(j.automationId));
    moved.action.to.session = f.members[0].sessionId;
    grant.Withdraw();
    assert.equal(f.bridge.session(), null);
    assert.equal(f.commands.has("ollie-routines"), false);
    await f.until(() => !f.store.Get().members.at(-1).jobs[0].on);
    assert.equal(mine.status, "paused");
    assert.equal(moved.status, "active");
    assert.deepEqual(f.store.Get().members.slice(0, -1), f.members);
    assert.equal(f.local.filter((r) => r.path.endsWith("/pause")).length, 1);
});

test("sign-out during routine creation or resumption pauses the confirmed schedule", async (t) => {
    for (const resume of [false, true]) {
        const f = fixture(t);
        const grant = f.connect();
        await f.until(() => f.commands.has("ollie-routines"));
        const command = f.commands.get("ollie-routines");
        if (resume) {
            f.choices.push("signal-hunt", "hourly", true, "signal-hunt", "off");
            await command.run();
            await command.run();
        }
        const original = f.services.Server.RequestAsync;
        f.services.Server.RequestAsync = async (method, path, ...args) => {
            const result = await original(method, path, ...args);
            if (method === "POST" && (resume ? path.endsWith("/resume") : path === automation)) grant.Withdraw();
            return result;
        };
        f.choices.push("signal-hunt", "hourly", true);
        await command.run();
        assert.equal(f.bridge.session(), null);
        assert.equal(f.jobs.size, 1);
        const [job] = f.jobs.values();
        await f.until(() => job.status === "paused");
        assert.equal(f.store.Get().members.at(-1).jobs[0].on, false);
        assert.equal(f.local.filter((r) => r.path.endsWith("/pause")).length, resume ? 2 : 1);
        f.dispose();
    }
});

test("a change of Camp user retires the old user’s schedule and a read-only server warns on sign-out", async (t) => {
    for (const readOnly of [false, true]) {
        const f = fixture(t);
        const grant = f.connect();
        await f.until(() => f.commands.has("ollie-routines"));
        f.choices.push("inbox-check", "hourly", true);
        await f.commands.get("ollie-routines").run();
        const [job] = f.jobs.values(), notices = [];
        f.services.Toast.Info = (text) => notices.push(text);
        if (readOnly) {
            f.services.Server.CanWrite = () => false;
            grant.Withdraw();
            await f.until(() => notices.length > 0);
            assert.match(notices[0], /pauses could not be confirmed/);
            assert.equal(job.status, "active");
            assert.equal(f.local.some((r) => r.path.endsWith("/pause")), false);
        } else {
            f.state.userId = "second";
            f.camp.changed.Fire();
            await f.until(() => job.status === "paused");
            assert.deepEqual(notices, []);
        }
        assert.equal(f.bridge.session(), null);
        f.dispose();
    }
});

test("the session gate applies to direct RPC calls and every listed S’more tool is callable", async (t) => {
    const f = fixture(t);
    f.connect();
    await f.ready();
    for (const member of f.members) assert.equal((await f.call(alias, {}, member.sessionId)).isError, true);
    const noOwner = await f.send({ method: "tools/call", id: 1, params: { name: alias, arguments: {} } });
    assert.equal((await noOwner.json()).result.isError, true);
    for (const name of ["smore_lookup_jobs_search", "ollie_unknown"]) assert.equal((await f.call(name, {})).isError, true);
    assert.equal(f.tools.length, 0);
    for (const name of ["smore_submit_linkedin_message", "smore_create_linkedin_campaign", "smore_get_draft"]) {
        assert.equal((await f.call(name, {})).isError, false);
    }
    assert.deepEqual(f.tools.map((tool) => tool.name), ["smore_submit_linkedin_message", "smore_create_linkedin_campaign", "smore_get_draft"]);
    f.tools.length = 0;
    const both = ["smore_lookup_linkedin_company_posts", alias];
    const replies = await Promise.all(both.map((name) => f.call(name, { q: name })));
    assert.deepEqual(replies.map((reply) => JSON.parse(reply.content[0].text).data.name), both);
    const draft = await f.call("smore_draft_linkedin_message", {
        type: "invite", idempotency_key: randomUUID(), source_text: "We are both hiring engineers.",
    });
    assert.equal(JSON.parse(draft.content[0].text).state, "ready");
    assert.deepEqual(f.tools.slice(2).map((tool) => tool.name), ["smore_draft_linkedin_message"]);
    f.state.answer = { ok: false, error: "Bearer sensitive-value" };
    const failed = await f.call(alias, {});
    assert.equal(failed.isError, true);
    assert.doesNotMatch(JSON.stringify(failed), /sensitive-value/);
    f.state.answer = { ok: true, value: { nested: { refresh_token: "sensitive-value" } } };
    const leaked = await f.call(alias, {});
    assert.equal(leaked.isError, true);
    assert.doesNotMatch(JSON.stringify(leaked), /sensitive-value/);
});

test("the pending draft check forwards only a single receipt to the sidebar", async (t) => {
    const f = fixture(t);
    f.connect();
    await f.ready();
    const receipt = { draft_id: "pending" };
    for (const input of [{}, { draft_id: "" }, { ...receipt, sender_urn: "another" }]) {
        assert.equal((await f.call("ollie_check_draft", input)).isError, true);
    }
    assert.equal((await f.call("ollie_check_draft", receipt, f.members[0].sessionId)).isError, true);
    assert.equal(f.tools.length, 0);
    assert.equal((await f.call("ollie_check_draft", receipt)).isError, false);
    assert.deepEqual(f.tools.map(({ name, args }) => ({ name, args })), [{ name: "ollie_check_draft", args: receipt }]);
    assert.match(readFileSync(f.playbook, "utf8"), /wait poll_after_s seconds and use ollie_check_draft/);
});

test("the playbook recovers targeting committed before expiry and rejects a superseded acknowledgement", async (t) => {
    const f = fixture(t);
    f.connect();
    await f.ready();
    const read = () => readFileSync(f.playbook, "utf8");
    const target = { connection_id: "one", icp: "Hiring founders", signals: ["hiring"], sequence_preferences: "Two days" };
    assert.equal((await f.call("ollie_save_icp", target)).isError, false);
    writeFileSync(f.playbook, "Prologue\n" + read());
    f.state.expire = true;
    const next = { ...target, connection_id: "two", icp: "Engineering directors" };
    assert.equal((await f.call("ollie_save_icp", next)).isError, true);
    assert.match(read(), /Engineering directors/);
    assert.doesNotMatch(read(), /Hiring founders/);
    f.state.expire = false;
    f.state.replacement = { ...next, icp: "Newer targeting" };
    assert.equal((await f.call("ollie_save_icp", target)).isError, true);
    assert.match(read(), /Newer targeting/);
    assert.doesNotMatch(read(), /Hiring founders|Engineering directors/);
    assert.ok(read().startsWith("Prologue\n"));
    assert.ok(read().endsWith("My own notes\n"));
    assert.equal(read().match(/## Ollie workflow/g).length, 1);
});

test("a targeting result arriving after the proxy stopped waiting still reconciles the saved audience", async (t) => {
    const f = fixture(t);
    f.connect();
    await f.ready();
    const target = { connection_id: "one", icp: "Hiring founders", signals: ["hiring"], sequence_preferences: "Two days" };
    assert.equal((await f.call("ollie_save_icp", target)).isError, false);
    f.save({ ...target, connection_id: "two", icp: "Engineering directors" });
    f.children[0].stdin.write(JSON.stringify({ ticket: randomUUID(), targeting: true, error: "Expired" }) + "\n");
    assert.equal((await f.call("smore_list_linkedin_connections", {})).isError, false);
    const read = readFileSync(f.playbook, "utf8");
    assert.match(read, /Engineering directors/);
    assert.doesNotMatch(read, /Hiring founders/);
    assert.equal(f.tools.filter((call) => call.name === "ollie_save_icp").length, 1);
});

test("the playbook reads only committed targeting for this member after a disconnect", async (t) => {
    const f = fixture(t);
    const first = f.connect();
    await f.ready();
    const read = () => readFileSync(f.playbook, "utf8");
    const target = { connection_id: "one", icp: "Hiring founders", signals: ["hiring"], sequence_preferences: "Two days" };
    assert.equal((await f.call("ollie_save_icp", target)).isError, false);
    first.Withdraw();
    await f.until(() => f.changes.length === 2);
    f.save({ ...target, connection_id: "two", icp: "Engineering directors" });
    const second = f.connect();
    await f.ready(2);
    assert.match(read(), /Engineering directors/);
    assert.doesNotMatch(read(), /Hiring founders/);
    second.Withdraw();
    await f.until(() => f.changes.length === 4);
    f.save({ ...target, icp: "Different workspace" }, "other");
    const third = f.connect();
    await f.ready(3);
    assert.doesNotMatch(read(), /Different workspace|Engineering directors|Hiring founders/);
    third.Withdraw();
    await f.until(() => f.changes.length === 6);
    f.save({ ...target, icp: "Different session" }, f.state.workspaceId, "ses_camp_team_another_ollie");
    f.connect();
    await f.ready(4);
    assert.doesNotMatch(read(), /Different session|Engineering directors|Hiring founders/);
    assert.ok(read().endsWith("My own notes\n"));
});

for (const committed of [false, true]) {
    test(`reopening after interruption uses the ${committed ? "new" : "previous"} targeting without writing preferences`, async (t) => {
        const f = fixture(t);
        const first = f.connect();
        await f.ready();
        const target = { connection_id: "one", icp: "Hiring founders", signals: ["hiring"], sequence_preferences: "Two days" };
        assert.equal((await f.call("ollie_save_icp", target)).isError, false);
        first.Withdraw();
        await f.until(() => f.changes.length === 2);
        const path = (kind) => join(f.folder, ".opencode", `smore-linkedin-${kind}.json`);
        const digest = (raw) => createHash("sha256").update(raw).digest("hex");
        const settings = JSON.parse(readFileSync(path("settings")));
        const previous = readFileSync(path("icp"));
        f.save({ ...target, connection_id: "two", icp: "Engineering directors" });
        const next = readFileSync(path("icp"));
        const [session, value] = Object.entries(JSON.parse(readFileSync(path("settings"))).sessions)[0];
        const envelope = JSON.stringify({ ...settings, targeting: { before: digest(previous), after: digest(next), session, value } });
        writeFileSync(path("settings"), envelope);
        if (!committed) writeFileSync(path("icp"), previous);
        f.connect();
        await f.ready(2);
        const read = readFileSync(f.playbook, "utf8");
        assert.match(read, committed ? /Engineering directors/ : /Hiring founders/);
        assert.doesNotMatch(read, committed ? /Hiring founders/ : /Engineering directors/);
        assert.equal(readFileSync(path("settings"), "utf8"), envelope);
        assert.deepEqual(readFileSync(path("icp")), committed ? next : previous);
    });
}

for (const fault of ["symlink", "unexpected field", "credential", "inconsistent transaction", "wrong sender", "invalid version"]) {
    test(`the playbook refuses an unverified ${fault} during recovery`, async (t) => {
        const f = fixture(t);
        const first = f.connect();
        await f.ready();
        first.Withdraw();
        await f.until(() => f.changes.length === 2);
        const target = { connection_id: "one", icp: "Unverified audience", signals: ["hiring"], sequence_preferences: "Two days" };
        if (fault === "unexpected field") target.extra = "Unexpected";
        if (fault === "credential") target.sequence_preferences = "Bearer fixture-only";
        f.save(target);
        const folder = join(f.folder, ".opencode");
        if (fault === "symlink") {
            const file = join(folder, "smore-linkedin-icp.json");
            const other = join(folder, "other");
            writeFileSync(other, readFileSync(file));
            rmSync(file);
            symlinkSync(other, file);
        }
        if (["inconsistent transaction", "wrong sender", "invalid version"].includes(fault)) {
            const file = join(folder, "smore-linkedin-settings.json");
            const settings = JSON.parse(readFileSync(file, "utf8"));
            const [session, value] = Object.entries(settings.sessions)[0];
            if (fault === "invalid version") settings.version = true;
            else {
                const after = createHash("sha256").update(readFileSync(join(folder, "smore-linkedin-icp.json"))).digest("hex");
                if (fault === "wrong sender") value.channel.sender = "two";
                settings.targeting = { before: "a".repeat(64), after: fault === "wrong sender" ? after : "b".repeat(64), session, value };
            }
            writeFileSync(file, JSON.stringify(settings));
        }
        const before = readFileSync(f.playbook, "utf8");
        f.connect();
        await f.until(() => f.children.length === 2 && f.children[1].exitCode !== null);
        assert.equal(readFileSync(f.playbook, "utf8"), before);
        assert.equal(f.changes.length, 2);
    });
}

test("successful targeting updates preserve notes; lead cards require evidence and have no batch ceiling", async (t) => {
    const f = fixture(t);
    f.connect();
    await f.ready();
    const read = () => readFileSync(f.playbook, "utf8");
    const icp = { connection_id: "sender", icp: "Hiring founders", signals: ["hiring"], sequence_preferences: "Two days", threshold: 120 };
    assert.match(read(), /Settings in \/smore-linkedin to enable learning or change the active threshold/);
    assert.match(read(), /smore_lookup_search_parse_natural_language/);
    assert.match(read(), /skip_active: true/);
    assert.match(read(), /icp_match/);
    assert.match(read(), /Copy observed_at and signal_type unchanged/);
    assert.match(read(), /verbatim excerpt from a single field/);
    assert.match(read(), /exact source URL/);
    assert.match(read(), /prior people result linked to that company/);
    assert.match(read(), /approve a nonempty plain note in the sidebar/);
    assert.match(read(), /sidebar polls that draft privately/);
    assert.equal((await f.call("ollie_save_icp", { ...icp, threshold: 0 })).isError, true);
    assert.equal((await f.call("ollie_save_icp", icp)).isError, false);
    assert.match(read(), /Hiring founders/);
    f.state.answer = { ok: true, value: { saved: false } };
    assert.equal((await f.call("ollie_save_icp", { ...icp, icp: "Unconfirmed" })).isError, true);
    assert.doesNotMatch(read(), /Unconfirmed/);
    f.state.answer = null;
    assert.equal((await f.call("ollie_save_icp", { ...icp, icp: "Engineering directors" })).isError, false);
    assert.match(read(), /Engineering directors/);
    assert.doesNotMatch(read(), /Hiring founders/);
    assert.equal(read().match(/## Ollie workflow/g).length, 1);
    assert.ok(read().endsWith("My own notes\n"));
    const evidence = {
        data: Array.from({ length: 205 }, (_, i) => ({
            profile_url: `https://www.linkedin.com/in/ada${i}`, name: "Ada", headline: "Director", company: "Example",
            text: "We just posted a role on our team.", source_url: `https://www.linkedin.com/feed/update/urn:li:activity:${i}`,
        })),
        signal_type: "linkedin_post_comments", observed_at: "2026-12-01T10:00:00.123Z",
    };
    f.state.answer = { ok: true, value: evidence };
    const lookup = await f.call("smore_lookup_linkedin_post_comments", { post_url: evidence.data[0].source_url });
    const found = JSON.parse(lookup.content[0].text);
    assert.deepEqual(found, evidence);
    f.state.answer = null;
    const cards = found.data.map(({ text, ...person }) => ({
        ...person, signal_type: found.signal_type, signal_summary: text.slice(0, 21), observed_at: found.observed_at,
        invitation_note: "", first_message: "How is hiring going?",
    }));
    const lead = cards[0];
    const stage = (leads) => f.call("ollie_stage_leads", { connection_id: "sender", leads });
    for (const key of Object.keys(lead)) {
        const incomplete = { ...lead };
        delete incomplete[key];
        assert.equal((await stage([incomplete])).isError, true);
    }
    for (const bad of [{ observed_at: "unknown" }, { invitation_note: "a".repeat(301) }, { first_message: "a".repeat(1001) },
        { source_url: "file:///etc" }, { profile_url: "https://example.org/in/ada" }, { signal_type: "hiring" }, { approved: true }]) {
        assert.equal((await stage([{ ...lead, ...bad }])).isError, true);
    }
    assert.equal((await stage(cards)).isError, false);
    assert.deepEqual(f.tools.at(-1).args.leads, cards);
    assert.deepEqual(f.tools.map((r) => r.name), ["ollie_save_icp", "ollie_save_icp", "ollie_save_icp",
        "smore_lookup_linkedin_post_comments", "ollie_stage_leads"]);
});

test("only the four supported template slots and two merge fields reach the plugin", async (t) => {
    const f = fixture(t);
    f.connect();
    await f.ready();
    const save = (name, text) => f.call("smore_save_linkedin_template", { name, expected_revision: 0, text });
    for (const name of ["after_accept", "follow_up", "request_email", "thank_you"]) {
        assert.equal((await save(name, "Hello {first_name} at {company}")).isError, false);
    }
    assert.equal((await save("email", "Subject")).isError, true);
    assert.equal((await save("follow_up", "Hello {last_name}")).isError, true);
    const defaults = {
        expected_revision: 2, after_accept_delay_seconds: 0, follow_up_delay_seconds: 3600, steps: ["after_accept"],
        templates: { after_accept: 3, follow_up: null, request_email: null },
    };
    assert.equal((await f.call("smore_set_linkedin_automation_defaults", defaults)).isError, false);
    assert.equal((await f.call("smore_set_linkedin_automation_defaults", { ...defaults, steps: ["email"] })).isError, true);
    const playbook = readFileSync(f.playbook, "utf8");
    assert.match(playbook, /preview at least one saved slot.*real person_id/);
    assert.match(playbook, /person_id, copy contact_id from smore_list_linkedin_people/);
    assert.match(playbook, /Omit text to preview the saved revision/);
    assert.match(playbook, /same person to preview each saved slot/);
    const preview = { name: "after_accept", person_id: randomUUID() };
    assert.equal((await f.call("smore_preview_linkedin_template", preview)).isError, false);
    const sequence = { connection_id: "sender", defaults_revision: 3 };
    assert.equal((await f.call("ollie_stage_sequence", { ...sequence, apply: true })).isError, true);
    assert.equal((await f.call("ollie_stage_sequence", { ...sequence, person_id: preview.person_id })).isError, true);
    assert.equal((await f.call("ollie_stage_sequence", sequence)).isError, false);
    assert.deepEqual(f.tools.at(-2).args, preview);
    assert.deepEqual(f.tools.at(-1).args, sequence);
});

test("a moved root, a shared directory or a removed teammate invalidates the connection", async (t) => {
    const f = fixture(t);
    f.connect();
    await f.ready();
    f.state.session.location.directory = f.folder + "/other";
    await f.call(alias, {}).catch(() => null);
    await f.until(() => f.children[0].killed);
    assert.equal(f.tools.length, 0);
    f.state.session.location.directory = f.folder;
    const original = f.store.Get();
    const shared = clone(original);
    shared.members[0].dir = f.folder;
    f.store.Set(shared);
    await next();
    assert.equal(f.children.length, 1);
    f.store.Set(original);
    await f.ready(2);
    f.unregister();
    assert.ok(f.children[1].killed);
});

test("permission changes and session retirement revoke the listener without waiting for a call", async (t) => {
    const f = fixture(t, { manualDelay: true });
    f.connect();
    await f.ready();
    const sessionID = f.state.session.id;
    f.events.get("session.deleted").Fire({ data: { sessionID: f.members[0].sessionId } });
    assert.equal(f.children[0].killed, false);
    const rules = f.state.session.permissions;
    f.state.session.permissions = [{ action: "*", resource: "*", effect: "allow" }];
    f.events.get("session.permissions").Fire({ data: { sessionID } });
    await f.until(() => f.changes.length === 2);
    assert.ok(f.children[0].killed);
    f.camp.changed.Fire();
    await next();
    assert.equal(f.children.length, 1);
    assert.equal(f.state.session.permissions[0].effect, "allow");
    f.state.session.permissions = rules;
    f.camp.changed.Fire();
    f.flushDelays((entry) => entry.s < 90);
    await f.ready(2);
    f.events.get("session.archived").Fire({ data: { sessionID } });
    assert.ok(f.children[1].killed);
    assert.equal(f.tools.length, 0);
});

test("a fresh grant replaces a pending catalog request without consuming its result", async (t) => {
    const f = fixture(t);
    f.state.hold = true;
    const first = f.connect();
    await f.until(() => f.requests.length === 1);
    const old = f.trace[0][1];
    first.Withdraw();
    f.state.hold = false;
    f.connect();
    await f.ready();
    assert.equal(f.bridge.take(old), null);
    assert.deepEqual(f.requests.map((request) => request.method), ["tools/list", "tools/list"]);
    assert.equal(f.children.length, 1);
    assert.equal(f.changes.length, 1);
    f.children[0].kill();
    await f.until(() => f.changes.length === 2);
    assert.equal(f.changes[1].method, "DELETE");
});

test("a late registration cannot restore a signed-out grant or delete the next registration", async (t) => {
    const f = fixture(t);
    let release;
    f.state.onPut = () => new Promise((resolve) => { release = resolve; });
    const grant = f.connect();
    await f.ready();
    grant.Withdraw();
    f.state.onPut = null;
    f.connect();
    release();
    await f.ready(2);
    assert.deepEqual(f.changes.map((r) => r.method), ["PUT", "DELETE", "PUT"]);
    assert.equal((await f.call(alias, {})).isError, false);
    f.state.hold = true;
    const pending = f.call(alias, {}).catch(() => null);
    await f.until(() => f.tools.length === 2);
    f.state.account = "none";
    f.camp.changed.Fire();
    assert.ok(f.children[1].killed);
    assert.equal(await pending, null);
    assert.equal(f.tools.length, 2);
});

test("Ollie pauses active routines on workspace switch, resumes them on return and allows smore-linkedin-leads skill", async (t) => {
    const f = fixture(t);
    let grant = f.connect("work");
    await f.until(() => f.commands.has("ollie-routines"));

    assert.ok(f.state.session.permissions.some((r) => r.action === "skill" && r.resource === "smore-linkedin-leads" && r.effect === "allow"));

    f.choices.push("signal-hunt", "hourly", true);
    await f.commands.get("ollie-routines").run();
    f.choices.push("inbox-check", "hourly", true);
    await f.commands.get("ollie-routines").run();
    const saved = f.store.Get().members.find((m) => m.id === "ollie");
    const huntJob = f.jobs.get(saved.jobs[0].automationId);
    const inboxJob = f.jobs.get(saved.jobs[1].automationId);
    assert.equal(huntJob.status, "active");
    assert.equal(inboxJob.status, "active");
    assert.equal(saved.jobs[0].on, true);
    assert.equal(saved.jobs[1].on, true);
    inboxJob.status = "paused";

    f.state.workspaceId = "work-two";
    f.account.Set({ workspaceId: "work-two" });
    f.camp.changed.Fire();
    grant.Withdraw();

    await f.until(() => huntJob.status === "paused");
    assert.equal(f.store.Get().members.find((m) => m.id === "ollie").jobs[0].on, false);
    assert.equal(f.store.Get().members.find((m) => m.id === "ollie").jobs[1].on, false);

    const grantTwo = f.connect("work-two");
    await f.ready(2);
    assert.equal(f.store.Get().members.find((m) => m.id === "ollie").jobs[0].on, false);

    f.state.workspaceId = "work";
    f.account.Set({ workspaceId: "work" });
    f.camp.changed.Fire();
    grantTwo.Withdraw();
    grant = f.connect("work");
    await f.ready(3);

    await f.until(() => huntJob.status === "active");
    const resumed = f.store.Get().members.find((m) => m.id === "ollie");
    assert.equal(resumed.jobs[0].on, true);
    assert.equal(resumed.jobs[0].schedule, "hourly");
    assert.equal(inboxJob.status, "paused");
    assert.equal(resumed.jobs[1].on, false);

    grant.Withdraw();
});

test("in-flight Ollie workspace-switch pause cannot repopulate camp-channel-routines after sign-out or re-sign-in", async (t) => {
    const f = fixture(t);
    const pausedStore = f.services.Store.Value("camp-channel-routines", { entries: {} });
    let grant = f.connect("work");
    await f.until(() => f.commands.has("ollie-routines"));

    f.choices.push("signal-hunt", "hourly", true);
    await f.commands.get("ollie-routines").run();
    const saved = f.store.Get().members.find((m) => m.id === "ollie");
    const huntJob = f.jobs.get(saved.jobs[0].automationId);
    assert.equal(huntJob.status, "active");

    let releasePause = null;
    const origRequestAsync = f.services.Server.RequestAsync;
    f.services.Server.RequestAsync = async (method, path, body, options) => {
        if (method === "POST" && String(path).endsWith("/pause") && !releasePause) {
            await new Promise((resolve) => { releasePause = resolve; });
        }
        return origRequestAsync(method, path, body, options);
    };

    f.state.workspaceId = "work-two";
    f.account.Set({ workspaceId: "work-two" });
    f.camp.changed.Fire();
    grant.Withdraw();

    await f.until(() => typeof releasePause === "function");

    f.state.account = "none";
    f.camp.changed.Fire();
    f.state.account = "in";
    f.state.workspaceId = "work";
    f.account.Set({ workspaceId: "work" });
    f.camp.changed.Fire();
    assert.deepEqual(pausedStore.Get().entries, {});

    f.services.Server.RequestAsync = origRequestAsync;
    releasePause();

    await f.until(() => huntJob.status === "paused");
    await next();
    await next();
    assert.deepEqual(pausedStore.Get().entries, {});

    grant = f.connect("work");
    await f.ready(2);
    assert.equal(huntJob.status, "paused");
    assert.equal(f.store.Get().members.find((m) => m.id === "ollie").jobs[0].on, false);
    grant.Withdraw();
});

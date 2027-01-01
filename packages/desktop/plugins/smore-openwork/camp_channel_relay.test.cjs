const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { mkdtempSync, readFileSync, realpathSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const vm = require("node:vm");

const listed = [
    "smore_list_reddit_connections",
    "smore_get_watching",
    "smore_search_subreddits",
    "smore_get_signals",
    "smore_get_pain_points",
    "smore_get_solution_requests",
    "smore_get_top_posts",
    "smore_get_reddit_posting_context",
    "smore_get_reddit_outreach",
    "smore_get_reddit_posts_state",
    "smore_get_reddit_post_metrics",
    "smore_get_reddit_post_insights",
    "smore_get_reddit_post_comments",
    "smore_draft_reddit_post",
    "smore_draft_reddit_reply",
    "smore_choose_draft",
    "predict_viral_score",
];
const denied = [
    "smore_submit_reddit_outreach",
    "smore_set_watching",
    "smore_get_draft",
];
const virtual = [
    "rufus_check_draft",
    "rufus_stage_reply",
    "rufus_stage_post",
    "rufus_track_post",
];
const endpoint = "local:/api/experimental/mcp/smore-reddit";
const automation = "local:/api/experimental/automation";
const clone = (value) => JSON.parse(JSON.stringify(value));
const next = () => new Promise((resolve) => setImmediate(resolve));

function signal() {
    let version = 0;
    const callbacks = [];
    return {
        Version: () => version,
        Connect: (fn) => callbacks.push(fn),
        Fire(...args) { version++; for (const fn of callbacks) fn(...args); },
    };
}

function fixture(t, opts = {}) {
    const folder = mkdtempSync(join(realpathSync(tmpdir()), "camp-rufus-"));
    const trace = [], requests = [], changes = [], tools = [], childSpecs = [], local = [], children = [], runs = [], delays = [], connectedSnapshots = [];
    const methods = new Map(), values = new Map(), live = new Map(), answers = new Map();
    const commands = new Map(), events = new Map(), jobs = new Map(), sessionsById = new Map(), choices = [], toasts = [];
    const task = {
        spawn: (fn) => Promise.resolve().then(fn),
        defer: (fn) => Promise.resolve().then(fn),
        delay(s, fn) {
            delays.push(s);
            return setTimeout(fn, (s < 90 ? Math.min(s, 0.05) : s) * 1000);
        },
        cancel: clearTimeout,
        wait: () => new Promise((resolve) => setTimeout(resolve, 1)),
    };
    const modules = new Map();
    function load(id) {
        if (modules.has(id)) return modules.get(id).exports;
        const file = join(__dirname, `${id}.js`);
        const mod = { exports: {} };
        modules.set(id, mod);
        vm.runInNewContext(readFileSync(file, "utf8"), { module: mod, exports: mod.exports, require: load, task, Date, console }, { filename: file });
        return mod.exports;
    }
    const team = load("./camp_team");
    function value(key, initial) {
        if (!values.has(key)) {
            let data = clone(initial);
            let version = 0;
            const Changed = signal();
            values.set(key, {
                Get: () => clone(data),
                Version: () => version,
                Changed,
                Set(input) {
                    if (JSON.stringify(input) === JSON.stringify(data)) return;
                    data = clone(input);
                    version++;
                    Changed.Fire();
                },
            });
        }
        return values.get(key);
    }
    const state = { account: "in", userId: "person", workspaceId: "work", server: "local", mcp: null, status: null, answer: null };
    const onboarding = value("onboarding", { stage: "done", account: state.account, userId: state.userId, workspaceDir: folder });
    const account = value("account", { workspaceId: state.workspaceId });
    const store = value("camp", {
        stage: "done",
        members: team.PRESETS.map((preset) => ({
            ...team.memberFromPreset(preset), sessionId: `ses_${preset.id}`, dir: `${folder}/${preset.name}`, ready: true,
        })),
    });

    function use(name) {
        if (!live.has(name)) {
            live.set(name, {
                Changed: signal(),
                Generation: () => live.get(name).generation,
                Get: () => methods.get(name) || null,
                generation: 0,
            });
        }
        return live.get(name);
    }
    function provide(name, api) {
        const entry = use(name);
        methods.set(name, api);
        entry.generation++;
        entry.Changed.Fire("active");
        return {
            Withdraw() {
                methods.delete(name);
                entry.generation++;
                entry.Changed.Fire("pending");
            },
        };
    }

    const server = {
        EncodeUri: encodeURIComponent,
        Connected: signal(),
        IsLocal: () => state.server === "local",
        IsLive: () => true,
        CanWrite: () => true,
        Invalidate() {},
        OnEvent(kind) {
            if (!events.has(kind)) events.set(kind, signal());
            return events.get(kind);
        },
        async RequestAsync(method, path, body, options = {}) {
            local.push(clone({ method, path, body, options }));
            if (method === "GET" && path === "/api/session?limit=1") {
                return { ok: true, json: { data: [] } };
            }
            if (path === "local:/api/mcp") {
                const data = state.mcp ? [{ name: "smore-reddit", status: { status: state.mcp } }] : [];
                return { ok: true, json: { location: { directory: options.directory }, data } };
            }
            if (path.startsWith("local:/api/experimental/mcp/")) {
                changes.push(clone({ method, path, body, options }));
                state.mcp = method === "PUT" ? (state.status || "connected") : null;
                return { ok: true, status: 204 };
            }
            if (path === automation || path === "/api/experimental/automation") {
                if (method === "GET") return { ok: true, json: { data: clone([...jobs.values()]) } };
                const job = { ...clone(body), directory: options.directory, id: randomUUID(), status: "active" };
                jobs.set(job.id, job);
                return { ok: true, json: { data: clone(job) } };
            }
            const autoPrefix = path.startsWith("local:") ? automation + "/" : "/api/experimental/automation/";
            if (path.startsWith(autoPrefix)) {
                const [id, action] = path.slice(autoPrefix.length).split("/");
                const job = jobs.get(id);
                if (!job) return { ok: false, status: 404 };
                if (method === "PATCH") Object.assign(job, clone(body));
                if (method === "POST" && (action === "pause" || action === "resume")) {
                    job.status = action === "pause" ? "paused" : "active";
                }
                return { ok: true, json: { data: clone(job) } };
            }
            if (path.startsWith("local:/api/agent/") || path.startsWith("/api/agent/")) return { ok: true };
            const normalized = path.replace(/^local:/, "");
            if (normalized === "/api/session" && method === "POST") {
                const created = clone({ ...body, id: body.id || randomUUID(), time: { created: 1 } });
                sessionsById.set(created.id, created);
                return { ok: true, json: { data: clone(created) } };
            }
            const agentBind = /^\/api\/session\/([^/]+)\/agent$/.exec(normalized);
            if (agentBind && method === "POST") {
                const sess = sessionsById.get(decodeURIComponent(agentBind[1]));
                if (!sess) return { ok: false, status: 404 };
                sess.agent = body.agent;
                return { ok: true, json: { data: clone(sess) } };
            }
            const sessMatch = /^\/api\/session\/([^/]+)$/.exec(normalized);
            if (sessMatch) {
                const id = decodeURIComponent(sessMatch[1]);
                const sess = sessionsById.get(id);
                if (!sess) return { ok: false, status: 404 };
                if (method === "PATCH" || method === "POST") Object.assign(sess, clone(body));
                return { ok: true, json: { data: clone(sess) } };
            }
            return { ok: false, status: 404 };
        },
    };

    const services = {
        Contracts: { Provide: provide, Use: use },
        Store: { Value: value, Memory: value },
        System: { RandomId: randomUUID },
        Server: server,
        Servers: { Current: () => state.server, Changed: signal() },
        Sessions: { Changed: signal(), Get: () => ({}), SetOwner() {} },
        Layout: { OpenPanel() {}, PanelState: () => "hidden" },
        App: { Route: () => ({}), RouteChanged: signal() },
        I18n: { Locale() {}, Has: () => false, T: (k) => k },
        Tabs: { Open: () => true },
        Commands: {},
        Dialog: {
            async SelectAsync({ options }) {
                const choice = choices.shift();
                assert.ok(options.some((o) => o.value === choice), `Expected ${choice} in ${JSON.stringify(options)}`);
                return choice;
            },
            async ConfirmAsync() { return choices.shift(); },
        },
        Toast: { Info: (msg) => toasts.push(msg) },
        Process: {
            async RunAsync(spec) {
                runs.push(clone(spec));
                if (spec.stdin) {
                    try {
                        const req = JSON.parse(spec.stdin);
                        if (Array.isArray(req.members)) {
                            const dirs = Object.fromEntries(req.members.map((m) => [m.id, m.dir || join(folder, m.name.replace(/\s+/g, "_"))]));
                            for (const dir of Object.values(dirs)) require("node:fs").mkdirSync(dir, { recursive: true });
                            return { ok: true, stdout: JSON.stringify({ ok: true, root: folder, dirs }) };
                        }
                    } catch {}
                }
                return { ok: true, stdout: JSON.stringify({ ok: true, path: folder }) };
            },
            Spawn(spec) {
                childSpecs.push(clone(spec));
                const child = spawn("python3", spec.args, { cwd: folder, env: { PATH: process.env.PATH } });
                children.push(child);
                const Output = signal(), Exited = signal();
                child.stdout.on("data", (chunk) => Output.Fire("stdout", chunk.toString()));
                child.stderr.on("data", () => Output.Fire("stderr", "ignored"));
                child.on("exit", () => Exited.Fire());
                child.stdin.write(spec.stdin);
                return {
                    Output, Exited,
                    Running: () => !child.killed && child.exitCode === null,
                    Kill: () => child.kill(),
                    Write(text) { child.stdin.write(text); return true; },
                };
            },
        },
    };

    const ctx = {
        GetService: (name) => services[name],
        CreateSignal: signal,
        Disposing: signal(),
        AddCommand(spec) {
            commands.set(spec.id, spec);
            return { Withdraw: () => commands.delete(spec.id) };
        },
    };

    const fixedScope = opts.fixedScope ? "camp-fixed-scope" : "";
    if (fixedScope) {
        const cur = store.Get();
        store.Set({ ...cur, rosterScope: fixedScope });
    }
    const roster = fixedScope ? {
        scope: () => fixedScope,
        isCurrent: (s) => s === fixedScope,
        team: () => ({ ...store.Get(), rosterScope: fixedScope }),
        changed: store.Changed,
        read: () => ({ scope: fixedScope, available: true, members: store.Get().members }),
        save(nextTeam) { store.Set({ ...nextTeam, rosterScope: fixedScope }); return true; },
    } : load("./camp_roster").install(ctx, store);
    load("./camp_owners").install(ctx);

    const camp = {
        ctx,
        changed: signal(),
        team: { roster, read: roster.team, state: { phase: "closed" }, changed: signal() },
        models: { usable: () => null, cannotRun: () => false },
        ollieUser: state.userId,
        readOnboarding: () => ({ ...onboarding.Get(), account: state.account, userId: state.userId }),
        actions: { auth: { openDialog() { state.dialog = "sign-in"; } } },
        account: {
            state: () => ({ phase: "ready", workspace: { id: state.workspaceId, name: "Workspace " + state.workspaceId } }),
            openWorkspaces() { state.dialog = "workspaces"; },
        },
    };

    load("./camp_plugin_teammates").install(camp);
    load("./camp_ollie_mcp").install(camp);
    const channelRelay = load("./camp_channel_relay");
    channelRelay.install(camp);

    const bpSource = readFileSync(join(__dirname, "../smore-reddit/blueprint.ts"), "utf8");
    const svgMatch = bpSource.match(/const badger = `([\s\S]*?)`/);
    assert.ok(svgMatch);
    const teammates = methods.get("camp.teammates");
    const handle = teammates.register({
        id: "rufus",
        pluginId: "smore-reddit",
        name: "Rufus",
        role: "Reddit outreach",
        faceSvg: svgMatch[1],
        line: "Finds trends, checks drafts against subreddit rules and tracks new comments",
        says: "Open /smore-reddit to see what your communities are talking about.",
        panelId: "smore-reddit:main",
        slash: "/smore-reddit",
        requiresSmoreAuth: true,
        jobs: [
            {
                id: "trend-scan",
                title: "Trend scan",
                line: "Scan watched subreddits for rising signals, pain points and post ideas",
                choices: ["wd-0900", "twice", "hourly"],
                prompt: "Scan trends.",
            },
            {
                id: "comment-check",
                title: "Comment check",
                line: "Summarize new comments on tracked Reddit posts waiting for your reply",
                choices: ["twice", "hourly", "wd-0900"],
                prompt: "Check comments.",
            },
        ],
    });

    const bridge = () => methods.get("camp.rufus.mcp");
    const redditChannel = () => methods.get("camp.smore.mcp.reddit");

    let peerConnectedCount = 0;
    function connect(workspaceId = state.workspaceId) {
        return provide("smore-reddit.rufus", {
            workspaceId,
            profile: redditChannel()?.account?.profile,
            disconnect() { state.disconnected = true; },
            connected() { peerConnectedCount++; },
            request(id) {
                trace.push(["request", id]);
                queueMicrotask(() => {
                    connectedSnapshots.push(Boolean(bridge()?.connected?.()));
                    const job = bridge()?.take(id);
                    if (!job) return;
                    requests.push(clone(job));
                    const names = [...listed, ...denied];
                    let resultValue = names.map((name) => ({ name, description: name, inputSchema: { type: "object" } }));
                    if (job.method === "tools/call") {
                        const { name, arguments: args } = job.params;
                        tools.push(clone({ name, args, id }));
                        if (name === "rufus_stage_reply") {
                            resultValue = { staged: true, id: args.comment_fullname, subreddit: args.subreddit.replace(/^r\//i, ""), action: "reply" };
                        } else if (name === "rufus_stage_post") {
                            resultValue = { staged: true, id: "post:1", subreddit: args.subreddit.replace(/^r\//i, ""), action: "post" };
                        } else {
                            resultValue = { name, args };
                        }
                    }
                    answers.set(id, JSON.stringify(state.answer || { ok: true, value: resultValue }));
                });
                return true;
            },
            take(id) {
                if (!answers.has(id)) return null;
                const ans = answers.get(id);
                answers.delete(id);
                return ans;
            },
        });
    }

    async function until(done) {
        const deadline = Date.now() + 5000;
        while (!done()) {
            if (Date.now() > deadline) assert.fail("Rufus relay did not reach the expected state");
            await new Promise((resolve) => setTimeout(resolve, 5));
        }
    }

    async function ready(count = 1) {
        await until(() => changes.filter((r) => r.method === "PUT" && r.path === endpoint).length === count);
        await until(() => commands.has("rufus-routines"));
        return changes.filter((r) => r.method === "PUT" && r.path === endpoint).at(-1).body.config;
    }

    function send(body, extra = {}) {
        const config = changes.filter((r) => r.method === "PUT" && r.path === endpoint).at(-1).body.config;
        return fetch(config.url, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...config.headers, ...extra },
            body: JSON.stringify({ jsonrpc: "2.0", ...body }),
            signal: AbortSignal.timeout(5000),
        });
    }

    function currentRufus() {
        return roster.team().members.find((m) => m.id === "rufus");
    }

    async function call(name, args, sessionId = currentRufus().sessionId) {
        const params = { name, arguments: args, _meta: { "ai.opencode/sessionID": sessionId } };
        const response = await send({ id: 7, method: "tools/call", params });
        assert.equal(response.status, 200);
        return (await response.json()).result;
    }

    t.after(async () => {
        ctx.Disposing.Fire();
        for (const child of children) if (!child.killed && child.exitCode === null) child.kill();
        await next();
        rmSync(folder, { recursive: true, force: true });
    });

    return {
        state, camp, account, onboarding, roster, store, methods, commands, choices, jobs, changes, tools, delays, toasts, children,
        connectedSnapshots,
        get peerConnectedCount() { return peerConnectedCount; },
        channelRelay, connect, until, ready, send, call, currentRufus,
        get bridge() { return bridge(); },
        unregister: () => teammates.unregister(handle),
    };
}

test("Rufus receives a private loopback MCP endpoint, filters unsafe tools and stages replies and posts without sending", async (t) => {
    const f = fixture(t);
    assert.equal(f.bridge.session(), null);
    const grant = f.connect();
    const config = await f.ready();

    const rufus = f.currentRufus();
    assert.ok(rufus.ready);
    assert.equal(f.bridge.session(), rufus.sessionId);
    assert.deepEqual(rufus.jobs.map((j) => [j.id, j.on]), [["trend-scan", false], ["comment-check", false]]);
    assert.match(config.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    assert.match(config.headers["X-Camp-Rufus"], /^[\w-]{43}$/);
    assert.equal(config.headers["X-Camp-Relay-Pid"], String(f.children[0].pid));

    assert.equal((await f.send({ method: "ping", id: 1 }, { "X-Camp-Rufus": "invalid" })).status, 403);
    assert.equal((await f.send({ method: "ping", id: 1 }, { Origin: "https://example.org" })).status, 403);

    const catalog = await (await f.send({ method: "tools/list", id: 2 })).json();
    const names = catalog.result.tools.map((tool) => tool.name).sort();
    assert.deepEqual(names, [...listed, ...virtual].sort());
    assert.equal(names.includes("smore_submit_reddit_outreach"), false);
    assert.equal(names.includes("smore_set_watching"), false);

    assert.equal((await f.call("smore_list_reddit_connections", {}, "ses_scout")).isError, true);
    assert.equal((await f.call("smore_submit_reddit_outreach", {})).isError, true);

    const stagedReply = await f.call("rufus_stage_reply", {
        connection_id: "conn_1",
        subreddit: "r/gardening",
        post_fullname: "t3_abc123",
        comment_fullname: "t1_def456",
        body: "Drafted reply for panel review.",
    });
    assert.equal(stagedReply.isError, false);
    assert.deepEqual(JSON.parse(stagedReply.content[0].text), {
        staged: true,
        id: "t1_def456",
        subreddit: "gardening",
        action: "reply",
    });

    const stagedPost = await f.call("rufus_stage_post", {
        connection_id: "conn_1",
        subreddit: "gardening",
        kind: "self",
        title: "Seasonal compost checklist",
        body: "Notes from three bins.",
    });
    assert.equal(stagedPost.isError, false);
    assert.equal(JSON.parse(stagedPost.content[0].text).action, "post");
    assert.equal(f.tools.some((call) => call.name === "smore_submit_reddit_outreach"), false);

    grant.Withdraw();
    assert.equal(f.bridge.session(), null);
    assert.equal(f.commands.has("rufus-routines"), false);
});

test("/rufus-routines lists both routines, requires confirmation to schedule, pauses on workspace switch and resumes on return", async (t) => {
    const f = fixture(t);
    let grant = f.connect("work");
    await f.ready(1);

    const runRoutines = (...picks) => {
        f.choices.push(...picks);
        return f.commands.get("rufus-routines").run();
    };

    await runRoutines("trend-scan", "hourly", false);
    assert.equal(f.jobs.size, 0);

    await runRoutines("trend-scan", "hourly", true);
    assert.equal(f.jobs.size, 1);
    const savedRufus = f.currentRufus();
    const trendJob = f.jobs.get(savedRufus.jobs[0].automationId);
    assert.equal(trendJob.status, "active");
    assert.equal(savedRufus.jobs[0].on, true);
    assert.equal(savedRufus.jobs[1].on, false);

    f.state.workspaceId = "work-two";
    f.account.Set({ workspaceId: "work-two" });
    f.camp.changed.Fire();
    grant.Withdraw();

    await f.until(() => trendJob.status === "paused");
    const grantTwo = f.connect("work-two");
    await f.ready(2);
    assert.deepEqual(f.currentRufus().jobs.map((j) => j.on), [false, false]);
    assert.equal(trendJob.status, "paused");

    f.state.workspaceId = "work";
    f.account.Set({ workspaceId: "work" });
    f.camp.changed.Fire();
    grantTwo.Withdraw();
    grant = f.connect("work");
    await f.ready(3);

    await f.until(() => trendJob.status === "active");
    assert.equal(f.currentRufus().jobs[0].on, true);
    assert.equal(f.currentRufus().jobs[1].on, false);

    f.state.account = "none";
    f.camp.changed.Fire();
    grant.Withdraw();
    await f.until(() => trendJob.status === "paused");
});

test("failed relay attempts grow the backoff wait and createChannelRelay supports future channels", async (t) => {
    const f = fixture(t);
    f.state.status = "failed";
    f.connect("work");

    await f.until(() => f.delays.filter((s) => s >= 1 && s < 90).length >= 3);
    const waits = f.delays.filter((s) => s >= 1 && s < 90).slice(0, 3);
    assert.ok(waits[1] > waits[0] && waits[2] > waits[1], `Expected growing backoff waits, got ${JSON.stringify(waits)}`);

    f.state.status = "connected";
    await f.until(() => f.commands.has("rufus-routines"));
    assert.equal(f.bridge.connected(), true);
    assert.equal(f.peerConnectedCount, 1);
    assert.equal(f.connectedSnapshots[0], false);

    const custom = f.channelRelay.createChannelRelay({
        id: "tweety",
        name: "Tweety",
        pluginId: "smore-x",
        slash: "/smore-x",
        smoreChannel: "x",
        bridgeContract: "camp.tweety.mcp",
        peerContract: "smore-x.tweety",
        header: "X-Camp-Tweety",
        routinesCommand: "tweety-routines",
        instructions: "You are Tweety.",
        prompts: {},
        virtualTools: [],
    });
    assert.equal(custom.spec.id, "tweety");
    assert.equal(custom.limited(f.channelRelay.permissions), true);
});

test("pauseRoutines pauses and saves routines on immediate workspace switch even when sessionId is fixed per scope", async (t) => {
    const f = fixture(t, { fixedScope: true });
    let grant = f.connect("work");
    await f.ready(1);
    const fixedSessionId = f.currentRufus().sessionId;
    assert.equal(f.bridge.connected(), true);

    f.choices.push("comment-check", "twice", true);
    await f.commands.get("rufus-routines").run();
    const firstRufus = f.currentRufus();
    const commentJob = f.jobs.get(firstRufus.jobs[1].automationId);
    assert.equal(commentJob.status, "active");

    f.state.workspaceId = "work-two";
    f.account.Set({ workspaceId: "work-two" });
    f.camp.changed.Fire();
    grant.Withdraw();
    const grantTwo = f.connect("work-two");
    await f.ready(2);

    assert.equal(f.currentRufus().sessionId, fixedSessionId);
    assert.equal(commentJob.status, "paused");
    assert.deepEqual(f.currentRufus().jobs.map((j) => j.on), [false, false]);

    f.state.workspaceId = "work";
    f.account.Set({ workspaceId: "work" });
    f.camp.changed.Fire();
    grantTwo.Withdraw();
    grant = f.connect("work");
    await f.ready(3);

    await f.until(() => commentJob.status === "active");
    assert.equal(f.currentRufus().sessionId, fixedSessionId);
    assert.deepEqual(f.currentRufus().jobs.map((j) => j.on), [false, true]);
    grant.Withdraw();
});

test("local workspaceDir switch pauses active Rufus relay routines and resumes them on return", async (t) => {
    const f = fixture(t);
    const initialDir = f.onboarding.Get().workspaceDir;
    const secondDir = `${initialDir}-second`;
    require("node:fs").mkdirSync(secondDir, { recursive: true });
    t.after(() => require("node:fs").rmSync(secondDir, { recursive: true, force: true }));

    const grant = f.connect("work");
    await f.ready(1);

    f.choices.push("trend-scan", "wd-0900", true);
    await f.commands.get("rufus-routines").run();
    const rufusOne = f.currentRufus();
    const trendJob = f.jobs.get(rufusOne.jobs[0].automationId);
    assert.equal(trendJob.status, "active");

    f.onboarding.Set({ ...f.onboarding.Get(), workspaceDir: secondDir });
    await f.until(() => trendJob.status === "paused");
    await f.ready(2);
    assert.deepEqual(f.currentRufus().jobs.map((j) => j.on), [false, false]);

    f.onboarding.Set({ ...f.onboarding.Get(), workspaceDir: initialDir });
    await f.ready(3);
    await f.until(() => trendJob.status === "active");
    assert.equal(f.currentRufus().jobs[0].on, true);
    assert.equal(f.currentRufus().jobs[0].schedule, "wd-0900");

    grant.Withdraw();
});

test("in-flight Rufus workspace-switch pause cannot repopulate resume entries across sign-out and sign-in prunes foreign profiles", async (t) => {
    const f = fixture(t);
    const Server = f.camp.ctx.GetService("Server");
    const Store = f.camp.ctx.GetService("Store");
    const pausedStore = Store.Value("camp-channel-routines", { entries: {} });

    let grant = f.connect("work");
    await f.ready(1);
    const workScope = f.roster.scope();

    f.choices.push("trend-scan", "hourly", true);
    await f.commands.get("rufus-routines").run();
    const rufusOne = f.currentRufus();
    const trendJob = f.jobs.get(rufusOne.jobs[0].automationId);
    assert.equal(trendJob.status, "active");

    let releasePause = null;
    const origRequestAsync = Server.RequestAsync;
    Server.RequestAsync = async (method, path, body, options) => {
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
    assert.deepEqual(pausedStore.Get().entries, {});

    Server.RequestAsync = origRequestAsync;
    releasePause();

    await f.until(() => trendJob.status === "paused");
    await next();
    await next();
    assert.deepEqual(pausedStore.Get().entries, {});

    const staleKey = JSON.stringify(["rufus", "work", "stale-profile", workScope, rufusOne.sessionId]);
    pausedStore.Set({
        entries: {
            [staleKey]: [{
                id: "trend-scan",
                automationId: trendJob.id,
                schedule: "hourly",
                prompt: rufusOne.jobs[0].prompt,
            }],
        },
    });

    f.state.account = "in";
    f.state.workspaceId = "work";
    f.account.Set({ workspaceId: "work" });
    f.camp.changed.Fire();

    assert.equal(pausedStore.Get().entries[staleKey], undefined);

    grant = f.connect("work");
    await f.ready(2);
    assert.equal(trendJob.status, "paused");
    assert.deepEqual(f.currentRufus().jobs.map((j) => j.on), [false, false]);
    grant.Withdraw();
});

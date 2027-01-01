const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { createHash, randomUUID } = require("node:crypto");
const { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const vm = require("node:vm");

const clone = (v) => JSON.parse(JSON.stringify(v));

const sampleSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="12" fill="#DCE4DA"/><circle cx="12" cy="12" r="5" fill="#4B6753"/></svg>`;

function createSignal() {
    let version = 0;
    const listeners = [];
    return {
        Version: () => version,
        Connect(fn) {
            listeners.push(fn);
            return { Connected: true, Disconnect: () => { const idx = listeners.indexOf(fn); if (idx >= 0) listeners.splice(idx, 1); } };
        },
        Fire(...args) {
            version += 1;
            for (const fn of listeners.slice()) fn(...args);
        },
    };
}

function createHarness(initialStores = {}, options = {}) {
    const cache = new Map();
    const timers = [];
    const task = {
        spawn: (fn) => Promise.resolve().then(fn),
        defer: (fn) => Promise.resolve().then(fn),
        wait: async () => {},
        delay(_s, fn) {
            timers.push(fn);
            return fn;
        },
        cancel(fn) {
            const idx = timers.indexOf(fn);
            if (idx >= 0) timers.splice(idx, 1);
        },
    };
    const uiNode = (props, children) => ({ ...props, children });
    const kit = {
        init() {},
        begin() {},
        navRow: uiNode,
        sideHeading: uiNode,
        iconButton: uiNode,
        face: uiNode,
        blankFace: uiNode,
        flame: (w, h) => ({ kind: "flame", w, h }),
        badge: (text, tone) => ({ kind: "badge", text, tone }),
        icon: (name, size, color) => ({ kind: "icon", name, size, color }),
    };
    const mocks = {
        "@opencode/ui": { row: uiNode, col: uiNode, frame: uiNode },
        "./kit": kit,
        "./config": {
            write: async () => ({ ok: true }),
            installLeaderAsync: async () => ({ ok: true }),
        },
        "./migration": {
            prepareWorkspaceFolderAsync: async () => ({ ok: true, path: "/work" }),
        },
    };

    function load(id) {
        if (Object.prototype.hasOwnProperty.call(mocks, id)) return mocks[id];
        const key = id.endsWith(".js") ? id : `${id}.js`;
        if (cache.has(key)) return cache.get(key).exports;
        const mod = { exports: {} };
        cache.set(key, mod);
        const filename = join(__dirname, key);
        vm.runInNewContext(readFileSync(filename, "utf8"), {
            module: mod,
            exports: mod.exports,
            require: load,
            task,
            console,
            Date,
            Math,
            JSON,
            Promise,
            Map,
            Set,
            WeakMap,
            WeakSet,
            RegExp,
            Error,
            Array,
            Object,
            Number,
            String,
            Boolean,
            Uint8Array,
            setTimeout,
            clearTimeout,
        }, { filename });
        return mod.exports;
    }

    const disk = new Map(Object.entries(initialStores).map(([k, v]) => [k, clone(v)]));
    const stores = new Map();
    function Value(key, fallback) {
        if (!disk.has(key)) disk.set(key, clone(fallback));
        if (!stores.has(key)) {
            let version = 0;
            const Changed = createSignal();
            stores.set(key, {
                Get: () => clone(disk.get(key)),
                Set(next, silent = false) {
                    if (JSON.stringify(next) === JSON.stringify(disk.get(key))) return;
                    disk.set(key, clone(next));
                    version += 1;
                    if (!silent) Changed.Fire();
                },
                Version: () => version,
                Changed,
            });
        }
        return stores.get(key);
    }

    const commands = new Map();
    const contracts = new Map();
    const contractSignals = new Map();
    const automations = new Map(
        Array.isArray(options.automations) ? options.automations.map(([k, v]) => [k, clone(v)]) : [],
    );
    const sessions = new Map(
        Array.isArray(options.sessions) ? options.sessions.map(([k, v]) => [k, clone(v)]) : [],
    );
    const serverCalls = [];
    let beforeServerRequest = null;
    const dialogPrompts = [];
    const dialogChoices = [];
    const confirmPrompts = [];
    const toasts = [];
    let route = { kind: "home" };
    let composerText = "";
    let composerActive = true;
    let serverLive = options.serverLive !== false;

    function contractSignal(name) {
        if (!contractSignals.has(name)) contractSignals.set(name, { sig: createSignal(), gen: 0 });
        return contractSignals.get(name);
    }

    const services = {
        Store: { Value, Memory: Value },
        System: { RandomId: randomUUID, Reveal() {}, OpenExternal() {} },
        Contracts: {
            Provide(name, api) {
                contracts.set(name, api);
                const entry = contractSignal(name);
                entry.gen += 1;
                entry.sig.Fire("active");
                return {
                    Withdraw() {
                        if (contracts.get(name) === api) contracts.delete(name);
                        entry.gen += 1;
                        entry.sig.Fire("inactive");
                    },
                };
            },
            Use(name) {
                const entry = contractSignal(name);
                return {
                    Get: () => contracts.get(name) || null,
                    Generation: () => entry.gen,
                    Changed: entry.sig,
                };
            },
        },
        Server: {
            IsLive: () => serverLive,
            IsLocal: () => true,
            CanWrite: () => true,
            EncodeUri: encodeURIComponent,
            Connected: createSignal(),
            OnEvent: () => createSignal(),
            Invalidate() {},
            async RequestAsync(method, rawPath, body, options = {}) {
                serverCalls.push({ method, rawPath: String(rawPath), body: clone(body ?? null), options: clone(options) });
                if (typeof beforeServerRequest === "function") await beforeServerRequest(method, String(rawPath), body, options);
                const path = String(rawPath).replace(/^local:/, "");
                if (method === "GET" && path === "/api/session?limit=1") return { ok: true, json: { data: [] } };
                if (path === "/api/experimental/automation") {
                    if (method === "GET") return { ok: true, json: { data: clone([...automations.values()]) } };
                    if (method === "POST") {
                        const id = `auto_${randomUUID().slice(0, 8)}`;
                        const rec = { ...clone(body), id, directory: options.directory || "", status: "active" };
                        automations.set(id, rec);
                        return { ok: true, json: { data: clone(rec) } };
                    }
                }
                if (path.startsWith("/api/experimental/automation/")) {
                    const rest = path.slice("/api/experimental/automation/".length);
                    const [rawId, action] = rest.split("/");
                    const id = decodeURIComponent(rawId);
                    const rec = automations.get(id);
                    if (!rec) return { ok: false, status: 404 };
                    if (method === "GET") return { ok: true, json: { data: clone(rec) } };
                    if (method === "PATCH") {
                        Object.assign(rec, clone(body));
                        return { ok: true, json: { data: clone(rec) } };
                    }
                    if (method === "POST" && (action === "pause" || action === "resume")) {
                        rec.status = action === "pause" ? "paused" : "active";
                        return { ok: true, json: { data: clone(rec) } };
                    }
                    if (method === "DELETE") {
                        automations.delete(id);
                        return { ok: true };
                    }
                }
                if (path.startsWith("/api/agent/")) return { ok: true, json: { data: {} } };
                if (path === "/api/session" && method === "POST") {
                    const id = body.id || `ses_${randomUUID().slice(0, 8)}`;
                    const rec = { ...clone(body), id };
                    sessions.set(id, rec);
                    return { ok: true, json: { data: clone(rec) } };
                }
                const sessAgent = /^\/api\/session\/([^/]+)\/agent$/.exec(path);
                if (sessAgent && method === "POST") {
                    const id = decodeURIComponent(sessAgent[1]);
                    const rec = sessions.get(id) || { id };
                    rec.agent = body.agent;
                    sessions.set(id, rec);
                    return { ok: true, json: { data: clone(rec) } };
                }
                const sessModel = /^\/api\/session\/([^/]+)\/model$/.exec(path);
                if (sessModel && method === "POST") {
                    return { ok: true };
                }
                const sessMatch = /^\/api\/session\/([^/]+)$/.exec(path);
                if (sessMatch) {
                    const id = decodeURIComponent(sessMatch[1]);
                    if (!sessions.has(id)) return { ok: false, status: 404 };
                    if (method === "PATCH") Object.assign(sessions.get(id), clone(body));
                    return { ok: true, json: { data: clone(sessions.get(id)) } };
                }
                return { ok: true, json: { data: [] } };
            },
        },
        Servers: { Current: () => "local", Changed: createSignal() },
        Process: {
            async RunAsync(spec) {
                if (spec.stdin) {
                    const parsed = JSON.parse(spec.stdin);
                    if (Array.isArray(parsed.members)) {
                        const dirs = Object.fromEntries(parsed.members.map((m) => [m.id, m.dir || `/work/Team/${m.id}`]));
                        return { ok: true, stdout: JSON.stringify({ ok: true, root: "/work/Team", dirs }) };
                    }
                }
                return { ok: true, stdout: JSON.stringify({ ok: true, written: [], unchanged: [], skipped: [] }) };
            },
        },
        Dialog: {
            async SelectAsync(spec) {
                dialogPrompts.push(clone(spec));
                return dialogChoices.shift();
            },
            async ConfirmAsync(spec) {
                confirmPrompts.push(clone(spec));
                return dialogChoices.shift();
            },
        },
        Toast: {
            Info(msg) { toasts.push(msg); },
            Show(spec) { toasts.push(spec); },
        },
        Sessions: {
            Changed: createSignal(),
            RoutedChanged: createSignal(),
            Routed: () => (route.kind === "session" ? { id: route.sessionId, serverId: "local" } : null),
            Get: (id) => sessions.get(id) || {},
            SetOwner() {},
        },
        App: {
            Route: () => clone(route),
            RouteChanged: createSignal(),
        },
        Composer: {
            Active: () => composerActive,
            Text: () => composerText,
            SetText(text) { composerText = String(text); },
            TextChanged: createSignal(),
            Submitted: createSignal(),
            FocusChanged: createSignal(),
        },
        Layout: { OpenPanel() {}, TogglePanel() {}, PanelState: () => "hidden", OpenSettings() {} },
        Tabs: {
            Open({ sessionId }) {
                route = { kind: "session", sessionId };
                services.App.RouteChanged.Fire(route);
                services.Sessions.RoutedChanged.Fire({ id: sessionId });
                return true;
            },
        },
        Commands: { Run: (id, input) => Boolean(commands.get(id)?.run?.(input)) },
        I18n: { Locale: () => ({ id: "en" }), Has: () => false, T: (k) => k },
    };

    const ctx = {
        id: "smore-openwork",
        GetService: (name) => services[name],
        CreateSignal: createSignal,
        AddCommand(spec) {
            commands.set(spec.id, spec);
            return { Withdraw: () => commands.delete(spec.id) };
        },
        AddSlot: () => ({ Withdraw() {} }),
        Disposing: createSignal(),
    };

    const team = load("./camp_team");
    const onboarding = Value("onboarding", {
        stage: "done",
        account: "in",
        userId: "user-1",
        workspaceDir: "/work",
        leaderSessionId: "ses_camp_leader_main",
    });
    const account = Value("account", { workspaceId: "ws-one" });
    const campStore = Value("camp", { stage: "done", members: [] });
    const roster = load("./camp_roster").install(ctx, campStore);
    const scope = roster.scope();

    const starterMembers = ["scout", "hoot"].map((id) => {
        const m = team.memberFromPreset(team.presetById(id));
        m.scope = scope;
        m.dir = `/work/Team/${id}`;
        m.sessionId = team.fixedSessionId(m);
        m.ready = true;
        if (!sessions.has(m.sessionId)) {
            sessions.set(m.sessionId, { id: m.sessionId, agent: team.agentId(m), location: { directory: m.dir } });
        }
        return m;
    });
    if (!sessions.has("ses_camp_leader_main")) {
        sessions.set("ses_camp_leader_main", { id: "ses_camp_leader_main", agent: "camp-leader", location: { directory: "/work" } });
    }
    Value("camp-leaders", { [scope]: "ses_camp_leader_main" });
    if (!Object.prototype.hasOwnProperty.call(initialStores, "camp-rosters")) {
        roster.save({ stage: "done", rosterScope: scope, members: starterMembers });
    }

    const camp = {
        ctx,
        forced: false,
        changed: createSignal(),
        pages: { changed: createSignal(), currentPage: () => "", pageData: () => "", openPage() {} },
        state: { google: "off" },
        team: { roster, read: roster.team, state: { phase: "closed" }, changed: createSignal() },
        readOnboarding: () => onboarding.Get(),
        updateOnboarding: (patch) => onboarding.Set({ ...onboarding.Get(), ...patch }),
        models: { usable: () => ({ providerId: "google-agy-acp", modelId: "gemini-4-neon-high" }), cannotRun: () => false },
        account: { state: () => ({ phase: "ready", workspace: { id: account.Get().workspaceId || "" } }), openWorkspaces() {} },
    };

    load("./camp_owners").install(ctx);
    load("./camp_routines").install(camp);
    camp.routines.register({
        id: "scout-brief",
        preset: "scout",
        schedule: "wd-0730",
        capabilities: ["inbox", "calendar"],
        capabilitiesMode: "any",
        mode: "deterministic",
        defaultOn: true,
        brief: "Read-only Gmail and next-24h Calendar check",
    });
    camp.routines.register({
        id: "scout-watch",
        preset: "scout",
        schedule: "cron:0 8-18 * * *",
        capabilities: ["inbox", "calendar"],
        capabilitiesMode: "any",
        mode: "deterministic",
        defaultOn: true,
        brief: "Read-only daytime inbox and calendar updates",
    });
    load("./camp_plugin_teammates").install(camp);
    const routinesCommand = load("./camp_routines_command");
    routinesCommand.install(camp);
    const sidebar = load("./camp_sidebar");
    sidebar.install(camp);

    const teammatesApi = contracts.get("camp.teammates");
    for (const ch of [
        {
            id: "ollie",
            pluginId: "smore-linkedin",
            name: "Ollie",
            role: "LinkedIn outreach",
            panelId: "smore-linkedin:main",
            slash: "/smore-linkedin",
            jobs: [
                { id: "signal-hunt", title: "Signal hunt", line: "Find leads", choices: ["wd-0900", "twice", "hourly"], prompt: "Run Signal hunt." },
                { id: "inbox-check", title: "Inbox check", line: "Check inbox", choices: ["twice", "hourly", "wd-0900"], prompt: "Run Inbox check." },
            ],
        },
        {
            id: "rufus",
            pluginId: "smore-reddit",
            name: "Rufus",
            role: "Reddit outreach",
            panelId: "smore-reddit:main",
            slash: "/smore-reddit",
            jobs: [
                { id: "trend-scan", title: "Trend scan", line: "Scan watched subreddits", choices: ["wd-0900", "twice", "hourly"], prompt: "Scan trends." },
                { id: "comment-check", title: "Comment check", line: "Check tracked comments", choices: ["twice", "hourly", "wd-0900"], prompt: "Check comments." },
            ],
        },
        {
            id: "tweety",
            pluginId: "smore-x",
            name: "Tweety",
            role: "X outreach",
            panelId: "smore-x:main",
            slash: "/smore-x",
            jobs: [
                { id: "list-refresh", title: "List refresh", line: "Refresh due X lists", choices: ["hourly", "twice", "wd-0900"], prompt: "Refresh lists." },
                { id: "reply-check", title: "Reply check", line: "Check X replies", choices: ["twice", "hourly", "wd-0900"], prompt: "Check replies." },
            ],
        },
    ]) {
        teammatesApi.register({
            ...ch,
            faceSvg: sampleSvg,
            line: ch.role,
            says: `Open ${ch.slash}`,
            requiresSmoreAuth: true,
        });
    }

    function findNode(key, tree = sidebar.draw({ Handler: (fn) => fn, reducedMotion: true }, {}, camp)) {
        if (!tree) return null;
        if (tree.key === key) return tree;
        for (const child of tree.children || []) {
            const hit = findNode(key, child);
            if (hit) return hit;
        }
        return null;
    }

    return {
        load,
        team,
        roster,
        camp,
        ctx,
        services,
        commands,
        contracts,
        teammatesApi,
        routinesCommand,
        sidebar,
        findNode,
        automations,
        sessions,
        serverCalls,
        setBeforeServerRequest(fn) { beforeServerRequest = fn; },
        dialogPrompts,
        dialogChoices,
        confirmPrompts,
        toasts,
        disk,
        onboarding,
        account,
        setRoute(nextRoute) {
            route = nextRoute;
            services.App.RouteChanged.Fire(route);
            services.Sessions.RoutedChanged.Fire(route.kind === "session" ? { id: route.sessionId } : null);
        },
        getComposerText: () => composerText,
        setComposerText(next, emit = true) {
            composerText = next;
            if (emit) services.Composer.TextChanged.Fire(composerText);
        },
        setComposerActive(flag) { composerActive = flag; },
        setServerLive(flag) { serverLive = flag; },
    };
}

test("every teammate and the leader expose routine commands listing jobs and schedules, including Scout and Penny routines", async () => {
    const h = createHarness();
    const expectedCommands = [
        "routines",
        "ollie-routines",
        "rufus-routines",
        "tweety-routines",
        "scout-routines",
        "hoot-routines",
        "penny-routines",
        "rivet-routines",
        "leader-routines",
    ];
    for (const id of expectedCommands) {
        const cmd = h.commands.get(id);
        assert.ok(cmd, `Expected command ${id}`);
        assert.equal(typeof cmd.enabled === "function" ? cmd.enabled() : true, true, `${id} should be enabled`);
    }

    const expectedByTarget = {
        ollie: ["signal-hunt", "inbox-check"],
        rufus: ["trend-scan", "comment-check"],
        tweety: ["list-refresh", "reply-check"],
        scout: ["scout-brief", "scout-watch", "brief", "replies", "meetings"],
        hoot: ["trip", "fares", "week"],
        penny: ["penny-books", "receipts", "invoices", "month"],
        rivet: ["status-check"],
        leader: ["daily-digest"],
    };
    for (const [targetId, expectedIds] of Object.entries(expectedByTarget)) {
        const items = clone(await h.camp.routinesCommand.itemsFor(targetId));
        assert.deepEqual(items.map((item) => item.id), expectedIds, `Unexpected items for ${targetId}`);
        for (const item of items) {
            assert.ok(h.team.scheduleOf(item.schedule), `${targetId}:${item.id} should have a valid schedule`);
        }
    }

    const scoutItems = await h.camp.routinesCommand.itemsFor("scout");
    assert.equal(scoutItems.find((i) => i.id === "scout-brief").schedule, "wd-0730");
    assert.equal(scoutItems.find((i) => i.id === "scout-brief").on, true);
    assert.equal(scoutItems.find((i) => i.id === "scout-watch").schedule, "cron:0 8-18 * * *");
    assert.equal(scoutItems.find((i) => i.id === "scout-watch").on, true);

    const pennyItems = await h.camp.routinesCommand.itemsFor("penny");
    assert.equal(pennyItems.find((i) => i.id === "penny-books").schedule, "d-1800");
    assert.equal(pennyItems.find((i) => i.id === "penny-books").on, true);

    h.dialogChoices.push("scout-brief", "off");
    assert.equal(await h.commands.get("scout-routines").run(), true);
    const scoutAfterOff = await h.camp.routinesCommand.itemsFor("scout");
    assert.equal(scoutAfterOff.find((i) => i.id === "scout-brief").on, false);
    const savedScout = h.roster.team().members.find((m) => m.id === "scout");
    assert.equal(savedScout.routineStates["scout-brief"].on, false);
    assert.ok(savedScout.routineStates["scout-brief"].automationId);

    h.dialogChoices.push("scout-brief", "d-0730", true);
    assert.equal(await h.commands.get("scout-routines").run(), true);
    assert.equal((await h.camp.routinesCommand.itemsFor("scout")).find((i) => i.id === "scout-brief").schedule, "d-0730");
    assert.equal((await h.camp.routinesCommand.itemsFor("scout")).find((i) => i.id === "scout-brief").on, true);
});

test("Hoot’s three preset jobs list, confirm, turn on and turn off through /hoot-routines and /routines, saving state in camp-rosters", async () => {
    const h = createHarness();
    const hootSessionId = h.roster.team().members.find((m) => m.id === "hoot").sessionId;
    h.setRoute({ kind: "session", sessionId: hootSessionId });

    h.dialogChoices.push("trip", "d-0800", false);
    assert.equal(await h.commands.get("hoot-routines").run(), false);
    assert.equal(h.automations.size, 0);
    assert.equal(h.confirmPrompts.length, 1);
    assert.equal(h.confirmPrompts[0].confirmLabel, "Schedule");
    assert.match(h.confirmPrompts[0].title, /^Schedule Trip plan\?$/);

    h.dialogChoices.push("trip", "d-0800", true);
    assert.equal(await h.commands.get("routines").run(), true);
    assert.equal(h.automations.size, 1);

    let savedRosters = h.services.Store.Value("camp-rosters", { contexts: {} }).Get();
    let savedHoot = savedRosters.contexts[h.roster.scope()].team.members.find((m) => m.id === "hoot");
    const tripJob = savedHoot.jobs.find((j) => j.id === "trip");
    assert.equal(tripJob.on, true);
    assert.equal(tripJob.schedule, "d-0800");
    assert.ok(tripJob.automationId);
    assert.equal(h.automations.get(tripJob.automationId).status, "active");

    for (const [jobId, sched] of [["fares", "hourly"], ["week", "mon-0800"]]) {
        h.dialogChoices.push(jobId, sched, true);
        assert.equal(await h.commands.get("hoot-routines").run(), true);
    }
    savedHoot = h.roster.team().members.find((m) => m.id === "hoot");
    assert.deepEqual(savedHoot.jobs.map((j) => j.on), [true, true, true]);

    h.dialogChoices.push("trip", "off");
    assert.equal(await h.commands.get("hoot-routines").run(), true);
    savedRosters = h.services.Store.Value("camp-rosters", { contexts: {} }).Get();
    savedHoot = savedRosters.contexts[h.roster.scope()].team.members.find((m) => m.id === "hoot");
    const pausedTrip = savedHoot.jobs.find((j) => j.id === "trip");
    assert.equal(pausedTrip.on, false);
    assert.equal(pausedTrip.schedule, "d-0800");
    assert.equal(pausedTrip.automationId, tripJob.automationId);
    assert.equal(h.automations.get(tripJob.automationId).status, "paused");
});

test("chat instructions and permission rules match each preset and custom teammate’s tools without contradiction", () => {
    const h = createHarness();
    const { team } = h;
    const panelOnly = h.teammatesApi.register({
        id: "maple",
        pluginId: "smore-maple",
        name: "Maple",
        role: "Notes review",
        faceSvg: sampleSvg,
        line: "Reviews notes",
        says: "Open /smore-maple",
        panelId: "smore-maple:main",
        slash: "/smore-maple",
        requiresSmoreAuth: false,
        jobs: [],
    });

    for (const preset of team.PRESETS) {
        const member = team.memberFromPreset(preset);
        const prompt = team.systemPrompt(member);
        const perms = team.permissionsFor(member);
        const tools = team.effectiveTools(member) || [];
        const hasSmoreTool = tools.some((t) => t.kind === "mcp" && t.name === "smore");
        const hasSmoreRule = perms.some((r) => r.effect === "allow" && r.action === "smore_*");
        const mentionsSmore = /Use S[’']more MCP/i.test(prompt);
        const forbidsAll = /Do not use any plugin or MCP server\./.test(prompt);

        assert.equal(mentionsSmore && forbidsAll, false, `${preset.id} must not both require S'more MCP and forbid all MCPs`);
        assert.equal(mentionsSmore, hasSmoreTool, `${preset.id} S'more prompt mismatch`);
        assert.equal(hasSmoreRule, hasSmoreTool, `${preset.id} S'more permission mismatch`);

        if (tools.length === 0) {
            assert.equal(forbidsAll, true, `${preset.id} with empty tools should forbid plugins and MCPs`);
        } else {
            assert.equal(forbidsAll, false, `${preset.id} with tools should not forbid all plugins and MCPs`);
            for (const tool of tools) {
                assert.ok(prompt.includes(tool.name), `${preset.id} prompt should name ${tool.name}`);
            }
        }
    }

    const scoutMember = team.memberFromPreset(team.presetById("scout"));
    assert.ok(team.permissionsFor(scoutMember).some((r) => r.effect === "allow" && r.action === "camp-scout-google_*"));

    const customNoTools = team.customMember({ members: [] }, {
        name: "Briefing",
        does: "Use S’more MCP to draft notes",
        tools: [],
    });
    const customNoToolsPrompt = team.systemPrompt(customNoTools);
    assert.doesNotMatch(customNoToolsPrompt, /Use S[’']more MCP/i);
    assert.match(customNoToolsPrompt, /Do not use any plugin or MCP server\./);
    assert.equal(team.permissionsFor(customNoTools).some((r) => r.effect === "allow" && r.action === "smore_*"), false);

    const customWithSmore = team.customMember({ members: [] }, {
        name: "Outreach",
        does: "Find workspace leads",
        tools: [{ kind: "mcp", name: "S’more MCP" }],
    });
    assert.match(team.systemPrompt(customWithSmore), /Use S’more MCP/);
    assert.equal(team.permissionsFor(customWithSmore).some((r) => r.effect === "allow" && r.action === "smore_*"), true);

    h.teammatesApi.unregister(panelOnly);
});

test("smore-linkedin-leads skill is provisioned in packaged builds without pluginRoot, left unchanged when hashes match, listed by catalog discovery and allowed in chat alongside a second channel skill", async () => {
    const h = createHarness();
    const catalog = h.load("./camp_member_catalog");
    const access = h.load("./camp_member_access");
    const ollieMcp = h.load("./camp_ollie_mcp");

    const tempRoot = mkdtempSync(join(realpathSync(tmpdir()), "camp-skills-"));
    const emptyCwd = join(tempRoot, "isolated-cwd");
    const emptyHome = join(tempRoot, "isolated-home");
    const ollieDir = join(tempRoot, "Ollie");
    const rufusDir = join(tempRoot, "Rufus");
    const tweetyDir = join(tempRoot, "Tweety");
    const realLinkedinSkillDir = resolve(__dirname, "../smore-linkedin/skills/smore-linkedin-leads");
    mkdirSync(emptyCwd, { recursive: true });
    mkdirSync(emptyHome, { recursive: true });
    mkdirSync(ollieDir, { recursive: true });
    mkdirSync(rufusDir, { recursive: true });
    mkdirSync(tweetyDir, { recursive: true });

    const packagedPythonProcess = {
        async RunAsync(spec) {
            const res = spawnSync("python3", spec.args, {
                cwd: emptyCwd,
                input: spec.stdin,
                encoding: "utf8",
                env: {
                    PATH: process.env.PATH,
                    HOME: emptyHome,
                    SMORE_OPENWORK_MIGRATION_HOME: emptyHome,
                    RUNE_DIRS_ROOT: emptyHome,
                },
            });
            return { ok: res.status === 0, stdout: res.stdout || "", stderr: res.stderr || "" };
        },
    };

    let invalidated = [];
    const mockServer = { Invalidate: (path) => invalidated.push(path) };
    const ollieMember = { id: "ollie", preset: "ollie", pluginId: "smore-linkedin", dir: ollieDir };

    try {
        const firstRun = await access.provisionSkillsAsync(packagedPythonProcess, ollieMember, {
            Server: mockServer,
            strict: false,
        });
        assert.equal(firstRun.ok, true);
        assert.deepEqual(firstRun.written.sort(), ["smore-linkedin-leads/SKILL.md", "smore-linkedin-leads/leads.py"]);
        assert.deepEqual(firstRun.unchanged, []);
        assert.deepEqual(firstRun.skipped, []);
        assert.deepEqual(invalidated, ["/api/skill"]);

        const skillMdPath = join(ollieDir, ".opencode/skills/smore-linkedin-leads/SKILL.md");
        const leadsPyPath = join(ollieDir, ".opencode/skills/smore-linkedin-leads/leads.py");
        assert.equal(existsSync(skillMdPath), true);
        assert.equal(existsSync(leadsPyPath), true);

        const entry = catalog.lookup("smore-linkedin-leads");
        const writtenSkillMd = readFileSync(skillMdPath);
        const writtenLeadsPy = readFileSync(leadsPyPath);
        assert.equal(createHash("sha256").update(writtenSkillMd).digest("hex"), entry.files["SKILL.md"]);
        assert.equal(createHash("sha256").update(writtenLeadsPy).digest("hex"), entry.files["leads.py"]);
        assert.equal(writtenSkillMd.equals(readFileSync(join(realLinkedinSkillDir, "SKILL.md"))), true);
        assert.equal(writtenLeadsPy.equals(readFileSync(join(realLinkedinSkillDir, "leads.py"))), true);

        const fixedTime = new Date("2026-12-31T12:00:00Z");
        utimesSync(skillMdPath, fixedTime, fixedTime);
        utimesSync(leadsPyPath, fixedTime, fixedTime);
        invalidated = [];

        const secondRun = await access.provisionSkillsAsync(packagedPythonProcess, ollieMember, {
            Server: mockServer,
            strict: false,
        });
        assert.equal(secondRun.ok, true);
        assert.deepEqual(secondRun.written, []);
        assert.deepEqual(secondRun.unchanged.sort(), ["smore-linkedin-leads/SKILL.md", "smore-linkedin-leads/leads.py"]);
        assert.deepEqual(secondRun.skipped, []);
        assert.deepEqual(invalidated, []);
        assert.equal(statSync(skillMdPath).mtimeMs, fixedTime.getTime());

        writeFileSync(skillMdPath, "stale skill body\n");
        const thirdRun = await access.provisionSkillsAsync(packagedPythonProcess, ollieMember, {
            Server: mockServer,
            strict: false,
        });
        assert.equal(thirdRun.ok, true);
        assert.deepEqual(thirdRun.written, ["smore-linkedin-leads/SKILL.md"]);
        assert.deepEqual(thirdRun.unchanged, ["smore-linkedin-leads/leads.py"]);
        assert.deepEqual(invalidated, ["/api/skill"]);
        assert.equal(createHash("sha256").update(readFileSync(skillMdPath)).digest("hex"), entry.files["SKILL.md"]);

        assert.equal(access.allowsSkill(ollieMember, "smore-linkedin-leads"), true);
        assert.equal(access.allowsSkill(ollieMember, "unlisted-skill"), false);
        assert.ok(ollieMcp.permissions.some((r) => r.action === "skill" && r.resource === "smore-linkedin-leads" && r.effect === "allow"));
        assert.ok(h.team.permissionsFor(ollieMember).some((r) => r.action === "skill" && r.resource === "smore-linkedin-leads" && r.effect === "allow"));

        const discovered = await catalog.discover({
            Server: {
                IsLive: () => true,
                IsLocal: () => true,
                Version: () => "2.6.7",
                async RequestAsync(_method, path) {
                    const data = path === "/api/skill"
                        ? [{
                            id: "smore-linkedin-leads",
                            name: "smore-linkedin-leads",
                            version: "0.2.3",
                            path: skillMdPath,
                            content: readFileSync(skillMdPath, "utf8"),
                            autoinvoke: true,
                        }]
                        : path === "/api/plugin"
                            ? [{ id: "opencode.tool.read", source: { type: "builtin" }, state: { status: "active" }, features: { server: true } }]
                            : [];
                    return { ok: true, json: { location: { directory: ollieDir }, data } };
                },
            },
            directory: ollieDir,
            member: { ...ollieMember, scope: "s1" },
            scope: "s1",
            description: "Find LinkedIn leads for my campaign",
            actions: ["campaigns"],
            isCurrent: (s) => s === "s1",
        });
        assert.equal(discovered.ok, true);
        assert.ok(discovered.candidates.some((c) => c.id === "smore-linkedin-leads" && c.state === "existing"));

        const secondPluginRoot = join(tempRoot, "plugins");
        const redditSkillDir = join(secondPluginRoot, "smore-reddit/skills/smore-reddit-signals");
        mkdirSync(redditSkillDir, { recursive: true });
        const redditSkillText = "---\nname: smore-reddit-signals\ndescription: Find Reddit signals.\n---\n# Reddit signals\n";
        writeFileSync(join(redditSkillDir, "SKILL.md"), redditSkillText);
        const redditHash = createHash("sha256").update(redditSkillText).digest("hex");

        const xSkillText = "---\nname: smore-x-lists\ndescription: Refresh X lists.\n---\n# X lists\n";
        const xHash = createHash("sha256").update(xSkillText).digest("hex");
        const xEmbedded = Buffer.from(xSkillText, "utf8").toString("base64url");

        catalog.registerSkill({
            id: "smore-reddit-signals",
            pluginId: "smore-reddit",
            version: "1.0.0",
            label: "Find Reddit community signals",
            actions: ["campaigns"],
            path: "skills/smore-reddit-signals",
            files: { "SKILL.md": redditHash },
        });
        catalog.registerSkill({
            id: "smore-x-lists",
            pluginId: "smore-x",
            version: "1.0.0",
            label: "Refresh X lists",
            actions: ["campaigns"],
            path: "skills/smore-x-lists",
            files: { "SKILL.md": xHash },
            embedded: { "SKILL.md": xEmbedded },
        });
        try {
            const rufusMember = { id: "rufus", preset: "rufus", pluginId: "smore-reddit", dir: rufusDir };
            const redditProvisioned = await access.provisionSkillsAsync(packagedPythonProcess, rufusMember, {
                pluginRoot: secondPluginRoot,
            });
            assert.equal(redditProvisioned.ok, true);
            assert.deepEqual(redditProvisioned.written, ["smore-reddit-signals/SKILL.md"]);
            assert.equal(existsSync(join(rufusDir, ".opencode/skills/smore-reddit-signals/SKILL.md")), true);
            assert.ok(h.team.permissionsFor(rufusMember).some((r) => r.action === "skill" && r.resource === "smore-reddit-signals" && r.effect === "allow"));

            const tweetyMember = { id: "tweety", preset: "tweety", pluginId: "smore-x", dir: tweetyDir };
            const xProvisioned = await access.provisionSkillsAsync(packagedPythonProcess, tweetyMember, {
                strict: false,
            });
            assert.equal(xProvisioned.ok, true);
            assert.deepEqual(xProvisioned.written, ["smore-x-lists/SKILL.md"]);
            assert.equal(readFileSync(join(tweetyDir, ".opencode/skills/smore-x-lists/SKILL.md"), "utf8"), xSkillText);
            assert.ok(h.team.permissionsFor(tweetyMember).some((r) => r.action === "skill" && r.resource === "smore-x-lists" && r.effect === "allow"));
        } finally {
            catalog.unregisterSkill("smore-reddit-signals");
            catalog.unregisterSkill("smore-x-lists");
        }
    } finally {
        rmSync(tempRoot, { recursive: true, force: true });
    }
});

test("built-in teammates and the leader report setup state and waiting count through camp.teammates and render both in the sidebar", () => {
    const h = createHarness();
    const workChanged = createSignal();
    let workItems = [];
    h.camp.work = {
        changed: workChanged,
        read: () => ({ available: true, items: workItems }),
    };
    const scope = h.roster.scope();
    const penny = { ...h.team.memberFromPreset(h.team.presetById("penny")), scope, dir: "/work/Team/penny", sessionId: "ses_penny", ready: true };
    const rivet = { ...h.team.memberFromPreset(h.team.presetById("rivet")), scope, dir: "/work/Team/rivet", sessionId: "ses_rivet", ready: true };
    h.roster.save({ stage: "done", rosterScope: scope, members: [...h.roster.team().members, penny, rivet] });

    for (const id of ["scout", "hoot", "penny", "rivet", "leader"]) {
        assert.equal(typeof h.camp.teammates.handleFor(id), "string", `Expected handle for ${id}`);
    }

    assert.equal(h.camp.teammates.statusFor("scout").setup.state, "needs_setup");
    assert.equal(h.camp.teammates.statusFor("penny").setup.state, "needs_setup");
    assert.equal(h.camp.teammates.statusFor("rivet").setup.state, "needs_setup");
    assert.equal(h.camp.teammates.statusFor("hoot").setup.state, "ready");

    let scoutRow = h.findNode("side-member-scout");
    assert.match(scoutRow.label, /Connect Google/);
    assert.equal(scoutRow.trail.name, "alert-circle");

    let pennyRow = h.findNode("side-member-penny");
    assert.match(pennyRow.label, /Set up Books/);
    assert.equal(pennyRow.trail.name, "alert-circle");

    let rivetRow = h.findNode("side-member-rivet");
    assert.match(rivetRow.label, /Set up Engineering/);
    assert.equal(rivetRow.trail.name, "alert-circle");

    workItems = [
        { id: "w1", memberId: "scout", state: "needs-user" },
        { id: "w2", memberId: "scout", state: "needs-user" },
        { id: "w3", memberId: "hoot", state: "needs-user" },
        { id: "w4", memberId: "leader", state: "needs-user" },
    ];
    h.camp.teammates.syncBuiltins();

    scoutRow = h.findNode("side-member-scout");
    assert.deepEqual(clone(scoutRow.trail), { kind: "badge", text: "2", tone: "wait" });
    assert.match(scoutRow.label, /2 waiting for review/);
    assert.match(scoutRow.label, /Connect Google/);

    const hootRow = h.findNode("side-member-hoot");
    assert.deepEqual(clone(hootRow.trail), { kind: "badge", text: "1", tone: "wait" });

    const leaderRow = h.findNode("side-leader");
    assert.deepEqual(clone(leaderRow.trail), { kind: "badge", text: "1", tone: "wait" });
    assert.match(leaderRow.label, /1 waiting for review/);

    const pennyHandle = h.camp.teammates.handleFor("penny");
    assert.equal(h.teammatesApi.setBadge(pennyHandle, 4), true);
    assert.equal(h.teammatesApi.setSetup(pennyHandle, { state: "ready", summary: "Receipt folder connected." }), true);
    pennyRow = h.findNode("side-member-penny");
    assert.equal(pennyRow.trail.text, "4");
    assert.doesNotMatch(pennyRow.label, /Set up Books/);

    h.roster.save({ stage: "done", rosterScope: scope, members: h.roster.team().members.filter((m) => m.id !== "penny") });
    assert.equal(h.teammatesApi.setBadge(pennyHandle, 1), false);
});

test("paused built-in routines resume on workspace return and composer drafts survive relaunch and route switches", async () => {
    const h = createHarness();
    const scopeOne = h.roster.scope();

    h.dialogChoices.push("trip", "mon-0800", true);
    assert.equal(await h.commands.get("hoot-routines").run(), true);
    const hootAutoId = h.roster.team().members.find((m) => m.id === "hoot").jobs[0].automationId;
    assert.equal(h.automations.get(hootAutoId).status, "active");

    const olliePreset = h.team.presetById("ollie");
    const ollieSessionId = h.team.fixedSessionId({ id: "ollie", preset: "ollie", scope: scopeOne });
    h.setRoute({ kind: "session", sessionId: ollieSessionId });
    h.setComposerText("Draft outreach note for Ada");

    h.account.Set({ workspaceId: "ws-two" });
    const scopeTwo = h.roster.scope();
    const hootTwo = { ...h.team.memberFromPreset(h.team.presetById("hoot")), scope: scopeTwo, dir: "/work/Team/hoot-2", sessionId: `ses_hoot_${h.team.scopeId(scopeTwo)}`, ready: true };
    h.roster.save({ stage: "done", rosterScope: scopeTwo, members: [hootTwo] });
    for (let i = 0; i < 6; i++) await new Promise(setImmediate);

    assert.equal(h.automations.get(hootAutoId).status, "paused");
    const savedInOneWhilePaused = h.services.Store.Value("camp-rosters", { contexts: {} }).Get().contexts[scopeOne].team.members.find((m) => m.id === "hoot");
    assert.equal(savedInOneWhilePaused.jobs[0].on, false);

    h.account.Set({ workspaceId: "ws-one" });
    for (let i = 0; i < 6; i++) await new Promise(setImmediate);

    assert.equal(h.automations.get(hootAutoId).status, "active");
    const resumedHoot = h.roster.team().members.find((m) => m.id === "hoot");
    assert.equal(resumedHoot.jobs[0].on, true);
    assert.equal(resumedHoot.jobs[0].schedule, "mon-0800");
    assert.ok(olliePreset);

    const persistedStores = Object.fromEntries(h.disk.entries());
    const relaunched = createHarness(persistedStores);
    relaunched.setComposerText("Other tab text", false);
    relaunched.setRoute({ kind: "session", sessionId: "ses_camp_leader_main" });
    relaunched.setComposerText("", false);
    relaunched.services.Composer.TextChanged.Fire("");
    relaunched.setRoute({ kind: "session", sessionId: ollieSessionId });
    assert.equal(relaunched.getComposerText(), "Draft outreach note for Ada");

    relaunched.services.Composer.Submitted.Fire({ sessionId: ollieSessionId });
    relaunched.setComposerText("", false);
    relaunched.setRoute({ kind: "session", sessionId: "ses_camp_leader_main" });
    relaunched.setRoute({ kind: "session", sessionId: ollieSessionId });
    assert.equal(relaunched.getComposerText(), "");
});

test("roster sidebarVisibility states opt-in hidden-by-design teammates in one place and shows Penny and Rivet once added", () => {
    const h = createHarness();
    assert.equal(h.roster === undefined, false);
    const rosterMod = h.load("./camp_roster");
    assert.equal(h.team.sidebarVisibility, rosterMod.sidebarVisibility);
    assert.equal(h.team.OPT_IN_TEAM, rosterMod.OPT_IN_TEAM);

    const starterSaved = h.roster.team().members;
    for (const id of ["penny", "rivet"]) {
        const preset = h.team.presetById(id);
        const vis = rosterMod.sidebarVisibility(preset, starterSaved);
        assert.equal(vis.visible, false);
        assert.equal(vis.hiddenByDesign, true);
        assert.match(vis.reason, /Opt-in via Camp team \(\+\)/);
    }

    const withOptIn = [
        ...starterSaved,
        h.team.memberFromPreset(h.team.presetById("penny")),
        h.team.memberFromPreset(h.team.presetById("rivet")),
    ];
    for (const id of ["penny", "rivet"]) {
        const vis = rosterMod.sidebarVisibility(h.team.presetById(id), withOptIn);
        assert.equal(vis.visible, true);
        assert.equal(vis.hiddenByDesign, false);
    }
    const sidebarIds = h.team.sidebarMembers(withOptIn).map((m) => m.id);
    assert.ok(sidebarIds.includes("penny"));
    assert.ok(sidebarIds.includes("rivet"));
});

test("offline and unprovisioned channel, built-in and leader routine edits fail closed without saving stubs or empty automationIds", async () => {
    const h = createHarness();
    const scope = h.roster.scope();

    h.setServerLive(false);

    h.dialogChoices.push("list-refresh", "hourly", true);
    assert.equal(await h.commands.get("tweety-routines").run(), false);
    assert.equal(h.roster.team().members.some((m) => m.id === "tweety"), false);
    assert.match(h.toasts.at(-1), /Check Tweety’s schedule/);

    h.dialogChoices.push("signal-hunt", "hourly", true);
    assert.equal(await h.commands.get("ollie-routines").run(), false);
    assert.equal(h.roster.team().members.some((m) => m.id === "ollie"), false);

    h.dialogChoices.push("trip", "d-0800", true);
    assert.equal(await h.commands.get("hoot-routines").run(), false);
    assert.equal(h.roster.team().members.find((m) => m.id === "hoot").jobs[0].on, false);
    assert.equal(h.roster.team().members.find((m) => m.id === "hoot").jobs[0].automationId, "");

    h.dialogChoices.push("receipts", "d-1800", true);
    assert.equal(await h.commands.get("penny-routines").run(), false);
    assert.equal(h.roster.team().members.some((m) => m.id === "penny"), false);

    h.dialogChoices.push("daily-digest", "d-0800", true);
    assert.equal(await h.commands.get("leader-routines").run(), false);
    const offlineRosters = h.services.Store.Value("camp-rosters", { contexts: {} }).Get();
    assert.equal(offlineRosters.contexts[scope]?.leaderJobs, undefined);
    assert.equal(h.automations.size, 0);

    h.setServerLive(true);
    const realEnsure = h.camp.teammates.ensure;
    h.camp.teammates.ensure = async () => null;
    h.dialogChoices.push("list-refresh", "hourly", true);
    assert.equal(await h.commands.get("tweety-routines").run(), false);
    assert.equal(h.roster.team().members.some((m) => m.id === "tweety"), false);

    h.camp.teammates.ensure = realEnsure;
    h.dialogChoices.push("list-refresh", "hourly", true);
    assert.equal(await h.commands.get("tweety-routines").run(), true);
    const tweetyPreset = h.team.presetById("tweety");
    const provisionedTweety = h.team.channelMember(h.roster.team().members, tweetyPreset, scope);
    assert.ok(provisionedTweety && provisionedTweety.ready);
    assert.equal(provisionedTweety.pluginId, "smore-x");
    assert.equal(provisionedTweety.jobs[0].on, true);
    assert.ok(provisionedTweety.jobs[0].automationId);
    assert.equal(h.automations.get(provisionedTweety.jobs[0].automationId).status, "active");
});

test("leader routines survive roster saves and refreshes, Tweety and local workspaceDir switches pause and resume with local directory verification, and manual pauses or rapid A->B->A switches stay safe", async () => {
    const h = createHarness();
    const scopeOne = h.roster.scope();

    const rostersStore = h.services.Store.Value("camp-rosters", { contexts: {} });
    rostersStore.Set({ ...rostersStore.Get(), customTopKey: { keep: 1 } });

    h.serverCalls.length = 0;
    h.dialogChoices.push("daily-digest", "d-0800", true);
    assert.equal(await h.commands.get("leader-routines").run(), true);
    const createLeaderCall = h.serverCalls.find((c) => c.method === "POST" && c.rawPath === "local:/api/experimental/automation");
    assert.ok(createLeaderCall);
    assert.equal(createLeaderCall.options.directory, "/work");

    const leaderAutoId = rostersStore.Get().contexts[scopeOne].leaderJobs[0].automationId;
    assert.ok(leaderAutoId);
    assert.equal(h.automations.get(leaderAutoId).status, "active");

    const rivetMember = { ...h.team.memberFromPreset(h.team.presetById("rivet")), scope: scopeOne, dir: "/work/Team/rivet", sessionId: h.team.fixedSessionId({ id: "rivet", preset: "rivet", scope: scopeOne }), ready: true };
    h.sessions.set(rivetMember.sessionId, { id: rivetMember.sessionId, agent: h.team.agentId(rivetMember), location: { directory: rivetMember.dir } });
    assert.equal(h.roster.save({ stage: "done", rosterScope: scopeOne, members: [...h.roster.team().members, rivetMember] }), true);
    await h.roster.refresh();

    const afterRefresh = rostersStore.Get();
    assert.deepEqual(afterRefresh.customTopKey, { keep: 1 });
    assert.equal(afterRefresh.contexts[scopeOne].leaderJobs[0].on, true);
    assert.equal(afterRefresh.contexts[scopeOne].leaderJobs[0].schedule, "d-0800");
    assert.equal(afterRefresh.contexts[scopeOne].leaderJobs[0].automationId, leaderAutoId);

    h.dialogChoices.push("status-check", "twice", true);
    assert.equal(await h.commands.get("rivet-routines").run(), true);
    const rivetAutoId = h.roster.team().members.find((m) => m.id === "rivet").jobs[0].automationId;
    assert.equal(h.automations.get(rivetAutoId).status, "active");

    h.dialogChoices.push("list-refresh", "hourly", true);
    assert.equal(await h.commands.get("tweety-routines").run(), true);
    const tweetyMember = h.roster.team().members.find((m) => m.id === "tweety");
    const tweetyAutoId = tweetyMember.jobs[0].automationId;
    assert.equal(h.automations.get(tweetyAutoId).status, "active");

    for (const [jobId, sched] of [["trip", "mon-0800"], ["fares", "d-0900"]]) {
        h.dialogChoices.push(jobId, sched, true);
        assert.equal(await h.commands.get("hoot-routines").run(), true);
    }
    const hootMember = h.roster.team().members.find((m) => m.id === "hoot");
    const hootTripId = hootMember.jobs.find((j) => j.id === "trip").automationId;
    const hootFaresId = hootMember.jobs.find((j) => j.id === "fares").automationId;
    h.automations.get(hootFaresId).status = "paused";

    const foreignAutoId = "auto_foreign";
    h.automations.set(foreignAutoId, {
        id: foreignAutoId,
        sessionID: "ses_foreign",
        directory: "/elsewhere",
        status: "active",
        action: { type: "prompt", prompt: "Other", to: { session: "ses_foreign" } },
    });
    const curMembers = clone(h.roster.team().members);
    curMembers.find((m) => m.id === "hoot").jobs[2].on = true;
    curMembers.find((m) => m.id === "hoot").jobs[2].automationId = foreignAutoId;
    h.roster.save({ ...h.roster.team(), members: curMembers });

    h.serverCalls.length = 0;
    h.onboarding.Set({ ...h.onboarding.Get(), workspaceDir: "/work-two" });
    for (let i = 0; i < 8; i++) await new Promise(setImmediate);

    assert.equal(h.automations.get(leaderAutoId).status, "paused");
    assert.equal(h.automations.get(tweetyAutoId).status, "paused");
    assert.equal(h.automations.get(rivetAutoId).status, "paused");
    assert.equal(h.automations.get(hootTripId).status, "paused");
    assert.equal(h.automations.get(hootFaresId).status, "paused");
    assert.equal(h.automations.get(foreignAutoId).status, "active");

    const leaderPauseCall = h.serverCalls.find((c) => c.method === "POST" && c.rawPath === `local:/api/experimental/automation/${encodeURIComponent(leaderAutoId)}/pause`);
    assert.ok(leaderPauseCall);
    assert.equal(leaderPauseCall.options.directory, "/work");
    const tweetyPauseCall = h.serverCalls.find((c) => c.method === "POST" && c.rawPath === `local:/api/experimental/automation/${encodeURIComponent(tweetyAutoId)}/pause`);
    assert.ok(tweetyPauseCall);
    assert.equal(tweetyPauseCall.options.directory, tweetyMember.dir);

    h.serverCalls.length = 0;
    h.onboarding.Set({ ...h.onboarding.Get(), workspaceDir: "/work" });
    for (let i = 0; i < 8; i++) await new Promise(setImmediate);

    assert.equal(h.automations.get(leaderAutoId).status, "active");
    assert.equal(h.automations.get(tweetyAutoId).status, "active");
    assert.equal(h.automations.get(rivetAutoId).status, "active");
    assert.equal(h.automations.get(hootTripId).status, "active");
    assert.equal(h.automations.get(hootFaresId).status, "paused");
    assert.equal(h.roster.team().members.find((m) => m.id === "hoot").jobs.find((j) => j.id === "fares").on, false);
    const leaderResumeCall = h.serverCalls.find((c) => c.method === "POST" && c.rawPath === `local:/api/experimental/automation/${encodeURIComponent(leaderAutoId)}/resume`);
    assert.ok(leaderResumeCall);
    assert.equal(leaderResumeCall.options.directory, "/work");

    let releasePauseGet = null;
    h.setBeforeServerRequest((method, rawPath) => {
        if (method === "GET" && rawPath.startsWith("local:/api/experimental/automation/auto_")) {
            return new Promise((r) => { releasePauseGet = r; });
        }
    });
    h.account.Set({ workspaceId: "ws-rapid" });
    for (let i = 0; i < 4; i++) await new Promise(setImmediate);
    assert.equal(typeof releasePauseGet, "function");
    h.account.Set({ workspaceId: "ws-one" });
    const editedTeam = clone(h.roster.team());
    editedTeam.members.find((m) => m.id === "hoot").name = "Hoot Renamed";
    h.roster.save(editedTeam);
    h.setBeforeServerRequest(null);
    releasePauseGet();
    for (let i = 0; i < 8; i++) await new Promise(setImmediate);
    assert.equal(h.automations.get(hootTripId).status, "active");
    assert.equal(h.roster.team().members.find((m) => m.id === "hoot").name, "Hoot Renamed");

    const localH = createHarness({
        onboarding: { stage: "done", account: "out", userId: "", workspaceDir: "/local-a", leaderSessionId: "ses_camp_leader_local" },
        account: {},
    });
    localH.dialogChoices.push("trip", "d-0800", true);
    assert.equal(await localH.commands.get("hoot-routines").run(), true);
    const localAutoId = localH.roster.team().members.find((m) => m.id === "hoot").jobs[0].automationId;
    assert.equal(localH.automations.get(localAutoId).status, "active");

    localH.onboarding.Set({ ...localH.onboarding.Get(), workspaceDir: "/local-b" });
    for (let i = 0; i < 6; i++) await new Promise(setImmediate);
    assert.equal(localH.automations.get(localAutoId).status, "paused");

    localH.onboarding.Set({ ...localH.onboarding.Get(), workspaceDir: "/local-a" });
    for (let i = 0; i < 6; i++) await new Promise(setImmediate);
    assert.equal(localH.automations.get(localAutoId).status, "active");
    assert.equal(localH.roster.team().members.find((m) => m.id === "hoot").jobs[0].on, true);
});

test("camp_member_access refresh and permits enforce marker integrity, session skill deny rules, revision, scope and revocation", async () => {
    const h = createHarness();
    const accessMod = h.load("./camp_member_access");
    let verifyOk = true;
    const access = accessMod.install(h.camp, { verify: async () => verifyOk });
    const scope = h.roster.scope();

    const ownRow = {
        id: "own-1",
        preset: "",
        name: "Rowan",
        role: "Researcher",
        face: "bird",
        line: "Research",
        does: "Research",
        scope,
        dir: "/work/Team/own-1",
        sessionId: h.team.fixedSessionId({ id: "own-1", preset: "", scope }),
        setup: {
            phase: "pending",
            components: [
                { id: "camp-research", version: "1.0.0", sourceID: "camp-research", status: "ready" },
            ],
        },
        capabilities: ["camp-research"],
        jobs: [],
        ready: false,
    };
    const initialSession = {
        id: ownRow.sessionId,
        agent: h.team.agentId(ownRow),
        time: { created: 1 },
        location: { directory: ownRow.dir },
        ...access.session(ownRow),
    };
    initialSession.permissions.unshift({ action: "skill", resource: "*", effect: "deny" });
    h.sessions.set(ownRow.sessionId, initialSession);
    h.services.Server.RpcAsync = async (_service, method) => {
        if (method === "bind") {
            return { ok: true, json: { output: { revision: "a".repeat(64), receipt: "rcpt-1" } } };
        }
        return { ok: true, json: { output: true } };
    };
    h.roster.save({ stage: "done", rosterScope: scope, members: [...h.roster.team().members, ownRow] });

    const refreshed = await access.refresh(ownRow, ownRow.setup.components, () => true);
    assert.equal(refreshed.ok, true);

    const storedPerms = h.sessions.get(ownRow.sessionId).permissions;
    assert.equal(storedPerms.some((r) => r.action === "skill" && r.resource === "camp-research" && r.effect === "allow"), false);
    assert.equal(storedPerms[0].action, "skill");
    assert.equal(storedPerms[0].effect, "deny");

    const readyOwn = {
        ...ownRow,
        ready: true,
        setup: { ...ownRow.setup, phase: "active", revision: refreshed.revision },
    };
    h.roster.save({ stage: "done", rosterScope: scope, members: h.roster.team().members.map((m) => m.id === "own-1" ? readyOwn : m) });

    assert.equal(await access.permits(readyOwn, refreshed.revision, "camp-research"), false);

    h.sessions.get(ownRow.sessionId).permissions = storedPerms.slice(1);
    assert.equal(await access.permits(readyOwn, refreshed.revision, "camp-research"), true);
    assert.equal(await access.permits(readyOwn, "", "camp-research"), false);
    assert.equal(await access.permits(readyOwn, "b".repeat(64), "camp-research"), false);

    verifyOk = false;
    assert.equal(await access.permits(readyOwn, refreshed.revision, "camp-research"), false);
    verifyOk = true;
    assert.equal(await access.permits(readyOwn, refreshed.revision, "camp-research"), true);

    assert.equal(access.revoke(readyOwn, "b".repeat(64)), false);
    assert.equal(access.revoke(readyOwn, refreshed.revision), true);
    assert.equal(await access.permits(readyOwn, refreshed.revision, "camp-research"), false);

    const tamperedSession = clone(h.sessions.get(ownRow.sessionId));
    tamperedSession.permissions.pop();
    h.sessions.set(ownRow.sessionId, tamperedSession);
    assert.equal((await access.refresh(readyOwn, [], () => true)).ok, false);

    const olliePreset = h.team.presetById("ollie");
    const ensuredOllie = await h.camp.teammates.ensure(olliePreset);
    assert.ok(ensuredOllie);
    assert.equal(await access.permits(ensuredOllie, undefined, "smore-linkedin-leads"), true);
    assert.equal(await access.permits(ensuredOllie, "a".repeat(64), "smore-linkedin-leads"), false);
    assert.equal(await access.permits({ ...ensuredOllie, id: "scout", preset: "scout", pluginId: "smore-linkedin" }, undefined, "smore-linkedin-leads"), false);

    const savedOlliePerms = clone(h.sessions.get(ensuredOllie.sessionId).permissions);
    h.sessions.get(ensuredOllie.sessionId).permissions = [...savedOlliePerms, { action: "skill", resource: "*", effect: "deny" }];
    assert.equal(await access.permits(ensuredOllie, undefined, "smore-linkedin-leads"), false);
    h.sessions.get(ensuredOllie.sessionId).permissions = savedOlliePerms;
    assert.equal(await access.permits(ensuredOllie, undefined, "smore-linkedin-leads"), true);

    h.ctx.Disposing.Fire();
    assert.equal(await access.permits(ensuredOllie, undefined, "smore-linkedin-leads"), false);
});

test("async Composer.SetText, foreign automation rejection, Penny routine carry-over, child-thread routing and sidebar routines menu stay safe", async () => {
    const h = createHarness();
    const scope = h.roster.scope();

    h.dialogChoices.push("penny-books", "fri-0900", true);
    assert.equal(await h.commands.get("penny-routines").run(), true);
    h.dialogChoices.push("penny-books", "off");
    assert.equal(await h.commands.get("penny-routines").run(), true);

    h.camp.routines.register({
        id: "penny-books-acme",
        preset: "penny",
        schedule: "d-1800",
        capabilities: ["local_receipts"],
        capabilitiesMode: "any",
        mode: "deterministic",
        defaultOn: true,
        brief: "Read-only receipt check",
    });
    const pennyItems = await h.camp.routinesCommand.itemsFor("penny");
    const booksItem = pennyItems.find((i) => i.id === "penny-books-acme");
    assert.ok(booksItem);
    assert.equal(booksItem.on, false);
    assert.equal(booksItem.schedule, "fri-0900");

    const foreignId = "auto_other_owner";
    h.automations.set(foreignId, {
        id: foreignId,
        sessionID: "ses_other",
        directory: "/work/Team/scout",
        status: "paused",
        action: { type: "prompt", prompt: "Other prompt", to: { session: "ses_other" } },
    });
    const tamperedMembers = clone(h.roster.team().members);
    tamperedMembers.find((m) => m.id === "hoot").jobs[0].automationId = foreignId;
    h.roster.save({ ...h.roster.team(), members: tamperedMembers });

    h.dialogChoices.push("trip", "mon-0800", true);
    assert.equal(await h.commands.get("hoot-routines").run(), false);
    assert.equal(h.automations.get(foreignId).status, "paused");
    assert.equal(h.roster.team().members.find((m) => m.id === "hoot").jobs[0].on, false);

    const cleanedMembers = clone(h.roster.team().members);
    cleanedMembers.find((m) => m.id === "hoot").jobs[0].automationId = "";
    h.roster.save({ ...h.roster.team(), members: cleanedMembers });

    const hootSessionId = h.roster.team().members.find((m) => m.id === "hoot").sessionId;
    h.sessions.set("ses_hoot_child_1", { id: "ses_hoot_child_1", parentId: hootSessionId });
    h.setRoute({ kind: "session", sessionId: "ses_hoot_child_1" });
    h.dialogChoices.push("trip", "mon-0800", true);
    assert.equal(await h.commands.get("routines").run(), true);
    assert.equal(h.roster.team().members.find((m) => m.id === "hoot").jobs[0].on, true);

    await h.roster.refresh();
    const hootRow = h.findNode("side-member-hoot");
    h.dialogChoices.push("routines", "trip", "off");
    await hootRow.onContextMenu();
    for (let i = 0; i < 4; i++) await new Promise(setImmediate);
    assert.equal(h.roster.team().members.find((m) => m.id === "hoot").jobs[0].on, false);

    const ollieSessionId = h.team.fixedSessionId({ id: "ollie", preset: "ollie", scope });
    h.setRoute({ kind: "session", sessionId: ollieSessionId });
    h.setComposerText("Async composer draft for Ollie");

    const persisted = Object.fromEntries(h.disk.entries());
    const asyncH = createHarness(persisted);
    const queuedSetText = [];
    asyncH.services.Composer.SetText = (next) => {
        queuedSetText.push(String(next));
    };

    asyncH.setComposerText("Leader text", false);
    asyncH.setRoute({ kind: "session", sessionId: "ses_camp_leader_main" });
    asyncH.services.Composer.TextChanged.Fire("Leader text");

    asyncH.setComposerText("", false);
    asyncH.setRoute({ kind: "session", sessionId: ollieSessionId });
    asyncH.services.Composer.TextChanged.Fire("");

    assert.deepEqual(queuedSetText, ["Async composer draft for Ollie"]);
    const savedDrafts = asyncH.services.Store.Value("camp-smore-chats", {}).Get().composerDrafts;
    assert.equal(savedDrafts[`${asyncH.roster.scope()}\0${ollieSessionId}`], "Async composer draft for Ollie");

    asyncH.setComposerText(queuedSetText[0], false);
    asyncH.services.Composer.TextChanged.Fire(queuedSetText[0]);
    assert.equal(asyncH.getComposerText(), "Async composer draft for Ollie");

    asyncH.setComposerText("", true);
    assert.equal(asyncH.services.Store.Value("camp-smore-chats", {}).Get().composerDrafts?.[`${asyncH.roster.scope()}\0${ollieSessionId}`], undefined);
});

test("permits enforces marker and campMemberAccess metadata, scoped leader isolation prevents badge or session leaks, and Penny and Scout routine scheduling stay synchronized", async () => {
    const h = createHarness();
    const scopeOne = h.roster.scope();
    const accessMod = h.load("./camp_member_access");
    const access = accessMod.install(h.camp, { verify: async () => true });

    const ownRow = {
        id: "own-2",
        preset: "",
        name: "Cedar",
        role: "Analyst",
        face: "bird",
        line: "Analyze",
        does: "Analyze",
        scope: scopeOne,
        dir: "/work/Team/own-2",
        sessionId: h.team.fixedSessionId({ id: "own-2", preset: "", scope: scopeOne }),
        setup: {
            phase: "pending",
            components: [
                { id: "camp-research", version: "1.0.0", sourceID: "camp-research", status: "ready" },
            ],
        },
        capabilities: ["camp-research"],
        jobs: [],
        ready: false,
    };
    h.sessions.set(ownRow.sessionId, {
        id: ownRow.sessionId,
        agent: h.team.agentId(ownRow),
        time: { created: 1 },
        location: { directory: ownRow.dir },
        ...access.session(ownRow),
    });
    h.services.Server.RpcAsync = async (_service, method) => {
        if (method === "bind") {
            return { ok: true, json: { output: { revision: "c".repeat(64), receipt: "rcpt-2" } } };
        }
        return { ok: true, json: { output: true } };
    };
    h.roster.save({ stage: "done", rosterScope: scopeOne, members: [...h.roster.team().members, ownRow] });

    const refreshed = await access.refresh(ownRow, ownRow.setup.components, () => true);
    assert.equal(refreshed.ok, true);
    const readyOwn = {
        ...ownRow,
        ready: true,
        setup: { ...ownRow.setup, phase: "active", revision: refreshed.revision },
    };
    h.roster.save({ stage: "done", rosterScope: scopeOne, members: h.roster.team().members.map((m) => m.id === "own-2" ? readyOwn : m) });
    assert.equal(await access.permits(readyOwn, refreshed.revision, "camp-research"), true);

    const validSessionSnapshot = clone(h.sessions.get(ownRow.sessionId));
    let getCount = 0;
    h.setBeforeServerRequest((method, rawPath) => {
        if (method === "GET" && rawPath.endsWith(encodeURIComponent(ownRow.sessionId))) {
            getCount += 1;
            if (getCount === 2) {
                h.sessions.set(ownRow.sessionId, {
                    ...clone(validSessionSnapshot),
                    permissions: [{ action: "skill", resource: "*", effect: "deny" }],
                });
            }
        }
    });
    assert.equal(await access.permits(readyOwn, refreshed.revision, "camp-research"), false);

    h.sessions.set(ownRow.sessionId, clone(validSessionSnapshot));
    getCount = 0;
    h.setBeforeServerRequest((method, rawPath) => {
        if (method === "GET" && rawPath.endsWith(encodeURIComponent(ownRow.sessionId))) {
            getCount += 1;
            if (getCount === 2) {
                const wrongRev = clone(validSessionSnapshot);
                wrongRev.permissions[wrongRev.permissions.length - 4].resource = `${ownRow.sessionId}/${"d".repeat(64)}`;
                h.sessions.set(ownRow.sessionId, wrongRev);
            }
        }
    });
    assert.equal(await access.permits(readyOwn, refreshed.revision, "camp-research"), false);

    h.sessions.set(ownRow.sessionId, clone(validSessionSnapshot));
    getCount = 0;
    h.setBeforeServerRequest((method, rawPath) => {
        if (method === "GET" && rawPath.endsWith(encodeURIComponent(ownRow.sessionId))) {
            getCount += 1;
            if (getCount === 2) {
                const noMeta = clone(validSessionSnapshot);
                delete noMeta.metadata.campMemberAccess;
                h.sessions.set(ownRow.sessionId, noMeta);
            }
        }
    });
    assert.equal(await access.permits(readyOwn, refreshed.revision, "camp-research"), false);
    h.setBeforeServerRequest(null);
    h.sessions.set(ownRow.sessionId, clone(validSessionSnapshot));
    assert.equal(await access.permits(readyOwn, refreshed.revision, "camp-research"), true);

    h.sessions.set("ses_camp_leader_main", {
        ...h.sessions.get("ses_camp_leader_main"),
        status: "waiting-question",
    });
    h.services.Sessions.Changed.Fire({ id: "ses_camp_leader_main" });
    assert.equal(h.camp.teammates.statusFor("leader").badge, 1);
    h.setRoute({ kind: "session", sessionId: "ses_camp_leader_main" });
    assert.equal(h.findNode("side-leader").on, true);

    h.account.Set({ workspaceId: "ws-unopened" });
    const scopeUnopened = h.roster.scope();
    assert.equal(h.services.Store.Value("camp-leaders", {}).Get()[scopeUnopened], undefined);
    assert.equal(h.onboarding.Get().leaderSessionId, "ses_camp_leader_main");
    assert.equal(h.camp.teammates.statusFor("leader").badge, 0);
    assert.equal(h.findNode("side-leader").on, false);
    assert.notDeepEqual(clone(h.findNode("side-leader").trail), { kind: "badge", text: "1", tone: "wait" });

    h.dialogChoices.push("daily-digest", "d-0800", true);
    assert.equal(await h.commands.get("leader-routines").run(), false);
    assert.equal(h.automations.size, 0);
    assert.equal(h.services.Store.Value("camp-rosters", { contexts: {} }).Get().contexts[scopeUnopened]?.leaderJobs, undefined);

    const pennyH = createHarness();
    pennyH.dialogChoices.push("penny-books", "fri-0900", true);
    assert.equal(await pennyH.commands.get("penny-routines").run(), true);
    pennyH.dialogChoices.push("penny-books", "off");
    assert.equal(await pennyH.commands.get("penny-routines").run(), true);

    let pennyAdmitted = 0;
    pennyH.camp.jobs = {
        admit: async () => {
            pennyAdmitted += 1;
            return { id: "w_p", attemptId: "att_p", childSessionId: "ses_p_child" };
        },
    };
    await pennyH.roster.refresh();
    pennyH.camp.routines.register({
        id: "penny-books-studio",
        preset: "penny",
        schedule: "d-1800",
        capabilities: ["local_receipts"],
        capabilitiesMode: "any",
        mode: "deterministic",
        defaultOn: true,
        brief: "Read-only receipt check",
        access: async () => ({
            ready: true,
            authorized: true,
            scope: pennyH.roster.scope(),
            account: "business:studio",
            version: "v1",
            capabilities: ["local_receipts"],
        }),
    });
    const studioStatus = await pennyH.camp.routines.status("penny", "penny-books-studio");
    assert.equal(studioStatus.desired, false);
    assert.equal(studioStatus.schedule, "fri-0900");
    await pennyH.camp.routines.reconcile();
    assert.equal(pennyAdmitted, 0);

    const pennyActiveH = createHarness();
    pennyActiveH.dialogChoices.push("penny-books", "fri-0900", true);
    assert.equal(await pennyActiveH.commands.get("penny-routines").run(), true);
    await pennyActiveH.roster.refresh();
    pennyActiveH.camp.routines.register({
        id: "penny-books-north",
        preset: "penny",
        schedule: "d-1800",
        capabilities: ["local_receipts"],
        capabilitiesMode: "any",
        mode: "deterministic",
        defaultOn: true,
        brief: "Read-only receipt check",
    });
    const northStatus = await pennyActiveH.camp.routines.status("penny", "penny-books-north");
    assert.equal(northStatus.desired, true);
    assert.equal(northStatus.schedule, "fri-0900");

    const clockH = createHarness();
    let nowMs = new Date(2026, 11, 30, 8, 0, 0).getTime();
    const admittedWindows = [];
    clockH.camp.googleAccess = {
        status: async () => ({
            ready: true,
            authorized: true,
            scope: clockH.roster.scope(),
            account: "acct-1",
            version: "v1",
            capabilities: ["inbox", "calendar"],
        }),
        state: () => ({
            ready: true,
            authorized: true,
            scope: clockH.roster.scope(),
            account: "acct-1",
            version: "v1",
            capabilities: ["inbox", "calendar"],
        }),
    };
    clockH.camp.jobs = {
        admit: async (req) => {
            admittedWindows.push(req.origin.key);
            return { id: `w_${admittedWindows.length}`, attemptId: `a_${admittedWindows.length}`, childSessionId: `c_${admittedWindows.length}` };
        },
    };
    clockH.load("./camp_routines").install(clockH.camp, { now: () => nowMs });
    clockH.camp.routines.register({
        id: "scout-brief",
        preset: "scout",
        schedule: "wd-0730",
        capabilities: ["inbox", "calendar"],
        capabilitiesMode: "any",
        mode: "deterministic",
        defaultOn: true,
        brief: "Morning brief",
    });
    await clockH.roster.refresh();
    await clockH.camp.routines.reconcile();
    assert.equal(admittedWindows.length, 1);

    clockH.dialogChoices.push("scout-brief", "off");
    assert.equal(await clockH.commands.get("scout-routines").run(), true);

    nowMs = new Date(2026, 11, 31, 8, 0, 0).getTime();
    clockH.dialogChoices.push("scout-brief", "wd-0900", true);
    assert.equal(await clockH.commands.get("scout-routines").run(), true);
    assert.equal(admittedWindows.length, 1);
    assert.equal((await clockH.camp.routines.status("scout", "scout-brief")).schedule, "wd-0900");

    nowMs = new Date(2026, 11, 31, 9, 5, 0).getTime();
    await clockH.camp.routines.reconcile();
    assert.equal(admittedWindows.length, 2);
});

test("relay pause tracking, empty-session ownership guards, mid-pause interruption persistence and startup or Server.Connected resume stay safe", async () => {
    const h = createHarness();
    const scopeOne = h.roster.scope();

    let finishRelayPause;
    const relayPausePromise = new Promise((r) => { finishRelayPause = r; });
    h.routinesCommand.setRelayActive(h.ctx, scopeOne, "ollie", true);
    assert.equal(h.routinesCommand.isRelayManaged(h.ctx, scopeOne, "ollie"), true);

    h.account.Set({ workspaceId: "ws-relay-two" });
    h.routinesCommand.setRelayActive(h.ctx, scopeOne, "ollie", false);
    h.routinesCommand.trackRelayPause(h.ctx, scopeOne, "ollie", relayPausePromise);
    assert.equal(h.routinesCommand.isRelayManaged(h.ctx, scopeOne, "ollie"), true);
    finishRelayPause();
    for (let i = 0; i < 8; i++) await new Promise(setImmediate);
    assert.equal(h.routinesCommand.isRelayManaged(h.ctx, scopeOne, "ollie"), false);

    h.account.Set({ workspaceId: "ws-one" });
    for (let i = 0; i < 6; i++) await new Promise(setImmediate);
    assert.equal(h.routinesCommand.isRelayManaged(h.ctx, scopeOne, "ollie"), false);

    h.dialogChoices.push("signal-hunt", "wd-0900", true);
    assert.equal(await h.commands.get("ollie-routines").run(), true);
    const ollieAutoId = h.roster.team().members.find((m) => m.id === "ollie").jobs[0].automationId;
    assert.equal(h.automations.get(ollieAutoId).status, "active");

    h.account.Set({ workspaceId: "ws-relay-two" });
    for (let i = 0; i < 8; i++) await new Promise(setImmediate);
    assert.equal(h.automations.get(ollieAutoId).status, "paused");

    h.account.Set({ workspaceId: "ws-one" });
    for (let i = 0; i < 8; i++) await new Promise(setImmediate);
    assert.equal(h.automations.get(ollieAutoId).status, "active");

    const foreignLeaderAuto = "auto_foreign_leader";
    const leaderPrompt = h.routinesCommand.DEFAULT_LEADER_JOBS[0].prompt;
    h.automations.set(foreignLeaderAuto, {
        id: foreignLeaderAuto,
        sessionID: "ses_other_leader",
        directory: "/work",
        status: "active",
        action: { type: "prompt", prompt: leaderPrompt, to: { session: "ses_other_leader" } },
    });
    const leadersStore = h.services.Store.Value("camp-leaders", {});
    leadersStore.Set({ "other-scope": "ses_other_leader" });
    const rostersStore = h.services.Store.Value("camp-rosters", { contexts: {} });
    const curRosters = rostersStore.Get();
    rostersStore.Set({
        ...curRosters,
        contexts: {
            ...curRosters.contexts,
            [scopeOne]: {
                ...curRosters.contexts[scopeOne],
                leaderJobs: [{
                    ...clone(h.routinesCommand.DEFAULT_LEADER_JOBS[0]),
                    on: true,
                    automationId: foreignLeaderAuto,
                    directory: "/work",
                }],
            },
        },
    });

    h.account.Set({ workspaceId: "ws-guard-check" });
    for (let i = 0; i < 8; i++) await new Promise(setImmediate);
    assert.equal(h.automations.get(foreignLeaderAuto).status, "active");

    const rapidH = createHarness();
    for (const [jobId, sched] of [["trip", "mon-0800"], ["fares", "d-0900"]]) {
        rapidH.dialogChoices.push(jobId, sched, true);
        assert.equal(await rapidH.commands.get("hoot-routines").run(), true);
    }
    const rapidHoot = rapidH.roster.team().members.find((m) => m.id === "hoot");
    const tripAutoId = rapidHoot.jobs.find((j) => j.id === "trip").automationId;
    const faresAutoId = rapidHoot.jobs.find((j) => j.id === "fares").automationId;

    let pausedTripOnce = false;
    rapidH.setBeforeServerRequest((method, rawPath) => {
        if (method === "POST" && rawPath.endsWith(`${encodeURIComponent(tripAutoId)}/pause`)) {
            pausedTripOnce = true;
        }
        if (pausedTripOnce && method === "GET" && rawPath.endsWith(encodeURIComponent(faresAutoId))) {
            pausedTripOnce = false;
            rapidH.account.Set({ workspaceId: "ws-one" });
        }
    });
    rapidH.account.Set({ workspaceId: "ws-bounce" });
    for (let i = 0; i < 12; i++) await new Promise(setImmediate);
    rapidH.setBeforeServerRequest(null);

    assert.equal(rapidH.automations.get(tripAutoId).status, "active");
    assert.equal(rapidH.automations.get(faresAutoId).status, "active");
    assert.deepEqual(
        rapidH.roster.team().members.find((m) => m.id === "hoot").jobs.slice(0, 2).map((j) => j.on),
        [true, true],
    );

    let disconnectAfterTrip = false;
    rapidH.setBeforeServerRequest((method, rawPath) => {
        if (method === "POST" && rawPath.endsWith(`${encodeURIComponent(tripAutoId)}/pause`)) {
            disconnectAfterTrip = true;
        }
        if (disconnectAfterTrip && method === "GET" && rawPath.endsWith(encodeURIComponent(faresAutoId))) {
            disconnectAfterTrip = false;
            rapidH.setServerLive(false);
        }
    });
    rapidH.account.Set({ workspaceId: "ws-offline-mid" });
    for (let i = 0; i < 10; i++) await new Promise(setImmediate);
    rapidH.setBeforeServerRequest(null);

    assert.equal(rapidH.automations.get(tripAutoId).status, "paused");
    const rapidScopeOne = JSON.stringify([
        rapidH.services.Store.Value("camp-profile-id", "").Get(),
        "user-1",
        "ws-one",
        "local",
        "/work",
    ]);
    const savedPausedRows = rapidH.services.Store.Value("camp-channel-routines", { entries: {} }).Get().entries[JSON.stringify(["builtin", rapidScopeOne])];
    assert.equal(Array.isArray(savedPausedRows) && savedPausedRows.some((r) => r.automationId === tripAutoId), true);

    rapidH.account.Set({ workspaceId: "ws-one" });
    for (let i = 0; i < 6; i++) await new Promise(setImmediate);
    assert.equal(rapidH.automations.get(tripAutoId).status, "paused");

    rapidH.setServerLive(true);
    rapidH.services.Server.Connected.Fire(true);
    for (let i = 0; i < 10; i++) await new Promise(setImmediate);
    assert.equal(rapidH.automations.get(tripAutoId).status, "active");
    assert.equal(rapidH.roster.team().members.find((m) => m.id === "hoot").jobs.find((j) => j.id === "trip").on, true);

    const relaunchBase = createHarness();
    const baseScope = relaunchBase.roster.scope();
    relaunchBase.dialogChoices.push("trip", "mon-0800", true);
    assert.equal(await relaunchBase.commands.get("hoot-routines").run(), true);
    relaunchBase.dialogChoices.push("list-refresh", "hourly", true);
    assert.equal(await relaunchBase.commands.get("tweety-routines").run(), true);
    relaunchBase.dialogChoices.push("daily-digest", "d-0800", true);
    assert.equal(await relaunchBase.commands.get("leader-routines").run(), true);

    const baseHootAuto = relaunchBase.roster.team().members.find((m) => m.id === "hoot").jobs[0].automationId;
    const baseTweetyAuto = relaunchBase.roster.team().members.find((m) => m.id === "tweety").jobs[0].automationId;
    const baseLeaderAuto = relaunchBase.services.Store.Value("camp-rosters", { contexts: {} }).Get().contexts[baseScope].leaderJobs[0].automationId;

    relaunchBase.account.Set({ workspaceId: "ws-away" });
    for (let i = 0; i < 10; i++) await new Promise(setImmediate);
    assert.equal(relaunchBase.automations.get(baseHootAuto).status, "paused");
    assert.equal(relaunchBase.automations.get(baseTweetyAuto).status, "paused");
    assert.equal(relaunchBase.automations.get(baseLeaderAuto).status, "paused");

    relaunchBase.setServerLive(false);
    relaunchBase.account.Set({ workspaceId: "ws-one" });
    for (let i = 0; i < 6; i++) await new Promise(setImmediate);

    const savedAutomations = [...relaunchBase.automations.entries()].map(([k, v]) => [k, clone(v)]);
    const savedSessions = [...relaunchBase.sessions.entries()].map(([k, v]) => [k, clone(v)]);
    const persistedDisk = Object.fromEntries(relaunchBase.disk.entries());

    const rebooted = createHarness(persistedDisk, {
        automations: savedAutomations,
        sessions: savedSessions,
        serverLive: true,
    });
    for (let i = 0; i < 10; i++) await new Promise(setImmediate);

    assert.equal(rebooted.automations.get(baseHootAuto).status, "active");
    assert.equal(rebooted.automations.get(baseTweetyAuto).status, "active");
    assert.equal(rebooted.automations.get(baseLeaderAuto).status, "active");
    assert.equal(rebooted.roster.team().members.find((m) => m.id === "hoot").jobs[0].on, true);
    assert.equal(rebooted.roster.team().members.find((m) => m.id === "tweety").jobs[0].on, true);
    assert.equal(rebooted.services.Store.Value("camp-rosters", { contexts: {} }).Get().contexts[baseScope].leaderJobs[0].on, true);

    const delayedBoot = createHarness(persistedDisk, {
        automations: savedAutomations,
        sessions: savedSessions,
        serverLive: false,
    });
    for (let i = 0; i < 6; i++) await new Promise(setImmediate);
    assert.equal(delayedBoot.automations.get(baseHootAuto).status, "paused");
    delayedBoot.setServerLive(true);
    delayedBoot.services.Server.Connected.Fire(true);
    for (let i = 0; i < 10; i++) await new Promise(setImmediate);
    assert.equal(delayedBoot.automations.get(baseHootAuto).status, "active");
    assert.equal(delayedBoot.automations.get(baseTweetyAuto).status, "active");
    assert.equal(delayedBoot.automations.get(baseLeaderAuto).status, "active");
});

test("static host signal extraction, draft route and scope guards, offline workspace-switch pause obligations, starter preservation and single-counted badges stay safe", async () => {
    const routinesSrc = readFileSync(join(__dirname, "camp_routines_command.js"), "utf8");
    const teammatesSrc = readFileSync(join(__dirname, "camp_plugin_teammates.js"), "utf8");

    function extractSignals(src) {
        const out = new Set();
        for (const marker of [".Connect(", ".Once("]) {
            let rest = src;
            while (true) {
                const pos = rest.indexOf(marker);
                if (pos < 0) break;
                const before = rest.slice(0, pos);
                const m = /[A-Za-z0-9._]+$/.exec(before);
                const ident = m ? m[0] : "";
                const dot = ident.lastIndexOf(".");
                if (dot > 0) {
                    const left = ident.slice(0, dot);
                    const sig = ident.slice(dot + 1);
                    const svc = left.slice(left.lastIndexOf(".") + 1);
                    if (/^[A-Z]/.test(svc) && /^[A-Z]/.test(sig)) {
                        out.add(`${svc}.${sig}`);
                    }
                }
                rest = rest.slice(pos + marker.length);
            }
        }
        return out;
    }

    const extracted = extractSignals(routinesSrc);
    for (const expectedSig of [
        "Composer.TextChanged",
        "Composer.Submitted",
        "Composer.FocusChanged",
        "App.RouteChanged",
        "Sessions.RoutedChanged",
        "Sessions.Changed",
        "Server.Connected",
        "Servers.Changed",
    ]) {
        assert.equal(extracted.has(expectedSig), true, `Expected static signal ${expectedSig}`);
    }
    assert.ok(teammatesSrc.includes("ctx.AddSlot("));

    const h = createHarness();
    const scopeOne = h.roster.scope();
    assert.equal(h.routinesCommand.DRAFT_RECOVERY.pluginStore, "camp-smore-chats");
    assert.equal(h.routinesCommand.DRAFT_RECOVERY.pluginField, "composerDrafts");
    assert.equal(h.routinesCommand.DRAFT_RECOVERY.desktopOwner, "packages/desktop/features/restore");
    assert.match(h.routinesCommand.DRAFT_RECOVERY.cause, /packages\/desktop\/features\/restore/);

    assert.match(h.commands.get("scout-routines").slash.description, /Proactive morning brief/);
    assert.match(h.commands.get("penny-routines").slash.description, /Books check/);

    const olliePreset = h.team.presetById("ollie");
    const olliePrompt = h.team.systemPrompt(h.team.memberFromPreset(olliePreset));
    assert.match(olliePrompt, /smore-linkedin-leads/);

    const ollieMcp = h.load("./camp_ollie_mcp");
    const channelRelay = h.load("./camp_channel_relay");
    assert.equal(ollieMcp.upgradeable([
        { action: "*", resource: "*", effect: "deny" },
        { action: "read", resource: "playbook.md", effect: "allow" },
        { action: "question", resource: "*", effect: "allow" },
        { action: "smore-linkedin_*", resource: "*", effect: "allow" },
        { action: "smore_*", resource: "*", effect: "allow" },
        { action: "skill", resource: "smore-linkedin-legacy", effect: "allow" },
    ]), true);
    assert.equal(ollieMcp.upgradeable([
        { action: "*", resource: "*", effect: "deny" },
        { action: "skill", resource: "smore-other-skill", effect: "allow" },
    ]), false);
    assert.equal(channelRelay.upgradeable([
        { action: "*", resource: "*", effect: "deny" },
        { action: "question", resource: "*", effect: "allow" },
        { action: "smore_*", resource: "*", effect: "allow" },
        { action: "smore-*", resource: "*", effect: "allow" },
        { action: "skill", resource: "smore-reddit-legacy", effect: "allow" },
    ], channelRelay.RUFUS_CHANNEL), true);
    assert.equal(channelRelay.upgradeable([
        { action: "*", resource: "*", effect: "deny" },
        { action: "skill", resource: "*", effect: "allow" },
    ], channelRelay.RUFUS_CHANNEL), false);

    const catalog = h.load("./camp_member_catalog");
    const nullProto = (obj) => Object.assign(Object.create(null), obj);
    const arrayLike = (arr) => {
        const out = Object.create(null);
        arr.forEach((v, idx) => { out[String(idx)] = v; });
        out.length = arr.length;
        return out;
    };
    const skillBody = "---\nname: smore-x-crossvm\ndescription: Cross VM skill.\n---\n# Cross VM\n";
    const skillHash = createHash("sha256").update(skillBody).digest("hex");
    const registeredCrossVm = catalog.registerSkill(nullProto({
        id: "smore-x-crossvm",
        pluginId: "smore-x",
        version: "1.0.0",
        label: "Cross VM X skill",
        actions: arrayLike(["campaigns", "research"]),
        path: "skills/smore-x-crossvm",
        files: nullProto({ "SKILL.md": skillHash }),
    }));
    try {
        assert.deepEqual(clone(registeredCrossVm.actions), ["campaigns", "research"]);
    } finally {
        catalog.unregisterSkill("smore-x-crossvm");
    }

    const hootSessionId = h.roster.team().members.find((m) => m.id === "hoot").sessionId;
    h.setRoute({ kind: "session", sessionId: hootSessionId });
    assert.equal(await h.commands.get("routines").run("unknown-teammate"), false);
    assert.match(h.toasts.at(-1), /not available/);

    const ollieSessionOne = h.team.fixedSessionId({ id: "ollie", preset: "ollie", scope: scopeOne });
    h.setRoute({ kind: "session", sessionId: ollieSessionOne });
    h.setComposerText("Workspace one Ollie draft");

    h.services.Sessions.Routed = () => ({ id: ollieSessionOne, serverId: "local" });
    h.setRoute({ kind: "settings", settingsPage: "account" });
    h.setComposerText("", false);
    h.services.Composer.TextChanged.Fire("");
    const draftsAfterSettings = h.services.Store.Value("camp-smore-chats", {}).Get().composerDrafts;
    assert.equal(draftsAfterSettings[`${scopeOne}\0${ollieSessionOne}`], "Workspace one Ollie draft");

    h.setRoute({ kind: "session", sessionId: ollieSessionOne, server: "remote" });
    h.setComposerText("Remote server text", true);
    assert.equal(h.services.Store.Value("camp-smore-chats", {}).Get().composerDrafts[`${scopeOne}\0${ollieSessionOne}`], "Workspace one Ollie draft");

    h.setRoute({ kind: "session", sessionId: ollieSessionOne });
    h.setComposerText("Workspace one Ollie draft", false);
    h.account.Set({ workspaceId: "ws-draft-isolated" });
    const scopeIsolated = h.roster.scope();
    const afterSwitchDrafts = h.services.Store.Value("camp-smore-chats", {}).Get().composerDrafts || {};
    assert.equal(Object.keys(afterSwitchDrafts).some((k) => k.startsWith(`${scopeIsolated}\0`)), false);
    h.account.Set({ workspaceId: "ws-one" });

    const offlineSwitchH = createHarness();
    const offScopeOne = offlineSwitchH.roster.scope();
    offlineSwitchH.dialogChoices.push("trip", "mon-0800", true);
    assert.equal(await offlineSwitchH.commands.get("hoot-routines").run(), true);
    const offHootAuto = offlineSwitchH.roster.team().members.find((m) => m.id === "hoot").jobs[0].automationId;
    assert.equal(offlineSwitchH.automations.get(offHootAuto).status, "active");

    offlineSwitchH.setServerLive(false);
    offlineSwitchH.account.Set({ workspaceId: "ws-offline-target" });
    for (let i = 0; i < 6; i++) await new Promise(setImmediate);
    assert.equal(offlineSwitchH.automations.get(offHootAuto).status, "active");

    offlineSwitchH.setServerLive(true);
    offlineSwitchH.services.Server.Connected.Fire(true);
    for (let i = 0; i < 10; i++) await new Promise(setImmediate);
    assert.equal(offlineSwitchH.automations.get(offHootAuto).status, "paused");
    assert.equal(
        offlineSwitchH.services.Store.Value("camp-rosters", { contexts: {} }).Get().contexts[offScopeOne].team.members.find((m) => m.id === "hoot").jobs[0].on,
        false,
    );

    offlineSwitchH.account.Set({ workspaceId: "ws-one" });
    for (let i = 0; i < 10; i++) await new Promise(setImmediate);
    assert.equal(offlineSwitchH.automations.get(offHootAuto).status, "active");
    assert.equal(offlineSwitchH.roster.team().members.find((m) => m.id === "hoot").jobs[0].on, true);

    offlineSwitchH.setServerLive(false);
    offlineSwitchH.onboarding.Set({ ...offlineSwitchH.onboarding.Get(), account: "out", userId: "" });
    for (let i = 0; i < 6; i++) await new Promise(setImmediate);
    offlineSwitchH.setServerLive(true);
    offlineSwitchH.services.Server.Connected.Fire(true);
    for (let i = 0; i < 10; i++) await new Promise(setImmediate);
    assert.equal(offlineSwitchH.automations.get(offHootAuto).status, "paused");
    const pausedEntriesAfterSignOut = offlineSwitchH.services.Store.Value("camp-channel-routines", { entries: {} }).Get().entries;
    assert.equal(pausedEntriesAfterSignOut[JSON.stringify(["builtin", offScopeOne])], undefined);

    const freshH = createHarness({
        camp: { stage: "new", members: [] },
        "camp-rosters": { contexts: {} },
    });
    assert.equal(freshH.roster.team().stage, "new");
    freshH.dialogChoices.push("receipts", "d-1800", true);
    assert.equal(await freshH.commands.get("penny-routines").run(), true);
    const freshIds = freshH.roster.team().members.map((m) => m.id).sort();
    assert.deepEqual(freshIds, ["hoot", "penny", "scout"]);

    freshH.dialogChoices.push("scout-brief", "off");
    assert.equal(await freshH.commands.get("scout-routines").run(), true);
    const rivetCandidate = { ...freshH.team.memberFromPreset(freshH.team.presetById("rivet")), scope: freshH.roster.scope() };
    const appliedWithRivet = await freshH.team.applyAsync({
        Server: freshH.services.Server,
        Process: freshH.services.Process,
        I18n: freshH.services.I18n,
        previous: freshH.roster.team(),
        scope: freshH.roster.scope(),
        model: { id: "gemini-4-neon-high", providerID: "google-agy-acp" },
        cannotRun: () => false,
    }, { stage: "done", members: [...freshH.roster.team().members.map((m) => freshH.team.memberFromPreset(freshH.team.presetById(m.id))), rivetCandidate] });
    assert.equal(appliedWithRivet.ok, true);
    assert.equal(appliedWithRivet.team.members.find((m) => m.id === "scout").routineStates["scout-brief"].on, false);
    freshH.roster.save(appliedWithRivet.team);

    freshH.dialogChoices.push("status-check", "twice", true);
    assert.equal(await freshH.commands.get("rivet-routines").run(), true);
    const rivetReapplied = await freshH.team.applyAsync({
        Server: freshH.services.Server,
        Process: freshH.services.Process,
        I18n: freshH.services.I18n,
        previous: freshH.roster.team(),
        scope: freshH.roster.scope(),
        model: { id: "gemini-4-neon-high", providerID: "google-agy-acp" },
        cannotRun: () => false,
    }, { stage: "done", members: freshH.roster.team().members.map((m) => freshH.team.memberFromPreset(freshH.team.presetById(m.id))) });
    assert.equal(rivetReapplied.ok, true);
    assert.equal(rivetReapplied.team.members.find((m) => m.id === "rivet").jobs[0].on, true);
    assert.equal(rivetReapplied.team.members.find((m) => m.id === "rivet").jobs[0].schedule, "twice");

    const badgeH = createHarness();
    const badgeScope = badgeH.roster.scope();
    const scoutMember = badgeH.roster.team().members.find((m) => m.id === "scout");
    badgeH.sessions.set(scoutMember.sessionId, {
        ...badgeH.sessions.get(scoutMember.sessionId),
        status: "waiting-question",
    });
    badgeH.camp.work = {
        changed: createSignal(),
        read: () => ({ available: true, items: [{ id: "w_scout_1", memberId: "scout", ownerSessionId: scoutMember.sessionId, childSessionId: "ses_child_1", state: "needs-user" }] }),
    };
    badgeH.camp.teammates.syncBuiltins();
    assert.equal(badgeH.camp.teammates.statusFor("scout").badge, 1);

    const pennyMember = { ...badgeH.team.memberFromPreset(badgeH.team.presetById("penny")), scope: badgeScope, dir: "/work/Team/penny", sessionId: "ses_penny_badge", ready: true };
    badgeH.sessions.set(pennyMember.sessionId, { id: pennyMember.sessionId, agent: badgeH.team.agentId(pennyMember), location: { directory: pennyMember.dir }, status: "waiting-question" });
    badgeH.services.Store.Value("penny-books", { contexts: {} }).Set({ contexts: { [badgeScope]: { active: "biz-1", businesses: [{ id: "biz-1", name: "Acme", folder: "/work/receipts" }] } } });
    badgeH.services.Store.Value("penny-checks", { businesses: {}, prompted: {} }).Set({
        businesses: {
            [JSON.stringify([badgeScope, "penny", "biz-1"])]: {
                items: { "issue-1": { key: "issue-1", cleared: false } },
            },
        },
        prompted: {},
    });
    badgeH.roster.save({ stage: "done", rosterScope: badgeScope, members: [...badgeH.roster.team().members, pennyMember] });
    badgeH.camp.teammates.syncBuiltins();
    assert.equal(badgeH.camp.teammates.statusFor("penny").badge, 1);

    const leaderGuardH = createHarness();
    const guardScope = leaderGuardH.roster.scope();
    leaderGuardH.sessions.set("ses_camp_leader_main", {
        id: "ses_camp_leader_main",
        agent: "build",
        location: { directory: "/work" },
    });
    leaderGuardH.dialogChoices.push("daily-digest", "d-0800", true);
    assert.equal(await leaderGuardH.commands.get("leader-routines").run(), false);
    leaderGuardH.sessions.set("ses_camp_leader_main", {
        id: "ses_camp_leader_main",
        agent: "camp-leader",
        location: { directory: "/wrong-dir" },
    });
    leaderGuardH.dialogChoices.push("daily-digest", "d-0800", true);
    assert.equal(await leaderGuardH.commands.get("leader-routines").run(), false);
    assert.equal(leaderGuardH.services.Store.Value("camp-rosters", { contexts: {} }).Get().contexts[guardScope]?.leaderJobs, undefined);
});

test("Penny routines isolate businesses across workspaces, leader routines handle empty workspaceDir without orphans, and inactive Composer clears stale syncedRouteKey", async () => {
    const pennyWsH = createHarness();
    const wsOneScope = pennyWsH.roster.scope();
    const pennyMemberOne = {
        ...pennyWsH.team.memberFromPreset(pennyWsH.team.presetById("penny")),
        scope: wsOneScope,
        dir: "/work/Team/penny",
        sessionId: pennyWsH.team.fixedSessionId({ id: "penny", preset: "penny", scope: wsOneScope }),
        ready: true,
    };
    pennyWsH.sessions.set(pennyMemberOne.sessionId, {
        id: pennyMemberOne.sessionId,
        agent: pennyWsH.team.agentId(pennyMemberOne),
        location: { directory: pennyMemberOne.dir },
    });
    pennyWsH.roster.save({
        stage: "done",
        rosterScope: wsOneScope,
        members: [...pennyWsH.roster.team().members, pennyMemberOne],
    });
    await pennyWsH.roster.refresh();
    const pennySources = pennyWsH.load("./penny_sources");
    pennyWsH.load("./penny_setup").install(pennyWsH.camp);
    const pennyBooksStore = pennyWsH.services.Store.Value("penny-books", { contexts: {} });
    pennyBooksStore.Set({
        contexts: {
            [wsOneScope]: {
                active: "biz-ws1",
                businesses: [{ ...pennySources.create("biz-ws1", "Alpha Co"), folder: "/work/alpha-receipts", paused: false }],
            },
        },
    });
    pennyWsH.camp.routines.register({
        id: "penny-books-biz-ws1",
        preset: "penny",
        schedule: "d-1800",
        capabilities: ["local_receipts"],
        capabilitiesMode: "any",
        mode: "deterministic",
        defaultOn: true,
        brief: "Read-only receipt check",
    });
    const wsOneItems = await pennyWsH.camp.routinesCommand.itemsFor("penny");
    assert.equal(wsOneItems.some((i) => i.id === "penny-books-biz-ws1" && i.title === "Books check (Alpha Co)"), true);
    assert.equal(wsOneItems.some((i) => i.id === "penny-books"), false);

    pennyWsH.account.Set({ workspaceId: "ws-two-penny" });
    const wsTwoScope = pennyWsH.roster.scope();
    const wsTwoItemsBefore = await pennyWsH.camp.routinesCommand.itemsFor("penny");
    assert.equal(wsTwoItemsBefore.some((i) => i.id === "penny-books-biz-ws1"), false);
    assert.equal(wsTwoItemsBefore.some((i) => i.id === "penny-books" && i.on === true && i.schedule === "d-1800"), true);

    pennyWsH.dialogChoices.push("penny-books", "fri-0900", true);
    assert.equal(await pennyWsH.commands.get("penny-routines").run(), true);
    pennyWsH.dialogChoices.push("penny-books", "off");
    assert.equal(await pennyWsH.commands.get("penny-routines").run(), true);
    await pennyWsH.roster.refresh();
    await pennyWsH.camp.routines.reconcile();

    pennyBooksStore.Set({
        contexts: {
            ...pennyBooksStore.Get().contexts,
            [wsTwoScope]: {
                active: "biz-ws2",
                businesses: [{ ...pennySources.create("biz-ws2", "Beta Studio"), folder: "/work/beta-receipts", paused: false }],
            },
        },
    });
    pennyWsH.camp.routines.register({
        id: "penny-books-biz-ws2",
        preset: "penny",
        schedule: "d-1800",
        capabilities: ["local_receipts"],
        capabilitiesMode: "any",
        mode: "deterministic",
        defaultOn: true,
        brief: "Read-only receipt check",
    });

    const wsTwoStatus = await pennyWsH.camp.routines.status("penny", "penny-books-biz-ws2");
    assert.equal(wsTwoStatus.desired, false);
    assert.equal(wsTwoStatus.schedule, "fri-0900");
    assert.equal(pennyWsH.camp.pennyBooks.read().businesses.find((b) => b.id === "biz-ws2").paused, true);

    const wsTwoItemsAfter = await pennyWsH.camp.routinesCommand.itemsFor("penny");
    assert.equal(wsTwoItemsAfter.some((i) => i.id === "penny-books-biz-ws1"), false);
    assert.equal(wsTwoItemsAfter.some((i) => i.id === "penny-books"), false);
    const betaItem = wsTwoItemsAfter.find((i) => i.id === "penny-books-biz-ws2");
    assert.ok(betaItem);
    assert.equal(betaItem.title, "Books check (Beta Studio)");
    assert.equal(betaItem.on, false);
    assert.equal(betaItem.schedule, "fri-0900");

    const unfilteredStubH = createHarness();
    unfilteredStubH.camp.pennyBooks = {
        read: () => ({ scope: unfilteredStubH.roster.scope(), businesses: [], active: "", business: null, sources: [] }),
    };
    unfilteredStubH.camp.routines = {
        list: () => [{ id: "penny-books-leaked", preset: "penny", schedule: "d-1800", defaultOn: true, brief: "Leaked" }],
        status: async () => ({ desired: true, schedule: "d-1800" }),
    };
    const stubPennyItems = await unfilteredStubH.camp.routinesCommand.itemsFor("penny");
    assert.equal(stubPennyItems.some((i) => i.id === "penny-books-leaked"), false);
    assert.equal(stubPennyItems.some((i) => i.id === "penny-books"), true);

    const emptyDirH = createHarness({
        onboarding: {
            stage: "done",
            account: "in",
            userId: "user-1",
            workspaceDir: "",
            leaderSessionId: "ses_leader_default_dir",
        },
        account: { workspaceId: "ws-empty-dir-1" },
    }, {
        sessions: [
            ["ses_leader_default_dir", {
                id: "ses_leader_default_dir",
                agent: "camp-leader",
                location: { directory: "/server/default-leader" },
            }],
        ],
    });
    const emptyDirScope = emptyDirH.roster.scope();
    emptyDirH.services.Store.Value("camp-leaders", {}).Set({ [emptyDirScope]: "ses_leader_default_dir" });
    const origRequestAsync = emptyDirH.services.Server.RequestAsync;
    emptyDirH.services.Server.RequestAsync = async (method, rawPath, body, opts = {}) => {
        const clean = String(rawPath).replace(/^local:/, "");
        if (method === "POST" && clean === "/api/experimental/automation") {
            return origRequestAsync(method, rawPath, body, { ...opts, directory: opts.directory || "/server/default-leader" });
        }
        return origRequestAsync(method, rawPath, body, opts);
    };

    emptyDirH.dialogChoices.push("daily-digest", "d-0800", true);
    assert.equal(await emptyDirH.commands.get("leader-routines").run(), true);
    const savedLeaderJob = emptyDirH.services.Store.Value("camp-rosters", { contexts: {} }).Get().contexts[emptyDirScope].leaderJobs[0];
    assert.ok(savedLeaderJob.automationId);
    assert.equal(savedLeaderJob.on, true);
    assert.equal(savedLeaderJob.directory, "/server/default-leader");
    assert.equal(emptyDirH.automations.size, 1);
    assert.equal(emptyDirH.automations.get(savedLeaderJob.automationId).status, "active");

    emptyDirH.account.Set({ workspaceId: "ws-empty-dir-2" });
    for (let i = 0; i < 8; i++) await new Promise(setImmediate);
    assert.equal(emptyDirH.automations.get(savedLeaderJob.automationId).status, "paused");

    emptyDirH.account.Set({ workspaceId: "ws-empty-dir-1" });
    for (let i = 0; i < 8; i++) await new Promise(setImmediate);
    assert.equal(emptyDirH.automations.get(savedLeaderJob.automationId).status, "active");

    emptyDirH.dialogChoices.push("daily-digest", "off");
    assert.equal(await emptyDirH.commands.get("leader-routines").run(), true);
    assert.equal(emptyDirH.automations.get(savedLeaderJob.automationId).status, "paused");

    const serverAssignedDirH = createHarness({
        onboarding: {
            stage: "done",
            account: "in",
            userId: "user-1",
            workspaceDir: "",
            leaderSessionId: "ses_leader_no_loc",
        },
        account: { workspaceId: "ws-assigned-dir" },
    }, {
        sessions: [
            ["ses_leader_no_loc", {
                id: "ses_leader_no_loc",
                agent: "camp-leader",
                location: {},
            }],
        ],
    });
    const assignedScope = serverAssignedDirH.roster.scope();
    serverAssignedDirH.services.Store.Value("camp-leaders", {}).Set({ [assignedScope]: "ses_leader_no_loc" });
    const assignedOrigReq = serverAssignedDirH.services.Server.RequestAsync;
    serverAssignedDirH.services.Server.RequestAsync = async (method, rawPath, body, opts = {}) => {
        const clean = String(rawPath).replace(/^local:/, "");
        if (method === "POST" && clean === "/api/experimental/automation") {
            return assignedOrigReq(method, rawPath, body, { ...opts, directory: opts.directory || "/server/assigned-on-create" });
        }
        return assignedOrigReq(method, rawPath, body, opts);
    };
    serverAssignedDirH.dialogChoices.push("daily-digest", "d-0800", true);
    assert.equal(await serverAssignedDirH.commands.get("leader-routines").run(), true);
    const assignedSavedJob = serverAssignedDirH.services.Store.Value("camp-rosters", { contexts: {} }).Get().contexts[assignedScope].leaderJobs[0];
    assert.ok(assignedSavedJob.automationId);
    assert.equal(assignedSavedJob.directory, "/server/assigned-on-create");
    assert.equal(serverAssignedDirH.automations.size, 1);

    const mismatchServerH = createHarness();
    const mismatchOrigReq = mismatchServerH.services.Server.RequestAsync;
    mismatchServerH.services.Server.RequestAsync = async (method, rawPath, body, opts = {}) => {
        const clean = String(rawPath).replace(/^local:/, "");
        if (method === "POST" && clean === "/api/experimental/automation") {
            return mismatchOrigReq(method, rawPath, body, { ...opts, directory: "/unexpected-server-dir" });
        }
        return mismatchOrigReq(method, rawPath, body, opts);
    };
    mismatchServerH.dialogChoices.push("daily-digest", "d-0800", true);
    assert.equal(await mismatchServerH.commands.get("leader-routines").run(), false);
    assert.equal(mismatchServerH.automations.size, 0);

    const draftH = createHarness();
    const draftScope = draftH.roster.scope();
    const ollieSession = draftH.team.fixedSessionId({ id: "ollie", preset: "ollie", scope: draftScope });
    draftH.setRoute({ kind: "session", sessionId: ollieSession });
    draftH.setComposerText("Saved Ollie draft across inactive transition");
    draftH.setRoute({ kind: "session", sessionId: "ses_camp_leader_main" });
    draftH.setComposerText("Saved Leader draft across inactive transition");

    draftH.setComposerActive(false);
    draftH.setComposerText("", false);
    draftH.setRoute({ kind: "session", sessionId: ollieSession });
    assert.equal(draftH.getComposerText(), "");

    draftH.setComposerActive(true);
    draftH.services.Composer.FocusChanged.Fire(true);
    assert.equal(draftH.getComposerText(), "Saved Ollie draft across inactive transition");

    draftH.setComposerActive(false);
    draftH.setComposerText("", false);
    draftH.setRoute({ kind: "session", sessionId: "ses_camp_leader_main" });
    assert.equal(draftH.getComposerText(), "");

    draftH.setComposerActive(true);
    draftH.services.Sessions.Changed.Fire({ id: "ses_camp_leader_main" });
    assert.equal(draftH.getComposerText(), "Saved Leader draft across inactive transition");
});

test("channel skill healing guards, relay boolean results, pre-relay edits and disconnected sign-out pruning stay safe", async () => {
    const healH = createHarness();
    const olliePreset = healH.team.presetById("ollie");
    const ensured = await healH.camp.teammates.ensure(olliePreset);
    assert.ok(ensured && ensured.ready);
    for (let i = 0; i < 6; i++) await new Promise(setImmediate);

    const skillRuns = [];
    let skillMode = "ok";
    const origRunAsync = healH.services.Process.RunAsync;
    healH.services.Process.RunAsync = async (spec) => {
        if (spec.stdin) {
            const parsed = JSON.parse(spec.stdin);
            if (Array.isArray(parsed.skills)) {
                skillRuns.push(parsed.directory);
                if (skillMode === "fail") return { ok: false, stdout: "" };
                if (skillMode === "skip") {
                    return {
                        ok: true,
                        stdout: JSON.stringify({ ok: true, written: [], unchanged: [], skipped: ["smore-linkedin-leads/SKILL.md"] }),
                    };
                }
                return {
                    ok: true,
                    stdout: JSON.stringify({ ok: true, written: ["smore-linkedin-leads/SKILL.md"], unchanged: [], skipped: [] }),
                };
            }
            if (Array.isArray(parsed.members)) {
                const dirs = Object.fromEntries(parsed.members.map((m) => [m.id, m.dir || `/work/Team/${m.name || m.id}`]));
                return { ok: true, stdout: JSON.stringify({ ok: true, root: "/work/Team", dirs }) };
            }
        }
        return origRunAsync(spec);
    };

    const origReq = healH.services.Server.RequestAsync;
    let failSessionGet = true;
    healH.services.Server.RequestAsync = async (method, rawPath, body, opts) => {
        if (failSessionGet && method === "GET" && String(rawPath) === `local:/api/session/${encodeURIComponent(ensured.sessionId)}`) {
            return { ok: false, status: 500 };
        }
        return origReq(method, rawPath, body, opts);
    };

    healH.services.Server.Connected.Fire(true);
    for (let i = 0; i < 8; i++) await new Promise(setImmediate);
    assert.equal(healH.roster.team().members.find((m) => m.id === "ollie").ready, true);
    assert.deepEqual(skillRuns, []);

    failSessionGet = false;
    healH.setBeforeServerRequest((method, rawPath) => {
        if (method === "GET" && String(rawPath) === `local:/api/session/${encodeURIComponent(ensured.sessionId)}`) {
            healH.account.Set({ workspaceId: "ws-switched-mid-get" });
        }
    });
    const switchedMidGet = await healH.camp.teammates.ensure(olliePreset);
    assert.equal(switchedMidGet, null);
    assert.equal(skillRuns.includes(ensured.dir), false);
    healH.setBeforeServerRequest(null);

    skillMode = "fail";
    healH.account.Set({ workspaceId: "ws-one" });
    for (let i = 0; i < 6; i++) await new Promise(setImmediate);
    assert.equal(skillRuns.filter((d) => d === ensured.dir).length, 1);

    skillMode = "skip";
    await healH.camp.teammates.ensure(olliePreset);
    assert.equal(skillRuns.filter((d) => d === ensured.dir).length, 2);

    skillMode = "ok";
    await healH.camp.teammates.ensure(olliePreset);
    assert.equal(skillRuns.filter((d) => d === ensured.dir).length, 3);

    await healH.camp.teammates.ensure(olliePreset);
    assert.equal(skillRuns.filter((d) => d === ensured.dir).length, 3);

    const relayBoolH = createHarness();
    let relayApplyResult = false;
    const relayBinding = relayBoolH.routinesCommand.bindRelayCommand(relayBoolH.ctx, {
        memberId: "ollie",
        id: "ollie-routines",
        name: "Ollie",
        jobs: relayBoolH.routinesCommand.DEFAULT_CHANNEL_JOBS.ollie,
        run: () => relayBoolH.routinesCommand.runDialog({
            Dialog: relayBoolH.services.Dialog,
            Toast: relayBoolH.services.Toast,
            name: "Ollie",
            items: relayBoolH.routinesCommand.DEFAULT_CHANNEL_JOBS.ollie.map((j) => ({
                ...j,
                on: false,
                schedule: j.choices[0],
            })),
            confirmBody: (_job, schedule) => relayBoolH.routinesCommand.defaultConfirmBody("channel", schedule),
            apply: async () => relayApplyResult,
        }),
    });

    relayBoolH.dialogChoices.push(undefined);
    assert.equal(await relayBoolH.camp.routinesCommand.openFor("ollie"), false);

    relayBoolH.dialogChoices.push("signal-hunt", "hourly", false);
    assert.equal(await relayBoolH.camp.routinesCommand.openActive("ollie"), false);

    relayBoolH.dialogChoices.push("signal-hunt", "hourly", true);
    assert.equal(await relayBoolH.commands.get("ollie-routines").run(), false);

    relayApplyResult = true;
    relayBoolH.dialogChoices.push("signal-hunt", "hourly", true);
    assert.equal(await relayBoolH.camp.routinesCommand.openFor("ollie"), true);

    const ollieRoutedId = relayBoolH.team.fixedSessionId({ id: "ollie", preset: "ollie", scope: relayBoolH.roster.scope() });
    relayBoolH.setRoute({ kind: "session", sessionId: ollieRoutedId });
    relayBoolH.dialogChoices.push("signal-hunt", "hourly", true);
    assert.equal(await relayBoolH.camp.routinesCommand.openActive(), true);
    relayBinding.Withdraw();

    const preRelayH = createHarness();
    const preScope = preRelayH.roster.scope();
    preRelayH.dialogChoices.push("signal-hunt", "wd-0900", true);
    assert.equal(await preRelayH.commands.get("ollie-routines").run(), true);
    preRelayH.dialogChoices.push("trend-scan", "wd-0900", true);
    assert.equal(await preRelayH.commands.get("rufus-routines").run(), true);
    preRelayH.dialogChoices.push("comment-check", "twice", true);
    assert.equal(await preRelayH.commands.get("rufus-routines").run(), true);

    const teamSnapshot = clone(preRelayH.roster.team());
    const ollieSaved = teamSnapshot.members.find((m) => m.id === "ollie");
    const rufusSaved = teamSnapshot.members.find((m) => m.id === "rufus");
    const ollieHunt = ollieSaved.jobs.find((j) => j.id === "signal-hunt");
    const rufusTrend = rufusSaved.jobs.find((j) => j.id === "trend-scan");
    const rufusComment = rufusSaved.jobs.find((j) => j.id === "comment-check");

    preRelayH.automations.get(ollieHunt.automationId).status = "paused";
    preRelayH.automations.get(rufusTrend.automationId).status = "paused";
    preRelayH.automations.get(rufusComment.automationId).status = "paused";
    ollieHunt.on = false;
    rufusTrend.on = false;
    rufusComment.on = false;
    assert.equal(preRelayH.roster.save(teamSnapshot), true);

    const pausedStore = preRelayH.services.Store.Value("camp-channel-routines", { entries: {} });
    const ollieRelayKey = JSON.stringify(["ollie", "ws-one", "prof-1", preScope, ollieSaved.sessionId]);
    const rufusRelayKey = JSON.stringify(["rufus", "ws-one", "prof-1", preScope, rufusSaved.sessionId]);
    pausedStore.Set({
        entries: {
            [ollieRelayKey]: [{
                id: "signal-hunt",
                automationId: ollieHunt.automationId,
                schedule: "wd-0900",
                prompt: ollieHunt.prompt,
            }],
            [rufusRelayKey]: [
                {
                    id: "trend-scan",
                    automationId: rufusTrend.automationId,
                    schedule: "wd-0900",
                    prompt: rufusTrend.prompt,
                },
                {
                    id: "comment-check",
                    automationId: rufusComment.automationId,
                    schedule: "twice",
                    prompt: rufusComment.prompt,
                },
            ],
        },
    });

    preRelayH.dialogChoices.push("signal-hunt", "hourly", true);
    assert.equal(await preRelayH.commands.get("ollie-routines").run(), true);
    assert.equal(pausedStore.Get().entries[ollieRelayKey], undefined);
    assert.equal(preRelayH.roster.team().members.find((m) => m.id === "ollie").jobs[0].schedule, "hourly");
    assert.equal(preRelayH.roster.team().members.find((m) => m.id === "ollie").jobs[0].on, true);
    assert.equal(preRelayH.automations.get(ollieHunt.automationId).status, "active");

    preRelayH.dialogChoices.push("trend-scan", "off");
    assert.equal(await preRelayH.commands.get("rufus-routines").run(), true);
    assert.deepEqual(
        pausedStore.Get().entries[rufusRelayKey].map((r) => r.id),
        ["comment-check"],
    );
    assert.equal(preRelayH.roster.team().members.find((m) => m.id === "rufus").jobs.find((j) => j.id === "trend-scan").on, false);
    assert.equal(preRelayH.automations.get(rufusTrend.automationId).status, "paused");

    preRelayH.services.Process.Spawn = () => ({
        Running: () => false,
        Kill() {},
        Write: () => false,
        Exited: createSignal(),
        Output: createSignal(),
    });
    preRelayH.camp.ollieUser = "user-1";
    preRelayH.services.Store.Value("ollie-account", {}).Set({ userId: "user-1", profile: "prof-1" });
    preRelayH.services.Contracts.Provide("smore-linkedin.ollie", {
        workspaceId: "ws-one",
        profile: "prof-1",
        request: () => false,
        take: () => null,
    });
    preRelayH.services.Contracts.Provide("smore-reddit.rufus", {
        workspaceId: "ws-one",
        profile: "prof-1",
        request: () => false,
        take: () => null,
    });
    preRelayH.load("./camp_ollie_mcp").install(preRelayH.camp);
    preRelayH.load("./camp_channel_relay").install(preRelayH.camp);
    for (let i = 0; i < 12; i++) await new Promise(setImmediate);

    const ollieAfterReconnect = preRelayH.roster.team().members.find((m) => m.id === "ollie");
    assert.equal(ollieAfterReconnect.jobs.find((j) => j.id === "signal-hunt").on, true);
    assert.equal(ollieAfterReconnect.jobs.find((j) => j.id === "signal-hunt").schedule, "hourly");
    assert.equal(preRelayH.automations.get(ollieHunt.automationId).status, "active");

    const rufusAfterReconnect = preRelayH.roster.team().members.find((m) => m.id === "rufus");
    assert.equal(rufusAfterReconnect.jobs.find((j) => j.id === "trend-scan").on, false);
    assert.equal(preRelayH.automations.get(rufusTrend.automationId).status, "paused");
    assert.equal(rufusAfterReconnect.jobs.find((j) => j.id === "comment-check").on, true);
    assert.equal(preRelayH.automations.get(rufusComment.automationId).status, "active");

    const signOutRelayH = createHarness();
    const sScopeOne = signOutRelayH.roster.scope();
    const sOllieId = signOutRelayH.team.fixedSessionId({ id: "ollie", preset: "ollie", scope: sScopeOne });
    const sRufusId = signOutRelayH.team.fixedSessionId({ id: "rufus", preset: "rufus", scope: sScopeOne });
    const sPausedStore = signOutRelayH.services.Store.Value("camp-channel-routines", { entries: {} });
    const sOllieKey = JSON.stringify(["ollie", "ws-one", "prof-1", sScopeOne, sOllieId]);
    const sRufusKey = JSON.stringify(["rufus", "ws-one", "prof-1", sScopeOne, sRufusId]);
    const sBuiltinKey = JSON.stringify(["builtin", sScopeOne]);
    const sPendingKey = JSON.stringify(["pending-pause", sScopeOne]);

    signOutRelayH.account.Set({ workspaceId: "ws-two" });
    for (let i = 0; i < 6; i++) await new Promise(setImmediate);
    sPausedStore.Set({
        entries: {
            [sOllieKey]: [{ id: "signal-hunt", automationId: "auto_o1", schedule: "wd-0900", prompt: "p1" }],
            [sRufusKey]: [{ id: "trend-scan", automationId: "auto_r1", schedule: "wd-0900", prompt: "p2" }],
            [sBuiltinKey]: [{ memberId: "hoot", id: "trip", automationId: "auto_h1", schedule: "mon-0800", prompt: "p3" }],
            [sPendingKey]: { remember: true },
        },
    });

    signOutRelayH.account.Set({ workspaceId: "ws-three" });
    for (let i = 0; i < 6; i++) await new Promise(setImmediate);
    assert.equal(Array.isArray(sPausedStore.Get().entries[sOllieKey]), true);
    assert.equal(Array.isArray(sPausedStore.Get().entries[sRufusKey]), true);

    signOutRelayH.setServerLive(false);
    sPausedStore.Set({
        entries: {
            ...sPausedStore.Get().entries,
            [sPendingKey]: { remember: true },
        },
    });
    signOutRelayH.onboarding.Set({ ...signOutRelayH.onboarding.Get(), account: "out", userId: "" });
    signOutRelayH.account.Set({});
    for (let i = 0; i < 6; i++) await new Promise(setImmediate);

    assert.equal(sPausedStore.Get().entries[sOllieKey], undefined);
    assert.equal(sPausedStore.Get().entries[sRufusKey], undefined);
    assert.equal(sPausedStore.Get().entries[sBuiltinKey], undefined);
    assert.deepEqual(sPausedStore.Get().entries[sPendingKey], { remember: false });

    signOutRelayH.setServerLive(true);
    signOutRelayH.onboarding.Set({ ...signOutRelayH.onboarding.Get(), account: "in", userId: "user-1" });
    signOutRelayH.account.Set({ workspaceId: "ws-one" });
    for (let i = 0; i < 6; i++) await new Promise(setImmediate);
    assert.equal(sPausedStore.Get().entries[sOllieKey], undefined);
    assert.equal(sPausedStore.Get().entries[sRufusKey], undefined);

    sPausedStore.Set({
        entries: {
            [sOllieKey]: [{ id: "signal-hunt", automationId: "auto_o1", schedule: "wd-0900", prompt: "p1" }],
            [sRufusKey]: [{ id: "trend-scan", automationId: "auto_r1", schedule: "wd-0900", prompt: "p2" }],
        },
    });
    signOutRelayH.onboarding.Set({ ...signOutRelayH.onboarding.Get(), account: "in", userId: "user-2" });
    signOutRelayH.account.Set({ workspaceId: "ws-user2" });
    for (let i = 0; i < 6; i++) await new Promise(setImmediate);
    assert.equal(sPausedStore.Get().entries[sOllieKey], undefined);
    assert.equal(sPausedStore.Get().entries[sRufusKey], undefined);
});

test("routines route guards, profile-scoped relay lookup, transient pause failure retries and in-flight sign-out pause races stay safe", async () => {
    const routeH = createHarness();
    const hootSessionId = routeH.roster.team().members.find((m) => m.id === "hoot").sessionId;

    routeH.services.Sessions.Routed = () => ({ id: hootSessionId, serverId: "local" });
    routeH.setRoute({ kind: "settings", settingsPage: "account" });
    routeH.dialogPrompts.length = 0;
    routeH.dialogChoices.push(undefined);
    assert.equal(await routeH.commands.get("routines").run(), false);
    assert.equal(routeH.dialogPrompts[0]?.title, "Choose a teammate");

    routeH.camp.pages.currentPage = () => "leader";
    routeH.setRoute({ kind: "settings", settingsPage: "models" });
    routeH.dialogPrompts.length = 0;
    routeH.dialogChoices.push(undefined);
    assert.equal(await routeH.commands.get("routines").run(), false);
    assert.equal(routeH.dialogPrompts[0]?.title, "Choose a teammate");
    routeH.camp.pages.currentPage = () => "";

    routeH.setRoute({ kind: "session", sessionId: hootSessionId, server: "remote" });
    routeH.dialogPrompts.length = 0;
    routeH.dialogChoices.push(undefined);
    assert.equal(await routeH.commands.get("routines").run(), false);
    assert.equal(routeH.dialogPrompts[0]?.title, "Choose a teammate");

    let currentSrv = "remote";
    routeH.services.Servers.Current = () => currentSrv;
    routeH.setRoute({ kind: "session", sessionId: hootSessionId, server: "local" });
    routeH.dialogPrompts.length = 0;
    routeH.dialogChoices.push(undefined);
    assert.equal(await routeH.commands.get("routines").run(), false);
    assert.equal(routeH.dialogPrompts[0]?.title, "Choose a teammate");
    currentSrv = "local";

    routeH.services.Sessions.Routed = () => ({ id: hootSessionId, serverId: "remote" });
    routeH.setRoute({});
    routeH.dialogPrompts.length = 0;
    routeH.dialogChoices.push(undefined);
    assert.equal(await routeH.commands.get("routines").run(), false);
    assert.equal(routeH.dialogPrompts[0]?.title, "Choose a teammate");

    const profileH = createHarness();
    const profScope = profileH.roster.scope();
    profileH.dialogChoices.push("trend-scan", "wd-0900", true);
    assert.equal(await profileH.commands.get("rufus-routines").run(), true);
    const rufusSaved = clone(profileH.roster.team());
    const rufusMember = rufusSaved.members.find((m) => m.id === "rufus");
    const rufusOrigAutoId = rufusMember.jobs[0].automationId;
    const rufusPrompt = rufusMember.jobs[0].prompt;
    rufusMember.jobs[0].on = false;
    rufusMember.jobs[0].automationId = "";
    assert.equal(profileH.roster.save(rufusSaved), true);

    const staleAutoId = "auto_stale_profile";
    profileH.automations.set(staleAutoId, {
        id: staleAutoId,
        sessionID: rufusMember.sessionId,
        directory: rufusMember.dir,
        status: "paused",
        action: { type: "prompt", prompt: rufusPrompt, to: { session: rufusMember.sessionId } },
    });
    profileH.services.Store.Value("ollie-account", {}).Set({ userId: "user-1", profile: "fresh-prof" });
    const staleRelayKey = JSON.stringify(["rufus", "ws-one", "stale-prof", profScope, rufusMember.sessionId]);
    profileH.services.Store.Value("camp-channel-routines", { entries: {} }).Set({
        entries: {
            [staleRelayKey]: [{
                id: "trend-scan",
                automationId: staleAutoId,
                schedule: "wd-0900",
                prompt: rufusPrompt,
            }],
        },
    });

    profileH.dialogChoices.push("trend-scan", "off");
    assert.equal(await profileH.commands.get("rufus-routines").run(), false);

    profileH.dialogChoices.push("trend-scan", "hourly", true);
    assert.equal(await profileH.commands.get("rufus-routines").run(), true);
    const updatedRufus = profileH.roster.team().members.find((m) => m.id === "rufus");
    assert.notEqual(updatedRufus.jobs[0].automationId, staleAutoId);
    assert.notEqual(updatedRufus.jobs[0].automationId, rufusOrigAutoId);
    assert.equal(profileH.automations.get(staleAutoId).status, "paused");

    const transientH = createHarness();
    const tScopeOne = transientH.roster.scope();
    transientH.dialogChoices.push("trip", "mon-0800", true);
    assert.equal(await transientH.commands.get("hoot-routines").run(), true);
    transientH.dialogChoices.push("daily-digest", "d-0800", true);
    assert.equal(await transientH.commands.get("leader-routines").run(), true);

    const tHootAutoId = transientH.roster.team().members.find((m) => m.id === "hoot").jobs[0].automationId;
    const tLeaderAutoId = transientH.services.Store.Value("camp-rosters", { contexts: {} }).Get().contexts[tScopeOne].leaderJobs[0].automationId;
    const tPausedStore = transientH.services.Store.Value("camp-channel-routines", { entries: {} });
    const tPendingKey = JSON.stringify(["pending-pause", tScopeOne]);

    let failMode = "get-member-post-leader";
    const tOrigReq = transientH.services.Server.RequestAsync;
    transientH.services.Server.RequestAsync = async (method, rawPath, body, opts) => {
        const clean = String(rawPath).replace(/^local:/, "");
        if (failMode === "get-member-post-leader") {
            if (method === "GET" && clean === `/api/experimental/automation/${encodeURIComponent(tHootAutoId)}`) {
                return { ok: false, status: 500 };
            }
            if (method === "POST" && clean === `/api/experimental/automation/${encodeURIComponent(tLeaderAutoId)}/pause`) {
                return { ok: false, status: 503 };
            }
        } else if (failMode === "post-member-get-leader") {
            if (method === "POST" && clean === `/api/experimental/automation/${encodeURIComponent(tHootAutoId)}/pause`) {
                return { ok: false, status: 502 };
            }
            if (method === "GET" && clean === `/api/experimental/automation/${encodeURIComponent(tLeaderAutoId)}`) {
                return { ok: false, status: 504 };
            }
        }
        return tOrigReq(method, rawPath, body, opts);
    };

    transientH.account.Set({ workspaceId: "ws-transient-two" });
    for (let i = 0; i < 8; i++) await new Promise(setImmediate);

    assert.equal(transientH.automations.get(tHootAutoId).status, "active");
    assert.equal(transientH.automations.get(tLeaderAutoId).status, "active");
    assert.deepEqual(tPausedStore.Get().entries[tPendingKey], { remember: true });

    failMode = "post-member-get-leader";
    transientH.services.Server.Connected.Fire(true);
    for (let i = 0; i < 8; i++) await new Promise(setImmediate);

    assert.equal(transientH.automations.get(tHootAutoId).status, "active");
    assert.equal(transientH.automations.get(tLeaderAutoId).status, "active");
    assert.deepEqual(tPausedStore.Get().entries[tPendingKey], { remember: true });

    failMode = "none";
    transientH.services.Server.Connected.Fire(true);
    for (let i = 0; i < 10; i++) await new Promise(setImmediate);

    assert.equal(transientH.automations.get(tHootAutoId).status, "paused");
    assert.equal(transientH.automations.get(tLeaderAutoId).status, "paused");
    assert.equal(tPausedStore.Get().entries[tPendingKey], undefined);

    transientH.account.Set({ workspaceId: "ws-one" });
    for (let i = 0; i < 10; i++) await new Promise(setImmediate);

    assert.equal(transientH.automations.get(tHootAutoId).status, "active");
    assert.equal(transientH.automations.get(tLeaderAutoId).status, "active");

    const raceH = createHarness();
    const rScopeOne = raceH.roster.scope();
    raceH.dialogChoices.push("trip", "mon-0800", true);
    assert.equal(await raceH.commands.get("hoot-routines").run(), true);
    raceH.dialogChoices.push("daily-digest", "d-0800", true);
    assert.equal(await raceH.commands.get("leader-routines").run(), true);

    const rHootAutoId = raceH.roster.team().members.find((m) => m.id === "hoot").jobs[0].automationId;
    const rLeaderAutoId = raceH.services.Store.Value("camp-rosters", { contexts: {} }).Get().contexts[rScopeOne].leaderJobs[0].automationId;
    const rPausedStore = raceH.services.Store.Value("camp-channel-routines", { entries: {} });
    const rBuiltinKey = JSON.stringify(["builtin", rScopeOne]);
    const rPendingKey = JSON.stringify(["pending-pause", rScopeOne]);

    let releaseHootPause = null;
    let failLeaderPause = true;
    const rOrigReq = raceH.services.Server.RequestAsync;
    raceH.services.Server.RequestAsync = async (method, rawPath, body, opts) => {
        const clean = String(rawPath).replace(/^local:/, "");
        if (method === "POST" && clean === `/api/experimental/automation/${encodeURIComponent(rHootAutoId)}/pause` && !releaseHootPause) {
            await new Promise((resolve) => { releaseHootPause = resolve; });
        }
        if (failLeaderPause && method === "POST" && clean === `/api/experimental/automation/${encodeURIComponent(rLeaderAutoId)}/pause`) {
            return { ok: false, status: 500 };
        }
        return rOrigReq(method, rawPath, body, opts);
    };

    raceH.account.Set({ workspaceId: "ws-race-two" });
    for (let i = 0; i < 6; i++) await new Promise(setImmediate);
    assert.equal(typeof releaseHootPause, "function");

    raceH.onboarding.Set({ ...raceH.onboarding.Get(), account: "out", userId: "" });
    raceH.account.Set({});
    for (let i = 0; i < 4; i++) await new Promise(setImmediate);

    releaseHootPause();
    for (let i = 0; i < 10; i++) await new Promise(setImmediate);

    assert.equal(raceH.automations.get(rHootAutoId).status, "paused");
    assert.equal(rPausedStore.Get().entries[rBuiltinKey], undefined);
    assert.deepEqual(rPausedStore.Get().entries[rPendingKey], { remember: false });

    failLeaderPause = false;
    raceH.onboarding.Set({ ...raceH.onboarding.Get(), account: "in", userId: "user-1" });
    raceH.account.Set({ workspaceId: "ws-one" });
    for (let i = 0; i < 12; i++) await new Promise(setImmediate);

    assert.equal(raceH.automations.get(rHootAutoId).status, "paused");
    assert.equal(raceH.automations.get(rLeaderAutoId).status, "paused");
    assert.equal(rPausedStore.Get().entries[rBuiltinKey], undefined);
    assert.equal(rPausedStore.Get().entries[rPendingKey], undefined);
    assert.equal(raceH.roster.team().members.find((m) => m.id === "hoot").jobs[0].on, false);
    assert.equal(raceH.services.Store.Value("camp-rosters", { contexts: {} }).Get().contexts[rScopeOne].leaderJobs[0].on, false);
});

test("modified teammate parity modules contain zero code comments", () => {
    const files = [
        "auth.js",
        "init.js",
        "camp_owners.js",
        "camp_routines.js",
        "camp_roster.js",
        "camp_team.js",
        "camp_rivet.js",
        "camp_member_access.js",
        "camp_member_catalog.js",
        "camp_ollie_mcp.js",
        "camp_channel_relay.js",
        "camp_plugin_teammates.js",
        "camp_sidebar.js",
        "camp_routines_command.js",
        "camp_routines_command.test.cjs",
        "camp_ollie_mcp.test.cjs",
        "camp_channel_relay.test.cjs",
        "camp_plugin_teammates.test.cjs",
        "camp_smore_mcp.test.cjs",
        "camp_roster.test.cjs",
    ];
    const lineSlash = "/" + "/";
    const blockStart = "/" + "*";
    function hasJsComment(src) {
        let i = 0;
        let canRegex = true;
        while (i < src.length) {
            const ch = src[i];
            if (ch === "'" || ch === "\"" || ch === "`") {
                const quote = ch;
                i += 1;
                while (i < src.length) {
                    if (src[i] === "\\") { i += 2; continue; }
                    if (src[i] === quote) { i += 1; break; }
                    i += 1;
                }
                canRegex = false;
                continue;
            }
            if (src.startsWith(lineSlash, i) || src.startsWith(blockStart, i)) return true;
            if (ch === "/" && canRegex) {
                i += 1;
                let inClass = false;
                while (i < src.length) {
                    if (src[i] === "\\") { i += 2; continue; }
                    if (src[i] === "[") inClass = true;
                    else if (src[i] === "]") inClass = false;
                    else if (src[i] === "/" && !inClass) { i += 1; break; }
                    i += 1;
                }
                canRegex = false;
                continue;
            }
            if (!/\s/.test(ch)) {
                canRegex = "=(,[!:?&|;{}+-*~^%<>".includes(ch);
            }
            i += 1;
        }
        return false;
    }
    for (const file of files) {
        const src = readFileSync(join(__dirname, file), "utf8");
        assert.equal(hasJsComment(src), false, `Unexpected code comment in ${file}`);
    }
});

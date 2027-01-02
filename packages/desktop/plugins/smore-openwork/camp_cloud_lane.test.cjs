const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const origin = "https://app.makesmores.com";
const root = "/api/camp/";
const ws = "01234567-89ab-cdef-0123-456789abcdef";
const other = "12345678-9abc-4def-9012-3456789abcde";
const user = "engineer";
const token = "smd_synthetic_device_not_real";
const repo = { workspace_id: ws, repo_id: "17", installation_id: 41, full_name: "owner/name", default_branch: "main" };
const harness = { name: "kit-27", version: "3.2.1", models: ["org/model-x", "org/model-y"] };
const baseSpec = { repo_id: "17", prompt: "Fix urgent regression", harness: "kit-27", model: "org/model-y" };
const baseTask = {
    ...baseSpec,
    workspace_id: ws,
    user_id: user,
    task_id: "job.p-1",
    state: "queued",
    created_at: "2027-01-01T10:00:00Z",
};
const laneSnapshot = {
    workspace_id: ws,
    active_priority: 1,
    priority_limit: 4,
    workspace_remaining: 3,
    personal_active: 1,
    personal_limit: 2,
    personal_remaining: 1,
    reserved_normal_floor: 2,
    active_tasks: [
        {
            task_id: "job.p-0",
            state: "running",
            user_id: user,
            priority_reason: "Checkout outage",
            path_conflicts: [{ task_id: "job.n-2", paths: ["src/cart.go"] }],
        },
    ],
};
const events = [
    {
        event_id: "evt.1",
        workspace_id: ws,
        task_id: "job.p-1",
        to_lane: "normal",
        action: "created",
        actor: user,
        created_at: "2027-01-01T10:00:00Z",
    },
    {
        event_id: "evt.2",
        workspace_id: ws,
        task_id: "job.p-1",
        from_lane: "normal",
        to_lane: "priority",
        action: "promoted",
        actor: user,
        reason: "Customer blocked on login",
        created_at: "2027-01-01T10:05:00Z",
    },
];

const plain = value => JSON.parse(JSON.stringify(value));
const ok = (json, status = 200) => ({ status, json });

function signal() {
    const listeners = [];
    return {
        Connect(fn) { listeners.push(fn); },
        Fire(...args) { for (const fn of listeners) fn(...args); },
        Version() { return 1; },
    };
}

function loadLocal(entry, overrides = {}, globals = {}) {
    const cache = new Map(Object.entries(overrides));
    const context = vm.createContext({
        console,
        Date,
        Math,
        JSON,
        Promise,
        Map,
        Set,
        RegExp,
        Error,
        Array,
        Object,
        Number,
        String,
        Boolean,
        setImmediate,
        ...globals,
    });
    function load(id) {
        if (cache.has(id)) return cache.get(id);
        const file = path.join(__dirname, id.endsWith(".js") ? id : `${id}.js`);
        const mod = { exports: {} };
        cache.set(id, mod.exports);
        const src = fs.readFileSync(file, "utf8");
        vm.runInContext(`(function(module, exports, require) {${src}\n})`, context, { filename: file })(mod, mod.exports, load);
        cache.set(id, mod.exports);
        return mod.exports;
    }
    return load(entry);
}

function apiClient() {
    const calls = [];
    const state = { next: ok({}) };
    const session = {
        origin,
        async request(method, url, body, workspaceId) {
            calls.push({ method, url, body: plain(body), workspaceId });
            return typeof state.next === "function" ? state.next(method, url, body, workspaceId) : state.next;
        },
        async account() {
            return { ok: true, id: user };
        },
    };
    const campCloud = loadLocal("./camp_cloud");
    const lane = loadLocal("./camp_cloud_lane");
    return { calls, state, campCloud, lane, api: campCloud.create(session, user) };
}

test("validSpec and validTask accept Priority Lane fields and waiting_for_machine state", () => {
    const { campCloud } = apiClient();
    assert.equal(campCloud.validSpec({ ...baseSpec, lane: "normal" }), true);
    assert.equal(campCloud.validSpec({ ...baseSpec, lane: "priority", priority_reason: "Prod outage", task_kind: "hotfix" }), true);
    assert.equal(campCloud.validSpec({ ...baseSpec, lane: "urgent" }), false);
    assert.equal(campCloud.validSpec({ ...baseSpec, lane: "priority", priority_reason: "   " }), false);
    assert.equal(campCloud.validSpec({ ...baseSpec, lane: "priority", priority_reason: "bad\0reason" }), false);
    assert.equal(campCloud.validSpec({ ...baseSpec, task_kind: "bad/kind" }), false);
    assert.equal(campCloud.validSpec({ ...baseSpec, lane_updated_at: "2027-01-01T10:00:00Z" }), false);

    assert.equal(campCloud.validTask({
        ...baseTask,
        state: "waiting_for_machine",
        lane: "priority",
        priority_reason: "Prod outage",
        task_kind: "bugfix",
        lane_updated_at: "2027-01-01T10:05:00Z",
        lane_updated_by: user,
        wait_reason: "Waiting for linux-arm64 runner",
        path_conflicts: [{ task_id: "job.n-1", paths: ["src/auth.go"] }],
        waiting_dependencies: [{ task_id: "job.dep-1", state: "queued", lane: "normal" }],
    }, ws, user), true);

    assert.equal(campCloud.validTask({ ...baseTask, lane: "normal", priority_reason: "", task_kind: null, lane_updated_at: null, lane_updated_by: null }, ws, user), true);
    assert.equal(campCloud.validTask({ ...baseTask, lane: "express" }, ws, user), false);
    assert.equal(campCloud.validTask({ ...baseTask, priority_reason: 42 }, ws, user), false);
    assert.equal(campCloud.validTask({ ...baseTask, lane_updated_at: "not-a-date" }, ws, user), false);
    assert.equal(campCloud.validTask({ ...baseTask, lane_updated_by: "bad user" }, ws, user), false);
    assert.equal(campCloud.validTask({ ...baseTask, task_kind: "a/b" }, ws, user), false);
    assert.equal(campCloud.validTask({ ...baseTask, path_conflicts: [{ task_id: "job.x", paths: ["../escape"] }] }, ws, user), false);
    assert.equal(campCloud.validTask({ ...baseTask, waiting_dependencies: ["bad/id"] }, ws, user), false);
});

test("laneStatus, taskLane and setTaskLane validate routes, payloads and cross-tenant guards", async () => {
    const f = apiClient();
    f.state.next = ok(laneSnapshot);
    const statusRes = await f.api.laneStatus(ws);
    assert.equal(statusRes.ok, true);
    assert.deepEqual(plain(statusRes.lane), laneSnapshot);
    assert.deepEqual(f.calls.at(-1), { method: "GET", url: root + "lane", body: null, workspaceId: ws });

    f.state.next = ok({ ...laneSnapshot, workspace_id: other });
    assert.equal((await f.api.laneStatus(ws)).reason, "invalid_response");
    f.state.next = ok({ ...laneSnapshot, active_tasks: [{ ...laneSnapshot.active_tasks[0], workspace_id: other }] });
    assert.equal((await f.api.laneStatus(ws)).reason, "invalid_response");
    f.state.next = ok({ ...laneSnapshot, active_tasks: [{ ...laneSnapshot.active_tasks[0], workspace_id: ws }] });
    assert.equal((await f.api.laneStatus(ws)).ok, true);

    const staleRow = { ...baseTask, lane: "priority", priority_reason: "Old outage", state: "waiting_for_machine", wait_reason: "Old wait", path_conflicts: [{ task_id: "job.old", paths: ["a.go"] }], waiting_dependencies: ["job.dep-old"] };
    assert.equal(f.lane.formatTaskLaneSummary({ lane: "normal", priority_reason: "", wait_reason: "", path_conflicts: [], waiting_dependencies: [] }, staleRow), "Lane: Normal queue · Waiting for machine");
    assert.equal(f.lane.formatTaskLaneSummary({ lane: "normal", priority_reason: null, wait_reason: null, path_conflicts: null, waiting_dependencies: null }, staleRow), "Lane: Normal queue · Waiting for machine");
    assert.equal(f.lane.formatTaskLaneSummary({ lane: "normal", wait_reason: "", path_conflicts: [], waiting_dependencies: [] }, staleRow), "Lane: Normal queue · Waiting for machine");
    assert.equal(f.lane.formatTaskLaneSummary(null, { ...staleRow, lane: "normal" }), "Lane: Normal queue · Old wait · Path conflict with job.old (a.go) · Waiting on dependencies: job.dep-old");
    assert.equal(f.lane.formatTaskLaneSummary({ lane: "priority" }, { ...staleRow, lane: "normal" }), "Lane: Priority Lane · Old wait · Path conflict with job.old (a.go) · Waiting on dependencies: job.dep-old");
    assert.equal(f.lane.formatTaskLaneSummary({ lane: "priority" }, staleRow), "Lane: Priority Lane · Reason: Old outage · Old wait · Path conflict with job.old (a.go) · Waiting on dependencies: job.dep-old");

    const laneDetail = {
        workspace_id: ws,
        task_id: baseTask.task_id,
        lane: "normal",
        state: "queued",
        waiting_dependencies: ["job.dep-1"],
        events,
    };
    f.state.next = ok(laneDetail);
    const detailRes = await f.api.taskLane(ws, baseTask.task_id);
    assert.equal(detailRes.ok, true);
    assert.deepEqual(plain(detailRes.lane), laneDetail);
    assert.equal(f.calls.at(-1).url, root + "tasks/job.p-1/lane");

    const beforeInvalid = f.calls.length;
    assert.equal((await f.api.setTaskLane(ws, baseTask.task_id, { lane: "priority" })).reason, "invalid_request");
    assert.equal((await f.api.setTaskLane(ws, baseTask.task_id, { lane: "priority", priority_reason: "  " })).reason, "invalid_request");
    assert.equal((await f.api.setTaskLane(ws, "bad/id", { lane: "normal" })).reason, "invalid_request");
    assert.equal(f.calls.length, beforeInvalid);

    f.state.next = ok({ ...laneDetail, lane: "priority", priority_reason: "Outage" });
    const promoteRes = await f.api.setTaskLane(ws, baseTask.task_id, {
        lane: "priority",
        priority_reason: "Outage",
        promote_dependencies: true,
    });
    assert.equal(promoteRes.ok, true);
    assert.equal(f.calls.at(-1).method, "POST");
    assert.equal(f.calls.at(-1).url, root + "tasks/job.p-1/lane");
    assert.deepEqual(f.calls.at(-1).body, { lane: "priority", priority_reason: "Outage", promote_dependencies: true });

    f.state.next = ok({ ...laneDetail, lane: "normal" });
    assert.equal((await f.api.setTaskLane(ws, baseTask.task_id, { lane: "priority", priority_reason: "Outage" })).reason, "invalid_response");

    f.state.next = ok({ ...baseTask }, 201);
    assert.equal((await f.api.createTask(ws, { ...baseSpec, lane: "priority", priority_reason: "Outage" })).reason, "invalid_response");
    f.state.next = ok({ ...baseTask, lane: "normal" }, 201);
    assert.equal((await f.api.createTask(ws, { ...baseSpec, lane: "priority", priority_reason: "Outage" })).reason, "invalid_response");
    f.state.next = ok({ ...baseTask, lane: "priority" }, 201);
    assert.equal((await f.api.createTask(ws, { ...baseSpec, lane: "priority", priority_reason: "Outage" })).ok, true);
    assert.equal((await f.api.createTask(ws, { ...baseSpec, lane: "normal" })).reason, "invalid_response");
    f.state.next = ok({ ...baseTask }, 201);
    assert.equal((await f.api.createTask(ws, { ...baseSpec, lane: "normal" })).ok, true);

    const formatted = f.lane.formatLaneStatus(laneSnapshot);
    assert.match(formatted, /Personal slots: 1\/2 active \(1 remaining\)/);
    assert.match(formatted, /Workspace slots: 1\/4 active \(3 remaining\)/);
    assert.match(formatted, /Reserved normal worker floor: 2/);
    assert.match(formatted, /job\.p-0 · running · engineer · Checkout outage · Path conflict with job\.n-2 \(src\/cart\.go\)/);
});

test("429 cap-reached, 409 waiting_for_machine and 403 lane error messaging stay user-facing and safe", async () => {
    const f = apiClient();
    const cases = [
        [429, "priority_user_cap_reached", "setTaskLane", /personal Priority Lane limit/i],
        [429, "priority_workspace_cap_reached", "setTaskLane", /workspace Priority Lane limit/i],
        [429, "priority_cap_reached", "createTask", /Priority Lane limit/i],
        [429, "priority_floor_reserved", "createTask", /reserved for the normal queue/i],
        [409, "waiting_for_machine", "setTaskLane", /waiting for an available machine/i],
        [409, "path_conflict", "setTaskLane", /path conflict/i],
        [409, "dependency_not_ready", "setTaskLane", /unfinished dependencies/i],
        [409, "task_not_active", "setTaskLane", /Only active tasks/i],
        [403, "priority_lane_forbidden", "setTaskLane", /permission to use the Priority Lane/i],
        [403, "priority_lane_disabled", "laneStatus", /isn’t enabled/i],
    ];
    for (const [status, code, action, pattern] of cases) {
        f.state.next = ok({ code }, status);
        const res = action === "laneStatus"
            ? await f.api.laneStatus(ws)
            : action === "createTask"
                ? await f.api.createTask(ws, { ...baseSpec, lane: "priority", priority_reason: "Urgent" })
                : await f.api.setTaskLane(ws, baseTask.task_id, { lane: "priority", priority_reason: "Urgent" });
        assert.deepEqual(plain(res), { ok: false, reason: code, status });
        assert.match(f.lane.errorMessage(res, action), pattern);
    }

    f.state.next = ok({ error: "secret_backend_detail" }, 429);
    const generic429 = await f.api.setTaskLane(ws, baseTask.task_id, { lane: "priority", priority_reason: "Urgent" });
    assert.deepEqual(plain(generic429), { ok: false, reason: "rate_limited", status: 429 });
    assert.match(f.lane.errorMessage(generic429, "setTaskLane"), /Priority Lane limit/);
    assert.equal(f.lane.errorMessage({ ok: false, reason: "conflict", status: 409 }, "setTaskLane"), "This task’s state or lane changed. Refresh and review it again.");
    assert.equal(f.lane.errorMessage({ ok: false, reason: "forbidden", status: 403 }, "setTaskLane"), "You don’t have permission to change this task’s Priority Lane.");
    assert.equal(f.lane.errorMessage({ ok: false, reason: "forbidden", status: 403 }, "laneStatus"), "You don’t have permission to view the Priority Lane in this workspace.");
    assert.equal(f.lane.errorMessage({ ok: false, reason: "forbidden", status: 403 }, "taskLane"), "You don’t have permission to view the Priority Lane in this workspace.");
    assert.equal(f.lane.errorMessage({ ok: false, reason: "identity_changed", status: 403 }, "laneStatus"), "");
});

test("dependency promotion prompts handle yes, no, fallbacks, dismissals and demotion", async () => {
    const lane = loadLocal("./camp_cloud_lane");
    async function runPrompt(laneInfo, choice, answers, taskRow = baseTask) {
        const prompts = [];
        const calls = [];
        const toasts = [];
        const pick = async spec => { prompts.push(plain(spec)); return answers.shift(); };
        const result = await lane.promptLaneAction({
            task: taskRow, laneInfo, choice, isActive: true, summary: "job.p-1 · queued",
            dialog: (_method, spec) => pick(spec),
            select: (title, options, body) => pick({ title, options, body }),
            confirm: (title, body, confirmLabel) => pick({ title, body, confirmLabel }),
            call: async (name, ...args) => { calls.push({ name, args: plain(args) }); },
            toast: { Success: msg => toasts.push(msg) },
        });
        return { result, prompts, calls, toasts };
    }

    const withDeps = { lane: "normal", waiting_dependencies: [{ task_id: "job.dep-1", state: "queued" }, "job.dep-2"] };
    const yes = await runPrompt(withDeps, "promote", ["Unblock release", "yes", true]);
    assert.equal(yes.result, true);
    assert.equal(yes.prompts[1].title, "Promote waiting dependencies too?");
    assert.match(yes.prompts[2].body, /Also promote dependencies: job\.dep-1, job\.dep-2/);
    assert.deepEqual(yes.calls, [{ name: "setTaskLane", args: ["job.p-1", { lane: "priority", priority_reason: "Unblock release", promote_dependencies: true }] }]);

    const no = await runPrompt(withDeps, "promote", ["Unblock release", "no", true]);
    assert.equal(no.result, true);
    assert.deepEqual(no.calls, [{ name: "setTaskLane", args: ["job.p-1", { lane: "priority", priority_reason: "Unblock release", promote_dependencies: false }] }]);

    const fromRow = await runPrompt({ lane: "normal" }, "promote", ["Unblock release", "yes", true], { ...baseTask, waiting_dependencies: ["job.dep-9"] });
    assert.equal(fromRow.result, true);
    assert.equal(fromRow.prompts[1].title, "Promote waiting dependencies too?");
    assert.deepEqual(fromRow.calls, [{ name: "setTaskLane", args: ["job.p-1", { lane: "priority", priority_reason: "Unblock release", promote_dependencies: true }] }]);

    const clearedDeps = await runPrompt({ lane: "normal", waiting_dependencies: [] }, "promote", ["Hotfix", true], { ...baseTask, waiting_dependencies: ["job.dep-9"] });
    assert.equal(clearedDeps.result, true);
    assert.equal(clearedDeps.prompts.length, 2);
    assert.deepEqual(clearedDeps.calls, [{ name: "setTaskLane", args: ["job.p-1", { lane: "priority", priority_reason: "Hotfix" }] }]);

    for (const dismissed of [null, undefined, "other"]) {
        const res = await runPrompt(withDeps, "promote", ["Urgent", dismissed, true]);
        assert.equal(res.result, false);
        assert.equal(res.calls.length, 0);
    }
    for (const declined of [false, null]) {
        const p = await runPrompt(withDeps, "promote", ["Urgent", "yes", declined]);
        assert.equal(p.result, false);
        assert.equal(p.calls.length, 0);
        const d = await runPrompt({ lane: "priority" }, "demote", [declined]);
        assert.equal(d.result, false);
        assert.equal(d.calls.length, 0);
    }

    const blank = await runPrompt(withDeps, "promote", ["   "]);
    assert.equal(blank.result, false);
    assert.equal(blank.calls.length, 0);

    const demote = await runPrompt({ lane: "priority" }, "demote", [true]);
    assert.equal(demote.result, true);
    assert.deepEqual(demote.calls, [{ name: "setTaskLane", args: ["job.p-1", { lane: "normal" }] }]);
});

test("audit history formatting prints transitions cleanly and handles empty history", () => {
    const lane = loadLocal("./camp_cloud_lane");
    assert.equal(lane.formatLaneHistory([]), "No lane history recorded yet.");
    assert.equal(lane.formatLaneHistory(undefined), "No lane history recorded yet.");
    const text = lane.formatLaneHistory(events);
    assert.equal(
        text,
        "2027-01-01T10:00:00Z · created (normal) · engineer\n2027-01-01T10:05:00Z · promoted (normal → priority) · engineer · Customer blocked on login",
    );
});

test("Home board and list pass Priority badge, wait context and pin priority cards ahead without reordering normals", () => {
    const { campCloud } = apiClient();
    const priorityWorking = campCloud.card({
        ...baseTask,
        task_id: "job.pri-w",
        prompt: "Priority waiting task",
        state: "waiting_for_machine",
        lane: "priority",
        priority_reason: "Outage",
        path_conflicts: [{ task_id: "job.norm-1", paths: ["src/pay.go"] }],
    }, "rivet");
    assert.equal(priorityWorking.badge, "Priority");
    assert.equal(priorityWorking.priority, true);
    assert.equal(priorityWorking.state, "queued");
    assert.equal(priorityWorking.location, "Camp Cloud · Waiting for machine · Path conflict with job.norm-1 (src/pay.go)");

    const priorityNeeds = campCloud.card({
        ...baseTask,
        task_id: "job.pri-n",
        prompt: "Priority question",
        state: "blocked",
        lane: "priority",
        blocker: { blocker_id: "b1", question: "Ship now?" },
    }, "rivet");

    const now = Date.now();
    const items = [
        { id: "n-first", memberId: "rivet", state: "running", updatedAt: now, origin: { kind: "direct" }, title: "Normal 1", location: "Camp Cloud" },
        { id: "n-second", memberId: "rivet", state: "queued", updatedAt: now, origin: { kind: "direct" }, title: "Normal 2", location: "Camp Cloud" },
        priorityWorking,
        { id: "need-1", memberId: "rivet", state: "needs-user", updatedAt: now, origin: { kind: "direct" }, title: "Need 1", location: "Camp Cloud" },
        { id: "need-2", memberId: "rivet", state: "needs-user", updatedAt: now, origin: { kind: "direct" }, title: "Need 2", location: "Camp Cloud" },
        priorityNeeds,
        { id: "done-1", memberId: "rivet", state: "done", updatedAt: now, origin: { kind: "direct" }, title: "Done 1", location: "Camp Cloud" },
        { id: "done-pri", memberId: "rivet", state: "done", updatedAt: now, origin: { kind: "direct" }, title: "Done Pri", badge: "Priority", priority: true, location: "Camp Cloud" },
    ];

    const make = type => (...args) => ({ type, args });
    const kit = new Proxy({}, { get: (_, name) => make(name) });
    const ui = new Proxy({}, { get: (_, name) => make(name) });
    const values = new Map([["camp", { members: [{ id: "rivet", name: "Rivet", face: "raccoon" }] }]]);
    const ctx = {
        CreateSignal: signal,
        GetService(name) {
            if (name === "I18n") return { Has: () => false, Locale: () => ({ id: "en" }) };
            if (name === "Store") return {
                Value(key, initial) {
                    if (!values.has(key)) values.set(key, initial);
                    return { Get: () => values.get(key), Set: val => values.set(key, val) };
                },
            };
            return {};
        },
    };
    const campHome = loadLocal("./camp_home", {
        "@opencode/ui": ui,
        "./kit": kit,
        "./camp_team": { DEFAULT_TEAM: { members: [] }, normalize: raw => raw || { members: [] } },
        "./camp_work": {},
        "./camp_reports": { install() {} },
    });
    const camp = { ctx, work: { read: () => ({ available: true, items }), open() {} } };
    const view = { Handler: fn => fn };

    const boardTree = campHome.draw(view, { props: { width: 960 } }, camp);
    values.set("home", { view: "list", doneOpen: true });
    const listTree = campHome.draw(view, { props: { width: 960 } }, camp);

    function collect(node, out = []) {
        if (!node || typeof node !== "object") return out;
        if (node.type) out.push(node);
        for (const value of Object.values(node)) {
            if (Array.isArray(value)) value.forEach(item => collect(item, out));
            else if (value && typeof value === "object") collect(value, out);
        }
        return out;
    }

    const boardNodes = collect(boardTree);
    const workingKeys = boardNodes.filter(n => n.type === "card" && String(n.args[0].key).startsWith("home-working-")).map(n => n.args[0].key);
    assert.deepEqual(workingKeys, [`home-working-${priorityWorking.id}`, "home-working-n-first", "home-working-n-second"]);
    const needsKeys = boardNodes.filter(n => n.type === "card" && String(n.args[0].key).startsWith("home-needs-")).map(n => n.args[0].key);
    assert.deepEqual(needsKeys, [`home-needs-${priorityNeeds.id}`, "home-needs-need-1", "home-needs-need-2"]);
    const doneKeys = boardNodes.filter(n => n.type === "card" && String(n.args[0].key).startsWith("home-done-")).map(n => n.args[0].key);
    assert.deepEqual(doneKeys, ["home-done-done-1", "home-done-done-pri"]);
    assert.ok(boardNodes.some(n => n.type === "badge" && n.args[0] === "Priority" && n.args[1] === "wait"));

    const listNodes = collect(listTree);
    assert.ok(listNodes.some(n => n.type === "badge" && n.args[0] === "Priority" && n.args[1] === "wait"));
    const listWorkingKeys = listNodes.filter(n => n.type === "row" && String(n.args[0].key).startsWith("home-working-")).map(n => n.args[0].key);
    assert.deepEqual(listWorkingKeys, [`home-working-${priorityWorking.id}`, "home-working-n-first", "home-working-n-second"]);
});

function mountCloud() {
    const f = { calls: [], dialogs: [], notices: [], picks: [], commands: {}, workspaceId: ws, verifiedId: user, routes: {} };
    const pending = new Set();
    const task = {
        spawn(fn) { const p = Promise.resolve().then(fn).finally(() => pending.delete(p)); pending.add(p); },
        delay() { return 1; }, cancel() {},
    };
    f.settle = async () => { while (pending.size) await Promise.all([...pending]); };
    const pick = async spec => {
        f.dialogs.push(plain(spec));
        const next = f.picks.shift();
        return typeof next === "function" ? next(spec) : next;
    };
    const storeMap = new Map([["account", { workspaceId: ws }]]);
    const services = {
        Dialog: { PromptAsync: pick, SelectAsync: pick, ConfirmAsync: pick, AlertAsync: async spec => { f.dialogs.push(plain(spec)); } },
        System: { OpenExternal() {} },
        Toast: { Info: msg => f.notices.push(["info", msg]), Success: (msg, detail) => f.notices.push(["success", msg, detail]) },
        Commands: { Run: () => true },
        Store: { Value(key, def) { if (!storeMap.has(key)) storeMap.set(key, def); return { Get: () => storeMap.get(key), Set: v => storeMap.set(key, v), Changed: signal() }; } },
    };
    const ctx = { id: "smore-openwork", GetService: name => services[name], CreateSignal: signal, Disposing: signal(), AddCommand(cmd) { f.commands[cmd.id] = cmd; } };
    const session = {
        origin,
        async account() { return f.verifiedId ? { ok: true, id: f.verifiedId } : { ok: false, reason: "signed_out" }; },
        async request(method, url, body, id) {
            const key = `${method} ${url.slice(root.length)}`;
            f.calls.push({ key, body: plain(body), id });
            const handler = f.routes[key];
            return typeof handler === "function" ? handler(body, id) : handler;
        },
    };
    const work = { changed: signal(), read: () => ({ items: [], available: true }), refresh() {}, open() {} };
    f.camp = {
        ctx, session, work, changed: signal(), text: { thisComputer: "this computer" },
        readOnboarding: () => ({ account: "in", userId: user }),
        account: { state: () => ({ phase: "ready", attempt: 1, workspace: { id: f.workspaceId, name: "Workspace A", admin: false } }) },
        team: { changed: signal(), read: () => ({ members: [{ id: "rivet-7", preset: "rivet" }] }), roster: { scope: () => "scope-1" } },
    };
    loadLocal("./camp_cloud", {}, { task }).install(f.camp);
    f.run = async (cmd, ...args) => { f.picks.push(...args); f.commands[cmd].run(); await f.settle(); };
    return f;
}

test("camp_cloud wizard, detail view, status command and write guards wire Priority Lane end-to-end", async () => {
    const f = mountCloud();
    const priorityCreated = { ...baseTask, lane: "priority", priority_reason: "Prod outage" };
    const normalTask = { ...baseTask, lane: "normal", state: "queued" };
    const normalLane = { workspace_id: ws, task_id: baseTask.task_id, lane: "normal", state: "queued", waiting_dependencies: ["job.dep-1"], events };
    const priorityLane = { workspace_id: ws, task_id: baseTask.task_id, lane: "priority", priority_reason: "Prod outage", state: "waiting_for_machine", events };
    f.routes = {
        "GET repos": ok({ repos: [repo] }), "POST preflight": ok({ eligible: true }),
        "GET git/status": ok({ connected: true, github_login: "octo", github_user_id: 92 }),
        "GET harnesses": ok({ harnesses: [harness] }), "GET lane": ok(laneSnapshot),
        "POST tasks": ok(priorityCreated, 201), "GET tasks": ok({ tasks: [priorityCreated] }),
        "GET tasks/job.p-1": ok(normalTask), "GET tasks/job.p-1/lane": ok(normalLane), "POST tasks/job.p-1/lane": ok(priorityLane),
    };

    await f.run("rivet-run", "launch", "17", "kit-27", "org/model-y", "Fix urgent regression", "priority", "Prod outage", true);
    assert.match(f.dialogs.find(d => d.title === "Choose a lane").options[1].description, /1\/4 active/);
    assert.match(f.dialogs.find(d => d.title === "Start a Camp Cloud task").body, /Lane: Priority Lane · Reason: Prod outage/);
    assert.deepEqual(f.calls.find(c => c.key === "POST tasks").body, { ...baseSpec, lane: "priority", priority_reason: "Prod outage" });

    await f.run("rivet-run", "lane");
    const statusAlert = f.dialogs.find(d => d.title === "Priority Lane · Workspace A");
    assert.match(statusAlert.body, /Reserved normal worker floor: 2/);
    assert.match(statusAlert.body, /Checkout outage/);

    await f.run("rivet-run", "tasks", "job.p-1", "lane_history");
    assert.match(f.dialogs.find(d => d.title === "Lane history · job.p-1").body, /Customer blocked on login/);

    await f.run("rivet-run", "tasks", "job.p-1", "promote", "Unblock deploy", "yes", true);
    assert.deepEqual(f.calls.find(c => c.key === "POST tasks/job.p-1/lane").body, { lane: "priority", priority_reason: "Unblock deploy", promote_dependencies: true });

    const writesBeforeGuard = f.calls.filter(c => c.key === "POST tasks/job.p-1/lane").length;
    await f.run("rivet-run", "tasks", "job.p-1", "promote", "Blocked by auth", "no", () => { f.verifiedId = "other-user"; return true; });
    assert.equal(f.calls.filter(c => c.key === "POST tasks/job.p-1/lane").length, writesBeforeGuard);
    assert.match(f.notices.at(-1)[1], /Verify your S’more account/);

    f.verifiedId = user;
    await f.run("rivet-run", "tasks", "job.p-1", "promote", "Blocked by switch", "no", () => { f.workspaceId = other; return true; });
    assert.equal(f.calls.filter(c => c.key === "POST tasks/job.p-1/lane").length, writesBeforeGuard);
});

test("call() handles 429/409/403 lane errors without clearing Home and degrades on 403/404", async () => {
    const f = mountCloud();
    const blockedTask = { ...baseTask, lane: "normal", state: "blocked", blocker: { blocker_id: "b1", question: "Continue?" } };
    const evidence = { task: blockedTask, attempts: [], sessions: [], reviews: [], blockers: [blockedTask.blocker] };
    f.routes = {
        "GET repos": ok({ repos: [repo] }), "POST preflight": ok({ eligible: true }),
        "GET git/status": ok({ connected: true, github_login: "octo", github_user_id: 92 }),
        "GET harnesses": ok({ harnesses: [harness] }), "POST tasks": ok(baseTask, 201),
        "GET tasks": ok({ tasks: [blockedTask] }), "GET tasks/job.p-1": ok({ ...baseTask, lane: "normal", state: "queued" }),
        "GET tasks/job.p-1/evidence": ok(evidence), "POST tasks/job.p-1/answer": ok(null, 204), "DELETE tasks/job.p-1": ok(null, 204),
        "GET lane": ok(laneSnapshot), "GET tasks/job.p-1/lane": ok({ workspace_id: ws, task_id: baseTask.task_id, lane: "normal", state: "queued", events }),
    };
    await f.run("rivet-run", "tasks", null);
    assert.equal(f.camp.work.read().items.length, 1);

    for (const [resp, pattern] of [
        [ok({ code: "priority_user_cap_reached" }, 429), /personal Priority Lane limit/i],
        [ok({ code: "waiting_for_machine" }, 409), /waiting for an available machine/i],
        [ok({ detail: "hidden" }, 403), /permission to change/i],
    ]) {
        f.routes["POST tasks/job.p-1/lane"] = resp;
        await f.run("rivet-run", "tasks", "job.p-1", "promote", "Urgent", true);
        assert.match(f.notices.at(-1)[1], pattern);
        assert.equal(f.camp.work.read().items.length, 1);
    }

    f.routes["GET lane"] = ok({ detail: "hidden" }, 403);
    await f.run("rivet-run", "lane");
    assert.match(f.notices.at(-1)[1], /permission to view/i);
    assert.equal(f.camp.work.read().items.length, 1);

    for (const resp of [ok({ code: "priority_lane_disabled" }, 403), ok({ code: "priority_lane_forbidden" }, 403), ok({}, 403), ok({}, 404)]) {
        f.routes["GET lane"] = resp;
        const before = f.calls.filter(c => c.key === "POST tasks").length;
        await f.run("rivet-run", "launch", "17", "kit-27", "org/model-y", "Fix urgent regression", true);
        const creates = f.calls.filter(c => c.key === "POST tasks");
        assert.equal(creates.length, before + 1);
        assert.deepEqual(creates.at(-1).body, baseSpec);
    }

    for (const resp of [ok({ code: "priority_lane_disabled" }, 403), ok({}, 403), ok({}, 404)]) {
        f.routes["GET tasks/job.p-1"] = ok(blockedTask);
        f.routes["GET tasks/job.p-1/lane"] = resp;
        const laneCallsBefore = f.calls.filter(c => c.key === "GET tasks/job.p-1/lane").length;
        await f.run("rivet-cloud-reply", "job.p-1", "Yes", true);
        assert.equal(f.calls.filter(c => c.key === "GET tasks/job.p-1/lane").length, laneCallsBefore);
        await f.run("rivet-run", "tasks", "job.p-1", "lane_history");
        assert.equal(f.dialogs.at(-1).body, "No lane history recorded yet.");
        await f.run("rivet-run", "tasks", "job.p-1", "evidence");
        assert.equal(f.dialogs.at(-1).title, "Task evidence · job.p-1");
        await f.run("rivet-run", "tasks", "job.p-1", "cancel", true);
        assert.equal(f.notices.at(-1)[1], "Cancellation requested");
    }

    f.routes["GET lane"] = ok({ code: "identity_changed" }, 403);
    await f.run("rivet-run", "launch", "17", "kit-27", "org/model-y", "Fix urgent regression");
    assert.match(f.notices.at(-1)[1], /account changed/i);
    assert.equal(f.camp.work.read().items.length, 0);
});

const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ws = "01234567-89ab-cdef-0123-456789abcdef";
const otherWs = "12345678-9abc-4def-9012-3456789abcde";
const user = "engineer";
const baseSpec = { repo_id: "17", prompt: "Fix login timeout", harness: "kit-27", model: "org/model-x" };
const baseTask = {
    ...baseSpec,
    workspace_id: ws,
    user_id: user,
    task_id: "job.a-1",
    state: "queued",
    created_at: "2026-01-01T10:03:00Z",
};
const sampleStatus = {
    workspace_id: ws,
    active_priority: 1,
    workspace_limit: 4,
    workspace_remaining: 3,
    user_active_priority: 1,
    user_limit: 2,
    user_remaining: 1,
    reserved_normal_floor: 2,
    enabled: true,
    tasks: [
        {
            task_id: "job.p-1",
            state: "waiting_for_machine",
            user_id: user,
            priority_reason: "Prod outage",
            wait_reason: "waiting_for_machine",
            conflict_task_id: "job.p-0",
        },
    ],
};
const sampleEvent = {
    event_id: "evt.1",
    workspace_id: ws,
    task_id: "job.a-1",
    from_lane: "normal",
    to_lane: "priority",
    reason: "Customer escalation",
    actor_id: user,
    created_at: "2026-01-01T10:05:00Z",
};
const sampleTaskLane = {
    workspace_id: ws,
    task_id: "job.a-1",
    lane: "normal",
    state: "queued",
    wait_reason: "path_conflict",
    conflicts: [{ task_id: "job.b-2", paths: ["src/auth.js"] }],
    waiting_dependencies: ["job.dep-1", "job.dep-2"],
    task_lane_events: [sampleEvent],
};

const plain = (value) => JSON.parse(JSON.stringify(value));

function signal() {
    const listeners = [];
    return {
        Connect(fn) { listeners.push(fn); },
        Fire(...args) { for (const fn of listeners) fn(...args); },
        Version() { return 1; },
    };
}

function loadModule(name, overrides = {}, globals = {}) {
    const cache = new Map(Object.entries(overrides));
    const context = vm.createContext({ Date, JSON, Math, Number, Object, Array, String, Boolean, Promise, Set, Map, RegExp, Error, ...globals });
    function load(id) {
        if (cache.has(id)) return cache.get(id);
        const file = path.join(__dirname, id.replace(/^\.\//, "") + ".js");
        const mod = { exports: {} };
        cache.set(id, mod.exports);
        const code = fs.readFileSync(file, "utf8");
        vm.runInContext(`(function(module, exports, require) {${code}\n})`, context, { filename: file })(mod, mod.exports, load);
        cache.set(id, mod.exports);
        return mod.exports;
    }
    return load(name);
}

function createApiClient(responder) {
    const calls = [];
    const session = {
        origin: "https://app.makesmores.com",
        account: async () => ({ ok: true, id: user }),
        request: async (method, url, body, id) => {
            calls.push({ method, url, body: body ? plain(body) : null, id });
            return responder(method, url, body, id);
        },
    };
    const campCloud = loadModule("./camp_cloud");
    return { api: campCloud.create(session, user), calls };
}

test("validSpec accepts Priority Lane fields and rejects malformed lane metadata", async () => {
    const { api, calls } = createApiClient((_m, _u, body) => ({ status: 201, json: { ...baseTask, ...body } }));
    const valid = [
        { ...baseSpec, lane: "normal" },
        { ...baseSpec, lane: "priority", priority_reason: "Urgent bugfix", task_kind: "bugfix" },
        { ...baseSpec, task_kind: "hotfix-1" },
    ];
    for (const spec of valid) {
        const res = await api.createTask(ws, spec);
        assert.equal(res.ok, true);
    }
    assert.equal(calls.length, valid.length);
    const invalid = [
        { ...baseSpec, lane: "urgent" },
        { ...baseSpec, lane: 1 },
        { ...baseSpec, lane: "priority", priority_reason: "   " },
        { ...baseSpec, lane: "priority", priority_reason: "bad\0reason" },
        { ...baseSpec, lane: "priority", priority_reason: "x".repeat(501) },
        { ...baseSpec, task_kind: "../escape" },
        { ...baseSpec, lane_updated_at: "2026-01-01T10:00:00Z" },
        { ...baseSpec, lane_updated_by: user },
    ];
    for (const spec of invalid) {
        const res = await api.createTask(ws, spec);
        assert.equal(res.ok, false);
        assert.equal(res.reason, "invalid_request");
    }
    assert.equal(calls.length, valid.length);
});

test("validTask accepts lane metadata and waiting_for_machine state while failing closed on invalid values", async () => {
    let next;
    const { api } = createApiClient(() => ({ status: 200, json: { tasks: [next] } }));
    const good = [
        {
            ...baseTask,
            state: "waiting_for_machine",
            lane: "priority",
            priority_reason: "Production outage",
            task_kind: "hotfix",
            lane_updated_at: "2026-01-01T10:05:00Z",
            lane_updated_by: "admin.1",
            wait_reason: "waiting_for_machine",
            conflicts: [{ task_id: "job.b-2", paths: ["src/a.js"] }],
        },
        { ...baseTask, lane: "normal", priority_reason: null, task_kind: "", lane_updated_at: "", lane_updated_by: null },
    ];
    for (const row of good) {
        next = row;
        assert.equal((await api.tasks(ws)).ok, true);
    }
    const bad = [
        { ...baseTask, lane: "expedited" },
        { ...baseTask, priority_reason: "bad\0value" },
        { ...baseTask, task_kind: "invalid/kind" },
        { ...baseTask, lane_updated_by: "bad user id" },
        { ...baseTask, lane_updated_at: 123 },
        { ...baseTask, conflicts: [{ task_id: "job.b-2", paths: [""] }] },
        { ...baseTask, conflicts: "not-an-array" },
    ];
    for (const row of bad) {
        next = row;
        const res = await api.tasks(ws);
        assert.equal(res.ok, false);
        assert.equal(res.reason, "invalid_response");
    }
});

test("laneStatus validates workspace capacity responses and formats status text", async () => {
    const lane = loadModule("./camp_cloud_lane");
    let response = { status: 200, json: sampleStatus };
    const { api, calls } = createApiClient(() => response);
    const res = await api.laneStatus(ws);
    assert.equal(res.ok, true);
    assert.equal(calls[0].method, "GET");
    assert.equal(calls[0].url, "/api/camp/lane");
    const formatted = lane.formatLaneStatus(res.status);
    assert.ok(formatted.includes("Active priority tasks: 1"));
    assert.ok(formatted.includes("Personal slots remaining: 1 of 2 (1 active)"));
    assert.ok(formatted.includes("Workspace slots remaining: 3 of 4"));
    assert.ok(formatted.includes("Reserved normal worker floor: 2"));
    assert.ok(formatted.includes("job.p-1"));
    assert.ok(formatted.includes("Waiting for machine"));
    const disabledText = lane.formatLaneStatus({ ...sampleStatus, enabled: false });
    assert.ok(disabledText.includes("disabled"));
    for (const bad of [
        { ...sampleStatus, workspace_id: otherWs },
        { ...sampleStatus, active_priority: -1 },
        { ...sampleStatus, workspace_remaining: "3" },
        { ...sampleStatus, tasks: [{ task_id: "bad/id", state: "queued" }] },
    ]) {
        response = { status: 200, json: bad };
        assert.equal((await api.laneStatus(ws)).reason, "invalid_response");
    }
});

test("taskLane and setTaskLane validate requests, payloads, audit events and cross-tenant isolation", async () => {
    let response = { status: 200, json: sampleTaskLane };
    const { api, calls } = createApiClient(() => response);
    const read = await api.taskLane(ws, "job.a-1");
    assert.equal(read.ok, true);
    assert.equal(calls[0].url, "/api/camp/tasks/job.a-1/lane");
    for (const bad of [
        { ...sampleTaskLane, workspace_id: otherWs },
        { ...sampleTaskLane, task_id: "other" },
        { ...sampleTaskLane, task_lane_events: [{ ...sampleEvent, workspace_id: otherWs }] },
        { ...sampleTaskLane, task_lane_events: [{ ...sampleEvent, to_lane: "rush" }] },
    ]) {
        response = { status: 200, json: bad };
        assert.equal((await api.taskLane(ws, "job.a-1")).reason, "invalid_response");
    }
    const beforeInvalid = calls.length;
    for (const payload of [
        { lane: "priority" },
        { lane: "priority", priority_reason: "   " },
        { lane: "normal", promote_dependencies: true },
        { lane: "priority", priority_reason: "ok", extra: true },
    ]) {
        assert.equal((await api.setTaskLane(ws, "job.a-1", payload)).reason, "invalid_request");
    }
    assert.equal((await api.setTaskLane(ws, "../bad", { lane: "normal" })).reason, "invalid_request");
    assert.equal(calls.length, beforeInvalid);
    response = { status: 200, json: { ...sampleTaskLane, lane: "priority", priority_reason: "Urgent fix" } };
    const promoted = await api.setTaskLane(ws, "job.a-1", {
        lane: "priority",
        priority_reason: "  Urgent fix  ",
        promote_dependencies: true,
    });
    assert.equal(promoted.ok, true);
    assert.equal(calls.at(-1).method, "POST");
    assert.deepEqual(calls.at(-1).body, { lane: "priority", priority_reason: "Urgent fix", promote_dependencies: true });
    response = { status: 200, json: { ...sampleTaskLane, lane: "normal" } };
    assert.equal((await api.setTaskLane(ws, "job.a-1", { lane: "priority", priority_reason: "Mismatch" })).reason, "invalid_response");
});

test("429, 409 and 403 lane errors preserve typed codes and map to user-facing messages", async () => {
    const lane = loadModule("./camp_cloud_lane");
    let response;
    const { api } = createApiClient(() => response);
    const cases = [
        [429, "priority_user_limit_reached", /personal Priority Lane limit/],
        [429, "priority_workspace_limit_reached", /workspace Priority Lane limit/],
        [429, "priority_cap_reached", /Priority Lane capacity/],
        [409, "waiting_for_machine", /waiting for a machine/],
        [409, "lane_conflict", /changed or conflicts/],
        [409, "task_not_active", /Only active tasks/],
        [403, "priority_lane_forbidden", /permission to use Priority Lane/],
        [400, "priority_reason_required", /short reason/],
    ];
    for (const [status, code, pattern] of cases) {
        response = { status, json: { code } };
        const result = await api.setTaskLane(ws, "job.a-1", { lane: "priority", priority_reason: "Urgent" });
        assert.equal(result.ok, false);
        assert.equal(result.reason, code);
        assert.equal(result.status, status);
        assert.match(lane.laneErrorMessage(result, "setTaskLane", true), pattern);
    }
    assert.match(lane.laneErrorMessage({ status: 429, reason: "rate_limited" }, "setTaskLane", true), /capacity/);
    assert.match(lane.laneErrorMessage({ status: 429, reason: "rate_limited" }, "createTask", true), /capacity/);
    assert.match(lane.laneErrorMessage({ status: 409, reason: "conflict" }, "setTaskLane", false), /waiting for a machine/);
    assert.match(lane.laneErrorMessage({ status: 403, reason: "forbidden" }, "createTask", true), /permission/);
    assert.equal(lane.laneErrorMessage({ status: 429, reason: "rate_limited" }, "createTask", false), null);
    assert.equal(lane.laneErrorMessage({ status: 409, reason: "conflict" }, "createTask", true), null);
    assert.equal(lane.laneErrorMessage({ status: 403, reason: "git_account_required" }, "createTask", true), null);
    for (const status of [403, 409, 429]) {
        assert.equal(lane.laneErrorMessage({ status, reason: "workspace_open_required" }, "setTaskLane", true), null);
        assert.equal(lane.laneErrorMessage({ status, reason: "identity_changed" }, "setTaskLane", true), null);
        assert.equal(lane.laneErrorMessage({ status, reason: "workspace_open_required" }, "createTask", true), null);
        assert.equal(lane.laneErrorMessage({ status, reason: "identity_changed" }, "createTask", true), null);
        assert.equal(lane.laneErrorMessage({ status }, "setTaskLane", true), null);
    }
});

test("audit history formatting, detail actions and dependency promotion prompts behave as specified", async () => {
    const lane = loadModule("./camp_cloud_lane");
    assert.equal(lane.formatLaneHistory([]), "No lane changes recorded yet.");
    const history = lane.formatLaneHistory([sampleEvent]);
    assert.ok(history.includes("2026-01-01T10:05:00Z"));
    assert.ok(history.includes("Normal queue -> Priority Lane"));
    assert.ok(history.includes(user));
    assert.ok(history.includes("Customer escalation"));
    const normalOpts = lane.buildDetailOptions(baseTask, sampleTaskLane, true).map(o => o.value);
    assert.ok(normalOpts.includes("promote"));
    assert.ok(normalOpts.includes("lane_history"));
    assert.ok(!normalOpts.includes("demote"));
    const priorityOpts = lane.buildDetailOptions({ ...baseTask, lane: "priority" }, { ...sampleTaskLane, lane: "priority" }, true).map(o => o.value);
    assert.ok(priorityOpts.includes("demote"));
    assert.ok(!priorityOpts.includes("promote"));
    const doneOpts = lane.buildDetailOptions({ ...baseTask, state: "succeeded" }, sampleTaskLane, false).map(o => o.value);
    assert.ok(!doneOpts.includes("promote"));
    assert.ok(!doneOpts.includes("demote"));
    assert.equal(lane.buildPromoteConfirm({ waiting_dependencies: [] }), null);
    const depConfirm = lane.buildPromoteConfirm(sampleTaskLane);
    assert.equal(depConfirm.title, "Promote waiting dependencies too?");
    assert.ok(depConfirm.body.includes("job.dep-1, job.dep-2"));
    for (const answer of [true, false]) {
        const sent = [];
        const alerts = [];
        const notices = [];
        const result = await lane.runDetailLaneAction({
            choice: "promote",
            taskId: "job.a-1",
            info: sampleTaskLane,
            isActive: true,
            summary: "summary",
            call: async (name, ...args) => sent.push([name, ...args]),
            dialog: async () => "Release blocker",
            confirm: async () => true,
            confirmOptional: async () => answer,
            toast: { Info: (...a) => notices.push(a), Success: (...a) => notices.push(a) },
            alert: async (spec) => alerts.push(spec),
        });
        assert.equal(result, "refresh");
        assert.deepEqual(plain(sent), [["setTaskLane", "job.a-1", { lane: "priority", priority_reason: "Release blocker", promote_dependencies: answer }]]);
    }
    const noDepSent = [];
    await lane.runDetailLaneAction({
        choice: "promote",
        taskId: "job.a-1",
        info: { ...sampleTaskLane, waiting_dependencies: [] },
        isActive: true,
        summary: "summary",
        call: async (name, ...args) => noDepSent.push([name, ...args]),
        dialog: async () => "Quick fix",
        confirm: async () => true,
        confirmOptional: async () => { throw new Error("unexpected prompt"); },
        toast: { Info() {}, Success() {} },
        alert: async () => {},
    });
    assert.deepEqual(plain(noDepSent), [["setTaskLane", "job.a-1", { lane: "priority", priority_reason: "Quick fix" }]]);
});

test("install wires Priority Lane launch, promotion, status menu, account gate and error resilience", async () => {
    const calls = [];
    const dialogs = [];
    const notices = [];
    const commands = {};
    const pending = [];
    const routes = {
        "GET repos": { status: 200, json: { repos: [{ workspace_id: ws, repo_id: "17", installation_id: 41, full_name: "owner/name", default_branch: "main" }] } },
        "POST preflight": { status: 200, json: { eligible: true } },
        "GET git/status": { status: 200, json: { connected: true, github_login: "octo", github_user_id: 92 } },
        "GET harnesses": { status: 200, json: { harnesses: [{ name: "kit-27", version: "3.2.1", models: ["org/model-x"] }] } },
        "GET lane": { status: 200, json: sampleStatus },
        "POST tasks": { status: 201, json: { ...baseTask, lane: "priority", priority_reason: "Urgent bug" } },
        "GET tasks": { status: 200, json: { tasks: [{ ...baseTask, lane: "normal" }] } },
        "GET tasks/job.a-1": { status: 200, json: { ...baseTask, lane: "normal" } },
        "GET tasks/job.a-1/lane": { status: 200, json: sampleTaskLane },
        "POST tasks/job.a-1/lane": { status: 200, json: { ...sampleTaskLane, lane: "priority", priority_reason: "Urgent dep" } },
    };
    let picks = [];
    let accountChecks = 0;
    const session = {
        origin: "https://app.makesmores.com",
        account: async () => { accountChecks++; return { ok: true, id: user }; },
        request: async (method, url, body) => {
            const key = `${method} ${url.replace("/api/camp/", "")}`;
            calls.push({ key, body: body ? plain(body) : null });
            return routes[key];
        },
    };
    const stores = new Map([["account", { workspaceId: ws }]]);
    const ctx = {
        id: "smore-openwork",
        CreateSignal: signal,
        Disposing: signal(),
        AddCommand(cmd) { commands[cmd.id] = cmd; },
        GetService(name) {
            if (name === "Store") return { Value: (k, d) => ({ Get: () => stores.get(k) || d, Changed: signal() }) };
            if (name === "Dialog") return {
                SelectAsync: async (spec) => { dialogs.push(plain(spec)); return picks.shift(); },
                PromptAsync: async (spec) => { dialogs.push(plain(spec)); return picks.shift(); },
                ConfirmAsync: async (spec) => { dialogs.push(plain(spec)); return picks.shift(); },
                AlertAsync: async (spec) => { dialogs.push(plain(spec)); },
            };
            if (name === "Toast") return { Info: (...a) => notices.push(a), Success: (...a) => notices.push(a) };
            return { OpenExternal() {}, Run() {} };
        },
    };
    const camp = {
        ctx,
        account: { state: () => ({ phase: "ready", workspace: { id: ws, name: "Workspace A", admin: false }, attempt: 1 }) },
        readOnboarding: () => ({ account: "in", userId: user }),
        session,
        team: { roster: { scope: () => "one" }, changed: signal(), read: () => ({ members: [{ preset: "rivet", id: "rivet-1" }] }) },
        work: { read: () => ({ available: true, items: [] }), changed: signal(), refresh() {}, open() {} },
        changed: signal(),
        text: { thisComputer: "This computer" },
    };
    const task = { spawn(fn) { pending.push(Promise.resolve().then(fn)); }, delay() { return {}; }, cancel() {} };
    const settle = async () => { while (pending.length) await Promise.all(pending.splice(0)); };
    loadModule("./camp_cloud", {}, { task }).install(camp);
    picks = ["lane"];
    commands["rivet-run"].run();
    await settle();
    assert.ok(dialogs[0].options.some(o => o.value === "lane" && o.label === "Priority Lane status"));
    assert.ok(dialogs[1].body.includes("Active priority tasks: 1"));
    picks = ["launch", "17", "kit-27", "org/model-x", "Fix login timeout", "priority", "Urgent bug", true];
    commands["rivet-run"].run();
    await settle();
    const createCall = calls.find(c => c.key === "POST tasks");
    assert.deepEqual(createCall.body, { ...baseSpec, lane: "priority", priority_reason: "Urgent bug" });
    assert.ok(dialogs.some(d => d.body?.includes("Priority Lane · Urgent bug")));
    assert.equal(accountChecks, 1);
    picks = ["tasks", "job.a-1", "promote", "Urgent dep", true];
    commands["rivet-run"].run();
    await settle();
    const promoteCall = calls.find(c => c.key === "POST tasks/job.a-1/lane");
    assert.deepEqual(promoteCall.body, { lane: "priority", priority_reason: "Urgent dep", promote_dependencies: true });
    assert.equal(accountChecks, 2);
    routes["POST tasks/job.a-1/lane"] = { status: 403, json: { code: "priority_lane_forbidden" } };
    picks = ["promote", "Blocked", false];
    camp.work.open("cloud:" + ws + ":job.a-1");
    await settle();
    assert.match(notices.at(-1)[0], /permission to use Priority Lane/);
    assert.equal(camp.cloud.active(), true);
    routes["POST tasks/job.a-1/lane"] = { status: 429, json: { code: "priority_workspace_limit_reached" } };
    picks = ["promote", "Full", false];
    camp.work.open("cloud:" + ws + ":job.a-1");
    await settle();
    assert.match(notices.at(-1)[0], /workspace Priority Lane limit/);
    routes["POST tasks/job.a-1/lane"] = { status: 409, json: { code: "waiting_for_machine" } };
    picks = ["promote", "Waiting", false];
    camp.work.open("cloud:" + ws + ":job.a-1");
    await settle();
    assert.match(notices.at(-1)[0], /waiting for a machine/);
    routes["GET tasks/job.a-1/lane"] = { status: 200, json: { ...sampleTaskLane, lane: "priority" } };
    routes["POST tasks/job.a-1/lane"] = { status: 200, json: { ...sampleTaskLane, lane: "normal" } };
    picks = ["demote", true];
    camp.work.open("cloud:" + ws + ":job.a-1");
    await settle();
    assert.deepEqual(calls.at(-2).body, { lane: "normal" });
    assert.equal(notices.at(-1)[0], "Moved back to normal queue");
    routes["POST tasks"] = { status: 403, json: { eligible: false, reason: "git_account_required", connectUrl: "" } };
    picks = ["launch", "17", "kit-27", "org/model-x", "Fix login timeout", "priority", "Urgent bug", true];
    commands["rivet-run"].run();
    await settle();
    assert.match(notices.at(-1)[0], /GitHub connection/);
    routes["POST tasks"] = { status: 409, json: {} };
    picks = ["launch", "17", "kit-27", "org/model-x", "Fix login timeout", "priority", "Urgent bug", true];
    commands["rivet-run"].run();
    await settle();
    assert.match(notices.at(-1)[0], /This item changed/);
    routes["GET tasks/job.a-1/lane"] = { status: 200, json: sampleTaskLane };
    routes["POST tasks/job.a-1/lane"] = { status: 403, json: { code: "workspace_open_required" } };
    picks = ["promote", "Needs workspace", false];
    camp.work.open("cloud:" + ws + ":job.a-1");
    await settle();
    assert.match(notices.at(-1)[0], /Select your workspace/);
    routes["POST tasks/job.a-1/lane"] = { status: 409, json: { code: "identity_changed" } };
    picks = ["promote", "Identity changed", false];
    camp.work.open("cloud:" + ws + ":job.a-1");
    await settle();
    assert.match(notices.at(-1)[0], /account changed/);
    assert.equal(camp.cloud.active(), false);
});

test("Home board and list pass Priority badge through and pin priority cards without reordering normal cards", () => {
    const campCloud = loadModule("./camp_cloud");
    const make = (type) => (...args) => ({ type, args });
    const kit = new Proxy({}, { get: (_, name) => make(name) });
    const ui = new Proxy({}, { get: (_, name) => make(name) });
    const campTeam = loadModule("./camp_team", { "./camp_rivet": { preset: { id: "rivet", name: "Rivet", jobs: [] } } });
    const home = loadModule("./camp_home", { "@opencode/ui": ui, "./kit": kit, "./camp_team": campTeam });
    const now = Date.now();
    const values = new Map([["camp", { members: [{ id: "rivet", name: "Rivet", face: "raccoon" }] }], ["home", { view: "board", doneOpen: false }]]);
    const ctx = {
        CreateSignal: signal,
        GetService(name) {
            if (name === "I18n") return { Has: () => false, Locale: () => ({ id: "en" }) };
            if (name === "Store") return { Value: (k, def) => ({ Get: () => values.get(k) ?? def, Set: (v) => values.set(k, v) }) };
            return {};
        },
    };
    const lane = loadModule("./camp_cloud_lane");
    const priorityWorkingMeta = lane.cardLaneMeta({ state: "waiting_for_machine", lane: "priority", conflicts: [{ task_id: "job.c-3" }] });
    const priorityNeedsMeta = lane.cardLaneMeta({ state: "blocked", lane: "priority", wait_reason: "path_conflict" });
    assert.equal(priorityWorkingMeta.badge, "Priority");
    assert.equal(priorityWorkingMeta.priority, true);
    assert.ok(priorityWorkingMeta.location.includes("Waiting for machine"));
    assert.ok(priorityWorkingMeta.location.includes("Conflict: job.c-3"));
    assert.equal(typeof campCloud.create, "function");
    const items = [
        { id: "w-n1", memberId: "rivet", state: "running", title: "Normal Work 1", updatedAt: now },
        { id: "w-n2", memberId: "rivet", state: "queued", title: "Normal Work 2", updatedAt: now },
        { id: "w-p1", memberId: "rivet", state: "queued", title: "Priority Work 1", updatedAt: now, ...priorityWorkingMeta },
        { id: "n-n1", memberId: "rivet", state: "needs-user", title: "Normal Need 1", updatedAt: now },
        { id: "n-n2", memberId: "rivet", state: "needs-user", title: "Normal Need 2", updatedAt: now },
        { id: "n-p1", memberId: "rivet", state: "needs-user", title: "Priority Need 1", updatedAt: now, ...priorityNeedsMeta },
    ];
    const camp = { ctx, work: { read: () => ({ available: true, items }), open() {} } };
    const view = { Handler: (fn) => fn };
    const collect = (node, out = []) => {
        if (!node || typeof node !== "object") return out;
        if (node.type) out.push(node);
        for (const v of Object.values(node)) {
            if (Array.isArray(v)) v.forEach((child) => collect(child, out));
            else if (v && typeof v === "object") collect(v, out);
        }
        return out;
    };
    const boardNodes = collect(home.draw(view, { props: { width: 960 } }, camp));
    const boardWorking = boardNodes.filter(n => n.type === "card" && n.args[0].key?.startsWith("home-working-")).map(n => n.args[0].key);
    const boardNeeds = boardNodes.filter(n => n.type === "card" && n.args[0].key?.startsWith("home-needs-")).map(n => n.args[0].key);
    assert.deepEqual(boardWorking, ["home-working-w-p1", "home-working-w-n1", "home-working-w-n2"]);
    assert.deepEqual(boardNeeds, ["home-needs-n-p1", "home-needs-n-n1", "home-needs-n-n2"]);
    assert.equal(boardNodes.filter(n => n.type === "badge" && n.args[0] === "Priority").length, 2);
    assert.ok(boardNodes.some(n => n.type === "text" && String(n.args[0]).includes("Conflict: job.c-3")));
    values.set("home", { view: "list", doneOpen: false });
    const listNodes = collect(home.draw(view, { props: { width: 960 } }, camp));
    const listWorking = listNodes.filter(n => n.type === "row" && n.args[0].key?.startsWith("home-working-")).map(n => n.args[0].key);
    const listNeeds = listNodes.filter(n => n.type === "row" && n.args[0].key?.startsWith("home-needs-")).map(n => n.args[0].key);
    assert.deepEqual(listWorking, ["home-working-w-p1", "home-working-w-n1", "home-working-w-n2"]);
    assert.deepEqual(listNeeds, ["home-needs-n-p1", "home-needs-n-n1", "home-needs-n-n2"]);
    assert.equal(listNodes.filter(n => n.type === "badge" && n.args[0] === "Priority").length, 2);
});

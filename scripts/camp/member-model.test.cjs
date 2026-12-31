const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "../../packages/desktop/plugins/smore-openwork");
const directory = "/fixture/camp";
const scope = "fixture-scope";
const fast = "gpt-6.3-astra-fast";
const codex = "https://chatgpt.com/backend-api/codex";
const sharing = "https://api.openai.com/v1";
const free = "nvidia/nemotron-3.5-super-vl:free";
const limitsPath = "/api/experimental/usage/limits";
const sessionPath = "/api/session/ses_setup";
const messagePath = sessionPath + "/message/msg_answer";
const zero = { input: 0, output: 0, cache: { read: 0, write: 0 } };

function fixture() {
    const f = {
        now: 1000, input: { scope, directory }, onboarding: { workspaceDir: directory }, selected: null, saved: {},
        team: { available: true, scope, members: [] }, entries: [], events: [], requests: [], probes: [],
        rows: { "/api/model": [], "/api/provider": [], "/api/integration": [] }, local: {},
    };
    function load(name) {
        const module = { exports: {} };
        const filename = path.resolve(root, name + ".js");
        vm.runInNewContext(fs.readFileSync(filename, "utf8"), {
            module, require: load, Date: { now: () => f.now },
        }, { filename });
        return module.exports;
    }
    const subscribe = (prefix) => ({ Connect: (fn) => f.events.push({ prefix, fn }) });
    f.emit = (type, data, serverId = "local") => {
        for (const listener of f.events) if (type.startsWith(listener.prefix)) listener.fn({ type, data, serverId, directory });
    };
    const services = {
        Server: {
            IsLocal: () => true, IsLive: () => true, CanWrite: () => true,
            OnEvent: subscribe, Connected: subscribe("connected"),
            async RequestAsync(method, path, body, options) {
                f.requests.push({ method, path, body, options });
                if (f.onRead) await f.onRead(path);
                if (method !== "GET" || !Object.hasOwn(f.rows, path)) return { ok: false, status: 404 };
                const json = { data: structuredClone(f.rows[path]) };
                if (!path.startsWith("/api/session/")) json.location = { directory: f.location ?? options.directory, workspaceID: f.workspace };
                return { ok: true, status: 200, json };
            },
        },
        Servers: { Current: () => f.server ?? "local" },
        Models: { List: () => f.entries },
        Composer: { Model: () => f.selected },
        Http: { FetchAsync: async (req) => {
            f.probes.push(req);
            return { ok: !!f.local[req.url], json: f.local[req.url] };
        } },
    };
    f.camp = {
        ctx: { GetService: (name) => services[name], Disposing: subscribe("disposed") },
        team: { roster: { read: () => f.team, scope: () => f.team.scope } },
        models: { cannotRun: (id) => f.blocked === id },
        readOnboarding: () => f.onboarding, squad: { read: () => f.saved },
    };
    f.serverAPI = services.Server;
    f.api = load("camp_member_model").install(f.camp);
    f.select = (extra) => f.api.select(extra ? { ...f.input, ...extra } : f.input);
    return f;
}

function add(f, providerID, id, url, pkg, method) {
    const integrationID = providerID === "opencode-go" ? "opencode" : providerID;
    const connection = { type: "credential", method, id: "cred_" + integrationID };
    const provider = {
        id: providerID, activation: method ? "auto" : "enabled", settings: { baseURL: url },
        package: "@opencode/ai/providers/" + pkg,
    };
    if (providerID !== integrationID) provider.integrationID = integrationID;
    if (!f.rows["/api/provider"].some((item) => item.id === providerID)) f.rows["/api/provider"].push(provider);
    if (!f.rows["/api/integration"].some((item) => item.id === integrationID)) {
        f.rows["/api/integration"].push({ id: integrationID, connections: method ? [connection] : [] });
    }
    const model = {
        providerID, id, modelID: id, enabled: true, status: "active", type: "chat", variants: [],
        capabilities: { tools: true, input: ["text"], output: ["text"] },
        time: { released: 1 }, limit: { context: 200000, output: 32000 }, cost: [structuredClone(zero)],
    };
    const entry = { providerId: providerID, modelId: id, paid: false, free: providerID === "opencode" };
    f.rows["/api/model"].push(model);
    f.entries.push(entry);
    return { connection, provider, model, entry };
}

function subscription(f, id = fast, url = codex) {
    const row = add(f, "openai", id, url, "openai/responses", "oauth");
    row.model.cost = [];
    row.model.family = id.includes("astra") ? "gpt-astra" : "gpt-sol";
    row.model.modelID = id.replace(/-fast$/, "");
    row.model.settings = id.endsWith("-fast") ? { serviceTier: "priority" } : {};
    row.model.variants = ["low", "high", "max", "persistent"].map((id) => ({ id, settings: { reasoningEffort: id } }));
    return row;
}

function fastHigh(f, endpoint, body) {
    const row = subscription(f, fast, endpoint);
    const { provider, model } = row;
    provider.settings.transport = endpoint === codex ? "websocket" : "http";
    provider.settings.encoding = "zstd";
    if (endpoint === sharing) provider.settings.compaction = { type: "summary" };
    model.settings = { baseURL: endpoint, encoding: "zstd", ...model.settings };
    if (endpoint === sharing) model.settings.compaction = { type: "summary" };
    if (body) {
        delete model.settings.serviceTier;
        model.body = { service_tier: "priority" };
    } else {
        model.experimental = { speed: { base: model.modelID, id: "fast", faster: true } };
    }
    const high = model.variants.find((item) => item.id === "high");
    high.settings.reasoningSummary = "auto";
    high.settings.include = ["reasoning.encrypted_content"];
    f.selected = { providerId: "openai", modelId: fast, variant: "high" };
    return { ...row, high };
}

function router(f, id = free) {
    return add(f, "openrouter", id, "https://openrouter.ai/api/v1", "openrouter", "key");
}

function consoleModel(f, go = false) {
    const row = add(f, go ? "opencode-go" : "opencode", go ? "beam-contributor" : "big-pickle",
        `https://opencode.ai/inference/${go ? "go/" : ""}openai/v1`, "openai-compatible", "oauth");
    const meter = () => ({ limited: false, percent: 30, resetsAt: 5000 });
    f.rows[limitsPath] = {
        workspace: { id: "synthetic" }, budgets: [],
        go: go ? { rolling: meter(), weekly: meter(), monthly: meter() } : undefined,
    };
    return row;
}

function local(f) {
    const root = "http://localhost:11434";
    const row = add(f, "ollama", "local:latest", root + "/v1", "openai-compatible");
    row.model.cost = [];
    const tag = { model: row.model.id, digest: "fixture" };
    f.local[root + "/api/tags"] = { models: [tag] };
    const show = { capabilities: ["completion", "tools"] };
    f.local[root + "/api/show"] = show;
    return { ...row, tag, show };
}

function answered(f, route) {
    const model = { providerID: route.providerID, id: route.modelID, variant: route.variant ?? "default" };
    f.rows[sessionPath] = {
        id: "ses_setup", metadata: { campMemberPlan: true, campScope: scope }, location: { directory },
        agent: "build", model, outcome: "succeeded", time: { created: f.now, idle: f.now + 3 },
    };
    const credentialID = f.rows["/api/integration"].find((i) => i.id === route.providerID)?.connections[0]?.id;
    f.rows[messagePath] = {
        id: "msg_answer", type: "assistant", agent: "build", model: { ...model }, credentialID,
        finish: "stop", time: { created: f.now + 1, completed: f.now + 2 }, cost: 0,
    };
    return { ok: true, route: { ...route }, sessionId: "ses_setup", messageId: "msg_answer" };
}

test("both ChatGPT sign-ins keep the selected speed and effort and verify the actual assistant", async () => {
    for (const endpoint of [codex, sharing]) {
        const f = fixture();
        const { provider } = subscription(f, fast, endpoint);
        if (endpoint === codex) provider.headers = { originator: "opencode", "chatgpt-account-id": "synthetic" };
        router(f);
        f.selected = Object.freeze({ providerId: "openai", modelId: fast, variant: "high" });
        f.saved = Object.freeze({ defaultModel: `openrouter/${free}`, effort: "low" });
        const route = await f.select();
        assert.ok(Object.isFrozen(route));
        assert.deepEqual({ ...route }, { providerID: "openai", modelID: fast, variant: "high", reason: "Your selected model and effort" });
        const plan = answered(f, route);
        assert.equal(await f.api.verifyAnswer(route, plan), false);
        assert.equal(await f.api.recheck({ ...route }), false);
        for (let n = 0; n < 3; n++) assert.equal(await f.api.recheck(route, plan.route), true);
        assert.equal(await f.api.verifyAnswer(route, plan), true);
        assert.equal(await f.api.verifyAnswer(route, plan), false);
        assert.deepEqual(f.requests.slice(-2).map((r) => r.path), [sessionPath, messagePath]);
        assert.ok(f.requests.every((r) => r.method === "GET" && r.body === null && r.options.server === "local" &&
            r.options.directory === directory && ["/api/model", "/api/provider", "/api/integration", sessionPath, messagePath].includes(r.path)));
        assert.deepEqual(f.probes, []);
    }
});

test("Fast High accepts the bundled priority body or service tier setting on either sign-in", async () => {
    for (const endpoint of [codex, sharing]) {
        for (const body of [true, false]) {
            const f = fixture();
            const { model } = fastHigh(f, endpoint, body);
            const route = await f.select();
            assert.ok(route);
            assert.deepEqual({ ...route }, {
                providerID: "openai", modelID: fast, variant: "high", reason: "Your selected model and effort",
            });
            assert.equal(await f.api.recheck(route), true);
            assert.equal(await f.api.verifyAnswer(route, answered(f, route)), true);
            if (body) delete model.settings;
            const next = await f.select();
            assert.ok(next);
            if (body) model.body.service_tier = "flex";
            else model.settings.serviceTier = "flex";
            assert.equal(await f.api.recheck(next), false);
            assert.equal(await f.api.verifyAnswer(next, answered(f, next)), false);
            assert.ok(f.requests.every((r) => r.method === "GET" && r.body === null && r.options.server === "local"));
            assert.deepEqual(f.probes, []);
        }
    }
});

test("Fast High rejects extra fields, conflicting overlays and mismatched routes without falling through", async () => {
    for (const change of [
        ({ model }) => { delete model.body; delete model.settings.serviceTier; },
        ({ model }) => { model.body = { service_tier: "ultrafast" }; },
        ({ model }) => { model.body = { service_tier: "priority", instructions: "extra" }; },
        ({ model }) => { model.body = { service_tier: "priority", store: false }; },
        ({ model }) => { model.body = { service_tier: "priority", tools: [] }; },
        ({ model }) => { model.body = { serviceTier: "priority" }; },
        ({ model }) => { model.body = { service_tier: "priority" }; model.settings.serviceTier = "flex"; },
        ({ model }) => { model.body = { service_tier: "priority" }; model.settings.serviceTier = "priority"; },
        ({ model }) => { model.settings.service_tier = "priority"; },
        ({ model }) => { model.settings.extraBody = { service_tier: "priority" }; },
        ({ model }) => { model.settings.extra = true; },
        ({ model }) => { model.settings.baseURL = sharing; },
        ({ model }) => { model.settings.baseURL = null; },
        ({ model }) => { model.modelID = "gpt-6.2-sol"; },
        ({ model }) => { model.canonical = "another"; },
        ({ model }) => { model.package = "@opencode/ai/providers/openai-compatible"; },
        ({ model }) => { model.experimental = { speed: { base: "gpt-6.2-sol", id: "fast", faster: true } }; },
        ({ model }) => { model.experimental = { speed: { base: model.modelID, id: "flex", faster: false } }; },
        ({ model }) => { model.experimental = { speed: { base: model.modelID, id: "fast", faster: "false" } }; },
        ({ provider }) => { provider.body = { service_tier: "priority" }; },
        ({ provider }) => { provider.settings.serviceTier = "flex"; },
        ({ provider }) => { provider.settings.baseURL = "https://example.invalid/v1"; },
        ({ provider, model }) => { model.settings.baseURL = provider.settings.baseURL = "https://example.invalid/v1"; },
        ({ provider, model }) => { model.package = provider.package; provider.package = "custom"; },
        ({ provider }) => { provider.canonical = "another"; },
        ({ high }) => { high.body = { service_tier: "priority" }; },
        ({ high }) => { high.body = { instructions: "extra" }; },
        ({ high }) => { high.settings.serviceTier = "flex"; },
        ({ high }) => { high.settings.reasoningEffort = "low"; },
        ({ high }) => { high.settings.include.push("extra"); },
        ({ connection }) => { connection.method = "key"; },
        ({ connection }) => { connection.status = { status: "needs_auth" }; },
        ({ model }) => { model.cost = [zero]; },
        ({ entry }) => { entry.paid = true; },
    ]) {
        for (const body of [true, false]) {
            const f = fixture();
            change(fastHigh(f, codex, body));
            router(f);
            assert.equal(await f.select({ allowedProviders: ["openai", "openrouter"] }), null, String(change));
            assert.deepEqual(f.requests.map((r) => [r.method, r.path]), [
                ["GET", "/api/integration"], ["GET", "/api/provider"], ["GET", "/api/model"],
            ]);
            assert.deepEqual(f.probes, []);
        }
    }
});

test("a priority body cannot authorize a different alias, provider or spending policy", async () => {
    for (const id of ["gpt-6.3-astra", "gpt-6.3-astra-ultrafast", "custom-fast"]) {
        const f = fixture();
        const { model } = subscription(f, id);
        model.modelID = "gpt-6.3-astra";
        delete model.settings;
        model.body = { service_tier: "priority" };
        assert.equal(await f.select({ pin: { providerID: "openai", modelID: id, variant: "high" } }), null);
    }
    const unknown = fixture();
    const { model } = subscription(unknown, "unlisted-fast");
    delete model.settings;
    model.body = { service_tier: "priority" };
    assert.equal(await unknown.select({ allowedProviders: ["openai"] }), null);
    const f = fixture();
    fastHigh(f, codex, true);
    for (const policy of [
        { offline: true }, { localOnly: true }, { freeOnly: true }, { allowedProviders: ["openrouter"] },
        { budget: { approved: true, allowPaid: false } },
    ]) assert.equal(await f.select(policy), null);
    const other = router(f);
    other.model.body = { service_tier: "priority" };
    assert.equal(await f.select({ pin: { providerID: "openrouter", modelID: free } }), null);
    assert.ok(f.requests.every((r) => r.method === "GET" && r.options.server === "local"));
    assert.deepEqual(f.probes, []);
});

test("eligible alternatives rank deterministically by preference, stability, capability and effort", async () => {
    const f = fixture();
    const first = subscription(f, "gpt-6.2-sol");
    const second = subscription(f, "gpt-6.3-astra");
    subscription(f);
    router(f);
    f.input.allowedProviders = ["openai", "openrouter"];
    const route = await f.select();
    assert.equal(route.modelID, second.model.id);
    assert.equal(route.variant, "max");
    f.rows["/api/model"].reverse();
    f.entries.reverse();
    assert.deepEqual(await f.select(), route);
    second.model.status = "beta";
    assert.equal((await f.select()).modelID, fast);
    f.saved.lead = "openai/" + first.model.id;
    assert.equal((await f.select()).modelID, first.model.id);
    assert.equal((await f.select({ freeOnly: true })).modelID, free);
    f.saved.defaultModel = "openai/" + first.model.id;
    f.saved.effort = "low";
    assert.equal((await f.select()).variant, "low");
    f.blocked = "openai";
    assert.equal(await f.select(), null);
});

test("an effort built into the Gemini model name satisfies only the matching pin", async () => {
    const f = fixture();
    const pin = { providerID: "google-agy-acp", modelID: "gemini-4-neon-high", variant: "high" };
    add(f, pin.providerID, pin.modelID, "", "acp", "oauth");
    const route = await f.select({ pin });
    assert.equal(route.modelID, pin.modelID);
    assert.equal(route.variant, null);
    assert.equal(await f.select({ pin: { ...pin, variant: "max" } }), null);
});

test("an explicit model, effort or provider restriction never falls through", async () => {
    const f = fixture();
    subscription(f);
    router(f);
    const pin = { providerID: "openai", modelID: fast, variant: "low" };
    assert.equal((await f.select({ pin })).variant, "low");
    for (const policy of [
        { pin: { ...pin, modelID: "gone" } }, { pin: { ...pin, variant: "xhigh" } },
        { pin: { ...pin, variant: "persistent" } }, { pin, freeOnly: true }, { pin, offline: true },
        { pin, localOnly: true }, { pin, allowedProviders: ["openrouter"] },
        { pin, budget: { approved: true, allowPaid: false } },
    ]) assert.equal(await f.select(policy), null);
    f.selected = { providerId: "openai", modelId: fast, variant: "high" };
    const route = await f.select();
    assert.equal(await f.api.recheck(route, { ...route, variant: "max" }), false);
    assert.equal(await f.api.recheck(route), false);
    const next = await f.select();
    f.selected.variant = "low";
    assert.equal(await f.api.recheck(next), false);
});

test("revoked active connections, missing access, aliases and unverified billing fail closed", async () => {
    for (const change of [
        (f) => { f.rows["/api/integration"] = []; },
        (f) => { f.rows["/api/integration"][0].connections = []; },
        (f) => { f.rows["/api/integration"][0].experimental = { status: { status: "needs_auth" } }; },
        (f, row) => { f.rows["/api/integration"][0].connections.unshift({ ...row.connection, status: { status: "needs_auth" } }); },
        (f, row) => { row.connection.method = "key"; },
        (f, row) => { row.connection.type = "env"; },
        (f, row) => { row.provider.activation = "disabled"; },
        (f, row) => { row.provider.experimental = { identity: "alternate" }; },
        (f, row) => { row.provider.settings.apiKey = "public"; },
        (f, row) => { row.model.settings.baseURL = "https://example.invalid/v1"; },
        (f, row) => { row.model.variants[1].settings.baseURL = "https://example.invalid/v1"; },
        (f, row) => { row.model.variants[1].headers = { "ChatGPT-Account-Id": "different" }; },
        (f, row) => { row.model.variants[1].settings.reasoningEffort = "low"; },
        (f, row) => { row.model.settings.serviceTier = "flex"; },
        (f, row) => { row.model.modelID = "gpt-6.2-sol"; },
        (f, row) => { row.model.body = { model: "different" }; },
        (f, row) => { row.model.package = "custom"; },
        (f, row) => { row.model.cost = [{ ...zero, output: 1 }]; },
        (f, row) => { delete row.model.cost; },
        (f, row) => { row.entry.paid = true; },
        (f, row) => { row.model.enabled = false; },
        (f, row) => { row.model.capabilities.tools = false; },
        (f, row) => { row.model.capabilities.structuredOutput = false; },
        (f, row) => { row.model.capabilities.output = ["image"]; },
        (f) => { f.entries = []; },
        (f) => { delete f.rows["/api/model"]; },
    ]) {
        const f = fixture();
        const row = subscription(f);
        f.selected = { providerId: "openai", modelId: fast, variant: "high" };
        change(f, row);
        assert.equal(await f.select({ budget: { approved: true, allowPaid: true } }), null, String(change));
    }
});

test("free routes need verified providers, fixed identities and zero cost across all tiers", async () => {
    const f = fixture();
    const row = router(f);
    f.input.allowedProviders = ["openrouter"];
    f.input.budget = { approved: true, allowPaid: false };
    assert.equal((await f.select()).modelID, free);
    for (const cost of [undefined, [], [{}], [zero, { ...zero, cache: { read: 1, write: 0 } }], [{ ...zero, output: 1 }]]) {
        row.model.cost = cost;
        assert.equal(await f.select(), null);
    }
    router(f, "openrouter/free");
    router(f, "unverified:free");
    assert.equal(await f.select(), null);
    const anon = add(f, "opencode", "big-pickle", "https://opencode.ai/inference/openai/v1", "openai-compatible");
    anon.provider.settings.apiKey = "public";
    f.input.allowedProviders = ["opencode"];
    assert.equal((await f.select()).modelID, "big-pickle");
    assert.ok(!f.requests.some((r) => r.path === limitsPath));
    anon.entry.free = false;
    assert.equal(await f.select(), null);
});

test("signed-out, offline and local-only planning check loopback inventory and tool support", async () => {
    const f = fixture();
    assert.equal(await f.select(), null);
    consoleModel(f);
    assert.equal(await f.select(), null);
    const row = local(f);
    f.input.allowedProviders = ["opencode", "ollama"];
    for (const policy of [{ offline: true }, { localOnly: true }]) {
        const route = await f.select(policy);
        assert.equal(route.providerID, "ollama");
        assert.equal(route.variant, null);
        assert.equal(await f.api.recheck(route), true);
        assert.equal(await f.api.verifyAnswer(route, answered(f, route)), true);
    }
    assert.ok(f.probes.every((r) => ["http://localhost:11434/api/tags", "http://localhost:11434/api/show"].includes(r.url)));
    assert.ok(!f.requests.some((r) => r.path === limitsPath));
    f.input.localOnly = true;
    const route = await f.select();
    row.tag.digest = "replacement";
    assert.equal(await f.api.recheck(route), false);
    row.show.capabilities = ["completion"];
    assert.equal(await f.select(), null);
    row.show.capabilities.push("tools");
    row.tag.remote_model = "remote";
    assert.equal(await f.select(), null);
    delete row.tag.remote_model;
    f.probes = [];
    for (const endpoint of ["https://example.invalid/v1", "http://localhost:11434@example.invalid/v1", "http://127.0.0.1:4477/v1"]) {
        row.provider.settings.baseURL = endpoint;
        assert.equal(await f.select(), null);
    }
    assert.deepEqual(f.probes, []);
});

test("LM Studio requires its own live model and configured address", async () => {
    const f = fixture();
    const base = "http://127.0.0.1:4000";
    add(f, "lmstudio", "studio", base + "/v1", "openai-compatible");
    f.onboarding.localAddresses = { lm: base };
    const row = { type: "llm", key: "studio", capabilities: { trained_for_tool_use: true } };
    f.local[base + "/api/v1/models"] = { models: [row] };
    assert.equal((await f.select()).modelID, "studio");
    row.key = "missing";
    assert.equal(await f.select(), null);
    row.key = "studio";
    row.capabilities.trained_for_tool_use = false;
    assert.equal(await f.select(), null);
});

test("Console budgets and Go window exhaustion are checked before reuse", async () => {
    const f = fixture();
    consoleModel(f, true);
    f.input.allowedProviders = ["opencode-go"];
    const limits = f.rows[limitsPath];
    for (const key of ["rolling", "weekly", "monthly"]) {
        const route = await f.select();
        assert.equal(route.providerID, "opencode-go");
        limits.go[key].limited = true;
        assert.equal(await f.api.recheck(route), false);
        limits.go[key].limited = false;
        limits.go[key].percent = 100;
        assert.equal(await f.select(), null);
        limits.go[key].percent = 30;
    }
    const route = await f.select();
    limits.workspace.id = "different";
    assert.equal(await f.api.recheck(route), false);
    delete limits.go;
    assert.equal(await f.select(), null);
    const g = fixture();
    consoleModel(g);
    g.input.allowedProviders = ["opencode"];
    const budget = { per: "set", coverage: "all", limit: 1, spent: 1, models: [] };
    g.rows[limitsPath].budgets.push(budget);
    assert.equal(await g.select(), null);
    budget.per = "model";
    budget.coverage = "models";
    budget.models.push({ providerID: "opencode", modelID: "big-pickle", spent: 0 });
    assert.equal((await g.select()).providerID, "opencode");
    budget.models[0].spent = 1;
    assert.equal(await g.select(), null);
    delete g.rows[limitsPath];
    assert.equal(await g.select(), null);
});

test("runtime usage failures bind to the affected account and honor retry-after", async () => {
    const f = fixture();
    const { connection } = subscription(f);
    f.input.allowedProviders = ["openai"];
    const start = { assistantMessageID: "msg_limit", model: { providerID: "openai", id: fast }, credentialID: connection.id };
    const route = await f.select();
    f.emit("session.step.started", start);
    f.emit("session.step.failed", { ...start, error: { type: "provider.chatgpt-limit", retryAfterMs: 500 } });
    assert.equal(await f.api.recheck(route), false);
    assert.equal(await f.select(), null);
    f.now += 500;
    assert.equal((await f.select()).modelID, fast);
    f.emit("session.step.started", start);
    f.emit("session.step.failed", { ...start, error: { type: "provider.chatgpt-workspace-limit" } });
    assert.equal(await f.select(), null);
    connection.id = "cred_other";
    assert.equal((await f.select()).modelID, fast);
});

test("an older concurrent completion cannot clear a newer failure, while a later successful step restores access", async () => {
    const f = fixture();
    const { connection } = subscription(f);
    subscription(f, "gpt-6.2-sol");
    f.input.allowedProviders = ["openai"];
    const start = (id) => f.emit("session.step.started", {
        assistantMessageID: id, credentialID: connection.id, model: { providerID: "openai", id: fast },
    });
    const end = (id) => f.emit("session.step.ended", { assistantMessageID: id, finish: "stop" });
    start("msg_prior");
    start("msg_over");
    f.emit("session.step.failed", { assistantMessageID: "msg_over", error: { type: "provider.quota" } });
    end("msg_prior");
    assert.equal(await f.select(), null);
    start("msg_new");
    end("msg_new");
    assert.equal((await f.select()).modelID, fast);
    start("msg_budget");
    f.emit("session.step.failed", { assistantMessageID: "msg_budget", error: { type: "provider.model-budget-limit" } });
    assert.equal((await f.select()).modelID, "gpt-6.2-sol");
    assert.equal(await f.select({ pin: { providerID: "openai", modelID: fast } }), null);
});

test("a pending recheck cannot authorize another request or accept an earlier reply", async () => {
    const f = fixture();
    subscription(f);
    f.selected = { providerId: "openai", modelId: fast, variant: "high" };
    const route = await f.select();
    const plan = answered(f, route);
    assert.equal(await f.api.recheck(route), true);
    const gate = Promise.withResolvers();
    f.onRead = (path) => path === "/api/model" ? gate.promise : undefined;
    const checking = f.api.recheck(route);
    assert.equal(await f.api.recheck(route), false);
    assert.equal(await f.api.verifyAnswer(route, plan), false);
    f.emit("integration.updated");
    gate.resolve();
    assert.equal(await checking, false);
    assert.equal(await f.api.verifyAnswer(route, plan), false);
});

test("only the correct teammate can use a separate folder and its catalog must be eligible independently", async () => {
    const f = fixture();
    const row = subscription(f);
    const folder = "C:\\Fixture\\Team\\Producer";
    f.team.members.push({ id: "producer", directory: folder, sessionId: "ses_producer" });
    f.selected = { providerId: "openai", modelId: fast, variant: "high" };
    assert.equal(await f.select({ directory: folder }), null);
    const route = await f.select({ memberId: "producer", directory: folder });
    assert.equal(await f.api.recheck(route), true);
    assert.ok(f.requests.every((r) => r.options.directory === folder));
    row.connection.method = "key";
    assert.equal(await f.api.recheck(route), false);
});

test("rechecks reject stale policy, account, budget, directory, scope and catalog observations", async () => {
    for (const change of [
        (f, row) => { row.connection.id = "cred_changed"; },
        (f, row) => { row.provider.headers = { "chatgpt-account-id": "different" }; },
        (f, row) => { row.connection.status = { status: "needs_auth" }; },
        (f, row) => { row.provider.settings.baseURL = sharing; },
        (f, row) => { row.model.variants = row.model.variants.filter((v) => v.id !== "max"); },
        (f) => { f.input.freeOnly = true; },
        (f) => { f.input.allowedProviders = ["openrouter"]; },
        (f) => { f.now = f.input.budget.expiresAt; },
        (f) => { f.team.scope = "another-profile"; },
        (f) => { f.team.members[0].sessionId = "ses_other"; },
        (f) => { f.team.members = []; },
        (f) => { f.location = "/fixture/another"; },
        (f) => { f.workspace = "another"; },
        (f) => { f.server = "remote"; },
        (f) => { f.serverAPI.IsLive = () => false; },
        (f) => { f.emit("disposed"); },
        (f) => { f.onRead = () => f.emit("provider.updated"); },
    ]) {
        const f = fixture();
        const row = subscription(f);
        router(f);
        f.team.members.push({ id: "test", sessionId: "ses_existing", directory: "/fixture/member" });
        f.input.memberId = "test";
        f.input.allowedProviders = ["openai", "openrouter"];
        f.input.budget = { approved: true, expiresAt: 1200, allowPaid: true };
        const route = await f.select();
        assert.equal(route.modelID, fast);
        change(f, row);
        assert.equal(await f.api.recheck(route), false, String(change));
        assert.equal(await f.api.recheck(route), false);
    }
});

test("invalid inputs and a changed scope during reads cannot yield a route", async () => {
    const f = fixture();
    subscription(f);
    f.input.allowedProviders = ["openai"];
    for (const policy of [
        { directory: "/fixture/another" }, { scope: "old" }, { memberId: "missing" }, { signal: { aborted: true } },
        { budget: { approved: false } }, { budget: { approved: true, allowPaid: true, maxWorkerRuns: 0 } },
        { budget: { approved: true, allowPaid: true, maxWorkerRuns: 1 }, operation: { run: 2 } },
        { isCurrent: () => false }, { localOnly: "no" },
    ]) assert.equal(await f.select(policy), null);
    assert.deepEqual(f.requests, []);
    f.onRead = () => { f.team.scope = "changed"; };
    assert.equal(await f.select(), null);
});

test("session and assistant evidence are mandatory even when the proposed model matches", async () => {
    for (const change of [
        (s, a) => { a.model.providerID = "openrouter"; },
        (s, a) => { a.model.id = "gpt-6.3-astra"; },
        (s, a) => { a.model.variant = "high"; },
        (s, a) => { a.credentialID = "cred_other"; },
        (s, a) => { delete a.credentialID; },
        (s, a) => { a.id = "msg_other"; },
        (s, a) => { a.type = "user"; },
        (s, a) => { a.finish = "length"; },
        (s, a) => { a.cost = 0.01; },
        (s, a) => { a.error = { type: "provider.quota" }; },
        (s, a) => { delete a.time.completed; },
        (s) => { s.model.id = "other"; },
        (s) => { s.time.created = 1; },
        (s) => { s.metadata.campScope = "other"; },
        (s) => { s.parentID = "ses_other"; },
        (s) => { s.location.directory = "/other"; },
        (s) => { s.outcome = "failed"; },
        (s, a, f) => { f.onRead = () => f.emit("credential.switched"); },
        (s, a, f) => { delete f.rows[messagePath]; },
    ]) {
        const f = fixture();
        subscription(f);
        const route = await f.select({ allowedProviders: ["openai"] });
        assert.equal(await f.api.recheck(route), true);
        const plan = answered(f, route);
        change(f.rows[sessionPath], f.rows[messagePath], f);
        assert.equal(await f.api.verifyAnswer(route, plan), false, String(change));
    }
});

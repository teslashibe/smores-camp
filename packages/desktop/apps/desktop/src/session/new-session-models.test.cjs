const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const os = require("node:os");

function fixture(saved = { defaultModel: "provider/model/path", effort: "high" }, tabs = [], options = {}) {
    const f = { picks: [], dialogs: [], errors: [], tabs, saved, ...options };
    const models = [{ providerId: "provider", modelId: "model/path", free: true }, { providerId: "fallback", modelId: "other", free: true }];
    const changes = {};
    const signal = (name) => ({ Connect: (fn) => { changes[name] = fn; } });
    const jobs = [];
    const task = { defer(fn) { jobs.push(fn()); }, spawn(fn) { jobs.push(fn()); } };
    const services = {
        I18n: { T: (key, args) => args?.name || key },
        Store: { Value: () => ({ Get: () => f.saved, Changed: signal("squad") }) },
        Menu: { OpenAsync: async ({ items }) => items[0].id },
        Process: { RunAsync: (request) => f.run?.(request) },
        Toast: { Error: (...args) => f.errors.push(args) },
        App: { Route: () => ({ kind: f.tabs[0].kind }), RouteChanged: signal("route") },
        Server: { IsLive: () => !f.offline, OnEvent: signal, Connected: signal("up"),
            RequestAsync: f.request || (async () => ({ ok: true, json: { data: f.def || { providerID: "fallback", id: "other" } } })) },
        Models: { List: () => models, Changed: signal("models") },
        Tabs: { List: () => f.tabs, Changed: signal("tabs") },
        Composer: { Active: () => true, PickerChanged: signal("picker"), Text: () => "", Model: () => f.current, SetModel(...args) { f.picks.push(args); } },
        Dialog: { async SelectAsync(spec) { f.dialogs.push(spec); return f.choose(spec); } },
    };
    function load(name) {
        if (name === "./providers") return { ALL_ACCOUNTS: [], OPENROUTER_FREE_MODELS: [] };
        if (!["./squad", "./config", "./model_variants", "view_settings_models"].includes(name)) return {};
        const mod = {};
        const file = path.resolve(__dirname, "../../../../plugins/smore-openwork", name + ".js");
        const extra = name === "view_settings_models" ? "\nmodule.exports.choose = choose;" : "";
        vm.compileFunction(fs.readFileSync(file, "utf8") + extra, ["require", "module", "task"])(load, mod, task);
        return mod.exports;
    }
    const settings = load("view_settings_models");
    const camp = {
        ctx: { GetService: (name) => services[name], Disposing: signal("dispose") },
        squad: { read: () => f.saved, update: (patch) => Object.assign(f.saved, patch) },
        readOnboarding: () => ({}), actions: { bump() {} },
    };
    f.models = models;
    f.server = services.Server;
    f.current = models[0];
    settings.sessionModels(camp);
    f.save = (field, value) => settings.choose(camp, {
        field, current: f.saved[field], options: [{ value, label: value }],
    });
    f.fire = async (name, event) => { changes[name](event); await Promise.all(jobs.splice(0)); };
    f.draft = async (id) => {
        f.tabs = [{ kind: "draft", active: true, id }];
        await f.fire("tabs");
    };
    return f;
}

test("fresh drafts inherit model and effort once, regardless of the previous chat", async () => {
    const f = fixture();
    await f.draft("one");
    f.current = { providerId: "fallback", modelId: "other", variant: "low" };
    await f.fire("models");
    await f.fire("route");
    assert.deepEqual(f.picks, [["provider", "model/path", "high"]]);
    await f.draft("two");
    assert.deepEqual(f.picks[1], f.picks[0]);
    f.saved = { defaultModel: "", effort: "medium" };
    await f.draft("three");
    assert.deepEqual(f.picks[2], ["fallback", "other", "medium"]);
});

test("quota choices only affect the failing chat and expire on navigation", async () => {
    const f = fixture();
    f.tabs = [{ active: true, id: "a", kind: "session", sessionId: "s", server: "local" }];
    const event = { serverId: "local", data: { sessionID: "s", error: { type: "provider.quota" } } };
    f.choose = (spec) => spec.options[0].value;
    await f.fire("session.step.failed", event);
    assert.deepEqual(f.picks, [["fallback", "other"]]);
    assert.match(f.dialogs[0].body, /only|this chat/);
    assert.equal(f.dialogs[0].options.length, 1);
    f.choose = () => { f.tabs = []; return "fallback/other"; };
    await f.fire("session.step.failed", event);
    assert.equal(f.picks.length, 1);
    await f.draft("fresh");
    assert.deepEqual(f.picks[1], ["provider", "model/path", "high"]);
});

function configWriter(home) {
    return ({ program, args, stdin }) => {
        assert.equal(program, "openwork-python");
        return { ok: true, stdout: execFileSync("python3", args, {
            input: stdin, encoding: "utf8", env: { PATH: process.env.PATH, SMORE_OPENWORK_MIGRATION_HOME: home },
        }) };
    };
}

test("startup migrates a saved default once and a matching new window leaves it alone", async (t) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "camp-upgrade-"));
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    const file = path.join(home, ".config/opencode/opencode.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ theme: "dark" }));
    const saved = { defaultModel: "provider/model/path", effort: "high" };
    const writes = [];
    const run = request => {
        writes.push(JSON.parse(request.stdin));
        return configWriter(home)(request);
    };
    const f = fixture(saved, [], { run });
    await f.fire("up");
    await f.fire("models");
    await f.fire("up");
    const model = { providerID: "provider", model: "model/path", variant: "high" };
    assert.deepEqual(writes, [model]);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { theme: "dark", model });
    const next = fixture(saved, [{ active: true, id: "first", kind: "draft" }], {
        run, def: { providerID: "provider", id: "model/path", variant: "high" },
    });
    await next.fire("route");
    assert.deepEqual(writes, [model]);
    assert.deepEqual(next.picks, [["provider", "model/path", "high"]]);
});

test("connect migrates just the saved effort and skips missing or unavailable preferences", async () => {
    const writes = [];
    const run = ({ stdin }) => {
        writes.push(JSON.parse(stdin));
        return { ok: true, stdout: JSON.stringify({ ok: true, changed: true }) };
    };
    const f = fixture({ effort: "medium" }, [], { run, offline: true });
    await f.fire("models");
    assert.deepEqual(writes, []);
    f.offline = false;
    await f.fire("up");
    await fixture({}, [], { run }).fire("up");
    await fixture({ defaultModel: "missing/model", effort: "high" }, [], { run }).fire("up");
    assert.deepEqual(writes, [{ providerID: "fallback", model: "other", variant: "medium" }]);
});

test("top tabs and new windows ignore a late host fallback but respect a manual picker change", async () => {
    for (const id of ["top-tab", "new-window"]) {
        let finish;
        const request = () => new Promise(resolve => {
            finish = () => resolve({ ok: true, json: { data: { providerID: "fallback", id: "other" } } });
        });
        const tabs = id === "new-window" ? [{ active: true, kind: "draft", id }] : [];
        const f = fixture({}, tabs, { request });
        const opening = tabs.length ? f.fire("route") : f.draft(id);
        f.current = { ...f.models[1], variant: "low" };
        f.saved = { defaultModel: "provider/model/path", effort: "high" };
        finish();
        await opening;
        assert.deepEqual(f.picks, [["provider", "model/path", "high"]]);
        f.saved = {};
        const manual = f.draft(id + "-manual");
        await f.fire("picker", "model");
        f.current = { ...f.models[0], variant: "medium" };
        await f.fire("picker");
        finish();
        await manual;
        assert.equal(f.picks.length, 1);
    }
});

test("Settings persists the exact model and effort for existing and newly opened windows", async (t) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "camp-draft-"));
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    const saved = { defaultModel: "fallback/other", effort: "low", count: "3" };
    const settings = fixture(saved);
    const existing = fixture(saved);
    settings.run = configWriter(home);
    await Promise.all([settings.save("defaultModel", "provider/model/path"), settings.save("effort", "high")]);
    assert.deepEqual(settings.errors, []);
    assert.deepEqual(settings.picks, []);
    assert.deepEqual(saved, { defaultModel: "provider/model/path", effort: "high", count: "3" });
    const file = path.join(home, ".config/opencode/opencode.json");
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).model, { providerID: "provider", model: "model/path", variant: "high" });
    await existing.draft("new-tab");
    const next = fixture(saved, [{ kind: "draft", active: true, id: "first" }]);
    await next.fire("route");
    assert.deepEqual(existing.picks, [["provider", "model/path", "high"]]);
    assert.deepEqual(next.picks, existing.picks);
    settings.run = () => ({ ok: false });
    await settings.save("defaultModel", "fallback/other");
    assert.equal(settings.errors.length, 1);
    assert.deepEqual(saved, { defaultModel: "provider/model/path", effort: "high", count: "3" });
});

test("a partial catalog cannot claim a draft for its first model", async () => {
    const f = fixture();
    const expected = f.models.shift();
    f.current = { ...f.models[0], variant: "high" };
    await f.draft("loading");
    await f.fire("up");
    assert.deepEqual(f.picks, []);
    f.models.push(expected);
    await f.fire("models");
    assert.deepEqual(f.picks, [["provider", "model/path", "high"]]);
    f.current = f.models[0];
    await f.fire("squad");
    assert.equal(f.picks.length, 1);
});

test("manual picker choices survive a late catalog refresh", async () => {
    const f = fixture();
    const expected = f.models.shift();
    f.current = f.models[0];
    await f.draft("waiting");
    await f.fire("picker", "effort");
    f.current = { ...f.models[0], variant: "low" };
    await f.fire("picker");
    f.models.push(expected);
    await f.fire("models");
    assert.deepEqual(f.picks, []);
});

test("a preference arriving during a server read wins while navigation invalidates the response", async () => {
    const f = fixture({ defaultModel: "", effort: "low" });
    let finish;
    f.server.RequestAsync = (method, url) => {
        assert.equal(method, "GET");
        assert.equal(url, "/api/model/default");
        return new Promise(resolve => { finish = () => resolve({ ok: true, json: { data: { providerID: "fallback", id: "other" } } }); });
    };
    const opening = f.draft("loading");
    f.saved = { defaultModel: "provider/model/path", effort: "medium" };
    finish();
    await opening;
    assert.deepEqual(f.picks, [["provider", "model/path", "medium"]]);
    f.saved.defaultModel = "";
    const leaving = f.draft("leaving");
    f.tabs = [{ kind: "session", active: true, id: "chat" }];
    finish();
    await leaving;
    assert.equal(f.picks.length, 1);
});

test("File and Command-N call the top-tab action even with sidebar sessions hidden", () => {
    const menu = fs.readFileSync(path.join(__dirname, "../shell/menus/menubar.rs"), "utf8");
    const file = menu.split("fn file()")[1].split("File/NewWindow")[0];
    assert.match(file, /MenuItem::with_action\(t!\("desktop.menu.newSession"\), new_session\)\.id\("File\/NewSession"\)/);
    assert.match(file, /Bind::TabNew,\s*"mod\+n"/);
    assert.doesNotMatch(file, /keys_first/);
    const action = menu.split("fn new_session(")[1].split("\n}")[0];
    assert.match(action, /s\.new_session\(tx\)/);
    assert.doesNotMatch(action, /sidebar|open_home|sessions_in_reach/);
    assert.match(action, /s\.apply_draft_default\(true\)/);
});

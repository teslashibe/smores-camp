const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");

function fixture() {
    const f = { picks: [], dialogs: [], tabs: [], saved: { defaultModel: "provider/model/path", effort: "high" } };
    const models = [{ providerId: "provider", modelId: "model/path", free: true }, { providerId: "fallback", modelId: "other", free: true }];
    const changes = {};
    const signal = (name) => ({ Connect: (fn) => { changes[name] = fn; } });
    const jobs = [];
    const task = { defer(fn) { jobs.push(fn()); }, spawn(fn) { jobs.push(fn()); } };
    const services = {
        I18n: { T: (_, args) => args.name },
        App: { Route: () => ({ kind: f.tabs[0].kind }), RouteChanged: signal("route") },
        Server: { IsLive: () => true, OnEvent: signal, Connected: signal("up"),
            RequestAsync: async () => ({ ok: true, json: { data: { providerID: "fallback", id: "other" } } }) },
        Models: { List: () => models, Changed: signal("models") },
        Tabs: { List: () => f.tabs, Changed: signal("tabs") },
        Composer: { Active: () => true, Model: () => f.current, SetModel(...args) { f.picks.push(args); } },
        Dialog: { async SelectAsync(spec) { f.dialogs.push(spec); return f.choose(spec); } },
    };
    function load(name) {
        if (name === "./providers") return { ALL_ACCOUNTS: [], OPENROUTER_FREE_MODELS: [] };
        if (!["./squad", "view_settings_models"].includes(name)) return {};
        const mod = {};
        const file = path.resolve(__dirname, "../../../../plugins/smore-openwork", name + ".js");
        vm.compileFunction(fs.readFileSync(file, "utf8"), ["require", "module", "task"])(load, mod, task);
        return mod.exports;
    }
    load("view_settings_models").sessionModels({
        ctx: { GetService: (name) => services[name], Disposing: signal("dispose") },
        squad: { read: () => f.saved }, readOnboarding: () => ({}),
    });
    f.fire = async (name, event) => { changes[name](event); await Promise.all(jobs.splice(0)); };
    f.draft = async (id) => {
        f.tabs = [{ kind: "draft", active: true, id }];
        await f.fire("tabs");
    };
    f.current = models[0];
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

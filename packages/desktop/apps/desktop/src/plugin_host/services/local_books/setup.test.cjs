const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const plugin = path.resolve(__dirname, "../../../../../../plugins/smore-openwork");
const id = () => randomUUID().replaceAll("-", "");
const signal = () => {
    const listeners = [];
    return { Connect: (fn) => listeners.push(fn), Fire: () => listeners.forEach((fn) => fn()), Version() {} };
};

function windowFixture(rows = []) {
    const calls = [], prompts = [], choices = [], alerts = [], logs = [], views = [], commands = [], slots = [];
    let context = "local";
    const member = { preset: "penny", sessionId: "penny-1", dir: "/synthetic" };
    const host = {
        RecoverLegacyAsync() { return { status: "ok", recovery: "clean" }; },
        ListBusinessesAsync() { return { status: "ok", businesses: rows.slice() }; },
        CreateBusinessAsync({ name }) {
            const business = id();
            rows.push({ name, business });
            return { status: "ok", business };
        },
        OpenAsync({ business }) {
            return { status: "ok", business, scope: id(), revision: 1, grantState: "active" };
        },
    };
    const services = {
        LocalBooks: new Proxy(host, { get(target, key) {
            return (request) => {
                calls.push(key);
                return target[key](request);
            };
        } }),
        Server: { IsLocal: () => true },
        System: { RandomId: randomUUID },
        Dialog: {
            AlertAsync: (message) => alerts.push(message),
            PromptAsync: () => prompts.shift(),
            SelectAsync(view) { views.push(view); return choices.shift(); },
        },
    };
    const ctx = {
        GetService: (name) => services[name], Disposing: signal(), CreateSignal: signal,
        AddCommand: (cmd) => commands.push(cmd), AddSlot: (slot) => slots.push(slot),
    };
    const camp = { ctx, team: { changed: signal(), read: () => ({ members: [member] }), roster: { read: () => ({ scope: context }) } } };
    const load = (name) => {
        const mod = {};
        vm.compileFunction(readFileSync(path.join(plugin, name + ".js"), "utf8"),
            ["module", "task", "console", "require"])(mod, { spawn: (fn) => fn() }, { error: (line) => logs.push(line) },
            (dep) => dep === "./kit" ? { begin() {}, button: (props) => props } : load(dep));
        return mod.exports;
    };
    const setup = load("penny_setup");
    load("penny_local").install(camp, { penny_setup: setup });
    setup.installLocal(camp);
    return { camp, host, calls, prompts, choices, alerts, logs, views, commands, slots, member,
        switchScope(scope) { context = scope; camp.team.changed.Fire(); } };
}

test("header, settings and slash command open the same window's protected business", async () => {
    const f = windowFixture();
    assert.deepEqual(f.calls, []);
    const commands = f.commands.filter((cmd) => cmd.id === "penny-books");
    assert.equal(commands.length, 1);
    assert.equal(commands[0].slash.name, "penny-books");
    assert.equal(f.slots.length, 1);
    const header = f.slots[0].render({ Handler: (fn) => fn }, { sessionId: f.member.sessionId, directory: f.member.dir });
    f.prompts.push("Synthetic One");
    await header.onPress();
    assert.deepEqual(f.calls, ["RecoverLegacyAsync", "ListBusinessesAsync", "CreateBusinessAsync", "OpenAsync"]);
    const selected = f.camp.pennyLocal.active();
    assert.equal(f.views.at(-1).title, "Books for Synthetic One");
    await f.camp.pennyBooks.open();
    assert.equal(f.camp.pennyBooks.read().active, selected.business);
    assert.notEqual(f.camp.pennyLocal.active().scope, selected.scope);
    await commands[0].run();
    assert.equal(f.camp.pennyBooks.read().active, selected.business);
    assert.equal(f.calls.filter((call) => call === "OpenAsync").length, 3);
    assert.deepEqual(f.alerts, []);
});

test("two windows retain independent selections even with identical business names", async () => {
    const rows = [1, 2].map(() => ({ name: "Synthetic", business: id() }));
    const first = windowFixture(rows), second = windowFixture(rows);
    first.choices.push(rows[0].business);
    second.choices.push(rows[1].business);
    await Promise.all([first.camp.pennyBooks.open(), second.camp.pennyBooks.open()]);
    const keep = second.camp.pennyLocal.active();
    assert.equal(keep.business, rows[1].business);
    assert.equal(first.camp.pennyLocal.active().business, rows[0].business);
    first.choices.push("business", "+");
    first.prompts.push("Synthetic Three");
    await first.camp.pennyBooks.open();
    assert.equal(first.camp.pennyLocal.active().business, rows[2].business);
    first.camp.ctx.Disposing.Fire();
    assert.equal(first.camp.pennyLocal.active(), null);
    assert.deepEqual(second.camp.pennyLocal.active(), keep);
    assert.deepEqual([...first.alerts, ...second.alerts], []);
});

test("inventory failures stop setup with safe diagnostics and cancellation stays quiet", async () => {
    for (const [status, recovery, match] of [
        ["locked", null, /unlock/i], ["denied", null, /entitlements/i],
        ["unavailable", null, /profile/i], ["incomplete", "pending", /resume/i],
        ["ok", "quarantined", /recovery review/i], ["cancelled", null, null],
    ]) {
        const f = windowFixture();
        f.host.RecoverLegacyAsync = () => ({ status, recovery, ticket: id(), businesses: [], private: "private-marker" });
        await f.camp.pennyBooks.open();
        assert.deepEqual(f.calls, ["RecoverLegacyAsync"]);
        assert.equal(f.camp.pennyLocal.active(), null);
        assert.equal(f.alerts.length, match ? 1 : 0);
        assert.equal(f.logs.length, f.alerts.length);
        if (match) {
            assert.match(f.alerts[0].body, match);
            assert.equal(f.logs[0], "Penny Books inventory: " + (recovery || status));
        }
    }
});

test("a failed vault acquisition is actionable and a clean retry opens books", async () => {
    const f = windowFixture();
    const inventory = f.host.RecoverLegacyAsync;
    f.host.RecoverLegacyAsync = () => { throw Error("denied"); };
    await f.camp.pennyBooks.open();
    assert.match(f.alerts[0].body, /entitlements/);
    f.host.RecoverLegacyAsync = inventory;
    f.prompts.push("Synthetic");
    await f.camp.pennyBooks.open();
    assert.equal(f.camp.pennyBooks.read().business.name, "Synthetic");
});

test("discard late open replies after a context change or disposal", async () => {
    for (const dispose of [false, true]) {
        const f = windowFixture();
        f.prompts.push("Synthetic");
        const original = f.host.OpenAsync;
        const started = Promise.withResolvers(), late = Promise.withResolvers();
        f.host.OpenAsync = (request) => { started.resolve(request); return late.promise; };
        const open = f.camp.pennyBooks.open();
        const request = await started.promise;
        if (dispose) f.camp.ctx.Disposing.Fire();
        else f.switchScope("another");
        late.resolve(original(request));
        await open;
        assert.equal(f.camp.pennyLocal.active(), null);
        assert.equal(f.camp.pennyBooks.read().business, null);
        assert.deepEqual(f.views, []);
        assert.deepEqual(f.logs, []);
    }
});

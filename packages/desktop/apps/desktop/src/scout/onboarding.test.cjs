const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function fixture(values = new Map()) {
    const member = { id: "scout", preset: "scout", sessionId: "owner", dir: "/synthetic", directory: "/synthetic", ready: true };
    const f = { member, version: "one", account: "first@example.invalid", admissions: [], toasts: [], exit: 0 };
    const signal = () => {
        const listeners = new Set();
        return {
            Connect(fn) { listeners.add(fn); return { Disconnect: () => listeners.delete(fn) }; },
            Fire(...args) { for (const fn of listeners) fn(...args); },
        };
    };
    function store(key, initial) {
        if (!values.has(key)) values.set(key, initial);
        return { Get: () => values.get(key), Set: (value) => values.set(key, value), Changed: signal() };
    }
    const services = {
        Store: { Value: store, Memory: store },
        App: { Platform: "macos", Channel: "dev", Route: () => null },
        Server: { IsLocal: () => true, IsLive: () => true, CanWrite: () => true, Connected: signal(), OnEvent: signal,
            RequestAsync: async () => ({ ok: true, json: { data: [{ name: "camp-scout-google", status: { status: "connected" } }] } }) },
        Process: { Spawn(options) {
            f.spawn = options;
            const Output = signal();
            return { Output, WaitAsync: async () => {
                if (f.exit === 3) Output.Fire("stdout", '["contacts","documents"]');
                return { code: f.exit };
            } };
        } },
        Toast: { Info: (message) => f.toasts.push(message) },
        I18n: { Has: () => false }, Sessions: {}, Composer: {}, Popover: { IsOpen: () => false },
    };
    const tasks = [];
    const task = { defer() {}, spawn(fn) { tasks.push(fn()); }, delay: () => 1, wait: async () => {} };
    const status = () => ({ scope: "scope", ready: f.ready, authorized: f.ready, version: f.version, account: f.account, capabilities: ["inbox"] });
    const access = { changed: signal(), configure: async () => { f.ready = true; return true; },
        connection: async () => ({ command: ["synthetic"], environment: {} }), status: async () => status(), state: status };
    const camp = {
        state: {}, changed: signal(), readOnboarding: () => ({ googleGuide: "closed" }),
        ctx: { GetService: (name) => services[name], Disposing: signal(), CreateSignal: signal, AddCommand() {}, AddPopover() {} },
        team: { changed: signal(), read: () => ({ members: [member] }), roster: {
            scope: () => "scope", read: () => ({ members: [member], available: true, scope: "scope" }),
        } },
        jobs: { admit: async (request) => {
            f.admissions.push(request);
            return { id: "card", attemptId: "attempt", childSessionId: "child" };
        } },
    };
    const load = (name) => {
        if (name === "./camp_google_access") return { install: () => access };
        if (name === "./kit") return { init() {} };
        if (name === "@opencode/ui") return {};
        const mod = {};
        const file = path.resolve(__dirname, "../../../../plugins/smore-openwork", name + ".js");
        vm.compileFunction(fs.readFileSync(file, "utf8"), ["module", "task", "require"])(mod, task, load);
        return mod.exports;
    };
    const google = load("camp_google");
    google.install(camp);
    const clock = { now: () => new Date(2026, 11, 28, 12).getTime() };
    load("camp_routines").install(camp, clock);
    load("scout_routines").install(camp, clock);
    f.connect = async () => {
        await new Promise((resolve) => setImmediate(resolve));
        google.connect(camp);
        while (tasks.length) await tasks.shift();
    };
    f.camp = camp;
    return f;
}

test("Scout requests expanded consent and admits one initial read across reconnects and restarts", async () => {
    const values = new Map();
    const f = fixture(values);
    await f.connect();
    assert.equal(f.spawn.env.CAMP_GOOGLE_SCOUT, "1");
    assert.equal(f.camp.state.google, "ready");
    assert.equal(f.admissions.length, 1);
    assert.equal(f.admissions[0].operation.routineId, "scout-brief");
    assert.equal(f.admissions[0].operation.mode, "deterministic");
    const status = await f.camp.routines.status("scout", "scout-brief");
    assert.equal(Object.values(status.state.sources)[0].last.childSessionId, "child");
    f.version = "two";
    await f.connect();
    assert.equal(f.admissions.length, 1);
    const reopened = fixture(values);
    reopened.version = "three";
    await reopened.connect();
    assert.equal(reopened.admissions.length, 0);
    reopened.account = "second@example.invalid";
    await reopened.connect();
    assert.equal(reopened.admissions.length, 1);
});

test("partial consent explains what is missing and a pause survives connection", async () => {
    const f = fixture();
    f.exit = 3;
    await f.connect();
    assert.match(f.toasts[0], /Contacts, Docs/);
    assert.equal(f.admissions.length, 0);
    f.exit = 0;
    await f.camp.routines.configure("scout", "scout-brief", false);
    await f.connect();
    assert.equal(f.camp.state.google, "ready");
    assert.equal(f.admissions.length, 0);
});

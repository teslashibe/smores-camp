const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const fixture = require("./fixtures/penny-local/contract.json");
const spec = require("../../packages/desktop/crates/opencode-plugin-spec/contract.json");
const plugin = path.resolve(__dirname, "../../packages/desktop/plugins/smore-openwork");
const loaded = {};
vm.compileFunction(readFileSync(path.join(plugin, "penny_local.js"), "utf8"), ["module", "task"])(loaded, {
    spawn: (run) => run(),
});
const local = loaded.exports;
const initial = fixture.flow.slice(0, 5);
const reviewed = fixture.flow.find((row) => row.method === "Review" && !row.input.check);
const source = fixture.flow.find((row) => row.method === "ImportPreview");

function bridge(answer) {
    const calls = [];
    const host = Object.fromEntries(Object.keys(fixture.methods).map((method) => [method + "Async", (input) => {
        calls.push({ method, input });
        return answer(method, input, calls.length - 1);
    }]));
    const books = local.adapter({
        GetService(name) {
            if (name === "LocalBooks") return host;
            if (name === "System") return { RandomId: randomUUID };
            throw Error("Unexpected service");
        },
    });
    return { books, calls };
}

function reply(row) {
    if (row.revision && row.reply.status === "ok") return { scope: fixture.scope, ...row.reply };
    return row.reply;
}

function invoke(books, row) {
    if (row.revision || row.method === "Grant") return books[row.method](books.active(), row.input);
    return books[row.method](row.input);
}

async function opened(answer) {
    const device = bridge((method, input, index) => index < initial.length ? reply(initial[index]) : answer(method, input));
    for (const row of initial) assert.equal((await invoke(device.books, row)).status, "ok");
    return device;
}

test("the public contract pins every request, reply, enum and desktop capability", () => {
    const service = spec.services.find((s) => s.name === fixture.service);
    assert.equal(spec.contract, fixture.contract);
    assert.equal(service.since, fixture.contract);
    assert.equal(service.capability, "secrets");
    assert.equal(service.tier, "bundled");
    assert.deepEqual(service.halves, ["window"]);
    assert.deepEqual(service.platforms, ["desktop"]);
    assert.deepEqual(service.members.map((m) => [m.name, m.sig, m.yields]), Object.entries(fixture.methods)
        .map(([method, type]) => [method + "Async", `(request: ${type}) -> BookReply`, true]));
    for (const [type, fields] of Object.entries(fixture.records)) {
        const row = spec.types.find((t) => t.name === type);
        assert.deepEqual([...(row.extends || []), ...row.fields.map((f) => f.name + ":" + f.type)], fields, type);
    }
    for (const [name, values] of Object.entries({ BookStatus: fixture.status, ...fixture.enums })) {
        assert.deepEqual(spec.enums.find((e) => e.name === name).values.map((v) => v.value), values, name);
    }
});

test("the signed-out adapter runs the complete fixture, with fresh operation IDs and exact revisions", async () => {
    const { books, calls } = bridge((method, input, index) => reply(fixture.flow[index]));
    assert.equal(books.active(), null);
    const ids = new Set();
    for (const row of fixture.flow) {
        const result = await invoke(books, row);
        assert.equal(result.status, row.reply.status, row.method);
        const { method, input } = calls.at(-1);
        assert.equal(method, row.method);
        const { operationId, ...rest } = input;
        assert.match(operationId, /^[0-9a-f]{32}$/);
        assert.ok(!ids.has(operationId));
        ids.add(operationId);
        assert.deepEqual(rest, row.revision ? { ...row.input, scope: fixture.scope, revision: row.revision } : row.input);
        if (row.method === "Capabilities") assert.deepEqual(result.direct, []);
        if (row.method === "ImportPreview") assert.equal(result.selection, fixture.source);
        if (row.method === "Review" && row.input.check) {
            assert.deepEqual(result, { status: "ok", revision: row.revision, scope: fixture.scope, count: 1 });
        } else if (row.method === "Review") assert.deepEqual(result.entries, row.reply.entries);
        if (row.method === "Evidence") {
            assert.deepEqual(result, { status: "ok", scope: fixture.scope, revision: row.revision, ...row.reply.attestation });
        }
        if (row.method === "Delete" && result.status === "denied") assert.equal(books.active().business, fixture.business);
    }
    assert.equal(ids.size, fixture.flow.length);
    assert.equal(books.active(), null);
});

test("recovery holds all other operations through quarantine, cancellation and pending retirement", async () => {
    const { books, calls } = bridge((method, input, index) => reply(fixture.recovery[index]));
    for (const row of fixture.recovery) {
        const result = await invoke(books, row);
        assert.equal(result.status, row.reply.status);
        assert.equal(result.recovery, row.reply.recovery);
        assert.equal(calls.at(-1).input.ticket, row.ticket);
        assert.ok(!("ticket" in result));
        if (result.recovery === "clean") continue;
        assert.equal((await books.ListBusinesses()).status, "incomplete");
        assert.equal((await books.CreateBusiness({ name: "Synthetic" })).status, "incomplete");
        assert.equal((await books.Open({ business: fixture.business })).status, "incomplete");
        assert.equal((await books.RecoverLegacy({ action: "import" })).status, "denied");
        if (result.recovery === "pending") assert.equal((await books.RecoverLegacy({ action: "remove" })).status, "stale");
    }
    assert.equal(calls.length, fixture.recovery.length);
});

test("switch, pause, revoke and disposal suppress a late private review", async () => {
    for (const event of [...fixture.interruption, null]) {
        const pending = Promise.withResolvers();
        const { books } = await opened((method) => method === "Review" ? pending.promise : event.reply);
        const original = books.active();
        const read = books.Review(original, fixture.work);
        if (event) assert.equal((await invoke(books, event)).status, event.reply.status);
        else books.dispose();
        pending.resolve({ ...reply(reviewed), revision: 1 });
        assert.deepEqual(await read, { status: event ? "stale" : "cancelled" });
        if (event?.method === "Open") {
            assert.equal(books.active().business, fixture.other);
            assert.deepEqual(await books.ImportCommit(original, { selection: fixture.source }), { status: "stale" });
        } else if (event?.method === "Grant") {
            const status = event.input.action === "pause" ? "cancelled" : "denied";
            assert.deepEqual(await books.Review(books.active(), fixture.work), { status });
            if (status === "denied") {
                assert.equal(books.active().pendingGrant, fixture.source);
                assert.deepEqual(await books.Grant(books.active(), { action: "purge", grant: fixture.other }), { status });
            }
        }
    }
});

test("local checks expose only safe counts and leave the selected revision unchanged", async () => {
    let count = 0;
    const { books } = await opened(() => ({ ...reply(reviewed), revision: 1, count }));
    const selected = books.active();
    for (const check of ["first", "source", "daily", "weekly", "monthly", "manual"]) {
        const result = await books.Review(selected, { ...fixture.work, check });
        assert.deepEqual(result, { status: "ok", scope: selected.scope, revision: 1, count });
        assert.deepEqual(books.active(), selected);
        count++;
    }
    count = -1;
    assert.deepEqual(await books.Review(selected, { ...fixture.work, check: "daily" }), { status: "incomplete" });
});

test("only an exact native attestation can reach the board, without raw details", async () => {
    const valid = { ...fixture.work, outcome: "verified" };
    let attestation = valid;
    let response = { status: "ok", scope: fixture.scope, revision: 1, entries: reviewed.reply.entries };
    const { books, calls } = await opened(() => ({ ...response, attestation }));
    const selected = books.active();
    const check = () => books.Evidence(selected, fixture.work);
    assert.deepEqual(await check(), { status: "ok", scope: fixture.scope, revision: 1, ...valid });
    for (const patch of [{ work: fixture.other }, { attempt: fixture.other }, { child: fixture.other },
        { evidenceVersion: 3 }, { outcome: "done" }]) {
        attestation = { ...valid, ...patch };
        assert.deepEqual(await check(), { status: "stale" });
    }
    attestation = valid;
    response = { ...response, revision: 2 };
    assert.deepEqual(await check(), { status: "stale" });
    response = { ...response, revision: 1, scope: fixture.other };
    assert.deepEqual(await check(), { status: "stale" });
    const count = calls.length;
    for (const key of ["verified", "complete", "profile", "operationId", "scope", "header", "caller", "token", "path", "sql", "shell"]) {
        assert.deepEqual(await books.Evidence(selected, { ...fixture.work, [key]: true }), { status: "denied" });
    }
    assert.deepEqual(await books.Evidence({ ...selected, business: fixture.other }, fixture.work), { status: "stale" });
    assert.equal(calls.length, count);
});

test("closed failures do not expose payloads, change the revision, or retry a send", async () => {
    let status;
    const { books, calls } = await opened(() => {
        if (status === "throw") throw Error("synthetic marker");
        return { status, revision: 2, scope: fixture.scope, detail: "synthetic marker", entries: reviewed.reply.entries };
    });
    const saved = books.active();
    let total = calls.length;
    for (status of [...fixture.status.filter((s) => s !== "ok"), "throw", "unknown"]) {
        const result = await books.ImportCommit(saved, { selection: fixture.source });
        assert.deepEqual(result, { status: fixture.status.includes(status) ? status : "unavailable" });
        assert.equal(calls.length, ++total);
        assert.deepEqual(books.active(), saved);
    }
    assert.deepEqual(await invoke(books, source), { status: "unavailable" });
});

function startup({ signedIn = false, fail = false, forced = false, future = false, inventory = "unavailable" } = {}) {
    const calls = [];
    const dialogs = [];
    const commands = [];
    const logs = [];
    const stores = new Map([
        ["onboarding", { account: signedIn ? "in" : "none" }],
        ["penny-books", { contexts: { managed: { active: "synthetic marker" } } }],
    ]);
    const before = structuredClone(stores);
    const noop = () => {};
    const signal = { Connect: noop };
    const services = {
        App: { Arg: () => forced ? "synthetic" : null },
        Store: { Value(name, value) {
            if (name.startsWith("penny")) calls.push(["store", name]);
            return { Get: () => stores.get(name) || value, Set: (v) => stores.set(name, v) };
        } },
        Models: { Changed: signal },
        Server: { OnEvent: () => signal },
        Sessions: { RoutedChanged: signal },
        System: { RandomId: randomUUID },
        Dialog: { AlertAsync: (data) => dialogs.push(data) },
        LocalBooks: { RecoverLegacyAsync(input) {
            calls.push(["inventory", input.action]);
            return { status: inventory };
        } },
    };
    const host = {
        GetService: (name) => services[name] || {},
        Disposing: signal, CreateSignal: () => signal, CreateEditor: noop, AddSlot: noop,
        AddTheme: noop, AddDialog: noop, AddTitlebarItem: noop, AddCodeBlock: noop,
        AddCommand: (entry) => commands.push(entry),
    };
    let camp;
    const modules = {
        "@opencode/plugin": { defineWindow: (setup) => setup },
        "./screens": { forced: () => forced ? { row: { name: "synthetic" } } : null },
        "./samples": { get: () => null },
        "./readonly": { guard: (ctx) => ctx },
        "./camp_scene": { create: noop },
        "./memories": { create: noop, install: noop },
        "./host_pages": { create: () => ({ addPage: noop }) },
        "./upgrade": { run: noop },
        "./auth": { create: () => ({ account: () => calls.push("sign-in") }) },
        "./account_ui": { install: noop },
        "./bring": { create: noop },
        "./squad_panel": { install: noop },
        "./camp_setup": { install: () => ({ read: () => ({ members: [] }) }) },
        "./camp_sidebar": { install: (shared) => { camp = shared; } },
        "./penny_local": fail ? { install() { throw Error("synthetic marker"); } } : local,
    };
    function load(name) {
        if (modules[name]) return modules[name];
        if (!name.startsWith("./penny_")) return {};
        const mod = { install: () => calls.push(["legacy", name]) };
        if (future) mod.installLocal = (shared) => calls.push([name, Boolean(shared.pennyLocal)]);
        return mod;
    }
    const ctx = { module: {}, require: load, console: { error: (text) => logs.push(text) }, task: { spawn: noop, defer: noop } };
    vm.runInNewContext(readFileSync(path.join(plugin, "init.js"), "utf8"), ctx);
    ctx.module.exports(host);
    assert.deepEqual(stores, before);
    return { camp, commands, calls, dialogs, logs };
}

test("the window entry installs only the local adapter for new and signed-in accounts", async () => {
    for (const signedIn of [false, true]) {
        const { camp, commands, calls, dialogs, logs } = startup({ signedIn });
        assert.deepEqual(logs, []);
        assert.deepEqual(calls, []);
        assert.equal(camp.pennyLocal.active(), null);
        assert.equal(commands.filter((entry) => entry.id === "penny-books").length, 1);
        await camp.pennyBooks.open();
        await camp.pennyRoutines.settings();
        assert.deepEqual(calls, [["inventory", "inventory"]]);
        assert.equal(dialogs.length, 2);
        assert.ok(dialogs.every((d) => d.title.includes("unavailable")));
    }
});

test("the setup command requests inventory without claiming the system vault was verified", async () => {
    for (const inventory of ["unavailable", "locked", "denied", "cancelled", "incomplete", "ok"]) {
        const { camp, commands, calls, dialogs, logs } = startup({ inventory });
        const setup = commands.find((entry) => entry.id === "penny-books");
        assert.equal(setup.title, "Set up Penny’s books");
        assert.deepEqual(calls, []);
        await setup.run();
        assert.deepEqual(calls, [["inventory", "inventory"]]);
        assert.equal(camp.pennyLocal.active(), null);
        assert.deepEqual(logs, []);
        const title = inventory === "locked" ? "Local books are locked" : "Penny’s local books are unavailable";
        assert.deepEqual(dialogs.map((dialog) => dialog.title), inventory === "cancelled" ? [] : [title]);
    }
});

test("later local installers run after the adapter; startup failure and forced screens never run legacy installers", () => {
    const upgraded = startup({ future: true });
    assert.equal(upgraded.calls.length, 7);
    assert.deepEqual(upgraded.calls[0], ["./penny_setup", true]);
    assert.ok(upgraded.calls.every(([name, ready]) => name.startsWith("./penny_") && ready));
    for (const opts of [{ forced: true }, { fail: true }]) {
        const result = startup({ ...opts, future: true });
        assert.equal(result.camp.pennyLocal, undefined);
        assert.deepEqual(result.calls, []);
        assert.deepEqual(result.logs, opts.fail ? ["Penny’s local books are unavailable"] : []);
    }
});

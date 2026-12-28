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
const offer = fixture.flow.find((row) => row.method === "Capabilities");
const commit = fixture.flow.find((row) => row.method === "ImportCommit");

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
    assert.equal(fixture.version, 2);
    const service = spec.services.find((s) => s.name === fixture.service);
    assert.equal(spec.contract, fixture.contract);
    assert.equal(service.since, fixture.contract);
    assert.equal(service.capability, "secrets");
    assert.equal(service.tier, "bundled");
    assert.deepEqual(service.halves, ["window"]);
    assert.deepEqual(service.platforms, ["desktop"]);
    assert.deepEqual(service.members.map((m) => [m.name, m.sig, m.yields]), Object.entries(fixture.methods)
        .map(([method, type]) => [method + "Async", `(request: ${type}) -> BookReply`, true]));
    assert.deepEqual(spec.types.filter((r) => r.name.startsWith("Book")).map((r) => r.name), Object.keys(fixture.records));
    for (const [type, fields] of Object.entries(fixture.records)) {
        const row = spec.types.find((t) => t.name === type);
        assert.deepEqual([...(row.extends || []), ...row.fields.map((f) => f.name + ":" + f.type)], fields, type);
    }
    for (const [name, values] of Object.entries({ BookStatus: fixture.status, ...fixture.enums })) {
        assert.deepEqual(spec.enums.find((e) => e.name === name).values.map((v) => v.value), values, name);
    }
});

test("the signed-out adapter runs the complete fixture, with fresh operation IDs and exact revisions", async () => {
    const sent = fixture.flow.filter((row) => !row.adapterOnly);
    const { books, calls } = bridge((method, input, index) => reply(sent[index]));
    assert.equal(books.active(), null);
    const ids = new Set();
    for (const row of fixture.flow) {
        const before = calls.length;
        const result = await invoke(books, row);
        assert.equal(result.status, row.reply.status, row.method);
        if (row.adapterOnly) {
            assert.equal(calls.length, before);
            assert.deepEqual(result, row.reply);
            continue;
        }
        const { method, input } = calls.at(-1);
        assert.equal(method, row.method);
        const { operationId, ...rest } = input;
        assert.match(operationId, /^[0-9a-f]{32}$/);
        assert.ok(!ids.has(operationId));
        ids.add(operationId);
        assert.deepEqual(rest, row.revision ? { ...row.input, scope: fixture.scope, revision: row.revision } : row.input);
        if (["Capabilities", "ImportPreview", "ImportCommit"].includes(row.method)) assert.deepEqual(result, reply(row));
        if (row.method === "ImportCommit") assert.equal(books.active().revision, result.revision);
        if (row.method === "Review" && row.input.check) {
            assert.deepEqual(result, { status: "ok", revision: row.revision, scope: fixture.scope, count: 1 });
        } else if (row.method === "Review") assert.deepEqual(result.entries, row.reply.entries);
        if (row.method === "Evidence") {
            assert.deepEqual(result, { status: "ok", outcome: row.reply.attestation.outcome });
        }
        if (row.method === "Delete" && result.status === "denied") assert.equal(books.active().business, fixture.business);
    }
    assert.equal(ids.size, sent.length);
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
            assert.deepEqual(await books.ImportCommit(original, commit.input), { status: "stale" });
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
    assert.deepEqual(await check(), { status: "ok", outcome: "verified" });
    for (const patch of [{ work: fixture.other }, { attempt: fixture.other }, { child: fixture.other },
        { owner: fixture.other }, { reference: fixture.other }, { owner: undefined }, { reference: undefined },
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
    for (const key of ["verified", "complete", "profile", "operationId", "scope", "header", "caller", "token", "path", "sql", "shell", "rpcId", "outcome"]) {
        assert.deepEqual(await books.Evidence(selected, { ...fixture.work, [key]: true }), { status: "denied" });
    }
    for (const key of Object.keys(fixture.work)) {
        const fields = { ...fixture.work };
        delete fields[key];
        for (const method of ["Review", "Resolve", "Evidence"]) {
            assert.deepEqual(await books[method](selected, fields), { status: "denied" });
        }
    }
    assert.deepEqual(await books.Evidence({ ...selected, business: fixture.other }, fixture.work), { status: "stale" });
    assert.equal(calls.length, count);
});

test("a matching broadcast ID never substitutes for a new host read of the saved result", async () => {
    let attestation;
    const { books, calls } = await opened((method, input) => ({
        status: "ok", scope: input.scope, revision: input.revision, rpcId: input.operationId,
        outcome: "verified", verified: true, attestation,
    }));
    const saved = books.active();
    const admitted = { ...fixture.work };
    const verify = () => books.Evidence(saved, admitted);
    assert.deepEqual(await verify(), { status: "stale" });
    attestation = { ...fixture.work, outcome: "needs-you" };
    assert.deepEqual(await verify(), { status: "ok", outcome: "needs-you" });
    const read = verify();
    admitted.owner = fixture.other;
    assert.deepEqual(await read, { status: "stale" });
    assert.deepEqual(await verify(), { status: "stale" });
    assert.deepEqual(calls.slice(-4).map((c) => c.method), Array(4).fill("Evidence"));
    assert.equal(new Set(calls.slice(-4).map((c) => c.input.operationId)).size, 4);
    assert.equal(calls.at(-2).input.owner, fixture.work.owner);
});

test("lost authority while reading Evidence suppresses both successful and blocked outcomes", async () => {
    for (const event of [...fixture.interruption, null]) {
        for (const outcome of ["verified", "needs-you"]) {
            const pending = Promise.withResolvers();
            const { books } = await opened((method) => method === "Evidence" ? pending.promise : event.reply);
            const read = books.Evidence(books.active(), fixture.work);
            if (event) await invoke(books, event);
            else books.dispose();
            pending.resolve({ status: "ok", scope: fixture.scope, revision: 1, attestation: { ...fixture.work, outcome } });
            assert.deepEqual(await read, { status: event ? "stale" : "cancelled" });
        }
    }
});

test("statement profiles, direct eligibility and manual import have independent offers", async () => {
    let capabilities = reply(offer);
    const { books, calls } = await opened((method) => method === "Capabilities" ? capabilities : reply(source));
    const selected = books.active();
    const named = fixture.named[1].input;
    const { fileGrant, ...withoutFile } = named;
    const direct = { ...withoutFile, grant: fixture.source };
    assert.deepEqual(await invoke(books, source), { status: "unavailable" });
    const result = await books.Capabilities(selected);
    assert.deepEqual(result.imports, ["manual"]);
    result.imports.push("ramp");
    result.direct.push("ramp");
    const before = calls.length;
    assert.deepEqual(await books.ImportPreview(selected, named), { status: "unavailable" });
    assert.deepEqual(await books.ImportPreview(selected, direct), { status: "unavailable" });
    assert.deepEqual(await books.Grant(selected, { action: "connect", source: "ramp" }), { status: "unavailable" });
    assert.equal(calls.length, before);
    assert.deepEqual(await invoke(books, source), reply(source));
    capabilities = { ...capabilities, features: ["Grant"], direct: ["manual", "ramp"], imports: ["folder", "ramp"] };
    const onlyDirect = await books.Capabilities(selected);
    assert.deepEqual(onlyDirect.direct, ["ramp"]);
    assert.deepEqual(onlyDirect.imports, []);
    assert.deepEqual(await books.ImportPreview(selected, direct), { status: "unavailable" });
    capabilities = { status: "locked" };
    assert.deepEqual(await books.Capabilities(selected), capabilities);
    assert.deepEqual(await invoke(books, commit), { status: "stale" });
    assert.deepEqual(await books.Grant(selected, { action: "connect", source: "ramp" }), { status: "unavailable" });
});

const rampOffer = { ...reply(fixture.named[0]), direct: ["ramp"] };
const connectRamp = { action: "connect", source: "ramp" };
const directRamp = { source: "ramp", period: source.input.period, grant: fixture.source };

function withOffers(...lookups) {
    return opened((method, input) => {
        if (method === "Capabilities") return lookups.shift();
        if (method === "ImportPreview") return reply(input.source === "manual" ? source : fixture.named[1]);
        return { status: "cancelled" };
    });
}

for (const [action, extra] of [
    ["pause", { source: "ramp" }], ["pause", { grant: fixture.source }],
    ["pause", { source: "ramp", grant: fixture.source }], ["revoke", { source: "ramp", grant: fixture.source }],
    ["connect", { source: "ramp", grant: fixture.source }],
    ["resume", { source: "ramp" }], ["resume", { grant: fixture.source }],
]) {
    test(`Grant ${action} with ${Object.keys(extra).join(" and ")} is denied locally and preserves the current offer`, async () => {
        const saved = { status: "ok", scope: fixture.scope, revision: 2, grantState: "active", selection: fixture.source };
        const { books, calls } = await opened((method, input) => {
            if (method === "Capabilities") return rampOffer;
            return input.action === "connect" && input.source === "ramp" && !("grant" in input) ? saved : { status: "denied" };
        });
        const selected = books.active();
        assert.deepEqual(await books.Capabilities(selected), rampOffer);
        const before = calls.length;
        const invalid = books.Grant(selected, { action, ...extra });
        assert.deepEqual(books.active(), selected);
        assert.deepEqual(await invalid, { status: "denied" });
        assert.equal(calls.length, before);
        assert.deepEqual(books.active(), selected);
        assert.deepEqual(await books.Grant(selected, connectRamp), saved);
        const { operationId, ...sent } = calls.at(-1).input;
        assert.match(operationId, /^[0-9a-f]{32}$/);
        assert.deepEqual(sent, { ...connectRamp, scope: selected.scope, revision: selected.revision });
        assert.deepEqual(books.active(), { ...selected, revision: saved.revision });
        assert.deepEqual(await books.Grant(selected, connectRamp), { status: "stale" });
        assert.deepEqual(await books.Grant(books.active(), connectRamp), { status: "unavailable" });
        assert.deepEqual(calls.slice(before).map((call) => call.method), ["Grant"]);
    });
}

test("Grant rejects unknown actions, invalid sources and malformed references without retiring reviewed picks", async () => {
    const { books, calls } = await opened((method) => method === "Capabilities" ? rampOffer
        : method === "ImportPreview" ? reply(source) : method === "ImportCommit" ? reply(commit) : { status: "denied" });
    const selected = books.active();
    await books.Capabilities(selected);
    assert.deepEqual(await invoke(books, source), reply(source));
    const before = calls.length;
    for (const fields of [{}, { action: "unknown", grant: fixture.source }, { action: "pause", source: undefined },
        { action: "resume", grant: null }, { action: "connect" }, { ...connectRamp, grant: undefined },
        ...["manual", "folder", "unknown", null, 1].map((source) => ({ action: "connect", source }))]) {
        assert.deepEqual(await books.Grant(selected, fields), { status: "denied" });
    }
    for (const action of ["status", "revoke", "retry", "purge"]) {
        assert.deepEqual(await books.Grant(selected, { action }), { status: "denied" });
        assert.deepEqual(await books.Grant(selected, { action, grant: fixture.source, source: "ramp" }), { status: "denied" });
        for (const grant of [undefined, null, 1, "a".repeat(31), "a".repeat(33), "A".repeat(32), "g".repeat(32)]) {
            assert.deepEqual(await books.Grant(selected, { action, grant }), { status: "denied" });
        }
    }
    assert.equal(calls.length, before);
    assert.deepEqual(books.active(), selected);
    assert.deepEqual(await books.ImportCommit(selected, commit.input), reply(commit));
});

test("valid pause and revoke interrupt immediately and remain in effect after a failed reply", async () => {
    for (const { input } of fixture.interruption.filter((row) => row.method === "Grant")) {
        const pending = Promise.withResolvers();
        const { books, calls } = await opened((method, fields) => {
            if (method === "Capabilities") return rampOffer;
            return fields.action === input.action ? pending.promise : { status: "incomplete" };
        });
        const selected = books.active();
        await books.Capabilities(selected);
        for (const change of [{ scope: fixture.other }, { business: fixture.other }, { revision: 2 }]) {
            assert.deepEqual(await books.Grant({ ...selected, ...change }, input), { status: "stale" });
        }
        const write = books.Grant(selected, input);
        const paused = input.action === "pause";
        const stopped = paused ? { ...selected, grantState: "paused" }
            : { ...selected, grantState: "revoking", pendingGrant: input.grant };
        assert.deepEqual(books.active(), stopped);
        assert.deepEqual(await books.Grant(stopped, connectRamp), { status: paused ? "cancelled" : "denied" });
        pending.resolve({ status: "denied" });
        assert.deepEqual(await write, { status: "denied" });
        assert.deepEqual(books.active(), stopped);
        assert.deepEqual(await books.Capabilities(stopped), { status: paused ? "cancelled" : "denied" });
        const allowed = paused ? ["resume"] : ["status", "retry", "purge"];
        for (const action of allowed) {
            const fields = paused ? { action } : { action, grant: input.grant };
            if (!paused) assert.deepEqual(await books.Grant(stopped, { action, grant: fixture.other }), { status: "denied" });
            assert.deepEqual(await books.Grant(stopped, { ...fields, source: "ramp" }), { status: "denied" });
            assert.deepEqual(await books.Grant(stopped, fields), { status: "incomplete" });
        }
        assert.deepEqual(calls.slice(initial.length).map((c) => c.input.action || c.method), ["Capabilities", input.action, ...allowed]);
    }
});

for (const [event, latest, sent] of [
    ["a manual-only refresh", reply(offer), ["ImportPreview"]],
    ["a locked refresh", { status: "locked" }, []],
    ["a cancelled refresh", { status: "cancelled" }, []],
    ["a cancelled Connect", rampOffer, ["Grant", "ImportPreview"]],
]) {
    test(`a late direct offer cannot restore eligibility after ${event}`, async () => {
        const pending = Promise.withResolvers();
        const { books, calls } = await withOffers(pending.promise, latest);
        const selected = books.active();
        const old = books.Capabilities(selected);
        assert.deepEqual(await books.Capabilities(selected), latest);
        if (latest.direct?.length) assert.deepEqual(await books.Grant(selected, connectRamp), { status: "cancelled" });
        pending.resolve(rampOffer);
        const late = await old;
        const direct = await books.ImportPreview(selected, directRamp);
        const connect = await books.Grant(selected, connectRamp);
        const manual = await invoke(books, source);
        assert.deepEqual(calls.slice(initial.length).map((c) => c.method), ["Capabilities", "Capabilities", ...sent]);
        assert.deepEqual(late, { status: "stale" });
        assert.deepEqual(connect, { status: "unavailable" });
        assert.deepEqual(direct, { status: "unavailable" });
        assert.deepEqual(manual, latest.status === "ok" ? reply(source) : { status: "unavailable" });
    });
}

test("a late offline offer or failure cannot replace a fresh direct choice or its file formats", async () => {
    for (const late of [reply(offer), { status: "locked" }, null]) {
        const pending = Promise.withResolvers();
        const { books, calls } = await withOffers(pending.promise, rampOffer);
        const selected = books.active();
        const old = books.Capabilities(selected);
        assert.deepEqual(await books.Capabilities(selected), rampOffer);
        if (late) pending.resolve(late);
        else pending.reject(Error("synthetic failure"));
        assert.deepEqual(await old, { status: "stale" });
        assert.deepEqual(await books.ImportPreview(selected, directRamp), reply(fixture.named[1]));
        assert.deepEqual(await books.Grant(selected, connectRamp), { status: "cancelled" });
        assert.deepEqual(await books.Grant(selected, connectRamp), { status: "unavailable" });
        assert.deepEqual(await invoke(books, fixture.named[1]), reply(fixture.named[1]));
        assert.deepEqual(await invoke(books, source), reply(source));
        assert.deepEqual(calls.slice(initial.length).map((c) => c.method),
            ["Capabilities", "Capabilities", "ImportPreview", "Grant", "ImportPreview", "ImportPreview"]);
    }
});

test("eligibility stays retired while overlapping lookups finish in request order", async () => {
    const first = Promise.withResolvers();
    const last = Promise.withResolvers();
    const { books, calls } = await withOffers(rampOffer, first.promise, last.promise);
    const selected = books.active();
    assert.deepEqual(await books.Capabilities(selected), rampOffer);
    assert.deepEqual(await invoke(books, source), reply(source));
    const old = books.Capabilities(selected);
    assert.deepEqual(await invoke(books, commit), { status: "stale" });
    assert.deepEqual(await books.Grant(selected, connectRamp), { status: "unavailable" });
    const fresh = books.Capabilities(selected);
    first.resolve(rampOffer);
    assert.deepEqual(await old, { status: "stale" });
    assert.deepEqual(await books.Grant(selected, connectRamp), { status: "unavailable" });
    assert.deepEqual(await invoke(books, source), { status: "unavailable" });
    last.resolve(reply(offer));
    assert.deepEqual(await fresh, reply(offer));
    assert.deepEqual(await invoke(books, source), reply(source));
    assert.deepEqual(calls.slice(initial.length).map((c) => c.method),
        ["Capabilities", "ImportPreview", "Capabilities", "Capabilities", "ImportPreview"]);
});

test("a malformed refresh retires issued and pending offers only for the current selection", async () => {
    const pending = Promise.withResolvers();
    const { books, calls } = await withOffers(rampOffer, pending.promise);
    const selected = books.active();
    await books.Capabilities(selected);
    for (const change of [{ business: fixture.other }, { scope: fixture.other }, { revision: 2 }]) {
        assert.deepEqual(await books.Capabilities({ ...selected, ...change }), { status: "stale" });
    }
    assert.deepEqual(await invoke(books, source), reply(source));
    assert.deepEqual(await books.Capabilities(selected, null), { status: "denied" });
    assert.deepEqual(await books.Grant(selected, connectRamp), { status: "unavailable" });
    assert.deepEqual(await invoke(books, commit), { status: "stale" });
    const old = books.Capabilities(selected);
    assert.deepEqual(await books.Capabilities(selected, { source: "ramp" }), { status: "denied" });
    pending.resolve(rampOffer);
    assert.deepEqual(await old, { status: "stale" });
    assert.deepEqual(await invoke(books, source), { status: "unavailable" });
    assert.deepEqual(calls.slice(initial.length).map((c) => c.method), ["Capabilities", "ImportPreview", "Capabilities"]);
});

test("a lookup suspended across a business switch or pause and resume cannot retire the new offer", async () => {
    const [other, pause] = fixture.interruption;
    for (const event of [other, pause]) {
        const pending = Promise.withResolvers();
        const resume = { ...pause.reply, revision: 3, grantState: "active" };
        const { scope, revision } = event === pause ? resume : other.reply;
        const fresh = { ...rampOffer, scope, revision };
        const replies = [pending.promise, event.reply, ...(event === pause ? [resume] : []), fresh, { status: "cancelled" }];
        const { books, calls } = await opened(() => replies.shift());
        const original = books.active();
        const old = books.Capabilities(original);
        assert.equal((await invoke(books, event)).status, "ok");
        if (event === pause) {
            assert.deepEqual(await books.Capabilities(books.active()), { status: "cancelled" });
            assert.deepEqual(await books.Grant(books.active(), { action: "resume" }), resume);
        }
        const selected = books.active();
        assert.deepEqual(await books.Capabilities(selected), fresh);
        pending.resolve(reply(offer));
        assert.deepEqual(await old, { status: "stale" });
        assert.deepEqual(await books.Capabilities(original), { status: "stale" });
        assert.deepEqual(await books.Grant(selected, connectRamp), { status: "cancelled" });
        assert.deepEqual(calls.slice(initial.length).map((c) => c.input.action || c.method),
            ["Capabilities", ...(event === pause ? ["pause", "resume"] : ["Open"]), "Capabilities", "connect"]);
        assert.equal(calls.at(-1).input.scope, selected.scope);
    }
});

test("refreshes preserve an in-flight Connect and its new revision retires pending offers", async () => {
    const grant = Promise.withResolvers();
    const pending = Promise.withResolvers();
    const replies = [rampOffer, grant.promise, reply(offer), pending.promise];
    const { books, calls } = await opened(() => replies.shift());
    const selected = books.active();
    await books.Capabilities(selected);
    const write = books.Grant(selected, connectRamp);
    assert.deepEqual(await books.Grant(selected, connectRamp), { status: "unavailable" });
    assert.deepEqual(await books.Capabilities(selected), reply(offer));
    const old = books.Capabilities(selected);
    const saved = { status: "ok", scope: selected.scope, revision: 2, grantState: "active", selection: fixture.source };
    grant.resolve(saved);
    assert.deepEqual(await write, saved);
    pending.resolve(rampOffer);
    assert.deepEqual(await old, { status: "stale" });
    assert.equal(books.active().revision, 2);
    assert.deepEqual(await books.Grant(books.active(), connectRamp), { status: "unavailable" });
    assert.deepEqual(calls.slice(initial.length).map((c) => c.method), ["Capabilities", "Grant", "Capabilities", "Capabilities"]);
});

test("manual formats require explicit, distinct headers and an unambiguous date, decimal and sign", async () => {
    const { books, calls } = await opened((method, input) => method === "Capabilities" ? reply(fixture.named[0])
        : { ...reply(source), sign: input.mapping.sign });
    const selected = books.active();
    await books.Capabilities(selected);
    const { mapping, ...manual } = source.input;
    const { amount, ...base } = mapping;
    const pair = { ...base, sign: "expenseLines", debit: "Debit", credit: "Credit" };
    const before = calls.length;
    for (const fields of [manual, { ...manual, columns: [0, 1, 2, 3] }, { ...source.input, path: "/synthetic" },
        { ...source.input, fileGrant: "file.csv" }, { ...source.input, grant: fixture.source },
        { ...source.input, cardholder: fixture.other }, { ...source.input, company: undefined },
        { ...source.input, period: "2026-13" }, { ...fixture.named[1].input, mapping },
        ...[base, { ...mapping, id: "Value" }, { ...mapping, amount: " " }, { ...mapping, path: "x" },
            { ...mapping, radix: "auto" }, { ...mapping, calendar: "guess" }, { ...mapping, sign: "auto" },
            { ...pair, amount }, { ...pair, credit: undefined }].map((mapping) => ({ ...manual, mapping }))]) {
        assert.deepEqual(await books.ImportPreview(selected, fields), { status: "denied" });
    }
    assert.equal(calls.length, before);
    for (const m of [mapping, { ...mapping, calendar: "monthFirst", sign: "positiveCharge" }, { ...pair, calendar: "dayFirst", radix: "comma" }]) {
        const result = await books.ImportPreview(selected, { ...manual, mapping: m });
        assert.equal(result.sign, m.sign);
        assert.deepEqual(calls.at(-1).input.mapping, m);
    }
});

const remap = { ...source.input, mapping: { ...source.input.mapping, radix: "comma" } };
const duplicateHeader = { ...source.input, mapping: { ...source.input.mapping, date: source.input.mapping.amount } };

test("a rejected remap retires a completed preview without dispatching the remap or old picks", async () => {
    const { books, calls } = await opened((method) => method === "Capabilities" ? reply(offer)
        : method === "ImportPreview" ? reply(source) : { status: "cancelled" });
    const selected = books.active();
    assert.deepEqual(await books.Capabilities(selected), reply(offer));
    for (const fields of [duplicateHeader, { ...remap, columns: [] }, null]) {
        assert.deepEqual(await books.ImportPreview(selected, source.input), reply(source));
        const before = calls.length;
        assert.deepEqual(await books.ImportPreview(selected, fields), { status: "denied" });
        const old = await books.ImportCommit(selected, commit.input);
        assert.equal(calls.length, before);
        assert.deepEqual(old, { status: "stale" });
        assert.deepEqual(books.active(), selected);
    }
});

for (const [event, method, fields] of [["capability refresh", "Capabilities", {}], ["radix change", "ImportPreview", remap]]) {
    test(`a ${event} returning incomplete still retires a pending preview`, async () => {
        const pending = Promise.withResolvers();
        const replies = [reply(offer), pending.promise, { status: "incomplete" }];
        const { books, calls } = await opened((name) => name === "ImportCommit" ? { status: "cancelled" } : replies.shift());
        const selected = books.active();
        assert.deepEqual(await books.Capabilities(selected), reply(offer));
        const read = books.ImportPreview(selected, source.input);
        assert.deepEqual(await books[method](selected, fields), { status: "incomplete" });
        if (method === "ImportPreview") assert.equal(calls.at(-1).input.mapping.radix, "comma");
        pending.resolve(reply(source));
        const result = await read;
        const old = await books.ImportCommit(selected, commit.input);
        assert.deepEqual(calls.slice(initial.length).map((c) => c.method), ["Capabilities", "ImportPreview", method]);
        assert.deepEqual(result, { status: "stale" });
        assert.deepEqual(old, { status: "stale" });
        assert.deepEqual(books.active(), selected);
    });
}

test("a remap retires picks immediately even if the host later reports cancellation", async () => {
    const pending = Promise.withResolvers();
    const replies = [reply(offer), reply(source), pending.promise];
    const { books, calls } = await opened((method) => method === "ImportCommit" ? { status: "cancelled" } : replies.shift());
    const selected = books.active();
    await invoke(books, offer);
    assert.deepEqual(await invoke(books, source), reply(source));
    const next = books.ImportPreview(selected, remap);
    assert.deepEqual(await books.ImportCommit(selected, commit.input), { status: "stale" });
    pending.resolve({ status: "cancelled" });
    assert.deepEqual(await next, { status: "cancelled" });
    assert.deepEqual(await books.ImportCommit(selected, commit.input), { status: "stale" });
    assert.deepEqual(calls.slice(initial.length).map((c) => c.method), ["Capabilities", "ImportPreview", "ImportPreview"]);
});

test("a late preview cannot replace a newer selection or its decisions", async () => {
    const [available, named, save] = fixture.named;
    const pending = Promise.withResolvers();
    const { books, calls } = await opened((method, input) => method === "Capabilities" ? reply(available)
        : method === "ImportCommit" ? reply(save) : input.source === "manual" ? pending.promise : reply(named));
    await invoke(books, available);
    const read = invoke(books, source);
    assert.deepEqual(await invoke(books, named), reply(named));
    pending.resolve(reply(source));
    assert.deepEqual(await read, { status: "stale" });
    assert.deepEqual(await invoke(books, commit), { status: "stale" });
    assert.deepEqual(await invoke(books, save), reply(save));
    assert.deepEqual(calls.filter((c) => c.method === "ImportCommit").map((c) => c.input.picks), [save.input.picks]);
});

test("a stale business, scope or revision cannot retire the active preview", async () => {
    const { books, calls } = await opened((method) => reply(method === "Capabilities" ? offer : method === "ImportPreview" ? source : commit));
    const selected = books.active();
    await invoke(books, offer);
    await invoke(books, source);
    const before = calls.length;
    for (const change of [{ business: fixture.other }, { scope: fixture.other }, { revision: 2 }]) {
        const stale = { ...selected, ...change };
        assert.deepEqual(await books.Capabilities(stale), { status: "stale" });
        assert.deepEqual(await books.ImportPreview(stale, duplicateHeader), { status: "stale" });
    }
    assert.equal(calls.length, before);
    assert.deepEqual(await books.ImportCommit(selected, commit.input), reply(commit));
    assert.equal(calls.length, before + 1);
});

test("remaps and refreshes preserve the result of an in-flight commit", async () => {
    const pending = Promise.withResolvers();
    const replies = [reply(offer), reply(source), pending.promise];
    const { books, calls } = await opened(() => replies.shift() ?? { status: "incomplete" });
    const selected = books.active();
    await invoke(books, offer);
    await invoke(books, source);
    const write = books.ImportCommit(selected, commit.input);
    assert.deepEqual(await books.ImportPreview(selected, duplicateHeader), { status: "denied" });
    assert.deepEqual(await books.ImportPreview(selected, remap), { status: "incomplete" });
    assert.deepEqual(await books.Capabilities(selected), { status: "incomplete" });
    pending.resolve(reply(commit));
    assert.deepEqual(await write, reply(commit));
    assert.equal(books.active().revision, commit.reply.revision);
    assert.deepEqual(await invoke(books, commit), { status: "stale" });
    assert.deepEqual(calls.slice(initial.length).map((c) => c.method),
        ["Capabilities", "ImportPreview", "ImportCommit", "ImportPreview", "Capabilities"]);
});

test("picks are single-use decisions on the exact native preview and committed revision", async () => {
    const [available, named, save] = fixture.named;
    const { books, calls } = await opened((method, input) =>
        reply(method === "Capabilities" ? available : method === "ImportCommit" ? save : input.source === "manual" ? source : named));
    const selected = books.active();
    await invoke(books, available);
    assert.deepEqual(await invoke(books, source), reply(source));
    assert.deepEqual(await invoke(books, named), reply(named));
    const before = calls.length;
    assert.deepEqual(await invoke(books, commit), { status: "stale" });
    const [candidate, correction, settlement] = save.input.picks;
    for (const picks of [[], [candidate, candidate], [candidate, ...commit.input.picks],
        [{ ...candidate, decision: "add" }], [{ ...correction, decision: "keepSeparate" }],
        [{ ...settlement, decision: "add" }], [{ ...candidate, path: "x" }], [{ rowRef: fixture.other, decision: "add" }]]) {
        assert.deepEqual(await books.ImportCommit(selected, { selection: save.input.selection, picks }), { status: "denied" });
    }
    assert.equal(calls.length, before);
    assert.deepEqual(await invoke(books, save), reply(save));
    assert.equal(books.active().revision, 2);
    assert.deepEqual(await invoke(books, save), { status: "stale" });
    assert.deepEqual(await books.ImportCommit(selected, save.input), { status: "stale" });
    assert.equal(calls.length, before + 1);
});

test("blocked and malformed previews cannot authorize any picks", async () => {
    const [first, repeated, rejected] = source.reply.entries;
    let patch;
    const { books } = await opened((method) => method === "Capabilities" ? reply(offer) : { ...reply(source), ...patch });
    await invoke(books, offer);
    for (patch of [{ blocked: true }, { sign: "positiveCharge" }, { selection: undefined }, { rejected: 0 },
        { entries: [first, { ...repeated, selection: fixture.other }, rejected] },
        { entries: [first, repeated, { ...rejected, description: "private" }] },
        { entries: [first, { ...first, row: 3 }, rejected] },
        { entries: [{ ...first, amountMinor: 4.2 }, repeated, rejected] }]) {
        const result = await invoke(books, source);
        assert.equal(result.status, patch.blocked ? "ok" : "incomplete");
        assert.deepEqual(await invoke(books, commit), { status: "stale" });
    }
});

test("a committed statement normalizes locally with partial coverage and integer minor units", () => {
    const matching = {};
    const module = {};
    vm.compileFunction(readFileSync(path.join(plugin, "penny_match.js"), "utf8"), ["module"])(matching);
    vm.compileFunction(readFileSync(path.join(plugin, "penny_ledger.js"), "utf8"), ["module", "require"])(module, (name) => {
        assert.equal(name, "./penny_match");
        return matching.exports;
    });
    const ledger = module.exports;
    const expected = { scope: fixture.scope, business: fixture.business, company: source.input.company, period: source.input.period };
    const normalized = ledger.normalize(fixture.ledger, expected);
    assert.equal(normalized.records.length, commit.reply.count);
    assert.equal(normalized.records[0].connection, commit.reply.selection);
    assert.equal(normalized.records[0].amount, source.reply.entries[0].amountMinor);
    assert.equal(normalized.records[0].account, source.input.account);
    assert.equal(normalized.coverage.sources[0].status, "partial");
    assert.equal(normalized.coverage.sources[0].pending, "unknown");
    assert.equal(normalized.coverage.ledgerComplete || normalized.coverage.receiptsComplete || normalized.coverage.pendingKnown, false);
    assert.equal(ledger.propose(fixture.ledger, expected).coverage.complete, false);
    assert.throws(() => ledger.normalize(fixture.ledger, { ...expected, business: fixture.other }));
});

test("closed failures do not expose payloads, change the revision, or retry a send", async () => {
    let status;
    const { books, calls } = await opened((method) => {
        if (method === "Capabilities") return reply(offer);
        if (method === "ImportPreview") return reply(source);
        if (status === "throw") throw Error("synthetic marker");
        return { status, revision: 2, scope: fixture.scope, detail: "synthetic marker", entries: reviewed.reply.entries };
    });
    const saved = books.active();
    await invoke(books, offer);
    for (status of [...fixture.status.filter((s) => s !== "ok"), "throw", "unknown"]) {
        assert.deepEqual(await invoke(books, source), reply(source));
        const before = calls.length;
        const result = await books.ImportCommit(saved, commit.input);
        assert.deepEqual(result, { status: fixture.status.includes(status) ? status : "unavailable" });
        assert.deepEqual(await books.ImportCommit(saved, commit.input), { status: "stale" });
        assert.equal(calls.length, before + 1);
        assert.deepEqual(books.active(), saved);
    }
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

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const base = path.join(__dirname, '../../packages/desktop/plugins/smore-openwork');
function load(name, extra = {}) {
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(path.join(base, name + '.js'), 'utf8'), { module, require: (id) => load(id.replace('./', '')), Date, Promise, Math, ...extra });
    return module.exports;
}
const when = load('camp_when');
function signal() { const handlers = []; return { Connect(fn) { handlers.push(fn); }, Fire() { handlers.forEach((fn) => fn()); } }; }
function fixture(storage = new Map(), memory = new Map()) {
    let now = new Date(2026, 11, 28, 9).getTime();
    let scope = 'owner/workspace'; let available = true;
    const members = [{ id: 'scout', preset: 'scout', name: 'Scout', ready: true, directory: '/synthetic/scout', sessionId: 'scout-session' }];
    let access = { scope, ready: true, authorized: true, account: 'synthetic@example.com', version: 'v1', capabilities: ['inbox'] };
    const attempts = []; const persisted = new Map(); const timers = []; let uncertain = false; let model = false;
    const value = (map, key, initial) => { if (!map.has(key)) map.set(key, initial); return { Get: () => map.get(key), Set: (v) => map.set(key, v) }; };
    const camp = { ctx: { GetService: () => ({ Value: (k, v) => value(storage, k, v), Memory: (k, v) => value(memory, k, v) }), CreateSignal: signal, Disposing: signal() },
        team: { changed: signal(), roster: { read: () => ({ scope, available, members }) } }, jobs: { async admit(request) {
            assert.equal(await api.authorize(request), true);
            attempts.push(request);
            const key = request.origin.key;
            if (!persisted.has(key)) persisted.set(key, { id: 'work-' + persisted.size, attemptId: 'attempt-' + persisted.size, childSessionId: 'child-' + persisted.size });
            if (uncertain) { uncertain = false; return {}; }
            return persisted.get(key);
        } } };
    const api = load('camp_routines', { task: { delay: (_, fn) => { timers.push(fn); return timers.length; }, cancel() {} } }).install(camp, { now: () => now, access: async () => access, modelAuthorized: () => model });
    const spec = { id: 'brief', preset: 'scout', schedule: 'hourly', capabilities: ['inbox'], brief: 'Read synthetic fixture', mode: 'deterministic', defaultOn: true };
    api.register(spec);
    return { api, camp, storage, memory, attempts, persisted, timers, members, spec, setTime: (v) => { now = v; }, time: () => now,
        access: (v) => { access = { ...access, ...v }; }, scope: (v) => { scope = v; }, available: (v) => { available = v; }, uncertain: () => { uncertain = true; }, model: (v) => { model = v; } };
}
test('one initial admission and one latest catch-up across reconnect, sleep and rollback', async () => {
    const f = fixture();
    await f.api.reconcile(); await f.api.reconcile();
    assert.equal(f.persisted.size, 1);
    f.setTime(f.time() + 3 * 3600000); await f.api.reconcile(); await f.api.reconcile();
    assert.equal(f.persisted.size, 2);
    assert.match(f.attempts[1].origin.key, /12:00/);
    f.setTime(f.time() - 2 * 3600000); await f.api.reconcile();
    assert.equal(f.persisted.size, 2);
    const restarted = fixture(f.storage); restarted.setTime(f.time() + 2 * 3600000); await restarted.api.reconcile();
    assert.equal(restarted.attempts.length, 0);
});
test('two windows and uncertain admission retry the same persisted origin', async () => {
    const f = fixture(); const g = fixture(f.storage, f.memory);
    f.uncertain(); await Promise.all([f.api.reconcile(), g.api.reconcile()]);
    await f.api.reconcile();
    assert.equal(f.persisted.size, 1); assert.equal(g.attempts.length, 0);
    assert.equal(f.attempts.length, 2); assert.equal(f.attempts[0].origin.key, f.attempts[1].origin.key);
    assert.equal((await f.api.status('scout', 'brief')).state.sources['["synthetic@example.com","v1"]'].last.childSessionId, 'child-0');
});
test('pause persists and invalidates pending and queued requests after reconnect/restart', async () => {
    const f = fixture(); await f.api.reconcile(); const request = f.attempts[0];
    await f.api.configure('scout', 'brief', false);
    assert.equal(await f.api.authorize(request), false);
    f.access({ version: 'v2' }); f.setTime(f.time() + 3600000); await f.api.reconcile();
    assert.equal(f.attempts.length, 1);
    const g = fixture(f.storage); await g.api.reconcile(); assert.equal(g.attempts.length, 0);
    assert.equal((await g.api.status('scout', 'brief')).blocker, 'Paused');
    await g.api.configure('scout', 'brief', true); assert.equal(g.attempts.length, 0);
    g.setTime(g.time() + 3600000); await g.api.reconcile(); assert.equal(g.attempts.length, 1);
});
test('signout, removal, revocation, source switch and missing permissions fail closed', async () => {
    for (const block of [f => f.available(false), f => f.members.splice(0), f => f.access({ authorized: false }), f => f.scope('other-owner'), f => f.access({ account: 'other@example.com' }), f => f.access({ version: 'v2' }), f => f.access({ capabilities: [] })]) {
        const f = fixture(); await f.api.reconcile(); const request = f.attempts[0]; block(f);
        assert.equal(await f.api.authorize(request), false);
    }
});
test('paid prompts default blocked, deterministic fallback remains admitted and visible', async () => {
    const f = fixture(); f.api.register({ ...f.spec, mode: 'prompt' });
    await f.api.reconcile(); assert.equal(f.attempts.length, 0);
    assert.equal((await f.api.status('scout', 'brief')).budgetBlocked, true);
    f.api.register({ ...f.spec, mode: 'prompt', deterministicFallback: true });
    await f.api.reconcile(); assert.equal(f.attempts[0].operation.mode, 'deterministic');
    assert.equal((await f.api.status('scout', 'brief')).budgetBlocked, true);
});
test('unregistered or nonstarter routines do not run and admission needs all board IDs', async () => {
    const f = fixture(); f.api.register({ ...f.spec, defaultOn: false });
    await f.api.reconcile(); assert.equal(f.attempts.length, 0);
    f.camp.jobs.admit = async () => ({ id: 'incomplete' });
    await f.api.configure('scout', 'brief', true);
    const state = (await f.api.status('scout', 'brief')).state.sources['["synthetic@example.com","v1"]'];
    assert.ok(state.pending); assert.equal(state.initial, undefined);
    delete f.camp.jobs; await f.api.reconcile(); assert.equal((await f.api.status('scout', 'brief')).blocker, 'Board admission unavailable');
});
test('changed observations are scoped and repeated results stay quiet', async () => {
    const f = fixture(); await f.api.reconcile(); const request = f.attempts[0];
    assert.equal((await f.api.observe(request, 'synthetic-exception-1')).changed, true);
    assert.equal((await f.api.observe(request, 'synthetic-exception-1')).changed, false);
    assert.equal((await f.api.observe(request, 'synthetic-exception-2')).changed, true);
    await f.api.configure('scout', 'brief', false);
    assert.equal((await f.api.observe(request, 'synthetic-exception-3')).authorized, false);
});
test('timer admits through board only and disposal stops reconciliation', async () => {
    const f = fixture(); f.api.start(); await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.attempts.length, 1); assert.equal(f.timers.length, 1);
    f.camp.ctx.Disposing.Fire(); f.setTime(f.time() + 3600000); await f.api.reconcile();
    assert.equal(f.attempts.length, 1);
});
test('logical local windows cover DST repetition and missing minutes', () => {
    const previous = process.env.TZ; process.env.TZ = 'America/Los_Angeles';
    try {
        const first = when.latestRun('0 * * * *', Date.parse('2026-11-01T01:30:00-07:00'));
        const repeated = when.latestRun('0 * * * *', Date.parse('2026-11-01T01:30:00-08:00'));
        assert.equal(first.key, repeated.key);
        const spring = when.latestRun('30 2 * * *', Date.parse('2026-03-08T04:00:00-07:00'));
        assert.equal(spring.key, '2026-03-07T02:30');
        assert.equal(when.latestRun('30 7 * * 1-5', Date.parse('2026-12-28T08:00:00-08:00')).key, '2026-12-28T07:30');
    } finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; }
});
test('forced previews do not install or read any live routine state', () => {
    const preview = { forced: { name: 'leader' } };
    load('camp_routines').install(preview);
    assert.equal(preview.routines, undefined);
});
test('partial access and a deferred watch produce only one initial brief and keep schedule choices', async () => {
    const f = fixture(); f.api.register({ ...f.spec, capabilities: ['inbox', 'calendar'], capabilitiesMode: 'any' });
    f.api.register({ ...f.spec, id: 'watch', schedule: 'cron:0 8-18 * * *', initial: false });
    await f.api.reconcile(); assert.equal(f.attempts.length, 1);
    assert.equal(f.attempts[0].source.capabilities.join(','), 'inbox');
    f.setTime(f.time() + 3600000); await f.api.reconcile(); assert.equal(f.attempts.length, 3);
    await f.api.reschedule('scout', 'brief', 'wd-0730');
    assert.equal((await f.api.status('scout', 'brief')).schedule, 'wd-0730');
    const g = fixture(f.storage); assert.equal((await g.api.status('scout', 'brief')).schedule, 'wd-0730');
});
for (const [field, value] of [['sessionId', 'new-session'], ['directory', '/synthetic/other']]) {
    test('a change to the member ' + field + ' invalidates an in-flight access check', async () => {
        const f = fixture();
        await f.api.reconcile();
        const allowed = f.api.authorize(f.attempts[0]);
        f.members[0] = { ...f.members[0], [field]: value };
        assert.equal(await allowed, false);
    });
}
test('a replaced session cannot pin the next window to a pending admission', async () => {
    const f = fixture();
    f.uncertain();
    await f.api.reconcile();
    const previous = f.attempts[0];
    const g = fixture(f.storage);
    g.members[0].sessionId = 'new-session';
    g.setTime(f.time() + 3600000);
    assert.equal(await g.api.authorize(previous), false);
    await g.api.reconcile(); await g.api.reconcile();
    assert.equal(g.attempts.length, 1);
    assert.equal(g.attempts[0].ownerSessionId, 'new-session');
    assert.notEqual(g.attempts[0].origin.key, previous.origin.key);
});
test('incomplete or malformed grants cannot authorize a batch or start a new window', async () => {
    const missing = ['scope', 'ready', 'authorized', 'account', 'version', 'capabilities'].map(field => ({ [field]: undefined }));
    for (const grant of [...missing, { ready: false }, { authorized: false }, { authorized: 'false' }, { capabilities: 'inbox' }]) {
        const f = fixture();
        await f.api.reconcile();
        f.access(grant);
        assert.equal(await f.api.authorize(f.attempts[0]), false);
        f.setTime(f.time() + 3600000);
        await f.api.reconcile();
        assert.equal(f.attempts.length, 1);
    }
});
test('an optional grant expiry is checked again after awaiting fresh access', async () => {
    const f = fixture();
    const expiresAt = f.time() + 60000;
    f.access({ expiresAt });
    await f.api.reconcile();
    assert.equal(f.attempts.length, 1);
    const allowed = f.api.authorize(f.attempts[0]);
    f.setTime(expiresAt);
    assert.equal(await allowed, false);
    f.setTime(expiresAt + 3600000);
    await f.api.reconcile();
    assert.equal(f.attempts.length, 1);
    assert.equal((await f.api.status('scout', 'brief')).ready, false);
});
test('prompt authorization must remain valid while checking source access', async () => {
    const f = fixture();
    f.api.register({ ...f.spec, mode: 'prompt' });
    f.model(true);
    await f.api.reconcile();
    const allowed = f.api.authorize(f.attempts[0]);
    f.model(false);
    assert.equal(await allowed, false);
    assert.equal((await f.api.status('scout', 'brief')).budgetBlocked, true);
});
test('the twice-daily schedule runs once at each advertised local time', async () => {
    const f = fixture();
    await f.api.reconcile();
    await f.api.reschedule('scout', 'brief', 'twice');
    for (const at of [new Date(2026, 11, 28, 15), new Date(2026, 11, 29, 9)]) {
        assert.equal((await f.api.status('scout', 'brief')).nextAt, at.getTime());
        f.setTime(at.getTime());
        await f.api.reconcile(); await f.api.reconcile();
    }
    assert.equal(f.attempts.length, 3);
    assert.equal(f.persisted.size, 3);
});
test('a persisted source can be read in a different key order without broadening access', async () => {
    const f = fixture();
    await f.api.reconcile();
    const request = f.attempts[0];
    const { capabilities, account, version } = request.source;
    const reordered = { capabilities, account, version };
    assert.equal(await f.api.authorize({ ...request, source: reordered }), true);
    assert.equal(await f.api.authorize({ ...request, source: { ...reordered, capabilities: ['calendar'] } }), false);
});

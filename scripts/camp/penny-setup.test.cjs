const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const sourceModule = { exports: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../packages/desktop/plugins/smore-openwork/penny_sources.js'), 'utf8'), { module: sourceModule });
const sources = sourceModule.exports;
const code = fs.readFileSync(path.join(__dirname, '../../packages/desktop/plugins/smore-openwork/penny_setup.js'), 'utf8');
const plain = (value) => JSON.parse(JSON.stringify(value));
function fixture(values = new Map(), googleAccess) {
    let context = 'local-profile/local-business-context';
    let id = 0;
    const choices = [], prompts = [], folders = [], dialogs = [], confirms = [], revealed = [], toasts = [], commands = [], slots = [];
    const signal = () => ({ Connect() {}, Fire() {}, Version() {} });
    const stores = new Map();
    const store = { Value(name, initial) {
        if (!values.has(name)) values.set(name, plain(initial));
        if (!stores.has(name)) stores.set(name, { Get: () => values.get(name), Set: (v) => values.set(name, plain(v)), Changed: signal() });
        return stores.get(name);
    } };
    const member = { id: 'penny', name: 'Penny', preset: 'penny', sessionId: 'session-penny', dir: '/synthetic/penny' };
    const services = {
        Store: store,
        Dialog: {
            async SelectAsync(spec) { dialogs.push(plain(spec)); const next = choices.shift(); return typeof next === 'function' ? next(spec) : next ?? null; },
            async PromptAsync(spec) { dialogs.push(plain(spec)); return prompts.shift() ?? null; },
            async ConfirmAsync(spec) { dialogs.push(plain(spec)); return confirms.shift() ?? true; },
        },
        System: { RandomId: () => 'synthetic-business-' + ++id, Reveal: (p) => revealed.push(p) },
        Server: { IsLocal: () => true },
        Workspace: { async PickDirectoryAsync() { const next = folders.shift(); return typeof next === 'function' ? next() : next ?? null; } },
        Toast: { Info: (text) => toasts.push(text) },
    };
    const camp = { ctx: { GetService: (name) => { assert.ok(services[name], 'unexpected service ' + name); return services[name]; }, CreateSignal: signal, AddCommand: (c) => commands.push(c), AddSlot: (s) => slots.push(s), Disposing: signal() }, team: { read: () => ({ members: [member] }), roster: { read: () => ({ scope: context }) }, changed: signal() }, googleAccess };
    const loaded = { exports: {} };
    vm.runInNewContext(code, { module: loaded, require: (name) => name === './penny_sources' ? sources : { begin() {}, button: (p) => p }, task: { spawn: (fn) => fn() } });
    loaded.exports.install(camp);
    return { api: camp.pennyBooks, choices, prompts, folders, confirms, dialogs, revealed, toasts, values, slots, commands, member, setScope: (v) => { context = v; } };
}

test('offline business, receipt folder, period and independent choices survive restart', async () => {
    const f = fixture();
    f.choices.push('+', 'folder', 'period', '90', 'brex', 'select', 'mercury', null, 'done');
    f.prompts.push('Synthetic Books', '2026-12');
    f.folders.push('/synthetic/receipts');
    await f.api.open();
    const first = plain(f.api.read());
    assert.equal(first.business.name, 'Synthetic Books');
    assert.equal(first.business.folder, '/synthetic/receipts');
    assert.equal(first.business.period, '2026-12');
    assert.equal(first.business.lookback, 90);
    assert.equal(first.business.sources.brex.choice, 'selected');
    assert.equal(first.business.sources.mercury.choice, 'skipped');
    assert.deepEqual(plain(fixture(f.values).api.read()), first);
    assert.equal(first.sources.find((p) => p.id === 'brex').canConnect, false);
    assert.equal(first.sources.find((p) => p.id === 'brex').status, 'Unavailable');
    assert.equal(f.dialogs.find((d) => d.title.startsWith('Brex for')).options.some((o) => o.value === 'connect'), false);
});

test('switching business moves all displayed setup together without a stale receipt folder', async () => {
    const f = fixture();
    f.choices.push('+', 'folder', 'business', '+', 'folder', 'brex', 'select', 'done');
    f.prompts.push('Company One', 'Company Two');
    f.folders.push('/synthetic/one', '/synthetic/two');
    await f.api.open();
    const two = f.api.read().business;
    assert.equal(two.name, 'Company Two');
    assert.equal(two.folder, '/synthetic/two');
    assert.equal(two.sources.brex.choice, 'selected');
    const one = f.api.read().businesses.find((b) => b.name === 'Company One');
    f.choices.push('business', one.id, 'done');
    await f.api.open();
    assert.equal(f.api.read().business.folder, '/synthetic/one');
    assert.equal(f.api.read().business.sources.brex.choice, 'skipped');
    assert.ok(f.api.read().sources.every((s) => !s.canConnect));
});

test('cancel and context changes discard unfinished setup without crossing a business boundary', async () => {
    const f = fixture();
    f.choices.push('+');
    await f.api.open();
    assert.equal(f.api.read().business, null);
    f.choices.push('+', 'folder'); f.prompts.push('Safe Local Books');
    f.folders.push(() => { f.setScope('another-account/workspace'); return '/synthetic/old-context'; });
    await f.api.open();
    assert.equal(f.api.read().business, null);
    f.setScope('local-profile/local-business-context');
    assert.equal(f.api.read().business.folder, '');
});

test('Google authorization alone cannot claim bookkeeping readiness', async () => {
    const google = { version: 'grant-1', account: 'synthetic@example.invalid', authorized: true, ready: true, capabilities: ['gmail_receipts'] };
    const access = { state: () => google, configure: async () => true, status: async () => google };
    const f = fixture(new Map(), access);
    f.choices.push('+', 'period', '30', 'google', 'connect', 'done');
    f.prompts.push('Receipt Company', '2026-12');
    await f.api.open();
    assert.equal(f.api.read().business.sources.google.version, 'grant-1');
    assert.equal(f.api.read().sources.find((s) => s.id === 'google').status, 'Limited');
    google.version = 'another-business-grant';
    assert.equal(f.api.read().sources.find((s) => s.id === 'google').status, 'Reconnect');
    google.version = 'grant-1'; google.authorized = false;
    assert.equal(f.api.read().sources.find((s) => s.id === 'google').status, 'Reconnect');
});

test('Google setup needs a confirmed period and canceled consent leaves no selected source', async () => {
    let called = 0;
    const f = fixture(new Map(), { state: () => ({}), configure: async () => { called++; return false; } });
    f.choices.push('+', 'google', 'connect', 'period', '30', 'google', 'connect', 'done');
    f.prompts.push('Consent Company', '2026-12');
    await f.api.open();
    assert.equal(called, 1);
    assert.equal(f.api.read().business.sources.google.choice, 'skipped');
    assert.equal(f.toasts[0], 'Confirm the period and lookback first');
});

test('Books setup resumes from Penny header and stays out of other sessions', () => {
    const f = fixture();
    const view = { Handler: (fn) => fn };
    assert.equal(f.slots[0].render(view, { sessionId: 'other', directory: '/synthetic/penny' }), null);
    assert.equal(f.slots[0].render(view, { sessionId: 'session-penny', directory: '/other' }), null);
    assert.equal(f.slots[0].render(view, { sessionId: 'session-penny', directory: '/synthetic/penny' }).text, 'Books setup');
    assert.equal(f.commands[0].slash.name, 'penny-books');
});

test('invalid persisted setup and unsupported finance sources fail closed', () => {
    assert.equal(sources.period('2026-13'), false);
    assert.equal(sources.create('id', ' '.repeat(5)), null);
    assert.deepEqual(plain(sources.normalize({ businesses: [null, { id: 3 }] })), { businesses: [], active: '' });
    const business = sources.create('id', 'Synthetic');
    for (const p of sources.PROVIDERS.filter((p) => p.id !== 'google')) {
        const state = sources.source(p, business, { authorized: true, ready: true });
        assert.equal(state.status, 'Unavailable');
        assert.equal(state.canConnect, false);
    }
});

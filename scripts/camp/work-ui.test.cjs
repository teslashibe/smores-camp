const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
function signal() { const callbacks = []; return { Connect(fn) { callbacks.push(fn); }, Fire() { callbacks.forEach(fn => fn()); }, Version() {} }; }
async function fixture() {
    const values = new Map(); const requests = []; const opened = []; const scrolled = []; const files = []; const toasts = [];
    let scope = 'owner'; let hold = null;
    values.set('camp-leaders', { owner: 'leader', other: 'other-leader' });
    const Store = { Value(key, initial) { if (!values.has(key)) values.set(key, initial); return { Get: () => values.get(key), Changed: signal() }; } };
    const services = { Store, Server: { IsLive: () => true, Connected: signal(), OnEvent: signal, async RpcAsync(id, method, input, options) {
        assert.equal(options.directory, "/fixture/leader");
        requests.push({ id, method, input }); if (hold) await hold;
        return { ok: true, json: { output: method === 'open' ? { available: true, sessionId: 'exact-child', messageId: 'exact-answer', path: '/synthetic/safe-answer' } : { available: true, items: [{ id: input.cursor ? 'old-work' : 'current-work' }], next: input.cursor ? null : 'page-2' } } };
    } }, Tabs: { Open(input) { opened.push(input); return true; } }, Timeline: { ScrollToMessage(...args) { scrolled.push(args); } }, Workspace: { OpenFile(...args) { files.push(args); } }, Toast: { Info(text) { toasts.push(text); } } };
    const camp = { leaderDirectory: () => "/fixture/leader", ctx: { GetService: name => services[name], CreateSignal: signal, Disposing: signal() }, team: { changed: signal(), roster: { scope: () => scope } } };
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../packages/desktop/plugins/smore-openwork/camp_work.js'), 'utf8'), { module, task: { spawn: fn => fn(), delay: () => 1, cancel() {} } });
    const api = module.exports.install(camp); await new Promise(resolve => setImmediate(resolve));
    return { api, camp, requests, opened, scrolled, files, toasts, scope: value => { scope = value; }, hold: value => { hold = value; } };
}
test('work bridge preserves loaded history on refresh and routes exact validated result', async () => {
    const f = await fixture(); await f.api.refresh(true);
    assert.equal(f.api.read().items.length, 2); await f.api.refresh();
    assert.equal(f.api.read().items.length, 2);
    await f.api.open('old-work', true);
    assert.equal(f.opened[0].sessionId, 'exact-child');
    assert.equal(f.scrolled[0][1], 'exact-answer'); assert.equal(f.files[0][1], '/synthetic/safe-answer');
    assert.equal(f.requests.at(-1).input.workId, 'old-work');
});
test('scope changes clear rows immediately and discard in-flight navigation', async () => {
    const f = await fixture(); let release; f.hold(new Promise(resolve => { release = resolve; }));
    const opening = f.api.open('current-work'); f.scope('other');
    assert.equal(f.api.read().items.length, 0); release(); await opening;
    assert.equal(f.opened.length, 0); assert.equal(f.files.length, 0);
    f.camp.ctx.Disposing.Fire(); await f.api.refresh(); assert.equal(f.api.read().items.length, 0);
});
test('Home Board and List share durable IDs and group two questions on one job', () => {
    const make = type => (...args) => ({ type, args });
    const kit = new Proxy({}, { get: (_, name) => make(name) });
    const ui = new Proxy({}, { get: (_, name) => make(name) });
    const module = { exports: {} };
    const root = path.join(__dirname, '../../packages/desktop/plugins/smore-openwork');
    const campTeam = { exports: {} };
    vm.runInNewContext(fs.readFileSync(path.join(root, 'camp_team.js'), 'utf8'), {
        module: campTeam, require: id => id === './camp_rivet' ? { preset: { id: 'rivet', name: 'Rivet', jobs: [] } } : {},
    });
    const deps = { '@opencode/ui': ui, './kit': kit, './camp_team': campTeam.exports };
    vm.runInNewContext(fs.readFileSync(path.join(root, 'camp_home.js'), 'utf8'), { module, require: id => deps[id] || {} });
    const values = new Map(); const opened = [];
    const records = [{ id: 'job-1', deliveryMessageId: 'msg_camp_receipt', memberId: 'scout', state: 'needs-user', updatedAt: Date.now(), origin: { kind: 'direct' }, questions: [{ text: 'First decision' }, { text: 'Second decision' }] }, { id: 'job-2', memberId: 'scout', state: 'queued', updatedAt: Date.now(), origin: { kind: 'scheduled' }, questions: [] }];
    const team = Array.from({ length: 100 }, (_, i) => ({ id: i ? 'member-' + i : 'scout', name: 'Synthetic ' + i, face: 'fox' }));
    const ctx = { CreateSignal: signal, GetService(name) {
        if (name === 'I18n') return { Has: () => false, Locale: () => ({ id: 'en' }) };
        if (name === 'Store') return { Value(key, initial) { if (!values.has(key)) values.set(key, key === 'camp' ? { members: team } : initial); return { Get: () => values.get(key), Set: value => values.set(key, value) }; } };
        return {};
    } };
    const camp = { ctx, work: { read: () => ({ items: records }), open: (...args) => opened.push(args) } };
    const view = { Handler: fn => fn, reducedMotion: true };
    function nodes(value, out = []) { if (!value || typeof value !== 'object') return out; if (value.type) out.push(value); for (const item of Object.values(value)) if (Array.isArray(item)) item.forEach(child => nodes(child, out)); else if (item && typeof item === 'object') nodes(item, out); return out; }
    const board = nodes(module.exports.draw(view, { props: { width: 320 } }, camp));
    assert.equal(board.filter(node => node.type === 'text' && String(node.args[0]).startsWith('Delivered · ')).length, 1);
    const detail = board.find(node => node.type === 'text' && String(node.args[0]).startsWith('Delivered · '));
    assert.equal(detail.args[0], 'Delivered · Direct · Local');
    assert.ok(!JSON.stringify(detail.args).includes('job-1'));
    const keys = board.filter(node => node.type === 'card').map(node => node.args[0].key);
    assert.deepEqual(keys.sort(), ['home-needs-job-1', 'home-working-job-2']);
    assert.equal(module.exports.needsYou(camp), 1); assert.equal(module.exports.memberState(camp, 'scout'), 'needs');
    const thread = board.find(node => node.type === 'button' && node.args[0].text === 'Open thread');
    thread.args[0].onPress(); assert.equal(opened[0][0], 'job-1');
    records.push({ id: 'job-3', memberId: 'scout', state: 'done', updatedAt: Date.now(), origin: { kind: 'leader' },
        result: { verified: true, kind: 'answer', messageId: 'message', summary: 'I need a source' } });
    const reply = nodes(module.exports.draw(view, { props: { width: 320 } }, camp));
    assert.ok(reply.some(node => node.type === 'text' && String(node.args[0]).startsWith('Replied · ')));
    assert.ok(reply.some(node => node.type === 'button' && node.args[0].text === 'Open reply'));
    assert.ok(!reply.some(node => node.type === 'button' && node.args[0].text === 'Open verified result'));
    records.pop();
    values.set('home', { view: 'list', doneOpen: true });
    const list = nodes(module.exports.draw(view, { props: { width: 320 } }, camp));
    assert.deepEqual(list.filter(node => node.type === 'row' && node.args[0].key && node.args[0].key.startsWith('home-')).map(node => node.args[0].key).sort(), keys.sort());
});

test("board and list identify the current member and role visibly and on thread actions", () => {
    const module = { exports: {} };
    const kit = {
        text: text => ({ text }), face: props => props, rowMain: (title, text) => ({ title, text }),
        button: props => props, card: (_, kids) => kids, row: (_, kids) => kids,
    };
    const source = fs.readFileSync(path.join(__dirname, '../../packages/desktop/plugins/smore-openwork/camp_home.js'), 'utf8');
    vm.runInNewContext(source + '\nmodule.exports = { boardCard, listRow };', {
        module, require: name => name === './kit' ? kit : { row: (_, kids) => kids },
    });
    for (const render of [module.exports.boardCard, module.exports.listRow]) {
        const card = { key: 'one', member: { name: 'Rivet', role: 'Engineering Manager', face: 'raccoon' }, title: 'Test', details: 'Local', status: 'Working' };
        const nodes = render({}, 'working', card, true).flat().filter(Boolean);
        assert.ok(nodes.some(n => n.text?.startsWith('Rivet · Engineering Manager')));
        assert.ok(nodes.some(n => n.label === 'Open thread, Test, Rivet · Engineering Manager'));
    }
});

test('outgoing dispatch requires the bound leader directory and rejects a changed binding', async () => {
    const f = await fixture();
    const server = f.camp.ctx.GetService("Server");
    server.IsLocal = () => true;
    f.camp.team.roster.read = () => ({ scope: "owner", available: true });
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../packages/desktop/plugins/smore-openwork/camp_dispatch.js'), 'utf8'),
        { module, require: () => ({}), task: { spawn: fn => fn(), defer() {} } });
    const dispatch = module.exports.install(f.camp);
    await dispatch.get({ id: 'one' });
    assert.equal(f.requests.at(-1).input.rootSessionID, 'leader');
    let release;
    f.hold(new Promise(resolve => { release = resolve; }));
    const pending = dispatch.get({ id: 'two' });
    f.camp.leaderDirectory = () => undefined;
    release();
    await assert.rejects(pending, /Reconnect/);
    const count = f.requests.length;
    await assert.rejects(dispatch.admit({}), /Reconnect/);
    assert.equal(f.requests.length, count);
});

test('greetings to the current teammate stay in chat without swallowing work', async () => {
    const member = { ready: true, name: "Rivet", id: "m", sessionId: "owner" };
    const services = { Server: { IsLive: () => true, IsLocal: () => true, CanWrite: () => true },
        Store: { Memory: () => ({}) }, Toast: { Info() {} } };
    const camp = { ctx: { GetService: key => services[key], Disposing: signal() },
        team: { roster: { scope: () => 'local', read: () => ({ available: true, scope: 'local', members: [member] }) } } };
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../packages/desktop/plugins/smore-openwork/camp_jobs.js'), 'utf8'), { module });
    const jobs = module.exports.install(camp);
    const direct = brief => jobs.direct({ key: 'prompt', ownerSessionId: 'owner', memberId: 'm', brief });
    for (const text of ['Hello Rivet!', 'Hi, RIVET', 'Who manages engineering?']) assert.equal((await direct(text)).action, 'chat');
    assert.equal((await direct('Hello Rivet, please implement search')).action, 'blocked');
});

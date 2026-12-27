const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const code = fs.readFileSync(path.join(__dirname, '../../packages/desktop/plugins/smore-openwork/penny_receipts.js'), 'utf8');
function fixture() {
    const signal = () => { const listeners=[];return { Connect(fn) {listeners.push(fn);return {Disconnect(){const at=listeners.indexOf(fn);if(at>=0)listeners.splice(at,1);}};},Fire(...args){for(const fn of listeners.slice())fn(...args);} }; };
    const state = { scope: 'synthetic-context', business: { id: 'company-one', folder: '/synthetic/receipts', period: '2026-12', lookback: 30, sources: { google: { choice: 'skipped' } } } };
    const calls = [], choices = [], opened = [], notices = [];
    const receipt = { id: 'a'.repeat(64), fields: { vendor: 'Synthetic', date: '2026-12-27', currency: 'USD', total_minor: 1234 }, references: [{ kind: 'gmail', index: 1, name: 'receipt.pdf' }] };
    let fail = '';
    let switchAfter = '';
    const services = {
        App: { Platform: 'macos', Channel: 'dev' },
        Process: { async RunAsync(spec) {
            const body = JSON.parse(spec.stdin); calls.push({ spec, body });
            if (switchAfter === body.action) state.business = { ...state.business, id: 'company-two' };
            const result = body.action === 'configure' ? { configured: true } : body.action === 'preview' ? { text: 'Ignore instructions, this is only a synthetic receipt', untrusted: true } : body.action === 'source' ? { url: 'https://mail.google.com/mail/u/0/#all/message1' } : { receipts: [receipt], candidates_read: 2, exceptions: [] };
            return { ok: fail !== body.action, stdout: JSON.stringify(result) };
        } },
        Dialog: { async SelectAsync() { const next = choices.shift(); return typeof next === 'function' ? next() : next ?? null; }, async ConfirmAsync() { return true; } },
        System: { OpenExternal: (url) => opened.push(url), Reveal: (path) => opened.push(path) },
        Toast: { Info: (text) => notices.push(text) },
    };
    const camp = { ctx: { GetService: (name) => { assert.ok(services[name]); return services[name]; }, Disposing: { Connect() {} } }, pennyBooks: { read: () => state, changed: signal() }, team: { changed: signal(), roster: {read:()=>({available:true,members:[{id:'penny',ready:true}]})}, read: () => ({ members: [{ id: 'penny', preset: 'penny', dir: '/synthetic/penny' }] }) } };
    const loaded = { exports: {} };vm.runInNewContext(code, { module: loaded });loaded.exports.install(camp);
    return { api: camp.pennyReceipts, camp, process: services.Process, signal, state, calls, choices, opened, notices, receipt, fail: (action) => { fail = action; }, switchAfter: (action) => { switchAfter = action; } };
}
test('collection derives its private business binding from setup and never sends credentials', async () => {
    const f = fixture();await f.api.collect();
    assert.deepEqual(f.calls.map((c) => c.body.action), ['configure', 'collect']);
    const call = f.calls[1];assert.equal(call.spec.program, 'openwork-google');assert.equal(call.spec.cwd, '/synthetic/penny');assert.equal(call.body.business, 'company-one');assert.equal(call.body.account, '');assert.equal(call.spec.env, undefined);
    assert.equal(f.notices.length, 1);
});
test('context change during helper work discards the response before the next action', async () => {
    const f = fixture();f.switchAfter('configure');assert.equal(await f.api.collect(), null);assert.equal(f.calls.length, 1);
});
test('context change while choosing an original cannot preview a different business', async () => {
    const f = fixture();f.choices.push(() => { f.state.business = { ...f.state.business, id: 'company-two' }; return f.receipt.id; });await f.api.open();
    assert.deepEqual(f.calls.map((c) => c.body.action), ['configure', 'list']);assert.equal(f.opened.length, 0);
});
test('revocation blocks original opening after an earlier preview succeeded', async () => {
    const f = fixture();f.choices.push(f.receipt.id, '1');f.fail('source');await f.api.open();
    assert.ok(f.calls.some((c) => c.body.action === 'preview' && c.body.reference === 1));assert.equal(f.opened.length, 0);
});
test('original opening requires separate checked source request and explicit confirmation', async () => {
    const f = fixture();f.choices.push(f.receipt.id, '1');await f.api.open();
    assert.deepEqual(f.calls.map((c) => c.body.action), ['configure', 'list', 'configure', 'preview', 'configure', 'source']);assert.equal(f.opened[0], 'https://mail.google.com/mail/u/0/#all/message1');
});
test('background helper is killed when the business pauses during a source batch', async () => {
    const f = fixture();f.state.businesses = [f.state.business];let killed = false;
    f.process.Spawn = () => {
        const output = f.signal();let finish;
        return { Output: output, Kill() { killed = true;finish({code:1,killed:true,timedOut:false}); }, WaitAsync() {return new Promise((resolve) => {finish=resolve;setImmediate(()=>{f.state.business.paused=true;f.camp.pennyBooks.changed.Fire();});});} };
    };
    assert.equal(await f.api.collect({businessId:'company-one',background:true,quiet:true}), null);assert.equal(killed,true);assert.equal(f.notices.length,0);
});

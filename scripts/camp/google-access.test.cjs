const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const loaded = { exports: {} };
const sandbox = { module: loaded, Promise, task: { defer() {}, spawn(fn) { return fn(); } } };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../packages/desktop/plugins/smore-openwork/camp_google_access.js'), 'utf8'), sandbox);
const access = loaded.exports;
function fixture(capabilities = ['inbox', 'calendar', 'drive', 'send']) {
    let scope = 'owner/workspace';
    const members = [{ id: 'scout', name: 'Scout', preset: 'scout', dir: '/fixture/scout' }, { id: 'penny', name: 'Penny', preset: 'penny', dir: '/fixture/penny' }];
    const grants = new Map();
    const calls = [];
    const choices = [];
    const prompts = [];
    const signal = () => ({ Connect() {}, Fire() {} });
    sandbox.task = { defer() {}, spawn(fn) { return fn(); } };
    const services = {
        Process: { async RunAsync(spec) {
            const command = spec.args[0]; const body = spec.stdin ? JSON.parse(spec.stdin) : null;
            calls.push({ command, body });
            let out = {};
            if (command === 'accounts') out = { accounts: [{ id: 'synthetic-account', email: 'owner@example.com', capabilities }] };
            if (command === 'labels') out = [{ id: 'Label_receipts', name: 'Receipts' }];
            if (command === 'folders') out = [{ id: 'receipt-folder', name: 'Receipts' }];
            if (command === 'grant-access') grants.set(body.member, { ...body, version: 'v1' });
            if (command === 'status-access') {
                const record = grants.get(body.member);
                if (!record || record.scope !== scope || !record.capabilities.length) return { ok: false, stdout: '' };
                out = { command: ['synthetic-helper', 'serve'], environment: { CAMP_GOOGLE_ASSIGNMENT: body.member }, account: 'owner@example.com', capabilities: record.capabilities, version: record.version };
            }
            return { ok: true, stdout: JSON.stringify(out) };
        } },
        Server: { IsLocal: () => true, IsLive: () => true, CanWrite: () => true, EncodeUri: encodeURIComponent, Connected: signal(), async RequestAsync(method, path, body, opts) { calls.push({ method, path, body, opts }); return { ok: true, json: { data: [{ name: opts.directory.endsWith('scout') ? 'camp-scout-google' : 'camp-google-penny', status: { status: 'connected' } }] } }; } },
        Dialog: { async SelectAsync(spec) { calls.push({ dialog: spec }); return choices.shift() ?? null; }, async PromptAsync() { return prompts.shift() ?? null; }, async ConfirmAsync(spec) { calls.push({ confirmation: spec }); return true; } },
        Toast: { Info() {} },
    };
    const camp = { ctx: { GetService: (name) => services[name], CreateSignal: signal, AddCommand() {}, Disposing: signal() }, team: { changed: signal(), read: () => ({ members }), roster: { read: () => ({ scope, members: members.map((m) => ({ ...m, directory: m.dir })) }) } } };
    const api = access.install(camp);
    return { api, choices, prompts, calls, members, grants, services, setScope: (value) => { scope = value; } };
}
test('Penny receives only explicit receipt access on her own connector', async () => {
    const f = fixture();
    f.choices.push('configure', 'synthetic-account', 'gmail_receipts', 'sender');
    f.prompts.push('receipts@example.com');
    assert.equal(await f.api.configure(f.members[1]), true);
    const policy = JSON.parse(JSON.stringify(f.grants.get('penny')));
    assert.deepEqual(policy.capabilities, ['gmail_receipts']);
    assert.deepEqual(policy.senders, ['receipts@example.com']);
    assert.equal(policy.directory, '/fixture/penny');
    const mount = f.calls.find((c) => c.method === 'PUT');
    assert.equal(mount.opts.directory, '/fixture/penny');
    assert.equal(mount.body.config.environment.CAMP_GOOGLE_ASSIGNMENT, 'penny');
    assert.equal(f.api.state(f.members[0]).ready, false);
    assert.equal(f.api.state(f.members[1]).ready, true);
});
test('revoking Penny preserves Scout and restart does not create a grant', async () => {
    const f = fixture();
    for (const [member, mode] of [[f.members[0], 'inbox,calendar'], [f.members[1], 'drive_receipts']]) {
        f.choices.push('configure', 'synthetic-account', mode);
        if (mode === 'drive_receipts') f.choices.push('receipt-folder');
        assert.equal(await f.api.configure(member), true);
    }
    f.choices.push('revoke');
    assert.equal(await f.api.configure(f.members[1]), true);
    assert.deepEqual(f.grants.get('penny').capabilities, []);
    assert.deepEqual(f.grants.get('scout').capabilities, ['inbox', 'calendar']);
    await f.api.reconcile();
    assert.equal((await f.api.status(f.members[1])).ready, false);
    assert.equal((await f.api.status(f.members[0])).ready, true);
});
test('workspace switch invalidates cached readiness and old assignment', async () => {
    const f = fixture(); f.choices.push('configure', 'synthetic-account', 'calendar');
    await f.api.configure(f.members[0]);
    f.setScope('different/workspace');
    assert.equal(f.api.state(f.members[0]).ready, false);
    await f.api.reconcile();
    assert.equal((await f.api.status(f.members[0])).ready, false);
    assert.equal(f.calls.filter((c) => c.command === 'access-context').at(-1).body.scope, 'different/workspace');
});
test('cancelling setup leaves access unassigned', async () => {
    const f = fixture();
    assert.equal(await f.api.configure(f.members[1]), false);
    assert.equal(f.grants.size, 0);
    assert.equal(f.calls.some((c) => c.method === 'PUT'), false);
});

test('a send-only account offers no inbox or calendar routine access', async () => {
    const f = fixture(['send']); f.choices.push('configure', 'synthetic-account', 'send');
    assert.equal(await f.api.configure(f.members[0]), true);
    const choices = f.calls.find((c) => c.dialog?.title === 'Choose Scout’s access').dialog.options;
    assert.deepEqual(Array.from(choices, (c) => c.value), ['send']);
    assert.deepEqual(f.grants.get('scout').capabilities, ['send']);
});

test('read-only and unsupported builds never publish a roster that clears live assignments', () => {
    const entry = { exports: {} };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../packages/desktop/plugins/smore-openwork/camp_google.js'), 'utf8'), {
        module: entry, require: () => ({}),
    });
    for (const [Platform, Channel] of [['macos', 'dev'], ['macos', 'stable'], ['linux', 'dev']]) {
        const camp = { state: {}, ctx: { GetService(name) {
            if (name === 'App') return { Platform, Channel };
            assert.equal(name, 'Server');
            return { CanWrite: () => false };
        } } };
        entry.exports.install(camp);
        assert.equal(camp.state.google, 'unavailable');
        assert.equal(camp.googleAccess, undefined);
    }
});

test('a late status response cannot restore access after expiry or reassignment', async () => {
    for (const change of ['expired', 'replaced', 'disconnected', 'same-helper', 'same-connector']) {
        const f = fixture();
        const scout = f.members[0];
        f.choices.push('configure', 'synthetic-account', 'inbox');
        await f.api.configure(scout);
        const connector = change === 'disconnected' || change === 'same-connector';
        const service = connector ? f.services.Server : f.services.Process;
        const method = connector ? 'RequestAsync' : 'RunAsync';
        const run = service[method];
        const waiting = Promise.withResolvers();
        const release = Promise.withResolvers();
        service[method] = async (...args) => {
            const response = await run(...args);
            service[method] = run;
            waiting.resolve();
            await release.promise;
            return response;
        };
        const old = f.api.status(scout);
        await waiting.promise;
        if (change === 'expired') f.grants.clear();
        if (change === 'replaced') f.grants.get('scout').version = 'v2';
        if (change === 'disconnected') f.services.Server.RequestAsync = async () => ({ ok: false });
        const latest = await f.api.status(scout);
        release.resolve();
        assert.equal((await old).ready, change.startsWith('same-'));
        assert.equal(latest.ready, change === 'replaced' || change.startsWith('same-'));
        assert.equal(f.api.state(scout).ready, latest.ready);
        if (change === 'replaced') assert.equal(f.api.state(scout).version, 'v2');
    }
});
function pennyOnlyWithoutAccount() {
    const f=fixture();f.members.splice(0,1);let connected=false;const original=f.services.Process.RunAsync;
    f.services.Process.RunAsync=async(spec)=>spec.args[0]==='accounts'&&!connected?{ok:true,stdout:JSON.stringify({accounts:[]})}:original(spec);
    f.services.Process.Spawn=(spec)=>{f.calls.push({spawn:spec});return {Kill(){f.calls.push({killed:true});},async WaitAsync(){connected=true;return {code:0};}};};
    f.choices.push('configure','synthetic-account','gmail_receipts','sender');f.prompts.push('receipts@example.invalid');
    return f;
}
test('Penny-only setup connects a Google account then grants only filtered receipt access',async()=>{
    const f=pennyOnlyWithoutAccount();assert.equal(await f.api.configure(f.members[0]),true);
    const spawn=f.calls.find((c)=>c.spawn).spawn;assert.equal(spawn.program,'openwork-google');assert.deepEqual(Array.from(spawn.args),['connect']);assert.equal(spawn.timeout,190);
    assert.equal(f.grants.size,1);assert.deepEqual(Array.from(f.grants.get('penny').capabilities),['gmail_receipts']);assert.deepEqual(Array.from(f.grants.get('penny').senders),['receipts@example.invalid']);assert.equal(f.grants.has('scout'),false);
    assert.ok(f.calls.findIndex((c)=>c.spawn)<f.calls.findIndex((c)=>c.command==='grant-access'));assert.equal(f.calls.filter((c)=>c.confirmation).length,2);
});
test('declining Google account sign-in leaves Penny unassigned without starting a browser helper',async()=>{
    const f=pennyOnlyWithoutAccount();f.services.Dialog.ConfirmAsync=async()=>false;
    assert.equal(await f.api.configure(f.members[0]),false);assert.equal(f.calls.some((c)=>c.spawn),false);assert.equal(f.grants.size,0);
});
test('scope changes during Penny account sign-in cannot assign the new account to either context',async()=>{
    const f=pennyOnlyWithoutAccount();f.services.Process.Spawn=()=>({Kill(){},async WaitAsync(){f.setScope('other-context');return {code:0};}});
    assert.equal(await f.api.configure(f.members[0]),false);assert.equal(f.grants.size,0);assert.equal(f.calls.some((c)=>c.method==='PUT'),false);
});
test('failed Google sign-in and account-list failures never create a receipt assignment',async()=>{
    const f=pennyOnlyWithoutAccount();f.services.Process.Spawn=()=>({Kill(){},WaitAsync:async()=>({code:2})});assert.equal(await f.api.configure(f.members[0]),false);assert.equal(f.grants.size,0);
    const g=pennyOnlyWithoutAccount();g.services.Process.RunAsync=async()=>({ok:false,stdout:''});assert.equal(await g.api.configure(g.members[0]),false);assert.equal(g.calls.some((c)=>c.spawn),false);assert.equal(g.grants.size,0);
});

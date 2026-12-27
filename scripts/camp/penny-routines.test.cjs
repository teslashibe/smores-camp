const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const base = path.join(__dirname, '../../packages/desktop/plugins/smore-openwork');
const plain = (v) => JSON.parse(JSON.stringify(v));
function signal() { const handlers = [];return { Connect(fn) { handlers.push(fn); }, Fire() { for (const fn of handlers) fn(); }, Version() {} }; }
function load(name, task, cache = {}) {
    if (name === 'kit') return { begin() {}, button: (p) => p };
    if (cache[name]) return cache[name];
    const loaded = { exports: {} };vm.runInNewContext(fs.readFileSync(path.join(base, name + '.js'), 'utf8'), { module: loaded, require: (id) => load(id.slice(2), task, cache), task, Date, Promise, Math });cache[name] = loaded.exports;return loaded.exports;
}
async function fixture(options = {}) {
    const storage = options.storage || new Map();const memory = new Map();const pending = [];const timers = [];
    const task = { defer: (fn) => pending.push(fn), spawn: (fn) => fn(), delay: (_, fn) => { timers.push(fn);return fn; }, cancel() {} };
    const module = load('penny_routines', task);const scheduler = load('camp_routines', task);const ledger = load('penny_ledger', task);
    let clock = new Date(2026, 11, 28, 12).getTime();let scope = 'synthetic-context';let uid = 0;
    const b = { id: 'business-a', name: 'Synthetic Company', folder: options.noSource ? '' : '/synthetic/receipts', period: '2026-12', lookback: 30, paused: false, sources: { google: { choice: 'skipped' } } };
    const books = options.books || { businesses: [b], active: b.id };
    const member = { id: 'penny', preset: 'penny', ready: true, directory: '/synthetic/penny', sessionId: 'penny-owner' };
    const runtime = options.runtime || { work: new Map(), forms: new Map(), posts: [], deletes: [] };
    if (!runtime.notes) runtime.notes=new Map();
    const handlers = new Map(), admissions = [], calls = [], prompts = [];
    let readCount = 0;let ready = true;let afterCollect = null;let matching = null;
    const values = new Map();
    const value = (map, name, initial) => { if (!map.has(name)) map.set(name, plain(initial));if (!values.has(name)) values.set(name, { Get: () => map.get(name), Set: (v) => map.set(name, plain(v)) });return values.get(name); };
    const services = {
        Store: { Value: (name, initial) => value(storage, name, initial), Memory: (name, initial) => value(memory, name, initial) },
        Server: { IsLocal:()=>true,IsLive:()=>true,CanWrite:()=>true, EncodeUri: encodeURIComponent, async RequestAsync(method, url, body) {
            calls.push({ method, url, body: body ? plain(body) : null });
            const key = url.split('/api/session/')[1];const child = key?.split('/')[0];const ref = [...runtime.work.values()].find((r) => r.childSessionId === child);
            if (!ref) return { ok: false };
            if (url.endsWith('/synthetic') && method==='POST') {const note={id:body.id,type:'synthetic',payload:{text:body.text,metadata:body.metadata,description:body.description}};runtime.notes.set(body.id,note);return {ok:true,json:{data:note}};}
            if (url.endsWith('/inbox')) return {ok:true,json:{data:[...runtime.notes.values()]}};
            if (!key.includes('/form')) return { ok: true, json: { data: { parentID: 'penny-owner', metadata: { campWorkId: ref.id, campAttemptId: ref.attemptId } } } };
            if (method === 'POST') { runtime.forms.set(body.id, plain(body));runtime.posts.push(body);if(runtime.loseFormAck){runtime.loseFormAck=false;return {ok:false,status:0};}return { ok: true, json: { data: body } }; }
            const id = key.split('/form/')[1]?.split('?')[0];const form = runtime.forms.get(id);
            if (method === 'GET') return { ok: Boolean(form), json: { data: form } };
            if (method === 'DELETE') { runtime.deletes.push(id);runtime.forms.delete(id);return { ok: true }; }
            return { ok: false };
        } },
        System: { RandomId: () => 'fixture-' + ++uid },
        Dialog: { async SelectAsync() { return null; } },
        Toast: { Show: (spec) => prompts.push(spec) },
    };
    const camp = { ctx: { GetService: (name) => { assert.ok(services[name]);return services[name]; }, CreateSignal: signal, Disposing: signal(), AddSlot() {} }, team: { changed: signal(), roster: { scope: () => scope, read: () => ({ scope, available: true, members: [member] }) } }, pennyBooks: {
        changed: signal(), read() { return { scope, ...books, business: books.businesses.find((b) => b.id === books.active) || null }; }, open() {}, pause(id, paused) { books.businesses.find((b) => b.id === id).paused = paused;camp.pennyBooks.changed.Fire();return true; },
    }, pennyReceipts: {
        async readiness(opts) { const current = books.businesses.find((b) => b.id === opts.businessId);const capabilities=[...(current?.folder?['local_receipts']:[]),...(!opts.localOnly && current?.sources.google.version?['gmail_receipts']:[])];return ready && current && !current.paused && capabilities.length ? { scope, ready: true, authorized: true, account: 'business:' + current.id, version: 'plan-' + current.id + '-' + (opts.localOnly ? 'local' : 'google'), capabilities } : null; },
        async collect(opts) { readCount++;if (afterCollect) afterCollect();return { business: opts.businessId, receipts: [], next_offset: 0, coverage: 'bounded_initial_batch', exceptions: [] }; },
        async list() { readCount++;return { receipts: [], next_offset: 0 }; },
    }, jobs: {
        async get(ref){const value=[...runtime.work.values()].find((r)=>r.id===ref.id);return value?{...value,scope:value.request.scope,memberId:value.request.memberId,ownerSessionId:value.request.ownerSessionId,origin:value.request.origin,state:value.state||'queued'}:null;},
        register(id, handler) { assert.ok(!handlers.has(id));handlers.set(id, handler); },
        async admit(request) { assert.equal(await camp.routines.authorize(request), true);if (!options.realJobs) assert.equal(await handlers.get(request.operation.routineId).authorize(request), true);admissions.push(plain(request));if (!runtime.work.has(request.origin.key)) { const n = runtime.work.size;runtime.work.set(request.origin.key, { id: 'work-' + n, attemptId: 'attempt-' + n, childSessionId: 'child-' + n, request: plain(request) }); }return runtime.work.get(request.origin.key); },
    } };
    if(options.realJobs) {const native=camp.jobs;camp.dispatch={get:native.get,admit:native.admit};load('camp_jobs',task).install(camp);}
    scheduler.install(camp, { now: () => clock });
    const api = module.install(camp, { now: () => clock, match: async (bound) => matching ? matching(bound, ledger) : null });
    async function flush() { for (let i = 0; pending.length && i < 50; i++) await pending.shift()();await new Promise((r) => setImmediate(r)); }
    await flush();await camp.routines.reconcile();
    async function execute(ref) { const r = ref || [...runtime.work.values()].at(-1);return options.realJobs ? camp.jobs.execute(r.request,r) : handlers.get(r.request.operation.routineId).execute(r.request, r, () => camp.routines.authorize(r.request)); }
    return { services, camp, api, module, b, books, member, runtime, admissions, storage, prompts, calls, flush, execute, count: () => readCount, setReady: (v) => { ready = v; }, setTime: (v) => { clock = v; }, time: () => clock, setAfterCollect: (fn) => { afterCollect = fn; }, setMatching: (fn) => { matching = fn; }, scope: (v) => { scope = v; } };
}
function matchedSnapshot(bound, ledger, resolved = false, second = false, receiptReady = true, version = 'v1') {
    const business = bound.business.id;const scope = bound.request.scope;
    const expected = { scope, business, company: 'realm', period: '2026-12' };
    const row = { business, company: 'realm', id: 'charge-one', version, connection: 'bank', account: 'card', kind: 'charge', status: 'posted', amount_minor: -1234, currency: 'USD', date: '2026-12-27', merchant: 'Synthetic' };
    const records = [row];if (resolved) records.push({ ...row, id: 'posted', connection: 'qbo', account: 'books', kind: 'expense', references: [{ namespace: 'connection:bank', id: 'charge-one' }] });if (second) records.push({ ...row, id: 'charge-two', amount_minor: -999, merchant: 'Other vendor' });
    return ledger.propose({ ...expected, mappingConfirmed: true, accounts: [{ id: 'card', connection: 'bank', business, company: 'realm', currency: 'USD', role: 'card', active: true }, { id: 'books', connection: 'qbo', business, company: 'realm', currency: 'USD', role: 'ledger', active: true }], records, receipts: resolved && receiptReady ? [{id:"a".repeat(64),business,fields:{vendor:"Synthetic",date:"2026-12-27",total_minor:1234,currency:"USD"},references:[{kind:"gmail",id:"synthetic-message",index:0,name:"receipt.pdf"}]}] : [], coverage: { sources: [{ connection: 'bank', account: 'card', company: 'realm', period: '2026-12', status: 'complete', pending: 'complete' }], ledger: { company: 'realm', period: '2026-12', posted: 'complete', pending: 'complete' }, receipts: { business, period: '2026-12', status: 'complete' } } }, expected);
}

test('no sources creates one setup prompt across restart and makes no external reads', async () => {
    const f = await fixture({ noSource: true });assert.equal(f.prompts.length, 1);assert.equal(f.admissions.length, 0);assert.equal(f.count(), 0);assert.equal(f.calls.length, 0);
    f.camp.team.changed.Fire();await f.flush();assert.equal(f.prompts.length, 1);
    const restart = await fixture({ noSource: true, storage: f.storage });assert.equal(restart.prompts.length, 0);assert.equal(restart.count(), 0);
});
test('one source connected twice admits one initial pass with one bound child', async () => {
    const f = await fixture({ noSource: true });f.b.folder = '/synthetic/receipts';f.camp.pennyBooks.changed.Fire();await f.flush();await f.camp.routines.reconcile();
    assert.equal(f.admissions.length, 1);assert.equal(f.count(), 0);const output = await f.execute();assert.equal(f.count(), 1);assert.equal(output.complete, false);assert.equal(output.balances, null);assert.equal(output.sends, 0);assert.equal(output.posts, 0);
    f.camp.pennyBooks.changed.Fire();await f.flush();await f.camp.routines.reconcile();assert.equal(f.admissions.length, 1);await f.execute();assert.equal(f.count(), 1);
});
test('daily, Friday and month windows coalesce and catch-up does not claim sleep-time work', async () => {
    const f = await fixture();const time = new Date(2027, 0, 1, 9, 30).getTime();const window = f.module.windowAt(time);assert.equal(window.key, '2027-01-01T09:00');assert.equal(f.module.previousMonth(time), '2026-12');assert.equal(f.module.nextAt(time), new Date(2027, 0, 1, 18).getTime());
    f.setTime(time);await f.camp.routines.reconcile();assert.equal(f.admissions.length, 2);await f.camp.routines.reconcile();assert.equal(f.admissions.length, 2);
});
test('pause, revoked readiness, business removal and foreign child prevent reads', async () => {
    const f = await fixture();f.b.paused = true;assert.equal((await f.execute()).blocked, true);assert.equal(f.count(), 0);f.b.paused = false;f.setReady(false);assert.equal((await f.execute()).blocked, true);assert.equal(f.count(), 0);
    f.setReady(true);const ref = [...f.runtime.work.values()][0];assert.equal((await f.execute({ ...ref, childSessionId: 'foreign-child' })).blocked, true);assert.equal(f.count(), 0);
    f.books.businesses = [];assert.equal((await f.execute()).blocked, true);assert.equal(f.count(), 0);
});
test('a pause during the first batch stops further reads and questions', async () => {
    const f = await fixture();f.setAfterCollect(() => { f.b.paused = true; });const result = await f.execute();assert.equal(result.blocked, true);assert.equal(f.count(), 1);assert.equal(f.runtime.posts.length, 0);
});
test('missing receipt stays one question across restart, clears when matched, reopens only a new item', async () => {
    const f = await fixture();f.setMatching((bound, ledger) => matchedSnapshot(bound, ledger));await f.execute();assert.equal(f.runtime.posts.length, 1);const firstKey = f.runtime.posts[0].metadata.pennyIssue;
    const g = await fixture({ storage: f.storage, runtime: f.runtime });g.setMatching((bound, ledger) => matchedSnapshot(bound, ledger));await g.execute();assert.equal(g.runtime.posts.length, 1);
    g.setTime(g.time() + 86400000);await g.camp.routines.reconcile();g.setMatching((bound, ledger) => matchedSnapshot(bound, ledger, true));await g.execute();assert.ok(g.runtime.deletes.length >= 1);assert.equal(g.api.state('business-a').items[firstKey].cleared, true);
    g.setTime(g.time() + 86400000);await g.camp.routines.reconcile();g.setMatching((bound, ledger) => matchedSnapshot(bound, ledger, true, true));await g.execute();assert.equal(g.runtime.posts.length, 2);assert.notEqual(g.runtime.posts[1].metadata.pennyIssue, firstKey);
});
test('one business pause leaves its sibling admitted and usable', async () => {
    const f = await fixture();const second = { ...plain(f.b), id: 'business-b', name: 'Second' };f.books.businesses.push(second);f.camp.pennyBooks.changed.Fire();await f.flush();await f.camp.routines.reconcile();assert.equal(f.admissions.length, 2);
    f.b.paused = true;const refs = [...f.runtime.work.values()];const a = refs.find((r) => r.request.source.account === 'business:business-a');const b = refs.find((r) => r.request.source.account === 'business:business-b');assert.equal((await f.execute(a)).blocked, true);assert.equal((await f.execute(b)).business, 'business-b');
});
test('no board service means no hidden collection', async () => {
    const f = await fixture({ noSource: true });delete f.camp.jobs;f.b.folder = '/synthetic/receipts';f.camp.pennyBooks.changed.Fire();await f.flush();await f.camp.routines.reconcile();assert.equal(f.count(), 0);assert.equal((await f.camp.routines.status('penny', 'penny-books-business-a')).blocker, 'Board admission unavailable');
});
test('uncertain question acknowledgement is verified by its saved ID without a duplicate prompt or read', async () => {
    const f = await fixture();f.setMatching((bound, ledger) => matchedSnapshot(bound, ledger));f.runtime.loseFormAck=true;await f.execute();
    assert.equal(f.runtime.posts.length,1);assert.equal(Object.values(f.api.state('business-a').items)[0].form.confirmed,false);const reads=f.count();
    await f.execute();assert.equal(f.runtime.posts.length,1);assert.equal(f.count(),reads);assert.equal(Object.values(f.api.state('business-a').items)[0].form.confirmed,true);
});
test('a posted expense without a receipt does not clear or repeat the missing-receipt question', async () => {
    const f=await fixture();f.setMatching((bound,ledger)=>matchedSnapshot(bound,ledger));await f.execute();const key=f.runtime.posts[0].metadata.pennyIssue;
    f.setTime(f.time()+86400000);await f.camp.routines.reconcile();f.setMatching((bound,ledger)=>matchedSnapshot(bound,ledger,true,false,false));await f.execute();
    assert.equal(f.api.state('business-a').items[key].cleared,false);assert.equal(f.runtime.posts.length,1);assert.equal(f.runtime.deletes.length,0);
});
test('Google-only setup reports receipt coverage without invented balances or finance reads', async () => {
    const f=await fixture({noSource:true});f.b.sources.google={choice:'selected',account:'synthetic@example.invalid',version:'google-v1'};
    f.camp.googleAccess={connection:async()=>({account:'synthetic@example.invalid',version:'google-v1'}),changed:signal()};f.camp.pennyBooks.changed.Fire();await f.flush();await f.camp.routines.reconcile();
    assert.equal(f.admissions.length,1);assert.deepEqual(f.admissions[0].source.capabilities,['gmail_receipts']);const result=await f.execute();assert.equal(result.balances,null);assert.equal(result.complete,false);assert.ok(result.missingSources.includes('authorized_finance_snapshot'));assert.equal(result.posts,0);assert.equal(result.sends,0);
});
test('real Camp jobs contract binds Penny execution and leaves a meaningful native note with verifying status', async () => {
    const f=await fixture({realJobs:true});assert.equal(f.admissions.length,1);const result=await f.execute();assert.equal(result.receipt.childSessionId,'child-0');assert.equal(result.report.state,'verifying');assert.equal(result.report.evidence.confirmed,true);assert.equal(result.report.evidence.verifiedCompletion,false);
    const note=[...f.runtime.notes.values()][0];assert.ok(note.payload.text.includes('receipt candidates'));assert.ok(note.payload.text.includes('coverage incomplete'));assert.equal(note.payload.metadata.campWorkId,'work-0');assert.equal(note.payload.metadata.campAttemptId,'attempt-0');
    const write=f.calls.find((c)=>c.method==='POST'&&c.url.endsWith('/synthetic'));assert.equal(write.body.resume,false);assert.equal(f.calls.some((c)=>c.url.endsWith('/prompt')),false);const count=f.count();assert.equal(await f.execute(),null);assert.equal(f.count(),count);
});
test('real Camp jobs rejects a sibling child paired with another business origin before reading', async () => {
    const f=await fixture({realJobs:true});f.books.businesses.push({...plain(f.b),id:'business-b'});f.camp.pennyBooks.changed.Fire();await f.flush();await f.camp.routines.reconcile();
    const refs=[...f.runtime.work.values()];assert.equal(refs.length,2);await assert.rejects(()=>f.camp.jobs.execute(refs[0].request,refs[1]),/access changed/);assert.equal(f.count(),0);assert.equal(f.runtime.notes.size,0);
});
test('ledger-first evidence preserves one missing-receipt question across refresh and restart', async () => {
    const f=await fixture();f.setMatching((bound,ledger)=>matchedSnapshot(bound,ledger));await f.execute();const original=f.runtime.posts[0].metadata.pennyIssue;
    f.setTime(f.time()+86400000);await f.camp.routines.reconcile();f.setMatching((bound,ledger)=>{const match=matchedSnapshot(bound,ledger,true,false,false);match.evidence.records.reverse();return match;});await f.execute();
    assert.equal(f.runtime.posts.length,1);assert.equal(Object.values(f.api.state('business-a').items).filter((item)=>!item.cleared).length,1);assert.equal(f.api.state('business-a').items[original].form.confirmed,true);
    const restart=await fixture({storage:f.storage,runtime:f.runtime});restart.setMatching((bound,ledger)=>{const match=matchedSnapshot(bound,ledger,true,false,false);match.evidence.records.reverse();return match;});await restart.execute();assert.equal(f.runtime.posts.length,1);
});
test('a resolved receipt closes its earlier exception even when global coverage is incomplete', async () => {
    const f=await fixture();f.camp.pennyReceipts.collect=async()=>({business:f.b.id,receipts:[{id:'a'.repeat(64),fields:{exception:'missing_fields'}}],next_offset:0,coverage:'bounded_initial_batch',exceptions:[]});await f.execute();
    const key='receipt:'+'a'.repeat(64);assert.equal(f.api.state(f.b.id).items[key].cleared,false);
    f.setTime(f.time()+86400000);await f.camp.routines.reconcile();f.setMatching((bound,ledger)=>matchedSnapshot(bound,ledger,true));await f.execute();
    assert.equal(f.api.state(f.b.id).items[key].cleared,true);assert.equal(f.runtime.deletes.length,1);
});
test('source failures preserve the last successful read, and recovery clears stale state', async () => {
    const f=await fixture();await f.execute();const success=f.api.state(f.b.id).output.lastSuccessfulRead;
    f.setTime(f.time()+86400000);await f.camp.routines.reconcile();f.camp.pennyReceipts.collect=async()=>({business:f.b.id,receipts:[],next_offset:0,coverage:'bounded_initial_batch',exceptions:['google_source_unavailable']});
    const failed=await f.execute();assert.equal(failed.lastSuccessfulRead,success);assert.equal(f.api.state(f.b.id).stale,true);assert.ok(f.api.state(f.b.id).retryAt>f.time());
    f.setTime(f.api.state(f.b.id).retryAt+1);f.camp.pennyReceipts.collect=async()=>({business:f.b.id,receipts:[],next_offset:0,coverage:'bounded_initial_batch',exceptions:[]});await f.execute();assert.equal(f.api.state(f.b.id).stale,false);assert.equal(f.api.state(f.b.id).failures,0);assert.equal(f.api.state(f.b.id).retryAt,0);assert.equal(f.api.state(f.b.id).output.lastSuccessfulRead,f.time());
});
test('first-month native report visibly includes bounded prior-month summary', async () => {
    const f=await fixture();f.setTime(new Date(2027,0,1,9,30).getTime());await f.camp.routines.reconcile();await f.execute();
    const note=[...f.runtime.notes.values()].at(-1).payload.text;assert.ok(note.includes('Prior month 2026-12: 0 receipt candidates, coverage incomplete'));
});
test('failed form cancellation remains durable and is retried after a successful later check',async()=>{
 const f=await fixture();f.setMatching((b,l)=>matchedSnapshot(b,l));await f.execute();const original=f.services.Server.RequestAsync;let attempts=0;
 f.services.Server.RequestAsync=async(method,...rest)=>{if(method==='DELETE'&&++attempts===1)return{ok:false,status:503};return original(method,...rest);};
 f.setMatching((b,l)=>matchedSnapshot(b,l,true));f.setTime(f.time()+86400000);await f.camp.routines.reconcile();await f.execute();assert.equal(f.runtime.forms.size,1);
 f.setTime(f.time()+86400000);await f.camp.routines.reconcile();await f.execute();assert.equal(attempts,2);assert.equal(f.runtime.forms.size,0);assert.ok(Object.values(f.api.state(f.b.id).items).every((r)=>r.cleared&&!r.form));
});
test('version-only evidence keeps one prompt while changed monetary evidence replaces it',async()=>{
 const f=await fixture();f.setMatching((b,l)=>matchedSnapshot(b,l));await f.execute();const form=f.runtime.posts[0].id;
 f.setMatching((b,l)=>matchedSnapshot(b,l,false,false,true,'v2'));f.setTime(f.time()+86400000);await f.camp.routines.reconcile();await f.execute();assert.equal(f.runtime.posts.length,1);assert.ok(f.runtime.forms.has(form));
 f.setMatching((b,l)=>{const match=matchedSnapshot(b,l,false,false,true,'v3');match.evidence.records[0].amount=-2000;return match;});f.setTime(f.time()+86400000);await f.camp.routines.reconcile();await f.execute();assert.equal(f.runtime.posts.length,2);assert.equal(f.runtime.forms.has(form),false);assert.equal(f.runtime.forms.size,1);
});
test('missing receipt sources are visible in Settings and the board summary names the prior month count',async()=>{
 const f=await fixture();f.camp.pennyReceipts.collect=async()=>({business:f.b.id,receipts:[{id:'a'.repeat(64),fields:{date:'2026-12-27'}}],next_offset:0,coverage:'bounded_initial_batch',exceptions:['local_source_unavailable','google_source_unavailable']});
 f.setTime(new Date(2027,0,1,9,30).getTime());await f.camp.routines.reconcile();const output=await f.execute();assert.ok(output.summary.includes('prior month 2026-12: 1 receipt candidates'));let dialog;f.services.Dialog.SelectAsync=async(spec)=>{dialog=spec;return null;};await f.api.settings();assert.ok(dialog.body.includes('Local receipt folder'));assert.ok(dialog.body.includes('Google receipt sources'));
});
test('a form acknowledgement released after pause cannot confirm saved work or return an unblocked report',async()=>{
 const f=await fixture({realJobs:true});f.setMatching((b,l)=>matchedSnapshot(b,l));const original=f.services.Server.RequestAsync;let entered,release;const started=new Promise(r=>entered=r),held=new Promise(r=>release=r);
 f.services.Server.RequestAsync=async(method,url,...rest)=>{const answer=await original(method,url,...rest);if(method==='POST'&&url.endsWith('/form')){entered();await held;}return answer;};
 const running=f.execute();await started;f.b.paused=true;await f.camp.routines.configure(f.member.id,'penny-books-'+f.b.id,false);const ref=[...f.runtime.work.values()][0];assert.equal(await f.camp.routines.authorize(ref.request),false);release();const result=await running;assert.equal(result.report.blocked,true);const item=Object.values(f.api.state(f.b.id).items)[0];assert.equal(item.form.confirmed,false);assert.equal(f.runtime.posts.length,1);assert.equal(f.count(),1);
});
test('pending retirement survives restart and blocks overlapping replacement questions',async()=>{
 const f=await fixture();f.setMatching((b,l)=>matchedSnapshot(b,l));await f.execute();const original=f.services.Server.RequestAsync;
 f.services.Server.RequestAsync=async(method,...rest)=>method==='DELETE'?{ok:false,status:503}:original(method,...rest);
 const monetary=(b,l)=>{const match=matchedSnapshot(b,l,false,false,true,'v2');match.evidence.records[0].amount=-2500;return match;};
 f.setMatching(monetary);f.setTime(f.time()+86400000);await f.camp.routines.reconcile();await f.execute();assert.equal(f.runtime.posts.length,1);assert.equal(f.runtime.forms.size,1);assert.equal(Object.values(f.api.state(f.b.id).items)[0].retiredForms.length,1);
 const g=await fixture({storage:f.storage,runtime:f.runtime});g.setMatching(monetary);g.setTime(f.time()+86400000);await g.camp.routines.reconcile();await g.execute();assert.equal(g.runtime.posts.length,2);assert.equal(g.runtime.forms.size,1);assert.equal(Object.values(g.api.state(g.b.id).items)[0].retiredForms.length,0);
});

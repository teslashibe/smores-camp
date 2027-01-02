const assert = require("node:assert/strict");
const { test } = require("node:test");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const base = path.resolve(__dirname, "../../packages/desktop/plugins/smore-openwork");
const origin = "https://app.makesmores.com";
const root = "/api/camp/";
const start = origin + root + "git/connect/start";
const link = start + "?link=abcDEF09_-";
const ws = "01234567-89ab-cdef-0123-456789abcdef";
const other = "12345678-9abc-4def-9012-3456789abcde";
const user = "engineer";
const token = "smd_synthetic_device_not_real";
const repo = { workspace_id: ws, repo_id: "17", installation_id: 41, full_name: "owner/name", default_branch: "main" };
const harness = { name: "kit-27", version: "3.2.1", models: ["org/model-x", "org/model-y"], commands: {} };
const runner = { workspace_id: ws, runner_id: "ci-linux", os: "linux", arch: "arm64", slots: 2, state: "online" };
const input = { repo_id: "17", prompt: "Check a change", harness: harness.name, model: harness.models[1] };
const row = { ...input, workspace_id: ws, user_id: user, task_id: "job.a-1", state: "queued", created_at: "2026-01-01T10:03:00Z" };
const blocker = { blocker_id: "block.1", question: "Keep both files?" };
const blocked = { ...row, state: "blocked", blocker };
const git = { connected: true, github_login: "octo", github_user_id: 92 };
const required = { eligible: false, reason: "git_account_required", connectUrl: start };
const attempt = { workspace_id: ws, task_id: row.task_id, attempt_id: "a1", state: "running", branch: "feat/dev" };
const evidence = { task: blocked, attempts: [attempt], sessions: [{ ...attempt, role: "worker", harness: "kit-27", harness_version: "3.2.1", model: input.model }], reviews: [{ ...attempt, repo_id: "17", review_id: "rev", state: "changes_requested", patch_tree_digest: "abc", findings: [{path:"f.go",line:4,message:"Check edge case"}] }], blockers: [blocker] };
const laneStatus = { workspace_id: ws, active_priority: 1, workspace_limit: 4, workspace_remaining: 3, user_active_priority: 1, user_limit: 2, user_remaining: 1, reserved_normal_floor: 2 };
const taskLane = { workspace_id: ws, task_id: row.task_id, lane: "normal", task_lane_events: [] };
const plain = v => JSON.parse(JSON.stringify(v));
const ok = (json, status = 200) => ({ status, json });
function loader(overrides = {}, globals = {}) {
    const cache = new Map(Object.entries(overrides));
    const context = vm.createContext({ ...globals });
    function load(id) {
        assert.ok(!["./rivet_cloud", "./rivet_cloud_launch", "./rivet_cloud_decisions", "./rivet_run"].includes(id),
            `Legacy Camp client loaded: ${id}`);
        if (cache.has(id)) return cache.get(id);
        assert.match(id, /^\.\/[a-z_]+$/);
        const code = fs.readFileSync(path.join(base, id + ".js"), "utf8");
        const mod = { exports: {} };
        cache.set(id, mod.exports);
        vm.runInContext(`(function(module, exports, require) {${code}\n})`, context, { filename: id + ".js" })(mod, mod.exports, load);
        cache.set(id, mod.exports);
        return mod.exports;
    }
    return load;
}
function client() {
    const load = loader();
    const f = { calls: [], stored: token, seen: [], next: null };
    const services = {
        App: { Platform: "linux" },
        Secrets: { Available: () => true, GetAsync: async key => { f.seen.push(key); return f.stored; }, DeleteAsync: async () => { f.stored = null; } },
        Http: { FetchAsync: async r => { f.calls.push(plain(r)); return f.next; } },
    };
    f.session = load("./auth").create(services, "https://untrusted.invalid");
    f.cloud = load("./cloud").create(f.session);
    f.api = f.cloud.camp;
    return f;
}
test("native device and workspace headers, routes, methods, envelopes and exact bodies", async () => {
    const f = client();
    const spec = { ...input, effort: "high", subagents: false, subagent_model: "mix", subagent_effort: "mid", depends_on: ["prior"], owned_paths: ["src/*.go"], connectors: ["read-logs"] };
    const add = { full_name: repo.full_name, installation_id: 41, create_if_missing: true };
    const cases = [
        ["repos", [], "GET", "repos", null, ok({ repos: [repo] }), { repos: [repo] }],
        ["repo", ["17"], "GET", "repos/17", null, ok(repo), { repo }],
        ["addRepo", [add], "POST", "repos", add, ok(repo, 201), { repo }],
        ["bindInstallation", [41], "POST", "repos/installations", { installation_id: 41 }, ok(null, 204), {}],
        ["harnesses", [], "GET", "harnesses", null, ok({ harnesses: [harness] }), { harnesses: [harness] }],
        ["harness", [harness.name], "GET", "harnesses/" + harness.name, null, ok(harness), { harness }],
        ["updateHarness", [harness.name], "POST", "harnesses/" + harness.name + "/update", {}, ok(harness), { harness }],
        ["runners", [], "GET", "runners", null, ok({ runners: [runner] }), { runners: [runner] }],
        ["preflight", ["17"], "POST", "preflight", { repo_id: "17" }, ok(required), required],
        ["preflight", ["17"], "POST", "preflight", { repo_id: "17" }, ok({ eligible: true }), { eligible: true }],
        ["gitStatus", [], "GET", "git/status", null, ok(git), git],
        ["gitConnect", [], "GET", "git/connect/start", null, ok({ connectUrl: link }), { connectUrl: link }],
        ["tasks", [], "GET", "tasks", null, ok({ tasks: [blocked] }), { tasks: [blocked] }],
        ["task", [row.task_id], "GET", "tasks/job.a-1", null, ok(row), { task: row }],
        ["createTask", [spec], "POST", "tasks", spec, ok({ ...row, ...spec }, 201), { task: { ...row, ...spec } }],
        ["answer", [row.task_id, blocker.blocker_id, "Yes."], "POST", "tasks/job.a-1/answer", { blocker_id: blocker.blocker_id, answer: "Yes." }, ok(null, 204), {}],
        ["cancelTask", [row.task_id], "DELETE", "tasks/job.a-1", null, ok(null, 204), {}],
        ["evidence", [row.task_id], "GET", "tasks/job.a-1/evidence", null, ok(evidence), { evidence }],
    ];
    for (const [name, args, method, route, body, response, expected] of cases) {
        f.next = response;
        const before = f.calls.length;
        const received = await f.api[name](ws, ...args);
        assert.deepEqual(plain(received), { ok: true, ...expected }, name);
        assert.equal(f.calls.length, before + 1);
        const call = f.calls.at(-1);
        assert.equal(call.url, origin + root + route);
        assert.equal(call.method, method);
        assert.equal(call.headers.authorization, "Bearer " + token);
        assert.equal(call.headers["x-workspace-id"], ws);
        assert.equal(call.headers.accept, "application/json");
        assert.deepEqual(call.json || null, body);
        assert.ok(!JSON.stringify(received).includes(token));
    }
    assert.deepEqual([...new Set(f.seen)], ["smore.session"]);
});
test("invalid workspace, identifier and body never reach transport", async () => {
    const f = client();
    for (const id of ["", "not-a-uuid", ws.toUpperCase(), "00000000-0000-0000-0000-000000000000", ws + "\n", null]) {
        assert.equal((await f.api.tasks(id)).reason, "workspace_required");
    }
    for (const key of ["..", "/api/camp/git", "a%2fb", "a?b", "a#frag", "a b", "a\n", "a".repeat(129), undefined, 7]) {
        for (const name of ["task", "evidence", "cancelTask", "harness", "updateHarness"]) {
            assert.equal((await f.api[name](ws, key)).reason, "invalid_request");
        }
    }
    for (const key of ["0", "01", 17, "-1", "9223372036854775808", "17/.."]) assert.equal((await f.api.preflight(ws, key)).ok, false);
    for (const extra of [{workspace_id: other}, {payment: "x"}, {prompt:" "}, {subagents: "yes"}, {model: "-fake"}, {harness: "/h"}, {connectors:[{}]}, {depends_on:["other","other"]}, {owned_paths:["../file"]}]) {
        assert.equal((await f.api.createTask(ws, { ...input, ...extra })).ok, false);
    }
    for (const name of ["o/..", "o/.", "test", "o/r/a", "https://invalid"]) assert.equal((await f.api.addRepo(ws,{ full_name:name })).ok,false);
    assert.equal((await f.api.answer(ws, "job", "bad/id", "yes")).ok,false);
    assert.equal((await f.api.answer(ws, "job", "q", " ")).ok,false);
    assert.equal((await f.api.answer(ws, "job", "q", "🪵".repeat(4096)+"!")).reason,"too_large");
    assert.deepEqual(f.calls, []);
    f.next = ok(null,204);
    assert.equal((await f.api.answer(ws, "job", "q", "🪵".repeat(4096))).ok,true);
});
test("sign-out, no alternate credentials, refusal, outages and typed Git denial", async () => {
    const f = client();
    f.stored = "smk_dummy";
    assert.equal((await f.api.tasks(ws)).reason, "signed_out");
    assert.equal(f.calls.length,0);
    f.stored = token;
    for (const [status, reason] of [[401,"signed_out"],[0,"offline"],[403,"forbidden"],[404,"not_found"],[409,"conflict"],[429,"rate_limited"],[402,"budget_exceeded"],[503,"unavailable"]]) {
        f.next = ok({ error: "sensitive_identifiers", detail:"hidden" }, status);
        assert.deepEqual(plain(await f.api.tasks(ws)), {ok:false,reason,status});
    }
    f.next = ok(required, 403);
    assert.deepEqual(plain(await f.api.createTask(ws,input)), {ok:false,status:403,...required});
    f.next = ok({error:"camp_git_unavailable"},503);
    assert.equal((await f.api.gitConnect(ws)).reason,"camp_git_unavailable");
});
test("fail closed on malformed, mismatched and cross-tenant responses", async () => {
    const f = client();
    const cases = [
        ["tasks", [], {tasks:null}], ["tasks", [], {tasks:[{...row,workspace_id:other}]}],
        ["task", ["abc"], row], ["repos", [], {repos:[{...repo,workspace_id:other}]}],
        ["runners", [], {runners:[{...runner,workspace_id:other}]}], ["harnesses", [], {harnesses:[{...harness,models:[""]}]}],
        ["preflight", ["17"], {eligible:"true"}], ["gitStatus", [], {connected:true}],
        ["evidence", [row.task_id], {...evidence, attempts:[{...attempt,task_id:"other"}]}],
        ["evidence", [row.task_id], {...evidence, sessions:[{...attempt,workspace_id:other}]}],
        ["evidence", [row.task_id], {...evidence, reviews:[{...evidence.reviews[0],findings:[{path:"a"}]}]}],
        ["tasks", [], {tasks:[{...row,state:["queued"]}]}],
    ];
    for (const [name,args,body] of cases) {
        f.next = ok(body);
        assert.equal((await f.api[name](ws,...args)).reason,"invalid_response", name);
    }
    for(const url of [start, "https://github.com/oauth", link + "&access_token=x", link + "#x", start + "?link=../h", link.replace("app.", "other."), "javascript:alert(1)"]) {
        f.next = ok({connectUrl:url});
        assert.equal((await f.api.gitConnect(ws)).ok,false);
    }
});
test("unrelated account pagination, billing, model prices and checkout stay intact",async()=>{
    const f = client();
    const pages = [ok({items:[{id:ws,name:"A"}],nextCursor:"a b"}),ok({items:[{id:other,name:"B"}]})];
    f.session.request = async (method,url,body,id)=>{ f.calls.push({method,url,body,id}); return pages.shift()||f.next; };
    assert.equal((await f.cloud.workspaces()).items.length,2);
    assert.equal(f.calls[1].url,"/api/workspaces?cursor=a%20b");
    f.next=ok({available:true,packs:[{pack:0,credits:11}],credits:{total:42},you:{monthly_limit:0}});
    const billing = (await f.cloud.billing(ws)).billing;
    assert.equal(billing.packs[0].credits,11);
    assert.equal(billing.limit,0);
    assert.equal(billing.credits,42);
    f.next=ok({data:[{id:"a",credits_per_1m:{input:7}}]});
    assert.equal((await f.cloud.models(ws)).models[0].creditsCached,7);
    f.next=ok({url:"https://checkout.invalid",checkout_id:"x"});
    assert.ok((await f.cloud.startCheckout(ws,{pack:0})).ok);
    assert.deepEqual(plain(f.calls.at(-1).body),{kind:"credits",pack:0,source:"app"});
    f.next=ok({id:"x",status:"paid",credits:42});
    assert.equal((await f.cloud.checkout(ws,"x")).status,"paid");
});

function signal() {
    const listeners = [];
    return { Connect(fn){ listeners.push(fn); }, Fire(...args){ for(const fn of listeners)fn(...args); }, Version(){return 1;} };
}
test("the complete init dependency graph selects the native installer before any window setup",()=>{
    const load=loader({"@opencode/plugin":{defineWindow:fn=>fn},"@opencode/ui":{}},{task:{}});
    assert.equal(typeof load("./init"),"function");
    assert.equal(typeof load("./camp_cloud").install,"function");
    assert.equal(typeof load("./camp_rivet_local").install,"function");
    assert.equal(typeof load("./penny_local").install,"function");
});
async function desktop(role = "member") {
    const f = { calls:[], outputs:[], notices:[], dialogs:[], commands:{}, local:[], picks:[], timers:new Set(), errors:[], keys:[], scope:"one", identity:user };
    const pending = new Set();
    function spawn(fn) {
        const p = Promise.resolve().then(fn).catch(e=>f.errors.push(e)).finally(()=>pending.delete(p));
        pending.add(p);
    }
    const task = {spawn, defer:spawn, delay(seconds,fn){ const item={seconds,fn};f.timers.add(item);return item;}, cancel(item){f.timers.delete(item);}};
    f.settle=async()=>{while(pending.size) await Promise.all([...pending]);if(f.errors.length) throw f.errors.shift();};
    const team = {read:()=>({members:[{preset:"rivet",id:"rivet-7"}]}),roster:{scope:()=>f.scope},changed:signal()};
    const localWork = {read:()=>({items:[{id:"local-1",state:"running"}],available:true}), changed: signal(),
        refresh:more=>f.local.push(["refresh",more]), open:(id,result)=>f.local.push(["open",id,result])};
    const stores = new Map([["onboarding",{stage:"done",modelChecked:true,userId:user,account:"in"}],["account",{workspaceId:ws}]]);
    f.stores=stores;
    f.routes = {
        "GET repos":ok({repos:[repo]}), "POST repos":ok(repo,201), "POST repos/installations":ok(null,204), "GET harnesses":ok({harnesses:[harness]}), "GET runners":ok({runners:[runner]}),
        "POST preflight":ok({eligible:true}), "GET git/status":ok(git), "GET git/connect/start":ok({connectUrl:link}),
        "POST tasks":ok(row,201), "GET tasks":ok({tasks:[blocked]}), "GET tasks/job.a-1":ok(blocked),
        "GET lane":ok(laneStatus), "GET tasks/job.a-1/lane":ok(taskLane),
        "GET tasks/job.a-1/evidence":ok(evidence), "DELETE tasks/job.a-1":ok(null,204), "POST tasks/job.a-1/answer":ok(null,204),
    };
    const Http = { FetchAsync: async r=>{
        const url = r.url.slice(origin.length);
        if(url==="/api/me") return ok({email:"dev@example.invalid",id:f.identity});
        if(url==="/api/workspaces")return ok({items:[{id:ws,name:"Workspace A",role},{id:other,name:"Workspace B"}]});
        if(url==="/api/billing/models")return ok({available:false});
        if(url==="/api/models/v1/models")return ok({data:[]});
        const key = r.method+" "+url.slice(root.length);
        f.calls.push({key,...plain(r)});
        if(!r.url.startsWith(origin+root)||!f.routes[key]||r.headers.authorization!=="Bearer "+token||r.headers["x-workspace-id"]!==ws)f.errors.push(Error("Unexpected request "+r.url));
        return typeof f.routes[key]==="function" ? f.routes[key](r) : f.routes[key];
    }};
    async function pick(spec){
        f.dialogs.push(plain(spec));
        const value = f.picks.shift();
        if (typeof value === "function") return value(spec);
        if (spec.options && value && !spec.options.some(row=>row.value===value)) f.errors.push(Error("No option: "+value));
        return value;
    }
    const no = ()=>{};
    const changes = new Map();
    const services = {
        Http, App:{Platform:"linux",Arg:()=>"",Route:()=>({kind:"home"})},
        Secrets:{Available:()=>true,GetAsync:async k=>{f.keys.push(k);return token;}},
        Store:{Value(k,def){
            if(k.startsWith("rivet-cloud"))f.errors.push(Error("Legacy store activated: "+k));
            if(!stores.has(k))stores.set(k,def);
            if(!changes.has(k))changes.set(k,signal());
            return {Get:()=>stores.get(k),Set:v=>{stores.set(k,v);changes.get(k).Fire();},Changed:changes.get(k),Version:()=>1};
        }},
        Dialog:{IsOpen:()=>false,PromptAsync:pick,SelectAsync:pick,ConfirmAsync:pick,AlertAsync:async spec=>f.dialogs.push(plain(spec))},
        System:{OpenExternal:url=>f.outputs.push(url)},Commands:{Run:id=>f.local.push(id)},
        Toast:{Info:(...args)=>f.notices.push(args),Success:(...args)=>f.notices.push(args),Error:(...args)=>f.errors.push(Error(args.join(" ")))},
        Models:{List:()=>[],SetBadges:no,Changed:signal()},Sessions:{Changed:signal(),RoutedChanged:signal()},Server:{OnEvent:()=>signal()},
        I18n:{T:k=>k,Locale:()=>({id:"en"}),Has:()=>false,Changed:signal()},Process:{},
    };
    const ctx = {id:"smore-openwork",GetService:k=>services[k]||{},CreateSignal:signal,CreateEditor:()=>({SetText:no,Text:()=>""}),
        Disposing:signal(),FocusChanged:signal(),AddSettingsPage:no,AddTheme:no,AddSlot:no,AddCodeBlock:no,AddTitlebarItem:()=>({Refresh:no}),
        AddCommand(c){ assert.ok(!f.commands[c.id]);f.commands[c.id]=c;}, AddDialog:c=>{if(c.id==="rivet-cloud")f.errors.push(Error("Legacy dialog registered"));}};
    f.ctx=ctx;
    const overrides = {
        "@opencode/plugin":{defineWindow:fn=>({__setup:fn})}, "@opencode/ui":{}, "./kit":{init:no}, "./camp_scene":{create:()=>({})},
        "./memories":{create:()=>({}),install:no}, "./squad_panel":{install:no}, "./bring":{create:()=>({dispose:no,resumeCopy:no})},
        "./host_pages":{create:()=>({sidebarHidden:()=>false,addPage:no})}, "./camp_setup":{install:()=>team},
        "./providers":{ALL_ACCOUNTS:[],readConnectedIntegrationsAsync:async()=>null,seedOpenWorkDefaultsAsync:async()=>({ok:true})},
        "./upgrade":{run:camp=>{f.camp=camp;}}, "./gateway":{withdraw:async()=>({ok:true})},
        "./camp_work":{install:camp=>{camp.work=localWork;}}, "./camp_reports":{install:no}, "./penny_local":{install:no},
        "./camp_team":loader()("./camp_team"), "./screens":{forced:()=>null}, "./account_view":{}, "./account_dialogs":{},
    };
    for (const [, id] of fs.readFileSync(path.join(base,"init.js"),"utf8").matchAll(/require\("(\.\/[a-z_]+)"\)/g)) {
        if (!overrides[id] && !["./account_ui","./auth","./auth_flow","./camp_home","./camp_cloud","./readonly"].includes(id)) overrides[id]={};
    }
    const load = loader(overrides,{task,console:{error:msg=>f.errors.push(Error(msg))}});
    load("./init").__setup(ctx);
    await f.settle();
    f.home=load("./camp_home");
    assert.equal(f.camp.account.state().phase,"ready");
    assert.equal(f.calls.length,0);
    f.run=async (id,...picks)=>{ f.picks.push(...picks);f.commands[id].run();await f.settle();assert.deepEqual(f.picks,[]); };
    f.names=()=>f.calls.map(c=>c.key);
    return f;
}
test("real init, account_ui, auth, cloud and Home use the native Rivet commands; local path remains available",async()=>{
    const f=await desktop();
    assert.equal(f.commands["rivet-run"].slash.name,"rivet-run");
    assert.equal(f.commands["rivet-cloud"].slash.name,"camp-target");
    assert.equal(f.commands["rivet-cloud-reply"].slash.name,"cloud-reply");
    await f.run("rivet-run","local");
    f.camp.work.open("local-1",true);
    f.camp.work.refresh(true);
    assert.deepEqual(f.local,["smore-openwork.rivet-engineering",["open","local-1",true],["refresh",true]]);
    await f.run("rivet-cloud","runners");
    await f.run("rivet-run","harnesses");
    assert.deepEqual(f.names(),["GET runners","GET harnesses"]);
    assert.ok(f.dialogs.some(d=>d.body?.includes("ci-linux")));
    assert.ok(f.dialogs.some(d=>d.body?.includes("org/model-y")));
    assert.deepEqual([...new Set(f.keys)],["smore.session"]);
});
test("one approved launch with discovered harness and model, board polling, evidence and disposal",async()=>{
    const f=await desktop();
    await f.run("rivet-run","launch","17",harness.name,input.model,input.prompt,"normal",true);
    assert.deepEqual(f.names(),["GET repos","POST preflight","GET git/status","GET harnesses","GET lane","POST tasks","GET tasks"]);
    assert.deepEqual(f.calls[5].json,{...input,lane:"normal"});
    const approval=f.dialogs.at(-1).body;
    for(const value of ["Workspace A","octo",repo.full_name,harness.name,input.model,input.prompt,"Normal queue","charges"]) assert.ok(approval.includes(value));
    assert.equal(f.timers.size,1);
    const cards=f.camp.work.read().items;
    assert.equal(cards[1].state,"needs-user");
    assert.equal(cards[1].questions[0].id,blocker.blocker_id);
    assert.equal(cards[1].memberId,"rivet-7");
    assert.equal(f.home.needsYou(f.camp),1);
    assert.equal(f.home.memberState(f.camp,"rivet-7"),"needs");
    f.picks.push("evidence");
    f.camp.work.open(cards[1].id);
    await f.settle();
    assert.ok(f.dialogs.at(-1).body.includes("feat/dev"));
    assert.ok(f.dialogs.at(-1).body.includes("changes_requested"));
    assert.ok(f.dialogs.at(-1).body.includes("f.go:4 · Check edge case"));
    const t=[...f.timers][0]; f.timers.delete(t);t.fn();await f.settle();
    assert.equal(f.names().at(-1),"GET tasks");
    assert.ok(f.names().every(n=>!n.includes("/events")));
    f.ctx.Disposing.Fire();
    assert.equal(f.timers.size,0);
    assert.equal(f.camp.work.read().items.length,1);
    assert.ok(!JSON.stringify([...f.stores]).includes(input.prompt));
});
test("Git refusal offers bound browser flow, never a generic URL, token or task",async()=>{
    const f=await desktop();
    f.routes["POST preflight"]=ok(required);
    f.routes["GET git/status"]=ok({connected:false,connectUrl:start});
    await f.run("rivet-run","launch","17",true);
    assert.deepEqual(f.names(),["GET repos","POST preflight","GET git/status","GET git/connect/start"]);
    assert.deepEqual(f.outputs,[link]);
    f.routes["GET git/connect/start"]=ok({connectUrl:"https://untrusted.invalid?link=x"});
    await f.run("rivet-cloud","git",true);
    assert.deepEqual(f.outputs,[link]);
    assert.ok(!JSON.stringify([f.dialogs,f.notices,f.outputs,[...f.stores]]).includes(token));
});
test("user cancellation and changed workspace or identity prevent mutations",async()=>{
    const f=await desktop();
    await f.run("rivet-run","launch","17",harness.name,input.model,input.prompt,"normal",false);
    await f.run("rivet-cloud","repos","add",repo.full_name,"create",false);
    assert.ok(f.names().every(k=>!["POST tasks","POST repos"].includes(k)));
    await f.run("rivet-cloud","tasks",null);
    assert.equal(f.camp.work.read().items.length,2);
    await f.run("rivet-cloud-reply",row.task_id,"Yes.",()=>{f.identity="changed";return true;});
    assert.ok(!f.names().includes("POST tasks/job.a-1/answer"));
    assert.equal(f.camp.work.read().items.length,1);
    f.identity=user;
    await f.run("rivet-cloud","tasks",row.task_id,"cancel",async()=>{await f.camp.account.pick(other);return true;});
    assert.ok(!f.names().includes("DELETE tasks/job.a-1"));
    assert.equal(f.camp.work.read().items.length,1);
    assert.equal(f.timers.size,0);
});
test("approved repo creation, answer and cancellation handle 201 and 204",async()=>{
    const f=await desktop();
    await f.run("rivet-cloud","repos","add",repo.full_name,"create",true);
    assert.deepEqual(f.calls.at(-1).json,{full_name:repo.full_name,create_if_missing:true});
    await f.run("rivet-cloud-reply",row.task_id,"Yes.",true);
    assert.deepEqual(f.calls.find(c=>c.key==="POST tasks/job.a-1/answer").json,{blocker_id:blocker.blocker_id,answer:"Yes."});
    await f.run("rivet-cloud","tasks",row.task_id,"cancel",true);
    assert.equal(f.names().filter(k=>k==="DELETE tasks/job.a-1").length,1);
});
test("uncertain launch never retries; stale reads never cross account boundaries",async()=>{
    const f=await desktop();
    f.routes["POST tasks"]=ok(null,0);
    await f.run("rivet-run","launch","17",harness.name,input.model,input.prompt,"normal",true);
    assert.equal(f.names().filter(k=>k==="POST tasks").length,1);
    assert.match(f.notices.at(-1)[0],/before retrying/);
    f.routes["GET tasks"]=ok({tasks:[{...row,user_id:"unrelated"}]});
    await f.run("rivet-cloud","tasks");
    assert.equal(f.camp.work.read().items.length,1);
    f.routes["GET tasks"]=()=>{f.scope="two";return ok({tasks:[row]});};
    await f.run("rivet-cloud","tasks");
    assert.equal(f.camp.work.read().items.length,1);
});
test("GitHub return checks push access without starting the task",async()=>{
    const f=await desktop();
    f.routes["POST preflight"]=ok(required);
    f.routes["GET git/status"]=ok({connected:false,connectUrl:"https://untrusted.invalid"});
    await f.run("rivet-run","launch","17",true,()=>{
        f.routes["GET git/status"]=ok(git);
        f.routes["POST preflight"]=ok({eligible:true});
        return true;
    });
    assert.deepEqual(f.outputs,[link]);
    assert.deepEqual(f.names(),["GET repos","POST preflight","GET git/status","GET git/connect/start","GET git/status","POST preflight"]);
    assert.deepEqual(f.notices.at(-1),["GitHub connected",git.github_login]);
});
test("workspace admins can bind a GitHub App installation only after approval",async()=>{
    const member=await desktop();
    await member.run("rivet-run","repos",null);
    assert.ok(!member.dialogs.at(-1).options.some(r=>r.value==="bind"));
    const f=await desktop("admin");
    await f.run("rivet-run","repos","bind","041");
    await f.run("rivet-run","repos","bind","41",false);
    assert.ok(!f.names().includes("POST repos/installations"));
    await f.run("rivet-run","repos","bind","41",true);
    assert.equal(f.calls.at(-1).key,"POST repos/installations");
    assert.deepEqual(f.calls.at(-1).json,{installation_id:41});
});
test("a saved workspace change between windows clears Home, cancels the timer and invalidates queued commands",async()=>{
    const f=await desktop();
    await f.run("rivet-run","tasks",null);
    const card=f.camp.work.read().items[1];
    f.camp.work.open(card.id);
    f.ctx.GetService("Store").Value("account").Set({workspaceId:other});
    await f.settle();
    assert.deepEqual(f.names(),["GET tasks"]);
    assert.equal(f.home.needsYou(f.camp),0);
    assert.equal(f.timers.size,0);
    await f.run("rivet-run","launch");
    assert.deepEqual(f.names(),["GET tasks"]);
    await f.run("rivet-run","local");
    assert.deepEqual(f.local,["smore-openwork.rivet-engineering"]);
});
test("a late poll cannot overwrite a newer response or reinsert hidden cards",async()=>{
    const f=await desktop();
    await f.run("rivet-run","tasks",null);
    const early=Promise.withResolvers();
    const second=Promise.withResolvers();
    const seen=Promise.withResolvers();
    let order=0;
    f.routes["GET tasks"]=()=>{
        if(++order===1)return early.promise;
        seen.resolve();
        return second.promise;
    };
    f.camp.work.refresh();
    f.camp.work.refresh();
    await seen.promise;
    early.resolve(ok({tasks:[{...row,state:"failed"}]}));
    await new Promise(resolve=>setImmediate(resolve));
    second.resolve(ok({tasks:[{...row,state:"running"}]}));
    await f.settle();
    assert.equal(f.home.memberState(f.camp,"rivet-7"),"working");
    const after=Promise.withResolvers();
    f.routes["GET tasks"]=()=>after.promise;
    f.camp.work.refresh();
    f.picks.push("hide");
    f.commands["rivet-run"].run();
    await new Promise(resolve=>setImmediate(resolve));
    after.resolve(ok({tasks:[row]}));
    await f.settle();
    assert.equal(f.timers.size,0);
    assert.equal(f.camp.work.read().items.length,1);
});
test("sign-out, a lost permission, or disposal clears cloud data; simulation screens install no commands",async()=>{
    const f=await desktop();
    await f.run("rivet-run","tasks",null);
    f.routes["GET tasks"]=ok({detail:"raw backend detail"},403);
    await f.run("rivet-run","tasks");
    assert.match(f.notices.at(-1)[0],/access/);
    assert.equal(f.camp.work.read().items.length,1);
    assert.equal(f.timers.size,0);
    f.routes["GET tasks"]=ok({tasks:[row]});
    await f.run("rivet-run","tasks",null);
    await f.camp.account.signedOut();
    await f.settle();
    assert.equal(f.camp.work.read().items.length,1);
    assert.equal(f.timers.size,0);
    assert.equal(loader()("./camp_cloud").install({forced:{name:"home"}}),undefined);
    const g=await desktop();
    g.routes["GET git/connect/start"]=()=>{g.ctx.Disposing.Fire();return ok({connectUrl:link});};
    await g.run("rivet-run","git",true);
    assert.deepEqual(g.outputs,[]);
});

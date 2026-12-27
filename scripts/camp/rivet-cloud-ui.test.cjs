"use strict";
// Synthetic native host: all Cloud requests are mocked and Python sockets are disabled.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const dir = path.join(__dirname, "../../packages/desktop/plugins/smore-openwork");
const stateModule = {exports:{}}; vm.runInNewContext(fs.readFileSync(path.join(dir, "rivet_cloud_state.js"),"utf8"),{module:stateModule}); const state = stateModule.exports;
const script = name => fs.readFileSync(path.join(dir, name + ".js"), "utf8");
function wire(mime,path,body,since="") {
    const m={exports:{}};
    vm.runInNewContext(script("rivet_cloud")+"\nmodule.exports.reader = READER;", { module:m, require:()=>({}) });
    const parsed=require("node:child_process").spawnSync("python3",["-I","-B",__dirname+"/rivet-cloud-offline.py"],{
       input:JSON.stringify({reader:m.exports.reader,mime,path,body,since}),encoding:"utf8",env:{PATH:process.env.PATH,TMPDIR:__dirname}
    });
    assert.equal(parsed.status,0,parsed.stderr);
    return JSON.parse(parsed.stdout);
}
const {test:check} = require("node:test");
const signal = () => {
    const callbacks = [];
    return {Version() {}, Connect(fn) { callbacks.push(fn); }, Fire(...args) { for (const fn of callbacks) fn(...args); }};
};
const response = json => ({ok:true, status:200, json, text:JSON.stringify(json)});
const live = "/api/state?view=live";
const jobs = [
    {id:"run:alpha", session:"aaaaaaaa…aaaa", team:"school", name:"A", status:"running", agents:{started:1,active:1}},
    {id:"run:beta", session:"bbbbbbbb…bbbb", team:"school", name:"B", state:"needs", question_id:"q-1234567890abcdef", needs_what:"Choose blue or red"},
    {id:"run:gamma",session:"cccccccc…cccc",team:"other",name:"C",status:"running"},
];
const doc = (seq = 1, rows = jobs, epoch = "stable") => ({epoch,sequence:seq,state_id:String(seq).padStart(16,"0"),teams:[{id:"school"},{id:"other"}],jobs:rows});
const paint = d => ({event:"state",data:d,id:[d.epoch,d.sequence,d.state_id].join(".")});
const patch = (from, seq, set, epoch) => {
    const d = doc(seq, jobs, epoch);
    return {event:"patch",id:paint(d).id,data:{from,sequence:seq,set:{state_id:d.state_id},rows:{jobs:{set}}}};
};
const target = {id:"school-connection",profile:"sandbox",team:"school",principal:"fixture",label:"School",base:"https://offline.invalid",secret:"synthetic"};
const other = {...target,id:"other-connection",team:"other",label:"Other",base:"https://second.invalid"};
const yes = body => ({ok:true, stdout:JSON.stringify(body)});
const blank = {ok:false,status:404};
const node = (props,children) => ({...props,children});
const kit = new Proxy({init(){},begin(){},text:value=>({text:value}),rowMain:(title,desc)=>({text:title,desc})}, {get:(obj,key)=>obj[key]||node});
const ui = new Proxy({},{get:()=>node});
const team = {members:[{preset:"rivet",id:"member-r",name:"Rivet",face:"raccoon"}]};
function load(name,task) {
    const deps = {"./rivet_cloud_state":state,"./kit":kit,"@opencode/ui":ui,"./camp_team":{DEFAULT_TEAM:team,normalize:t=>t},"./camp_work":{}};
    const m = {exports:{}};
    if(name==="rivet_cloud") deps["./rivet_run"]=load("rivet_run",task);
    if(name==="rivet_run") deps["./rivet_cloud_launch"]=load("rivet_cloud_launch",task);
    if(name==="rivet_cloud") deps["./rivet_cloud_decisions"]=load("rivet_cloud_decisions",task);
    vm.runInNewContext(script(name), { module:m,task,require:k=>{assert.ok(k in deps, "Unexpected dependency "+k);return deps[k];} },{filename:name+".js"});
    return m.exports;
}
const cloud = load("rivet_cloud");
function readFixture() {
    const f = {saved:null, paths:[], current:doc(), streams:[], reloads:0, request:()=>blank, time:1000};
    f.open = (args = {}) => cloud.createReader({
        target,cached:f.saved,now:()=>++f.time,save:s=>f.saved=s,changed(){},reload:()=>f.reloads++,
        request:async path=>{f.paths.push(path);return path===live ? (f.current ? response(f.current) : {ok:false,status:0}) : f.request(path);},
        stream:async(since,event,exit)=>{const s={since,event,exit,closed:false,close(){this.closed=true;}};f.streams.push(s);return s;},
        ...args,
    });
    f.reader = f.open();
    return f;
}
function flatten(n) { return !n ? [] : [n].concat(Array.isArray(n.children) ? n.children.flatMap(flatten) : []); }
async function app() {
    const f = {data:doc(), paths:[], profile:"sandbox", streams:[], routes:new Map(), value:"sandbox", answer:other.id, errors:[], views:new Map()};
    const pending = new Set();
    Object.assign(f,{
        prompts:[], confirms:[], choices:[], notices:[], posts:[], grant:true,
        prompt:async spec=>spec.title==="Workspace file path"?"fixture.txt":"Blue",
        confirm:async spec=>false, select:async spec=>spec.title==="Rivet execution target"?f.answer:spec.options[0]?.value,
        post:async r=>f.grant?response({job:decodeURIComponent(r.path.split("/").at(-1)),id:"fixture-msg",queued_at:"2026-12-27T00:00:00Z"}):{ok:false,status:403},
    });
    function run(fn) {
        const job = Promise.resolve().then(fn).catch(err=>f.errors.push(err)).finally(()=>pending.delete(job));
        pending.add(job);
        return job;
    }
    const task = {spawn:run,defer:run,delay:(seconds,fn)=>{f.timer=fn;return 1;},cancel(){}};
    f.settle = async()=>{ while(pending.size) await Promise.all([...pending]); if(f.errors.length) throw f.errors.shift(); };
    const storage = new Map([["rivet-cloud-targets",[target,other]],["rivet-cloud-selected",target.id],["camp",team]]);
    const services = {
        Store:{Value(k,def){ if(!storage.has(k)) storage.set(k,def); return {Get:()=>storage.get(k),Set:v=>storage.set(k,v),Changed:signal()}; }},
        Secrets:{GetAsync:async()=>"synthetic-only"},
        Dialog:{Open(){},PromptAsync:async spec=>{f.prompts.push(spec);return f.prompt(spec);},
            SelectAsync:async spec=>{f.choices.push(spec);return f.select(spec);},
            ConfirmAsync:async spec=>{f.confirms.push(spec);return f.confirm(spec);}},
        Toast:{Info:t=>f.notices.push(t)},
        Process:{
            RunAsync:async spec=>{
                if(spec.args.at(-1).startsWith("import hashlib,sys;"))return {ok:true,stdout:require("node:crypto").createHash("sha256").update(spec.stdin).digest("hex")};
                const r=JSON.parse(spec.stdin);
                if(r.method==="POST"){f.posts.push({path:r.path,base:r.base,body:r.body});return yes(await f.post(r));}
                if(r.method==="GET"&&r.path.startsWith("/api/decisions?"))return yes(response({decisions:[]}));
                assert.ok(spec.args.at(-1).includes("method='GET'"));
                assert.ok(!JSON.stringify(spec.args).includes("synthetic-only"));
                f.paths.push(r.path);
                if(r.path===live && f.liveHook)return yes(await f.liveHook());
                if(r.path===live) return yes(f.data ? response(f.data) : {ok:false,status:0});
                if(f.routes.has(r.path)) return yes(await f.routes.get(r.path)());
                if(r.path==="/api/sessions/run%3Aalpha") return yes(response({name:"alpha",session_id:"aaaaaaaa-1111-2222-3333-44444444aaaa",team:"school",confirmed_agents:{"agent-full-id":"running"}}));
                if(r.path.startsWith("/api/output/")) return yes(response({entries:[{text:r.path.endsWith("alpha")?"RESULT-A":"RESULT-B"}]}));
                return yes({ok:false,status:403});
            },
            Spawn:spec=>{
                const r=JSON.parse(spec.stdin);
                assert.equal(r.path,"/api/events?view=live");
                const child={Output:signal(),Exited:signal(),Running:()=>true,Kill(){},push(event){this.Output.Fire("stdout",JSON.stringify(event)+"\n");}};
                f.streams.push(child); return child;
            },
        },
        I18n:{Has:()=>false,Locale:()=>({id:"en"})},
    };
    const ctx = { GetService:key=>services[key],CreateSignal:signal,AddCommand:c=>f.views.set(c.id+"-command",c),AddDialog:d=>f.views.set(d.id,d),Disposing:signal() };
    const view = {Handler:f=>f};
    const camp = {ctx,team:{roster:{scope:()=>f.profile},read:()=>team,changed:signal()},work:{changed:signal(),read:()=>({items:[],available:true}),refresh(){},open(){throw Error("unexpected local open");}}};
    const home = load("camp_home",task);
    home.install(camp); load("rivet_cloud",task).install(camp);
    f.read = ()=>camp.work.read().items;
    f.needs = ()=>home.needsYou(camp);
    f.draw = mode=>{storage.set("home",{view:mode,doneOpen:true});return flatten(home.draw(view,{props:{width:450}},camp));};
    f.detail = ()=>flatten(f.views.get("rivet-cloud").render(view)).map(v=>v.text).filter(Boolean).join(" | ");
    f.file = ()=>flatten(f.views.get("rivet-cloud").render(view)).find(v=>v.text==="Read a workspace file").onPress();
    f.pick = ()=>f.views.get("rivet-cloud-command").run();
    f.press = text => {
        const hit = flatten(f.views.get("rivet-cloud").render(view)).find(n=>n.text===text);
        assert.ok(hit && hit.onPress,"Missing enabled control "+text+" in "+f.detail());
        return hit.onPress();
    };
    f.answerButton = (mode="board") => {
        const button=f.draw(mode).find(n=>n.text==="Answer");
        assert.ok(button,"No Answer action on "+mode);
        return button.onPress();
    };
    f.enable = async()=> {f.confirm=async()=>true;await f.press("Enable reviewed replies");};
    f.grants = ()=>storage.get("rivet-cloud-reply-grants");
    f.command = ()=>f.views.get("rivet-cloud-reply-command").run();
    f.replace = rows=>{f.data=doc(f.data.sequence+1,rows);f.streams.at(-1).push(paint(f.data));};
    f.open = id=>camp.work.open(id,false);
    f.cache = ()=>storage.get("rivet-cloud-cache");
    f.switch = profile=>{f.profile=profile;camp.team.changed.Fire();};
    await f.settle();
    return f;
}
check("Replay, patch, gap, restart, offline sync, reset, scope",async()=>{
    const f=readFixture(), r=f.reader;
    await r.refresh();
    const [s]=f.streams;
    assert.equal(s.since,paint(doc()).id);
    s.event(paint(doc())); const change=patch(1,2,[{id:"run:alpha",state:"needs",needs_what:"Answer alpha"}]);
    s.event(change);s.event(change);
    assert.equal(r.records("r").length,2);
    assert.equal(r.records("r")[0].questions[0].text,"Answer alpha");
    const id=r.records("r")[0].id;
    s.event(patch(3,4,[]));assert.ok(s.closed);assert.equal(f.reloads,1);
    assert.equal(f.saved.lastEventId,change.id);assert.equal(f.saved.online,false);
    const previous=f.saved.lastSyncAt;
    r.close(false);const newer=f.open();
    f.current=null;await newer.refresh();
    assert.equal(newer.read().lastSyncAt,previous);
    assert.match(newer.records("r")[0].location,/Offline .*Last synced/);
    assert.equal(f.open({target:other}).records("r").length,0);
    f.current=doc(1,jobs,"new");await newer.refresh();
    assert.equal(newer.records("r").length,2);assert.equal(newer.records("r")[0].id,id);
    f.streams.at(-1).event(patch(1,2,[],"old"));
    assert.equal(f.reloads,2);assert.equal(newer.read().document.epoch,"new");
});
check("Normal membership revoke clears board, output and file routes, in-flight reads ignored",async()=>{
    const f=readFixture(),r=f.reader;await r.refresh();
    const gate=Promise.withResolvers(),started=Promise.withResolvers();
    f.request=path=>{if(path.startsWith("/api/output/")){started.resolve();return gate.promise;}return blank;};
    const out=r.output("run:alpha");await started.promise;
    f.current={...doc(2),teams:[{id:"other"}]};f.streams[0].event(paint(f.current));
    gate.resolve(response({entries:[{text:"OUTDATED"}]}));
    assert.equal((await out).stale,true);
    assert.equal(r.records("r").length,0);assert.equal(f.saved.document,null);
    assert.equal((await r.file("run:alpha","allowed.txt")).restricted,true);
    assert.equal(f.paths.some(p=>p.includes("/files/")),false);
});
check("A closed stream has no authority after membership revoke",async()=>{
    const f=readFixture(),r=f.reader;await r.refresh();const [s]=f.streams;
    f.current={...doc(2),teams:[{id:"other"}]};await r.refresh();
    assert.equal(s.closed,true);assert.equal(f.saved.document,null);
    s.event(paint(doc(1))); // one buffered state delivered before the killed child exits
    assert.ok(r.read().restricted && r.records("r").length===0,"Old stream restored "+r.records("r").length+" cards after membership removal");
});
check("A pending file read is scoped to the remote execution",async()=>{
    const f=readFixture(),r=f.reader;await r.refresh();
    f.request=p=>p.includes("/files/")?{ok:true,status:202,json:{id:"00000000000000000001-123456abcdef",state:"queued"}}:p.startsWith("/api/requests/")?response({kind:"files-read",job:"alpha",state:"done",output:{content_b64:"QS1PTEQ="}}):blank;
    const first=await r.file("run:alpha","fixture.txt");assert.equal(first.status,202);
    f.current=doc(2,[{...jobs[0],session:"dddddddd…dddd"}]);await r.refresh();
    const second=await r.file("run:alpha","fixture.txt");
    assert.ok(!second.json?.output?.content_b64,"execution replacement consumed old file request "+f.paths.at(-1));
});
check("Board and List IDs agree, one confirmed subagent, exact parent output, restricted file, target/profile switches",async()=>{
    const f=await app();const items=f.read();assert.equal(items.length,3);assert.equal(f.needs(),1);
    const [a,child,b]=items;assert.equal(a.id,child.parentWorkId);assert.equal(child.remoteAgentId,"agent-full-id");
    const ids=mode=>Array.from(f.draw(mode).filter(k=>k.key?.includes("cloud:")&& !k.key.startsWith("home-act-")),v=>v.key);
    assert.deepEqual(ids("board"),ids("list"));assert.equal(ids("board").length,3);
    const parent=f.draw("board").find(n=>n.key?.endsWith(a.id));
    flatten(parent).find(k=>k.text==="Open thread").onPress();await f.settle();
    assert.match(f.detail(),/RESULT-A/);
    f.file();await f.settle();assert.match(f.detail(),/restricted or unavailable/);
    f.pick();await f.settle();assert.equal(f.read().length,1);assert.equal(f.read()[0].remoteId,"run:gamma");
    assert.doesNotMatch(f.detail(),/RESULT-A|Read a workspace file/);
    assert.ok(!JSON.stringify(f.cache()).includes("synthetic-only"));
    f.switch("new");assert.equal(f.read().length,0);assert.equal(f.cache(),null);
    assert.ok(f.paths.every(p=>/^\/api\/(state\?view=live|output\/|sessions\/)/.test(p)));
});
check("A confirmed subagent's Open thread opens that agent",async()=>{
    const f=await app();
    const agent=f.draw("board").find(n=>n.key?.endsWith(":agent:agent-full-id"));
    flatten(agent).find(k=>k.text==="Open thread").onPress();await f.settle();
    assert.ok(!f.detail().includes("Parent job output"), "Opened "+f.paths.at(-1)+" showing "+f.detail());
});
check("Opening B while A is pending keeps B selected and showing B",async()=>{
    const f=await app(), gate=Promise.withResolvers(), started=Promise.withResolvers();
    f.routes.set("/api/output/run%3Aalpha",()=>{started.resolve();return gate.promise;});
    f.open(f.read()[0].id);await started.promise;
    await f.open(f.read()[2].id);assert.match(f.detail(),/RESULT-B/);
    gate.resolve(response({entries:[{text:"LATE-A"}]}));await f.settle();
    const shown=f.detail();
    f.file();await f.settle();
    assert.ok(shown.includes("RESULT-B"),"After B opened, dialog shows "+shown+" but file path is "+f.paths.at(-1));
});
check("Output and file affordance clear when a job moves out of the selected team",async()=>{
    const f=await app();f.open(f.read()[0].id);await f.settle();assert.match(f.detail(),/RESULT-A/);
    f.data=doc(2,[{...jobs[0],team:"other"},...jobs.slice(1)]);
    f.streams[0].push(paint(f.data));await f.settle();
    assert.equal(f.read().some(i=>i.remoteId==="run:alpha"),false);
    assert.doesNotMatch(f.detail(),/RESULT-A|Read a workspace file/);
});
check("Full membership revocation clears selection and output on the installed dialog",async()=>{
    const f=await app();f.open(f.read()[0].id);await f.settle();
    f.data={...doc(2),teams:[{id:"other"}]};f.streams[0].push(paint(f.data));await f.settle();
    assert.equal(f.read().length,0);assert.doesNotMatch(f.detail(),/RESULT-A|Read a workspace file/);
    assert.match(f.detail(),/access is restricted/);
});
check("Camp heartbeat without an event ID keeps the stream and stored cursor",async()=>{
    const f=readFixture(); await f.reader.refresh(); const [s]=f.streams;
    s.event(wire("text/event-stream","/api/events?view=live",'retry: 3000\n\nevent: heartbeat\ndata: {"generated_at":"2026-12-27T00:00:00Z","sequence":1}\n\n',s.since));
    assert.ok(!s.closed && f.reloads===0 && f.saved.online && f.saved.lastEventId===s.since,
        "heartbeat closed="+s.closed+", reloads="+f.reloads+", online="+f.saved.online);
});
check("Current stream stays live after old stream exit following reconnect",async()=>{
    const f=readFixture(); await f.reader.refresh();const [old]=f.streams;
    old.event(patch(3,4,[]));assert.ok(old.closed);f.current=doc(4);await f.reader.refresh();
    assert.equal(f.streams.length,2);old.exit();const online=f.reader.read().online;await f.reader.refresh();
    assert.ok(online&&f.streams.length===2, "stale exit marked online="+online+" and total opened streams="+f.streams.length);
});
check("Agent response matches the session shown on the board",async()=>{
    const f=readFixture();
    f.current=doc(1,[{...jobs[0],session:"aaaaaaaa…aaaa"}]);
    f.request=()=>response({name:"alpha",team:"school",session_id:"bbbbbbbb-1111-2222-3333-44444444bbbb",confirmed_agents:{"agent-from-B":"running"}});
    await f.reader.refresh();
    assert.equal(f.reader.records("r").some(row=>row.remoteAgentId==="agent-from-B"),false,"Mismatched agent rendered on old session");
});
check("Do not treat permitted JSON file content as management metadata",async()=>{
    const f=await app();f.open(f.read()[0].id);await f.settle();
    f.routes.set("/api/sessions/run%3Aalpha/files/fixture.txt",()=>wire("application/octet-stream","/api/sessions/run%3Aalpha/files/fixture.txt",JSON.stringify({state:"failed",fixture:"visible-proof"})));
    f.file();await f.settle();
    assert.ok(f.detail().includes("visible-proof"),"HTTP 200 raw file with JSON state=failed rendered as "+f.detail());
});
check("Read direct file bytes, retrieve a delayed file, reject unavailable files and paths",async()=>{
    const f=await app();f.open(f.read()[0].id);await f.settle();
    const file="/api/sessions/run%3Aalpha/files/fixture.txt";
    const rid="00000000000000000001-123456abcdef";
    const poll="/api/requests/"+rid;
    f.routes.set(file,()=>wire("application/octet-stream",file,"PERMITTED-TEXT"));
    f.file();await f.settle();assert.match(f.detail(),/PERMITTED-TEXT/);
    f.routes.set(file,()=>({ok:true,status:202,json:{id:rid,state:"queued",request:poll}}));
    f.file();await f.settle();assert.match(f.detail(),/file read is pending/);
    const text=Buffer.from("PERMITTED-LATER");
    const sha256=require("node:crypto").createHash("sha256").update(text).digest("hex");
    f.routes.set(poll,()=>wire("application/json",poll,JSON.stringify({id:rid,kind:"files-read",job:"alpha",state:"done",output:{content_b64:text.toString("base64"),sha256}})));
    f.file();await f.settle();assert.match(f.detail(),/PERMITTED-LATER/);
    f.routes.set(file,()=>blank);f.file();await f.settle();assert.match(f.detail(),/restricted or unavailable/);
    assert.ok(["/path","../path","f//g","f\\g","."].every(p=>!cloud.validFile(p)));
});

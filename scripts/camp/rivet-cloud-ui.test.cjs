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
function load(name,task,verifySteering) {
    const deps = {"./rivet_cloud_state":state,"./kit":kit,"@opencode/ui":ui,"./camp_team":{DEFAULT_TEAM:team,normalize:t=>t},"./camp_work":{}};
    const m = {exports:{}};
    if(name==="camp_home") deps["./camp_reports"]=load("camp_reports",task);
    if(name==="rivet_cloud") deps["./rivet_run"]=load("rivet_run",task);
    if(name==="rivet_run") deps["./rivet_cloud_launch"]=load("rivet_cloud_launch",task);
    if(name==="rivet_cloud") deps["./rivet_cloud_decisions"]=load("rivet_cloud_decisions",task,verifySteering);
    vm.runInNewContext(script(name), { module:m,task,require:k=>{assert.ok(k in deps, "Unexpected dependency "+k);return deps[k];} },{filename:name+".js"});
    if (name === "rivet_cloud_decisions" && verifySteering) {
        const install=m.exports.install;
        m.exports.install=(camp,connection)=>install(camp,connection,{verifySteering});
    }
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
async function app(proven=false) {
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
    const ctx = { GetService:key=>services[key],CreateSignal:signal,AddSlot:slot=>f.views.set(slot.id,slot),AddCommand:c=>f.views.set(c.id+"-command",c),AddDialog:d=>f.views.set(d.id,d),Disposing:signal() };
    const view = {Handler:f=>f};
    const camp = {ctx,team:{roster:{scope:()=>f.profile},read:()=>team,changed:signal()},work:{changed:signal(),read:()=>({items:[],available:true}),refresh(){},open(){throw Error("unexpected local open");}}};
    const home = load("camp_home",task);
    home.install(camp); load("rivet_cloud",task,proven ? async()=>f.grant : undefined).install(camp);
    const reports=f.views.get("camp-reports");
    assert.equal(reports.at,"session.message.footer");
    assert.equal(reports.render(view,{sessionId:"cloud",messageId:"foreign",completed:true}),null);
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

// Verified permission is supplied only by the synthetic host, never inferred
// from enabling a local preference or from a failed write attempt.
const answer = "Answer current question";
const message = "Message engineering owner";
const q=jobs[1];
const nextQ={...q,question_id:"q-2222222222222222",needs_what:"Choose blue or green"};
check("Read-only board shows the current question and a slash command cannot send",async()=>{
    const f=await app(true);f.grant=false;
    assert.ok(f.draw("board").some(n=>n.text===q.needs_what));
    await f.answerButton();f.command();await f.settle();
    assert.equal(f.choices[0].options[0].label,q.needs_what);
    assert.ok(f.notices.some(n=>n.includes("read-only")));
    assert.doesNotMatch(f.detail(),/Answer current|Message engineering/);
    assert.equal(f.prompts.length+f.confirms.length+f.posts.length,0);
});
check("Read-only user can read the complete question after opening from List",async()=>{
    const f=await app(true); f.grant=false;
    const shownInList=f.draw("list").some(n=>n.text===q.needs_what);
    await f.answerButton("list");await f.settle();
    assert.ok(shownInList || f.detail().includes(q.needs_what),"List lacks question; Answer opened "+f.detail());
});
check("A read-only key stays unable to submit after local enablement",async()=>{
    const f=await app(true);f.grant=false;await f.answerButton();await f.enable();
    if(f.detail().includes(answer)) await f.press(answer);
    await f.settle();
    assert.ok(f.posts.length===0,"Unverified grant led to a mock POST "+f.posts[0]?.path+" then server refusal: "+f.notices.at(-1)+"; button now hidden="+!f.detail().includes(answer));
});
check("Declining enablement, declining native answer and disabling all block submission",async()=>{
    const f=await app(true);await f.answerButton();await f.press("Enable reviewed replies");assert.ok(!f.detail().includes(answer));
    await f.enable();f.confirm=async()=>false;await f.press(answer);
    const review=f.confirms.at(-1);
    for(const text of [target.label,target.base,q.id,q.session,q.needs_what,q.question_id,"Blue","cost"])assert.ok(review.body.includes(text));
    await f.press("Disable reviewed replies");await f.settle();assert.ok(!f.detail().includes(answer));assert.equal(f.posts.length,0);
});
check("Reviewed answer uses the selected existing job, native approval and original question once",async()=>{
    const f=await app(true);await f.answerButton();await f.enable();
    await Promise.all([f.press(answer),f.press(answer)]);await f.settle();
    assert.equal(f.posts.length,1);const [one]=f.posts;
    assert.equal(one.path,"/api/steer/run%3Abeta");assert.equal(one.body.answers,q.question_id);
    assert.equal(one.body.text,"Blue");assert.equal(f.confirms.length,2);
    assert.ok(f.notices.some(n=>n.includes("Reply queued")));
});
check("Supersession while composing discards the old draft, no steering to replacement",async()=>{
    const f=await app(true);await f.answerButton();await f.enable();
    f.prompt=async()=>{f.replace([nextQ]);return "Old draft";};
    await f.press(answer);await f.settle();
    assert.ok(f.posts.length===0,"Native confirmation displayed replacement="+f.confirms.at(-1).body.includes(nextQ.question_id)+", submitted "+f.posts[0]?.body.text+" to "+f.posts[0]?.body.answers);
});
check("Supersession or target change during native confirmation blocks submission",async()=>{
    for(const change of [f=>f.replace([nextQ]),f=>f.switch("new-profile"),f=>f.replace([])]){
        const f=await app(true);await f.answerButton();await f.enable();
        f.confirm=async()=>{change(f);return true;};await f.press(answer);await f.settle();assert.equal(f.posts.length,0);
    }
});
check("A revoked membership hides answer and owner controls and disables the slash action",async()=>{
    const f=await app(true);await f.answerButton();await f.enable();
    f.data={...doc(2),teams:[{id:"other"}]};f.streams.at(-1).push(paint(f.data));await f.settle();
    assert.doesNotMatch(f.detail(),/Answer current|Message engineering|RESULT-B/);assert.equal(f.read().length,0);
    f.command();await f.settle();assert.equal(f.posts.length,0);
});
check("Job deleted while its dialog is open removes old output and all reply and file controls",async()=>{
    const f=await app(true);await f.answerButton();await f.enable();f.replace([jobs[0]]);await f.settle();
    if(f.detail().includes(answer))await f.press(answer);
    assert.equal(f.posts.length,0);
    assert.doesNotMatch(f.detail(),/Answer current|Message engineering|Read a workspace file|RESULT-B/);
});
check("Turning on replies while the target switches cannot enable them on the new target",async()=>{
    const f=await app(true), gate=Promise.withResolvers(), entered=Promise.withResolvers();
    f.confirm=async()=>{entered.resolve();return gate.promise;};
    const enable=f.press("Enable reviewed replies");await entered.promise;
    await f.press("Choose target");gate.resolve(true);await enable;await f.settle();
    assert.ok(f.detail().includes("Other"));assert.equal(Object.keys(f.grants()).length,0);
});
check("Changing target while an answer is being confirmed sends nothing",async()=>{
    const f=await app(true), gate=Promise.withResolvers(), entered=Promise.withResolvers();
    await f.answerButton();await f.enable();
    f.confirm=async()=>{entered.resolve();return gate.promise;};const send=f.press(answer);await entered.promise;
    await f.press("Choose target");gate.resolve(true);await send;await f.settle();
    assert.equal(f.posts.length,0);assert.ok(f.detail().includes("Other"));
});
check("A reply draft never transfers between two enabled camps with same root name",async()=>{
    const f=await app(true), gate=Promise.withResolvers(), entered=Promise.withResolvers();
    const qOther={...nextQ,team:"other",session:"cccccccc…cccc"};
    f.data=doc(1,[qOther]);await f.press("Choose target");await f.enable();
    f.data=doc();f.answer=target.id;await f.press("Choose target");await f.enable();await f.answerButton();
    f.prompt=async()=>{entered.resolve();return gate.promise;};
    const send=f.press(answer);await entered.promise;
    f.data=doc(1,[qOther]);f.answer=other.id;await f.press("Choose target");gate.resolve("First camp draft");await send;await f.settle();
    assert.ok(f.posts.length===0,"Native confirmation used second camp="+f.confirms.at(-1).body.includes(other.base)+", mock submission to "+f.posts[0]?.base+" for "+f.posts[0]?.body.answers);
});
check("Missing or non-engineering owner and missing question block after an enabled action",async()=>{
    for(const owner of [undefined,"platform-fixture","sec-fixture"]){
        const f=await app(true);f.replace([{...q,eng_owner:owner}]);await f.answerButton();await f.enable();
        await f.press(message);f.replace([{...q,state:"working",needs_what:null,question_id:undefined}]);
        await f.press(answer);await f.settle();
        assert.equal(f.confirms.length,1);assert.equal(f.posts.length,0);
    }
});
check("A question requesting merge and release authority stays on the original board",async()=>{
    const f=await app(true);f.replace([{...q,needs_what:"Approve production merge and release?",needs_who:"human"}]);
    await f.answerButton();await f.enable();f.prompt=async()=>"Approve this release";
    if(f.detail().includes(answer))await f.press(answer);await f.settle();
    assert.ok(f.posts.length===0,"Privileged question used generic "+f.posts[0]?.path+" despite disclaimer; no merge or release API called");
});
check("Final native review waits on a pending authorization refresh before posting",async()=>{
    const f=await app(true);await f.answerButton();await f.enable();
    const gate=Promise.withResolvers(),entered=Promise.withResolvers();
    f.confirm=async()=>{
        f.liveHook=()=>{entered.resolve();return gate.promise;};
        f.timer();await entered.promise;
        return true;
    };
    const sending=f.press(answer);
    await entered.promise;await new Promise(r=>setImmediate(r));
    const attempted=f.posts.length;
    gate.resolve({ok:false,status:403});await sending;await f.settle();
    assert.ok(attempted===0 && f.posts.length===0,"Mock POSTs before denied board refresh returned="+attempted+" after="+f.posts.length);
});
check("Changing target after a mock dispatch and before acknowledgment keeps the new target read-only and free of prior details",async()=>{
    const f=await app(true);await f.answerButton();await f.enable();
    const gate=Promise.withResolvers(),entered=Promise.withResolvers();
    f.post=()=>{entered.resolve();return gate.promise;};
    const sending=f.press(answer);await entered.promise;await f.press("Choose target");
    gate.resolve(response({job:q.id,id:"fixture-msg",queued_at:"2026-12-27T00:00:00Z"}));
    await sending;await f.settle();
    assert.match(f.detail(),/Other/);assert.doesNotMatch(f.detail(),/RESULT-B|Disable reviewed|Answer current/);
    assert.ok(f.notices.every(t=>!t.includes("Reply queued")));
    assert.equal(f.posts.length,1);assert.equal(f.posts[0].base,target.base);
});

check("ordinary keys stay read-only without a verified permission source",async()=>{
    const f=await app();await f.answerButton();await f.enable();
    assert.equal(f.posts.length,0);assert.equal(f.confirms.length,0);
    assert.doesNotMatch(f.detail(),/Answer current question|Message engineering owner|Disable reviewed replies/);
    assert.match(f.detail(),/does not expose verified reply permissions|original board/);
});
check("A caller-specific state grant still requires opt-in and the exact reviewed question",async()=>{
    const f=await app();
    f.data.permissions={sessions_steer:true};
    await f.answerButton();
    assert.doesNotMatch(f.detail(),/Answer current question/);
    await f.enable();
    await f.press(answer);
    assert.equal(f.posts.length,1);
    assert.equal(f.posts[0].body.answers,q.question_id);
    assert.equal(f.confirms.length,2);
});
check("Cached views, shared events and truthy strings cannot confer steering",async()=>{
    const f=await app();
    f.data.permissions={sessions_steer:"true"};
    await f.answerButton();
    f.streams.at(-1).push(paint({...f.data,permissions:{sessions_steer:true}}));
    await f.enable();
    assert.equal(f.confirms.length+f.posts.length,0);
    const r=readFixture();
    r.current.permissions={sessions_steer:true};
    await r.reader.refresh();
    assert.equal(r.reader.canSteer(),true);
    assert.equal(r.open().canSteer(),false);
    assert.equal(JSON.stringify(r.saved).includes("sessions_steer"),false);
});
check("Revoking steering without changing board data blocks a reviewed answer",async()=>{
    const f=await app();
    f.data.permissions={sessions_steer:true};
    await f.answerButton();await f.enable();
    f.confirm=async()=>{f.data.permissions={sessions_steer:false};return true;};
    await f.press(answer);await f.settle();
    assert.equal(f.posts.length,0);
    assert.doesNotMatch(f.detail(),/Answer current question/);
});
for (const change of [{session:"replacement"}, {team:"other"}, {archived_at:"2026-12-27T00:00:00Z"}])
check("The final permission refresh blocks a change to " + Object.keys(change)[0],async()=>{
    const f=await app();
    f.data.permissions={sessions_steer:true};
    await f.answerButton();await f.enable();
    let reads=0;
    f.confirm=async()=>{
        f.liveHook=async()=>{
            if (++reads===2) f.data={...doc(2,[{...q,...change}]),permissions:{sessions_steer:true}};
            return response(f.data);
        };
        return true;
    };
    await f.press(answer);await f.settle();
    assert.ok(reads>=2,"permission refresh did not run");
    assert.equal(f.posts.length,0);
});

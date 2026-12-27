const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { spawnSync } = require("node:child_process");
const { test } = require("node:test");
const root = path.resolve(__dirname,"../../packages/desktop/plugins/smore-openwork");
const stateValue = { exports: {} };
vm.runInNewContext(fs.readFileSync(path.join(root,"rivet_cloud_state.js"),"utf8"), { module: stateValue, exports: stateValue.exports });
const state = stateValue.exports;
const moduleValue = { exports: {} };
vm.runInNewContext(fs.readFileSync(path.join(root,"rivet_cloud.js"),"utf8")+"\nmodule.exports.readerSource = READER;", { module: moduleValue, exports: moduleValue.exports, require: (name) => name === "./rivet_cloud_state" ? state : {} });
const { createReader, validBase, validFile } = moduleValue.exports;
const target = { id: "fixture", profile: "profile/workspace", principal: "fixture-key", team: "team-one" };
function doc(sequence = 1, epoch = "epoch-one") { return { epoch, sequence, state_id: String(sequence).repeat(16), instance: {name:"Fixture Camp"}, teams:[{id:"team-one",name:"Fixture"}], jobs:[{id:"run:engineer",team:"team-one",name:"Engineering",status:"active",session:"remote-execution",last_activity_at:"2026-12-26T00:00:00Z",agents:{started:2,active:1}},{id:"run:other",team:"team-two",name:"Other team",status:"active"}] }; }
function id(value) { return `${value.epoch}.${value.sequence}.${value.state_id}`; }
function fixture() {
  let current = doc(), response = null, saved = null, reloads = 0, closed = 0, event, now = 100;
  const paths = [];
  const reader = createReader({ target, cached:null, save:(value)=>{saved=value;},changed(){},now:()=>++now,reload:()=>{reloads++;},request:async(path)=>{paths.push(path);return response || {ok:true,status:200,json:path.startsWith("/api/state") ? current : {job:"run:engineer",entries:[{id:"answer",text:"Synthetic result"}]},text:"Synthetic file"};},stream:async(since,fn)=>{event=fn;return {close(){closed++;}};} });
  return {reader,paths,event:(value)=>event(value),saved:()=>saved,reloads:()=>reloads,closed:()=>closed,setDoc:(value)=>{current=value;},setResponse:(value)=>{response=value;}};
}
test("Camp live patches deduplicate execution cards across replay, restart and stream reset",async()=>{
  const f=fixture();await f.reader.refresh();
  const initial=f.reader.records("rivet");assert.equal(initial.length,1);assert.equal(initial[0].remoteSessionId,"remote-execution");assert.equal(initial[0].agents.active,1);
  f.event({event:"state",id:id(doc()),data:doc()});assert.equal(f.reader.records("rivet").length,1);
  f.event({event:"patch",id:"epoch-one.2.2222222222222222",data:{from:1,sequence:2,set:{state_id:"2222222222222222"},rows:{jobs:{set:[{id:"run:engineer",state:"needs",needs_what:"Synthetic review"}]}}}});
  assert.equal(f.reader.records("rivet")[0].state,"needs-user");assert.equal(f.saved().lastEventId,"epoch-one.2.2222222222222222");
  f.event({event:"patch",id:"epoch-one.4.4444444444444444",data:{from:3,sequence:4,set:{state_id:"4444444444444444"}}});assert.equal(f.reloads(),1);assert.equal(f.reader.read().online,false);
  const restored=state.create(f.saved().scope,f.saved());assert.equal(restored.read().online,false);assert.equal(restored.read().lastSyncAt,f.saved().lastSyncAt);assert.equal(state.records(restored.read(),target,"rivet").length,1);
  const reset=doc(1,"epoch-two");f.setDoc(reset);await f.reader.refresh();assert.equal(f.reader.records("rivet").length,1);assert.equal(f.reader.read().document.epoch,"epoch-two");
  f.reader.close(false);
});
test("changing credentials or camps discards cached details and revocation removes routes",async()=>{
  const f=fixture();await f.reader.refresh();const old=f.saved();
  assert.equal(state.create("other-principal/team",old).read().document,null);
  const removed=doc(2);removed.teams=[];f.event({event:"state",id:id(removed),data:removed});
  assert.equal(f.reader.records("rivet").length,0);assert.equal(f.saved().document,null);assert.equal(f.reader.read().restricted,true);
  f.setDoc(removed);const before=f.paths.length;assert.equal((await f.reader.output("run:engineer")).restricted,true);assert.equal(f.paths.slice(before).some((path)=>path.startsWith("/api/output")),false);
  f.reader.close(true);
});
test("read-only output and file reads recheck authorization and never call a write route",async()=>{
  const f=fixture();await f.reader.refresh();assert.equal((await f.reader.output("run:engineer")).ok,true);
  const before=f.paths.length;assert.equal((await f.reader.file("run:engineer","../secrets")).restricted,true);assert.equal(f.paths.length,before);
  assert.equal((await f.reader.file("run:engineer","docs/result.md")).ok,true);
  assert.ok(f.paths.includes("/api/sessions/run%3Aengineer/files/docs/result.md"));
  f.setResponse({ok:false,status:403});assert.equal((await f.reader.file("run:engineer","docs/result.md")).restricted,true);assert.equal(f.reader.records("rivet").length,0);
  assert.ok(f.paths.every((path)=>/^\/api\/(state\?view=live|output\/|sessions\/[^/]+(?:$|\/files\/)|requests\/)/.test(path)));
  f.reader.close(true);
});
test("a missing file scope shows a restricted file without dropping an authorized board",async()=>{
  const current=doc();let saved;
  const reader=createReader({target,cached:null,save:(value)=>{saved=value;},changed(){},now:()=>100,reload(){},request:async(path)=>path.startsWith("/api/state")?{ok:true,status:200,json:current}:{ok:false,status:403}});
  await reader.refresh();const result=await reader.file("run:engineer","docs/result.md");assert.equal(result.ok,false);assert.equal(reader.records("rivet").length,1);assert.ok(saved.document);reader.close(true);
});
test("HTTPS targets and file paths reject credential URLs and traversal",()=>{
  assert.equal(validBase("https://camp.example.test"),true);assert.equal(validBase("https://user:password@camp.example.test"),false);assert.equal(validBase("http://camp.example.test"),false);
  for(const value of ["/etc/passwd","a/../b","a//b","a\\b","a\nb"])assert.equal(validFile(value),false);
});

test("native HTTPS reader parses without opening a connection",()=>{
  const result=spawnSync("python3",["-I","-c","import ast,sys;ast.parse(sys.stdin.read())"],{input:moduleValue.exports.readerSource,encoding:"utf8"});
  assert.equal(result.status,0,result.stderr);
  assert.match(moduleValue.exports.readerSource,/method='GET'/);assert.match(moduleValue.exports.readerSource,/NoRedirect/);
});
test("session detail resolves full agent IDs, handles delayed reads and drops stale children", async () => {
  let current = doc(), saved, detail = {ok:true,status:202,json:{id:"test-request"}};
  const paths = [];
  const reader = createReader({target,save(value){saved=value;},changed(){},now:()=>123,reload(){},
    request: async(path) => { paths.push(path); return path.startsWith("/api/state") ? {ok:true,status:200,json:current} : detail; }});
  await reader.refresh();
  assert.equal(reader.records("rivet").length,1);
  assert.equal(paths.at(-1),"/api/sessions/run%3Aengineer");
  detail = {ok:true,status:200,json:{kind:"session-status",state:"done",output:{session_id:"remote-execution",name:"engineer",team:"team-one",confirmed_agents:{"agent1234-01":"running","agent1234-02":"completed"},events:["excluded fixture"]}}};
  await reader.refresh();
  assert.equal(paths.at(-1),"/api/requests/test-request");
  const [parent, one, two] = reader.records("rivet");
  assert.equal(one.parentWorkId,parent.id);
  assert.equal(one.remoteAgentId,"agent1234-01");
  assert.notEqual(one.id,two.id);
  assert.equal(two.state,"done");
  assert.equal(JSON.stringify(saved).includes("excluded fixture"),false);
  await reader.refresh();
  assert.equal(paths.at(-1),"/api/state?view=live");
  assert.equal(reader.records("rivet").length,3);
  assert.equal(state.records(state.create(saved.scope,saved).read(),target,"rivet").length,3);
  current = doc(2);current.jobs[0].session="replacement";
  detail={ok:false,status:403};
  await reader.refresh();
  assert.equal(reader.records("rivet").length,1);
  assert.equal(JSON.stringify(saved).includes("agent1234"),false);
  reader.close(true);
});
test("Cloud parent lifecycle states preserve queue, failure and human blockers",()=>{
  for(const [status,want] of [["queued","queued"],["starting","queued"],["pending","queued"],["failed","failed"],["needs_attention","needs-user"]]){
    const value=state.create("scope"),current=doc();current.jobs=[{id:"run:queued",team:"team-one",state:"working",status}];
    value.apply("state",current,id(current),100);
    assert.equal(state.records(value.read(),target,"rivet")[0].state,want);
  }
});
test("concurrent refresh callers wait for the same authorization result",async()=>{
  const current=doc();let release,started;const entered=new Promise(resolve=>started=resolve),gate=new Promise(resolve=>release=resolve);
  const reader=createReader({target,save(){},changed(){},now:()=>100,reload(){},request:async()=>{started();return gate;}});
  const first=reader.refresh();await entered;let settled=false;
  const second=reader.refresh().then(()=>{settled=true;});await Promise.resolve();assert.equal(settled,false);
  release({ok:false,status:403});await Promise.all([first,second]);assert.equal(reader.read().restricted,true);
});

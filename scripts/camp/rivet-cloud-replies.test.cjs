const assert = require("node:assert/strict")
const path = require("node:path")
const fs = require("node:fs")
const vm = require("node:vm")
const {createHash} = require("node:crypto")
const {execFileSync} = require("node:child_process")
const source = fs.readFileSync(path.join(__dirname, "../../packages/desktop/plugins/smore-openwork/rivet_cloud_decisions.js"), "utf8")
const mod={exports:{}}
vm.runInNewContext(source+"\nmodule.exports.writer=WRITER;", {module:mod})
const {createDecisions,writer}=mod.exports
const question="q-1abcd123456789ab", job="run:fixture", manager="run:em-fixture", text="Use the blue fixture"
const ack=(job)=>({ok:true,status:200,json:{job,id:"p-synthetic",queued_at:"2026-12-26T11:10:09.715Z",wake:"requested"}})
const {test}=require("node:test")
function setup(){
 const f={scope:"profile/project/synthetic-key",granted:true,online:true,approvals:[],ledger:new Map(),posts:[],inspections:[],refreshes:0,ack,confirm:()=>true,rows:[],jobs:{
  [job]:{id:job,session:"01234567…89ab",state:"needs",status:"idle",question_id:question,needs_what:"Red or blue?",eng_owner:manager.slice(4)},
  [manager]:{id:manager,session:"76543210…9abc",state:"working",status:"idle"}
 }}
 const options={
  scope:()=>f.scope,allowed:s=>f.granted&&s===f.scope,revoke:()=>{f.granted=false},
  async snapshot(id){return f.jobs[id]&&{scope:f.scope,online:f.online,job:structuredClone(f.jobs[id])}},
  get:key=>f.ledger.get(key),save:(key,value)=>f.ledger.set(key,structuredClone(value)),
  now:()=>500,key:()=>"reply-"+f.posts.length,
  fingerprint:async s=>createHash("sha256").update(s).digest("hex"),
  async confirm(proposal){f.approvals.push(proposal);return await f.confirm(proposal)},
  async send(id,body){
   assert([...f.ledger.values()].some(entry=>entry.state==="sending"&&entry.key===body.key&&entry.job===id))
   assert(f.jobs[id]);assert(!JSON.stringify([...f.ledger.values()]).includes(text));f.posts.push({id,body})
   return f.ack(id)
  },
  async inspect(id){f.inspections.push(id);return {ok:true,json:{decisions:f.rows}}},
  async refresh(){f.refreshes++}
 }
 f.restart=()=>{f.api=createDecisions(options)}
 f.restart()
 f.send=(answer=text,kind="answer")=>f.api.send(job,answer,kind)
 return f
}
test("double click + restart: one answer at the existing question, one exact approval, one queue receipt",async()=>{
 const f=setup(),[a,b]=await Promise.all([f.send(),f.send()])
 assert.equal(a.state,"acknowledged");assert.equal(a.promptId,b.promptId)
 f.restart();assert.equal((await f.send()).state,"acknowledged")
 assert.equal(f.approvals.length,1);assert.equal(f.approvals[0].text,text);assert.equal(f.approvals[0].questionId,question)
 assert.equal(f.posts.length,1);assert.equal(f.posts[0].id,job);assert.equal(f.posts[0].body.answers,question)
 assert.deepEqual(Object.keys(f.posts[0].body).sort(),["answers","key","rule","text"]);assert.equal(f.refreshes,1)
})
test("timeout -> restart -> authenticated ledger inspection, no resend or unsupported attribution",async()=>{
 const f=setup();f.ack=()=>{throw Error("simulated lost response")};assert.equal((await f.send()).state,"uncertain")
 f.restart();assert.equal((await f.send()).state,"uncertain")
 f.rows=[{type:"answer",job:"fixture",question_id:question,prompt_id:"another"}]
 const result=await f.send();assert.equal(result.state,"answered-elsewhere");assert.equal(result.promptId,undefined);assert.equal(f.posts.length,1)
 assert.deepEqual(f.inspections,[job,job])
})
test("cancel, offline, disabled, changed target, changed session, revoked grant and superseded question never send",async()=>{
 for(const mode of ["decline","offline","disabled","scope","session","grant","superseded"]){
  const f=setup()
  if(mode==="offline")f.online=false
  if(mode==="disabled")f.granted=false
  f.confirm=()=>{if(mode==="scope")f.scope="elsewhere";if(mode==="session")f.jobs[job].session="new";if(mode==="grant")f.granted=false;if(mode==="superseded")f.jobs[job].question_id="q-0abcd123456789ab";return mode!=="decline"}
  const r=await f.send();assert(["cancelled","restricted","conflict"].includes(r.state));assert.equal(f.posts.length,0)
 }
})
test("server conflict refreshes, forbidden disables local grant, wrong receipt unresolved",async()=>{
 for(const [code,expected] of [[409,"conflict"],[403,"restricted"],[200,"uncertain"]]){
  const f=setup();f.ack=()=>code===200?ack("run:wrong"):{ok:false,status:code}
  assert.equal((await f.send()).state,expected);assert.equal(f.refreshes,1)
  if(code===403)assert.equal(f.granted,false)
  f.restart();await f.send();assert.equal(f.posts.length,1)
 }
})
test("feature routes once to the recorded visible EM, missing/changed/specialist targets denied",async()=>{
 const f=setup();await f.send(text,"owner");f.restart();await f.send(text,"owner")
 assert.equal(f.posts.length,1);assert.equal(f.posts[0].id,manager);assert.deepEqual(Object.keys(f.posts[0].body).sort(),["key","rule","text"])
 for(const mode of ["absent","new","sec","platform"]){
  const g=setup()
  if(mode==="absent")delete g.jobs[manager]
  if(mode==="new")g.confirm=()=>{g.jobs[job].eng_owner="em-replaced";return true}
  if(["sec","platform"].includes(mode))g.jobs[job].eng_owner=mode+"-fixture"
  await g.send(text,"owner");assert.equal(g.posts.length,0)
 }
})
test("a second different answer cannot inherit the prior answer's acknowledgement",async()=>{
 const f=setup();await f.send();f.restart();const next=await f.send("Use the red fixture")
 assert.equal(f.posts.length,1)
 assert.notEqual(next.state,"acknowledged","the red answer got the blue answer's receipt "+next.promptId+" and message "+next.reason)
})
test("owner reassignment to a different source question cannot inherit approval under the old question",async()=>{
 const f=setup();f.confirm=()=>{f.jobs[job].question_id="q-0abcd123456789ab";return true}
 assert.equal((await f.send(text,"owner")).state,"conflict");assert.equal(f.posts.length,0)
})
test("reply to a question that remains on the card after job state changed is stopped at review",async()=>{
 const f=setup();f.confirm=()=>{f.jobs[job].state="done";f.jobs[job].status="completed";return true}
 await f.send();assert.equal(f.posts.length,0,"state is done but the unchanged question ID was accepted")
})
test("two windows reviewing the same owner direction produce one reservation or one shared key",async()=>{
 const f=setup();const first=f.api;f.restart()
 let n=0
 const gate=Promise.withResolvers()
 f.confirm=async()=>{if(++n===2)gate.resolve();await gate.promise;return true}
 const p=first.send(job,text,"owner"),q=f.send(text,"owner")
 setImmediate(()=>gate.resolve())
 await Promise.all([p,q])
 const distinct=new Set(f.posts.map(r=>r.body.key))
 assert.equal(distinct.size,1,"same direction produced "+f.posts.length+" sends and "+distinct.size+" distinct keys")
})
test("writer uses exact fixture route and allowed fields, no actual transport",async()=>{
 const script=String.raw`
import socket, io, json, sys, urllib.request, urllib.error
def deny(*a,**kw):
    raise AssertionError("network disabled")
socket.socket = deny
socket.create_connection = deny
urllib.request.urlopen = deny
class Fake:
    def open(self,request,timeout):
        assert request.full_url == 'https://fixture.invalid/api/steer/run%3Afixture'
        assert request.get_method() == 'POST'
        assert request.get_header("Authorization")=="Bearer synthetic"
        body=json.loads(request.data)
        assert sorted(body.keys()) == ['answers','key','rule','text']
        assert body["answers"] == "q-1abcd123456789ab"
        res=io.BytesIO(b'{"job":"run:fixture","id":"p","queued_at":"2026-12-27T00:01:02Z","wake":"running"}')
        res.status=200
        return res
urllib.request.build_opener = lambda *a:Fake()
`
 const f=setup();await f.send()
 const input=JSON.stringify({base:"https://fixture.invalid",path:"/api/steer/run%3Afixture",method:"POST",token:"synthetic",body:f.posts[0].body})
 const result=JSON.parse(execFileSync("python3",["-I","-c",script+"\n"+writer],{input,encoding:"utf8",env:{PATH:process.env.PATH,TMPDIR:process.env.TMPDIR}}))
 assert.equal(result.json.job,job);assert(result.ok)
})

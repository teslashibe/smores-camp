const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.resolve(__dirname,'../../packages/desktop/plugins/smore-openwork/camp_leader.js'),'utf8');
function signal(){const f=[];return {Connect(fn){f.push(fn)},Fire(...x){for(const fn of f)fn(...x)}}}
function fixture(){
 const defer=[],delays=[],calls=[],toasts=[],opens=[],owners=[];let live=true,scope='fixture-a',route={kind:'settings',settingsPage:'general'},bindFailures=0,wrongAgent=false,hold=null;
 const state={onboarding:{stage:'done',leaderSessionId:'ses_existing',workspaceDir:'/fixture'},'camp-leaders':{},camp:{members:[]}};
 const events={};const stores={};const store=n=>stores[n] ||= {Get:()=>state[n],Set:v=>{state[n]=v;stores[n].Changed.Fire(v)},Changed:signal()};
 const sessions={ses_existing:{id:'ses_existing',agent:'build',metadata:{campLeader:true},location:{directory:'/fixture-root'},model:{providerID:'mock',id:'free'}}};
 const server={IsLive:()=>live,EncodeUri:encodeURIComponent,Invalidate(){},Connected:signal(),OnEvent:n=>events[n] ||= signal(),
  async RequestAsync(method,url,body){calls.push({method,url,body});if(hold){const h=hold;hold=null;await h;}
   const id=decodeURIComponent(url.split('/')[3]||'');const row=sessions[id];
   if(method==='GET')return row?{ok:true,json:{data:structuredClone(row)}}:{ok:false,status:404};
   if(method==='POST'&&url.endsWith('/agent')){if(!wrongAgent)row.agent=body.agent;return {ok:true}}
   if(method==='PATCH'){Object.assign(row,body);return {ok:true}}
   if(method==='POST'&&url==='/api/session'){sessions[body.id]={...body};return {ok:true,json:{data:{id:body.id}}}}
   throw Error('unexpected fixture operation '+method+' '+url);
  },async RpcAsync(id,method,value,options){calls.push({rpc:id,method,value,options});return bindFailures-->0?{ok:false,status:400}:{ok:true,json:{output:{ok:true}}}}
 };
 const roster={scope:()=>scope,changed:signal(),read:()=>({scope,available:true,members:[]}),team:()=>({members:[]})};
 const services={Server:server,Store:{Value:n=>store(n)},App:{Route:()=>route,RouteChanged:signal()},Composer:{Submitted:signal()},Sessions:{Changed:signal(),SetOwner:(...v)=>owners.push(v)},Tabs:{Open:v=>{opens.push(v);return true}},Toast:{Show:v=>toasts.push(v)},I18n:{Has:()=>false},Layout:{},Popover:{},Commands:{},Process:{}};
 const ctx={GetService:n=>services[n]||{},AddSlot(){},AddPopover(){},Disposing:signal()};
 const camp={ctx,team:{roster},readOnboarding:()=>state.onboarding,updateOnboarding:v=>Object.assign(state.onboarding,v),pages:{changed:signal(),currentPage:()=>route.page,openPage:page=>{route={kind:'page',page}}},models:{usable:()=>null,cannotRun:()=>false}};
 const module={exports:{}};
 const task={defer:fn=>defer.push(fn),spawn:fn=>Promise.resolve().then(fn),wait:async()=>{},delay:(n,fn)=>delays.push(fn)};
 const req=n=>n==='./config'?{installLeaderAsync:async()=>({ok:true})}:n==='./camp_team'?{scopeId:v=>v,DEFAULT_TEAM:{members:[]}}:n==='./kit'?{init(){}}:n==='./camp_leader_scene'?{create:()=>({})}:{install(){}};
 vm.runInNewContext('(function(require,module,exports,task){'+source+'\n})',{console,Date,Promise})(req,module,module.exports,task);
 module.exports.install(camp);
 return {api:module.exports,camp,server,ctx,roster,state,sessions,calls,toasts,opens,owners,defer,delays,events,
  setLive:v=>{live=v;server.Connected.Fire(v)},setScope:v=>{scope=v;roster.changed.Fire()},setBindFailures:n=>bindFailures=n,setWrongAgent:()=>wrongAgent=true,hold:p=>hold=p,
  async start(){await Promise.all(defer.splice(0).map(fn=>fn()));await new Promise(r=>setImmediate(r))},async settle(){await new Promise(r=>setImmediate(r));await new Promise(r=>setImmediate(r))}};
}
test('restored leader upgrades its actual agent and scoped metadata, binds, and preserves unrelated navigation',async()=>{
 const f=fixture();await f.start();assert.equal(f.sessions.ses_existing.agent,'camp-leader');assert.equal(f.sessions.ses_existing.metadata.campScope,'fixture-a');assert.equal(f.calls.filter(v=>v.rpc).length,1);assert.equal(f.opens.length,0);assert.equal(f.calls.filter(v=>v.url==='/api/session'&&v.method==='POST').length,0);
});
test('reconnect binds saved leader again and simultaneous explicit open joins one bootstrap',async()=>{
 const f=fixture();await f.start();f.calls.length=0;f.setLive(false);f.setLive(true);const result=await f.api.openLeader(f.camp);await f.settle();assert.equal(result,'ses_existing');assert.equal(f.calls.filter(v=>v.rpc).length,1);assert.equal(f.opens.length,1);
});
test('transient plugin registration delay retries without an error toast',async()=>{
 const f=fixture();f.setBindFailures(2);await f.start();assert.equal(f.calls.filter(v=>v.rpc).length,3);assert.equal(f.toasts.length,0);assert.equal(f.opens.length,0);
});
test('failed binding never reports ready or opens a generic root and is visible',async()=>{
 const f=fixture();f.setBindFailures(99);await f.start();assert.equal(f.calls.filter(v=>v.rpc).length,5);assert.equal(f.toasts.length,1);assert.equal(f.opens.length,0);assert.ok(f.delays.length);
});
test('a successful agent POST with wrong actual agent is rejected before binding',async()=>{
 const f=fixture();f.setWrongAgent();await f.start();assert.equal(f.sessions.ses_existing.agent,'build');assert.equal(f.calls.filter(v=>v.rpc).length,0);assert.equal(f.opens.length,0);assert.ok(f.delays.length);
});
test('disconnected startup makes no root and reconnect recovers existing history',async()=>{
 const f=fixture();f.setLive(false);await f.start();assert.equal(f.calls.length,0);f.setLive(true);await f.settle();assert.equal(f.sessions.ses_existing.agent,'camp-leader');assert.equal(f.calls.filter(v=>v.url==='/api/session'&&v.method==='POST').length,0);
});
test('scope change fences pending migration, then binds a distinct scoped root',async()=>{
 const f=fixture();let release;f.hold(new Promise(r=>release=r));const first=f.start();await Promise.resolve();f.setScope('fixture-b');release();await first;await f.settle();assert.equal(f.state['camp-leaders']['fixture-a'],undefined);assert.equal(f.state['camp-leaders']['fixture-b'],'ses_existing');assert.ok(f.calls.filter(v=>v.rpc).every(v=>v.value.scope==='fixture-b'));assert.equal(f.opens.length,0);
});
test('disconnect during migration stops old writes and a reconnect reuses the same root',async()=>{
 const f=fixture();let release;f.hold(new Promise(r=>release=r));const first=f.start();await Promise.resolve();f.setLive(false);release();await first;assert.equal(f.calls.filter(v=>v.method==='PATCH'||v.rpc).length,0);f.setLive(true);await f.settle();assert.equal(f.calls.filter(v=>v.url==='/api/session'&&v.method==='POST').length,0);assert.equal(f.calls.filter(v=>v.rpc).length,1);assert.equal(f.opens.length,0);
});
test('a stored root belonging to another scope is never adopted or rebound',async()=>{
 const f=fixture();f.sessions.ses_existing.metadata.campScope='foreign';await f.start();assert.equal(f.calls.filter(v=>v.method==='PATCH'||v.rpc||v.method==='POST').length,0);assert.equal(f.sessions.ses_existing.agent,'build');assert.equal(f.opens.length,0);
});
test('bind and refresh publish use the validated root Location, never current UI or missing native directory',async()=>{
 const f=fixture();await f.start();const bind=f.calls.find(v=>v.rpc);assert.equal(bind.options.directory,'/fixture-root');
 f.events['rpc.camp-leader.refresh'].Fire({serverId:'local',data:{scope:'fixture-a',rootSessionID:'ses_existing',requestID:'fixture-request'},directory:'/untrusted-event'});await f.settle();
 const published=f.calls.find(v=>v.rpc&&v.method==='publish');assert.equal(published.options.directory,'/fixture-root');assert.equal(published.value.requestID,'fixture-request');
 f.calls.length=0;f.events['rpc.camp-leader.refresh'].Fire({serverId:'local',data:{scope:'foreign',rootSessionID:'ses_existing',requestID:'other'}});await f.settle();assert.equal(f.calls.length,0);
});
test('refresh from a disconnected or replaced root cannot publish',async()=>{
 const f=fixture();await f.start();f.setLive(false);f.calls.length=0;f.events['rpc.camp-leader.refresh'].Fire({serverId:'local',data:{scope:'fixture-a',rootSessionID:'ses_existing',requestID:'old'}});await f.settle();assert.equal(f.calls.length,0);
});

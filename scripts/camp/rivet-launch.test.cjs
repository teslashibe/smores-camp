const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
function load(name,requires={}){const module={exports:{}};vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../../packages/desktop/plugins/smore-openwork/'+name+'.js'),'utf8'),{module,exports:module.exports,require:(id)=>requires[id]||{}});return module.exports;}
const cloud=load('rivet_cloud_launch'),run=load('rivet_run',{'./rivet_cloud_launch':cloud});
function fixture(){
  const records=new Map(),posts=[],admissions=[];let proof,launcher,mode='ok',confirm=true,allowRead=true,remote=null;
  const spec={id:'fixture-change',scope:'profile/workspace',targetId:'fixture-target',principal:'fixture-key',memberId:'rivet',ownerSessionId:'reporting',parentWorkId:'parent',repo:'fixture/camp',root:'fixture-cloud-job',title:'Fixture task',ticket:'# Synthetic approved ticket',prompt:'Perform only the fixture task',issueUrls:['https://github.com/fixture/camp/issues/1'],settings:{harness:'codex',profile:'fixture-seat',model:'gpt-6.3-astra',effort:'xhigh',allowed_tools:['all'],mcp_servers:[]},budget:5,allowPaid:false};
  proof={permissions:['tickets:write'],scope:spec.scope,targetId:spec.targetId,principal:spec.principal,owner:'fixture@example.test',repo:spec.repo,membership:true,repoEligible:true,runnerAvailable:true,seatAvailable:true,contract:'camp-ticket-v1',executionBinding:true,budgetEnforced:true,budget:5,costLabel:'Fixture subscription limit 5 units',settings:spec.settings};
  const receipt={id:'local-work',attemptId:'attempt-1',childSessionId:'linked-child'};
  const work={...receipt,scope:spec.scope,memberId:spec.memberId,ownerSessionId:spec.ownerSessionId,parentWorkId:'parent',origin:{kind:'direct',key:spec.id},state:'queued'};
  const jobs={async admit(request){admissions.push(request);if(mode==='no-link')return{};const report=await launcher.execute(request,receipt,async()=>true);return {...receipt,report};},async get(){return work;},async cancel(){work.state='interrupted';}};
  launcher=cloud.createLauncher({jobs,get:(key)=>records.get(key),save:(key,value)=>records.set(key,structuredClone(value)),targetProof:async()=>proof,confirm:async()=>confirm,canRead:async()=>allowRead,lookup:async()=>remote,submit:async(request,ref)=>{assert.equal(ref.childSessionId,'linked-child');assert.equal(records.get(JSON.stringify([spec.scope,spec.id])).state,'submitting');assert.equal(request.path,'/api/tickets');assert.equal(request.method,'POST');posts.push(request);if(mode==='timeout')throw new Error('Lost receipt');return{ok:true,status:202,json:{job_id:'run:'+spec.root,root:spec.root,status:'queued',owner:'fixture@example.test',accepted_at:'2026-12-26T00:00:00Z'}};}});
  return{launcher,spec,proof,records,posts,admissions,receipt,work,key:JSON.stringify([spec.scope,spec.id]),mode:(value)=>{mode=value;},cancel:()=>{confirm=false;},noRead:()=>{allowRead=false;},remote:(value)=>{remote=value;}};
}
test('double-click submission reserves a linked local child before one existing-contract ticket submission',async()=>{
  const f=fixture();const [a,b]=await Promise.all([f.launcher.submit(f.spec),f.launcher.submit(f.spec)]);assert.equal(a.state,'queued');assert.equal(b.local.childSessionId,'linked-child');assert.equal(f.posts.length,1);assert.equal(f.admissions.length,1);assert.equal(f.posts[0].json.issue_urls[0],f.spec.issueUrls[0]);assert.equal(Object.keys(f.posts[0].json).sort().join(','),'issue_urls,prompt,root,settings,ticket');assert.equal(a.remote.executionId,null);
  const navigation=run.navigation(a);assert.equal(navigation.childSessionId,'linked-child');assert.equal(navigation.remoteJobId,'run:fixture-cloud-job');assert.equal(navigation.remoteExecutionId,null);
  await f.launcher.submit(f.spec);assert.equal(f.posts.length,1);
});
test('timeout and repeated execution inspect the canonical root without a second launch',async()=>{
  const f=fixture();f.mode('timeout');const record=await f.launcher.submit(f.spec);assert.equal(record.state,'uncertain');assert.equal(f.posts.length,1);
  await f.launcher.execute(record.request,f.receipt,async()=>true);assert.equal(f.posts.length,1);
  f.remote({id:'run:'+f.spec.root,status:'active',session:'remote-real-execution',submissionMatches:false});assert.equal((await f.launcher.inspect(f.key)).state,'uncertain');
  f.remote({id:'run:'+f.spec.root,status:'active',session:'remote-real-execution',submissionMatches:true,children:[{id:'full-child-id',status:'running'}]});const linked=await f.launcher.inspect(f.key);assert.equal(linked.state,'running');assert.equal(linked.remote.executionId,'remote-real-execution');assert.equal(linked.remote.children[0].id,'full-child-id');assert.equal(f.posts.length,1);
});
test('excluded repositories, unavailable seats and missing execution or budget guarantees send no ticket',async()=>{
  for(const field of ['repoEligible','seatAvailable','runnerAvailable','executionBinding','budgetEnforced','membership']){const f=fixture();f.proof[field]=false;const record=await f.launcher.submit(f.spec);assert.equal(record.state,'blocked');assert.equal(f.posts.length,0);assert.equal(f.admissions.length,0);}
  const f=fixture();f.mode('no-link');assert.equal((await f.launcher.submit(f.spec)).state,'uncertain');assert.equal(f.posts.length,0);
});
test('a denied native approval or unpublished issues cannot trigger publication or launch',async()=>{
  const f=fixture();f.cancel();assert.equal((await f.launcher.submit(f.spec)).state,'cancelled');assert.equal(f.posts.length,0);
  const g=fixture();g.spec.publishIssues=true;assert.equal((await g.launcher.submit(g.spec)).state,'blocked');assert.equal(g.admissions.length,0);assert.equal(g.posts.length,0);
});
test('read-only inspection remains available when new-launch permission or the seat is unavailable',async()=>{
  const f=fixture();await f.launcher.submit(f.spec);f.proof.seatAvailable=false;f.remote({id:'run:'+f.spec.root,status:'active',session:'existing-execution'});assert.equal((await f.launcher.inspect(f.key)).remote.executionId,'existing-execution');f.noRead();assert.equal((await f.launcher.inspect(f.key)).state,'blocked');assert.equal(f.posts.length,1);
});
test('unmerged PRs and checks from another commit never appear live',()=>{
  const head='a'.repeat(40),merge='b'.repeat(40);
  const value={patchReady:true,pr:{merged:false,headCommit:head},checks:[{passed:true,commit:head}],deployment:{verified:true,commit:head}};
  assert.equal(cloud.evidenceStatus(value).checksPassed,true);assert.equal(cloud.evidenceStatus(value).live,false);
  value.pr={merged:true,mergeCommit:merge};assert.equal(cloud.evidenceStatus(value).live,false);value.checks=[{passed:true,commit:merge}];value.deployment.commit=merge;assert.equal(cloud.evidenceStatus(value).live,true);
});
test('evidence links are distinct source references and never imply verification',()=>{
  const links=run.evidenceLinks('https://github.com/fixture/camp/pull/4 https://github.com/fixture/camp/actions/runs/5 https://github.com/fixture/camp/deployments/6 https://evil.example.test/pull/7');assert.equal(links.length,3);assert.equal(links[0].kind,'Pull request');assert.equal(links[1].kind,'Checks');assert.equal(links[2].kind,'Deployment record');assert.equal(links.every((link)=>link.verified===false),true);
});
test('queued submissions cannot be silently cancelled or resubmitted as new work',async()=>{
  const f=fixture();await f.launcher.submit(f.spec);const result=await f.launcher.cancel(f.key);assert.equal(result.state,'needs-inspection');assert.equal(f.posts.length,1);assert.equal(f.work.state,'queued');
});

test('native location UI offers an explicit local choice while real Cloud launches remain read-only',async()=>{
  const commands=[],opened=[],dialogs=[],answers=['cloud','local'];let submissions=0;
  const services={Store:{Value:(_key,initial)=>({Get:()=>initial,Set(){}})},Dialog:{SelectAsync:async(value)=>{dialogs.push(value);return answers.shift();}},Commands:{Run:(id)=>{opened.push(id);return true;}},System:{OpenExternal(){}},Toast:{Info(){}}};
  const camp={ctx:{GetService:(name)=>services[name],AddCommand:(value)=>commands.push(value)},jobs:{register(name,handler){assert.equal(name,'cloud');assert.equal(typeof handler.authorize,'function');},admit(){submissions++;throw new Error('Unexpected admission');}}};
  const api=run.install(camp,{current:()=>({target:{label:'Fixture Camp'},reader:{}}),openRemote(){},chooseTarget(){}});
  await api.open();assert.equal(opened[0],'smore-openwork.rivet-engineering');assert.equal(submissions,0);assert.match(dialogs[1].body,/read-only/);assert.equal(commands[0].slash.name,'rivet-run');
});
test('existing Cloud jobs stay browsable without any permission to launch',async()=>{
  const answers=['existing','cloud:fixture:run%3Aexisting'],opened=[];
  const services={Store:{Value:(_key,initial)=>({Get:()=>initial,Set(){}})},Dialog:{SelectAsync:async()=>answers.shift()},Commands:{Run(){}},System:{OpenExternal(){}},Toast:{Info(){}}};
  const reader={refresh:async()=>{},records:()=>[{id:'cloud:fixture:run%3Aexisting',title:'Existing task',state:'running'}]};
  const api=run.install({ctx:{GetService:(name)=>services[name],AddCommand(){}}},{current:()=>({target:{label:'Fixture Camp'},reader}),openRemote:(id)=>opened.push(id),chooseTarget(){}});
  await api.open();assert.equal(opened[0],'cloud:fixture:run%3Aexisting');
});

test('require ticket authority and preserve the reviewed launch across draft and target changes', async () => {
  const denied = fixture();
  denied.proof.permissions = ['sessions:read'];
  assert.equal((await denied.launcher.submit(denied.spec)).state, 'blocked');
  assert.equal(denied.posts.length, 0);
  const f = fixture(), original = f.spec.prompt;
  const first = f.launcher.submit(f.spec);
  f.spec.prompt = 'Changed after review';
  await first;
  assert.equal(f.posts[0].json.prompt, original);
  const changed = await f.launcher.submit({...f.spec,targetId:'another'});
  assert.equal(changed.state,'blocked');
  assert.equal(changed.remote, undefined);
  assert.equal(f.posts.length,1);
});

test('inspection never adopts another execution or turns a failed run into a queued job', async () => {
  const f=fixture();
  await f.launcher.submit(f.spec);
  const same={id:'run:'+f.spec.root,status:'failed',session:'first',submissionMatches:true};
  f.remote(same);
  assert.equal((await f.launcher.inspect(f.key)).state,'needs-inspection');
  f.remote({...same,session:'second',submissionMatches:false});
  assert.equal((await f.launcher.inspect(f.key)).remote.executionId,'first');
  assert.equal(f.posts.length,1);
});

test('malformed evidence never opens a shorter, unrelated link', () => {
  const link='https://github.com/fixture/example/pull/8';
  assert.equal(run.evidenceLinks(link+'abc').length,0);
  assert.equal(run.evidenceLinks(link+'; text')[0].url,link);
});

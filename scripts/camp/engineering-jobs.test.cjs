const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const moduleValue={exports:{}};
vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../../packages/desktop/plugins/smore-openwork/rivet_engineering_jobs.js'),'utf8'),{module:moduleValue,exports:moduleValue.exports,task:{defer:queueMicrotask}});
function fixture(){
  let scope='fixture',granted=true,handler,executed=0,oldRetry=false;
  const values=new Map(),seen=[];
  const grant={taskId:'engineering-000000000000000000000000',outcome:'Synthetic change',files:['src/','package.json'],checks:[{id:'test',program:'fixture',args:[],timeout:10}],budget:{maxWorkerRuns:4,allowPaid:false}};
  const proof={ok:true,worktree:'/fixture/checkout',readPaths:['src','package.json']};
  const local={approval:(id,taskId)=>granted&&id==='grant'&&taskId===grant.taskId?grant:null,verify:async()=>proof,evidence:async()=>({ok:true,patchText:'synthetic patch',checks:[{id:'test',ok:true,log:'passed'}]})};
  const camp={ctx:{GetService:()=>({Value:(key,initial)=>({Get:()=>values.get(key)||initial,Set:(value)=>values.set(key,value)})})},team:{roster:{scope:()=>scope}},jobs:{
    register(name,value){assert.equal(name,'engineering');handler=value;},
    async admit(request){assert.equal(await handler.authorize(request,'admit'),true);seen.push(request);executed++;return{id:'worker',attemptId:'attempt-1',childSessionId:'child-1'};},
    async resume(ref){const request=oldRetry?seen[0]:ref.request;if(!await handler.authorize(request,'resume'))throw new Error('Old grant refused');seen.push(request);executed++;return{id:ref.id,attemptId:'attempt-2',childSessionId:'child-2'};},
    async cancel(){},async get(){return{id:'worker',attemptId:'attempt-1',childSessionId:'child-1',state:'interrupted'};},
    async readResult(){return{messageId:'review-message',text:'{"decision":"approve","findings":[]}'};},
  }};
  const api=moduleValue.exports.install(camp,local);
  function input(run=1,role='implementer'){return{scope,memberId:'rivet',ownerSessionId:'reporting-session',parentWorkId:'parent',approvalId:'grant',taskId:grant.taskId,workerRun:run,origin:{kind:'direct',key:grant.taskId+'/'+role},role,directory:proof.worktree,title:'Synthetic task',task:JSON.stringify({role,outcome:grant.outcome,files:grant.files,checks:grant.checks}),permissions:[{action:'*',resource:'*',effect:'deny'}],budget:{maxWorkerRuns:5-run,allowPaid:false}};}
  return{api,camp,grant,proof,input,seen,executed:()=>executed,revoke:()=>{granted=false;},scope:()=>{scope='other';},oldRetry:()=>{oldRetry=true;},handler:()=>handler};
}
test('native engineering adapter translates exact worktree permissions and independently authorizes the grant',async()=>{
  const f=fixture();assert.equal(f.api.status().available,true);await f.api.admit(f.input());
  const request=f.seen[0];assert.equal(request.role,'worker');assert.equal(request.ownerSessionId,'reporting-session');assert.equal(JSON.stringify(request.permissions),JSON.stringify({read:['src','package.json'],write:['src','package.json']}));assert.equal(request.operation.run,1);assert.equal(request.budget.approved,true);assert.equal(request.budget.allowPaid,false);assert.equal(JSON.parse(request.task).evidence.patchText,'synthetic patch');
  assert.equal(await f.handler().authorize({...request,permissions:{read:['../outside'],write:[]}},'submit'),false);
  f.revoke();assert.equal(await f.handler().authorize(request,'submit'),false);
});
test('review is read-only and fresh retries deactivate the previous admission',async()=>{
  const f=fixture();await f.api.admit(f.input());await f.api.admit(f.input(2,'reviewer'));
  assert.equal(f.seen[1].role,'reviewer');assert.equal(f.seen[1].permissions.write.length,0);assert.equal(await f.handler().authorize(f.seen[0],'submit'),false);
  const ref=await f.api.resume({...f.input(3),id:'worker',attemptId:'attempt-1',childSessionId:'child-1'});assert.equal(ref.id,'worker');assert.equal(ref.attemptId,'attempt-2');assert.equal(ref.childSessionId,'child-2');assert.equal(f.seen[2].operation.run,3);
});
test('an older retry bridge dropping the fresh request fails closed',async()=>{
  const f=fixture();await f.api.admit(f.input());f.oldRetry();await assert.rejects(f.api.resume({...f.input(2),id:'worker',attemptId:'attempt-1',childSessionId:'child-1'}),/refused/);assert.equal(f.executed(),1);
});
test('changed grants, escaped paths, unapproved task content and exhausted budgets start no worker',async()=>{
  for(const change of [(f)=>f.revoke(),(f)=>{f.proof.readPaths=['../outside'];},(f)=>{f.grant.outcome='Different outcome';}]){
    const f=fixture(),input=f.input();change(f);await assert.rejects(f.api.admit(input));assert.equal(f.executed(),0);
  }
  const f=fixture();await assert.rejects(f.api.admit(f.input(5)));assert.equal(f.executed(),0);
  f.scope();await assert.rejects(f.api.admit({...f.input(),scope:'fixture'}));assert.equal(f.executed(),0);
});

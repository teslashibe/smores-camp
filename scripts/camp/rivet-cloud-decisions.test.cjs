const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const moduleValue={exports:{}};
vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../../packages/desktop/plugins/smore-openwork/rivet_cloud_decisions.js'),'utf8')+'\nmodule.exports.writerSource=WRITER;',{module:moduleValue,exports:moduleValue.exports});
function fixture(){
  let allowed=true,scope='profile/camp/key/team',confirmed=true,answerMode='ok',confirmHook,refreshes=0;
  const ledger=new Map(),posts=[],confirms=[],inspections=[];
  const jobs=new Map([['run:work',{id:'run:work',session:'execution-one',question_id:'q-1111111111111111',needs_what:'Choose synthetic option',eng_owner:'em-fixture'}],['run:em-fixture',{id:'run:em-fixture',session:'manager-execution'}]]);
  const options={scope:()=>scope,
    get:(slot)=>ledger.get(slot),save:(slot,value)=>ledger.set(slot,structuredClone(value)),allowed:(value)=>allowed&&value===scope,revoke:()=>{allowed=false;},
    snapshot:async(job)=>jobs.has(job)?{scope,online:true,job:structuredClone(jobs.get(job))}:null,
    fingerprint:async(value)=>crypto.createHash('sha256').update(value).digest('hex'),
    confirm:async(value)=>{confirms.push(value);if(confirmHook)confirmHook();return confirmed;},
    send:async(job,body)=>{posts.push({job,body});if(answerMode==='timeout')throw new Error('Lost acknowledgement');if(answerMode==='conflict')return{ok:false,status:409};if(answerMode==='readonly')return{ok:false,status:403};return{ok:true,status:200,json:{job:answerMode==='wrong-job'?'run:other':job,id:'queued-prompt',queued_at:'2026-12-26T00:00:00Z',wake:'requested'}};},
    inspect:async(job)=>{inspections.push(job);return{ok:true,json:{decisions:answerMode==='timeout'?[{type:'answer',job:'work',question_id:'q-1111111111111111',prompt_id:'unknown-sender-prompt'}]:[]}};},
    refresh:async()=>{refreshes++;},key:()=>`camp-reply-${posts.length+1}`,now:()=>100,
  };
  return{api:moduleValue.exports.createDecisions(options),restart:()=>moduleValue.exports.createDecisions(options),posts,confirms,ledger,jobs,inspections,readonly:()=>{allowed=false;},mode:(value)=>{answerMode=value;},cancel:()=>{confirmed=false;},duringConfirm:(fn)=>{confirmHook=fn;},changeScope:()=>{scope='another-camp';},refreshes:()=>refreshes};
}
test('a reviewed fixture answer reaches only its existing job once across double clicks and replay',async()=>{
  const f=fixture();const [a,b]=await Promise.all([f.api.send('run:work','Choose A','answer'),f.api.send('run:work','Choose A','answer')]);
  assert.equal(a.state,'acknowledged');assert.equal(b.promptId,'queued-prompt');assert.equal(f.posts.length,1);assert.equal(f.posts[0].job,'run:work');assert.equal(f.posts[0].body.answers,'q-1111111111111111');assert.equal(f.posts[0].body.key,'camp-reply-1');assert.equal(Object.keys(f.posts[0].body).sort().join(','),'answers,key,rule,text');
  const replay=await f.restart().send('run:work','Choose A','answer');assert.equal(replay.state,'acknowledged');assert.equal(f.posts.length,1);assert.equal(f.confirms.length,1);assert.equal(f.refreshes(),1);
});
test('a timeout is inspected after restart without a second steer or false attribution',async()=>{
  const f=fixture();f.mode('timeout');assert.equal((await f.api.send('run:work','Choose A','answer')).state,'uncertain');
  const replay=await f.restart().send('run:work','Choose A','answer');assert.equal(replay.state,'answered-elsewhere');assert.equal(f.posts.length,1);assert.equal(f.inspections.length,1);assert.equal(replay.promptId,undefined);
});
test('superseded questions and conflicts refresh instead of answering a newer question',async()=>{
  const f=fixture();f.duringConfirm(()=>{f.jobs.get('run:work').question_id='q-2222222222222222';});assert.equal((await f.api.send('run:work','A','answer')).state,'conflict');assert.equal(f.posts.length,0);
  const g=fixture();g.mode('conflict');assert.equal((await g.api.send('run:work','A','answer')).state,'conflict');assert.equal(g.posts.length,1);assert.equal(g.refreshes(),1);await g.api.send('run:work','A','answer');assert.equal(g.posts.length,1);
});
test('read-only access and a revoked scope cannot submit a Cloud reply',async()=>{
  const f=fixture();f.readonly();assert.equal((await f.api.send('run:work','A','answer')).state,'restricted');assert.equal(f.posts.length,0);assert.equal(f.confirms.length,0);
  const g=fixture();g.mode('readonly');assert.equal((await g.api.send('run:work','A','answer')).state,'restricted');await g.api.send('run:work','A','answer');assert.equal(g.posts.length,1);
  const h=fixture();h.duringConfirm(h.changeScope);assert.equal((await h.api.send('run:work','A','answer')).state,'conflict');assert.equal(h.posts.length,0);
});
test('feature direction goes to the recorded existing engineering manager without impersonation or launch flags',async()=>{
  const f=fixture();assert.equal((await f.api.send('run:work','Please scope the fixture feature','owner')).state,'acknowledged');assert.equal(f.posts[0].job,'run:em-fixture');assert.equal(f.posts[0].body.answers,undefined);assert.equal(f.posts[0].body.for,undefined);assert.equal(f.posts[0].body.fresh_session,undefined);
  const g=fixture();g.jobs.get('run:work').eng_owner='platform-fixture';assert.equal((await g.api.send('run:work','Feature','owner')).state,'restricted');assert.equal(g.posts.length,0);
});
test('declining native approval sends nothing and a mismatched acknowledgement stays unresolved',async()=>{
  const f=fixture();f.cancel();assert.equal((await f.api.send('run:work','A','answer')).state,'cancelled');assert.equal(f.posts.length,0);assert.equal(f.ledger.size,0);
  const g=fixture();g.mode('wrong-job');assert.equal((await g.api.send('run:work','A','answer')).state,'uncertain');
});
test('the native writer parses without accessing credentials or the network',()=>{
  const result=spawnSync('python3',['-I','-c','import ast,sys;ast.parse(sys.stdin.read())'],{input:moduleValue.exports.writerSource,encoding:'utf8'});assert.equal(result.status,0,result.stderr);assert.match(moduleValue.exports.writerSource,/NoRedirect/);
});

test('two source jobs cannot send the same engineering-manager direction concurrently',async()=>{
  const f=fixture();f.jobs.set('run:work-two',{...f.jobs.get('run:work'),id:'run:work-two'});
  await Promise.all([f.api.send('run:work','Same feature direction','owner'),f.api.send('run:work-two','Same feature direction','owner')]);assert.equal(f.posts.length,1);
});

test('installing the native reply module creates no grant, prompt or network operation',()=>{
  let prompts=0,operations=0,command;
  const values=new Map();
  const services={Store:{Value:(name,initial)=>({Get:()=>values.get(name)||initial,Set:(value)=>values.set(name,value)})},Secrets:{GetAsync(){operations++;throw new Error('Unexpected secret access');}},Process:{RunAsync(){operations++;throw new Error('Unexpected process');}},Dialog:{ConfirmAsync(){prompts++;}},Toast:{Info(){}}};
  const api=moduleValue.exports.install({ctx:{GetService:(name)=>services[name],AddCommand:(value)=>{command=value;}}},{current:()=>({target:{id:'fixture',profile:'profile',principal:'key',team:'team'},reader:{}})});
  assert.equal(api.allowed(),false);assert.equal(prompts,0);assert.equal(operations,0);assert.equal(command.slash.name,'cloud-reply');
});

test('a change of manager while the confirmation is open cancels the send', async () => {
  const f=fixture();
  f.duringConfirm(()=>{f.jobs.get('run:work').eng_owner='em-reassigned';});
  const result=await f.api.send('run:work','Review this request','owner');
  assert.equal(result.state,'conflict');
  assert.equal(f.posts.length,0);
});

test('a source reassigned during the last Cloud permission check cannot steer the former owner',async()=>{
  for(const change of [false,true]){
    const state=new Map(),posts=[],notices=[];
    const source={id:'run:task',team:'demo',session:'s1',eng_owner:'em-first',state:'working'};
    const manager={id:'run:em-first',team:'demo',session:'s2',state:'working'};
    const jobs=[source,manager];
    const target={base:'https://fixture.invalid',label:'Test',profile:'demo',id:'test',team:'demo',principal:'synthetic'};
    const reader={refresh:async()=>{},read:()=>({online:true,document:{jobs}})};
    let confirmed=false;
    const services={
      Store:{Value(key,def){return {Get:()=>state.get(key)||def,Set:v=>state.set(key,v)}}},
      Secrets:{GetAsync:async()=>'fixture'},
      Toast:{Info:t=>notices.push(t)},
      Dialog:{PromptAsync:async()=>'Check the design',ConfirmAsync:async(spec)=>{if(spec.title==='Send direction to the existing engineering manager')confirmed=true;return true}},
      Process:{RunAsync:async spec=>{
        if(spec.args.at(-1).startsWith("import hashlib,sys;"))return {ok:true,stdout:crypto.createHash('sha256').update(spec.stdin).digest('hex')};
        const input=JSON.parse(spec.stdin); if(input.method==='POST') posts.push(input.path);
        return {ok:true,stdout:JSON.stringify({ok:true,status:200,json:{job:manager.id,id:'receipt',queued_at:'2026-12-26T20:00:00Z'}})};
      }}
    };
    const api=moduleValue.exports.install({ctx:{GetService:k=>services[k],AddCommand(){}}},{current:()=>({target,reader})},{
      verifySteering:async({refreshed})=>{if(change&&confirmed&&!refreshed)jobs[0]={...source,eng_owner:'em-next'}; return true}
    });
    await api.enable();await api.reply(source.id,'owner');
    assert.ok(confirmed,notices.join(' '));
    assert.deepEqual(posts,change?[]:['/api/steer/run%3Aem-first']);
  }
});

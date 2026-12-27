const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'../../packages/desktop/plugins/smore-openwork');const copy=(v)=>JSON.parse(JSON.stringify(v));
function load(name,cache={}){if(cache[name])return cache[name];const module={exports:{}};vm.runInNewContext(fs.readFileSync(path.join(root,name+'.js'),'utf8'),{module,require:(id)=>load(id.slice(2),cache),Date,Promise,task:{spawn:(fn)=>fn()}});cache[name]=module.exports;return module.exports;}
function preview(id='preview-a'){
 const binding={scope:'synthetic',business:'business-a',company:'realm-a',period:'2026-12',member:'penny',directory:'/synthetic/penny',ownerSessionId:'penny-owner'};
 const lines=[0,1].map((i)=>({rowId:'row-'+i,source:{connection:'bank',account:'card',id:'charge-'+i,version:'v1'},amount_minor:-1000,currency:'USD',date:'2026-12-27',payee:'Synthetic Shop '+i,category:'office',receipts:[{id:String(i).repeat(64),references:[{kind:'local',id:'synthetic-file-'+i,index:0}]}]}));
 return{id,binding,revision:1,sourceRevision:'sync1',readPermission:{id:'native-read',version:'v1',expiresAt:Date.now()+60000},lines,totals:{USD:2000},exclusions:[],fingerprint:'exact-synthetic-fingerprint',authorizedToPost:false,requiresForegroundApproval:true};
}
function proof(line,p){return{kind:'fresh-ledger-read',company:p.binding.company,period:p.binding.period,providerId:'qbo-'+line.rowId,providerVersion:'v1',source:line.source,amount_minor:line.amount_minor,currency:line.currency,date:line.date,payee:line.payee,category:line.category,receipts:line.receipts,url:'https://qbo.intuit.com/app/expense?txnId='+line.rowId};}
function fixture(options={}){
 const values=new Map(),confirm=[],choices=[],dialogs=[],calls=[],opened=[];const reviews=new Map();let random=0;let p=preview();if(options.expired)p.readPermission.expiresAt=1;let binding=copy(p.binding),valid=true,allowed=true,server=null,disconnect=false,manual=0,creationLost=false;
 const services={Store:{Value(name,initial){if(!values.has(name))values.set(name,copy(initial));return{Get:()=>values.get(name),Set:(v)=>values.set(name,copy(v))};}},System:{RandomId:()=> 'synthetic-unique-'+(++random),OpenExternal:(url)=>opened.push(url)},Toast:{Info:(text)=>dialogs.push({toast:text})},Dialog:{async ConfirmAsync(spec){dialogs.push(spec);const result=confirm.shift();return typeof result==='function'?result():result??false;},async SelectAsync(spec){dialogs.push(spec);return choices.shift()??null;}}};
 if(options.leader){const inbox=[];services.Server={IsLocal:()=>true,IsLive:()=>true,CanWrite:()=>true,EncodeUri:encodeURIComponent,async RequestAsync(method,path,body){calls.push({native:{method,path,body:body&&copy(body)}});if(method==="GET")return{ok:true,json:{data:copy(inbox)}};inbox.push({id:body.id,type:"synthetic",payload:{metadata:body.metadata}});return{ok:true,json:{data:{id:body.id}}};}};values.set("camp-leaders",{synthetic:"leader-session"});}
 const ctx={GetService:(name)=>services[name],AddCommand(){},Disposing:{Connect(){}}};
 const camp={ctx,pennyEvidence:{current:()=>binding,manual:async()=>{manual++;}},pennyReview:{currentPreview:async(id)=>valid&&(id===p.id||options.multi)?{...copy(p),id}:null},pennyRoutines:{openList:async(id)=>calls.push({review:id})}};
 const bridge={async authorize(input){calls.push({authorize:copy(input)});return allowed?{...input,kind:'native-finance-confirm',id:'confirm-grant',version:'v1',expiresAt:Date.now()+60000}:null;},async createReview(input){calls.push({create:copy(input)});server={id:'server-review-'+(reviews.size+1),clientReference:input.clientReference,operation:input.operation,binding:copy(input.preview.binding),snapshotFingerprint:input.preview.fingerprint,lines:copy(input.preview.lines),rows:input.preview.lines.map((line)=>({rowId:line.rowId,state:'awaiting_approval'}))};reviews.set(input.clientReference,server);if(creationLost)throw Error('synthetic lost response');},async getReview(input){calls.push({get:copy(input)});if(disconnect)throw Error('synthetic disconnected');return reviews.has(input.clientReference)?copy(reviews.get(input.clientReference)):{state:'not_found'};},async openForeground(input){calls.push({foreground:copy(input)});server=reviews.get(input.clientReference);server.rows=server.lines.map((line,index)=>{if(index===0){calls.push({mcp:{name:"quickbooks/create-expense",arguments:{company:p.binding.company,account:line.category,amount_minor:line.amount_minor,currency:line.currency,date:line.date,payee:line.payee,source:line.source}}});calls.push({mcp:{name:"quickbooks/get-expense",arguments:{company:p.binding.company,id:"qbo-"+line.rowId}}});}return index===0?{rowId:line.rowId,state:'verified',approved:true,proof:proof(line,p)}:{rowId:line.rowId,state:'not_selected'};});}};
 load('penny_results').install(camp);load('penny_confirm').install(camp,options.noBridge?{}:{bridge});
 return{camp,calls,confirm,choices,dialogs,opened,values,setOwner:(patch)=>{binding={...binding,...patch};},setValid:(v)=>valid=v,setAllowed:(v)=>allowed=v,switchCompany:()=>{binding={...binding,business:'business-b'};},disconnect:(v)=>disconnect=v,loseCreate:()=>creationLost=true,manual:()=>manual,server:()=>server,setServer:(s)=>{server=s;reviews.set(s.clientReference,s);},setPreview:(next)=>p=copy(next),preview:()=>p,replacePreview:(id)=>{p={...p,id};},bridge};
}
test('only authenticated foreground selection posts one of two fixture entries, chat approval does nothing',async()=>{
 const f=fixture();assert.equal(await f.camp.pennyConfirm.open({approve:true,all:true}),null);assert.deepEqual(Object.keys(f.camp.pennyConfirm).sort(),['open','reopen']);assert.equal(f.calls.length,0);
 f.confirm.push(true,true);const result=await f.camp.pennyConfirm.open('preview-a');assert.equal(result.counts.verified,1);assert.equal(result.counts.not_selected,1);assert.equal(result.approvedReferences[0].providerId,'qbo-row-0');assert.equal(f.calls.filter((c)=>c.foreground).length,1);const create=f.calls.find((c)=>c.create).create;assert.equal('approved' in create,false);assert.equal('approval' in create,false);assert.equal(f.calls.filter((c)=>c.create).length,1);const mcp=f.calls.filter((c)=>c.mcp);assert.equal(mcp.length,2);assert.equal(mcp[0].mcp.arguments.company,'realm-a');assert.equal(mcp[0].mcp.arguments.amount_minor,-1000);assert.equal(mcp[0].mcp.arguments.source.id,'charge-0');assert.equal(mcp[1].mcp.arguments.id,'qbo-row-0');
});
test('missing trusted confirmation or permission uses manual fallback without a server request',async()=>{
 for(const option of ['noBridge','noPermission']){const f=fixture({noBridge:option==='noBridge'});if(option==='noPermission')f.setAllowed(false);assert.equal(await f.camp.pennyConfirm.open('preview-a'),null);assert.equal(f.calls.filter((c)=>c.create||c.foreground||c.get).length,0);assert.equal(f.manual(),1);}
});
test('changed amount or business after preview creates no review and opens no confirmation',async()=>{
 const amount=fixture();amount.confirm.push(()=>{amount.setValid(false);return true;});assert.equal(await amount.camp.pennyConfirm.open('preview-a'),null);assert.equal(amount.calls.some((c)=>c.create||c.foreground),false);
 const company=fixture();company.confirm.push(()=>{company.switchCompany();return true;});assert.equal(await company.camp.pennyConfirm.open('preview-a'),null);assert.equal(company.calls.some((c)=>c.create||c.foreground),false);
});
test('lost create response is reconciled through the same reference without another create',async()=>{
 const f=fixture();f.loseCreate();f.confirm.push(true,false);let result=await f.camp.pennyConfirm.open('preview-a');assert.equal(result.counts.awaiting_approval,2);assert.equal(f.calls.filter((c)=>c.create).length,1);
 f.confirm.push(true);result=await f.camp.pennyConfirm.open('preview-a');assert.equal(result.counts.verified,1);assert.equal(f.calls.filter((c)=>c.create).length,1);
});
test('disconnect mid-post preserves the review and reconciles provider IDs on reopen without reposting',async()=>{
 const f=fixture();const open=f.bridge.openForeground;f.bridge.openForeground=async(input)=>{await open(input);f.disconnect(true);throw Error('synthetic lost acknowledgement');};f.confirm.push(true,true);const uncertain=await f.camp.pennyConfirm.open('preview-a');assert.equal(uncertain.counts.unknown,2);f.disconnect(false);const result=await f.camp.pennyConfirm.open('preview-a');assert.equal(result.counts.verified,1);assert.equal(result.approvedReferences[0].providerId,'qbo-row-0');assert.equal(f.calls.filter((c)=>c.create).length,1);assert.equal(f.calls.filter((c)=>c.foreground).length,1);
});
test('a fresh overlapping preview reopens an unresolved prior review instead of issuing duplicate work',async()=>{
 const f=fixture();f.confirm.push(true,false);await f.camp.pennyConfirm.open('preview-a');f.replacePreview('preview-b');f.confirm.push(false);await f.camp.pennyConfirm.open('preview-b');assert.equal(f.calls.filter((c)=>c.create).length,1);assert.equal(Object.keys(f.values.get('penny-confirmations')).length,1);
});
test('exact snapshot and fresh ledger proof are required, altered provider values stay unknown',()=>{
 const p=preview(),verify=load('penny_results').verify;const response={id:'server',operation:'create_expense',binding:p.binding,snapshotFingerprint:p.fingerprint,lines:p.lines,rows:p.lines.map((line)=>({rowId:line.rowId,state:'verified',approved:true,proof:proof(line,p)}))};assert.equal(verify(p,response).counts.verified,2);
 for(const field of ['amount_minor','currency','date','payee','category','company','period','providerVersion']){const altered=copy(response);altered.rows[0].proof[field]=field==='amount_minor'?1:'';assert.equal(verify(p,altered).rows[0].state,'unknown',field);}
 const tampered=copy(response);tampered.lines[0].amount_minor=-9;assert.equal(verify(p,tampered),null);const wrongCompany=copy(response);wrongCompany.binding.company='other';assert.equal(verify(p,wrongCompany),null);const duplicate=copy(response);duplicate.rows[1]=duplicate.rows[0];assert.equal(verify(p,duplicate),null);const noApproval=copy(response);noApproval.rows[0].approved=false;assert.equal(verify(p,noApproval).rows[0].state,'unknown');
});
test('verified, refused, changed and unknown remain distinct and only approved references reach summary',()=>{
 const p=preview(),verify=load('penny_results').verify;const response={id:'server',operation:'create_expense',binding:p.binding,snapshotFingerprint:p.fingerprint,lines:p.lines,rows:[{rowId:'row-0',state:'refused'},{rowId:'row-1',state:'changed'}]};const result=verify(p,response);assert.equal(result.unresolved,true);assert.equal(result.counts.refused,1);assert.equal(result.counts.changed,1);assert.equal(result.approvedReferences.length,0);
});

test('leader projection contains only outcome counts and approved references and is delivered once',async()=>{
 const f=fixture({leader:true});f.confirm.push(true,true);const outcome=await f.camp.pennyConfirm.open('preview-a');assert.equal(outcome.counts.verified,1);const report=f.calls.find((c)=>c.native?.method==='POST').native;assert.equal(report.path,'local:/api/session/leader-session/synthetic');assert.equal(report.body.resume,false);assert.equal(report.body.metadata.summary.approvedReferences[0].providerId,'qbo-row-0');const body=JSON.stringify(report.body);assert.equal(body.includes('Synthetic Shop'),false);assert.equal(body.includes('amount_minor'),false);assert.equal(body.includes('receipts'),false);await f.camp.pennyResults.report(outcome,async()=>true);assert.equal(f.calls.filter((c)=>c.native?.method==='POST').length,1);
});

test('concurrent overlapping previews reserve one creation before any second adapter call',async()=>{
 const f=fixture({multi:true});f.confirm.push(true,true,false,false);await Promise.all([f.camp.pennyConfirm.open('preview-a'),f.camp.pennyConfirm.open('preview-b')]);assert.equal(f.calls.filter((c)=>c.create).length,1);assert.equal(Object.values(f.values.get('penny-confirmations')).filter((r)=>r.creationStarted).length,1);
});
test('empty saved-review list offers a manual path and never opens an empty selector',async()=>{
 const f=fixture();await f.camp.pennyConfirm.reopen();assert.equal(f.manual(),1);assert.equal(f.dialogs.some((d)=>d.title==='Reopen bookkeeping confirmation'),false);
});

test('losing business binding during foreground prevents result display and leader projection',async()=>{
 const f=fixture({leader:true});const open=f.bridge.openForeground;f.bridge.openForeground=async(input)=>{await open(input);f.switchCompany();};f.confirm.push(true,true);assert.equal(await f.camp.pennyConfirm.open('preview-a'),null);assert.equal(f.dialogs.some((d)=>d.title==='Bookkeeping outcomes'),false);assert.equal(f.calls.some((c)=>c.native?.method==='POST'),false);
});
test('revoked confirmation permission hides cached outcome summaries on reopen',async()=>{
 const f=fixture();f.confirm.push(true,true);await f.camp.pennyConfirm.open('preview-a');f.dialogs.length=0;f.setAllowed(false);await f.camp.pennyConfirm.reopen();assert.equal(f.dialogs.some((d)=>d.title==='Reopen bookkeeping confirmation'),false);assert.equal(f.manual(),1);
});

test('expired read preview cannot create a new server snapshot despite a current native confirmation grant',async()=>{
 const f=fixture({expired:true});f.confirm.push(true,true);assert.equal(await f.camp.pennyConfirm.open('preview-a'),null);assert.equal(f.calls.some((c)=>c.create||c.foreground),false);
});

test('one provider expense cannot verify multiple source rows, including different provider versions',()=>{
 const p=preview(),verify=load('penny_results').verify;
 for(const version of ['v1','v2']){
  const rows=p.lines.map((line)=>({rowId:line.rowId,state:'verified',approved:true,proof:{...proof(line,p),providerId:'same-expense',providerVersion:line.rowId==='row-0'?'v1':version}}));
  const result=verify(p,{id:'server',operation:'create_expense',binding:p.binding,snapshotFingerprint:p.fingerprint,lines:p.lines,rows});
  assert.equal(result.counts.verified,undefined);assert.equal(result.counts.unknown,2);assert.equal(result.approvedReferences.length,0);assert.equal(result.unresolved,true);assert.equal(result.rows.every((row)=>row.provider===null),true);
 }
});
test('unresolved results open the exact native business review instead of an empty routine list',async()=>{
 const f=fixture(),reviewCalls=[];f.camp.pennyReview.open=async(input)=>reviewCalls.push(copy(input));
 const p=preview();const result=f.camp.pennyResults.verify(p,{id:'server',operation:'create_expense',binding:p.binding,snapshotFingerprint:p.fingerprint,lines:p.lines,rows:[{rowId:'row-0',state:'unknown'},{rowId:'row-1',state:'not_selected'}]});
 f.choices.push('review');await f.camp.pennyResults.open(result,async()=>true);
 assert.equal(f.calls.some((call)=>call.review),false);assert.equal(reviewCalls.length,1);assert.equal(reviewCalls[0].businessId,p.binding.business);assert.deepEqual(reviewCalls[0].binding,p.binding);assert.deepEqual(reviewCalls[0].issueKeys,['row-0']);
});
test('verified sibling does not block a fresh review containing only a never-selected row',async()=>{
 const f=fixture();f.confirm.push(true,true);await f.camp.pennyConfirm.open('preview-a');
 const next=f.preview();next.id='preview-b';next.lines=[next.lines[1]];next.totals={USD:1000};next.fingerprint='new-b';f.setPreview(next);f.confirm.push(true,false);
 await f.camp.pennyConfirm.open('preview-b');const creates=f.calls.filter((c)=>c.create);assert.equal(creates.length,2);assert.equal(creates[1].create.preview.lines.length,1);assert.equal(creates[1].create.preview.lines[0].source.id,'charge-1');assert.equal(f.calls.filter((c)=>c.foreground).length,1);
});
test('a terminal server Changed result permits a revised draft after a fresh authenticated status read',async()=>{
 const f=fixture();f.confirm.push(true,false);await f.camp.pennyConfirm.open('preview-a');const prior=f.server();prior.rows=prior.rows.map((row)=>({...row,state:'changed'}));f.setServer(prior);
 const next=f.preview();next.id='preview-b';next.lines[0].amount_minor=-1100;next.lines[0].source.version='v2';next.totals={USD:2100};next.fingerprint='changed-b';f.setPreview(next);f.confirm.push(true,false);
 await f.camp.pennyConfirm.open('preview-b');assert.equal(f.calls.filter((c)=>c.create).length,2);assert.ok(f.calls.filter((c)=>c.get&&c.get.clientReference===prior.clientReference).length>=3);
});
test('changed draft stays held with an actionable manual path while old approval is pending',async()=>{
 const f=fixture();f.confirm.push(true,false);await f.camp.pennyConfirm.open('preview-a');const next=f.preview();next.id='preview-b';next.lines[0].amount_minor=-1100;next.lines[0].source.version='v2';next.totals={USD:2100};next.fingerprint='changed-b';f.setPreview(next);f.choices.push('manual');
 await f.camp.pennyConfirm.open('preview-b');assert.equal(f.calls.filter((c)=>c.create).length,1);assert.equal(f.calls.filter((c)=>c.foreground).length,0);assert.equal(f.manual(),1);assert.ok(f.dialogs.some((d)=>d.title==='Resolve the earlier confirmation'&&d.body.includes('server still holds')));
});
test('an uncertain refresh cannot release a previously unselected overlapping source',async()=>{
 const f=fixture();f.confirm.push(true,true);await f.camp.pennyConfirm.open('preview-a');const next=f.preview();next.id='preview-b';next.lines=[next.lines[1]];next.totals={USD:1000};next.fingerprint='new-b';f.setPreview(next);f.disconnect(true);
 await f.camp.pennyConfirm.open('preview-b');assert.equal(f.calls.filter((c)=>c.create).length,1);assert.equal(f.calls.filter((c)=>c.foreground).length,1);
});
test('a replaced Penny session or directory cannot reopen or read the prior owner confirmation',async()=>{
 for(const patch of [{ownerSessionId:'replacement-owner'},{directory:'/synthetic/replacement'}]){
  const f=fixture();f.confirm.push(true,true);await f.camp.pennyConfirm.open('preview-a');assert.ok(f.calls.some((c)=>c.get));const count=f.calls.length;f.setOwner(patch);f.choices.push('preview-a');
  assert.equal(await f.camp.pennyConfirm.open('preview-a'),null);await f.camp.pennyConfirm.reopen();assert.equal(f.calls.slice(count).some((c)=>c.get||c.create||c.foreground),false);assert.equal(f.dialogs.filter((d)=>d.title==='Reopen bookkeeping confirmation').length,0);
 }
});
test('a confirmation response arriving after Penny owner replacement cannot publish its result',async()=>{
 const f=fixture();const original=f.bridge.getReview;f.bridge.getReview=async(input)=>{const answer=await original(input);f.setOwner({ownerSessionId:'replacement-owner'});return answer;};f.confirm.push(true,true);
 assert.equal(await f.camp.pennyConfirm.open('preview-a'),null);assert.equal(f.dialogs.some((d)=>d.title==='Bookkeeping outcomes'),false);assert.equal(f.calls.some((c)=>c.foreground),false);
});

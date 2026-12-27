const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');
const base=path.join(__dirname,'../../packages/desktop/plugins/smore-openwork');const plain=(v)=>JSON.parse(JSON.stringify(v));
function load(name,cache={}){if(name==='kit')return{begin(){},button:(p)=>p};if(cache[name])return cache[name];const module={exports:{}};vm.runInNewContext(fs.readFileSync(path.join(base,name+'.js'),'utf8'),{module,require:(id)=>load(id.slice(2),cache),Date,Promise,task:{spawn:(fn)=>fn()}});cache[name]=module.exports;return module.exports;}
const model=load('penny_review');const ledger=load('penny_ledger');
function sourceData(business='business-a',company='realm-a',revision='sync-1'){
 const scope='synthetic-scope',period='2026-12';const input={scope,business,company,period,mappingConfirmed:true,accounts:[{id:'card',connection:'bank',business,company,currency:'USD',role:'card',active:true},{id:'books',connection:'qbo',business,company,currency:'USD',role:'ledger',active:true}],records:[],receipts:[],coverage:{sources:[{connection:'bank',account:'card',company,period,status:'complete',pending:'complete'}],ledger:{company,period,posted:'complete',pending:'complete'},receipts:{business,period,status:'complete'}}};
 for(const [index,vendor] of ['Alpha Shop','Beta Shop'].entries()){input.records.push({id:'charge-'+index,version:'v1',connection:'bank',account:'card',business,company,kind:'charge',status:'posted',amount_minor:-1000-index*500,currency:'USD',date:'2026-12-27',merchant:vendor});input.receipts.push({id:(index?'b':'a').repeat(64),business,fields:{vendor,date:'2026-12-27',total_minor:1000+index*500,currency:'USD'},references:[{kind:'gmail',id:'message-'+index,index:0,name:'receipt-'+index+'.pdf'}]});}
 return{input,revision,periodOpen:true,categories:[{id:'office',name:'Office',company,business,currency:'USD',active:true,kind:'expense'},{id:'travel',name:'Travel',company,business,currency:'USD',active:true,kind:'expense'}],posted:[]};
}
function snapshot(data=sourceData()){
 const binding={scope:data.input.scope,business:data.input.business,company:data.input.company,period:data.input.period,member:'penny'};
 return{available:true,binding,authority:{id:'native-consent',version:'v1',expiresAt:Date.now()+60000},revision:data.revision,periodOpen:data.periodOpen,categories:data.categories,posted:data.posted,prepared:ledger.propose(data.input,binding)};
}
function selectedReview(){let review=model.create(snapshot());for(const row of review.rows){review=model.edit(review,row.id,{type:'category',id:'office'});review=model.edit(review,row.id,{type:'include'});}return review;}

test('correct one category and skip another leaves exactly the selected eligible row in an immutable preview',()=>{
 let review=selectedReview();review=model.edit(review,review.rows[0].id,{type:'category',id:'travel'});review=model.edit(review,review.rows[1].id,{type:'skip'});
 const preview=model.freeze(review,'local-preview',1);assert.equal(preview.lines.length,1);assert.equal(preview.lines[0].category,'travel');assert.equal(preview.lines[0].receipts[0].id,'a'.repeat(64));assert.equal(preview.totals.USD,1000);assert.equal(preview.exclusions[0].reasons[0],'skipped');assert.equal(preview.authorizedToPost,false);assert.equal(preview.requiresForegroundApproval,true);assert.equal(Object.isFrozen(preview.lines[0]),true);
});
test('pending, personal, transfer, ambiguous, closed and stale rows cannot enter a bulk preview',()=>{
 for(const state of ['pending','personal','transfer','ambiguous','closed','stale']){let review=selectedReview();const row=review.rows[0];if(state==='pending')row.source.status='pending';if(state==='personal')row.source.personal=true;if(state==='transfer')row.source.kind='transfer';if(state==='ambiguous')row.proposal.state='ambiguous';if(state==='closed')review.snapshot.periodOpen=false;if(state==='stale')row.stale=true;assert.ok(model.exclusions(row,review).length,state);assert.equal(model.freeze(review,'preview',1).lines.some((r)=>r.rowId===row.id),false,state);}
});
test('new sync invalidates changed rows and the preview while preserving an unchanged row selection',()=>{
 const prior=selectedReview();prior.preview=model.freeze(prior,'old-preview',1);const data=sourceData('business-a','realm-a','sync-2');data.input.records[0].version='v2';data.input.records[0].amount_minor=-1100;data.input.receipts[0].fields.total_minor=1100;
 const fresh=model.create(snapshot(data),prior);assert.equal(fresh.preview,null);assert.equal(fresh.rows[0].selected,false);assert.equal(fresh.rows[0].stale,true);assert.equal(fresh.rows[1].selected,true);assert.equal(fresh.version,prior.version+1);
});
test('same vendor in another company cannot inherit selections or receipt evidence',()=>{
 const prior=selectedReview();const data=sourceData('business-b','realm-b');const other=model.create(snapshot(data),prior);assert.ok(other.rows.every((r)=>!r.selected));assert.notEqual(other.key,prior.key);assert.equal(other.binding.company,'realm-b');assert.equal(other.rows[0].receipts[0].id,'a'.repeat(64));assert.equal(other.snapshot.prepared.business,'business-b');
});
test('manual return is unresolved until a fresh matching posted entity proves exact values and category',()=>{
 let review=selectedReview();const id=review.rows[0].id;review=model.edit(review,id,{type:'manual'});assert.equal(review.rows[0].manual.state,'unresolved');assert.equal(model.freeze(review,'preview',1).lines.some((r)=>r.rowId===id),false);
 const data=sourceData('business-a','realm-a','sync-2');data.input.records.push({...data.input.records[0],id:'expense-1',connection:'qbo',account:'books',kind:'expense',references:[{namespace:'connection:bank',id:'charge-0'}]});
 data.posted=[{company:'realm-a',period:'2026-12',source:{connection:'bank',account:'card',id:'charge-0',version:'v1'},id:'expense-1',version:'v1',status:'posted',amount_minor:-1000,currency:'USD',date:'2026-12-27',payee:'Alpha Shop',category:'wrong'}];
 assert.equal(model.create(snapshot(data),review).rows[0].manual.state,'unresolved');data.posted[0].category='office';const verified=model.create(snapshot(data),review);assert.equal(verified.rows[0].manual.state,'verified_existing');assert.equal(verified.rows[0].manual.entry.id,'expense-1');assert.equal(verified.rows[0].selected,false);
 data.posted=[];assert.equal(model.create(snapshot(data),verified).rows[0].manual.state,'unresolved');
});
function fixture(options={}){
 const values=new Map(),choices=[],confirm=[],dialogs=[],opened=[],calls=[],slots=[];let business='business-a',allowed=true,readCount=0,sourceAllowed=true;let memberId='penny',memberSession='owner';let data=sourceData();
 const ctx={GetService:(name)=>services[name],AddCommand(){},AddSlot:(s)=>slots.push(s),Disposing:{Connect(){} }};
 const services={Store:{Value(name,initial){if(!values.has(name))values.set(name,plain(initial));return{Get:()=>values.get(name),Set:(v)=>values.set(name,plain(v))};}},System:{RandomId:()=>String(values.size)+'-'+readCount,OpenExternal:(url)=>opened.push(url),Reveal:(p)=>opened.push(p)},Toast:{Info:(text)=>dialogs.push({toast:text})},Dialog:{async SelectAsync(spec){dialogs.push(plain(spec));const pick=choices.shift();return typeof pick==='function'?pick(spec):pick??null;},async ConfirmAsync(spec){dialogs.push(plain(spec));return confirm.shift()??false;},async AlertAsync(spec){dialogs.push(plain(spec));}}};
 const camp={ctx,team:{roster:{read:()=>({members:[{id:memberId,preset:'penny',directory:'/synthetic/penny',sessionId:memberSession}]})}},pennyBooks:{read:()=>({scope:'synthetic-scope',active:business,businesses:[{id:'business-a',name:'Company A',period:'2026-12'},{id:'business-b',name:'Company B',period:'2026-12'}],business:{id:business,name:business==='business-a'?'Company A':'Company B',period:'2026-12'}}),select:(id)=>{business=id;data=sourceData(id,id==='business-a'?'realm-a':'realm-b');return true;}},pennyReceipts:{async preview(id,index){calls.push({preview:id,index});return sourceAllowed?{id,untrusted:true,text:'Synthetic receipt'}:null;},async source(id,index){calls.push({source:id,index});return sourceAllowed?{url:'https://mail.google.com/mail/u/0/#all/message'}:null;},async list(){return{business,receipts:sourceAllowed?plain(data.input.receipts):[],next_offset:0};},async open(){calls.push({local:true});}}};
 const bridge={async authorize(binding){return allowed?{...binding,id:'native-'+business,version:'v1',kind:'native-finance-read',company:business==='business-a'?'realm-a':'realm-b',expiresAt:Date.now()+60000}:null;},async read(input){readCount++;calls.push({read:plain(input)});return plain(data);}};
 load('penny_evidence').install(camp,options.noBridge?{}:{bridge});load('penny_review').install(camp);
 return{camp,values,choices,confirm,dialogs,opened,calls,slots,setMember:(id,session)=>{memberId=id;memberSession=session;},setAllowed:(v)=>allowed=v,setSourceAllowed:(v)=>sourceAllowed=v,setData:(d)=>data=d,readCount:()=>readCount};
}
test('native permission is required before finance reads and cached receipt previews',async()=>{
 const f=fixture();f.setAllowed(false);assert.equal((await f.camp.pennyEvidence.read()).available,false);assert.equal(f.readCount(),0);f.setAllowed(true);const review=await f.camp.pennyEvidence.read();assert.equal(review.available,true);f.setAllowed(false);assert.equal(await f.camp.pennyEvidence.receipt(review,'a'.repeat(64),0),null);assert.equal(f.calls.some((c)=>c.preview),false);
});
test('receipt views require the exact frozen ID/reference and current Google permission',async()=>{
 const f=fixture();const review=await f.camp.pennyEvidence.read();assert.equal(await f.camp.pennyEvidence.receipt(review,'f'.repeat(64),0),null);assert.equal(f.calls.some((c)=>c.preview),false);assert.equal((await f.camp.pennyEvidence.receipt(review,'a'.repeat(64),0)).untrusted,true);f.setSourceAllowed(false);assert.equal(await f.camp.pennyEvidence.openOriginal(review,'a'.repeat(64),0),false);assert.equal(f.opened.length,0);
});
test('unavailable finance offers manual instructions without data or commands sent to Claude',async()=>{
 const f=fixture({noBridge:true});f.choices.push('manual','open');await f.camp.pennyReview.open();assert.equal(f.readCount(),0);assert.deepEqual(f.opened,['https://qbo.intuit.com/']);assert.ok(f.dialogs.some((d)=>d.body?.includes('Camp sends no data or commands to Claude')));
});
test('native UI reviews two receipts, corrects a category and skips the other row before preview',async()=>{
 const f=fixture();const keyA=JSON.stringify(['bank','card','charge-0']),keyB=JSON.stringify(['bank','card','charge-1']);
 f.choices.push('payee:Alpha Shop',keyA,'receipts',JSON.stringify(['a'.repeat(64),0]),'payee:Beta Shop',keyB,'receipts',JSON.stringify(['b'.repeat(64),0]),'payee:Alpha Shop',keyA,'category','travel','payee:Alpha Shop',keyA,'include','payee:Beta Shop',keyB,'skip','done');
 await f.camp.pennyReview.open();assert.equal(f.calls.filter((c)=>c.preview).length,2);const frozen=await f.camp.pennyReview.freeze();assert.equal(frozen.lines.length,1);assert.equal(frozen.lines[0].category,'travel');assert.equal(frozen.lines[0].source.id,'charge-0');assert.equal((await f.camp.pennyReview.currentPreview(frozen.id)).id,frozen.id);
 const changed=sourceData('business-a','realm-a','sync-2');changed.input.records[0].version='v2';changed.input.records[0].amount_minor=-1100;changed.input.receipts[0].fields.total_minor=1100;f.setData(changed);assert.equal(await f.camp.pennyReview.currentPreview(frozen.id),null);
});
test('receipt-only exception uses the exact current business source without finance permission',async()=>{
 const f=fixture({noBridge:true});f.choices.push('0');f.confirm.push(true);await f.camp.pennyReview.open({businessId:'business-a',issueKey:'receipt:'+'a'.repeat(64)});assert.equal(f.readCount(),0);assert.deepEqual(f.calls.filter((c)=>c.preview),[{preview:'a'.repeat(64),index:0}]);assert.equal(f.opened.length,1);
 const denied=fixture({noBridge:true});denied.setSourceAllowed(false);await denied.camp.pennyReview.open({issueKey:'receipt:'+'a'.repeat(64)});assert.equal(denied.calls.some((c)=>c.preview),false);assert.equal(denied.opened.length,0);
});
test('switching business invalidates cached finance evidence and frozen previews',async()=>{
 const f=fixture();const evidence=await f.camp.pennyEvidence.read();f.camp.pennyBooks.select('business-b');assert.equal(await f.camp.pennyEvidence.receipt(evidence,'a'.repeat(64),0),null);assert.equal(f.calls.some((c)=>c.preview),false);
});
test('changing category after manual review requires fresh evidence for the new category',()=>{
 let review=selectedReview();const id=review.rows[0].id;review=model.edit(review,id,{type:'manual'});review=model.edit(review,id,{type:'category',id:'travel'});
 const data=sourceData('business-a','realm-a','sync-2');data.input.records.push({...data.input.records[0],id:'expense-1',connection:'qbo',account:'books',kind:'expense',references:[{namespace:'connection:bank',id:'charge-0'}]});data.posted=[{company:'realm-a',period:'2026-12',source:{connection:'bank',account:'card',id:'charge-0',version:'v1'},id:'expense-1',version:'v1',status:'posted',amount_minor:-1000,currency:'USD',date:'2026-12-27',payee:'Alpha Shop',category:'office'}];assert.equal(model.create(snapshot(data),review).rows[0].manual.state,'unresolved');data.posted[0].category='travel';assert.equal(model.create(snapshot(data),review).rows[0].manual.state,'verified_existing');
});
test('ledger-first evidence preserves the purchase identity and unresolved manual decision',()=>{
 let previous=selectedReview();const id=previous.rows[0].id;previous=model.edit(previous,id,{type:'manual'});
 const data=sourceData('business-a','realm-a','sync-2');data.input.records.push({...data.input.records[0],id:'expense-1',connection:'qbo',account:'books',kind:'expense',references:[{namespace:'connection:bank',id:'charge-0'}]});
 const next=snapshot(data);next.prepared.evidence.records.reverse();const refreshed=model.create(next,previous);const row=refreshed.rows.find((r)=>r.id===id);
 assert.ok(row);assert.equal(row.source.kind,'charge');assert.equal(row.manual.state,'unresolved');assert.equal(row.selected,false);assert.equal(model.freeze(refreshed,'preview',1).lines.some((line)=>line.rowId===id),false);
});

test('unresolved review shows only requested current rows and rejects another company binding',async()=>{
 const f=fixture();const key=JSON.stringify(['bank','card','charge-1']);
 f.choices.push('done');await f.camp.pennyReview.open({businessId:'business-a',binding:snapshot().binding,issueKeys:[key]});
 const menu=f.dialogs.find((dialog)=>dialog.title==='Review Synthetic business');
 const reviewMenu=menu||f.dialogs.find((dialog)=>dialog.options?.some((option)=>option.value==='payee:Beta Shop'));
 assert.ok(reviewMenu);assert.equal(reviewMenu.options.some((option)=>option.value==='payee:Beta Shop'),true);assert.equal(reviewMenu.options.some((option)=>option.value==='payee:Alpha Shop'),false);
 f.dialogs.length=0;await f.camp.pennyReview.open({businessId:'business-a',binding:{...snapshot().binding,company:'other-company'},issueKeys:[key]});assert.equal(f.dialogs.some((dialog)=>dialog.options?.some((option)=>option.value==='payee:Beta Shop')),false);
 f.dialogs.length=0;await f.camp.pennyReview.open({businessId:'business-a',binding:snapshot().binding,issueKeys:['stale-row']});assert.equal(f.dialogs.some((dialog)=>Array.isArray(dialog.options)&&dialog.options.length===0),false);
});

function pendingReceipt(f){const key='receipt:'+'a'.repeat(64),item={key,title:'Review fixture receipt',fingerprint:'current-fingerprint',form:{id:'form-one',workId:'work-one',attemptId:'attempt-one',childSessionId:'child-one',fingerprint:'current-fingerprint',confirmed:true}};f.camp.pennyRoutines={state:(id)=>id==='business-a'?({items:{[key]:item},output:{childSessionId:'child-one'}}):({items:{}})};return {scope:'synthetic-scope',businessId:'business-a',issueKey:key,fingerprint:item.fingerprint,workId:item.form.workId,attemptId:item.form.attemptId,childSessionId:item.form.childSessionId,questionId:item.form.id,memberId:'penny',ownerSessionId:'owner'};}
test('child header opens its exact current receipt without a finance bridge',async()=>{
 const f=fixture({noBridge:true});pendingReceipt(f);f.choices.push('0');f.confirm.push(true);
 const slot=f.slots.find((value)=>value.id==='penny-review');const button=slot.render({Handler:(fn)=>fn},{sessionId:'child-one',directory:'/synthetic/penny'});assert.ok(button);await button.onPress();
 assert.deepEqual(f.calls.filter((call)=>call.preview),[{preview:'a'.repeat(64),index:0}]);assert.equal(f.dialogs.some((dialog)=>dialog.title==='Review books manually'),false);
});
test('leader decision reply routes the exact saved Penny form to its receipt and ignores Later',async()=>{
 for(const answer of ['0','1']){
 const f=fixture({noBridge:true}),link=pendingReceipt(f);const services=f.camp.ctx.GetService;const listeners={};let replies=0;
 const request={id:link.questionId,sessionID:link.childSessionId,state:{status:'pending'},metadata:{pennyBusiness:link.businessId,pennyIssue:link.issueKey,fingerprint:link.fingerprint},fields:[{key:'next',type:'string',options:[{value:'review',label:'Review this item'},{value:'later',label:'Later'}]}]};
 const value={...link,workId:link.workId,version:'v1',kind:'form',recommendation:'',consequence:''};
 const server={IsLocal:()=>true,IsLive:()=>true,CanWrite:()=>true,EncodeUri:encodeURIComponent,OnEvent:(name)=>({Connect:(fn)=>listeners[name]=fn}),RpcAsync:async()=>({ok:true,json:{output:value}}),RequestAsync:async(method)=>{if(method==='POST'){replies++;return{ok:true}};return{ok:true,json:{data:plain(request)}}}};
 f.camp.ctx.CreateSignal=()=>({Fire(){}});f.camp.ctx.GetService=(name)=>name==='Server'?server:services(name);f.values.set('camp-leaders',{'synthetic-scope':'leader'});f.camp.team.roster.scope=()=>link.scope;f.camp.team.roster.isCurrent=(scope)=>scope===link.scope;f.camp.team.roster.read=()=>({scope:link.scope,available:true,members:[{id:'penny',name:'Penny',preset:'penny',ready:true,directory:'/synthetic/penny',sessionId:'owner'}]});
 f.camp.leaderDirectory=()=>'/fixture/leader';const decisions=load('camp_decision').install(f.camp);f.choices.push(answer,'0');f.confirm.push(true);await decisions.open({...link,rootSessionID:'leader'});
 assert.equal(replies,1);assert.equal(f.calls.filter((call)=>call.preview).length,answer==='0'?1:0);if(answer==='0')assert.equal(f.calls.find((call)=>call.preview).preview,'a'.repeat(64));
 }
});
test('linked review rejects superseded form fingerprint, work attempt and member identity',async()=>{
 const f=fixture({noBridge:true}),link=pendingReceipt(f);for(const change of [{fingerprint:'old'},{attemptId:'old'},{memberId:'replacement'},{questionId:'old-form'}])assert.equal(await f.camp.pennyReview.openLinked({...link,...change}),false);assert.equal(f.calls.some((call)=>call.preview),false);
});
test('replacement Penny cannot inherit selection or a frozen preview under the same read grant',async()=>{
 for(const [member,session] of [['replacement-penny','replacement-owner'],['penny','replacement-owner']]){
  const f=fixture();const id=JSON.stringify(['bank','card','charge-0']);f.choices.push('payee:Alpha Shop',id,'category','office','payee:Alpha Shop',id,'include','done');await f.camp.pennyReview.open();const frozen=await f.camp.pennyReview.freeze();assert.ok(frozen);
  f.setMember(member,session);assert.equal(await f.camp.pennyReview.currentPreview(frozen.id),null);assert.equal(await f.camp.pennyReview.freeze(),null);const fresh=await f.camp.pennyReview.refresh();assert.ok(fresh.rows.every((r)=>!r.selected&&!r.manual));assert.equal(fresh.binding.member,member);assert.equal(fresh.binding.ownerSessionId,session);
 }
});
test('manual ledger proof for source v1 never verifies the changed v2 source',()=>{
 let previous=selectedReview();const id=previous.rows[0].id;previous=model.edit(previous,id,{type:'manual'});
 const data=sourceData('business-a','realm-a','sync-2');data.input.records[0].version='v2';data.input.records.push({...data.input.records[0],version:'posted-v1',id:'expense-1',connection:'qbo',account:'books',kind:'expense',references:[{namespace:'connection:bank',id:'charge-0'}]});
 data.posted=[{company:'realm-a',period:'2026-12',source:{connection:'bank',account:'card',id:'charge-0',version:'v1'},id:'expense-1',version:'posted-v1',status:'posted',amount_minor:-1000,currency:'USD',date:'2026-12-27',payee:'Alpha Shop',category:'office'}];
 const changed=model.create(snapshot(data),previous);assert.equal(changed.rows.find((r)=>r.id===id).stale,true);assert.equal(changed.rows.find((r)=>r.id===id).manual.state,'unresolved');
 data.posted[0].source.version='v2';assert.equal(model.create(snapshot(data),previous).rows.find((r)=>r.id===id).manual.state,'unresolved');
 const acknowledged=model.edit(changed,id,{type:'manual'});assert.equal(model.create(snapshot(data),acknowledged).rows.find((r)=>r.id===id).manual.state,'verified_existing');
});
test('JPY rows and previews show exact minor units without assuming two decimal places',async()=>{
 const f=fixture();const data=JSON.parse(JSON.stringify(sourceData()).replaceAll('USD','JPY'));data.input.records[0].amount_minor=-1450;data.input.receipts[0].fields.total_minor=1450;f.setData(data);
 const id=JSON.stringify(['bank','card','charge-0']);f.choices.push('payee:Alpha Shop',id,'category','office','payee:Alpha Shop',id,'include','preview','back','done');await f.camp.pennyReview.open();
 const row=f.dialogs.find((d)=>d.title==='Alpha Shop'&&d.body);assert.ok(row.body.includes('JPY 1450 minor units'));const preview=f.dialogs.find((d)=>d.title==='Expense preview');assert.ok(preview.body.includes('JPY 1450 minor units'));assert.equal(preview.body.includes('14.50'),false);assert.equal(model.amountLabel('BHD',1450),'BHD 1450 minor units');
});
test('receipt amounts use exact decimal units for the supported currencies',()=>{
 assert.equal(model.amountLabel('USD',1450),'USD 14.50');
 assert.equal(model.amountLabel('EUR',-3),'EUR -0.03');
 assert.equal(model.amountLabel('CAD',Number.MAX_SAFE_INTEGER),'CAD 90071992547409.91');
});

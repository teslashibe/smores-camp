function canonical(value){if(Array.isArray(value))return value.map(canonical);if(value&&typeof value==="object")return Object.fromEntries(Object.keys(value).sort().map((key)=>[key,canonical(value[key])]));return value;}
function equal(a,b){return JSON.stringify(canonical(a))===JSON.stringify(canonical(b));}
function providerLink(value){return typeof value==="string"&&/^https:\/\/(?:app\.)?qbo\.intuit\.com\//.test(value)?value:null;}
function verify(preview,response){
    if(!response || response.operation!=="create_expense" || typeof response.id!=="string" || !response.id || !equal(response.binding,preview.binding) || response.snapshotFingerprint!==preview.fingerprint || !equal(response.lines,preview.lines))return null;
    if(!Array.isArray(response.rows) || response.rows.length!==preview.lines.length)return null;
    const seen=new Set();const rows=[];
    for(const result of response.rows){
        const line=preview.lines.find((r)=>r.rowId===result.rowId);if(!line||seen.has(result.rowId))return null;seen.add(result.rowId);
        let state=["refused","changed","unknown","awaiting_approval","not_selected"].includes(result.state)?result.state:"unknown";let provider=null;
        const p=result.proof;
        if(result.state==="verified" && p && p.kind==="fresh-ledger-read" && p.company===preview.binding.company && p.period===preview.binding.period && typeof p.providerId==="string" && p.providerId && typeof p.providerVersion==="string" && p.providerVersion && equal(p.source,line.source) && p.amount_minor===line.amount_minor && p.currency===line.currency && p.date===line.date && p.payee===line.payee && p.category===line.category && equal(p.receipts,line.receipts) && result.approved===true){state="verified";provider={id:p.providerId,version:p.providerVersion,url:providerLink(p.url)};}
        rows.push({rowId:line.rowId,state,provider});
    }
    // One provider entity cannot prove two separate source expenses, even if
    // the server supplied otherwise matching proof objects or different versions.
    const providerCounts=new Map();
    for(const row of rows)if(row.state==="verified")providerCounts.set(row.provider.id,(providerCounts.get(row.provider.id)||0)+1);
    for(const row of rows)if(row.state==="verified"&&providerCounts.get(row.provider.id)>1){row.state="unknown";row.provider=null;}
    return {id:response.id,binding:preview.binding,rows,counts:rows.reduce((counts,row)=>({...counts,[row.state]:(counts[row.state]||0)+1}),{}),approvedReferences:rows.filter((r)=>r.state==="verified").map((r)=>({rowId:r.rowId,providerId:r.provider.id,providerVersion:r.provider.version})),unresolved:rows.some((r)=>["unknown","changed","refused"].includes(r.state))};
}
function install(camp){
    if(camp.forced)return;const ctx=camp.ctx,Dialog=ctx.GetService("Dialog"),System=ctx.GetService("System");
    const Server=ctx.GetService("Server"),Store=ctx.GetService("Store");
    const leaders=Store.Value("camp-leaders",{}),reports=Store.Value("penny-result-reports",{});
    async function report(result,authorize){
        if(typeof authorize!=="function"||!await authorize())return false;
        if(!Server||!Server.IsLocal()||!Server.IsLive()||!Server.CanWrite())return false;
        const scope=result.binding.scope,root=leaders.Get()[scope],binding=camp.pennyEvidence.current();
        if(!root||!binding||!["scope","business","period","member"].every((key)=>binding[key]===result.binding[key]))return false;
        const summary={counts:result.counts,approvedReferences:result.approvedReferences,unresolved:result.unresolved};
        const key=JSON.stringify([scope,root,result.id,summary]),previous=reports.Get()[key];
        if(previous?.confirmed)return true;
        const id=previous?.id||"msg_penny_result_"+System.RandomId();reports.Set({...reports.Get(),[key]:{id,confirmed:false,attempted:previous?.attempted===true}});
        const path="local:/api/session/"+Server.EncodeUri(root),metadata={pennyResult:true,pennyReview:result.id,pennyBusiness:result.binding.business,summary};
        const fresh=()=>{const b=camp.pennyEvidence.current();return b&&leaders.Get()[scope]===root&&["scope","business","period","member"].every((field)=>b[field]===result.binding[field]);};
        const found=await Server.RequestAsync("GET",path+"/inbox",null,{timeout:10});
        if(!fresh()||!await authorize())return false;
        const item=Array.isArray(found?.json?.data)&&found.json.data.find((entry)=>entry.id===id&&entry.type==="synthetic");
        if(found?.ok&&item?.payload?.metadata?.pennyReview===result.id&&equal(item.payload.metadata.summary,summary)){reports.Set({...reports.Get(),[key]:{id,confirmed:true}});return true;}
        if(!found?.ok||!Array.isArray(found.json?.data)||previous?.attempted)return false;
        reports.Set({...reports.Get(),[key]:{id,confirmed:false,attempted:true}});
        const text="Penny bookkeeping outcomes\n"+Object.entries(summary.counts).map(([state,count])=>state.replace(/_/g," ")+": "+count).join("\n")+"\nVerified references: "+(summary.approvedReferences.map((ref)=>ref.providerId+"@"+ref.providerVersion).join(", ")||"None")+"\n"+(summary.unresolved?"Unresolved outcomes need the linked review, no repeat posting requested":"Read the first-party review for details");
        const sent=await Server.RequestAsync("POST",path+"/synthetic",{id,text,description:"Penny bookkeeping outcomes",metadata,resume:false},{timeout:10});
        if(!fresh()||!await authorize())return false;
        // An accepted ID or inbox read-back confirms delivery; uncertain POSTs retain the same ID.
        const checked=await Server.RequestAsync("GET",path+"/inbox",null,{timeout:10});
        const entry=Array.isArray(checked?.json?.data)&&checked.json.data.find((item)=>item.id===id&&item.type==="synthetic");
        const confirmed=Boolean(fresh()&&((sent?.ok&&sent.json?.data?.id===id)||(checked?.ok&&entry?.payload?.metadata?.pennyReview===result.id&&equal(entry.payload.metadata.summary,summary))));
        reports.Set({...reports.Get(),[key]:{id,confirmed,attempted:true}});return confirmed;
    }
    async function open(result,authorize){
        const binding=camp.pennyEvidence.current();
        if(typeof authorize!=="function"||!await authorize()||!binding||!["scope","business","period","member"].every((key)=>binding[key]===result.binding[key]))return;
        const choice=await Dialog.SelectAsync({title:"Bookkeeping outcomes",body:"Company "+result.binding.company+" · "+result.binding.period+"\n"+Object.entries(result.counts).map(([state,count])=>state.replace(/_/g," ")+": "+count).join("\n")+"\nUnknown outcomes require reconciliation before another attempt",options:[...result.rows.map((row)=>({value:row.rowId,label:row.rowId+" · "+row.state.replace(/_/g," ")+(row.provider?" · "+row.provider.id:"")})),...(result.unresolved&&typeof camp.pennyReview?.open==="function"?[{value:"review",label:"Open Penny’s unresolved review"}]:[])]});
        const current=camp.pennyEvidence.current();if(!await authorize() || !current || !["scope","business","period","member"].every((key)=>current[key]===result.binding[key]))return;
        const row=result.rows.find((row)=>row.rowId===choice);if(providerLink(row?.provider?.url))System.OpenExternal(row.provider.url);
        if(choice==="review")await camp.pennyReview.open({businessId:result.binding.business,binding:result.binding,issueKeys:result.rows.filter((row)=>["unknown","changed","refused"].includes(row.state)).map((row)=>row.rowId)});
    }
    camp.pennyResults={verify,open,report,summary:(result)=>({counts:result.counts,approvedReferences:result.approvedReferences,unresolved:result.unresolved})};return camp.pennyResults;
}
module.exports={verify,providerLink,install};

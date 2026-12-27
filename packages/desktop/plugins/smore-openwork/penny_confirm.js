const results=require("./penny_results");
function copy(value){return JSON.parse(JSON.stringify(value));}
function samePreview(a,b){return Boolean(a&&b&&JSON.stringify(a)===JSON.stringify(b));}
function install(camp,options){
    if(camp.forced || !camp.pennyReview || !camp.pennyEvidence)return;
    const opts=options||{},ctx=camp.ctx,Store=ctx.GetService("Store"),Dialog=ctx.GetService("Dialog"),Toast=ctx.GetService("Toast"),System=ctx.GetService("System");
    const saved=Store.Value("penny-confirmations",{}),pending=new Set();let disposed=false;
    const bridge=()=>opts.bridge||camp.financeConfirm;
    const now=opts.now||(()=>Date.now());
    function current(binding){const actual=camp.pennyEvidence.current();return !disposed&&actual&&["scope","business","period","member","directory","ownerSessionId"].every((key)=>actual[key]===binding[key]);}
    async function authority(binding){
        const adapter=bridge();if(!current(binding)||!adapter||!["authorize","createReview","getReview","openForeground"].every((key)=>typeof adapter[key]==="function"))return null;
        const grant=await Promise.resolve().then(()=>adapter.authorize(copy(binding))).catch(()=>null);
        if(!current(binding)||!grant||grant.kind!=="native-finance-confirm"||typeof grant.id!=="string"||!grant.id||typeof grant.version!=="string"||!grant.version||!Number.isFinite(grant.expiresAt)||grant.expiresAt<=now()||!["scope","business","company","period","member","directory","ownerSessionId"].every((key)=>grant[key]===binding[key]))return null;
        return grant;
    }
    function store(id,value){saved.Set({...saved.Get(),[id]:copy(value)});return value;}
    async function status(record,grant){
        store(record.preview.id,{...saved.Get()[record.preview.id],statusUnconfirmed:true});
        const adapter=bridge();const response=await Promise.resolve().then(()=>adapter.getReview({clientReference:record.clientReference,reviewId:record.reviewId||null,permissionId:grant.id})).catch(()=>null);
        const fresh=await authority(record.preview.binding);if(!fresh||fresh.id!==grant.id||fresh.version!==grant.version)return null;
        if(response?.state==="not_found")return {missing:true};
        if(response?.clientReference!==record.clientReference || record.reviewId&&response.id!==record.reviewId)return null;
        const verified=results.verify(record.preview,response);if(!verified)return null;
        store(record.preview.id,{...record,reviewId:response.id,result:verified,statusUnconfirmed:false});return verified;
    }
    function sameSource(a,b){return ["connection","account","id"].every((key)=>a.source[key]===b.source[key]);}
    function overlaps(item,preview){return item.preview.id!==preview.id&&item.creationStarted&&["scope","business","company","period","member"].every((key)=>item.preview.binding[key]===preview.binding[key])&&item.preview.lines.some((old)=>preview.lines.some((line)=>sameSource(old,line)));}
    function conflict(preview){return Object.values(saved.Get()).find((item)=>overlaps(item,preview)&&item.preview.lines.some((old)=>{
        if(!preview.lines.some((line)=>sameSource(old,line)))return false;
        const result=item.result?.rows.find((row)=>row.rowId===old.rowId);
        return item.statusUnconfirmed||!result||!["not_selected","refused","changed"].includes(result.state);
    }));}
    async function refreshConflicts(preview){
        for(const item of Object.values(saved.Get()).filter((item)=>overlaps(item,preview))){
            store(item.preview.id,{...saved.Get()[item.preview.id],statusUnconfirmed:true});
            const grant=await authority(item.preview.binding);if(!grant)continue;
            await status(item,grant);
        }
    }
    async function manual(){Toast.Info("First-party confirmation is unavailable, no posting was requested");await camp.pennyEvidence.manual();}
    async function open(previewId){
        if(typeof previewId!=="string"||!previewId||pending.has(previewId))return null;
        pending.add(previewId);
        try{
            let record=saved.Get()[previewId];const preview=record?.preview||await camp.pennyReview.currentPreview(previewId);
            if(!preview||!preview.lines?.length||preview.authorizedToPost!==false||preview.requiresForegroundApproval!==true)return null;
            if(!record){await refreshConflicts(preview);const previous=conflict(preview);if(previous){Toast.Info("These sources already belong to a review, reopen that review before another attempt");return await open(previous.preview.id);}}
            let grant=await authority(preview.binding);if(!grant){await manual();return null;}
            if(!record){record=store(previewId,{preview,clientReference:"penny-confirm-"+System.RandomId(),reviewId:null,creationStarted:false,result:null});}
            let outcome=await status(record,grant);record=saved.Get()[previewId];
            if(outcome?.missing&&!record.creationStarted){
                if(!Number.isFinite(preview.readPermission?.expiresAt)||preview.readPermission.expiresAt<=now()){Toast.Info("This preview expired, create a fresh review");return null;}
                const fresh=await camp.pennyReview.currentPreview(previewId);if(!samePreview(fresh,preview)){Toast.Info("The source changed, create a fresh review");return null;}
                const start=await Dialog.ConfirmAsync({title:"Open first-party confirmation",body:"Company "+preview.binding.company+" · "+preview.binding.period+"\nOperation: create expense\n"+preview.lines.length+" exact eligible rows\n"+Object.entries(preview.totals).map(([currency,minor])=>currency+" "+minor+" minor units").join("\n")+"\n"+preview.exclusions.length+" excluded rows\nThe authenticated review will show every line and let you select the exact subset\nThis click does not approve or post anything",confirmLabel:"Open secure review",cancelLabel:"Back"});
                if(!start)return null;
                grant=await authority(preview.binding);const checked=await camp.pennyReview.currentPreview(previewId);if(!grant||!samePreview(checked,preview)||preview.readPermission.expiresAt<=now())return null;
                const competing=conflict(preview);if(competing){Toast.Info("These sources already belong to another review, reopen it before continuing");return null;}
                // Synchronous conflict check and reservation: no await may separate them.
                record=store(previewId,{...record,creationStarted:true});
                // The server must persist this idempotent reference before returning. Never send an approval flag.
                await Promise.resolve().then(()=>bridge().createReview({clientReference:record.clientReference,permissionId:grant.id,operation:"create_expense",preview:copy(preview)})).catch(()=>null);
                outcome=await status(record,grant);record=saved.Get()[previewId];
            }
            if(!outcome||outcome.missing){Toast.Info("Review creation is unconfirmed, reopen this same review to reconcile it before trying again");return null;}
            const stillCurrent=await camp.pennyReview.currentPreview(previewId);
            if(outcome.rows.some((row)=>row.state==="awaiting_approval")){
                if(!samePreview(stillCurrent,preview)){
                    const action=await Dialog.SelectAsync({title:"Resolve the earlier confirmation",body:"The source changed, so this frozen review cannot be approved in Camp\nThe server still holds this review and must retire it or return a final Changed or Not selected result before a new overlapping review can begin\nNo repeat posting or local cancellation was requested",options:[{value:"status",label:"View the earlier review status"},{value:"manual",label:"Show manual review instructions"}]});
                    if(!await authority(preview.binding))return null;
                    if(action==="manual")await camp.pennyEvidence.manual();
                    if(action==="status"){await camp.pennyResults.report(outcome,()=>authority(preview.binding)).catch(()=>false);await camp.pennyResults.open(outcome,()=>authority(preview.binding));}
                    return outcome;
                }
                const reopen=await Dialog.ConfirmAsync({title:"Review exact entries",body:"The secure first-party surface owns selection and one-time approval\nChat, form answers and standing permissions cannot approve entries",confirmLabel:"Open secure review",cancelLabel:"View status"});
                grant=await authority(preview.binding);const last=await camp.pennyReview.currentPreview(previewId);
                if(reopen&&grant&&samePreview(last,preview)&&preview.readPermission.expiresAt>now()){
                    // No bearer approval capability is returned to model-visible code or persisted locally.
                    await Promise.resolve().then(()=>bridge().openForeground({reviewId:record.reviewId,clientReference:record.clientReference,permissionId:grant.id})).catch(()=>null);
                    const reconciled=await status(record,grant);
                    if(reconciled&&!reconciled.missing)outcome=reconciled;
                    else{
                        outcome={...outcome,rows:outcome.rows.map((row)=>row.state==="awaiting_approval"?{...row,state:"unknown"}:row),unresolved:true};
                        outcome.counts=outcome.rows.reduce((counts,row)=>({...counts,[row.state]:(counts[row.state]||0)+1}),{});
                        store(previewId,{...saved.Get()[previewId],result:outcome});
                    }
                }
            }
            if(!await authority(preview.binding))return null;
            await camp.pennyResults.report(outcome,()=>authority(preview.binding)).catch(()=>false);await camp.pennyResults.open(outcome,()=>authority(preview.binding));return outcome;
        }finally{pending.delete(previewId);}
    }
    // There is deliberately no approve, commit or write method on the desktop interface.
    async function reopen(){
        const binding=camp.pennyEvidence.current();if(!binding)return;
        let items=Object.values(saved.Get()).filter((item)=>["scope","business","period","member","directory","ownerSessionId"].every((key)=>item.preview.binding[key]===binding[key]));
        const visible=[];for(const item of items)if(await authority(item.preview.binding))visible.push(item);items=visible;
        if(!items.length){Toast.Info("No saved confirmations for this business and period, review books first");return manual();}
        const id=await Dialog.SelectAsync({title:"Reopen bookkeeping confirmation",body:"Reopening checks the same server review and never retries posting",options:items.map((item)=>({value:item.preview.id,label:item.preview.binding.company+" · "+item.preview.binding.period+" · "+(item.result?Object.entries(item.result.counts).map(([state,count])=>state+": "+count).join(", "):"Unconfirmed")}))});
        if(typeof id==="string"&&items.some((item)=>item.preview.id===id))return open(id);
    }
    camp.pennyConfirm={open,reopen};ctx.AddCommand({id:"penny-confirmations",title:"Reopen Penny’s confirmations",section:"general",run:()=>task.spawn(()=>reopen())});ctx.Disposing.Connect(()=>{disposed=true;});return camp.pennyConfirm;
}
module.exports={install};

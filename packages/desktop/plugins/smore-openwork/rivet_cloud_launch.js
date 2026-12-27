function stable(value) {
    if(Array.isArray(value))return "["+value.map(stable).join(",")+"]";
    if(value&&typeof value==="object")return "{"+Object.keys(value).sort().filter((key)=>value[key]!==undefined).map((key)=>JSON.stringify(key)+":"+stable(value[key])).join(",")+"}";
    return JSON.stringify(value);
}
function ticketRequest(spec) {
    return {method:"POST",path:"/api/tickets",json:{root:spec.root,ticket:spec.ticket,prompt:spec.prompt,issue_urls:spec.issueUrls,settings:spec.settings}};
}
function eligibility(spec,proof) {
    if(typeof spec.repo!=="string"||!/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.test(spec.repo))return "Choose an explicit repository";
    if(!proof||proof.scope!==spec.scope||proof.targetId!==spec.targetId||proof.repo!==spec.repo)return "The selected target has no current scoped launch proof";
    if(!proof.owner||!proof.principal||proof.principal!==spec.principal)return "The target cannot verify the submitting account identity";
    if(!Array.isArray(proof.permissions)||!proof.permissions.includes("tickets:write"))return "Cloud ticket submission is not authorized";
    if(!proof.membership)return "Membership must be verified before launch";
    if(!proof.repoEligible)return "This repository is excluded or its eligibility is unknown, choose This Mac";
    if(!proof.runnerAvailable||!proof.seatAvailable)return "The Cloud runner or approved seat is unavailable, choose This Mac";
    if(proof.contract!=="camp-ticket-v1"||proof.executionBinding!==true)return "This target cannot bind a visible job to its actual execution, keep it read-only";
    if(!proof.budgetEnforced||!Number.isFinite(spec.budget)||spec.budget<=0||proof.budget!==spec.budget||!proof.costLabel)return "The target cannot verify and enforce the approved cost limit";
    if(!proof.settings||stable(proof.settings)!==stable(spec.settings))return "The saved account, model or settings changed";
    if(!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(spec.root||"")||typeof spec.ticket!=="string"||!spec.ticket.trim()||typeof spec.prompt!=="string"||!spec.prompt.trim())return "The exact ticket and launch prompt are required";
    if(!Array.isArray(spec.issueUrls)||!spec.issueUrls.length||spec.issueUrls.some((url)=>!new RegExp("^https://github\\.com/"+spec.repo.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+"/issues/[1-9][0-9]*$").test(url)))return "Use approved existing issue links from this repository";
    return "";
}
function evidenceStatus(value) {
    const pr=value&&value.pr,checks=value&&value.checks,deployment=value&&value.deployment;
    const merged=Boolean(pr&&pr.merged===true&&/^[a-f0-9]{40}$/.test(pr.mergeCommit||""));
    const revision=merged?pr.mergeCommit:pr&&pr.headCommit;
    const passed=Boolean(/^[a-f0-9]{40}$/.test(revision||"")&&Array.isArray(checks)&&checks.length&&checks.every((check)=>check.passed===true&&check.commit===revision));
    const live=Boolean(merged&&passed&&deployment&&deployment.verified===true&&deployment.commit===pr.mergeCommit);
    return {patchReady:Boolean(value&&value.patchReady),checksPassed:passed,merged,live};
}
function createLauncher(options) {
    const pending=new Map();
    async function proof(spec) { const current=await options.targetProof({scope:spec.scope,targetId:spec.targetId,principal:spec.principal,repo:spec.repo,budget:spec.budget,settings:spec.settings});return {current,reason:eligibility(spec,current)}; }
    function ref(value) { return Boolean(value&&value.id&&value.attemptId&&value.childSessionId); }
    function existingFor(record, spec) {
        if(stable(record.spec)===stable(spec))return record;
        return {state:"blocked",reason:"This work ID already belongs to another reviewed submission"};
    }
    async function submit(draft) {
        // Snapshot nested settings, issue links and prompt before the first await.
        const spec=JSON.parse(JSON.stringify(draft));
        const key=JSON.stringify([spec.scope,spec.id]);
        const current=pending.get(key);
        if(current)return stable(current.spec)===stable(spec) ? current.operation : existingFor(current,spec);
        const operation=prepare(spec,key);
        pending.set(key,{spec,operation});
        try{return await operation;}finally{pending.delete(key);}
    }
    async function prepare(spec,key) {
        const existing=options.get(key);if(existing)return existingFor(existing,spec);
        if(!options.jobs||typeof options.jobs.admit!=="function")return {state:"blocked",reason:"The tracked child admission contract is unavailable, choose This Mac"};
        const checked=await proof(spec);if(checked.reason)return {state:"blocked",reason:checked.reason};
        if(spec.publishIssues)return {state:"blocked",reason:"Publish issues separately with explicit approval, then select their existing links"};
        if(!await options.confirm(JSON.parse(JSON.stringify({spec,proof:checked.current}))))return {state:"cancelled",reason:"Nothing was submitted"};
        const again=await proof(spec);if(again.reason||stable(again.current)!==stable(checked.current))return {state:"blocked",reason:again.reason||"The target changed during review"};
        const request={scope:spec.scope,memberId:spec.memberId,ownerSessionId:spec.ownerSessionId,parentWorkId:spec.parentWorkId,origin:{kind:"direct",key:spec.id},brief:spec.title||spec.prompt,
            operation:{mode:"cloud",targetId:spec.targetId,approvalId:key,taskId:spec.id,run:1},budget:{approved:true,maxWorkerRuns:1,allowPaid:spec.allowPaid===true},task:JSON.stringify(ticketRequest(spec)),title:spec.title||"Cloud engineering task"};
        // A different window may have completed approval during the dialog.
        const settled=options.get(key);
        if(settled)return existingFor(settled,spec);
        const record={key,spec,request,owner:checked.current.owner,state:"admitting",approval:stable(checked.current)};options.save(key,record);
        let linked;
        try{linked=await options.jobs.admit(request);}catch(_){const value=Object.assign({},record,{state:"uncertain",reason:"Local admission is unconfirmed, inspect the board before continuing"});options.save(key,value);return value;}
        if(!ref(linked)){const value=Object.assign({},record,{state:"uncertain",reason:"Camp returned no persisted card and child, nothing was submitted remotely"});options.save(key,value);return value;}
        const latest=options.get(key);
        const value=Object.assign({},latest,{local:{id:linked.id,attemptId:linked.attemptId,childSessionId:linked.childSessionId}});
        options.save(key,value);return value;
    }
    async function authorize(request) {
        const record=options.get(request.operation&&request.operation.approvalId);
        if(!record||stable(record.request)!==stable(request)||request.operation.mode!=="cloud"||request.operation.run!==1)return false;
        const checked=await proof(record.spec);return !checked.reason&&stable(checked.current)===record.approval;
    }
    async function execute(request,receipt,authorizeBatch) {
        const key=request.operation&&request.operation.approvalId,record=options.get(key);
        if(!record||!ref(receipt)||typeof authorizeBatch!=="function"||!await authorize(request)||!await authorizeBatch())return {blocked:true,reason:"The scoped Cloud approval or linked child is unavailable"};
        const work=await options.jobs.get({...receipt,scope:request.scope});
        if(!work||work.id!==receipt.id||work.attemptId!==receipt.attemptId||work.childSessionId!==receipt.childSessionId||work.scope!==request.scope||work.memberId!==request.memberId||stable(work.origin)!==stable(request.origin)||work.parentWorkId!==request.parentWorkId||work.ownerSessionId!==request.ownerSessionId||!["queued","running"].includes(work.state))return {blocked:true,reason:"The execution does not match its persisted board card"};
        const latest=options.get(key);
        if(latest.state!=="admitting")return {summary:latest.reason||"The existing Cloud request must be inspected",remote:latest.remote||null};
        const reserved=Object.assign({},latest,{local:{id:receipt.id,attemptId:receipt.attemptId,childSessionId:receipt.childSessionId},state:"submitting"});options.save(key,reserved);
        if(!await authorizeBatch()||!await authorize(request)){const stopped=Object.assign({},reserved,{state:"blocked",reason:"Access changed before submission, nothing left this Mac"});options.save(key,stopped);return {blocked:true,reason:stopped.reason};}
        let result;try{result=await options.submit(ticketRequest(record.spec),receipt);}catch(_){result=null;}
        let value=Object.assign({},reserved,{state:"uncertain",reason:"Cloud submission is unconfirmed, inspect the canonical root without resubmitting"});
        const body=result&&result.json;
        if(result&&result.ok&&body&&body.root===record.spec.root&&body.job_id==="run:"+record.spec.root&&body.owner===record.owner&&["queued","starting","launched","started","failed","needs_attention"].includes(body.status)){value=Object.assign({},reserved,{state:["failed","needs_attention"].includes(body.status)?"needs-attention":"queued",remote:{jobId:body.job_id,root:body.root,executionId:null},reason:body.status==="failed"?body.error||"The worker refused this start":"Cloud ticket accepted, no running execution has been confirmed"});}
        options.save(key,value);return {summary:value.reason,remote:value.remote||null};
    }
    async function inspect(key) {
        const record=options.get(key);if(!record)return null;
        if(typeof options.canRead!=="function"||!await options.canRead(record.spec))return {state:"blocked",reason:"The existing run is not readable in this target"};
        const remote=await options.lookup("run:"+record.spec.root,record.spec);
        if(!remote||remote.id!=="run:"+record.spec.root)return record;
        const current=options.get(key);
        if(stable(current)!==stable(record))return current;
        if(["cancelled","admitting"].includes(record.state))return record;
        const executionId=typeof remote.session==="string"&&remote.session?remote.session:null;
        const ambiguous=["submitting","uncertain"].includes(record.state);
        if(remote.submissionMatches===false || (ambiguous && remote.submissionMatches!==true) ||
            (remote.owner && remote.owner!==record.owner) ||
            (record.remote?.executionId && record.remote.executionId!==executionId)){
            return {...record,reason:"The remote identity changed or is unconfirmed, inspect the original run"};
        }
        const terminal=["failed","cancelled","interrupted","done","completed","stopped","needs_attention"].includes(remote.status);
        const state=terminal ? "needs-inspection" : executionId && ["active","running"].includes(remote.status) ? "running" : ambiguous ? "linked" : "queued";
        const value={...record,state,remote:{jobId:remote.id,root:record.spec.root,executionId,
            children:Array.isArray(remote.children)?remote.children:[]},
            reason:terminal ? "Inspect the remote outcome and evidence before continuing" :
                executionId ? "The existing Cloud execution is linked" : "The remote job is visible but has no confirmed execution"};
        options.save(key,value);
        if(executionId && record.local && options.jobs.linkRemote) {
            const ref={...record.local,scope:record.spec.scope,remote:{targetId:record.spec.targetId,jobId:remote.id,executionId}};
            try { await options.jobs.linkRemote(ref); }
            catch (_) { return {...value,reason:"Reopen the original job to confirm its board link"}; }
        }
        return value;
    }
    async function cancel(key) {
        const record=options.get(key);if(!record)return null;
        if(record.state!=="admitting"||!record.local)return {state:"needs-inspection",reason:"A Cloud submission cannot be recalled here, inspect or stop its exact run on the original board"};
        if(!options.jobs.cancel)return {state:"needs-inspection",reason:"The local admission cannot confirm cancellation"};
        await options.jobs.cancel({...record.local,scope:record.spec.scope});
        const work=await options.jobs.get({...record.local,scope:record.spec.scope});
        if(!work||!["interrupted","cancelled"].includes(work.state))return {state:"needs-inspection",reason:"The local attempt has not confirmed cancellation"};
        const value=Object.assign({},record,{state:"cancelled",reason:"Local admission stopped before remote submission"});options.save(key,value);return value;
    }
    return {submit,authorize,execute,inspect,cancel};
}
function install(camp) {
    const values=camp.ctx.GetService("Store").Value("rivet-cloud-launches",{});
    const Dialog=camp.ctx.GetService("Dialog");
    // No deployed endpoint currently attests repository eligibility, a hard
    // launch budget and execution binding together. A saved URL is not proof.
    const reason="This connected Camp is read-only for new jobs until repository eligibility, runner/seat availability, enforced budget and execution binding are verified";
    const launcher=createLauncher({jobs:camp.jobs,get:(key)=>values.Get()[key],save:(key,value)=>values.Set(Object.assign({},values.Get(),{[key]:value})),targetProof:async()=>null,confirm:({spec,proof})=>Dialog.ConfirmAsync({title:"Approve this Cloud engineering submission",body:[spec.repo,proof.targetId,proof.owner,proof.costLabel,"Hard limit "+spec.budget,spec.issueUrls.join("\n"),JSON.stringify(spec.settings),spec.ticket,spec.prompt,"The persisted child must be linked before the ticket is submitted","Publication, merge and release need separate permission"].join("\n"),confirmLabel:"Submit this exact ticket"}),submit:async()=>{throw new Error(reason);},lookup:async()=>null});
    if(camp.jobs&&typeof camp.jobs.register==="function")camp.jobs.register("cloud",{authorize:launcher.authorize,execute:launcher.execute});
    return {reason,eligible:()=>false,launcher};
}
module.exports={createLauncher,ticketRequest,eligibility,evidenceStatus,install};

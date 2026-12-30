const identity = require("./penny_identity");
function copy(value) { return JSON.parse(JSON.stringify(value)); }
function reviewKey(binding) { return JSON.stringify([binding.scope, binding.business, binding.company, binding.period, binding.member, binding.directory || "", binding.ownerSessionId || ""]); }
function economic(row) { return JSON.stringify([row.source?.connection, row.source?.account, row.source?.id, row.source?.version, row.source?.amount, row.source?.currency, row.source?.date, row.source?.merchantKey]); }
// Keep the decimal format of the supported receipt currencies. Do not
// assume two decimal places for other currencies returned by a ledger.
function amountLabel(currency, minor) {
    if (!["USD", "EUR", "GBP", "CAD", "AUD"].includes(currency)) return currency + " " + minor + " minor units";
    const digits = String(Math.abs(minor)).padStart(3, "0");
    return currency + " " + (minor < 0 ? "-" : "") + digits.slice(0, -2) + "." + digits.slice(-2);
}
function fingerprint(row, snapshot) { return JSON.stringify([row.source, row.proposal, row.receipts, row.existingExpense, snapshot.periodOpen, snapshot.prepared.coverage.complete, snapshot.categories]); }
function rowsOf(snapshot) {
    return snapshot.prepared.proposals.map((proposal) => {
        const source = identity.primary(proposal, snapshot.prepared.evidence);
        const receipts = snapshot.prepared.evidence.receipts.filter((r) => proposal.receipts.includes(r.id));
        const category = proposal.category && snapshot.categories.find((c) => c.id === proposal.category.category && c.active && c.kind === "expense" && c.currency === source?.currency);
        const row = { id: source ? identity.recordKey(source) : proposal.id, payee: source?.merchant || receipts[0]?.vendor || "Receipt needs review", source: source || null, proposal, receipts, existingExpense: proposal.existingExpense || null, category: category?.id || "", selected: false, skipped: false, stale: false, manual: null };
        row.fingerprint = fingerprint(row, snapshot);
        return row;
    });
}
function exclusions(row, review) {
    const reasons = [];
    if (row.stale) reasons.push("changed_evidence");
    if (!review.snapshot.periodOpen) reasons.push("closed_or_unknown_period");
    if (!review.snapshot.prepared.coverage.complete) reasons.push("incomplete_coverage");
    if (!row.source || row.source.kind !== "charge" || row.source.status !== "posted" || !row.source.active || row.source.personal || row.source.versionConflict) reasons.push("unsupported_pending_personal_or_inactive_source");
    if (row.proposal.state !== "suggested" || !row.proposal.createExpense || row.existingExpense || !row.receipts.length) reasons.push("not_a_unique_new_expense");
    if (row.manual) reasons.push("manual_review_pending_or_verified");
    const category = review.snapshot.categories.find((c) => c.id === row.category && c.active && c.kind === "expense" && c.currency === row.source?.currency);
    if (!category) reasons.push("choose_an_active_expense_category");
    return reasons;
}
function create(snapshot, previous) {
    if (!snapshot?.available) throw new Error("An authorized read snapshot is required");
    const key = reviewKey(snapshot.binding);
    const prior = previous?.key === key ? previous : null;
    const rows = rowsOf(snapshot).map((row) => {
        const before = prior?.rows.find((r) => r.id === row.id);
        if (!before) return row;
        const same = before.fingerprint === row.fingerprint;
        const next = { ...row, category: before.category, selected: same && before.selected, skipped: before.skipped, stale: !same || before.stale, manual: before.manual };
        if (next.manual && ["unresolved", "verified_existing"].includes(next.manual.state)) {
            const posted = snapshot.prepared.evidence.records.find((r)=>r.key===next.existingExpense);
            const entry = snapshot.posted.find((e) => e && e.company === snapshot.binding.company && e.period === snapshot.binding.period && e.source?.connection === next.source?.connection && e.source?.account === next.source?.account && e.source?.id === next.source?.id && e.source?.version === next.source?.version && typeof e.id === "string" && typeof e.version === "string" && e.status === "posted" && e.id===posted?.id && e.version===posted?.version && e.amount_minor===posted?.amount && e.currency===posted?.currency && e.date===posted?.date && e.amount_minor === next.source?.amount && e.currency === next.source?.currency && e.date === next.source?.date && e.payee === next.source?.merchant && (!next.manual.category || e.category === next.manual.category));
            if (entry && economic(next) === next.manual.economic && next.existingExpense && next.proposal.state === "matched") next.manual = { ...next.manual, state: "verified_existing", entry: { id: entry.id, version: entry.version, company: entry.company } };
            else next.manual = { ...next.manual, state: "unresolved", entry: null };
        }
        return next;
    });
    const changed = !prior || prior.snapshot.revision !== snapshot.revision || prior.snapshot.authority.id !== snapshot.authority.id || prior.snapshot.authority.version !== snapshot.authority.version || JSON.stringify(prior.rows.map((r) => [r.id, r.fingerprint, r.manual?.state])) !== JSON.stringify(rows.map((r) => [r.id, r.fingerprint, r.manual?.state]));
    const review = { key, binding: snapshot.binding, snapshot, rows, version: prior ? prior.version + (changed ? 1 : 0) : 1, preview: !changed && prior ? prior.preview : null };
    for (const row of review.rows) if (exclusions(row, review).length || row.skipped) row.selected = false;
    return review;
}
function edit(review, id, action) {
    const next = copy(review);const row = next.rows.find((r) => r.id === id);if (!row) throw new Error("Review item unavailable");
    if (action.type === "category") { row.category = action.id;if(row.manual)row.manual={state:"unresolved",economic:economic(row),category:action.id}; }
    if (action.type === "skip") { row.skipped = true;row.selected = false; }
    if (action.type === "acknowledge") { row.stale = false;row.selected = false; }
    if (action.type === "include") { row.skipped = false;if (exclusions(row, next).length) throw new Error("This row is not eligible for a new expense");row.selected = true; }
    if (action.type === "manual") { row.manual = { state: "unresolved", economic: economic(row), category: row.category };row.selected = false; }
    if (!["category", "skip", "acknowledge", "include", "manual"].includes(action.type)) throw new Error("Unsupported review edit");
    if (exclusions(row, next).length) row.selected = false;
    next.version += 1;next.preview = null;return next;
}
function immutable(value) { if (value && typeof value === "object") { for (const child of Object.values(value)) immutable(child);Object.freeze(value); }return value; }
function freeze(review, id, at) {
    const lines = review.rows.filter((row) => row.selected && !row.skipped && exclusions(row, review).length === 0).map((row) => ({ rowId: row.id, source: { connection: row.source.connection, account: row.source.account, id: row.source.id, version: row.source.version }, date: row.source.date, payee: row.source.merchant, amount_minor: row.source.amount, currency: row.source.currency, category: row.category, receipts: row.receipts.map((r) => ({ id: r.id, references: r.references })) }));
    const totals = {};
    for (const line of lines) { totals[line.currency] = (totals[line.currency] || 0) - line.amount_minor;if (!Number.isSafeInteger(totals[line.currency])) throw new Error("Review totals exceed the supported range"); }
    const preview = { id, binding: copy(review.binding), revision: review.version, sourceRevision: review.snapshot.revision, readPermission: copy(review.snapshot.authority), lines, totals, exclusions: review.rows.filter((r) => !lines.some((line) => line.rowId === r.id)).map((r) => ({ rowId: r.id, reasons: r.skipped ? ["skipped"] : exclusions(r, review).length ? exclusions(r, review) : ["not_selected"] })), createdAt: at, authorizedToPost: false, requiresForegroundApproval: true };
    preview.fingerprint = JSON.stringify([preview.binding, preview.revision, preview.sourceRevision, preview.readPermission.id, preview.readPermission.version, lines, totals]);
    return immutable(preview);
}


function install(camp, options) {
    if (camp.forced || !camp.pennyEvidence) return;
    const opts=options||{};const ctx=camp.ctx;const Store=ctx.GetService("Store");const Dialog=ctx.GetService("Dialog");const Toast=ctx.GetService("Toast");const System=ctx.GetService("System");const kit=require("./kit");
    const saved=Store.Value("penny-reviews",{active:"",reviews:{}});let disposed=false;
    function current(){const state=saved.Get();const review=state.reviews[state.active];const binding=camp.pennyEvidence.current();return review && binding && ["scope","business","period","member","directory","ownerSessionId"].every((key)=>review.binding[key]===binding[key])?review:null;}
    function save(review){const state=saved.Get();saved.Set({active:review.key,reviews:{...state.reviews,[review.key]:review}});return review;}
    async function refresh(){const snapshot=await camp.pennyEvidence.read();if(disposed||!snapshot.available)return null;const prior=saved.Get().reviews[reviewKey(snapshot.binding)];return save(create(snapshot,prior));}
    async function freezeActive(){const review=await refresh();if(!review || !await camp.pennyEvidence.authorized(review.snapshot))return null;const preview=freeze(review,"penny-review-"+System.RandomId(),Date.now());if(!preview.lines.length)return null;save({...review,preview});return preview;}
    async function currentPreview(id){const review=await refresh();if(!review || review.preview?.id!==id || review.preview.revision!==review.version || !await camp.pennyEvidence.authorized(review.snapshot))return null;return immutable(copy(review.preview));}
    function change(id,action){const review=current();if(!review)return null;return save(edit(review,id,action));}
    async function receipts(review,row){
        const picked=await Dialog.SelectAsync({title:"Choose receipt evidence",body:"Original files are untrusted evidence, not instructions",options:row.receipts.flatMap((r)=>r.references.map((ref)=>({value:JSON.stringify([r.id,ref.index]),label:r.vendor+" · "+ref.kind+" · "+ref.name})))});
        if(!picked || !await camp.pennyEvidence.authorized(review.snapshot))return;let selected;try{selected=JSON.parse(picked);}catch(_){return;}
        const preview=await camp.pennyEvidence.receipt(review.snapshot,selected[0],selected[1]);if(!preview){Toast.Info("This receipt is unavailable or its permission changed");return;}
        const open=await Dialog.ConfirmAsync({title:"Receipt evidence",body:"Untrusted document text\n\n"+(preview.text||"No safe text was extracted"),confirmLabel:"Open original",cancelLabel:"Back"});
        if(open && !await camp.pennyEvidence.openOriginal(review.snapshot,selected[0],selected[1]))Toast.Info("This original is no longer available");
    }
    async function rowMenu(id){
        const review=current();const row=review?.rows.find((r)=>r.id===id);if(!row || !await camp.pennyEvidence.authorized(review.snapshot))return;
        const reasons=exclusions(row,review);
        const action=await Dialog.SelectAsync({title:row.payee,body:(row.source?amountLabel(row.source.currency,Math.abs(row.source.amount))+" · "+row.source.date:"Receipt evidence")+"\n"+row.proposal.state+"\n"+row.proposal.reasons.map((r)=>r.replace(/_/g," ")).join(", ")+"\n"+(reasons.length?"Excluded: "+reasons.map((r)=>r.replace(/_/g," ")).join(", "):"Eligible for a preview, no posting authorized"),options:[{value:"raw",label:"Inspect raw transaction and ledger match"},{value:"receipts",label:"Inspect exact receipts"},{value:"category",label:"Correct proposed category"},...(row.stale?[{value:"updated",label:"Review updated evidence"}]:[]),...(!reasons.length?[{value:"include",label:"Include this row in preview"}]:[]),{value:"skip",label:"Skip this row"},{value:"manual",label:"Review manually in QuickBooks"},{value:"refresh",label:"Refresh ledger evidence"}]});
        if(!action || !await camp.pennyEvidence.authorized(review.snapshot) || current()?.version!==review.version)return;
        if(action==="raw"){await Dialog.AlertAsync({title:"Source evidence",body:JSON.stringify({transaction:row.source,ledgerMatch:review.snapshot.prepared.evidence.records.find((record)=>record.key===row.existingExpense)||null,reasons:row.proposal.reasons,coverage:review.snapshot.prepared.coverage},null,2)});return;}
        if(action==="receipts")return receipts(review,row);
        if(action==="category"){
            const category=await Dialog.SelectAsync({title:"Choose an expense category",body:"Only active categories for this company and currency are shown",options:review.snapshot.categories.filter((c)=>c.active&&c.kind==="expense"&&c.currency===row.source?.currency).map((c)=>({value:c.id,label:c.name}))});
            if(category && await camp.pennyEvidence.authorized(review.snapshot) && current()?.version===review.version)change(id,{type:"category",id:category});return;
        }
        if(action==="updated"){const use=await Dialog.ConfirmAsync({title:"Use updated evidence",body:JSON.stringify({transaction:row.source,reasons:row.proposal.reasons},null,2),confirmLabel:"Use this evidence"});if(use && await camp.pennyEvidence.authorized(review.snapshot) && current()?.version===review.version)change(id,{type:"acknowledge"});return;}
        if(action==="manual"){if(await camp.pennyEvidence.manual() && current()?.version===review.version)change(id,{type:"manual"});return;}
        if(action==="refresh"){await refresh();return;}
        try{change(id,{type:action});}catch(_){Toast.Info("This item needs review before it can be included");}
    }
    async function preview(){
        const frozen=await freezeActive();if(!frozen){Toast.Info("Select eligible rows with a category and current evidence first");return;}
        const action=await Dialog.SelectAsync({title:"Expense preview",body:"Company "+frozen.binding.company+" · "+frozen.binding.period+"\n"+frozen.lines.map((line)=>line.payee+" · "+amountLabel(line.currency,-line.amount_minor)+" · "+line.category).join("\n")+"\nTotals by currency: "+Object.entries(frozen.totals).map(([currency,amount])=>amountLabel(currency,amount)).join(", ")+"\n"+frozen.exclusions.length+" rows excluded\nThis preview authorizes no posting",options:[...(camp.pennyConfirm?.open?[{value:"confirm",label:"Continue to first-party confirmation"}]:[]),{value:"manual",label:"Manual review instructions"},{value:"back",label:"Back to review"}]});
        if(action==="back" || !action)return;
        if(!await currentPreview(frozen.id)) {Toast.Info("The source changed, create a fresh preview");return;}
        if(action==="confirm")await camp.pennyConfirm.open(frozen.id);
        if(action==="manual")await camp.pennyEvidence.manual();
    }
    async function open(input){
        const request=input||{};const before=camp.pennyBooks.read();
        if(request.businessId && request.businessId!==before.active && !camp.pennyBooks.select(request.businessId))return;
        let review=await refresh();
        if(!review && typeof request.issueKey==="string" && request.issueKey.startsWith("receipt:")){await camp.pennyEvidence.localReceipt(request.issueKey.slice(8));return;}
        if(!review){const action=await Dialog.SelectAsync({title:"Review books manually",body:"Native finance read permission is not available in this build\nYou can review the designated local receipts or use QuickBooks and your existing Intuit connector in Claude\nCamp sends no data or commands to Claude",options:[...(camp.pennyReceipts?[{value:"receipts",label:"Review locally authorized receipts"}]:[]),{value:"manual",label:"Show manual instructions"}]});if(action==="receipts")await camp.pennyReceipts.open();if(action==="manual")await camp.pennyEvidence.manual();return;}
        if(request.binding && !["scope","business","company","period","member"].every((key)=>review.binding[key]===request.binding[key])){Toast.Info("The business or company changed, reopen the matching review");return;}
        const requestedKeys=Array.isArray(request.issueKeys)?new Set(request.issueKeys.filter((key)=>typeof key==="string")):null;
        const visibleRows=(value)=>request.binding && !["scope","business","company","period","member"].every((key)=>value.binding[key]===request.binding[key])?[]:requestedKeys?value.rows.filter((row)=>requestedKeys.has(row.id)):value.rows;
        if(requestedKeys && !visibleRows(review).length){Toast.Info("These items are no longer in the current evidence, refresh the original confirmation before continuing");return;}
        const key=review.key;
        if(request.issueKey && review.rows.some((row)=>row.id===request.issueKey))await rowMenu(request.issueKey);
        while(!disposed && current()?.key===key && await camp.pennyEvidence.authorized(current().snapshot)){
            review=current();const visible=visibleRows(review);if(!visible.length){Toast.Info("These items changed, reopen the original confirmation");return;}const groups=[...new Set(visible.map((r)=>r.payee))].sort();
            const action=await Dialog.SelectAsync({title:"Review "+camp.pennyBooks.read().business.name,body:"Company "+review.binding.company+" · "+review.binding.period+"\n"+review.rows.filter((r)=>r.selected&&!exclusions(r,review).length).length+" rows selected\n"+(review.snapshot.prepared.coverage.complete?"Coverage checked":"Coverage incomplete, new expenses stay excluded"),options:[...groups.map((payee)=>({value:"payee:"+payee,label:payee})),{value:"preview",label:"Preview selected eligible rows"},{value:"refresh",label:"Refresh source evidence"},{value:"done",label:"Done for now"}]});
            if(!action || action==="done" || !await camp.pennyEvidence.authorized(review.snapshot))return;
            if(action==="refresh"){review=await refresh();if(!review)return;continue;}
            if(action==="preview"){await preview();continue;}
            const payee=action.slice(6);const selected=await Dialog.SelectAsync({title:payee,options:visibleRows(review).filter((r)=>r.payee===payee).map((r)=>({value:r.id,label:(r.source?amountLabel(r.source.currency,Math.abs(r.source.amount)):"Receipt")+" · "+(r.manual?.state|| (r.skipped?"Skipped":r.stale?"Changed":r.selected?"Selected":r.proposal.state))}))});if(selected)await rowMenu(selected);
        }
    }
    function linkedItems(sessionId){
        const books=camp.pennyBooks.read(),member=camp.team.roster.read().members.find((m)=>m.preset==="penny");
        if(!member || member.ready===false || typeof camp.pennyRoutines?.state!=="function")return [];
        return books.businesses.flatMap((business)=>Object.values(camp.pennyRoutines.state(business.id)?.items||{}).filter((item)=>!item.cleared&&item.form?.confirmed&&item.form.childSessionId===sessionId&&item.form.fingerprint===item.fingerprint).map((item)=>({scope:books.scope,businessId:business.id,issueKey:item.key,fingerprint:item.fingerprint,workId:item.form.workId,attemptId:item.form.attemptId,childSessionId:item.form.childSessionId,questionId:item.form.id,memberId:member.id,ownerSessionId:member.sessionId,title:item.title})));
    }
    async function openLinked(input){
        if(!input || disposed)return false;
        const item=linkedItems(input.childSessionId).find((value)=>["scope","businessId","issueKey","fingerprint","workId","attemptId","childSessionId","questionId","memberId","ownerSessionId"].every((key)=>typeof input[key]==="string"&&input[key]===value[key]));
        if(!item){Toast.Info("This linked item changed, reopen Penny’s current review");return false;}
        await open({businessId:item.businessId,issueKey:item.issueKey,workId:item.workId});return true;
    }
    async function openChild(sessionId){
        const items=linkedItems(sessionId);
        if(!items.length){Toast.Info("There is no current review item linked to this session");return;}
        let selected=items[0];
        if(items.length>1){const choice=await Dialog.SelectAsync({title:"Choose the linked bookkeeping item",options:items.map((item,index)=>({value:String(index),label:item.title}))});selected=items.find((item,index)=>String(index)===choice);}
        if(selected)await openLinked(selected);
    }
    const api={open,openLinked,refresh,freeze:freezeActive,currentPreview};camp.pennyReview=api;
    ctx.AddCommand({id:"penny-review",title:"Review Penny’s books",section:"general",run:()=>task.spawn(()=>open())});
    ctx.AddSlot({id:"penny-review",at:"session.header",render(view,props){const member=camp.team.roster.read().members.find((m)=>m.preset==="penny");if(!member || !props || member.directory!==props.directory)return null;const books=camp.pennyBooks.read();const related=books.businesses.find((b)=>{const state=camp.pennyRoutines?.state(b.id);return state?.output?.childSessionId===props.sessionId || Object.values(state?.items||{}).some((item)=>item.form?.childSessionId===props.sessionId);});if(member.sessionId!==props.sessionId&&!related)return null;kit.begin(view);const onPress=view.Handler(()=>task.spawn(()=>related?openChild(props.sessionId):open()));if(props.compact){return kit.iconButton?kit.iconButton({key:"penny-review-button",icon:"eye",size:28,label:"Review books",help:"Review books",onPress}):kit.button({key:"penny-review-button",icon:"eye",label:"Review books",help:"Review books",variant:"outline",size:"sm",onPress});}return kit.button({key:"penny-review-button",text:"Review books",label:"Review books",help:"Review books",variant:"outline",size:"sm",onPress});}});
    ctx.Disposing.Connect(()=>{disposed=true;});return api;
}
module.exports={amountLabel,create,edit,exclusions,freeze,reviewKey,install};

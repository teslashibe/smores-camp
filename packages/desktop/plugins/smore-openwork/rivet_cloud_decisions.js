const questionPattern = /^q-[a-f0-9]{16}$/;
const rootPattern = /^run:[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;
function utf8Length(text) { let size=0;for(const character of text){const code=character.codePointAt(0);size+=code>65535?4:code>2047?3:code>127?2:1;}return size; }
function same(a,b) {
    return Boolean(a && b && a.scope === b.scope && ["id","session","team","archived_at","state","status","question_id","needs_what","needs_who","eng_owner"].every((key) => a.job[key] === b.job[key]));
}
function terminal(job) { return Boolean(job.archived_at || [job.state,job.status].some((value) => ["done","completed","success","failed","cancelled","canceled","interrupted","stopped","archived"].includes(value))); }
function originalBoard(job,text) {
    return /\b(merge|release|deploy(?:ment)?|credential|grant|payment|transfer)\b/i.test(job.needs_what || "")
        || /\b(approve|authori[sz]e|confirm|execute|perform|grant)\b[\s\S]{0,80}\b(production|merge|release|deploy(?:ment)?|payment|access|credential|funds)\b/i.test(text || "");
}
function createDecisions(options) {
    const pending=new Map(), reviewing=new Set();
    const status=(slot)=>options.get(slot);
    async function inspect(record) {
        const current=await options.snapshot(record.job);
        if (!current || current.scope !== record.scope) return {state:"restricted",reason:"The selected Cloud workspace changed"};
        if (record.state === "acknowledged") return record;
        const result=await options.inspect(record.job), rows=result && result.ok && result.json && result.json.decisions;
        const answer=Array.isArray(rows) && record.questionId && rows.find((row)=>row.type === "answer" && row.job === record.job.slice(4) && row.question_id === record.questionId);
        const next=Object.assign({},record,{state:answer ? "answered-elsewhere" : "uncertain",reason:answer ? "This question has an answer, inspect its recorded sender on the original board" : "Delivery is unconfirmed, inspect the original board before sending anything else"});
        options.save(record.slot,next); return next;
    }
    async function send(jobId,text,kind,expected) {
        const pendingKey=JSON.stringify([options.scope(),jobId,kind,text]);
        if (pending.has(pendingKey)) return pending.get(pendingKey);
        const operation=run(jobId,text,kind,expected);pending.set(pendingKey,operation);
        try { return await operation; } finally { pending.delete(pendingKey); }
    }
    async function run(jobId,text,kind,expected) {
        if (!rootPattern.test(jobId) || jobId.length > 200 || typeof text !== "string" || !text.trim() || utf8Length(JSON.stringify(text)) > 60000) return {state:"restricted",reason:"Choose an existing job and a reply under 60 KiB"};
        let before=await options.snapshot(jobId);
        if (expected && !same(expected,before)) return {state:"conflict",reason:"The original task, question or Cloud connection changed while composing, discard this draft"};
        if (!before || !before.online || !options.allowed(before.scope)) return {state:"restricted",reason:"This connection has no verified reply permission, use the original board"};
        const source=before;
        if (originalBoard(source.job,text)) return {state:"restricted",reason:"Merge, release, deployment, access and financial decisions stay on the original board"};
        if (kind === "owner") {
            const owner=before.job.eng_owner;
            if (!/^em-[a-zA-Z0-9_.-]+$/.test(owner || "")) return {state:"restricted",reason:"No existing engineering manager is recorded, use the original board"};
            before=await options.snapshot("run:"+owner);
            if (!before || !before.online || before.scope !== source.scope || originalBoard(before.job,text)) return {state:"restricted",reason:"The existing engineering owner is unavailable for this direction"};
        } else if (terminal(before.job) || !questionPattern.test(before.job.question_id || "")) return {state:"conflict",reason:"This job has no current answerable question, refresh its card"};
        const questionId=kind === "owner" ? "" : before.job.question_id;
        const slot=await options.fingerprint(JSON.stringify([before.scope,before.job.id,before.job.session,questionId,kind === "owner" ? text : "question"]));
        const draftHash=await options.fingerprint(text);
        async function existing(record) {
            if (record.draftHash !== draftHash) return {state:"conflict",reason:"A different or unverified answer is already recorded for this question, inspect the original board"};
            return inspect(record);
        }
        if (reviewing.has(slot)) return {state:"pending",reason:"This reply is already being reviewed"};
        reviewing.add(slot);
        try {
            const previous=status(slot);if(previous)return existing(previous);
            const approved=await options.confirm({scope:before.scope,job:before.job.id,session:before.job.session,questionId,question:questionId ? before.job.needs_what : "Direction for the existing engineering manager",text,kind});
            if (!approved) return {state:"cancelled",reason:"Nothing was sent"};
            if (kind === "owner") {
                const origin=await options.snapshot(jobId);
                if (!same(source,origin) || !origin.online) return {state:"conflict",reason:"The engineering owner or source question changed, refresh the existing job"};
            }
            const current=await options.snapshot(before.job.id);
            if (!same(before,current) || !current.online || !options.allowed(before.scope) || originalBoard(current.job,text) || kind !== "owner" && terminal(current.job)) return {state:"conflict",reason:"The task, question or access changed, refresh before answering"};
            // Recheck the shared ledger after asynchronous native review. There
            // is no await between this check and the persisted reservation.
            const claimed=status(slot);if(claimed)return existing(claimed);
            const record={slot,scope:before.scope,job:before.job.id,session:before.job.session,questionId,draftHash,key:options.key(slot),state:"sending",at:options.now()};
            options.save(slot,record);
            const body={text,key:record.key,rule:"Camp native reviewed reply"};if(questionId)body.answers=questionId;
            let result;
            try { result=await options.send(before.job.id,body,current,source); } catch (_) { result={ok:false,status:0}; }
            let next=Object.assign({},record,{state:"uncertain",reason:"Delivery is unconfirmed, inspect the existing job"});
            const answer=result.json;
            if (result.ok && answer && answer.job === record.job && typeof answer.id === "string" && answer.id && typeof answer.queued_at === "string" && Number.isFinite(Date.parse(answer.queued_at))) next=Object.assign({},record,{state:"acknowledged",promptId:answer.id,queuedAt:answer.queued_at,wake:answer.wake || "",reason:"Reply queued for the existing job, execution is not confirmed"});
            else if(result.status === 409)next=Object.assign({},record,{state:"conflict",reason:"The question changed or already has an answer, refresh the existing job"});
            else if([401,403,404,501].includes(result.status)){next=Object.assign({},record,{state:"restricted",reason:"The existing key or target does not permit this reply, use the original board"});options.revoke(before.scope);}
            options.save(slot,next);await options.refresh();return next;
        } finally { reviewing.delete(slot); }
    }
    return {send,status,inspect};
}

// Narrow writer: only the existing-job steer route and its decisions read.
const WRITER = `
import json,re,sys,urllib.request,urllib.error,urllib.parse
req=json.loads(sys.stdin.read())
u=urllib.parse.urlsplit(req['base'])
if u.scheme!='https' or not u.netloc or u.username or u.password or u.query or u.fragment: raise ValueError('HTTPS API URL required')
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs): return None
path=req['path']
if req['method']=='POST':
    if not path.startswith('/api/steer/') or not re.fullmatch(r'run:[a-zA-Z0-9][a-zA-Z0-9_.-]{0,195}',urllib.parse.unquote(path[len('/api/steer/'):])): raise ValueError('Existing-job reply route required')
    payload=req.get('body')
    if not isinstance(payload,dict) or not {'text','key','rule'}.issubset(payload) or set(payload)-{'text','key','rule','answers'}: raise ValueError('Reply fields invalid')
    if not isinstance(payload['text'],str) or not payload['text'].strip() or len(json.dumps(payload['text'],ensure_ascii=False).encode())>60000: raise ValueError('Reply text invalid')
    if not re.fullmatch(r'[a-zA-Z0-9_.-]{1,128}',str(payload['key'])): raise ValueError('Reply key invalid')
    if 'answers' in payload and not re.fullmatch(r'q-[a-f0-9]{16}',str(payload['answers'])): raise ValueError('Question binding invalid')
elif req['method']=='GET':
    parsed=urllib.parse.urlsplit(path)
    query=urllib.parse.parse_qs(parsed.query)
    if parsed.path!='/api/decisions' or set(query)!={'job'} or len(query['job'])!=1 or not re.fullmatch(r'run:[a-zA-Z0-9][a-zA-Z0-9_.-]{0,195}',query['job'][0]): raise ValueError('Existing decision route required')
else: raise ValueError('Reply method invalid')
headers={'Authorization':'Bearer '+req['token'],'Accept':'application/json'}
body=json.dumps(req['body']).encode() if req['method']=='POST' else None
if body is not None: headers['Content-Type']='application/json'
try:
    with urllib.request.build_opener(NoRedirect).open(urllib.request.Request(req['base']+req['path'],data=body,headers=headers,method=req['method']),timeout=30) as res:
        raw=res.read((2<<20)+1)
        if len(raw)>2<<20: raise ValueError('Reply receipt exceeds limit')
        print(json.dumps({'ok':True,'status':res.status,'json':json.loads(raw)}))
except urllib.error.HTTPError as error: print(json.dumps({'ok':False,'status':error.code}))
except (OSError,ValueError): print(json.dumps({'ok':False,'status':0}))
`;
function install(camp,connection,options) {
    const checks=options || {}, ctx=camp.ctx;
    const Store=ctx.GetService("Store"), Secrets=ctx.GetService("Secrets"), Process=ctx.GetService("Process"), Dialog=ctx.GetService("Dialog"), Toast=ctx.GetService("Toast");
    const grants=Store.Value("rivet-cloud-reply-grants",{}), ledger=Store.Value("rivet-cloud-replies",{}), proofs=new Set();
    const scope=(target)=>JSON.stringify([target.profile,target.id,target.principal,target.team || "",target.base]);
    const currentScope=()=>{const current=connection.current();return current.target ? scope(current.target) : "";};
    const reason=()=>allowed() ? "Each Cloud reply requires a separate review" : checks.verifySteering ? "This Cloud connection is read-only until replies are verified and enabled, use the original board" : "This Cloud connection is read-only because verified reply permissions are unavailable here, use the original board";
    async function verify(value,refreshed=false) {
        const current=connection.current();
        if (!value || value !== currentScope() || !current.target || !checks.verifySteering) { proofs.delete(value);return false; }
        let allowed=false;
        try { allowed=await checks.verifySteering({scope:value,target:current.target,refreshed}); } catch (_) { proofs.delete(value);return false; }
        if (allowed !== true || currentScope() !== value) { proofs.delete(value);return false; }
        proofs.add(value);return true;
    }
    function allowed() {
        if (grants.Get()[currentScope()] !== true || !proofs.has(currentScope())) return false;
        const current=connection.current(), state=current.reader && current.reader.read();
        return Boolean(state && state.online && !state.restricted && (!checks.canSteer || checks.canSteer()));
    }
    function revoke(value) { proofs.delete(value);const next=Object.assign({},grants.Get());delete next[value];grants.Set(next); }
    async function snapshot(job) {
        const current=connection.current(), expected=currentScope();
        if (!current.reader || !current.target) return null;
        await current.reader.refresh();
        if (currentScope() !== expected) return null;
        const state=current.reader.read(), row=state.document && state.document.jobs.find((row)=>row.id === job && (!current.target.team || row.team === current.target.team));
        if (!row || state.restricted || !state.online) return null;
        if (grants.Get()[expected] === true && !await verify(expected,true)) return null;
        return {scope:expected,job:{...row},online:state.online};
    }
    async function request(job,body,reviewed,source) {
        const current=connection.current(), expected=currentScope();
        if (!current.target || !current.reader || !rootPattern.test(job) || body && (!allowed() || !await verify(expected))) return {ok:false,status:401};
        const token=await Secrets.GetAsync(current.target.secret);
        if (!token || currentScope() !== expected || body && !allowed()) return {ok:false,status:401};
        if (body) {
            // A permission refresh can change the source's assigned manager
            // while leaving the destination itself unchanged. Check both
            // snapshots together after the last await, before submitting.
            const rows=current.reader.read().document?.jobs;
            const matches=(snapshot)=>{
                const row=rows?.find((entry)=>entry.id===snapshot.job.id);
                return row && same(snapshot,{scope:expected,job:row});
            };
            if (connection.current().reader!==current.reader || job!==reviewed.job.id ||
                !matches(reviewed) || !matches(source)) return {ok:false,status:409};
        }
        const input={base:current.target.base,token,method:body ? "POST" : "GET",path:body ? "/api/steer/"+encodeURIComponent(job) : "/api/decisions?job="+encodeURIComponent(job)};
        if(body)input.body=body;
        const result=await Process.RunAsync({program:"openwork-python",args:["-I","-c",WRITER],stdin:JSON.stringify(input),timeout:35});
        if(currentScope() !== expected)return {ok:false,status:0};
        try{return result.ok ? JSON.parse(result.stdout) : {ok:false,status:0};}catch(_){return {ok:false,status:0};}
    }
    const decisions=createDecisions({scope:currentScope,get:(slot)=>ledger.Get()[slot],save:(slot,value)=>ledger.Set(Object.assign({},ledger.Get(),{[slot]:value})),allowed:(value)=>value === currentScope() && allowed(),revoke,snapshot,
        async fingerprint(value){const result=await Process.RunAsync({program:"openwork-python",args:["-I","-c","import hashlib,sys;print(hashlib.sha256(sys.stdin.buffer.read()).hexdigest())"],stdin:value,timeout:5});if(!result.ok || !/^[a-f0-9]{64}$/.test(result.stdout.trim()))throw new Error("The reply could not be reserved");return result.stdout.trim();},
        confirm:(value)=>{
            if(currentScope() !== value.scope)return false;
            const target=connection.current().target;
            return Dialog.ConfirmAsync({title:value.kind === "owner" ? "Send direction to the existing engineering manager" : "Send this answer to Camp Cloud",body:[target.label,target.base,target.team,value.job,value.session || "No execution ID",value.questionId,value.question,value.text,"This queues your words and may resume the existing job using its saved account and budget, which can incur cost","No new job, access grant, merge or release is approved here","Once queued, use the original board to inspect or withdraw it"].filter(Boolean).join("\n"),confirmLabel:"Send reviewed reply"});
        },send:request,inspect:(job)=>request(job),refresh:async()=>{const current=connection.current();if(current.reader)await current.reader.refresh();},key:(slot)=>"camp-reply-"+slot,now:()=>Date.now(),
    });
    async function enable() {
        const value=currentScope(),current=connection.current();
        if(!value || !current.reader)return;
        if(!await verify(value)){Toast.Info(reason());return;}
        const approved=await Dialog.ConfirmAsync({title:"Enable reviewed Cloud replies",body:"Use this verified existing Camp key for sessions:steer after a separate review of each message\nReplies may resume existing jobs and incur their saved account costs\nNo new permissions are granted",confirmLabel:"Enable reviewed replies"});
        if(approved && value === currentScope() && await verify(value))grants.Set(Object.assign({},grants.Get(),{[value]:true}));
    }
    async function reply(job,kind) {
        if(!allowed()){Toast.Info(reason());return;}
        const before=await snapshot(job);
        if(!before){Toast.Info("The original question or access is unavailable, use the original board");return;}
        if(originalBoard(before.job) || kind !== "owner" && (terminal(before.job) || !questionPattern.test(before.job.question_id || ""))){Toast.Info("This decision stays on the original board");return;}
        const text=await Dialog.PromptAsync({title:kind === "owner" ? "Direction for the engineering manager" : "Your answer",body:"Your exact words will be reviewed before sending"});
        if(!text)return;
        try {
            const result=await decisions.send(job,text,kind === "owner" ? "owner" : "answer",before);
            if(currentScope() !== before.scope)return;
            Toast.Info(result.reason || result.state);
        }catch(_){Toast.Info("The reply could not be confirmed, inspect the original board before retrying");}
    }
    ctx.AddCommand({id:"rivet-cloud-reply",title:"Answer an existing Cloud question",section:"general",slash:{name:"cloud-reply",description:"Review an answer for an existing Cloud job"},run(){task.spawn(async()=>{
        const current=connection.current(),expected=currentScope();if(!current.reader)return;
        await current.reader.refresh();if(expected !== currentScope())return;
        const value=current.reader.read(), rows=value.document && !value.restricted ? value.document.jobs : [];
        const job=await Dialog.SelectAsync({title:"Choose the existing question",options:rows.filter((row)=>questionPattern.test(row.question_id || "") && !terminal(row) && (!current.target.team || row.team === current.target.team)).map((row)=>({value:row.id,label:row.needs_what || row.name || row.id}))});
        if(job && expected === currentScope())await reply(job,"answer");
    });}});
    return {enable,reply,allowed,reason,disable(){revoke(currentScope());}};
}

module.exports={createDecisions,install};

const questionPattern = /^q-[a-f0-9]{16}$/;
const rootPattern = /^run:[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;
function utf8Length(text) { let size=0;for(const character of text){const code=character.codePointAt(0);size+=code>65535?4:code>2047?3:code>127?2:1;}return size; }
function same(a,b) { return a && b && a.scope === b.scope && a.job.id === b.job.id && a.job.session === b.job.session && a.job.question_id === b.job.question_id; }
function createDecisions(options) {
    const pending = new Map(), reviewing = new Set();
    function status(slot) { return options.get(slot); }
    async function inspect(record) {
        const current = await options.snapshot(record.job);
        if (!current || current.scope !== record.scope) return {state:"restricted",reason:"The selected Cloud workspace changed"};
        if (record.state === "acknowledged") return record;
        const result = await options.inspect(record.job);
        const rows = result && result.ok && result.json && result.json.decisions;
        const answer = Array.isArray(rows) && record.questionId && rows.find((row) => row.type === "answer" && row.job === record.job.slice(4) && row.question_id === record.questionId);
        const next = Object.assign({},record,{state:answer ? "answered-elsewhere" : "uncertain",reason:answer ? "This question has an answer, inspect its recorded sender on the original board" : "Delivery is unconfirmed, inspect the original board before sending anything else"});
        options.save(record.slot,next);return next;
    }
    async function send(jobId,text,kind) {
        const pendingKey = JSON.stringify([options.scope(),jobId]);
        if (pending.has(pendingKey)) return pending.get(pendingKey);
        const operation = run(jobId,text,kind);
        pending.set(pendingKey,operation);
        try { return await operation; } finally { pending.delete(pendingKey); }
    }
    async function run(jobId,text,kind) {
        if (!rootPattern.test(jobId) || typeof text !== "string" || !text.trim() || utf8Length(JSON.stringify(text)) > 60000) return {state:"restricted",reason:"Choose an existing job and a reply under 60 KiB"};
        let before = await options.snapshot(jobId);
        if (!before || !before.online || !options.allowed(before.scope)) return {state:"restricted",reason:"This connection is read-only, enable reviewed replies with an authorized existing key"};
        const source = before;
        if (kind === "owner") {
            const owner = before.job.eng_owner;
            if (!/^em-[a-zA-Z0-9_.-]+$/.test(owner || "")) return {state:"restricted",reason:"No existing engineering manager is recorded, use the original board"};
            before = await options.snapshot("run:"+owner);
            if (!before || !before.online || before.scope !== source.scope) return {state:"restricted",reason:"The existing engineering owner is unavailable"};
        } else if (!questionPattern.test(before.job.question_id || "")) return {state:"conflict",reason:"This job has no current question, refresh its card"};
        const questionId = kind === "owner" ? "" : before.job.question_id;
        const slot = await options.fingerprint(JSON.stringify([before.scope,before.job.id,before.job.session,questionId,kind === "owner" ? text : "question"]));
        if (reviewing.has(slot)) return {state:"pending",reason:"This reply is already being reviewed"};
        reviewing.add(slot);
        try {
        const previous = status(slot);
        if (previous) return inspect(previous);
        const approved = await options.confirm({scope:before.scope,job:before.job.id,session:before.job.session,questionId,question:questionId ? before.job.needs_what : "Direction for the existing engineering manager",text,kind});
        if (!approved) return {state:"cancelled",reason:"Nothing was sent"};
        if (kind === "owner") {
            const origin = await options.snapshot(jobId);
            if (!same(source, origin) || !origin.online || origin.job.eng_owner !== source.job.eng_owner)
                return {state:"conflict",reason:"The engineering owner changed, refresh the existing job"};
        }
        const current = await options.snapshot(before.job.id);
        if (!same(before,current) || !current.online || !options.allowed(before.scope)) return {state:"conflict",reason:"The task, question or access changed, refresh before answering"};
        const record = {slot,scope:before.scope,job:before.job.id,session:before.job.session,questionId,key:options.key(),state:"sending",at:options.now()};
        options.save(slot,record);
        const body = {text,key:record.key,rule:"Camp native reviewed reply"};
        if (questionId) body.answers = questionId;
        let result;
        try { result = await options.send(before.job.id,body); } catch (_) { result = {ok:false,status:0}; }
        // Persist uncertainty before any inspection. It is never permission to resend.
        let next = Object.assign({},record,{state:"uncertain",reason:"Delivery is unconfirmed, inspect the existing job"});
        const answer = result.json;
        if (result.ok && answer && answer.job === record.job && typeof answer.id === "string" && answer.id && typeof answer.queued_at === "string" && Number.isFinite(Date.parse(answer.queued_at))) next = Object.assign({},record,{state:"acknowledged",promptId:answer.id,queuedAt:answer.queued_at,wake:answer.wake || "",reason:"Reply queued for the existing job, execution is not confirmed"});
        else if (result.status === 409) next = Object.assign({},record,{state:"conflict",reason:"The question changed or already has an answer, refresh the existing job"});
        else if ([401,403,404,501].includes(result.status)) { next = Object.assign({},record,{state:"restricted",reason:"The existing key or target does not permit this reply, use the original board"});options.revoke(before.scope); }
        options.save(slot,next);await options.refresh();return next;
        } finally { reviewing.delete(slot); }
    }
    return {send,status,inspect};
}

// Narrow writer: only the existing-job steer route and its decisions read.
const WRITER = `
import json,sys,urllib.request,urllib.error,urllib.parse
req=json.loads(sys.stdin.read())
u=urllib.parse.urlsplit(req['base'])
if u.scheme!='https' or not u.netloc or u.username or u.password or u.query or u.fragment: raise ValueError('HTTPS API URL required')
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs): return None
headers={'Authorization':'Bearer '+req['token'],'Accept':'application/json'}
body=json.dumps(req['body']).encode() if req['method']=='POST' else None
if body is not None: headers['Content-Type']='application/json'
try:
    with urllib.request.build_opener(NoRedirect).open(urllib.request.Request(req['base']+req['path'],data=body,headers=headers,method=req['method']),timeout=30) as res:
        print(json.dumps({'ok':True,'status':res.status,'json':json.loads(res.read(2<<20))}))
except urllib.error.HTTPError as error: print(json.dumps({'ok':False,'status':error.code}))
except (OSError,ValueError): print(json.dumps({'ok':False,'status':0}))
`;
function install(camp,connection) {
    const ctx = camp.ctx, Store = ctx.GetService("Store"), Secrets = ctx.GetService("Secrets"), Process = ctx.GetService("Process"), Dialog = ctx.GetService("Dialog"), Toast = ctx.GetService("Toast");
    const grants = Store.Value("rivet-cloud-reply-grants",{}), ledger = Store.Value("rivet-cloud-replies",{});
    const scope = (target) => JSON.stringify([target.profile,target.id,target.principal,target.team || "",target.base]);
    const currentScope = () => { const current = connection.current(); return current.target ? scope(current.target) : ""; };
    async function request(job,body) {
        const current = connection.current(), expected = currentScope();
        if (!current.target || !current.reader || !rootPattern.test(job)) return {ok:false,status:0};
        const token = await Secrets.GetAsync(current.target.secret);
        if (!token || currentScope() !== expected || body && grants.Get()[expected] !== true) return {ok:false,status:401};
        const input = {base:current.target.base,token,method:body ? "POST" : "GET",path:body ? "/api/steer/"+encodeURIComponent(job) : "/api/decisions?job="+encodeURIComponent(job)};
        if (body) input.body=body;
        const result = await Process.RunAsync({program:"openwork-python",args:["-I","-c",WRITER],stdin:JSON.stringify(input),timeout:35});
        if (currentScope() !== expected) return {ok:false,status:0};
        try { return result.ok ? JSON.parse(result.stdout) : {ok:false,status:0}; } catch (_) { return {ok:false,status:0}; }
    }
    const decisions = createDecisions({
        scope:currentScope,
        get:(slot)=>ledger.Get()[slot],save:(slot,value)=>ledger.Set(Object.assign({},ledger.Get(),{[slot]:value})),
        allowed:(value)=>value === currentScope() && grants.Get()[value] === true,
        revoke:(value)=>{ const next=Object.assign({},grants.Get());delete next[value];grants.Set(next); },
        async snapshot(job) {
            const current = connection.current(), expected = currentScope();
            if (!current.reader || !current.target) return null;
            await current.reader.refresh();
            if (currentScope() !== expected) return null;
            const state=current.reader.read(), row=state.document && state.document.jobs.find((row)=>row.id === job && (!current.target.team || row.team === current.target.team));
            return row && !state.restricted ? {scope:expected,job:row,online:state.online} : null;
        },
        async fingerprint(value) { const result=await Process.RunAsync({program:"openwork-python",args:["-I","-c","import hashlib,sys;print(hashlib.sha256(sys.stdin.buffer.read()).hexdigest())"],stdin:value,timeout:5});if (!result.ok || !/^[a-f0-9]{64}$/.test(result.stdout.trim()))throw new Error("The reply could not be reserved");return result.stdout.trim(); },
        confirm:(value)=>{
            if(currentScope() !== value.scope)return false;
            const target=connection.current().target;
            return Dialog.ConfirmAsync({title:value.kind === "owner" ? "Send direction to the existing engineering manager" : "Send this answer to Camp Cloud",body:[target.label,target.base,target.team,value.job,value.session || "No execution ID",value.questionId,value.question,value.text,"This queues your words and may resume the existing job using its saved account and budget, which can incur cost","No new job, access grant, merge or release is approved here","Once queued, use the original board to inspect or withdraw it"].filter(Boolean).join("\n"),confirmLabel:"Send reviewed reply"});
        },
        send:(job,body)=>request(job,body),inspect:(job)=>request(job),
        refresh:async()=>{const current=connection.current();if(current.reader)await current.reader.refresh();},
        key:()=>"camp-reply-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2),now:()=>Date.now(),
    });
    async function enable() {
        const value=currentScope(), current=connection.current();
        if (!value || !current.reader) return;
        const approved=await Dialog.ConfirmAsync({title:"Enable reviewed Cloud replies",body:"Use this existing personal Camp key for sessions:steer after a separate review of each message\nReplies may resume existing jobs and incur their saved account costs\nA read-only key will be refused by Camp, no new permissions are granted",confirmLabel:"Enable reviewed replies"});
        if (approved && value === currentScope()) grants.Set(Object.assign({},grants.Get(),{[value]:true}));
    }
    async function reply(job,kind) {
        if (!grants.Get()[currentScope()]) { Toast.Info("This Cloud connection is read-only");return; }
        const text=await Dialog.PromptAsync({title:kind === "owner" ? "Direction for the engineering manager" : "Your answer",body:"Your exact words will be reviewed before sending"});
        if (!text) return;
        try { const result=await decisions.send(job,text,kind === "owner" ? "owner" : "answer");Toast.Info(result.reason || result.state); }
        catch (_) { Toast.Info("The reply could not be confirmed, inspect the original board before retrying"); }
    }
    ctx.AddCommand({id:"rivet-cloud-reply",title:"Answer an existing Cloud question",section:"general",slash:{name:"cloud-reply",description:"Review an answer for an existing Cloud job"},run(){task.spawn(async()=>{
        const current=connection.current();if(!current.reader)return;
        const rows=current.reader.read().document && current.reader.read().document.jobs || [];
        const job=await Dialog.SelectAsync({title:"Choose the existing question",options:rows.filter((row)=>questionPattern.test(row.question_id || "") && (!current.target.team || row.team===current.target.team)).map((row)=>({value:row.id,label:row.needs_what || row.name || row.id}))});
        if(job)await reply(job,"answer");
    });}});
    return {enable,reply,allowed:()=>grants.Get()[currentScope()] === true,disable(){const next=Object.assign({},grants.Get());delete next[currentScope()];grants.Set(next);}};
}
module.exports={createDecisions,install};

const stateModule = require("./rivet_cloud_state");
const ui = require("@opencode/ui");
const kit = require("./kit");

// Secrets travel on stdin to a fixed HTTPS reader, never in arguments or models.
const READER = `
import base64,hashlib,json,sys,urllib.request,urllib.error,urllib.parse
req=json.loads(sys.stdin.read())
u=urllib.parse.urlsplit(req['base'])
if u.scheme!='https' or not u.netloc or u.username or u.password or u.query or u.fragment: raise ValueError('HTTPS Camp API URL required')
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs): return None
opener=urllib.request.build_opener(NoRedirect)
headers={'Authorization':'Bearer '+req['token'],'Accept':'text/event-stream' if req.get('stream') else 'application/json'}
if req.get('since'): headers['Last-Event-ID']=req['since']
try:
    with opener.open(urllib.request.Request(req['base']+req['path'],headers=headers,method='GET'),timeout=45) as res:
        if req.get('stream'):
            event={'type':'state','id':'','data':[]}
            for raw in res:
                line=raw.decode('utf8').rstrip('\\r\\n')
                if not line:
                    if event['data']:
                        try: print(json.dumps({'event':event['type'],'id':event['id'],'data':json.loads('\\n'.join(event['data']))}),flush=True)
                        except ValueError: print(json.dumps({'reload':True}),flush=True)
                    event={'type':'state','id':'','data':[]}
                elif line.startswith('event:'): event['type']=line[6:].strip()
                elif line.startswith('id:'): event['id']=line[3:].strip()
                elif line.startswith('data:'): event['data'].append(line[5:].lstrip())
        else:
            raw=res.read((8<<20)+1)
            if len(raw)>8<<20: raise ValueError('Read exceeds file preview limit')
            text=raw.decode('utf8','replace')
            value=None
            if '/files/' not in req['path'] or res.status==202:
                try: value=json.loads(text)
                except ValueError: value=None
            if req['path'].startswith('/api/requests/') and isinstance(value,dict) and value.get('kind')=='files-read' and value.get('state')=='done' and isinstance(value.get('output'),dict) and value['output'].get('content_b64'):
                content=base64.b64decode(value['output']['content_b64'])
                if hashlib.sha256(content).hexdigest()!=value['output'].get('sha256'): raise ValueError('File checksum mismatch')
                text=content.decode('utf8','replace')
            print(json.dumps({'ok':True,'status':res.status,'json':value,'text':text[:65536],'truncated':len(text)>65536}))
except urllib.error.HTTPError as error: print(json.dumps({'ok':False,'status':error.code}),flush=True)
except (OSError,ValueError): print(json.dumps({'ok':False,'status':0}),flush=True)
`;
function validBase(value) { return typeof value === "string" && /^https:\/\/[^\s/@?#]+(?::[0-9]+)?(?:\/[^\s?#]*)?$/.test(value) && !value.includes("\\"); }
function base(value) { return String(value || "").replace(/\/+$/, ""); }
function jobPath(id) { return encodeURIComponent(id); }
function validFile(path) { return typeof path === "string" && path.length <= 4096 && path.split("/").length <= 64 && path.split("/").every((part) => part && part !== "." && part !== ".." && part.length <= 255 && !/[\x00-\x1f\x7f\\]/.test(part)); }

function matchesSession(short, full) {
    if (typeof short !== "string" || !short || typeof full !== "string" || !/^[a-zA-Z0-9_.:-]{1,200}$/.test(full)) return false;
    if (short === full) return true;
    const parts = short.split(/…|\.\.\./);
    return parts.length === 2 && parts.every(Boolean) && full.length > parts[0].length + parts[1].length && full.startsWith(parts[0]) && full.endsWith(parts[1]);
}
function createReader(options) {
    const target = options.target;
    const scope = JSON.stringify([target.profile, target.id, target.principal, target.team || "", target.base || ""]);
    const state = stateModule.create(scope, options.cached);
    let closed = false, stream = null, generation = 0, streamVersion = 0, refreshing = null;
    const pendingFiles = new Map(), inspected = new Map(), pendingAgents = new Map();
    // Only the authenticated state GET reports this caller's permissions.
    // Neither saved views nor events shared between callers can grant access.
    let steering = false;
    let resolving = false;
    function persist() { options.save(state.read()); options.changed(); }
    function stopStream() { const old = stream; stream = null; streamVersion++; if (old) old.close(); }
    function restricted() { steering=false; generation++; stopStream(); pendingFiles.clear(); pendingAgents.clear(); inspected.clear(); state.clear(true); persist(); }
    function membership() { const doc = state.read().document; return doc && (!target.team || doc.teams.some((team) => team.id === target.team)); }
    function row(id) { return membership() && state.read().document.jobs.find((item) => item.id === id && (!target.team || item.team === target.team)); }
    function execution(id) {
        const found = row(id), doc = state.read().document;
        return found ? { key: JSON.stringify([scope,doc.epoch,found.id,found.team,found.session]), epoch:doc.epoch, team:found.team, session:found.session || "", fullSessionId:found.confirmedSessionId || null } : null;
    }
    function currentExecution(id, key) { const found = execution(id); return found && found.key === key; }
    async function request(path) {
        const version = generation;
        const result = await options.request(path);
        if (closed || version !== generation) return { ok:false, stale:true };
        if (result.status === 401 || result.status === 403 && path.startsWith("/api/state")) { restricted(); return { ok:false, restricted:true }; }
        return result;
    }
    async function readChildren(doc) {
        for (const item of doc.jobs) {
            if (closed || !membership()) return;
            if (!item.agents || !item.agents.started || !/^run:[^/]+$/.test(item.id) || !row(item.id)) continue;
            const key = stateModule.fingerprint(doc, item), seen = inspected.get(item.id);
            if (item.children && seen && seen.key === key && options.now() - seen.at < 300000) continue;
            const pending = pendingAgents.get(item.id);
            const result = await request(pending && pending.key === key ? "/api/requests/"+pending.id : "/api/sessions/"+jobPath(item.id));
            if (closed || result.stale || result.restricted || !membership()) return;
            pendingAgents.delete(item.id);
            if (!row(item.id)) continue;
            const body = result.json;
            if (result.status === 202 || body && body.kind === "session-status" && ["pending","queued","running"].includes(body.state)) {
                if (body && /^[a-zA-Z0-9_-]+$/.test(body.id)) pendingAgents.set(item.id,{key,id:body.id});
                continue;
            }
            if (result.status === 403 || result.status === 404) { if (state.children(item.id,key,[])) persist(); continue; }
            const session = body && body.kind === "session-status" ? body.state === "done" && body.output : body;
            if (!result.ok || !session || !matchesSession(item.session,session.session_id) || session.team && session.team !== item.team || session.name && session.name !== item.id.slice(4)) continue;
            const agents = session.confirmed_agents;
            if (!agents || typeof agents !== "object" || Array.isArray(agents)) continue;
            const entries = Object.entries(agents).filter(([id,status]) => /^[a-zA-Z0-9_.:-]{1,200}$/.test(id) && typeof status === "string").map(([id,status]) => ({id,status:status.slice(0,40)}));
            if (state.children(item.id,key,entries,session.session_id)) { inspected.set(item.id,{key,at:options.now()}); persist(); }
        }
    }
    function event(value) {
        if (closed || state.read().restricted) return;
        if (value.status === 401 || value.status === 403) return restricted();
        if (value.status === 0) { stopStream(); state.offline(); persist(); return; }
        if (value.event === "heartbeat") return;
        const applied = value.reload ? {reload:true} : state.apply(value.event,value.data,value.id,options.now());
        if (applied.reload) { generation++; stopStream(); pendingFiles.clear(); state.offline(); persist(); options.reload(); return; }
        if (!membership()) return restricted();
        persist();
    }
    async function refreshOnce() {
        const result = await request("/api/state?view=live");
        steering = false;
        if (result.stale || result.restricted || closed) return;
        if (!result.ok || !result.json) { stopStream(); state.offline(); persist(); return; }
        const doc = result.json;
        const applied = state.apply("state",doc,`${doc.epoch}.${doc.sequence}.${doc.state_id}`,options.now());
        if (applied.reload || !membership()) { restricted(); return; }
        steering = result.status === 200 && doc.permissions?.sessions_steer === true &&
            state.read().lastEventId === `${doc.epoch}.${doc.sequence}.${doc.state_id}`;
        persist();
        if (!resolving) {
            resolving = true;
            const resolve = async () => { try { if (!closed && membership()) await readChildren(state.read().document); } finally { resolving = false; } };
            if (options.background) options.background(resolve); else await resolve();
        }
        if (closed || !membership()) return;
        if (!stream && options.stream) {
            const ticket = ++streamVersion, version = generation;
            let ended = false;
            const valid = () => !closed && ticket === streamVersion && version === generation;
            const opened = await options.stream(state.read().lastEventId,(value) => { if (valid()) event(value); },() => {
                ended = true;
                if (!valid()) return;
                stream = null; streamVersion++; state.offline(); persist();
            });
            if (!valid() || ended) { if (opened) opened.close(); } else stream = opened;
        }
    }
    function refresh() {
        if (closed) return Promise.resolve();
        if (refreshing) return refreshing;
        refreshing = refreshOnce().finally(() => { refreshing = null; });
        return refreshing;
    }
    return {
        read:state.read, refresh, event, execution,
        canSteer() { return steering && !closed && state.read().online && !state.read().restricted && membership(); },
        matchesExecution(id,full) { const found=execution(id); return Boolean(found && (found.fullSessionId ? found.fullSessionId === full : matchesSession(found.session,full))); },
        records(memberId) { return stateModule.records(state.read(),target,memberId); },
        async output(id) {
            await refresh(); const bound=execution(id);
            if (closed || !state.read().online || !bound) return {ok:false,restricted:true};
            const result=await request("/api/output/"+jobPath(id));
            return currentExecution(id,bound.key) ? result : {ok:false,stale:true};
        },
        async file(id,path) {
            if (!validFile(path)) return {ok:false,restricted:true};
            await refresh(); const bound=execution(id);
            if (closed || !state.read().online || !bound) return {ok:false,restricted:true};
            const key=JSON.stringify([bound.key,path]), pending=pendingFiles.get(key);
            const result=await request(pending ? "/api/requests/"+encodeURIComponent(pending) : "/api/sessions/"+jobPath(id)+"/files/"+path.split("/").map(encodeURIComponent).join("/"));
            if (!currentExecution(id,bound.key)) return {ok:false,stale:true};
            const management=Boolean(pending || result.status === 202), body=result.json;
            if (pending && result.ok && (!body || body.id !== pending || body.kind !== "files-read" || ![id,id.slice(4)].includes(body.job))) { pendingFiles.delete(key); return {ok:false,restricted:true}; }
            if (result.status === 202 && body && /^[a-zA-Z0-9_-]+$/.test(body.id)) pendingFiles.set(key,body.id);
            if (management && body && ["done","failed","refused"].includes(body.state)) pendingFiles.delete(key);
            return Object.assign({},result,{management});
        },
        close(clear) { closed=true; generation++; stopStream(); pendingFiles.clear(); pendingAgents.clear(); if(clear) {state.clear(false);persist();} },
    };
}

function install(camp) {
    if (camp.forced || !camp.team || !camp.work) return;
    const ctx = camp.ctx;
    const Store = ctx.GetService("Store"), Secrets = ctx.GetService("Secrets"), Process = ctx.GetService("Process"), Dialog = ctx.GetService("Dialog");
    const Toast = ctx.GetService("Toast");
    const targets = Store.Value("rivet-cloud-targets", []), cache = Store.Value("rivet-cloud-cache", null), selection = Store.Value("rivet-cloud-selected", "");
    const changed = ctx.CreateSignal(), local = camp.work;
    let reader = null, target = null, detail = "", selectedJob = "", selectedRecord = "", selectedExecution = "", detailVersion = 0, disposed = false, timer = null;
    const profile = () => camp.team.roster.scope();
    function notify() { changed.Fire(); local.changed.Fire(); }
    function selectedItem() { return reader && reader.records("rivet").find((item) => item.id === selectedRecord); }
    function clearSelection() { detailVersion++; detail=""; selectedJob=""; selectedRecord=""; selectedExecution=""; }
    function synchronizeSelection() {
        if (!selectedRecord) return;
        const item=selectedItem(), execution=item && reader.execution(item.remoteId);
        if (!item || !execution || execution.key !== selectedExecution || reader.read().restricted) clearSelection();
    }
    function clear() { clearSelection(); if (reader) reader.close(true); reader=null; target=null; cache.Set(null); notify(); }
    async function transport(chosen, path, streaming, since, onEvent, onClose) {
        const token = await Secrets.GetAsync(chosen.secret);
        if (!token || disposed || chosen.profile !== profile()) return streaming ? null : { ok: false, status: 401 };
        const input = JSON.stringify({ base: chosen.base, token, path, stream: Boolean(streaming), since: since || "" });
        if (!streaming) {
            const result = await Process.RunAsync({ program: "openwork-python", args: ["-I", "-c", READER], stdin: input, timeout: 50 });
            try { return result.ok ? JSON.parse(result.stdout) : { ok: false, status: 0 }; } catch (_) { return { ok: false, status: 0 }; }
        }
        if (typeof Process.Spawn !== "function") return null;
        const child = Process.Spawn({ program: "openwork-python", args: ["-I", "-u", "-c", READER], stdin: input });
        let buffered = "";
        child.Output.Connect((kind, text) => {
            if (kind !== "stdout" || disposed || chosen.profile !== profile()) return;
            buffered += text;
            if (buffered.length > 16*1024*1024) { child.Kill(); buffered = ""; onEvent({ reload: true }); return; }
            let split;
            while ((split = buffered.indexOf("\n")) >= 0) {
                const line = buffered.slice(0,split); buffered = buffered.slice(split+1);
                try { onEvent(JSON.parse(line)); } catch (_) { onEvent({ reload: true }); }
            }
        });
        child.Exited.Connect(() => onClose());
        return { close() { if (child.Running()) child.Kill(); } };
    }
    async function activate(chosen) {
        const cached = cache.Get();
        clear();
        if (!chosen || chosen.profile !== profile() || !validBase(chosen.base)) return;
        target = chosen; selection.Set(chosen.id);
        reader = createReader({ target: chosen, cached, background: (fn) => task.spawn(() => fn().catch(() => null)), save: (value) => { if (target === chosen && chosen.profile === profile()) cache.Set(value); }, changed: () => { synchronizeSelection(); notify(); }, now: () => Date.now(), reload: () => task.defer(() => reader && reader.refresh()), request: (path) => transport(chosen,path,false), stream: (since,onEvent,onClose) => transport(chosen,"/api/events?view=live",true,since,onEvent,onClose) });
        await reader.refresh(); notify();
    }
    async function connect() {
        if (!Secrets.Available()) { Toast.Info("Secure local credential storage is unavailable"); return; }
        const url = base(await Dialog.PromptAsync({ title: "Camp Cloud API URL", body: "Use the HTTPS API address for your existing Camp" }));
        if (!validBase(url)) return;
        const token = await Dialog.PromptAsync({ title: "Personal Camp API key", body: "Use board:read and sessions:read to view jobs, files:read to open files and sessions:steer for optional reviewed replies", secret: true });
        const match = /^camp_([a-zA-Z0-9_-]{12})_[a-zA-Z0-9_-]{43}$/.exec(token || "");
        if (!match) { Toast.Info("Enter a valid personal Camp API key"); return; }
        const chosen = { id: "cloud-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2), profile: profile(), base: url, principal: match[1], team: "", label: "Camp Cloud", secret: "" };
        chosen.secret = "rivet.cloud."+chosen.id;
        if (!await Secrets.SetAsync(chosen.secret,token)) return;
        const result = await transport(chosen,"/api/state?view=live",false);
        if (!result.ok || !result.json) { await Secrets.DeleteAsync(chosen.secret); Toast.Info("This key cannot read the selected Camp"); return; }
        const teams = result.json.teams || [];
        if (teams.length) {
            const id = await Dialog.SelectAsync({ title: "Choose an authorized workspace", options: teams.map((team) => ({ value: team.id, label: team.name || team.id })) });
            if (!id) { await Secrets.DeleteAsync(chosen.secret); return; }
            chosen.team = id;
        }
        chosen.label = result.json.instance && result.json.instance.name || "Camp Cloud";
        if (chosen.profile !== profile()) { await Secrets.DeleteAsync(chosen.secret); return; }
        targets.Set(targets.Get().concat([chosen])); await activate(chosen);
    }
    async function pick() {
        const available = targets.Get().filter((entry) => entry.profile === profile());
        const id = await Dialog.SelectAsync({ title: "Rivet execution target", body: "Viewing a connected Camp is read-only and never starts a job", options: [{ value: "local", label: "This Mac" }, { value: "connect", label: "Connect an existing Camp Cloud" }].concat(available.map((entry) => ({ value: entry.id, label: entry.label+(entry.team ? " · "+entry.team : "") }))) });
        if (id === "connect") await connect(); else if (id === "local") { clear(); selection.Set(""); } else if (id) await activate(available.find((entry) => entry.id === id));
        Dialog.Open("rivet-cloud");
    }
    async function open(id) {
        if (!reader || !target) return;
        const item=reader.records("rivet").find((item) => item.id === id), active=reader;
        const execution=item && active.execution(item.remoteId);
        if (!item || !execution) return;
        const version=++detailVersion;
        selectedRecord=id; selectedExecution=execution.key; selectedJob=item.remoteAgentId ? "" : item.remoteId;
        detail="Loading permitted output"; Dialog.Open("rivet-cloud"); notify();
        if (item.remoteAgentId) {
            detail="Subagent "+item.remoteAgentId+" · "+item.state+"\nExact subagent output is not available through this Camp read API, use the original board";
            notify(); return;
        }
        const result=await active.output(item.remoteId);
        if (reader !== active || detailVersion !== version || selectedRecord !== id) return;
        synchronizeSelection();
        if (detailVersion !== version) return;
        detail=result.ok && result.json && Array.isArray(result.json.entries) ? result.json.entries.map((entry) => entry.text).join("\n\n") || "No output has been recorded" : "Output is restricted or unavailable for this account";
        notify();
    }

    camp.work = { changed, read() {
        if (target && target.profile !== profile()) clear();
        const value = local.read();
        const member = camp.team.read().members.find((member) => member.preset === "rivet");
        return Object.assign({},value,{ available: value.available || Boolean(reader && reader.read().document && !reader.read().restricted), items: value.items.concat(reader && member ? reader.records(member.id) : []) });
    }, refresh(more) { local.refresh(more); if (reader) task.spawn(() => reader.refresh()); }, open(id,result) { return String(id).startsWith("cloud:") ? task.spawn(() => open(id)) : local.open(id,result); } };
    local.changed.Connect(() => changed.Fire());
    ctx.AddCommand({ id: "rivet-cloud", title: "Rivet execution target", section: "general", slash: { name: "camp-target", description: "Choose this Mac or read an existing Camp Cloud" }, run() { task.spawn(pick); } });
    ctx.AddDialog({ id: "rivet-cloud", title: "Camp Cloud work", size: "normal", render(view) {
        kit.begin(view); changed.Version();
        if (target && target.profile !== profile()) clear();
        synchronizeSelection();
        const current = reader && reader.read(), chosen=selectedItem();
        const status = !current ? "This Mac is selected" : current.restricted ? "Cloud access is restricted, reconnect with an authorized read-only key" : (current.online ? "Connected" : "Offline")+(current.lastSyncAt ? " · Last synced "+new Date(current.lastSyncAt).toLocaleString() : "");
        const button = (text,fn) => ui.button({ text, variant: "outline", onPress: view.Handler(() => task.spawn(fn)) });
        return ui.col({ gap: 12, w: "full" }, [kit.text(status,"body","text-strong",{wrap:true}), target ? kit.text(target.label+(target.team ? " · "+target.team : ""),"body","text-muted",{wrap:true}) : null,
            button("Choose target",pick), reader ? button("Refresh",async () => { await reader.refresh(); }) : null,
            reader ? kit.text(decisions.reason(),"meta","text-muted",{wrap:true}) : null,
            reader ? button(decisions.allowed() ? "Disable reviewed replies" : "Enable reviewed replies",async()=>{ if(decisions.allowed())decisions.disable();else await decisions.enable();notify(); }) : null,
            reader && selectedJob && decisions.allowed() ? button("Answer current question",async()=>{ await decisions.reply(selectedJob,"answer");notify(); }) : null,
            reader && selectedJob && decisions.allowed() ? button("Message engineering owner",async()=>{ await decisions.reply(selectedJob,"owner");notify(); }) : null,
            chosen && chosen.questions.length ? kit.text(chosen.questions.map((question) => question.text).join("\n"),"body","text-strong",{wrap:true}) : null,
            detail ? kit.text(detail.slice(0,65536),"body","text-strong",{wrap:true}) : null,
            button("Engineering location",run.open),
            reader && selectedJob ? button("Open PR, check or deployment evidence",async()=>{await run.evidence(selectedJob);}) : null,
            reader && current.online && selectedJob ? button("Read a workspace file",async () => {
                const active=reader, job=selectedJob, record=selectedRecord, version=detailVersion;
                const path=await Dialog.PromptAsync({title:"Workspace file path",body:"A relative path in this job, read access is checked again"});
                if (!path || reader !== active || version !== detailVersion || selectedRecord !== record) return;
                const ticket=++detailVersion, result=await active.file(job,path);
                if (reader !== active || ticket !== detailVersion || selectedRecord !== record) return;
                synchronizeSelection();
                if (ticket !== detailVersion) return;
                const status=result.management && result.json && result.json.state;
                detail=result.ok && result.status !== 202 && !["queued","running","pending","failed","refused"].includes(status) ? result.text : result.status === 202 || ["queued","running","pending"].includes(status) ? "The file read is pending, choose the same path again to check its result" : "This file is restricted or unavailable";
                notify();
            }) : null,
            target ? button("Open original board",async()=>{const system=ctx.GetService("System");if(target && system && system.OpenExternal)system.OpenExternal(target.base);}) : null,
            target ? button("Disconnect",async () => { const old = target; clear(); selection.Set(""); targets.Set(targets.Get().filter((entry) => entry.id !== old.id)); await Secrets.DeleteAsync(old.secret); }) : null,
        ]);
    } });
    function tick() { if (disposed) return; if (target && target.profile !== profile()) clear(); if (reader) task.spawn(() => reader.refresh()); timer = task.delay(15,tick); }
    const connection = {current:()=>({target:target && target.profile === profile() ? target : null,reader:target && target.profile === profile() ? reader : null})};
    const decisions = require("./rivet_cloud_decisions").install(camp,connection,{
        canSteer: () => reader && reader.canSteer(),
        async verifySteering({target:expected, refreshed}) {
            const active = reader;
            if (!active || target !== expected || disposed) return false;
            if (!refreshed) await active.refresh();
            return active === reader && target === expected && expected.profile === profile() && !disposed && active.canSteer();
        },
    });
    const run = require("./rivet_run").install(camp,{...connection,openRemote:open,chooseTarget:pick,selected:()=>selectedJob});
    const restore = targets.Get().find((entry) => entry.id === selection.Get() && entry.profile === profile());
    if (restore) task.defer(() => activate(restore));
    camp.team.changed.Connect(() => { if (target && target.profile !== profile()) clear(); });
    ctx.Disposing.Connect(() => { disposed = true; if (timer) task.cancel(timer); if (reader) reader.close(false); });
    tick();
    return camp.work;
}
module.exports = { install, createReader, validBase, validFile, matchesSession };

// Native engineering location choice. A connected read-only Camp stays browsable.
const launchModule=require("./rivet_cloud_launch");
function evidenceLinks(text) {
    const seen=new Map();
    for(const match of String(text||"").matchAll(/https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/(pull\/[1-9][0-9]*|actions\/runs\/[1-9][0-9]*|deployments\/[1-9][0-9]*|commit\/[a-f0-9]{40}\/checks)(?=$|[\s)\]>,;]|[.!?](?:\s|$))/g)) {
        if([".",".."].includes(match[1])||[".",".."].includes(match[2]))continue;
        const kind=match[3].startsWith("pull/")?"Pull request":match[3].startsWith("deployments/")?"Deployment record":"Checks";
        seen.set(match[0],{kind,url:match[0],verified:false});
    }
    return [...seen.values()];
}
function navigation(record) {
    if(!record||!record.local||!record.local.id||!record.local.attemptId||!record.local.childSessionId)return null;
    return {workId:record.local.id,childSessionId:record.local.childSessionId,remoteJobId:record.remote&&record.remote.jobId||null,remoteExecutionId:record.remote&&record.remote.executionId||null};
}
function install(camp,connection) {
    const ctx=camp.ctx,Dialog=ctx.GetService("Dialog"),Commands=ctx.GetService("Commands"),System=ctx.GetService("System"),Toast=ctx.GetService("Toast");
    const launch=launchModule.install(camp);
    async function local() { if(!Commands.Run("smore-openwork.rivet-engineering"))Toast.Info("Local engineering is unavailable, reconnect Rivet and try again"); }
    async function browse() {
        const current=connection.current();if(!current.reader||!current.target)return connection.chooseTarget();
        await current.reader.refresh();if(connection.current().reader!==current.reader)return;
        const rows=current.reader.records("rivet").filter((row)=>!row.parentWorkId);
        const id=await Dialog.SelectAsync({title:"Existing Cloud work",body:"Viewing an existing job needs no launch permission",options:rows.map((row)=>({value:row.id,label:row.title+" · "+row.state}))});
        if(id&&connection.current().reader===current.reader)await connection.openRemote(id);
    }
    async function open() {
        const current=connection.current();
        const id=await Dialog.SelectAsync({title:"Where should Rivet work",body:"This Mac uses a separate approved checkout, connected Cloud work stays available to read",options:[{value:"local",label:"This Mac"},{value:"existing",label:"Open existing Cloud work"},{value:"cloud",label:current.target?"Review new work in "+current.target.label:"Choose a connected Camp Cloud"}]});
        if(id==="local")return local();
        if(id==="existing")return browse();
        if(id!=="cloud")return;
        if(!current.target)return connection.chooseTarget();
        const choice=await Dialog.SelectAsync({title:"Cloud launch is unavailable",body:launch.reason,options:[{value:"local",label:"Use This Mac"},{value:"existing",label:"Browse existing Cloud work"}]});
        if(choice==="local")return local();if(choice==="existing")return browse();
    }
    camp.openLinkedRemote=async (link)=>{
        const {reader,target}=connection.current();
        const unavailable=()=>Toast.Info("The original Cloud execution is unavailable in this connection");
        if(!reader || target?.id!==link.targetId || !reader.matchesExecution)return unavailable();
        await reader.refresh();
        if(connection.current().reader!==reader || !reader.matchesExecution(link.jobId,link.executionId))return unavailable();
        const row=reader.records("rivet").find((item)=>!item.parentWorkId && item.remoteId===link.jobId);
        if(!row)return unavailable();
        return connection.openRemote(row.id);
    };
    async function evidence(jobId) {
        const {reader}=connection.current();
        if(!reader || !reader.execution || !connection.selected)return Toast.Info("Refresh the Cloud job to inspect its evidence");
        await reader.refresh();
        const key=reader.execution(jobId)?.key;
        const current=()=>key && connection.current().reader===reader && connection.selected()===jobId && reader.execution(jobId)?.key===key;
        async function linksForExecution() {
            if(!current())return [];
            const result=await reader.output(jobId);
            const body=result?.json;
            if(!current() || !result?.ok || !body || !Array.isArray(body.entries) ||
                (body.job!==undefined && body.job!==jobId) || (body.session && !reader.matchesExecution(jobId,body.session)))return null;
            return evidenceLinks(body.entries.map((entry)=>entry.text).join("\n"));
        }
        const links=await linksForExecution();
        if(!current())return;
        if(!links)return Toast.Info("Evidence is restricted or unavailable");
        if(!links.length)return Toast.Info("No PR, check or deployment links are recorded in this job’s permitted output");
        const url=await Dialog.SelectAsync({title:"Open recorded evidence",body:"These source links are unverified, a PR link alone does not prove merge or deployment",options:links.map((link)=>({value:link.url,label:link.kind+" · "+link.url}))});
        if(!current() || !links.some((link)=>link.url===url))return;
        const fresh=await linksForExecution();
        if(current() && fresh?.some((link)=>link.url===url))System.OpenExternal(url);
    }
    ctx.AddCommand({id:"rivet-run",title:"Choose Rivet engineering location",section:"general",slash:{name:"rivet-run",description:"Choose approved local engineering or existing Cloud work"},run(){task.spawn(open);}});
    return {open,browse,evidence,navigation,launch};
}
module.exports={install,evidenceLinks,navigation};

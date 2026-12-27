// Native engineering location choice. A connected read-only Camp stays browsable.
const launchModule=require("./rivet_cloud_launch");
function evidenceLinks(text) {
    const seen=new Map();
    for(const match of String(text||"").matchAll(/https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/(pull\/[1-9][0-9]*|actions\/runs\/[1-9][0-9]*|deployments\/[1-9][0-9]*|commit\/[a-f0-9]{40}\/checks)/g)) {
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
        const current=connection.current();if(!current.reader||!current.target)return;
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
    async function evidence(jobId) {
        const current=connection.current();if(!current.reader)return;
        const result=await current.reader.output(jobId);
        if(connection.current().reader!==current.reader||!result.ok||!result.json||!Array.isArray(result.json.entries))return Toast.Info("Evidence is restricted or unavailable");
        const links=evidenceLinks(result.json.entries.map((entry)=>entry.text).join("\n"));
        if(!links.length)return Toast.Info("No PR, check or deployment links are recorded in this job’s permitted output");
        const url=await Dialog.SelectAsync({title:"Open recorded evidence",body:"These source links are unverified, a PR link alone does not prove merge or deployment",options:links.map((link)=>({value:link.url,label:link.kind+" · "+link.url}))});
        if(!url||connection.current().reader!==current.reader)return;
        const fresh=await current.reader.output(jobId);
        if(connection.current().reader!==current.reader||!fresh.ok||!fresh.json||!Array.isArray(fresh.json.entries))return;
        if(evidenceLinks(fresh.json.entries.map((entry)=>entry.text).join("\n")).some((link)=>link.url===url))System.OpenExternal(url);
    }
    ctx.AddCommand({id:"rivet-run",title:"Choose Rivet engineering location",section:"general",slash:{name:"rivet-run",description:"Choose approved local engineering or existing Cloud work"},run(){task.spawn(open);}});
    return {open,browse,evidence,navigation,launch};
}
module.exports={install,evidenceLinks,navigation};

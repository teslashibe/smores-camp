// Translate the engineering coordinator's request at the native grant boundary.
// Neither a model request nor a server assertion can mint this authorization.
function canonical(value) {
    if (Array.isArray(value)) return "["+value.map(canonical).join(",")+"]";
    if (value && typeof value === "object") return "{"+Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => JSON.stringify(key)+":"+canonical(value[key])).join(",")+"}";
    return JSON.stringify(value);
}
function claim(request) {
    const task = JSON.parse(request.task); delete task.evidence;
    return canonical(Object.assign({},request,{task:JSON.stringify(task)}));
}
function relative(path) { return typeof path === "string" && path && !/[\\:*?\[\]{}\x00-\x1f]/.test(path) && path.split("/").every((part) => part && part !== "." && part !== ".." && part.toLowerCase() !== ".git"); }
function install(camp, local) {
    const admissions = camp.ctx.GetService("Store").Value("rivet-engineering-admissions", {});
    let registered = null;
    const scope = () => camp.team.roster.scope();
    async function authorize(request) {
        const operation = request.operation;
        if (!operation || operation.mode !== "local" || request.scope !== scope() || !["worker","reviewer"].includes(request.role)) return false;
        const grant = local.approval(operation.approvalId, operation.taskId);
        const ledger = admissions.Get()[JSON.stringify([request.scope,operation.taskId])];
        const known = ledger && ledger.runs && ledger.runs[String(operation.run)];
        let signature; try { signature = claim(request); } catch (_) { return false; }
        if (!grant || !known || ledger.activeRun !== operation.run || known !== signature || operation.run > grant.budget.maxWorkerRuns || grant.budget.allowPaid !== false) return false;
        const proof = await local.verify(operation.approvalId,operation.taskId);
        if (!proof.ok || request.scope !== scope() || !local.approval(operation.approvalId,operation.taskId) || proof.worktree !== request.directory) return false;
        const read = proof.readPaths;
        const write = request.role === "worker" ? grant.files.map((path) => path.replace(/\/$/,"")) : [];
        return Array.isArray(read) && read.concat(write).every(relative) && canonical(request.permissions) === canonical({read,write}) && request.budget.approved === true && request.budget.allowPaid === false && request.budget.maxWorkerRuns === grant.budget.maxWorkerRuns;
    }
    function register() {
        if (!camp.jobs || typeof camp.jobs.register !== "function") return false;
        if (registered === camp.jobs) return true;
        camp.jobs.register("engineering",{authorize}); registered = camp.jobs; return true;
    }
    async function translate(input) {
        if (!register() || !input || input.scope !== scope() || !Number.isSafeInteger(input.workerRun)) throw new Error("The native engineering job adapter is unavailable");
        const grant = local.approval(input.approvalId,input.taskId);
        if (!grant || input.workerRun < 1 || input.workerRun > grant.budget.maxWorkerRuns || input.budget.allowPaid !== false || input.budget.maxWorkerRuns !== grant.budget.maxWorkerRuns-input.workerRun+1) throw new Error("The local worker budget or grant changed");
        const proof = await local.verify(input.approvalId,input.taskId);
        if (!proof.ok || proof.worktree !== input.directory || input.scope !== scope()) throw new Error("The selected worktree is not covered by this native grant");
        let task;
        try { task = JSON.parse(input.task); } catch (_) { throw new Error("The engineering task has no approved specification"); }
        if (task.role !== input.role || task.outcome !== grant.outcome || canonical(task.files) !== canonical(grant.files) || canonical(task.checks) !== canonical(grant.checks) || !["implementer","reviewer"].includes(input.role)) throw new Error("The engineering task changed after approval");
        const read = proof.readPaths, write = input.role === "implementer" ? grant.files.map((path) => path.replace(/\/$/,"")) : [];
        if (!Array.isArray(read) || !read.concat(write).every(relative)) throw new Error("The granted paths cannot be represented by this job adapter");
        const evidence = await local.evidence(input.approvalId,input.taskId);
        if (!evidence.ok) throw new Error("The task evidence is unavailable");
        const request = { scope:input.scope,memberId:input.memberId,ownerSessionId:input.ownerSessionId,parentWorkId:input.parentWorkId,origin:input.origin,
            role:input.role === "implementer" ? "worker" : "reviewer",directory:proof.worktree,title:input.title,brief:grant.outcome,
            task:JSON.stringify(Object.assign({},task,{evidence})),permissions:{read,write},
            operation:{mode:"local",approvalId:input.approvalId,taskId:input.taskId,run:input.workerRun},budget:{approved:true,maxWorkerRuns:grant.budget.maxWorkerRuns,allowPaid:false} };
        const key = JSON.stringify([request.scope,input.taskId]);
        const all = admissions.Get(), ledger = all[key] || {activeRun:0,runs:{}};
        const serialized = claim(request), previous = ledger.runs[String(input.workerRun)];
        if (previous && previous !== serialized || !previous && input.workerRun !== ledger.activeRun+1) throw new Error("The existing native admission does not match this worker run");
        admissions.Set(Object.assign({},all,{[key]:{activeRun:input.workerRun,runs:Object.assign({},ledger.runs,{[String(input.workerRun)]:serialized})}}));
        if (!await authorize(request)) throw new Error("The current local engineering grant did not authorize this request");
        return request;
    }
    function reference(value, expectedScope) {
        if (expectedScope !== scope() || value && value.scope && value.scope !== expectedScope || !value || !value.id || !value.attemptId || !value.childSessionId) throw new Error("Camp returned no bound engineering child");
        return {id:value.id,attemptId:value.attemptId,childSessionId:value.childSessionId};
    }
    register();
    task.defer(register);
    return {
        status() { return {available:register() && typeof camp.jobs.admit === "function"}; },
        async admit(input) { const request = await translate(input); return reference(await camp.jobs.admit(request), input.scope); },
        async resume(input) {
            if (!register() || typeof camp.jobs.resume !== "function") throw new Error("Tracked engineering retry is unavailable");
            const request = await translate(input);
            // Older bridges that drop request will be rejected by authorize,
            // because reserving this run deactivates the previous request.
            return reference(await camp.jobs.resume({scope:input.scope,id:input.id,attemptId:input.attemptId,childSessionId:input.childSessionId,request}), input.scope);
        },
        async cancel(ref) {
            if (!register() || ref.scope !== scope() || typeof camp.jobs.cancel !== "function" || typeof camp.jobs.get !== "function") throw new Error("Tracked engineering stop is unavailable");
            await camp.jobs.cancel(ref);
            const value = await camp.jobs.get(ref);
            return {ok:Boolean(value && value.id === ref.id && value.attemptId === ref.attemptId && value.childSessionId === ref.childSessionId && ["interrupted","failed","done","cancelled"].includes(value.state))};
        },
        async readResult(ref) {
            if (!register() || ref.scope !== scope() || typeof camp.jobs.readResult !== "function") throw new Error("Tracked review results are unavailable");
            const value = await camp.jobs.readResult(ref);
            if (!value || !value.messageId || typeof value.text !== "string") throw new Error("The reviewer returned no bound result");
            return value;
        },
        authorize,
    };
}
module.exports = { install };

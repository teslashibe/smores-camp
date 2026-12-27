// The desktop resolves identity and current access. Only the dispatch service
// can reserve the card, bind its child and enqueue an execution.
function install(camp) {
    if (camp.forced) return;
    const Server = camp.ctx.GetService("Server");
    const claims = camp.ctx.GetService("Store").Memory("camp-job-adapters", []);
    const Toast = camp.ctx.GetService("Toast");
    const handlers = Object.create(null);
    const roster = camp.team.roster;
    let disposed = false;
    let notice;
    camp.ctx.Disposing.Connect(() => { disposed = true; });

    function owner(request) {
        const team = roster.read();
        if (disposed || !Server.IsLive() || !Server.IsLocal() || !Server.CanWrite() || !team.available || team.scope !== request.scope) return null;
        return team.members.find((m) => m.ready && m.id === request.memberId && m.sessionId === request.ownerSessionId);
    }

    // Only desktop modules register these adapters. The local engineering
    // adapter must verify the granted worktree, exact file set and budget.
    // Cloud adapters additionally verify the native launch approval and target.
    function register(name, handler) {
        if (typeof name !== "string" || !/^[a-z][a-z0-9-]*$/.test(name) || !handler || typeof handler.authorize !== "function" || handlers[name]) throw new Error("Invalid or duplicate Camp job adapter");
        handlers[name] = handler;
    }

    function savedAutomation(request) {
        const op = request.operation;
        const member = roster.team().members.find((m) => m.id === request.memberId && m.sessionId === request.ownerSessionId);
        return Boolean(member && op.automationId && Number.isSafeInteger(op.run) && op.run > 0 && Number.isSafeInteger(op.dueAt) &&
            (op.trigger === "manual" || op.trigger === "schedule") && (member.jobs || []).some((job) =>
                job.on && job.automationId === op.automationId && job.prompt === request.brief));
    }

    async function authorize(request, phase, verifyWork) {
        const member = owner(request);
        const op = request.operation;
        if (!member || !request.origin || typeof request.origin.key !== "string" || !request.origin.key.trim() ||
            typeof request.brief !== "string" || !request.brief.trim()) return false;
        if (request.origin.kind === "scheduled") {
            if (request.role || request.permissions || request.directory || request.task || request.budget || !op || !op.routineId || !camp.routines ||
                !request.source || !request.source.account || !request.capabilityVersion || request.source.version !== request.capabilityVersion ||
                !Array.isArray(request.source.capabilities) || !request.source.capabilities.length ||
                !await camp.routines.authorize(routineRequest(request), verifyWork)) return false;
            if (member.preset === "scout" && !request.source.capabilities.every((cap) => cap === "inbox" || cap === "calendar")) return false;
            if (op.mode === "prompt") return Boolean(owner(request));
            if (op.mode !== "deterministic" || ["engineering", "cloud"].includes(op.routineId)) return false;
            if (member.preset === "scout" && ["scout-brief", "scout-watch"].includes(op.routineId))
                return Boolean(camp.scoutRoutines && typeof camp.scoutRoutines.run === "function" && owner(request));
            const handler = handlers[op.routineId];
            return Boolean(handler && typeof handler.execute === "function" && await handler.authorize(request, phase) === true && owner(request));
        }
        if (!["direct", "leader"].includes(request.origin.kind) || request.source || request.capabilityVersion) return false;
        if (request.role || op && op.mode === "cloud") {
            const cloud = op && op.mode === "cloud";
            const handler = handlers[cloud ? "cloud" : "engineering"];
            if (member.preset !== "rivet" || !request.parentWorkId || !handler || !withinBudget(request)) return false;
            if (cloud && typeof handler.execute !== "function") return false;
            if (!cloud && (op && op.mode !== "local" || !localWorker(request))) return false;
            return await handler.authorize(request, phase) === true && Boolean(owner(request));
        }
        if (request.directory || request.permissions || request.budget || request.task) return false;
        return !op || op.mode === "automation" && savedAutomation(request);
    }

    function blocked(reason) {
        // A paused or unavailable recurring run can retry the same origin.
        const key = JSON.stringify([roster.scope(), reason]);
        if (key !== notice) Toast.Info(reason);
        notice = key;
        return { action: "blocked", reason };
    }

    async function get(ref) {
        const scope = roster.scope();
        if (!ref || !ref.id || ref.scope && ref.scope !== scope || disposed) return;
        const work = await camp.dispatch.get({ id: ref.id, scope });
        if (work && work.scope === scope && roster.scope() === scope && work.id === ref.id) return work;
    }

    async function current(ref, unbound) {
        const work = await get(ref);
        if (!work || !work.attemptId || !unbound && !work.childSessionId || ref.attemptId !== work.attemptId || ref.childSessionId !== work.childSessionId) throw new Error("This Camp job changed. Refresh its card.");
        return work;
    }

    async function command(name, ref) {
        const work = await current(ref, name === "retry");
        if (name !== "cancel" && !owner(work)) return blocked("This teammate is unavailable. Reconnect and try again.");
        return camp.dispatch[name]({ ...ref, scope: work.scope });
    }

    async function readResult(ref) {
        const work = await current(ref);
        if (work.state !== "done" || !work.result || !work.result.verified) return null;
        const answer = await camp.dispatch.readResult({ ...ref, scope: work.scope });
        if (!answer || answer.messageId !== work.result.messageId || !answer.text || work.scope !== roster.scope()) return null;
        return { messageId: answer.messageId, text: answer.text };
    }

    async function admit(input) {
        const request = Object.assign({}, input);
        if (!request.brief && request.task) request.brief = typeof request.task === "string" ? request.task : request.task.brief;
        if (!camp.dispatch) return blocked("Reconnect to Camp to start this job on the board.");
        if (!await authorize(request, "admit")) {
            if (request.role || request.operation?.mode === "cloud") return blocked("Check the engineering target, approval, file access and budget before starting.");
            if (request.operation) return blocked("Check that this routine is enabled, connected and authorized for its sources.");
            return blocked("Choose a ready teammate and a task for this workspace.");
        }
        if (request.parentWorkId) {
            const parent = await get({ scope: request.scope, id: request.parentWorkId });
            if (!parent || !parent.childSessionId || parent.state === "interrupted" || parent.state === "failed" ||
                (request.role || request.operation?.mode === "cloud") && parent.ownerSessionId !== request.ownerSessionId) return blocked("Open the active parent job before delegating this work.");
        }
        if (!request.role && !request.operation && !request.parentWorkId) {
            const outcome = await decide(request);
            if (outcome.action !== "start") return outcome;
        }
        if (!owner(request)) return blocked("The team changed. Refresh this request.");
        let work;
        try { work = await camp.dispatch.admit(request); }
        catch (error) { return blocked(error.message || "Camp could not start this job. Check its board card."); }
        if (!work || !work.id || !work.attemptId || !work.childSessionId || work.scope && work.scope !== request.scope || roster.scope() !== request.scope) return blocked("Camp could not confirm a linked child. Check the board before retrying.");
        notice = undefined;
        return reference(work);
    }

    async function decide(request) {
        if (!camp.decisions) return blocked("Reconnect to Camp to review this request.");
        const result = await camp.decisions.route({ intent: "new", memberId: request.memberId, brief: request.brief });
        if (result.action === "start") return result;
        if (request.scope !== roster.scope()) return blocked("The team changed. Refresh this request.");
        if (result.action === "ask") return { action: "ask", question: result.question, choices: result.choices.map((item) => ({ id: item.id, title: item.title || "", question: item.question?.text || "" })) };
        if (result.action === "blocked") return blocked(result.reason);
        const work = result.work;
        if (!work || work.scope !== request.scope || work.ownerSessionId !== request.ownerSessionId) return blocked("Choose a job for this teammate on the board.");
        if (result.action === "resume" && !work.question) {
            const resumed = await command("resume", { ...reference(work), brief: request.brief, key: request.origin.key });
            return resumed && resumed.childSessionId ? reference(resumed) : blocked("Open this job to check its current state.");
        }
        if (result.action === "review" && work.question) task.spawn(() => camp.decisions.open(work));
        return { ...reference(work), action: result.action, question: work.question?.text || "", result: work.result?.summary || "" };
    }

    // Native Run now and older custom schedules arrive as durable automation
    // messages. Never treat one as a registered source routine or accept its
    // prompt unless the enabled automation still belongs to this member.
    async function direct(input) {
        const scope = roster.scope();
        const ownerSessionId = input.ownerSessionId;
        const request = { scope, memberId: input.memberId, ownerSessionId, brief: input.brief };
        const member = owner(request);
        if (!member || !input.key || typeof input.brief !== "string" || !input.brief.trim()) return blocked("This teammate is unavailable. Refresh the team and try again.");
        if (input.automation) {
            const run = input.automation;
            const key = JSON.stringify(["automation", ownerSessionId, run.id, run.trigger, run.trigger === "manual" ? run.run : run.dueAt]);
            const operation = { mode: "automation", automationId: run.id, trigger: run.trigger, run: run.run, dueAt: run.dueAt };
            return admit({ ...request, origin: { kind: "direct", key }, operation });
        }
        if (/^(hi|hello|hey|good (morning|evening)|thanks?( you)?|thank you|ok(ay)?|who are you|who manages engineering|what can you do|how are you)[\s!?.]*$/i.test(input.brief.trim())) return { action: "chat" };
        const greeting = input.brief.trim().match(/^(?:hi|hello|hey|good morning|good evening),?\s+(.+?)[\s!?.]*$/i);
        if (greeting && member.name && greeting[1].toLowerCase() === member.name.toLowerCase()) return { action: "chat" };
        const key = JSON.stringify(["direct", ownerSessionId, input.key]);
        return admit({ ...request, origin: { kind: "direct", key } });
    }

    // An adapter is allowed to start only after the actual work and attempt
    // match. It must call authorizeBatch immediately before every source read.
    // Never repeat a launch whose acknowledgement may have been lost.
    async function execute(request, ref) {
        const mode = request.operation?.mode;
        if (mode !== "deterministic" && mode !== "cloud") throw new Error("No local execution adapter for this operation");
        if (mode === "deterministic") request = routineRequest(request);
        const receipt = { id: ref.id, attemptId: ref.attemptId, childSessionId: ref.childSessionId };
        const scout = mode === "deterministic" && ["scout-brief", "scout-watch"].includes(request.operation.routineId) &&
            owner(request)?.preset === "scout" && camp.scoutRoutines;
        const active = async () => {
            const work = await current(ref);
            return work.scope === request.scope && work.memberId === request.memberId && work.ownerSessionId === request.ownerSessionId &&
                work.origin.kind === request.origin.kind && work.origin.key === request.origin.key && (work.state === "queued" || work.state === "running");
        };
        // Scout's Google check can take long enough for the user to cancel.
        const authorizeBatch = async () => await active() && await authorize(request, "batch", scout ? active : undefined);
        if (!await authorizeBatch()) throw new Error("Camp job access changed before execution");
        // Dispatch owns durable delivery. An RPC event can reach several
        // windows at once, so only one window starts the adapter.
        const key = JSON.stringify([receipt.id, receipt.attemptId, receipt.childSessionId]);
        const recent = claims.Get();
        if (recent.includes(key)) return null;
        claims.Set(recent.slice(-255).concat(key));
        const handler = handlers[mode === "cloud" ? "cloud" : request.operation.routineId];
        const report = scout ? await scout.run(request, receipt, authorizeBatch) : await handler.execute(request, receipt, authorizeBatch);
        // A native report acknowledges delivery. Only dispatch's correlated
        // execution and saved answer/file evidence can complete a work record.
        return { receipt, report };
    }

    camp.jobs = {
        register, admit, authorize, direct, execute, get, readResult,
        linkRemote: (ref) => command("linkRemote", ref),
        cancel: (ref) => command("cancel", ref),
        resume: (ref) => command("resume", ref),
        retry: (ref) => command("retry", ref),
    };
    return camp.jobs;
}

// A round trip through desktop RPC may reorder object keys. Preserve the
// routine service's source representation for authorization and every batch.
function routineRequest(request) {
    const source = request.source;
    return { ...request, source: { account: source.account, version: source.version, capabilities: source.capabilities } };
}

function reference(work) {
    return { id: work.id, attemptId: work.attemptId, childSessionId: work.childSessionId || null, state: work.state || null };
}

// The registered adapter matches these claims to its persisted approval and
// run count. Reject expired, malformed or over-budget claims at every gate.
function withinBudget(request) {
    const { budget, operation } = request;
    if (!budget || budget.approved !== true || budget.allowPaid !== undefined && typeof budget.allowPaid !== "boolean") return false;
    if (budget.expiresAt !== undefined && (!Number.isFinite(budget.expiresAt) || budget.expiresAt <= Date.now())) return false;
    const run = operation?.run;
    const limit = budget.maxWorkerRuns;
    if (run !== undefined || limit !== undefined) {
        if (!Number.isSafeInteger(run) || run < 1) return false;
        if (limit !== undefined && (!Number.isSafeInteger(limit) || run > limit)) return false;
    }
    return [operation?.approvalId, operation?.taskId].every((id) => id === undefined || typeof id === "string" && id.trim());
}

function localWorker(request) {
    const operation = request.operation;
    if (!operation || operation.mode !== "local" || !operation.approvalId || !operation.taskId ||
        !operation.run || !request.budget.maxWorkerRuns || typeof request.budget.allowPaid !== "boolean") return false;
    const permissions = request.permissions;
    if (!["worker", "reviewer"].includes(request.role) || !request.task || typeof request.directory !== "string" ||
        !request.directory.startsWith("/") || request.directory === "/" || request.directory.split("/").includes("..") || !permissions ||
        !Array.isArray(permissions.read) || !Array.isArray(permissions.write) || Object.keys(permissions).some((key) => key !== "read" && key !== "write") ||
        request.role === "reviewer" && permissions.write.length) return false;
    // Only explicit worktree-relative paths. The registered adapter validates
    // the real paths against its native grant, including symlink boundaries.
    return permissions.read.concat(permissions.write).every((path) =>
        typeof path === "string" && path && !/[\\:*?\[\]{}\x00-\x1f]/.test(path) && path.split("/").every((part) => part && part !== "." && part !== ".." && part !== "~"));
}

module.exports = { install };

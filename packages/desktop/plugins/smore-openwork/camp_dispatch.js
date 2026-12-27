// The desktop supplies live policy and the projection of one linked session.
// Durable reservations, inbox IDs and work state belong to the server plugin.
const team = require("./camp_team");
const local = { server: "local", timeout: 15 };
const freeOnly = "The selected model is not confirmed free. Check this job’s budget.";
const unavailable = "Camp could not reach the work board. Reconnect and retry.";

function install(camp) {
    const Server = camp.ctx.GetService("Server");
    const roster = camp.team.roster;
    const leaders = camp.ctx.GetService("Store").Value("camp-leaders", {});
    const changed = camp.ctx.CreateSignal();
    let disposed = false;
    function current(scope) {
        const value = roster.read();
        return !disposed && Server.IsLocal() && Server.IsLive() && value.available && value.scope === scope;
    }
    async function call(method, input) {
        const scope = roster.scope();
        if (input && input.scope && input.scope !== scope || !current(scope)) throw new Error(unavailable);
        const rootSessionID = leaders.Get()[scope];
        const directory = rootSessionID && camp.leaderDirectory?.(scope, rootSessionID);
        if (!directory) throw new Error(unavailable);
        const result = await Server.RpcAsync("camp-dispatch", method, Object.assign({}, input, { scope, rootSessionID }), { ...local, directory });
        if (directory !== camp.leaderDirectory(scope, rootSessionID)) throw new Error(unavailable);
        const output = result && result.ok && result.json && result.json.output;
        if (!output || !current(scope)) throw new Error(unavailable);
        if (output.error) throw new Error(output.error);
        return output.value;
    }
    async function authorize(request, phase, model) {
        const scope = request.scope;
        const member = roster.read().members.find((m) => m.id === request.memberId);
        const saved = roster.team().members.find((m) => m.id === request.memberId);
        if (!current(scope) || !Server.CanWrite() || !leaders.Get()[scope] || !member || !member.ready || !saved || !member.directory ||
            member.sessionId !== request.ownerSessionId || saved.sessionId !== member.sessionId) return null;
        const native = ["deterministic", "cloud"].includes(request.operation?.mode);
        if (!native && (!model || camp.models.cannotRun(model.providerID, model.id))) return null;
        if (!native && request.budget && request.budget.allowPaid !== true) {
            const models = camp.ctx.GetService("Models").List();
            if (!models.some((entry) => entry.providerId === model.providerID && entry.modelId === model.id && entry.free === true))
                throw new Error(freeOnly);
        }
        if (request.operation || request.role || request.source || request.parentWorkId || request.permissions || request.budget ||
            request.task || request.directory || request.origin.kind === "scheduled") {
            if (!camp.jobs || !await camp.jobs.authorize(request, phase)) return null;
        }
        if (!current(scope) || !roster.read().members.some((m) => m.id === member.id &&
            m.ready && m.sessionId === member.sessionId && m.directory === member.directory)) return null;
        return { agent: team.agentId(saved), directory: member.directory };
    }
    async function respond(event) {
        const data = event.data;
        if (!data || disposed || event.serverId && event.serverId !== "local") return;
        const { method, input, requestID } = data;
        const scope = method === "direct" ? roster.scope() : input.request ? input.request.scope : input.scope;
        if (scope !== roster.scope()) return;
        const answer = { requestID };
        try {
            if (method === "authorize") answer.value = await authorize(input.request, input.phase, input.model);
            if (method === "history") answer.value = await history(Server, input);
            if (method === "direct" && camp.jobs) answer.value = await camp.jobs.direct(input);
            if (method === "execute" && camp.jobs) {
                const result = await camp.jobs.execute(input.request, input.receipt);
                if (!result) return; // A different desktop window owns the reply.
                const report = result.report;
                // Keep provider content inside the authorized native adapter.
                // Its status is not a verified assistant message.
                answer.value = { receipt: result.receipt };
                if (!report || report.blocked || report.stale)
                    answer.value.error = report?.reason || "The source check was blocked or incomplete.";
                else answer.value.summary = String(report.summary || "Native run submitted. Check the original run for evidence.").slice(0, 500);
            }
            if (method === "result") {
                const path = "/api/session/" + Server.EncodeUri(input.childSessionId) + "/message/" + Server.EncodeUri(input.messageId);
                const result = await Server.RequestAsync("GET", path, null, local);
                const message = result.ok && result.json?.data;
                if (message && message.type === "assistant" && message.id === input.messageId && message.agent === input.agent &&
                    message.finish === "stop" && !message.error && message.time.completed)
                    answer.value = { messageId: message.id, text: textOf(message) };
            }
            if (!current(scope) || !answer.value) answer.error = "Check this teammate’s access, model and current Camp before retrying.";
        } catch (error) { answer.error = error.message === freeOnly ? freeOnly : unavailable; }
        const directory = event.directory || data.directory;
        await Server.RpcAsync("camp-dispatch", "reply", answer, directory ? Object.assign({}, local, { directory }) : local);
    }
    const api = {
        changed, authorize,
        get: (ref) => call("get", ref),
        list: (query) => call("list", query),
        admit: (request) => call("admit", request),
        retry: (ref) => call("retry", ref),
        resume: (ref) => call("resume", ref),
        cancel: (ref) => call("cancel", ref),
        linkRemote: (ref) => call("linkRemote", ref),
        readResult: (ref) => call("readResult", ref),
        sync: (childSessionId) => call("sync", { childSessionId }),
        recover: () => call("recover"),
    };
    camp.dispatch = api;
    Server.OnEvent("rpc.camp-dispatch.request").Connect((event) => task.spawn(() => respond(event)));
    Server.OnEvent("rpc.camp-dispatch.changed").Connect((event) => {
        if (event.data.scope !== roster.scope()) return;
        changed.Fire(event.data.id);
        if (camp.work) task.spawn(() => camp.work.refresh());
    });
    const running = new Map();
    function observe(event) {
        const { scope, childSessionId } = event.data;
        if (!current(scope)) return;
        if (running.has(childSessionId)) { running.set(childSessionId, "again"); return; }
        running.set(childSessionId, "sync");
        task.spawn(async () => {
            try {
                do {
                    running.set(childSessionId, "sync");
                    await api.sync(childSessionId);
                } while (running.get(childSessionId) === "again" && current(scope));
            } catch (_error) { changed.Fire(); }
            finally { running.delete(childSessionId); }
        });
    }
    Server.OnEvent("rpc.camp-dispatch.observe").Connect(observe);
    function recover() {
        if (current(roster.scope())) task.spawn(() => api.recover().catch(() => changed.Fire()));
    }
    Server.Connected.Connect((up) => { if (up) recover(); });
    Server.OnEvent("plugin.updated").Connect(recover);
    camp.ctx.Disposing.Connect(() => { disposed = true; });
    task.defer(recover);
    return api;
}

async function history(Server, input) {
    const id = input.childSessionId;
    const path = "/api/session/" + Server.EncodeUri(id);
    async function read(suffix) {
        const answer = await Server.RequestAsync("GET", path + suffix, null, local);
        if (!answer.ok || !Array.isArray(answer.json?.data)) throw new Error(unavailable);
        return answer.json;
    }
    if (input.formsOnly) {
        const forms = await read("/form");
        const questions = forms.data.filter((q) => q.sessionID === id && q.metadata?.campWorkId === input.workId &&
            q.metadata?.campAttemptId === input.attemptId && q.id && q.title)
            .map((q) => ({ id: q.id, text: q.title, kind: "form" }));
        return { delivered: false, questions };
    }
    const [forms, permissions] = await Promise.all([read("/form"), read("/permission")]);
    const questions = forms.data.filter((q) => q.sessionID === id).map((q) => ({ id: q.id, text: q.title, kind: "form" }))
        .concat(permissions.data.filter((q) => q.sessionID === id).map((q) => ({ id: q.id, text: q.message || q.action, kind: "permission" })));
    const state = { delivered: false, questions };
    if (input.repairStart) {
        const log = await Server.RequestAsync("GET", "/api/experimental/session/" + Server.EncodeUri(id) + "/log", null, local);
        if (log.ok && log.text) {
            for (const line of log.text.split(/\r?\n/)) {
                if (!line.startsWith("data:")) continue;
                const event = JSON.parse(line.slice(5));
                if (event.data?.sessionID !== id) continue;
                if (event.type === "session.execution.started") state.start = event;
                if (event.type === "session.inbox.delivered" && event.data.inboxID === input.messageId) break;
            }
        }
    }
    // Default installations keep the projected messages even when the raw
    // session log is disabled. Read through the first terminal for this inbox
    // item only. Never pick the last assistant reply in the conversation.
    let cursor = "";
    let answer = null;
    do {
        const page = await read("/message?limit=100&" + (cursor ? "cursor=" + Server.EncodeUri(cursor) : "order=asc"));
        for (const message of page.data) {
            if (!state.delivered) {
                if (message.id === input.messageId && message.type === "user" && message.metadata?.campAttemptId === input.attemptId) state.delivered = true;
                continue;
            }
            if (message.type === "user" || message.type === "synthetic") return state;
            if (message.type === "assistant") answer = message;
            if (message.type !== "idle") continue;
            // Core projects an execution terminal as msg_<event suffix> with
            // the exact outcome and timestamp. A status/idle signal has none.
            if (!["succeeded", "failed", "interrupted"].includes(message.outcome) || !message.id.startsWith("msg_")) return state;
            state.terminal = { type: "session.execution." + message.outcome, id: "evt_" + message.id.slice(4), created: message.time.created, data: { sessionID: id } };
            if (message.outcome !== "succeeded" || !answer || answer.agent !== input.agent ||
                answer.finish !== "stop" || answer.error || !answer.time.completed || answer.time.completed > message.time.created) return state;
            const summary = textOf(answer).slice(0, 2000);
            const file = answer.snapshot?.files?.find((name) => name && !name.startsWith("/") && !name.split(/[\\/]/).includes(".."));
            if (file || summary) state.result = Object.assign({ verified: true, messageId: answer.id, summary },
                file ? { kind: "file", path: file } : { kind: "answer" });
            return state;
        }
        cursor = page.cursor?.next;
    } while (cursor);
    return state;
}

function textOf(message) {
    return message.content.filter((part) => part.type === "text").map((part) => part.text).join("\n").trim();
}

module.exports = { install };

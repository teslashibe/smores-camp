// The model can ask Camp to open a request. Only a choice in the native UI
// reaches the original session's one-shot reply endpoint.
function install(camp) {
    if (camp.forced) return;
    const ctx = camp.ctx;
    const Server = ctx.GetService("Server");
    const Dialog = ctx.GetService("Dialog");
    const Toast = ctx.GetService("Toast");
    const leaders = ctx.GetService("Store").Value("camp-leaders", {});
    const changed = ctx.CreateSignal();
    const local = { server: "local", timeout: 15 };
    const pending = new Set();
    let disposed = false;

    function current(scope) {
        return !disposed && Server.IsLocal() && Server.IsLive() && camp.team.roster.isCurrent(scope);
    }

    async function rpc(method, input, directory) {
        const scope = camp.team.roster.scope();
        const rootSessionID = leaders.Get()[scope];
        if (!rootSessionID || !current(scope) || input.scope && input.scope !== scope || input.rootSessionID && input.rootSessionID !== rootSessionID) return;
        const leader = camp.leaderDirectory?.(scope, rootSessionID);
        if (!leader) return;
        const options = Object.assign({ directory: directory || leader }, local);
        const reply = await Server.RpcAsync("camp-decisions", method, Object.assign({}, input, { scope, rootSessionID }), options);
        if (current(scope) && leaders.Get()[scope] === rootSessionID && camp.leaderDirectory(scope, rootSessionID) === leader && reply && reply.ok && reply.json) return reply.json.output;
    }

    async function route(input) {
        return await rpc("route", input) || { action: "blocked", reason: "Camp work is unavailable. Reconnect and try again." };
    }

    async function inspect(ref, directory) {
        const value = await rpc("inspect", ref, directory);
        if (!value || !value.version || !["form", "permission"].includes(value.kind) || value.scope !== ref.scope ||
            value.workId !== ref.workId || value.attemptId !== ref.attemptId || value.childSessionId !== ref.childSessionId ||
            value.questionId !== ref.questionId || !Server.CanWrite()) return;
        const path = "/api/session/" + Server.EncodeUri(value.childSessionId) + "/" + value.kind + "/" + Server.EncodeUri(value.questionId);
        const response = await Server.RequestAsync("GET", path, null, local);
        const request = response && response.ok && response.json && response.json.data;
        if (!request || request.sessionID !== ref.childSessionId || request.id !== ref.questionId || !current(ref.scope)) return;
        if (value.kind === "form" && (!request.state || request.state.status !== "pending")) return;
        const expiry = request.metadata && request.metadata.expiresAt;
        if (expiry != null && (!Number.isFinite(expiry) || expiry <= Date.now())) return;
        const roster = camp.team.roster.read();
        const member = roster.members.find((m) => m.id === value.memberId && m.sessionId === value.ownerSessionId);
        if (!roster.available || roster.scope !== ref.scope || !member || !member.ready) return;
        return { value, request, path, member: member.name };
    }

    async function choose(item) {
        const request = item.request;
        const advice = [item.value.recommendation, item.value.consequence].join("\n");
        if (item.value.kind === "permission") {
            if (!request.action || !Array.isArray(request.resources)) return;
            const decision = await Dialog.SelectAsync({
                title: "Review " + item.member + "’s request",
                body: [request.action, ...request.resources, advice].join("\n"),
                options: [{ value: "reject", label: "Decline" }, { value: "once", label: "Allow once" }],
            });
            if (decision === "once" || decision === "reject") return { decision };
            return;
        }
        // Complex forms keep all their original validation, dependencies and fields.
        const field = request.fields && request.fields.length === 1 && request.fields[0];
        if (!field || field.hidden || field.when || field.type !== "string") {
            const tab = ctx.GetService("Tabs").Open({ server: "local", sessionId: item.value.childSessionId });
            const tool = request.metadata && request.metadata.tool;
            if (tab && tool && tool.messageID) ctx.GetService("Timeline").ScrollToMessage(item.value.childSessionId, tool.messageID);
            Toast.Info(request.title, advice);
            return;
        }
        const spec = { title: request.title, body: [field.title, field.description, advice].filter(Boolean).join("\n") };
        const options = field.options || [];
        if (options.length) {
            const choices = options.map((option, index) => Object.assign({}, option, { value: String(index) }));
            if (field.custom) choices.push({ value: "custom", label: "Type an answer" });
            const picked = await Dialog.SelectAsync(Object.assign({}, spec, { options: choices }));
            if (picked == null) return;
            if (picked !== "custom") {
                const option = options[Number(picked)];
                if (option) return { answer: { [field.key]: option.value } };
                return;
            }
            if (!field.custom) return;
        }
        const answer = await Dialog.PromptAsync(spec);
        if (typeof answer === "string") return { answer: { [field.key]: answer } };
    }

    async function refresh(ref) {
        if (!current(ref.scope)) return false;
        if (camp.dispatch && camp.dispatch.sync) await camp.dispatch.sync(ref.childSessionId).catch(() => null);
        if (!current(ref.scope)) return false;
        changed.Fire();
        Toast.Info("This request is no longer available. Check the latest job status.");
        return false;
    }

    async function open(work, directory) {
        const ref = {
            scope: work.scope || camp.team.roster.scope(),
            workId: work.workId || work.id,
            attemptId: work.attemptId,
            childSessionId: work.childSessionId,
            questionId: work.questionId || work.question && work.question.id,
        };
        if (!current(ref.scope) || work.rootSessionID && work.rootSessionID !== leaders.Get()[ref.scope]) return false;
        const key = JSON.stringify(ref);
        if (pending.has(key)) return false;
        pending.add(key);
        try {
            const item = await inspect(ref, directory);
            if (!item || work.version && work.version !== item.value.version) return refresh(ref);
            const answer = await choose(item);
            if (!answer) return false;
            // Another device may already have answered. Recheck the live grant,
            // attempt, complete request and policy after the dialog closes.
            const fresh = await inspect(ref, directory);
            if (!fresh || fresh.value.version !== item.value.version || JSON.stringify(fresh.request) !== JSON.stringify(item.request) ||
                !Server.CanWrite() || !current(ref.scope)) return refresh(ref);
            const result = await Server.RequestAsync("POST", fresh.path + "/reply", answer, local);
            if (!current(ref.scope)) return false;
            if (!result || !result.ok) return refresh(ref);
            changed.Fire();
            if(fresh.value.kind==="form"&&answer.answer?.next==="review"&&fresh.request.metadata?.pennyBusiness&&typeof camp.pennyReview?.openLinked==="function"){
                const metadata=fresh.request.metadata;
                await camp.pennyReview.openLinked({scope:ref.scope,businessId:metadata.pennyBusiness,issueKey:metadata.pennyIssue,fingerprint:metadata.fingerprint,workId:ref.workId,attemptId:ref.attemptId,childSessionId:ref.childSessionId,questionId:ref.questionId,memberId:fresh.value.memberId,ownerSessionId:fresh.value.ownerSessionId}).catch(()=>Toast.Info("The answer was saved, reopen Penny’s linked review to inspect the item"));
            }
            return true;
        } catch (_) {
            if (current(ref.scope)) return refresh(ref);
            return false;
        } finally {
            pending.delete(key);
        }
    }

    Server.OnEvent("rpc.camp-decisions.review").Connect((event) => {
        if (event.serverId && event.serverId !== "local" || !event.data) return;
        task.spawn(() => open(event.data, event.directory));
    });
    ctx.Disposing.Connect(() => { disposed = true; });
    camp.decisions = { route, open, changed };
    return camp.decisions;
}

module.exports = { install };

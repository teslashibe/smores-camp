// Show the current board record under the leader turn that dispatched it.
// Reading the projection never prompts a model or copies a worker transcript.
const ui = require("@opencode/ui");
const kit = require("./kit");

function assignment(work, root, team) {
    if (!root || work.scope !== root.scope || work.origin?.kind !== "leader" || work.parentWorkId) return;
    const member = team.find((m) => m.id === work.memberId && m.sessionId && m.sessionId === work.ownerSessionId);
    if (!member) return;
    let key;
    try { key = JSON.parse(work.origin.key); } catch (_) { return; }
    if (!Array.isArray(key) || key.length !== 3 || key[0] !== root.id || !key.every((part) => typeof part === "string" && part)) return;
    return { work, member, message: key[1] };
}

// A dispatch can happen on any assistant step. Rune anchors the footer to
// the first assistant step after the user prompt, even after more steps arrive.
function anchors(messages, wanted) {
    const map = new Map();
    let first;
    let prompt = false;
    for (const message of messages) {
        if (message.type === "user" || message.type === "note") {
            prompt = true;
            first = null;
        } else if (message.type === "assistant" && prompt) {
            first = first || message.id;
            if (wanted.has(message.id)) map.set(message.id, first);
        }
    }
    return map;
}

function report(work) {
    if (work.state === "needs-user") return ["Needs you", work.question?.text || "Open the task to review the request", false];
    if (work.state === "failed") return ["Failed", work.error || "Open the task for details", false];
    if (work.state === "interrupted") return ["Stopped", work.error || work.title, false];
    if (work.state === "done" && work.result?.verified && work.result.messageId) {
        return ["Replied", work.result.summary || "Open the result to review the work", true];
    }
    if (work.state === "done") return ["Check result", "The task ended without a verified reply", false];
    if (work.state === "verifying") return ["Checking", work.report || work.title, false];
    return [work.state === "queued" ? "Queued" : "Working", work.title, false];
}

// Keep the opening finding. Further sections, code and source details
// belong in the task, which the user can open from this card.
function preview(content) {
    const text = String(content || "").trim();
    const body = text.replace(/^#{1,6}[ \t]+[^\n]*\n+/g, "").trim() || text;
    const lead = body.split(/\n\s*(?:#{1,6}[ \t]+|`{3}|~{3})/)[0];
    const plain = lead.replace(/^#{1,6}[ \t]+/, "").replace(/\*\*|`/g, "").replace(/\s+/g, " ").trim();
    if (plain.length <= 260) return plain;
    const cut = plain.slice(0, 257);
    const space = cut.lastIndexOf(" ");
    return (space > 180 ? cut.slice(0, space) : cut) + "…";
}

function install(camp) {
    const ctx = camp.ctx;
    const Server = ctx.GetService("Server");
    const leaders = ctx.GetService("Store").Value("camp-leaders", {});
    const changed = ctx.CreateSignal();
    let state = { phase: "idle" };
    function root() {
        const scope = camp.team.roster.scope();
        const id = leaders.Get()[scope];
        if (!id || !Server.IsLive() || !Server.IsLocal() || !camp.leaderDirectory?.(scope, id)) return;
        return { id, scope };
    }
    function assignments(bound) {
        const board = camp.work.read();
        if (!board.available) return [];
        const team = camp.team.read().members;
        return board.items.map((item) => assignment(item, bound, team)).filter(Boolean);
    }
    async function refresh() {
        if (state.phase === "disposed") return;
        const bound = root();
        const items = bound && assignments(bound);
        if (!items?.length) {
            if (state.phase !== "idle") { state = { phase: "idle" }; changed.Fire(); }
            return;
        }
        const wanted = new Set(items.map((a) => a.message));
        const key = JSON.stringify([bound.scope, bound.id, Array.from(wanted).sort()]);
        if (state.key === key) return;
        const pending = { phase: "loading", key };
        state = pending;
        try {
            const messages = [];
            let cursor = "";
            // Search only the bound leader, stopping at the prompt before
            // the oldest loaded assignment. Retain IDs only, never chat text.
            const remaining = new Set(wanted);
            do {
                const query = cursor ? "cursor=" + Server.EncodeUri(cursor) : "order=desc";
                const path = "/api/session/" + Server.EncodeUri(bound.id) + "/message?limit=100&" + query;
                const res = await Server.RequestAsync("GET", path, null, { server: "local", timeout: 10 });
                if (state !== pending) return;
                if (!res?.ok || !Array.isArray(res.json?.data)) throw new Error("Leader unavailable");
                for (const { id, type } of res.json.data) {
                    messages.push({ id, type });
                    remaining.delete(id);
                }
                const next = res.json.cursor?.next;
                if (!next || next === cursor || !res.json.data.length) break;
                cursor = next;
            } while (messages.length < 1000 && (remaining.size || anchors(messages.slice().reverse(), wanted).size < wanted.size));
            if (state !== pending) return;
            const byMessage = anchors(messages.reverse(), wanted);
            state = { phase: "ready", key, bound, byMessage };
            changed.Fire();
        } catch (_) {
            if (state === pending) { state = { phase: "idle" }; changed.Fire(); }
        }
    }
    camp.work.changed.Connect(() => task.spawn(refresh));
    ctx.Disposing.Connect(() => { state = { phase: "disposed" }; });
    ctx.AddSlot({ id: "camp-reports", at: "session.message.footer", render(view, props) {
        if (!props.completed || !props.sessionId || !props.messageId) return null;
        changed.Version();
        if (state.phase !== "ready" || props.sessionId !== state.bound.id || !Array.from(state.byMessage.values()).includes(props.messageId)) return null;
        const bound = root();
        if (!bound || bound.scope !== state.bound.scope || bound.id !== state.bound.id) return null;
        const rows = assignments(bound).filter((a) => state.byMessage.get(a.message) === props.messageId);
        if (!rows.length) return null;
        kit.begin(view);
        return ui.col({ gap: 8, w: "full" }, rows.map(({ member, work }) => {
            const [label, content, result] = report(work);
            const summary = preview(content);
            const { id, attemptId, childSessionId, lastSequence } = work;
            const open = view.Handler(() => {
                const live = root();
                if (!live || live.scope !== bound.scope || live.id !== bound.id) return;
                const row = assignments(live).find((a) => a.work.id === id);
                if (row && row.work.attemptId === attemptId && row.work.childSessionId === childSessionId &&
                    row.work.lastSequence === lastSequence) task.spawn(() => camp.work.open(id, result));
            });
            return kit.card({ kind: "saved", key: work.id }, [
                ui.row({ gap: 8, align: "center", justify: "between", w: "full" }, [
                    kit.text("Latest from " + member.name + " · " + label, "bodyMedium", "text-strong", { shrink: true, truncate: true }),
                    work.childSessionId ? kit.button({ text: result ? "Open result" : "Open task", variant: "ghost", onPress: open }) : null,
                ]),
                kit.text(summary, "body", "text-muted", { wrap: true }),
            ]);
        }));
    } });
}
module.exports = { install, anchors, assignment, report, preview };

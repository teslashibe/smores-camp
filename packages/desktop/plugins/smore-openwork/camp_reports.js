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

// Work state controls navigation. Headings only affect the presentation of
// evidence. No link, command or permission is ever taken from a reply.
function outcome(work) {
    const [status, content, result] = report(work);
    const raw = String(content || "").trim();
    const heading = result && raw.match(/^#{1,6}[ \t]+([^\n]+)\n/);
    const subject = heading ? heading[1].replace(/^(?:investigation|report|finding)\s*:\s*/i, "") : "";
    const first = (subject || work.title || "").split(/\n|[.!?]\s|\s[—–]\s/)[0].replace(/\*\*|`/g, "").trim().replace(/[.:]+$/, "");
    let title = first.charAt(0).toUpperCase() + first.slice(1);
    if (title.length > 84) title = title.slice(0, 80).replace(/\s+\S*$/, "") + "…";
    let summary = preview(raw);
    const cause = result && /^Likely cause:\s+/i.test(summary);
    const note = result && /^Blocked:\s+/i.test(summary);
    const file = result && work.result.kind === "file";
    const label = note ? "Blocked" : cause ? "Likely cause" : file ? "File ready" : result ? "Reply" : status;
    const tone = note || ["needs-user", "failed", "interrupted"].includes(work.state) ? "warn"
        : file ? "success" : result && !cause ? "neutral" : "wait";
    if (cause || note) summary = summary.replace(/^(?:Blocked|Likely cause):\s+/i, "");
    // Only a known, local settings path can offer native navigation.
    const sidebar = result && /\bSettings\s*(?:→|>)\s*General\s*(?:→|>)\s*Sessions in the sidebar\b/i.test(raw);
    const decision = work.state === "needs-user";
    const action = decision ? (work.question?.kind === "permission" ? "Review request" : "Answer question")
        : work.state === "failed" ? "View error" : file ? "Open file" : note ? "View blocker"
        : result ? (heading ? "Read report" : "View reply") : "View task";
    if (!title || title === summary) title = "";
    return { title, label, tone, summary, sidebar, action, result };
}

function sidebarSetting(view, layout, id, current) {
    const visible = layout.SessionsSidebar() === true;
    const compact = layout.Narrow();
    const info = ui.row({ align: "center", gap: 10, minW: 0, grow: 1 }, [
        kit.icon("sidebar", 16, "text-muted", { shrink: false }),
        ui.col({ grow: 1, minW: 0 }, [
            kit.text(visible ? "Sessions are visible on this Mac" : "Sessions are hidden on this Mac", "bodyMedium", "text-strong", { wrap: true }),
            kit.text(visible ? "Turn off Sessions in the sidebar to hide them without losing chats" : "Your chats are still saved, no action needed", "meta", "text-muted", { wrap: true }),
        ]),
    ]);
    return ui.frame({ direction: compact ? "col" : "row", align: compact ? "start" : "center", w: "full", minW: 0, gap: 10, px: 12, py: 10, radius: 8, fill: kit.color("tint") }, [
        info, kit.button({ key: id + "-settings", text: "Review settings", variant: "outline", size: "sm",
            onPress: view.Handler(() => { if (current()) layout.OpenSettings("general"); }) }),
    ]);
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
            const info = outcome(work);
            const { id, attemptId, childSessionId, lastSequence } = work;
            function current() {
                const live = root();
                if (state.phase !== "ready" || !live || live.scope !== bound.scope || live.id !== bound.id) return false;
                const row = assignments(live).find((a) => a.work.id === id);
                return Boolean(row && state.byMessage.get(row.message) === props.messageId &&
                    row.work.attemptId === attemptId && row.work.childSessionId === childSessionId &&
                    row.work.lastSequence === lastSequence && row.work.result?.messageId === work.result?.messageId);
            }
            const open = view.Handler(() => {
                if (current()) task.spawn(() => camp.work.open(id, info.result));
            });
            const follow = view.Handler(() => {
                const composer = ctx.GetService("Composer");
                if (!current() || ctx.GetService("Sessions").Routed()?.id !== bound.id || !composer.Quotable()) return;
                // A native, removable quote preserves any draft and never submits it.
                composer.AttachQuote({
                    label: member.name + " · " + info.label,
                    source: "Camp task " + id,
                    text: [info.title, info.summary].filter(Boolean).join(" — "),
                    messageId: props.messageId,
                    focus: true,
                });
            });
            const layout = ctx.GetService("Layout");
            const narrow = layout.Narrow();
            const ask = info.result && (info.title || info.summary);
            return kit.card({ kind: "team", key: id, w: "full", minW: 0, pad: 16, gap: 12 }, [
                ui.row({ gap: 8, align: "center", w: "full", minW: 0 }, [
                    kit.face({ name: member.face, size: 28 }),
                    kit.text(member.name, "bodyMedium", "text-strong", { grow: 1, minW: 0, truncate: true }),
                    kit.badge(info.label, info.tone),
                ]),
                ui.col({ w: "full", minW: 0, gap: 4 }, [
                    info.title ? kit.text(info.title, "aboutTitle", "text-strong", { role: "heading", wrap: true, maxLines: 2 }) : null,
                    kit.text(info.summary, "body", "text-muted", { wrap: true }),
                ]),
                info.sidebar ? sidebarSetting(view, layout, id, current) : null,
                ui.frame({ direction: narrow ? "col" : "row", gap: 8, minW: 0, w: "full" }, [
                    ask ? kit.button({ key: id + "-follow", text: "Follow up", icon: "prompt", variant: "primary", full: narrow, onPress: follow }) : null,
                    childSessionId ? kit.button({ key: id + "-open", text: info.action, iconRight: "arrow-up-right",
                        variant: ask ? "outline" : "primary", full: narrow, onPress: open }) : null,
                ]),
            ]);
        }));
    } });
}
module.exports = { install, anchors, assignment, report, preview, outcome };

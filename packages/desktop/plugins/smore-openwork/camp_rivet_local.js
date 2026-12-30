const ui = require("@opencode/ui");
const kit = require("./kit");
const localModule = require("./rivet_local");

function install(camp) {
    if (camp.forced || !camp.team || !camp.team.roster) return;
    const ctx = camp.ctx;
    const App = ctx.GetService("App");
    const Store = ctx.GetService("Store");
    const Server = ctx.GetService("Server");
    const Dialog = ctx.GetService("Dialog");
    const Workspace = ctx.GetService("Workspace");
    const System = ctx.GetService("System");
    const Toast = ctx.GetService("Toast");
    const Tabs = ctx.GetService("Tabs");
    const leaders = Store.Value("camp-leaders", {});
    const saved = Store.Value("rivet-engineering-tasks", {});
    const changed = ctx.CreateSignal();
    const scope = () => camp.team.roster.scope();
    const local = localModule.create(ctx, { scope });
    const jobs = require("./rivet_engineering_jobs").install(camp, local);
    let selected = null;
    let state = { available: false, reason: "Checking local engineering availability" };
    let busy = false;
    let stopping = false;
    let revision = 0;
    let disposed = false;
    function binding() {
        const current = scope();
        const member = camp.team.read().members.find((member) => member.preset === "rivet");
        return member && leaders.Get()[current] && Server.IsLocal() && Server.IsLive() && Server.CanWrite() ? { scope: current, rootSessionID: leaders.Get()[current], memberId: member.id } : null;
    }
    async function rpc(method, input) {
        const bound = binding();
        if (!bound || typeof Server.RpcAsync !== "function") return { ok: false, available: false, reason: "Connect Rivet and the local Camp service to use engineering" };
        const directory = camp.leaderDirectory?.(bound.scope, bound.rootSessionID);
        if (!directory) return { ok: false, available: false, reason: "Reconnect the Camp leader to use local engineering" };
        const out = await Server.RpcAsync("camp-engineering", method, Object.assign({}, input || {}, bound), { server: "local", directory, timeout: 130 });
        if (disposed || JSON.stringify(bound) !== JSON.stringify(binding())) return { ok: false, available: false, reason: "The selected Camp workspace changed" };
        return out && out.ok && out.json && out.json.output || { ok: false, available: false, reason: "The local engineering dispatcher is not installed yet" };
    }
    function remember(value) {
        if (!value || !value.id) return;
        selected = value;
        saved.Set(Object.assign({}, saved.Get(), { [scope()]: Object.assign({}, saved.Get()[scope()] || {}, { [value.id]: { id: value.id, ownerSessionId: value.ownerSessionId, approvalId: value.approvalId, status: value.status } }) }));
        changed.Fire();
    }
    async function refresh() {
        const result = await rpc("status", { taskId: selected && selected.id });
        state = result;
        if (result.task) remember(result.task);
        changed.Fire();
    }
    async function act(method) {
        const stop = method === "cancel";
        if (!selected || stopping || (busy && !stop)) return;
        const target = selected, request = ++revision;
        if (stop) stopping = true; else busy = true;
        changed.Fire();
        try {
            const result = await rpc(method, { taskId: target.id, ownerSessionId: target.ownerSessionId });
            if (request !== revision || selected?.id !== target.id || target.scope !== scope()) return;
            if (result.task) remember(result.task); else state = result;
        } catch (_) {
            if (request === revision) state = { available: false, reason: "The local service did not confirm this action, inspect the existing board task before retrying" };
        } finally {
            if (stop) stopping = false; else busy = false;
            changed.Fire();
        }
    }
    async function inspect() {
        if (busy || disposed || App.Platform !== "macos" || App.Channel !== "dev") return;
        busy = true;
        changed.Fire();
        try {
            await require("./rivet_inspect").inspect(camp, () => disposed ? null : binding());
        } catch (_) {
            if (!disposed) Toast.Info("Couldn’t confirm the inspection, check the original board task before retrying");
        } finally {
            busy = false;
            if (!disposed) changed.Fire();
        }
    }
    async function create() {
        if (busy) return;
        await refresh();
        if (!state.available) return;
        const parents = await rpc("parents");
        const works = parents.works || [];
        if (!works.length) { state = { available: true, reason: "Ask the Camp leader to assign Rivet a board task first" }; changed.Fire(); return; }
        const parentWorkId = await Dialog.SelectAsync({ title: "Choose Rivet’s running task", options: works.map((work) => ({ value: work.id, label: work.id })) });
        const parent = works.find((work) => work.id === parentWorkId);
        if (!parent) return;
        const repo = await Workspace.PickDirectoryAsync({ title: "Choose a local repository" });
        if (!repo) return;
        const outcome = await Dialog.PromptAsync({ title: "What should Rivet deliver" });
        if (!outcome) return;
        const base = await Dialog.PromptAsync({ title: "Base revision", initial: "HEAD" });
        const files = await Dialog.PromptAsync({ title: "Files Rivet may edit", body: "One relative file or directory per line, directories end with /" });
        const checksText = await Dialog.PromptAsync({ title: "Acceptance checks", body: 'Enter a JSON list of approved commands, each with a timeout up to 90 seconds, for example [{"id":"test","program":"bun","args":["test"],"timeout":60}]' });
        const budget = await Dialog.PromptAsync({ title: "Maximum tracked worker runs", body: "Includes implementation, independent review and retries, paid calls remain disabled", initial: "4" });
        if (!base || !files || !checksText || !budget) return;
        let checks;
        try { checks = JSON.parse(checksText); } catch (_) { Toast.Info("Enter checks as a JSON list"); return; }
        const key = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
        const input = { parentWorkId, ownerSessionId: parent.childSessionId, key };
        const plan = await rpc("plan", input);
        if (!plan.ok || !plan.available) { state = plan; changed.Fire(); return; }
        const before = JSON.stringify(binding());
        const approved = await local.approve({ taskId: plan.taskId, repo, base, outcome, files: files.split("\n").map((line) => line.trim()).filter(Boolean), checks, actions: ["read", "edit", "check"], budget: { maxWorkerRuns: Number(budget), allowPaid: false } }, (body) => Dialog.ConfirmAsync({ title: "Allow local engineering", body, confirmLabel: "Approve this task" }));
        if (!approved.ok) { state = { available: true, reason: approved.reason }; changed.Fire(); return; }
        if (before !== JSON.stringify(binding())) { local.revoke(approved.approvalId); return; }
        const result = await rpc("start", Object.assign({}, input, { approvalId: approved.approvalId }));
        if (result.task) remember(result.task); else state = result;
        changed.Fire();
    }
    async function open() {
        const choices = Object.values(saved.Get()[scope()] || {});
        if (choices.length) {
            const id = await Dialog.SelectAsync({ title: "Local engineering", options: [{ value: "new", label: "Approve a new task" }].concat(choices.map((item) => ({ value: item.id, label: item.id + " · " + item.status }))) });
            selected = choices.find((item) => item.id === id) || null;
            if (!id) return;
            Dialog.Open("rivet-engineering");
            if (id === "new") await create(); else await refresh();
        } else { Dialog.Open("rivet-engineering"); await refresh(); }
    }
    const breakLong = (value) => String(value || "").replace(/[^\s]{24}(?=[^\s])/g, "$&\u200b");
    ctx.AddCommand({ id: "rivet-engineering", title: "Rivet local engineering", section: "general", slash: { name: "engineering", description: "Approve and review Rivet’s local engineering work" }, run() { task.spawn(open); } });
    ctx.AddSlot({ id: "rivet-engineering-button", at: "session.header", order: 35, render(view, props) {
        const member = props && camp.team.read().members.find((member) => member.preset === "rivet" && member.sessionId === props.sessionId);
        if (!member) return null;
        kit.begin?.(view);
        const onPress = view.Handler(() => task.spawn(open));
        if (props.compact) {
            return kit.iconButton
                ? kit.iconButton({ key: "rivet-engineering-header", icon: "terminal", size: 28, label: "Local engineering", help: "Local engineering", onPress })
                : kit.button({ key: "rivet-engineering-header", icon: "terminal", label: "Local engineering", help: "Local engineering", variant: "ghost", size: "sm", onPress });
        }
        return kit.button({ key: "rivet-engineering-header", text: "Local engineering", label: "Local engineering", help: "Local engineering", variant: "ghost", size: "sm", onPress });
    } });
    ctx.AddDialog({ id: "rivet-engineering", title: "Rivet local engineering", size: "normal", render(view) {
        kit.begin(view); changed.Version();
        const taskState = selected && selected.scope === scope() ? selected : null;
        const summaryLines = taskState
            ? [taskState.status, taskState.reason, ...(taskState.checks || []).map((check) => check.result ? `${check.result.id} · ${check.result.ok ? "passed" : "failed"}` : check.reason)].filter(Boolean).map(breakLong).join("\n")
            : breakLong(state.reason || "Approve a repository, files and checks for a tracked Rivet task");
        const pathLine = (key, rawPath) => rawPath
            ? kit.text(String(rawPath), "mono", "text-muted", { key, truncate: true, shrink: true, minW: 0, w: "full", help: String(rawPath) })
            : null;
        const button = (text, handler, disabled) => kit.button
            ? kit.button({ text, variant: "outline", disabled: Boolean(disabled), onPress: view.Handler(() => task.spawn(handler)) })
            : ui.button({ text, variant: "outline", disabled: Boolean(disabled), onPress: view.Handler(() => task.spawn(handler)) });
        return ui.col({ gap: 12, w: "full", minW: 0 }, [
            summaryLines ? kit.text(summaryLines, "body", "text-strong", { wrap: true, w: "full", minW: 0 }) : null,
            pathLine("rivet-worktree-path", taskState && taskState.worktree),
            pathLine("rivet-patch-path", taskState && taskState.patch && taskState.patch.path),
            App.Platform === "macos" && App.Channel === "dev" ? button("Inspect repository · Read only", inspect, busy || !binding()) : null,
            ui.row({ gap: 8, wrap: true }, [button("Refresh", refresh, busy), button("Approve a task", create, busy || !state.available)]),
            taskState ? ui.row({ gap: 8, wrap: true }, [button("Check progress", () => act("advance"), busy), button("Resume", () => act("resume"), busy || !["checks-failed", "cancelled", "needs-decision"].includes(taskState.status)), button("Stop", () => act("cancel"), stopping || taskState.status === "done" || taskState.status === "cancelled")]) : null,
            taskState && taskState.implementation ? button("Open implementation", async () => { Dialog.Close(); Tabs.Open({ sessionId: taskState.implementation.childSessionId, server: "local" }); }, false) : null,
            taskState && taskState.review ? button("Open independent review", async () => { Dialog.Close(); Tabs.Open({ sessionId: taskState.review.childSessionId, server: "local" }); }, false) : null,
            taskState && taskState.patch && taskState.patch.path ? button("Show patch evidence", async () => { System.Reveal(taskState.patch.path); }, false) : null,
            ...(taskState?.checks || []).filter((check) => check.result?.path).map((check) =>
                button("Show check log · " + check.result.id, async () => {
                    if (selected?.id === taskState.id && taskState.scope === scope()) System.Reveal(check.result.path);
                }, false)),
            taskState && taskState.worktree ? button("Open worktree", async () => { System.Reveal(taskState.worktree); }, false) : null,
            taskState && taskState.approvalId ? button("Revoke local access", async () => { local.revoke(taskState.approvalId); await refresh(); }, false) : null,
        ]);
    } });
    Server.OnEvent("rpc.camp-engineering.native").Connect((event) => {
        if (event.serverId && event.serverId !== "local") return;
        const value = event.data;
        if (!binding() || !value || value.scope !== scope() || !Array.isArray(value.args) || !["approval", "inspect", "prepare", "patch", "check", "cancel", "finish", "jobs-status", "jobs-admit", "jobs-resume", "jobs-cancel", "jobs-read-result"].includes(value.operation)) return;
        task.spawn(async () => {
            let result;
            try {
                const operation = { "jobs-status":"status", "jobs-admit":"admit", "jobs-resume":"resume", "jobs-cancel":"cancel", "jobs-read-result":"readResult" }[value.operation];
                result = operation ? await jobs[operation](...value.args) : await local[value.operation](...value.args);
            } catch (_) { result = { ok: false, error: "The native operation did not authorize or confirm this engineering action" }; }
            if (!disposed && value.scope === scope()) await rpc("reply", { requestID: value.requestID, value: result === undefined ? { ok: true } : result });
        });
    });
    ctx.Disposing.Connect(() => { disposed = true; });
}
module.exports = { install };

// Google signs in once. Each teammate receives a separate, revocable assignment.
// The helper enforces the assignment and source filters on every tool dispatch.
function install(camp) {
    const ctx = camp.ctx;
    const Process = ctx.GetService("Process");
    const Server = ctx.GetService("Server");
    const Dialog = ctx.GetService("Dialog");
    const Toast = ctx.GetService("Toast");
    const changed = ctx.CreateSignal();
    const cached = {};
    const revisions = {};
    const checked = {};
    let sequence = 0;
    let pending = Promise.resolve();
    let disposed = false;
    let authentication = null;

    function snapshot() {
        const roster = camp.team && camp.team.roster;
        if (!roster) return { scope: "unavailable", members: [] };
        const state = roster.read();
        const available = Server.IsLocal() && Server.IsLive() && Server.CanWrite();
        return { scope: state.scope, members: available ? state.members.filter((m) => m.preset === "scout" || m.preset === "penny").map((m) => ({ scope: state.scope, member: m.id, directory: m.directory, purpose: m.preset === "penny" ? "receipts" : "scout" })) : [] };
    }
    function binding(member) {
        return snapshot().members.find((m) => m.member === member.id && m.directory === (member.dir || member.directory));
    }
    async function helper(command, value) {
        let out;
        try { out = await Process.RunAsync({ program: "openwork-google", args: [command], stdin: value ? JSON.stringify(value) : "", timeout: 25 }); } catch (_) { return null; }
        if (!out.ok) return null;
        if (!out.stdout.trim()) return {};
        try { return JSON.parse(out.stdout); } catch (_) { return null; }
    }
    function reconcile() {
        pending = pending.catch(() => null).then(async () => {
            const before = snapshot();
            const result = await helper("access-context", before);
            if (disposed || JSON.stringify(before) !== JSON.stringify(snapshot())) return;
            for (const id of Object.keys(cached)) {
                if (cached[id].scope !== before.scope || !before.members.some((m) => m.member === id)) delete cached[id];
            }
            changed.Fire();
            return result;
        });
        return pending;
    }
    async function connection(member) {
        const revision = ++sequence;
        await pending;
        const spec = binding(member);
        if (!spec || disposed) return null;
        const reply = await helper("status-access", spec);
        // An older helper must not restore a connection after a newer check
        // failed, a different assignment was observed, or the user revoked it.
        if (disposed || JSON.stringify(spec) !== JSON.stringify(binding(member))) return null;
        const result = reply && reply.account && reply.version && Array.isArray(reply.capabilities) && reply.capabilities.length ? reply : null;
        const known = state(member);
        const same = result && known.authorized && known.version === result.version && known.account === result.account &&
            JSON.stringify(known.capabilities) === JSON.stringify(result.capabilities);
        if (revision < revisions[member.id]) return same ? result : null;
        revisions[member.id] = revision;
        const next = result ? { ...spec, account: result.account, capabilities: result.capabilities, version: result.version, authorized: true, ready: Boolean(same && known.ready) } : { ...spec, capabilities: [], authorized: false, ready: false };
        if (JSON.stringify(cached[member.id]) !== JSON.stringify(next)) { cached[member.id] = next; changed.Fire(); }
        return result;
    }
    function state(member) {
        const spec = binding(member);
        const known = cached[member.id];
        return known && spec && known.scope === spec.scope && known.directory === spec.directory && known.purpose === spec.purpose ? known : { capabilities: [], ready: false };
    }
    function serverName(member) { return member.preset === "scout" ? "camp-scout-google" : "camp-google-" + member.id; }
    async function status(member) {
        const local = await connection(member);
        const spec = binding(member);
        if (!local || !spec) return { capabilities: [], ready: false };
        const check = ++sequence;
        const result = await Server.RequestAsync("GET", "local:/api/mcp", null, { directory: spec.directory, timeout: 10 });
        if (disposed || JSON.stringify(spec) !== JSON.stringify(binding(member))) return { capabilities: [], ready: false };
        const listed = result && result.ok && result.json && result.json.data;
        const ready = Array.isArray(listed) && listed.some((m) => m.name === serverName(member) && m.status && m.status.status === "connected");
        const previous = state(member);
        if (!previous.authorized || previous.account !== local.account || previous.version !== local.version ||
            JSON.stringify(previous.capabilities) !== JSON.stringify(local.capabilities)) return { capabilities: [], ready: false };
        if (check < checked[member.id]) return ready && previous.ready ? previous : { capabilities: [], ready: false };
        checked[member.id] = check;
        if (previous.ready !== ready) { cached[member.id] = Object.assign({}, previous, { ready }); changed.Fire(); }
        return state(member);
    }
    async function mount(member) {
        const spec = binding(member);
        const local = await connection(member);
        if (!spec || !local || JSON.stringify(spec) !== JSON.stringify(binding(member))) return false;
        const name = serverName(member);
        const out = await Server.RequestAsync("PUT", "local:/api/experimental/mcp/" + Server.EncodeUri(name), { config: { type: "local", protocol: "legacy", command: local.command, environment: local.environment } }, { directory: spec.directory, timeout: 20 });
        if (!out || !out.ok) return false;
        for (let attempt = 0; attempt < 16; attempt += 1) {
            if ((await status(member)).ready) return true;
            if (JSON.stringify(spec) !== JSON.stringify(binding(member))) return false;
            await task.wait(0.25);
        }
        return false;
    }
    async function connectAccount(member, spec) {
        const current = () => !disposed && JSON.stringify(spec) === JSON.stringify(binding(member));
        if (authentication) { Toast.Info("Finish the Google sign-in already open in Camp"); return false; }
        const approved = await Dialog.ConfirmAsync({ title: "Connect Google for " + member.name, body: "Open Google sign-in for the account you want to use. Signing in does not assign access to Scout or Penny. Next, choose this teammate’s account, permissions and source filters.", confirmLabel: "Open Google sign-in" });
        if (!approved || !current() || authentication) return false;
        let handle;
        try { handle = Process.Spawn({ program: "openwork-google", args: ["connect"], timeout: 190, keepStdin: true }); }
        catch (_) { Toast.Info("Google sign-in is unavailable in this build"); return false; }
        authentication = handle;
        const cancel = () => { if (!current()) handle.Kill(); };
        const listeners = [camp.team.changed, camp.team.roster.changed, Server.Connected].filter(Boolean).map((signal) => signal.Connect(cancel));
        try {
            const exit = await handle.WaitAsync();
            if (!current()) return false;
            if (exit.code === 0 && !exit.killed && !exit.timedOut) return true;
            Toast.Info(exit.code === 2 ? "Google sign-in is not configured in this build" : exit.code === 3 ? "Google access was not granted" : exit.code === 4 ? "Finish the Google sign-in already open in Camp" : "Google did not connect, try again");
            return false;
        } catch (_) { if (current()) Toast.Info("Google did not connect, try again"); return false; }
        finally {
            for (const listener of listeners) if (listener) listener.Disconnect();
            if (authentication === handle) authentication = null;
        }
    }
    async function configure(member) {
        await reconcile();
        const spec = binding(member);
        if (!spec) return false;
        const action = await Dialog.SelectAsync({ title: "Google access for " + member.name, body: "Each teammate has its own access. Google may authorize the whole mailbox or Drive. Camp enforces the choices and receipt filters below.", options: [{ value: "configure", label: "Choose account and access" }, { value: "revoke", label: "Revoke this teammate’s access" }] });
        if (!action || disposed || JSON.stringify(spec) !== JSON.stringify(binding(member))) return false;
        if (action === "revoke") {
            const out = await helper("grant-access", Object.assign({}, spec, { capabilities: [] }));
            if (!out) { Toast.Info("Access could not be revoked. Try again."); return false; }
            revisions[member.id] = ++sequence;
            delete cached[member.id]; changed.Fire();
            return true;
        }
        let available = await helper("accounts");
        if (!available || !Array.isArray(available.accounts)) { Toast.Info("Google accounts are unavailable, try again"); return false; }
        if (!available.accounts.length) {
            if (!await connectAccount(member, spec)) return false;
            available = await helper("accounts");
            if (disposed || JSON.stringify(spec) !== JSON.stringify(binding(member))) return false;
            if (!available || !Array.isArray(available.accounts) || !available.accounts.length) { Toast.Info("No Google account was connected, try again"); return false; }
        }
        const picked = await Dialog.SelectAsync({ title: "Choose a Google account", options: available.accounts.map((a) => ({ value: a.id, label: a.email })) });
        const account = available.accounts.find((a) => a.id === picked);
        if (!account) return false;
        const gmail = account.capabilities.includes("inbox");
        const calendar = account.capabilities.includes("calendar");
        const drive = account.capabilities.includes("drive");
        const send = account.capabilities.includes("send");
        const choices = spec.purpose === "receipts" ? [
            gmail && { value: "gmail_receipts", label: "Gmail receipts" }, drive && { value: "drive_receipts", label: "Drive receipts" },
            gmail && drive && { value: "gmail_receipts,drive_receipts", label: "Gmail and Drive receipts" },
        ] : [
            gmail && { value: "inbox", label: "Inbox reads" }, calendar && { value: "calendar", label: "Calendar reads" },
            gmail && calendar && { value: "inbox,calendar", label: "Inbox and calendar reads" },
            send && { value: "send", label: "Reviewed Gmail sending only" },
            gmail && calendar && send && { value: "inbox,calendar,send", label: "Inbox, calendar and reviewed sending" },
            drive && { value: "drive", label: "Drive, Docs and Sheets reads" },
        ];
        const selected = await Dialog.SelectAsync({ title: "Choose " + member.name + "’s access", body: "Only capabilities present in this Google grant are listed. Receipt access never enables sending.", options: choices.filter(Boolean) });
        if (!selected) return false;
        const assignment = Object.assign({}, spec, { account: account.id, capabilities: selected.split(","), labels: [], senders: [], folders: [] });
        const sources = [];
        if (assignment.capabilities.includes("gmail_receipts")) {
            const source = await Dialog.SelectAsync({ title: "Choose a receipt source", options: [{ value: "label", label: "A Gmail label" }, { value: "sender", label: "An exact sender address" }] });
            if (source === "label") {
                const labels = await helper("labels");
                if (!Array.isArray(labels)) return false;
                const id = await Dialog.SelectAsync({ title: "Choose the receipt label", options: labels.filter((l) => l.name && l.name.length < 240 && !/["\\\r\n(){}]/.test(l.name)).map((l) => ({ value: l.id, label: l.name })) });
                const label = labels.find((l) => l.id === id);
                if (!label) return false;
                assignment.labels = [{ id: label.id, name: label.name }];
                sources.push("Gmail label “" + label.name + "”");
            } else if (source === "sender") {
                const sender = await Dialog.PromptAsync({ title: "Receipt sender address", body: "Penny may read receipts only from this exact address" });
                if (!sender) return false;
                assignment.senders = [sender.trim()];
                sources.push("Gmail sender " + sender.trim());
            } else return false;
        }
        if (assignment.capabilities.includes("drive_receipts")) {
            const folders = await helper("folders");
            if (!Array.isArray(folders)) return false;
            const id = await Dialog.SelectAsync({ title: "Choose the receipt folder", body: "Penny may read files directly inside this folder. Subfolders and shortcuts are excluded.", options: folders.map((f) => ({ value: f.id, label: f.name })) });
            if (!id) return false;
            assignment.folders = [id];
            sources.push("Drive folder “" + folders.find((f) => f.id === id).name + "”");
        }
        const approved = await Dialog.ConfirmAsync({ title: "Allow Google access for " + member.name, body: [account.email, choices.find((c) => c && c.value === selected).label, ...sources, "Camp applies these limits to this teammate. Google’s account grant stays separate."].join("\n"), confirmLabel: "Allow access" });
        if (!approved || disposed || JSON.stringify(spec) !== JSON.stringify(binding(member))) return false;
        const out = await helper("grant-access", assignment);
        if (!out) { Toast.Info("The Google grant or selected source is unavailable"); return false; }
        revisions[member.id] = ++sequence;
        delete cached[member.id]; changed.Fire();
        return mount(member);
    }
    ctx.AddCommand({ id: "google-access", title: "Manage teammate Google access", section: "general", slash: { name: "google-access", description: "Choose Google access for Scout and Penny" }, run() {
        task.spawn(async () => {
            const team = camp.team.read().members.filter((m) => m.preset === "scout" || m.preset === "penny");
            const id = await Dialog.SelectAsync({ title: "Choose a teammate", options: team.map((m) => ({ value: m.id, label: m.name })) });
            const member = team.find((m) => m.id === id);
            if (member) await configure(member);
        });
    } });
    if (camp.team && camp.team.changed) camp.team.changed.Connect(() => task.defer(reconcile));
    Server.Connected.Connect(() => task.defer(reconcile));
    ctx.Disposing.Connect(() => { disposed = true; if (authentication) authentication.Kill(); });
    task.defer(reconcile);
    return { changed, status, state, connection, configure, mount, reconcile };
}
module.exports = { install };

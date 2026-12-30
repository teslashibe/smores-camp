const sources = require("./penny_sources");

function install(camp) {
    if (camp.forced) return;
    const ctx = camp.ctx;
    const Store = ctx.GetService("Store");
    const Dialog = ctx.GetService("Dialog");
    const System = ctx.GetService("System");
    const Server = ctx.GetService("Server");
    const Workspace = ctx.GetService("Workspace");
    const Toast = ctx.GetService("Toast");
    const kit = require("./kit");
    const saved = Store.Value("penny-books", { contexts: {} });
    const changed = ctx.CreateSignal();
    let busy = false;
    let disposed = false;
    const scope = () => camp.team.roster.read().scope;
    const penny = () => camp.team.read().members.find((m) => m.preset === "penny");
    function read() {
        const context = scope();
        const state = sources.normalize((saved.Get().contexts || {})[context]);
        const business = state.businesses.find((b) => b.id === state.active) || null;
        const member = penny();
        const google = member && camp.googleAccess ? camp.googleAccess.state(member) : null;
        return { scope: context, businesses: state.businesses, active: state.active, business, sources: business ? sources.PROVIDERS.map((p) => Object.assign({}, p, sources.source(p, business, google), { choice: business.sources[p.id].choice })) : [] };
    }
    function commit(expected, state) {
        if (disposed || scope() !== expected || !penny()) return false;
        const data = saved.Get();
        saved.Set({ contexts: Object.assign({}, data.contexts, { [expected]: sources.normalize(state) }) });
        changed.Fire();
        return true;
    }
    function update(context, id, change) {
        const now = read();
        if (now.scope !== context || now.active !== id) return false;
        return commit(context, { active: now.active, businesses: now.businesses.map((b) => b.id === id ? Object.assign({}, b, change) : b) });
    }
    async function business(context) {
        const before = read();
        const picked = await Dialog.SelectAsync({ title: "Choose a business", body: "Each business keeps its own books, receipt folder and source choices on this Mac", options: before.businesses.map((b) => ({ value: b.id, label: b.name })).concat([{ value: "+", label: "Add a local business" }]) });
        if (!picked || read().scope !== context) return false;
        if (picked !== "+") return commit(context, Object.assign({}, read(), { active: picked }));
        const name = await Dialog.PromptAsync({ title: "Business name", body: "No cloud account is needed for local receipts", confirmLabel: "Add business" });
        if (!name || read().scope !== context) return false;
        const made = sources.create(System.RandomId(), name);
        if (!made) { Toast.Info("Use a business name of up to 120 characters"); return false; }
        const now = read();
        return commit(context, { businesses: now.businesses.concat([made]), active: made.id });
    }
    async function period(context, current) {
        const month = await Dialog.PromptAsync({ title: "Bookkeeping period", body: "Enter the month as YYYY-MM, for example 2026-12", initial: current.period });
        if (month === null || month === undefined) return false;
        if (!sources.period(month.trim())) { Toast.Info("Enter a month as YYYY-MM"); return false; }
        const days = await Dialog.SelectAsync({ title: "Initial lookback", body: "Future collection will use this limit only after you confirm the business and source", options: [30, 90, 365].map((n) => ({ value: String(n), label: n + " days" })) });
        if (!days) return false;
        const approved = await Dialog.ConfirmAsync({ title: "Confirm the starting period", body: current.name + "\nPeriod " + month.trim() + "\nInitial lookback " + days + " days\nNothing is read or posted during setup", confirmLabel: "Save period" });
        return approved && update(context, current.id, { period: month.trim(), lookback: Number(days) });
    }
    async function configureSource(context, current, id) {
        const row = read().sources.find((p) => p.id === id);
        if (!row) return;
        const action = await Dialog.SelectAsync({ title: row.name + " for " + current.name, body: [row.purpose, row.note, row.line, "Receipt files stay on this Mac. Finance connections need an authenticated browser session and a confirmed S’more business before any remote sync. No money moves or ledger postings are enabled here."].filter(Boolean).join("\n"), options: [
            ...(row.canConnect ? [{ value: "connect", label: row.status === "Connect" ? "Choose receipt access" : "Manage receipt access" }] : []),
            { value: "select", label: "Save this source for later" }, { value: "skip", label: "Skip this source" },
        ] });
        if (!action || read().scope !== context || read().active !== current.id) return;
        if (action === "connect") {
            if (!current.period || !current.lookback) { Toast.Info("Confirm the period and lookback first"); return; }
            const member = penny();
            if (!member || !camp.googleAccess) return;
            const approved = await Dialog.ConfirmAsync({ title: "Choose Google receipts for " + current.name, body: "This changes Penny’s current Google receipt assignment. Other businesses may need to reconnect their receipt source. Scout’s access stays separate.", confirmLabel: "Choose receipt sources" });
            if (!approved || read().scope !== context || read().active !== current.id) return;
            if (!await camp.googleAccess.configure(member)) return;
            if (read().scope !== context || read().active !== current.id) return;
            const access = await camp.googleAccess.status(member);
            if (!access.authorized || !access.version || !access.capabilities.some((c) => c === "gmail_receipts" || c === "drive_receipts")) return;
            update(context, current.id, { sources: Object.assign({}, read().business.sources, { [id]: { choice: "selected", account: access.account, version: access.version } }) });
            return;
        }
        update(context, current.id, { sources: Object.assign({}, read().business.sources, { [id]: { choice: action === "select" ? "selected" : "skipped" } }) });
    }
    async function open() {
        if (busy || disposed || !penny()) return;
        if (!Server.IsLocal()) { Toast.Info("Open Penny’s Books setup on this Mac"); return; }
        busy = true;
        const context = scope();
        try {
            if (!read().business && !await business(context)) return;
            while (!disposed && scope() === context && penny()) {
                const state = read();
                const current = state.business;
                if (!current) return;
                const action = await Dialog.SelectAsync({ title: "Books for " + current.name, body: "Connect only what this business uses, or keep receipts locally\nDefaults: daily at 18:00, Friday at 09:00 and the first of the month at 09:00, while this Mac is awake\nRead-only checks, no background model calls or posting\n" + (current.folder ? "Receipt folder: " + current.folder : "No receipt folder selected") + "\n" + (current.period ? "Period " + current.period + ", initial lookback " + current.lookback + " days" : "Choose a period before any future collection") + "\n" + (current.paused ? "Automatic checks paused" : camp.pennyRoutines ? "Read-only checks follow source readiness and the Camp work board" : "Automatic collection is not active yet") + "\nLedger, financial accounts and last sync remain unavailable until a supported finance connection is verified", options: [
                    { value: "business", label: "Switch or add a business" },
                    { value: "folder", label: current.folder ? "Change local receipt folder" : "Choose local receipt folder" },
                    ...(current.folder ? [{ value: "reveal", label: "Show receipt folder in Finder" }] : []),
                    { value: "period", label: "Confirm period and initial lookback" },
                    ...(camp.pennyReceipts ? [{ value: "collect", label: "Collect receipt candidates" }, { value: "receipts", label: "Review receipt candidates" }] : []),
                    ...state.sources.map((p) => ({ value: p.id, label: p.name + " · " + p.status + (p.choice === "selected" ? " · selected" : " · skipped") })),
                    { value: "pause", label: current.paused ? "Keep automatic collection paused" : "Pause future automatic collection" },
                    { value: "done", label: "Done for now" },
                ] });
                if (!action || action === "done" || read().scope !== context || read().active !== current.id) return;
                if (action === "business") { await business(context); continue; }
                if (action === "folder") {
                    const folder = await Workspace.PickDirectoryAsync({ title: "Receipt folder for " + current.name });
                    if (folder) update(context, current.id, { folder });
                    continue;
                }
                if (action === "reveal") { System.Reveal(current.folder); continue; }
                if (action === "period") { await period(context, current); continue; }
                if (action === "collect") { await camp.pennyReceipts.collect(); continue; }
                if (action === "receipts") { await camp.pennyReceipts.open(); continue; }
                if (action === "pause") { update(context, current.id, { paused: true }); continue; }
                await configureSource(context, current, action);
            }
        } finally { busy = false; }
    }
    camp.pennyBooks = { read, open, changed, select(id) { const state=read();return state.businesses.some((b)=>b.id===id) && commit(state.scope,{active:id,businesses:state.businesses}); }, pause(id, paused) {
 if (typeof paused!=="boolean") return false;
 const state=read();
 if (!state.businesses.some((b)=>b.id===id)) return false;
 return commit(state.scope,{active:state.active,businesses:state.businesses.map((b)=>b.id===id?Object.assign({},b,{paused}):b)});
 } };
    register(ctx, kit, changed, penny, open);
    saved.Changed.Connect(() => changed.Fire());
    camp.team.changed.Connect(() => changed.Fire());
    ctx.Disposing.Connect(() => { disposed = true; });
}
function register(ctx, kit, changed, penny, open) {
    ctx.AddCommand({ id: "penny-books", title: "Set up Penny’s books", section: "general", slash: { name: "penny-books", description: "Open local books on this computer" }, run() { return task.spawn(open); } });
    ctx.AddSlot({ id: "penny-books", at: "session.header", render(view, props) {
        const member = penny();
        if (!member || !props || member.sessionId !== props.sessionId || member.dir !== props.directory) return null;
        changed.Version();
        kit.begin(view);
        const onPress = view.Handler(() => task.spawn(open));
        if (props.compact) {
            return kit.iconButton
                ? kit.iconButton({ key: "penny-books-setup", icon: "folder", size: 28, label: "Books setup", help: "Books setup", onPress })
                : kit.button({ key: "penny-books-setup", variant: "outline", size: "sm", icon: "folder", label: "Books setup", help: "Books setup", onPress });
        }
        return kit.button({ key: "penny-books-setup", variant: "outline", size: "sm", text: "Books setup", label: "Books setup", help: "Books setup", onPress });
    } });
}

const recoverySteps = {
    locked: "Unlock your login keychain and reopen Books setup.",
    denied: "Close the plugin inspector and allow Keychain access in the signed Camp app. If access is still denied, share the Keychain OSStatus with support so they can check signing and entitlements.",
    unavailable: "Close other copies of Camp and check that your profile is writable. Retry Books setup. If it still fails, look for the profile or Keychain step in the plugin inspector.",
    incomplete: "Camp could not verify the protected catalog. Reopen Books setup. If this continues, contact support before changing your Keychain or app data.",
    stale: "The selected business changed. Reopen Books setup and choose it again.",
    pending: "Earlier Penny records have an unfinished recovery. Contact support to resume it on this Mac before opening these books.",
    quarantined: "Earlier Penny records need a recovery review. Contact support before moving or deleting them. Your records are unchanged.",
};

function installLocal(camp) {
    if (camp.forced || !camp.pennyLocal) return;
    const ctx = camp.ctx;
    const books = camp.pennyLocal;
    const dialog = ctx.GetService("Dialog");
    const server = ctx.GetService("Server");
    const changed = ctx.CreateSignal();
    const penny = () => camp.team.read().members.find((member) => member.preset === "penny");
    const context = () => camp.team.roster.read().scope;
    let bound = null;
    let opening = null;
    let disposed = false;
    let generation = 0;
    function reset() {
        generation++;
        bound = null;
        books.clear();
        changed.Fire();
    }
    const current = (owner) => !disposed && owner.generation === generation && server.IsLocal()
        && owner.scope === context() && owner.session === penny()?.sessionId;
    function read() {
        const active = books.active();
        return bound && current(bound) && active?.business === bound.id
            ? { active: bound.id, business: { id: bound.id, name: bound.name }, scope: bound.scope }
            : { active: "", business: null, scope: context() };
    }
    async function failure(step, reply) {
        if (reply.status === "cancelled") return;
        const reason = reply.recovery || reply.status;
        console.error("Penny Books " + step + ": " + reason);
        await dialog.AlertAsync({
            title: reason === "locked" ? "Local books are locked"
                : reply.recovery ? "Earlier Penny records need attention" : "Cannot open Penny’s books",
            body: recoverySteps[reason] || recoverySteps.unavailable,
        });
    }
    async function open() {
        const member = penny();
        if (opening || disposed || !member) return;
        if (!server.IsLocal()) return ctx.GetService("Toast").Info("Open Penny’s Books setup on this Mac");
        const owner = { scope: context(), session: member.sessionId, generation };
        opening = owner;
        let selected = read().active;
        let step = "inventory";
        try {
            const result = await books.RecoverLegacy({ action: "inventory" });
            if (!current(owner)) return;
            if (result.recovery !== "clean") return await failure(step, result);
            while (current(owner)) {
                step = "list businesses";
                const list = await books.ListBusinesses();
                if (!current(owner)) return;
                if (list.status !== "ok") return await failure(step, list);
                let business = list.businesses.find((row) => row.business === selected);
                if (!business) {
                    const choice = list.businesses.length ? await dialog.SelectAsync({
                        title: "Choose a business",
                        body: "This selection applies only to this window.",
                        options: list.businesses.map((row) => ({ value: row.business, label: row.name }))
                            .concat([{ value: "+", label: "Add a local business" }]),
                    }) : "+";
                    if (!choice || !current(owner)) return;
                    if (choice === "+") {
                        const name = await dialog.PromptAsync({ title: "Business name", body: "Your books stay on this Mac.", confirmLabel: "Add business" });
                        if (!name || !current(owner)) return;
                        if (!name.trim() || name.trim().length > 120 || /[\u0000-\u001f\u007f-\u009f]/.test(name)) {
                            ctx.GetService("Toast").Info("Use a business name of up to 120 characters");
                            continue;
                        }
                        step = "create business";
                        const made = await books.CreateBusiness({ name: name.trim() });
                        if (!current(owner)) return;
                        if (made.status !== "ok") return await failure(step, made);
                        business = { business: made.business, name: name.trim() };
                    } else {
                        business = list.businesses.find((row) => row.business === choice);
                        if (!business) return await failure(step, { status: "stale" });
                    }
                }
                step = "open business";
                const opened = await books.Open({ business: business.business });
                if (!current(owner)) return;
                if (opened.status !== "ok") return await failure(step, opened);
                bound = { ...owner, id: opened.business, name: business.name };
                changed.Fire();
                const action = await dialog.SelectAsync({
                    title: "Books for " + business.name,
                    body: "Protected local books are open in this window. " + (opened.grantState === "paused"
                        ? "Automatic collection is paused." : opened.grantState === "revoking"
                            ? "A connection is being removed." : "No financial accounts are accessed during setup."),
                    options: [{ value: "business", label: "Switch or add a business" }, { value: "done", label: "Done" }],
                });
                if (action !== "business") return;
                selected = "";
            }
        } catch {
            if (current(owner)) await failure(step, { status: "unavailable" });
        } finally {
            opening = null;
            if (!disposed && !current(owner)) reset();
        }
    }
    camp.pennyBooks = { read, open, changed };
    register(ctx, require("./kit"), changed, penny, open);
    function checkOwner() {
        const owner = opening || bound;
        if (owner && owner.generation === generation && !current(owner)) reset();
    }
    camp.team.changed.Connect(checkOwner);
    camp.team.roster.changed?.Connect(checkOwner);
    ctx.Disposing.Connect(() => { disposed = true; });
}

module.exports = { install, installLocal };

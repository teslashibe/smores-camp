const statuses = ["locked", "denied", "unavailable", "stale", "cancelled", "incomplete"];
const actions = {
    ListBusinesses: [],
    CreateBusiness: ["name"],
    Open: ["business"],
    RecoverLegacy: ["action", "destination"],
    Capabilities: [],
    Grant: ["action", "source", "grant"],
    ImportPreview: ["source", "period", "account", "grant", "columns"],
    ImportCommit: ["selection"],
    Receipts: ["action", "grant"],
    Review: ["work", "attempt", "child", "evidenceVersion", "check"],
    Resolve: ["work", "attempt", "child", "evidenceVersion", "selection", "decision"],
    Evidence: ["work", "attempt", "child", "evidenceVersion"],
    Export: ["selection"],
    Disconnect: ["selection"],
    Delete: [],
};
const beforeOpen = ["ListBusinesses", "CreateBusiness", "Open", "RecoverLegacy"];
const opaque = (id) => typeof id === "string" && /^[a-f0-9]{32}$/.test(id);
const version = (n) => Number.isSafeInteger(n) && n > 0;
const failed = (status) => ({ status: statuses.includes(status) ? status : "unavailable" });
const choices = (rows) => Array.isArray(rows) && rows.every((row) => row && opaque(row.business)
    && typeof row.name === "string" && Object.keys(row).every((key) => key === "business" || key === "name"));
const entries = (rows) => Array.isArray(rows) && rows.every((row) => row && opaque(row.selection)
    && typeof row.date === "string" && typeof row.description === "string" && typeof row.currency === "string"
    && Number.isSafeInteger(row.amountMinor)
    && Object.keys(row).every((key) => ["selection", "date", "description", "amountMinor", "currency"].includes(key)));

function adapter(ctx) {
    let state = { phase: "cold" };
    const active = () => state.phase === "open" ? Object.freeze({
        business: state.business, scope: state.scope, revision: state.revision, grantState: state.grantState,
        ...(state.pendingGrant ? { pendingGrant: state.pendingGrant } : {}),
    }) : null;
    function invalidate() {
        state = { phase: "disposed" };
    }
    async function invoke(name, fields, expected) {
        if (state.phase === "disposed") return failed("cancelled");
        if (!fields || typeof fields !== "object" || Array.isArray(fields)
            || Object.keys(fields).some((key) => !actions[name].includes(key))) return failed("denied");
        const request = Object.assign({}, fields);
        if (name === "RecoverLegacy") {
            const inventory = request.action === "inventory";
            if (!["inventory", "import", "remove", "resume"].includes(request.action)
                || (request.action === "import" ? !opaque(request.destination) : "destination" in request)) return failed("denied");
            if (inventory) state = { phase: "cold" };
            else {
                if (state.phase !== "recovery" || state.pending !== (request.action === "resume")) return failed("stale");
                request.ticket = state.ticket;
            }
        } else {
            if (state.phase === "cold" || state.phase === "recovery") return failed("incomplete");
            if (name === "Open") {
                if (!opaque(request.business)) return failed("denied");
                state = { phase: "ready" };
            } else if (!beforeOpen.includes(name)) {
                if (!expected || state.phase !== "open" || expected.scope !== state.scope
                    || expected.revision !== state.revision || expected.business !== state.business) return failed("stale");
                if (state.grantState === "paused" && name !== "Delete"
                    && !(name === "Grant" && ["resume", "status", "revoke"].includes(request.action))) return failed("cancelled");
                if (state.grantState === "revoking" && name !== "Delete"
                    && !(name === "Grant" && ["retry", "purge", "status"].includes(request.action)
                        && request.grant === state.pendingGrant)) return failed("denied");
                request.scope = expected.scope;
                request.revision = expected.revision;
                if (name === "Grant" && ["pause", "revoke"].includes(request.action)) {
                    if (request.action === "revoke" && !opaque(request.grant)) return failed("denied");
                    state = Object.assign({}, state, request.action === "pause" ? { grantState: "paused" }
                        : { grantState: "revoking", pendingGrant: request.grant });
                }
            }
        }
        const start = state;
        let reply;
        try {
            const host = ctx.GetService("LocalBooks");
            request.operationId = ctx.GetService("System").RandomId().replace(/-/g, "");
            if (!opaque(request.operationId)) return failed("unavailable");
            reply = await host[name + "Async"](request);
        } catch {
            return failed("unavailable");
        }
        if (state !== start) return failed(state.phase === "disposed" ? "cancelled" : "stale");
        if (!reply || typeof reply !== "object") return failed("unavailable");
        if (name === "RecoverLegacy" && (reply.status === "ok" || reply.status === "incomplete")) {
            if (reply.recovery === "clean" && reply.status === "ok") {
                state = { phase: "ready" };
                return { status: "ok", recovery: "clean" };
            }
            const pending = reply.recovery === "pending" && reply.status === "incomplete";
            if (opaque(reply.ticket) && (pending || reply.status === "ok" && reply.recovery === "quarantined" && choices(reply.businesses))) {
                state = { phase: "recovery", ticket: reply.ticket, pending };
                return pending ? { status: "incomplete", recovery: "pending" }
                    : { status: "ok", recovery: "quarantined", businesses: reply.businesses };
            }
            state = { phase: "cold" };
            return failed("incomplete");
        }
        if (reply.status !== "ok") return failed(reply.status);
        if (name === "ListBusinesses") return choices(reply.businesses)
            ? { status: "ok", businesses: reply.businesses } : failed("incomplete");
        if (name === "CreateBusiness") return opaque(reply.business)
            ? { status: "ok", business: reply.business } : failed("incomplete");
        if (name === "Open") {
            if (request.business !== reply.business || !opaque(reply.scope) || !version(reply.revision)
                || !["active", "paused", "revoking"].includes(reply.grantState)
                || reply.grantState === "revoking" && !opaque(reply.selection)) return failed("stale");
            state = { phase: "open", business: reply.business, scope: reply.scope, revision: reply.revision, grantState: reply.grantState };
            if (reply.grantState === "revoking") state.pendingGrant = reply.selection;
            return Object.assign({ status: "ok" }, active());
        }
        const change = ["ImportCommit", "Resolve", "Disconnect"].includes(name)
            || name === "Grant" && request.action !== "status" || name === "Receipts" && request.action !== "scan";
        if (reply.scope !== start.scope || !version(reply.revision)
            || reply.revision !== start.revision + (change ? 1 : 0)) return failed("stale");
        if (name === "Delete") {
            state = { phase: "ready" };
            return { status: "ok" };
        }
        if (name === "Review" && "check" in request) {
            if (!Number.isSafeInteger(reply.count) || reply.count < 0) return failed("incomplete");
            return { status: "ok", scope: start.scope, revision: start.revision, count: reply.count };
        }
        if (name === "Evidence") {
            const proof = reply.attestation;
            if (!proof || !["verified", "needs-you"].includes(proof.outcome) || !version(proof.evidenceVersion)
                || !["work", "attempt", "child"].every((key) => opaque(proof[key]) && request[key] === proof[key])
                || proof.evidenceVersion !== request.evidenceVersion) return failed("stale");
            return { status: "ok", scope: start.scope, revision: start.revision, work: proof.work, attempt: proof.attempt,
                child: proof.child, evidenceVersion: proof.evidenceVersion, outcome: proof.outcome };
        }
        if (change) {
            const grantState = name === "Grant" && reply.grantState === "revoked" ? "active"
                : name === "Grant" && ["active", "paused", "revoking"].includes(reply.grantState) ? reply.grantState : start.grantState;
            state = Object.assign({}, start, { revision: reply.revision, grantState,
                pendingGrant: grantState === "revoking" ? start.pendingGrant : null });
        }
        const result = { status: "ok", scope: reply.scope, revision: reply.revision };
        if (name === "Capabilities") {
            result.features = Array.isArray(reply.features) ? reply.features.filter((f) => Object.keys(actions).includes(f)) : [];
            result.direct = result.features.includes("Grant") && Array.isArray(reply.direct) ? reply.direct.filter((id) =>
                ["quickbooks", "brex", "rho", "ramp", "mercury", "gmail", "drive"].includes(id)) : [];
        }
        if (["ImportPreview", "Review"].includes(name) && reply.entries !== undefined) {
            if (!entries(reply.entries)) return failed("incomplete");
            result.entries = reply.entries;
        }
        if (opaque(reply.selection)) result.selection = reply.selection;
        if (name === "Grant" && ["active", "paused", "revoking", "revoked"].includes(reply.grantState)) result.grantState = reply.grantState;
        for (const key of ["count", "rejected"]) {
            if (Number.isSafeInteger(reply[key]) && reply[key] >= 0) result[key] = reply[key];
        }
        return result;
    }
    const api = { active, dispose: invalidate };
    for (const name of Object.keys(actions)) {
        api[name] = beforeOpen.includes(name) ? (fields = {}) => invoke(name, fields)
            : (selection, fields = {}) => invoke(name, fields, selection);
    }
    return Object.freeze(api);
}

function install(camp, modules) {
    if (camp.forced) return;
    const ctx = camp.ctx;
    const books = adapter(ctx);
    ctx.Disposing.Connect(books.dispose);
    camp.pennyLocal = books;
    const installed = (name) => modules && modules[name] && typeof modules[name].installLocal === "function";
    const unavailable = () => ctx.GetService("Dialog").AlertAsync({
        title: "Penny’s local books are unavailable",
        body: "This build can’t open protected books yet. Your existing records stay where they are. No sign-in is required.",
    });
    const open = async () => {
        const result = await books.RecoverLegacy({ action: "inventory" });
        if (result.status === "cancelled") return;
        if (result.status === "locked") return ctx.GetService("Dialog").AlertAsync({
            title: "Local books are locked", body: "Unlock your system vault and try again.",
        });
        if (result.recovery === "pending" || result.recovery === "quarantined") return ctx.GetService("Dialog").AlertAsync({
            title: "Earlier Penny records need attention", body: "Checks are paused until you finish recovery on this computer.",
        });
        return unavailable();
    };
    camp.pennyBooks = { open };
    camp.pennyRoutines = { settings: unavailable };
    for (const [moduleName, id, title] of [["penny_review", "penny-review", "Review Penny’s books"],
        ["penny_confirm", "penny-confirmations", "Reopen Penny’s confirmations"]]) {
        if (!installed(moduleName)) ctx.AddCommand({ id, title, section: "general", run: () => task.spawn(unavailable) });
    }
    if (installed("penny_setup")) return;
    ctx.AddCommand({ id: "penny-books", title: "Set up Penny’s books", section: "general",
        slash: { name: "penny-books", description: "Open local books on this computer" }, run: () => task.spawn(open) });
    ctx.AddSlot({ id: "penny-books", at: "session.header", render(view, props) {
        const member = camp.team.read().members.find((m) => m.preset === "penny");
        if (!member || member.sessionId !== props.sessionId || member.dir !== props.directory) return null;
        const kit = require("./kit");
        kit.begin(view);
        return kit.button({ key: "penny-books-setup", variant: "outline", text: "Books setup", onPress: view.Handler(() => task.spawn(open)) });
    } });
}

module.exports = { adapter, install };

const statuses = ["locked", "denied", "unavailable", "stale", "cancelled", "incomplete"];
const references = ["work", "attempt", "child", "owner", "reference"];
const work = [...references, "evidenceVersion"];
const sources = ["quickbooks", "brex", "rho", "ramp", "mercury"];
const directSource = (id) => sources.includes(id) || id === "gmail" || id === "drive";
const signs = ["negativeCharge", "positiveCharge", "expenseLines"];
const actions = {
    ListBusinesses: [],
    CreateBusiness: ["name"],
    Open: ["business"],
    RecoverLegacy: ["action", "destination"],
    Capabilities: [],
    Grant: ["action", "source", "grant"],
    ImportPreview: ["source", "period", "company", "account", "role", "cardholder", "fileGrant", "grant", "mapping"],
    ImportCommit: ["selection", "picks"],
    Receipts: ["action", "grant"],
    Review: [...work, "check"],
    Resolve: [...work, "selection", "decision"],
    Evidence: work,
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

function validGrant(request) {
    if (request.action === "pause" || request.action === "resume") return !("source" in request) && !("grant" in request);
    if (request.action === "connect") return !("grant" in request) && directSource(request.source);
    return ["status", "revoke", "retry", "purge"].includes(request.action) && !("source" in request) && opaque(request.grant);
}

function validPreview(request) {
    if (![...sources, "manual"].includes(request.source) || typeof request.period !== "string"
        || !/^\d{4}-(0[1-9]|1[0-2])$/.test(request.period)
        || "fileGrant" in request && "grant" in request
        || ["fileGrant", "grant", "account", "company", "cardholder"].some((k) => k in request && !opaque(request[k]))
        || "cardholder" in request && request.role !== "card") return false;
    if (["company", "account", "role"].some((k) => k in request)
        && (!opaque(request.company) || !opaque(request.account) || !["bank", "card", "ledger"].includes(request.role))) return false;
    if (request.source !== "manual") return !("mapping" in request);
    const m = request.mapping;
    if ("grant" in request || !m || typeof m !== "object" || Array.isArray(m)
        || !["iso", "monthFirst", "dayFirst"].includes(m.calendar)
        || !["point", "comma"].includes(m.radix) || !signs.includes(m.sign)) return false;
    const required = ["date", "merchant", "currency", ...(m.sign === "expenseLines" ? ["debit", "credit"] : ["amount"])];
    const headers = new Set();
    const allowed = [...required, "account", "company", "id"];
    for (const key of Object.keys(m)) {
        if (["radix", "calendar", "sign"].includes(key)) continue;
        const value = m[key];
        if (!allowed.includes(key) || typeof value !== "string" || !value.trim() || value.length > 256
            || /[\u0000-\u001f\u007f-\u009f]/.test(value) || headers.has(value)) return false;
        headers.add(value);
    }
    return required.every((k) => Object.keys(m).includes(k));
}

function preview(request, reply) {
    if (!opaque(reply.selection) || !signs.includes(reply.sign) || typeof reply.blocked !== "boolean"
        || request.mapping && request.mapping.sign !== reply.sign || !Array.isArray(reply.entries)
        || reply.entries.length > 500 || reply.count !== reply.entries.length) return null;
    const seen = new Set();
    const decisions = new Map();
    let rejected = 0;
    let replayed = 0;
    for (const row of reply.entries) {
        if (!row || !version(row.row) || seen.has(row.row)) return null;
        seen.add(row.row);
        if (row.state === "rejected") {
            if (typeof row.reason !== "string" || !/^[A-Za-z0-9_]{1,64}$/.test(row.reason)
                || Object.keys(row).some((k) => !["row", "state", "reason"].includes(k))) return null;
            rejected++;
            continue;
        }
        if (Object.keys(row).some((k) => !["row", "state", "selection", "date", "description", "amountMinor", "currency", "kind", "status"].includes(k))
            || typeof row.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)
            || typeof row.description !== "string" || !row.description || typeof row.currency !== "string"
            || !/^[A-Z]{3}$/.test(row.currency) || !Number.isSafeInteger(row.amountMinor) || !row.amountMinor
            || !["charge", "expense", "payment", "refund", "transfer", "unknown"].includes(row.kind)
            || !["posted", "pending", "unknown"].includes(row.status)) return null;
        if (row.state === "replay" || row.state === "superseded") {
            if ("selection" in row) return null;
            if (row.state === "replay") replayed++;
            continue;
        }
        if (!opaque(row.selection) || decisions.has(row.selection)
            || !["new", "candidate", "correction", "settlement"].includes(row.state)) return null;
        decisions.set(row.selection, row.state === "new" ? "add" : row.state === "candidate" ? "keepSeparate" : "update");
    }
    if (reply.rejected !== rejected) return null;
    return { phase: "ready", selection: reply.selection, decisions, rejected, replayed };
}

function validPicks(saved, picks) {
    if (!Array.isArray(picks) || !picks.length || picks.length > saved.decisions.size) return false;
    const seen = new Set();
    for (const pick of picks) {
        if (!pick || !opaque(pick.rowRef) || seen.has(pick.rowRef) || typeof pick.decision !== "string"
            || Object.keys(pick).some((k) => k !== "rowRef" && k !== "decision")
            || saved.decisions.get(pick.rowRef) !== pick.decision) return false;
        seen.add(pick.rowRef);
    }
    return true;
}

function adapter(ctx) {
    let state = { phase: "cold" };
    const current = (expected) => state.phase === "open" && expected && expected.scope === state.scope
        && expected.revision === state.revision && expected.business === state.business;
    const active = () => state.phase === "open" ? Object.freeze({
        business: state.business, scope: state.scope, revision: state.revision, grantState: state.grantState,
        ...(state.pendingGrant ? { pendingGrant: state.pendingGrant } : {}),
    }) : null;
    function invalidate() {
        state = { phase: "disposed" };
    }
    async function invoke(name, fields, expected) {
        if (state.phase === "disposed") return failed("cancelled");
        const slot = name === "Capabilities" ? "offers" : name === "ImportPreview" ? "preview" : null;
        const attempt = slot ? { phase: "unissued" } : null;
        if (slot && current(expected)) {
            if (slot === "offers") state.preview = null;
            state[slot] = attempt;
        }
        if (!fields || typeof fields !== "object" || Array.isArray(fields)
            || Object.keys(fields).some((key) => !actions[name].includes(key))) return failed("denied");
        const request = Object.assign({}, fields);
        let committing;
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
                if (!current(expected)) return failed("stale");
                if (name === "Grant" && !validGrant(request)) return failed("denied");
                if (state.grantState === "paused" && name !== "Delete"
                    && !(name === "Grant" && ["resume", "status", "revoke"].includes(request.action))) return failed("cancelled");
                if (state.grantState === "revoking" && name !== "Delete"
                    && !(name === "Grant" && ["retry", "purge", "status"].includes(request.action)
                        && request.grant === state.pendingGrant)) return failed("denied");
                request.scope = expected.scope;
                request.revision = expected.revision;
                if (["Evidence", "Review", "Resolve"].includes(name)
                    && (!references.every((key) => opaque(request[key])) || !version(request.evidenceVersion))) return failed("denied");
                if (name === "Grant" && request.action === "connect") {
                    if (state.offers?.phase !== "ready" || !state.offers.direct.includes(request.source)) return failed("unavailable");
                    state.offers.direct = [];
                }
                if (name === "ImportPreview") {
                    if (!validPreview(request)) return failed("denied");
                    const offers = state.offers;
                    if (offers?.phase !== "ready" || !offers.canPreview
                        || !(request.grant ? offers.direct : offers.imports).includes(request.source)) return failed("unavailable");
                    if (request.mapping) request.mapping = Object.assign({}, request.mapping);
                }
                if (name === "ImportCommit") {
                    committing = state.preview;
                    if (committing?.phase !== "ready" || request.selection !== committing.selection) return failed("stale");
                    if (!validPicks(committing, request.picks)) return failed("denied");
                    request.picks = request.picks.map((p) => ({ rowRef: p.rowRef, decision: p.decision }));
                    state.preview = null;
                }
                if (name === "Grant" && ["pause", "revoke"].includes(request.action)) {
                    state = Object.assign({}, state, { preview: null, offers: null }, request.action === "pause" ? { grantState: "paused" }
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
        } catch (error) {
            reply = failed(typeof error === "string" ? error : error?.message);
        }
        if (state !== start || slot && state[slot] !== attempt) return failed(state.phase === "disposed" ? "cancelled" : "stale");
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
            if (!proof || !["verified", "needs-you"].includes(proof.outcome)
                || !work.every((key) => request[key] === proof[key] && fields[key] === request[key])) return failed("stale");
            return { status: "ok", outcome: proof.outcome };
        }
        if (name === "ImportCommit" && (!opaque(reply.selection) || reply.count !== request.picks.length
            || reply.updated !== request.picks.filter((p) => p.decision === "update").length
            || reply.replayed !== committing.replayed || reply.rejected !== committing.rejected)) return failed("incomplete");
        if (change) {
            const grantState = name === "Grant" && reply.grantState === "revoked" ? "active"
                : name === "Grant" && ["active", "paused", "revoking"].includes(reply.grantState) ? reply.grantState : start.grantState;
            state = Object.assign({}, start, { revision: reply.revision, grantState, offers: null, preview: null,
                pendingGrant: grantState === "revoking" ? start.pendingGrant : null });
        }
        const result = { status: "ok", scope: reply.scope, revision: reply.revision };
        if (name === "Capabilities") {
            result.features = Array.isArray(reply.features) ? reply.features.filter((f) => Object.keys(actions).includes(f)) : [];
            const canPreview = result.features.includes("ImportPreview") && result.features.includes("ImportCommit");
            result.imports = canPreview && Array.isArray(reply.imports) ? reply.imports.filter((id) => id === "manual" || sources.includes(id)) : [];
            result.direct = result.features.includes("Grant") && Array.isArray(reply.direct) ? reply.direct.filter(directSource) : [];
            state.offers = { phase: "ready", canPreview, imports: result.imports.slice(), direct: result.direct.slice() };
            return result;
        }
        if (name === "ImportPreview") {
            const saved = preview(request, reply);
            if (!saved) return failed("incomplete");
            state.preview = reply.blocked ? null : saved;
            return { ...result, selection: saved.selection, sign: reply.sign, blocked: reply.blocked,
                entries: reply.entries, count: reply.count, rejected: saved.rejected };
        }
        if (name === "ImportCommit") return { ...result, selection: reply.selection, count: reply.count,
            updated: reply.updated, replayed: reply.replayed, rejected: reply.rejected };
        if (name === "Review") {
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
    const api = { active, dispose: invalidate, clear() {
        if (state.phase !== "disposed") state = { phase: "cold" };
    } };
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
        body: "This Penny feature is missing from the installed plugin. Reopen Camp with the signed app and try again. Your records stay on this computer.",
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
        if (result.status !== "ok") {
            console.error("Penny Books inventory: " + result.status);
        } else {
            console.error("Penny Books setup: missing local installer");
        }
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

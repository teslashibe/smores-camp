const when = require("./camp_when");
const kit = require("./kit");
const identity = require("./penny_identity");
const issueKey = identity.issueKey;
const SCHEDULES = ["d-1800", "fri-0900", "first-0900"];
function missingLabel(code) { return ({ authorized_finance_snapshot: "A supported finance connection", google_receipts: "Google receipt access", local_source_unavailable: "Local receipt folder", google_unavailable: "Google receipt access", google_reconnect_required: "Google receipt reconnection", google_source_unavailable: "Google receipt sources", posted_ledger_incomplete: "Complete posted ledger history", pending_feed_unknown: "Pending transaction access", receipt_coverage_incomplete: "Complete receipt coverage", source_coverage_incomplete: "Complete source coverage", source_pending_unknown: "Pending source items" })[code] || String(code).replace(/_/g, " "); }
function windowAt(now) { return SCHEDULES.map((id) => when.latestRun(when.scheduleOf(id).cron, now)).filter(Boolean).sort((a, b) => b.at - a.at)[0] || null; }
function nextAt(now) { return Math.min(...SCHEDULES.map((id) => when.nextRun(when.scheduleOf(id).cron, now)).filter((at) => at !== null)); }
function previousMonth(now) { const d = new Date(now); d.setDate(1); d.setMonth(d.getMonth() - 1); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"); }
function changes(previous, incoming, resolved, complete) {
    const items = Object.assign({}, previous);
    const changed = [], cleared = [];
    for (const next of incoming) {
        const before = items[next.key];
        const fingerprint = JSON.stringify([next.state, next.reasons, next.amount || 0, next.evidence || null]);
        const fresh = !before || before.cleared || before.fingerprint !== fingerprint;
        items[next.key] = Object.assign({}, before, next, { fingerprint, cleared: false, form: fresh ? null : before.form, retiredForms: [...(before?.retiredForms || []), ...(before?.supersededForm ? [before.supersededForm] : []), ...(fresh && before?.form ? [before.form] : [])], supersededForm: null });
        if (fresh) changed.push(next.key);
    }
    for (const key of Object.keys(items)) {
        if (incoming.some((item) => item.key === key) || items[key].cleared) continue;
        if (complete || resolved.includes(key)) { items[key] = Object.assign({}, items[key], { cleared: true }); cleared.push(key); }
    }
    const keys = Object.keys(items).slice(-500);
    return { items: Object.fromEntries(keys.map((key) => [key, items[key]])), changed, cleared };
}
function install(camp, options) {
    if (camp.forced || !camp.routines || !camp.pennyBooks) return;
    const opts = options || {};
    const ctx = camp.ctx;
    const Store = ctx.GetService("Store");
    const Server = ctx.GetService("Server");
    const System = ctx.GetService("System");
    const Dialog = ctx.GetService("Dialog");
    const Toast = ctx.GetService("Toast");
    const saved = Store.Value("penny-checks", { businesses: {}, prompted: {} });
    const changed = ctx.CreateSignal();
    const now = opts.now || (() => Date.now());
    const registered = new Set();
    let jobService = null;
    let adapters = new Set();
    let disposed = false;
    function member() { return camp.team.roster.read().members.find((m) => m.preset === "penny"); }
    function business(id) { return camp.pennyBooks.read().businesses.find((b) => b.id === id); }
    function key(id) { return JSON.stringify([camp.team.roster.scope(), member()?.id || "", id]); }
    function state(id) { return saved.Get().businesses[key(id)] || { items: {}, retryAt: 0, failures: 0 }; }
    function write(id, value) { const before = saved.Get(); saved.Set({ ...before, businesses: { ...before.businesses, [key(id)]: value } }); changed.Fire(); }
    const routineId = (id) => "penny-books-" + id;
    async function access(id) {
        bind();
        const b = business(id); const owner = member();
        if (disposed || !b || b.paused || !owner || !owner.ready || !camp.pennyReceipts || !b.period || !b.lookback || !b.folder && !b.sources.google.version) return null;
        const bound = camp.team.roster.scope();
        let google = null;
        if (b.sources.google.choice === "selected" && b.sources.google.version && camp.googleAccess) google = await camp.googleAccess.connection(owner);
        if (disposed || bound !== camp.team.roster.scope() || business(id)?.paused) return null;
        const localOnly = !google || google.version !== b.sources.google.version || google.account !== b.sources.google.account;
        const result = await camp.pennyReceipts.readiness({ businessId: id, background: true, localOnly });
        return !disposed && bound === camp.team.roster.scope() && !business(id)?.paused && result && result.account === "business:" + id ? result : null;
    }
    async function child(request, ref, checkOrigin = true) {
        if (disposed || !ref || !ref.id || !ref.attemptId || !ref.childSessionId || !await camp.routines.authorize(request)) return false;
        if (!camp.jobs || typeof camp.jobs.get !== "function") return false;
        const work = await camp.jobs.get(ref);
        if (!work || work.scope !== request.scope || work.memberId !== request.memberId || work.ownerSessionId !== request.ownerSessionId || work.attemptId !== ref.attemptId || work.childSessionId !== ref.childSessionId || checkOrigin && (work.origin?.kind !== request.origin.kind || work.origin?.key !== request.origin.key)) return false;
        const result = await Server.RequestAsync("GET", "local:/api/session/" + Server.EncodeUri(ref.childSessionId), null, { timeout: 10 });
        const data = result && result.ok && result.json && result.json.data;
        return Boolean(data && data.parentID === request.ownerSessionId && data.metadata?.campWorkId === ref.id && data.metadata?.campAttemptId === ref.attemptId && await camp.routines.authorize(request));
    }
    async function form(request, ref, id, item) {
        const known = item.form;
        if (known?.confirmed) return known;
        const target = known ? { id: known.workId, attemptId: known.attemptId, childSessionId: known.childSessionId } : ref;
        if (!await child(request, target, !known)) return null;
        const formId = known?.id || "frm_penny_" + System.RandomId();
        const pending = known || { id: formId, workId: target.id, attemptId: target.attemptId, childSessionId: target.childSessionId, fingerprint: item.fingerprint, confirmed: false };
        const path = "local:/api/session/" + Server.EncodeUri(target.childSessionId) + "/form";
        const persist = (value) => {
            if (request.scope !== camp.team.roster.scope() || business(id)?.paused || disposed) return;
            const previous = state(id);
            if (previous.items[item.key]?.fingerprint !== item.fingerprint) return;
            write(id, { ...previous, items: { ...previous.items, [item.key]: { ...previous.items[item.key], form: value } } });
        };
        if (known) {
            const check = await Server.RequestAsync("GET", path + "/" + Server.EncodeUri(formId), null, { timeout: 10 });
            if (!await child(request, target, !known)) return null;
            const data = check?.ok && check.json?.data;
            if (data?.metadata?.pennyBusiness === id && data.metadata.pennyIssue === item.key && data.metadata.fingerprint === item.fingerprint && data.metadata.campWorkId === target.id && data.metadata.campAttemptId === target.attemptId) { const confirmed = { ...pending, confirmed: true }; persist(confirmed); return confirmed; }
            if (check?.status !== 404) return pending;
        }
        if (!await child(request, target, !known)) return null;
        persist(pending);
        const result = await Server.RequestAsync("POST", path, {
            id: formId, title: "Penny has a bookkeeping item to review", metadata: { campWorkId: target.id, campAttemptId: target.attemptId, pennyBusiness: id, pennyIssue: item.key, fingerprint: item.fingerprint },
            fields: [{ key: "next", type: "string", title: item.title, description: "Open the linked item to review its evidence, no posting or sending is authorized", required: true, options: [{ value: "review", label: "Review this item" }, { value: "later", label: "Later" }] }],
        }, { timeout: 10 });
        if (!await child(request, target, !known)) return null;
        const value = result?.ok ? { ...pending, confirmed: true } : pending;
        persist(value);
        return value;
    }

    async function clearForm(request, id, item) {
        if (!item.form || !await child(request, { id: item.form.workId, attemptId: item.form.attemptId, childSessionId: item.form.childSessionId }, false)) return;
        const path = "local:/api/session/" + Server.EncodeUri(item.form.childSessionId) + "/form/" + Server.EncodeUri(item.form.id);
        const check = await Server.RequestAsync("GET", path, null, { timeout: 10 });
        if (!await child(request, { id: item.form.workId, attemptId: item.form.attemptId, childSessionId: item.form.childSessionId }, false)) return false;
        if (check?.status === 404) return true;
        const data = check && check.ok && check.json && check.json.data;
        if (data?.metadata?.pennyBusiness !== id || data.metadata.pennyIssue !== item.key || data.metadata.fingerprint !== item.form.fingerprint || data.metadata.campWorkId !== item.form.workId || data.metadata.campAttemptId !== item.form.attemptId || !await camp.routines.authorize(request)) return;
        const result = await Server.RequestAsync("DELETE", path + "?message=" + Server.EncodeUri("Penny found matching evidence"), null, { timeout: 10 });
        return Boolean((result?.ok || result?.status === 404) && await camp.routines.authorize(request));
    }
    async function retireForms(request, id, authorized) {
        for (const item of Object.values(state(id).items)) {
            const retired = [...(item.retiredForms || []), ...(item.cleared && item.form ? [item.form] : [])];
            for (const form of retired) {
                if (!await authorized() || !await clearForm(request,id,{...item,form}) || !await authorized()) continue;
                const previous = state(id), current = previous.items[item.key];
                if (!current || current.fingerprint !== item.fingerprint) continue;
                const updated = {...current, retiredForms:(current.retiredForms || []).filter((value)=>value.id !== form.id)};
                if (current.cleared && current.form?.id === form.id) updated.form = null;
                write(id,{...previous,items:{...previous.items,[item.key]:updated}});
            }
        }
    }
    async function evidence(request, ref, id, output, authorizeBatch) {
        if (!await authorizeBatch() || !await child(request,ref)) return null;
        const messageId = "msg_penny_" + ref.attemptId;
        const text = ["Penny read-only check", output.summary, "Business: " + business(id).name, "Period: " + output.period, "Missing sources: " + (output.missingSources.map(missingLabel).join(", ") || "None declared"), "Source notices: " + (output.sourceNotices.join(", ") || "None reported"), "Prior month " + output.monthly.period + ": " + output.monthly.receipts + " receipt candidates, coverage incomplete", "Review items: " + output.items.length, ...output.items.slice(0,50).map((item) => "- " + item.title + " (" + item.state + ")"), "No balances inferred, messages sent or ledger entries posted", "Camp is verifying this read-only report"].join("\n");
        const metadata = {campWorkId:ref.id,campAttemptId:ref.attemptId,pennyBusiness:id,pennyNativeReport:true};
        const path = "local:/api/session/" + Server.EncodeUri(ref.childSessionId);
        const result = await Server.RequestAsync("POST",path+"/synthetic",{id:messageId,text,description:output.summary,metadata,resume:false},{timeout:10});
        if (result?.ok && result.json?.data?.id===messageId) return {messageId,confirmed:true,kind:"native-note",verifiedCompletion:false};
        if (!await authorizeBatch() || !await child(request,ref)) return {messageId,confirmed:false,kind:"native-note",verifiedCompletion:false};
        const pending = await Server.RequestAsync("GET",path+"/inbox",null,{timeout:10});
        const confirmed = pending?.ok && Array.isArray(pending.json?.data) && pending.json.data.some((item) => item.id===messageId && item.type==="synthetic" && item.payload?.metadata?.campWorkId===ref.id && item.payload.metadata.campAttemptId===ref.attemptId && item.payload.metadata.pennyBusiness===id);
        return {messageId,confirmed:Boolean(confirmed),kind:"native-note",verifiedCompletion:false};
    }
    async function run(id, request, ref, authorizeBatch) {
        const b = business(id);
        if (!b || b.paused || request.operation?.routineId !== routineId(id) || !await child(request, ref) || !await authorizeBatch()) return { blocked: true, reason: "Penny is paused, access changed or work is not bound" };
        const previous = state(id);
        if (previous.output?.workId === ref.id && previous.output.childSessionId === ref.childSessionId && !previous.stale) {
            const pending = Object.values(previous.items).find((item) => !item.cleared && item.form && !item.form.confirmed);
            if (pending && await authorizeBatch()) await form(request, ref, id, pending);
            await retireForms(request,id,authorizeBatch);
            if (!await authorizeBatch() || !await child(request,ref)) return {blocked:true};
            return previous.output;
        }
        if (previous.retryAt > now()) return { stale: true, retryAt: previous.retryAt };
        const scope = request.scope;
        const batch = async () => Boolean(!disposed && scope === camp.team.roster.scope() && !business(id)?.paused && await authorizeBatch() && await child(request, ref));
        const localOnly = !request.source.capabilities.some((cap) => cap === "gmail_receipts" || cap === "drive_receipts");
        const sourceOptions = { businessId: id, background: true, localOnly, quiet: true };
        try {
            if (!await batch()) return { blocked: true };
            const collected = await camp.pennyReceipts.collect(sourceOptions);
            if (!collected || collected.business !== id || !await batch()) throw new Error("Receipt coverage unavailable");
            const receipts = collected.receipts.slice();
            let offset = collected.next_offset;
            for (let page = 0; offset && page < 24; page += 1) {
                if (!await batch()) return { blocked: true };
                const next = await camp.pennyReceipts.list(offset, sourceOptions);
                if (!next || next.business !== id || !await batch()) throw new Error("Receipt coverage unavailable");
                receipts.push(...next.receipts); offset = next.next_offset;
            }
            let matching = null;
            // The default build has no authorized native finance snapshot route.
            // A deterministic prepared match is injected only by a bound adapter.
            if (opts.match && await batch()) matching = await opts.match({ request, receipt: ref, business: b, receipts, authorizeBatch: batch });
            if (matching && (matching.scope !== scope || matching.business !== id || matching.period !== b.period)) throw new Error("Match binding changed");
            if (!await batch()) return { blocked: true };
            const records = matching?.evidence?.records || [];
            const unresolved = (p) => p.state !== "matched" ? p.state : p.reasons.includes("receipt_selection_ambiguous") ? "ambiguous" : !p.receipts.length ? p.reasons.includes("receipt_coverage_incomplete") ? "insufficient_coverage" : "missing_receipt" : null;
            const incoming = matching ? matching.proposals.filter((p) => unresolved(p)).map((p) => {
                const state = unresolved(p);
                const row = identity.primary(p, matching.evidence);
                return { key: issueKey(p, matching.evidence), title: state === "missing_receipt" ? "Find the missing receipt" : "Review this bookkeeping item", state, reasons: state === "missing_receipt" ? ["missing_receipt"] : p.reasons, amount: Math.abs(row?.amount || 0), version: row?.version || "", evidence: row ? [row.amount,row.currency,row.date,row.merchantKey,row.kind,row.status,row.personal] : null, priority: state === "ambiguous" ? 100 : state === "personal_review" ? 80 : state === "missing_receipt" ? 60 : 40 };
            }) : receipts.filter((r) => r.fields.exception).map((r) => ({ key: "receipt:" + r.id, title: "Review a receipt that needs more information", state: "ambiguous", reasons: [r.fields.exception], amount: 0, version: r.id, priority: 50 }));
            const resolved = matching ? matching.proposals.filter((p) => !unresolved(p)).flatMap((p) => [issueKey(p, matching.evidence), ...p.receipts.map((id) => "receipt:" + id), ...p.records.flatMap((key) => { const r = records.find((r) => r.key === key); return r ? [identity.recordKey(r)] : []; })]) : receipts.filter((r) => !r.fields.exception).map((r) => "receipt:" + r.id);
            const complete = Boolean(matching?.coverage.complete && collected.coverage === "complete" && !offset && !collected.exceptions.length);
            const updates = changes(previous.items, incoming, resolved, complete);
            const items = Object.values(updates.items).filter((item) => !item.cleared).sort((a, b) => b.priority - a.priority || b.amount - a.amount || (a.key < b.key ? -1 : 1));
            const sourceFailed = collected.exceptions.some((code) => ["local_source_unavailable", "google_unavailable", "google_reconnect_required", "google_source_unavailable"].includes(code));
            const failures = sourceFailed ? previous.failures + 1 : 0;
            const retryAt = sourceFailed ? now() + Math.min(3600000, 60000 * Math.pow(2, Math.min(failures - 1, 6))) : 0;
            const output = { modes: SCHEDULES.filter((schedule) => !previous.output || when.latestRun(when.scheduleOf(schedule).cron, now()).at > previous.output.checkedAt), scope, business: id, period: b.period, checkedAt: now(), lastSuccessfulRead: sourceFailed ? previous.output?.lastSuccessfulRead || null : now(), complete, receiptCount: receipts.length, missingSources: [...new Set([...(matching ? matching.coverage.reasons : ["authorized_finance_snapshot"]), ...collected.exceptions.filter((code) => ["local_source_unavailable", "google_unavailable", "google_reconnect_required", "google_source_unavailable"].includes(code)), ...(b.sources.google.choice === "selected" && localOnly ? ["google_receipts"] : [])])], sourceNotices: collected.exceptions, items, changes: updates.changed, cleared: updates.cleared, month: previousMonth(now()), monthly: { period: previousMonth(now()), receipts: receipts.filter((r) => r.fields.date?.startsWith(previousMonth(now()) + "-")).length, complete: false }, workId: ref.id, childSessionId: ref.childSessionId, summary: receipts.length + " receipt candidates, " + items.length + " items to review, coverage " + (complete ? "checked" : "incomplete"), balances: null, sends: 0, posts: 0 };
            output.summary += "; prior month " + output.monthly.period + ": " + output.monthly.receipts + " receipt candidates, coverage incomplete";
            output.evidence = await evidence(request,ref,id,output,batch);
            output.state = "verifying";
            if (!output.evidence?.confirmed) output.summary += ", report delivery unconfirmed";
            if (!await batch()) return {blocked:true};
            write(id, { ...previous, items: updates.items, output, failures, retryAt, stale: sourceFailed });
            await retireForms(request,id,batch);
            const highest = items.map((item) => state(id).items[item.key]).find((item) => !(item.retiredForms || []).length);
            if (highest && !highest.form?.confirmed && await batch()) output.needsYou = await form(request, ref, id, highest);
            if (!await batch()) return {blocked:true};
            changed.Fire();
            return output;
        } catch (_) {
            if (!await camp.routines.authorize(request)) return { blocked: true };
            const failures = previous.failures + 1;
            const retryAt = now() + Math.min(3600000, 60000 * Math.pow(2, Math.min(failures - 1, 6)));
            write(id, { ...previous, failures, retryAt, stale: true });
            return { stale: true, retryAt, complete: false, reason: "Penny’s receipt coverage is incomplete" };
        }
    }
    function bind() {
        if (camp.jobs !== jobService) { jobService = camp.jobs; adapters = new Set(); }
        if (!jobService || typeof jobService.register !== "function") return;
        for (const id of registered) if (!adapters.has(id)) {
            jobService.register(routineId(id), { authorize: async (request) => Boolean(request.operation?.routineId === routineId(id) && request.source.account === "business:" + id && await access(id)), execute: (request, ref, authorizeBatch) => run(id, request, ref, authorizeBatch) });
            adapters.add(id);
        }
    }
    function setup() {
        if (disposed) return;
        const owner = member(); if (!owner) return;
        const context = camp.team.roster.scope();
        const books = camp.pennyBooks.read();
        for (const b of books.businesses) if (/^[a-z0-9-]{1,200}$/.test(b.id) && !registered.has(b.id)) {
            camp.routines.register({ id: routineId(b.id), preset: "penny", schedule: "d-1800", capabilities: ["local_receipts", "gmail_receipts", "drive_receipts"], capabilitiesMode: "any", mode: "deterministic", defaultOn: true, brief: "Run Penny’s bound read-only receipt checks, preserve incomplete coverage and never post or send", access: () => access(b.id), window: windowAt, nextAt });
            registered.add(b.id);
        }
        bind();
        const needed = !books.business || !books.business.period || !books.business.lookback || !books.business.folder && !books.business.sources.google.version;
        const promptKey = JSON.stringify([context, owner.id, books.active || "setup"]);
        if (needed && !books.business?.paused && !saved.Get().prompted[promptKey]) {
            const before = saved.Get();saved.Set({ ...before, prompted: { ...before.prompted, [promptKey]: true } });
            Toast.Show({ title: "Finish Penny’s Books setup", description: "Choose a business, receipt source and period, or keep receipts locally", actions: [{ label: "Books setup", run: () => camp.pennyBooks.open() }] });
        }
        changed.Fire();
    }
    async function openList(id) {
        const context = camp.team.roster.scope();
        const previous = state(id);
        const items = Object.values(previous.items).filter((item) => !item.cleared);
        const selected = await Dialog.SelectAsync({ title: "Penny’s bookkeeping review", body: "Coverage remains incomplete until every required source is checked", options: items.slice(0,200).map((item) => ({ value:item.key, label:item.title })) });
        if (context !== camp.team.roster.scope() || !business(id)) return;
        const item = items.find((item) => item.key===selected);
        if (item && camp.pennyReview) await camp.pennyReview.open({ businessId:id, issueKey:item.key, workId:item.form?.workId || previous.output?.workId });
        else if (item && camp.work) camp.work.open(item.form?.workId || previous.output?.workId, false);
    }
    async function settings() {
        const books = camp.pennyBooks.read();const b = books.business;const owner = member();
        if (!b || !owner) return camp.pennyBooks.open();
        const status = await camp.routines.status(owner.id, routineId(b.id));const previous = state(b.id);
        const choice = await Dialog.SelectAsync({ title: "Penny checks for " + b.name, body: "Daily 18:00, Friday 09:00 and the first of the month 09:00, in local time\nOverlapping or missed windows coalesce while this Mac is awake\nNo model calls, sending or posting\n" + (b.paused ? "Paused" : status.blocker || (previous.stale ? "Coverage stale" : "Read-only checks ready")) + "\nLast successful read: " + (previous.output?.lastSuccessfulRead ? new Date(previous.output.lastSuccessfulRead).toLocaleString() : "Not read yet") + "\nNext: " + (b.paused ? "Paused" : status.nextAt ? new Date(status.nextAt).toLocaleString() : "Not scheduled") + "\nMissing: " + (previous.output?.missingSources.map(missingLabel).join(", ") || "Check source readiness"), options: [{ value: "toggle", label: b.paused ? "Resume this business" : "Pause this business" }, { value: "items", label: "Open the linked review list" }] });
        if (books.scope !== camp.pennyBooks.read().scope || books.active !== camp.pennyBooks.read().active) return;
        if (choice === "toggle") { camp.pennyBooks.pause(b.id, !b.paused); await camp.routines.configure(owner.id, routineId(b.id), b.paused); }
        if (choice === "items") await openList(b.id);
    }
    const api = { run, settings, access, state, openList, changed };
    camp.pennyRoutines = api;
    ctx.AddSlot({ id: "penny-checks", at: "session.header", render(view, props) {
        const owner = member();
        if (!owner || !props || owner.sessionId !== props.sessionId || owner.directory !== props.directory) return null;
        changed.Version();
        kit.begin(view);
        const onPress = view.Handler(() => settings());
        if (props.compact) {
            return kit.iconButton
                ? kit.iconButton({ key: "penny-checks-button", icon: "sliders", size: 28, label: "Penny checks", help: "Penny checks", onPress })
                : kit.button({ key: "penny-checks-button", icon: "sliders", label: "Penny checks", help: "Penny checks", variant: "ghost", size: "sm", onPress });
        }
        return kit.button({ key: "penny-checks-button", text: "Penny checks", label: "Penny checks", help: "Penny checks", variant: "ghost", size: "sm", onPress });
    } });
    camp.team.changed.Connect(() => task.defer(setup));
    camp.pennyBooks.changed.Connect(() => task.defer(() => { setup(); Promise.resolve(camp.routines.reconcile()).catch(() => null); }));
    if (camp.googleAccess) camp.googleAccess.changed.Connect(() => task.defer(() => camp.routines.reconcile()));
    ctx.Disposing.Connect(() => { disposed = true; });
    task.defer(setup);
    camp.routines.start();
    return api;
}
module.exports = { install, windowAt, nextAt, previousMonth, changes };

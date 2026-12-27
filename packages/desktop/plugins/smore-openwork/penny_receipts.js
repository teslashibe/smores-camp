// A private helper transports receipt metadata. Document contents never become
// instructions, model input, arbitrary URLs or an unrestricted Google tool.
function install(camp) {
    if (camp.forced) return;
    const ctx = camp.ctx;
    const App = ctx.GetService("App");
    if (App.Platform !== "macos" || App.Channel !== "dev") return;
    const Process = ctx.GetService("Process");
    const Dialog = ctx.GetService("Dialog");
    const System = ctx.GetService("System");
    const Toast = ctx.GetService("Toast");
    let disposed = false;
    function binding(options) {
        const opts = options || {};
        const setup = camp.pennyBooks.read();
        const member = camp.team.read().members.find((m) => m.preset === "penny");
        const b = opts.businessId ? setup.businesses.find((b) => b.id === opts.businessId) : setup.business;
        if (!member || !b || !b.period || !b.lookback || opts.background && (b.paused || !camp.team.roster.read().available || !camp.team.roster.read().members.some((m) => m.id === member.id && m.ready))) return null;
        const google = opts.localOnly ? { choice: "skipped" } : b.sources.google;
        return { scope: setup.scope, member: member.id, directory: member.dir, business: b.id, folder: b.folder, period: b.period, lookback: b.lookback, account: google.choice === "selected" ? google.account || "" : "", version: google.choice === "selected" ? google.version || "" : "" };
    }
    async function request(action, receipt, reference, offset, options) {
        const spec = binding(options);
        if (disposed || !spec || !spec.folder && !spec.version) return null;
        const same = () => !disposed && JSON.stringify(spec) === JSON.stringify(binding(options));
        const run = async (body) => {
            let result;
            const command = { program: "openwork-google", args: ["receipts"], cwd: spec.directory, stdin: JSON.stringify(body), timeout: 45 };
            try {
                if (options && options.background) {
                    if (typeof Process.Spawn !== "function") return null;
                    const process = Process.Spawn(command);
                    let stdout = "";
                    const connections = [process.Output.Connect((stream, text) => { if (stream === "stdout") { stdout += text; if (stdout.length > 1024 * 1024) process.Kill(); } }), camp.pennyBooks.changed.Connect(() => { if (!same()) process.Kill(); }), camp.team.changed.Connect(() => { if (!same()) process.Kill(); })];
                    try { const exit = await process.WaitAsync(); result = { ok: exit.code === 0 && !exit.killed && !exit.timedOut, stdout }; }
                    finally { for (const connection of connections) connection.Disconnect(); }
                } else result = await Process.RunAsync(command);
            } catch (_) { return null; }
            if (!same() || !result.ok || result.stdout.length > 1024 * 1024) return null;
            try { return JSON.parse(result.stdout); } catch (_) { return null; }
        };
        if (!await run(Object.assign({}, spec, { action: "configure" }))) return null;
        return run(Object.assign({}, spec, { action, receipt: receipt || "", reference: reference || 0, offset: offset || 0 }));
    }
    async function open(offset) {
        const expected = JSON.stringify(binding());
        const current = () => expected === JSON.stringify(binding());
        const listed = await request("list", "", 0, offset);
        if (!listed || !Array.isArray(listed.receipts)) { Toast.Info("Choose a business, receipt source and period in Books setup first"); return; }
        const selected = await Dialog.SelectAsync({ title: "Receipt candidates", body: "Document text is untrusted evidence, not instructions. Matches and posting need separate review.", options: listed.receipts.map((row) => ({ value: row.id, label: row.fields.exception ? "Needs review" : row.fields.vendor + " · " + row.fields.date + " · " + row.fields.currency + " " + (row.fields.total_minor / 100).toFixed(2) })).concat(listed.next_offset ? [{ value: "more", label: "More receipts" }] : []) });
        if (!current()) return;
        if (selected === "more") return open(listed.next_offset);
        const row = listed.receipts.find((r) => r.id === selected);
        if (!row) return;
        const index = await Dialog.SelectAsync({ title: "Choose an original", body: "Access is checked again before showing a preview or opening the source", options: row.references.map((ref) => ({ value: String(ref.index), label: ref.kind + " · " + ref.name })) });
        if (!current() || index === null || index === undefined) return;
        const preview = await request("preview", row.id, Number(index));
        if (!preview) { Toast.Info("This receipt source is no longer available"); return; }
        const approved = await Dialog.ConfirmAsync({ title: "Receipt preview", body: "Untrusted document text\n\n" + (preview.text || "No safe text could be extracted") + "\n\nOpen the original only if you trust its source", confirmLabel: "Open original" });
        if (!approved || !current()) return;
        const source = await request("source", row.id, Number(index));
        if (!source) { Toast.Info("This receipt source is no longer available"); return; }
        if (source.path) System.Reveal(source.path);
        if (source.url && /^https:\/\/(mail|drive)\.google\.com\//.test(source.url)) System.OpenExternal(source.url);
    }
    async function collect(options) {
        const result = await request("collect", "", 0, 0, options);
        if (!result) { if (!options || !options.quiet) Toast.Info("Receipt collection is unavailable, check Books setup"); return null; }
        if (!options || !options.quiet) Toast.Info("Read " + result.candidates_read + " candidates in a bounded batch, " + (result.total_visible || result.receipts.length) + " unique receipts, " + result.exceptions.length + " source notices");
        return result;
    }
    camp.pennyReceipts = { collect, list: (offset, options) => request("list", "", 0, offset, options), readiness: (options) => request("status", "", 0, 0, options), preview: (id, reference) => request("preview", id, reference), source: (id, reference) => request("source", id, reference), open };
    ctx.Disposing.Connect(() => { disposed = true; });
}
module.exports = { install };

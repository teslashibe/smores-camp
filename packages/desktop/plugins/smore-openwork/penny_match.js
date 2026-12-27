// Deterministic suggestions only. A match is evidence, never permission to post.
function days(a, b) { return Math.abs(Date.parse(a) - Date.parse(b)) / 86400000; }
function stable(a, b) { return a.references.some((ref) => b.references.includes(ref)); }
function samePurchase(a, b) { return a.currency === b.currency && a.amount === b.amount && days(a.date, b.date) <= 3 && a.merchantKey !== "unknown" && a.merchantKey !== "" && a.merchantKey === b.merchantKey; }
function receiptCandidate(r, receipt) { return !receipt.exception && r.amount < 0 && receipt.amount === -r.amount && receipt.currency === r.currency && days(receipt.date, r.date) <= 3 && receipt.merchantKey === r.merchantKey && r.merchantKey !== "unknown" && r.merchantKey !== ""; }
function match(data) {
    const reasons = [];
    if (!data.mappingConfirmed) reasons.push("company_mapping_unconfirmed");
    if (!data.coverage.ledgerComplete) reasons.push("posted_ledger_incomplete");
    if (!data.coverage.pendingKnown) reasons.push("pending_feed_unknown");
    if (!data.coverage.receiptsComplete) reasons.push("receipt_coverage_incomplete");
    for (const account of data.accounts.filter((a) => a.active && a.role !== "ledger")) {
        const coverage = data.coverage.sources.find((f) => f.connection === account.connection && f.account === account.id);
        if (!coverage || coverage.status !== "complete") reasons.push("source_coverage_incomplete");
        if (!coverage || coverage.pending !== "complete") reasons.push("source_pending_unknown");
    }
    // A failed selected source may be absent from the returned account list.
    // Its explicit coverage evidence still fences the whole reviewed period.
    for (const feed of data.coverage.sources) {
        if (feed.status !== "complete") reasons.push("source_coverage_incomplete");
        if (feed.pending !== "complete") reasons.push("source_pending_unknown");
        if (!data.accounts.some((a) => a.active && a.role !== "ledger" && a.connection === feed.connection && a.id === feed.account)) reasons.push("source_account_missing");
    }
    if (!data.accounts.some((a) => a.active && a.role === "ledger")) reasons.push("active_ledger_account_missing");
    if (data.records.some((r) => !r.active || r.versionConflict || r.status === "unknown" || r.kind === "unknown")) reasons.push("invalid_or_conflicting_source_records");
    const complete = reasons.length === 0;
    const records = data.records;
    const allExpenses = records.filter((r) => r.kind === "expense" && r.amount < 0);
    const expenses = allExpenses.filter((r) => r.status === "posted");
    const charges = records.filter((r) => r.kind === "charge" && r.amount < 0);
    const proposals = [];
    const used = new Set();
    const usedReceipts = new Set();
    const base = (row, state, why, extra) => Object.assign({ id: "record:" + row.key, business: data.business, company: data.company, period: data.period, state, reasons: why, records: [row.key], receipts: [], createExpense: false, category: null, requiresReview: true, authorizedToPost: false, untrusted: true }, extra || {});
    const valid = (r) => r.active && !r.versionConflict && r.status !== "unknown" && r.date.startsWith(data.period + "-");
    const eligible = expenses.filter(valid);
    const owners = new Map(eligible.map((expense) => [expense.key, charges.filter((charge) => valid(charge) && stable(charge, expense)).map((charge) => charge.key)]));
    const candidates = new Map(charges.map((charge) => {
        const direct = eligible.filter((expense) => owners.get(expense.key).includes(charge.key));
        return [charge.key, direct.length ? direct : eligible.filter((expense) => samePurchase(charge, expense) && owners.get(expense.key).length === 0)];
    }));
    const ledgerCandidates = (charge) => candidates.get(charge.key);
    // A charge plus its unique posted ledger match is one purchase. Other
    // ledger rows remain separate receipt claimants, including pending rows.
    const purchase = new Map();
    for (const expense of eligible) {
        const linked = charges.filter((charge) => valid(charge) && !charge.personal && !expense.personal && ledgerCandidates(charge).length === 1 && ledgerCandidates(charge)[0].key === expense.key && expense.currency === charge.currency && expense.amount === charge.amount && days(expense.date, charge.date) <= 3);
        if (linked.length === 1) purchase.set(expense.key, linked[0].key);
    }
    const uniqueReceipt = (receipt) => new Set(records.filter((row) => valid(row) && ["charge", "expense"].includes(row.kind) && receiptCandidate(row, receipt)).map((row) => purchase.get(row.key) || row.key)).size === 1;
    const receiptCandidates = (row) => data.receipts.filter((r) => receiptCandidate(row, r));
    for (const row of charges) {
        if (used.has(row.key)) continue;
        if (row.personal) { proposals.push(base(row, "personal_review", ["personal_selection_never_learned"])); continue; }
        if (!valid(row)) { proposals.push(base(row, row.versionConflict ? "ambiguous" : "insufficient_coverage", [row.versionConflict ? "conflicting_source_versions" : "inactive_unknown_or_outside_period"])); continue; }
        const ledger = ledgerCandidates(row);
        const receipts = receiptCandidates(row);
        const receipt = receipts.length === 1 && uniqueReceipt(receipts[0]) ? receipts[0] : null;
        const reversed = ledger.length === 1 ? charges.filter((r) => valid(r) && ledgerCandidates(r).some((e) => e.key === ledger[0].key)) : [];
        if (ledger.length > 1 || ledger.length === 1 && reversed.length !== 1 || ledger.length === 0 && (receipts.length > 1 || receipts.length === 1 && !receipt)) {
            proposals.push(base(row, "ambiguous", ["multiple_plausible_purchases"], { candidates: ledger.map((r) => r.key), receipts: receipts.map((r) => r.id) })); continue;
        }
        if (ledger.length === 1) {
            const expense = ledger[0];
            if (expense.personal || expense.currency !== row.currency || expense.amount !== row.amount || days(expense.date, row.date) > 3) {
                proposals.push(base(row, "ambiguous", ["stable_reference_disagrees_with_purchase"], { candidates: [expense.key] })); continue;
            }
            used.add(expense.key);
            if (receipt && !receipt.personal) usedReceipts.add(receipt.id);
            proposals.push(base(row, stable(row, expense) ? "matched" : "suggested", [stable(row, expense) ? "stable_posted_reference" : "existing_posted_purchase_candidate", ...(receipts.length && !receipt ? ["receipt_selection_ambiguous"] : []), ...(!receipts.length ? [data.coverage.receiptsComplete ? "missing_receipt" : "receipt_coverage_incomplete"] : [])], { records: [row.key, expense.key], receipts: receipt && !receipt.personal ? [receipt.id] : [], existingExpense: expense.key })); continue;
        }
        if (!row.merchantKey || row.merchantKey === "unknown") { proposals.push(base(row, "ambiguous", ["merchant_evidence_unusable"])); continue; }
        // A possible split, FX purchase or conflicting stable reference must not
        // become a fresh expense simply because exact matching found nothing.
        const related = allExpenses.filter((e) => stable(row, e) || days(e.date, row.date) <= 3 && e.merchantKey === row.merchantKey);
        const partialReceipts = data.receipts.filter((r) => !r.exception && days(r.date, row.date) <= 3 && r.merchantKey === row.merchantKey && (r.currency !== row.currency || r.amount !== -row.amount));
        const shared = charges.filter((r) => r !== row && valid(r) && days(r.date, row.date) <= 3 && r.merchantKey === row.merchantKey && r.amount === row.amount && r.currency === row.currency);
        if (related.length || partialReceipts.length || shared.length) { proposals.push(base(row, "ambiguous", ["split_currency_or_unresolved_purchase"], { candidates: related.map((r) => r.key) })); continue; }
        if (receipt?.personal) { proposals.push(base(row, "personal_review", ["personal_selection_never_learned"], { receipts: [receipt.id] })); continue; }
        if (!complete) { proposals.push(base(row, "insufficient_coverage", reasons.slice(), { receipts: receipt ? [receipt.id] : [] })); continue; }
        if (!receipt) { proposals.push(base(row, "missing_receipt", ["no_unique_receipt_evidence"])); continue; }
        usedReceipts.add(receipt.id);
        const history = data.history.filter((h) => h.merchantKey === row.merchantKey && h.currency === row.currency);
        const categories = [...new Set(history.map((h) => h.connection + "\u0000" + h.account + "\u0000" + h.category))];
        proposals.push(base(row, "suggested", ["unique_currency_amount_date_merchant", "human_review_required"], { receipts: [receipt.id], createExpense: row.status === "posted", category: categories.length === 1 ? { connection: history[0].connection, account: history[0].account, category: history[0].category } : null }));
    }
    for (const row of records.filter((r) => !used.has(r.key) && !charges.includes(r))) {
        if (row.personal) { proposals.push(base(row, "personal_review", ["personal_selection_never_learned"])); continue; }
        if (!valid(row)) { proposals.push(base(row, "insufficient_coverage", [row.versionConflict ? "conflicting_source_versions" : "inactive_unknown_or_outside_period"])); continue; }
        if (row.kind === "payment" || row.kind === "transfer") {
            const pair = records.filter((r) => r !== row && valid(r) && !r.personal && ["payment", "transfer"].includes(r.kind) && (r.account !== row.account || r.connection !== row.connection) && r.currency === row.currency && r.amount === -row.amount && days(r.date, row.date) <= 3 && stable(row, r));
            const reverse = pair.length === 1 ? records.filter((r) => r !== pair[0] && valid(r) && !r.personal && ["payment", "transfer"].includes(r.kind) && (r.account !== pair[0].account || r.connection !== pair[0].connection) && r.currency === pair[0].currency && r.amount === -pair[0].amount && days(r.date, pair[0].date) <= 3 && stable(r, pair[0])) : [];
            const unique = pair.length === 1 && reverse.length === 1;
            proposals.push(base(row, unique ? "likely_transfer" : "ambiguous", [unique ? "two_sided_transfer_evidence" : "transfer_requires_two_unambiguous_legs"], { counterparts: pair.map((r) => r.key) })); continue;
        }
        if (row.kind === "refund") { proposals.push(base(row, "suggested", ["refund_retains_separate_identity", "human_review_required"])); continue; }
        if (row.kind === "expense" && row.status === "posted" && row.amount < 0) {
            const receipts = receiptCandidates(row).filter((r) => !usedReceipts.has(r.id) && !r.personal);
            const unique = receipts.length === 1 && uniqueReceipt(receipts[0]);
            if (unique) usedReceipts.add(receipts[0].id);
            const state = unique ? "matched" : receipts.length ? "ambiguous" : data.coverage.receiptsComplete ? "missing_receipt" : "insufficient_coverage";
            proposals.push(base(row, state, ["existing_posted_expense", ...(unique ? [] : [receipts.length ? "receipt_selection_ambiguous" : data.coverage.receiptsComplete ? "missing_receipt" : "receipt_coverage_incomplete"])], { existingExpense: row.key, receipts: unique ? [receipts[0].id] : [] })); continue;
        }
        proposals.push(base(row, "ambiguous", ["source_kind_or_sign_requires_review"]));
    }
    for (const receipt of data.receipts.filter((r) => !usedReceipts.has(r.id))) proposals.push({ id: "receipt:" + receipt.id, business: data.business, company: data.company, period: data.period, state: receipt.personal ? "personal_review" : receipt.exception ? "ambiguous" : "insufficient_coverage", reasons: [receipt.personal ? "personal_selection_never_learned" : receipt.exception || "receipt_has_no_unique_source_match"], records: [], receipts: [receipt.id], createExpense: false, category: null, requiresReview: true, authorizedToPost: false, untrusted: true });
    proposals.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    return { business: data.business, company: data.company, period: data.period, scope: data.scope, coverage: { complete, reasons: [...new Set(reasons)], pendingKnown: data.coverage.pendingKnown, reconciliationConfirmed: false }, proposals, rulesLearned: 0 };
}
module.exports = { match };

// This boundary accepts normalized read snapshots, never credentials or native
// finance grants. The caller supplies the business mapping it already verified.
const matching = require("./penny_match");
const KINDS = ["charge", "expense", "payment", "refund", "transfer", "unknown"];
function text(value, limit) { return typeof value === "string" && value.length > 0 && value.length <= limit && !/[\u0000-\u001f]/.test(value); }
function date(value) { return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value + "T00:00:00Z")) && new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value; }
function requireValue(condition, message) { if (!condition) throw new Error(message); }
function list(value, limit) { requireValue(value === undefined || Array.isArray(value) && value.length <= limit, "Snapshot collection is invalid or exceeds its bound"); return value || []; }
function identity(row) { return [row.connection, row.account, row.id, row.version].map(encodeURIComponent).join(":"); }
function accountKey(row) { return [row.connection, row.account || row.id].map(encodeURIComponent).join(":"); }
function normalizedMerchant(value) { return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim(); }
function normalize(input, expected) {
    requireValue(input && expected && text(expected.scope, 4096) && text(expected.business, 200) && text(expected.company, 200) && /^\d{4}-(0[1-9]|1[0-2])$/.test(expected.period), "A verified business, company and period are required");
    for (const key of ["scope", "business", "company", "period"]) requireValue(input[key] === expected[key], "Snapshot does not belong to the selected business and period");
    const accounts = list(input.accounts, 100).map((a) => {
        requireValue(a && text(a.id, 200) && text(a.connection, 200) && a.company === expected.company && a.business === expected.business && /^[A-Z]{3}$/.test(a.currency), "Account is invalid or belongs to another business");
        return { id: a.id, connection: a.connection, company: a.company, business: a.business, currency: a.currency, active: a.active === true, role: ["bank", "card", "ledger"].includes(a.role) ? a.role : "unknown" };
    });
    const accountMap = new Map();
    for (const a of accounts) { const key = accountKey(a); requireValue(!accountMap.has(key), "Duplicate account identity"); accountMap.set(key, a); }
    const records = [];
    const seen = new Map();
    for (const r of list(input.records, 500)) {
        requireValue(r && text(r.id, 256) && text(r.version, 128) && text(r.connection, 200) && text(r.account, 200) && r.company === expected.company && r.business === expected.business && Number.isSafeInteger(r.amount_minor) && r.amount_minor !== 0 && /^[A-Z]{3}$/.test(r.currency) && date(r.date) && text(r.merchant || "Unknown", 200), "Source record is invalid or belongs to another business");
        const account = accountMap.get(accountKey(r));
        requireValue(account, "Source record has no selected account");
        const references = list(r.references, 16).map((ref) => { requireValue(ref && text(ref.namespace, 200) && text(ref.id, 256), "Invalid stable reference"); return ref.namespace + "\u0000" + ref.id; });
        const row = { key: identity(r), id: r.id, version: r.version, connection: r.connection, account: r.account, amount: r.amount_minor, currency: r.currency, date: r.date, merchant: r.merchant || "Unknown", merchantKey: normalizedMerchant(r.merchant || "Unknown"), kind: KINDS.includes(r.kind) ? r.kind : "unknown", status: ["posted", "pending"].includes(r.status) ? r.status : "unknown", personal: r.personal === true, active: account.active && account.currency === r.currency, role: account.role, references: [...new Set(["connection:" + r.connection + "\u0000" + r.id, ...references])].sort() };
        row.active = row.active && (row.kind === "expense" ? row.role === "ledger" : row.kind === "charge" || row.kind === "payment" || row.kind === "transfer" ? row.role === "bank" || row.role === "card" : row.role !== "unknown");
        if (seen.has(row.key)) { requireValue(JSON.stringify(seen.get(row.key)) === JSON.stringify(row), "Conflicting data for one source version"); continue; }
        seen.set(row.key, row); records.push(row);
    }
    for (const row of records) row.versionConflict = records.some((other) => other !== row && other.connection === row.connection && other.account === row.account && other.id === row.id);
    const receipts = [];
    for (const r of list(input.receipts, 500)) {
        requireValue(r && /^[a-f0-9]{64}$/.test(r.id) && r.business === expected.business && r.fields, "Receipt is invalid or belongs to another business");
        const f = r.fields;
        const valid = text(f.vendor, 120) && normalizedMerchant(f.vendor) !== "" && normalizedMerchant(f.vendor) !== "unknown" && date(f.date) && Number.isSafeInteger(f.total_minor) && f.total_minor > 0 && /^[A-Z]{3}$/.test(f.currency) && !f.exception && Array.isArray(r.references) && r.references.length > 0;
        const row = { id: r.id, vendor: valid ? f.vendor : "", merchantKey: valid ? normalizedMerchant(f.vendor) : "", date: valid ? f.date : "", amount: valid ? f.total_minor : 0, currency: valid ? f.currency : "", exception: valid ? "" : text(f.exception, 120) ? f.exception : "receipt_needs_review", personal: r.personal === true, references: list(r.references, 16).map((ref) => { requireValue(ref && ["local", "gmail", "drive"].includes(ref.kind) && text(ref.id, 4096) && typeof ref.name === "string" && ref.name.length <= 120 && Number.isSafeInteger(ref.index) && ref.index >= 0 && ref.index < 8, "Invalid receipt provenance"); return { kind: ref.kind, id: ref.id, index: ref.index, name: ref.name }; }) };
        const prior = receipts.find((p) => p.id === row.id);
        if (!prior) { receipts.push(row); continue; }
        if (prior.vendor !== row.vendor || prior.date !== row.date || prior.amount !== row.amount || prior.currency !== row.currency || prior.exception !== row.exception) prior.exception = "conflicting_receipt_metadata";
        prior.personal = prior.personal || row.personal;
        const refs = new Map(prior.references.concat(row.references).map((ref) => [JSON.stringify(ref), ref])); prior.references = [...refs.values()].slice(0, 16);
    }
    const history = list(input.vendorHistory, 1000).filter((h) => h && h.approved === true && h.personal !== true && h.company === expected.company && h.business === expected.business && text(h.merchant, 200) && text(h.category, 200) && text(h.account, 200) && text(h.connection, 200) && accountMap.get(accountKey(h))?.active && accountMap.get(accountKey(h)).role === "ledger").map((h) => ({ merchantKey: normalizedMerchant(h.merchant), category: h.category, account: h.account, connection: h.connection, currency: accountMap.get(accountKey(h)).currency }));
    const c = input.coverage || {};
    const feeds = list(c.sources, 100).map((f) => { requireValue(f && text(f.connection, 200) && text(f.account, 200) && f.company === expected.company && f.period === expected.period, "Coverage belongs to another company or period"); return { connection: f.connection, account: f.account, status: f.status === "complete" ? "complete" : f.status === "unavailable" ? "unavailable" : "partial", pending: f.pending === "complete" ? "complete" : "unknown" }; });
    requireValue(new Set(feeds.map(accountKey)).size === feeds.length, "Duplicate source coverage");
    const ledger = c.ledger || {};
    const receiptCoverage = c.receipts || {};
    const coverage = {
        sources: feeds,
        ledgerComplete: ledger.company === expected.company && ledger.period === expected.period && ledger.posted === "complete",
        pendingKnown: ledger.company === expected.company && ledger.period === expected.period && ledger.pending === "complete",
        receiptsComplete: receiptCoverage.business === expected.business && receiptCoverage.period === expected.period && receiptCoverage.status === "complete",
    };
    accounts.sort((a, b) => accountKey(a) < accountKey(b) ? -1 : accountKey(a) > accountKey(b) ? 1 : 0);
    records.sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
    receipts.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    for (const receipt of receipts) receipt.references.sort((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : JSON.stringify(a) > JSON.stringify(b) ? 1 : 0);
    return { ...expected, mappingConfirmed: input.mappingConfirmed === true, accounts, records, receipts, history, coverage };
}
function propose(input, expected) {
    const normalized = normalize(input, expected);
    return { ...matching.match(normalized), evidence: { records: normalized.records, receipts: normalized.receipts, accounts: normalized.accounts } };
}
module.exports = { normalize, propose, normalizedMerchant, identity, accountKey };

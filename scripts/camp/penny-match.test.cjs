const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const matching = { exports: {} };vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../packages/desktop/plugins/smore-openwork/penny_match.js'), 'utf8'), { module: matching });
const ledger = { exports: {} };vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../packages/desktop/plugins/smore-openwork/penny_ledger.js'), 'utf8'), { module: ledger, require: () => matching.exports });
const expected = { scope: 'synthetic-profile/company-scope', business: 'business-a', company: 'realm-a', period: '2026-12' };
const plain = (v) => JSON.parse(JSON.stringify(v));
function fixture() {
    return { ...expected, mappingConfirmed: true, accounts: [
        { id: 'card', connection: 'brex', company: 'realm-a', business: 'business-a', currency: 'USD', active: true, role: 'card' },
        { id: 'bank', connection: 'mercury', company: 'realm-a', business: 'business-a', currency: 'USD', active: true, role: 'bank' },
        { id: 'books', connection: 'quickbooks', company: 'realm-a', business: 'business-a', currency: 'USD', active: true, role: 'ledger' },
    ], records: [], receipts: [], vendorHistory: [], coverage: {
        sources: [{ connection: 'brex', account: 'card', company: 'realm-a', period: '2026-12', status: 'complete', pending: 'complete' }, { connection: 'mercury', account: 'bank', company: 'realm-a', period: '2026-12', status: 'complete', pending: 'complete' }],
        ledger: { company: 'realm-a', period: '2026-12', posted: 'complete', pending: 'complete' }, receipts: { business: 'business-a', period: '2026-12', status: 'complete' },
    } };
}
function record(id, kind = 'charge', extra = {}) { return { id, kind, version: 'v1', business: 'business-a', company: 'realm-a', connection: kind === 'expense' ? 'quickbooks' : 'brex', account: kind === 'expense' ? 'books' : 'card', status: 'posted', amount_minor: -1234, currency: 'USD', date: '2026-12-27', merchant: 'Synthetic Shop', references: [], ...extra }; }
function receipt(id = 'a', extra = {}) { return { id: id.repeat(64), business: 'business-a', fields: { vendor: 'Synthetic Shop', date: '2026-12-27', total_minor: 1234, currency: 'USD' }, references: [{ kind: 'gmail', id: 'message1', index: 0, name: 'receipt.pdf' }], ...extra }; }
const evaluate = (f) => plain(ledger.exports.propose(f, expected));

test('charge, payoff, duplicate receipt, posted expense and refund keep one expense', () => {
    const f = fixture();
    f.records.push(record('charge-one'), record('posted-one', 'expense', { references: [{ namespace: 'connection:brex', id: 'charge-one' }] }), record('card-payoff', 'payment', { amount_minor: 40000, references: [{ namespace: 'payment', id: 'payoff-one' }] }), record('bank-payoff', 'payment', { amount_minor: -40000, connection: 'mercury', account: 'bank', references: [{ namespace: 'payment', id: 'payoff-one' }] }), record('refund-one', 'refund', { amount_minor: 1234 }));
    f.receipts.push(receipt(), receipt('a', { references: [{ kind: 'drive', id: 'file1', index: 1, name: 'same.pdf' }] }));
    const result = evaluate(f);
    assert.equal(result.coverage.complete, true);
    assert.equal(result.proposals.filter((p) => p.existingExpense).length, 1);
    assert.equal(result.proposals.filter((p) => p.createExpense).length, 0);
    assert.equal(result.proposals.filter((p) => p.state === 'likely_transfer').length, 2);
    assert.equal(result.proposals.filter((p) => p.reasons.includes('refund_retains_separate_identity')).length, 1);
    assert.equal(result.proposals.find((p) => p.existingExpense).state, 'matched');
    assert.equal(result.proposals.find((p) => p.existingExpense).receipts.length, 1);
    assert.equal(ledger.exports.normalize(f, expected).receipts[0].references.length, 2);
    assert.equal(result.coverage.reconciliationConfirmed, false);
});

test('unique purchase makes a reviewable suggestion using only approved company history', () => {
    const f = fixture();f.records.push(record('one'));f.receipts.push(receipt());
    f.vendorHistory.push({ company: 'realm-a', business: 'business-a', merchant: 'Synthetic Shop', approved: true, account: 'books', connection: 'quickbooks', category: 'Office supplies' });
    const result = evaluate(f);assert.equal(result.proposals[0].state, 'suggested');assert.equal(result.proposals[0].createExpense, true);assert.equal(result.proposals[0].category.category, 'Office supplies');assert.equal(result.rulesLearned, 0);
    f.vendorHistory[0].company = 'foreign-realm';assert.equal(evaluate(f).proposals[0].category, null);
    f.vendorHistory[0].company = 'realm-a';f.vendorHistory[0].approved = false;assert.equal(evaluate(f).proposals[0].category, null);
});

test('equal plausible purchases, splits and FX stay unresolved', () => {
    for (const kind of ['equal', 'split', 'currency']) {
        const f = fixture();f.records.push(record('one'));f.receipts.push(receipt());
        if (kind === 'equal') f.records.push(record('two'));
        if (kind === 'split') { f.records[0].amount_minor = -617;f.records.push(record('two', 'charge', { amount_minor: -617 })); }
        if (kind === 'currency') f.receipts[0].fields.currency = 'EUR';
        const result = evaluate(f);assert.equal(result.proposals.some((p) => p.createExpense), false, kind);assert.equal(result.proposals.find((p) => p.records.length)?.state, 'ambiguous', kind);
    }
});

test('one-sided or multiply plausible transfers never become a matched expense', () => {
    const f = fixture();f.records.push(record('payment-one', 'payment', { amount_minor: -5000, references: [{ namespace: 'transfer', id: 'same' }] }));
    assert.equal(evaluate(f).proposals[0].state, 'ambiguous');
    f.records.push(record('payment-two', 'payment', { amount_minor: 5000, account: 'bank', connection: 'mercury', references: [{ namespace: 'transfer', id: 'same' }] }), record('payment-three', 'payment', { amount_minor: 5000, account: 'bank', connection: 'mercury', references: [{ namespace: 'transfer', id: 'same' }] }));
    assert.ok(evaluate(f).proposals.every((p) => p.state === 'ambiguous' && !p.createExpense));
});

test('source outage and posted-only data cannot prove an empty pending queue', () => {
    const f = fixture();f.records.push(record('one'));f.receipts.push(receipt());f.coverage.sources[0].status = 'unavailable';f.coverage.ledger.pending = 'unsupported';
    const result = evaluate(f);assert.equal(result.coverage.complete, false);assert.equal(result.coverage.pendingKnown, false);assert.ok(result.coverage.reasons.includes('source_coverage_incomplete'));assert.equal(result.proposals[0].state, 'insufficient_coverage');assert.equal(result.proposals[0].createExpense, false);
    f.records = [];const empty = evaluate(f);assert.equal(empty.coverage.complete, false);assert.equal(empty.coverage.pendingKnown, false);
});

test('personal selection is never a learned rule or category source', () => {
    const f = fixture();f.records.push(record('one', 'charge', { personal: true }));f.receipts.push(receipt());f.vendorHistory.push({ company: 'realm-a', business: 'business-a', merchant: 'Synthetic Shop', approved: true, personal: true, account: 'books', connection: 'quickbooks', category: 'Personal' });
    const result = evaluate(f);assert.equal(result.proposals.find((p) => p.records.length).state, 'personal_review');assert.equal(result.proposals[0].category, null);assert.equal(result.rulesLearned, 0);assert.equal(result.proposals.some((p) => p.createExpense), false);
});

test('inactive accounts, version conflicts and mismatched references fail closed', () => {
    const f = fixture();f.records.push(record('one'));f.receipts.push(receipt());f.accounts[0].active = false;
    assert.equal(evaluate(f).proposals[0].createExpense, false);
    f.accounts[0].active = true;f.records.push(record('one', 'charge', { version: 'v2' }));assert.ok(evaluate(f).proposals.every((p) => !p.createExpense));
    f.records = [record('one'), record('expense-one', 'expense', { amount_minor: -9999, references: [{ namespace: 'connection:brex', id: 'one' }] })];assert.equal(evaluate(f).proposals.find((p) => p.records.length).state, 'ambiguous');assert.equal(evaluate(f).proposals.some((p) => p.createExpense), false);
});

test('business, realm, period, unsafe amounts and duplicate version conflicts are rejected', () => {
    for (const change of [(f) => { f.company = 'foreign'; }, (f) => { f.scope = 'foreign'; }, (f) => { f.period = '2027-01'; }, (f) => { f.records[0].business = 'foreign'; }, (f) => { f.records[0].amount_minor = 1.1; }, (f) => { f.accounts[0].company = 'foreign'; }, (f) => { f.records.push(record('one', 'charge', { amount_minor: -999 })); }]) {
        const f = fixture();f.records.push(record('one'));change(f);assert.throws(() => evaluate(f));
    }
});

test('receipt-only and missing receipt evidence stay explicit without new postings', () => {
    const f = fixture();f.receipts.push(receipt());assert.equal(evaluate(f).proposals[0].state, 'insufficient_coverage');
    f.receipts = [];f.records.push(record('one'));assert.equal(evaluate(f).proposals[0].state, 'missing_receipt');assert.equal(evaluate(f).proposals[0].createExpense, false);
});

test('reordering providers does not change proposal identity or evidence order', () => {
    const f = fixture();f.records.push(record('charge-a'), record('posted-a', 'expense', { references: [{ namespace: 'connection:brex', id: 'charge-a' }] }), record('refund-a', 'refund', { amount_minor: 1234 }));f.receipts.push(receipt());
    const first = evaluate(f);f.records.reverse();f.accounts.reverse();assert.deepEqual(evaluate(f), first);
});

test('partial receipt batches and another business coverage cannot authorize a new expense', () => {
    const f = fixture();f.records.push(record('one'));f.receipts.push(receipt());f.coverage.receipts.status = 'bounded_initial_batch';assert.equal(evaluate(f).proposals.some((p) => p.createExpense), false);
    f.coverage.receipts.status = 'complete';f.coverage.receipts.business = 'other-business';assert.equal(evaluate(f).coverage.complete, false);
    f.coverage.receipts.business = 'business-a';f.accounts[0].role = 'ledger';assert.equal(evaluate(f).proposals.some((p) => p.createExpense), false);
});

test('stable posted references take priority over an otherwise equal ledger purchase', () => {
    const f = fixture();f.records.push(record('one'), record('explicit', 'expense', { references: [{ namespace: 'connection:brex', id: 'one' }] }), record('plausible', 'expense'));f.receipts.push(receipt(), receipt('b'));
    const result = evaluate(f);const linked = result.proposals.find((p) => p.records.some((id) => id.includes('brex:card:one:')));
    assert.equal(linked.state, 'matched');assert.ok(linked.existingExpense.includes('explicit'));assert.equal(linked.createExpense, false);assert.ok(linked.reasons.includes('receipt_selection_ambiguous'));
});

test('a posted ledger row proves an existing expense but not a missing receipt', () => {
    const f = fixture();f.records.push(record('posted-without-receipt', 'expense'));
    const row = evaluate(f).proposals[0];assert.equal(row.state, 'missing_receipt');assert.ok(row.existingExpense);assert.equal(row.createExpense, false);
    f.coverage.receipts.status = 'partial';assert.equal(evaluate(f).proposals[0].state, 'insufficient_coverage');
});

test('pending ledger duplicates block a new expense with stable or economic references', () => {
    for (const stable of [false, true]) {
        const f = fixture();f.records.push(record('one'), record('pending', 'expense', { status: 'pending', references: stable ? [{namespace:'connection:brex',id:'one'}] : [] }));f.receipts.push(receipt());
        const result = evaluate(f);assert.equal(result.proposals.some((p) => p.createExpense), false);assert.equal(result.proposals.find((p) => p.records.includes('brex:card:one:v1')).state, 'ambiguous');
    }
});
test('an unavailable or unknown selected source remains incomplete when its account is missing', () => {
    for (const status of ['unavailable', 'partial', 'complete']) {
        const f = fixture();f.records.push(record('one'));f.receipts.push(receipt());f.accounts = f.accounts.filter((a) => a.id !== 'bank');f.coverage.sources[1].status = status;
        const result = evaluate(f);assert.equal(result.coverage.complete, false);assert.ok(result.coverage.reasons.includes('source_account_missing'));assert.equal(result.proposals.some((p) => p.createExpense), false);
    }
});
test('empty normalized or unknown merchants and receipt vendors cannot support fresh expenses', () => {
    for (const merchant of [' ', '???', 'Unknown', 'UNKNOWN']) {
        const f = fixture();f.records.push(record('one', 'charge', {merchant}));const r=receipt();r.fields.vendor=merchant;f.receipts.push(r);
        const result=evaluate(f);assert.equal(result.proposals.some((p)=>p.createExpense),false);assert.ok(result.proposals.some((p)=>p.reasons.includes('merchant_evidence_unusable')));assert.equal(result.evidence.receipts[0].exception,'receipt_needs_review');
    }
});
test('a receipt cannot be assigned across two logical purchases hidden by charge-ledger pairing', () => {
    const f=fixture();f.records.push(record('one'),record('linked','expense',{references:[{namespace:'connection:brex',id:'one'}]}),record('other-purchase','expense'));f.receipts.push(receipt());
    const result=evaluate(f),linked=result.proposals.find((p)=>p.records.includes('brex:card:one:v1'));
    assert.equal(linked.state,'matched');assert.ok(linked.existingExpense.includes('linked'));assert.equal(linked.receipts.length,0);assert.ok(linked.reasons.includes('receipt_selection_ambiguous'));assert.equal(result.proposals.some((p)=>p.createExpense),false);
    assert.equal(result.proposals.filter((p)=>p.records.length&&p.receipts.length).length,0);assert.ok(result.proposals.some((p)=>p.id==='receipt:'+'a'.repeat(64)));
});
test('stable posted references still identify an existing expense without usable merchant text', () => {
    const f=fixture();f.records.push(record('one','charge',{merchant:'???'}),record('linked','expense',{references:[{namespace:'connection:brex',id:'one'}]}));
    const linked=evaluate(f).proposals.find((p)=>p.records.includes('brex:card:one:v1'));assert.equal(linked.state,'matched');assert.ok(linked.existingExpense);assert.equal(linked.createExpense,false);assert.equal(linked.receipts.length,0);
});

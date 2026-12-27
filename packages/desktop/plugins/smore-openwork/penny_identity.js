// Proposal record order identifies the purchase first, followed by linked ledger
// evidence. Evidence arrays may sort by provider and are not an ownership order.
function primary(proposal, evidence) {
    for (const key of proposal.records || []) {
        const record = evidence.records.find((row) => row.key === key);
        if (record) return record;
    }
    return null;
}
function recordKey(row) { return JSON.stringify([row.connection, row.account, row.id]); }
function issueKey(proposal, evidence) {
    const record = primary(proposal, evidence);
    return record ? recordKey(record) : proposal.id;
}
module.exports = { primary, recordKey, issueKey };

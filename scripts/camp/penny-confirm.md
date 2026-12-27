# Penny confirmation and results contract

Penny sends a frozen expense preview to the finance server for review. Desktop has no approve, post or commit method. `camp.pennyConfirm.open(previewId)` opens a precise existing preview. `reopen()` lists saved reviews for the current business and period. A command exposes recovery after interruption.

The first native click only creates an unapproved server review. A second native click opens the authenticated foreground surface. That surface displays business, ledger/company, period, operation, every exact line, per-currency totals and exclusions, and lets the reviewer approve a subset. Its session, approval capability and credentials never enter plugin arguments, local storage, chat or model tools. Chat text, native form answers and device-token flags cannot approve anything.

## Trusted adapters for the finance server

The preview requires `camp.financeRead` as documented in `penny-review.md`. Confirmation also requires trusted native code to provide `camp.financeConfirm` with all four methods below. There is no default adapter, live provider route, credential extraction or generic device-token fallback.

1. `authorize(binding)` returns `{kind:"native-finance-confirm",id,version,scope,business,company,period,member,expiresAt}`. This must be an explicit authorized business/company permission with current verified membership. It is not a posting approval. Camp rechecks it after asynchronous calls and company changes.
2. `createReview({clientReference,permissionId,operation:"create_expense",preview})` creates an immutable, unapproved server snapshot. It never posts. `preview` is the frozen preview described in `penny-review.md`. Server validates source evidence/versions, accounts, category, currency, coverage, open period, membership and expiry independently. Persist the idempotency reference before acknowledging the request. The same reference must never create another review or another intent.
3. `getReview({clientReference,reviewId:null|string,permissionId})` reads that same review. An authoritative absent result is `{state:"not_found"}`. An existing result has `{id,clientReference,operation:"create_expense",binding,snapshotFingerprint,lines,rows}`. Binding and lines must match the original frozen snapshot exactly. `snapshotFingerprint` echoes its local equality marker. The server must independently authenticate the request. The server must create its own authenticated immutable snapshot and evidence digest.
4. `openForeground({reviewId,clientReference,permissionId})` opens only the trusted authenticated first-party confirmation surface for that review. It must not accept an approval flag, selected rows supplied by chat, arbitrary URLs, or a model-produced capability. Returning from this call proves nothing. Do not return a bearer approval token to JavaScript. The first-party server checks session, CSRF/origin, membership, one-time approval, expiry and the exact subset. It rereads current source/chart/period/pending coverage immediately before writing, records intent durably and reconciles uncertain outcomes before another provider attempt.

A normal confirmation-capable device may open the surface, but generic device tokens alone cannot approve a write. The server must own the foreground authentication and approval boundary. No exposed endpoint may convert `approved:true`, a form reply or standing consent into authorization.

## Row outcomes

Return one row for each frozen line, including unselected rows.

```
{rowId, state:"awaiting_approval"|"not_selected"|"refused"|"changed"|"unknown"}
```

A verified row additionally has `state:"verified"`, server-result `approved:true` and a fresh independent read proof.

```
proof: {
  kind:"fresh-ledger-read", company, period, providerId, providerVersion,
  source:{connection,account,id,version}, amount_minor, currency, date,
  payee, category, receipts, url
}
```

Company/period, exact original source/version, signed amount, currency, date, payee, selected category/account and receipt IDs/provenance must equal the approved line. Provider ID/version must be nonempty. Missing/mismatched proof renders Unknown. Only fixed QuickBooks HTTPS hosts are opened as provider links. Refused, Changed and Unknown remain distinct and cannot be counted as verified.

## Recovery and escalation

Desktop persists the client reference before calling create. On uncertain creation it reads the same reference and never blindly recreates it. After the first create attempt, an absent/unknown response is held for reconciliation. A fresh overlapping preview is routed to its existing pending/unknown/verified review. Successful rows retain their provider proof; uncertain foreground replies render Unknown until the same server review supplies reconciled evidence. No local retry invokes a provider write.

Results show each row’s state/provider reference. The unresolved-review action opens Penny’s existing routine exception review. The leader receives an idempotent native synthetic note with `resume:false`, only counts and approved provider references, and an unresolved indicator. No amounts, payees or receipt contents are sent to the leader. Native result delivery never marks a Camp work card complete. If no current leader/server binding exists, delivery stays unavailable. The finance server and existing decision/card owner remain responsible for automatic decision-state transitions. Users can reopen a review manually to check any unknown outcome.

## Current limitations and validation

Both trusted adapters and the first-party finance confirmation surface remain production prerequisites. When absent or explicitly unauthorized, Camp offers the manual QuickBooks flow without issuing server/provider actions. Tests use offline synthetic fixtures, including a mock MCP create/read pair for one of two entries. Live financial writes stay disabled.

`node --test scripts/camp/penny-confirm.test.cjs` covers subset approval, inert chat flags, unavailable/manual behavior, stale amount/company, lost creation reply, mid-post disconnect and reconciliation without a duplicate call, overlapping previews, exact proof validation, refused/changed outcomes and leader-summary minimization/deduplication. Final owner acceptance must use the integrated authenticated server and independent read proof before any live write is enabled.

## Revised drafts and unselected siblings

Conflict checks follow the state of the particular overlapping source row. A verified sibling cannot block a different row that the server finalized as Not selected. Before accepting a terminal prior result, Camp refreshes that exact authenticated review; an uncertain status response keeps the overlap held. Server results Changed and Refused permit a fresh eligible preview; Verified, Unknown and Awaiting approval remain reserved. Source identity excludes version so editing an amount or version cannot evade an uncertain intent.

A changed local draft cannot cancel a server review. The current server has no general retirement/supersession API. While an older overlapping row remains Awaiting approval, Camp offers its earlier status or manual instructions and creates no new snapshot or foreground request. Local clocks, changed source versions and silence do not release it. Full changed-draft recovery remains dependent on an authenticated server retirement contract or a terminal result from its existing first-party flow. Default confirmation adapters and live writes remain unavailable.

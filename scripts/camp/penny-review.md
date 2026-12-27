# Penny review handoff

P5 adds native review on Penny’s owner session and verified routine children. The routine exception picker opens the exact issue and business. Reviews group by payee, expose normalized source/ledger evidence and exact receipt originals, and support category correction, skip and explicit selection. Pending, personal, transfer, ambiguous, stale, closed-period and incomplete-coverage rows stay excluded. Edits create a new revision. Changed source or permission invalidates the preview; changed rows require acknowledgement and reselection. Company/period state never shares selections, receipt views or category choices.

## Native read bridge

There is no default finance backend or device-token workaround. Trusted native code may supply `camp.financeRead`:

- `authorize(binding)` → `{kind:"native-finance-read",id,version,scope,business,company,period,expiresAt}`
- `read({...binding,company,permissionId})` → `{revision,input,periodOpen,categories,posted}`

`binding` is current P1 scope/business/period and Penny member ID. The grant explicitly authorizes finance reads for that business/company. `input` follows P3 `penny_ledger.propose`. Categories carry company/business, active expense type and currency. Authorized `posted` facts carry company, period, source connection/account/id, ledger id/version, posted status, signed amount_minor, currency, date, payee and category.

The adapter authorizes before and after reads, checks grant version/company and source binding, and fails unavailable on errors. Extracting a first-party session or broadening generic device tokens is prohibited. The production native finance bridge remains a dependency.

Without it, users can inspect currently authorized local/Google receipts and open fixed QuickBooks manual instructions. Receipt-only exceptions open their exact current business receipt. Existing helper authorization and source/content checks apply on preview and original opening. Camp sends no data or commands to Claude. Returning proves no posting.

## P6 contract

`camp.pennyReview` exposes `open({businessId?,issueKey?,workId?})`, `refresh()`, `freeze()` and async `currentPreview(id)`. Refresh returns an authorized review or null. Freeze returns an immutable selected eligible preview or null. `currentPreview` performs a fresh authorized read and returns an immutable preview only if draft/source/permission remain unchanged.

Preview fields: `id`, `binding` (scope/business/company/period/member), draft `revision`, `sourceRevision`, `readPermission` (id/version/expiry), exact `lines` (rowId, source connection/account/id/version, signed amount_minor, currency, date, payee, category, receipt IDs and provenance references), currency `totals`, per-row `exclusions`, `createdAt`, canonical local equality `fingerprint`. Always `authorizedToPost:false` and `requiresForegroundApproval:true`.

If installed, `camp.pennyConfirm.open(preview.id)` is reachable through the explicit preview dialog. P6 must revalidate and create an authenticated immutable server snapshot before foreground approval. Local JSON, fingerprints, chat messages, native form answers and manual return grant no posting authority.

Manual review stays unresolved until a fresh authorized ledger read proves a unique P3 existing-expense match with exact ledger/source IDs, versions, economics, payee and chosen category. Missing or changed proof demotes it again. No reconciliation completion or posting is claimed.

## Validation

`node --test scripts/camp/penny-review.test.cjs` uses production P3/P5 modules with synthetic native services. It covers two receipt-backed rows, category correction, skip, immutable selection, exclusions, stale sources, business isolation, native finance permission, current receipt source access, receipt-only exceptions and exact manual ledger proof. No account or provider is accessed.

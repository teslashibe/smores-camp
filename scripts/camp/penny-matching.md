# Penny matching contract

`penny_ledger.propose(snapshot, expected)` validates a normalized read snapshot and returns deterministic proposals, coverage and evidence. `normalize(snapshot, expected)` exposes the same validated source and receipt records for downstream views. Both are pure functions, with no provider calls, persistence, learned rules or writes to a ledger.

The caller must obtain the snapshot through an authorized read path and supply the company mapping it independently verified. These functions do not establish session authority or grant native finance access. The existing finance service rejects generic native tokens. The actual company read adapter and authenticated snapshot transport remain integration dependencies. No fixtures are installed as production data, and no Connect or posting action is enabled by this module.

## Input

`expected` contains the current roster `scope`, local `business` ID, verified provider `company`/realm ID and YYYY-MM `period`. The snapshot must match all four exactly. Set `mappingConfirmed` only after the local business/company association has been confirmed.

The bounded snapshot collections are:

- `accounts`, up to 100, each with `id`, `connection`, `business`, `company`, three-letter uppercase `currency`, `active` and role bank/card/ledger
- `records`, up to 500, each with provider `id`, `version`, `connection`, `account`, `business`, `company`, integer signed `amount_minor`, `currency`, calendar `date`, `merchant`, `kind`, `status` and optional stable `references`
- `receipts`, up to 500, using the receipt helper’s `id`, `business`, `fields`, `references` and optional explicit `personal` selection
- `vendorHistory`, up to 1,000, containing only company/business-scoped approved merchant/category choices on active ledger accounts

Record kinds are charge, expense, payment, refund, transfer and unknown. Status is posted, pending or unknown. Expenses and charges use negative amounts, refunds normally positive amounts, and transfer/payment legs preserve their own signs. Unknown kinds, signs or account roles do not become new expenses. Dates must be actual ISO calendar dates for the provider’s business date, not silently sliced from an arbitrary timestamp.

A stable reference is `{ namespace, id }`. Each record also has its own `connection:<connection-id>`/provider-record-ID reference. Use an explicit shared provider reference to relate a posted ledger expense to a source charge. Matching never treats equal IDs from unrelated connections as the same record. Two versions of one logical record remain conflicted until the read adapter resolves which evidence is current.

Receipt input fields are the helper’s vendor, date, total in positive integer minor units, currency and optional exception. Repeated receipt byte IDs merge provenance. Contradictory metadata for one byte ID requires review. A receipt needs an original reference before it can support a new expense suggestion. Raw receipt text is not part of this contract.

Coverage is explicit:

```
{
  "sources": [{
    "connection": "synthetic-bank",
    "account": "synthetic-account",
    "company": "synthetic-company",
    "period": "2026-12",
    "status": "complete | partial | unavailable",
    "pending": "complete | unknown"
  }],
  "ledger": {
    "company": "synthetic-company",
    "period": "2026-12",
    "posted": "complete | partial | unavailable",
    "pending": "complete | unknown | unsupported"
  },
  "receipts": {
    "business": "synthetic-business",
    "period": "2026-12",
    "status": "complete | partial | unavailable"
  }
}
```

Missing coverage, an outage, an inactive or conflicted record, unconfirmed mapping and unknown pending access prevent a new-expense suggestion. Empty arrays do not prove completeness. A posted-only QuickBooks feed never proves there are no pending items. The receipt collector’s `bounded_initial_batch` is partial coverage, never complete.

## Output and review

The result contains scope, business, company, period, `coverage`, `proposals`, `evidence` and `rulesLearned: 0`. Evidence retains normalized records, active/inactive account facts and receipt provenance separately. Its source text remains untrusted. Output order is stable when input providers reorder records.

Proposal states are matched, suggested, missing_receipt, ambiguous, likely_transfer, personal_review and insufficient_coverage. Each includes stable identity, source record/version keys, receipt IDs, reasons and an optional existingExpense or approved category suggestion. `createExpense` means a new-expense proposal may be reviewed, not that it is authorized. Every proposal has `requiresReview: true` and `authorizedToPost: false`.

Stable posted references take precedence over similar purchases. Without one, a single exact currency, signed amount, merchant and three-day date-window candidate is only a suggestion. Existing posted expenses are preferred over new expenses. Equal plausible purchases, mismatched references, split amounts, mixed currencies and conflicting versions remain unresolved. An ambiguous receipt never overrides a proven posted-reference match, and its receipt selection remains unresolved separately.

Payments and refunds retain separate identities. A likely transfer requires two unique, opposite-signed, same-currency legs on distinct active accounts with a shared stable reference and a three-day date window. One-sided or multiply plausible transfers require review. Personal selections never generate a rule or approved vendor history. Categories come only from explicit same-company approved history on an active ledger account in the same currency.

The result always has `reconciliationConfirmed: false`. It does not claim the month is reconciled, freeze a posting review or authorize a provider write. Downstream review must recheck current grants, company, account state, record versions and source coverage before a separate approval and posting workflow.

## Verification and remaining integration

Run `node --test scripts/camp/penny-match.test.cjs`. Synthetic tests cover the charge/payoff/duplicate-receipt/posted-expense/refund replay, distinct equal-total purchases, splits and FX, two-sided cross-provider transfers, personal selections, outages, posted-only/unknown pending coverage, active accounts, company/period isolation, record-version conflicts, stable-reference precedence and deterministic ordering.

The F3 authorized read adapter and current company/account mapping are still required before live matching can be offered in Camp. The review UI and posting workflow consume this contract in their own slices. No live provider, account, user financial data or app launch was used here.

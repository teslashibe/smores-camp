# Penny proactive checks

Penny registers one deterministic read-only routine per local business. The defaults appear in Books setup: daily at 18:00 local time, unresolved-item review on Friday at 09:00 and a prior-month receipt summary on the first at 09:00. A single latest local window coalesces overlaps and missed time after sleep. Checks run only while Camp is open and this Mac is awake. No model call, email, payment, ledger posting or approval runs in the background.

With no configured source and period, Penny shows one local setup prompt per roster context and business. It does not start a provider read or hidden task. A ready source receives one initial pass through the existing S1 scheduler. Repeated connection events reuse that admission. Existing business pauses persist, including when more sources become available. Each business has its own pause and source identity.

## Admission and source policy

Actual collection requires the L7 `camp.jobs` adapter service. Penny registers each deterministic handler through `camp.jobs.register`. S1 admits the job first. Before every constrained source batch, the handler verifies current policy, the current business/source plan and the saved child’s parent, work ID and attempt ID through the local session API. Missing admission, child metadata, source access or a ready teammate blocks reads. There is no direct-execution fallback.

S1 receives optional per-routine access, latest-window and next-time callbacks. Its existing Google default and Scout behavior are unchanged. Penny uses an aggregate receipt source, identified by `business:<local-business-id>` and a SHA256 version of its exact private source plan and available capabilities. The helper’s status command performs local readiness checks without downloading receipts. Selected Google access is refreshed through S2 before use. A missing or revoked Google assignment can leave the explicitly selected local folder available, but never enables Google reads.

P2’s native adapter now accepts a checked business ID from P1’s current context, so a paused or inactive business cannot be replaced by whichever business happens to be on screen. Background helper processes are supervised with `Process.Spawn` and killed when their business pauses, disappears or leaves the current roster context. Every async result checks the binding again. Source-side grant checks still run before HTTP requests and after downloads.

## Results and Needs you

`camp.pennyRoutines` exposes `access(businessID)`, `state(businessID)`, `settings()`, `openList(businessID)` and `changed`. `run` is the deterministic adapter entry, not an independent scheduler. Settings show defaults, source/admission blockers, last successful read, next run, missing sources and a business-specific pause/resume control. The header’s Penny checks button opens these settings. Its linked list navigates existing board work and creates no new job.

The result reports receipt candidates, unresolved items, changed and cleared item keys, missing sources, source notices, work/child IDs and explicit incomplete coverage. Google-only or folder-only users get receipt coverage and counts, never invented balances. `balances` stays null. A prior-month summary counts known receipt candidates only and remains incomplete. The collector’s `bounded_initial_batch` cannot establish full coverage or reconcile a month.

When a deterministic prepared P3 match is available, issue identity follows the provider connection, account and source ID across versions. Missing receipts persist across restart without a repeated question. A posted expense by itself does not clear a missing receipt. Verified matching receipt evidence clears it. Partial coverage does not clear an item merely because it is absent. New evidence reopens only the affected issue. Personal-review and other unresolved decisions remain separate.

The highest-priority item receives a native session form on its verified child; the remaining items stay in one linked review list. Form choices mean Review or Later, never approval to post. Question IDs are saved before creation. An uncertain acknowledgement is inspected and retried only with the same ID, preventing duplicate prompts. Superseded and resolved questions are cancelled only after verifying their owner child and metadata. Dispatch projects actual pending forms into Needs you. Penny does not fabricate work state or result evidence.

## Missing integration bindings

The implementation is tested against the actual L7 `camp_jobs.js` register/authorize/execute contract. Without that service, routines remain blocked at board admission and perform no collection. A successful check writes an idempotent native synthetic note into its verified child with resume false. It contains the useful receipt/review/coverage summary, correlated work and attempt IDs, and an explicit statement that it is not verified assistant completion evidence. It starts no agent and makes no model call. The card receives the same useful summary and remains Verifying until the server has stronger evidence.

The server’s deterministic-form projection associates pending native forms with the verified native child and shows Needs you. Clearing the last form restores Verifying, never completion. P4 follows that contract and never invents execution events, assistant messages or completion evidence. Final Mac acceptance remains with the supervisor.

There is also no authorized native finance snapshot transport yet. The production install has no finance reader. The optional deterministic `match` callback is used by synthetic tests and must be connected only through a separately authorized, business-bound read adapter before real financial matching is offered. No generic device token is accepted as finance authority. Until then, Penny reports receipt coverage and missing finance evidence. No claim is made that background financial matching or a complete month is live.

## Offline verification

```
node --test scripts/camp/penny-routines.test.cjs scripts/camp/routines.test.cjs scripts/camp/scout.test.cjs
node --test scripts/camp/penny-receipts.test.cjs scripts/camp/penny-setup.test.cjs scripts/camp/penny-match.test.cjs scripts/camp/google-access.test.cjs scripts/camp/roster.test.cjs
CAMP_TEST_GO=/path/to/go1.26.12 scripts/camp/penny-receipts.test.sh
```

From `scripts/camp`, run the isolated server-contract fixtures with `bun test --config /dev/null ./penny-native-evidence.test.ts ./team-jobs.test.ts ./work.test.ts ./dispatch.test.ts`. They confirm that a native report stays Verifying, a bound form reaches Needs you and clearing it cannot manufacture completion.

Synthetic tests cover no-source startup, repeated connection, sleep/window coalescing, separate businesses, pauses and revoked access, foreign and sibling child refusal, the real L7 adapter contract, native child-note evidence, in-flight helper cancellation, Google-only coverage, persisted discrepancy deduplication and clearing, uncertain form acknowledgement, missing admission and actual P3 integration. Existing S1, S2 and Scout fixtures also run. The Go race fixture covers stable private source-plan versions and zero provider reads during readiness.

No app was launched, provider called, real account/grant read or user file opened. Mac rendering, actual L7 execution/report delivery and permissioned provider acceptance remain supervisor checks.

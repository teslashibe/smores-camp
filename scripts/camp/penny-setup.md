# Penny Books setup

P1 adds a Books setup button to Penny’s session header and the `penny-books` command. Users can add or switch local businesses, choose a receipt folder in the native picker, reveal it in Finder to file receipts manually, confirm a month and initial lookback, and select or skip each source independently. Cancel closes only the current step. Every completed choice persists in the plugin’s `penny-books` store.

The store is local to the app profile and partitioned by the existing roster context, including signed-in person, workspace, server and work folder. A context switch invalidates an open dialog before it can save. A business switch reads the whole business record together. This setup does not read receipts, start schedules, use paid inference or post entries.

## Interface for receipt collection and review

`camp.pennyBooks.read()` returns `{ scope, businesses, active, business, sources }`. `business` is the selected local business or null. Business records contain:

- `id`, `name` and the explicitly picked local receipt `folder`
- `period` as YYYY-MM and `lookback` as 30, 90 or 365 days, saved together after confirmation
- `paused`, preserved across setup and restarts
- `sources`, keyed by quickbooks, brex, rho, ramp, mercury and google, with `choice` selected or skipped
- Google choices also record the S2 assignment `account` and `version`

`camp.pennyBooks.open()` resumes setup. `camp.pennyBooks.changed` invalidates the header’s view when local setup or the roster changes. Readers must re-read the current scope and active business after asynchronous work, and honor the source assignment at dispatch. Folder selection is setup intent, not permission to bypass the existing workspace filesystem sandbox. P2 must implement its explicit folder read boundary before ingesting an outside-workspace folder.

P2 owns collection and checkpointing. P3 owns matches and ledger state. P4 owns actual schedules, pause/resume and paid-inference policy. P5 and P6 own review and posting. P1 never sets Ready based on an OAuth callback or a saved source choice.

## Connection gates

The finance service requires a first-party browser session with current business Admin membership. It registers no actual providers yet. P1 therefore shows all five finance sources as Unavailable, with source-specific purpose and QuickBooks own-organization setup instructions. These rows offer save-for-later and skip, never a working-looking Connect action. No browser route is invented, no generic native token calls the finance API, and no bearer credentials are stored in setup.

Before enabling a finance button, the provider work must supply authenticated browser setup and confirm the selected local business’s workspace/company mapping. Its connect, account choice, read, revoke and reconnect checks must pass. Then live capability and connection health can drive Choose accounts, Syncing, Ready, Limited, Reconnect and Paused states. An available provider flag alone is insufficient. Ledger, account list and last sync must be replaced together on business switches.

Google setup reuses S2’s explicit Penny receipt assignment on Mac Staging. The period and lookback must be confirmed first. The user is told that changing Penny’s assignment may require another business to reconnect. A different assignment version or account invalidates the saved business choice. Even a connected Google assignment remains Limited until receipt collection exists. Scout’s grant is untouched. Skipping a saved source does not revoke its underlying grant; use Manage receipt access to revoke Penny’s assignment.

## Offline verification

Run `node --test scripts/camp/penny-setup.test.cjs`. The synthetic harness runs the production setup module without app launches, credentials, providers or network services. It covers offline persistence, cancel/skip, two businesses, context changes during a folder picker, consent cancellation, stale Google assignment versions, no callback-only readiness, unavailable finance actions and Penny-only header entry.

Mac rendering and native picker acceptance are left to the supervisor. No app was opened for this change.

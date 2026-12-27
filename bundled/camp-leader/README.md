# Camp leader

The desktop registers this server plugin through the existing locked configuration writer. The Mac bundle includes the module and installs it under the profile’s OpenCode configuration directory.

The leader binding combines the saved root session ID, a profile and workspace scope, and the session metadata marker. The plugin checks the actual session’s agent and rejects parented sessions and forks. Copied metadata alone grants no access.

On every leader context request, the server asks the authenticated desktop bridge for its current committed roster. An unavailable bridge produces an explicit unavailable state. The `camp_roster` tool retries that lookup and supports paging. Team descriptions stay data in the model context.

## Work records

Use `createWorkStore(ctx.storage, scope)` with the scope from a verified leader binding. The factory shares one serialized store for that plugin storage and scope. Callers must use the server that owns the work.

- `create(input)` records one work item using a stable origin key from the input inbox item or scheduled trigger
- `get(id)` reads the record
- `apply(event)` persists an event and advances the checkpoint through contiguous sequence numbers
- `list({ memberId, state, cursor, limit })` pages the newest work through a scoped index
- `recover()` completes interrupted local record and index writes

The origin kinds are `leader`, `direct` and `scheduled`. Repeating an origin returns its existing work item. Retries keep that work ID and use a new attempt ID. The dispatcher supplies or binds the child session before recording its execution start.

Each event carries `workId`, `attemptId`, `sequence`, `eventId`, `type` and `at`. Its source identifies the exact child session and source event. After execution starts, subsequent events name that start event through `source.after`. The event types are `bound`, `started`, `question`, `answered`, `completed`, `failed`, `interrupted` and `retry`.

Completion requires the matching attempt and child, a correlated `session.execution.succeeded` source, no unresolved questions, and a verified result containing its source message ID. A file result also needs its path. An attributable answer can complete work without a file. Session idle notifications, another execution’s answer and an interrupted response never complete work.

`correlateEvent` translates the core execution, form and permission events. The caller verifies completion evidence against the matching execution’s saved message. It must preserve a stable sequence and repair missing source events from the core session event history. The work store holds later events until the missing sequence arrives.

The read-only `camp_work` tool exposes records and their index to the verified leader. It accepts a work ID or an optional member, state and page cursor. It cannot start work or write provider data.

## Persistence and recovery

The plugin uses the existing namespaced storage API. A small journal records pending record and index changes. Event application and indexing resume after a restart, and an origin remains attached to its original work item.

Records keep references, bounded previews, up to 64 source links and the most recent 100 history entries. The normalized event journal retains the applied event metadata. Full answers and files stay in their source sessions and workspaces.

This persistence contract does not guarantee that an external provider operation runs once. Dispatchers must inspect the existing child and inbox item before retrying external work.

## Local checks

Run `bun test ./leader.test.ts ./work.test.ts` and `node roster.test.cjs` from `scripts/camp`. Run `node scripts/camp/bundle-smoke.cjs` from the repository root to check installation and loading with an installed OpenCode CLI. The smoke check uses an isolated temporary profile and a localhost server, records a synthetic root session, performs no model inference, and cleans up afterwards.

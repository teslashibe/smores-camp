# Read-only Camp Cloud connection

Rivet connects through an explicitly selected HTTPS Camp API endpoint and personal API key. Native Secrets storage keeps the key separate from model context and configuration. The connection identifies its cache by the local profile/workspace, connection ID, key ID and selected authorized team. Changing that scope clears visible details and routes. A rejected board grant or removed team membership clears cached job content.

The reader uses existing monitor contracts from `internal/monitor/stream.go`, `model.go`, `output.go`, `files_api.go` and `scopes.go` in the Camp backend:

- `GET /api/state?view=live` returns the caller-filtered current snapshot
- `GET /api/events?view=live` carries `state` and `patch` events with `epoch.sequence.state_id` IDs and row patches
- `GET /api/output/{job}` returns the permitted filtered output entries
- `GET /api/sessions/{job}/files/{path}` reads an explicitly requested relative file
- `GET /api/requests/{id}` checks a pending file read

No route starts, resumes, steers or grants access to a job. The native helper uses HTTPS with certificate validation and refuses redirects. Credentials are passed on stdin. The UI rechecks board membership before opening output or a file, and the backend independently authorizes each content route. A missing file scope gives a restricted file state while preserving an authorized board. Offline cards show the last successful sync time.

The current monitor exposes aggregate subagent counts on each job. Its filtered output labels subagents with only eight characters of an agent ID, so those labels cannot provide stable, collision-free child identities. The connection retains the root job and remote execution references and displays its counts. Individual Cloud subagent cards require a backend contract with full child identities. No server changes are included here.

A reported `done` state does not verify a shipped artifact. The reader shows the reported status and opens permitted output on demand, keeping result verification separate.

Run `node --test scripts/camp/rivet-cloud.test.cjs` from the repository root. Fixtures reproduce the existing monitor live-view and content response shapes. They cover replay, predecessor gaps, epoch resets, scoped restart caches, membership revocation, output/files, read-only route use and restricted files. They make no network calls or real grants.

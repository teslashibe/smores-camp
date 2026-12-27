# Engineering location and launch boundary

`/rivet-run` and the existing Cloud work dialog offer an explicit choice of This Mac, browsing existing Cloud work or reviewing new Cloud work. This Mac opens the existing native repository/file/check approval flow. Browsing and opening recorded PR/check/deployment links require only read access, independently of launch permission. Source links are labelled unverified and are read again before opening.

New launches on current connected targets remain read-only. A saved API URL, a visible job or the existence of a registered seat cannot prove repository eligibility, available execution capacity, an enforceable approved cost limit or a durable execution association. The native interface states that boundary and offers an explicit local choice. It uploads no code or ticket while those facts are missing.

The fixture-tested adapter registers through the existing `camp.jobs.register("cloud", ...)` interface. It requires a persisted scoped parent, card, attempt and child before the execute callback may submit. Each native approval pins the target, submitting identity, project, existing issue URLs, exact ticket and launch prompt, settings and cost limit. Publishing issues is deliberately refused here and requires its own authorized flow. No model/provider fallback or automatic publication is introduced.

The existing monitor/worker contract is used as documented in `internal/monitor/engineering_api.go`, `internal/launcher/engineering.go` and `deploy/dashboard/API.md`:

- `POST /api/tickets` takes `root`, `ticket`, `prompt`, `issue_urls`, `settings` and optional board inputs
- A successful receipt gives `job_id`, `root`, `owner`, `status` and `accepted_at`
- The worker records `queued`, `starting`, `launched`, `started`, `failed` or `needs_attention`, and never automatically retries an unknown start
- `GET /api/state` supplies the canonical visible `run:<root>` job and its eventual session identity
- `GET /api/sessions/{job}` supplies session status and confirmed full agent IDs, sometimes through a pending management read
- `GET /api/ticket/{job}` reads the approved ticket text

The adapter persists `submitting` before a POST. Duplicate UI actions, repeated execute callbacks and recovery never send that ticket again. A timeout leaves an unresolved request. A same-root visible job alone does not identify the submitted payload. Inspection can link it only with evidence of submission identity. Queue acceptance stays Queued until a real execution is observed. Once submission may have happened, stopping or withdrawing it belongs on the original board; cancelling a local card cannot claim to stop a remote process.

## Facts the service must provide before enabling new launches

1. An authenticated, current proof of the selected principal, team membership and `tickets:write` permission, without requiring key-management or administrator access
2. Repository eligibility for the selected installation and delivery path before any ticket, source or launch text leaves the Mac
3. Available runner and seat, pinned account/model/settings, and an enforceable cost limit matching the native approval
4. Durable association of the local work ID, attempt and child with the remote root and submitted payload, plus a way to reconcile an ambiguous response by that identity
5. The actual remote execution and confirmed child identities, distinguished from a queued ticket
6. Readable PR merge, check and deployment evidence tied to the same commit, without a status read triggering release

Current tickets contain no repository/preflight field. General ticket settings expose no universal hard job budget; `credits_cap` applies only to supported credit-billed providers. The monitor's stored ticket record has a payload hash, but the submission receipt and ticket-text read do not expose that hash or the full launch payload. The current API therefore cannot establish all the facts above from existing read-only routes. No speculative endpoint is called and no credential or provider fallback is used.

`evidenceStatus` keeps patch readiness, passed checks, merge and verified live deployment separate. An unmerged PR can have passed checks but never appears live. A deployment for another commit fails verification. Native output links remain references until trusted structured evidence establishes those facts.

Run `node --test scripts/camp/rivet-launch.test.cjs scripts/camp/rivet-cloud.test.cjs scripts/camp/rivet-cloud-decisions.test.cjs`. All transport, grant and worker data in these tests are synthetic. No real credentials, publication, launch or remote cancellation is performed.

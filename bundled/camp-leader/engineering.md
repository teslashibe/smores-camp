# Local engineering

`createEngineeringService` coordinates an approved local change under Rivet's running, board-linked child session. It shares the scoped work store with the dispatcher. Each implementer and independent reviewer must be admitted through `jobs.admit` and return a persisted work ID, attempt ID and child session ID. Completion comes from the verified work record and the review's recorded source message.

The native `rivet_local` helper holds grants outside model control. A user confirmation names the selected repository, frozen base commit, permitted files, exact check commands and maximum tracked worker runs. Paid calls remain disabled. The service passes deny-by-default worker permissions and no shell permission. The dispatcher must enforce these permissions and budget before starting a child. Worker-run counting limits admissions and retries, it does not count individual model requests.

The helper creates a dedicated Git worktree under the current profile. The original checkout, index and unrelated dirty files stay untouched. It records the base, branch, binary patch and individual check logs in a task manifest. Scope changes and revoked approvals stop further native operations. Another active task cannot claim overlapping files in the same repository.

Checks run the explicitly approved project code under the user's Mac account, with provider credentials omitted from their environment. This is user-authorized local execution, not an operating-system sandbox. Cancelling stops the selected check process group and retains its checkout. No operation pushes, merges, deletes partial work or switches to a cloud executor.

The host supplies optional `jobs.cancel`, `jobs.resume` and `jobs.readResult` capabilities. Missing capabilities produce an actionable decision state. A retry retains the original task, work card and checkout while binding a new attempt and child session. The independent reviewer has read access only and must return JSON with `decision: "approve"` and an empty `findings` array from the work record's exact result message.

Run `bun test ./engineering.test.ts` from `scripts/camp`. The tests use temporary repositories, a native helper shim and synthetic tracked workers. They perform no provider calls or remote Git writes.

## Desktop integration

`camp_rivet_local` installs the `/engineering` command and a button in Rivet's conversation header. Nothing opens or requests permission during installation. The dialog shows dispatcher availability, saved task status, patch/check evidence and explicit progress, stop, resume, revoke and worktree controls. Creating a task selects an already running Rivet board job before asking for a repository and grant. Individual native checks have an explicit 90-second maximum to fit the request/reply deadline.

`installEngineeringRpc(ctx, roster, jobs?)` registers the separate `camp-engineering` namespace. Methods are `status`, `parents`, `plan`, `start`, `advance`, `cancel`, `resume` and `reply`. Host requests carry `scope`, `rootSessionID` and `memberId`. Task actions also carry the recorded `taskId` and `ownerSessionId`. The server validates the leader binding, live roster and selected Rivet parent. It derives the stable task origin itself.

The server requests native operations through the `native` event. The desktop accepts only its local server, current scope and an allowlist of operations against existing grants. Responses require the exact random request ID and scope. Events cannot approve a grant or open a prompt. The initial plugin setup accepts the in-process dispatcher as `ctx.camp.jobs`. Until the host supplies the tracked admission adapter, the dialog reports that dispatch is unavailable and starts no work.

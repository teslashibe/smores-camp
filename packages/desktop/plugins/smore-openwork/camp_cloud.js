const lane = require("./camp_cloud_lane");
const ROOT = "/api/camp/";
const GIT_START = "git/connect/start";
const STATES = {
    queued: "queued", waiting_for_machine: "queued", running: "running", reviewing: "verifying", blocked: "needs-user",
    succeeded: "done", failed: "failed", canceled: "cancelled", archived: "done",
};

function active(row) {
    return ["queued", "waiting_for_machine", "running", "reviewing", "blocked"].includes(row.state);
}

function workspace(value) {
    return typeof value === "string" && value !== "00000000-0000-0000-0000-000000000000" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
}

function identifier(value) {
    return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(value);
}

function repoId(value) {
    return typeof value === "string" && /^[1-9][0-9]{0,18}$/.test(value) &&
        (value.length < 19 || value <= "9223372036854775807");
}

function repoName(value) {
    return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}\/[A-Za-z0-9_.-]{1,100}$/.test(value) &&
        !value.endsWith("/.") && !value.endsWith("/..");
}

function text(value) {
    return typeof value === "string" && value.trim() !== "" && !value.includes("\0");
}

function positive(value) {
    return Number.isSafeInteger(value) && value > 0;
}

function object(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function every(value, valid) {
    return Array.isArray(value) && value.every(valid);
}

function validRepo(row, id) {
    return object(row) && row.workspace_id === id && repoId(row.repo_id) && repoName(row.full_name) &&
        positive(row.installation_id) && text(row.default_branch);
}

function validHarness(row) {
    return object(row) && identifier(row.name) && text(row.version) && every(row.models, text);
}

function validRunner(row, id) {
    return object(row) && row.workspace_id === id && identifier(row.runner_id) && identifier(row.os) &&
        identifier(row.arch) && positive(row.slots) && ["online", "offline"].includes(row.state);
}

function validBlocker(row) {
    return object(row) && identifier(row.blocker_id) && text(row.question) && (row.answer === undefined || text(row.answer));
}

function validTask(row, id, user) {
    return object(row) && row.workspace_id === id && identifier(row.task_id) && identifier(row.user_id) &&
        (!user || row.user_id === user) && repoId(row.repo_id) && text(row.prompt) && identifier(row.harness) &&
        text(row.model) && text(row.state) && Object.prototype.hasOwnProperty.call(STATES, row.state) &&
        (row.blocker === undefined || row.state === "blocked" && validBlocker(row.blocker) && row.blocker.answer === undefined) &&
        lane.validTaskLaneFields(row);
}

function validEvidence(body, id, user, key) {
    const belongs = row => object(row) && row.workspace_id === id && row.task_id === key;
    const finding = row => object(row) && text(row.path) && text(row.message) && (row.line === undefined || positive(row.line));
    return validTask(body.task, id, user) && body.task.task_id === key &&
        every(body.attempts, row => belongs(row) && text(row.attempt_id) && text(row.state) && text(row.branch)) &&
        every(body.sessions, row => belongs(row) && text(row.role) && text(row.harness) && text(row.harness_version) && text(row.model)) &&
        every(body.reviews, row => belongs(row) && row.repo_id === body.task.repo_id && text(row.review_id) &&
            text(row.state) && text(row.patch_tree_digest) && (row.findings === undefined || every(row.findings, finding))) &&
        every(body.blockers, validBlocker);
}

function distinctIds(values) {
    return every(values, identifier) && new Set(values).size === values.length;
}

function relativePath(value) {
    return text(value) && !/[\t\r\n]/.test(value) && value.split("/").every(part => part && part !== "." && part !== "..");
}

function answerFits(value) {
    let remaining = 16 * 1024;
    for (const ch of value) {
        const code = ch.codePointAt(0);
        remaining -= code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4;
        if (remaining < 0) return false;
    }
    return true;
}

function validSpec(input) {
    const fields = ["repo_id", "prompt", "harness", "model", "effort", "subagents", "subagent_model",
        "subagent_effort", "depends_on", "owned_paths", "connectors", ...lane.SPEC_LANE_FIELDS];
    if (!object(input) || !Object.keys(input).every(key => fields.includes(key)) || !repoId(input.repo_id) ||
        !text(input.prompt) || !identifier(input.harness) || !text(input.model)) return false;
    for (const key of ["model", "effort", "subagent_model", "subagent_effort"]) {
        const value = input[key];
        if (value !== undefined && (typeof value !== "string" || /^-|[\s\x00-\x1f\x7f-\x9f]/.test(value))) return false;
    }
    return (input.subagents === undefined || typeof input.subagents === "boolean") &&
        (input.depends_on === undefined || distinctIds(input.depends_on)) &&
        (input.connectors === undefined || distinctIds(input.connectors)) &&
        (input.owned_paths === undefined || every(input.owned_paths, relativePath)) &&
        lane.validSpecLaneFields(input);
}

function failure(reason, status) {
    return { ok: false, reason, status: status || 0 };
}

function create(session, user) {
    const gitStart = session.origin + ROOT + GIT_START;
    function gitRequired(body) {
        if (body?.eligible !== false || body.reason !== "git_account_required") return null;
        return { eligible: false, reason: body.reason, connectUrl: body.connectUrl === gitStart ? gitStart : "" };
    }

    async function request(id, method, path, body, status, decode) {
        if (!workspace(id)) return failure("workspace_required");
        let res;
        try {
            res = await session.request(method, ROOT + path, body, id);
        } catch (_) {
            return failure("offline");
        }
        if (res?.signedOut || res?.status === 401) return failure("signed_out", res.status);
        if (!res?.status) return failure("offline");
        if (res.status !== status) {
            const denied = res.status === 403 && method === "POST" && path === "tasks" && gitRequired(res.json);
            if (denied) return { ok: false, status: 403, ...denied };
            const reasons = { 400: "invalid_request", 402: "budget_exceeded", 403: "forbidden", 404: "not_found",
                409: "conflict", 413: "too_large", 429: "rate_limited" };
            const code = res.json?.code || res.json?.error;
            const known = ["camp_unavailable", "camp_git_unavailable", "identity_changed", "workspace_open_required", ...lane.LANE_ERROR_CODES];
            return failure(known.includes(code) ? code : reasons[res.status] || "unavailable", res.status);
        }
        if (status === 204) return { ok: true };
        const result = object(res.json) && decode(res.json);
        return result ? { ok: true, ...result } : failure("invalid_response", status);
    }

    function list(id, resource, valid) {
        return request(id, "GET", resource, null, 200, body =>
            every(body[resource], row => valid(row, id, user)) && { [resource]: body[resource] });
    }

    return {
        repos: id => list(id, "repos", validRepo),
        harnesses: id => list(id, "harnesses", validHarness),
        runners: id => list(id, "runners", validRunner),
        tasks: id => list(id, "tasks", validTask),
        async repo(id, repo) {
            if (!repoId(repo)) return failure("invalid_request");
            return request(id, "GET", `repos/${repo}`, null, 200, row =>
                validRepo(row, id) && row.repo_id === repo && { repo: row });
        },
        async addRepo(id, input) {
            if (!object(input) || !repoName(input.full_name) ||
                !Object.keys(input).every(key => ["full_name", "installation_id", "create_if_missing"].includes(key)) ||
                input.installation_id !== undefined && !positive(input.installation_id) ||
                input.create_if_missing !== undefined && typeof input.create_if_missing !== "boolean") return failure("invalid_request");
            const body = { ...input };
            return request(id, "POST", "repos", body, 201, row => validRepo(row, id) &&
                row.full_name.toLowerCase() === body.full_name.toLowerCase() &&
                (!body.installation_id || row.installation_id === body.installation_id) && { repo: row });
        },
        async bindInstallation(id, installation) {
            if (!positive(installation)) return failure("invalid_request");
            return request(id, "POST", "repos/installations", { installation_id: installation }, 204);
        },
        async harness(id, name) {
            if (!identifier(name)) return failure("invalid_request");
            return request(id, "GET", `harnesses/${name}`, null, 200, row =>
                validHarness(row) && row.name === name && { harness: row });
        },
        async updateHarness(id, name) {
            if (!identifier(name)) return failure("invalid_request");
            return request(id, "POST", `harnesses/${name}/update`, {}, 200, row =>
                validHarness(row) && row.name === name && { harness: row });
        },
        gitStatus(id) {
            return request(id, "GET", "git/status", null, 200, row => {
                if (row.connected === false) return { connected: false, connectUrl: row.connectUrl === gitStart ? gitStart : "" };
                return row.connected === true && text(row.github_login) && /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(row.github_login) &&
                    positive(row.github_user_id) &&
                    { connected: true, github_login: row.github_login, github_user_id: row.github_user_id };
            });
        },
        gitConnect(id) {
            const prefix = gitStart + "?link=";
            return request(id, "GET", GIT_START, null, 200, ({ connectUrl }) =>
                typeof connectUrl === "string" && connectUrl.startsWith(prefix) &&
                /^[A-Za-z0-9_-]{1,1024}$/.test(connectUrl.slice(prefix.length)) && { connectUrl });
        },
        async preflight(id, repo) {
            if (!repoId(repo)) return failure("invalid_request");
            return request(id, "POST", "preflight", { repo_id: repo }, 200, row =>
                row.eligible === true ? { eligible: true } : gitRequired(row));
        },
        async createTask(id, input) {
            if (!validSpec(input)) return failure("invalid_request");
            const body = { ...input };
            return request(id, "POST", "tasks", body, 201, row => validTask(row, id, user) &&
                ["repo_id", "harness", "model", "prompt"].every(key => row[key] === body[key]) &&
                (!body.lane || row.lane === undefined || row.lane === body.lane) && { task: row });
        },
        laneStatus: id => lane.laneStatus(request, id),
        taskLane: (id, key) => lane.taskLane(request, id, key),
        setTaskLane: (id, key, input) => lane.setTaskLane(request, id, user, key, input, validTask),
        async task(id, key) {
            if (!identifier(key)) return failure("invalid_request");
            return request(id, "GET", `tasks/${key}`, null, 200, row =>
                validTask(row, id, user) && row.task_id === key && { task: row });
        },
        async cancelTask(id, key) {
            if (!identifier(key)) return failure("invalid_request");
            return request(id, "DELETE", `tasks/${key}`, null, 204);
        },
        async answer(id, key, blocker, answer) {
            if (!identifier(key) || !identifier(blocker) || !text(answer)) return failure("invalid_request");
            if (!answerFits(answer)) return failure("too_large");
            return request(id, "POST", `tasks/${key}/answer`, { blocker_id: blocker, answer }, 204);
        },
        async evidence(id, key) {
            if (!identifier(key)) return failure("invalid_request");
            return request(id, "GET", `tasks/${key}/evidence`, null, 200, body =>
                validEvidence(body, id, user, key) && { evidence: body });
        },
    };
}

function card(row, memberId) {
    return {
        id: `cloud:${row.workspace_id}:${row.task_id}`, memberId, state: STATES[row.state],
        title: row.prompt.slice(0, 160), origin: { kind: "direct", key: row.task_id },
        updatedAt: Date.parse(row.completed_at || row.created_at) || 0,
        questions: row.blocker ? [{ id: row.blocker.blocker_id, text: row.blocker.question }] : [],
        ...lane.cardLaneMeta(row),
    };
}

function evidenceText(value) {
    const lines = [
        ...value.attempts.map(row => `Attempt ${row.attempt_id} · ${row.state} · ${row.branch}`),
        ...value.sessions.map(row => `${row.role} · ${row.harness} ${row.harness_version} · ${row.model}`),
    ];
    for (const row of value.reviews) {
        lines.push(`Review ${row.review_id} · ${row.state} · ${row.patch_tree_digest}`);
        for (const item of row.findings || []) lines.push(`${item.path}${item.line ? ":" + item.line : ""} · ${item.message}`);
    }
    for (const row of value.blockers) lines.push(`${row.question}\n${row.answer || "No answer recorded"}`);
    return lines.join("\n") || "No evidence recorded yet.";
}

function install(camp) {
    if (camp.forced || !camp.work || !camp.team?.roster) return;
    const { ctx, account, session, team, work } = camp;
    const Dialog = ctx.GetService("Dialog");
    const System = ctx.GetService("System");
    const Toast = ctx.GetService("Toast");
    const Commands = ctx.GetService("Commands");
    const saved = ctx.GetService("Store").Value("account", { workspaceId: "", shared: "" });
    const closed = {};
    let disposed = false, busy = false, board = null, timer = null;
    let refreshVersion = 0;

    function selection() {
        if (disposed) return null;
        const state = account.state();
        const who = camp.readOnboarding();
        if (state.phase !== "ready" || who.account !== "in" || !identifier(who.userId) ||
            !workspace(state.workspace?.id) || saved.Get()?.workspaceId !== state.workspace.id) return null;
        const id = state.workspace.id;
        const admin = state.workspace.admin === true;
        const key = JSON.stringify([who.userId, id, admin, state.attempt, team.roster.scope()]);
        return { key, id, admin, user: who.userId, label: state.workspace.name || id };
    }

    function publish(bound, rows) {
        if (disposed || bound && selection()?.key !== bound.key) return;
        if (timer !== null) task.cancel(timer);
        timer = null;
        board = bound ? { bound, rows } : null;
        if (board && rows.some(active)) {
            timer = task.delay(15, () => {
                timer = null;
                task.spawn(refresh);
            });
        }
        work.changed.Fire();
    }

    function invalidate() {
        if (board && selection()?.key !== board.bound.key) publish(null);
    }

    async function refresh() {
        invalidate();
        const before = board;
        if (!before) return;
        const version = ++refreshVersion;
        const { bound } = before;
        const result = await create(session, bound.user).tasks(bound.id);
        if (disposed || before !== board || version !== refreshVersion) return;
        if (!result.ok || selection()?.key !== bound.key) publish(null);
        else publish(bound, result.tasks);
    }

    camp.cloud = {
        active: () => Boolean(board && selection()?.key === board.bound.key),
        label: () => (board && selection()?.key === board.bound.key ? board.bound.label : ""),
    };
    camp.work = {
        changed: work.changed,
        read() {
            const local = work.read();
            if (!board?.rows.length || selection()?.key !== board.bound.key) return local;
            const member = team.read().members.find(row => row.preset === "rivet");
            if (!member) return local;
            return { ...local, available: true, items: local.items.concat(board.rows.map(row => card(row, member.id))) };
        },
        refresh(more) {
            if (board) task.spawn(refresh);
            return work.refresh(more);
        },
        open(id, result) {
            if (!String(id).startsWith("cloud:")) return work.open(id, result);
            const row = board?.rows.find(item => id === `cloud:${item.workspace_id}:${item.task_id}`);
            if (row && selection()?.key === board.bound.key) run("detail", row.task_id);
        },
    };
    camp.changed.Connect(invalidate);
    team.changed.Connect(invalidate);
    saved.Changed.Connect(invalidate);
    ctx.Disposing.Connect(() => {
        disposed = true;
        if (timer !== null) task.cancel(timer);
        board = null;
    });

    async function open(bound, action, key) {
        const api = create(session, bound.user);
        function check() {
            if (selection()?.key !== bound.key) throw closed;
        }
        async function dialog(method, spec) {
            check();
            const result = await Dialog[method](spec);
            check();
            if (!result || method === "ConfirmAsync" && result !== true) throw closed;
            return result;
        }
        function select(title, options, body) {
            return dialog("SelectAsync", { title, body: body || bound.label, options, placeholder: "Filter" });
        }
        function confirm(title, body, confirmLabel, destructive) {
            return dialog("ConfirmAsync", { title, body: `${bound.label}\n${body}`, confirmLabel, destructive: Boolean(destructive) });
        }
        async function confirmOptional(title, body, confirmLabel) {
            check();
            const result = await Dialog.ConfirmAsync({ title, body: `${bound.label}\n${body}`, confirmLabel, destructive: false });
            check();
            return result === true;
        }
        async function call(name, ...args) {
            check();
            const write = ["addRepo", "bindInstallation", "createTask", "answer", "cancelTask", "setTaskLane"].includes(name);
            if (write || name === "gitConnect") {
                const who = await session.account();
                check();
                if (!who.ok || who.id !== bound.user) {
                    if (who.ok || who.reason === "signed_out") publish(null);
                    Toast.Info("Verify your S’more account before continuing.");
                    throw closed;
                }
            }
            const result = await api[name](bound.id, ...args);
            check();
            if (result.ok) return result;
            if (["signed_out", "forbidden", "identity_changed"].includes(result.reason) || name === "tasks") publish(null);
            const messages = {
                signed_out: "Sign in to S’more again.", offline: "Can’t reach Camp Cloud.",
                identity_changed: "Your S’more account changed. Check your sign-in and workspace.",
                workspace_open_required: "Select your workspace in S’more before continuing.",
                forbidden: "You don’t have access in this workspace.",
                not_found: name === "addRepo" ? "Check the repository name and the GitHub App installation for this workspace." :
                    "This item is unavailable in this workspace.",
                conflict: "This item changed. Refresh and review it again.", invalid_request: "Check the details and try again.",
                budget_exceeded: "The workspace budget has been reached.", rate_limited: "Please wait before trying again.",
                git_account_required: "Check your GitHub connection and push access to the repository.",
                camp_git_unavailable: "GitHub connection is unavailable.", too_large: "Shorten the request and try again.",
            };
            const isPriority = (name === "createTask" ? args[0]?.lane : name === "setTaskLane" ? args[1]?.lane : "") === "priority";
            const laneMessage = lane.laneErrorMessage(result, name, isPriority);
            const unknown = write && (result.reason === "offline" || result.status >= 500 || result.status >= 200 && result.status < 300);
            Toast.Info(unknown ? "Camp didn’t confirm the change. Check the workspace before retrying." :
                laneMessage || messages[result.reason] || "Camp Cloud is unavailable. Try again later.");
            throw closed;
        }
        async function github(repo, statusRead) {
            const git = statusRead || await call("gitStatus");
            const status = git.connected ? `Connected as ${git.github_login}.` : "GitHub is not connected.";
            const access = repo ? `\n${repo.full_name} requires a linked GitHub account with push access.` : "";
            await confirm("GitHub for Camp Cloud", `${status}${access}\nContinue in your browser with the same S’more account.`, "Connect GitHub");
            const link = await call("gitConnect");
            check();
            System.OpenExternal(link.connectUrl);
            await confirm("Check GitHub connection", "Finish authorizing GitHub in your browser, then check the connection.", "Check connection");
            const updated = await call("gitStatus");
            if (!updated.connected) return Toast.Info("GitHub is still disconnected.");
            if (repo && !(await call("preflight", repo.repo_id)).eligible) {
                return Toast.Info(`${updated.github_login} still needs push access to ${repo.full_name}.`);
            }
            Toast.Success("GitHub connected", updated.github_login);
        }
        async function addRepo() {
            const full_name = (await dialog("PromptAsync", { title: "GitHub repository", placeholder: "owner/repository" })).trim();
            if (!repoName(full_name)) return Toast.Info("Enter a repository as owner/repository.");
            const mode = await select("Add " + full_name, [
                { value: "existing", label: "Use an existing repository" },
                { value: "create", label: "Create a private repository if missing" },
            ]);
            const create_if_missing = mode === "create";
            await confirm("Add repository to Camp Cloud",
                `${full_name}${create_if_missing ? " · Create if missing" : ""}\nCamp configures branch protection, disables GitHub Actions and starts Camp CI.`,
                "Add repository");
            const { repo } = await call("addRepo", { full_name, create_if_missing });
            Toast.Success("Repository added", repo.full_name);
        }
        async function bindInstallation() {
            const git = await call("gitStatus");
            if (!git.connected) return github(null, git);
            const value = (await dialog("PromptAsync", {
                title: "GitHub App installation ID",
                body: "Enter the number at the end of the S’more Camp installation URL in GitHub settings.",
            })).trim();
            if (!repoId(value) || !positive(Number(value))) return Toast.Info("Enter a valid installation number.");
            await confirm("Link this GitHub App installation?",
                `Installation ${value} · ${git.github_login}\nCamp can add repositories granted to this installation to the selected workspace.`,
                "Link installation");
            await call("bindInstallation", Number(value));
            Toast.Success("GitHub App installation linked", bound.label);
        }
        async function repositories(launch) {
            const { repos } = await call("repos");
            const options = repos.map(row => ({ value: row.repo_id, label: row.full_name, description: row.default_branch }));
            options.push({ value: "add", label: "Add a GitHub repository" });
            if (bound.admin && !launch) options.push({ value: "bind", label: "Link a GitHub App installation" });
            const picked = await select(launch ? "Choose a repository" : "Check repository access", options);
            if (picked === "add") return addRepo();
            if (picked === "bind" && bound.admin && !launch) return bindInstallation();
            const repo = repos.find(row => row.repo_id === picked);
            if (!repo) return;
            const access = await call("preflight", picked);
            if (!access.eligible) return github(repo);
            if (!launch) return Toast.Success("GitHub push access confirmed", repo.full_name);
            const git = await call("gitStatus");
            if (!git.connected) return github(repo, git);
            const { harnesses } = await call("harnesses");
            if (!harnesses.length) return Toast.Info("No Camp harnesses are available.");
            const harness = await select("Choose a harness", harnesses.map(row =>
                ({ value: row.name, label: row.name, description: row.version })));
            const models = harnesses.find(row => row.name === harness)?.models;
            if (!models?.length) return Toast.Info("No models are available for this harness.");
            const model = await select("Choose a model", models.map(value => ({ value, label: value })));
            if (!models.includes(model)) return;
            const prompt = await dialog("PromptAsync", { title: "What should Camp do?", body: repo.full_name, confirmLabel: "Review" });
            if (!text(prompt)) return;
            const laneSpec = await lane.runLaunchLaneStep({ call, select, dialog, toast: Toast, repoLabel: repo.full_name });
            if (!laneSpec) return;
            await confirm("Start a Camp Cloud task", [
                `${repo.full_name} · ${git.github_login}`, `${harness} · ${model}`,
                lane.formatLaunchLane(laneSpec.lane, laneSpec.priority_reason), prompt,
                "This runs remotely and may use subagents and incur charges. Camp can push changes and open pull requests as you.",
            ].join("\n\n"), "Start task");
            const result = await call("createTask", { repo_id: picked, prompt, harness, model, ...laneSpec });
            check();
            Toast.Success("Camp Cloud accepted the task", result.task.task_id);
            const rows = board?.bound.key === bound.key ? board.rows : [];
            publish(bound, [result.task, ...rows.filter(row => row.task_id !== result.task.task_id)]);
            task.spawn(refresh);
        }
        async function detail(taskId, reply) {
            const { task: row } = await call("task", taskId);
            const { lane: info } = await call("taskLane", taskId);
            const summary = `${taskId} · ${row.state} · Repo ${row.repo_id} · ${row.harness} · ${row.model}\n${row.prompt}\n${lane.formatTaskLaneDetail(info)}`;
            const choice = reply ? "answer" : await select("Camp Cloud task", lane.buildDetailOptions(row, info, active(row)), summary + (row.blocker ? `\n${row.blocker.question}` : ""));
            if (choice === "refresh") return detail(taskId, false);
            if (choice === "evidence") return Dialog.AlertAsync({ title: "Task evidence · " + taskId, body: evidenceText((await call("evidence", taskId)).evidence) });
            const handled = await lane.runDetailLaneAction({ choice, taskId, info, isActive: active(row), summary, call, dialog, confirm, confirmOptional, toast: Toast, alert: spec => Dialog.AlertAsync(spec) });
            if (handled === "done") return;
            if (handled !== "refresh" && choice === "answer") {
                if (!row.blocker) return Toast.Info("This task no longer has a question.");
                const answer = await dialog("PromptAsync", { title: "Answer Camp", body: row.blocker.question, confirmLabel: "Review" });
                if (!text(answer)) return;
                await confirm("Send this answer?", `${summary}\n${row.blocker.question}\n${answer}\nThe task may resume and incur charges.`, "Send answer");
                await call("answer", taskId, row.blocker.blocker_id, answer);
                Toast.Success("Answer sent");
            } else if (handled !== "refresh" && choice === "cancel" && active(row)) {
                await confirm("Cancel this Camp Cloud task?", summary, "Cancel task", true);
                await call("cancelTask", taskId);
                Toast.Success("Cancellation requested");
            }
            await refresh();
        }
        if (action === "git") return github();
        if (action === "lane") return Dialog.AlertAsync({ title: `Priority Lane · ${bound.label}`, body: lane.formatLaneStatus((await call("laneStatus")).status) });
        if (action === "repos" || action === "launch") return repositories(action === "launch");
        if (action === "detail") return detail(key, false);
        if (action === "tasks" || action === "reply") {
            const { tasks } = await call("tasks");
            publish(bound, tasks);
            const reply = action === "reply";
            const rows = reply ? tasks.filter(row => row.blocker) : tasks;
            if (!rows.length) return Toast.Info(reply ? "No questions are waiting." : "No tasks in this workspace.");
            const id = await select(reply ? "Choose a question" : "Your Camp Cloud tasks", rows.map(row =>
                ({ value: row.task_id, label: (row.blocker?.question || row.prompt).slice(0, 160), description: `${row.state} · ${row.task_id}` })));
            if (rows.some(row => row.task_id === id)) return detail(id, reply);
        }
        if (action === "runners" || action === "harnesses") {
            const rows = (await call(action))[action];
            const lines = rows.map(row => action === "runners"
                ? `${row.runner_id} · ${row.os}/${row.arch} · ${row.state} · ${row.slots} slots`
                : `${row.name} ${row.version}\n${row.models.join(", ")}`);
            return Dialog.AlertAsync({ title: `Camp ${action} · ${bound.label}`, body: lines.join("\n\n") || `No ${action} available.` });
        }
    }

    function run(action, key) {
        if (disposed || busy) return;
        const bound = selection();
        busy = true;
        task.spawn(async () => {
            try {
                if (disposed || bound && selection()?.key !== bound.key) return;
                if (!action) {
                    action = await Dialog.SelectAsync({
                        title: "Rivet engineering", body: bound ? `Camp Cloud · ${bound.label}` : "Sign in and select a workspace for Camp Cloud.",
                        options: [
                            { value: "local", label: camp.text.thisComputer, description: "Local engineering" },
                            { value: "tasks", label: "Open Camp Cloud tasks" },
                            { value: "lane", label: "Priority Lane status" },
                            { value: "launch", label: "Review a new Camp Cloud task" },
                            { value: "repos", label: "Repositories and push access" },
                            { value: "git", label: "GitHub connection" },
                            { value: "harnesses", label: "Harnesses and models" },
                            { value: "runners", label: "CI runners" },
                            ...(board ? [{ value: "hide", label: "Hide Cloud tasks from Home and stop refreshing" }] : []),
                        ],
                    });
                }
                if (!action || disposed) return;
                if (action === "local") {
                    if (!Commands.Run(`${ctx.id}.rivet-engineering`)) Toast.Info("Local engineering is unavailable.");
                    return;
                }
                if (!bound) {
                    if (account.state().phase === "out") return account.signIn();
                    if (account.state().phase === "choosing") return account.openWorkspaces();
                    if (account.state().phase === "failed") return account.retry();
                    return Toast.Info("Check your S’more account and workspace.");
                }
                if (bound.key !== selection()?.key) return;
                if (action === "hide") return publish(null);
                await open(bound, action, key);
            } catch (error) {
                if (!disposed && error !== closed) Toast.Info("Check Camp Cloud for the latest status before retrying.");
            } finally {
                busy = false;
            }
        });
    }

    function command(id, name, title, action) {
        ctx.AddCommand({ id, title, section: "general", slash: { name, description: title }, run: () => run(action) });
    }
    command("rivet-run", "rivet-run", "Choose local engineering or Camp Cloud");
    command("rivet-cloud", "camp-target", "Manage Camp Cloud tasks, repositories and GitHub");
    command("rivet-cloud-reply", "cloud-reply", "Answer a Camp Cloud question", "reply");
}

module.exports = { create, install };

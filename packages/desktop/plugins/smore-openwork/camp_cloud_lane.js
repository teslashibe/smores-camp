const LANES = ["normal", "priority"];
const MAX_REASON = 500;
const TASK_STATES = ["queued", "waiting_for_machine", "running", "reviewing", "blocked", "succeeded", "failed", "canceled", "archived"];
const SPEC_LANE_FIELDS = ["lane", "priority_reason", "task_kind"];
const LANE_ERROR_CODES = [
    "priority_cap_reached",
    "priority_user_limit_reached",
    "priority_workspace_limit_reached",
    "waiting_for_machine",
    "lane_conflict",
    "task_not_active",
    "priority_lane_forbidden",
    "priority_reason_required",
];
const WAIT_LABELS = {
    waiting_for_machine: "Waiting for machine",
    path_conflict: "Path conflict",
    waiting_on_dependencies: "Waiting on dependencies",
    capacity_reached: "Waiting for Priority Lane slot",
    normal_floor_reserved: "Normal workers reserved",
};

function object(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function identifier(value) {
    return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(value);
}

function text(value) {
    return typeof value === "string" && value.trim() !== "" && !value.includes("\0");
}

function every(value, valid) {
    return Array.isArray(value) && value.every(valid);
}

function nonNegInt(value) {
    return Number.isSafeInteger(value) && value >= 0;
}

function optId(value) {
    return value === undefined || value === null || value === "" || identifier(value);
}

function optStr(value) {
    return value === undefined || value === null || (typeof value === "string" && !value.includes("\0"));
}

function isLane(value) {
    return typeof value === "string" && LANES.includes(value);
}

function isState(value) {
    return typeof value === "string" && TASK_STATES.includes(value);
}

function validConflicts(rows) {
    return every(rows, item => object(item) && identifier(item.task_id) && (item.paths === undefined || every(item.paths, text)));
}

function validSpecLaneFields(input) {
    return (input.lane === undefined || isLane(input.lane)) &&
        (input.priority_reason === undefined || (text(input.priority_reason) && input.priority_reason.trim().length <= MAX_REASON)) &&
        (input.task_kind === undefined || identifier(input.task_kind));
}

function validTaskLaneFields(row) {
    return (row.lane === undefined || isLane(row.lane)) &&
        optStr(row.priority_reason) &&
        optId(row.task_kind) &&
        optStr(row.lane_updated_at) &&
        optId(row.lane_updated_by) &&
        optStr(row.wait_reason) &&
        optId(row.conflict_task_id) &&
        (row.conflicts === undefined || validConflicts(row.conflicts));
}

function validLaneTask(row) {
    return object(row) && identifier(row.task_id) && isState(row.state) &&
        optId(row.user_id) && optStr(row.priority_reason) && optStr(row.wait_reason) &&
        optId(row.conflict_task_id) &&
        (row.conflict_paths === undefined || every(row.conflict_paths, text));
}

function validLaneStatus(row, id) {
    return object(row) && row.workspace_id === id &&
        nonNegInt(row.active_priority) &&
        nonNegInt(row.workspace_limit) &&
        nonNegInt(row.workspace_remaining) &&
        nonNegInt(row.user_active_priority) &&
        nonNegInt(row.user_limit) &&
        nonNegInt(row.user_remaining) &&
        nonNegInt(row.reserved_normal_floor) &&
        (row.enabled === undefined || typeof row.enabled === "boolean") &&
        (row.tasks === undefined || every(row.tasks, validLaneTask));
}

function validLaneEvent(row, id, key) {
    return object(row) && row.workspace_id === id && row.task_id === key &&
        identifier(row.event_id) && isLane(row.from_lane) && isLane(row.to_lane) &&
        optStr(row.reason) && identifier(row.actor_id) && text(row.created_at);
}

function validTaskLane(row, id, key) {
    return object(row) && row.workspace_id === id && row.task_id === key && isLane(row.lane) &&
        (row.state === undefined || isState(row.state)) &&
        optStr(row.priority_reason) &&
        optId(row.task_kind) &&
        optStr(row.lane_updated_at) &&
        optId(row.lane_updated_by) &&
        optStr(row.wait_reason) &&
        (row.conflicts === undefined || validConflicts(row.conflicts)) &&
        (row.waiting_dependencies === undefined || every(row.waiting_dependencies, identifier)) &&
        (row.task_lane_events === undefined || every(row.task_lane_events, item => validLaneEvent(item, id, key)));
}

function validLaneChange(input) {
    const allowed = ["lane", "priority_reason", "promote_dependencies"];
    if (!object(input) || !Object.keys(input).every(key => allowed.includes(key)) || !isLane(input.lane)) return false;
    if (input.promote_dependencies !== undefined && typeof input.promote_dependencies !== "boolean") return false;
    if (input.lane === "priority") {
        return text(input.priority_reason) && input.priority_reason.trim().length <= MAX_REASON;
    }
    if (input.promote_dependencies === true) return false;
    return input.priority_reason === undefined || (text(input.priority_reason) && input.priority_reason.trim().length <= MAX_REASON);
}

function laneStatus(request, id) {
    return request(id, "GET", "lane", null, 200, row => validLaneStatus(row, id) && { status: row });
}

function taskLane(request, id, key) {
    if (!identifier(key)) return Promise.resolve({ ok: false, reason: "invalid_request", status: 0 });
    return request(id, "GET", `tasks/${key}/lane`, null, 200, row => validTaskLane(row, id, key) && { lane: row });
}

function setTaskLane(request, id, user, key, input, validTask) {
    if (!identifier(key) || !validLaneChange(input)) {
        return Promise.resolve({ ok: false, reason: "invalid_request", status: 0 });
    }
    const body = { ...input };
    if (typeof body.priority_reason === "string") body.priority_reason = body.priority_reason.trim();
    return request(id, "POST", `tasks/${key}/lane`, body, 200, row =>
        validTaskLane(row, id, key) && row.lane === body.lane &&
        (row.task === undefined || typeof validTask !== "function" || (validTask(row.task, id, user) && row.task.task_id === key)) &&
        { lane: row });
}

function formatLaneName(value) {
    return value === "priority" ? "Priority Lane" : "Normal queue";
}

function formatWaitReason(reason) {
    if (!reason) return "";
    return Object.prototype.hasOwnProperty.call(WAIT_LABELS, reason) ? WAIT_LABELS[reason] : String(reason);
}

function formatConflicts(conflicts) {
    if (!Array.isArray(conflicts) || !conflicts.length) return "";
    return conflicts.map(item => {
        const paths = Array.isArray(item.paths) && item.paths.length ? ` (${item.paths.join(", ")})` : "";
        return item.task_id + paths;
    }).join(", ");
}

function formatLaneCapacity(status) {
    const base = `${status.active_priority} active priority · ${status.user_remaining}/${status.user_limit} personal left · ${status.workspace_remaining}/${status.workspace_limit} workspace left · ${status.reserved_normal_floor} reserved normal floor`;
    return status.enabled === false ? `Priority Lane disabled · ${base}` : base;
}

function formatLaneStatus(status) {
    const lines = [];
    if (status.enabled === false) lines.push("Priority Lane is currently disabled in this workspace.");
    lines.push(`Active priority tasks: ${status.active_priority}`);
    lines.push(`Personal slots remaining: ${status.user_remaining} of ${status.user_limit} (${status.user_active_priority} active)`);
    lines.push(`Workspace slots remaining: ${status.workspace_remaining} of ${status.workspace_limit}`);
    lines.push(`Reserved normal worker floor: ${status.reserved_normal_floor}`);
    for (const item of status.tasks || []) {
        const parts = [item.task_id, item.state];
        if (item.priority_reason) parts.push(item.priority_reason);
        if (item.wait_reason) parts.push(formatWaitReason(item.wait_reason));
        if (item.conflict_task_id) parts.push("conflict with " + item.conflict_task_id);
        lines.push(parts.join(" · "));
    }
    return lines.join("\n");
}

function formatLaunchLane(value, reason) {
    const label = "Lane: " + formatLaneName(value);
    return value === "priority" && reason ? `${label} · ${reason}` : label;
}

function formatTaskLaneDetail(info) {
    const lines = ["Lane: " + formatLaneName(info.lane)];
    if (info.priority_reason) lines.push("Reason: " + info.priority_reason);
    if (info.wait_reason) lines.push("Waiting: " + formatWaitReason(info.wait_reason));
    if (Array.isArray(info.conflicts) && info.conflicts.length) lines.push("Path conflict: " + formatConflicts(info.conflicts));
    if (Array.isArray(info.waiting_dependencies) && info.waiting_dependencies.length) {
        lines.push("Waiting dependencies: " + info.waiting_dependencies.join(", "));
    }
    return lines.join("\n");
}

function formatLaneHistory(events) {
    if (!Array.isArray(events) || !events.length) return "No lane changes recorded yet.";
    return events.map(item => {
        const parts = [item.created_at, `${formatLaneName(item.from_lane)} -> ${formatLaneName(item.to_lane)}`, item.actor_id];
        if (item.reason) parts.push(item.reason);
        return parts.join(" · ");
    }).join("\n");
}

function waitContext(row) {
    const parts = [];
    if (row.wait_reason) parts.push(formatWaitReason(row.wait_reason));
    else if (row.state === "waiting_for_machine") parts.push(formatWaitReason("waiting_for_machine"));
    if (Array.isArray(row.conflicts) && row.conflicts.length) parts.push("Conflict: " + formatConflicts(row.conflicts));
    else if (row.conflict_task_id) parts.push("Conflict: " + row.conflict_task_id);
    return parts.join(" · ");
}

function cardLaneMeta(row) {
    const context = waitContext(row);
    const location = context ? `Camp Cloud · ${context}` : "Camp Cloud";
    if (row.lane === "priority") return { location, badge: "Priority", priority: true };
    return { location };
}

function laneChoiceSpec(status, repoLabel) {
    const floor = status.reserved_normal_floor;
    return {
        title: "Choose a queue lane",
        body: `${repoLabel}\n${formatLaneCapacity(status)}`,
        options: [
            { value: "normal", label: "Normal queue", description: `Standard queue (${floor} reserved normal worker${floor === 1 ? "" : "s"})` },
            { value: "priority", label: "Priority Lane", description: `${status.active_priority} active · ${status.user_remaining}/${status.user_limit} personal left · ${status.workspace_remaining}/${status.workspace_limit} workspace left` },
        ],
    };
}

function priorityReasonSpec(label) {
    return {
        title: "Priority Lane reason",
        body: `${label}\nEnter a short reason why this task needs Priority Lane.`,
        confirmLabel: "Review",
    };
}

function buildDetailOptions(row, info, isActive) {
    const options = [{ value: "refresh", label: "Refresh status" }, { value: "evidence", label: "View evidence" }, { value: "lane_history", label: "View lane history" }];
    if (row.blocker) options.unshift({ value: "answer", label: "Answer the question" });
    const current = info?.lane || row.lane || "normal";
    if (isActive && current === "normal") options.push({ value: "promote", label: "Promote to Priority Lane" });
    if (isActive && current === "priority") options.push({ value: "demote", label: "Move back to normal queue" });
    if (isActive) options.push({ value: "cancel", label: "Cancel task" });
    return options;
}

function buildPromoteConfirm(info) {
    const deps = info?.waiting_dependencies;
    if (!Array.isArray(deps) || !deps.length) return null;
    return {
        title: "Promote waiting dependencies too?",
        body: `Waiting dependencies: ${deps.join(", ")}`,
        confirmLabel: "Promote dependencies too",
    };
}

function laneErrorMessage(result, name, priority) {
    const messages = {
        priority_user_limit_reached: "Your personal Priority Lane limit has been reached. Wait for an active priority task to finish or move one back to the normal queue.",
        priority_workspace_limit_reached: "The workspace Priority Lane limit has been reached. Wait for an active priority task to finish or move one back to the normal queue.",
        priority_cap_reached: "Priority Lane capacity has been reached. Wait for a slot to open or use the normal queue.",
        waiting_for_machine: "This task is waiting for a machine right now and cannot change lanes yet. Refresh and try again once a runner picks it up.",
        lane_conflict: "This task's lane changed or conflicts with another priority task. Refresh and review it again.",
        task_not_active: "Only active tasks can move between Priority Lane and the normal queue.",
        priority_lane_forbidden: "You don’t have permission to use Priority Lane in this workspace.",
        priority_reason_required: "Enter a short reason before using Priority Lane.",
    };
    if (Object.prototype.hasOwnProperty.call(messages, result?.reason)) return messages[result.reason];
    const laneWrite = name === "setTaskLane" || (name === "createTask" && priority);
    if (!laneWrite) return null;
    if (result?.status === 429 && result.reason === "rate_limited") return messages.priority_cap_reached;
    if (name === "setTaskLane" && result?.status === 409 && result.reason === "conflict") return messages.waiting_for_machine;
    if (result?.status === 403 && result.reason === "forbidden") return messages.priority_lane_forbidden;
    return null;
}

async function runLaunchLaneStep({ call, select, dialog, toast, repoLabel }) {
    const { status } = await call("laneStatus");
    const spec = laneChoiceSpec(status, repoLabel);
    const picked = await select(spec.title, spec.options, spec.body);
    if (!isLane(picked)) return null;
    if (picked !== "priority") return { lane: "normal" };
    const raw = await dialog("PromptAsync", priorityReasonSpec(repoLabel));
    const reason = typeof raw === "string" ? raw.trim() : "";
    if (!text(reason)) {
        toast.Info("Enter a short reason for Priority Lane.");
        return null;
    }
    if (reason.length > MAX_REASON) {
        toast.Info("Shorten the Priority Lane reason and try again.");
        return null;
    }
    return { lane: "priority", priority_reason: reason };
}

async function runDetailLaneAction({ choice, taskId, info, isActive, summary, call, dialog, confirm, confirmOptional, toast, alert }) {
    if (choice === "lane_history") {
        await alert({ title: "Lane history · " + taskId, body: formatLaneHistory(info.task_lane_events) });
        return "done";
    }
    const current = info?.lane || "normal";
    if (choice === "promote" && isActive && current === "normal") {
        const raw = await dialog("PromptAsync", priorityReasonSpec(taskId));
        const reason = typeof raw === "string" ? raw.trim() : "";
        if (!text(reason)) {
            toast.Info("Enter a short reason for Priority Lane.");
            return "done";
        }
        if (reason.length > MAX_REASON) {
            toast.Info("Shorten the Priority Lane reason and try again.");
            return "done";
        }
        const payload = { lane: "priority", priority_reason: reason };
        const depPrompt = buildPromoteConfirm(info);
        if (depPrompt) payload.promote_dependencies = await confirmOptional(depPrompt.title, depPrompt.body, depPrompt.confirmLabel);
        await call("setTaskLane", taskId, payload);
        toast.Success("Moved to Priority Lane", taskId);
        return "refresh";
    }
    if (choice === "demote" && isActive && current === "priority") {
        await confirm("Move back to normal queue?", summary, "Move to normal queue");
        await call("setTaskLane", taskId, { lane: "normal" });
        toast.Success("Moved back to normal queue", taskId);
        return "refresh";
    }
    return "";
}

module.exports = {
    LANES,
    MAX_REASON,
    SPEC_LANE_FIELDS,
    LANE_ERROR_CODES,
    isLane,
    validSpecLaneFields,
    validTaskLaneFields,
    validLaneStatus,
    validLaneEvent,
    validTaskLane,
    validLaneChange,
    laneStatus,
    taskLane,
    setTaskLane,
    formatLaneName,
    formatWaitReason,
    formatConflicts,
    formatLaneCapacity,
    formatLaneStatus,
    formatLaunchLane,
    formatTaskLaneDetail,
    formatLaneHistory,
    cardLaneMeta,
    laneChoiceSpec,
    priorityReasonSpec,
    buildDetailOptions,
    buildPromoteConfirm,
    laneErrorMessage,
    runLaunchLaneStep,
    runDetailLaneAction,
};

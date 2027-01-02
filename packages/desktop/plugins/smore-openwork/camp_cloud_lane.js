const LANES = ["normal", "priority"];

const STATES = {
    queued: "queued",
    waiting_for_machine: "queued",
    running: "running",
    reviewing: "verifying",
    blocked: "needs-user",
    succeeded: "done",
    failed: "failed",
    canceled: "cancelled",
    archived: "done",
};

const KNOWN_ERROR_CODES = [
    "priority_user_cap_reached",
    "priority_workspace_cap_reached",
    "priority_cap_reached",
    "priority_floor_reserved",
    "waiting_for_machine",
    "path_conflict",
    "dependency_not_ready",
    "task_not_active",
    "priority_lane_forbidden",
    "priority_lane_disabled",
];

const LANE_ACTIONS = ["laneStatus", "taskLane", "setTaskLane"];

const LANE_UNAVAILABLE_REASONS = [
    "priority_lane_disabled",
    "priority_lane_forbidden",
    "forbidden",
    "not_found",
];

const ERROR_MESSAGES = {
    priority_user_cap_reached: "Your personal Priority Lane limit is reached. Wait for a priority task to finish or move one back to normal queue.",
    priority_workspace_cap_reached: "The workspace Priority Lane limit is reached. Wait for a priority task to finish or move one back to normal queue.",
    priority_cap_reached: "The Priority Lane limit has been reached. Wait for an active priority task to finish or move one back to normal queue.",
    priority_floor_reserved: "Remaining runner capacity is reserved for the normal queue. Wait for capacity or submit to the normal queue.",
    waiting_for_machine: "This task is waiting for an available machine and can’t start right now. Refresh status or check CI runners.",
    path_conflict: "This task has a path conflict with another active task. Review its lane details before retrying.",
    dependency_not_ready: "This task is still waiting on unfinished dependencies. Promote waiting dependencies or wait for them to finish.",
    task_not_active: "Only active tasks can change lane. Refresh the task to see its current state.",
    priority_lane_forbidden: "You don’t have permission to use the Priority Lane in this workspace.",
    priority_lane_disabled: "The Priority Lane isn’t enabled for this workspace.",
};

function object(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function every(value, valid) {
    return Array.isArray(value) && value.every(valid);
}

function identifier(value) {
    return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(value);
}

function text(value) {
    return typeof value === "string" && value.trim() !== "" && !value.includes("\0");
}

function optionalText(value) {
    return value === undefined || value === null || (typeof value === "string" && !value.includes("\0"));
}

function nonNegative(value) {
    return Number.isSafeInteger(value) && value >= 0;
}

function relativePath(value) {
    return text(value) && !/[\t\r\n]/.test(value) && value.split("/").every(part => part && part !== "." && part !== "..");
}

function validTimestamp(value) {
    return text(value) && Number.isFinite(Date.parse(value));
}

function validLane(value) {
    return LANES.includes(value);
}

function validState(value) {
    return typeof value === "string" && Object.prototype.hasOwnProperty.call(STATES, value);
}

function validConflict(row) {
    if (text(row)) return true;
    return object(row) && identifier(row.task_id) &&
        (row.path === undefined || relativePath(row.path)) &&
        (row.paths === undefined || every(row.paths, relativePath));
}

function validWaitingDep(row) {
    if (identifier(row)) return true;
    return object(row) && identifier(row.task_id) &&
        (row.state === undefined || validState(row.state)) &&
        (row.lane === undefined || validLane(row.lane));
}

function validSpecLane(input) {
    return (input.lane === undefined || validLane(input.lane)) &&
        (input.priority_reason === undefined || text(input.priority_reason)) &&
        (input.task_kind === undefined || identifier(input.task_kind));
}

function validTaskLaneFields(row) {
    return (row.lane === undefined || validLane(row.lane)) &&
        optionalText(row.priority_reason) &&
        (row.task_kind === undefined || row.task_kind === null || identifier(row.task_kind)) &&
        (row.lane_updated_at === undefined || row.lane_updated_at === null || validTimestamp(row.lane_updated_at)) &&
        (row.lane_updated_by === undefined || row.lane_updated_by === null || identifier(row.lane_updated_by)) &&
        optionalText(row.wait_reason) &&
        (row.path_conflicts === undefined || every(row.path_conflicts, validConflict)) &&
        (row.waiting_dependencies === undefined || every(row.waiting_dependencies, validWaitingDep));
}

function validActiveTaskSummary(row, id) {
    return object(row) && identifier(row.task_id) && validState(row.state) &&
        (row.workspace_id === undefined || row.workspace_id === id) &&
        (row.user_id === undefined || identifier(row.user_id)) &&
        optionalText(row.priority_reason) &&
        optionalText(row.prompt) &&
        optionalText(row.wait_reason) &&
        (row.path_conflicts === undefined || every(row.path_conflicts, validConflict)) &&
        (row.waiting_dependencies === undefined || every(row.waiting_dependencies, validWaitingDep));
}

function validLaneStatus(body, id) {
    return object(body) && body.workspace_id === id &&
        nonNegative(body.active_priority) &&
        nonNegative(body.priority_limit) &&
        nonNegative(body.workspace_remaining) &&
        nonNegative(body.personal_active) &&
        nonNegative(body.personal_limit) &&
        nonNegative(body.personal_remaining) &&
        nonNegative(body.reserved_normal_floor) &&
        (body.active_tasks === undefined || every(body.active_tasks, row => validActiveTaskSummary(row, id)));
}

function validLaneEvent(row, id, key) {
    return object(row) &&
        (row.event_id === undefined || identifier(row.event_id)) &&
        (row.workspace_id === undefined || row.workspace_id === id) &&
        (row.task_id === undefined || row.task_id === key) &&
        (row.from_lane === undefined || row.from_lane === null || validLane(row.from_lane)) &&
        validLane(row.to_lane) &&
        (row.action === undefined || identifier(row.action)) &&
        optionalText(row.reason) &&
        (row.actor === undefined || row.actor === null || identifier(row.actor)) &&
        (row.created_at === undefined || row.created_at === null || validTimestamp(row.created_at));
}

function validTaskLane(body, id, key) {
    return object(body) && body.workspace_id === id && body.task_id === key &&
        validLane(body.lane) &&
        optionalText(body.priority_reason) &&
        (body.task_kind === undefined || body.task_kind === null || identifier(body.task_kind)) &&
        (body.state === undefined || validState(body.state)) &&
        (body.lane_updated_at === undefined || body.lane_updated_at === null || validTimestamp(body.lane_updated_at)) &&
        (body.lane_updated_by === undefined || body.lane_updated_by === null || identifier(body.lane_updated_by)) &&
        optionalText(body.wait_reason) &&
        (body.path_conflicts === undefined || every(body.path_conflicts, validConflict)) &&
        (body.waiting_dependencies === undefined || every(body.waiting_dependencies, validWaitingDep)) &&
        (body.events === undefined || every(body.events, row => validLaneEvent(row, id, key)));
}

function validSetLaneInput(input) {
    const allowed = ["lane", "priority_reason", "promote_dependencies"];
    if (!object(input) || !Object.keys(input).every(key => allowed.includes(key)) || !validLane(input.lane)) return false;
    if (input.lane === "priority" && !text(input.priority_reason)) return false;
    if (input.lane === "normal" && input.priority_reason !== undefined && !text(input.priority_reason)) return false;
    return input.promote_dependencies === undefined || typeof input.promote_dependencies === "boolean";
}

function validSetLaneResponse(body, id, key, input) {
    return validTaskLane(body, id, key) && body.lane === input.lane;
}

function createClient(request, failure) {
    return {
        laneStatus(id) {
            return request(id, "GET", "lane", null, 200, body =>
                validLaneStatus(body, id) && { lane: body });
        },
        async taskLane(id, key) {
            if (!identifier(key)) return failure("invalid_request");
            return request(id, "GET", `tasks/${key}/lane`, null, 200, body =>
                validTaskLane(body, id, key) && { lane: body });
        },
        async setTaskLane(id, key, input) {
            if (!identifier(key) || !validSetLaneInput(input)) return failure("invalid_request");
            const body = { ...input };
            return request(id, "POST", `tasks/${key}/lane`, body, 200, res =>
                validSetLaneResponse(res, id, key, body) && { lane: res });
        },
    };
}

function waitingDependencyIds(info) {
    if (!Array.isArray(info?.waiting_dependencies)) return [];
    const seen = new Set();
    const out = [];
    for (const item of info.waiting_dependencies) {
        const id = typeof item === "string" ? item : item?.task_id;
        if (identifier(id) && !seen.has(id)) {
            seen.add(id);
            out.push(id);
        }
    }
    return out;
}

function formatConflict(item) {
    if (typeof item === "string") return `Path conflict: ${item}`;
    const paths = item.paths?.length ? item.paths : item.path ? [item.path] : [];
    return paths.length ? `Path conflict with ${item.task_id} (${paths.join(", ")})` : `Path conflict with ${item.task_id}`;
}

function formatWaitSummary(info, row) {
    const parts = [];
    const state = info?.state !== undefined ? info.state : row?.state;
    const rawWait = info?.wait_reason !== undefined ? info.wait_reason : row?.wait_reason;
    const waitReason = text(rawWait) ? rawWait.trim() : "";
    if (waitReason) parts.push(waitReason);
    else if (state === "waiting_for_machine") parts.push("Waiting for machine");
    const rawConflicts = info?.path_conflicts !== undefined ? info.path_conflicts : row?.path_conflicts;
    const conflicts = Array.isArray(rawConflicts) ? rawConflicts : [];
    for (const item of conflicts) parts.push(formatConflict(item));
    const deps = waitingDependencyIds(info?.waiting_dependencies !== undefined ? info : row);
    if (deps.length) parts.push(`Waiting on dependencies: ${deps.join(", ")}`);
    return parts.join(" · ");
}

function cardFields(row) {
    const wait = formatWaitSummary(null, row);
    const location = wait ? `Camp Cloud · ${wait}` : "Camp Cloud";
    if (row.lane === "priority") {
        return { location, badge: "Priority", priority: true };
    }
    return { location };
}

function formatSlotSummary(info) {
    return [
        `Priority slots: ${info.active_priority}/${info.priority_limit} active`,
        `${info.personal_remaining} personal left`,
        `${info.workspace_remaining} workspace left`,
        `${info.reserved_normal_floor} normal floor`,
    ].join(" · ");
}

function formatLaneStatus(info) {
    const lines = [
        `Personal slots: ${info.personal_active}/${info.personal_limit} active (${info.personal_remaining} remaining)`,
        `Workspace slots: ${info.active_priority}/${info.priority_limit} active (${info.workspace_remaining} remaining)`,
        `Reserved normal worker floor: ${info.reserved_normal_floor}`,
    ];
    if (Array.isArray(info.active_tasks) && info.active_tasks.length) {
        lines.push("", "Active priority tasks:");
        for (const item of info.active_tasks) {
            const wait = formatWaitSummary(item, null);
            const parts = [item.task_id, item.state];
            if (item.user_id) parts.push(item.user_id);
            if (text(item.priority_reason)) parts.push(item.priority_reason.trim());
            if (wait) parts.push(wait);
            lines.push(parts.join(" · "));
        }
    } else if (info.active_priority === 0 || (Array.isArray(info.active_tasks) && !info.active_tasks.length)) {
        lines.push("", "No active priority tasks.");
    }
    return lines.join("\n");
}

function formatTaskLaneSummary(info, row) {
    const current = info?.lane || row?.lane || "normal";
    const label = current === "priority" ? "Priority Lane" : "Normal queue";
    const rowReason = row?.lane === "priority" ? row.priority_reason : undefined;
    const rawReason = current === "priority"
        ? (info?.priority_reason !== undefined ? info.priority_reason : rowReason)
        : info?.priority_reason;
    const reason = text(rawReason) ? rawReason.trim() : "";
    const parts = [`Lane: ${label}`];
    if (reason) parts.push(`Reason: ${reason}`);
    const wait = formatWaitSummary(info, row);
    if (wait) parts.push(wait);
    return parts.join(" · ");
}

function formatConfirmationLine(chosen) {
    if (chosen?.lane === "priority") {
        return `Lane: Priority Lane · Reason: ${chosen.priority_reason}`;
    }
    return "Lane: Normal queue";
}

function formatLaneHistory(events) {
    if (!Array.isArray(events) || !events.length) return "No lane history recorded yet.";
    return events.map(event => {
        const transition = event.from_lane ? `${event.from_lane} → ${event.to_lane}` : event.to_lane;
        const step = event.action ? `${event.action} (${transition})` : transition;
        const parts = [];
        if (text(event.created_at)) parts.push(event.created_at.trim());
        parts.push(step);
        if (text(event.actor)) parts.push(event.actor.trim());
        if (text(event.reason)) parts.push(event.reason.trim());
        return parts.join(" · ");
    }).join("\n");
}

function isLaneAction(name) {
    return LANE_ACTIONS.includes(name);
}

function isLaneUnavailable(result) {
    return LANE_UNAVAILABLE_REASONS.includes(result?.reason);
}

function errorMessage(result, action) {
    if (ERROR_MESSAGES[result?.reason]) return ERROR_MESSAGES[result.reason];
    if (result?.status === 429 && isLaneAction(action)) {
        return "The Priority Lane limit has been reached or too many requests were sent. Wait before trying again.";
    }
    if (result?.status === 409 && action === "setTaskLane" && (!result.reason || result.reason === "conflict")) {
        return "This task’s state or lane changed. Refresh and review it again.";
    }
    if (result?.status === 403 && (!result.reason || result.reason === "forbidden")) {
        if (action === "setTaskLane") return "You don’t have permission to change this task’s Priority Lane.";
        if (action === "laneStatus" || action === "taskLane") {
            return "You don’t have permission to view the Priority Lane in this workspace.";
        }
    }
    return "";
}

function laneChoiceOptions(info) {
    return [
        {
            value: "normal",
            label: "Normal queue",
            description: `${info.reserved_normal_floor} normal worker floor reserved`,
        },
        {
            value: "priority",
            label: "Priority Lane",
            description: `${info.active_priority}/${info.priority_limit} active · ${info.personal_remaining} personal, ${info.workspace_remaining} workspace left`,
        },
    ];
}

async function chooseLaunchLane({ info, select, dialog }) {
    const picked = await select("Choose a lane", laneChoiceOptions(info), formatSlotSummary(info));
    if (picked === "normal") return { lane: "normal" };
    if (picked !== "priority") return null;
    const reason = await dialog("PromptAsync", {
        title: "Why is this urgent?",
        body: formatSlotSummary(info),
        placeholder: "Short reason for Priority Lane",
        confirmLabel: "Review",
    });
    if (!text(reason)) return null;
    return { lane: "priority", priority_reason: reason.trim() };
}

function detailOptions(row, info, isActive) {
    const current = info?.lane || row?.lane || "normal";
    const options = [{ value: "refresh", label: "Refresh status" }, { value: "evidence", label: "View evidence" }];
    if (row?.blocker) options.unshift({ value: "answer", label: "Answer the question" });
    if (isActive && current === "normal") options.push({ value: "promote", label: "Promote to Priority Lane" });
    if (isActive && current === "priority") options.push({ value: "demote", label: "Move back to normal queue" });
    options.push({ value: "lane_history", label: "View lane history" });
    if (isActive) options.push({ value: "cancel", label: "Cancel task" });
    return options;
}

async function promptLaneAction({ task: row, laneInfo, choice, isActive, summary, dialog, select, confirm, call, toast }) {
    if (!isActive) return false;
    const current = laneInfo?.lane || row?.lane || "normal";
    if (choice === "promote" && current === "normal") {
        const raw = await dialog("PromptAsync", {
            title: "Promote to Priority Lane",
            body: summary,
            placeholder: "Short reason for Priority Lane",
            confirmLabel: "Review",
        });
        if (!text(raw)) return false;
        const priority_reason = raw.trim();
        const deps = waitingDependencyIds(laneInfo?.waiting_dependencies !== undefined ? laneInfo : row);
        let promote_dependencies = false;
        if (deps.length) {
            const depChoice = await select(
                "Promote waiting dependencies too?",
                [
                    { value: "yes", label: "Promote waiting dependencies too", description: deps.join(", ") },
                    { value: "no", label: "Promote only this task" },
                ],
                `Waiting dependencies: ${deps.join(", ")}`,
            );
            if (depChoice !== "yes" && depChoice !== "no") return false;
            promote_dependencies = depChoice === "yes";
        }
        const extra = promote_dependencies ? `\nAlso promote dependencies: ${deps.join(", ")}` : "";
        const approved = await confirm("Promote this task to Priority Lane?", `${summary}\nReason: ${priority_reason}${extra}`, "Promote task");
        if (approved !== true) return false;
        const payload = { lane: "priority", priority_reason };
        if (deps.length) payload.promote_dependencies = promote_dependencies;
        await call("setTaskLane", row.task_id, payload);
        toast.Success("Moved to Priority Lane");
        return true;
    }
    if (choice === "demote" && current === "priority") {
        const approved = await confirm("Move back to normal queue?", summary, "Move to normal queue");
        if (approved !== true) return false;
        await call("setTaskLane", row.task_id, { lane: "normal" });
        toast.Success("Moved back to normal queue");
        return true;
    }
    return false;
}

module.exports = {
    LANES,
    STATES,
    KNOWN_ERROR_CODES,
    validLane,
    validSpecLane,
    validTaskLaneFields,
    validLaneStatus,
    validLaneEvent,
    validTaskLane,
    validSetLaneInput,
    validSetLaneResponse,
    createClient,
    waitingDependencyIds,
    formatWaitSummary,
    formatSlotSummary,
    formatLaneStatus,
    formatTaskLaneSummary,
    formatConfirmationLine,
    formatLaneHistory,
    isLaneAction,
    isLaneUnavailable,
    errorMessage,
    cardFields,
    laneChoiceOptions,
    chooseLaunchLane,
    detailOptions,
    promptLaneAction,
};

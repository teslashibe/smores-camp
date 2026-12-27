// Camp monitor live-view wire format, independent of transport and credentials.
const JOB_FIELDS = ["id", "name", "track", "team", "session", "summary", "state", "status", "needs_who", "needs_what", "question_id", "last_activity_at", "archived_at", "agents", "eng_owner"];
function copy(value) { return JSON.parse(JSON.stringify(value)); }
function job(row) { return Object.fromEntries(JOB_FIELDS.filter((key) => row[key] !== undefined).map((key) => [key, copy(row[key])])); }
function eventId(value) {
    const match = /^([^.]+)\.([0-9]+)\.([a-f0-9]{16})$/.exec(String(value || ""));
    return match && Number.isSafeInteger(Number(match[2])) ? { epoch: match[1], sequence: Number(match[2]), stateId: match[3] } : null;
}
function create(scope, cached) {
    let current = cached && cached.scope === scope ? copy(cached) : { scope, document: null, lastEventId: "", lastSyncAt: null, online: false, restricted: false };
    current.online = false;
    function clear(restricted) { current = { scope, document: null, lastEventId: "", lastSyncAt: null, online: false, restricted: Boolean(restricted) }; return read(); }
    function read() { return copy(current); }
    function apply(type, data, id, now) {
        const identity = eventId(id);
        if (!identity || !data || typeof data !== "object") return { reload: true };
        const previous = current.document;
        if (id === current.lastEventId) { current.online = true; current.lastSyncAt = now; return { duplicate: true }; }
        if (previous && identity.epoch === previous.epoch && identity.sequence < previous.sequence) return { duplicate: true };
        let next;
        if (type === "state") {
            if (data.epoch !== identity.epoch || data.sequence !== identity.sequence || data.state_id !== identity.stateId || !Array.isArray(data.jobs) || !Array.isArray(data.teams || [])) return { reload: true };
            if (new Set(data.jobs.map((row) => row.id)).size !== data.jobs.length || data.jobs.some((row) => typeof row.id !== "string" || !row.id)) return { reload: true };
            next = { epoch: data.epoch, sequence: data.sequence, state_id: data.state_id, jobs: data.jobs.map(job), teams: copy(data.teams || []), instance: { name: data.instance && data.instance.name || "Camp Cloud" } };
        } else if (type === "patch") {
            if (!previous || previous.epoch !== identity.epoch || data.from !== previous.sequence || data.sequence !== identity.sequence || data.sequence < data.from || !data.set || data.set.state_id !== identity.stateId) return { reload: true };
            next = copy(previous);
            for (const name of ["jobs", "teams", "instance"]) if (data.set[name] !== undefined) next[name] = copy(data.set[name]);
            for (const name of data.unset || []) if (["jobs", "teams"].includes(name)) next[name] = [];
            if (data.rows && data.rows.jobs) {
                const patch = data.rows.jobs, byId = Object.fromEntries(next.jobs.map((row) => [row.id, row]));
                for (const row of patch.set || []) {
                    if (!row || typeof row.id !== "string") return { reload: true };
                    byId[row.id] = Object.assign({}, byId[row.id] || {}, row);
                }
                for (const id of Object.keys(patch.unset || {})) for (const field of patch.unset[id]) if (byId[id]) delete byId[id][field];
                const ids = patch.ids === undefined ? next.jobs.map((row) => row.id) : patch.ids;
                if (!Array.isArray(ids) || new Set(ids).size !== ids.length || ids.some((id) => !byId[id])) return { reload: true };
                next.jobs = ids.map((id) => byId[id]);
            }
            if (!Array.isArray(next.jobs) || !Array.isArray(next.teams)) return { reload: true };
            next.jobs = next.jobs.map(job); next.sequence = identity.sequence; next.state_id = identity.stateId;
        } else return { reload: true };
        // Only carry child identities across updates of the same remote execution.
        const prior = new Map((previous && previous.epoch === next.epoch ? previous.jobs : []).map((row) => [row.id, row]));
        for (const row of next.jobs) {
            const old = prior.get(row.id);
            if (old && old.team === row.team && old.session === row.session && row.agents && row.agents.started > 0 && old.children)
                { row.children = old.children; row.confirmedSessionId = old.confirmedSessionId || null; }
        }
        current = { scope, document: next, lastEventId: id, lastSyncAt: now, online: true, restricted: false };
        return { applied: true };
    }
    function children(id, key, entries, fullSessionId) {
        const row = current.document && current.document.jobs.find((item) => item.id === id);
        if (!row || fingerprint(current.document, row) !== key) return false;
        row.children = entries;
        row.confirmedSessionId = fullSessionId || null;
        return true;
    }
    return { read, apply, clear, children, offline() { current.online = false; }, };
}
function fingerprint(doc, row) {
    return JSON.stringify([doc.epoch, row.team, row.session, row.last_activity_at, row.agents]);
}
function childState(status) {
    if (status === "running" || status === "active") return "running";
    if (status === "completed" || status === "done" || status === "success") return "done";
    if (status === "failed" || status === "errored") return "failed";
    if (status === "pendingInit" || status === "pending" || status === "queued") return "queued";
    return "interrupted";
}
function records(state, target, memberId) {
    if (!state.document || state.restricted) return [];
    return state.document.jobs.filter((row) => !target.team || row.team === target.team).flatMap((row) => {
        const needs = Boolean(row.needs_what || row.state === "needs" || row.state === "needs-user" || row.state === "needs_attention" || row.status === "needs_attention");
        const done = row.state === "done" || row.status === "done";
        const parent = { id: `cloud:${target.id}:${encodeURIComponent(row.id)}`, remoteId: row.id, memberId, title: row.summary || row.name || row.id,
            state: needs ? "needs-user" : done ? "done" : row.state === "failed" || row.status === "failed" ? "failed" : ["queued","starting","pending"].includes(row.status) || ["queued","starting","pending"].includes(row.state) ? "queued" : ["cancelled","canceled"].includes(row.status) || ["cancelled","canceled"].includes(row.state) ? "cancelled" : ["active", "running", "working"].includes(row.status) || row.state === "working" ? "running" : "interrupted",
            updatedAt: Date.parse(row.last_activity_at || "") || state.lastSyncAt || 0, location: state.online ? "Camp Cloud" : "Camp Cloud · Offline · Last synced "+new Date(state.lastSyncAt).toLocaleString(), origin: { kind: "direct", key: row.id },
            questions: needs ? [{ id: row.question_id || row.id, text: row.needs_what || "Open this job to review its blocker" }] : [],
            result: done ? { verified: false, kind: "answer", summary: "Camp reports this job done, open its permitted output for evidence" } : undefined,
            remoteSessionId: row.session || null, agents: row.agents || null, offline: !state.online, lastSyncAt: state.lastSyncAt };
        const children = (row.children || []).map(({ id, status }) => ({
            id: parent.id + ":agent:" + encodeURIComponent(id), parentWorkId: parent.id, remoteId: row.id, remoteAgentId: id,
            memberId, title: "Subagent " + id.slice(-8) + " · " + parent.title, state: childState(status),
            updatedAt: parent.updatedAt, location: parent.location, origin: { kind: "direct", key: JSON.stringify([row.id, id]) },
            questions: [], offline: parent.offline, lastSyncAt: parent.lastSyncAt,
        }));
        return [parent, ...children];
    });
}
module.exports = { create, records, eventId, fingerprint };

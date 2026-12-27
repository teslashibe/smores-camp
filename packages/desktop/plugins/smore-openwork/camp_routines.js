const when = require("./camp_when");

// Only registered starter routines participate. Existing custom automations remain
// owned by camp_team; this reconciler never creates or executes an automation.
function install(camp, options) {
    if (camp.forced) return;
    const opts = options || {};
    const Store = camp.ctx.GetService("Store");
    const saved = Store.Value("camp-routines", { entries: {} });
    const lock = Store.Memory("camp-routines-lock", { owner: "", until: 0 });
    const changed = camp.ctx.CreateSignal();
    const registry = Object.create(null);
    const clock = opts.now || (() => Date.now());
    const owner = String(Date.now()) + ":" + String(Math.random());
    let disposed = false;
    let timer = null;
    function roster() { return camp.team.roster.read(); }
    function key(scope, member, routine) { return JSON.stringify([scope, member, routine]); }
    function read(scope, member, routine) { return saved.Get().entries[key(scope, member, routine)] || { revision: 0, sources: {} }; }
    function write(scope, member, routine, value) {
        const state = saved.Get();
        saved.Set({ entries: Object.assign({}, state.entries, { [key(scope, member, routine)]: value }) });
        changed.Fire();
    }
    function current(memberId, routineId) {
        const team = roster();
        const member = team.members.find((m) => m.id === memberId);
        const routine = registry[routineId];
        if (disposed || !team.available || !member || !member.ready || !routine || routine.preset !== member.preset) return null;
        return { team, member, routine, state: read(team.scope, memberId, routineId) };
    }
    async function source(value) {
        const access = value.routine.access || opts.access || ((member) => camp.googleAccess ? camp.googleAccess.status(member) : Promise.resolve(null));
        const result = await access(value.member, value.routine);
        const fresh = current(value.member.id, value.routine.id);
        if (!fresh || fresh.team.scope !== value.team.scope || fresh.state.revision !== value.state.revision) return null;
        if (!result || !result.ready || !result.authorized || result.scope !== value.team.scope || !result.account || !result.version) return null;
        const declared = value.routine.capabilities;
        const caps = declared.filter((c) => result.capabilities.indexOf(c) >= 0);
        if (!caps.length || (value.routine.capabilitiesMode !== "any" && caps.length !== declared.length)) return null;
        return { account: result.account, version: result.version, capabilities: caps.slice() };
    }
    function enabled(value) { return value.state.desired === undefined ? value.routine.defaultOn === true : value.state.desired; }
    function operation(value) {
        if (value.routine.mode === "deterministic") return "deterministic";
        if (opts.modelAuthorized && opts.modelAuthorized(value.member, value.routine) === true) return "prompt";
        return value.routine.deterministicFallback === true ? "deterministic" : null;
    }
    async function authorize(request) {
        const value = current(request.memberId, request.operation && request.operation.routineId);
        if (!value || !enabled(value) || value.team.scope !== request.scope || value.member.sessionId !== request.ownerSessionId || value.state.revision !== request.routinePolicyVersion) return false;
        if (operation(value) !== request.operation.mode) return false;
        const access = await source(value);
        return Boolean(access && access.version === request.capabilityVersion && JSON.stringify(access) === JSON.stringify(request.source));
    }
    function requestFor(value, access, originKey, brief) {
        return { scope: value.team.scope, memberId: value.member.id, ownerSessionId: value.member.sessionId,
            origin: { kind: "scheduled", key: originKey }, source: access, capabilityVersion: access.version,
            routinePolicyVersion: value.state.revision, brief: brief || value.routine.brief,
            operation: { routineId: value.routine.id, mode: operation(value) } };
    }
    async function admit(request) {
        if (!camp.jobs || !camp.jobs.admit || !await authorize(request)) return null;
        const result = await camp.jobs.admit(request);
        return result && result.id && result.attemptId && result.childSessionId ? { id: result.id, attemptId: result.attemptId, childSessionId: result.childSessionId } : null;
    }
    async function run(value, access, slot) {
        const sourceKey = JSON.stringify([access.account, access.version]);
        const state = read(value.team.scope, value.member.id, value.routine.id);
        const previous = state.sources[sourceKey] || {};
        if (!previous.initial && !previous.pending && value.routine.initial === false) {
            write(value.team.scope, value.member.id, value.routine.id, Object.assign({}, state, { sources: Object.assign({}, state.sources, { [sourceKey]: { initial: true, window: slot ? slot.key : "" } }) }));
            return;
        }
        if (!previous.pending && previous.initial && (!slot || slot.key <= (previous.window || ""))) return;
        const pending = previous.pending || {
            window: slot ? slot.key : "",
            request: requestFor(value, access, JSON.stringify([value.team.scope, value.member.id, value.routine.id, sourceKey, value.state.revision, previous.initial ? slot.key : "initial"])),
        };
        write(value.team.scope, value.member.id, value.routine.id, Object.assign({}, state, { sources: Object.assign({}, state.sources, { [sourceKey]: Object.assign({}, previous, { pending }) }) }));
        const result = await admit(pending.request);
        if (!result) return; // Retry the same origin after an uncertain or interrupted admission.
        const latest = read(value.team.scope, value.member.id, value.routine.id);
        const entry = latest.sources[sourceKey];
        write(value.team.scope, value.member.id, value.routine.id, Object.assign({}, latest, { sources: Object.assign({}, latest.sources, { [sourceKey]: Object.assign({}, entry, { initial: true, window: pending.window > (entry.window || "") ? pending.window : entry.window || "", pending: null, last: result, lastOrigin: pending.request.origin.key }) }) }));
    }
    async function reconcile() {
        if (disposed) return;
        const claim = lock.Get();
        if (claim.owner && claim.until > clock()) return;
        lock.Set({ owner, until: clock() + 120000 });
        if (lock.Get().owner !== owner) return;
        try {
            const team = roster();
            if (!team.available) return;
            for (const member of team.members) for (const id of Object.keys(registry)) {
                if (lock.Get().owner !== owner || disposed) return;
                lock.Set({ owner, until: clock() + 120000 });
                const value = current(member.id, id);
                if (!value || !enabled(value)) continue;
                const access = await source(value);
                if (!access || !operation(value)) continue;
                await run(value, access, !value.state.schedule && value.routine.window ? value.routine.window(clock()) : when.latestRun(when.scheduleOf(value.state.schedule || value.routine.schedule).cron, clock()));
            }
        } finally { if (lock.Get().owner === owner) lock.Set({ owner: "", until: 0 }); }
    }
    function register(spec) {
        if (!spec || !/^[a-z][a-z0-9-]*$/.test(spec.id) || !spec.preset || !when.scheduleOf(spec.schedule) || !Array.isArray(spec.capabilities) || !spec.capabilities.length || !spec.brief || (spec.mode !== "deterministic" && spec.mode !== "prompt")) throw new Error("Invalid starter routine");
        for (const hook of ["access", "window", "nextAt"]) if (spec[hook] !== undefined && typeof spec[hook] !== "function") throw new Error("Invalid routine hook");
        registry[spec.id] = Object.assign({}, spec, { capabilities: spec.capabilities.slice() });
        return registry[spec.id];
    }
    function configure(memberId, routineId, desired) {
        if (typeof desired !== "boolean") throw new Error("Choose whether the routine is enabled");
        const team = roster();
        const previous = read(team.scope, memberId, routineId);
        // Invalidate queued requests, including any pending admission from before pause.
        const sources = {};
        for (const id of Object.keys(previous.sources)) sources[id] = Object.assign({}, previous.sources[id], { pending: null });
        write(team.scope, memberId, routineId, Object.assign({}, previous, { desired, revision: previous.revision + 1, sources }));
        return reconcile();
    }
    function reschedule(memberId, routineId, schedule) {
        if (!when.scheduleOf(schedule)) throw new Error("Choose a supported schedule");
        const team = roster();
        const previous = read(team.scope, memberId, routineId);
        const sources = {};
        for (const id of Object.keys(previous.sources)) sources[id] = Object.assign({}, previous.sources[id], { pending: null });
        write(team.scope, memberId, routineId, Object.assign({}, previous, { schedule, revision: previous.revision + 1, sources }));
        return reconcile();
    }
    async function status(memberId, routineId) {
        const value = current(memberId, routineId);
        if (!value) return { ready: false, blocker: "Teammate unavailable" };
        if (!enabled(value)) return { desired: false, ready: false, blocker: "Paused", schedule: value.state.schedule || value.routine.schedule, nextAt: null };
        const access = await source(value);
        const mode = operation(value);
        return { desired: true, ready: Boolean(access && mode && camp.jobs && camp.jobs.admit), mode,
            blocker: !access ? "Connect the required account and access" : !mode ? "Background model use needs authorization" : !camp.jobs || !camp.jobs.admit ? "Board admission unavailable" : null,
            budgetBlocked: value.routine.mode === "prompt" && mode !== "prompt", schedule: value.state.schedule || value.routine.schedule, nextAt: !value.state.schedule && value.routine.nextAt ? value.routine.nextAt(clock()) : when.nextRun(when.scheduleOf(value.state.schedule || value.routine.schedule).cron, clock()),
            state: read(value.team.scope, memberId, routineId) };
    }
    // Call from an admitted routine after each constrained source batch. S3 uses
    // this receipt to suppress unchanged exceptions; notification remains its job.
    async function observe(request, fingerprint) {
        if (typeof fingerprint !== "string" || !fingerprint || !await authorize(request)) return { changed: false, authorized: false };
        const sourceKey = JSON.stringify([request.source.account, request.source.version]);
        const state = read(request.scope, request.memberId, request.operation.routineId);
        const entry = state.sources[sourceKey];
        if (!entry || !entry.last || !request.origin || request.origin.key !== entry.lastOrigin) return { changed: false, authorized: false };
        if (entry.fingerprint === fingerprint) return { changed: false, authorized: true };
        write(request.scope, request.memberId, request.operation.routineId, Object.assign({}, state, { sources: Object.assign({}, state.sources, { [sourceKey]: Object.assign({}, entry, { fingerprint }) }) }));
        return { changed: true, authorized: true };
    }
    function tick() {
        if (disposed) return;
        Promise.resolve(reconcile()).catch(() => null);
        timer = task.delay(60, tick);
    }
    function start() { if (timer === null && !disposed) tick(); }
    if (camp.team.changed) camp.team.changed.Connect(() => { Promise.resolve(reconcile()).catch(() => null); });
    if (camp.googleAccess && camp.googleAccess.changed) camp.googleAccess.changed.Connect(() => { Promise.resolve(reconcile()).catch(() => null); });
    camp.ctx.Disposing.Connect(() => { disposed = true; if (timer !== null) task.cancel(timer); });
    const api = { register, configure, reschedule, reconcile, authorize, status, observe, start, changed };
    camp.routines = api;
    return api;
}
module.exports = { install };

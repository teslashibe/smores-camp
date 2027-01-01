const when = require("./camp_when");

function install(camp, options) {
    if (camp.forced) return;
    const opts = options || {};
    const Store = camp.ctx.GetService("Store");
    const saved = Store.Value("camp-routines", { entries: {} });
    const lock = Store.Memory("camp-routines-lock", { owner: "", until: 0 });
    const changed = camp.ctx.CreateSignal();
    const registry = Object.create(null);
    const registeredScopes = new Map();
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
    function pennyBusinessesForScope(scope) {
        let books = null;
        if (camp.pennyBooks && typeof camp.pennyBooks.read === "function") {
            try { books = camp.pennyBooks.read(); } catch { books = null; }
        }
        if (books && (!books.scope || !scope || books.scope === scope)) {
            if (Array.isArray(books.businesses)) {
                return new Set(books.businesses.map((b) => b && typeof b.id === "string" ? b.id : "").filter(Boolean));
            }
            if (books.business && typeof books.business.id === "string" && books.business.id) {
                return new Set([books.business.id]);
            }
            return new Set();
        }
        const contexts = Store.Value("penny-books", { contexts: {} }).Get()?.contexts;
        if (books || (contexts && typeof contexts === "object" && Object.keys(contexts).length > 0)) {
            const items = scope && contexts && Array.isArray(contexts[scope]?.businesses) ? contexts[scope].businesses : [];
            return new Set(items.map((b) => b && typeof b.id === "string" ? b.id : "").filter(Boolean));
        }
        return null;
    }
    function pennyRoutineIdsForScope(scope) {
        const bizIds = pennyBusinessesForScope(scope);
        const allIds = Object.keys(registry).filter((id) => id.startsWith("penny-books-"));
        if (bizIds !== null) {
            return allIds.filter((id) => bizIds.has(id.slice("penny-books-".length)));
        }
        if (!scope) return allIds;
        return allIds.filter((id) => {
            const scopes = registeredScopes.get(id);
            return !scopes || !scopes.size || scopes.has(scope);
        });
    }
    function adoptPreBusiness(scope, memberId, routineId) {
        if (!scope || !memberId || typeof routineId !== "string" || !routineId.startsWith("penny-books-")) return;
        const bizId = routineId.slice("penny-books-".length);
        const bizIds = pennyBusinessesForScope(scope);
        if (bizIds !== null) {
            if (!bizIds.has(bizId) || bizIds.size !== 1) return;
        } else {
            const scopedIds = pennyRoutineIdsForScope(scope);
            if (scopedIds.length !== 1 || scopedIds[0] !== routineId) return;
        }
        const entries = saved.Get().entries || {};
        const targetKey = key(scope, memberId, routineId);
        const existing = entries[targetKey];
        if (existing && (existing.desired !== undefined || existing.schedule)) return;
        const preKey = key(scope, memberId, "penny-books");
        const preStore = entries[preKey];
        const savedTeam = camp.team.roster.team?.();
        const savedMember = (!savedTeam?.rosterScope || savedTeam.rosterScope === scope)
            ? savedTeam?.members?.find?.((item) => item && item.id === memberId)
            : null;
        const preRoster = savedMember?.routineStates?.["penny-books"];
        const desired = preStore && preStore.desired !== undefined
            ? Boolean(preStore.desired)
            : typeof preRoster?.on === "boolean"
                ? preRoster.on
                : undefined;
        const rawSchedule = (preStore && when.scheduleOf(preStore.schedule) ? preStore.schedule : "") ||
            (preRoster && when.scheduleOf(preRoster.schedule) ? preRoster.schedule : "");
        if (desired === undefined && !rawSchedule) return;
        const prev = existing || { revision: 0, sources: {} };
        const floor = rawSchedule ? (when.latestRun(when.scheduleOf(rawSchedule).cron, clock())?.key || "") : "";
        const sources = {};
        for (const sid of Object.keys(prev.sources || {})) {
            const entry = prev.sources[sid];
            sources[sid] = { ...entry, pending: null, window: entry.initial && floor > (entry.window || "") ? floor : entry.window };
        }
        const nextValue = Object.assign(
            {},
            prev,
            { revision: (prev.revision || 0) + 1, sources },
            desired !== undefined ? { desired } : {},
            rawSchedule ? { schedule: rawSchedule } : {},
        );
        const nextEntries = Object.assign({}, entries, { [targetKey]: nextValue });
        delete nextEntries[preKey];
        saved.Set({ entries: nextEntries });
        if (desired === false && camp.pennyBooks && typeof camp.pennyBooks.pause === "function") {
            let books = null;
            try { books = camp.pennyBooks.read?.(); } catch { books = null; }
            const biz = (!books?.scope || books.scope === scope)
                ? books?.businesses?.find?.((b) => b.id === bizId)
                : null;
            if (biz && !biz.paused) camp.pennyBooks.pause(bizId, true);
        }
        changed.Fire();
    }
    function current(memberId, routineId) {
        const team = roster();
        const member = team.members.find((m) => m.id === memberId);
        const routine = registry[routineId];
        if (disposed || !team.available || !member || !member.ready || !routine || routine.preset !== member.preset) return null;
        adoptPreBusiness(team.scope, memberId, routineId);
        const jobId = routine.presetJobId || routine.pauseWithJobId;
        const savedMember = jobId && camp.team.roster.team?.().members.find((item) => item.id === memberId && item.sessionId === member.sessionId);
        const job = savedMember?.jobs?.find((item) => item.id === jobId && item.automationId);
        return { team, member, routine, job, managedByJob: Boolean(routine.presetJobId && job?.on), state: read(team.scope, memberId, routineId) };
    }
    async function source(value, verifyWork) {
        const access = value.routine.access || opts.access || ((member) => camp.googleAccess ? camp.googleAccess.status(member) : Promise.resolve(null));
        const session = value.member.sessionId;
        const directory = value.member.directory;
        const result = await access(value.member, value.routine);
        if (verifyWork) {
            if (!result?.ready || !await verifyWork()) return null;
            const latest = camp.googleAccess.state(value.member);
            if (!latest.ready || !latest.authorized || latest.scope !== result.scope || latest.account !== result.account ||
                latest.version !== result.version || JSON.stringify(latest.capabilities) !== JSON.stringify(result.capabilities)) return null;
        }
        const fresh = current(value.member.id, value.routine.id);
        if (!fresh || fresh.team.scope !== value.team.scope || fresh.state.revision !== value.state.revision ||
            fresh.member.sessionId !== session || fresh.member.directory !== directory || fresh.routine !== value.routine ||
            fresh.job?.automationId !== value.job?.automationId || fresh.job?.on !== value.job?.on) return null;
        if (!result || result.ready !== true || result.authorized !== true || result.scope !== value.team.scope || !result.account || !result.version ||
            !Array.isArray(result.capabilities) || (result.expiresAt !== undefined && (!Number.isFinite(result.expiresAt) || result.expiresAt <= clock()))) return null;
        const declared = value.routine.capabilities;
        const caps = declared.filter((c) => result.capabilities.indexOf(c) >= 0);
        if (!caps.length || (value.routine.capabilitiesMode !== "any" && caps.length !== declared.length)) return null;
        return { account: result.account, version: result.version, capabilities: caps.slice() };
    }
    function enabled(value) {
        if (value.state.desired !== undefined) return value.state.desired;
        return value.routine.defaultOn === true && value.job?.on !== false;
    }
    function operation(value) {
        if (value.routine.mode === "deterministic") return "deterministic";
        if (opts.modelAuthorized && opts.modelAuthorized(value.member, value.routine) === true) return "prompt";
        return value.routine.deterministicFallback === true ? "deterministic" : null;
    }
    async function authorize(request, verifyWork) {
        const value = current(request.memberId, request.operation && request.operation.routineId);
        if (!value || !enabled(value) || value.team.scope !== request.scope || value.member.sessionId !== request.ownerSessionId || value.state.revision !== request.routinePolicyVersion) return false;
        if (request.origin?.kind !== "scheduled" || !request.origin.key || !request.brief || !request.operation.mode || operation(value) !== request.operation.mode) return false;
        const access = await source(value, verifyWork);
        return Boolean(access && operation(value) === request.operation.mode && access.version === request.capabilityVersion &&
            access.account === request.source?.account && access.version === request.source.version &&
            JSON.stringify(access.capabilities) === JSON.stringify(request.source.capabilities));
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
        if (previous.initial && value.managedByJob) return;
        if (!previous.initial && !previous.pending && value.routine.initial === false) {
            write(value.team.scope, value.member.id, value.routine.id, Object.assign({}, state, { sources: Object.assign({}, state.sources, { [sourceKey]: { initial: true, window: slot ? slot.key : "" } }) }));
            return;
        }
        const retry = previous.pending?.request.ownerSessionId === value.member.sessionId && previous.pending;
        if (!retry && previous.initial && (!slot || slot.key <= (previous.window || ""))) return;
        const pending = retry || {
            window: slot ? slot.key : "",
            request: requestFor(value, access, JSON.stringify([value.team.scope, value.member.id, value.member.sessionId, value.routine.id, sourceKey, value.state.revision, previous.initial ? slot.key : "initial"])),
        };
        write(value.team.scope, value.member.id, value.routine.id, Object.assign({}, state, { sources: Object.assign({}, state.sources, { [sourceKey]: Object.assign({}, previous, { pending }) }) }));
        const result = await admit(pending.request);
        if (!result) return;
        const latest = read(value.team.scope, value.member.id, value.routine.id);
        const entry = latest.sources[sourceKey];
        if (entry?.pending?.request.origin.key !== pending.request.origin.key) return;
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
        if (spec.preset === "penny" && spec.id.startsWith("penny-books-")) {
            const scope = typeof camp.team.roster.scope === "function" ? camp.team.roster.scope() : roster().scope;
            if (scope) {
                if (!registeredScopes.has(spec.id)) registeredScopes.set(spec.id, new Set());
                registeredScopes.get(spec.id).add(scope);
            }
            const savedTeam = typeof camp.team.roster.team === "function" ? camp.team.roster.team() : roster();
            const members = ((!savedTeam?.rosterScope || !scope || savedTeam.rosterScope === scope) ? savedTeam?.members : []) || [];
            for (const m of members) {
                if (m && m.preset === "penny" && m.id) adoptPreBusiness(scope, m.id, spec.id);
            }
        }
        return registry[spec.id];
    }
    function list(preset, scope) {
        const effectiveScope = scope !== undefined
            ? scope
            : (typeof camp.team.roster.scope === "function" ? camp.team.roster.scope() : roster().scope);
        const allowedPenny = !preset || preset === "penny" ? new Set(pennyRoutineIdsForScope(effectiveScope)) : null;
        return Object.keys(registry)
            .map((id) => registry[id])
            .filter((item) => (!preset || item.preset === preset) &&
                (!item.id.startsWith("penny-books-") || !allowedPenny || allowedPenny.has(item.id)))
            .map((item) => ({
                id: item.id,
                preset: item.preset,
                schedule: item.schedule,
                defaultOn: Boolean(item.defaultOn),
                brief: item.brief,
                mode: item.mode,
                presetJobId: item.presetJobId || "",
                pauseWithJobId: item.pauseWithJobId || "",
                capabilities: item.capabilities.slice(),
            }));
    }
    function configure(memberId, routineId, desired) {
        if (typeof desired !== "boolean") throw new Error("Choose whether the routine is enabled");
        const team = roster();
        const previous = read(team.scope, memberId, routineId);
        const sources = {};
        for (const id of Object.keys(previous.sources)) sources[id] = Object.assign({}, previous.sources[id], { pending: null });
        write(team.scope, memberId, routineId, Object.assign({}, previous, { desired, revision: previous.revision + 1, sources }));
        return reconcile();
    }
    function reschedule(memberId, routineId, schedule) {
        const selected = when.scheduleOf(schedule);
        if (!selected) throw new Error("Choose a supported schedule");
        const team = roster();
        const previous = read(team.scope, memberId, routineId);
        const sources = {};
        const floor = when.latestRun(selected.cron, clock())?.key || "";
        for (const id of Object.keys(previous.sources)) {
            const entry = previous.sources[id];
            sources[id] = { ...entry, pending: null, window: entry.initial && floor > (entry.window || "") ? floor : entry.window };
        }
        write(team.scope, memberId, routineId, Object.assign({}, previous, { schedule, revision: previous.revision + 1, sources }));
        return reconcile();
    }
    async function status(memberId, routineId) {
        const value = current(memberId, routineId);
        if (!value) return { ready: false, blocker: "Teammate unavailable" };
        const schedule = value.managedByJob ? value.job.schedule : value.state.schedule || value.routine.schedule;
        if (!enabled(value)) return { desired: false, ready: false, blocker: "Paused", schedule, managedByJob: value.managedByJob, nextAt: null, state: value.state };
        const access = await source(value);
        const mode = operation(value);
        return { desired: true, ready: Boolean(access && mode && camp.jobs && camp.jobs.admit), mode,
            blocker: !access ? "Connect the required account and access" : !mode ? "Background model use needs authorization" : !camp.jobs || !camp.jobs.admit ? "Board admission unavailable" : null,
            budgetBlocked: value.routine.mode === "prompt" && mode !== "prompt", schedule, managedByJob: value.managedByJob,
            nextAt: !value.state.schedule && value.routine.nextAt ? value.routine.nextAt(clock()) : when.nextRun(when.scheduleOf(schedule)?.cron, clock()),
            state: read(value.team.scope, memberId, routineId) };
    }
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
    const api = { register, list, configure, reschedule, reconcile, authorize, status, observe, start, changed };
    camp.routines = api;
    return api;
}
module.exports = { install };

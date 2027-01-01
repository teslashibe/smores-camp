const team = require("./camp_team");
const faces = require("./camp_faces");
const owners = require("./camp_owners");

const fields = ["id", "pluginId", "name", "role", "faceSvg", "line", "says", "panelId", "slash", "requiresSmoreAuth", "jobs"];
const jobFields = ["id", "title", "line", "choices", "prompt"];
const identifier = /^[a-z][a-z0-9-]{0,63}$/;

function hasOwnKey(value, key) {
    return Object.prototype.hasOwnProperty.call(value, key);
}

function keys(value, expected) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const own = Object.keys(value);
    if (own.length !== expected.length) return false;
    for (let i = 0; i < expected.length; i++) {
        if (!hasOwnKey(value, expected[i])) return false;
    }
    return true;
}

function text(value, limit) {
    return typeof value === "string" && value.trim().length > 0 && value.length <= limit &&
        !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(value);
}

function toList(value) {
    if (Array.isArray(value)) return value;
    if (value && typeof value === "object" && Number.isInteger(value.length) && value.length >= 0) {
        const list = [];
        for (let i = 0; i < value.length; i++) {
            if (!hasOwnKey(value, String(i))) return null;
            list.push(value[i]);
        }
        return list;
    }
    return null;
}

function warnRegistration(input, err) {
    if (typeof console !== "undefined" && console && typeof console.warn === "function") {
        const id = input && typeof input === "object" && input.id ? String(input.id) : "unknown";
        console.warn(`Camp teammate registration failed for ${id}: ${err && err.message ? err.message : err}`);
    }
}

function descriptor(input) {
    const jobs = input && typeof input === "object" ? toList(input.jobs) : null;
    if (!keys(input, fields) || !text(input.id, 64) || !identifier.test(input.id) ||
        /^(?:own-|leader$|home$|constructor$|prototype$)/.test(input.id) ||
        !text(input.pluginId, 64) || !/^smore-[a-z][a-z0-9-]*$/.test(input.pluginId) || input.pluginId === "smore-openwork" ||
        !text(input.panelId, 129) || !input.panelId.startsWith(input.pluginId + ":") ||
        !identifier.test(input.panelId.slice(input.pluginId.length + 1)) ||
        !text(input.slash, 65) || !/^\/[a-z][a-z0-9-]*$/.test(input.slash) ||
        !text(input.name, 40) || !/^[A-Za-z][A-Za-z ’'-]*$/.test(input.name) || !text(input.role, 80) ||
        !text(input.line, 160) || !text(input.says, 160) || typeof input.requiresSmoreAuth !== "boolean" ||
        !jobs || jobs.length > 12) throw new Error("Invalid teammate descriptor");
    if (team.reservedChannel(input) && !team.channelFor(input)) throw new Error("Invalid channel teammate");
    const seen = Object.create(null);
    const normalizedJobs = [];
    for (let i = 0; i < jobs.length; i++) {
        const job = jobs[i];
        const choices = job && typeof job === "object" ? toList(job.choices) : null;
        if (!keys(job, jobFields) || !text(job.id, 64) || !identifier.test(job.id) || seen[job.id] ||
            !text(job.title, 80) || !text(job.line, 160) || !text(job.prompt, 512) ||
            !choices || !choices.length || choices.length > 12) {
            throw new Error("Invalid teammate job");
        }
        const seenChoices = Object.create(null);
        for (let j = 0; j < choices.length; j++) {
            const key = choices[j];
            if (!text(key, 24) || !identifier.test(key) || seenChoices[key] || !team.scheduleOf(key)) {
                throw new Error("Invalid teammate job");
            }
            seenChoices[key] = true;
        }
        seen[job.id] = true;
        normalizedJobs.push({
            id: job.id,
            title: job.title,
            line: job.line,
            choices: choices.slice(),
            prompt: job.prompt,
        });
    }
    if (typeof input.faceSvg !== "string" || input.faceSvg.length > 16384) throw new Error("Invalid SVG face");
    return team.clone({
        id: input.id,
        pluginId: input.pluginId,
        name: input.name,
        role: input.role,
        faceSvg: input.faceSvg,
        line: input.line,
        says: input.says,
        panelId: input.panelId,
        slash: input.slash,
        requiresSmoreAuth: input.requiresSmoreAuth,
        jobs: normalizedJobs,
    });
}

const legacyChannelWildcard = [
    { action: "*", resource: "*", effect: "deny" },
    { action: "question", resource: "*", effect: "allow" },
    { action: "smore_*", resource: "*", effect: "allow" },
];

function samePermissions(rules, expected) {
    return Array.isArray(rules) && rules.length === expected.length &&
        expected.every((rule, i) => rule.action === rules[i].action && rule.resource === rules[i].resource && rule.effect === rules[i].effect);
}

function channelServer(Server, member, current, ollie) {
    const root = `/api/session/${Server.EncodeUri(member.sessionId)}`;
    const access = require("./camp_member_access");
    const baseChannelRules = [
        { action: "*", resource: "*", effect: "deny" },
        { action: "question", resource: "*", effect: "allow" },
        { action: "smore_*", resource: "*", effect: "allow" },
        { action: "smore-*", resource: "*", effect: "allow" },
    ];
    const currentPermissions = () => ollie
        ? (typeof ollie.permissionsFor === "function" ? ollie.permissionsFor(member) : ollie.permissions)
        : access.sessionPermissions(baseChannelRules, member);
    function baseMatches(info) {
        return info?.id === member.sessionId && !info.parentID && !info.fork && !info.time?.archived &&
            info.agent === team.agentId(member) && info.metadata?.campTeam === member.id &&
            info.metadata.campMemberAccess === undefined && (!info.metadata.campMemberId || info.metadata.campMemberId === member.id) &&
            info.location?.directory === member.dir && !info.location.workspaceID;
    }
    function matches(info) {
        const rules = info?.permissions;
        const expected = currentPermissions();
        const limited = ollie ? ollie.limited(rules) : samePermissions(rules, expected);
        return baseMatches(info) && limited;
    }
    function knownChannelRule(rule, expected) {
        if (!rule || typeof rule !== "object") return false;
        if (expected.some((p) => p.effect === rule.effect && p.action === rule.action && p.resource === rule.resource)) return true;
        if (rule.effect === "allow" && rule.action === "skill" && typeof rule.resource === "string" &&
            member.pluginId && rule.resource.startsWith(member.pluginId + "-") && /^[a-z][a-z0-9-]{0,63}$/.test(rule.resource)) {
            return true;
        }
        if (rule.resource !== "*") return false;
        if (rule.effect === "deny" && rule.action === "*") return true;
        if (rule.effect === "ask" && (rule.action === "edit" || rule.action === "shell")) return true;
        return rule.effect === "allow" && (rule.action === "question" || /^smore[-_][A-Za-z0-9_*-]+$/.test(rule.action));
    }
    function upgradeable(rules) {
        if (samePermissions(rules, legacyChannelWildcard) || Boolean(ollie?.upgradeable?.(rules))) return true;
        const expected = currentPermissions();
        return !ollie && Array.isArray(rules) && rules.length > 0 && rules.every((r) => knownChannelRule(r, expected));
    }
    return {
        IsLive: current,
        EncodeUri: (s) => Server.EncodeUri(s),
        Invalidate: (s) => Server.Invalidate(s),
        async RequestAsync(method, path, body, options) {
            if (!current()) return null;
            const permissions = currentPermissions();
            const create = method === "POST" && path === "/api/session";
            let result = await Server.RequestAsync(method, `local:${path}`, create ? { ...body, permissions } : body,
                { ...options, directory: member.dir });
            if (!current()) return null;
            if (method === "GET" && path === root && result?.ok && !matches(result.json?.data) &&
                baseMatches(result.json?.data) && upgradeable(result.json?.data?.permissions)) {
                const patched = await Server.RequestAsync("PATCH", `local:${root}`, { permissions }, { ...options, directory: member.dir });
                if (!current() || !patched?.ok) return null;
                result = await Server.RequestAsync("GET", `local:${root}`, null, { ...options, directory: member.dir });
                if (!current()) return null;
            }
            if ((create || method === "GET" && path === root) && result?.ok && !matches(result.json?.data)) return null;
            return result;
        },
    };
}

function installChannels(camp, disposed) {
    const { ctx } = camp;
    const { roster } = camp.team;
    const Store = ctx.GetService("Store");
    const Server = ctx.GetService("Server");
    const Servers = ctx.GetService("Servers");
    const pending = new Map();
    const healed = new Set();

    function available() {
        return !disposed() && camp.readOnboarding().stage === "done" && camp.team.state?.phase === "closed" &&
            Servers.Current() === "local" && Server.IsLive() && Server.IsLocal() && Server.CanWrite();
    }

    async function provision(preset, scope) {
        const valid = () => available() && roster.isCurrent(scope) && team.presetById(preset.id) === preset;
        if (!valid()) return null;
        const before = roster.team();
        if (before.stage !== "done" || before.rosterScope !== scope) return null;
        const old = before.members.find((m) => m.id === preset.id);
        if (old && !team.channelMember(before.members, preset, scope)) return null;
        if (old?.ready) {
            const currentOld = () => {
                if (!valid()) return null;
                const latest = roster.team();
                if (latest.stage !== "done" || latest.rosterScope !== scope) return null;
                const live = team.channelMember(latest.members, preset, scope);
                return live?.ready && live.sessionId === old.sessionId && live.dir === old.dir ? live : null;
            };
            const key = `${scope}\0${preset.id}\0${old.sessionId}`;
            if (!healed.has(key)) {
                const ollie = preset.id === "ollie" ? require("./camp_ollie_mcp") : null;
                const srv = channelServer(Server, old, () => Boolean(currentOld()), ollie);
                const checked = await srv.RequestAsync("GET", `/api/session/${Server.EncodeUri(old.sessionId)}`, null, { timeout: 10 });
                const live = currentOld();
                if (!live) return null;
                if (checked?.ok) {
                    const access = require("./camp_member_access");
                    let skillsOk = true;
                    if (access.pluginSkillsPayload(live).length) {
                        const provisioned = await access.provisionSkillsAsync(ctx.GetService("Process"), live, { Server, strict: false });
                        skillsOk = Boolean(provisioned?.ok && !provisioned.skipped?.length);
                    }
                    if (currentOld() && skillsOk) healed.add(key);
                }
            }
            return currentOld();
        }
        const ollie = preset.id === "ollie" ? require("./camp_ollie_mcp") : null;
        if (ollie && (!ollie.configured || !ollie.permissions || !ollie.limited)) return null;
        const unchanged = () => valid() && JSON.stringify(roster.team().members.find((m) => m.id === preset.id)) === JSON.stringify(old);
        const member = ollie ? ollie.configured(preset, scope, old) : { ...team.memberFromPreset(preset), scope, jobs: Array.isArray(old?.jobs) ? team.clone(old.jobs) : [] };
        const Process = ctx.GetService("Process");
        if (old) member.dir = old.dir;
        else {
            const folders = await team.foldersAsync(Process, [{ id: preset.id, name: `${preset.name} ${team.scopeId(scope)}` }]);
            if (!folders.ok || !unchanged()) return null;
            member.dir = folders.dirs[preset.id];
        }
        member.sessionId = team.fixedSessionId(member);
        const merge = (list, next) => old ? list.map((m) => m.id === preset.id ? next : m) : list.concat(next);
        if (!team.channelMember(merge(before.members, member), preset, scope) ||
            ollie && before.members.some((m) => m.id !== preset.id && m.name.toLowerCase() === preset.name.toLowerCase())) return null;
        const model = camp.models.usable();
        const result = await team.applyAsync({
            Server: channelServer(Server, member, unchanged, ollie), Process, scope, cannotRun: camp.models.cannotRun,
            model: model ? { id: model.modelId, providerID: model.providerId, ...(model.variant ? { variant: model.variant } : {}) } : null,
        }, { stage: "done", members: [member] });
        if (!result.ok || !unchanged()) return null;
        const latest = roster.team();
        const members = merge(latest.members, result.team.members[0]);
        const saved = team.channelMember(members, preset, scope);
        if (!saved?.ready || !roster.save({ ...latest, members })) return null;
        return saved;
    }

    async function prepare(preset, scope) {
        if (roster.team().stage === "new") await team.addReadyTeam(camp);
        if (!available() || !roster.isCurrent(scope)) return null;
        return team.withTurn(Store, () => provision(preset, scope));
    }

    function ensure(preset) {
        if (!team.channelFor(preset) || !available()) return Promise.resolve(null);
        const scope = roster.scope();
        const active = pending.get(preset);
        if (active?.scope === scope) return active.work;
        const work = prepare(preset, scope).catch(() => {
            console.warn(`Camp could not prepare ${preset.name}’s chat`);
            return null;
        }).finally(() => {
            if (pending.get(preset)?.work === work) pending.delete(preset);
        });
        pending.set(preset, { scope, work });
        return work;
    }

    function sync() {
        if (!available()) return;
        const saved = roster.team();
        if (saved?.stage !== "done") return;
        for (const preset of team.PRESETS) {
            if (!team.channelFor(preset)) continue;
            const existing = team.channelMember(saved.members, preset, saved.rosterScope);
            const key = existing?.ready ? `${saved.rosterScope}\0${preset.id}\0${existing.sessionId}` : "";
            if (!key || !healed.has(key)) task.spawn(() => ensure(preset));
        }
    }
    roster.changed.Connect(sync);
    Server.Connected.Connect(() => { healed.clear(); sync(); });
    Store.Value("onboarding", {}).Changed.Connect(sync);
    camp.team.changed?.Connect(sync);
    return { ensure, sync };
}

const setupCodes = Object.freeze({
    ready: ["connected"],
    checking: ["checking"],
    needs_setup: ["signed_out", "no_sender"],
});

function inferSetupCode(state, summary) {
    if (state === "ready") return "connected";
    if (state === "checking") return "checking";
    return /sign in to s[’']more/i.test(summary) ? "signed_out" : "no_sender";
}

function defaultSetupSummary(code) {
    if (code === "connected") return "Connected.";
    if (code === "checking") return "Checking account.";
    if (code === "signed_out") return "Sign in to S’more and choose a workspace in Settings → S’more account.";
    return "Connect account.";
}

function install(camp) {
    if (camp.forced) return;
    const { ctx, changed } = camp;
    const Contracts = ctx.GetService("Contracts");
    const Store = ctx.GetService("Store");
    const System = ctx.GetService("System");
    const Server = (() => { try { return ctx.GetService("Server"); } catch { return null; } })();
    const Sessions = (() => { try { return ctx.GetService("Sessions"); } catch { return null; } })();
    const accountStore = Store.Value("account", {});
    const onboardingStore = Store.Value("onboarding", {});
    const pennyBooksStore = Store.Value("penny-books", { contexts: {} });
    const pennyChecksStore = Store.Value("penny-checks", { businesses: {}, prompted: {} });
    const rivetApprovalsStore = Store.Value("rivet-local-approvals", {});
    const rivetTasksStore = Store.Value("rivet-engineering-tasks", {});
    const rivetTargetsStore = Store.Value("rivet-cloud-targets", []);
    const rivetSelectedStore = Store.Value("rivet-cloud-selected", "");
    const leadersStore = Store.Value("camp-leaders", {});
    const entries = new Map();
    const builtinEntries = new Map();
    const builtinHandles = new Map();
    const builtinFingerprints = new Map();
    let disposed = false;
    let suppressBuiltinNotify = false;
    const channels = installChannels(camp, () => disposed);
    const currentScope = () => (camp.team?.roster && typeof camp.team.roster.scope === "function" ? camp.team.roster.scope() || "" : "");
    const readOnboardingRecord = () => (typeof camp.readOnboarding === "function" ? camp.readOnboarding() || {} : onboardingStore.Get() || {});
    const currentUserId = () => {
        const onboarding = readOnboardingRecord();
        return onboarding.account === "in" && typeof onboarding.userId === "string" ? onboarding.userId.trim() : "";
    };
    const currentWorkspaceId = () => {
        if (camp.account && typeof camp.account.state === "function") {
            const st = camp.account.state();
            return st?.phase === "ready" && typeof st.workspace?.id === "string" ? st.workspace.id.trim() : "";
        }
        const onboarding = readOnboardingRecord();
        if (onboarding.account === "none" || onboarding.account === "out") return "";
        const raw = accountStore.Get()?.workspaceId;
        return typeof raw === "string" ? raw.trim() : "";
    };
    let activeScope = currentScope();
    let activeWorkspaceId = currentWorkspaceId();
    let activeUserId = currentUserId();

    function syncSetupScope() {
        if (disposed) return;
        const nextScope = currentScope();
        const nextWorkspaceId = currentWorkspaceId();
        const nextUserId = currentUserId();
        if (nextScope === activeScope && nextWorkspaceId === activeWorkspaceId && nextUserId === activeUserId) return;
        const authChanged = nextWorkspaceId !== activeWorkspaceId || nextUserId !== activeUserId;
        const scopeChanged = nextScope !== activeScope;
        activeScope = nextScope;
        activeWorkspaceId = nextWorkspaceId;
        activeUserId = nextUserId;
        let updated = false;
        for (const { preset } of entries.values()) {
            if (preset.setup === null) continue;
            if (preset.requiresSmoreAuth) {
                if (authChanged) {
                    preset.setup = null;
                    updated = true;
                } else if (scopeChanged) {
                    preset.setup = { ...preset.setup, scope: nextScope };
                    updated = true;
                }
            } else if (scopeChanged || authChanged) {
                preset.setup = null;
                updated = true;
            }
        }
        if (scopeChanged || authChanged) {
            builtinFingerprints.clear();
            for (const item of builtinEntries.values()) {
                item.setup = null;
                item.badge = 0;
            }
        }
        if (updated) changed.Fire();
    }

    function refresh(preset) {
        if (disposed) return;
        try {
            owners.refreshPlugin(preset);
        } catch {
            console.warn("Camp could not refresh the teammate’s session label");
        }
        changed.Fire();
    }

    function register(input) {
        try {
            if (disposed || entries.size >= 64) throw new Error("Teammate registration unavailable");
            const data = descriptor(input);
            if (team.PRESETS.some((p) => p.id === data.id || p.name.toLowerCase() === data.name.trim().toLowerCase() ||
                p.panelId === data.panelId || p.slash === data.slash)) throw new Error("Duplicate teammate");
            const handle = System.RandomId();
            if (!handle || entries.has(handle) || builtinEntries.has(handle)) throw new Error("Teammate registration unavailable");
            const face = faces.add(data.id, data.faceSvg);
            const preset = team.addPlugin(data, face);
            if (team.channelFor(preset)) preset.openPanel = () => camp.teammates.open?.(preset);
            entries.set(handle, { data, preset });
            refresh(preset);
            if (team.channelFor(preset)) channels.sync();
            return handle;
        } catch (err) {
            warnRegistration(input, err);
            throw err;
        }
    }

    function unregister(handle) {
        const entry = entries.get(handle);
        if (!entry) return false;
        entries.delete(handle);
        team.removePlugin(entry.preset);
        faces.remove(entry.preset.face);
        refresh(entry.preset);
        return true;
    }

    function list() {
        syncSetupScope();
        return Array.from(entries.values(), ({ data, preset }) => ({
            ...team.clone(data),
            badge: preset.badge,
            setup: preset.setup && preset.setup.scope === activeScope && preset.setup.workspaceId === activeWorkspaceId
                ? { state: preset.setup.state, summary: preset.setup.summary }
                : null,
        }));
    }

    function setBadge(handle, count) {
        if (disposed || !Number.isSafeInteger(count) || count < 0) return false;
        const entry = entries.get(handle);
        if (entry) {
            if (entry.preset.badge !== count) {
                entry.preset.badge = count;
                changed.Fire();
            }
            return true;
        }
        const builtin = builtinEntries.get(handle);
        if (!builtin) return false;
        if (builtin.badge !== count) {
            builtin.badge = count;
            if (!suppressBuiltinNotify) changed.Fire();
        }
        return true;
    }

    function setSetup(handle, input) {
        if (disposed) return false;
        syncSetupScope();
        const entry = entries.get(handle);
        const builtin = entry ? null : builtinEntries.get(handle);
        const target = entry ? entry.preset : builtin;
        if (!target || !input || typeof input !== "object" || Array.isArray(input)) return false;
        const allowedKeys = new Set(["state", "summary", "code", "workspaceId"]);
        const ownKeys = Object.keys(input);
        if (!ownKeys.length || ownKeys.some((k) => !allowedKeys.has(k) || !hasOwnKey(input, k))) return false;
        if (!hasOwnKey(input, "state") || (!hasOwnKey(input, "summary") && !hasOwnKey(input, "code"))) return false;
        const allowedCodes = setupCodes[input.state];
        if (!allowedCodes) return false;
        if (hasOwnKey(input, "summary") && !text(input.summary, 200)) return false;
        if (hasOwnKey(input, "code") && !allowedCodes.includes(input.code)) return false;
        let reportedWorkspace = "";
        if (hasOwnKey(input, "workspaceId")) {
            if (typeof input.workspaceId !== "string" || input.workspaceId.length > 128 ||
                /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(input.workspaceId)) return false;
            reportedWorkspace = input.workspaceId.trim();
            if (!reportedWorkspace || reportedWorkspace !== activeWorkspaceId) return false;
        }
        const summary = hasOwnKey(input, "summary") ? input.summary.trim() : defaultSetupSummary(input.code);
        const code = hasOwnKey(input, "code") ? input.code : inferSetupCode(input.state, summary);
        if (target.requiresSmoreAuth && activeWorkspaceId && code !== "signed_out" && reportedWorkspace !== activeWorkspaceId) {
            return false;
        }
        const next = {
            state: input.state,
            code,
            summary,
            scope: activeScope,
            workspaceId: activeWorkspaceId,
        };
        const prev = target.setup;
        if (!prev || prev.state !== next.state || prev.code !== next.code || prev.summary !== next.summary ||
            prev.scope !== next.scope || prev.workspaceId !== next.workspaceId) {
            target.setup = next;
            if (entry || !suppressBuiltinNotify) changed.Fire();
        }
        return true;
    }

    function ensureBuiltinHandle(id, preset) {
        const existing = builtinHandles.get(id);
        if (existing && builtinEntries.has(existing)) {
            builtinEntries.get(existing).preset = preset || "";
            return existing;
        }
        const handle = System.RandomId();
        if (!handle || entries.has(handle) || builtinEntries.has(handle)) return "";
        builtinEntries.set(handle, { id, preset: preset || "", requiresSmoreAuth: false, badge: 0, setup: null });
        builtinHandles.set(id, handle);
        return handle;
    }

    function removeBuiltinById(id) {
        const handle = builtinHandles.get(id);
        if (!handle) return;
        builtinHandles.delete(id);
        builtinEntries.delete(handle);
        builtinFingerprints.delete(id);
    }

    function computePennySetup(member, scope) {
        let books = camp.pennyBooks && typeof camp.pennyBooks.read === "function" ? camp.pennyBooks.read() : null;
        if (books && books.scope && books.scope !== scope) books = null;
        if (!books) {
            const pennySources = (() => { try { return require("./penny_sources"); } catch { return null; } })();
            if (pennySources && typeof pennySources.normalize === "function") {
                const saved = pennyBooksStore.Get();
                const state = pennySources.normalize((saved && saved.contexts || {})[scope]);
                const business = state.businesses.find((b) => b.id === state.active) || null;
                const google = camp.googleAccess && typeof camp.googleAccess.state === "function" ? camp.googleAccess.state(member) : null;
                books = {
                    active: state.active,
                    business,
                    sources: business ? pennySources.PROVIDERS.map((p) => Object.assign({}, p, pennySources.source(p, business, google), { choice: business.sources[p.id].choice })) : [],
                };
            }
        }
        const business = books && books.business || null;
        const hasFolder = Boolean(business && typeof business.folder === "string" && business.folder.trim());
        const hasSource = Boolean(books && Array.isArray(books.sources) && books.sources.some((s) =>
            s && (s.ready === true || s.connected === true ||
                ((s.choice === "selected" || s.choice === "connect") && typeof s.status === "string" && s.status !== "" &&
                    s.status !== "Connect" && s.status !== "Reconnect" && s.status !== "Unavailable"))));
        const hasOpenLocalBooks = Boolean(business && books && !Array.isArray(books.sources) && books.active === business.id);
        if (business && (hasFolder || hasSource || hasOpenLocalBooks)) {
            return { state: "ready", code: "connected", summary: "Books and receipt sources ready." };
        }
        return { state: "needs_setup", code: "no_sender", summary: "Set up Books and receipt sources in Penny settings." };
    }

    function computeRivetSetup(scope) {
        const approvals = rivetApprovalsStore.Get();
        const hasApproval = Boolean(approvals && typeof approvals === "object" && Object.values(approvals).some((entry) =>
            entry && entry.scope === scope && entry.spec && typeof entry.spec.repo === "string" && entry.spec.repo.trim()));
        const tasksByScope = rivetTasksStore.Get();
        const scopedTasks = tasksByScope && typeof tasksByScope === "object" ? tasksByScope[scope] : null;
        const hasTask = Boolean(scopedTasks && typeof scopedTasks === "object" && Object.values(scopedTasks).some((item) =>
            item && typeof item.approvalId === "string" && item.approvalId.trim()));
        const hasLocal = Boolean(camp.rivetLocal && typeof camp.rivetLocal.configured === "function" && camp.rivetLocal.configured(scope)) || hasApproval || hasTask;
        const targets = rivetTargetsStore.Get();
        const selectedCloud = rivetSelectedStore.Get();
        const hasCloudTarget = Array.isArray(targets) && targets.some((entry) =>
            entry && entry.profile === scope && typeof entry.base === "string" && entry.base.trim() && (!selectedCloud || entry.id === selectedCloud));
        const hasCloud = Boolean((camp.cloud && typeof camp.cloud.active === "function" && camp.cloud.active()) || (camp.cloud && camp.cloud.ready) || hasCloudTarget);
        if (hasLocal || hasCloud) {
            return { state: "ready", code: "connected", summary: "Engineering location ready." };
        }
        return { state: "needs_setup", code: "no_sender", summary: "Set up Engineering location in Rivet settings." };
    }

    function computeMemberSetup(member, scope) {
        const presetId = member.preset || member.id;
        if (presetId === "scout") {
            const access = camp.googleAccess && typeof camp.googleAccess.state === "function" ? camp.googleAccess.state(member) : null;
            const googleState = camp.state && camp.state.google;
            const authorized = access != null && typeof access.authorized === "boolean" ? access.authorized : googleState === "ready";
            if (authorized) return { state: "ready", code: "connected", summary: "Google connected." };
            if (googleState === "waiting") return { state: "checking", code: "checking", summary: "Waiting for Google sign-in." };
            return { state: "needs_setup", code: "no_sender", summary: "Connect Google in Scout settings." };
        }
        if (presetId === "hoot") {
            if (member.ready === false && Server && typeof Server.IsLive === "function" && Server.IsLive()) {
                return { state: "checking", code: "checking", summary: "Setting up Hoot." };
            }
            return { state: "ready", code: "connected", summary: "Ready." };
        }
        if (presetId === "penny") return computePennySetup(member, scope);
        if (presetId === "rivet") return computeRivetSetup(scope);
        if (member.ready === false && Server && typeof Server.IsLive === "function" && Server.IsLive()) {
            return { state: "checking", code: "checking", summary: "Setting up teammate session." };
        }
        return { state: "ready", code: "connected", summary: "Ready." };
    }

    function computeLeaderSetup() {
        const onboarding = readOnboardingRecord();
        const hasSmore = onboarding.account === "in";
        const usable = camp.models && typeof camp.models.usable === "function" ? camp.models.usable() : null;
        const canRun = Boolean(usable && (!camp.models.cannotRun || !camp.models.cannotRun(usable.providerId, usable.modelId)));
        const hasConnectedMap = onboarding.connected && typeof onboarding.connected === "object" && !Array.isArray(onboarding.connected);
        const anyConnected = hasConnectedMap ? Object.values(onboarding.connected).some(Boolean) : null;
        if (hasConnectedMap && !anyConnected && !hasSmore && !canRun) {
            return { state: "needs_setup", code: "no_sender", summary: "Connect a model or S’more account." };
        }
        return { state: "ready", code: "connected", summary: "Ready." };
    }

    function sessionWaiting(sessionId) {
        if (!sessionId || !Sessions || typeof Sessions.Get !== "function") return 0;
        const info = Sessions.Get(sessionId);
        return info && (info.status === "waiting-permission" || info.status === "waiting-question") ? 1 : 0;
    }

    function scopedLeaderSession(scope) {
        const leaders = leadersStore.Get();
        const map = leaders && typeof leaders === "object" && !Array.isArray(leaders) ? leaders : {};
        if (scope) {
            const scoped = map[scope];
            if (typeof scoped === "string" && scoped) return scoped;
            if (Object.values(map).some((v) => typeof v === "string" && v.length > 0)) return "";
        }
        const legacy = readOnboardingRecord().leaderSessionId;
        return typeof legacy === "string" ? legacy : "";
    }

    function computeWaitingCount(id, member, scope, workItems) {
        const scopedWork = workItems.filter((item) => item && (!item.scope || item.scope === scope));
        const fromWork = scopedWork.filter((item) => item.memberId === id && item.state === "needs-user").length;
        if (id === "leader") {
            if (fromWork > 0) return fromWork;
            const leaderSessionId = scopedLeaderSession(scope);
            const info = leaderSessionId && Sessions && typeof Sessions.Get === "function" ? Sessions.Get(leaderSessionId) : null;
            const validScope = !info?.metadata?.campScope || info.metadata.campScope === scope;
            return leaderSessionId && validScope ? sessionWaiting(leaderSessionId) : 0;
        }
        if (fromWork > 0) return fromWork;
        if (member && member.preset === "penny") {
            const books = (camp.pennyBooks && typeof camp.pennyBooks.read === "function" ? camp.pennyBooks.read() : null);
            const activeBiz = (books && (!books.scope || books.scope === scope) && books.active) ||
                pennyBooksStore.Get()?.contexts?.[scope]?.active || "";
            if (activeBiz) {
                const checkKey = JSON.stringify([scope, member.id, activeBiz]);
                const items = pennyChecksStore.Get()?.businesses?.[checkKey]?.items;
                if (items && typeof items === "object") {
                    const openCount = Object.values(items).filter((entry) => entry && !entry.cleared).length;
                    if (openCount > 0) return openCount;
                }
            }
        }
        return member && member.sessionId ? sessionWaiting(member.sessionId) : 0;
    }

    const wiredSignals = new WeakMap();
    let syncingBuiltins = false;
    function bindOptionalSignals() {
        for (const sig of [camp.work?.changed, camp.googleAccess?.changed, camp.pennyBooks?.changed]) {
            if (sig && typeof sig.Connect === "function" && !wiredSignals.has(sig)) {
                wiredSignals.set(sig, true);
                sig.Connect(() => syncBuiltins(true));
            }
        }
    }

    function syncBuiltins(notify = false) {
        if (disposed || syncingBuiltins) return;
        syncingBuiltins = true;
        try {
            syncSetupScope();
            bindOptionalSignals();
            const scope = activeScope;
            const savedTeam = camp.team?.roster && typeof camp.team.roster.team === "function" ? camp.team.roster.team() : { members: [] };
            const members = (!savedTeam.rosterScope || savedTeam.rosterScope === scope ? savedTeam.members : []) || [];
            const workItems = camp.work && typeof camp.work.read === "function" ? (camp.work.read()?.items || []) : [];

            const prevSuppress = suppressBuiltinNotify;
            suppressBuiltinNotify = !notify;
            try {
                const activeIds = new Set(["leader"]);
                const leaderHandle = ensureBuiltinHandle("leader", "leader");
                if (leaderHandle) {
                    const leaderSetup = computeLeaderSetup();
                    const leaderBadge = computeWaitingCount("leader", null, scope, workItems);
                    const leaderFp = JSON.stringify([scope, leaderSetup, leaderBadge]);
                    if (builtinFingerprints.get("leader") !== leaderFp) {
                        builtinFingerprints.set("leader", leaderFp);
                        setSetup(leaderHandle, leaderSetup);
                        setBadge(leaderHandle, leaderBadge);
                    }
                }

                for (const member of members) {
                    if (!member || !member.id || member.pluginId || team.pluginFor(member)) continue;
                    activeIds.add(member.id);
                    const handle = ensureBuiltinHandle(member.id, member.preset || "");
                    if (!handle) continue;
                    const memberSetup = computeMemberSetup(member, scope);
                    const memberBadge = computeWaitingCount(member.id, member, scope, workItems);
                    const fp = JSON.stringify([scope, member.sessionId || "", memberSetup, memberBadge]);
                    if (builtinFingerprints.get(member.id) !== fp) {
                        builtinFingerprints.set(member.id, fp);
                        setSetup(handle, memberSetup);
                        setBadge(handle, memberBadge);
                    }
                }

                for (const id of [...builtinHandles.keys()]) {
                    if (!activeIds.has(id)) removeBuiltinById(id);
                }
            } finally {
                suppressBuiltinNotify = prevSuppress;
            }
        } finally {
            syncingBuiltins = false;
        }
    }

    if (camp.team && camp.team.roster && camp.team.roster.changed && typeof camp.team.roster.changed.Connect === "function") {
        camp.team.roster.changed.Connect(() => syncBuiltins(false));
    }
    if (accountStore.Changed && typeof accountStore.Changed.Connect === "function") {
        accountStore.Changed.Connect(() => syncBuiltins(false));
    }
    if (onboardingStore.Changed && typeof onboardingStore.Changed.Connect === "function") {
        onboardingStore.Changed.Connect(() => syncBuiltins(false));
    }
    if (camp.changed && typeof camp.changed.Connect === "function") {
        camp.changed.Connect(() => {
            syncSetupScope();
            if (!suppressBuiltinNotify && !syncingBuiltins) syncBuiltins(false);
        });
    }
    for (const storeObj of [pennyBooksStore, pennyChecksStore, rivetApprovalsStore, rivetTasksStore, rivetTargetsStore, rivetSelectedStore, leadersStore]) {
        if (storeObj.Changed && typeof storeObj.Changed.Connect === "function") {
            storeObj.Changed.Connect(() => syncBuiltins(true));
        }
    }
    if (Sessions && Sessions.Changed && typeof Sessions.Changed.Connect === "function") {
        Sessions.Changed.Connect(() => syncBuiltins(true));
    }
    syncBuiltins(false);

    const contribution = Contracts.Provide("camp.teammates", { register, unregister, list, setBadge, setSetup });
    if (typeof ctx.AddSlot === "function") ctx.AddSlot({
        id: "camp-plugin-teammate-panel",
        at: "session.header",
        order: 28,
        render(view, props) {
            if (disposed || !props || !props.sessionId || !camp.team || typeof camp.team.read !== "function") return null;
            changed.Version();
            const saved = camp.team.read().members || [];
            const member = saved.find((item) => item && item.sessionId === props.sessionId);
            const preset = member ? team.pluginFor(member) : null;
            if (!preset || !team.isPanelOnlyPlugin(preset)) return null;
            const Layout = (() => {
                try { return ctx.GetService("Layout"); } catch (_) { return null; }
            })();
            const kit = require("./kit");
            kit.begin?.(view);
            const shown = Boolean(Layout && typeof Layout.PanelState === "function" && Layout.PanelState(preset.panelId, props.sessionId) === "visible");
            const label = `Open ${preset.name} panel`;
            const text = props.compact ? preset.name : `Open ${preset.name}`;
            const onPress = view.Handler(() => {
                if (disposed) return;
                if (Layout && typeof Layout.TogglePanel === "function" && preset.panelId) {
                    Layout.TogglePanel(preset.panelId, { sessionId: props.sessionId });
                } else {
                    team.openPluginPanel(preset, { Layout });
                }
            });
            return kit.reviewButton
                ? kit.reviewButton({ key: `plugin-panel-${preset.id}`, on: shown, text, label, help: preset.slash || label, onPress })
                : kit.button({ key: `plugin-panel-${preset.id}`, text, label, help: preset.slash || label, variant: "outline", size: "sm", onPress });
        },
    });
    ctx.Disposing.Connect(() => {
        if (disposed) return;
        disposed = true;
        for (const handle of entries.keys()) unregister(handle);
        builtinEntries.clear();
        builtinHandles.clear();
        builtinFingerprints.clear();
        contribution.Withdraw();
    });
    camp.teammates = {
        members: team.sidebarMembers,
        ensure: channels.ensure,
        handleFor(id) {
            syncBuiltins(false);
            return builtinHandles.get(id) || null;
        },
        statusFor(id) {
            syncBuiltins(false);
            const handle = builtinHandles.get(id);
            const item = handle ? builtinEntries.get(handle) : null;
            if (!item) return null;
            return {
                badge: item.badge,
                setup: item.setup && item.setup.scope === activeScope
                    ? { state: item.setup.state, code: item.setup.code, summary: item.setup.summary }
                    : null,
            };
        },
        syncBuiltins: () => syncBuiltins(true),
    };
}

module.exports = { install, descriptor };

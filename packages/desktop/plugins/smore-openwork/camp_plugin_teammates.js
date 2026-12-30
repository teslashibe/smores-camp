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
    const permissions = ollie ? ollie.permissions : [
        { action: "*", resource: "*", effect: "deny" },
        { action: "question", resource: "*", effect: "allow" },
        ...(require("./camp_smore_mcp").channelActions(member.id) || []).map(action => ({ action, resource: "*", effect: "allow" })),
    ];
    function baseMatches(info) {
        return info?.id === member.sessionId && !info.parentID && !info.fork && !info.time?.archived &&
            info.agent === team.agentId(member) && info.metadata?.campTeam === member.id &&
            info.metadata.campMemberAccess === undefined && (!info.metadata.campMemberId || info.metadata.campMemberId === member.id) &&
            info.location?.directory === member.dir && !info.location.workspaceID;
    }
    function matches(info) {
        const rules = info?.permissions;
        const limited = ollie ? ollie.limited(rules) : samePermissions(rules, permissions);
        return baseMatches(info) && limited;
    }
    function knownChannelRule(rule) {
        if (!rule || typeof rule !== "object" || rule.resource !== "*") return false;
        if (rule.effect === "deny" && rule.action === "*") return true;
        if (rule.effect === "ask" && (rule.action === "edit" || rule.action === "shell")) return true;
        return rule.effect === "allow" && (rule.action === "question" || rule.action === "smore_*" ||
            permissions.some((p) => p.effect === "allow" && p.action === rule.action));
    }
    function upgradeable(rules) {
        if (samePermissions(rules, legacyChannelWildcard) || Boolean(ollie?.upgradeable?.(rules))) return true;
        return !ollie && Array.isArray(rules) && rules.length > 0 && rules.every(knownChannelRule);
    }
    return {
        IsLive: current,
        EncodeUri: (s) => Server.EncodeUri(s),
        Invalidate: (s) => Server.Invalidate(s),
        async RequestAsync(method, path, body, options) {
            if (!current()) return null;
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
        if (old?.ready) return old;
        const ollie = preset.id === "ollie" ? require("./camp_ollie_mcp") : null;
        if (ollie && (!ollie.configured || !ollie.permissions || !ollie.limited)) return null;
        const unchanged = () => valid() && JSON.stringify(roster.team().members.find((m) => m.id === preset.id)) === JSON.stringify(old);
        const member = ollie ? ollie.configured(preset, scope, old) : { ...team.memberFromPreset(preset), scope, jobs: [] };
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

    function healMember(preset, member, scope) {
        const key = `${scope}\0${preset.id}\0${member.sessionId}`;
        if (healed.has(key)) return;
        healed.add(key);
        const ollie = preset.id === "ollie" ? require("./camp_ollie_mcp") : null;
        const current = () => available() && roster.isCurrent(scope) &&
            team.channelMember(roster.team().members, preset, scope)?.sessionId === member.sessionId;
        const srv = channelServer(Server, member, current, ollie);
        srv.RequestAsync("GET", `/api/session/${Server.EncodeUri(member.sessionId)}`, null, { timeout: 10 }).catch(() => {
            healed.delete(key);
        });
    }

    function sync() {
        if (!available()) return;
        const saved = roster.team();
        if (saved?.stage !== "done") return;
        for (const preset of team.PRESETS) {
            if (!team.channelFor(preset)) continue;
            const existing = team.channelMember(saved.members, preset, saved.rosterScope);
            if (!existing?.ready) ensure(preset);
            else healMember(preset, existing, saved.rosterScope);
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
    const accountStore = Store.Value("account", {});
    const onboardingStore = Store.Value("onboarding", {});
    const entries = new Map();
    let disposed = false;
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
        if (updated) changed.Fire();
    }
    camp.team?.roster?.changed?.Connect(syncSetupScope);
    accountStore.Changed?.Connect(syncSetupScope);
    onboardingStore.Changed?.Connect(syncSetupScope);
    camp.changed?.Connect(syncSetupScope);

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
            if (!handle || entries.has(handle)) throw new Error("Teammate registration unavailable");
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
        const entry = entries.get(handle);
        if (!entry || !Number.isSafeInteger(count) || count < 0) return false;
        if (entry.preset.badge !== count) {
            entry.preset.badge = count;
            changed.Fire();
        }
        return true;
    }

    function setSetup(handle, input) {
        if (disposed) return false;
        syncSetupScope();
        const entry = entries.get(handle);
        if (!entry || !input || typeof input !== "object" || Array.isArray(input)) return false;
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
        if (entry.preset.requiresSmoreAuth && activeWorkspaceId && code !== "signed_out" && reportedWorkspace !== activeWorkspaceId) {
            return false;
        }
        const next = {
            state: input.state,
            code,
            summary,
            scope: activeScope,
            workspaceId: activeWorkspaceId,
        };
        const prev = entry.preset.setup;
        if (!prev || prev.state !== next.state || prev.code !== next.code || prev.summary !== next.summary ||
            prev.scope !== next.scope || prev.workspaceId !== next.workspaceId) {
            entry.preset.setup = next;
            changed.Fire();
        }
        return true;
    }

    const contribution = Contracts.Provide("camp.teammates", { register, unregister, list, setBadge, setSetup });
    ctx.AddSlot?.({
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
        contribution.Withdraw();
    });
    camp.teammates = { members: team.sidebarMembers, ensure: channels.ensure };
}

module.exports = { install, descriptor };

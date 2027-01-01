const READY_TEAM = Object.freeze(["scout", "hoot"]);

const OPT_IN_TEAM = Object.freeze({
    penny: "Opt-in via Camp team (+); requires Books and receipt sources setup before joining the active team.",
    rivet: "Opt-in via Camp team (+); requires Engineering location setup before joining the active team.",
});

function sidebarVisibility(preset, saved = []) {
    if (!preset || !preset.id) return { visible: false, hiddenByDesign: false, reason: "unknown" };
    const list = Array.isArray(saved) ? saved : [];
    if (list.some((member) => member && (member.id === preset.id || member.preset === preset.id))) {
        return { visible: true, hiddenByDesign: false, reason: "saved" };
    }
    if (preset.pluginId) {
        return { visible: true, hiddenByDesign: false, reason: "plugin" };
    }
    if (READY_TEAM.indexOf(preset.id) >= 0) {
        return { visible: false, hiddenByDesign: false, reason: "starter" };
    }
    const reason = Object.prototype.hasOwnProperty.call(OPT_IN_TEAM, preset.id)
        ? OPT_IN_TEAM[preset.id]
        : "Opt-in via Camp team (+).";
    return { visible: false, hiddenByDesign: true, reason };
}

function context(onboarding, account, server, profile) {
    return JSON.stringify([profile || "", onboarding.userId || "local", account.workspaceId || "local", server || "local", onboarding.workspaceDir || ""]);
}

function project(team, revision, available) {
    const members = (team.members || []).map((member) => ({
        id: member.id,
        preset: member.preset || "",
        name: member.name,
        role: member.role,
        description: member.line || member.does || "",
        sessionId: member.sessionId || "",
        directory: member.dir || "",
        capabilities: member.capabilities || [],
        ready: Boolean(available && member.ready && member.dir && member.sessionId),
    }));
    for (const member of members) member.ambiguous = members.some((other) => other.id !== member.id && other.name.toLowerCase() === member.name.toLowerCase());
    return { available: Boolean(available), revision, members };
}

function install(ctx, teamStore) {
    const Store = ctx.GetService("Store");
    const Server = ctx.GetService("Server");
    const Servers = ctx.GetService("Servers");
    const onboarding = Store.Value("onboarding", {});
    const account = Store.Value("account", {});
    const saved = Store.Value("camp-rosters", { contexts: {} });
    const changed = ctx.CreateSignal();
    let active = "";
    let switching = false;
    let disposed = false;
    let sequence = 0;
    let check = 0;
    let connected = Server.IsLive();
    const profile = Store.Value("camp-profile-id", "");
    if (!profile.Get()) profile.Set(`${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`);
    const current = () => context(onboarding.Get(), account.Get(), Servers.Current(), profile.Get());
    const empty = () => ({ stage: "new", members: [] });

    function committed(team) {
        if (switching || disposed || active !== current() || team.rosterScope && team.rosterScope !== active) return;
        team = Object.assign({}, team, { rosterScope: active });
        const state = saved.Get() || { contexts: {} };
        const contexts = state.contexts || {};
        const before = contexts[active] || { revision: 0, team: empty(), removed: [] };
        if (JSON.stringify(before.team) === JSON.stringify(team)) return;
        sequence += 1;
        const prevRemoved = Array.isArray(before.removed) ? before.removed : [];
        const prevMembers = Array.isArray(before.team?.members) ? before.team.members : [];
        const removed = prevRemoved.concat(prevMembers.filter((member) => !team.members.some((next) => next.id === member.id)));
        const entry = Object.assign({}, before, { revision: (before.revision || 0) + 1, team, removed });
        saved.Set(Object.assign({}, state, { contexts: Object.assign({}, contexts, { [active]: entry }) }));
        changed.Fire();
    }

    function save(team) {
        if (disposed || active !== current() || team.rosterScope !== active) return false;
        teamStore.Set(team);
        committed(teamStore.Get());
        return true;
    }

    function activate() {
        if (disposed) return;
        const key = current();
        if (active === key) return;
        const state = saved.Get() || { contexts: {} };
        const contexts = state.contexts || {};
        const local = teamStore.Get();
        const first = !active && !local.rosterScope && !Object.keys(contexts).length;
        const recover = !active && local.rosterScope === key;
        const next = recover || first ? local : contexts[key] ? contexts[key].team : empty();
        active = key;
        check += 1;
        sequence += 1;
        switching = true;
        teamStore.Set(Object.assign({}, next, { rosterScope: key }));
        switching = false;
        committed(teamStore.Get());
        changed.Fire();
        task.spawn(refresh);
    }

    function team() {
        activate();
        const entry = saved.Get()?.contexts?.[active];
        return entry ? entry.team : Object.assign(empty(), { rosterScope: active });
    }

    function read() {
        activate();
        const entry = saved.Get()?.contexts?.[active];
        return Object.assign({ scope: active }, project(team(), entry ? entry.revision : 0, connected));
    }

    async function refresh() {
        if (disposed) return;
        const key = active;
        const probe = ++check;
        const server = Servers.Current() || "local";
        const directory = server === "local" && onboarding.Get().workspaceDir;
        const options = { server, timeout: 10, ...(directory ? { directory } : {}) };
        const valid = () => !disposed && probe === check && key === current() && key === active;
        for (const delay of [0, 0.25, 0.75, 2, 4]) {
            if (delay) await task.wait(delay);
            if (!valid()) return;
            let health;
            if (Server.IsLive()) {
                try {
                    health = await Server.RequestAsync("GET", "/api/session?limit=1", null, options);
                } catch {}
            }
            if (!valid()) return;
            connected = Boolean(health?.ok && Server.IsLive());
            if (connected || !delay) changed.Fire();
            if (connected) break;
        }
        if (!connected || !valid()) return;
        const turn = ++sequence;
        const before = team();
        const campTeam = require("./camp_team");
        const members = await Promise.all(before.members.map(async (member) => {
            if (!member.dir || !member.sessionId) return Object.assign({}, member, { ready: false });
            const options = { server, directory: member.dir, timeout: 10 };
            const agent = campTeam.agentId(member);
            const lookup = () => Server.RequestAsync("GET", `/api/agent/${Server.EncodeUri(agent)}`, null, options);
            const [initial, session] = await Promise.all([
                lookup(),
                Server.RequestAsync("GET", `/api/session/${Server.EncodeUri(member.sessionId)}`, null, options),
            ]);
            const data = session?.json?.data || session?.json;
            if (!session?.ok || data?.agent !== agent || data.time?.archived) return { ...member, ready: false };
            let registered = initial;
            for (const delay of [0.3, 0.6, 1.2, 2.4]) {
                if (registered?.status !== 404 || !valid() || turn !== sequence) break;
                await task.wait(delay);
                if (!valid() || turn !== sequence) break;
                registered = await lookup();
            }
            return { ...member, ready: Boolean(registered?.ok) };
        }));
        if (!valid()) return;
        if (turn !== sequence || JSON.stringify(before) !== JSON.stringify(team())) {
            task.spawn(refresh);
            return;
        }
        save(Object.assign({}, before, { members }));
    }

    teamStore.Changed.Connect(() => committed(teamStore.Get()));
    saved.Changed.Connect(() => { changed.Fire(); });
    onboarding.Changed.Connect(activate);
    account.Changed.Connect(activate);
    Servers.Changed.Connect(activate);
    Server.Connected.Connect((up) => { check += 1; connected = up; activate(); changed.Fire(); if (up) task.spawn(refresh); });
    for (const kind of ["agent.updated", "session.updated", "session.deleted"]) Server.OnEvent(kind).Connect(() => task.spawn(refresh));
    ctx.Disposing.Connect(() => { disposed = true; sequence += 1; });
    activate();
    return { read, team, save, refresh, changed, scope: current, isCurrent: (key) => key === current() };
}

module.exports = { context, project, install, READY_TEAM, OPT_IN_TEAM, sidebarVisibility };

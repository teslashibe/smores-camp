// Committed team state shared by setup, the sidebar and the leader bridge.
// Store is already local-profile scoped. Account, server and work folder also
// partition the saved teams, so changing context never routes to the old team.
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
    let connected = Server.IsLive();
    const profile = Store.Value("camp-profile-id", "");
    if (!profile.Get()) profile.Set(`${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`);
    const current = () => context(onboarding.Get(), account.Get(), Servers.Current(), profile.Get());
    const empty = () => ({ stage: "new", members: [] });

    function committed(team) {
        if (switching || disposed || active !== current() || team.rosterScope && team.rosterScope !== active) return;
        team = Object.assign({}, team, { rosterScope: active });
        const state = saved.Get();
        const before = state.contexts[active] || { revision: 0, team: empty(), removed: [] };
        if (JSON.stringify(before.team) === JSON.stringify(team)) return;
        sequence += 1; // A readiness check started before this edit must never undo it.
        const removed = before.removed.concat(before.team.members.filter((member) => !team.members.some((next) => next.id === member.id)));
        const entry = { revision: before.revision + 1, team, removed };
        saved.Set({ contexts: Object.assign({}, state.contexts, { [active]: entry }) });
        changed.Fire();
    }

    // Native Store.Changed signals are deferred invalidations with no value.
    // Make the edit visible before navigation, including to readers in this turn.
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
        const state = saved.Get();
        // Adopt an existing unpartitioned team only once, in the first context.
        const local = teamStore.Get();
        const first = !active && !local.rosterScope && !Object.keys(state.contexts).length;
        // A previous run may have closed between the team write and its notification.
        const recover = !active && local.rosterScope === key;
        const next = recover || first ? local : state.contexts[key] ? state.contexts[key].team : empty();
        active = key;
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
        const entry = saved.Get().contexts[active];
        return entry ? entry.team : Object.assign(empty(), { rosterScope: active });
    }

    function read() {
        activate();
        const entry = saved.Get().contexts[active];
        return Object.assign({ scope: active }, project(team(), entry ? entry.revision : 0, connected));
    }

    async function refresh() {
        if (disposed || !Server.IsLive()) { changed.Fire(); return; }
        const key = active;
        const turn = ++sequence;
        const before = team();
        const server = Servers.Current() || "local";
        const health = await Server.RequestAsync("GET", "/api/session?limit=1", null, { server, timeout: 10 });
        if (disposed || key !== current() || turn !== sequence) return;
        connected = Boolean(health && health.ok);
        changed.Fire();
        if (!connected) return;
        const campTeam = require("./camp_team");
        const members = await Promise.all(before.members.map(async (member) => {
            if (!member.dir || !member.sessionId) return Object.assign({}, member, { ready: false });
            const options = { server, directory: member.dir, timeout: 10 };
            const agent = campTeam.agentId(member);
            const [registered, session] = await Promise.all([
                Server.RequestAsync("GET", `/api/agent/${Server.EncodeUri(agent)}`, null, options),
                Server.RequestAsync("GET", `/api/session/${Server.EncodeUri(member.sessionId)}`, null, options),
            ]);
            const data = session && session.json && (session.json.data || session.json);
            const ready = Boolean(registered && registered.ok && session && session.ok && data && data.agent === agent && !data.time?.archived);
            return Object.assign({}, member, { ready });
        }));
        if (disposed || key !== current() || key !== active || turn !== sequence || JSON.stringify(before) !== JSON.stringify(team())) return;
        save(Object.assign({}, before, { members }));
    }

    teamStore.Changed.Connect(() => committed(teamStore.Get()));
    saved.Changed.Connect(() => { changed.Fire(); });
    onboarding.Changed.Connect(activate);
    account.Changed.Connect(activate);
    Servers.Changed.Connect(activate);
    Server.Connected.Connect((up) => { connected = up; activate(); changed.Fire(); if (up) task.spawn(refresh); });
    for (const kind of ["agent.updated", "session.updated", "session.deleted"]) Server.OnEvent(kind).Connect(() => task.spawn(refresh));
    ctx.Disposing.Connect(() => { disposed = true; sequence += 1; });
    activate();
    return { read, team, save, refresh, changed, scope: current, isCurrent: (key) => key === current() };
}

module.exports = { context, project, install };

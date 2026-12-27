// Home and sidebar read the same server-owned work IDs, including old attempts.
function install(camp) {
    const ctx = camp.ctx;
    const Server = ctx.GetService("Server");
    const Store = ctx.GetService("Store");
    const Tabs = ctx.GetService("Tabs");
    const Timeline = ctx.GetService("Timeline");
    const Workspace = ctx.GetService("Workspace");
    const Toast = ctx.GetService("Toast");
    const leaders = Store.Value("camp-leaders", {});
    const changed = ctx.CreateSignal();
    let state = { available: false, items: [], next: null };
    let active = "";
    let reading = false;
    let again = false;
    let disposed = false;
    let pages = 1;
    let timer = null;
    function binding() {
        const scope = camp.team.roster.scope();
        return { scope, rootSessionID: leaders.Get()[scope] || "" };
    }
    function sync() {
        const key = JSON.stringify(binding());
        if (key === active) return;
        active = key;
        pages = 1;
        state = { available: false, items: [], next: null };
        changed.Fire();
    }
    function read() { sync(); changed.Version(); return state; }
    async function rpc(method, input, bound) {
        if (!bound.rootSessionID || !Server.IsLive() || typeof Server.RpcAsync !== "function") return null;
        const directory = camp.leaderDirectory?.(bound.scope, bound.rootSessionID);
        if (!directory) return null;
        const response = await Server.RpcAsync("camp-work", method, Object.assign({}, bound, input), { server: "local", directory, timeout: 10 });
        if (directory !== camp.leaderDirectory(bound.scope, bound.rootSessionID)) return null;
        if (disposed || JSON.stringify(bound) !== JSON.stringify(binding())) return null;
        return response && response.ok && response.json ? response.json.output : null;
    }
    async function refresh(more) {
        sync();
        if (reading) { again = true; return; }
        reading = true;
        const bound = binding();
        const cursor = more ? state.next : null;
        try {
            const result = await rpc("list", { limit: 100, ...(cursor ? { cursor } : {}) }, bound);
            const received = result && result.available ? result.items.slice() : [];
            if (more && cursor) pages += 1;
            if (!more && result && result.available) {
                for (let page = 1; page < pages && result.next; page += 1) {
                    const next = await rpc("list", { limit: 100, cursor: result.next }, bound);
                    if (!next || !next.available) { result.available = false; break; }
                    received.push(...next.items);
                    result.next = next.next;
                }
            }
            if (disposed || JSON.stringify(bound) !== JSON.stringify(binding())) return;
            const items = result && result.available ? received : [];
            const byId = Object.create(null);
            for (const item of cursor ? state.items.concat(items) : items) byId[item.id] = item;
            state = { available: Boolean(result && result.available), items: Object.values(byId), next: result && result.next || null };
            changed.Fire();
        } finally { reading = false; if (again && !disposed) { again = false; task.spawn(() => refresh()); } }
    }
    async function open(workId, result) {
        const bound = binding();
        const target = await rpc("open", { workId, result: Boolean(result) }, bound);
        if (!target || !target.available || !target.sessionId) return Toast.Info("This job is unavailable in the current Camp");
        if (!Tabs.Open({ sessionId: target.sessionId, server: "local" })) return Toast.Info("The job thread could not be opened");
        if (target.messageId) Timeline.ScrollToMessage(target.sessionId, target.messageId);
        if (target.path) Workspace.OpenFile(target.sessionId, target.path);
        if (target.reason) Toast.Info(target.reason);
    }
    function tick() { if (disposed) return; task.spawn(() => refresh()); timer = task.delay(15, tick); }
    Server.Connected.Connect(() => task.spawn(() => refresh()));
    Server.OnEvent("session.").Connect(() => task.spawn(() => refresh()));
    camp.team.changed.Connect(() => { sync(); task.spawn(() => refresh()); });
    leaders.Changed.Connect(() => { sync(); task.spawn(() => refresh()); });
    ctx.Disposing.Connect(() => { disposed = true; if (timer !== null) task.cancel(timer); });
    const api = { read, refresh, open, changed };
    camp.work = api;
    tick();
    return api;
}
module.exports = { install };

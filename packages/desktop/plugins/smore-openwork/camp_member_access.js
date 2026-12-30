const marker = "camp.member.v1";
const assets = Object.freeze(["camp-outline", "camp-research", "camp-timing"]);
const barriers = ["skill", "execute", "subagent"].map((action) => ({ action, resource: "*", effect: "deny" }));

const timingServer = `const { createInterface } = require("node:readline");
const { name, version, tool } = JSON.parse(process.env.CAMP_MCP_MANIFEST);
const owner = process.env.CAMP_MCP_OWNER;
if (!owner || name !== "camp-timing" || version !== "1.0.0" || tool.name !== "total") process.exit(1);

function total(args) {
    if (!args || Object.keys(args).length !== 1 || !Object.hasOwn(args, "seconds")) return;
    const values = args.seconds;
    if (!Array.isArray(values) || !values.length || values.length > 64 ||
        !values.every((n) => Number.isInteger(n) && n >= 0 && n <= 86400)) return;
    const sum = values.reduce((n, value) => n + value, 0);
    return [Math.floor(sum / 3600), Math.floor(sum / 60) % 60, sum % 60]
        .map((part) => String(part).padStart(2, "0")).join(":");
}

let phase = "new";
function send(id, data) {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, ...data }) + "\\n");
}
function handle(message) {
    if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string")
        return send(null, { error: { code: -32600, message: "Invalid request" } });
    const { id, method, params } = message;
    if (id === undefined) {
        if (phase === "opening" && method === "notifications/initialized") phase = "ready";
        return;
    }
    const reply = (result) => send(id, { result: { resultType: "complete", ...result } });
    if (phase === "new" && method === "initialize" && typeof params?.protocolVersion === "string") {
        phase = "opening";
        return reply({ protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name, version } });
    }
    if (method === "ping") return reply({});
    if (phase === "ready" && method === "tools/list") return reply({ tools: [tool] });
    if (phase === "ready" && method === "tools/call") {
        const text = params?.name === tool.name && params._meta?.["ai.opencode/sessionID"] === owner && total(params.arguments);
        if (text) return reply({ content: [{ type: "text", text }] });
        return send(id, { error: { code: -32602, message: "Invalid tool call" } });
    }
    send(id, { error: { code: -32601, message: "Method unavailable" } });
}
createInterface({ input: process.stdin, crlfDelay: Infinity }).on("line", (line) => {
    try {
        handle(JSON.parse(line));
    } catch {
        send(null, { error: { code: -32700, message: "Invalid JSON" } });
    }
});`;

function timingApproval(member) {
    return { member: member.id, scope: member.scope, session: member.sessionId, directory: member.dir, version: "1.0.0", tool: "total" };
}

function timingApproved(member) {
    const expected = timingApproval(member);
    return member.setup?.managed === true && Object.keys(expected).every((key) => member.setup.timing?.[key] === expected[key]);
}

function capabilities(installed, member) {
    if (!Array.isArray(installed) || installed.length > assets.length) return null;
    const ids = [];
    for (const asset of installed) {
        if (!asset || asset.version !== "1.0.0" || !assets.includes(asset.id) || ids.includes(asset.id) ||
            asset.sourceID !== undefined && asset.sourceID !== asset.id) return null;
        if (asset.id === "camp-timing") {
            if (!timingApproved(member) || asset.sourceID !== asset.id || !["installed", "ready"].includes(asset.status) ||
                member.setup.restricted?.includes(asset.id)) return null;
        } else if (asset.status !== undefined && asset.status !== "ready") return null;
        ids.push(asset.id);
    }
    return ids.sort();
}

function permissions(rules, resource) {
    const previous = rules ?? [];
    if (!Array.isArray(previous)) return null;
    const index = previous.findIndex((r) => r.action === marker);
    if (index >= 0 && (index !== previous.length - 4 || previous[index].effect !== "deny" ||
        !barriers.every((r, i) => {
            const rule = previous[index + i + 1];
            return rule.action === r.action && rule.effect === r.effect && rule.resource === r.resource;
        }))) return null;
    const base = index < 0 ? previous : previous.slice(0, index);
    return base.concat({ action: marker, resource, effect: "deny" }, barriers.map((r) => ({ ...r })));
}

function session(member) {
    return { metadata: { campTeam: member.id, campMemberAccess: 1 }, permissions: permissions([], "closed") };
}

function install(camp, options) {
    const Server = camp.ctx.GetService("Server");
    const Servers = camp.ctx.GetService("Servers");
    const System = camp.ctx.GetService("System");
    const Store = camp.ctx.GetService("Store");
    const store = Store.Value("camp-rosters", { contexts: {} });
    const chats = Store.Value("camp-smore-chats", {});
    const roster = camp.team.roster;
    const agentId = require("./camp_team").agentId;
    const { smoreChat } = require("./camp_member_catalog");
    const verify = options && options.verify;
    const refused = { ok: false, error: "Teammate access is unavailable." };
    const key = (member) => JSON.stringify([member.scope, member.id]);
    const probes = new Map();
    const records = (member) => member.setup ? store : chats;
    const read = (member) => records(member).Get().memberAccess?.[key(member)];
    const write = (member, entry) => {
        const target = records(member);
        const state = target.Get();
        const next = { ...state.memberAccess };
        if (entry) next[key(member)] = entry;
        else delete next[key(member)];
        target.Set({ ...state, memberAccess: next });
    };
    const stamp = () => System?.RandomId() || Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
    let epoch = stamp();
    let scope = roster.scope();
    let disposed = false;
    function current(member) {
        return !disposed && member && !member.preset && member.scope === scope && roster.isCurrent(scope) &&
            Servers.Current() === "local" && Server.IsLocal() && Server.IsLive() && Server.CanWrite() &&
            typeof member.dir === "string" && member.dir && /^own-\d+$/.test(member.id) &&
            /^ses_[a-zA-Z0-9_-]{1,200}$/.test(member.sessionId);
    }
    function committed(member) {
        if (!current(member)) return;
        const team = roster.read();
        if (!team.available || team.scope !== member.scope) return;
        const owners = roster.team().members.filter((m) => m.sessionId === member.sessionId || m.id === member.id || m.dir === member.dir);
        const row = owners[0];
        if (owners.length === 1 && row.scope === member.scope && !row.preset && row.id === member.id &&
            row.dir === member.dir && row.sessionId === member.sessionId) return row;
    }
    function registered(member, entry) {
        const row = committed(member);
        if (!row?.ready || !entry || entry.state !== "active" || !entry.receipt || entry.sessionId !== row.sessionId ||
            entry.directory !== row.dir || entry.agent !== agentId(row) ||
            JSON.stringify(read(member)) !== JSON.stringify(entry)) return false;
        if (entry.chatOnly) return !row.setup && entry.ids.length === 0;
        if (row.setup?.phase !== "active" || row.setup.revision !== entry.revision || !Array.isArray(row.setup.components)) return false;
        const ids = capabilities(row.setup.components.filter((item) => assets.includes(item.id) &&
            (item.status === "ready" || item.id === "camp-timing" && item.status === "installed")), row);
        return ids && JSON.stringify(ids) === JSON.stringify(entry.ids) && ids.every((id) => row.capabilities?.includes(id));
    }
    async function verified(member, ids) {
        const proof = {};
        for (const id of ids) {
            if (!current(member) || !verify) return false;
            const result = await verify(member, { id, version: "1.0.0" });
            if (id === "camp-timing") {
                if (!timingApproved(member) || typeof result !== "string" || !result || result.length > 512) return false;
                proof.timing = result;
            } else if (result !== true) return false;
        }
        return proof;
    }
    async function request(member, method, body) {
        if (!current(member)) return null;
        const url = "/api/session/" + Server.EncodeUri(member.sessionId);
        const response = await Server.RequestAsync(method, url, body, { directory: member.dir, server: "local", timeout: 10 });
        if (!response || !response.ok || !current(member)) return null;
        if (method === "PATCH") return true;
        const info = response.json && response.json.data;
        if (!info || info.id !== member.sessionId || info.parentID || info.fork || info.time?.archived ||
            info.agent !== agentId(member) || info.location?.directory !== member.dir || info.location.workspaceID ||
            info.metadata?.campTeam !== member.id) return null;
        return info;
    }
    async function confirmed(member, revision, expected) {
        const info = await request(member, "GET", null);
        const resource = member.sessionId + "/" + revision;
        const rules = info?.permissions;
        if (info?.metadata?.campMemberAccess !== 1 || !permissions(rules, resource) ||
            !rules?.some((r) => r.action === marker && r.resource === resource)) return false;
        return !expected || rules.length === expected.length && rules.every((rule, i) => rule.action === expected[i].action &&
            rule.effect === expected[i].effect && rule.resource === expected[i].resource);
    }
    async function refresh(member, installed, valid, chatOnly = false) {
        const ids = capabilities(installed, member);
        const attempt = stamp();
        const start = epoch;
        const fresh = () => start === epoch && committed(member) && (!valid || valid() === true);
        try {
            if (!fresh() || !ids) return refused;
            const entry = { sessionId: member.sessionId, directory: member.dir, agent: agentId(member), ids };
            const old = read(member);
            if (old && (old.sessionId !== entry.sessionId || old.directory !== entry.directory)) return refused;
            if (chatOnly) {
                if (old && !old.chatOnly || ids.length) return refused;
                entry.chatOnly = true;
            }
            write(member, { ...entry, state: "pending", attempt });
            const pending = () => fresh() && read(member)?.attempt === attempt;
            if (!await verified(member, ids) || !pending()) return refused;
            const info = await request(member, "GET", null);
            if (!info || !pending()) return refused;
            const eligible = (session) => !chatOnly || session.metadata.campSmore !== false &&
                (session.metadata.campMemberAccess === undefined || session.metadata.campSmoreChat === true);
            if (!eligible(info)) return refused;
            const bound = await Server.RpcAsync("camp-member-access", "bind", {
                rootID: member.sessionId, memberID: member.id, agent: entry.agent, ids,
            }, { server: "local", directory: member.dir, timeout: 10 });
            const result = bound?.ok && bound.json?.output;
            if (!pending() || !result || !/^[0-9a-f]{64}$/.test(result.revision) ||
                typeof result.receipt !== "string" || !result.receipt) return refused;
            const { revision, receipt } = result;
            const latest = await request(member, "GET", null);
            if (!latest || !pending() || !eligible(latest)) return refused;
            const rules = permissions(latest.permissions, member.sessionId + "/" + revision);
            if (!rules || !await request(member, "PATCH", {
                metadata: { ...latest.metadata, campMemberAccess: 1, ...(chatOnly ? { campSmoreChat: true } : {}) }, permissions: rules,
            }) || !pending() || !await confirmed(member, revision, rules) || !pending()) return refused;
            write(member, { ...entry, revision, receipt, state: "active" });
            return { ok: true, revision };
        } catch (_) {
            return refused;
        }
    }
    const binding = new Set();
    async function connectChat(member) {
        const valid = () => {
            const row = committed(member);
            return Boolean(row?.ready && !row.setup && smoreChat(row) && camp.smoreMcp?.connected(row.dir));
        };
        if (!valid() || binding.has(key(member)) || registered(member, read(member))) return;
        binding.add(key(member));
        try {
            return await refresh(member, [], valid, true);
        } finally {
            binding.delete(key(member));
        }
    }
    function revoke(member, revision) {
        const entry = read(member);
        if (!entry) return true;
        if (entry.sessionId !== member.sessionId || entry.directory !== member.dir || revision && entry.revision !== revision) return false;
        write(member, null);
        return true;
    }
    async function active(member, revision) {
        try {
            const entry = read(member);
            const start = epoch;
            return Boolean(registered(member, entry) && (!revision || entry.revision === revision) &&
                await verified(member, entry.ids) && await confirmed(member, entry.revision) &&
                start === epoch && registered(member, entry));
        } catch (_) {
            return false;
        }
    }
    async function prepareTiming(member, revision, seconds) {
        const probe = seconds === undefined;
        const values = probe ? [3600, 120, 3] : seconds;
        if (!revision || !System?.RandomId || !Array.isArray(values) || !values.length || values.length > 64 ||
            !Array.from(values).every((n) => Number.isInteger(n) && n >= 0 && n <= 86400)) return "";
        let pending;
        try {
            const start = epoch;
            const request = { id: System.RandomId(), seconds: values.slice() };
            const expected = request.seconds.reduce((sum, value) => sum + value, 0);
            pending = { request, token: System.RandomId() };
            if (!request.id || !pending.token || !await active(member, revision)) return "";
            const entry = read(member);
            if (!entry?.ids.includes("camp-timing") || entry.revision !== revision || start !== epoch ||
                !probe && !committed(member)?.setup.components.some((c) => c.id === "camp-timing" && c.status === "ready")) return "";
            probes.set(revision, pending);
            const response = await Server.RpcAsync("camp-member-timing", probe ? "probe" : "prepare",
                { rootID: member.sessionId, revision, requestID: request.id }, { server: "local", directory: member.dir, timeout: 12 });
            const output = response?.ok && response.json?.output;
            if (start !== epoch || probes.get(revision) !== pending || !registered(member, entry) ||
                typeof output !== "string" || !output.endsWith("/" + pending.token)) return "";
            const text = output.slice(0, -pending.token.length - 1);
            if (!/^\d{2,4}:[0-5]\d:[0-5]\d$/.test(text)) return "";
            const [h, m, s] = text.split(":").map(Number);
            return h * 3600 + m * 60 + s === expected ? text : "";
        } catch (_) {
            return "";
        } finally {
            if (pending && probes.get(revision) === pending) probes.delete(revision);
        }
    }
    async function permits(member, revision, id) {
        if (id === "camp-timing") return await prepareTiming(member, revision) === "01:02:03";
        try {
            const start = epoch;
            if (id !== "camp-outline" || !revision || !await active(member, revision)) return false;
            const entry = read(member);
            if (!entry?.ids.includes(id) || entry.revision !== revision || start !== epoch) return false;
            const response = await Server.RpcAsync("camp-member-access", "outlineAllowed",
                { rootID: member.sessionId, revision }, { server: "local", directory: member.dir, timeout: 12 });
            return Boolean(response?.ok && response.json?.output === true && start === epoch && registered(member, entry));
        } catch (_) {
            return false;
        }
    }
    async function respond(event) {
        const data = event.data;
        if (disposed || event.type !== "rpc.camp-member-access.check" || event.serverId !== "local" ||
            !event.directory || data?.eventLocation?.directory !== event.directory || data.eventLocation.workspaceID !== undefined ||
            !/^[a-f0-9-]{36}$/.test(data.requestID) || !/^[a-f0-9]{64}$/.test(data.revision)) return;
        const start = epoch;
        const member = roster.team().members.find((m) => m.sessionId === data.rootID && m.dir === event.directory);
        if (!member || !current(member)) return;
        const entry = read(member);
        const probe = probes.get(data.revision);
        const valid = () => start === epoch && registered(member, entry) && entry.revision === data.revision &&
            (!member.setup?.components.some((c) => c.id === "camp-timing" && c.status === "installed") ||
                probe && probes.get(data.revision) === probe);
        const proof = valid() && await verified(member, entry.ids).catch(() => false);
        const allowed = proof && valid();
        if (!current(member) || epoch !== start) return;
        const smore = allowed && smoreChat(committed(member)) && camp.smoreMcp?.catalog(member.dir);
        await Server.RpcAsync("camp-member-access", "reply", {
            requestID: data.requestID, epoch: allowed ? start : "", receipt: allowed ? entry.receipt : "",
            ids: allowed ? entry.ids : [],
            ...(smore ? { smore } : {}),
            ...(allowed && proof.timing ? { timing: proof.timing, program: timingServer } : {}),
            ...(allowed && proof.timing && probe && probes.get(data.revision) === probe
                ? { timingProbe: probe.token, timingRequest: probe.request } : {}),
        }, { server: "local", directory: event.directory, timeout: 5 });
    }
    Server.OnEvent("rpc.camp-member-access.check", { server: "local" }).Connect((event) => task.spawn(() => respond(event).catch(() => {})));
    roster.changed.Connect(() => {
        if (scope === roster.scope()) return;
        scope = roster.scope();
        epoch = stamp();
    });
    Server.Connected.Connect(() => { epoch = stamp(); });
    camp.ctx.Disposing.Connect(() => { disposed = true; });
    return { session, refresh, active, permits, revoke, timingApproval, timingApproved, prepareTiming, connectChat };
}

module.exports = { install, session };

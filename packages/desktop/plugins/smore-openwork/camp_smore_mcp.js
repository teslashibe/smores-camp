const endpoint = "local:/api/experimental/mcp/smore";
const { smoreChat } = require("./camp_member_catalog");
const allowed = /^(?:smore_(?:list|get|lookup|search|find|draft|preview|stage)_[a-z0-9_]+|smore_(?:research_files|research_results|discover_research_sources|propose_research_plan|save_research_plan|check_reddit_mention_recall|choose_draft|cancel_draft_batch|create_reddit_draft|update_reddit_draft|generate_reddit_posts|pick_reddit_campaign_option|plan_reddit_campaign|rewrite_text))$/;
const refused = { status: 403, json: null };
const expired = { status: 401, json: null };
const reviewed = new Set([
    "smore_submit_reddit_outreach", "smore_submit_linkedin_message", "smore_apply_linkedin_automation",
    "smore_create_linkedin_campaign", "smore_append_linkedin_campaign",
]);
const linkedinSidebarPattern = /^smore_(?:(?:list|get|draft|preview)_linkedin_[a-z0-9_]+|lookup_(?!(?:reddit|x)_)[a-z0-9_]+)$/;

const research = [
    "smore_get_brief", "smore_get_research_plan", "smore_get_research_evidence", "smore_research_results",
    "smore_research_files", "smore_list_research_templates", "smore_discover_research_sources",
];
const reddit = [
    ...research, "smore_list_workspace_campaigns", "smore_get_workspace_campaign",
    "smore_list_reddit_connections", "smore_search_subreddits", "smore_get_reddit_analytics",
    "smore_get_reddit_campaign", "smore_get_reddit_outreach", "smore_get_reddit_draft", "smore_get_reddit_posts",
    "smore_get_reddit_posts_state", "smore_get_reddit_post_comments", "smore_get_reddit_post_insights",
    "smore_get_reddit_post_metrics", "smore_get_reddit_posting_context", "smore_get_reddit_mentions",
    "smore_get_reddit_mention_rows", "smore_get_reddit_mention_contributors", "smore_get_signals",
    "smore_get_pain_points", "smore_get_solution_requests", "smore_get_top_posts", "smore_get_watching",
    "smore_draft_reddit_reply", "smore_draft_reddit_post", "smore_create_reddit_draft", "smore_update_reddit_draft",
];
const x = [
    ...research, "smore_list_workspace_campaigns", "smore_get_workspace_campaign",
    "smore_list_x_connections", "smore_list_x_stored_connections", "smore_list_x_activity_accounts", "smore_get_x_activity_account",
    "smore_get_x_activity_policy", "smore_get_x_account_identity", "smore_list_x_campaigns", "smore_get_x_campaign",
    "smore_list_x_campaign_recipients", "smore_get_x_outreach", "smore_get_x_outbound_stats",
    "smore_list_x_conversations", "smore_get_x_conversation", "smore_get_x_reply", "smore_find_x_posts",
    "smore_lookup_x_search", "smore_draft_x_post", "smore_draft_x_reply",
];

const linkedinSidebar = new Set([
    ...research, "smore_get_draft", "smore_choose_draft", "smore_cancel_draft_batch",
    "smore_list_outbound_lists", "smore_list_outbound_list_people", "smore_list_outbound_list_uploads",
    "smore_list_workspace_campaigns", "smore_get_workspace_campaign",
    "smore_mark_linkedin_conversation", "smore_refresh_linkedin_inbox", "smore_sync_linkedin_activity",
    "smore_save_linkedin_template", "smore_set_linkedin_automation_defaults",
    "smore_submit_linkedin_message", "smore_apply_linkedin_automation",
    "smore_create_linkedin_campaign", "smore_append_linkedin_campaign",
]);
const redditSidebar = new Set([
    ...reddit, "smore_get_draft", "smore_choose_draft", "smore_cancel_draft_batch",
    "smore_check_reddit_mention_recall", "smore_list_reddit_mention_exclusions",
    "smore_generate_reddit_posts", "smore_pick_reddit_campaign_option", "smore_plan_reddit_campaign",
    "smore_rewrite_text", "smore_get_reddit_context", "smore_lookup_reddit_trends",
    "smore_lookup_reddit_subreddit_posts", "smore_lookup_reddit_benchmarks",
    "smore_set_watching", "predict_viral_score", "smore_submit_reddit_outreach",
]);

function sidebarPermits(channel, name) {
    if (typeof name !== "string") return false;
    if (channel === "linkedin") return linkedinSidebar.has(name) || linkedinSidebarPattern.test(name);
    if (channel === "reddit") return redditSidebar.has(name);
    return false;
}

function channelActions(id) {
    if (id === "rufus") return reddit;
    if (id === "tweety") return x;
    if (id === "ollie") return require("./camp_ollie_mcp").permissions
        .filter(rule => rule.effect === "allow" && rule.action.startsWith("smore_")).map(rule => rule.action);
}

const proxy = String.raw`
import http.server, json, os, queue, secrets, sys, threading

key = secrets.token_urlsafe(32)
pending = {}
lock = threading.Lock()
output = threading.Lock()

class Handler(http.server.BaseHTTPRequestHandler):
    timeout = 15
    def log_message(self, *args):
        pass
    def answer(self, status, value=None):
        body = b"" if value is None else json.dumps(value, allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def do_GET(self):
        self.answer(405)
    def do_POST(self):
        h = self.headers
        keys = h.get_all("X-Camp-Smore", [])
        if (self.path != "/mcp" or h.get_all("Host") != [host] or "Origin" in h or "Cookie" in h or
                len(keys) != 1 or not secrets.compare_digest(key.encode(), keys[0].encode())):
            return self.answer(403)
        lengths = h.get_all("Content-Length", [])
        if "Transfer-Encoding" in h or h.get_content_type() != "application/json" or len(lengths) != 1:
            return self.answer(400)
        try:
            length = int(lengths[0])
            if not 0 < length <= 1048576:
                return self.answer(413)
            msg = json.loads(self.rfile.read(length))
            if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0" or not isinstance(msg.get("params", {}), dict):
                return self.answer(400)
            method = msg.get("method")
            if "id" not in msg and method in ("notifications/initialized", "notifications/cancelled"):
                return self.answer(202)
            if type(msg.get("id")) not in (str, int):
                return self.answer(400)
            reply = dict(jsonrpc="2.0", id=msg["id"])
            if method == "initialize":
                reply["result"] = dict(protocolVersion="2025-11-25", capabilities=dict(tools={}),
                    serverInfo=dict(name="smore", version="1.0.0"))
            elif method == "ping":
                reply["result"] = {}
            elif method in ("tools/list", "tools/call"):
                ticket = secrets.token_hex(16)
                inbox = queue.Queue(1)
                with lock:
                    if len(pending) >= 32:
                        return self.answer(429)
                    pending[ticket] = inbox
                try:
                    line = json.dumps(dict(ticket=ticket, rpc=msg), allow_nan=False) + "\n"
                    with output:
                        sys.stdout.write(line)
                        sys.stdout.flush()
                    reply = inbox.get(timeout=110)
                except queue.Empty:
                    return self.answer(504)
                finally:
                    with lock:
                        pending.pop(ticket, None)
            else:
                reply["error"] = dict(code=-32601, message="Method unavailable")
            self.answer(200, reply)
        except (ValueError, OverflowError, RecursionError):
            self.answer(400)

with http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
    server.handle_error = lambda *args: None
    host = "127.0.0.1:" + str(server.server_port)
    with output:
        sys.stdout.write(json.dumps(dict(port=server.server_port, pid=os.getpid(), key=key, generation=secrets.token_hex(16))) + "\n")
        sys.stdout.flush()
    threading.Thread(target=server.serve_forever, daemon=True).start()
    for line in sys.stdin.buffer:
        message = json.loads(line)
        with lock:
            inbox = pending.get(message["ticket"])
        if inbox:
            inbox.put_nowait(message["reply"])
`;

function install(camp) {
    if (camp.forced) return;
    const { ctx, session } = camp;
    const Server = ctx.GetService("Server");
    const Servers = ctx.GetService("Servers");
    const Sessions = ctx.GetService("Sessions");
    const System = ctx.GetService("System");
    const Process = ctx.GetService("Process");
    const roster = camp.team.roster;
    const access = roster.scope && require("./camp_member_access").install(camp);
    let active;
    let disposed = false;
    let updates = Promise.resolve();
    const recheck = new Set();

    function current(link) {
        return !disposed && active === link && (!link.verify || link.verify());
    }

    function permitted(directory) {
        return typeof directory === "string" && directory.length > 0 && !roster.team().members.some(member =>
            member.dir === directory && (!member.ready || !smoreChat(member)));
    }

    function connected(directory) {
        return Boolean(active && current(active) && local() && active.connected.has(directory) && permitted(directory));
    }

    function catalog(directory) {
        if (!connected(directory) || !active.actions.size) return;
        return { generation: active.generation, actions: [...active.actions] };
    }

    function connectChats(directory) {
        if (!access || !connected(directory)) return;
        for (const row of roster.team().members) {
            if (row.dir === directory && /^own-\d+$/.test(row.id)) task.spawn(() => access.connectChat(row));
        }
    }

    async function confirm(link, channel, action, args) {
        const sessionId = Sessions.Routed()?.id;
        const visible = () => {
            const route = Sessions.Routed();
            return current(link) && sessionId && route?.id === sessionId && route.serverId === "local" &&
                Server.IsLocal() && Servers.Current() === "local" &&
                ctx.GetService("Layout").PanelState(`smore-${channel}:main`, sessionId) === "visible";
        };
        const body = JSON.stringify(args, null, 2);
        if (!visible() || link.confirming || !body || body.length > 65536) return false;
        link.confirming = true;
        const until = Date.now() + 45000;
        try {
            const approved = await ctx.GetService("Dialog").ConfirmAsync({
                title: "Approve outreach in S’more?", confirmLabel: "Approve outreach",
                body: `Workspace: ${link.workspaceId}\nAction: ${action}\nCheck the sender, recipients and exact request before approving.\n\n${body}`,
            });
            return approved === true && Date.now() < until && visible();
        } finally {
            link.confirming = false;
        }
    }

    async function forward(link, rpc, key, channel) {
        if (!current(link)) return expired;
        const permits = name => channel ? sidebarPermits(channel, name) : typeof name === "string" && allowed.test(name);
        if (rpc?.jsonrpc !== "2.0" || (rpc.params !== undefined && (typeof rpc.params !== "object" || rpc.params === null || Array.isArray(rpc.params)))) {
            return refused;
        }
        if (channel && !("id" in rpc) && (rpc.method === "notifications/initialized" || rpc.method === "notifications/cancelled")) {
            return { status: 202, json: null };
        }
        if (typeof rpc.id !== "string" && !Number.isSafeInteger(rpc.id)) return refused;
        if (channel && rpc.method === "ping") return { status: 200, json: { jsonrpc: "2.0", id: rpc.id, result: {} } };
        if (channel && rpc.method === "initialize") {
            return {
                status: 200,
                json: {
                    jsonrpc: "2.0", id: rpc.id,
                    result: { protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "smore", version: "1.0.0" } },
                },
            };
        }
        const request = { jsonrpc: "2.0", id: rpc.id, method: rpc.method };
        if (rpc.method === "tools/call") {
            const name = rpc.params?.name;
            const rawArgs = rpc.params?.arguments;
            if (rawArgs !== undefined && (typeof rawArgs !== "object" || rawArgs === null || Array.isArray(rawArgs))) return refused;
            const args = rawArgs ?? {};
            if (!permits(name)) return refused;
            if (reviewed.has(name)) {
                if (name.startsWith("smore_submit_") && (!key || args.idempotency_key !== key)) return refused;
                const target = name.includes("_reddit_") ? "reddit" : "linkedin";
                if (channel !== target || !await confirm(link, target, name, args) || !current(link)) return refused;
            }
            request.params = { name, arguments: args };
        } else if (rpc.method === "tools/list") {
            request.params = typeof rpc.params?.cursor === "string" ? { cursor: rpc.params.cursor } : {};
        } else return refused;
        const answer = await session.mcpRequest(link.workspaceId, request, key, channel ? "sidebar" : "chat");
        if (!current(link)) return expired;
        if (answer.status !== 200) return { status: answer.status, json: null };
        const json = answer.json;
        if (json?.jsonrpc !== "2.0" || json.id !== request.id) return { status: 502, json: null };
        if (request.method === "tools/list" && !json.error) {
            if (!Array.isArray(json.result?.tools)) return { status: 502, json: null };
            const tools = json.result.tools.filter(tool => permits(tool?.name));
            return { status: 200, json: { ...json, result: { ...json.result, tools } } };
        }
        return { status: 200, json };
    }

    function account(info, link) {
        function enqueue(channel, run) {
            if (!current(link) || link.jobs.size >= 32) return "";
            const id = System.RandomId();
            if (!id || link.jobs.has(id)) return "";
            link.jobs.set(id, { channel, value: null });
            task.defer(async () => {
                if (!current(link) || link.jobs.get(id)?.channel !== channel) return;
                let answer;
                try { answer = await run(); } catch { answer = { status: 0, json: null }; }
                const slot = link.jobs.get(id);
                if (current(link) && slot?.channel === channel) slot.value = JSON.stringify(answer);
            });
            task.delay(120, () => link.jobs.delete(id));
            return id;
        }
        function result(channel, id) {
            if (!current(link)) return null;
            const slot = link.jobs.get(id);
            if (!slot || slot.channel !== channel) return null;
            if (slot.value !== null) link.jobs.delete(id);
            return slot.value;
        }
        function sidebar(channel) {
            return {
                ...info,
                sidebarRequest(text, key) {
                    if (typeof text !== "string" || text.length > 1048576 ||
                        (key != null && (typeof key !== "string" || !/^[\x21-\x7e]{1,256}$/.test(key)))) return "";
                    let rpc;
                    try { rpc = JSON.parse(text); } catch { return ""; }
                    return enqueue(channel, () => forward(link, rpc, key, channel));
                },
                result: id => result(channel, id),
            };
        }
        return {
            linkedin: sidebar("linkedin"),
            reddit: sidebar("reddit"),
            x: {
                ...info,
                xRequest(path, text) {
                    if (typeof path !== "string" || typeof text !== "string" || text.length > 1048576) return "";
                    let body;
                    try { if (text) body = JSON.parse(text); } catch { return ""; }
                    return enqueue("x", async () => {
                        if (path === "/api/v1/x/outreach?action=submit" &&
                            (!await confirm(link, "x", "Submit X outreach", body) || !current(link))) {
                            return { status: 400, json: { code: "invalid_request" } };
                        }
                        return session.xRequest(link.workspaceId, path, body);
                    });
                },
                result: id => result("x", id),
            },
        };
    }

    function local() {
        return Servers.Current() === "local" && Server.IsLocal() && Server.IsLive() && Server.CanWrite();
    }

    function update(run) {
        updates = updates.then(run).catch(() => {});
    }

    async function status(directory) {
        const res = await Server.RequestAsync("GET", "local:/api/mcp", null, { directory, timeout: 10 });
        if (!res?.ok || res.json?.location?.directory !== directory || res.json.location.workspaceID ||
            !Array.isArray(res.json.data)) return "unavailable";
        const row = res.json.data.find(entry => entry.name === "smore");
        return row ? row.status?.status : "absent";
    }

    function detach(link, directory) {
        const entry = link.dirs.get(directory);
        link.dirs.delete(directory);
        link.connected.delete(directory);
        if (entry?.owned) update(() => Server.RequestAsync("DELETE", endpoint, null, { directory, timeout: 10 }));
    }

    function attach(link, directory) {
        const config = link.config;
        if (!config || link.dirs.has(directory) || !permitted(directory)) return;
        const entry = { owned: false };
        link.dirs.set(directory, entry);
        const valid = () => current(link) && link.config === config && link.dirs.get(directory) === entry &&
            local() && permitted(directory);
        update(async () => {
            try {
                if (!valid()) return;
                const found = await status(directory);
                if (!valid()) return;
                if (found === "disabled") return;
                if (found === "connected") {
                    if (!recheck.has(directory)) {
                        recheck.add(directory);
                        task.delay(20, () => { if (!disposed) refresh(); });
                    }
                    return;
                }
                if (found !== "absent") console.warn("smore-openwork: replacing an expired S’more relay entry (" + found + ")");
                entry.owned = true;
                const res = await Server.RequestAsync("PUT", endpoint, { config }, { directory, timeout: 20 });
                for (let attempt = 0; res?.ok && valid() && attempt < 20; attempt++) {
                    if (await status(directory) === "connected" && valid()) {
                        link.connected.add(directory);
                        connectChats(directory);
                        return;
                    }
                    if (!valid()) return;
                    await task.wait(0.25);
                }
            } finally {
                if (link.dirs.get(directory) === entry && !link.connected.has(directory)) detach(link, directory);
            }
        });
    }

    function refresh() {
        const link = active;
        if (!link || !current(link) || !local()) return;
        if (!link.child) {
            start(link);
            return;
        }
        if (!link.config) return;
        for (const directory of link.dirs.keys()) {
            if (!permitted(directory)) detach(link, directory);
        }
        attach(link, camp.readOnboarding().workspaceDir);
        for (const item of [Sessions.Routed(), ...Sessions.Open(), ...Sessions.List({ server: "local" })]) {
            if (item?.serverId === "local") attach(link, item.directory);
        }
        for (const member of roster.team().members) {
            if (!member.ready || !smoreChat(member)) continue;
            attach(link, member.dir);
            if (/^own-\d+$/.test(member.id) && connected(member.dir)) task.spawn(() => access?.connectChat(member));
        }
    }

    function stop(link) {
        const child = link.child;
        link.child = null;
        link.config = null;
        link.connected.clear();
        link.actions.clear();
        recheck.clear();
        if (child?.Running()) child.Kill();
        for (const directory of link.dirs.keys()) detach(link, directory);
    }

    function allowedSession(id, action) {
        const seen = new Set();
        const members = roster.team().members;
        while (typeof id === "string" && id.length > 0 && !seen.has(id) && seen.size < 64) {
            const item = Sessions.Get(id, "local");
            if (item?.id !== id || item.serverId !== "local" || !connected(item.directory)) return false;
            if (id.startsWith("ses_camp_") && id !== "ses_camp_leader" && !id.startsWith("ses_camp_leader_") && !id.startsWith("ses_camp_team_")) return false;
            const owners = members.filter(row => row.sessionId === id || row.dir === item.directory);
            if (owners.length) {
                const member = owners[0];
                const actions = channelActions(member.id);
                return owners.length === 1 && !seen.size && !item.parentId && member.sessionId === id &&
                    member.ready && smoreChat(member) && member.dir === item.directory &&
                    (!actions || action === undefined || actions.includes(action));
            }
            if (id.startsWith("ses_camp_team_")) return false;
            if (item.parentId == null || item.parentId === "") return true;
            seen.add(id);
            id = item.parentId;
        }
        return false;
    }

    async function dispatch(link, child, { ticket, rpc }) {
        if (!/^[0-9a-f]{32}$/.test(ticket) || !current(link) || link.child !== child) return;
        const sid = rpc?.params?._meta?.["ai.opencode/sessionID"];
        if (rpc.method === "tools/call" && typeof rpc.params?.name === "string") {
            rpc.params.name = "smore_" + rpc.params.name;
        }
        const blocked = (rpc.method === "tools/call" || sid !== undefined) && !allowedSession(sid, rpc.params?.name);
        const answer = blocked ? refused : await forward(link, rpc);
        if (!current(link) || link.child !== child) return;
        const reply = answer.json || { jsonrpc: "2.0", id: rpc.id, error: {
            code: -32000, message: answer.status === 403 ? "Review this action in the channel sidebar." : "S’more is unavailable.",
        } };
        if (rpc.method === "tools/list" && reply.result) {
            reply.result.tools = reply.result.tools.map(tool => {
                if (link.actions.size < 512 && tool.name.length <= 128) link.actions.add(tool.name);
                return { ...tool, name: tool.name.slice(6), inputSchema: { ...tool.inputSchema, "x-camp-smore": link.generation } };
            });
        }
        if (!child.Write(JSON.stringify({ ticket, reply }) + "\n")) stop(link);
    }

    function start(link) {
        const child = Process.Spawn({
            program: "openwork-python", args: ["-I", "-S", "-B", "-u", "-c", proxy], keepStdin: true,
        });
        link.child = child;
        child.Exited.Connect(() => { if (link.child === child) stop(link); });
        let buffer = "";
        child.Output.Connect((stream, text) => {
            if (stream !== "stdout" || !current(link) || link.child !== child) return;
            const lines = (buffer + text).split("\n");
            buffer = lines.pop();
            for (const line of lines) {
                let data;
                try { data = JSON.parse(line); } catch { return stop(link); }
                if (link.config) {
                    task.spawn(() => dispatch(link, child, data).catch(() => stop(link)));
                    continue;
                }
                if (!Number.isSafeInteger(data.pid) || data.pid <= 0 ||
                    !Number.isInteger(data.port) || data.port < 1 || data.port > 65535 ||
                    !/^[0-9a-f]{32}$/.test(data.generation) ||
                    typeof data.key !== "string" || !/^[\w-]{43}$/.test(data.key)) return stop(link);
                link.generation = data.generation;
                link.config = {
                    type: "remote", protocol: "legacy", pool: false, oauth: false, codemode: false,
                    url: `http://127.0.0.1:${data.port}/mcp`, headers: { "X-Camp-Smore": data.key, "X-Camp-Relay-Pid": String(data.pid) }, timeout: { execution: 120000 },
                };
                task.defer(refresh);
            }
        });
    }

    function bind(info, userId, verify) {
        if (disposed) return null;
        const previous = active;
        active = null;
        if (previous) {
            previous.jobs.clear();
            stop(previous);
        }
        session.setMcpWorkspace(info?.workspaceId || "", userId || "");
        if (!info || !userId) return null;
        active = { workspaceId: info.workspaceId, verify, jobs: new Map(), dirs: new Map(), connected: new Set(), actions: new Set() };
        task.defer(refresh);
        return account(info, active);
    }

    function dispose() {
        bind(null);
        disposed = true;
    }

    for (const signal of [Sessions.RoutedChanged, Servers.Changed, camp.team.roster.changed]) {
        signal?.Connect(refresh);
    }
    Sessions.Changed.Connect(item => {
        if (item?.serverId === "local" && active && current(active) && local()) attach(active, item.directory);
    });
    Server.Connected.Connect(() => {
        if (active && local()) stop(active);
        refresh();
    });
    ctx.Disposing.Connect(dispose);
    camp.team.changed?.Connect(() => {
        const own = camp.team.state?.own;
        if (!disposed && own && Servers.Current() === "local" && !own.picked["mcp:smore"]) own.tools["mcp:smore"] = true;
    });
    camp.smoreMcp = { bind, dispose, connected, catalog };
    return camp.smoreMcp;
}

module.exports = { install, channelActions };

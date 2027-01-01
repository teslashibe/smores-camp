const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { compileFunction } = require("node:vm");
const { setImmediate: next } = require("node:timers/promises");

const origin = "https://app.makesmores.com";
const mint = origin + "/api/camp/mcp/token";
const mcp = origin + "/api/v1/mcp";
const xConnections = "/api/v1/x/accounts?view=connections";
const xSubmit = "/api/v1/x/outreach?action=submit";
const logout = origin + "/auth/logout";
const device = "smd_" + "d".repeat(43);
const workspace = randomUUID(), other = randomUUID(), user = randomUUID();
const list = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };
const call = (name, args = {}) => ({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } });
const lookup = call("smore_lookup_people_search", { q: "founders" });
const history = call("smore_list_linkedin_campaigns");
const sender = { connection_id: randomUUID(), x_user_id: "12345", handle: "fixture", status: "connected" };
const xAccounts = (id) => ({ status: 200, json: { items: id === other ? [sender] : [] } });
const xSubmission = {
    connection_id: sender.connection_id, idempotency_key: randomUUID(),
    reviewed_sender: { x_user_id: sender.x_user_id, handle: sender.handle },
    rows: [{ row_id: "42", action: "dm", handle: "recipient", message: "Reviewed fixture message" }],
};
const xReceipt = { status: 200, json: { batch_id: randomUUID() } };
const redditRead = call("smore_list_reddit_connections");
const reply = (rpc) => ({
    status: 200, json: { jsonrpc: "2.0", id: rpc.id, result: rpc.method === "tools/list"
        ? { tools: [lookup, history].map(({ params }) => ({ name: params.name, inputSchema: { type: "object" } })) }
        : { content: [{ type: "text", text: "workspace data" }] } },
});

function plugins() {
    let elapsed = 0;
    class Clock extends Date {
        static now() { return Date.now() + elapsed; }
    }
    const schedule = (fn) => Promise.resolve().then(fn);
    const task = { spawn: schedule, defer: schedule, delay: (s, fn) => setTimeout(fn, s * 1000).unref(), cancel: clearTimeout };
    const modules = new Map();
    function require(id) {
        if (modules.has(id)) return modules.get(id).exports;
        const filename = join(__dirname, `${id}.js`);
        const mod = { exports: {} };
        modules.set(id, mod);
        const run = compileFunction(readFileSync(filename, "utf8"), ["module", "exports", "require", "task", "Date"], { filename });
        run(mod, mod.exports, require, task, Clock);
        return mod.exports;
    }
    return { require, advance(ms) { elapsed += ms; } };
}

function hold() {
    let release;
    const pending = new Promise((resolve) => { release = resolve; });
    return { pending, release };
}

function authFixture(secrets = new Map([["smore.session", device]])) {
    const { require, advance } = plugins();
    const requests = [], grants = [];
    const hooks = {};
    const session = require("./auth").create({
        Secrets: {
            Available: () => true,
            GetAsync: async (key) => hooks.read ? hooks.read(key) : secrets.get(key),
            async SetAsync(key, value) { secrets.set(key, value); return true; },
            DeleteAsync: async (key) => secrets.delete(key),
        },
        Http: {
            async FetchAsync(request) {
                const { url, method, json } = request;
                const headers = Object.fromEntries(Object.entries(request.headers).map(([k, v]) => [k.toLowerCase(), v]));
                requests.push({ url, method, headers, json });
                if (url === mint) {
                    const access_token = `smcp_${String(grants.length + 1).padStart(43, "a")}`;
                    grants.push(access_token);
                    const grant = { access_token, audience: json?.audience, workspace_id: headers["x-workspace-id"],
                        token_type: "Bearer", expires_in: 300 };
                    return hooks.mint ? hooks.mint(grant) : { status: 200, json: grant };
                }
                if (url === mcp) return hooks.mcp ? hooks.mcp(json) : reply(json);
                if (url === origin + xConnections) return xAccounts(headers["x-workspace-id"]);
                if (url === origin + xSubmit) return xReceipt;
                if (url === logout) return hooks.logout ? hooks.logout() : { status: 204 };
                if (hooks.generic) return hooks.generic(request);
                return { status: 404 };
            },
        },
    });
    session.setMcpWorkspace(workspace, user);
    return { session, secrets, requests, grants, hooks, advance };
}

function refused(response) {
    assert.ok(response.status === 0 || response.status >= 400);
    assert.doesNotMatch(JSON.stringify(response), /smd_|smcp_|workspace data/);
}

test("the isolated Camp QA workspace restores after restart and renews sidebar and X grants without another login", async () => {
    const vault = new Map();
    const first = authFixture(vault);
    first.hooks.generic = ({ url }) => url === origin + "/auth/device/exchange"
        ? { status: 200, json: { next: "done", token: device, workspaceId: workspace } }
        : { status: 403 };
    const login = await first.session.exchange({ code: "fixture" }, () => true);
    assert.equal(login.ok, true);
    assert.equal(vault.size, 1);
    const { session, hooks, advance, requests } = authFixture(vault);
    session.setMcpWorkspace("", "");
    hooks.generic = ({ url }) => {
        if (url === origin + "/api/me") return { status: 200, json: { id: user, email: "qa@example.invalid" } };
        if (url === origin + "/api/workspaces") return { status: 200, json: { items: [{ id: workspace, name: "Camp QA" }] } };
        return { status: 403 };
    };
    const who = await session.account();
    const modules = plugins();
    const rows = await modules.require("./cloud").create(session).workspaces();
    const account = modules.require("./account");
    const [loading] = account.step(account.start(), { type: "signed_in", saved: login.workspaceId });
    const [ready] = account.step(loading, { type: "loaded", attempt: loading.attempt, workspaces: rows.items });
    assert.equal(ready.workspace.name, "Camp QA");
    assert.equal(who.id, user);
    session.setMcpWorkspace(ready.workspace.id, who.id);
    for (const elapsed of [0, 301000]) {
        advance(elapsed);
        assert.deepEqual(await session.mcpRequest(workspace, list, undefined, "sidebar"), reply(list));
        assert.deepEqual(await session.xRequest(workspace, xConnections), xAccounts(workspace));
    }
    assert.deepEqual(requests.filter(r => r.url === mint).map(r => r.json.audience), ["sidebar", "x", "sidebar", "x"]);
    assert.equal(requests.some(r => r.url.includes("/auth/") || r.url.includes("/oauth/")), false);
});

test("simultaneous account and workspace checks share one read, and a locked store keeps the saved login", async () => {
    const { session, hooks, requests, secrets } = authFixture();
    let reads = 0;
    const gate = hold();
    hooks.read = async () => {
        reads++;
        await gate.pending;
        throw new Error("Locked");
    };
    const account = session.account();
    const workspaces = session.request("GET", "/api/workspaces");
    gate.release();
    assert.deepEqual(await account, { ok: false, reason: "storage" });
    assert.deepEqual(await workspaces, { status: 0, json: null, signedOut: false });
    assert.equal(reads, 1);
    assert.equal(requests.length, 0);
    assert.equal(secrets.get("smore.session"), device);
    delete hooks.read;
    hooks.generic = () => ({ status: 200, json: { id: user, email: "qa@example.invalid" } });
    assert.equal((await session.account()).id, user);
});

test("corrupt non-device secret reports storage failure instead of signing out, while empty storage reports signed out", async () => {
    for (const corrupt of ["corrupt-secret", "smd_", `smcp_${"a".repeat(43)}`]) {
        const { session, requests, secrets } = authFixture(new Map([["smore.session", corrupt]]));
        assert.deepEqual(await session.account(), { ok: false, reason: "storage" });
        assert.deepEqual(await session.request("GET", "/api/workspaces"), { status: 0, json: null, signedOut: false });
        assert.deepEqual(await session.mcpRequest(workspace, list), { status: 503, json: null });
        assert.deepEqual(await session.xRequest(workspace, xConnections), { status: 503, json: null });
        assert.equal(requests.length, 0);
        assert.equal(secrets.get("smore.session"), corrupt);
    }
    for (const empty of [undefined, null, ""]) {
        const map = new Map();
        if (empty !== undefined) map.set("smore.session", empty);
        const { session, requests } = authFixture(map);
        assert.deepEqual(await session.account(), { ok: false, reason: "signed_out" });
        assert.deepEqual(await session.request("GET", "/api/workspaces"), { status: 0, json: null, signedOut: true });
        assert.deepEqual(await session.mcpRequest(workspace, list), { status: 401, json: null });
        assert.deepEqual(await session.xRequest(workspace, xConnections), { status: 401, json: null });
        assert.equal(requests.length, 0);
    }
});

test("only the token exchange uses the device bearer; MCP gets a cached workspace grant and the call's idempotency key", async () => {
    const { session, requests, grants, secrets, advance } = authFixture();
    const key = randomUUID();
    assert.deepEqual(await session.mcpRequest(workspace, list), reply(list));
    assert.deepEqual(await session.mcpRequest(workspace, lookup, key), reply(lookup));
    assert.deepEqual(requests.map((r) => r.url), [mint, mcp, mcp]);
    for (const { method, headers } of requests) {
        assert.equal(method, "POST");
        assert.equal(headers["x-workspace-id"], workspace);
    }
    const [exchange, catalog, search] = requests;
    assert.deepEqual(exchange.json, { audience: "chat" });
    assert.equal(exchange.headers.authorization, `Bearer ${device}`);
    assert.equal(exchange.headers["x-smore-expected-user"], user);
    assert.equal(catalog.headers.authorization, `Bearer ${grants[0]}`);
    assert.equal(search.headers.authorization, `Bearer ${grants[0]}`);
    assert.equal(search.headers["idempotency-key"], key);
    assert.equal(catalog.headers["idempotency-key"], undefined);
    assert.deepEqual([catalog.json, search.json], [list, lookup]);
    assert.doesNotMatch(JSON.stringify([catalog, search, session]), /smd_/);
    assert.deepEqual([...secrets], [["smore.session", device]]);
    advance(301000);
    assert.deepEqual(await session.mcpRequest(workspace, history), reply(history));
    assert.deepEqual(requests.slice(3).map((r) => r.url), [mint, mcp]);
    assert.equal(requests.at(-1).headers.authorization, `Bearer ${grants[1]}`);
});

test("chat, sidebar and X mint independently while requests overlap and reuse only their own grants", async () => {
    const { session, requests, hooks, secrets } = authFixture();
    const gate = hold();
    const tokens = new Map();
    hooks.mint = async (grant) => {
        tokens.set(grant.audience, grant.access_token);
        await gate.pending;
        return { status: 200, json: grant };
    };
    const key = randomUUID();
    const pending = Promise.all([
        session.mcpRequest(workspace, list),
        session.mcpRequest(workspace, history, key, "sidebar"),
        session.xRequest(workspace, xConnections),
    ]);
    await next();
    assert.deepEqual(requests.map((r) => r.url), [mint, mint, mint]);
    assert.deepEqual(requests.map((r) => r.json).sort((a, b) => a.audience.localeCompare(b.audience)),
        [{ audience: "chat" }, { audience: "sidebar" }, { audience: "x" }]);
    for (const { method, headers } of requests) {
        assert.equal(method, "POST");
        assert.equal(headers.authorization, `Bearer ${device}`);
        assert.equal(headers["x-workspace-id"], workspace);
        assert.equal(headers["x-smore-expected-user"], user);
    }
    gate.release();
    assert.deepEqual(await pending, [reply(list), reply(history), xAccounts(workspace)]);
    assert.deepEqual(await session.xRequest(workspace, xSubmit, xSubmission), xReceipt);
    assert.deepEqual(await session.mcpRequest(workspace, history, key, "sidebar"), reply(history));
    assert.deepEqual(await session.mcpRequest(workspace, list, undefined, "chat"), reply(list));
    const forwarded = requests.slice(3);
    assert.equal(forwarded.length, 6);
    assert.doesNotMatch(JSON.stringify(forwarded), /smd_/);
    for (const { headers } of forwarded) assert.equal(headers["x-workspace-id"], workspace);
    const sent = (audience) => forwarded.filter((r) => r.headers.authorization === `Bearer ${tokens.get(audience)}`);
    const payload = ({ method, url, json }) => [method, url, json];
    assert.deepEqual(sent("chat").map(payload), [["POST", mcp, list], ["POST", mcp, list]]);
    assert.deepEqual(sent("sidebar").map(payload), [["POST", mcp, history], ["POST", mcp, history]]);
    assert.deepEqual(sent("sidebar").map((r) => r.headers["idempotency-key"]), [key, key]);
    assert.deepEqual(sent("x").map(payload), [["GET", origin + xConnections, undefined], ["POST", origin + xSubmit, xSubmission]]);
    assert.deepEqual([...secrets], [["smore.session", device]]);
});

test("every grant must identify the requested audience before the call can leave Camp", async () => {
    for (const [audience, request] of [
        ["chat", (session) => session.mcpRequest(workspace, list)],
        ["sidebar", (session) => session.mcpRequest(workspace, list, undefined, "sidebar")],
        ["x", (session) => session.xRequest(workspace, xConnections)],
    ]) {
        for (const returned of [undefined, ...["chat", "sidebar", "x"].filter((name) => name !== audience)]) {
            const { session, requests, hooks } = authFixture();
            hooks.mint = (grant) => ({ status: 200, json: { ...grant, audience: returned } });
            refused(await request(session));
            assert.deepEqual(requests.map((r) => [r.url, r.json]), [[mint, { audience }]]);
        }
    }
});

test("mismatched and invalid grants never reach MCP or the caller", async () => {
    for (const invalid of [
        { workspace_id: other }, { access_token: device }, { access_token: "smcp_short" },
        { token_type: "Basic" }, { expires_in: 0 },
    ]) {
        const { session, requests, hooks } = authFixture();
        hooks.mint = (grant) => ({ status: 200, json: { ...grant, ...invalid } });
        refused(await session.mcpRequest(workspace, lookup));
        assert.deepEqual(requests.map((r) => r.url), [mint]);
    }
});

test("the generic request API cannot return a grant or send the device token to MCP, and echoed credentials stay private", async () => {
    const { session, requests, grants, hooks } = authFixture();
    for (const path of [
        "/api/camp/mcp/token", "/api/v1/mcp", "/api/camp/mcp/token/", "/api/v1/mcp?x=1",
        "/api/v1/./mcp", "/api/v1//mcp", "/api/other/../camp/mcp/token", "/api/camp/mcp/%74oken",
        "/api/v1/mcp#fragment", "/api/v1\\mcp", "//example.org/api/me", "https://example.org/api/me",
    ]) refused(await session.request("POST", path, list, workspace));
    assert.deepEqual(requests, []);
    for (const credential of [() => device, () => grants[0]]) {
        hooks.mcp = () => ({ status: 200, json: { result: { content: [{ type: "text", text: `Bearer ${credential()}` }] } } });
        refused(await session.mcpRequest(workspace, lookup));
    }
    assert.deepEqual(requests.map((r) => r.url), [mint, mcp, mcp]);
    for (const credential of [device, grants[0]]) {
        hooks.generic = () => ({ status: 200, json: { nested: [{ text: `Bearer ${credential}` }] } });
        refused(await session.request("GET", "/api/workspaces?cursor=test%2Fpage", null, workspace));
    }
    assert.equal(requests.length, 5);
});

test("every teammate chat may call any S’more tool on the shared server", () => {
    const { channelActions } = plugins().require("./camp_smore_mcp");
    const { permissions } = plugins().require("./camp_ollie_mcp");
    for (const id of ["ollie", "rufus", "tweety", "scout"]) assert.equal(channelActions(id), undefined);
    for (const pattern of ["smore_*", "smore-linkedin_*"]) {
        assert.ok(permissions.some(rule => rule.action === pattern && rule.effect === "allow" && rule.resource === "*"));
    }
    assert.deepEqual(permissions.filter(rule => rule.effect === "allow" && !/^smore/.test(rule.action)).map(rule => rule.action), ["read", "question", "skill"]);
});

test("concurrent requests share one exchange and both stop if the keychain identity changes during minting", async () => {
    const { session, requests, secrets, hooks } = authFixture();
    const gate = hold();
    hooks.mint = async (grant) => {
        await gate.pending;
        return { status: 200, json: grant };
    };
    const pending = Promise.all([session.mcpRequest(workspace, list), session.mcpRequest(workspace, history)]);
    await next();
    assert.deepEqual(requests.map((r) => r.url), [mint]);
    secrets.set("smore.session", "smd_" + "e".repeat(43));
    gate.release();
    for (const result of await pending) refused(result);
    assert.deepEqual(requests.map((r) => r.url), [mint]);
});

test("switching workspace, changing user and clearing the binding discard cached grants", async () => {
    const { session, requests, grants } = authFixture();
    const second = randomUUID();
    for (const [id, who] of [[workspace, user], [other, user], [workspace, user], [workspace, second]]) {
        session.setMcpWorkspace(id, who);
        const before = requests.length;
        refused(await session.mcpRequest(id === workspace ? other : workspace, list));
        assert.equal(requests.length, before);
        assert.deepEqual(await session.mcpRequest(id, list), reply(list));
        const [exchange, rpc] = requests.slice(before);
        assert.deepEqual(requests.slice(before).map((r) => r.url), [mint, mcp]);
        assert.equal(exchange.headers["x-smore-expected-user"], who);
        assert.equal(exchange.headers["x-workspace-id"], id);
        assert.equal(rpc.headers["x-workspace-id"], id);
        assert.equal(rpc.headers.authorization, `Bearer ${grants.at(-1)}`);
    }
    session.setMcpWorkspace("", "");
    refused(await session.mcpRequest(workspace, list));
    assert.equal(requests.length, 8);
});

test("sign-out cuts off the cached grant before logout finishes and deletes the device credential", async () => {
    const { session, secrets, requests, hooks } = authFixture();
    assert.deepEqual(await session.mcpRequest(workspace, list), reply(list));
    const gate = hold();
    hooks.logout = () => gate.pending;
    const signingOut = session.signOut();
    const during = session.mcpRequest(workspace, lookup);
    await next();
    assert.deepEqual(requests.map((r) => r.url), [mint, mcp, logout]);
    assert.equal(requests.at(-1).headers.authorization, `Bearer ${device}`);
    gate.release({ status: 204 });
    await signingOut;
    refused(await during);
    assert.equal(secrets.has("smore.session"), false);
    refused(await session.mcpRequest(workspace, list));
    assert.equal(requests.length, 3);
});

test("a late grant cannot dispatch a call or replace the grant after switching away and back", async () => {
    const { session, requests, grants, hooks } = authFixture();
    const gate = hold();
    hooks.mint = async (grant) => {
        await gate.pending;
        return { status: 200, json: grant };
    };
    const stale = session.mcpRequest(workspace, lookup);
    await next();
    assert.deepEqual(requests.map((r) => r.url), [mint]);
    session.setMcpWorkspace(other, user);
    session.setMcpWorkspace(workspace, user);
    delete hooks.mint;
    const current = session.mcpRequest(workspace, list);
    await next();
    gate.release();
    refused(await stale);
    assert.deepEqual(await current, reply(list));
    assert.deepEqual(await session.mcpRequest(workspace, history), reply(history));
    assert.deepEqual(requests.map((r) => r.url), [mint, mint, mcp, mcp]);
    assert.deepEqual(requests.slice(2).map((r) => r.headers.authorization), Array(2).fill(`Bearer ${grants[1]}`));
});

test("sign-out discards an MCP response that was already in flight", async () => {
    const { session, requests, hooks } = authFixture();
    const gate = hold();
    hooks.mcp = () => gate.pending;
    const pending = session.mcpRequest(workspace, lookup);
    await next();
    assert.equal(requests.at(-1).url, mcp);
    await session.signOut();
    gate.release(reply(lookup));
    refused(await pending);
    assert.deepEqual(requests.map((r) => r.url), [mint, mcp, logout]);
});

function bridgeFixture(t) {
    const { require } = plugins();
    const signal = { Connect() {} };
    const prompts = [], decisions = [];
    const services = {
        Dialog: {
            async ConfirmAsync(options) {
                prompts.push(options);
                return decisions.shift() ?? false;
            },
        },
        Sessions: { RoutedChanged: signal, Changed: signal, Routed: () => ({ id: "local", serverId: "local" }) },
        Layout: { PanelState: () => "visible" },
        System: { RandomId: randomUUID },
        Server: { IsLocal: () => true, IsLive: () => false, CanWrite: () => false, Connected: signal, OnEvent: () => signal },
        Servers: { Current: () => "local", Changed: signal },
        Store: { Value: (_, initial) => ({ Get: () => initial, Changed: signal }) },
    };
    const bindings = [], calls = [];
    const session = {
        setMcpWorkspace(id, who) { bindings.push([id, who]); },
        async mcpRequest(id, rpc, key, audience = "chat") {
            calls.push({ id, rpc, key, audience });
            const res = reply(rpc);
            if (rpc.method === "tools/list") {
                res.json = { ...res.json, result: { tools: [...res.json.result.tools, { name: redditRead.params.name, inputSchema: { type: "object" } }] } };
            }
            return res;
        },
        async xRequest(id, path, json) {
            calls.push({ id, path, json });
            if (path === xConnections) return xAccounts(id);
            if (path === xSubmit) return xReceipt;
            return { status: 404, json: null };
        },
    };
    const camp = {
        session, changed: signal, ctx: { GetService: (name) => services[name], Disposing: signal },
        team: { changed: signal, roster: { changed: signal, read: () => ({ available: false, members: [] }) } },
    };
    const bridge = require("./camp_smore_mcp").install(camp);
    t.after(() => bridge.dispose());
    const info = { workspaceId: workspace, workspaceName: "Research", profile: randomUUID() };
    const channels = bridge.bind(info, user);
    return { bridge, session, info, channels, bindings, calls, prompts, decisions, services };
}

test("per-channel sidebar transports isolate results, preserve idempotency and filter catalog discovery by channel", async (t) => {
    const { channels, bindings, calls, info } = bridgeFixture(t);
    assert.deepEqual(bindings.at(-1), [workspace, user]);
    assert.deepEqual(Object.keys(channels).sort(), ["linkedin", "reddit", "x"]);
    assert.deepEqual(JSON.parse(JSON.stringify(channels.linkedin)), info);
    assert.deepEqual(JSON.parse(JSON.stringify(channels.reddit)), info);
    assert.deepEqual(JSON.parse(JSON.stringify(channels.x)), info);
    assert.equal(channels.linkedin.request, undefined);
    assert.equal(channels.linkedin.xRequest, undefined);
    assert.equal(channels.reddit.request, undefined);
    assert.equal(channels.reddit.xRequest, undefined);
    assert.equal(channels.x.request, undefined);
    assert.equal(channels.x.sidebarRequest, undefined);

    const key = randomUUID();
    const first = channels.linkedin.sidebarRequest(JSON.stringify(list));
    const second = channels.linkedin.sidebarRequest(JSON.stringify(history), key);
    const third = channels.reddit.sidebarRequest(JSON.stringify(list));
    for (const id of [first, second, third]) {
        assert.equal(typeof id, "string");
        assert.ok(id);
    }
    assert.equal(channels.linkedin.result(first), null);
    assert.equal(channels.reddit.result(first), null);
    assert.notEqual(first, second);
    await next();
    assert.deepEqual(calls.map(({ id, rpc }) => [id, rpc]), [[workspace, list], [workspace, history], [workspace, list]]);
    assert.deepEqual(calls.map(({ audience }) => audience), ["sidebar", "sidebar", "sidebar"]);
    assert.equal(calls[1].key, key);
    assert.equal(channels.reddit.result(second), null);
    assert.equal(channels.x.result(second), null);
    assert.deepEqual(JSON.parse(channels.linkedin.result(second)), reply(history));
    const liTools = JSON.parse(channels.linkedin.result(first)).json.result.tools.map(t => t.name);
    const rdTools = JSON.parse(channels.reddit.result(third)).json.result.tools.map(t => t.name);
    assert.deepEqual(liTools, [lookup.params.name, history.params.name]);
    assert.deepEqual(rdTools, [redditRead.params.name]);
    assert.equal(channels.linkedin.result(first), null);

    const pingId = channels.linkedin.sidebarRequest(JSON.stringify({ jsonrpc: "2.0", id: 9, method: "ping" }));
    const initId = channels.reddit.sidebarRequest(JSON.stringify({ jsonrpc: "2.0", id: 10, method: "initialize", params: {} }));
    const notifyId = channels.linkedin.sidebarRequest(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }));
    await next();
    assert.deepEqual(JSON.parse(channels.linkedin.result(pingId)), { status: 200, json: { jsonrpc: "2.0", id: 9, result: {} } });
    assert.equal(JSON.parse(channels.reddit.result(initId)).json.result.protocolVersion, "2025-11-25");
    assert.deepEqual(JSON.parse(channels.linkedin.result(notifyId)), { status: 202, json: null });
});

test("cross-channel tool calls and unreviewed sends are rejected before reaching the session or native dialog", async (t) => {
    const { channels, calls, prompts } = bridgeFixture(t);
    for (const [channel, forbidden] of [
        [channels.linkedin, [
            "smore_send_linkedin_one_off", "smore_append_x_campaign", "smore_post_x", "smore_submit_x_message",
            "smore_list_reddit_connections", "smore_get_watching", "smore_set_watching", "smore_create_reddit_draft",
            "smore_submit_reddit_outreach", "predict_viral_score", "smore_lookup_x_search", "smore_lookup_reddit_trends",
        ]],
        [channels.reddit, [
            "smore_send_linkedin_one_off", "smore_create_linkedin_campaign", "smore_append_linkedin_campaign",
            "smore_submit_linkedin_message", "smore_save_linkedin_template", "smore_set_linkedin_automation_defaults",
            "smore_mark_linkedin_conversation", "smore_list_linkedin_connections", "smore_lookup_people_search",
            "smore_lookup_x_search", "smore_post_x", "smore_submit_x_message",
        ]],
    ]) {
        for (const name of forbidden) {
            const key = randomUUID();
            const id = channel.sidebarRequest(JSON.stringify(call(name, { idempotency_key: key })), key);
            await next();
            assert.equal(calls.length, 0, name);
            if (id) {
                const { status, json } = JSON.parse(channel.result(id));
                assert.ok(status >= 400 || json?.error || json?.result?.isError, name);
            }
        }
    }
    assert.deepEqual(prompts, []);
});

function redditSubmission(key) {
    return call("smore_submit_reddit_outreach", {
        connection_id: randomUUID(), idempotency_key: key,
        rows: [{ row_id: key, action: "reply", subreddit: "fixture", post_fullname: "t3_example",
            parent_comment_fullname: "t1_example", message: "Reviewed fixture reply" }],
    });
}

test("only an affirmative native review releases the Reddit sidebar submission with its original idempotency key", async (t) => {
    const { channels, calls, prompts, decisions } = bridgeFixture(t);
    const key = randomUUID();
    const rpc = redditSubmission(key);
    const text = JSON.stringify(rpc);
    const cross = channels.linkedin.sidebarRequest(text, key);
    await next();
    if (cross) refused(JSON.parse(channels.linkedin.result(cross)));
    assert.deepEqual(prompts, []);
    assert.deepEqual(calls, []);
    const gate = hold();
    decisions.push(false, gate.pending);
    const cancelled = channels.reddit.sidebarRequest(text, key);
    await next();
    assert.equal(prompts.length, 1);
    refused(JSON.parse(channels.reddit.result(cancelled)));
    assert.deepEqual(calls, []);
    const approved = channels.reddit.sidebarRequest(text, key);
    await next();
    assert.equal(prompts.length, 2);
    assert.match(JSON.stringify(prompts[1]), /Reviewed fixture reply/);
    assert.equal(channels.reddit.result(approved), null);
    assert.deepEqual(calls, []);
    gate.release(true);
    await next();
    assert.deepEqual(calls, [{ id: workspace, rpc, key, audience: "sidebar" }]);
    assert.deepEqual(JSON.parse(channels.reddit.result(approved)), reply(rpc));
    assert.equal(channels.reddit.result(approved), null);
});

test("LinkedIn outreach requires a matching visible local sidebar through confirmation", async (t) => {
    const { channels, services, calls, prompts, decisions } = bridgeFixture(t);
    const key = randomUUID();
    const args = { message: "Reviewed LinkedIn reply", idempotency_key: key };
    const rpc = call("smore_submit_linkedin_message", args);
    const submit = () => channels.linkedin.sidebarRequest(JSON.stringify(rpc), key);
    let panel = "smore-reddit:main";
    services.Layout.PanelState = (id, session) => id === panel && session === "local" ? "visible" : "closed";
    const wrong = submit();
    await next();
    refused(JSON.parse(channels.linkedin.result(wrong)));
    panel = "smore-linkedin:main";
    services.Sessions.Routed = () => ({ id: "local", serverId: "remote" });
    const remote = submit();
    await next();
    refused(JSON.parse(channels.linkedin.result(remote)));
    assert.equal(prompts.length, 0);
    services.Sessions.Routed = () => ({ id: "local", serverId: "local" });
    const gate = hold();
    decisions.push(gate.pending, true);
    const pending = submit();
    await next();
    assert.match(prompts[0].body, /Reviewed LinkedIn reply/);
    panel = "";
    gate.release(true);
    await next();
    refused(JSON.parse(channels.linkedin.result(pending)));
    assert.deepEqual(calls, []);
    panel = "smore-linkedin:main";
    const approved = submit();
    await next();
    assert.deepEqual(JSON.parse(channels.linkedin.result(approved)), reply(rpc));
    assert.deepEqual(calls, [{ id: workspace, rpc, key, audience: "sidebar" }]);
});

test("a workspace switch cancels an outstanding sidebar review even when the dialog later confirms", async (t) => {
    const { channels, bridge, info, calls, prompts, decisions } = bridgeFixture(t);
    const gate = hold();
    const key = randomUUID();
    decisions.push(gate.pending);
    const id = channels.reddit.sidebarRequest(JSON.stringify(redditSubmission(key)), key);
    await next();
    assert.equal(prompts.length, 1);
    const current = bridge.bind({ ...info, workspaceId: other }, user);
    gate.release(true);
    await next();
    assert.deepEqual(calls, []);
    assert.equal(channels.reddit.result(id), null);
    assert.equal(current.reddit.result(id), null);
});

test("X REST only forwards supported paths, receipt keys and reply drafts", async () => {
    const { session, requests } = authFixture();
    const id = randomUUID();
    const receipt = "/api/v1/x/outreach?id=" + encodeURIComponent("key:12345:smore-x:abc123");
    const draft = { platform: "x", type: "reply" };
    for (const [path, body] of [
        [xSubmit], [xConnections, {}], ["/api/v1/mcp", {}], ["/api/v1/drafts", { ...draft, type: "post" }],
        [receipt + "&other=1"], [xConnections + "#fragment"], ["/api/connect/x-replies/" + id],
    ]) refused(await session.xRequest(workspace, path, body));
    assert.deepEqual(requests, []);
    const allowed = [[receipt], ["/api/v1/drafts", draft], ["/api/v1/drafts/" + id],
        ["/api/connect/x-replies", xSubmission], ["/api/connect/x-replies/" + id + "/status"]];
    for (const [path, body] of allowed) await session.xRequest(workspace, path, body);
    assert.deepEqual(requests.slice(1).map(r => [r.method, r.url]),
        allowed.map(([path, body]) => [body ? "POST" : "GET", origin + path]));
});

test("X REST reads and reviewed submissions share the account result queue", async (t) => {
    const { channels, calls, prompts, decisions } = bridgeFixture(t);
    const read = channels.x.xRequest(xConnections, "");
    await next();
    assert.deepEqual(JSON.parse(channels.x.result(read)), xAccounts(workspace));
    assert.deepEqual(prompts, []);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].path, xConnections);
    assert.equal(calls[0].id, workspace);
    assert.ok(calls[0].json == null);
    decisions.push(false, true);
    const cancelled = channels.x.xRequest(xSubmit, JSON.stringify(xSubmission));
    await next();
    assert.equal(prompts.length, 1);
    refused(JSON.parse(channels.x.result(cancelled)));
    assert.equal(calls.length, 1);
    const approved = channels.x.xRequest(xSubmit, JSON.stringify(xSubmission));
    await next();
    assert.equal(prompts.length, 2);
    assert.deepEqual(calls.slice(1), [{ id: workspace, path: xSubmit, json: xSubmission }]);
    assert.deepEqual(JSON.parse(channels.x.result(approved)), xReceipt);
    assert.equal(channels.x.result(approved), null);
});

test("a new identity in the same workspace retires pending and unread bridge results and the old request function", async (t) => {
    const { bridge, session, channels, info, bindings, calls } = bridgeFixture(t);
    const ready = channels.linkedin.sidebarRequest(JSON.stringify(list));
    await next();
    const gate = hold();
    const request = session.mcpRequest;
    session.mcpRequest = async (...args) => {
        const result = await request(...args);
        await gate.pending;
        return result;
    };
    const pending = channels.linkedin.sidebarRequest(JSON.stringify(lookup));
    await next();
    assert.equal(calls.length, 2);
    const second = randomUUID();
    const current = bridge.bind({ ...info, profile: randomUUID() }, second);
    assert.deepEqual(bindings.at(-1), [workspace, second]);
    gate.release();
    channels.linkedin.sidebarRequest(JSON.stringify(history));
    await next();
    for (const id of [ready, pending]) {
        assert.equal(channels.linkedin.result(id), null);
        assert.equal(current.linkedin.result(id), null);
    }
    assert.equal(calls.length, 2);
    const fresh = current.linkedin.sidebarRequest(JSON.stringify(history));
    await next();
    assert.deepEqual(JSON.parse(current.linkedin.result(fresh)), reply(history));
    assert.equal(bridge.bind(null, ""), null);
    assert.equal(bindings.at(-1)[0], "");
    current.linkedin.sidebarRequest(JSON.stringify(list));
    await next();
    assert.equal(calls.length, 3);
});

test("the global connector avoids callable symbols in the desktop runtime", () => {
    assert.doesNotMatch(readFileSync(join(__dirname, "camp_smore_mcp.js"), "utf8"), /\bSymbol\s*\(/);
});

test("the three channel clients follow isolated per-channel Camp contracts without launching OAuth", async (t) => {
    const { channels, bridge, info, calls } = bridgeFixture(t);
    let active = channels, version = 1, standaloneAttempts = 0;
    const unexpected = () => { standaloneAttempts++; throw new Error("Unexpected standalone access"); };
    const signal = { Connect() {} };
    const services = {
        Store: { Memory(key, value) { return { Get: () => value, Set(next) { value = next; }, Changed: signal }; } },
        Contracts: { Use(name) {
            assert.equal(name, "camp.smore.mcp.x");
            return { Get: () => ({ account: active?.x ?? null }), Generation: () => version, Changed: signal };
        } },
    };
    const ctx = { GetService: name => services[name] || unexpected() };
    const x = require("../smore-x/api.ts").createAPI(ctx);
    const grants = [["linkedin", [lookup, history]], ["reddit", [redditRead]]].map(([channel, expectedTools]) => {
        const { Grant } = require(`../smore-${channel}/core/grant.ts`);
        return [Grant({ id: channel, scopes: [`${channel}:outreach:read`] }, { Available: unexpected },
            { FetchAsync: unexpected }, unexpected, unexpected, () => {}, () => active?.[channel] ?? null), expectedTools];
    });
    const previous = global.task;
    global.task = { wait: () => next() };
    t.after(() => { global.task = previous; });
    const original = await x.session();
    assert.ok(original);
    for (const id of [workspace, other]) {
        if (id === other) {
            active = bridge.bind({ ...info, workspaceId: other }, user);
            version++;
            for (const [grant] of grants) grant.rebind();
            await assert.rejects(x.search(original, "founders", 1));
        }
        for (const [grant, expectedTools] of grants) {
            await grant.restore();
            await grant.start();
            assert.equal(grant.phase, "ready");
            assert.equal(grant.workspace, id);
            const expected = {
                status: 200,
                json: { jsonrpc: "2.0", id: list.id, result: { tools: expectedTools.map(({ params }) => ({ name: params.name, inputSchema: { type: "object" } })) } },
            };
            assert.deepEqual(await grant.post(list), expected);
            assert.equal(calls.at(-1).id, id);
            assert.equal(calls.at(-1).audience, "sidebar");
            assert.deepEqual(calls.at(-1).rpc, list);
        }
        const binding = await x.session();
        assert.equal(await x.signIn(), binding);
        assert.deepEqual(await x.connections(binding), id === workspace ? [] : [{
            handle: "@fixture", connectionId: sender.connection_id, userId: sender.x_user_id,
            accountId: sender.x_user_id, sentRepliesCount: 0,
        }]);
        assert.equal(calls.at(-1).id, id);
        assert.equal(calls.at(-1).path, xConnections);
        assert.ok(calls.at(-1).json == null);
        const before = calls.length;
        await assert.rejects(x.submit(binding, {}, () => true));
        assert.equal(calls.length, before);
    }
    active = bridge.bind(null, "");
    version++;
    for (const [grant] of grants) {
        grant.rebind();
        assert.equal(grant.phase, "signed_out");
        assert.equal((await grant.post(list)).status, 401);
    }
    assert.equal(await x.session(), "");
    assert.equal(standaloneAttempts, 0);
});

test("the local proxy covers team and ordinary chats, respects disabled tools and retires each workspace", async (t) => {
    const modules = plugins();
    const endpoint = "local:/api/experimental/mcp/smore";
    const registrations = new Map(), children = [], calls = [], writes = [];
    const members = ["ollie", "rufus", "tweety", "own-1", "own-2"].map(id => ({
        id, dir: "/" + id, sessionId: "ses_" + id, ready: true, tools: id === "own-1" ? [] : [{ kind: "mcp", name: "smore" }],
    }));
    members.push({ id: "legacy", dir: "/legacy", sessionId: "ses_camp_team_legacy", ready: true, campSmore: false });
    const sessions = new Map();
    function add(id, directory, parentId, serverId = "local") {
        sessions.set(id, { id, directory, serverId, parentId });
    }
    for (const member of members) add(member.sessionId, member.dir);
    add("ses_camp_leader", "/leader");
    add("ses_new", "/new");
    add("ses_child", "/new", "ses_camp_team_legacy");
    add("ses_grandchild", "/new", "ses_child");
    add("ses_hidden", "/legacy");
    add("ses_ownchild", "/new", "ses_own-1");
    add("ses_unrelated", "/ollie");
    add("ses_camp_attempt", "/new");
    add("ses_camp_team_stale", "/new");
    add("ses_remote", "/new", null, "remote");
    add("ses_orphan", "/new", "ses_missing");
    add("ses_cycle", "/new", "ses_cycle");
    add("ses_normal_child", "/new", "ses_new");
    const stale = hold();
    const started = hold();
    const signal = () => {
        const listeners = [];
        return { Connect(fn) { listeners.push(fn); }, fire(...args) { for (const fn of listeners) fn(...args); } };
    };
    const services = {
        Sessions: {
            Get: (id, server) => server === "local" ? sessions.get(id) : null,
            Routed: () => ({ serverId: "local", directory: "/new" }),
            Open: () => [{ serverId: "remote", directory: "/remote" }, { serverId: "local", directory: "/leader" }],
            List: ({ server }) => [{ serverId: server, directory: "/existing" }, { serverId: server, directory: "/occupied" },
                sessions.get("ses_hidden")],
            Changed: signal(), RoutedChanged: signal(),
        },
        Servers: { Current: () => "local", Changed: signal() },
        Server: {
            IsLocal: () => true, IsLive: () => true, CanWrite: () => true, Connected: signal(),
            async RequestAsync(method, path, body, { directory }) {
                if (method === "GET") {
                    assert.equal(path, "local:/api/mcp");
                    if (directory === "/pending") {
                        started.release();
                        await stale.pending;
                    }
                    const present = directory === "/occupied" || registrations.has(directory);
                    return { ok: true, json: { location: { directory },
                        data: present ? [{ name: "smore", status: { status: "connected" } }] : [] } };
                }
                writes.push([method, path, directory]);
                if (method === "PUT") registrations.set(directory, body.config);
                else registrations.delete(directory);
                return { ok: true };
            },
        },
        Process: {
            Spawn({ program, args }) {
                assert.equal(program, "openwork-python");
                const child = spawn("python3", args);
                children.push(child);
                const Output = signal(), Exited = signal();
                child.stdout.setEncoding("utf8").on("data", data => Output.fire("stdout", data));
                child.on("exit", () => Exited.fire());
                return { Output, Exited, Running: () => !child.killed && child.exitCode === null,
                    Kill: () => child.kill(), Write: text => child.stdin.write(text) };
            },
        },
    };
    const camp = {
        ctx: { GetService: name => services[name], Disposing: signal() },
        readOnboarding: () => ({ workspaceDir: "/leader" }),
        team: { changed: signal(), state: { own: { picked: {}, tools: {} } }, roster: { changed: signal(), team: () => ({ members }) } },
        session: {
            setMcpWorkspace() {},
            async mcpRequest(id, rpc) {
                calls.push([id, rpc]);
                const answer = reply(rpc);
                answer.json.result.tools?.push({ name: "smore_submit_reddit_outreach" });
                return answer;
            },
        },
    };
    const bridge = modules.require("./camp_smore_mcp").install(camp);
    t.after(() => {
        bridge.dispose();
        for (const child of children) if (!child.killed) child.kill();
    });
    async function connect(id) {
        bridge.bind({ workspaceId: id, profile: "test" }, user);
        await next();
        await once(children.at(-1).stdout, "data", { signal: AbortSignal.timeout(5000) });
        await next();
        const dirs = ["/leader", "/new", "/existing", "/occupied", ...members.filter(m => !["legacy", "own-1"].includes(m.id)).map(m => m.dir)];
        assert.deepEqual([...registrations.keys()].sort(), dirs.sort());
        const config = registrations.get("/new");
        assert.match(config.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
        assert.doesNotMatch(JSON.stringify(config), /smd_|smcp_/);
        assert.equal(config.oauth, false);
        assert.equal(config.codemode, false);
        assert.equal(config.headers["X-Camp-Relay-Pid"], String(children.at(-1).pid));
        return config;
    }
    const first = await connect(workspace);
    const own = camp.team.state.own;
    camp.team.changed.fire();
    assert.equal(own.tools["mcp:smore"], true);
    own.picked["mcp:smore"] = true;
    own.tools["mcp:smore"] = false;
    camp.team.changed.fire();
    assert.equal(own.tools["mcp:smore"], false);
    services.Sessions.Changed.fire({ serverId: "local", directory: "/later" });
    await next();
    assert.equal(registrations.get("/later"), first);
    async function send(config, rpc, headers = config.headers) {
        return fetch(config.url, { method: "POST", headers: { "Content-Type": "application/json", ...headers },
            body: JSON.stringify(rpc), signal: AbortSignal.timeout(5000) });
    }
    assert.equal((await send(first, list, {})).status, 403);
    assert.equal((await send(first, list, { ...first.headers, Origin: "https://example.org" })).status, 403);
    const catalog = await (await send(first, list)).json();
    assert.deepEqual(catalog.result.tools.map(tool => tool.name), ["lookup_people_search", "list_linkedin_campaigns", "submit_reddit_outreach"]);
    const generation = catalog.result.tools[0].inputSchema["x-camp-smore"];
    assert.match(generation, /^[a-f0-9]{32}$/);
    assert.deepEqual(bridge.catalog("/own-2"), { generation, actions: [lookup.params.name, history.params.name, "smore_submit_reddit_outreach"] });
    assert.ok(bridge.catalog("/occupied"));
    const routed = (name, id) => {
        const rpc = call(name);
        rpc.params._meta = { "ai.opencode/sessionID": id };
        return rpc;
    };
    for (const id of ["ses_camp_leader", "ses_new", "ses_normal_child", "ses_ollie", "ses_own-2"]) {
        const result = await (await send(first, routed("list_linkedin_campaigns", id))).json();
        assert.deepEqual(result, reply(history).json);
        assert.deepEqual(calls.at(-1), [workspace, history]);
    }
    for (const [id, name] of [["ses_rufus", "get_reddit_campaign"], ["ses_tweety", "list_x_campaigns"]]) {
        const result = await (await send(first, routed(name, id))).json();
        const request = call("smore_" + name);
        assert.deepEqual(result, reply(request).json);
        assert.deepEqual(calls.at(-1), [workspace, request]);
        assert.deepEqual((await (await send(first, routed("list_linkedin_campaigns", id))).json()).error, undefined);
        assert.deepEqual((await (await send(first, routed(name, "ses_ollie"))).json()).error, undefined);
    }
    for (const id of [null, 1, {}, [], "", "ses_own-1", "ses_camp_team_legacy", "ses_hidden", "ses_child", "ses_grandchild",
        "ses_ownchild", "ses_unrelated", "ses_camp_attempt", "ses_camp_team_stale", "ses_remote", "ses_orphan", "ses_cycle", "ses_missing"]) {
        assert.ok((await (await send(first, routed("list_linkedin_campaigns", id))).json()).error);
    }
    assert.ok((await (await send(first, call("list_linkedin_campaigns"))).json()).error);
    assert.deepEqual((await (await send(first, routed("submit_reddit_outreach", "ses_new"))).json()).error, undefined);
    assert.equal(calls.length, 13);
    const enabled = members.find(m => m.id === "own-2");
    enabled.campSmore = false;
    camp.team.roster.changed.fire();
    services.Sessions.Changed.fire(sessions.get("ses_own-2"));
    await next();
    assert.equal(registrations.has("/own-2"), false);
    assert.ok((await (await send(first, routed("list_linkedin_campaigns", "ses_own-2"))).json()).error);
    assert.equal(calls.length, 13);
    enabled.campSmore = true;
    camp.team.roster.changed.fire();
    await next();
    assert.equal(registrations.get("/own-2"), first);
    services.Sessions.Changed.fire({ serverId: "local", directory: "/pending" });
    await started.pending;
    services.Server.Connected.fire();
    stale.release();
    await next();
    assert.ok(!writes.some(([method,,dir]) => method === "PUT" && dir === "/pending"));
    const second = await connect(other);
    assert.equal(children[0].killed, true);
    assert.notDeepEqual(first.headers, second.headers);
    assert.equal(bridge.catalog("/own-2"), undefined);
    await send(second, list);
    assert.notEqual(bridge.catalog("/own-2").generation, generation);
    assert.equal(calls.at(-1)[0], other);
    bridge.bind(null, "");
    assert.equal(bridge.catalog("/own-2"), undefined);
    await next();
    assert.equal(registrations.size, 0);
    assert.ok(children.every(child => child.killed));
    assert.ok(writes.every(([, path, dir]) => path === endpoint && dir !== "/remote"));
    assert.ok(writes.some(([method,, dir]) => method === "PUT" && dir === "/occupied"));
});

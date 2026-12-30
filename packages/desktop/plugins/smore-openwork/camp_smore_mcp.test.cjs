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
const logout = origin + "/auth/logout";
const device = "smd_" + "d".repeat(43);
const workspace = randomUUID(), other = randomUUID(), user = randomUUID();
const list = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };
const call = (name, args = {}) => ({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } });
const lookup = call("smore_lookup_people_search", { q: "founders" });
const history = call("smore_list_linkedin_campaigns");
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

function authFixture() {
    const { require, advance } = plugins();
    const secrets = new Map([["smore.session", device]]);
    const requests = [], grants = [];
    const hooks = {};
    const session = require("./auth").create({
        Secrets: {
            Available: () => true,
            GetAsync: async (key) => secrets.get(key),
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
                    const grant = { access_token, workspace_id: headers["x-workspace-id"], token_type: "Bearer", expires_in: 300 };
                    return hooks.mint ? hooks.mint(grant) : { status: 200, json: grant };
                }
                if (url === mcp) return hooks.mcp ? hooks.mcp(json) : reply(json);
                if (url === logout) return hooks.logout ? hooks.logout() : { status: 204 };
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
    refused(await session.request("POST", "/api/camp/mcp/token", null, workspace));
    refused(await session.request("POST", "/api/v1/mcp", list, workspace));
    assert.deepEqual(requests, []);
    for (const credential of [() => device, () => grants[0]]) {
        hooks.mcp = () => ({ status: 200, json: { result: { content: [{ type: "text", text: `Bearer ${credential()}` }] } } });
        refused(await session.mcpRequest(workspace, lookup));
    }
    assert.deepEqual(requests.map((r) => r.url), [mint, mcp, mcp]);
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
    const services = {
        Sessions: { RoutedChanged: signal, Changed: signal },
        System: { RandomId: randomUUID },
        Server: { IsLocal: () => true, IsLive: () => false, CanWrite: () => false, Connected: signal, OnEvent: () => signal },
        Servers: { Current: () => "local", Changed: signal },
        Store: { Value: (_, initial) => ({ Get: () => initial, Changed: signal }) },
    };
    const bindings = [], calls = [];
    const session = {
        setMcpWorkspace(id, who) { bindings.push([id, who]); },
        async mcpRequest(id, rpc, key) {
            calls.push({ id, rpc, key });
            return reply(rpc);
        },
    };
    const camp = {
        session, changed: signal, ctx: { GetService: (name) => services[name], Disposing: signal },
        team: { changed: signal, roster: { changed: signal, read: () => ({ available: false, members: [] }) } },
    };
    const bridge = require("./camp_smore_mcp").install(camp);
    t.after(() => bridge.dispose());
    const info = { workspaceId: workspace, workspaceName: "Research", profile: randomUUID() };
    const account = bridge.bind(info, user);
    return { bridge, session, info, account, bindings, calls };
}

test("the shared account relays JSON-RPC, preserves idempotency and separates concurrent results by request ID", async (t) => {
    const { account, bindings, calls, info } = bridgeFixture(t);
    assert.deepEqual(bindings.at(-1), [workspace, user]);
    assert.deepEqual(JSON.parse(JSON.stringify(account)), info);
    const key = randomUUID();
    const first = account.request(JSON.stringify(list));
    const second = account.request(JSON.stringify(history), key);
    for (const id of [first, second]) {
        assert.equal(typeof id, "string");
        assert.ok(id);
        assert.equal(account.result(id), null);
    }
    assert.notEqual(first, second);
    await next();
    assert.deepEqual(calls.map(({ id, rpc }) => [id, rpc]), [[workspace, list], [workspace, history]]);
    assert.equal(calls[1].key, key);
    assert.deepEqual(JSON.parse(account.result(second)), reply(history));
    assert.deepEqual(JSON.parse(account.result(first)), reply(list));
    assert.equal(account.result(first), null);
});

test("unreviewed sends, enrollments, posts and replies cannot reach the session through the shared account", async (t) => {
    const { account, calls } = bridgeFixture(t);
    for (const name of [
        "smore_send_linkedin_one_off", "smore_create_linkedin_campaign", "smore_append_x_campaign",
        "smore_submit_linkedin_message", "smore_submit_reddit_outreach", "smore_post_x", "smore_submit_x_message",
    ]) {
        const id = account.request(JSON.stringify(call(name)));
        await next();
        assert.equal(calls.length, 0, name);
        if (id) {
            const { status, json } = JSON.parse(account.result(id));
            assert.ok(status >= 400 || json?.error || json?.result?.isError, name);
        }
    }
});

test("a new identity in the same workspace retires pending and unread bridge results and the old request function", async (t) => {
    const { bridge, session, account, info, bindings, calls } = bridgeFixture(t);
    const ready = account.request(JSON.stringify(list));
    await next();
    const gate = hold();
    const request = session.mcpRequest;
    session.mcpRequest = async (...args) => {
        const result = await request(...args);
        await gate.pending;
        return result;
    };
    const pending = account.request(JSON.stringify(lookup));
    await next();
    assert.equal(calls.length, 2);
    const second = randomUUID();
    const current = bridge.bind({ ...info, profile: randomUUID() }, second);
    assert.deepEqual(bindings.at(-1), [workspace, second]);
    gate.release();
    account.request(JSON.stringify(history));
    await next();
    for (const id of [ready, pending]) {
        assert.equal(account.result(id), null);
        assert.equal(current.result(id), null);
    }
    assert.equal(calls.length, 2);
    const fresh = current.request(JSON.stringify(history));
    await next();
    assert.deepEqual(JSON.parse(current.result(fresh)), reply(history));
    assert.equal(bridge.bind(null, ""), null);
    assert.equal(bindings.at(-1)[0], "");
    current.request(JSON.stringify(list));
    await next();
    assert.equal(calls.length, 3);
});

test("the global connector avoids callable symbols in the desktop runtime", () => {
    assert.doesNotMatch(readFileSync(join(__dirname, "camp_smore_mcp.js"), "utf8"), /\bSymbol\s*\(/);
});

test("the three channel clients follow Camp workspace changes without launching OAuth", async (t) => {
    const { account, bridge, info, calls } = bridgeFixture(t);
    let active = account, version = 1, standaloneAttempts = 0;
    const unexpected = () => { standaloneAttempts++; throw new Error("Unexpected standalone access"); };
    const signal = { Connect() {} };
    const services = {
        Store: { Memory(key, value) { return { Get: () => value, Set(next) { value = next; }, Changed: signal }; } },
        Contracts: { Use(name) {
            assert.equal(name, "camp.smore.mcp");
            return { Get: () => ({ account: active }), Generation: () => version, Changed: signal };
        } },
    };
    const ctx = { GetService: name => services[name] || unexpected() };
    const x = require("../smore-x/api.ts").createAPI(ctx);
    const grants = ["linkedin", "reddit"].map(channel => {
        const { Grant } = require(`../smore-${channel}/core/grant.ts`);
        return Grant({ id: channel, scopes: [`${channel}:outreach:read`] }, { Available: unexpected },
            { FetchAsync: unexpected }, unexpected, unexpected, () => {}, () => active);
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
            for (const grant of grants) grant.rebind();
            await assert.rejects(x.search(original, "founders", 1));
        }
        for (const grant of grants) {
            await grant.restore();
            await grant.start();
            assert.equal(grant.phase, "ready");
            assert.equal(grant.workspace, id);
            assert.deepEqual(await grant.post(list), reply(list));
            assert.equal(calls.at(-1).id, id);
        }
        const binding = await x.session();
        assert.equal(await x.signIn(), binding);
        assert.deepEqual(await x.connections(binding), []);
        assert.equal(calls.at(-1).id, id);
        assert.equal(calls.at(-1).rpc.params.name, "smore_list_x_stored_connections");
        await assert.rejects(x.submit(binding, {}, () => true));
    }
    active = bridge.bind(null, "");
    version++;
    for (const grant of grants) {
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
    const members = ["ollie", "rufus", "tweety", "own-1"].map(id => ({
        id, dir: "/" + id, sessionId: "ses_" + id, ready: true, tools: id === "own-1" ? [] : [{ kind: "mcp", name: "smore" }],
    }));
    const signal = () => {
        const listeners = [];
        return { Connect(fn) { listeners.push(fn); }, fire(...args) { for (const fn of listeners) fn(...args); } };
    };
    const services = {
        Sessions: {
            Routed: () => ({ serverId: "local", directory: "/new" }),
            Open: () => [{ serverId: "remote", directory: "/remote" }, { serverId: "local", directory: "/leader" }],
            List: ({ server }) => [{ serverId: server, directory: "/existing" }, { serverId: server, directory: "/occupied" }],
            Changed: signal(), RoutedChanged: signal(),
        },
        Servers: { Current: () => "local", Changed: signal() },
        Server: {
            IsLocal: () => true, IsLive: () => true, CanWrite: () => true, Connected: signal(),
            async RequestAsync(method, path, body, { directory }) {
                if (method === "GET") {
                    assert.equal(path, "local:/api/mcp");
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
        team: { roster: { changed: signal(), team: () => ({ members }) } },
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
        const dirs = ["/leader", "/new", "/existing", ...members.map(m => m.dir)];
        assert.deepEqual([...registrations.keys()].sort(), dirs.sort());
        const config = registrations.get("/new");
        assert.match(config.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
        assert.doesNotMatch(JSON.stringify(config), /smd_|smcp_/);
        assert.equal(config.oauth, false);
        assert.equal(config.codemode, false);
        return config;
    }
    const first = await connect(workspace);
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
    assert.deepEqual(catalog.result.tools.map(tool => tool.name), ["lookup_people_search", "list_linkedin_campaigns"]);
    const routed = (name, id) => {
        const rpc = call(name);
        rpc.params._meta = { "ai.opencode/sessionID": id };
        return rpc;
    };
    for (const id of ["ses_leader", "ses_new", "ses_ollie", "ses_rufus", "ses_tweety"]) {
        const result = await (await send(first, routed("list_linkedin_campaigns", id))).json();
        assert.deepEqual(result, reply(history).json);
        assert.deepEqual(calls.at(-1), [workspace, history]);
    }
    for (const rpc of [routed("list_linkedin_campaigns", "ses_own-1"), routed("submit_reddit_outreach", "ses_new")]) {
        assert.ok((await (await send(first, rpc)).json()).error);
    }
    assert.equal(calls.length, 6);
    const second = await connect(other);
    assert.equal(children[0].killed, true);
    assert.notDeepEqual(first.headers, second.headers);
    await send(second, list);
    assert.equal(calls.at(-1)[0], other);
    bridge.bind(null, "");
    await next();
    assert.equal(registrations.size, 0);
    assert.ok(children.every(child => child.killed));
    assert.ok(writes.every(([, path, dir]) => path === endpoint && dir !== "/occupied" && dir !== "/remote"));
});

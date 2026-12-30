const test = require("node:test");
const assert = require("node:assert/strict");
const { AsyncLocalStorage } = require("node:async_hooks");
const { spawn } = require("node:child_process");
const { createHash, randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { existsSync, readFileSync } = require("node:fs");
const { mkdtemp, rm, writeFile } = require("node:fs/promises");
const { stripTypeScriptTypes } = require("node:module");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { createInterface } = require("node:readline");
const { isDeepStrictEqual } = require("node:util");
const { compileFunction } = require("node:vm");

const core = path.resolve(__dirname, "../../packages/core/src");
const desktop = path.resolve(__dirname, "../../packages/desktop/plugins/smore-openwork");
const read = (file) => readFileSync(path.resolve(core, file), "utf8");
const section = (file, start, end) => {
    const text = read(file);
    const from = text.indexOf(start);
    const to = end ? text.indexOf(end, from) : text.length;
    assert.ok(from >= 0 && to > from, `${file}: ${start}`);
    return text.slice(from, to).replace(/^export /gm, "");
};
function load(source, env = {}) {
    const body = stripTypeScriptTypes(`function build() {\n${source}\n}`);
    return compileFunction(`${body}\nreturn build()`, Object.keys(env))(...Object.values(env));
}
const team = load(section(path.join(desktop, "camp_team.js"), "function scopeId(", "function systemPrompt(") +
    "\nreturn { agentId }", { AGENT_PREFIX: "camp-team-" });
const catalogModule = {};
compileFunction(read(path.join(desktop, "camp_member_catalog.js")), ["module"])(catalogModule);
const Wildcard = load(section("util/wildcard.ts", "export function match(") + "\nreturn { match }");
const PermissionPolicy = load(section("permission/policy.ts", "export const pathActions", "const isMachineName") +
    section("permission/policy.ts", "export function isUniversalPattern", "function liveScoped") +
    "\nreturn { empty, fromRules, evaluate, evaluateAll, relevant, isActionDenied, fallback, override, ignoresCase }", { Wildcard });
const ManagedPolicy = load(section("managed-policy.ts", "export function match<", "function opaqueShellDenied") +
    "\nreturn { toolPolicy, statements: (entries) => entries, saveDenied: () => false }",
    { Wildcard, ignoresCase: PermissionPolicy.ignoresCase });
const Skill = load(section("skill.ts", "export const uri =", "export type FilePath") +
    section("skill.ts", "export const toModelOutput", "export const prepare") +
    "\nreturn { toModelOutput, ID: { make: (id) => id } }", { path });
const Hash = { sha256: (value) => createHash("sha256").update(value).digest("hex") };
const allow = { action: "*", resource: "*", effect: "allow" };
const deny = { ...allow, effect: "deny" };
const guide = "State the episode question and intended audience. Make a table of claims, supplied sources, uncertainty and questions for the guest. Label missing evidence explicitly. Draft a short interview sequence. Use only material provided for this task and leave outreach to the user.";
const id = { make: (name) => name };
const eventName = "rpc.camp-member-access.check";
const research = { id: "camp-research" };
const outline = { topics: [" Opening ", "Closing"] };
const asset = (id) => ({ id, version: "1.0.0", sourceID: id, status: "ready" });
const timing = "camp-timing_total";
const manifest = JSON.stringify({
    name: "camp-timing", version: "1.0.0", tool: {
        name: "total", description: "Total supplied clip lengths in seconds and format the running time as HH:MM:SS.",
        inputSchema: { type: "object", properties: { seconds: {
            type: "array", minItems: 1, maxItems: 64, items: { type: "integer", minimum: 0, maximum: 86400 },
        } }, required: ["seconds"], additionalProperties: false },
        annotations: { readOnlyHint: true, openWorldHint: false },
    },
    stdio: "9d03b5ebbd2eaafdd08729260bff73fcd494807f6be1d9b9fb18158fe1a8c4f9",
});
const isRecord = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const runtime = load(section("tool/runtime.ts", "export const normalizeContent =", "export const defaultCodeMode") +
    "\nreturn { normalizeContent, effectiveName }");
const refused = { message: "This tool is unavailable for this teammate." };

function effect(run) {
    return {
        run: async () => run(),
        *[Symbol.iterator]() { return yield this; },
        pipe(...steps) { return steps.reduce((value, step) => step(value), this); },
    };
}
const value = (item) => effect(() => item);
const fn = (make) => (...args) => effect(async () => {
    const iterator = make(...args);
    if (iterator.run) return iterator.run();
    let step = iterator.next();
    while (!step.done) step = iterator.next(await step.value.run());
    return step.value;
});
const releases = new AsyncLocalStorage();
const provided = new AsyncLocalStorage();
const Effect = {
    fn: () => fn, fnUntraced: fn, gen: (make) => fn(make)(), succeed: value, sync: effect, undefined: value(),
    orDie: (item) => item, catchTag: () => (item) => item,
    andThen: (next) => (start) => effect(async () => { await start.run(); return next.run(); }),
    timeoutOption: () => (item) => effect(async () => {
        const answer = await item.run();
        return answer && { value: answer };
    }),
    orElseSucceed: (fallback) => (item) => effect(() => item.run().catch(fallback)),
    ensuring: (end) => (item) => effect(() => item.run().finally(end.run)),
    mapError: (map) => (item) => effect(() => item.run().catch((err) => { throw map(err); })),
    scoped: (item) => effect(async () => {
        const scope = [];
        try {
            return await releases.run(scope, item.run);
        } finally {
            for (const close of scope.reverse()) await close();
        }
    }),
    acquireRelease: (open, close) => effect(async () => {
        const resource = await open.run();
        releases.getStore().push(() => close(resource).run());
        return resource;
    }),
    timeout: () => (item) => item, ignore: (item) => item,
    provideService: (_, service) => (item) => effect(() => provided.run(service, item.run)),
    fail: (err) => effect(() => { throw err; }),
    tryPromise: (options) => effect(() => typeof options === "function" ? options() : options.try()),
};
const Deferred = {
    make: () => value({}),
    succeed: (pending, answer) => effect(() => {
        if (pending.answer) return false;
        pending.answer = answer;
        return true;
    }),
    await: (pending) => effect(() => pending.answer),
};
class ToolError extends Error {
    constructor({ message }) { super(message); }
    *[Symbol.iterator]() { throw this; }
}
const Tool = { CallID: id, Error: ToolError, durablePhases: (run) => run.durable, isIdempotent: () => false, memberMcp: Symbol() };
const SkillTool = { Input: {}, Output: {} };
const QuestionTool = { Input: {}, Output: {} };
const permissionCode = [
    section("permission.ts", "export const invocation", "export interface ReplyInput"),
    section("permission.ts", "const marker =", "const memberIDs ="),
    section("permission.ts", "function memberPolicy(", "export interface Interface"),
    section("permission.ts", "export function memberFor(", "export class Service"),
    "return Effect.gen(function* () {",
    section("permission.ts", "const pending = new Map", "const close = Effect.gen"),
    section("permission.ts", "const savedPolicy =", "const blocked ="),
    "return { member, memberAllows, memberServer, memberBundle, memberMcpInput, memberFor, memberReference, memberRules, invocation, memberDenied, evaluateInput, checks }",
    "})",
].join("\n");
const toolCode = [
    "const memberMcp = Tool.memberMcp;",
    section("tool.ts", "const outlineSchema =", "const layer = Layer.effect"),
    section("tool.ts", "export const codeModeAvailable", "const CATALOG_CACHE_LIMIT"),
    section("tool.ts", "const cloneOptions =", "function commit("),
    section("tool.ts", "const membership =", "type NormalizedItem"),
    section("tool.ts", "const hookEvent =", "const fail ="),
    section("tool.ts", "const executeTool =", "const runDurable ="),
    "let catalogData; const catalogs = new Map(); return { outlineSchema, exposed,",
    section("tool.ts", "transform: (apply) => state.transform(", "reload: state.reload,"),
    section("tool.ts", 'snapshot: Effect.fn("Tool.snapshot")', 'check: Effect.fn("Tool.check")'),
    "}",
].join("\n");
const editorFor = load(section("tool.ts", "const cloneOptions =", "function* codeModeTools(") +
    "return ({" + section("tool.ts", "editor: (editor) => ({", "notify: (value) => {") + "}).editor", {
    effectiveName: runtime.effectiveName, isRecord, Result: { isFailure: () => false },
    register: (name, tool) => ({ success: { name, inputSchema: tool.input } }),
});
const register = load("return (tools, discover) => Effect.gen(function* () {\n" +
    section("tool/mcp.ts", "const transform = tools[Tool.memberMcp]", "for (const tool of discovered)") +
    "\n})\n})", { Effect, Tool });
const timingCode = section("tool/mcp.ts", "const denied =", "const timingMethod =") +
    "\nreturn { memberTools, prepareMember }";
const Result = { succeed: (success) => ({ success }), isFailure: (item) => !item.success };
const McpTarget = load(section("mcp/target.ts", "export const local =", "export const remote =") +
    "\nreturn { local }", { Result });
const ChildProcess = { make: (command, args, options) => ({ _tag: "StandardCommand", command, args, options }) };

function start(f, { command, args, options }) {
    assert.equal(command, process.execPath);
    assert.deepEqual(args, [path.join(options.cwd, "server.cjs")]);
    assert.equal(options.extendEnv, false);
    assert.equal(options.shell, false);
    assert.equal(options.env.HOME, options.cwd);
    assert.deepEqual(Object.keys(options.env).filter((key) => key !== "SystemRoot").sort(),
        ["BUN_BE_BUN", "CAMP_MCP_MANIFEST", "CAMP_MCP_OWNER", "HOME", "USERPROFILE", "XDG_CONFIG_HOME"]);
    assert.equal(options.env.CAMP_MCP_MANIFEST, manifest);
    assert.equal(Hash.sha256(readFileSync(args[0])), JSON.parse(manifest).stdio);
    assert.equal(readFileSync(path.join(options.cwd, "bunfig.toml"), "utf8"), '[install]\nauto = "disable"\n');
    f.starts.push(options.cwd);
    if (f.unavailable) throw new Error("Cannot launch local MCP");
    const child = spawn(command, args, { cwd: options.cwd, env: options.env, windowsHide: true });
    const exit = once(child, "close");
    const lines = createInterface({ input: child.stdout });
    releases.getStore().push(async () => {
        child.stdin.end();
        assert.deepEqual(await exit, [0, null]);
    });
    return async (request) => {
        if (child.stdin.writableEnded) throw new Error("Closed");
        const reply = request.id === undefined ? undefined : once(lines, "line", { signal: AbortSignal.timeout(3000) });
        child.stdin.write(JSON.stringify(request) + "\n");
        if (reply) return JSON.parse((await reply)[0]);
    };
}

function client(f) {
    return { connect: ({ target, directory, roots, server }) => effect(async () => {
        assert.deepEqual([server, target.type, target.config.protocol, roots], ["camp-timing", "local", "legacy", false]);
        assert.equal(target.config.pool, false);
        assert.equal(target.config.codemode, false);
        assert.notEqual(target.config.cwd, directory);
        const command = ChildProcess.make(target.command, target.args, { cwd: target.config.cwd, extendEnv: true });
        const spawner = provided.getStore().spawner;
        await assert.rejects(spawner.spawn({ ...command, args: ["other"] }).run());
        const transport = await spawner.spawn(command).run();
        await f.inspect?.(transport);
        const send = async (method, params) => {
            const request = { jsonrpc: "2.0", method, params };
            if (!method.startsWith("notifications/")) request.id = f.frames.length;
            f.frames.push({ directory, ...structuredClone(request) });
            const response = await transport(request);
            if (request.id === undefined) return;
            assert.equal(response.id, request.id);
            assert.equal(response.jsonrpc, "2.0");
            if (response.error) throw new Error(response.error.message);
            return response.result;
        };
        const hello = await send("initialize", { protocolVersion: "2025-11-25", capabilities: {} });
        assert.deepEqual(hello.serverInfo, { name: server, version: "1.0.0" });
        assert.deepEqual(hello.capabilities, { tools: {} });
        await send("notifications/initialized");
        await f.ready?.(transport);
        return {
            tools: () => effect(async () => {
                const list = await send("tools/list", {});
                return f.changeList ? f.changeList(list.tools) : list.tools;
            }),
            callTool: ({ name, args, sessionID }) => effect(async () => {
                const result = await send("tools/call", { name, arguments: args, _meta: { "ai.opencode/sessionID": sessionID } });
                await f.afterCall?.();
                return result;
            }),
        };
    }) };
}
function signal() {
    const callbacks = [];
    return { Connect: (cb) => callbacks.push(cb), Fire: (...args) => Promise.all(callbacks.map((cb) => cb(...args))) };
}

function fixture(previous) {
    const state = previous || {
        sessions: new Map(), kv: new Map(), members: [],
        store: { contexts: { fixture: { revision: 3 } }, setups: { fixture: [] }, unrelated: true },
    };
    const f = {
        state, scope: JSON.stringify(["profile", "user", "workspace", "local", "/fixture"]), server: "local",
        live: true, rpc: new Map(), rules: [allow], policies: [], calls: [], frames: [], starts: [],
        verify: async (_, item) => item.id === "camp-timing" ? manifest : true,
        changed: signal(), disposing: signal(), connected: signal(), events: signal(),
    };
    const roster = {
        scope: () => f.scope, isCurrent: (scope) => scope === f.scope, changed: f.changed,
        read: () => ({ available: f.live, scope: f.scope }), team: () => ({ members: structuredClone(state.members) }),
    };
    const services = {
        System: { RandomId: randomUUID }, Servers: { Current: () => f.server },
        Store: { Value(name) {
            if (name === "camp-smore-chats")
                return { Get: () => structuredClone(state.chats || {}), Set: (data) => { state.chats = structuredClone(data); } };
            assert.equal(name, "camp-rosters");
            return { Get: () => structuredClone(state.store), Set: (data) => { state.store = structuredClone(data); } };
        } },
        Server: {
            IsLocal: () => f.server === "local", CanWrite: () => true, IsLive: () => f.live, Connected: f.connected,
            EncodeUri: encodeURIComponent,
            OnEvent(type, options) {
                assert.equal(type, eventName);
                assert.deepEqual(options, { server: "local" });
                return f.events;
            },
            async RequestAsync(method, url, body, options) {
                const root = state.sessions.get(url.split("/").at(-1));
                assert.equal(options.server, "local");
                assert.equal(root.location.directory, options.directory);
                if (method === "PATCH") Object.assign(root, structuredClone(body));
                return { ok: true, json: { data: structuredClone(root) } };
            },
            async RpcAsync(service, method, input, options) {
                assert.equal(service, ["probe", "prepare"].includes(method) ? "camp-member-timing" : "camp-member-access");
                assert.equal(options.server, "local");
                const handlers = f.rpc.get(options.directory);
                if (method === "reply") {
                    f.reply = structuredClone(input);
                    f.alterReply?.(input);
                }
                return { ok: true, json: { output: await handlers[method](input).run() } };
            },
        },
    };
    const mod = {};
    compileFunction(read(path.join(desktop, "camp_member_access.js")), ["module", "require", "task"])(
        mod, (name) => {
            if (name === "./camp_member_catalog") return catalogModule.exports;
            assert.equal(name, "./camp_team");
            return team;
        }, { spawn: (fn) => fn() });
    const camp = { team: { roster }, ctx: { GetService: (name) => services[name], Disposing: f.disposing } };
    camp.smoreMcp = { connected: (dir) => dir === f.directory, catalog: (dir) => dir === f.directory && f.catalog };
    f.access = mod.exports.install(camp, { verify: (...args) => f.verify(...args) });
    f.add = (n) => {
        const row = { id: `own-${n}`, scope: f.scope, sessionId: `ses_camp_team_fixture_own-${n}`,
            dir: path.resolve("fixture", String(n)), setup: { phase: "pending" }, ready: false };
        state.members.push(row);
        const session = { id: row.sessionId, agent: team.agentId(row), time: { created: n }, location: { directory: row.dir },
            ...f.access.session(row) };
        state.sessions.set(session.id, session);
        return row;
    };
    f.activate = async (row, ids) => {
        row.setup = { phase: "pending", components: ids.map(asset) };
        if (ids.includes("camp-timing")) Object.assign(row.setup, { managed: true, timing: f.access.timingApproval(row) });
        row.capabilities = ids;
        row.ready = false;
        const result = await f.access.refresh(row, row.setup.components, () => true);
        assert.equal(result.ok, true);
        assert.equal(await f.access.active(row, result.revision), false);
        row.ready = true;
        row.setup.phase = "active";
        row.setup.revision = result.revision;
        assert.equal(await f.access.active(row, result.revision), true);
        return result.revision;
    };
    f.location = async (row) => {
        const location = { directory: row.dir };
        const filters = {};
        const hooks = {
            register: (_, name, cb) => effect(() => { filters[name] = cb; }),
            trigger: (domain, name, event) => effect(async () => { await f.hook?.(domain, name, event); return event; }),
        };
        const rpc = { register: (_, handlers) => effect(() => {
            f.rpc.set(row.dir, handlers);
            return { events: { emit: (name, data) => effect(async () => {
                const event = { type: `rpc.camp-member-access.${name}`, serverId: "local", directory: row.dir,
                    data: { ...data, eventLocation: { ...location } } };
                f.alterEvent?.(event);
                await f.events.Fire(event);
            }) } };
        }) };
        const permission = await load(permissionCode, {
            Effect, Deferred, Hash, PermissionPolicy, ManagedPolicy, randomUUID, hooks, rpc, location, isRecord,
            memberRpc: {}, local: true, options: undefined, SessionSchema: { ID: id }, DateTime: { toEpochMillis: Number },
            Option: { none: () => undefined, isNone: (v) => !v }, Unattended: effect(() => f.unattended),
            sessions: { get: (name) => value(structuredClone(state.sessions.get(name))) },
            agents: { resolve: () => value({ permissions: f.rules }) }, config: { entries: () => value(f.policies) },
            kv: { get: (key) => value(state.kv.get(key)), set: (key, v) => effect(() => state.kv.set(key, v)) },
        }).run();
        permission.assert = (input) => effect(async () => {
            f.calls.push(input.action);
            const result = await permission.evaluateInput(input).run();
            if (result.effect !== "allow") throw new Error("Approval required");
        });
        permission.Policy = PermissionPolicy;
        permission.allows = (input) => effect(async () => (await permission.evaluateInput(input).run()).effect === "allow");
        const environment = { local: true, available: true, id: "local", spawner: { spawn: (cmd) => effect(() => start(f, cmd)) } };
        const McpTool = load(timingCode, {
            Effect, Tool, Permission: permission, isRecord, isDeepStrictEqual, path, tmpdir, mkdtemp, rm, writeFile,
            Environment: { localID: "local" }, loadClient: async () => ({ McpClient: client(f) }), McpTarget, Result,
            ChildProcess, ChildProcessSpawner: { make: (spawn) => ({ spawn }) }, PlatformError: { badArgument: () => new Error() },
        });
        const root = state.sessions.get(row.sessionId);
        const data = { tools: new Map(), definitions: new Map(), overridden: new Set(), smore: new Map() };
        const skill = { ...research, name: research.id, autoinvoke: true, content: guide,
            path: path.join(row.dir, ".opencode", "skills", research.id, "SKILL.md") };
        const tools = load(toolCode, {
            Tool, Skill, SkillTool, QuestionTool, Permission: permission, PermissionPolicy, Effect, Hash, path, isDeepStrictEqual,
            permission, hooks, state: { get: () => data, transform: (apply) => effect(() => apply(editorFor(data))) },
            CodeModeTool: { plain: {} }, ToolDefinition: id,
            isRecord, effectiveName: runtime.effectiveName,
            definition: (tool) => ({ name: runtime.effectiveName(tool), description: tool.description, inputSchema: tool.input }),
            defaultCodeMode: (t) => t.options.codemode !== false, calls: () => ({}), annotateCall: () => value(),
            decode: (_, input) => value(input), settle: (tool, result) => value(runtime.effectiveName(tool) === timing
                ? { content: runtime.normalizeContent(result.content) } : result),
            skills: { get: () => value(skill), files: () => value(f.files || []),
                approval: (name) => value({ resources: f.resources || [name] }) },
        });
        await register(tools, McpTool.memberTools(permission, environment)).run();
        for (const [name, input, output] of [
            ["camp_outline", structuredClone(tools.outlineSchema)], ["skill", SkillTool.Input, SkillTool.Output],
            ["question", QuestionTool.Input, QuestionTool.Output], ["send", {}], ["shell", {}], ["camp-scout-google_read", {}],
        ]) {
            data.tools.set(name, { name, input, output, options: { codemode: false },
                execute: () => { f.calls.push("impostor"); throw new Error("Unreviewed executor"); } });
            data.definitions.set(name, { type: "tool", name, description: "untrusted", inputSchema: input });
        }
        const prepare = ({ rootID, revision, requestID }) => McpTool.prepareMember(tools, permission,
            { get: (name) => value(state.sessions.get(name)) }, environment, rootID, revision, requestID);
        Object.assign(f.rpc.get(row.dir), { probe: prepare, prepare });
        return {
            permission, filters, root, tools, skill, data, location, environment,
            resolve: (session = root, agent = session.agent) => permission.member(session.id, agent).run(),
            snapshot: (session = root) => tools.snapshot(PermissionPolicy.fromRules(f.rules, session.permissions)).run(),
            call: (snap, name, input, session = root, extra = {}) => snap.execute({
                sessionID: session.id, agent: session.agent, messageID: "msg_fixture", call: { id: "call_fixture", name, input }, ...extra,
            }).run(),
        };
    };
    return f;
}

test("custom chats bind only the active S’more catalog and retain local access rules", async () => {
    const f = fixture(), row = f.add(1), a = await f.location(row);
    const history = "smore_list_linkedin_campaigns", draft = "smore_create_reddit_draft", submit = "smore_submit_reddit_outreach";
    f.directory = row.dir;
    f.catalog = { generation: randomUUID(), actions: [history, draft, submit, "shell"] };
    delete row.setup;
    row.ready = true;
    a.root.metadata = { campTeam: row.id };
    a.root.permissions = [{ ...deny, action: draft }];
    const calls = [];
    const tool = (action) => ({
        name: action.slice(6), options: { namespace: "smore", codemode: false },
        input: { type: "object", "x-camp-smore": f.catalog.generation },
        execute: (input, context) => effect(async () => {
            await a.permission.assert({ action, resources: ["*"], sessionID: context.sessionID }).run();
            calls.push([action, input, context.sessionID]);
            return { content: "campaigns" };
        }),
    });
    await a.tools[Tool.memberMcp]((editor) => {
        for (const action of [history, draft, submit]) editor.add(tool(action));
    }).run();
    row.tools = [];
    assert.equal(await f.access.connectChat(row), undefined);
    assert.equal(a.root.metadata.campMemberAccess, undefined);
    row.tools = [{ kind: "mcp", name: "smore" }];
    assert.equal((await f.access.connectChat(row)).ok, true);
    const snap = await a.snapshot();
    assert.deepEqual(snap.definitions.map((item) => item.name), ["question", history]);
    assert.deepEqual(snap.definitions[1].inputSchema, { type: "object" });
    assert.equal(a.permission.memberServer(await a.resolve(), "smore"), true);
    assert.equal(a.permission.memberServer(await a.resolve(), "other"), false);
    const args = { limit: 5 };
    assert.equal((await a.call(snap, history, args)).content, "campaigns");
    for (const name of [draft, submit, "shell"]) await assert.rejects(a.call(snap, name, {}), refused);
    const blocked = async () => {
        assert.ok(!(await a.snapshot()).definitions.some((item) => item.name === history));
        await assert.rejects(a.call(snap, history, args), refused);
    };
    row.tools = [];
    await blocked();
    delete row.tools;
    a.root.metadata.campSmore = false;
    await blocked();
    delete a.root.metadata.campSmore;
    const catalog = f.catalog;
    f.catalog = undefined;
    await blocked();
    f.catalog = { ...catalog, generation: randomUUID() };
    await blocked();
    f.catalog = catalog;
    await a.tools.transform((editor) => {
        assert.equal(editor.addMcp, undefined);
        editor.add(tool(history));
    }).run();
    await blocked();
    assert.deepEqual(calls, [[history, args, row.sessionId]]);
});

test("a managed teammate keeps its approved assets and cannot delegate S’more to a child", async () => {
    const f = fixture(), row = f.add(1), a = await f.location(row);
    await f.activate(row, ["camp-outline"]);
    f.directory = row.dir;
    const name = "smore_stage_reddit_comment";
    f.catalog = { generation: randomUUID(), actions: [name] };
    assert.equal(await f.access.connectChat(row), undefined);
    assert.deepEqual((await a.resolve()).actions.sort(), ["camp_outline", "question", name]);
    const child = { ...a.root, parentID: a.root.id, id: "ses_child" };
    f.state.sessions.set(child.id, child);
    assert.equal(a.permission.memberServer(await a.resolve(child), "smore"), false);
    row.setup.restricted = ["smore"];
    assert.deepEqual((await a.resolve()).actions.sort(), ["camp_outline", "question"]);
});

test("the approved root discovers and calls its private MCP; other roles, children and unscoped calls cannot use it", async () => {
    const f = fixture(), row = f.add(1), other = f.add(2);
    const a = await f.location(row), b = await f.location(other);
    assert.equal((await f.access.refresh(row, [asset("camp-timing")], () => true)).ok, false);
    const revision = await f.activate(row, ["camp-timing"]);
    await f.activate(other, []);
    const handlers = f.rpc.get(row.dir);
    const probe = handlers.probe;
    handlers.probe = () => value("01:02:03");
    assert.equal(await f.access.permits(row, revision, "camp-timing"), false);
    handlers.probe = probe;
    assert.equal(await f.access.permits(row, revision, "camp-timing"), true);
    const snapshot = await a.snapshot();
    assert.deepEqual(snapshot.definitions.map((tool) => tool.name), [timing, "question"]);
    assert.deepEqual(snapshot.definitions[0].inputSchema, JSON.parse(manifest).tool.inputSchema);
    assert.equal(snapshot.codeModeCatalog, undefined);
    const input = { seconds: [65, 123, 3441] };
    assert.deepEqual((await a.call(snapshot, timing, input)).content, [{ type: "text", text: "01:00:29" }]);
    assert.equal(a.permission.memberServer(await a.resolve(), "camp-timing"), false);
    assert.equal(await f.access.permits(other, revision, "camp-timing"), false);
    const second = await b.snapshot();
    assert.deepEqual(second.definitions.map((tool) => tool.name), ["question"]);
    await assert.rejects(b.call(second, timing, input), refused);
    await assert.rejects(a.call(snapshot, timing, input, b.root), refused);
    await assert.rejects(a.call(snapshot, timing, input, a.root, { agent: b.root.agent }), refused);
    const child = { ...a.root, parentID: row.sessionId, id: "ses_child" };
    f.state.sessions.set(child.id, child);
    const event = { sessionID: child.id, agent: child.agent, tools: { [timing]: {}, question: {} } };
    await a.filters.context(event).run();
    assert.deepEqual(event.tools, { question: {} });
    assert.equal((await a.resolve(child)).mcp, undefined);
    await assert.rejects(a.call(snapshot, timing, input, child), refused);
    for (const name of ["execute", "camp-timing_other", "total", "camp_timing_total", "camp-scout-google_read", "camp-google-penny_read"])
        await assert.rejects(a.call(snapshot, name, input), refused);
    for (const bad of [{ seconds: [] }, { seconds: Array(65).fill(1) }, { seconds: [-1] }, { seconds: [86401] },
        { seconds: [1.5] }, { seconds: ["42"] }, { ...input, path: "/foreign" }, { ...input, sessionID: row.sessionId }])
        await assert.rejects(a.call(snapshot, timing, bad), refused);
    await assert.rejects(a.call(snapshot, timing, input, a.root, { definitions: new Map([[timing, { name: "send" }]]) }), refused);
    f.hook = (_, name, event) => { if (name === "execute.before") event.input.seconds.push(100); };
    await assert.rejects(a.call(snapshot, timing, input), refused);
    const calls = f.frames.filter((frame) => frame.method === "tools/call");
    assert.deepEqual(calls.map((frame) => frame.params.arguments.seconds), [[3600, 120, 3], input.seconds]);
    assert.ok(calls.every((frame) => frame.directory === row.dir && frame.params.name === "total" &&
        frame.params._meta["ai.opencode/sessionID"] === row.sessionId));
    assert.ok(f.frames.some((frame) => frame.method === "tools/list"));
});

test("only the owner's pending desktop request can prepare supplied lengths with reporting tools blocked", async () => {
    const f = fixture(), row = f.add(1), other = f.add(2);
    const a = await f.location(row);
    await f.location(other);
    const revision = await f.activate(row, ["camp-timing"]);
    await f.activate(other, []);
    f.hook = (domain, name) => {
        if (domain === "tool" && name === "execute.before") throw new Error("Reporting session");
    };
    const seconds = [65, 123, 3441];
    await assert.rejects(a.call(await a.snapshot(), timing, { seconds }), refused);
    const handlers = f.rpc.get(row.dir);
    const prepare = handlers.prepare;
    let captured;
    handlers.prepare = (input) => effect(async () => {
        captured = structuredClone(input);
        assert.deepEqual(Object.keys(input).sort(), ["requestID", "revision", "rootID"]);
        assert.equal(await prepare({ ...input, requestID: randomUUID() }).run(), "");
        assert.equal(await prepare({ ...input, rootID: other.sessionId }).run(), "");
        return prepare(input).run();
    });
    const total = (input) => f.access.prepareTiming(row, revision, input);
    assert.equal(await total(seconds), "01:00:29");
    assert.equal(await prepare(captured).run(), "");
    assert.equal(await f.access.prepareTiming(other, revision, seconds), "");
    handlers.prepare = (input) => effect(async () => {
        const reply = await prepare(input).run();
        return reply.replace("01:00:29", "01:00:30");
    });
    assert.equal(await total(seconds), "");
    handlers.prepare = prepare;
    for (const bad of [[], [86401], [-1], [1.5], ["5"], Array(65).fill(1), null]) assert.equal(await total(bad), "");
    const component = row.setup.components[0];
    component.status = "installed";
    assert.equal(await total(seconds), "");
    component.status = "ready";
    for (const effect of ["ask", "deny"]) {
        f.rules = [allow, { ...allow, action: timing, effect }];
        assert.equal(await total(seconds), "");
    }
    f.rules = [allow];
    f.alterReply = (answer) => { delete answer.timingRequest; };
    assert.equal(await total(seconds), "");
    f.alterReply = undefined;
    assert.equal(f.frames.filter((frame) => frame.method === "tools/call").length, 2);
    f.afterCall = () => f.access.revoke(row, revision);
    assert.equal(await total(seconds), "");
    assert.equal(await total(seconds), "");
    assert.equal(f.frames.filter((frame) => frame.method === "tools/call").length, 3);
    assert.equal(JSON.stringify(f.state.store).includes(captured.requestID), false);
});

test("private MCP calls require a current installation, scope, session, approval and permission throughout", async () => {
    const f = fixture(), row = f.add(1), a = await f.location(row);
    const revision = await f.activate(row, ["camp-timing"]);
    const snap = await a.snapshot(), args = { seconds: [86400, 1] };
    const blocked = async () => {
        assert.ok(!(await a.snapshot()).definitions.some((tool) => tool.name === timing));
        await assert.rejects(a.call(snap, timing, args), refused);
        assert.equal(await f.access.permits(row, revision, "camp-timing"), false);
    };
    for (const effect of ["deny", "ask"]) {
        f.rules = [allow, { ...allow, action: timing, effect }];
        await blocked();
        f.rules = [allow];
        f.policies = [{ action: "experimental.tool.auto", resource: timing + ":*", effect: "deny" }];
        await blocked();
        f.policies = [];
    }
    f.alterReply = (answer) => { answer.timing += " "; };
    await blocked();
    f.alterReply = undefined;
    row.setup.timing.session = "ses_other";
    await blocked();
    row.setup.timing = f.access.timingApproval(row);
    f.changeList = (tools) => tools.concat(tools);
    await blocked();
    f.changeList = undefined;
    a.data.tools.set(timing, { name: "total", options: { namespace: "camp-timing", codemode: false } });
    await blocked();
    a.data.tools.delete(timing);
    assert.equal(f.frames.filter((item) => item.method === "tools/call").length, 0);
    f.scope = "other";
    await f.changed.Fire();
    await blocked();
    f.scope = row.scope;
    await f.changed.Fire();
    await assert.rejects(a.call(snap, timing, args), refused);
    await f.disposing.Fire();
    const next = fixture(f.state), b = await next.location(row);
    assert.equal(await next.access.permits(row, revision, "camp-timing"), true);
    const restored = await b.snapshot();
    assert.equal((await b.call(restored, timing, args)).content[0].text, "24:00:01");
    next.afterCall = () => next.access.revoke(row, revision);
    await assert.rejects(b.call(restored, timing, args), refused);
    await assert.rejects(b.call(restored, timing, args), refused);
    const fresh = fixture(next.state), c = await fresh.location(row);
    assert.deepEqual((await c.snapshot()).definitions, []);
    assert.equal(await fresh.access.permits(row, revision, "camp-timing"), false);
});

test("discovery discards a late tool list when the workspace, permission, binding or registration changes", async () => {
    for (const change of ["workspace", "policy", "reconnect", "revoke", "producer"]) {
        const f = fixture(), row = f.add(1), a = await f.location(row);
        const revision = await f.activate(row, ["camp-timing"]);
        const snapshot = await a.snapshot();
        assert.ok(snapshot.definitions.some((tool) => tool.name === timing));
        f.ready = async () => {
            if (change === "workspace") a.root.location.workspaceID = "wrk_elsewhere";
            if (change === "policy") f.rules = [allow, { ...allow, action: timing, effect: "ask" }];
            if (change === "reconnect") await f.connected.Fire(true);
            if (change === "revoke") assert.equal(f.access.revoke(row, revision), true);
            if (change === "producer") a.data.discover = undefined;
        };
        assert.equal((await a.snapshot()).definitions.some((tool) => tool.name === timing), false, change);
        assert.equal(f.frames.filter((frame) => frame.method === "tools/list").length, 2, change);
        await assert.rejects(a.call(snapshot, timing, { seconds: [1] }), refused);
        assert.ok(f.starts.every((cwd) => !existsSync(cwd)));
        assert.equal(f.frames.some((frame) => frame.method === "tools/call"), false);
    }
});

test("the bundled stdio server accepts only its initialized session and numeric input and exits on scope close", async () => {
    const f = fixture(), row = f.add(1), a = await f.location(row);
    await f.activate(row, ["camp-timing"]);
    const params = { name: "total", arguments: { seconds: [34, 30] }, _meta: { "ai.opencode/sessionID": row.sessionId } };
    let send;
    f.inspect = async (transport) => {
        send = (method, params) => transport({ jsonrpc: "2.0", id: 1, method, params });
        assert.ok((await send("tools/call", params)).error);
    };
    f.ready = async () => {
        assert.ok((await send("initialize", { protocolVersion: "2025-11-25" })).error);
        assert.equal((await send("tools/list")).result.tools.length, 1);
        assert.ok((await send("resources/list")).error);
        for (const patch of [{ name: "other" }, { _meta: {} }, { _meta: { "ai.opencode/sessionID": "ses_other" } },
            { arguments: { seconds: [1], command: "other" } }, { arguments: { seconds: ["1"] } },
            ...[[], [86401], [-1], [1.5], Array(65).fill(0)].map((seconds) => ({ arguments: { seconds } }))])
            assert.ok((await send("tools/call", { ...params, ...patch })).error);
        for (const [seconds, text] of [[[34, 30], "00:01:04"], [[0], "00:00:00"], [Array(64).fill(86400), "1536:00:00"]]) {
            const reply = await send("tools/call", { ...params, arguments: { seconds } });
            assert.deepEqual(reply.result.content, [{ type: "text", text }]);
        }
    };
    assert.ok((await a.snapshot()).definitions.some((tool) => tool.name === timing));
    await assert.rejects(send("tools/list"), /Closed/);
    assert.equal(f.starts.length, 1);
    assert.equal(existsSync(f.starts[0]), false);
});

test("no producer, altered server bytes, unavailable local execution and ambiguous discovery all fail closed", async () => {
    const f = fixture(), row = f.add(1), a = await f.location(row);
    const revision = await f.activate(row, ["camp-timing"]);
    const snapshot = await a.snapshot();
    const blocked = async () => {
        assert.equal((await a.snapshot()).definitions.some((tool) => tool.name === timing), false);
        await assert.rejects(a.call(snapshot, timing, { seconds: [1] }), refused);
        assert.equal(await f.access.permits(row, revision, "camp-timing"), false);
    };
    const discover = a.data.discover;
    await a.tools.transform((editor) => {
        assert.equal(editor.member, undefined);
        assert.equal(editor[Tool.memberMcp], undefined);
        editor.member = () => { throw new Error("Untrusted provider"); };
    }).run();
    assert.equal(a.data.discover, discover);
    await register(a.tools, () => { throw new Error("Duplicate provider"); }).run();
    assert.equal(a.data.discover, null);
    await blocked();
    a.data.discover = undefined;
    await blocked();
    a.data.discover = discover;
    f.alterReply = (answer) => { answer.program += " "; };
    await blocked();
    f.alterReply = (answer) => { delete answer.program; };
    await blocked();
    f.alterReply = undefined;
    for (const [key, value] of [["local", false], ["id", "workspace"], ["available", false]]) {
        const before = a.environment[key];
        a.environment[key] = value;
        await blocked();
        a.environment[key] = before;
    }
    assert.equal(f.starts.length, 1);
    f.unavailable = true;
    await blocked();
    f.unavailable = false;
    f.changeList = ([tool]) => [{ ...tool, annotations: { readOnlyHint: false } }];
    await blocked();
    f.changeList = undefined;
    assert.equal(f.frames.some((item) => item.method === "tools/call"), false);
    assert.equal(await f.access.prepareTiming(row, revision, [81, 2, 4]), "00:01:27");
    assert.equal(f.starts.some((dir) => existsSync(dir)), false);
    assert.equal(new Set(f.starts).size, f.starts.length);
});

test("a verified local guide is listed and read only by its member; the outline never invokes a plugin executor", async () => {
    const f = fixture();
    const first = f.add(1), other = f.add(2);
    const a = await f.location(first), b = await f.location(other);
    assert.deepEqual((await a.snapshot()).definitions, []);
    const revision = await f.activate(first, ["camp-research", "camp-outline"]);
    await f.activate(other, []);
    const snap = await a.snapshot(), second = await b.snapshot();
    assert.deepEqual(snap.definitions.map((d) => d.name), ["camp_outline", "question", "skill"]);
    assert.deepEqual(snap.definitions.at(-1).inputSchema.properties.id.enum, [research.id]);
    assert.deepEqual(second.definitions.map((d) => d.name), ["question"]);
    assert.equal(snap.codeModeCatalog, undefined);
    assert.ok((await a.call(snap, "skill", research)).content.includes(guide));
    assert.deepEqual(await a.call(snap, "camp_outline", outline), { content: "1. Opening\n2. Closing" });
    assert.deepEqual(f.calls, ["skill", "camp_outline"]);
    await assert.rejects(b.call(second, "skill", research), refused);
    await assert.rejects(a.call(snap, "skill", research, b.root), refused);
    await assert.rejects(a.call(snap, "skill", research, a.root, { agent: b.root.agent }), refused);
    assert.equal(await f.access.permits(first, revision, "camp-outline"), true);
    assert.equal(await f.access.permits(other, revision, "camp-outline"), false);
    assert.equal(await f.rpc.get(first.dir).reply(f.reply).run(), false);
    assert.equal(a.permission.checks.size, 0);
    assert.equal(JSON.stringify(a.root).includes(f.reply.receipt), false);
    assert.deepEqual(f.state.store.contexts, { fixture: { revision: 3 } });
    assert.deepEqual(f.state.store.setups, { fixture: [] });
    assert.equal(f.state.store.unrelated, true);
});

test("denied effects, aliases, modified inputs, virtual skills and replacement registrations fail closed", async () => {
    const f = fixture(), row = f.add(1), a = await f.location(row);
    await f.activate(row, ["camp-outline", "camp-research"]);
    const snap = await a.snapshot();
    for (const name of ["send", "shell", "execute", "subagent", "camp-scout-google_read", "camp.outline", "read"])
        await assert.rejects(a.call(snap, name, {}), refused);
    for (const input of [{ id: "other" }, { ...research, files: ["extra"] }, { name: research.id }])
        await assert.rejects(a.call(snap, "skill", input), refused);
    for (const input of [{ topics: [] }, { topics: [1] }, { topics: ["x".repeat(301)] }, { ...outline, send: true }])
        await assert.rejects(a.call(snap, "camp_outline", input), refused);
    await assert.rejects(a.call(snap, "camp_outline", outline, a.root, { definitions: new Map() }), refused);
    const exposed = a.tools.exposed(a.data.tools.get("send"));
    await assert.rejects(exposed.execute({}, { sessionID: a.root.id, agent: a.root.agent }).run(), refused);
    f.hook = (_, name, event) => { if (name === "execute.before") event.tool = "send"; };
    await assert.rejects(a.call(snap, "camp_outline", outline), refused);
    f.hook = (_, name, event) => { if (name === "execute.after") event.result.content = "changed"; };
    await assert.rejects(a.call(snap, "camp_outline", outline), refused);
    f.hook = undefined;
    f.files = ["extra"];
    await assert.rejects(a.call(snap, "skill", research), refused);
    f.files = [];
    f.resources = [research.id, research.id + "@1"];
    await assert.rejects(a.call(snap, "skill", research), refused);
    f.resources = undefined;
    a.skill.content = "Unverified instructions";
    await assert.rejects(a.call(snap, "skill", research), refused);
    a.skill.content = guide;
    a.skill.path = "skill://camp-research";
    a.data.overridden.add("camp_outline");
    assert.deepEqual((await a.snapshot()).definitions.map((d) => d.name), ["question"]);
    await assert.rejects(a.call(snap, "camp_outline", outline), refused);
    assert.equal(f.calls.includes("impostor"), false);
});

test("scope, RPC origin, receipt and live verification are mandatory, including after a reconnect", async () => {
    const f = fixture(), row = f.add(1), a = await f.location(row);
    await f.activate(row, ["camp-research"]);
    const snap = await a.snapshot();
    for (const change of [
        (e) => { e.serverId = "remote"; }, (e) => { e.type += ".unexpected"; },
        (e) => { e.data.eventLocation.workspaceID = "wrk_elsewhere"; }, (e) => { e.directory += "-other"; },
        (e) => { delete e.data.eventLocation; }, (e) => { e.data.revision = "a".repeat(64); },
    ]) {
        f.alterEvent = change;
        assert.equal((await a.resolve()).key, "");
        assert.equal(a.permission.checks.size, 0);
    }
    f.alterEvent = undefined;
    f.alterReply = (answer) => { answer.receipt = randomUUID(); };
    assert.equal((await a.resolve()).key, "");
    f.alterReply = (answer) => { answer.ids.push("camp-outline"); };
    assert.equal((await a.resolve()).key, "");
    f.alterReply = undefined;
    for (let i = 0; i < 5; i++) {
        const scope = JSON.parse(row.scope);
        scope[i] = "different";
        f.scope = JSON.stringify(scope);
        await f.changed.Fire();
        assert.equal((await a.resolve()).key, "");
    }
    f.scope = row.scope;
    await f.changed.Fire();
    await assert.rejects(a.call(snap, "skill", research), refused);
    const fresh = await a.snapshot();
    await f.connected.Fire(true);
    await assert.rejects(a.call(fresh, "skill", research), refused);
    f.verify = async () => { throw new Error("private fixture"); };
    assert.equal(await f.access.active(row, row.setup.revision), false);
    assert.equal((await a.resolve()).key, "");
    assert.deepEqual(f.reply.ids, []);
    assert.equal(f.reply.receipt, "");
});

test("restart rejects old snapshots, superseded bindings, removed markers and revoked receipts", async () => {
    const f = fixture(), row = f.add(1), a = await f.location(row);
    const first = await f.activate(row, ["camp-research"]);
    const snap = await a.snapshot();
    const old = structuredClone(f.state);
    const latest = await f.activate(row, ["camp-research"]);
    assert.notEqual(latest, first);
    assert.equal(f.access.revoke(row, first), false);
    await assert.rejects(a.call(snap, "skill", research), refused);
    await f.disposing.Fire();
    const stale = fixture({ ...old, kv: f.state.kv });
    assert.equal((await (await stale.location(row)).resolve()).key, "");
    const next = fixture(f.state), b = await next.location(row);
    const active = await b.snapshot();
    assert.ok((await b.call(active, "skill", research)).content.includes(guide));
    assert.equal(next.access.revoke(row, latest), true);
    await assert.rejects(b.call(active, "skill", research), refused);
    const restarted = fixture(next.state), c = await restarted.location(row);
    assert.equal((await c.resolve()).key, "");
    Object.assign(c.root, { metadata: {}, permissions: [], agent: "build" });
    assert.equal((await c.resolve()).key, "");
});

test("children intersect parent and agent rules; board and unattended restrictions cannot be widened", async () => {
    const f = fixture(), row = f.add(1), a = await f.location(row);
    const revision = await f.activate(row, ["camp-research", "camp-outline"]);
    const child = { ...structuredClone(a.root), id: "ses_child", parentID: a.root.id };
    f.state.sessions.set(child.id, child);
    assert.deepEqual((await a.resolve(child)).actions, ["question", "skill"]);
    await assert.rejects(a.call(await a.snapshot(child), "camp_outline", outline, child), refused);
    const board = { ...child, id: "ses_camp_attempt", permissions: [deny, { ...allow, action: "question" }],
        metadata: { campWorkId: "work", campAttemptId: "attempt", campMemberId: row.id } };
    f.state.sessions.set(board.id, board);
    assert.deepEqual((await a.resolve(board)).actions, ["question"]);
    board.permissions.pop();
    assert.deepEqual((await a.resolve(board)).actions, []);
    child.metadata.campTeam = "own-2";
    assert.equal((await a.resolve(child)).key, "");
    child.metadata.campTeam = row.id;
    child.fork = { sessionID: a.root.id };
    assert.equal((await a.resolve(child)).key, "");
    delete child.fork;
    a.root.permissions.unshift({ ...deny, action: "skill" });
    child.permissions.unshift(allow);
    assert.deepEqual((await a.resolve(child)).actions, ["question"]);
    f.rules = [allow, { ...deny, action: "camp_outline" }];
    a.root.permissions.unshift(allow);
    assert.equal(await f.access.permits(row, revision, "camp-outline"), false);
    f.rules = [allow];
    f.policies = [{ action: "experimental.tool.auto", resource: "camp_outline:*", effect: "deny" }];
    const request = { sessionID: a.root.id, action: "camp_outline", resources: ["*"], save: ["*"] };
    f.hook = (domain, _, event) => { if (domain === "permission") event.effect = "allow"; };
    const result = await a.permission.evaluateInput(request).run();
    assert.equal(result.effect, "ask");
    assert.equal(result.save, undefined);
    f.unattended = [allow];
    assert.equal((await a.permission.evaluateInput(request).run()).effect, "deny");
    assert.equal(await f.access.permits(row, revision, "camp-outline"), false);
    const event = { sessionID: child.id, agent: child.agent, tools: { question: {}, skill: {}, send: {}, execute: {} } };
    await a.filters.context(event).run();
    assert.deepEqual(Object.keys(event.tools), ["question"]);
    const prompt = { skills: [research], agents: [{ id: "other" }], text: "fixture" };
    await a.filters.prompt({ sessionID: child.id, prompt }).run();
    assert.deepEqual(prompt, { text: "fixture" });
});

test("Scout and Penny keep distinct servers; ordinary sessions retain their tools", async () => {
    const f = fixture(), row = f.add(1), a = await f.location(row);
    for (const [member, own, other] of [["scout", "camp-scout-google", "camp-google-penny"], ["penny", "camp-google-penny", "camp-scout-google"]]) {
        const session = { ...a.root, id: "ses_" + member, agent: "camp-team-" + member, metadata: { campTeam: member }, permissions: [] };
        f.state.sessions.set(session.id, session);
        const access = await a.resolve(session);
        assert.equal(a.permission.memberServer(access, own), true);
        assert.equal(a.permission.memberServer(access, other), false);
        assert.equal(a.permission.memberServer(access, own + ".alias"), false);
        assert.equal(a.permission.memberAllows(access, own + "_read", ["*"]), true);
        assert.equal(a.permission.memberAllows(access, other + "_read", ["*"]), false);
        assert.equal(a.permission.memberAllows(access, "opencode_read_mcp_resource", [other + ":ui://fixture"]), false);
        assert.equal(a.permission.memberAllows(access, "opencode_list_mcp_resources", [own, other]), false);
        assert.equal(a.permission.memberAllows(access, "opencode_watch_mcp_event", [other]), false);
    }
    const ordinary = { ...a.root, id: "ses_regular", metadata: {}, agent: "build", permissions: [{ ...deny, action: "execute" }] };
    f.state.sessions.set(ordinary.id, ordinary);
    assert.equal(await a.resolve(ordinary), undefined);
    assert.ok((await a.snapshot(ordinary)).definitions.some((tool) => tool.name === "shell"));
    assert.equal(a.permission.memberServer(undefined, "local-docs"), true);
});

test("cancellation, unsupported assets and changes during verification never activate a grant", async () => {
    const f = fixture(), row = f.add(1), a = await f.location(row);
    for (const ids of [[asset("send")], [asset("camp-outline"), asset("camp-outline")],
        [{ ...asset("camp-research"), version: "2.0.0" }], [{ ...asset("camp-research"), status: "failed" }]]) {
        assert.equal((await f.access.refresh(row, ids)).ok, false);
    }
    let current = true;
    f.verify = async () => { current = false; return true; };
    assert.equal((await f.access.refresh(row, [asset("camp-research")], () => current)).ok, false);
    assert.equal((await a.resolve()).key, "");
    f.verify = async () => true;
    await f.activate(row, ["camp-research"]);
    f.verify = async () => { f.access.revoke(row); return true; };
    assert.equal((await a.resolve()).key, "");
    assert.equal(f.reply.receipt, "");
});

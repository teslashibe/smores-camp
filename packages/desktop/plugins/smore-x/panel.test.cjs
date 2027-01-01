const assert = require("node:assert");
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const Module = require("node:module");
const { existsSync } = require("node:fs");
const { dirname, resolve } = require("node:path");
const { fileURLToPath, pathToFileURL } = require("node:url");

const hooks = typeof Module.registerHooks === "function" && typeof Bun === "undefined" ? Module.registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "@opencode/plugin" || specifier === "@opencode/ui") {
            return { url: `data:text/javascript,${encodeURIComponent(
                specifier === "@opencode/plugin"
                    ? "export default { defineWindow: (fn) => fn };"
                    : "export default new Proxy({}, { get: (_, kind) => (props, ...children) => ({ kind, props, children }) });"
            )}`, shortCircuit: true };
        }
        if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
            const candidate = resolve(dirname(fileURLToPath(context.parentURL)), specifier + ".ts");
            if (existsSync(candidate)) return { url: pathToFileURL(candidate).href, shortCircuit: true };
        }
        return nextResolve(specifier, context);
    },
}) : { deregister() {} };

if (typeof Bun !== "undefined") {
    const { mock } = require("bun:test");
    mock.module("@opencode/plugin", () => ({ default: { defineWindow: (fn) => fn } }));
    mock.module("@opencode/ui", () => ({ default: new Proxy({}, { get: (_, kind) => (props, ...children) => ({ kind, props, children }) }) }));
}

function signal() {
    const listeners = new Set();
    let version = 0;
    return {
        Version: () => version,
        Connect(fn) { listeners.add(fn); return { Disconnect: () => listeners.delete(fn) }; },
        Fire(...args) { version++; for (const fn of [...listeners]) fn(...args); },
    };
}

const post = "https://x.com/someone/status/1234567890123456789";
const queueFile = JSON.stringify({
    schemaVersion: 1, channel: "x", delivery: "direct", campaign: "Maps", updatedAt: "2026-12-30T00:00:00.000Z", model: "prose-1",
    items: [{
        id: "1234567890123456789", name: "Someone", handle: "@someone", postUrl: post, postDate: "2026-12-30T10:00:00.000Z",
        topic: "Offline maps", originalPost: "Any good offline maps for trail planning?", matchReason: "Maps · offline maps",
        mode: "reply", status: "pending", originalReply: "", replyText: "", originalDm: "", dmText: "", notes: "",
    }],
});
const listsFile = JSON.stringify({ schemaVersion: 1, lists: [
    { id: "list-1", name: "Maps", queries: ["offline maps", "trail planning"], cadence: "hourly", lastTickedAt: "2026-12-30T23:00:00.000Z" },
] });
const workspaceId = "01234567-89ab-4def-8123-456789abcdef";
const sender = { handle: "@tweety_camp", connectionId: "x-1", accountId: "acc-1", userId: "42", sentRepliesCount: 3 };

function fixture({ senders = [], account = "" } = {}) {
    const providers = new Map();
    const writes = [];
    const files = { ".opencode/outreach-queue.json": queueFile, ".opencode/outreach-lists.json": listsFile };
    const host = { Get: () => null, Changed: signal(), Generation: () => 1 };
    const services = {
        App: { PluginOptions: () => ({ campSharedLogin: true }) },
        Layout: { OpenPanel() {}, TogglePanel() {}, PanelState: () => "visible" },
        Server: { IsLocal: () => true },
        Sessions: { Routed: () => ({ id: "ses_one", serverId: "local", directory: "/one" }), RoutedChanged: signal(), Get: () => undefined },
        Contracts: {
            Provide(id, value) { providers.set(id, value); return { Withdraw() { providers.delete(id); } }; },
            Use(name) {
                if (name === "camp.teammates") return { Get: () => ({ register: () => "handle", unregister() {}, setBadge() {}, setSetup() { return true; } }), Changed: signal(), Generation: () => 1 };
                if (name === "camp.ollie.mcp") return host;
                throw new Error("Unexpected contract " + name);
            },
        },
        System: { RandomId: randomUUID, OpenExternal() {}, CopyText() {} },
        Store: {
            Memory(_k, v) { let cur = v; return { Get: () => cur, Set(n) { cur = n; }, Changed: signal() }; },
            Value(_k, v) { let cur = v; return { Get: () => cur, Set(n) { cur = n; }, Changed: signal() }; },
            SessionValue(_k, v) { let cur = v; return { Get: () => cur, Set(_s, n) { cur = n; } }; },
        },
        Dialog: { ConfirmAsync: async () => true, PromptAsync: async () => "" },
        Workspace: {
            ReadFileAsync: async (path) => ({ text: files[path] ?? "" }),
            WriteFileAsync: async (path, text) => { writes.push([path, text]); files[path] = text; return { ok: true }; },
            StatAsync: async (path) => ({ exists: path in files }),
            WatchPath: () => ({ Changed: signal(), Close() {} })
        },
        Audio: {}, Menu: {},
    };
    const ctx = {
        GetService: (name) => services[name],
        CreateSignal: signal,
        CreateEditor: () => { const Changed = signal(); let text = ""; return {
            Changed, KeyPressed: signal(), Text: () => text, SetText(next) { text = next; Changed.Fire(); },
            Blur() {}, Focus() {}, SelectAll() {}, Insert() {}, Version: () => 0 }; },
        AddPanel() {}, AddSlot() {}, AddCommand() {}, AddDialog() {}, Disposing: signal(),
    };
    const api = {
        accountChanged: signal(),
        session: async () => account,
        connections: async () => senders,
        signIn: async () => "",
        signOut: async () => {},
        cancel() {},
        shared: () => true,
        workspace: () => ({ id: workspaceId, name: "Acme" }),
        openAccount: () => true,
        search: async () => ({ output: { data: { tweets: [] } } }),
    };
    return { ctx, api, providers, writes, host };
}

async function settle() {
    for (let i = 0; i < 12; i++) await new Promise(setImmediate);
}

const previousTask = global.task;
global.task = { spawn: (fn) => Promise.resolve().then(fn), defer: (fn) => Promise.resolve().then(fn), wait: async () => {}, delay: () => ({ cancel() {} }) };

function drawn(env, width, height) {
    const view = { dark: false, Memo: (_key, _version, build) => build() };
    const flatten = (tree) => !tree || typeof tree !== "object" ? [] : Array.isArray(tree) ? tree.flatMap(flatten) : [tree, ...flatten(tree.children)];
    return flatten(renderPanel(view, env, { sessionId: "ses_one", directory: "/one", active: true, width, height, placement: "side" }));
}

let renderPanel;
let setup;
let tokens;

test("the X panel draws the sign-in page, counted tabs, a split Outbox, search and a workspace card from the shared field guide", async () => {
    ({ setup } = await import("./init.ts"));
    ({ renderPanel } = await import("./panel.ts"));
    ({ tokens } = await import("./tokens.ts"));
    const f = fixture();
    const env = setup(f.ctx, f.api);
    await settle();

    const gate = drawn(env, 460, 720);
    assert.match(JSON.stringify(gate), /Sign in to S’more/);
    assert.ok(gate.some((node) => node.props?.fill === tokens.cream));
    assert.ok(gate.some((node) => node.props?.key === "signIn"));

    env.state.signedIn = true;
    env.state.senders = [sender];
    env.state.sender = sender;
    const dashboard = JSON.stringify(drawn(env, 460, 720));
    assert.match(dashboard, /"Dashboard"/);
    assert.match(dashboard, /1 draft ready to review/);
    assert.doesNotMatch(dashboard, /"Acme"/);

    env.tab("Outbox");
    const narrow = drawn(env, 460, 720);
    assert.ok(narrow.some((node) => node.props?.key === "tab-Outbox" && node.props?.label === "Outbox (1)"));
    assert.ok(narrow.some((node) => node.props?.key === "tab-New" && node.props?.label === "New (1)"));
    assert.ok(narrow.some((node) => node.props?.key === "search" && node.props?.label === "Search posts or replies"));
    assert.ok(!narrow.some((node) => node.props?.w === tokens.panel.listWidth));

    const wide = drawn(env, 864, 720);
    assert.ok(wide.some((node) => node.props?.w === tokens.panel.listWidth));
    assert.ok(wide.some((node) => node.props?.key === "detail:1234567890123456789"));
    assert.ok(wide.some((node) => node.props?.key === "copy-draft"));

    env.tab("Settings");
    const settings = drawn(env, 460, 720);
    assert.match(JSON.stringify(settings), /"Acme"/);
    assert.ok(settings.some((node) => node.props?.key === "workspace"));
    assert.ok(settings.some((node) => node.props?.key === "workspace" && node.props?.text === "Switch workspace"));
    assert.ok(!settings.some((node) => node.props?.key === "sign-out"));
    assert.ok(settings.some((node) => node.props?.key === "save-settings"));

    env.tab("Lists");
    const lists = drawn(env, 864, 720);
    assert.ok(lists.some((node) => node.props?.key === "list:list-1"));
    assert.ok(lists.some((node) => node.props?.key === "auto-tick"));
    assert.ok(lists.some((node) => node.props?.key === "detail:list-1"));
    env.toggleSheet();
    assert.ok(drawn(env, 864, 720).some((node) => node.props?.key === "list-setup"));
    env.toggleSheet();
    env.chooseList("list-1");
    assert.ok(drawn(env, 390, 600).some((node) => node.props?.key === "detail:list-1"));

    env.tab("Outbox");
    env.editors.search.SetText("nothing matches");
    assert.ok(drawn(env, 460, 720).some((node) => node.props?.key === "empty"));
    env.editors.search.SetText("");
    env.select("1234567890123456789");
    assert.ok(drawn(env, 390, 600).some((node) => node.props?.key === "back"));

    const allowed = new Set([12, 13, 14, 16, 20, 30, 32]);
    for (const width of [390, 460, 864]) {
        for (const node of drawn(env, width, 720)) {
            for (const [key, value] of Object.entries(node.props ?? {})) {
                if (typeof value === "string" && ["fill", "color", "border", "hover"].includes(key)) assert.match(value, /^#/, `${key} ${value}`);
                if (key === "size" && typeof value === "number") assert.ok(allowed.has(value), `size ${value}`);
                if (key === "radius" && typeof value === "number") assert.ok(Object.values(tokens.radius).includes(value) || [1, 12, 16].includes(value), `radius ${value}`);
            }
        }
    }
    f.ctx.Disposing.Fire();
});

test("a chat stages a reply through the smore-x.tweety relay without sending anything", async () => {
    const { setup } = await import("./init.ts");
    const f = fixture({ senders: [sender], account: "camp:" + JSON.stringify(["profile-1", workspaceId, 1, "gen-x"]) });
    const env = setup(f.ctx, f.api);
    await settle();
    assert.equal(env.state.signedIn, true);
    const relay = f.providers.get("smore-x.tweety");
    assert.ok(relay, "relay contract provided");
    assert.equal(relay.workspaceId, workspaceId);
    assert.equal(relay.profile, "profile-1");
    const host = f.host;
    host.Get = () => ({ session: () => "ses_camp_team_tweety", take: () => ({ workspaceId, directory: "/tweety", sessionId: "ses_camp_team_tweety",
        method: "tools/call", params: { name: "tweety_stage_reply", arguments: { id: post, reply: "Paper maps never run out of battery.", notes: "Honest" } } }) });

    const listId = randomUUID();
    host.Get = () => ({ session: () => "ses_camp_team_tweety", take: () => ({ workspaceId, directory: "/tweety", sessionId: "ses_camp_team_tweety", method: "tools/list", params: {} }) });
    assert.equal(relay.request(listId), true);
    await settle();
    assert.deepEqual(JSON.parse(relay.take(listId)).value.map((tool) => tool.name).sort(),
        ["tweety_check_replies", "tweety_list_posts", "tweety_refresh_lists", "tweety_stage_reply"]);

    host.Get = () => ({ session: () => "ses_camp_team_tweety", take: () => ({ workspaceId, directory: "/tweety", sessionId: "ses_camp_team_tweety",
        method: "tools/call", params: { name: "tweety_stage_reply", arguments: { id: post, reply: "Paper maps never run out of battery.", notes: "Honest" } } }) });
    const staged = randomUUID();
    assert.equal(relay.request(staged), true);
    await settle();
    assert.deepEqual(JSON.parse(relay.take(staged)), { ok: true, value: { staged: true, id: "1234567890123456789", mode: "reply", status: "pending" } });
    const item = env.state.queue.items[0];
    assert.equal(item.replyText, "Paper maps never run out of battery.");
    assert.equal(item.notes, "Honest");
    assert.equal(item.status, "pending");
    assert.equal(item.send, undefined);
    assert.ok(f.writes.some(([path, text]) => path === ".opencode/outreach-queue.json" && text.includes("Paper maps never run out of battery.")));

    host.Get = () => ({ session: () => "ses_camp_team_tweety", take: () => ({ workspaceId, directory: "/tweety", sessionId: "ses_camp_team_tweety",
        method: "tools/call", params: { name: "tweety_list_posts", arguments: { status: "pending" } } }) });
    const listed = randomUUID();
    assert.equal(relay.request(listed), true);
    await settle();
    assert.deepEqual(JSON.parse(relay.take(listed)), { ok: true, value: { items: [
        { id: "1234567890123456789", handle: "@someone", name: "Someone", post_url: post, status: "pending", mode: "reply", list: "Maps · offline maps" },
    ] } });

    host.Get = () => ({ session: () => "ses_camp_team_tweety", take: () => ({ workspaceId, directory: "/tweety", sessionId: "ses_camp_team_tweety",
        method: "tools/call", params: { name: "tweety_refresh_lists", arguments: {} } }) });
    const refreshed = randomUUID();
    assert.equal(relay.request(refreshed), true);
    for (let i = 0; i < 40; i++) await settle();
    assert.deepEqual(JSON.parse(relay.take(refreshed)), { ok: true, value: { lists: [{ name: "Maps", added: 0 }], added: 0 } });
    assert.notEqual(env.state.lists[0].lastTickedAt, "2026-12-30T23:00:00.000Z", JSON.stringify([env.state.receipt, env.state.error, env.state.busy, env.state.loading, f.writes.map(([p]) => p)]));
    assert.ok(f.writes.some(([path, text]) => path === ".opencode/outreach-lists.json"));
    assert.equal(env.state.queue.items[0].send, undefined);

    host.Get = () => ({ session: () => "ses_camp_team_tweety", take: () => ({ workspaceId, directory: "/tweety", sessionId: "ses_camp_team_tweety",
        method: "tools/call", params: { name: "tweety_check_replies", arguments: {} } }) });
    const checked = randomUUID();
    assert.equal(relay.request(checked), true);
    await settle();
    assert.deepEqual(JSON.parse(relay.take(checked)), { ok: true, value: { checked: 0, delivered: 0, pending: 0, failed: 0 } });

    host.Get = () => ({ session: () => "ses_camp_team_tweety", take: () => ({ workspaceId, directory: "/tweety", sessionId: "ses_camp_team_tweety",
        method: "tools/call", params: { name: "tweety_stage_reply", arguments: { id: "https://x.com/other/status/9876543210987654321", reply: "Hello" } } }) });
    const missing = randomUUID();
    assert.equal(relay.request(missing), true);
    await settle();
    assert.deepEqual(JSON.parse(relay.take(missing)), { ok: false, error: "not_found" });

    host.Get = () => ({ session: () => "ses_camp_team_tweety", take: () => ({ workspaceId: "other", directory: "/tweety", sessionId: "ses_camp_team_tweety",
        method: "tools/list", params: {} }) });
    const foreign = randomUUID();
    assert.equal(relay.request(foreign), true);
    await settle();
    assert.equal(JSON.parse(relay.take(foreign)).error, "signed_out");

    f.api.accountChanged.Fire();
    await settle();
    assert.notEqual(f.providers.get("smore-x.tweety"), relay, "a workspace change rebuilds the relay");
    f.ctx.Disposing.Fire();
    assert.equal(f.providers.has("smore-x.tweety"), false);
});

test("the Tweety descriptor declares the hourly list refresh and a reply check, and the panel-side hourly store is gone", async () => {
    const init = readFileSync(resolve(__dirname, "init.ts"), "utf8");
    assert.match(init, /id: "list-refresh"/);
    assert.match(init, /id: "reply-check"/);
    assert.match(init, /The reply check starts off/);
    assert.match(init, /\/tweety-routines/);
    const manifest = readFileSync(resolve(__dirname, "plugin.toml"), "utf8");
    assert.match(manifest, /"embeds"/);
    assert.doesNotMatch(manifest, /name = "hourly"/);
    const settings = readFileSync(resolve(__dirname, "settings.ts"), "utf8");
    assert.doesNotMatch(settings, /Value\("hourly"/);
});

test.after(() => {
    hooks.deregister();
    global.task = previousTask;
});

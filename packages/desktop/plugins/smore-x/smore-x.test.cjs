const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { randomUUID } = require("node:crypto");
const { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { dirname, join, resolve } = require("node:path");
const { setImmediate: settleTick } = require("node:timers/promises");
const { fileURLToPath, pathToFileURL } = require("node:url");

const here = __dirname;
const pluginsRoot = resolve(here, "..");
const desktopRoot = resolve(here, "../..");

function makeUiMock() {
    const wrap = (kind) => (first, second, third) => {
        if (kind === "text") return { kind, text: first, props: second || {} };
        if (kind === "icon") return { kind, icon: first, props: second || {} };
        if (Array.isArray(second)) return { kind, props: first || {}, children: second };
        if (Array.isArray(third)) return { kind, props: { ...(first || {}), ...(second || {}) }, children: third };
        return { kind, props: first || {} };
    };
    return new Proxy({}, { get: (_, name) => typeof name === "string" ? wrap(name) : undefined });
}

const uiMock = makeUiMock();

if (typeof Bun !== "undefined") {
    const { mock } = require("bun:test");
    mock.module("@opencode/plugin", () => ({ default: { defineWindow: (fn) => fn } }));
    mock.module("@opencode/ui", () => ({ default: uiMock }));
    mock.module("@rune/ui", () => ({ default: uiMock }));
}

if (typeof Module.registerHooks === "function") {
    const uiMockUrl = `data:text/javascript,${encodeURIComponent(
        "const wrap = (kind) => (a, b, c) => kind === 'text' ? { kind, text: a, props: b || {} } : kind === 'icon' ? { kind, icon: a, props: b || {} } : Array.isArray(b) ? { kind, props: a || {}, children: b } : Array.isArray(c) ? { kind, props: { ...(a || {}), ...(b || {}) }, children: c } : { kind, props: a || {} }; export default new Proxy({}, { get: (_, k) => typeof k === 'string' ? wrap(k) : undefined });"
    )}`;
    const pluginMockUrl = `data:text/javascript,${encodeURIComponent("export default { defineWindow: (fn) => fn };")}`;
    Module.registerHooks({
        resolve(specifier, context, nextResolve) {
            if (specifier === "@opencode/plugin") return { url: pluginMockUrl, shortCircuit: true };
            if (specifier === "@opencode/ui" || specifier === "@rune/ui") return { url: uiMockUrl, shortCircuit: true };
            if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
                const candidate = resolve(dirname(fileURLToPath(context.parentURL)), specifier + ".ts");
                if (existsSync(candidate)) {
                    return { url: pathToFileURL(candidate).href, shortCircuit: true };
                }
            }
            return nextResolve(specifier, context);
        },
    });
}

globalThis.task = {
    spawn: (fn) => Promise.resolve().then(fn),
    defer: (fn) => Promise.resolve().then(fn),
    wait: async () => { await settleTick(); },
    delay: (_s, fn) => {
        const handle = { active: true, cancel() { handle.active = false; }, fire: fn };
        return handle;
    },
    cancel(handle) { handle?.cancel?.(); },
};

function signal() {
    const listeners = new Set();
    let version = 0;
    return {
        Version: () => version,
        Connect(fn) {
            listeners.add(fn);
            return { Connected: true, Disconnect: () => listeners.delete(fn) };
        },
        Once(fn) {
            const conn = {
                Connected: true,
                Disconnect() { conn.Connected = false; listeners.delete(wrapped); },
            };
            const wrapped = (...args) => { conn.Disconnect(); fn(...args); };
            listeners.add(wrapped);
            return conn;
        },
        Fire(...args) {
            version++;
            for (const fn of [...listeners]) fn(...args);
        },
    };
}

function createEditorMock(initial = "") {
    let content = initial;
    let version = 0;
    let selection = { start: 0, stop: 0 };
    const Changed = signal();
    const KeyPressed = signal();
    const Submitted = signal();
    const FocusChanged = signal();
    return {
        Text: () => content,
        SetText(next) {
            content = String(next ?? "");
            selection = { start: content.length, stop: content.length };
            version++;
            Changed.Fire(content);
        },
        Version: () => version,
        Focus() { FocusChanged.Fire(true); },
        Blur() { FocusChanged.Fire(false); },
        SelectAll() { selection = { start: 0, stop: content.length }; },
        Focused: () => false,
        Selection: () => ({ ...selection }),
        SetSelection(start, stop) { selection = { start, stop }; },
        SelectionUtf16: () => ({ ...selection }),
        SetSelectionUtf16(start, stop) { selection = { start, stop }; return true; },
        Insert(value) {
            const before = content.slice(0, selection.start);
            const after = content.slice(selection.stop);
            content = before + value + after;
            const caret = before.length + value.length;
            selection = { start: caret, stop: caret };
            version++;
            Changed.Fire(content);
        },
        Changed,
        KeyPressed,
        Submitted,
        FocusChanged,
    };
}

function walkTree(node, visit) {
    if (!node || typeof node !== "object") return;
    visit(node);
    if (Array.isArray(node.children)) {
        for (const child of node.children) walkTree(child, visit);
    }
}

function findByKey(root, key) {
    let found = null;
    walkTree(root, (node) => {
        if (!found && node.props?.key === key) found = node;
    });
    return found;
}

function collectNodes(root, predicate) {
    const out = [];
    walkTree(root, (node) => {
        if (predicate(node)) out.push(node);
    });
    return out;
}

async function flush() {
    for (let i = 0; i < 16; i++) await settleTick();
}

function createWindowHarness(options = {}) {
    const disk = new Map(Object.entries(options.files || {}));
    const storeValues = new Map();
    const sessionValues = new Map();
    const memoryValues = new Map();
    const provided = new Map();
    const contractSignals = new Map();
    const contractGenerations = new Map();
    const panels = [];
    const slots = [];
    const commands = [];
    const dialogs = [];
    const openedUrls = [];
    const copied = [];
    const quotes = [];
    const notes = [];
    const embeds = new Map();
    let embedAvailable = options.embedAvailable ?? false;
    let openAccountCalls = 0;
    let campSharedLogin = options.campSharedLogin ?? true;
    let campAccount = options.campAccount === undefined ? null : options.campAccount;
    let routed = options.routed === undefined
        ? { id: "ses_camp_team_scope1_tweety", serverId: "local", directory: "/Users/demo/tweety", agent: "camp-team-scope1-tweety" }
        : options.routed;
    let panelVisible = options.panelVisible ?? true;
    let promptAnswers = [...(options.promptAnswers || [])];
    let confirmAnswers = [...(options.confirmAnswers || [])];

    const RoutedChanged = signal();
    const Disposing = signal();
    const EmbedChanged = signal();
    const EmbedMessage = signal();
    const ServerConnected = signal();
    const sessionMap = new Map();
    if (routed) sessionMap.set(routed.id, routed);

    function contractSignal(name) {
        if (!contractSignals.has(name)) {
            contractSignals.set(name, signal());
            contractGenerations.set(name, 1);
        }
        return contractSignals.get(name);
    }

    function bumpContract(name) {
        contractSignal(name);
        contractGenerations.set(name, (contractGenerations.get(name) || 1) + 1);
        contractSignals.get(name).Fire("active");
    }

    const teammatesEntries = new Map();
    const teammatesApi = {
        register(desc) {
            const handle = randomUUID();
            teammatesEntries.set(handle, { desc: JSON.parse(JSON.stringify(desc)), badge: 0, setup: null });
            return handle;
        },
        unregister(handle) { return teammatesEntries.delete(handle); },
        setBadge(handle, count) {
            const entry = teammatesEntries.get(handle);
            if (!entry) return false;
            entry.badge = count;
            return true;
        },
        setSetup(handle, status) {
            const entry = teammatesEntries.get(handle);
            if (!entry) return false;
            entry.setup = JSON.parse(JSON.stringify(status));
            return true;
        },
        entries: () => [...teammatesEntries.values()],
    };
    provided.set("camp.teammates", teammatesApi);

    function syncCampChannel() {
        if (options.standalone) {
            provided.delete("camp.smore.mcp.x");
            provided.delete("camp.teammates");
            return;
        }
        provided.set("camp.smore.mcp.x", {
            account: campAccount,
            workspaceName: campAccount?.workspaceName,
            openAccount() { openAccountCalls++; },
        });
    }
    syncCampChannel();

    function makeStoreEntry(map, key, initial) {
        if (!map.has(key)) {
            let val = JSON.parse(JSON.stringify(initial));
            const Changed = signal();
            map.set(key, {
                Get: () => JSON.parse(JSON.stringify(val)),
                Set(next) { val = JSON.parse(JSON.stringify(next)); Changed.Fire(val); },
                Changed,
            });
        }
        return map.get(key);
    }

    const services = {
        App: {
            Platform: "macos",
            Arg: () => null,
            PluginOptions: () => (campSharedLogin ? { campSharedLogin: true } : {}),
        },
        Layout: {
            OpenPanel() { panelVisible = true; },
            TogglePanel() { panelVisible = !panelVisible; },
            PanelState: () => (panelVisible ? "visible" : "closed"),
        },
        Sessions: {
            Routed: () => routed,
            RoutedChanged,
            Get: (id, srv) => (srv === "local" ? sessionMap.get(id) ?? null : null),
        },
        Server: {
            IsLocal: () => true,
            IsLive: () => true,
            Connected: ServerConnected,
        },
        Workspace: {
            async ReadFileAsync(path) {
                if (options.readDelay) await options.readDelay();
                if (!disk.has(path)) return { error: "ENOENT", text: "" };
                return { text: disk.get(path) };
            },
            async StatAsync(path) {
                return { exists: disk.has(path) };
            },
            async WriteFileAsync(path, content) {
                disk.set(path, String(content));
                return { ok: true };
            },
            WatchPath: () => ({ Changed: signal(), Close() {} }),
        },
        Dialog: {
            IsOpen: () => false,
            AnyOpen: () => false,
            Open() {},
            Close() {},
            PromptAsync: async () => (promptAnswers.length ? promptAnswers.shift() : null),
            ConfirmAsync: async () => (confirmAnswers.length ? confirmAnswers.shift() : true),
        },
        System: {
            RandomId: () => randomUUID(),
            OpenExternal(url) { openedUrls.push(url); },
            CopyText(value) { copied.push(value); },
        },
        Menu: {
            OpenAsync: async () => null,
        },
        Store: {
            Value: (key, initial) => makeStoreEntry(storeValues, key, initial),
            Memory: (key, initial) => makeStoreEntry(memoryValues, key, initial),
            SessionValue: (key, initial) => {
                if (!sessionValues.has(key)) sessionValues.set(key, new Map());
                const bySession = sessionValues.get(key);
                return {
                    Get: (sid) => JSON.parse(JSON.stringify(bySession.get(sid) ?? initial)),
                    Set(sid, next) { bySession.set(sid, JSON.parse(JSON.stringify(next))); },
                };
            },
        },
        Contracts: {
            Provide(name, value) {
                provided.set(name, value);
                bumpContract(name);
                return {
                    Withdraw() {
                        if (provided.get(name) === value) {
                            provided.delete(name);
                            bumpContract(name);
                        }
                    },
                    Refresh() {},
                };
            },
            Use(name) {
                const Changed = contractSignal(name);
                return {
                    State: () => (provided.has(name) ? "active" : "pending"),
                    Get: () => provided.get(name) ?? null,
                    Generation: () => contractGenerations.get(name) || 1,
                    Changed,
                };
            },
        },
        Secrets: {
            Available: () => true,
            GetAsync: async () => null,
            SetAsync: async () => true,
            DeleteAsync: async () => true,
        },
        Http: {
            FetchAsync: async () => ({ status: 404, ok: false, json: null }),
        },
        Process: {
            RunAsync: async () => ({ ok: false, stdout: "" }),
            Spawn: () => ({ Output: signal(), Exited: signal(), Running: () => false, Kill() {} }),
        },
        Audio: {
            ListInputDevicesAsync: async () => [],
        },
        Embeds: {
            Available: () => embedAvailable,
            async CreateAsync(spec) {
                const id = `embed-${embeds.size + 1}`;
                embeds.set(id, { spec, status: "ready", messages: [] });
                return id;
            },
            State: (id) => ({ status: embeds.get(id)?.status || "closed" }),
            EvalAsync: async (_id, expr) => {
                if (expr.includes("dataset.smore")) return true;
                if (expr.includes("regionAt")) return "button";
                return null;
            },
            PostMessage(id, msg) {
                const entry = embeds.get(id);
                if (!entry) return false;
                entry.messages.push(msg);
                return true;
            },
            Close(id) { embeds.delete(id); },
            Changed: EmbedChanged,
            Message: EmbedMessage,
        },
        Composer: {
            Active: () => true,
            Directory: () => routed?.directory ?? "",
            Quotable: () => options.quotable ?? true,
            AttachQuote(q) { quotes.push(q); },
            AttachNote(n) { notes.push(n); return true; },
            Focus() {},
        },
    };

    const ctx = {
        GetService: (name) => services[name],
        CreateSignal: signal,
        CreateEditor: () => createEditorMock(),
        AddPanel(spec) { panels.push(spec); return { Withdraw() {}, Refresh() {} }; },
        AddSlot(spec) { slots.push(spec); return { Withdraw() {}, Refresh() {} }; },
        AddCommand(spec) { commands.push(spec); return { Withdraw() {}, Refresh() {} }; },
        AddDialog(spec) { dialogs.push(spec); return { Withdraw() {}, Refresh() {} }; },
        Disposing,
    };

    function render(props = {}) {
        const panel = panels[0];
        const fullProps = {
            sessionId: routed?.id || "ses_1",
            width: props.width ?? 460,
            height: props.height ?? 720,
            active: props.active ?? true,
        };
        const view = {
            dark: props.dark ?? false,
            reducedMotion: false,
            Memo: (_k, _v, build) => build(),
            Handler: (fn) => fn,
        };
        return panel.render(view, fullProps);
    }

    return {
        ctx,
        services,
        disk,
        panels,
        slots,
        commands,
        dialogs,
        provided,
        embeds,
        quotes,
        notes,
        openedUrls,
        copied,
        teammatesApi,
        sessionMap,
        get openAccountCalls() { return openAccountCalls; },
        setCampAccount(next) {
            campAccount = next;
            syncCampChannel();
            bumpContract("camp.smore.mcp.x");
        },
        setRouted(next) {
            routed = next;
            if (next) sessionMap.set(next.id, next);
            RoutedChanged.Fire(next);
        },
        provideBridge(name, bridge) {
            return services.Contracts.Provide(name, bridge);
        },
        pushPrompt(...vals) { promptAnswers.push(...vals); },
        pushConfirm(...vals) { confirmAnswers.push(...vals); },
        render,
        dispose() { Disposing.Fire("window-close"); },
    };
}

function makeCampAccount(workspaceId, workspaceName, senders = []) {
    const jobs = new Map();
    let seq = 0;
    return {
        profile: "prof-1",
        workspaceId,
        workspaceName,
        generation: 1,
        xRequest(path, body) {
            const id = `xjob-${++seq}`;
            if (path === "/api/v1/x/accounts?view=connections" && !body) {
                jobs.set(id, JSON.stringify({ status: 200, json: { items: senders } }));
                return id;
            }
            jobs.set(id, JSON.stringify({ status: 404, json: null }));
            return id;
        },
        result(id) {
            const val = jobs.get(id) ?? null;
            jobs.delete(id);
            return val;
        },
    };
}

test("Slice 1: shared files are byte-identical to smore-linkedin/core and panel.ts uses only shared tokens and FieldGuide", async () => {
    const linkedinCore = join(pluginsRoot, "smore-linkedin", "core");
    for (const file of ["tokens.ts", "fieldGuide.ts", "signInWeb.ts", "signInApp.ts"]) {
        const expected = readFileSync(join(linkedinCore, file));
        assert.equal(Buffer.compare(readFileSync(join(here, file)), expected), 0, `root ${file} must match template`);
        assert.equal(Buffer.compare(readFileSync(join(here, "core", file)), expected), 0, `core/${file} must match template`);
    }
    assert.equal(
        Buffer.compare(readFileSync(join(here, "core", "comment.ts")), readFileSync(join(linkedinCore, "comment.ts"))),
        0,
    );

    const panelSrc = readFileSync(join(here, "panel.ts"), "utf8");
    const hostColorPattern = /["'](?:bg-(?:base|weak|strong)|surface-(?:1|2|3|4|hover|press|selected|inverse)|text-(?:strong|base|weak|weaker|muted|faint|chrome|on-accent|interactive)|icon-(?:strong|base|weak|weaker|on-accent)|border-(?:strong|base|weak|focus)|status-(?:success|warning|danger|info)(?:-(?:bg|strong))?|avatar-(?:orange|yellow|cyan|green|red|pink|blue|purple|text|ring))["']/;
    assert.doesNotMatch(panelSrc, hostColorPattern);
    assert.doesNotMatch(panelSrc, /#[0-9A-Fa-f]{6,8}\b/);
    assert.doesNotMatch(panelSrc, /\bradius:\s*\d+/);
    assert.doesNotMatch(panelSrc, /\bsize:\s*\d+/);
    assert.doesNotMatch(panelSrc, /avatar-(?:blue|green|purple|cyan|orange)/);

    const contract = JSON.parse(readFileSync(join(desktopRoot, "crates", "opencode-plugin-spec", "contract.json"), "utf8"));
    const types = new Map(contract.types.map((t) => [t.name, t]));
    const fieldsOf = (name, seen = new Set()) => {
        const t = types.get(name);
        if (!t || seen.has(name)) return [];
        seen.add(name);
        return [...(t.fields ?? []).map((f) => f.name), ...(t.extends ?? []).flatMap((b) => fieldsOf(b, seen))];
    };
    const allowedProps = new Map(contract.nodes.map((n) => [n.name, new Set(fieldsOf(n.props))]));
    assert.ok(allowedProps.get("embed").has("embed"));

    function checkRenderedProps(tree) {
        walkTree(tree, (node) => {
            if (!node.kind || !allowedProps.has(node.kind)) return;
            const valid = allowedProps.get(node.kind);
            for (const key of Object.keys(node.props || {})) {
                assert.ok(valid.has(key), `ui.${node.kind} passed unknown prop "${key}"`);
            }
        });
    }

    const { Tokens } = await import("./core/tokens.ts");
    const { FieldGuide } = await import("./core/fieldGuide.ts");
    const light = Tokens(false);
    const guide = FieldGuide(uiMock, light);
    const h = guide.heading("Dashboard");
    assert.equal(h.props.size, 30);
    assert.equal(h.props.lineHeight, 36);
    const r = guide.title("Row title");
    assert.equal(r.props.size, 14);
    assert.equal(r.props.lineHeight, 20);
    assert.equal(r.props.weight, "medium");
    const av = guide.avatar("Ada Lovelace");
    assert.equal(av.props.w, 32);
    assert.equal(av.props.h, 32);
    assert.equal(av.props.radius, 16);
    assert.equal(av.children[0].text, "AL");
    checkRenderedProps(h);
    checkRenderedProps(r);
    checkRenderedProps(av);
});

test("Slice 2: plugin.toml declares embeds without hourly store, sign-in opens Camp account in Camp mode, and Settings shows workspace card", async () => {
    const manifest = readFileSync(join(here, "plugin.toml"), "utf8");
    assert.match(manifest, /^capabilities = \[.*"embeds".*\]$/m);
    assert.doesNotMatch(manifest, /name = "hourly"/);

    const { createAPI } = await import("./api.ts");
    const { setup } = await import("./init.ts");

    const h = createWindowHarness({ embedAvailable: true, campAccount: null });
    setup(h.ctx, createAPI(h.ctx, true));
    await flush();

    const embedTree = h.render({ width: 460, height: 720 });
    await flush();
    const embedFinal = h.render({ width: 460, height: 720 });
    const embedNodes = collectNodes(embedFinal, (n) => n.kind === "embed");
    assert.equal(embedNodes.length, 1);
    assert.equal(embedNodes[0].props.label, "Sign in to S’more");

    const hNative = createWindowHarness({ embedAvailable: false, campAccount: null });
    const envNative = setup(hNative.ctx, createAPI(hNative.ctx, true));
    await flush();
    const signInTree = hNative.render({ width: 460, height: 720 });
    assert.ok(JSON.stringify(signInTree).includes("Sign in to S’more"));
    const signInBtn = findByKey(signInTree, "signIn");
    assert.ok(signInBtn);
    signInBtn.props.onPress({});
    await flush();
    assert.equal(hNative.openAccountCalls, 1);
    assert.equal(envNative.state.signingIn, false);

    const wsId = "11111111-2222-4333-8444-555555555555";
    const senderItem = {
        connection_id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
        x_user_id: "987654321",
        handle: "tweety_sender",
        status: "connected",
        sent_replies_count: 14,
    };
    hNative.setCampAccount(makeCampAccount(wsId, "Acme Growth", [senderItem]));
    await flush();

    envNative.setTab("Settings");
    const settingsTree = hNative.render({ width: 460, height: 720 });
    const workspaceCard = findByKey(settingsTree, "workspace");
    assert.ok(workspaceCard);
    assert.ok(JSON.stringify(workspaceCard).includes("Acme Growth"));
    const switchBtn = collectNodes(workspaceCard, (n) => n.kind === "button" && n.props.key === "workspace")[0];
    assert.ok(switchBtn);
    assert.equal(switchBtn.props.text, "Switch workspace");
    assert.equal(collectNodes(workspaceCard, (n) => n.kind === "button" && n.props.key === "signOut").length, 0);

    switchBtn.props.onPress({});
    await flush();
    assert.equal(hNative.openAccountCalls, 2);

    h.dispose();
    hNative.dispose();
});

test("Slice 3: panel registers at 460, opens on Dashboard, splits at 704 with 272 list column, renders counted tabs and search, and shows cached captions", async () => {
    const { createAPI } = await import("./api.ts");
    const { setup } = await import("./init.ts");
    const { XCache } = await import("./core/cache.ts");

    const memCache = XCache();
    memCache.write("ws-1", "acc-1", "/Users/demo/tweety", {
        lists: [{ id: "l1", name: "Map Makers", queries: ["offline maps"], cadence: "hourly" }],
        queue: null,
        context: {},
        senders: [],
    });
    assert.equal(memCache.read("ws-1", "acc-1", "/Users/demo/tweety").lists[0].name, "Map Makers");
    assert.equal(memCache.read("ws-2", "acc-1", "/Users/demo/tweety"), undefined);
    assert.equal(memCache.read("ws-1", "acc-2", "/Users/demo/tweety"), undefined);

    const wsId = "11111111-2222-4333-8444-555555555555";
    const senderConn = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const sampleQueue = JSON.stringify({
        schemaVersion: 1,
        campaign: "Launch",
        model: "prose-1",
        channel: "x",
        updatedAt: "2026-12-31T10:00:00Z",
        sender: { handle: "@tweety_sender", connectionId: senderConn, accountId: "987654321" },
        items: [
            {
                id: "101",
                name: "Ada",
                handle: "@ada",
                postUrl: "https://x.com/ada/status/101",
                postDate: "2026-12-31T09:00:00Z",
                topic: "Offline trail maps",
                originalPost: "Anyone building offline trail maps for hikers?",
                matchReason: "Outdoor · offline maps",
                listId: "list-1",
                mode: "reply",
                status: "pending",
                originalReply: "We built offline vector packs for backcountry trails.",
                replyText: "We built offline vector packs for backcountry trails.",
                originalDm: "",
                dmText: "",
                notes: "",
            },
            {
                id: "102",
                name: "Grace",
                handle: "@grace",
                postUrl: "https://x.com/grace/status/102",
                postDate: "2026-12-31T08:00:00Z",
                topic: "Compiler speed",
                originalPost: "Incremental typechecking is so fast now.",
                listId: "list-2",
                mode: "reply",
                status: "sent",
                replyUrl: "https://x.com/i/web/status/555",
                originalReply: "Agreed, incremental builds save hours.",
                replyText: "Agreed, incremental builds save hours.",
                originalDm: "",
                dmText: "",
                notes: "",
            },
        ],
    });
    const sampleLists = JSON.stringify({
        schemaVersion: 1,
        lists: [
            { id: "list-1", name: "Outdoor", queries: ["offline maps"], cadence: "hourly" },
            { id: "list-2", name: "Compilers", queries: ["incremental compiler"], cadence: "off" },
        ],
    });

    let releaseRead = null;
    const h = createWindowHarness({
        campAccount: makeCampAccount(wsId, "Acme", [{
            connection_id: senderConn,
            x_user_id: "987654321",
            handle: "tweety_sender",
            status: "connected",
            sent_replies_count: 5,
        }]),
        files: {
            ".opencode/outreach-queue.json": sampleQueue,
            ".opencode/outreach-lists.json": sampleLists,
        },
    });
    const env = setup(h.ctx, createAPI(h.ctx, true));
    await flush();

    assert.equal(h.panels[0].width, 460);
    assert.equal(env.state.tab, "Dashboard");

    const dashTree = h.render({ width: 460, height: 720 });
    const nav = findByKey(dashTree, "navigation");
    assert.ok(nav);
    for (const tabId of ["Dashboard", "Lists", "Outbox", "Settings"]) {
        assert.ok(findByKey(nav, `tab-${tabId}`), `missing tab ${tabId}`);
    }
    assert.ok(JSON.stringify(findByKey(nav, "tab-Lists")).includes("2"));
    assert.ok(JSON.stringify(findByKey(nav, "tab-Outbox")).includes("1"));

    env.setTab("Outbox");
    const narrowOutbox = h.render({ width: 460, height: 720 });
    assert.equal(collectNodes(narrowOutbox, (n) => n.kind === "select" && n.props.key === "filter").length, 0);
    const filterGroup = findByKey(narrowOutbox, "filter");
    assert.ok(filterGroup);
    for (const fId of ["New", "Replied", "Skipped", "All"]) {
        assert.ok(findByKey(filterGroup, `tab-${fId}`));
    }

    const wideOutbox = h.render({ width: 864, height: 720 });
    const listCol = findByKey(wideOutbox, "outbox:All:");
    assert.ok(listCol);
    assert.equal(listCol.props.w, 272);
    assert.ok(findByKey(wideOutbox, "draft:101"));

    env.editors.search.SetText("compiler");
    const filteredOutbox = h.render({ width: 864, height: 720 });
    assert.equal(findByKey(filteredOutbox, "select:101"), null);
    assert.ok(findByKey(filteredOutbox, "select:102"));

    env.setTab("Lists");
    const filteredLists = h.render({ width: 864, height: 720 });
    assert.equal(findByKey(filteredLists, "list:list-1"), null);
    assert.ok(findByKey(filteredLists, "list:list-2"));
    env.editors.search.SetText("");

    const holdPromise = new Promise((resolve) => { releaseRead = resolve; });
    const origRead = h.services.Workspace.ReadFileAsync;
    h.services.Workspace.ReadFileAsync = async (p) => {
        await holdPromise;
        return origRead(p);
    };
    const reloadPromise = env.reload();
    await settleTick();
    const loadingTree = h.render({ width: 864, height: 720 });
    assert.ok(JSON.stringify(loadingTree).includes("Showing saved lists and replies · Loading fresh data…"));
    releaseRead();
    await reloadPromise;
    await flush();
    const loadedTree = h.render({ width: 864, height: 720 });
    assert.equal(JSON.stringify(loadedTree).includes("Showing saved lists and replies · Loading fresh data…"), false);

    h.dispose();
});

test("Slice 4: tweetyTeammate declares list-refresh and reply-check routines, smore-x.tweety stages replies and DMs without sending, enforces refresh limits, and pauses/resumes across workspaces without flashing", async (t) => {
    const { createAPI } = await import("./api.ts");
    const { setup, tweetyTeammate } = await import("./init.ts");

    assert.equal(tweetyTeammate.jobs.length, 2);
    assert.deepEqual(tweetyTeammate.jobs.map((j) => j.id), ["list-refresh", "reply-check"]);
    assert.equal(tweetyTeammate.jobs[0].choices[0], "hourly");
    assert.ok(!Object.hasOwn(tweetyTeammate.jobs[0], "on"));
    assert.ok(!Object.hasOwn(tweetyTeammate.jobs[1], "on"));

    const tempDir = mkdtempSync(join(realpathSync(tmpdir()), "tweety-chat-"));
    t.after(() => rmSync(tempDir, { recursive: true, force: true }));
    mkdirSync(join(tempDir, ".opencode"), { recursive: true });

    const wsA = "aaaaaaaa-1111-4222-8333-444444444444";
    const wsB = "bbbbbbbb-1111-4222-8333-444444444444";
    const senderConn = "cccccccc-1111-4222-8333-444444444444";
    const sessionId = "ses_camp_team_scope1_tweety";

    const initialLists = JSON.stringify({
        schemaVersion: 1,
        lists: [
            { id: "due-list", name: "Due List", queries: ["offline maps", "hiking gps"], cadence: "hourly" },
            { id: "recent-list", name: "Recent List", queries: ["trail"], cadence: "hourly", lastTickedAt: new Date().toISOString() },
        ],
    });

    const h = createWindowHarness({
        routed: { id: sessionId, serverId: "local", directory: tempDir, agent: "camp-team-scope1-tweety" },
        campAccount: makeCampAccount(wsA, "Workspace A", [{
            connection_id: senderConn,
            x_user_id: "42",
            handle: "tweety_a",
            status: "connected",
            sent_replies_count: 12,
        }]),
        files: {
            ".opencode/outreach-lists.json": initialLists,
        },
    });

    let submitCalls = 0;
    const baseApi = createAPI(h.ctx, true);
    const trackedApi = {
        ...baseApi,
        submit(...args) {
            submitCalls++;
            return baseApi.submit(...args);
        },
    };
    const env = setup(h.ctx, trackedApi);
    await flush();

    const peer = h.provided.get("smore-x.tweety");
    assert.ok(peer);
    assert.equal(peer.workspaceId, wsA);
    assert.equal(peer.profile, "prof-1");

    const waiting = new Map();
    h.provideBridge("camp.channel.mcp", {
        session: () => sessionId,
        take(id) {
            const call = waiting.get(id) ?? null;
            waiting.delete(id);
            return call;
        },
    });

    async function callRelay(method, params = {}) {
        const currentPeer = h.provided.get("smore-x.tweety");
        const ticket = randomUUID();
        waiting.set(ticket, {
            workspaceId: currentPeer.workspaceId,
            directory: tempDir,
            sessionId,
            method,
            params,
        });
        assert.equal(currentPeer.request(ticket), true);
        await flush();
        const raw = currentPeer.take(ticket);
        assert.equal(typeof raw, "string");
        assert.equal(waiting.has(ticket), false);
        return JSON.parse(raw);
    }

    const listed = await callRelay("tools/list");
    assert.equal(listed.ok, true);
    assert.deepEqual(
        listed.value.map((tool) => tool.name),
        ["tweety_list_outbox", "tweety_stage_reply", "tweety_stage_dm", "tweety_refresh_lists"],
    );

    const outboxBefore = await callRelay("tools/call", { name: "tweety_list_outbox", arguments: {} });
    assert.equal(outboxBefore.ok, true);
    assert.equal(outboxBefore.value.counts.total, 0);
    assert.equal(outboxBefore.value.lists.find((l) => l.id === "due-list").due, true);
    assert.equal(outboxBefore.value.lists.find((l) => l.id === "recent-list").due, false);

    const stagedReply = await callRelay("tools/call", {
        name: "tweety_stage_reply",
        arguments: {
            post_url: "https://x.com/hiker_sam/status/9001",
            name: "Sam Hiker",
            post_text: "Looking for reliable offline topo maps on iOS.",
            reply_text: "Check how contour caching handles ridge crossings offline.",
            notes: "Keep it helpful and short.",
        },
    });
    assert.equal(stagedReply.ok, true);
    assert.equal(stagedReply.value.staged, true);
    assert.equal(stagedReply.value.status, "pending");
    assert.equal(submitCalls, 0);
    assert.equal(env.state.queue.items.length, 1);
    assert.equal(env.state.queue.items[0].replyText, "Check how contour caching handles ridge crossings offline.");
    assert.equal(env.state.queue.items[0].status, "pending");

    const rejectedLink = await callRelay("tools/call", {
        name: "tweety_stage_reply",
        arguments: {
            post_url: "https://x.com/hiker_sam/status/9002",
            post_text: "Any link?",
            reply_text: "Visit https://example.com right now",
        },
    });
    assert.equal(rejectedLink.ok, false);
    assert.equal(rejectedLink.error, "invalid_row");

    const stagedDm = await callRelay("tools/call", {
        name: "tweety_stage_dm",
        arguments: {
            post_url: "https://x.com/hiker_sam/status/9001",
            dm_text: "Here is the offline pack guide you asked for: https://makesmores.com",
        },
    });
    assert.equal(stagedDm.ok, true);
    assert.equal(stagedDm.value.requires_opt_in, true);
    assert.equal(env.state.queue.items[0].dmText, "Here is the offline pack guide you asked for: https://makesmores.com");
    assert.equal(submitCalls, 0);

    env.state.settings.maxPostsPerTick = 2;
    h.services.Store.Value("settings", {}).Set({ learning: true, threshold: 100, cadence: "off", maxPostsPerTick: 2 });

    const lookupPrompt = await callRelay("tools/call", { name: "tweety_refresh_lists", arguments: {} });
    assert.equal(lookupPrompt.ok, true);
    assert.equal(lookupPrompt.value.needs_lookup, true);
    assert.equal(lookupPrompt.value.max_posts_per_tick, 2);
    assert.deepEqual(lookupPrompt.value.due_lists.map((l) => l.id), ["due-list"]);

    const refreshed = await callRelay("tools/call", {
        name: "tweety_refresh_lists",
        arguments: {
            list_id: "due-list",
            posts: [
                { post_url: "https://x.com/alice/status/2001", post_text: "Offline maps question 1" },
                { post_url: "https://x.com/bob/status/2002", post_text: "Offline maps question 2" },
                { post_url: "https://x.com/carol/status/2003", post_text: "Offline maps question 3 over cap" },
            ],
        },
    });
    assert.equal(refreshed.ok, true);
    assert.equal(refreshed.value.refreshed, 1);
    assert.equal(refreshed.value.added, 2);
    assert.equal(env.state.queue.items.length, 3);
    assert.ok(env.state.lists.find((l) => l.id === "due-list").lastTickedAt);
    assert.equal(submitCalls, 0);

    const sameWsAccount = makeCampAccount(wsA, "Workspace A Renamed", [{
        connection_id: senderConn,
        x_user_id: "42",
        handle: "tweety_a",
        status: "connected",
        sent_replies_count: 12,
    }]);
    h.setCampAccount(sameWsAccount);
    assert.equal(env.state.signedIn, true);
    assert.equal(env.state.sender?.handle, "@tweety_a");
    await flush();
    assert.equal(env.state.workspaceName, "Workspace A Renamed");

    assert.equal(env.routineState(wsA).paused, false);
    h.setCampAccount(makeCampAccount(wsB, "Workspace B", []));
    await flush();
    assert.equal(env.routineState(wsA).paused, true);
    assert.equal(h.provided.get("smore-x.tweety").workspaceId, wsB);

    h.setCampAccount(sameWsAccount);
    await flush();
    assert.equal(env.routineState(wsA).paused, false);
    assert.equal(h.provided.get("smore-x.tweety").workspaceId, wsA);

    h.dispose();
});

test("Slice 5: Debug button opens the inspector toolbar and Debug -> Comment attaches an unsent quote to the current chat", async () => {
    const { createAPI } = await import("./api.ts");
    const { setup } = await import("./init.ts");

    const wsId = "11111111-2222-4333-8444-555555555555";
    const h = createWindowHarness({
        campAccount: makeCampAccount(wsId, "Acme", [{
            connection_id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
            x_user_id: "42",
            handle: "tweety_dbg",
            status: "connected",
            sent_replies_count: 1,
        }]),
        files: {
            "gui/plugin.toml": 'id = "smore-x"\nname = "S’more X"\nversion = "0.7.0"\ncontract = "1.22"\n',
            "gui/panel.ts": readFileSync(join(here, "panel.ts"), "utf8"),
        },
    });
    const env = setup(h.ctx, createAPI(h.ctx, true));
    await flush();

    const initialTree = h.render({ width: 864, height: 720, active: true });
    const debugBtn = findByKey(initialTree, "debug");
    assert.ok(debugBtn);
    assert.equal(findByKey(initialTree, "sim-toolbar"), null);

    debugBtn.props.onPress({});
    const toolbarTree = h.render({ width: 864, height: 720, active: true });
    assert.ok(findByKey(toolbarTree, "sim-toolbar"));
    const commentBtn = findByKey(toolbarTree, "comment");
    assert.ok(commentBtn);

    commentBtn.props.onPress({});
    const pickingTree = h.render({ width: 864, height: 720, active: true });
    assert.ok(findByKey(pickingTree, "comment-bar"));
    assert.ok(findByKey(pickingTree, "comment-surface"));

    const refreshNode = findByKey(pickingTree, "reload");
    assert.ok(refreshNode);
    refreshNode.props.onPress({});
    await flush();

    env.editors.comment.SetText("Verify refresh icon spacing on Dashboard");
    const readyCommentTree = h.render({ width: 864, height: 720, active: true });
    const addCommentBtn = findByKey(readyCommentTree, "add-comment");
    assert.ok(addCommentBtn);
    assert.equal(addCommentBtn.props.disabled, false);

    addCommentBtn.props.onPress({});
    await flush();

    assert.equal(h.quotes.length, 1);
    assert.equal(h.quotes[0].label, "Refresh");
    assert.match(h.quotes[0].source, /^Plugin · smore-x · main · gui\/init\.ts · Dashboard$/);
    assert.match(h.quotes[0].text, /Verify refresh icon spacing on Dashboard/);
    assert.match(h.quotes[0].text, /gui\/panel\.ts:\d+/);
    assert.equal(h.quotes[0].focus, true);

    const afterTree = h.render({ width: 864, height: 720, active: true });
    assert.equal(findByKey(afterTree, "comment-bar"), null);
    assert.ok(findByKey(afterTree, "sim-toolbar"));

    h.dispose();
});

test("Standalone mode shows Sign out in workspace card and ticks due lists with direct search limits", async () => {
    const { setup } = await import("./init.ts");

    const senderConn = "dddddddd-1111-4222-8333-444444444444";
    const h = createWindowHarness({
        standalone: true,
        campSharedLogin: false,
        files: {
            ".opencode/outreach-lists.json": JSON.stringify({
                schemaVersion: 1,
                lists: [{ id: "s-list", name: "Standalone List", queries: ["q1", "q2"], cadence: "hourly" }],
            }),
        },
    });

    let searchCalls = 0;
    const standaloneApi = {
        accountChanged: signal(),
        session: async () => "standalone-binding-1",
        connections: async () => [{
            handle: "@solo",
            connectionId: senderConn,
            accountId: senderConn,
            userId: "77",
            sentRepliesCount: 0,
        }],
        signIn: async () => "standalone-binding-1",
        signOut: async () => {},
        cancel() {},
        search: async (binding, query, pageLimit) => {
            assert.equal(binding, "standalone-binding-1");
            assert.ok(pageLimit <= 50);
            searchCalls++;
            return {
                tweets: [{
                    id: String(3000 + searchCalls),
                    userName: "reader",
                    name: "Reader",
                    text: `Result for ${query}`,
                    createdAt: "2026-12-31T11:00:00Z",
                }],
            };
        },
    };

    const env = setup(h.ctx, standaloneApi);
    await flush();

    env.setTab("Settings");
    const settingsTree = h.render({ width: 460, height: 720 });
    const workspaceCard = findByKey(settingsTree, "workspace");
    assert.ok(workspaceCard);
    assert.ok(JSON.stringify(workspaceCard).includes("Approved workspace"));
    assert.equal(collectNodes(workspaceCard, (n) => n.kind === "button" && n.props.key === "workspace").length, 1);
    assert.equal(collectNodes(workspaceCard, (n) => n.kind === "button" && n.props.key === "signOut").length, 1);

    env.setTab("Lists");
    await env.tick();
    await flush();
    assert.equal(searchCalls, 2);
    assert.equal(env.state.queue.items.length, 2);

    const contract = JSON.parse(readFileSync(join(desktopRoot, "crates", "opencode-plugin-spec", "contract.json"), "utf8"));
    const types = new Map(contract.types.map((t) => [t.name, t]));
    const fieldsOf = (name, seen = new Set()) => {
        const t = types.get(name);
        if (!t || seen.has(name)) return [];
        seen.add(name);
        return [...(t.fields ?? []).map((f) => f.name), ...(t.extends ?? []).flatMap((b) => fieldsOf(b, seen))];
    };
    const allowedProps = new Map(contract.nodes.map((n) => [n.name, new Set(fieldsOf(n.props))]));
    for (const tab of ["Dashboard", "Lists", "Outbox", "Settings"]) {
        env.setTab(tab);
        for (const width of [460, 864]) {
            for (const dark of [false, true]) {
                const tree = h.render({ width, height: 720, dark });
                walkTree(tree, (node) => {
                    if (!node.kind || !allowedProps.has(node.kind)) return;
                    const valid = allowedProps.get(node.kind);
                    for (const key of Object.keys(node.props || {})) {
                        assert.ok(valid.has(key), `${tab} (${width}, dark=${dark}): ui.${node.kind} has unknown prop "${key}"`);
                    }
                });
            }
        }
    }

    env.select(env.state.queue.items[0].id);
    const narrowDetail = h.render({ width: 460, height: 720 });
    assert.ok(findByKey(narrowDetail, "back"));
    findByKey(narrowDetail, "back").props.onPress({});
    const backToList = h.render({ width: 460, height: 720 });
    assert.ok(findByKey(backToList, "filter"));

    h.dispose();
});

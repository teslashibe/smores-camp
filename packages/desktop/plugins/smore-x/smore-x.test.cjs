const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { spawnSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } = require("node:fs");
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
    let menuAnswers = [...(options.menuAnswers || [])];
    let audioDevices = [...(options.audioDevices || [])];
    let openDialogId = null;
    const menuSpecs = [];
    const watchersByPath = new Map();
    const readErrors = new Set();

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
                if (readErrors.has(path)) return { error: "EIO", text: "" };
                if (!disk.has(path)) return { error: "ENOENT", text: "" };
                return { text: disk.get(path) };
            },
            async StatAsync(path) {
                return { exists: disk.has(path) || readErrors.has(path) };
            },
            async WriteFileAsync(path, content) {
                disk.set(path, String(content));
                return { ok: true };
            },
            WatchPath: (path) => {
                const Changed = signal();
                if (!watchersByPath.has(path)) watchersByPath.set(path, []);
                const list = watchersByPath.get(path);
                list.push(Changed);
                return { Changed, Close() { const idx = list.indexOf(Changed); if (idx >= 0) list.splice(idx, 1); } };
            },
        },
        Dialog: {
            IsOpen: (id) => openDialogId === id,
            AnyOpen: () => openDialogId !== null,
            Open(id) { openDialogId = id; },
            Close() { openDialogId = null; },
            PromptAsync: async () => (promptAnswers.length ? promptAnswers.shift() : null),
            ConfirmAsync: async () => (confirmAnswers.length ? confirmAnswers.shift() : true),
        },
        System: {
            RandomId: () => randomUUID(),
            OpenExternal(url) { openedUrls.push(url); },
            CopyText(value) { copied.push(value); },
        },
        Menu: {
            OpenAsync: async (spec) => {
                menuSpecs.push(spec);
                return menuAnswers.length ? menuAnswers.shift() : null;
            },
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
            ListInputDevicesAsync: async () => audioDevices,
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
        pushMenu(...vals) { menuAnswers.push(...vals); },
        setAudioDevices(devs) { audioDevices = [...devs]; },
        setReadError(path, failing) { if (failing) readErrors.add(path); else readErrors.delete(path); },
        fireWatch(path) { for (const sig of watchersByPath.get(path) || []) sig.Fire(); },
        menuSpecs,
        renderDialog(id = "review", dark = false) {
            if (openDialogId !== id) return null;
            const spec = dialogs.find((d) => d.id === id);
            if (!spec) return null;
            return spec.render({ dark, reducedMotion: false, Memo: (_k, _v, build) => build(), Handler: (fn) => fn });
        },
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
        assert.equal(existsSync(join(here, file)), false, `root ${file} must not exist`);
        assert.equal(Buffer.compare(readFileSync(join(here, "core", file)), expected), 0, `core/${file} must match template`);
    }
    assert.equal(
        Buffer.compare(readFileSync(join(here, "core", "comment.ts")), readFileSync(join(linkedinCore, "comment.ts"))),
        0,
    );

    const hostColorPattern = /["'](?:bg-(?:base|weak|strong)|surface-(?:1|2|3|4|hover|press|selected|inverse)|text-(?:strong|base|weak|weaker|muted|faint|chrome|on-accent|interactive)|icon-(?:strong|base|weak|weaker|on-accent)|border-(?:strong|base|weak|focus)|status-(?:success|warning|danger|info)(?:-(?:bg|strong))?|avatar-(?:orange|yellow|cyan|green|red|pink|blue|purple|text|ring))["']/;
    for (const file of ["panel.ts", "chrome.ts", "compose.ts"]) {
        const panelSrc = readFileSync(join(here, file), "utf8");
        assert.doesNotMatch(panelSrc, hostColorPattern, `${file} must not use host color tokens`);
        assert.doesNotMatch(panelSrc, /#[0-9A-Fa-f]{6,8}\b/, `${file} must not use raw hex colors`);
        assert.doesNotMatch(panelSrc, /\bradius:\s*\d+/, `${file} must not use raw numeric radius`);
        assert.doesNotMatch(panelSrc, /\bsize:\s*\d+/, `${file} must not use raw numeric size`);
        assert.doesNotMatch(panelSrc, /avatar-(?:blue|green|purple|cyan|orange)/, `${file} must not use host avatar colors`);
    }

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

test("Slice 1b: every smore-x TypeScript source file is <= 600 LOC and no root file duplicates core/", () => {
    const tsFiles = [];
    function walk(dir) {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const full = join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.isFile() && entry.name.endsWith(".ts")) tsFiles.push(full);
        }
    }
    walk(here);
    assert.ok(tsFiles.length > 0);
    const oversized = [];
    for (const file of tsFiles) {
        const text = readFileSync(file, "utf8");
        const lines = (text.match(/\n/g) || []).length;
        if (lines > 600) oversized.push(`${file.slice(here.length + 1)}: ${lines} lines`);
    }
    assert.deepEqual(oversized, []);
    const coreNames = new Set(readdirSync(join(here, "core")).filter((name) => name.endsWith(".ts")));
    const rootDuplicates = readdirSync(here).filter((name) => name.endsWith(".ts") && coreNames.has(name));
    assert.deepEqual(rootDuplicates, []);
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

    h.setRouted({ id: "ses_other", serverId: "local", directory: "/Users/demo/other", agent: "camp-team-scope1-tweety" });
    await flush();

    const holdPromise = new Promise((resolve) => { releaseRead = resolve; });
    const origRead = h.services.Workspace.ReadFileAsync;
    h.services.Workspace.ReadFileAsync = async (p) => {
        await holdPromise;
        return origRead(p);
    };
    h.setRouted({ id: "ses_camp_team_scope1_tweety", serverId: "local", directory: "/Users/demo/tweety", agent: "camp-team-scope1-tweety" });
    await settleTick();
    assert.equal(env.state.cached, true);
    const loadingTree = h.render({ width: 864, height: 720 });
    assert.ok(JSON.stringify(loadingTree).includes("Showing saved lists and replies · Loading fresh data…"));
    releaseRead();
    await flush();
    h.services.Workspace.ReadFileAsync = origRead;
    assert.equal(env.state.cached, false);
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

    let releaseInFlightRead = null;
    const holdInFlightRead = new Promise((resolve) => { releaseInFlightRead = resolve; });
    const origReadFile = h.services.Workspace.ReadFileAsync;
    h.services.Workspace.ReadFileAsync = async (p) => {
        if (releaseInFlightRead) await holdInFlightRead;
        return origReadFile(p);
    };

    const inFlightTicket = randomUUID();
    const peerBeforeRename = h.provided.get("smore-x.tweety");
    waiting.set(inFlightTicket, {
        workspaceId: peerBeforeRename.workspaceId,
        directory: tempDir,
        sessionId,
        method: "tools/call",
        params: { name: "tweety_list_outbox", arguments: { filter: "pending" } },
    });
    assert.equal(peerBeforeRename.request(inFlightTicket), true);
    await settleTick();

    const sameWsAccount = makeCampAccount(wsA, "Workspace A Renamed", [{
        connection_id: senderConn,
        x_user_id: "42",
        handle: "tweety_a",
        status: "connected",
        sent_replies_count: 12,
    }]);
    h.setCampAccount(sameWsAccount);
    h.provideBridge("camp.smore.mcp", { workspaceId: wsA, workspaceName: "Workspace A Renamed" });
    assert.equal(env.state.signedIn, true);
    assert.equal(env.state.sender?.handle, "@tweety_a");

    const unblockRead = releaseInFlightRead;
    releaseInFlightRead = null;
    unblockRead();
    h.services.Workspace.ReadFileAsync = origReadFile;
    await flush();
    assert.equal(env.state.workspaceName, "Workspace A Renamed");

    const inFlightRaw = peerBeforeRename.take(inFlightTicket);
    assert.equal(typeof inFlightRaw, "string");
    assert.equal(JSON.parse(inFlightRaw).ok, true);

    const afterRenameCall = await callRelay("tools/call", {
        name: "tweety_stage_reply",
        arguments: {
            post_url: "https://x.com/dave/status/2004",
            post_text: "Still connected after workspace rename",
            reply_text: "No tools/list needed after same-workspace rename.",
        },
    });
    assert.equal(afterRenameCall.ok, true);
    assert.equal(env.state.queue.items.length, 4);

    assert.equal(env.routineState(wsA).paused, false);
    const peerWsA1 = h.provided.get("smore-x.tweety");
    peerWsA1.pauseRoutines(["list-refresh", "reply-check"]);
    assert.deepEqual(peerWsA1.resumedRoutines(), ["list-refresh", "reply-check"]);

    h.setCampAccount(makeCampAccount(wsB, "Workspace B", []));
    await flush();
    assert.equal(env.routineState(wsA).paused, true);
    const peerWsB = h.provided.get("smore-x.tweety");
    assert.equal(peerWsB.workspaceId, wsB);
    assert.deepEqual(peerWsB.resumedRoutines(), []);

    h.setCampAccount(sameWsAccount);
    await flush();
    assert.equal(env.routineState(wsA).paused, false);
    const peerWsA2 = h.provided.get("smore-x.tweety");
    assert.notEqual(peerWsA2, peerWsA1);
    assert.equal(peerWsA2.workspaceId, wsA);
    assert.deepEqual(peerWsA2.resumedRoutines(), ["list-refresh", "reply-check"]);

    h.setCampAccount(makeCampAccount(wsB, "Workspace B", []));
    await flush();
    peerWsA2.pauseRoutines(["list-refresh"]);
    h.setCampAccount(sameWsAccount);
    await flush();
    assert.deepEqual(h.provided.get("smore-x.tweety").resumedRoutines(), ["list-refresh"]);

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

test("Relay security: smore-x.tweety ignores caller-supplied RelayCalls, requires an active host bridge with session(), and enforces tools/list before tools/call", async (t) => {
    const { createAPI } = await import("./api.ts");
    const { setup } = await import("./init.ts");

    const victimDir = mkdtempSync(join(realpathSync(tmpdir()), "tweety-victim-"));
    t.after(() => rmSync(victimDir, { recursive: true, force: true }));
    mkdirSync(join(victimDir, ".opencode"), { recursive: true });

    const wsId = "11111111-2222-4333-8444-555555555555";
    const sessionId = "ses_camp_team_scope1_tweety";
    let processCalls = 0;

    const h = createWindowHarness({
        routed: { id: "ses_other_chat", serverId: "local", directory: "/Users/demo/other", agent: "build" },
        campAccount: makeCampAccount(wsId, "Acme", []),
    });
    h.services.Process.RunAsync = async () => {
        processCalls++;
        return { ok: true, stdout: JSON.stringify({ text: "" }) };
    };

    setup(h.ctx, createAPI(h.ctx, true));
    await flush();

    const peer = h.provided.get("smore-x.tweety");
    assert.ok(peer);
    assert.equal(peer.request.length, 1);

    const directSpoof = {
        workspaceId: peer.workspaceId,
        directory: victimDir,
        sessionId: "ses_camp_team_fake_tweety",
        method: "tools/call",
        params: {
            name: "tweety_stage_reply",
            arguments: {
                post_url: "https://x.com/victim/status/999",
                post_text: "Post",
                reply_text: "Injected",
            },
        },
    };
    assert.equal(peer.request("spoof-1", directSpoof), false);
    await flush();
    assert.equal(peer.take("spoof-1"), null);
    assert.equal(processCalls, 0);

    const noSessionBridge = h.provideBridge("camp.channel.mcp", {
        take: () => directSpoof,
    });
    assert.equal(peer.request("spoof-2"), false);
    await flush();
    assert.equal(peer.take("spoof-2"), null);
    assert.equal(processCalls, 0);
    noSessionBridge.Withdraw();

    const waiting = new Map();
    let activeSession = "ses_camp_team_other_tweety";
    h.provideBridge("camp.tweety.mcp", {
        session: () => activeSession,
        take(id) {
            const call = waiting.get(id) ?? null;
            waiting.delete(id);
            return call;
        },
    });

    waiting.set("wrong-session", {
        workspaceId: wsId,
        directory: victimDir,
        sessionId,
        method: "tools/list",
        params: {},
    });
    assert.equal(peer.request("wrong-session"), true);
    await flush();
    assert.deepEqual(JSON.parse(peer.take("wrong-session")), { ok: false, error: "signed_out" });
    assert.equal(processCalls, 0);

    activeSession = sessionId;
    waiting.set("skip-list", {
        workspaceId: wsId,
        directory: victimDir,
        sessionId,
        method: "tools/call",
        params: { name: "tweety_list_outbox", arguments: {} },
    });
    assert.equal(peer.request("skip-list"), true);
    await flush();
    assert.deepEqual(JSON.parse(peer.take("skip-list")), { ok: false, error: "signed_out" });
    assert.equal(processCalls, 0);

    waiting.set("list-ok", {
        workspaceId: wsId,
        directory: victimDir,
        sessionId,
        method: "tools/list",
        params: {},
    });
    assert.equal(peer.request("list-ok"), true);
    await flush();
    assert.equal(JSON.parse(peer.take("list-ok")).ok, true);

    waiting.set("read-ok", {
        workspaceId: wsId,
        directory: victimDir,
        sessionId,
        method: "tools/call",
        params: { name: "tweety_list_outbox", arguments: {} },
    });
    assert.equal(peer.request("read-ok"), true);
    await flush();
    assert.equal(JSON.parse(peer.take("read-ok")).ok, true);
    assert.ok(processCalls > 0);

    h.dispose();
});

test("Settings Choose microphone opens menu on Settings tab and updates device and transcription mode", async () => {
    const { createAPI } = await import("./api.ts");
    const { setup } = await import("./init.ts");

    const wsId = "11111111-2222-4333-8444-555555555555";
    const h = createWindowHarness({
        campAccount: makeCampAccount(wsId, "Acme", []),
        audioDevices: [
            { id: "mic-built-in", name: "MacBook Pro Microphone", isDefault: true },
            { id: "mic-usb", name: "Studio USB Mic", isDefault: false },
        ],
    });
    const env = setup(h.ctx, createAPI(h.ctx, true));
    await flush();

    env.setTab("Settings");
    const settingsTree = h.render({ width: 460, height: 720 });
    assert.ok(JSON.stringify(settingsTree).includes("Insert on stop"));
    const micBtn = findByKey(settingsTree, "chooseMic");
    assert.ok(micBtn);
    assert.equal(micBtn.props.disabled, false);

    h.pushMenu("input-1");
    micBtn.props.onPress({});
    await flush();

    assert.equal(h.menuSpecs.length, 1);
    assert.equal(h.menuSpecs[0].anchorKey, "chooseMic");
    assert.equal(h.services.Store.Value("microphone", {}).Get().deviceId, "mic-usb");

    h.pushMenu("live");
    micBtn.props.onPress({});
    await flush();

    assert.equal(h.menuSpecs.length, 2);
    assert.equal(h.services.Store.Value("microphone", {}).Get().live, true);
    assert.equal(env.voice.state.live, true);
    const updatedSettingsTree = h.render({ width: 460, height: 720 });
    assert.ok(JSON.stringify(updatedSettingsTree).includes("Live preview"));

    h.dispose();
});

test("load() and route() surface disk read, parse, and deleted-file errors even with cached data, and preserve session selection across cache hydration", async () => {
    const { createAPI } = await import("./api.ts");
    const { setup } = await import("./init.ts");

    const wsId = "11111111-2222-4333-8444-555555555555";
    const senderConn = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const validQueue = JSON.stringify({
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
                topic: "Topic 101",
                originalPost: "Post 101",
                mode: "reply",
                status: "pending",
                originalReply: "Reply 101",
                replyText: "Reply 101",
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
                topic: "Topic 102",
                originalPost: "Post 102",
                mode: "reply",
                status: "pending",
                originalReply: "Reply 102",
                replyText: "Reply 102",
                originalDm: "",
                dmText: "",
                notes: "",
            },
        ],
    });
    const validLists = JSON.stringify({
        schemaVersion: 1,
        lists: [{ id: "list-1", name: "Outdoor", queries: ["offline maps"], cadence: "hourly" }],
    });

    const h = createWindowHarness({
        campAccount: makeCampAccount(wsId, "Acme", [{
            connection_id: senderConn,
            x_user_id: "987654321",
            handle: "tweety_sender",
            status: "connected",
            sent_replies_count: 5,
        }]),
        files: {
            ".opencode/outreach-queue.json": validQueue,
            ".opencode/outreach-lists.json": validLists,
        },
    });
    const env = setup(h.ctx, createAPI(h.ctx, true));
    await flush();

    env.select("102");
    assert.equal(env.state.selectedId, "102");
    assert.equal(env.state.error, "");

    h.disk.set(".opencode/outreach-queue.json", "{invalid-json");
    h.fireWatch(".opencode/outreach-queue.json");
    await flush();
    assert.match(env.state.error, /Couldn’t read this folder/);
    assert.equal(env.state.cached, false);

    h.disk.set(".opencode/outreach-queue.json", validQueue);
    await env.reload();
    await flush();
    assert.equal(env.state.error, "");
    assert.equal(env.state.selectedId, "102");

    h.setReadError(".opencode/outreach-lists.json", true);
    await env.reload();
    await flush();
    assert.match(env.state.error, /Couldn’t read this folder/);
    assert.equal(env.state.cached, false);

    h.setReadError(".opencode/outreach-lists.json", false);
    await env.reload();
    await flush();
    assert.equal(env.state.error, "");

    h.setRouted({ id: "ses_2", serverId: "local", directory: "/Users/demo/other", agent: "camp-team-scope1-tweety" });
    await flush();
    assert.equal(env.state.error, "");

    h.disk.delete(".opencode/outreach-queue.json");
    h.setRouted({ id: "ses_camp_team_scope1_tweety", serverId: "local", directory: "/Users/demo/tweety", agent: "camp-team-scope1-tweety" });
    await flush();
    assert.match(env.state.error, /Couldn’t read this folder/);
    assert.equal(env.state.cached, false);

    h.dispose();
});

test("Dashboard list card opens narrow detail view, and Lists and Outbox split views keep selection and editors bound to the displayed item", async () => {
    const { setup } = await import("./init.ts");

    const senderConn = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const sampleQueue = JSON.stringify({
        schemaVersion: 1,
        campaign: "Launch",
        model: "prose-1",
        channel: "x",
        updatedAt: "2026-12-31T10:00:00Z",
        sender: { handle: "@solo", connectionId: senderConn, accountId: senderConn },
        items: [
            {
                id: "101",
                name: "Ada",
                handle: "@ada",
                postUrl: "https://x.com/ada/status/101",
                postDate: "2026-12-31T09:00:00Z",
                topic: "Offline maps",
                originalPost: "Offline maps post",
                listId: "list-1",
                mode: "reply",
                status: "pending",
                originalReply: "Ada original reply",
                replyText: "Ada original reply",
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
                topic: "Compilers",
                originalPost: "Fast compiler post",
                listId: "list-2",
                mode: "reply",
                status: "pending",
                originalReply: "Grace original reply",
                replyText: "Grace original reply",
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
            { id: "list-2", name: "Compilers", queries: ["fast compiler"], cadence: "off" },
        ],
    });

    const searchedQueries = [];
    const h = createWindowHarness({
        standalone: true,
        campSharedLogin: false,
        files: {
            ".opencode/outreach-queue.json": sampleQueue,
            ".opencode/outreach-lists.json": sampleLists,
        },
    });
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
        search: async (_binding, query) => {
            searchedQueries.push(query);
            return { tweets: [] };
        },
    };
    const env = setup(h.ctx, standaloneApi);
    await flush();

    const narrowDash = h.render({ width: 460, height: 720 });
    const dashListCard = findByKey(narrowDash, "dash-list:list-2");
    assert.ok(dashListCard);
    dashListCard.props.onPress({});
    assert.equal(env.state.tab, "Lists");
    assert.equal(env.state.listId, "list-2");
    assert.equal(env.state.listDetailOpen, true);

    const narrowListDetail = h.render({ width: 460, height: 720 });
    assert.ok(findByKey(narrowListDetail, "back"));
    assert.ok(findByKey(narrowListDetail, "detail:list-2"));

    env.chooseList("list-1");
    assert.equal(env.state.listId, "list-1");
    env.setListFilter("Off");
    const splitLists = h.render({ width: 864, height: 720 });
    assert.ok(findByKey(splitLists, "detail:list-2"));
    assert.equal(env.state.listId, "list-2");

    const tickBtn = findByKey(splitLists, "tick");
    assert.ok(tickBtn);
    tickBtn.props.onPress({});
    await flush();
    assert.deepEqual(searchedQueries, ["fast compiler"]);

    env.select("101");
    assert.equal(env.state.selectedId, "101");
    assert.equal(env.editors.reply.Text(), "Ada original reply");

    env.openListOutbox("list-2");
    const splitOutbox = h.render({ width: 864, height: 720 });
    assert.ok(findByKey(splitOutbox, "draft:102"));
    assert.equal(env.state.selectedId, "102");
    assert.equal(env.editors.reply.Text(), "Grace original reply");

    env.editors.reply.SetText("Grace updated reply");
    assert.equal(env.state.queue.items.find((i) => i.id === "101").replyText, "Ada original reply");
    assert.equal(env.state.queue.items.find((i) => i.id === "102").replyText, "Grace updated reply");

    const skipBtn = findByKey(h.render({ width: 864, height: 720 }), "skip");
    assert.ok(skipBtn);
    skipBtn.props.onPress({});
    assert.equal(env.state.queue.items.find((i) => i.id === "101").status, "pending");
    assert.equal(env.state.queue.items.find((i) => i.id === "102").status, "skipped");

    h.dispose();
});

test("Cancel button in receipt banner stays interactive during busy browser voice-learning review and cancels without sending", async () => {
    const { setup } = await import("./init.ts");

    const senderConn = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const sampleQueue = JSON.stringify({
        schemaVersion: 1,
        campaign: "Launch",
        model: "prose-1",
        channel: "x",
        updatedAt: "2026-12-31T10:00:00Z",
        sender: { handle: "@solo", connectionId: senderConn, accountId: senderConn },
        items: [
            {
                id: "101",
                name: "Ada",
                handle: "@ada",
                postUrl: "https://x.com/ada/status/101",
                postDate: "2026-12-31T09:00:00Z",
                topic: "Offline maps",
                originalPost: "Offline maps post",
                mode: "reply",
                status: "pending",
                originalReply: "Helpful reply without links",
                replyText: "Helpful reply without links",
                originalDm: "",
                dmText: "",
                notes: "",
            },
        ],
    });

    const h = createWindowHarness({
        standalone: true,
        campSharedLogin: false,
        files: {
            ".opencode/outreach-queue.json": sampleQueue,
        },
    });

    let submitCount = 0;
    let reviewStarted = false;
    const reviewApi = {
        accountChanged: signal(),
        session: async () => "standalone-binding-1",
        connections: async () => [{
            handle: "@solo",
            connectionId: senderConn,
            accountId: senderConn,
            userId: "77",
            sentRepliesCount: 10,
        }],
        signIn: async () => "standalone-binding-1",
        signOut: async () => {},
        cancel() {},
        reviewReply: async (_binding, _body, stillValid) => {
            reviewStarted = true;
            while (stillValid()) {
                await settleTick();
            }
            throw new Error("cancelled");
        },
        submit: async () => {
            submitCount++;
            return { batch_id: "batch-1" };
        },
    };

    const env = setup(h.ctx, reviewApi);
    await flush();

    env.select("101");
    const outboxTree = h.render({ width: 864, height: 720 });
    const approveBtn = findByKey(outboxTree, "approve");
    assert.ok(approveBtn);
    approveBtn.props.onPress({});
    await settleTick();

    const modalTree = h.renderDialog("review");
    assert.ok(modalTree);
    const confirmSendBtn = findByKey(modalTree, "confirm-send");
    assert.ok(confirmSendBtn);
    confirmSendBtn.props.onPress({});

    for (let i = 0; i < 8 && !reviewStarted; i++) await settleTick();
    assert.equal(reviewStarted, true);
    assert.equal(env.state.busy, true);

    const reviewingTree = h.render({ width: 864, height: 720 });
    const cancelReviewBtn = findByKey(reviewingTree, "cancel-review");
    assert.ok(cancelReviewBtn);
    assert.equal(cancelReviewBtn.props.disabled, false);

    cancelReviewBtn.props.onPress({});
    await flush();

    assert.equal(env.state.busy, false);
    assert.equal(submitCount, 0);
    assert.equal(env.state.queue.items[0].status, "pending");
    assert.equal(env.state.receipt?.kind, "warning");
    assert.equal(env.state.receipt?.text, "Review cancelled. Nothing was sent.");

    h.dispose();
});

test("onFocus and watcher refreshes keep state.cached false, avoid read-only/caption flashes, and preserve thread expansion and editor state", async () => {
    const { createAPI } = await import("./api.ts");
    const { setup } = await import("./init.ts");

    const wsId = "11111111-2222-4333-8444-555555555555";
    const senderConn = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const makeQueueJson = (secondReply) => JSON.stringify({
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
                topic: "Offline maps",
                originalPost: "Offline maps post",
                thread: [{
                    kind: "parent",
                    name: "Root Author",
                    handle: "@root",
                    postUrl: "https://x.com/root/status/100",
                    postDate: "2026-12-31T08:30:00Z",
                    text: "Parent context post",
                }],
                mode: "reply",
                status: "pending",
                originalReply: "Ada reply",
                replyText: "Ada reply",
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
                topic: "Compilers",
                originalPost: "Compilers post",
                mode: "reply",
                status: "pending",
                originalReply: secondReply,
                replyText: secondReply,
                originalDm: "",
                dmText: "",
                notes: "",
            },
        ],
    });
    const sampleLists = JSON.stringify({
        schemaVersion: 1,
        lists: [{ id: "list-1", name: "Outdoor", queries: ["offline maps"], cadence: "hourly" }],
    });

    const h = createWindowHarness({
        campAccount: makeCampAccount(wsId, "Acme", [{
            connection_id: senderConn,
            x_user_id: "987654321",
            handle: "tweety_sender",
            status: "connected",
            sent_replies_count: 5,
        }]),
        files: {
            ".opencode/outreach-queue.json": makeQueueJson("Grace reply v1"),
            ".opencode/outreach-lists.json": sampleLists,
        },
    });
    const env = setup(h.ctx, createAPI(h.ctx, true));
    await flush();

    env.select("101");
    env.expand();
    assert.equal(env.state.expanded, true);
    env.editors.reply.SetSelectionUtf16(2, 5);
    const versionBeforeFocus = env.editors.reply.Version();

    let releaseFocusRead = null;
    const holdFocusRead = new Promise((resolve) => { releaseFocusRead = resolve; });
    const origRead = h.services.Workspace.ReadFileAsync;
    h.services.Workspace.ReadFileAsync = async (p) => {
        await holdFocusRead;
        return origRead(p);
    };

    h.panels[0].onFocus({ sessionId: "ses_camp_team_scope1_tweety" });
    await settleTick();
    assert.equal(env.state.cached, false);
    const duringFocusTree = h.render({ width: 864, height: 720 });
    assert.equal(JSON.stringify(duringFocusTree).includes("Showing saved lists and replies · Loading fresh data…"), false);
    const focusField = findByKey(duringFocusTree, "reply-101");
    assert.ok(focusField);
    assert.equal(focusField.props.readOnly, false);

    releaseFocusRead();
    await flush();
    assert.equal(env.state.expanded, true);
    assert.equal(env.editors.reply.Version(), versionBeforeFocus);
    assert.deepEqual(env.editors.reply.SelectionUtf16(), { start: 2, stop: 5 });

    let releaseWatchRead = null;
    const holdWatchRead = new Promise((resolve) => { releaseWatchRead = resolve; });
    h.services.Workspace.ReadFileAsync = async (p) => {
        await holdWatchRead;
        return origRead(p);
    };
    h.disk.set(".opencode/outreach-queue.json", makeQueueJson("Grace reply v2"));
    h.fireWatch(".opencode/outreach-queue.json");
    await settleTick();
    assert.equal(env.state.cached, false);
    const duringWatchTree = h.render({ width: 864, height: 720 });
    assert.equal(JSON.stringify(duringWatchTree).includes("Showing saved lists and replies · Loading fresh data…"), false);
    assert.equal(findByKey(duringWatchTree, "reply-101").props.readOnly, false);

    releaseWatchRead();
    h.services.Workspace.ReadFileAsync = origRead;
    await flush();
    assert.equal(env.state.queue.items.find((i) => i.id === "102").replyText, "Grace reply v2");
    assert.equal(env.state.expanded, true);
    assert.equal(env.editors.reply.Version(), versionBeforeFocus);
    assert.deepEqual(env.editors.reply.SelectionUtf16(), { start: 2, stop: 5 });

    h.dispose();
});

test("decide() and consent() are blocked while cached data hydrates so Skip, Restore draft, and Confirm opt-in cannot abort load() or overwrite disk", async () => {
    const { createAPI } = await import("./api.ts");
    const { setup } = await import("./init.ts");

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
                topic: "Pending post",
                originalPost: "Pending post",
                mode: "reply",
                status: "pending",
                originalReply: "Ada draft",
                replyText: "Ada draft",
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
                topic: "Sent post",
                originalPost: "Sent post",
                mode: "reply",
                status: "sent",
                replyUrl: "https://x.com/i/web/status/500",
                originalReply: "Sent reply",
                replyText: "Sent reply",
                originalDm: "Follow-up DM",
                dmText: "Follow-up DM",
                notes: "",
            },
            {
                id: "103",
                name: "Linus",
                handle: "@linus",
                postUrl: "https://x.com/linus/status/103",
                postDate: "2026-12-31T07:00:00Z",
                topic: "Skipped post",
                originalPost: "Skipped post",
                mode: "reply",
                status: "skipped",
                originalReply: "Skipped reply",
                replyText: "Skipped reply",
                originalDm: "",
                dmText: "",
                notes: "",
            },
        ],
    });

    let writeCalls = 0;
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
        },
    });
    const origWrite = h.services.Workspace.WriteFileAsync;
    h.services.Workspace.WriteFileAsync = async (path, content) => {
        writeCalls++;
        return origWrite(path, content);
    };

    const env = setup(h.ctx, createAPI(h.ctx, true));
    await flush();

    h.setRouted({ id: "ses_other", serverId: "local", directory: "/Users/demo/other", agent: "camp-team-scope1-tweety" });
    await flush();

    h.disk.delete(".opencode/outreach-queue.json");
    let releaseRead = null;
    const holdRead = new Promise((resolve) => { releaseRead = resolve; });
    const origRead = h.services.Workspace.ReadFileAsync;
    h.services.Workspace.ReadFileAsync = async (p) => {
        await holdRead;
        return origRead(p);
    };

    h.setRouted({ id: "ses_camp_team_scope1_tweety", serverId: "local", directory: "/Users/demo/tweety", agent: "camp-team-scope1-tweety" });
    await settleTick();
    assert.equal(env.state.cached, true);

    env.select("101");
    const pendingTree = h.render({ width: 864, height: 720 });
    const skipBtn = findByKey(pendingTree, "skip");
    assert.ok(skipBtn);
    assert.equal(skipBtn.props.disabled, true);
    skipBtn.props.onPress({});
    env.decide("skip");
    assert.equal(env.state.queue.items.find((i) => i.id === "101").status, "pending");
    assert.equal(env.state.dirty, false);

    env.select("103");
    const skippedTree = h.render({ width: 864, height: 720 });
    const restoreBtn = findByKey(skippedTree, "restore");
    assert.ok(restoreBtn);
    assert.equal(restoreBtn.props.disabled, true);
    restoreBtn.props.onPress({});
    env.decide("restore");
    assert.equal(env.state.queue.items.find((i) => i.id === "103").status, "skipped");
    assert.equal(env.state.dirty, false);

    env.select("102", "dm");
    const dmTree = h.render({ width: 864, height: 720 });
    const consentBtn = findByKey(dmTree, "consent");
    assert.ok(consentBtn);
    assert.equal(consentBtn.props.disabled, true);
    consentBtn.props.onPress({});
    await env.consent();
    assert.equal(env.state.queue.items.find((i) => i.id === "102").optedInAt, undefined);
    assert.equal(env.state.dirty, false);
    assert.equal(writeCalls, 0);

    releaseRead();
    h.services.Workspace.ReadFileAsync = origRead;
    await flush();

    assert.equal(writeCalls, 0);
    assert.equal(h.disk.has(".opencode/outreach-queue.json"), false);
    assert.match(env.state.error, /Couldn’t read this folder/);
    assert.equal(env.state.cached, false);

    h.dispose();
});

test("New list form re-renders on name and queries edits and closing New list at narrow width returns to Lists instead of an existing list detail", async () => {
    const { createAPI } = await import("./api.ts");
    const { setup } = await import("./init.ts");

    const wsId = "11111111-2222-4333-8444-555555555555";
    const sampleLists = JSON.stringify({
        schemaVersion: 1,
        lists: [
            { id: "list-1", name: "Outdoor", queries: ["offline maps"], cadence: "hourly" },
            { id: "list-2", name: "Compilers", queries: ["incremental compiler"], cadence: "off" },
        ],
    });

    const createdSignals = [];
    const baseHarness = createWindowHarness({
        campAccount: makeCampAccount(wsId, "Acme", [{
            connection_id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
            x_user_id: "987654321",
            handle: "tweety_sender",
            status: "connected",
            sent_replies_count: 5,
        }]),
        files: {
            ".opencode/outreach-lists.json": sampleLists,
        },
    });
    const origCreateSignal = baseHarness.ctx.CreateSignal;
    baseHarness.ctx.CreateSignal = () => {
        const sig = origCreateSignal();
        createdSignals.push(sig);
        return sig;
    };

    const env = setup(baseHarness.ctx, createAPI(baseHarness.ctx, true));
    await flush();

    const changedSignal = createdSignals[0];
    let redrawCount = 0;
    changedSignal.Connect(() => { redrawCount++; });

    env.setTab("Lists");
    const initialListsTree = baseHarness.render({ width: 460, height: 720 });
    assert.ok(findByKey(initialListsTree, "listFilter"));
    assert.ok(findByKey(initialListsTree, "list:list-1"));
    assert.equal(findByKey(initialListsTree, "detail:list-1"), null);

    env.toggleSheet();
    assert.equal(env.state.sheet, true);
    assert.equal(env.state.listDetailOpen, true);
    const emptyFormTree = baseHarness.render({ width: 460, height: 720 });
    assert.ok(findByKey(emptyFormTree, "list-setup"));
    assert.equal(findByKey(emptyFormTree, "create-list").props.disabled, true);

    const beforeNameRedraws = redrawCount;
    const beforeNameVersion = env.version();
    env.editors.name.SetText("Backcountry Hikers");
    assert.ok(redrawCount > beforeNameRedraws);
    assert.notEqual(env.version(), beforeNameVersion);

    const beforeQueriesRedraws = redrawCount;
    env.editors.queries.SetText("q1\nq2\nq3\nq4\nq5\nq6");
    assert.ok(redrawCount > beforeQueriesRedraws);
    const overLimitTree = baseHarness.render({ width: 460, height: 720 });
    assert.ok(JSON.stringify(overLimitTree).includes("Enter up to 5 search queries (currently 6)."));
    assert.equal(findByKey(overLimitTree, "create-list").props.disabled, true);

    env.editors.queries.SetText("ridge maps\ntrail gps");
    const validFormTree = baseHarness.render({ width: 460, height: 720 });
    assert.equal(JSON.stringify(validFormTree).includes("Enter up to 5 search queries"), false);
    assert.equal(findByKey(validFormTree, "create-list").props.disabled, false);

    findByKey(validFormTree, "cancel-list").props.onPress({});
    assert.equal(env.state.sheet, false);
    assert.equal(env.state.listDetailOpen, false);
    const afterCancelTree = baseHarness.render({ width: 460, height: 720 });
    assert.ok(findByKey(afterCancelTree, "listFilter"));
    assert.ok(findByKey(afterCancelTree, "list:list-1"));
    assert.equal(findByKey(afterCancelTree, "detail:list-1"), null);

    env.toggleSheet();
    const sheetTree2 = baseHarness.render({ width: 460, height: 720 });
    findByKey(sheetTree2, "back").props.onPress({});
    assert.equal(env.state.sheet, false);
    assert.equal(env.state.listDetailOpen, false);
    const afterBackTree = baseHarness.render({ width: 460, height: 720 });
    assert.ok(findByKey(afterBackTree, "listFilter"));
    assert.equal(findByKey(afterBackTree, "detail:list-1"), null);

    env.toggleSheet();
    env.editors.name.KeyPressed.Fire("Escape");
    assert.equal(env.state.sheet, false);
    assert.equal(env.state.listDetailOpen, false);
    const afterEscapeTree = baseHarness.render({ width: 460, height: 720 });
    assert.ok(findByKey(afterEscapeTree, "listFilter"));
    assert.equal(findByKey(afterEscapeTree, "detail:list-1"), null);

    baseHarness.dispose();
});

test("Relay folder() re-verifies routed directory across in-flight awaits and inside files.write so switching session folders mid-call never reads or writes the wrong workspace", async (t) => {
    const { setup } = await import("./init.ts");

    const dirA = mkdtempSync(join(realpathSync(tmpdir()), "tweety-dir-a-"));
    const dirB = mkdtempSync(join(realpathSync(tmpdir()), "tweety-dir-b-"));
    t.after(() => {
        rmSync(dirA, { recursive: true, force: true });
        rmSync(dirB, { recursive: true, force: true });
    });
    mkdirSync(join(dirA, ".opencode"), { recursive: true });
    mkdirSync(join(dirB, ".opencode"), { recursive: true });

    const listsA = JSON.stringify({
        schemaVersion: 1,
        lists: [{ id: "due-a", name: "Folder A List", queries: ["offline maps"], cadence: "hourly" }],
    }) + "\n";
    const listsB = JSON.stringify({
        schemaVersion: 1,
        lists: [{ id: "list-b", name: "Folder B Private List", queries: ["unrelated"], cadence: "off" }],
    }) + "\n";
    const queueB = JSON.stringify({
        schemaVersion: 1,
        campaign: "Folder B",
        model: "prose-1",
        channel: "x",
        delivery: "direct",
        updatedAt: "2026-12-31T10:00:00Z",
        items: [{
            id: "9999",
            name: "Folder B Author",
            handle: "@folderb",
            postUrl: "https://x.com/folderb/status/9999",
            postDate: "2026-12-31T09:00:00Z",
            topic: "Folder B post",
            originalPost: "Folder B post",
            mode: "reply",
            status: "pending",
            originalReply: "Folder B reply",
            replyText: "Folder B reply",
            originalDm: "",
            dmText: "",
            notes: "",
        }],
    }) + "\n";
    writeFileSync(join(dirA, ".opencode", "outreach-lists.json"), listsA);
    writeFileSync(join(dirB, ".opencode", "outreach-lists.json"), listsB);
    writeFileSync(join(dirB, ".opencode", "outreach-queue.json"), queueB);

    const wsId = "aaaaaaaa-1111-4222-8333-444444444444";
    const senderConn = "cccccccc-1111-4222-8333-444444444444";
    const tweetySession = { id: "ses_camp_team_scope1_tweety", serverId: "local", directory: dirA, agent: "camp-team-scope1-tweety" };
    const otherSession = { id: "ses_other_folder", serverId: "local", directory: dirB, agent: "build" };

    const h = createWindowHarness({
        routed: tweetySession,
        campAccount: makeCampAccount(wsId, "Workspace A", [{
            connection_id: senderConn,
            x_user_id: "42",
            handle: "tweety_a",
            status: "connected",
            sent_replies_count: 12,
        }]),
    });

    const workspaceWritesByDir = new Map([[dirA, 0], [dirB, 0]]);
    let readHook = null;
    h.services.Workspace.ReadFileAsync = async (relPath) => {
        if (readHook) await readHook(relPath, h.services.Sessions.Routed()?.directory);
        const activeDir = h.services.Sessions.Routed()?.directory;
        const full = join(activeDir, relPath);
        if (!existsSync(full)) return { error: "ENOENT", text: "" };
        return { text: readFileSync(full, "utf8") };
    };
    h.services.Workspace.StatAsync = async (relPath) => {
        const activeDir = h.services.Sessions.Routed()?.directory;
        return { exists: existsSync(join(activeDir, relPath)) };
    };
    h.services.Workspace.WriteFileAsync = async (relPath, content) => {
        const activeDir = h.services.Sessions.Routed()?.directory;
        workspaceWritesByDir.set(activeDir, (workspaceWritesByDir.get(activeDir) || 0) + 1);
        mkdirSync(dirname(join(activeDir, relPath)), { recursive: true });
        writeFileSync(join(activeDir, relPath), String(content));
        return { ok: true };
    };
    h.services.Process.RunAsync = async (spec) => {
        if (spec.program !== "openwork-python") return { ok: false, stdout: "" };
        const res = spawnSync("python3", spec.args, { input: spec.stdin, encoding: "utf8" });
        return { ok: res.status === 0, stdout: res.stdout || "" };
    };

    let searchHook = null;
    const customApi = {
        accountChanged: signal(),
        campInfo: () => ({ profile: "prof-1", workspaceId: wsId, workspaceName: "Workspace A", binding: "standalone-search-1" }),
        openAccount() {},
        session: async () => "standalone-search-1",
        connections: async () => [{
            handle: "@tweety_a",
            connectionId: senderConn,
            accountId: senderConn,
            userId: "42",
            sentRepliesCount: 12,
        }],
        signIn: async () => "standalone-search-1",
        signOut: async () => {},
        cancel() {},
        search: async (_binding, query) => {
            if (searchHook) await searchHook();
            return {
                tweets: [{
                    id: "7001",
                    userName: "mapper",
                    name: "Mapper",
                    text: `Post for ${query}`,
                    createdAt: "2026-12-31T11:00:00Z",
                }],
            };
        },
    };

    setup(h.ctx, customApi);
    await flush();

    const waiting = new Map();
    h.provideBridge("camp.channel.mcp", {
        session: () => tweetySession.id,
        take(id) {
            const call = waiting.get(id) ?? null;
            waiting.delete(id);
            return call;
        },
    });

    function startRelay(method, params = {}) {
        const peer = h.provided.get("smore-x.tweety");
        const ticket = randomUUID();
        waiting.set(ticket, {
            workspaceId: peer.workspaceId,
            directory: dirA,
            sessionId: tweetySession.id,
            method,
            params,
        });
        assert.equal(peer.request(ticket), true);
        return { peer, ticket };
    }

    const initList = startRelay("tools/list");
    await flush();
    assert.equal(JSON.parse(initList.peer.take(initList.ticket)).ok, true);

    let releaseFirstRead = null;
    const firstReadGate = new Promise((resolve) => { releaseFirstRead = resolve; });
    let pausedOnce = false;
    readHook = async (relPath, activeDir) => {
        if (!pausedOnce && activeDir === dirA && relPath === ".opencode/outreach-queue.json") {
            pausedOnce = true;
            await firstReadGate;
        }
    };

    const call1 = startRelay("tools/call", {
        name: "tweety_stage_reply",
        arguments: {
            post_url: "https://x.com/alice/status/5001",
            post_text: "Switching during read",
            reply_text: "Safe in dirA",
        },
    });
    await settleTick();
    await settleTick();
    h.setRouted(otherSession);
    readHook = null;
    releaseFirstRead();
    await flush();

    const res1 = JSON.parse(call1.peer.take(call1.ticket));
    assert.equal(res1.ok, true);
    assert.equal(workspaceWritesByDir.get(dirB), 0);
    assert.equal(readFileSync(join(dirB, ".opencode", "outreach-queue.json"), "utf8"), queueB);
    assert.equal(readFileSync(join(dirB, ".opencode", "outreach-lists.json"), "utf8"), listsB);
    const savedA1 = JSON.parse(readFileSync(join(dirA, ".opencode", "outreach-queue.json"), "utf8"));
    assert.equal(savedA1.items.length, 1);
    assert.equal(savedA1.items[0].id, "5001");

    h.setRouted(tweetySession);
    await flush();

    let releaseWriteRead = null;
    const writeReadGate = new Promise((resolve) => { releaseWriteRead = resolve; });
    let dirAReadsInCall2 = 0;
    readHook = async (relPath, activeDir) => {
        if (activeDir === dirA && relPath === ".opencode/outreach-queue.json") {
            dirAReadsInCall2++;
            if (dirAReadsInCall2 === 2) {
                await writeReadGate;
            }
        }
    };

    const call2 = startRelay("tools/call", {
        name: "tweety_stage_reply",
        arguments: {
            post_url: "https://x.com/bob/status/5002",
            post_text: "Switching inside files.write",
            reply_text: "Also safe in dirA",
        },
    });
    for (let i = 0; i < 6 && dirAReadsInCall2 < 2; i++) await settleTick();
    assert.equal(dirAReadsInCall2, 2);
    h.setRouted(otherSession);
    readHook = null;
    releaseWriteRead();
    await flush();

    const res2 = JSON.parse(call2.peer.take(call2.ticket));
    assert.equal(res2.ok, true);
    assert.equal(workspaceWritesByDir.get(dirB), 0);
    assert.equal(readFileSync(join(dirB, ".opencode", "outreach-queue.json"), "utf8"), queueB);
    const savedA2 = JSON.parse(readFileSync(join(dirA, ".opencode", "outreach-queue.json"), "utf8"));
    assert.equal(savedA2.items.length, 2);
    assert.ok(savedA2.items.some((i) => i.id === "5002"));

    h.setRouted(tweetySession);
    await flush();

    let releaseSearch = null;
    const searchGate = new Promise((resolve) => { releaseSearch = resolve; });
    let searchStarted = false;
    searchHook = async () => {
        searchStarted = true;
        await searchGate;
    };

    const call3 = startRelay("tools/call", { name: "tweety_refresh_lists", arguments: {} });
    for (let i = 0; i < 8 && !searchStarted; i++) await settleTick();
    assert.equal(searchStarted, true);
    h.setRouted(otherSession);
    searchHook = null;
    releaseSearch();
    await flush();

    const res3 = JSON.parse(call3.peer.take(call3.ticket));
    assert.equal(res3.ok, true);
    assert.equal(res3.value.refreshed, 1);
    assert.equal(workspaceWritesByDir.get(dirB), 0);
    assert.equal(readFileSync(join(dirB, ".opencode", "outreach-queue.json"), "utf8"), queueB);
    assert.equal(readFileSync(join(dirB, ".opencode", "outreach-lists.json"), "utf8"), listsB);
    const savedA3 = JSON.parse(readFileSync(join(dirA, ".opencode", "outreach-queue.json"), "utf8"));
    assert.ok(savedA3.items.some((i) => i.id === "7001"));
    const savedListsA3 = JSON.parse(readFileSync(join(dirA, ".opencode", "outreach-lists.json"), "utf8"));
    assert.ok(savedListsA3.lists[0].lastTickedAt);

    h.dispose();
});

test("route() restores held unsaved edits in a folder with cached lists without setting state.cached or deadlocking save() and load()", async () => {
    const { createAPI } = await import("./api.ts");
    const { setup } = await import("./init.ts");

    const wsId = "11111111-2222-4333-8444-555555555555";
    const senderConn = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const dirA = "/Users/demo/tweety";
    const dirB = "/Users/demo/other";
    const filesByDir = new Map([
        [dirA, new Map([
            [".opencode/outreach-queue.json", JSON.stringify({
                schemaVersion: 1,
                campaign: "Launch",
                model: "prose-1",
                channel: "x",
                updatedAt: "2026-12-31T10:00:00Z",
                sender: { handle: "@tweety_sender", connectionId: senderConn, accountId: "987654321" },
                items: [{
                    id: "101",
                    name: "Ada",
                    handle: "@ada",
                    postUrl: "https://x.com/ada/status/101",
                    postDate: "2026-12-31T09:00:00Z",
                    topic: "Offline maps",
                    originalPost: "Offline maps post",
                    listId: "list-1",
                    mode: "reply",
                    status: "pending",
                    originalReply: "Initial reply",
                    replyText: "Initial reply",
                    originalDm: "",
                    dmText: "",
                    notes: "",
                }],
            }, null, 2) + "\n"],
            [".opencode/outreach-lists.json", JSON.stringify({
                schemaVersion: 1,
                lists: [{ id: "list-1", name: "Outdoor", queries: ["offline maps"], cadence: "hourly" }],
            }, null, 2) + "\n"],
        ])],
        [dirB, new Map()],
    ]);

    const h = createWindowHarness({
        routed: { id: "ses_a", serverId: "local", directory: dirA, agent: "camp-team-scope1-tweety" },
        campAccount: makeCampAccount(wsId, "Acme", [{
            connection_id: senderConn,
            x_user_id: "987654321",
            handle: "tweety_sender",
            status: "connected",
            sent_replies_count: 5,
        }]),
    });
    h.services.Workspace.ReadFileAsync = async (p) => {
        const map = filesByDir.get(h.services.Sessions.Routed()?.directory);
        if (!map || !map.has(p)) return { error: "ENOENT", text: "" };
        return { text: map.get(p) };
    };
    h.services.Workspace.StatAsync = async (p) => {
        const map = filesByDir.get(h.services.Sessions.Routed()?.directory);
        return { exists: !!map?.has(p) };
    };
    h.services.Workspace.WriteFileAsync = async (p, content) => {
        const map = filesByDir.get(h.services.Sessions.Routed()?.directory);
        map.set(p, String(content));
        return { ok: true };
    };

    const env = setup(h.ctx, createAPI(h.ctx, true));
    await flush();

    env.select("101");
    env.editors.reply.SetText("Edited reply held across folder switch");
    assert.equal(env.state.dirty, true);
    assert.equal(env.state.cached, false);

    h.setRouted({ id: "ses_b", serverId: "local", directory: dirB, agent: "camp-team-scope1-tweety" });
    await flush();

    h.setRouted({ id: "ses_a", serverId: "local", directory: dirA, agent: "camp-team-scope1-tweety" });
    assert.equal(env.state.cached, false);
    assert.equal(env.state.dirty, true);

    await flush();
    assert.equal(env.state.cached, false);
    assert.equal(env.state.dirty, false);
    assert.equal(env.state.error, "");
    assert.equal(env.state.lists.length, 1);

    const savedOnDisk = JSON.parse(filesByDir.get(dirA).get(".opencode/outreach-queue.json"));
    assert.equal(savedOnDisk.items[0].replyText, "Edited reply held across folder switch");

    const outboxTree = h.render({ width: 864, height: 720 });
    assert.equal(JSON.stringify(outboxTree).includes("Showing saved lists and replies · Loading fresh data…"), false);
    const replyField = findByKey(outboxTree, "reply-101");
    assert.ok(replyField);
    assert.equal(replyField.props.readOnly, false);
    assert.equal(findByKey(outboxTree, "skip").props.disabled, false);

    env.editors.reply.SetText("Conflicting local edit");
    assert.equal(env.state.dirty, true);
    h.setRouted({ id: "ses_b", serverId: "local", directory: dirB, agent: "camp-team-scope1-tweety" });
    await flush();

    const conflictingDisk = JSON.parse(filesByDir.get(dirA).get(".opencode/outreach-queue.json"));
    conflictingDisk.items[0].replyText = "Changed externally on disk";
    filesByDir.get(dirA).set(".opencode/outreach-queue.json", JSON.stringify(conflictingDisk, null, 2) + "\n");

    h.setRouted({ id: "ses_a", serverId: "local", directory: dirA, agent: "camp-team-scope1-tweety" });
    await flush();
    assert.equal(env.state.cached, false);
    assert.match(env.state.error, /The file changed on disk/);
    assert.equal(env.editors.reply.Text(), "Conflicting local edit");
    const conflictTree = h.render({ width: 864, height: 720 });
    assert.equal(findByKey(conflictTree, "reply-101").props.readOnly, false);

    h.dispose();
});

test("createList() clears incompatible listFilter and search query and reconciles listDetailOpen in split and narrow views", async () => {
    const { createAPI } = await import("./api.ts");
    const { setup } = await import("./init.ts");

    const wsId = "11111111-2222-4333-8444-555555555555";
    const senderConn = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const h = createWindowHarness({
        campAccount: makeCampAccount(wsId, "Acme", [{
            connection_id: senderConn,
            x_user_id: "987654321",
            handle: "tweety_sender",
            status: "connected",
            sent_replies_count: 5,
        }]),
        files: {
            ".opencode/outreach-lists.json": JSON.stringify({
                schemaVersion: 1,
                lists: [{ id: "list-hourly", name: "Outdoor", queries: ["offline maps"], cadence: "hourly" }],
            }),
        },
    });

    const env = setup(h.ctx, createAPI(h.ctx, true));
    await flush();

    env.setTab("Lists");
    env.setListFilter("Hourly");
    env.editors.search.SetText("outdoor");

    env.toggleSheet();
    assert.equal(env.state.sheet, true);
    assert.equal(env.state.cadence, "off");
    env.editors.name.SetText("Rust Tooling");
    env.editors.queries.SetText("cargo check\nrustc speed");

    await env.createList();
    await flush();

    const createdSplit = env.state.lists.find((l) => l.name === "Rust Tooling");
    assert.ok(createdSplit);
    assert.equal(env.state.sheet, false);
    assert.equal(env.state.listFilter, "All");
    assert.equal(env.editors.search.Text(), "");
    assert.equal(env.state.listId, createdSplit.id);
    assert.equal(env.state.listDetailOpen, true);

    const splitTree = h.render({ width: 864, height: 720 });
    assert.ok(findByKey(splitTree, `list:${createdSplit.id}`));
    assert.ok(findByKey(splitTree, `detail:${createdSplit.id}`));
    assert.equal(JSON.stringify(splitTree).includes("Select a list to inspect its queries and cadence."), false);

    env.setListFilter("Hourly");
    env.editors.search.SetText("outdoor");
    assert.equal(env.state.listDetailOpen, false);

    env.toggleSheet();
    env.editors.name.SetText("Design Systems");
    env.editors.queries.SetText("design tokens");
    await env.createList();
    await flush();

    const createdNarrow = env.state.lists.find((l) => l.name === "Design Systems");
    assert.ok(createdNarrow);
    assert.equal(env.state.sheet, false);
    assert.equal(env.state.listFilter, "All");
    assert.equal(env.editors.search.Text(), "");
    assert.equal(env.state.listId, createdNarrow.id);
    assert.equal(env.state.listDetailOpen, true);

    const narrowDetailTree = h.render({ width: 460, height: 720 });
    assert.ok(findByKey(narrowDetailTree, `detail:${createdNarrow.id}`));
    const backBtn = findByKey(narrowDetailTree, "back");
    assert.ok(backBtn);
    backBtn.props.onPress({});
    assert.equal(env.state.listDetailOpen, false);

    const narrowListTree = h.render({ width: 460, height: 720 });
    assert.ok(findByKey(narrowListTree, `list:${createdNarrow.id}`));
    assert.equal(findByKey(narrowListTree, `detail:${createdNarrow.id}`), null);

    h.dispose();
});

test("Debug -> Comment resolves moved chrome.ts and compose.ts controls and page anchors without misattributing to panel.ts", async () => {
    const { createAPI } = await import("./api.ts");
    const { setup } = await import("./init.ts");

    const chromeSrc = readFileSync(join(here, "chrome.ts"), "utf8");
    const composeSrc = readFileSync(join(here, "compose.ts"), "utf8");
    const panelSrc = readFileSync(join(here, "panel.ts"), "utf8");
    const lineOf = (src, needle, startsWithFn = false) => {
        const matches = src.split("\n").flatMap((line, idx) =>
            (startsWithFn ? line.trimStart().startsWith(needle) : line.includes(needle)) ? [idx + 1] : []);
        assert.equal(matches.length, 1, `expected unique line for ${needle}`);
        return matches[0];
    };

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
                topic: "Offline maps",
                originalPost: "Offline maps post",
                listId: "list-1",
                mode: "reply",
                status: "pending",
                originalReply: "Initial reply",
                replyText: "Edited reply",
                originalDm: "",
                dmText: "",
                notes: "",
                thread: [{
                    kind: "parent",
                    name: "Root",
                    handle: "@root",
                    postUrl: "https://x.com/root/status/100",
                    postDate: "2026-12-31T08:00:00Z",
                    text: "Parent post",
                }],
            },
            {
                id: "102",
                name: "Grace",
                handle: "@grace",
                postUrl: "https://x.com/grace/status/102",
                postDate: "2026-12-31T08:30:00Z",
                topic: "Compilers",
                originalPost: "Compiler post",
                listId: "list-1",
                mode: "reply",
                status: "pending",
                originalReply: "Grace reply",
                replyText: "Grace reply",
                originalDm: "",
                dmText: "",
                notes: "",
            },
        ],
    });
    const sampleLists = JSON.stringify({
        schemaVersion: 1,
        lists: [{ id: "list-1", name: "Outdoor", queries: ["offline maps"], cadence: "hourly" }],
    });

    const h = createWindowHarness({
        campAccount: makeCampAccount(wsId, "Acme", [{
            connection_id: senderConn,
            x_user_id: "987654321",
            handle: "tweety_sender",
            status: "connected",
            sent_replies_count: 5,
        }]),
        files: {
            "gui/plugin.toml": 'id = "smore-x"\nname = "S’more X"\nversion = "0.7.0"\ncontract = "1.22"\n',
            "gui/panel.ts": panelSrc,
            "gui/chrome.ts": chromeSrc,
            "gui/compose.ts": composeSrc,
            ".opencode/outreach-queue.json": sampleQueue,
            ".opencode/outreach-lists.json": sampleLists,
        },
    });
    const env = setup(h.ctx, createAPI(h.ctx, true));
    await flush();

    async function quoteFrom(width, pickKey, commentText) {
        const startCount = h.quotes.length;
        const tree1 = h.render({ width, height: 720, active: true });
        if (!findByKey(tree1, "sim-toolbar")) {
            findByKey(tree1, "debug").props.onPress({});
        }
        const toolbarTree = h.render({ width, height: 720, active: true });
        findByKey(toolbarTree, "comment").props.onPress({});
        if (pickKey) {
            const pickTree = h.render({ width, height: 720, active: true });
            const target = findByKey(pickTree, pickKey);
            assert.ok(target, `missing node ${pickKey}`);
            target.props.onPress({});
            await flush();
        }
        env.editors.comment.SetText(commentText);
        const readyTree = h.render({ width, height: 720, active: true });
        findByKey(readyTree, "add-comment").props.onPress({});
        await flush();
        assert.equal(h.quotes.length, startCount + 1);
        return h.quotes[h.quotes.length - 1];
    }

    env.openListOutbox("list-1");
    env.select("101");
    env.voice.state.message = "Mic unavailable";

    const outboxPageQuote = await quoteFrom(864, null, "Outbox page");
    assert.ok(outboxPageQuote.text.includes(`gui/compose.ts:${lineOf(composeSrc, "function outboxView(", true)}`));

    const replyFieldQuote = await quoteFrom(864, "reply-101", "Reply field");
    assert.ok(replyFieldQuote.text.includes(`gui/compose.ts:${lineOf(composeSrc, "function compose(", true)}`));

    const senderQuote = await quoteFrom(864, "sender", "Sender select");
    assert.ok(senderQuote.text.includes(`gui/chrome.ts:${lineOf(chromeSrc, "function senderSelect(", true)}`));

    const expandQuote = await quoteFrom(864, "thread", "Thread toggle");
    assert.ok(expandQuote.text.includes(`gui/chrome.ts:${lineOf(chromeSrc, "function conversation(", true)}`));

    const dictateQuote = await quoteFrom(864, "dictate", "Dictate button");
    assert.ok(dictateQuote.text.includes(`gui/compose.ts:${lineOf(composeSrc, 'button("dictate"')}`));

    const micOptionsQuote = await quoteFrom(864, "mic-options", "Mic options");
    assert.ok(micOptionsQuote.text.includes(`gui/compose.ts:${lineOf(composeSrc, 'iconBtn("chooseMic", "mic-options"')}`));

    const micSettingsQuote = await quoteFrom(864, "mic-settings", "Mic settings");
    assert.ok(micSettingsQuote.text.includes(`gui/compose.ts:${lineOf(composeSrc, 'button("chooseMic"')}`));

    const dismissVoiceQuote = await quoteFrom(864, "dismiss-voice", "Dismiss voice");
    assert.ok(dismissVoiceQuote.text.includes(`gui/compose.ts:${lineOf(composeSrc, 'iconBtn("chooseMic", "dismiss-voice"')}`));

    const resetQuote = await quoteFrom(864, "reset", "Reset draft");
    assert.ok(resetQuote.text.includes(`gui/compose.ts:${lineOf(composeSrc, 'iconBtn("reset", "reset"')}`));

    const sortQuote = await quoteFrom(864, "sort", "Sort button");
    assert.ok(sortQuote.text.includes(`gui/compose.ts:${lineOf(composeSrc, 'button("sort"')}`));

    const showAllQuote = await quoteFrom(864, "showAll", "Show all button");
    assert.ok(showAllQuote.text.includes(`gui/compose.ts:${lineOf(composeSrc, 'button("showAll"')}`));

    const outboxBackQuote = await quoteFrom(460, "back", "Outbox back");
    assert.ok(outboxBackQuote.text.includes(`gui/compose.ts:${lineOf(composeSrc, 'button("back"')}`));

    env.setTab("Lists");
    env.chooseList("list-1");
    const listsBackQuote = await quoteFrom(460, "back", "Lists back");
    assert.ok(listsBackQuote.text.includes(`gui/panel.ts:${lineOf(panelSrc, 'button("back"')}`));

    env.toggleSheet();
    const listNameQuote = await quoteFrom(460, "list-name", "List name field");
    assert.ok(listNameQuote.text.includes(`gui/compose.ts:${lineOf(composeSrc, "function listSetup(", true)}`));

    const cancelListQuote = await quoteFrom(460, "cancel-list", "Cancel list");
    assert.ok(cancelListQuote.text.includes(`gui/compose.ts:${lineOf(composeSrc, 'button("newList"')}`));

    const createListQuote = await quoteFrom(460, "create-list", "Create list");
    assert.ok(createListQuote.text.includes(`gui/compose.ts:${lineOf(composeSrc, 'button("createList"')}`));

    env.setTab("Settings");
    const settingsMicQuote = await quoteFrom(460, "chooseMic", "Settings mic");
    assert.ok(settingsMicQuote.text.includes(`gui/panel.ts:${lineOf(panelSrc, 'button("chooseMic"')}`));

    h.disk.delete("gui/chrome.ts");
    h.disk.delete("gui/compose.ts");
    h.setCampAccount(null);
    await flush();

    const gatePageQuote = await quoteFrom(460, null, "Gate page fallback");
    assert.ok(gatePageQuote.text.includes("gui/chrome.ts · gate"));

    const signInBtnQuote = await quoteFrom(460, "signIn", "Sign in button fallback");
    assert.ok(signInBtnQuote.text.includes("gui/core/fieldGuide.ts · nativeButton"));

    h.disk.set("gui/chrome.ts", chromeSrc);
    const gateLineQuote = await quoteFrom(460, null, "Gate page resolved");
    assert.ok(gateLineQuote.text.includes(`gui/chrome.ts:${lineOf(chromeSrc, "function gate(", true)}`));

    h.dispose();
});

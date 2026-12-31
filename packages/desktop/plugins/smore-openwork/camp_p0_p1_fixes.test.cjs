const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

const plain = (v) => JSON.parse(JSON.stringify(v));

function loadPluginModule(rel, extraMocks = {}) {
    const cache = new Map();
    const uiNode = (kind) => (props, children) => ({ kind, props, children });
    const defaultMocks = {
        "@opencode/ui": {
            row: uiNode("row"),
            col: uiNode("col"),
            frame: uiNode("frame"),
            text: (value, props) => ({ kind: "text", value, props }),
            icon: (name, props) => ({ kind: "icon", name, props }),
            image: (props) => ({ kind: "image", props }),
            button: (props) => ({ kind: "button", props }),
            spacer: (props) => ({ kind: "spacer", props }),
            box: (props, children) => ({ kind: "box", props, children }),
            field: (props) => ({ kind: "field", props }),
            badge: (props) => ({ kind: "badge", props }),
            select: (props) => ({ kind: "select", props }),
            progressBar: (props) => ({ kind: "progressBar", props }),
        },
        ...extraMocks,
    };
    const sandboxGlobals = {
        console,
        setTimeout,
        clearTimeout,
        Date,
        Math,
        JSON,
        Promise,
        Symbol,
        Map,
        Set,
        WeakMap,
        RegExp,
        Error,
        Array,
        Object,
        Number,
        String,
        Boolean,
        Uint8Array,
        task: {
            spawn: (fn) => fn(),
            defer: (fn) => fn(),
            wait: () => Promise.resolve(),
            delay: () => 0,
            cancel: () => {},
        },
    };
    function load(id) {
        if (Object.prototype.hasOwnProperty.call(defaultMocks, id)) return defaultMocks[id];
        const key = id.endsWith(".js") ? id : `${id}.js`;
        if (cache.has(key)) return cache.get(key).exports;
        const mod = { exports: {} };
        cache.set(key, mod);
        const file = join(__dirname, key);
        vm.runInNewContext(readFileSync(file, "utf8"), {
            ...sandboxGlobals,
            module: mod,
            exports: mod.exports,
            require: load,
        }, { filename: file });
        return mod.exports;
    }
    return load(rel);
}

test("[P0] effort variant is stripped for google-agy-acp/gemini-4-neon-high and preserved for variant-capable models", async () => {
    const modelVariants = loadPluginModule("./model_variants");
    const serverModels = [
        { providerID: "google-agy-acp", id: "gemini-4-neon-high", variants: [] },
        { providerID: "openai", id: "gpt-5.4", variants: [{ id: "low" }, { id: "medium" }, { id: "high" }] },
    ];

    assert.equal(
        modelVariants.resolveVariantForModel(serverModels, "google-agy-acp", "gemini-4-neon-high", "high"),
        "",
    );
    assert.equal(
        modelVariants.resolveVariantForModel(null, "google-agy-acp", "gemini-4-neon-high", "high"),
        "",
    );
    assert.equal(
        modelVariants.resolveVariantForModel(serverModels, "openai", "gpt-5.4", "high"),
        "high",
    );
    assert.equal(
        modelVariants.resolveVariantForModel(serverModels, "openai", "gpt-5.4", "ultra"),
        "",
    );

    const sanitized = modelVariants.sanitizeModelChoice(
        { providerId: "google-agy-acp", modelId: "gemini-4-neon-high", variant: "high" },
        serverModels,
    );
    assert.equal(sanitized.providerId, "google-agy-acp");
    assert.equal(sanitized.modelId, "gemini-4-neon-high");
    assert.equal(sanitized.variant, undefined);

    const calls = [];
    const Composer = {
        SetModel(pid, mid, variant) { calls.push(["SetModel", pid, mid, variant]); },
        SetVariant(variant) { calls.push(["SetVariant", variant]); return variant === ""; },
    };
    modelVariants.applyComposerModel(Composer, "google-agy-acp", "gemini-4-neon-high", "");
    assert.deepEqual(calls, [
        ["SetModel", "google-agy-acp", "gemini-4-neon-high", undefined],
        ["SetVariant", ""],
    ]);

    const written = [];
    const viewModels = loadPluginModule("./view_settings_models", {
        "./config": {
            write(_proc, _py, payload) {
                written.push(payload);
                return Promise.resolve({ ok: true, changed: true });
            },
        },
        "./kit": { init() {}, begin() {} },
    });
    await viewModels.saveDefault({}, { defaultModel: "google-agy-acp/gemini-4-neon-high", effort: "high" }, (k) => k, serverModels);
    assert.deepEqual(plain(written[0]), { providerID: "google-agy-acp", model: "gemini-4-neon-high" });

    const effortSpec = viewModels.effortOptionsFor(
        { values: { defaultModel: "google-agy-acp/gemini-4-neon-high", effort: "" }, supportedVariants: [] },
        false,
        (k) => k,
    );
    assert.equal(effortSpec.disabled, true);
    assert.deepEqual(plain(effortSpec.options), [{ value: "", label: "Default" }]);
});

test("[P1] OpenRouter and Free models are removed from Settings -> Platforms and Google/Antigravity reflects google-agy-acp", () => {
    const providers = loadPluginModule("./providers");
    assert.equal(providers.PRIMARY_ACCOUNTS.some((a) => a.key === "or" || a.serverId === "openrouter"), false);
    assert.equal(providers.SETUP_CARDS.some((c) => c.key === "free" || c.key === "or"), false);
    assert.equal(providers.SETUP_MORE_CARDS.some((c) => c.key === "free" || c.key === "or"), false);

    const accountPage = loadPluginModule("./account_page", {
        "./kit": { init() {}, begin() {} },
    });
    assert.equal(accountPage.PLATFORMS.some((p) => p.id === "openrouter" || p.id === "openrouter-free"), false);

    const camp = {
        readOnboarding: () => ({ account: "none", connected: {} }),
        ctx: {
            GetService(name) {
                if (name === "Models") {
                    return {
                        List: () => [
                            { providerId: "google-agy-acp", modelId: "gemini-4-neon-high", name: "Gemini Neon (High)", free: false, paid: false },
                            { providerId: "openrouter", modelId: "openrouter/free", name: "Free Models Router", free: true, paid: false },
                        ],
                    };
                }
                if (name === "App") return { Platform: "macos" };
                return {};
            },
        },
    };
    const rows = accountPage.platformRows(camp, (k) => k);
    const googleRow = rows.find((r) => r.id === "google");
    assert.ok(googleRow);
    assert.equal(googleRow.connected, true);
    assert.equal(rows.some((r) => r.id.includes("openrouter")), false);
});

test("[P1] S'more Cloud sign-in never overwrites Squad Lead/Helper models away from google-agy-acp/gemini-4-neon-high", () => {
    const squad = loadPluginModule("./squad");
    const Models = {
        List: () => [
            { providerId: "google-agy-acp", modelId: "gemini-4-neon-high", name: "Gemini Neon (High)", providerName: "Antigravity CLI (ACP)", free: false, paid: false },
            { providerId: "openrouter", modelId: "openrouter/free", name: "Free Models Router", free: true, paid: false },
        ],
    };
    const smoreModels = [
        { id: "grok-4.7", name: "Grok 4.7" },
        { id: "venice-uncensored-1.2", name: "Venice Uncensored 1.2" },
    ];
    const t = (k, args) => (args && args.name ? `${args.name} (S’more)` : k);
    const options = squad.buildModelOptions({ connected: { anti: true } }, Models, smoreModels, t);
    assert.equal(options.some((o) => o.value.startsWith("openrouter/")), false);
    assert.equal(options[0].value, "google-agy-acp/gemini-4-neon-high");

    // Unset squad lead/crew preserve the active New sessions default instead of flipping to S'more models.
    const resolvedUnset = squad.resolveSquadValues(
        { lead: "", crew: "", defaultModel: "", count: "4", effort: "" },
        { connected: { anti: true } },
        options,
        "google-agy-acp/gemini-4-neon-high",
    );
    assert.equal(resolvedUnset.defaultModel, "google-agy-acp/gemini-4-neon-high");
    assert.equal(resolvedUnset.lead, "google-agy-acp/gemini-4-neon-high");
    assert.equal(resolvedUnset.crew, "google-agy-acp/gemini-4-neon-high");

    // Explicitly configured squad models stay preserved even if options change.
    const resolvedSaved = squad.resolveSquadValues(
        { lead: "google-agy-acp/gemini-4-neon-high", crew: "google-agy-acp/gemini-4-neon-high", defaultModel: "google-agy-acp/gemini-4-neon-high", count: "4", effort: "" },
        { connected: {} },
        [{ value: "smore/grok-4.7", label: "Grok 4.7 (S’more)" }],
        "google-agy-acp/gemini-4-neon-high",
    );
    assert.equal(resolvedSaved.lead, "google-agy-acp/gemini-4-neon-high");
    assert.equal(resolvedSaved.crew, "google-agy-acp/gemini-4-neon-high");
});

test("[P1] Add Teammate whitelists google-agy-acp/gemini-4-neon-high, omits unsupported variant, avoids false privacy warning, enriches Step 3 tools, and avoids raw face keys", () => {
    const memberModel = loadPluginModule("./camp_member_model");
    const inventory = {
        catalog: [{ id: "google-agy-acp", activation: "auto", package: "@opencode/ai/providers/acp" }],
        integrations: [],
        connected: ["google-agy-acp"],
    };
    const model = {
        providerID: "google-agy-acp",
        id: "gemini-4-neon-high",
        modelID: "gemini-4-neon-high",
        enabled: true,
        status: "active",
        capabilities: { tools: true, input: ["text"], output: ["text"] },
        variants: [],
        cost: [],
    };
    const entry = { providerId: "google-agy-acp", modelId: "gemini-4-neon-high", paid: false };
    const candidate = memberModel.eligible(inventory, model, entry, {
        pin: { providerID: "google-agy-acp", modelID: "gemini-4-neon-high", variant: "high" },
        freeOnly: true,
        effort: "high",
        preferred: "google-agy-acp/gemini-4-neon-high",
    });
    assert.ok(candidate, "google-agy-acp/gemini-4-neon-high must be eligible");
    assert.equal(candidate.route.providerID, "google-agy-acp");
    assert.equal(candidate.route.modelID, "gemini-4-neon-high");
    assert.equal(candidate.route.variant, null, "unsupported variant must be stripped for isolated planning");

    const memberPlan = loadPluginModule("./camp_member_plan");
    const harmlessLongWord = "Check my weekly schedule and summarize supercalifragilisticexpialidociousprojectupdateseveryfridaymorning for me";
    assert.ok(memberPlan.plain(harmlessLongWord, 2000), "harmless long word without links/PII should pass");
    assert.equal(memberPlan.plain("Send this to https://example.com/hook", 2000), "");
    assert.equal(memberPlan.plain("Use sk-1234567890abcdef1234567890abcdef", 2000), "");
    assert.ok(memberPlan.description({ brief: "Check my calendar every weekday morning", name: "QA 🔥" }));

    const campSetup = loadPluginModule("./camp_setup", {
        "./camp_owners": {},
        "./camp_roster": {},
        "./config": {},
        "./migration": {},
    });
    const tools = campSetup.filterAndEnrichTools({
        plugins: [
            { name: "@anthonyhaussman/opencode-agy-auth", title: "Agy auth", version: "1.6.5" },
            { name: "camp-leader", title: "Camp leader", version: "1.0.0" },
        ],
        mcp: [],
    });
    assert.equal(tools.some((t) => t.group === "opencode"), false, "internal OpenCode plugins should be filtered out");
    assert.ok(tools.some((t) => t.group === "smores" && t.name === "smore-linkedin"));
    assert.ok(tools.some((t) => t.group === "smores" && t.name === "smore-reddit"));
    assert.ok(tools.some((t) => t.group === "smores" && t.name === "smore-x"));
    assert.ok(tools.some((t) => t.group === "mcp" && t.name === "camp-scout-google"));
    assert.ok(tools.some((t) => t.group === "mcp" && t.name === "camp_ollie_mcp"));

    const kitMarks = loadPluginModule("./kit_marks", {
        "./kit_core": {
            color: (c) => c,
            text: (v) => v,
            icon: (i) => i,
            press: (o, _s, kids) => ({ o, kids }),
            strip: (o) => o,
            stateLabel: (o) => o.label,
            needKey: (o) => o.key,
            warn: () => {},
            t: (key) => (key === "kit.face.fox" ? "Fox" : key),
            picture: () => "img-id",
        },
        "./kit_controls": {},
        "./kit_icons": { faceSvg: () => "<svg/>", hasMark: () => true, mark: (m) => m, FLAME_SVG: "<svg/>" },
    });
    assert.equal(kitMarks.faceLabel("plugin-rufus-1"), "Rufus");
    assert.equal(kitMarks.faceLabel("plugin-ollie-2"), "Ollie");
    assert.equal(kitMarks.faceLabel("fox"), "Fox");
    assert.equal(kitMarks.faceLabel("plugin-rufus-1", ""), "");
});

test("[P1] Ollie exact descriptor registers cleanly with cross-VM null-prototype objects and array-like jobs/choices", () => {
    const bpText = readFileSync(join(__dirname, "../smore-linkedin/blueprint.ts"), "utf8");
    const svgMatch = bpText.match(/const otter = `([\s\S]*?)`/);
    assert.ok(svgMatch, "should read Ollie otter SVG from smore-linkedin/blueprint.ts");
    const faces = loadPluginModule("./camp_faces");
    assert.equal(faces.validFace(svgMatch[1]), true, "Ollie otter SVG must pass camp_faces validation");

    const teammates = loadPluginModule("./camp_plugin_teammates", {
        "./camp_owners": { install() {}, mark() {}, refreshPlugin() {}, refresh() {} },
        "./config": {},
        "./migration": {},
    });

    // Simulate cross-VM PsychoScript Data::Map objects (null prototype) and array-like lists.
    const mapObj = (obj) => Object.assign(Object.create(null), obj);
    const arrayLike = (items) => {
        const out = Object.create(null);
        items.forEach((v, i) => { out[String(i)] = v; });
        out.length = items.length;
        return out;
    };
    const ollieCrossVm = mapObj({
        id: "ollie",
        pluginId: "smore-linkedin",
        name: "Ollie",
        role: "LinkedIn outreach",
        faceSvg: svgMatch[1],
        line: "Finds reasons to reach out and flags LinkedIn replies that need you",
        says: "Who would you like to meet on LinkedIn?",
        panelId: "smore-linkedin:main",
        slash: "/smore-linkedin",
        requiresSmoreAuth: true,
        jobs: arrayLike([
            mapObj({
                id: "signal-hunt",
                title: "Signal hunt",
                line: "Find new leads and show what makes each one worth contacting",
                choices: arrayLike(["wd-0900", "twice", "hourly"]),
                prompt: "Use my playbook and S’more to find LinkedIn leads across all result pages.",
            }),
            mapObj({
                id: "inbox-check",
                title: "Inbox check",
                line: "Summarize LinkedIn conversations waiting for your reply",
                choices: arrayLike(["twice", "hourly", "wd-0900"]),
                prompt: "Read all pages of my LinkedIn inbox in S’more.",
            }),
        ]),
    });

    const parsed = teammates.descriptor(ollieCrossVm);
    assert.equal(parsed.id, "ollie");
    assert.equal(parsed.jobs.length, 2);
    assert.deepEqual(parsed.jobs[0].choices, ["wd-0900", "twice", "hourly"]);
});

test("[P1] starterPresetIds preserves active starter teammates and Switch workspace pins footer outside scrolling body", () => {
    const campTeam = loadPluginModule("./camp_team", {
        "./camp_owners": {},
        "./config": {},
        "./migration": {},
    });
    assert.deepEqual(
        plain(campTeam.starterPresetIds([{ id: "scout", preset: "scout" }, { id: "hoot", preset: "hoot" }, { id: "penny", preset: "penny" }, { id: "rivet", preset: "rivet" }, { id: "rufus", preset: "rufus", pluginId: "smore-reddit" }])),
        ["scout", "hoot", "penny", "rivet"],
    );
    assert.deepEqual(plain(campTeam.starterPresetIds([])), ["scout", "hoot"]);

    const kitStub = {
        init() {},
        begin() {},
        dialogHeader: (props) => ({ kind: "dialogHeader", props }),
        dialogBody: (props, children) => ({ kind: "dialogBody", props, children }),
        dialogFooter: (props, left, right) => ({ kind: "dialogFooter", props, left, right }),
        list: (props, children) => ({ kind: "list", props, children }),
        row: (props, children) => ({ kind: "row", props, children }),
        pick: (props) => ({ kind: "pick", props }),
        text: (value) => ({ kind: "text", value }),
        button: (props) => ({ kind: "button", props }),
        empty: (text) => ({ kind: "empty", text }),
    };
    const accountDialogs = loadPluginModule("./account_dialogs", { "./kit": kitStub });
    const view = { dark: false, Memo: (_k, _v, fn) => fn(), Handler: (fn) => fn };
    const account = {
        text: (k) => k,
        num: (n) => String(n),
        version: () => "1",
        choice: () => "ws-1",
        state: () => ({
            phase: "ready",
            workspaces: Array.from({ length: 20 }, (_, i) => ({ id: `ws-${i}`, name: `Workspace ${i}`, role: "admin", members: 3 })),
        }),
        creditsOf: () => 1000,
        closeWorkspaces() {},
        chooseWorkspace() {},
        confirmWorkspace() {},
    };
    const tree = accountDialogs.draw(view, { props: { dialog: "workspaces", account } }, {});
    assert.equal(tree.children.length, 3);
    assert.equal(tree.children[0].kind, "dialogHeader");
    assert.equal(tree.children[1].kind, "dialogBody");
    assert.equal(tree.children[1].props.scrollY, true);
    assert.ok(tree.children[1].props.maxH > 0);
    assert.equal(tree.children[2].kind, "dialogFooter");
});

test("[P0] sessionModels draft initialization strips invalid High effort on google-agy-acp/gemini-4-neon-high", async () => {
    const signal = () => {
        const listeners = [];
        return {
            Version: () => 0,
            Connect: (fn) => listeners.push(fn),
            Fire: (...a) => listeners.forEach((fn) => fn(...a)),
        };
    };
    const setModelCalls = [];
    const setVariantCalls = [];
    const Composer = {
        Active: () => true,
        Text: () => "",
        Model: () => ({ providerId: "google-agy-acp", modelId: "gemini-4-neon-high", variant: "high" }),
        SetModel: (pid, mid, variant) => setModelCalls.push({ pid, mid, variant }),
        SetVariant: (variant) => { setVariantCalls.push(variant); return variant === ""; },
        PickerChanged: signal(),
    };
    const Models = {
        List: () => [{ providerId: "google-agy-acp", modelId: "gemini-4-neon-high", name: "Gemini Neon (High)", free: false, paid: false }],
        Changed: signal(),
    };
    const Server = {
        IsLive: () => true,
        Connected: signal(),
        OnEvent: () => signal(),
        RequestAsync: async (_m, path) => {
            if (path === "/api/model/default") {
                return { ok: true, json: { data: { providerID: "google-agy-acp", id: "gemini-4-neon-high", variant: "high" } } };
            }
            if (path === "/api/model") {
                return { ok: true, json: { data: [{ providerID: "google-agy-acp", id: "gemini-4-neon-high", variants: [] }] } };
            }
            return { ok: false };
        },
    };
    let squadData = { defaultModel: "google-agy-acp/gemini-4-neon-high", effort: "high", lead: "", crew: "", count: "4" };
    const storeVal = { Get: () => squadData, Set: (v) => { squadData = v; }, Changed: signal() };
    const written = [];
    const viewModels = loadPluginModule("./view_settings_models", {
        "./config": {
            write: async (_p, _py, payload) => { written.push(payload); return { ok: true, changed: true }; },
        },
        "./kit": { init() {}, begin() {} },
    });
    const services = {
        Tabs: { List: () => [{ id: "draft-1", kind: "draft", active: true }], Changed: signal() },
        App: { Route: () => ({ kind: "draft" }), RouteChanged: signal() },
        Models,
        Composer,
        Server,
        Dialog: {},
        Store: { Value: () => storeVal },
        Process: {},
        I18n: { T: (k) => k, Number: String, Direction: () => "ltr", Locale: () => ({ id: "en" }) },
    };
    const camp = {
        ctx: { GetService: (n) => services[n], Disposing: signal() },
        squad: {
            read: () => squadData,
            update: (patch) => { squadData = Object.assign({}, squadData, patch); },
        },
    };
    viewModels.sessionModels(camp);
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(setModelCalls.length >= 1, "Composer.SetModel should be called for draft tab");
    assert.deepEqual(plain(setModelCalls[0]), { pid: "google-agy-acp", mid: "gemini-4-neon-high" });
    assert.ok(setVariantCalls.includes(""), "Composer.SetVariant('') should clear stale High variant");
    assert.ok(written.length >= 1, "reconcile should strip invalid variant from opencode.json");
    assert.deepEqual(plain(written[0]), { providerID: "google-agy-acp", model: "gemini-4-neon-high" });
});

test("[P1] camp.smore.mcp exposes workspaceName alongside workspaceId when available", () => {
    const signal = () => {
        const listeners = [];
        return {
            Version: () => 0,
            Connect: (fn) => listeners.push(fn),
            Fire: (...a) => listeners.forEach((fn) => fn(...a)),
        };
    };
    const provided = new Map();
    const storeMap = new Map([
        ["account", { workspaceId: "ws-aligned" }],
        ["onboarding", { account: "in", userId: "usr-1" }],
        ["ollie-account", { userId: "usr-1", profile: "prof-1" }],
    ]);
    const services = {
        Store: {
            Value: (key, init) => {
                if (!storeMap.has(key)) storeMap.set(key, init);
                return {
                    Get: () => storeMap.get(key),
                    Set: (v) => storeMap.set(key, v),
                    Changed: signal(),
                };
            },
        },
        Contracts: {
            Provide: (name, obj) => { provided.set(name, obj); return { Withdraw() {} }; },
            Use: () => ({ Get: () => null, Generation: () => 0, Changed: signal() }),
        },
        Server: { IsLocal: () => true, IsLive: () => true, CanWrite: () => true, Connected: signal(), OnEvent: () => signal() },
        Servers: { Current: () => "local", Changed: signal() },
        Process: {},
        System: { RandomId: () => "rand-1" },
        Sessions: { Changed: signal(), StatusChanged: signal(), List: () => [], Get: () => null },
    };
    const ollieMcp = loadPluginModule("./camp_ollie_mcp", {
        "./camp_owners": { install() {}, mark() {}, refreshPlugin() {}, refresh() {} },
        "./config": {},
        "./migration": {},
    });
    ollieMcp.install({
        forced: false,
        ollieUser: "usr-1",
        changed: signal(),
        readOnboarding: () => ({ account: "in", userId: "usr-1" }),
        account: { state: () => ({ phase: "ready", workspace: { id: "ws-aligned", name: "Aligned" } }) },
        team: { roster: { scope: () => "s", isCurrent: () => true, read: () => ({ available: false, members: [] }), changed: signal() }, state: { phase: "closed" }, changed: signal() },
        ctx: { GetService: (n) => services[n], Disposing: signal(), AddCommand() {} },
    });
    const passive = provided.get("camp.smore.mcp");
    assert.ok(passive);
    assert.equal(passive.workspaceId, "ws-aligned");
    assert.equal(passive.workspaceName, "Aligned");
    assert.equal(typeof passive.openAccount, "function");
    assert.equal(passive.account.profile, "prof-1");
    assert.equal(passive.account.workspaceId, "ws-aligned");
    assert.equal(passive.account.workspaceName, "Aligned");
    assert.equal(passive.request, undefined);
    assert.equal(passive.sidebarRequest, undefined);
    assert.equal(passive.xRequest, undefined);
    for (const id of ["camp.smore.mcp.linkedin", "camp.smore.mcp.reddit", "camp.smore.mcp.x"]) {
        const channel = provided.get(id);
        assert.ok(channel && channel.account, id);
        assert.equal(channel.account.workspaceId, "ws-aligned");
        assert.equal(channel.account.workspaceName, "Aligned");
        assert.equal(channel.account.profile, "prof-1");
    }
});

test("[P1] PsychoScript plugins avoid callable Symbol() across smore-openwork and channel plugins", () => {
    const fs = require("node:fs");
    const path = require("node:path");
    const pluginsRoot = path.resolve(__dirname, "..");
    const dirs = ["smore-openwork", "smore-linkedin", "smore-reddit", "smore-x"];
    const hits = [];
    function scan(dir) {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                scan(full);
            } else if ((entry.name.endsWith(".js") || entry.name.endsWith(".ts")) && !entry.name.endsWith(".test.cjs")) {
                const src = fs.readFileSync(full, "utf8");
                if (/\bSymbol\s*\(/.test(src)) hits.push(path.relative(pluginsRoot, full));
            }
        }
    }
    for (const d of dirs) scan(path.join(pluginsRoot, d));
    assert.deepEqual(hits, [], `Unexpected callable Symbol() in PsychoScript plugins: ${hits.join(", ")}`);
});

test("[P2] pinned channel presets render as Open in /team and invoke openPluginPanel without mutating stage:new draft", () => {
    const signal = () => {
        const listeners = [];
        return { Version: () => 0, Connect: (fn) => listeners.push(fn), Fire: (...a) => listeners.forEach((fn) => fn(...a)) };
    };
    const campTeam = loadPluginModule("./camp_team", {
        "./camp_owners": { install() {}, mark() {}, refreshPlugin() {}, refresh() {} },
        "./config": {},
        "./migration": {},
    });
    const olliePreset = campTeam.addPlugin({
        id: "ollie",
        pluginId: "smore-linkedin",
        name: "Ollie",
        role: "LinkedIn outreach",
        line: "Find buying signals",
        says: "Open /smore-linkedin",
        panelId: "smore-linkedin:main",
        slash: "/smore-linkedin",
        requiresSmoreAuth: true,
        jobs: [{ id: "signal-hunt", title: "Signal hunt", line: "Hunt", choices: ["hourly"], prompt: "Hunt" }],
    }, "otter");
    let opened = 0;
    olliePreset.openPanel = () => { opened++; };
    assert.ok(campTeam.channelFor(olliePreset));
    assert.equal(campTeam.isPanelOnlyPlugin(olliePreset), false);

    const storeMap = new Map();
    const Store = {
        Value: (k, init) => {
            if (!storeMap.has(k)) storeMap.set(k, init);
            return { Get: () => storeMap.get(k), Set: (v) => storeMap.set(k, v), Changed: signal(), Version: () => 0 };
        },
        Memory: (k, init) => {
            if (!storeMap.has(k)) storeMap.set(k, init);
            return { Get: () => storeMap.get(k), Set: (v) => storeMap.set(k, v), Changed: signal(), Version: () => 0 };
        },
    };
    const liveRoster = {
        team: () => Store.Value("camp", campTeam.DEFAULT_TEAM).Get(),
        save: (t) => { Store.Value("camp", campTeam.DEFAULT_TEAM).Set(t); return true; },
        changed: signal(),
        scope: () => "s",
        isCurrent: () => true,
    };
    const campSetup = loadPluginModule("./camp_setup", {
        "./camp_team": campTeam,
        "./camp_owners": { install() {}, mark() {}, refreshPlugin() {}, refresh() {} },
        "./camp_roster": { install: () => liveRoster },
        "./config": {},
        "./migration": {},
    });
    const editor = () => ({ Text: () => "", SetText() {}, Changed: signal(), KeyPressed: signal(), Version: () => 0 });
    const ctx = {
        GetService: (name) => name === "Store" ? Store : { FromSvg: () => "img", IsLive: () => false, IsLocal: () => true },
        CreateSignal: signal,
        CreateEditor: editor,
        AddSlot() {},
        AddCommand() {},
        AddDialog() {},
        AddPage() {},
        AddPopover() {},
        Disposing: signal(),
    };
    const setup = campSetup.install(ctx, {
        Store,
        Server: { IsLive: () => false, IsLocal: () => true, OnEvent: () => signal() },
        Process: {},
        Sessions: { Changed: signal(), StatusChanged: signal(), List: () => [], Get: () => null },
        Tabs: {},
        Images: { FromSvg: () => "img" },
        Notifications: {},
        Toast: { Info() {} },
        Layout: { OpenPanel() {}, PanelState: () => "closed" },
        Commands: { Run: () => true },
        usableModel: () => null,
        cannotRun: () => false,
    });
    setup.open("team");
    assert.equal(setup.state.phase, "team");
    setup.togglePreset(olliePreset);
    assert.equal(opened, 1);
    assert.equal(setup.state.phase, "closed");
    const teamData = liveRoster.team();
    assert.equal(teamData.stage, "new");
    assert.deepEqual(plain(teamData.members), []);
});

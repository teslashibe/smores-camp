const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { stripTypeScriptTypes } = require("node:module");
const { compileFunction } = require("node:vm");
const test = require("node:test");
const desktop = path.resolve(__dirname, "../../../..");
const task = { spawn: fn => fn(), wait: async () => {} };

function load(name, deps = {}, expose = "") {
    const source = readFileSync(path.join(desktop, "plugins/smore-openwork", name + ".js"), "utf8");
    const extra = name === "camp_team" ? "\nmodule.exports.createSessionAsync = createSessionAsync;" : expose;
    const mod = { exports: {} };
    compileFunction(source + extra, ["module", "exports", "require", "task"])(mod, mod.exports,
        id => deps[id] || load(id.slice(2)), task);
    return mod.exports;
}

function signal() {
    const handlers = [];
    return { Connect: fn => handlers.push(fn), Fire: (...args) => handlers.forEach(fn => fn(...args)), Version: () => 1 };
}

function editor() {
    let value = "";
    const Changed = signal();
    return { Changed, Text: () => value, SetText: text => { value = text; Changed.Fire(text); } };
}

function policy() {
    const source = readFileSync(path.join(desktop, "../core/src/permission.ts"), "utf8");
    const slice = (from, to) => {
        const first = source.indexOf(from);
        const last = source.indexOf(to, first);
        assert.ok(first >= 0 && last > first);
        return source.slice(first, last).replace(/^export /gm, "");
    };
    const ts = slice("const marker =", "\n") + "\n" + slice("const locked =", "export function memberReference") +
        slice("function binding(", "const memberIDs =");
    return compileFunction(stripTypeScriptTypes(ts) + "\nreturn {binding, memberAllows};")();
}

async function exercise() {
    const team = load("camp_team");
    const roster = { team: () => ({ members: [] }), isCurrent: () => true, scope: () => "local", save: () => true };
    const setup = load("camp_setup", {
        "@opencode/ui": {}, "./camp_team": team, "./camp_roster": { install: () => roster },
        "./camp_owners": { install() {}, mark() {} },
    });
    let request;
    const Server = { EncodeUri: encodeURIComponent, OnEvent: signal, async RequestAsync(method, url, body) {
        if (url === "/api/session" && method === "POST") request = body;
        return { ok: true, json: { data: body } };
    } };
    const Store = { Value: () => ({ Changed: signal(), Get: () => null, Set() {} }) };
    let saved;
    team.listToolsAsync = async () => [{ name: "fixture", status: "connected" }];
    team.listPluginsAsync = async () => [{ name: "camp-outline", title: "Outline" }];
    team.withTurn = (_, run) => run();
    team.applyAsync = async (env, draft) => {
        saved = draft.members[0];
        saved.scope = env.scope;
        saved.dir = "/camp/qa";
        saved.sessionId = await team.createSessionAsync(Server, saved, null, team.fixedSessionId(saved));
        return { ok: true, team: draft };
    };
    const wizard = setup.install({ CreateSignal: signal, CreateEditor: editor, AddSlot() {}, AddCommand() {}, Disposing: signal() },
        { Server, Store, Tabs: { Open() {} }, usableModel: () => null });
    wizard.open("own");
    wizard.editors.ownName.SetText("Finch");
    wizard.editors.ownDoes.SetText("Use Fixture and Outline to draft a summary");
    await new Promise(resolve => setImmediate(resolve));
    wizard.next();
    wizard.next();
    assert.equal(wizard.state.phase, "tools");
    for (const id of ["mcp:fixture", "plugin:camp-outline"]) {
        assert.equal(wizard.state.own.tools[id], true);
        wizard.toggleTool(id);
    }
    await wizard.loadTools();
    await wizard.finish();
    assert.deepEqual(saved.tools, []);
    assert.equal(request.agent, team.agentId(saved));
    const { binding, memberAllows } = policy();
    const access = binding([{ ...request, time: {} }], request.location, request.agent);
    for (const action of ["fixture_search", "camp_outline"]) {
        assert.equal(memberAllows(undefined, action, ["*"]), true);
        assert.equal(memberAllows(access, action, ["*"]), false);
    }
}
async function checkReview() {
    const { reviewWizard } = load("camp_member_plan");
    const ownDoes = editor();
    const team = { state: { phase: "own" }, editors: { ownName: editor(), ownDoes }, changed: signal(),
        ownName: () => "Finch", roster: { changed: signal(), scope: () => "local", isCurrent: scope => scope === "local" } };
    const services = { Server: { Connected: signal(), OnEvent: signal }, Models: { Changed: signal() } };
    const camp = { team, ctx: { GetService: name => services[name], CreateSignal: signal, Disposing: signal() },
        readOnboarding: () => ({ workspaceDir: "/camp/qa" }), models: { usable: () => ({ providerId: "local", modelId: "model" }) } };
    let release;
    const slow = new Promise(resolve => { release = resolve; });
    const discovery = load("camp_member_catalog");
    const selector = { select: async input => input.brief === "Research guests" ? slow : input.pin };
    const review = reviewWizard(camp, () => selector, options => discovery.discover({ ...options, Server: undefined, Servers: undefined }));
    ownDoes.SetText("Research guests");
    await new Promise(resolve => setImmediate(resolve));
    ownDoes.SetText("Draft podcast notes");
    await new Promise(resolve => setImmediate(resolve));
    release({ modelID: "previous" });
    await new Promise(resolve => setImmediate(resolve));
    const state = review.read();
    assert.equal(state.checking, false);
    assert.equal(state.route.modelID, "model");
    assert.ok(state.draft.jobs.some(job => job.id === "duty-draft"));
    assert.ok(state.tools.candidates.some(item => item.id === "camp-outline" && item.state === "unknown"));
    assert.deepEqual(state.tools.capabilities, []);
    team.state.phase = "closed";
    team.changed.Fire();
    assert.equal(review.read(), null);
}
test("the wizard rechecks planning eligibility on model and effort changes alone", async () => {
    const picker = signal();
    const services = { Server: { Connected: signal(), OnEvent: signal }, Models: { Changed: signal() },
        Composer: { PickerChanged: picker } };
    const team = { state: { phase: "own" }, editors: { ownName: editor(), ownDoes: editor() }, changed: signal(),
        ownName: () => "Finch", roster: { changed: signal(), scope: () => "local", isCurrent: () => true } };
    let choice = { providerId: "local", modelId: "unavailable", variant: "low" };
    const camp = { team, ctx: { GetService: name => services[name], CreateSignal: signal, Disposing: signal() },
        readOnboarding: () => ({ workspaceDir: "/camp/qa" }), models: { usable: () => choice } };
    const selector = { select: async ({ pin }) => pin.modelID === "available" ? pin : null };
    const review = load("camp_member_plan").reviewWizard(camp, () => selector, async () => ({}));
    team.editors.ownDoes.SetText("Draft podcast notes");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(review.read().route, null);
    choice = { ...choice, modelId: "available" };
    picker.Fire("model");
    assert.equal(review.read().checking, true);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(review.read().route.modelID, "available");
    choice = { ...choice, variant: "high" };
    picker.Fire();
    assert.equal(review.read().checking, true);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(review.read().route.variant, "high");
});

test("the wizard tracks composer picks and drops them across tabs, workspaces and closing", async () => {
    const fallback = { providerId: "openrouter", modelId: "tencent/hy4.1-flash" };
    let choice = { providerId: "openrouter", modelId: "nvidia/nemotron-3.5-super-vl:free", variant: "high" };
    let active = true;
    let tab = "draft";
    let scope = "local";
    const services = {
        Server: { Connected: signal(), OnEvent: signal }, Models: { Changed: signal() },
        Composer: { Active: () => active, Model: () => active ? choice : fallback, PickerChanged: signal() },
        App: { RouteChanged: signal() }, Tabs: { List: () => [{ id: tab, active: true }], Changed: signal() },
    };
    const team = { state: { phase: "closed" }, editors: { ownName: editor(), ownDoes: editor() }, changed: signal(),
        ownName: () => "", roster: { changed: signal(), scope: () => scope, isCurrent: key => key === scope } };
    const camp = { team, ctx: { GetService: name => services[name], CreateSignal: signal, Disposing: signal() },
        readOnboarding: () => ({ workspaceDir: "/camp/qa" }), models: { usable: () => fallback } };
    const selector = { select: async input => input.pin };
    const review = load("camp_member_plan").reviewWizard(camp, () => selector, async () => ({}));
    async function expectRoute(model) {
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(review.read().route, { providerID: model.providerId, modelID: model.modelId, variant: model.variant || "default" });
    }
    active = false;
    team.state.phase = "own";
    team.changed.Fire();
    await expectRoute(choice);
    active = true;
    choice = { ...choice, modelId: "liquid/lfm-3-1.7b:free", variant: "low" };
    services.Composer.PickerChanged.Fire();
    active = false;
    services.App.RouteChanged.Fire();
    await expectRoute(choice);
    tab = "session";
    services.Tabs.Changed.Fire();
    await expectRoute(fallback);
    active = true;
    services.Tabs.Changed.Fire();
    active = false;
    await expectRoute(choice);
    scope = "other";
    team.roster.changed.Fire();
    await expectRoute(fallback);
    active = true;
    services.App.RouteChanged.Fire();
    active = false;
    await expectRoute(choice);
    team.state.phase = "closed";
    team.changed.Fire();
    team.state.phase = "own";
    team.changed.Fire();
    await expectRoute(fallback);
});

function checkWelcome() {
    let command;
    let page;
    let active;
    const buttons = [];
    const onboarding = Object.freeze({ stage: "done", workspaceDir: "/camp/qa" });
    const children = (_, items) => items;
    const welcome = load("view_welcome", {
        "@opencode/ui": { box: children, row: children, col: children },
        "./kit": { init() {}, begin() {}, brand() {}, text() {}, plate: children, webButton: button => buttons.push(button) },
        "./parts": { windowInsets: () => ({ start: 0, end: 0 }) },
    });
    welcome.install({
        readOnboarding: () => onboarding, campScene() {},
        ctx: { GetService: () => ({ Has: () => false }), AddCommand: spec => { command = spec; } },
        pages: { addPage: spec => { page = spec; }, openPage: id => { active = id; }, closePage: () => { active = ""; } },
    });
    assert.ok(command.enabled());
    command.run();
    assert.equal(active, page.id);
    page.render({ Handler: fn => fn });
    assert.deepEqual(buttons.map(button => button.key), ["welcome-return"]);
    buttons[0].onPress();
    assert.equal(active, "");
    assert.equal(onboarding.stage, "done");
}

test("Step 3 disabled tools stay off after rediscovery and are denied by the runtime", exercise);
test("the wizard discards obsolete eligibility and shows unverified tools without granting access", checkReview);
test("reopening Welcome preserves completed onboarding", checkWelcome);

test("isolated previews log only failure stages and safe reasons, then retry in a fresh folder", async t => {
    const diagnostics = [];
    const warnings = [];
    t.mock.method(console, "warn", (...args) => warnings.push(args));
    t.mock.method(console, "error", (...args) => diagnostics.push(args));
    const workspaceDir = "/project/with-instructions";
    const root = "/private/temp/plugin";
    const providerID = "openrouter";
    const id = "nvidia/nemotron-3.5-super-vl:free";
    const fallback = { providerId: providerID, modelId: "tencent/hy4.1-flash" };
    let active = true;
    let choice = fallback;
    const model = { providerID, id, modelID: id, enabled: true, status: "active", variants: [],
        capabilities: { tools: true, input: ["text"], output: ["text"] },
        cost: [{ input: 0, output: 0, cache: { read: 0, write: 0 } }] };
    const catalog = {
        "/api/provider": [{ id: providerID, activation: "auto", package: "@opencode/ai/providers/openrouter",
            settings: { baseURL: "https://openrouter.ai/api/v1" } }],
        "/api/integration": [{ id: providerID, connections: [{ id: "cred_test", type: "credential", method: "key" }] }],
        "/api/model": [model],
    };
    const failed = signal();
    const updated = signal();
    const mounted = new Set();
    const folders = [];
    const attempts = [];
    const stopped = [];
    let mode = "dirty";
    let session, queued, answer, steered = 0;
    const Server = {
        Connected: signal(), IsLocal: () => true, IsLive: () => true, CanWrite: () => true, EncodeUri: encodeURIComponent,
        OnEvent: event => event === "session.step.failed" ? failed : event === "model.updated" ? updated : signal(),
        async RequestAsync(method, url, body, { directory, timeout }) {
            const ok = data => ({ ok: true, status: 200, json: { location: { directory }, data } });
            if (catalog[url]) {
                if (directory !== workspaceDir && !mounted.has(directory)) {
                    mounted.add(directory);
                    updated.Fire({ directory });
                    team.state.tools = { mcp: [], plugins: [] };
                    team.changed.Fire();
                }
                return ok(catalog[url]);
            }
            assert.equal(directory, root + "/" + folders.at(-1));
            if (url === "/api/session") {
                attempts.push(directory);
                assert.deepEqual(body.model, { providerID, id });
                assert.equal(body.location.directory, directory);
                assert.deepEqual(body.permissions, [{ action: "*", resource: "*", effect: "deny" }]);
                assert.equal(body.metadata.campScope, "local");
                session = { ...body, id: "ses_" + attempts.length, time: { created: Date.now() } };
                if (mode === "binding") session.location.directory = workspaceDir;
                return ok(session);
            }
            if (url.endsWith("/prompt")) {
                queued = { id: body.id, sessionID: session.id, type: "user", delivery: body.delivery,
                    payload: { text: body.text, metadata: body.metadata } };
                return ok(queued);
            }
            if (url.endsWith("/inbox")) return ok([queued]);
            if (url.endsWith("/context/usage")) {
                const system = [{ source: "core/system-model" }, { source: "plugin/identity" }];
                if (mode === "instructions") system.push({ source: "core/instructions" });
                return ok({ sessionID: session.id, throughSeq: 0, window: { model: session.model },
                    prompt: { source: "live", system, tools: [] } });
            }
            if (method === "PATCH") { steered++; return ok(); }
            if (method === "DELETE") return ok();
            if (url.endsWith("/interrupt")) { stopped.push(session.id); return ok(); }
            if (url.endsWith("/wait")) {
                assert.equal(timeout, 60);
                if (mode === "timeout") throw new Error("timeout");
                failed.Fire({ data: { sessionID: "ses_unrelated" } });
                if (mode === "error") {
                    failed.Fire({ data: { sessionID: session.id } });
                    return new Promise(() => {});
                }
                session.outcome = "succeeded";
                session.time.idle = Date.now();
                return ok();
            }
            if (url.includes("/message?")) {
                const time = { created: session.time.idle, completed: session.time.idle };
                const text = JSON.stringify({ name: "Quill", role: "Editor", face: "bird", instructions: "brief", jobs: ["draft"], suggestions: [] });
                answer = { id: "msg_result", type: "assistant", agent: "build", model: session.model, finish: "stop",
                    credentialID: "cred_test", content: [{ type: "text", text }], time };
                return ok([{ id: queued.id, type: "user", ...queued.payload, time }, answer, { type: "idle", outcome: "succeeded", time }]);
            }
            if (url.endsWith("/message/msg_result")) return ok(mode === "credential" ? { ...answer, credentialID: "changed" } : answer);
            assert.equal(url, "/api/session/" + session.id);
            return ok(session);
        },
    };
    const services = {
        Server, Servers: { Current: () => "local" },
        Composer: { Active: () => active, Model: () => active ? choice : fallback, PickerChanged: signal() },
        Tabs: { List: () => [{ id: "draft", active }], Changed: signal() },
        Models: { Changed: signal(), List: () => [{ providerId: providerID, modelId: id, paid: false }] },
        System: { RandomId: () => require("node:crypto").randomUUID() },
        App: {
            RouteChanged: signal(), TempDir: () => root,
            async WriteDataFileAsync(marker, content, options) {
                assert.equal(options.temp, true);
                assert.equal(content, "");
                folders.push(marker.split("/")[0]);
                if (mode === "write") return { ok: false, error: "Private folder " + marker };
                if (mode === "throw") throw new Error("Draft podcast notes with cred_test in " + root);
                return { ok: true };
            },
            async DeleteDataFileAsync(file, options) { return options.temp && file.startsWith(folders.at(-1)); },
            async ListDataDirAsync(folder, options) {
                assert.equal(folder, folders.at(-1));
                assert.equal(options.temp, true);
                return mode === "dirty" ? [{ name: "AGENTS.md" }] : [];
            },
        },
    };
    const ownDoes = editor();
    const team = { state: { phase: "closed", tools: { mcp: [], plugins: [] } }, editors: { ownName: editor(), ownDoes }, changed: signal(), ownName: () => "",
        roster: { changed: signal(), scope: () => "local", isCurrent: scope => scope === "local",
            read: () => ({ available: true, scope: "local", members: [] }) } };
    const camp = { team, ctx: { GetService: name => services[name], CreateSignal: signal, Disposing: signal() },
        readOnboarding: () => ({ workspaceDir }), models: { usable: () => services.Composer.Model(), cannotRun: () => false } };
    const pins = [];
    const review = load("camp_member_plan").reviewWizard(camp, env => {
        const selector = load("camp_member_model").install(env);
        return { ...selector, select(input) { pins.push(input.pin); return selector.select(input); } };
    }, async input => {
        assert.equal(input.directory, workspaceDir);
        return { ok: true, capabilities: [] };
    });
    choice = { providerId: providerID, modelId: id };
    team.state.phase = "team";
    team.changed.Fire();
    active = false;
    services.App.RouteChanged.Fire();
    services.Tabs.Changed.Fire();
    team.state.phase = "own";
    team.changed.Fire();
    ownDoes.SetText("Draft podcast notes");
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(services.Composer.Model(), fallback);
    assert.deepEqual(pins, [{ providerID, modelID: id, variant: "default" }]);
    assert.equal(review.read().route.modelID, id);
    const failures = {
        write: "prepare.write (context)",
        throw: "prepare.write (unavailable)",
        dirty: "prepare.list (context)",
        instructions: "turn.context (context)",
        error: "turn.run",
        binding: "turn.bind (context)",
        credential: "verify (unavailable)",
        timeout: "turn.run (timeout)",
    };
    for (mode of [...Object.keys(failures), "success"]) {
        const preview = review.preview();
        assert.match(review.read().planning, /isolated session/);
        await preview;
        const state = review.read();
        assert.equal(state.planning, false);
        if (mode !== "success") {
            const log = mode === "timeout" ? warnings : diagnostics;
            assert.deepEqual(log.splice(0), [[`Camp teammate planning failed at ${failures[mode]}.`]]);
            assert.ok(state.route && state.error && !state.plan);
            if (mode === "dirty") assert.equal(attempts.length, 0);
            if (mode === "instructions") assert.equal(steered, 0);
        } else assert.equal(state.plan.name, "Quill");
    }
    assert.deepEqual(diagnostics, []);
    assert.deepEqual(warnings, []);
    assert.equal(new Set(folders).size, 9);
    assert.equal(attempts.length, 6);
    assert.deepEqual(stopped, ["ses_1", "ses_2", "ses_5"]);
    assert.ok(pins.length > 1);
    for (const pin of pins) assert.deepEqual(pin, { providerID, modelID: id, variant: "default" });
    assert.equal(camp.readOnboarding().workspaceDir, workspaceDir);
});

test("the wizard distinguishes disconnected Scout from a failed MCP and agrees with named or unnamed teammates", () => {
    const words = JSON.parse(readFileSync(path.join(desktop, "plugins/smore-openwork/locales/en.json"), "utf8"));
    const wizard = load("view_add", { "@opencode/ui": {}, "./kit": {}, "./kit_core": {}, "./camp_scene_team": {},
        "./view_add_board": {}, "./view_add_parts": {} }, `
        module.exports = { tipWords, toolSub, configure(value) { env = value; } };`);
    const camp = { changed: signal(), state: { google: "off" }, googleAccess: { changed: signal(), state: () => ({ authorized: false }) },
        team: { read: () => ({ members: [{ id: "scout", preset: "scout" }] }) } };
    wizard.configure({ camp,
        I18n: { T: (key, args) => words[key].replace(/{{(\w+)}}/g, (_, name) => args[name]) } });
    const status = (status, name = "camp-scout-google") => wizard.toolSub({ kind: "mcp", server: { name, status } });
    assert.equal(status("failed"), "Connect Google first");
    assert.equal(status("needs_auth"), "Connect Google first");
    assert.equal(status("connected"), "Connected");
    assert.equal(status("disabled"), words["add.disabled"]);
    assert.equal(status("failed", "other"), words["add.failed"]);
    camp.googleAccess.state = () => ({ authorized: true });
    assert.equal(status("failed"), words["add.failed"]);
    const tip = (name, count) => wizard.tipWords("tools", { name, tools: Array(count).fill({ on: true }) }).body;
    assert.equal(tip("", 1), "They are asked to use only this one.");
    assert.equal(tip("Finch", 2), "Finch is asked to use only these two.");
    assert.match(tip("", 0), /^They are asked/);
    assert.match(tip("Finch", 0), /^Finch is asked/);
});

test("both Scout consent surfaces disclose Workspace permissions, proactive limits and Mac approval", () => {
    const tip = load("camp_google", { "./kit": {} }, '\nmodule.exports = WORDS["needs.body"];');
    const page = readFileSync(path.join(desktop, "apps/desktop/google-camp/auth.go"), "utf8");
    for (const copy of [tip, page]) {
        assert.match(copy, /read and write access to Gmail, Calendar, Drive, Docs, Sheets and Contacts/);
        assert.match(copy, /proactive checks are read-only/);
        assert.match(copy, /approve each email on your Mac before it’s sent/);
    }
});

test("the app bundles the selected local planning CLI or keeps the npm path", { skip: process.platform === "win32" }, t => {
    const { spawnSync } = require("node:child_process");
    const { mkdtempSync, mkdirSync, rmSync, writeFileSync, statSync } = require("node:fs");
    const app = mkdtempSync(path.join(require("node:os").tmpdir(), "camp bundle-"));
    t.after(() => rmSync(app, { recursive: true, force: true }));
    const resources = path.join(app, "Contents/Resources");
    mkdirSync(resources, { recursive: true });
    const source = path.join(app, "local cli");
    writeFileSync(source, "local planning binary", { mode: 0o755 });
    const script = readFileSync(path.join(desktop, "apps/desktop/scripts/build-app.sh"), "utf8");
    const start = script.indexOf('if [ "${OPENCODE_RUNE_BUNDLE_CLI:-1}"');
    const end = script.indexOf("\nfi\n", start);
    assert.ok(start >= 0 && end > start);
    const block = script.slice(start, end + 3);
    const run = env => spawnSync("bash", ["-euc", [
        'lipo() { echo arm64; }',
        'codesign() { test "$4" = "$APP/Contents/Resources/opencode-cli"; }',
        'bash() { printf "%s\\n" "$@"; }',
        block,
    ].join("\n")], {
        encoding: "utf8",
        env: { PATH: process.env.PATH, ROOT: desktop, APP: app, expected_arch: "arm64", target_triple: "aarch64-apple-darwin",
            OPENCODE_RUNE_BUILD_CHANNEL: "dev", ...env },
    });
    const cli = path.join(resources, "opencode-cli");
    for (const version of ["", "qa-build"]) {
        const result = run({ OPENCODE_RUNE_CLI_BIN: source, OPENCODE_RUNE_CLI_VERSION: version });
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stdout, "");
        assert.equal(readFileSync(cli, "utf8"), readFileSync(source, "utf8"));
        assert.ok(statSync(cli).mode & 0o111);
        assert.equal(readFileSync(cli + ".version", "utf8"), (version || "local") + "\n");
    }
    const npm = run({});
    assert.equal(npm.status, 0, npm.stderr);
    assert.deepEqual(npm.stdout.trim().split("\n"), [path.join(desktop, "scripts/guardrails/run-js.sh"),
        path.join(desktop, "scripts/fetch-cli.mjs"), "--target", "darwin-arm64", "--dest", resources, "--channel", "dev"]);
    const invalid = run({ OPENCODE_RUNE_CLI_BIN: app });
    assert.notEqual(invalid.status, 0);
    assert.match(invalid.stderr, /OPENCODE_RUNE_CLI_BIN/);
    const disabled = run({ OPENCODE_RUNE_BUNDLE_CLI: "0", OPENCODE_RUNE_CLI_BIN: app });
    assert.equal(disabled.status, 0, disabled.stderr);
    assert.equal(disabled.stdout, "");
});

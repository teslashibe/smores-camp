const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { stripTypeScriptTypes } = require("node:module");
const { compileFunction } = require("node:vm");
const test = require("node:test");
const desktop = path.resolve(__dirname, "../../../..");
const task = { spawn: fn => fn(), wait: async () => {} };

function load(name, deps = {}) {
    const source = readFileSync(path.join(desktop, "plugins/smore-openwork", name + ".js"), "utf8");
    const extra = name === "camp_team" ? "\nmodule.exports.createSessionAsync = createSessionAsync;" : "";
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
    const review = reviewWizard(camp, selector, options => discovery.discover({ ...options, Server: undefined, Servers: undefined }));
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

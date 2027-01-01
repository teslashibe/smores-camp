const assert = require("node:assert")
const { randomUUID } = require("node:crypto")
const { readFileSync } = require("node:fs")
const { test } = require("node:test")
const Module = require("node:module")
const { existsSync } = require("node:fs")
const { dirname, resolve } = require("node:path")
const { fileURLToPath, pathToFileURL } = require("node:url")

const hooks = typeof Module.registerHooks === "function" && typeof Bun === "undefined" ? Module.registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "@opencode/plugin" || specifier === "@opencode/ui") {
            return { url: `data:text/javascript,${encodeURIComponent(
                specifier === "@opencode/plugin"
                    ? "export default { defineWindow: (fn) => fn };"
                    : "export default new Proxy({}, { get: (_, kind) => (props, ...children) => ({ kind, props, children }) });"
            )}`, shortCircuit: true }
        }
        if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
            const candidate = resolve(dirname(fileURLToPath(context.parentURL)), specifier + ".ts")
            if (existsSync(candidate)) return { url: pathToFileURL(candidate).href, shortCircuit: true }
        }
        return nextResolve(specifier, context)
    },
}) : { deregister() {} }

if (typeof Bun !== "undefined") {
    const { mock } = require("bun:test")
    mock.module("@opencode/plugin", () => ({ default: { defineWindow: (fn) => fn } }))
    mock.module("@opencode/ui", () => ({ default: new Proxy({}, { get: (_, kind) => (props, ...children) => ({ kind, props, children }) }) }))
}

function signal() {
    const listeners = new Set()
    let version = 0
    return {
        Version: () => version,
        Connect(fn) { listeners.add(fn); return { Disconnect: () => listeners.delete(fn) }; },
        Fire(...args) { version++; for (const fn of [...listeners]) fn(...args); },
    }
}

const post = "https://x.com/someone/status/1234567890123456789"
const queueFile = JSON.stringify({
    schemaVersion: 1, channel: "x", delivery: "direct", campaign: "Maps", updatedAt: "2026-12-30T00:00:00.000Z", model: "prose-1",
    items: [{
        id: "1234567890123456789", name: "Someone", handle: "@someone", postUrl: post, postDate: "2026-12-30T10:00:00.000Z",
        topic: "Offline maps", originalPost: "Any good offline maps for trail planning?", matchReason: "Maps · offline maps",
        mode: "reply", status: "pending", originalReply: "", replyText: "", originalDm: "", dmText: "", notes: "",
    }, {
        id: "5555555555555555555", name: "Other", handle: "@other", postUrl: "https://x.com/other/status/5555555555555555555",
        postDate: "2026-12-29T10:00:00.000Z", topic: "Offline maps", originalPost: "Thanks for the map tips", matchReason: "Maps · offline maps",
        mode: "reply", status: "sent", originalReply: "Glad it helped", replyText: "Glad it helped", originalDm: "", dmText: "", notes: "",
    }],
})
const listsFile = JSON.stringify({ schemaVersion: 1, lists: [
    { id: "list-1", name: "Maps", queries: ["offline maps", "trail planning"], cadence: "hourly", lastTickedAt: "2026-12-30T23:00:00.000Z" },
] })
const workspaceId = "01234567-89ab-4def-8123-456789abcdef"
const binding = "camp:" + JSON.stringify(["profile-1", workspaceId, 1, "gen-x"])
const sender = { handle: "@tweety_camp", connectionId: "x-1", accountId: "acc-1", userId: "42", sentRepliesCount: 3 }
const one = { id: "ses_one", serverId: "local", directory: "/one" }
const two = { id: "ses_two", serverId: "local", directory: "/two" }

function fixture({ senders = [], account = "" } = {}) {
    const providers = new Map()
    const writes = []
    const folders = { "/one": { ".opencode/outreach-queue.json": queueFile, ".opencode/outreach-lists.json": listsFile }, "/two": {} }
    const host = { Get: () => null, Changed: signal(), Generation: () => 1 }
    let routed = one
    let held = null
    const services = {
        App: { PluginOptions: () => ({ campSharedLogin: true }) },
        Composer: { quotes: [], Active: () => true, Directory: () => "/one", Quotable: () => true, AttachQuote(quote) { this.quotes.push(quote); }, Focus() {} },
        Layout: { OpenPanel() {}, TogglePanel() {}, PanelState: () => "visible" },
        Server: { IsLocal: () => true },
        Sessions: { Routed: () => routed, RoutedChanged: signal(), Get: () => undefined },
        Contracts: {
            Provide(id, value) { providers.set(id, value); return { Withdraw() { providers.delete(id); } }; },
            Use(name) {
                if (name === "camp.teammates") return { Get: () => ({ register: () => "handle", unregister() {}, setBadge() {}, setSetup() { return true; } }), Changed: signal(), Generation: () => 1 }
                if (name === "camp.ollie.mcp") return host
                throw new Error("Unexpected contract " + name)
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
            ReadFileAsync: async (path) => { if (held) await held; return { text: folders[routed.directory][path] ?? "" }; },
            WriteFileAsync: async (path, text) => { writes.push([path, text]); folders[routed.directory][path] = text; return { ok: true }; },
            StatAsync: async (path) => ({ exists: path in folders[routed.directory] }),
            WatchPath: () => ({ Changed: signal(), Close() {} })
        },
        Audio: {}, Menu: {},
    }
    const dialogs = new Map()
    const ctx = {
        GetService: (name) => services[name],
        CreateSignal: signal,
        CreateEditor: () => { const Changed = signal(); let text = ""; return {
            Changed, KeyPressed: signal(), Text: () => text, SetText(next) { text = next; Changed.Fire(); },
            Blur() {}, Focus() {}, SelectAll() {}, Insert() {}, Version: () => 0 }; },
        AddPanel() {}, AddSlot() {}, AddCommand() {}, AddDialog: (spec) => dialogs.set(spec.id, spec), Disposing: signal(),
    }
    const counts = { opened: 0, oauth: 0 }
    const api = {
        accountChanged: signal(),
        session: async () => account,
        connections: async () => senders,
        signIn: async () => { counts.oauth++; return ""; },
        signOut: async () => {},
        cancel() {},
        shared: () => true,
        workspace: () => ({ id: workspaceId, name: "Acme" }),
        openAccount: () => { counts.opened++; return true; },
        search: async () => ({ output: { data: { tweets: [] } } }),
    }
    return {
        ctx, api, providers, writes, host, dialogs, services, counts,
        route(next) { routed = next; services.Sessions.RoutedChanged.Fire(); },
        hold() { let release; held = new Promise(r => { release = r; }); return () => { held = null; release(); }; },
    }
}

async function settle() {
    for (let i = 0; i < 12; i++) await new Promise(setImmediate);
}

const previousTask = global.task
global.task = { spawn: (fn) => Promise.resolve().then(fn), defer: (fn) => Promise.resolve().then(fn), wait: async () => {}, delay: () => ({ cancel() {} }) }

const flat = (tree) => !tree || typeof tree !== "object" ? [] : Array.isArray(tree) ? tree.flatMap(flat) : [tree, ...flat(tree.children)]
const byKey = (tree, key) => tree.find((node) => node.props?.key === key)
const text = (tree, value) => tree.find((node) => node.kind === "text" && node.props === value)

let renderPanel
let setup
let tokens

function drawn(env, width, height, active = true) {
    const view = { dark: false, Memo: (_key, _version, build) => build() }
    return flat(renderPanel(view, env, { sessionId: "ses_one", directory: "/one", active, width, height, placement: "side" }))
}

test("the X panel draws the sign-in page, counted tabs, a split Outbox, search and a workspace card from the shared field guide", async () => {
    ;({ setup } = await import("./init.ts"))
    ;({ renderPanel } = await import("./panel.ts"))
    ;({ tokens } = await import("./tokens.ts"))
    const f = fixture()
    const env = setup(f.ctx, f.api)
    await settle()

    const gate = drawn(env, 460, 720)
    assert.match(JSON.stringify(gate), /Sign in to S’more/)
    assert.ok(gate.some((node) => node.props?.fill === tokens.cream))
    assert.ok(gate.some((node) => node.props?.key === "signIn"))

    env.state.signedIn = true
    env.state.senders = [sender]
    env.state.sender = sender
    const dashboard = JSON.stringify(drawn(env, 460, 720))
    assert.match(dashboard, /"Dashboard"/)
    assert.match(dashboard, /1 draft ready to review/)
    assert.doesNotMatch(dashboard, /"Acme"/)

    env.tab("Outbox")
    const narrow = drawn(env, 460, 720)
    assert.ok(narrow.some((node) => node.props?.key === "tab-Outbox" && node.props?.label === "Outbox (1)"))
    assert.ok(narrow.some((node) => node.props?.key === "tab-New" && node.props?.label === "New (1)"))
    assert.ok(narrow.some((node) => node.props?.key === "search" && node.props?.label === "Search posts or replies"))
    assert.ok(!narrow.some((node) => node.props?.w === tokens.panel.listWidth))

    const wide = drawn(env, 864, 720)
    assert.ok(wide.some((node) => node.props?.w === tokens.panel.listWidth))
    assert.ok(wide.some((node) => node.props?.key === "detail:1234567890123456789"))
    assert.ok(wide.some((node) => node.props?.key === "copy-draft"))

    env.tab("Settings")
    const settings = drawn(env, 460, 720)
    assert.match(JSON.stringify(settings), /"Acme"/)
    assert.ok(settings.some((node) => node.props?.key === "workspace"))
    assert.ok(settings.some((node) => node.props?.key === "workspace" && node.props?.text === "Switch workspace"))
    assert.ok(!settings.some((node) => node.props?.key === "sign-out"))
    assert.ok(settings.some((node) => node.props?.key === "save-settings"))
    assert.ok(settings.some((node) => node.props?.key === "settings" && node.props?.grow === 1 && node.props?.scrollY === true))

    env.tab("Lists")
    const lists = drawn(env, 864, 720)
    assert.ok(lists.some((node) => node.props?.key === "list:list-1"))
    assert.ok(lists.some((node) => node.props?.key === "auto-tick"))
    assert.ok(lists.some((node) => node.props?.key === "detail:list-1"))
    env.toggleSheet()
    assert.ok(drawn(env, 864, 720).some((node) => node.props?.key === "list-setup"))
    env.toggleSheet()
    env.chooseList("list-1")
    assert.ok(drawn(env, 390, 600).some((node) => node.props?.key === "detail:list-1"))

    env.editors.search.SetText("trail")
    const searched = drawn(env, 864, 720)
    assert.equal(env.state.listId, "list-1")
    assert.equal(searched.filter((node) => node.props?.key === "tick").length, 1)
    env.editors.search.SetText("")

    env.tab("Dashboard")
    byKey(drawn(env, 460, 720), "new-list").props.onPress()
    assert.equal(env.state.tab, "Lists")
    assert.equal(env.state.sheet, true)
    env.toggleSheet()
    env.tab("Dashboard")
    drawn(env, 460, 720).find((node) => node.props?.key === "list:list-1").props.onPress()
    assert.equal(env.state.tab, "Lists")
    assert.equal(env.state.listOpen, true)

    env.tab("Outbox")
    env.state.filter = "sent"
    const filtered = drawn(env, 864, 720)
    assert.equal(env.state.selectedId, "5555555555555555555", "the split view binds the post it shows")
    assert.ok(filtered.some((node) => node.props?.key === "detail:5555555555555555555"))
    env.state.filter = "pending"
    assert.ok(drawn(env, 864, 720).some((node) => node.props?.key === "detail:1234567890123456789"))
    assert.equal(env.state.selectedId, "1234567890123456789")
    env.state.filter = "all"
    env.editors.search.SetText("nothing matches")
    assert.ok(drawn(env, 460, 720).some((node) => node.props?.key === "empty"))
    env.editors.search.SetText("")
    env.select("1234567890123456789")
    assert.ok(drawn(env, 390, 600).some((node) => node.props?.key === "back"))

    const allowed = new Set([12, 13, 14, 16, 20, 30, 32])
    for (const width of [390, 460, 864]) {
        for (const node of drawn(env, width, 720)) {
            for (const [key, value] of Object.entries(node.props ?? {})) {
                if (typeof value === "string" && ["fill", "color", "border", "hover"].includes(key)) assert.match(value, /^#/, `${key} ${value}`)
                if (key === "size" && typeof value === "number") assert.ok(allowed.has(value), `size ${value}`)
                if (key === "radius" && typeof value === "number") assert.ok(Object.values(tokens.radius).includes(value) || [1, 12, 16].includes(value), `radius ${value}`)
            }
            if (node.kind === "button" || node.kind === "iconButton") assert.equal(node.props?.onHover, undefined, `${node.props?.key} carries no hover handler`)
        }
    }

    const dark = renderPanel({ dark: true, Memo: (_key, _version, build) => build() }, env,
        { sessionId: "ses_one", directory: "/one", active: true, width: 460, height: 720, placement: "side" })
    assert.equal(env.state.dark, true)
    assert.ok(flat(dark).some((node) => node.props?.fill === "#161616"))

    f.ctx.Disposing.Fire()
})

test("the shared Camp sign-in opens the Camp account page without starting a separate approval", async () => {
    const { setup } = await import("./init.ts")
    const f = fixture()
    const env = setup(f.ctx, f.api)
    await settle()
    const gate = drawn(env, 460, 720)
    assert.match(JSON.stringify(gate), /Choose your S’more account in Camp/)
    assert.ok(!gate.some((node) => node.props?.key === "sign-up"))

    byKey(gate, "signIn").props.onPress()
    assert.equal(f.counts.opened, 1)
    assert.equal(f.counts.oauth, 0)
    assert.equal(env.state.signingIn, false)
    assert.match(env.state.receipt.text, /Finish signing in to Camp/)

    await env.signIn()
    assert.equal(f.counts.opened, 2)
    assert.equal(f.counts.oauth, 0)
    f.ctx.Disposing.Fire()
})

test("the review dialog uses the shared card and resolves only while it stays open", async () => {
    const { sendDialog } = await import("./panel.ts")
    let open = false
    const closes = []
    const dialog = { IsOpen: () => open, AnyOpen: () => open, Open() { open = true }, Close() { open = false; closes.push(true) } }
    let spec
    const confirm = sendDialog({ GetService: () => dialog, AddDialog: (next) => { spec = next } }, () => false)
    const review = { title: "Send reply", sender: "@tweety_camp", url: post, message: "Paper maps never run out of battery.",
        detail: "To @someone", confirmLabel: "Send reply" }
    const answer = confirm.ask(review)
    assert.equal(open, true)
    const tree = flat(spec.render())
    assert.ok(text(tree, "Paper maps never run out of battery."))
    assert.ok(text(tree, "Send reply"))
    const plate = byKey(tree, "review-message")
    assert.equal(plate.props.radius, tokens.radius.l)
    assert.match(plate.props.border, /^#/)

    open = false
    byKey(tree, "confirm-send").props.onPress()
    assert.equal(await answer, false)
    assert.deepEqual(closes, [])

    const second = confirm.ask(review)
    const again = flat(spec.render())
    byKey(again, "confirm-send").props.onPress()
    assert.equal(await second, true)
    assert.equal(closes.length, 1)

    const third = confirm.ask(review)
    confirm.cancel()
    assert.equal(await third, false)
})

test("saved data shows a caption while fresh data loads and the cache follows the account and folder", async () => {
    const { setup } = await import("./init.ts")
    const f = fixture({ senders: [sender], account: binding })
    let resolveSession
    const slow = new Promise((r) => { resolveSession = r })
    f.api.session = () => slow
    const env = setup(f.ctx, f.api)
    await settle()
    assert.equal(env.state.queue.items.length, 2)
    assert.equal(env.state.saved, false)

    f.route(two)
    await settle()
    assert.equal(env.state.queue, null)
    f.route(one)
    await settle()
    assert.equal(env.state.saved, false, "no cache entry exists before the account is known")

    resolveSession(binding)
    await settle()
    assert.equal(env.state.signedIn, true)
    assert.ok(f.providers.get("smore-x.tweety"), "relay registers once the account is known")

    f.route(two)
    await settle()
    const release = f.hold()
    f.route(one)
    await settle()
    assert.equal(env.state.saved, true, "saved data shows while the folder is read")
    assert.equal(env.state.selectedId, "1234567890123456789")
    assert.equal(env.editors.reply.Text(), "")
    env.state.tab = "Outbox"
    const saved = drawn(env, 864, 720)
    assert.ok(text(saved, "Showing saved replies · Refresh for updates"))
    assert.ok(saved.some((node) => node.props?.key === "detail:1234567890123456789"))
    env.state.tab = "Lists"
    assert.ok(text(drawn(env, 460, 720), "Showing saved lists · Refresh for updates"))

    release()
    await settle()
    assert.equal(env.state.saved, false)
    assert.equal(env.state.selectedId, "1234567890123456789")
    env.state.tab = "Outbox"
    assert.ok(!text(drawn(env, 864, 720), "Showing saved replies · Refresh for updates"))

    const first = f.providers.get("smore-x.tweety")
    f.api.accountChanged.Fire()
    await settle()
    assert.notEqual(f.providers.get("smore-x.tweety"), first, "a workspace change rebuilds the relay")
    f.ctx.Disposing.Fire()
})

test("the Debug toolbar opens the inspector and Debug → Comment attaches an unsent quote to the chat", async () => {
    const { setup } = await import("./init.ts")
    const f = fixture({ senders: [sender], account: binding })
    const env = setup(f.ctx, f.api)
    await settle()
    env.state.signedIn = true
    env.state.senders = [sender]
    env.state.sender = sender

    assert.ok(drawn(env, 460, 720).some((node) => node.props?.key === "debug" && node.props?.label === "Debug"))
    assert.ok(!drawn(env, 460, 720, false).some((node) => node.props?.key === "debug"))

    drawn(env, 460, 720).find((node) => node.props?.key === "debug").props.onPress()
    const toolbar = drawn(env, 460, 720)
    assert.ok(toolbar.some((node) => node.props?.key === "sim-toolbar"))
    assert.equal(f.services.Composer.quotes.length, 0)

    byKey(toolbar, "comment").props.onPress()
    assert.ok(byKey(drawn(env, 460, 720), "comment-bar"))

    env.editors.comment.SetText("Check this heading before sending")
    const bar = drawn(env, 460, 720)
    byKey(bar, "add-comment").props.onPress()
    await settle()
    assert.equal(f.services.Composer.quotes.length, 1)
    assert.equal(f.services.Composer.quotes[0].text, "Check this heading before sending\nPlugin · smore-x · main · init.ts · Dashboard\ngui/panel.ts · dashboard")
    assert.equal(env.debug.active(), false)
    assert.ok(!byKey(drawn(env, 460, 720), "comment-bar"))

    env.state.tab = "Settings"
    drawn(env, 460, 720).find((node) => node.props?.key === "debug" && node.props?.help === "Hide the Debug toolbar").props.onPress()
    assert.ok(!drawn(env, 460, 720).some((node) => node.props?.key === "sim-toolbar"))

    f.route(two)
    await settle()
    env.state.signedIn = true
    assert.ok(!drawn(env, 460, 720).some((node) => node.props?.key === "sim-toolbar"))
    f.ctx.Disposing.Fire()
})

test("a chat stages a reply through the smore-x.tweety relay without sending anything", async () => {
    const { setup } = await import("./init.ts")
    const f = fixture({ senders: [sender], account: binding })
    const env = setup(f.ctx, f.api)
    await settle()
    assert.equal(env.state.signedIn, true)
    const relay = f.providers.get("smore-x.tweety")
    assert.ok(relay, "relay contract provided")
    assert.equal(relay.workspaceId, workspaceId)
    assert.equal(relay.profile, "profile-1")
    const host = f.host
    const call = (method, params, directory = "/one") => ({ session: () => "ses_camp_team_tweety",
        take: () => ({ workspaceId, directory, sessionId: "ses_camp_team_tweety", method, params }) })

    host.Get = () => call("tools/list", {})
    const listId = randomUUID()
    assert.equal(relay.request(listId), true)
    await settle()
    assert.deepEqual(JSON.parse(relay.take(listId)).value.map((tool) => tool.name).sort(),
        ["tweety_check_replies", "tweety_list_posts", "tweety_refresh_lists", "tweety_stage_reply"])

    host.Get = () => call("tools/call", { name: "tweety_stage_reply", arguments: { id: post, reply: "Paper maps never run out of battery.", notes: "Honest" } })
    const staged = randomUUID()
    assert.equal(relay.request(staged), true)
    await settle()
    assert.deepEqual(JSON.parse(relay.take(staged)), { ok: true, value: { staged: true, id: "1234567890123456789", mode: "reply", status: "pending" } })
    const item = env.state.queue.items[0]
    assert.equal(item.replyText, "Paper maps never run out of battery.")
    assert.equal(item.notes, "Honest")
    assert.equal(item.status, "pending")
    assert.equal(item.send, undefined)
    assert.ok(f.writes.some(([path, text]) => path === ".opencode/outreach-queue.json" && text.includes("Paper maps never run out of battery.")))
    assert.equal(env.state.tab, "Outbox")
    assert.equal(env.state.selectedId, item.id)
    assert.equal(env.state.field, "reply")
    assert.equal(env.state.picked, true)
    assert.equal(env.editors.reply.Text(), "Paper maps never run out of battery.")

    env.state.tab = "Lists"
    env.field("notes")
    host.Get = () => call("tools/call", { name: "tweety_stage_reply", arguments: { id: post, reply: "Thanks! Send a DM with the link.", mode: "dm" } })
    const dm = randomUUID()
    assert.equal(relay.request(dm), true)
    await settle()
    assert.deepEqual(JSON.parse(relay.take(dm)), { ok: true, value: { staged: true, id: "1234567890123456789", mode: "dm", status: "pending" } })
    assert.equal(env.state.tab, "Outbox")
    assert.equal(env.state.selectedId, item.id)
    assert.equal(env.state.field, "dm")
    assert.equal(env.state.picked, true)
    assert.equal(env.editors.dm.Text(), "Thanks! Send a DM with the link.")
    assert.equal(item.dmText, "Thanks! Send a DM with the link.")
    assert.equal(item.dmStatus, undefined)
    assert.equal(env.state.filter, "all")

    host.Get = () => call("tools/call", { name: "tweety_list_posts", arguments: { status: "pending" } })
    const listed = randomUUID()
    assert.equal(relay.request(listed), true)
    await settle()
    assert.deepEqual(JSON.parse(relay.take(listed)), { ok: true, value: { items: [
        { id: "1234567890123456789", handle: "@someone", name: "Someone", post_url: post, status: "pending", mode: "reply", list: "Maps · offline maps" },
    ] } })

    f.api.search = async () => { throw new Error("search unavailable") }
    host.Get = () => call("tools/call", { name: "tweety_refresh_lists", arguments: {} })
    const failed = randomUUID()
    assert.equal(relay.request(failed), true)
    for (let i = 0; i < 40; i++) await settle();
    assert.deepEqual(JSON.parse(relay.take(failed)), { ok: false, error: "activity_conflict" })
    assert.equal(env.state.lists[0].lastTickedAt, "2026-12-30T23:00:00.000Z")
    assert.equal(env.state.busy, false)

    f.api.search = async () => ({ output: { data: { tweets: [] } } })
    host.Get = () => call("tools/call", { name: "tweety_refresh_lists", arguments: {} })
    const refreshed = randomUUID()
    assert.equal(relay.request(refreshed), true)
    for (let i = 0; i < 40; i++) await settle();
    assert.deepEqual(JSON.parse(relay.take(refreshed)), { ok: true, value: { lists: [{ name: "Maps", added: 0 }], added: 0 } })
    assert.notEqual(env.state.lists[0].lastTickedAt, "2026-12-30T23:00:00.000Z", JSON.stringify([env.state.receipt, env.state.error, env.state.busy, env.state.loading, f.writes.map(([p]) => p)]))
    assert.ok(f.writes.some(([path, text]) => path === ".opencode/outreach-lists.json"))
    assert.equal(env.state.queue.items[0].send, undefined)

    host.Get = () => call("tools/call", { name: "tweety_check_replies", arguments: {} })
    const checked = randomUUID()
    assert.equal(relay.request(checked), true)
    await settle()
    assert.deepEqual(JSON.parse(relay.take(checked)), { ok: true, value: { checked: 0, delivered: 0, pending: 0, failed: 0 } })

    host.Get = () => call("tools/call", { name: "tweety_stage_reply", arguments: { id: "https://x.com/other/status/9876543210987654321", reply: "Hello" } })
    const missing = randomUUID()
    assert.equal(relay.request(missing), true)
    await settle()
    assert.deepEqual(JSON.parse(relay.take(missing)), { ok: false, error: "not_found" })

    host.Get = () => ({ session: () => "ses_camp_team_tweety", take: () => ({ workspaceId: "other", directory: "/one",
        sessionId: "ses_camp_team_tweety", method: "tools/list", params: {} }) })
    const foreign = randomUUID()
    assert.equal(relay.request(foreign), true)
    await settle()
    assert.equal(JSON.parse(relay.take(foreign)).error, "signed_out")

    f.api.accountChanged.Fire()
    await settle()
    const rebuilt = f.providers.get("smore-x.tweety")
    assert.notEqual(rebuilt, relay, "a workspace change rebuilds the relay")

    host.Get = () => call("tools/list", {})
    const bound = randomUUID()
    assert.equal(rebuilt.request(bound), true)
    await settle()
    assert.equal(JSON.parse(rebuilt.take(bound)).ok, true)

    f.route(two)
    await settle()
    host.Get = () => call("tools/call", { name: "tweety_refresh_lists", arguments: {} })
    const listWrites = f.writes.filter(([path]) => path === ".opencode/outreach-lists.json").length
    const elsewhere = randomUUID()
    assert.equal(rebuilt.request(elsewhere), true)
    await settle()
    assert.deepEqual(JSON.parse(rebuilt.take(elsewhere)), { ok: false, error: "connection_required" })
    assert.equal(f.writes.filter(([path]) => path === ".opencode/outreach-lists.json").length, listWrites, "another folder's lists are never ticked")

    host.Get = () => call("tools/list", {}, "/two")
    const twoList = randomUUID()
    assert.equal(rebuilt.request(twoList), true)
    await settle()
    assert.equal(JSON.parse(rebuilt.take(twoList)).ok, true)
    host.Get = () => call("tools/call", { name: "tweety_list_posts", arguments: {} }, "/two")
    const empty = randomUUID()
    assert.equal(rebuilt.request(empty), true)
    await settle()
    assert.deepEqual(JSON.parse(rebuilt.take(empty)), { ok: true, value: { items: [] } })

    f.ctx.Disposing.Fire()
    assert.equal(f.providers.has("smore-x.tweety"), false)
})

test("the Tweety descriptor declares the hourly list refresh and a reply check, and the panel-side hourly store is gone", async () => {
    const init = readFileSync(resolve(__dirname, "init.ts"), "utf8")
    assert.match(init, /id: "list-refresh"/)
    assert.match(init, /id: "reply-check"/)
    assert.match(init, /The reply check starts off/)
    assert.match(init, /\/tweety-routines/)
    const manifest = readFileSync(resolve(__dirname, "plugin.toml"), "utf8")
    assert.match(manifest, /"embeds"/)
    assert.doesNotMatch(manifest, /name = "hourly"/)
    const settings = readFileSync(resolve(__dirname, "settings.ts"), "utf8")
    assert.doesNotMatch(settings, /Value\("hourly"/)
    assert.ok(existsSync(resolve(__dirname, "icons/smore-flame.svg")), "the fallback brand icon ships with the plugin")
    for (const name of ["tokens.ts", "fieldGuide.ts", "signInWeb.ts", "signInApp.ts"]) {
        assert.equal(readFileSync(resolve(__dirname, name), "utf8"), readFileSync(resolve(__dirname, "../smore-linkedin/core", name), "utf8"), `${name} matches the template copy`)
    }
})

test.after(() => {
    hooks.deregister()
    global.task = previousTask
})

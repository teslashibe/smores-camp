// Settings, S’mores account (`DesktopAccount`, `DesktopAccountMember`) and the rows of
// Settings, Platforms.
//
// `draw(view, screen, camp)` draws the account page's content; account_ui.js registers the page and
// hands it here through the screen table (`screen.hook` is "settings"). A live window shows the
// account service's own values (`camp.account`, account_ui.js) and the name and email the sign-in
// stored; a forced screen shows its board's values from SAMPLES below and writes nothing. Signed
// out, the page says so and offers Log in. A member of someone else's workspace gets the member
// board's rows: no buttons for the plan and credits, their own limit, and only Security in the cloud.
//
// `install(camp)` lists the platforms on Settings, Platforms (`Layout.SetPlatforms`): one row per
// platform of providers.js, in the board's order, each with the commands view_connect.js registers
// (`connect-<name>` and `disconnect-<name>`). The rows are sent again whenever the plugin's state or
// the model catalog changes, so a row is connected only while it is.
//
// Every word comes from the plugin's catalog (`locales/en.json`): the page's own keys are
// `account.*`, the platform rows' `platforms.row.*`.

const ui = require("@opencode/ui");
const kit = require("./kit");
const views = require("./account_view");

// What each forced screen's board prints, by screen name, in the shape `readModel` answers.
const DANA = Object.freeze({ name: "Dana Kim", email: "dana@larkfield.example" });
const SAMPLES = {
    "settings-account": {
        person: DANA,
        phase: "ready",
        workspace: { name: "Larkfield", admin: true, people: 4 },
        billing: { phase: "ready", admin: true, plan: null, credits: 2000, limit: null, canBuy: true, packs: [] },
    },
    "settings-account-member": {
        person: DANA,
        phase: "ready",
        workspace: { name: "Larkfield", admin: false, people: 4 },
        billing: { phase: "ready", admin: false, plan: null, credits: 2000, limit: 20000, canBuy: false, packs: [] },
    },
    "settings-account-out": { person: null },
};

// Words that name the computer, by catalog key: the board's Mac wording, and the key every other
// system reads instead ("Claude Code on this Mac" / "on this computer", "Local models that run on
// this Mac" / "on this computer").
const PLATFORM_PHRASES = {
    "platforms.row.claude.line": "platforms.row.claude.line.other",
    "platforms.row.local.line": "platforms.row.local.line.other",
};

// Settings, Platforms, in the order of its board (`DesktopSettingsPlatforms`). `key` is the
// platform's key in providers.js ("smore" is the S’more sign-in, "free" Camp's free models) and
// names what `connected` reads; `words` names the row's catalog keys (`platforms.row.<words>` and
// `.line`). Free models are Camp's own, which the catalog marks `free` and which need no account, so
// the row is connected while the catalog has one, as set-up's Free models card is ticked: its
// Connect opens the free models dialog, and its Disconnect says in one line there is nothing to
// disconnect. Venice reuses the key dialog from setup.
const PLATFORMS = [
    { id: "smore", key: "smore", words: "smore", connect: "connect-smore" },
    { id: "venice", key: "venice", words: "venice", mark: "venice", connect: "connect-venice", disconnect: "disconnect-venice" },
    { id: "openrouter-free", key: "free", words: "free", mark: "openrouter", connect: "connect-free", disconnect: "disconnect-free" },
    { id: "claude", key: "claude", words: "claude", mark: "claude", connect: "connect-claude", disconnect: "disconnect-claude" },
    { id: "chatgpt", key: "gpt", words: "chatgpt", mark: "openai", connect: "connect-gpt", disconnect: "disconnect-gpt" },
    { id: "google", key: "anti", words: "google", mark: "mark-antigravity", connect: "connect-anti", disconnect: "disconnect-anti" },
    { id: "openrouter", key: "or", words: "openrouter", mark: "openrouter", connect: "connect-or", disconnect: "disconnect-or" },
    { id: "ollama", key: "ollama", words: "ollama", line: "local", mark: "ollama", connect: "connect-ollama", disconnect: "disconnect-ollama" },
    { id: "alibaba", key: "ali", words: "alibaba", mark: "alibaba", connect: "connect-ali", disconnect: "disconnect-ali" },
    { id: "lmstudio", key: "lm", words: "lmstudio", line: "local", mark: "lmstudio", connect: "connect-lm", disconnect: "disconnect-lm" },
    { id: "own", key: "own", words: "own", mark: "mark-key", connect: "connect-own", disconnect: "disconnect-own" },
];

function draw(view, screen, camp) {
    kit.begin(view);
    const t = catalog(camp);
    const acct = camp.account;
    // A forced screen never shows live state: one this table does not name shows the owner's board.
    const sample = screen.forced ? SAMPLES[screen.name] || SAMPLES["settings-account"] : undefined;
    // The figures are read again as the page is drawn when they are older than a few seconds.
    if (!screen.forced && acct && acct.freshen) acct.freshen();
    const st = camp.readOnboarding();
    const version = sample
        ? `${screen.name}:${t.locale()}:${view.dark}`
        : `${acct ? acct.version() : ""}:${t.locale()}:${st.account}:${st.email}:${st.name}:${view.dark}`;
    return view.Memo("camp-account-page", version, () => {
        const model = sample || readModel(camp, st);
        return page(model, t, handlers(view, camp, model, screen.forced));
    });
}

// What the page shows, wherever it came from:
//   { person: null }                                        nobody is signed in
//   { person, phase: "loading" | "failed" | "choosing" }    signed in, no workspace yet
//   { person, phase: "ready", workspace, billing }          in a workspace; `billing` is
//     { phase: "loading" | "failed" | "none" } or { phase: "ready", admin, plan, credits, limit, canBuy, packs }
function readModel(camp, st) {
    if (st.account !== "in") return { person: null };
    const person = { name: st.name || "", email: st.email || "" };
    const state = camp.account ? camp.account.state() : { phase: "loading" };
    if (state.phase !== "ready") return { person, phase: state.phase === "out" ? "loading" : state.phase };
    const b = state.billing;
    const billing = b.phase !== "ready" ? { phase: b.phase } : b.data.available ? Object.assign({}, b.data, { phase: "ready" }) : { phase: "none" };
    return { person, phase: "ready", workspace: state.workspace, billing };
}

function page(m, t, on) {
    if (!m.person) {
        return column([
            list("smore-account-out", [
                row("smore-account-out-row", true, kit.tile({ key: "smore-account-out-tile", own: true, size: "l" }), t("account.out.title"), t("account.out.line"), button("smore-account-signin", t("titlebar.signIn"), on.signIn)),
            ]),
        ]);
    }
    const person = m.person;
    const sections = [
        section("smore-account-person", t("account.signedIn"), [
            row("smore-account-person-row", true, kit.tile({ key: "smore-account-person-tile", text: views.initials(person.name, person.email), size: "l" }), t.value(person.name || person.email), person.name ? t.value(person.email) : "", button("smore-account-signout", t("account.signOut"), on.signOut)),
        ]),
        section("smore-account-workspace", t("account.workspace"), [workspaceRow(m, t, on)]),
    ];
    if (m.phase === "ready") {
        const models = modelRows(m.billing, t, on);
        if (models) sections.push(section("smore-account-models", t("account.models"), models));
        sections.push(section("smore-account-cloud", t("account.cloud"), cloudRows(m.workspace, t, on)));
    }
    return column(sections);
}

function workspaceRow(m, t, on) {
    if (m.phase === "loading") return row("smore-account-loading", true, null, t("account.readingWorkspaces"), "", null);
    if (m.phase === "failed") return row("smore-account-unreachable-row", true, null, t("account.unreachable"), "", button("smore-account-retry", t("account.retry"), on.retry));
    if (m.phase === "choosing") return row("smore-account-choose-row", true, null, t("workspaces.title"), t("workspaces.line"), button("smore-account-switch", t("account.switch"), on.switchWorkspace));
    const workspace = m.workspace;
    const tile = kit.tile({ key: "smore-account-workspace-tile", text: views.initial(workspace.name), size: "l" });
    return row("smore-account-workspace-row", true, tile, t.value(workspace.name), views.workspaceLine({ t, num: t.num }, workspace), button("smore-account-switch", t("account.switch"), on.switchWorkspace));
}

// An admin's plan and credits each have a button; a member's have none, and their limit follows.
function modelRows(b, t, on) {
    if (b.phase === "none") return null;
    if (b.phase === "loading") return [row("smore-account-models-reading", true, null, t("buy.reading"), "", null)];
    if (b.phase === "failed") return [row("smore-account-models-unreachable", true, null, t("account.unreachable"), "", button("smore-account-models-retry", t("account.retry"), on.refresh))];
    const plan = b.plan ? t.value(b.plan.name) : t("plan.none");
    const left = t.num(b.credits);
    if (b.admin) {
        return [
            row("smore-account-plan", true, null, t("account.plan"), plan, button("smore-account-plan-change", t("account.plan.change"), on.changePlan)),
            row("smore-account-credits", false, null, t("account.credits"), t("account.credits.left", { n: left }), button("smore-account-credits-buy", t("account.credits.buy"), on.buyCredits)),
        ];
    }
    return [
        row("smore-account-plan", true, null, t("account.plan"), plan, null),
        row("smore-account-credits", false, null, t("account.credits"), t("account.credits.left.member", { n: left }), null),
        b.limit != null ? row("smore-account-limit", false, null, t("account.limit"), t("account.limit.line", { n: t.num(b.limit) }), null) : null,
    ];
}

// The cloud's own settings: each row opens its page in the browser.
function cloudRows(workspace, t, on) {
    const ids = workspace.admin ? ["people", "billing", "security"] : ["security"];
    // Each Open says which page it opens to a screen reader; the words on it stay the board's.
    return ids.map((id, i) => {
        const title = t(`account.cloud.${id}`);
        return row(`smore-account-cloud-${id}`, i === 0, null, title, t(`account.cloud.${id}.line`), button(`smore-account-cloud-${id}-open`, t("account.open"), on.cloud[id], `${t("account.open")} ${title}`));
    });
}

// What each button does. On a forced screen nothing is written and nothing leaves the window: the
// account's dialogs open on their own samples and every other button does nothing.
function handlers(view, camp, m, forced) {
    const acct = camp.account;
    const nothing = view.Handler(() => {});
    if (forced || !acct) {
        const dialog = (open) => (acct ? view.Handler(open) : nothing);
        return {
            signIn: nothing,
            signOut: nothing,
            retry: nothing,
            refresh: nothing,
            switchWorkspace: dialog(() => acct.openWorkspaces()),
            changePlan: dialog(() => acct.openBuy("plan")),
            buyCredits: dialog(() => acct.openBuy("credits")),
            cloud: { people: nothing, billing: nothing, security: nothing },
        };
    }
    const b = m.billing || {};
    // A button with nothing behind it in this build says so in one line.
    const buying = (kind) => view.Handler(() => {
        const can = b.phase === "ready" && b.canBuy && (kind === "plan" || (b.packs || []).length > 0);
        if (can) acct.openBuy(kind);
        else camp.ctx.GetService("Toast").Info(catalog(camp)("account.notReady"));
    });
    return {
        signIn: view.Handler(() => acct.signIn()),
        signOut: view.Handler(() => task.spawn(acct.signOut)),
        retry: view.Handler(() => task.spawn(acct.retry)),
        refresh: view.Handler(() => task.spawn(acct.refresh)),
        switchWorkspace: view.Handler(() => acct.openWorkspaces()),
        changePlan: buying("plan"),
        buyCredits: buying("credits"),
        cloud: {
            people: view.Handler(() => acct.openPeople()),
            billing: view.Handler(() => acct.openBilling()),
            security: view.Handler(() => acct.openSecurity()),
        },
    };
}

// ── Parts ────────────────────────────────────────────────────────────────────────────────────

// The sections stand 16 apart, as `.oc-set-page` sets them.
function column(kids) {
    return ui.col({ key: "smore-account-page", w: "full", gap: 16 }, kids);
}

function section(key, title, rows) {
    return kit.section({ key, title }, [list(`${key}-list`, rows)]);
}

function list(key, rows) {
    return kit.list({ key }, rows);
}

function row(key, first, lead, title, sub, action) {
    return kit.row({ key, first }, [lead, kit.rowMain(title, sub), action]);
}

function button(key, text, onPress, label) {
    return kit.button({ key, text, label, variant: "outline", onPress });
}

// The plugin's catalog: t(key, args), t.num(value) and t.locale().
function catalog(camp) {
    const I18n = camp.ctx.GetService("I18n");
    const t = (key, args) => I18n.T(key, args);
    t.num = (value) => I18n.Number(value);
    t.locale = () => I18n.Locale().id;
    // A value of the account's own (a name, an email, a workspace or plan name) in a right-to-left
    // language: the catalog isolates its English words there, so the value is isolated too and every
    // line of a row sits on the same side.
    t.value = (text) => (text && I18n.Direction() === "rtl" ? `\u2068${text}\u2069` : text);
    return t;
}

// ── Settings, Platforms ──────────────────────────────────────────────────────────────────────

function install(camp) {
    kit.init(camp.ctx);
    // A forced screen lists no platforms: Settings, Platforms shows its own sample there.
    if (camp.forced) return;
    const t = catalog(camp);
    camp.ctx.AddCommand({
        id: "connect-smore",
        title: t("command.connect.smore"),
        section: "model",
        hidden: () => camp.readOnboarding().account === "in",
        run() {
            if (camp.account) camp.account.signIn();
        },
    });
    const Layout = camp.ctx.GetService("Layout");
    if (typeof Layout.SetPlatforms !== "function") return;
    let sent = "";
    const send = () => {
        const rows = platformRows(camp, t);
        const sig = JSON.stringify(rows);
        if (sig === sent) return;
        sent = sig;
        Layout.SetPlatforms(rows);
    };
    send();
    camp.changed.Connect(send);
    // Camp's free models arrive with the catalog, and the words follow the interface language.
    camp.ctx.GetService("Models").Changed.Connect(send);
    camp.ctx.GetService("I18n").Changed.Connect(send);
}

function platformRows(camp, t) {
    const st = camp.readOnboarding();
    const connected = st.connected || {};
    const free = camp.ctx.GetService("Models").List().some((m) => m.free);
    const mac = camp.ctx.GetService("App").Platform === "macos";
    const isOn = (key) => (key === "smore" ? st.account === "in" : key === "free" ? free : Boolean(connected[key]));
    return PLATFORMS.map((p) => {
        const line = `platforms.row.${p.line || p.words}.line`;
        return {
            id: p.id,
            name: t(`platforms.row.${p.words}`),
            line: t(mac ? line : PLATFORM_PHRASES[line] || line),
            mark: p.mark,
            connected: isOn(p.key),
            // The board puts every platform not connected under one heading: no group.
            group: "",
            connect: p.connect,
            disconnect: p.disconnect,
        };
    });
}

module.exports = { draw, install };

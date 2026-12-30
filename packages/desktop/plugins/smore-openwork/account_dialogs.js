// The S’more account's dialogs over Settings › S’more account: Switch workspace (board
// DesktopWorkspaces) and the plans and credits dialog (DesktopPlans, DesktopCredits,
// DesktopCreditsWaiting, DesktopCreditsDone), built from the design parts (kit.js).
//
// `draw(view, screen, camp)` draws everything inside the dialog: `screen.hook` is "account",
// `screen.props.dialog` is "workspaces" or "buy" and `screen.props.account` is the account
// (account_ui.js lists it where it is built). The host owns the dialog's surface, the dimmed layer
// behind it, the focus inside it and Escape.
//
// Live, every figure is the account service's: the workspaces and their credits, the plans, the
// packs, and what a checkout reports. The card is typed on the payment provider's page in the
// browser and never here.

const ui = require("@opencode/ui");
const kit = require("./kit");
const views = require("./account_view");

// Forced screens only: what the boards print that the sample account (samples.js) does not hold,
// by screen name. account_ui.js lays these over the sample account in `showSample`.
//   names    a workspace's name on its board, by workspace id
//   credits  each workspace's credits in the Switch workspace list, by workspace id
//   choice   the row the board has picked
//   balance  the workspace's credits on the page behind the dialog
//   receipt  the address the board's receipt went to
const SAMPLES = {
    workspaces: { names: { dana: "Dana’s own workspace" }, credits: { larkfield: 2000, dana: 0 } },
    plans: { choice: "pro_plus" },
    "credits-done": { balance: 52000, receipt: "dana@larkfield.example" },
    "plan-done": { balance: 77000, receipt: "dana@larkfield.example" },
};

function sampleFor(name) {
    return SAMPLES[name] || null;
}

// "10", or "4.50" when it is not a whole number of dollars.
function amount(account, cents) {
    const whole = account.num(Math.floor(cents / 100));
    const rest = cents % 100;
    return rest === 0 ? whole : `${whole}.${String(rest).padStart(2, "0")}`;
}

function planLine(account, plan) {
    const n = account.num(plan.monthlyCredits);
    return plan.keepMonths > 1
        ? account.text("plan.credits.kept", { n, months: account.num(plan.keepMonths) })
        : account.text("plan.credits", { n });
}

// What is being bought, for the waiting and done pages: `{ title, name, price }`.
function bought(account, buying, data) {
    const t = account.text;
    if (buying.kind === "plan") {
        const plan = data.plans.find((p) => p.id === buying.choice);
        return plan
            ? { title: plan.name, name: plan.name, price: t("price.month", { amount: amount(account, plan.priceCents) }) }
            : { title: "", name: "", price: "" };
    }
    const pack = data.packs.find((p) => p.pack === buying.choice);
    return pack
        ? { title: t("credits.count", { n: account.num(pack.credits) }), name: "", price: t("price.once", { amount: amount(account, pack.amountCents) }) }
        : { title: "", name: "", price: "" };
}

function errorLine(account, reason) {
    const t = account.text;
    if (reason === "admin_required") return t("buy.error.admin");
    if (reason === "offline") return t("account.unreachable");
    return t("buy.error.other");
}

// One list row of a pick with its words and the note at its right end.
function pickRow(key, first, pick, note) {
    return kit.row({ key, first }, [
        kit.pick(Object.assign({ key: `${key}-pick`, kind: "radio", center: true, grow: 1 }, pick)),
        note ? kit.text(note, "bodyMedium", "text-strong", { noWrap: true }) : null,
    ]);
}

function shell(key, parts) {
    return ui.col({ key, w: "full" }, parts);
}

// ── Switch workspace ─────────────────────────────────────────────────────────────────────────

function workspaces(view, account) {
    const t = account.text;
    const state = account.state();
    const list = state.phase === "ready" || state.phase === "choosing" ? state.workspaces : [];
    const choice = account.choice();
    return view.Memo("smore-workspaces-dialog", `${account.version()}:${choice}:${view.dark ? 1 : 0}`, () => {
        const close = view.Handler(() => account.closeWorkspaces());
        const rows = list.map((workspace, i) => {
            const credits = account.creditsOf(workspace.id);
            return pickRow(`smore-workspace-${workspace.id}`, i === 0, {
                title: workspace.name,
                sub: views.workspaceLine({ t, num: account.num }, workspace),
                value: workspace.id === choice,
                onPress: view.Handler(() => account.chooseWorkspace(workspace.id)),
            }, credits == null ? "" : credits === 0 ? t("workspaces.credits.none") : t("credits.count", { n: account.num(credits) }));
        });
        return ui.col({ key: "smore-workspaces", w: "full", maxH: 520 }, [
            kit.dialogHeader({ key: "smore-workspaces-header", title: t("workspaces.title"), description: t("workspaces.line"), onClose: close }),
            kit.dialogBody({ shrink: true, minH: 0, maxH: 360, scrollY: true }, [
                kit.list({ key: "smore-workspaces-list", inDialog: true }, rows.length ? rows : [kit.empty(t("workspaces.none"))]),
            ]),
            kit.dialogFooter({ small: true },
                [kit.button({ key: "smore-workspaces-cancel", variant: "ghost", text: t("workspaces.cancel"), onPress: close })],
                [kit.button({ key: "smore-workspaces-switch", variant: "primary", text: t("workspaces.switch"), disabled: !choice, onPress: view.Handler(() => account.confirmWorkspace()) })]),
        ]);
    });
}

// ── Buy credits, choose a plan ───────────────────────────────────────────────────────────────

function buy(view, account) {
    const buying = account.buying();
    if (buying.phase === "closed") return null;
    return view.Memo("smore-buy-dialog", `${account.version()}:${view.dark ? 1 : 0}`, () => {
        const state = account.state();
        const data = account.billing();
        const send = (event) => view.Handler(() => account.buy(event));
        const close = send({ type: "close" });
        if (!data || state.phase !== "ready") return unread(account, buying, state, close);
        const workspace = state.workspace.name;
        if (buying.phase === "waiting" || buying.phase === "unknown") return waiting(view, account, buying, data, workspace, send);
        if (buying.phase === "done") return done(account, buying, data, workspace, close);
        if (buying.phase === "ended") return ended(account, send);
        return picking(account, buying, data, workspace, send);
    });
}

// The workspace's figures are not here: one line that says why, and a way out.
function unread(account, buying, state, close) {
    const t = account.text;
    const failed = state.phase !== "ready" || state.billing.phase === "failed";
    return shell("smore-buy", [
        kit.dialogHeader({
            key: "smore-buy-header",
            title: t(buying.kind === "plan" ? "buy.plan.title" : "buy.credits.title"),
            description: t(failed ? "account.unreachable" : "buy.reading"),
            onClose: close,
        }),
        kit.dialogFooter({ small: true }, [], [kit.button({ key: "smore-buy-close", variant: "outline", text: t("buy.close"), onPress: close })]),
    ]);
}

// The list of packs or plans, while one is picked and while S’more makes the checkout.
function picking(account, buying, data, workspace, send) {
    const t = account.text;
    const plans = buying.kind === "plan";
    const busy = buying.phase === "opening";
    const current = data.plan ? data.plan.id : "";
    // The plan the workspace is on already is nothing to pay for, so Continue waits for another row.
    const same = plans && buying.choice === current;
    const select = (choice) => ({ value: buying.choice === choice, onPress: send({ type: "select", choice }), inert: busy });
    const rows = plans
        ? [pickRow("smore-buy-plan-none", true, Object.assign({ title: t("plan.none"), sub: t("plan.none.line") }, select("")), t("plan.none.price"))].concat(
            data.plans.map((plan) =>
                pickRow(`smore-buy-plan-${plan.id}`, false, Object.assign({ title: plan.name, sub: planLine(account, plan) }, select(plan.id)), t("price.month", { amount: amount(account, plan.priceCents) }))))
        : data.packs.map((pack, i) =>
            pickRow(`smore-buy-pack-${pack.pack}`, i === 0, Object.assign({ title: t("credits.count", { n: account.num(pack.credits) }) }, select(pack.pack)), t("price.once", { amount: amount(account, pack.amountCents) })));
    return shell("smore-buy", [
        kit.dialogHeader({
            key: "smore-buy-header",
            title: t(plans ? "buy.plan.title" : "buy.credits.title"),
            description: t(plans ? "buy.plan.line" : "buy.credits.line", { workspace }),
            onClose: send({ type: "close" }),
        }),
        kit.dialogBody({ shrink: true, minH: 0, maxH: 420, scrollY: true }, [
            kit.list({ key: "smore-buy-list", inDialog: true }, rows),
            buying.phase === "pick" && buying.error
                ? kit.text(errorLine(account, buying.error), "body", "status-danger", { key: "smore-buy-error", role: "alert", wrap: true })
                : null,
        ]),
        kit.dialogFooter({ small: true },
            [kit.text(t("buy.stripe.note"), "body", "text-muted", { wrap: true, shrink: true, minW: 0 })],
            [kit.button({ key: "smore-buy-continue", variant: "primary", text: t("buy.continue"), busy, disabled: same, onPress: send({ type: "continue", current }) })]),
    ]);
}

// Paying in the browser: what is being bought, and where the checkout stands. "unknown" is a
// checkout S’more could not answer for three times running.
function waiting(view, account, buying, data, workspace, send) {
    const t = account.text;
    const unknown = buying.phase === "unknown";
    const item = bought(account, buying, data);
    return shell("smore-buy", [
        kit.dialogHeader({
            key: "smore-buy-header",
            title: t(unknown ? "buy.unknown.title" : "buy.waiting.title"),
            description: t(unknown ? "buy.unknown.line" : "buy.waiting.line"),
            onClose: send({ type: "close" }),
        }),
        kit.dialogBody({}, [
            kit.list({ key: "smore-buy-waiting", inDialog: true }, [
                kit.row({ key: "smore-buy-waiting-row", first: true }, [
                    kit.rowMain(item.title, t("buy.waiting.row", { price: item.price, workspace })),
                    kit.badge(t(unknown ? "buy.unknown.badge" : "buy.waiting.badge")),
                ]),
            ]),
        ]),
        kit.dialogFooter({ small: true },
            [kit.button({ key: "smore-buy-cancel", variant: "ghost", text: t("buy.cancel"), onPress: send({ type: "close" }) })],
            unknown
                ? [
                    kit.button({ key: "smore-buy-billing", variant: "outline", text: t("buy.unknown.billing"), onPress: view.Handler(() => account.openCloud("billing")) }),
                    kit.button({ key: "smore-buy-check", variant: "primary", text: t("buy.unknown.check"), onPress: send({ type: "check" }) }),
                ]
                : [kit.button({ key: "smore-buy-reopen", variant: "outline", text: t("buy.reopen"), onPress: send({ type: "reopen" }) })]),
    ]);
}

// Paid: what was added and what the workspace has now, both as S’more reports them. The balance
// line waits for the workspace's new figure.
function done(account, buying, data, workspace, close) {
    const t = account.text;
    const item = bought(account, buying, data);
    const added = account.num(buying.credits);
    const total = buying.total == null ? "" : account.num(buying.total);
    const plan = buying.kind === "plan";
    return shell("smore-buy", [
        kit.dialogHeader({
            key: "smore-buy-header",
            title: plan ? t("buy.done.plan.title", { workspace, plan: item.name }) : t("buy.done.credits.title", { n: added }),
            description: !total ? "" : plan ? t("buy.done.plan.line", { n: added, total }) : t("buy.done.credits.line", { workspace, n: total }),
            onClose: close,
        }),
        kit.dialogBody({}, [
            kit.list({ key: "smore-buy-done", inDialog: true }, [
                kit.row({ key: "smore-buy-receipt", first: true }, [
                    kit.rowMain(t("buy.done.receipt"), buying.receipt ? t("buy.done.receipt.to", { email: buying.receipt }) : t("buy.done.receipt.line")),
                    kit.badge(t("buy.done.badge"), "success"),
                ]),
            ]),
        ]),
        kit.dialogFooter({ small: true }, [], [kit.button({ key: "smore-buy-done-button", variant: "primary", text: t("buy.done.button"), onPress: close })]),
    ]);
}

// The checkout ran out or was called off on the payment page.
function ended(account, send) {
    const t = account.text;
    return shell("smore-buy", [
        kit.dialogHeader({ key: "smore-buy-header", title: t("buy.ended.title"), description: t("buy.ended.line"), onClose: send({ type: "close" }) }),
        kit.dialogFooter({ small: true },
            [kit.button({ key: "smore-buy-cancel", variant: "ghost", text: t("buy.cancel"), onPress: send({ type: "close" }) })],
            [kit.button({ key: "smore-buy-again", variant: "primary", text: t("buy.again"), onPress: send({ type: "again" }) })]),
    ]);
}

function install(camp) {
    kit.init(camp.ctx);
}

function draw(view, screen, camp) {
    kit.begin(view);
    const account = (screen.props && screen.props.account) || camp.account;
    if (!account) return null;
    return screen.props && screen.props.dialog === "workspaces" ? workspaces(view, account) : buy(view, account);
}

module.exports = { install, draw, sampleFor };

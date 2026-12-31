// The S’more account in the app: it runs the account machine (`account.js`) and the checkout
// machine (`checkout.js`), carries out their effects, and registers what they show: Settings ›
// S’more account, the Switch workspace dialog and the credits and plans dialog. `account_view.js`
// draws the page and `account_dialogs.js` the dialogs. The out-of-credits notice above the
// composer is registered by `account_dock.js`, from what `dockState()` here answers.
//
// What is kept on disk is the plugin's `account` store: the chosen workspace's id and the name
// of the keychain item the model runtime reads. Neither is a secret. The device token stays in
// the keychain (`auth.js`).

const cloud = require("./cloud");
const account = require("./account");
const checkout = require("./checkout");
const gateway = require("./gateway");
const views = require("./account_view");
const dialogs = require("./account_dialogs");
const samples = require("./samples");

const DEFAULT_ACCOUNT = { workspaceId: "", shared: "" };
// How old the plan and credits may be when the account page is drawn before they are read again.
const STALE_SECONDS = 10;

// Lines that name the computer, by catalog key. The key itself holds the Mac wording, as the boards
// do ("This Mac no longer has your sign-in"); the key named here holds the same line for Windows
// and Linux. Both are catalog lines, so both can be translated, and a later pass can give each
// platform its own words in this one table.
const PLATFORM_PHRASES = {
    "account.signedOut.line": "account.signedOut.line.other",
};

// The out-of-credits notice of this window, set by `install`: see `dockState`.
let dock = null;

// `deps`: { session, screen, draw, changed, readOnboarding, updateOnboarding, signIn }. `screen` is
// the forced screen's name, "" on a live run; `draw` is init.js's, which hands each page, dialog
// and notice to the module the screen table names for it.
//
// It returns the account as the screen modules use it: `camp.account`, and `screen.props.account`
// on the "settings", "account" and "dock" hooks. Its members are listed where it is built, at the
// end of `install`.
function install(ctx, deps) {
    const Store = ctx.GetService("Store");
    const Dialog = ctx.GetService("Dialog");
    const Layout = ctx.GetService("Layout");
    const System = ctx.GetService("System");
    const Process = ctx.GetService("Process");
    const Models = ctx.GetService("Models");
    const Sessions = ctx.GetService("Sessions");
    const Toast = ctx.GetService("Toast");
    const I18n = ctx.GetService("I18n");
    const App = ctx.GetService("App");

    const session = deps.session;
    const changed = deps.changed;
    const screen = deps.screen || "";
    // On a forced screen, the account part of its sample (samples.js): which screen and what opens.
    let shown = null;
    const store = Store.Value("account", DEFAULT_ACCOUNT);
    const api = cloud.create(session);
    const env = {
        t: (key, args) => I18n.T(key, args),
        num: (value) => I18n.Number(value),
    };

    let state = account.start();
    const restore = require("./account_restore").create(deps.restore, changed, task);
    function retry() {
        if (restore.waiting()) return Toast.Info(env.t("account.restorePending"));
        if (restore.state(state).reason === "restore_delayed" || (state.phase === "failed" && deps.restore)) return restore.start();
        return send({ type: "retry" });
    }
    let buying = checkout.start();
    // The row picked in Switch workspace, until Switch or Cancel.
    let choice = "";
    // Credits by workspace id for the Switch workspace list, read as the dialog opens. The chosen
    // workspace's own come from its billing figures.
    let creditsById = {};
    let waitHandle = null;
    let disposed = false;

    ctx.Disposing.Connect(() => {
        disposed = true;
        restore.dispose();
        if (waitHandle != null) {
            task.cancel(waitHandle);
            waitHandle = null;
        }
    });

    function kept() {
        return Object.assign({}, DEFAULT_ACCOUNT, store.Get() || {});
    }

    function keep(patch) {
        store.Set(Object.assign(kept(), patch));
    }

    function billingData() {
        return state.phase === "ready" && state.billing.phase === "ready" ? state.billing.data : null;
    }

    // A catalog line that names the computer, in this platform's words.
    function platformText(key) {
        return env.t(App.Platform !== "macos" && PLATFORM_PHRASES[key] ? PLATFORM_PHRASES[key] : key);
    }

    function openLink(url) {
        const root = `${session.origin}/app`;
        if (url === `${root}/settings/billing`) return openCloud("billing");
        if (url === `${root}/settings/security`) return openCloud("security");
        if (url === `${root}/settings`) return openCloud("people");
        if (cloud.opens(session.origin, url)) {
            System.OpenExternal(url);
        }
    }

    function openCloud(page) {
        const user = deps.readOnboarding().userId || "";
        const workspace = state.phase === "ready" ? state.workspace.id : "";
        System.OpenExternal(`${session.origin}/app/desktop/openwork#cloud=1&user=${encodeURIComponent(user)}&workspace=${encodeURIComponent(workspace)}&page=${page || "home"}`);
    }

    // ── The account machine ──────────────────────────────────────────────────────────────────

    async function send(event) {
        const [next, effects] = account.step(state, event);
        // An event that changes nothing redraws nothing.
        if (next !== state) {
            if (buying.phase !== "closed" && (next.phase !== "ready" || next.attempt !== state.attempt)) {
                buy({ type: "close" });
            }
            if (next.phase === "out") creditsById = {};
            state = next;
            changed.Fire();
        }
        for (const effect of effects) {
            await run(effect);
        }
    }

    let billingAt = 0;
    async function readBilling(effect) {
        billingAt = Date.now();
        const res = await api.billing(effect.workspaceId);
        if (disposed) return;
        await send(
            res.ok
                ? { type: "billing", attempt: effect.attempt, data: res.billing }
                : { type: "billing_failed", attempt: effect.attempt, reason: res.reason },
        );
        return res.ok && state.phase === "ready" && state.attempt === effect.attempt ? res.billing : null;
    }

    async function readModels(effect) {
        const res = await api.models(effect.workspaceId);
        if (disposed) return;
        await send({ type: "models", attempt: effect.attempt, models: res.ok ? res.models : [], reason: res.reason });
    }

    function publishPrices(models) {
        Models.SetBadges(
            models.map((model) => ({
                providerId: gateway.PROVIDER_ID,
                modelId: model.id,
                label: env.t("picker.price", { in: env.num(model.creditsIn), out: env.num(model.creditsOut) }),
            })),
        );
    }

    // Hands the runtime the S’more provider: the token goes to the keychain item the runtime
    // reads, and the provider entry that names it goes to the runtime's config.
    async function offer(effect) {
        let name = kept().shared;
        if (!name) {
            name = `device-${Date.now().toString(36)}`;
            keep({ shared: name });
        }
        const shared = await session.share(name);
        if (disposed) return;
        if (state.phase !== "ready" || state.attempt !== effect.attempt) return;
        const result = await gateway.offer(Process, session.origin, effect.workspaceId, effect.models, shared ? session.sharedCommand(name) : null);
        if (disposed || state.phase !== "ready" || state.attempt !== effect.attempt) return;
        const offered = shared && result.ok ? effect.models : [];
        if (!offered.length) Toast.Error("S’more models unavailable", result.error || "Check access to saved credentials and refresh models");
        publishPrices(offered);
        await send({ type: "offered", attempt: effect.attempt, models: offered });
    }

    async function withdraw() {
        Models.SetBadges([]);
        const name = kept().shared;
        if (name) {
            keep({ shared: "" });
            await session.unshare(name);
        }
        const result = await gateway.withdraw(Process);
        if (result && !result.ok) Toast.Error("Couldn’t remove the S’more provider", result.error);
    }

    async function run(effect) {
        // A screen picture shows sample values and reaches nothing.
        if (screen || disposed) return;
        if (effect.type === "load") {
            const res = await api.workspaces();
            if (disposed) return;
            await send(
                res.ok
                    ? { type: "loaded", attempt: effect.attempt, workspaces: res.items }
                    : { type: "load_failed", attempt: effect.attempt, reason: res.reason },
            );
        } else if (effect.type === "fetch") {
            task.spawn(() => readBilling(effect));
            task.spawn(() => readModels(effect));
        } else if (effect.type === "billing") {
            await readBilling(effect);
        } else if (effect.type === "remember") {
            keep({ workspaceId: effect.workspaceId });
        } else if (effect.type === "offer") {
            await offer(effect);
        } else if (effect.type === "withdraw") {
            await withdraw();
        } else if (effect.type === "expired") {
            await session.signOut();
            deps.updateOnboarding({ account: "none", email: "", name: "", userId: "" });
        }
    }

    // Someone is signed in on this Mac. A sign-in made just now starts with no workspace
    // chosen and a keychain item of its own; one found at launch goes back to its workspace.
    async function signedIn(fresh, workspaceId) {
        if (fresh) {
            const name = kept().shared;
            if (name) {
                keep({ shared: "" });
                await session.unshare(name);
            }
        }
        await send({ type: "signed_in", saved: fresh ? workspaceId || "" : kept().workspaceId });
    }

    function signedOut() {
        return send({ type: "signed_out" });
    }

    async function signOut() {
        await session.signOut();
        if (disposed) return;
        deps.updateOnboarding({ account: "none", email: "", name: "", userId: "" });
        Toast.Success(env.t("account.signedOut.title"), platformText("account.signedOut.line"));
        await signedOut();
    }

    function pick(workspaceId) {
        return send({ type: "pick", workspaceId });
    }

    // ── The checkout machine ─────────────────────────────────────────────────────────────────

    function buy(event) {
        const [next, effects] = checkout.step(buying, event);
        if (next.phase !== "waiting" && waitHandle != null) {
            task.cancel(waitHandle);
            waitHandle = null;
        }
        buying = next;
        changed.Fire();
        for (const effect of effects) {
            runBuy(effect);
        }
    }

    function runBuy(effect) {
        if (effect.type === "close") {
            if (Dialog.IsOpen("buy") || Dialog.IsOpen("plans")) {
                Dialog.Close();
            }
            return;
        }
        if (screen || disposed || state.phase !== "ready") return;
        const workspaceId = state.workspace.id;
        if (effect.type === "expired") {
            const attempt = state.attempt;
            Toast.Error(env.t("buy.expired.title"), env.t("buy.expired.line"));
            task.spawn(() => send({ type: "billing_failed", attempt, reason: "signed_out" }));
        } else if (effect.type === "create") {
            task.spawn(async () => {
                const res = await api.startCheckout(
                    workspaceId,
                    effect.kind === "plan" ? { plan: effect.choice } : { pack: effect.choice },
                );
                if (disposed) return;
                if (res.ok && cloud.opens(session.origin, res.url)) {
                    buy({ type: "created", attempt: effect.attempt, url: res.url, checkoutId: res.checkoutId });
                } else {
                    buy({
                        type: "refused",
                        attempt: effect.attempt,
                        reason: res.ok ? "unavailable" : res.reason,
                        manageUrl: res.ok ? "" : res.manageUrl,
                    });
                }
            });
        } else if (effect.type === "open") {
            openLink(effect.url);
        } else if (effect.type === "wait") {
            waitHandle = task.delay(effect.seconds, () => {
                waitHandle = null;
                if (!disposed) {
                    buy({ type: "tick", attempt: effect.attempt });
                }
            });
        } else if (effect.type === "poll") {
            task.spawn(async () => {
                const res = await api.checkout(workspaceId, effect.checkoutId);
                if (disposed) return;
                buy(res.ok
                    ? { type: "status", attempt: effect.attempt, status: res.status, credits: res.credits, receipt: res.receipt }
                    : { type: "status", attempt: effect.attempt, reason: res.reason });
            });
        } else if (effect.type === "refresh") {
            const attempt = state.attempt;
            task.spawn(async () => {
                const data = await readBilling({ attempt, workspaceId });
                if (!disposed && data) {
                    buy({ type: "balance", attempt: effect.attempt, total: data.credits });
                }
            });
        } else if (effect.type === "manage") {
            const data = billingData();
            openLink(effect.url || (data && data.manageUrl) || `${session.origin}/app/settings/billing`);
        }
    }

    function openBuy(kind) {
        const data = billingData();
        if (!data || !data.available || !data.canBuy) return;
        if (kind === "credits" && data.packs.length === 0) return;
        // `DesktopCredits` opens on the middle pack; the plan list opens on the current plan.
        const first = kind === "plan" ? (data.plan ? data.plan.id : "") : (data.packs[1] || data.packs[0]).pack;
        buy({ type: "open", kind, choice: first });
        Dialog.Open(buyDialogId());
    }

    // The plans list and the credits list are one dialog under two names, so each is announced by
    // its own title.
    function buyDialogId() {
        return buying.kind === "plan" ? "plans" : "buy";
    }

    function openWorkspaces() {
        if (state.phase !== "ready" && state.phase !== "choosing") return;
        choice = state.phase === "ready" ? state.workspace.id : "";
        changed.Fire();
        Dialog.Open("workspaces");
        task.spawn(readCredits);
    }

    function closeWorkspaces() {
        if (Dialog.IsOpen("workspaces")) Dialog.Close();
    }

    // A workspace's credits for the Switch workspace list, or null while S’more has not said.
    function creditsOf(workspaceId) {
        if (state.phase === "ready" && state.workspace.id === workspaceId) {
            const data = billingData();
            if (data) return data.available ? data.credits : null;
        }
        return Object.prototype.hasOwnProperty.call(creditsById, workspaceId) ? creditsById[workspaceId] : null;
    }

    // Reads the credits of the workspaces in the list, one at a time, while the dialog is open.
    async function readCredits() {
        if (screen || (state.phase !== "ready" && state.phase !== "choosing")) return;
        const attempt = state.attempt;
        for (const workspace of state.workspaces) {
            if (state.phase === "ready" && state.workspace.id === workspace.id) continue;
            const res = await api.billing(workspace.id);
            if (disposed || state.attempt !== attempt || !Dialog.IsOpen("workspaces")) return;
            // A workspace that cannot be read shows no figure. A lost sign-in is the account
            // machine's to find, on its own next read.
            if (!res.ok && res.reason === "signed_out") return;
            creditsById = Object.assign({}, creditsById, { [workspace.id]: res.ok && res.billing.available ? res.billing.credits : null });
            changed.Fire();
        }
    }

    // Switch workspace: a row picked, and Switch pressed.
    function chooseWorkspace(id) {
        choice = id;
        changed.Fire();
    }

    function confirmWorkspace() {
        const id = choice;
        closeWorkspaces();
        if (id) {
            task.spawn(() => pick(id));
        }
    }

    function openBilling() {
        const data = billingData();
        openLink((data && data.manageUrl) || `${session.origin}/app/settings/billing`);
    }

    // The cloud's People and roles, and its Security page.
    function openPeople() {
        openLink(`${session.origin}/app/settings`);
    }

    function openSecurity() {
        openLink(`${session.origin}/app/settings/security`);
    }

    // The out-of-credits notice's Buy credits: the account page, then the credits dialog over it.
    function buyFromNotice() {
        Layout.OpenSettings("account");
        task.defer(() => {
            if (!disposed) {
                openBuy("credits");
            }
        });
    }

    // ── What it registers ────────────────────────────────────────────────────────────────────

    function version() {
        return `${changed.Version()}:${I18n.Locale().id}`;
    }

    ctx.AddSettingsPage({
        id: "account",
        title: env.t("account.page.title"),
        description: env.t("account.page.line"),
        icon: "workspace",
        render(view) {
            return deps.draw("settings", "settings-account", view, { account: handle }, () => pageToday.render(view));
        },
    });
    // The host has no word for a settings page opening, so the page asks as it is drawn, and again
    // as the window gets the person's attention back (`ctx.FocusChanged`, below): figures older than
    // STALE_SECONDS are read again, and a payment made in the browser or by someone else shows
    // without a restart. One case is left to the host: a page chosen again inside open Settings is
    // drawn from the host's cache and fires no `App.RouteChanged`, so nothing here hears of it.
    function freshen() {
        if (screen || disposed || state.phase !== "ready") return;
        if (Date.now() - billingAt < STALE_SECONDS * 1000) return;
        billingAt = Date.now();
        task.defer(() => task.spawn(() => send({ type: "refresh" })));
    }
    // Settings is open on this page. The host names a plugin's page `<plugin id>.<page id>`.
    function onAccountPage() {
        const route = App.Route();
        return route.kind === "settings" && route.settingsPage === `${ctx.id}.account`;
    }
    const pageToday = {
        render(view) {
            freshen();
            const st = deps.readOnboarding();
            const person = st.account === "in" ? { name: st.name || "", email: st.email || "" } : null;
            return view.Memo("smore-account-page", `${version()}:${st.account}:${st.email}:${st.name}`, () =>
                views.accountPage(env, { person, account: restore.state(state) }, {
                    signIn: view.Handler(() => deps.signIn()),
                    signOut: view.Handler(() => task.spawn(signOut)),
                    retry: view.Handler(() => task.spawn(retry)),
                    refresh: view.Handler(() => task.spawn(() => send({ type: "refresh" }))),
                    switchWorkspace: view.Handler(openWorkspaces),
                    changePlan: view.Handler(() => openBuy("plan")),
                    buyCredits: view.Handler(() => openBuy("credits")),
                    openPeople: view.Handler(openPeople),
                    openBilling: view.Handler(openBilling),
                    openSecurity: view.Handler(openSecurity),
                }),
            );
        },
    };

    // The dialogs. `account_dialogs.js` draws what is inside each, through the screen table.
    ctx.AddDialog({
        id: "workspaces",
        title: env.t("workspaces.title"),
        size: "normal",
        render(view) {
            return deps.draw("account", "workspaces", view, { dialog: "workspaces", account: handle }, null);
        },
    });

    // The plans list and the credits list: one dialog under two ids, each named as its forced
    // screens are (`plans`, `credits`).
    function addBuyDialog(id, title, name) {
        ctx.AddDialog({
            id,
            title: env.t(title),
            size: "normal",
            onDismiss() {
                buy({ type: "dismissed" });
            },
            render(view) {
                return deps.draw("account", name, view, { dialog: "buy", account: handle }, null);
            },
        });
    }
    addBuyDialog("buy", "buy.credits.title", "credits");
    addBuyDialog("plans", "buy.plan.title", "plans");

    // A model call S’more turned down for credits: 402 (no credits, or the person's limit) or
    // 403 (the model needs a plan), on a session that runs on the S’more provider.
    function refusal(found) {
        if (!found || found.providerId !== gateway.PROVIDER_ID) return 0;
        return found.lastErrorStatus === 402 || found.lastErrorStatus === 403 ? found.lastErrorStatus : 0;
    }

    // The out-of-credits notice shows above this session's composer: S’more turned its last call
    // down for credits, or a forced screen shows the notice.
    function noticeFor(sessionId) {
        if (state.phase !== "ready") return false;
        if (shown && shown.kind === "dock") return true;
        const status = refusal(sessionId ? Sessions.Get(sessionId) : null);
        return Boolean(status && account.blocked(state, status));
    }

    // What `dockState()` answers for this window, read as it is asked.
    dock = () => {
        const data = billingData();
        return {
            version: version(),
            workspace: state.phase === "ready" ? state.workspace.name : "",
            canBuy: data ? data.canBuy : state.phase === "ready" && state.workspace.admin,
            shows: noticeFor,
            // The whole notice as the slot draws it: through the screen table to `account_dock.js`.
            render: (view, props) => deps.draw("dock", "no-credits", view, Object.assign({}, props, { account: handle }), null),
        };
    };
    const ownDock = dock;
    ctx.Disposing.Connect(() => {
        if (dock === ownDock) dock = null;
    });

    // A session on a S’more model changed. A turn that ended has spent credits, so they are
    // read again; a refusal re-reads them once, so the notice says who can add more.
    function noteSession(found) {
        if (screen || !found || found.providerId !== gateway.PROVIDER_ID || state.phase !== "ready") return;
        // A session changes with every streamed token: only a turn starting or ending, or a
        // refusal, goes to the machine.
        const busy = found.busy === true;
        if (busy === state.turns.includes(found.id) && !refusal(found)) return;
        task.spawn(async () => {
            await send({ type: "turn", sessionId: found.id, busy: found.busy === true });
            if (refusal(found)) {
                await send({ type: "refused", key: `${found.id}:${found.messages || 0}` });
            }
        });
    }
    Sessions.Changed.Connect(noteSession);
    Sessions.RoutedChanged.Connect(noteSession);

    I18n.Changed.Connect(() => {
        if (state.phase === "ready" && state.models) {
            publishPrices(state.models);
        }
    });

    // The window has the person's attention again, most often on the way back from the browser,
    // where the paying and the Billing page are. A checkout that is waiting is asked about at once,
    // not at the end of its three seconds: its answer reads the figures again when it was paid. With
    // no checkout open, the account page reads its figures again.
    ctx.FocusChanged.Connect((focused) => {
        if (!focused || screen || disposed) return;
        if (buying.phase === "waiting") {
            // No timer means the question is on its way already.
            if (waitHandle == null) return;
            task.cancel(waitHandle);
            waitHandle = null;
            buy({ type: "tick", attempt: buying.attempt });
        } else if (onAccountPage()) {
            freshen();
        }
    });

    ctx.AddCommand({
        id: "account",
        title: env.t("command.account"),
        section: "general",
        run() {
            Layout.OpenSettings("account");
        },
    });

    ctx.AddCommand({
        id: "sign-out",
        title: env.t("command.signOut"),
        section: "general",
        hidden: () => deps.readOnboarding().account !== "in",
        run() {
            task.spawn(signOut);
        },
    });

    // Sets up the sample account of a forced screen: `spec` is the `account` part of its sample
    // (samples.js), null for a screen with no account behind it. All of it stays in this window.
    function showSample(spec) {
        shown = spec;
        if (!spec) return;
        if (spec.state === "out") {
            state = account.start();
        } else if (spec.state === "choosing") {
            state = { phase: "choosing", attempt: 1, workspaces: samples.WORKSPACES };
        } else {
            state = samples.readyAccount(spec.admin, spec.credits);
        }
        if (spec.buying) buying = spec.check ? checkout.step(spec.buying, { type: "check" })[0] : spec.buying;
        // What this screen's board prints that the sample account does not hold (account_dialogs.js).
        const board = dialogs.sampleFor(screen) || {};
        if (board.names && state.workspaces) {
            state = Object.assign({}, state, { workspaces: state.workspaces.map((w) => (board.names[w.id] ? Object.assign({}, w, { name: board.names[w.id] }) : w)) });
        }
        if (board.balance != null && state.phase === "ready") {
            state = Object.assign({}, state, { billing: { phase: "ready", data: Object.assign({}, state.billing.data, { credits: board.balance }) } });
        }
        if (board.credits) creditsById = board.credits;
        if (spec.buying && board.choice !== undefined) buying = Object.assign({}, buying, { choice: board.choice });
        if (spec.buying && board.receipt) buying = Object.assign({}, buying, { receipt: board.receipt });
        if (spec.open === "page") {
            task.defer(() => !disposed && Layout.OpenSettings("account"));
        } else if (spec.open === "workspaces") {
            task.defer(() => !disposed && openWorkspaces());
        } else if (spec.open === "buy") {
            task.defer(() => !disposed && Dialog.Open(buyDialogId()));
        }
    }

    // The account, for the modules that draw it.
    const handle = {
        // The account machine's state (account.js): phase "out", "loading", "choosing", "ready" or
        // "failed", and when ready: workspaces, workspace, billing, models.
        state: () => restore.state(state),
        restore: restore.start,
        // The billing data when it is read (plan, credits, plans, packs, canBuy ...), else null.
        billing: billingData,
        // The models S’more offers this workspace, for lists that name models.
        models: () => (state.phase === "ready" && state.models ? state.models : []),
        // The checkout machine's state (checkout.js): phase "closed", "pick", "waiting", "unknown",
        // "done", "ended" ..., kind "credits" or "plan", choice.
        buying: () => buying,
        // The row picked in Switch workspace.
        choice: () => choice,
        // A workspace's credits for the Switch workspace list, or null while S’more has not said.
        creditsOf,
        // On a forced screen, the `account` part of its sample (samples.js); null on a live run.
        sample: () => shown,
        // True when the out-of-credits notice belongs above this session's composer.
        noticeFor,
        // Changes when anything here or the language does: a memo's version.
        version,
        // The plugin's own words and numbers: text(key, args) and num(value).
        text: env.t,
        num: env.num,
        signedIn,
        signedOut,
        signOut,
        pick,
        // Asks the account machine again: after a failed read, and for fresh credits.
        retry,
        refresh: () => send({ type: "refresh" }),
        // Opens the Sign in dialog.
        signIn: () => deps.signIn(),
        // S’more Cloud in the browser: openCloud(page) with "home", "people", "billing" or
        // "security", and openLink(url) for one of S’more's own links.
        openCloud,
        openLink,
        openBilling,
        openPeople,
        openSecurity,
        // The account page asks as it is drawn: figures older than a few seconds are read again.
        freshen,
        // Switch workspace: opens the dialog, picks a row, switches to the picked row, and closes
        // the dialog with nothing changed.
        openWorkspaces,
        chooseWorkspace,
        confirmWorkspace,
        closeWorkspaces,
        // The plans and credits dialog: openBuy("plan" or "credits") opens it, and buy(event) sends
        // the checkout machine one of its events ({ type: "select", choice }, "continue", "reopen",
        // "check", "again", "close").
        openBuy,
        buy,
        buyFromNotice,
        showSample,
        workspacePicker: (view, onPicked) =>
            state.phase === "choosing"
                ? views.workspacePicker(env, state.workspaces, (id) =>
                    view.Handler(async () => {
                        await pick(id);
                        if (state.phase === "ready" && state.workspace.id === id) onPicked();
                    }),
                )
                : null,
    };
    return handle;
}

// The out-of-credits notice above the composer, for `account_dock.js`, which registers its slot:
// `{ version, workspace, canBuy, shows(sessionId), render(view, props) }`, read as it is asked.
// `version` is a memo's version, `workspace` the chosen workspace's name ("" while there is none),
// `canBuy` whether this person may buy credits for it, `shows` whether the notice belongs above a
// session's composer, and `render` what the slot drew before the move. Null before the account
// starts.
function dockState() {
    return dock ? dock() : null;
}

module.exports = { install, dockState };

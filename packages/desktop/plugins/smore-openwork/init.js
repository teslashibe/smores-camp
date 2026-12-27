// S’more Camp built-in desktop plugin (`packages/desktop/plugins/smore-openwork`):
// 1. S’more Field Guide theme (`ctx.AddTheme`)
// 2. Full-window Welcome screen (`ctx.AddSlot` on `window.overlay`, `Desktop.dc.html`)
// 3. 4-step Set-up modal (`ctx.AddDialog`, `DesktopBring` .. `DesktopFolder`)
// 4. S’more account Sign-in / Sign-up dialog (`DesktopSignUp`, `DesktopSignIn`, `DesktopSignedIn`)
// 5. Title-bar `S’mores cloud` / `Log in` link (`ctx.AddTitlebarItem`, `titlebar.end`)
// 6. Settings › Squad (`ctx.AddSettingsPage`) and timeline `Squad` card (`ctx.AddCodeBlock`)
// 7. The S’more account: workspace, credits and the S’more model provider (`account_ui.js`)
// 8. The camp team: its full-window set-up and its section at the top of the sidebar (`camp_setup.js`)
//
// Every screen is drawn through the module the screen table names for it (`screens.js`). The hooks
// below are wired once: a module that takes over a screen changes its own file, not this one.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const theme = require("./theme");
const { create: createCampScene } = require("./camp_scene");
const parts = require("./parts");
const migration = require("./migration");
const bring = require("./bring");
const squadPanel = require("./squad_panel");
const campSetup = require("./camp_setup");
const memories = require("./memories");
const providers = require("./providers");
const smoreAuth = require("./auth");
const browserAuth = require("./browser_auth");
// auth: the in-app S’more sign-in's state machine.
const authFlow = require("./auth_flow");
const squad = require("./squad");
const accountUi = require("./account_ui");
const screens = require("./screens");
const samples = require("./samples");
const readonly = require("./readonly");
const hostPages = require("./host_pages");

// The modules that draw the screens, by the name the screen table uses. Each exports
// `draw(view, screen, camp)` and may export `install(camp)`; `install` runs in this order.
const MODULES = {
    view_welcome: require("./view_welcome"),
    view_auth: require("./view_auth"),
    view_setup: require("./view_setup"),
    view_models: require("./view_models"),
    view_connect: require("./view_connect"),
    view_connect_keys: require("./view_connect_keys"),
    view_add: require("./view_add"),
    view_member: require("./view_member"),
    view_settings_models: require("./view_settings_models"),
    camp_leader: require("./camp_leader"),
    camp_rivet_local: require("./camp_rivet_local"),
    camp_home: require("./camp_home"),
    rivet_cloud: require("./rivet_cloud"),
    camp_google: require("./camp_google"),
    camp_routines: require("./camp_routines"),
    scout_routines: require("./scout_routines"),
    penny_setup: require("./penny_setup"),
    penny_receipts: require("./penny_receipts"),
    penny_routines: require("./penny_routines"),
    penny_evidence: require("./penny_evidence"),
    penny_review: require("./penny_review"),
    penny_results: require("./penny_results"),
    penny_confirm: require("./penny_confirm"),
    camp_tour: require("./camp_tour"),
    camp_files: require("./camp_files"),
    camp_sidebar: require("./camp_sidebar"),
    titlebar_link: require("./titlebar_link"),
    theme_page: require("./theme_page"),
    kit_story: require("./kit_story"),
    account_dialogs: require("./account_dialogs"),
    account_page: require("./account_page"),
    account_dock: require("./account_dock"),
};
const upgrade = require("./upgrade");

// The main-pane pages and the module that draws each.
const PAGES = [
    { id: "leader", module: "camp_leader", name: "leader" },
    { id: "home", module: "camp_home", name: "home" },
    { id: "member", module: "view_member", name: "member-scout" },
];

const DEFAULT_ONBOARDING = {
    stage: "welcome",
    account: "none",
    email: "",
    name: "",
    connected: {},
    customProviderName: "",
    workspaceDir: "",
};

const DEFAULT_SQUAD = {
    lead: "",
    count: "4",
    crew: "",
    defaultModel: "",
    effort: "high",
};

function basenameOf(p) {
    const trimmed = String(p || "").replace(/[\\/]+$/, "");
    const idx = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
    return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}

function parentHintOf(p) {
    const trimmed = String(p || "").replace(/[\\/]+$/, "");
    const idx = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
    if (idx <= 0) return "On this computer";
    const parent = basenameOf(trimmed.slice(0, idx));
    return parent ? `In ${parent}` : "On this computer";
}

// A page with one line on it, for a screen that has nothing to draw. A long line wraps and stays
// clear of the page's edges. Text breaks only at a space or a hyphen, so a longer run of letters
// is given a place to break every 24.
function plainPage(text) {
    const line = String(text).replace(/[^\s-]{24}(?=[^\s-])/g, "$&\u200b");
    return ui.col({ key: "camp-plain-page", w: "full", h: "full", pad: 24, fill: "bg-base", align: "center", justify: "center" }, [
        ui.text(line, { size: 14, lineHeight: 20, color: "text-strong", wrap: true, textAlign: "center", maxW: 560 }),
    ]);
}

// A screen module's own start. One module that throws is named in the log and the rest still start.
function installModule(name, mod, camp) {
    if (typeof mod.install !== "function") return;
    try {
        mod.install(camp);
    } catch (err) {
        console.error(`plugin error: ${name} could not start: ${err && err.message ? err.message : err}`);
    }
}

// `--openwork-screen` with a name the screen table does not have, or with no name: one line in
// the log and a page that says so. Nothing else of the plugin starts.
function unknownScreen(ctx, name) {
    const label = name ? `Unknown screen ${name}` : "Unknown screen";
    console.error(name ? `plugin error: unknown screen ${name}` : "plugin error: unknown screen");
    ctx.AddTheme(theme.THEME_SPEC);
    ctx.AddSlot({
        id: "unknown-screen",
        at: "window.overlay",
        order: 1,
        render: () => plainPage(label),
    });
}

module.exports = plugin.defineWindow((hostCtx) => {
    // Optional `--openwork-screen NAME` launch override for headless pictures (`--snap` / `--tree`):
    // `forced` is the screen table's row for it, `sample` its made-up state. A forced screen is
    // read-only: from here on `ctx` cannot write to a store, the keychain, a process or a server.
    const asked = screens.forced(hostCtx.GetService("App").Arg("openwork-screen"));
    if (asked && !asked.row) return unknownScreen(hostCtx, asked.unknown);
    const forced = asked ? asked.row : null;
    const forcedScreen = forced ? forced.name : null;
    const sample = forced ? samples.get(forced.sample) : null;
    const ctx = readonly.guard(hostCtx, Boolean(forced));
    const Store = ctx.GetService("Store");
    const Dialog = ctx.GetService("Dialog");
    const Layout = ctx.GetService("Layout");
    const I18n = ctx.GetService("I18n");
    const System = ctx.GetService("System");
    const Browser = ctx.GetService("Browser");
    const Workspace = ctx.GetService("Workspace");
    const Process = ctx.GetService("Process");
    const Http = ctx.GetService("Http");
    const Server = ctx.GetService("Server");
    const Secrets = ctx.GetService("Secrets");
    const Models = ctx.GetService("Models");
    const Composer = ctx.GetService("Composer");
    const Sessions = ctx.GetService("Sessions");
    const Tabs = ctx.GetService("Tabs");
    const Toast = ctx.GetService("Toast");
    const App = ctx.GetService("App");
    const fileManager = App.Platform === "windows" ? "File Explorer" : App.Platform === "macos" ? "Finder" : "your file manager";
    // The boards say "this Mac"; the same lines read "this computer" everywhere else.
    const thisComputer = App.Platform === "macos" ? "this Mac" : "this computer";
    const here = (text) => String(text || "").replace("this computer", thisComputer);

    // The moving camp scene (camp_scene.js): `campScene(view, { placement })` is the node, and its status goes in a Memo version.
    const campScene = createCampScene(ctx);

    const onboardingStore = Store.Value("onboarding", DEFAULT_ONBOARDING);
    const squadStore = Store.Value("squad", DEFAULT_SQUAD);
    const changed = ctx.CreateSignal();

    // Host-owned text editors (order kept deterministic across hot reloads).
    const authNameEditor = ctx.CreateEditor("");
    const authEmailEditor = ctx.CreateEditor("");
    const authCodeEditor = ctx.CreateEditor("");
    const veniceKeyEditor = ctx.CreateEditor("");
    const connectKeyEditor = ctx.CreateEditor("");
    const localAddrEditor = ctx.CreateEditor("http://localhost:11434");
    const ownNameEditor = ctx.CreateEditor("");
    const ownUrlEditor = ctx.CreateEditor("");
    const ownKeyEditor = ctx.CreateEditor("");
    const ownModelEditor = ctx.CreateEditor("");
    const repoUrlEditor = ctx.CreateEditor("");
    const authSecondEditor = ctx.CreateEditor("");
    const review = memories.create(ctx, changed);

    // Ephemeral UI state for the Welcome & Set-up wizard.
    const uiState = {
        // auth: the S’more sign-in's fields, each a mirror of the one sign-in state `auth` below
        // (auth_flow.js `project`), for the samples that write them and the modules that read them.
        welcomeAuth: null, // null | "signup" | "signin": the form shows, for this
        authStep: "email", // "email" | "browser" | "code" | "second" | "setup" | "workspace" | "retry" | "done"
        authBusy: false,
        authError: "",
        authEmail: "",
        authCool: 0, // seconds until the code can be sent again
        authBackup: false, // the second step takes a backup code
        // setup: the dialog's step. "ask" | "looking" | "bring" are view_setup.js's, "models" |
        // "models-none" | "venice" the platforms steps and "connect" | "connect-free" the connect
        // steps. ("work" and "folder" are today's Squad and folder steps, reached from today's
        // platforms step only.)
        step: setupEntry(),
        // setup: "command" while a connect dialog opened by a command shows, else "". Closing the
        // dialog then only closes it. A connect command writes it; the dialog clears it.
        setupFrom: "",
        // setup: the dialog's one lifecycle value, changed only by `setupDialogEvent` below.
        //   "auto"     an unfinished set-up shows by itself in this window: it is open, or opens
        //              with the next draw
        //   "opening"  it has been asked for and opens once the asking code has returned
        //   "held"     the person closed it: it stays closed until set-up is asked for again
        //   "command"  a connect dialog a command asked for has drawn
        setupDialog: "auto",
        // setup: where set-up came to the platforms step from, which is where that step's Back
        // returns: "ask" by Open Camp, "bring" through the look.
        setupRoute: "ask",
        // setup: the window's size as the copy's toast last saw it, for where the count is drawn
        // (view_setup.js `toastPlace`).
        windowSize: { w: 0, h: 0 },
        prov: "anti",
        moreOpen: false,
        // setup: what the look found and what is ticked. bring.js adds `look`, `copy` and `days`
        // and says what each holds; `off` is the keys of what stays behind, `open` the kinds
        // opened to see their apps, and `tools` what each app keeps.
        off: {},
        open: {},
        tools: [],
        claudeAuth: { found: false, email: "" },
        region: "intl",
        localStatus: {
            ollama: { running: false, models: 0, list: [], checked: false },
            lm: { running: false, models: 0, list: [], checked: false },
        },
        oauthUrl: "",
        oauthAttemptId: "",
        oauthServerId: "",
        connectBusy: false,
        connectError: "",
        dirMode: "new", // "new" | "folder" | "clone"
        pickedFolder: "",
        openingApp: false,
        sampleOpened: false,
    };

    let disposed = false;
    let oauthPollHandle = null;
    let oauth = { phase: "idle" };
    // auth: the S’more sign-in (auth_flow.js), changed only by `sendAuth`; the browser's listener
    // while one runs (its stop function); the code's countdown; and who a sign-in found, kept
    // until a workspace is chosen.
    let auth = authFlow.CLOSED;
    let listening = null;
    let coolHandle = null;
    let identity = null;

    function stopTimers() {
        if (oauthPollHandle != null) {
            task.cancel(oauthPollHandle);
            oauthPollHandle = null;
        }
        const pending = oauth;
        oauth = { phase: "idle" };
        if (pending.phase === "waiting") {
            task.spawn(() => providers.cancelBrowserOAuthAsync(Server, pending.serverId, pending.attempt.attemptID));
        }
        uiState.oauthUrl = "";
        connectKeyEditor.SetText("");
    }

    ctx.Disposing.Connect(() => {
        disposed = true;
        // auth: the browser's listener and the code's countdown stop with the window.
        stopListening();
        stopTimers();
        // setup: the look and the copy stop with the window. A copy cut short starts again with the next one.
        bringFlow.dispose();
        if (coolHandle != null) {
            task.cancel(coolHandle);
            coolHandle = null;
        }
    });

    // The main-pane pages, through the one adapter that knows what the host can do.
    const pages = hostPages.create(ctx);

    // What every screen module is given as `camp`. A module draws from this and its own file, and
    // never needs a change here.
    //   ctx              the window's context. Take services from `camp.ctx.GetService(name)`: on a
    //                    forced screen they are the read-only ones (readonly.js)
    //   forced           the screen table's row for `--openwork-screen`, null on a live run
    //   sample()         the forced screen's sample state (samples.js), null on a live run
    //   screens, pages   the screen table (screens.js) and the main-pane page calls (host_pages.js)
    //   changed          fires whenever something a screen shows has changed: put `changed.Version()`
    //                    in a memo's version, and call `actions.bump()` after changing state
    //   state            this file's set-up and sign-in state (`uiState` above lists its fields)
    //   editors          this file's text fields, by name. A sample's `fields` are typed into them by
    //                    the same names; a module that makes an editor of its own fills it from
    //                    `camp.sample().fields` in its `install`
    //   actions          what the screens' buttons do, by flow (listed where it is built, below)
    //   flow             oauth() is the platform sign-in's state and canPaste() says it takes a pasted
    //                    code; auth() is the S’more sign-in's one state (auth_flow.js lists its phases)
    //   scan             the look for other tools: ensure() and nothingFound()
    //   models           usable(), cannotRun(providerId, modelId), refresh(), refreshLocal()
    //   squad            read() and update(patch) of the Squad choices
    //   text             here(text), thisComputer and fileManager: this platform's words
    //   readOnboarding, updateOnboarding   the onboarding value (stage, account, email, connected ...)
    //   link()           what the end of the top row shows: "none", "login" or "cloud"
    //   setupShown()     which set-up dialog is open: "setup", "setup-fit" or ""
    //   campScene, review   the moving camp scene (camp_scene.js) and the memory review (memories.js)
    //   session, account, team   the S’more sign-in (auth.js), the S’more account (account_ui.js) and
    //                    the camp team (camp_setup.js). Set further down as each is made, so
    //                    `upgrade.run` sees them undefined; every `draw` and `install` has them
    //   notBuilt(view, name), plainPage(view, text)   a page with one line on it
    const shared = {
        ctx,
        forced,
        screens,
        sample: () => sample,
        pages,
        changed,
        state: uiState,
        editors: {
            authName: authNameEditor,
            authEmail: authEmailEditor,
            authCode: authCodeEditor,
            authSecond: authSecondEditor,
            veniceKey: veniceKeyEditor,
            connectKey: connectKeyEditor,
            localAddr: localAddrEditor,
            ownName: ownNameEditor,
            ownUrl: ownUrlEditor,
            ownKey: ownKeyEditor,
            ownModel: ownModelEditor,
            repoUrl: repoUrlEditor,
        },
        // Plain functions: wrap one in `view.Handler` to use it as a press handler.
        actions: {
            // Draw again after changing `state`.
            bump,
            // The top row's link: the S’mores cloud page signed in, the Sign in dialog signed out.
            link: { press: runTitlebarCloudOrSignIn },
            // The welcome page's buttons: on to set-up with no account, and the two sign-ins.
            welcome: {
                startFree,
                signUp: () => startAuth("signup", false, "welcome"),
                signIn: () => startAuth("signin", false, "welcome"),
            },
            // auth: signing up and in, each an event of the sign-in's state machine (auth_flow.js).
            // A sign-in from the welcome page ends on the signed-in page (`flow.auth().phase` "done");
            // one from the Sign in dialog closes it and says so.
            auth: {
                // The form again, in the place it shows: in the browser, or with `native` true by
                // emailed code. `mode` is "signup" or "signin".
                start: (mode, native) => startAuth(mode, native),
                // The Sign in dialog, on its first page.
                openDialog: openSignIn,
                // Back to the page the sign-in was opened from.
                back: () => sendAuth({ type: "back" }),
                // Continue, and Send it again: the code to the typed address.
                sendCode: () => sendAuth({ type: "send", email: authEmailEditor.Text() }),
                verify: () => sendAuth({ type: "verify", code: authCodeEditor.Text(), name: authNameEditor.Text().trim() }),
                second: () => sendAuth({ type: "second", typed: authSecondEditor.Text() }),
                toggleBackup: () => sendAuth({ type: "toggle_backup" }),
                retry: () => sendAuth({ type: "retry" }),
                otherAccount: () => sendAuth({ type: "other_account" }),
                // A workspace row on the workspace page.
                pick: (workspaceId) => sendAuth({ type: "pick", workspaceId }),
                openWeb: () => sendAuth({ type: "open_web" }),
            },
            // The set-up dialog. A step is a value of `state.step`.
            setup: {
                // Resume unfinished setup. A finished profile can run it again without losing its state.
                open: openSetupAt,
                // Moves to a step and clears the last error line.
                go: goStep,
                // A command can always close. First run ends with its own Back or Continue buttons.
                canDismiss: () => uiState.setupFrom === "command" || !setupShowsItself(readOnboarding()),
                dismiss: closeSetup,
                // Back on ask, looking and bring.
                back: backInSetup,
                // Start fresh: on to the platforms step with nothing brought over.
                fresh: startFresh,
                // Shows the dialog for the step `camp.state.step` names, when a step was set by hand.
                show: showSetup,
            },
            // setup: the look and the bring-over (bring.js).
            bring: {
                // Search: starts the look and shows the Looking step.
                look: lookForSetups,
                // Stop: ends the look and goes on with what the finished apps keep.
                stopLook: stopLooking,
                // Bring it over: starts the copy in its toast and moves to the platforms step.
                start: () => bringFlow.startCopy(),
            },
            // Step 2: connect a platform. `key` is an account's key in providers.js.
            connect: {
                // A platform's Connect button: opens its page of the step and starts its flow.
                pick: pickProvider,
                toggleMore: toggleMoreWays,
                refresh: refreshModelsNow,
                back: connectBack,
                openVenice,
                saveVenice: connectVenice,
                // The page's main button for a key, a local server, Claude Code or your own provider.
                save: connectProvider,
                // After a platform took its key or sign-in: waits for its models, marks it connected
                // and goes back to the list, or says that no models came.
                confirm: confirmProvider,
                // The browser sign-in: start it again, copy its link, send the pasted code.
                browser: beginBrowserFlow,
                copyLink: copyOAuthLink,
                submitCode: submitOAuthCode,
                setRegion,
                probeLocal,
            },
            // Step 3: `resolved` is squad.resolveSquadValues' answer.
            squad: { save: saveSquadStep },
            // Step 4: where to work. `mode` is "new", "folder" or "clone".
            folder: { setMode: setDirMode, choose: pickFolder, open: openTheApp },
        },
        flow: { oauth: () => oauth, auth: () => auth, canPaste: canPasteOAuth },
        scan: { ensure: () => bringFlow.ensureLook(), nothingFound },
        models: { usable: usableModel, cannotRun, refresh: refreshModels, refreshLocal },
        squad: { read: readSquad, update: updateSquad },
        text: { here, thisComputer, fileManager },
        readOnboarding,
        updateOnboarding,
        link: linkKind,
        setupShown,
        campScene,
        review,
        session: undefined,
        account: undefined,
        team: undefined,
        notBuilt: (_view, name) => plainPage(`Not built yet: ${name}`),
        plainPage: (_view, text) => plainPage(text),
    };

    // The top row's link. A forced screen shows what its board shows. A live window shows nothing
    // while set-up is open, `Log in` signed out and `S’mores cloud` signed in.
    function linkKind() {
        if (forced) return forced.link;
        const st = readOnboarding();
        if (st.stage === "welcome" || setupShowsItself(st) || setupOpen()) return "none";
        return st.account === "in" ? "cloud" : "login";
    }

    // Draws one hook through the module the screen table names. `liveName` is the screen the
    // hook's own state is on; on a forced run the forced row stands in for it, so its module is
    // told the name that was asked for. `today` draws what this file drew before the modules:
    // it is null for a forced screen the app never drew.
    function draw(hook, liveName, view, props, today) {
        const live = screens.find(liveName);
        const mine = Boolean(forced && screens.hookOf(forced) === hook && (hook === "overlay" || (live && live.module === forced.module)));
        const row = mine ? forced : live;
        const mod = row ? MODULES[row.module] : null;
        if (!mod) return today ? today() : null;
        return mod.draw(view, {
            name: row.name,
            row,
            hook,
            props: props || null,
            forced: mine,
            today: mine && !row.today ? null : today || null,
        }, shared);
    }

    // The same for a hook that one module always draws (the sidebar's block, the top row's link, a guide).
    function drawWith(moduleName, hook, view, props, today) {
        const mine = Boolean(forced && (forced.module === moduleName || hook === "sidebar" || hook === "link"));
        return MODULES[moduleName].draw(view, {
            name: mine ? forced.name : "",
            row: mine ? forced : null,
            hook,
            props: props || null,
            forced: mine,
            today: today || null,
        }, shared);
    }

    if (!forced) upgrade.run(shared);

    // The sidebar is hidden while set-up is open, as the set-up boards draw it, and comes back
    // when set-up closes. A forced screen follows its board: `behind` is "empty" on those rows.
    function syncSidebar() {
        // setup: a set-up the person closed unfinished gives the sidebar back.
        const hide = forced ? forced.behind === "empty" : setupShowsItself(readOnboarding());
        if (hide !== pages.sidebarHidden()) pages.hideSidebar(hide);
    }
    changed.Connect(syncSidebar);
    // Keep only a stable page across launches. A provider form, key, scan or browser
    // authorization belongs to the current window and must never be replayed.
    changed.Connect(() => {
        if (forced || disposed || uiState.setupFrom === "command") return;
        const step = uiState.step;
        if (step !== "ask" && step !== "bring" && step !== "models" && step !== "models-none") return;
        const st = readOnboarding();
        const platforms = step === "models" || step === "models-none";
        if (st.stage === "setup" && Boolean(st.resumePlatforms) !== platforms) {
            onboardingStore.Set({ ...st, resumePlatforms: platforms });
        }
    });
    task.defer(() => {
        if (!disposed) syncSidebar();
    });

    function readOnboarding() {
        return Object.assign({}, DEFAULT_ONBOARDING, onboardingStore.Get() || {});
    }

    function updateOnboarding(patch) {
        const cur = readOnboarding();
        const next = Object.assign({}, cur, patch);
        if (patch && patch.connected) {
            next.connected = Object.assign({}, cur.connected || {}, patch.connected);
        }
        if (next.stage !== "setup") delete next.resumePlatforms;
        onboardingStore.Set(next);
        changed.Fire();
        return next;
    }

    function readSquad() {
        return Object.assign({}, DEFAULT_SQUAD, squadStore.Get() || {});
    }

    function updateSquad(patch) {
        const next = Object.assign({}, readSquad(), patch);
        squadStore.Set(next);
        changed.Fire();
        return next;
    }

    function bump() {
        changed.Fire();
    }

    // The scan finished and no other tool keeps anything on this computer (`DesktopModelsNoneFound`).
    function nothingFound() {
        return uiState.look.phase === "done" && uiState.tools.length === 0;
    }

    // A catalog entry alone does not mean its provider has a working connection.
    // Only publish the most recent response when plugins load in quick succession.
    let discovery = null;
    const localModels = {};
    // Unknown while either half of provider discovery is incomplete.
    let providerAccess = null;
    let campTeam = null;
    async function refreshModels() {
        const request = {};
        discovery = request;
        const linked = await providers.readConnectedIntegrationsAsync(Server);
        const access = linked && await providers.readProviderAccessAsync(Server, linked);
        if (disposed || discovery !== request) return;
        providerAccess = access;
        const catalog = Models.List();
        const connected = {};
        const discovered = {};
        for (const a of providers.ALL_ACCOUNTS) {
            const local = a.key === "lm" || a.key === "ollama";
            const ids = catalog.filter((m) => m.providerId === a.serverId && m.modelId &&
                (!local || (localModels[a.key] || []).includes(m.modelId))).map((m) => m.modelId);
            connected[a.key] = Boolean(ids.length && (local || (linked || []).includes(a.serverId)));
            discovered[a.key] = connected[a.key] ? ids : [];
        }
        const prev = readOnboarding();
        if (JSON.stringify(prev.connected) !== JSON.stringify(connected) || JSON.stringify(prev.discovered) !== JSON.stringify(discovered)) {
            updateOnboarding({ connected, discovered });
        }
        startOnUsableModel();
        if (access && access.disconnected.length && campTeam) task.spawn(campTeam.repairModels);
        return connected;
    }

    // Absence from the connected list alone must never change a saved team model.
    function cannotRun(providerId, modelId) {
        if (!providerAccess || !providerAccess.disconnected.includes(providerId)) return false;
        const entry = Models.List().find((m) => m.providerId === providerId && m.modelId === modelId);
        if (!entry || entry.free) return false;
        const connected = readOnboarding().connected || {};
        return !providers.ALL_ACCOUNTS.some((a) => a.serverId === providerId && connected[a.key]);
    }

    // The model a new session can run on: the composer's own, or a free one when that is known not
    // to run.
    function usableModel() {
        const chosen = Composer.Model();
        if (chosen && !cannotRun(chosen.providerId, chosen.modelId)) return chosen;
        const free = Models.List().find((m) => m.free);
        return free ? { providerId: free.providerId, modelId: free.modelId } : chosen;
    }

    // The host starts a new profile on the newest model of any provider the config names, which
    // can be one that needs an account. Once per profile the new-session composer moves to a model
    // that runs. `Composer.SetModel` records the pick, so later sessions start on it until the
    // user picks another.
    let modelCheckQueued = false;
    function startOnUsableModel() {
        if (modelCheckQueued || readOnboarding().modelChecked) return;
        modelCheckQueued = true;
        // The signals that lead here fire part-way through a navigation, and `Composer.SetModel`
        // lands a moment later on whichever composer is open by then. Setting a session's model
        // also resets its agent, so the check waits for the navigation to finish.
        task.spawn(async () => {
            await task.wait(0.5);
            modelCheckQueued = false;
            if (readOnboarding().modelChecked || !providerAccess || !Composer.Active()) return;
            // A session that is still loading is not routed yet, so its tab is checked too.
            if (Sessions.Routed() || Tabs.List().some((t) => t.active && t.kind === "session")) return;
            if (!Composer.Model()) return;
            const usable = usableModel();
            // No free model has loaded yet, so the next refresh tries again.
            if (cannotRun(usable.providerId, usable.modelId)) return;
            Composer.SetModel(usable.providerId, usable.modelId, usable.variant || null);
            updateOnboarding({ modelChecked: true });
        });
    }

    async function refreshLocal() {
        const addresses = readOnboarding().localAddresses || {};
        for (const key of ["ollama", "lm"]) {
            if (!addresses[key]) continue;
            const result = await providers.probeLocalServerAsync(Http, key, addresses[key]);
            if (disposed) return;
            localModels[key] = result.list;
        }
        await refreshModels();
    }

    // Whether a platform's models came: in the host's catalog (`refreshModels`), or on the server
    // itself, as the host can miss the server's word that they came (an event sent while its event
    // stream reopens is lost). The server's list counts as the catalog does: a platform that takes a
    // key or a sign-in needs a working connection too, and a local server's models must be its own.
    async function modelsCame(key) {
        await refreshModels();
        if (disposed) return false;
        if (readOnboarding().connected[key]) return true;
        const account = providers.ALL_ACCOUNTS.find((a) => a.key === key);
        const local = key === "lm" || key === "ollama";
        if (!account || (!local && !(providerAccess && providerAccess.connected.includes(account.serverId)))) return false;
        const res = await Server.RequestAsync("GET", "/api/model", null, { timeout: 3 });
        const listed = res && res.status >= 200 && res.status < 300 && res.json && Array.isArray(res.json.data) ? res.json.data : [];
        const ids = listed
            .filter((m) => m && m.providerID === account.serverId && m.id && (!local || (localModels[key] || []).includes(m.id)))
            .map((m) => m.id);
        if (disposed || !ids.length) return false;
        updateOnboarding({ connected: { [key]: true }, discovered: Object.assign({}, readOnboarding().discovered, { [key]: ids }) });
        return true;
    }

    // After a save, Connect waits for the platform's models until they come or the dialog moves on.
    // A busy computer can take a long while to read a new platform. The value is one of:
    //   { at: "asking", until }  just saved: asked every second until `until`, the button busy
    //   { at: "late" }           none came in time: the line says so, the button is back, and it
    //                            is asked every 3 seconds
    //   { at: "found" }          they came: the list shows
    //   { at: "left" }           the dialog moved on first: Back, Connect again, another sign-in,
    //                            the window closed, or the line went
    // Events: { type: "answer", found, now } as each ask comes back, and { type: "left" }.
    function modelsWaitNext(now, event) {
        if (now.at === "found" || now.at === "left") return now;
        if (event.type === "left") return { at: "left" };
        if (event.found) return { at: "found" };
        return now.at === "asking" && event.now >= now.until ? { at: "late" } : now;
    }

    // The newest connect's wait. `modelsWaitNext` alone moves its value.
    let modelsWait = null;
    async function confirmProvider(key) {
        const current = uiState.step;
        const connection = oauth;
        connectKeyEditor.SetText("");
        ownKeyEditor.SetText("");
        veniceKeyEditor.SetText("");
        const late = I18n.T("connect.late");
        const mine = { value: { at: "asking", until: Date.now() + 15000 } };
        modelsWait = mine;
        const away = () => disposed || modelsWait !== mine || uiState.step !== current || connection !== oauth ||
            (mine.value.at === "late" && uiState.connectError !== late);
        const ask = async () => {
            const found = !away() && (await modelsCame(key));
            mine.value = modelsWaitNext(mine.value, away() ? { type: "left" } : { type: "answer", found, now: Date.now() });
        };
        const list = () => {
            uiState.connectError = "";
            uiState.step = "models";
            bump();
        };
        await ask();
        while (mine.value.at === "asking") {
            await task.wait(1);
            await ask();
        }
        if (mine.value.at === "found") return list();
        if (mine.value.at !== "late") return;
        uiState.connectError = late;
        bump();
        task.spawn(async () => {
            while (mine.value.at === "late") {
                await task.wait(3);
                await ask();
            }
            if (mine.value.at === "found") list();
        });
    }

    if (!forcedScreen) {
        Models.Changed.Connect(refreshModels);
        Server.OnEvent("integration.updated").Connect(refreshModels);
        Sessions.RoutedChanged.Connect(startOnUsableModel);
        changed.Connect(startOnUsableModel);
        task.spawn(refreshLocal);
        task.spawn(async () => {
            const result = await providers.seedOpenWorkDefaultsAsync(Process);
            if (!disposed && !result.ok) Toast.Error("Couldn’t prepare Camp", result.error || "Check your OpenCode settings");
        });
    }

    // The S’more account on this Mac. The session is in the keychain; the store only remembers
    // whose it is, so it is checked against the server at launch.
    const session = smoreAuth.create(
        { Http, Secrets, Process, App },
        App && typeof App.Arg === "function" ? App.Arg("openwork-auth-origin") : "",
    );
    // The account's workspace, credits and models (`account_ui.js`). It registers Settings ›
    // S’more account ahead of Squad, so the account comes first in the list.
    const smoreAccount = accountUi.install(ctx, {
        session,
        screen: forcedScreen,
        draw,
        changed,
        readOnboarding,
        updateOnboarding,
        signIn: openSignIn,
    });
    shared.session = session;
    shared.account = smoreAccount;
    if (!forcedScreen) {
        task.spawn(async () => {
            const who = await session.account();
            if (disposed) return;
            const st = readOnboarding();
            // Signed in, or S’more could not be reached and the last launch was signed in: read
            // the workspace. A sign-in that ended while the app was closed is cleared up.
            if (who.ok || (who.reason !== "signed_out" && st.account === "in")) {
                await smoreAccount.signedIn(false);
                if (disposed) return;
                if (who.ok && smoreAccount.state().phase === "ready") {
                    updateOnboarding({ account: "in", userId: who.id, email: who.email, name: who.name || "" });
                    // auth: signed in on the welcome page and quit before Open Camp: the signed-in page shows again.
                    if (readOnboarding().stage === "welcome") sendAuth({ type: "found" });
                } else if (smoreAccount.state().phase === "choosing") {
                    // auth: no workspace was chosen yet, so the form opens on its workspace page.
                    identity = { account: "in", userId: who.id, email: who.email, name: who.name || "" };
                    updateOnboarding({ account: "none", email: "" });
                    const from = st.stage === "welcome" ? "welcome" : "dialog";
                    sendAuth({ type: "resume", from, workspaces: smoreAccount.state().workspaces.length });
                    if (from === "dialog") Dialog.Open("signin");
                }
            } else if (who.reason === "signed_out" && st.account === "in") {
                updateOnboarding({ account: "none", email: "", name: "", userId: "" });
                await smoreAccount.signedOut();
            }
        });
    }
    // A forced screen's sample state, from samples.js by the screen table's key. It lives in this
    // window's memory only (`ctx` is the read-only one) and is never applied on a live run.
    function openSample() {
        const open = (sample && sample.open) || {};
        if (disposed) return;
        if (open.draft) Layout.NewDraft(open.draft);
        if (open.settings !== undefined) Layout.OpenSettings(open.settings || forced.page);
        if (open.page) pages.openPage(open.page);
    }
    if (forced && sample) {
        // setup: a forced screen never looks (`bringFlow` gets no Process). view_setup.js gives its
        // own screens what was "found".
        uiState.claudeAuth = { found: true, email: samples.PERSON.email };
        // What shows behind a dialog, as its board draws it (the row's `behind`). Settings on the
        // account page is this plugin's and opens before the dialog does. The camp leader's page, a
        // team member's page and a session are the app's own: its forced-screen table opens them.
        if (forced.behind === "settings-account") {
            task.defer(() => {
                if (!disposed) Layout.OpenSettings("account");
            });
        }
        // The account's own screens, and a sample account behind every signed-in screen.
        smoreAccount.showSample(sample.account || null);
        if (sample.onboarding) updateOnboarding(sample.onboarding);
        Object.assign(uiState, sample.ui || {});
        // The sample's typed text, by the editor's name in `camp.editors`. A module with an editor
        // of its own reads its text from `camp.sample().fields` in its `install`.
        const fields = sample.fields || {};
        for (const name of Object.keys(fields)) {
            if (shared.editors[name]) shared.editors[name].SetText(String(fields[name]));
        }
        if (sample.authError) uiState.authError = smoreAuth.messageFor(sample.authError);
        // auth: the sign-in's state machine starts on the page the sample's fields name.
        auth = authFlow.fromSample(uiState);
        authFlow.project(auth, uiState);
        Object.assign(uiState.localStatus, sample.local || {});
        // A Settings page, a page of the plugin's, and the draft under a notice open as the window starts.
        const open = sample.open || {};
        if (open.settings !== undefined || open.page || (open.draft && sample.account && sample.account.kind === "dock")) {
            uiState.sampleOpened = Boolean(open.page || open.draft);
            task.defer(openSample);
        }
    }

    // ── setup: the set-up dialog. ───────────────────────────────────────────────────────────────
    // One host dialog cannot be both as tall as its content (ask and the platforms list) and a
    // fixed 704 points with a list that scrolls inside (every other step), so set-up is two
    // dialogs with one render: "setup" is the fixed one and "setup-fit" the one that fits.
    const FIT_STEPS = { ask: true, models: true, "models-none": true };
    const bringFlow = bring.create({
        Process: forced ? null : Process,
        state: uiState,
        changed: bump,
        alive: () => !disposed,
        readOnboarding,
        updateOnboarding,
        onCopied: (result) => MODULES.view_setup.copied(shared, result),
    });
    if (!forced) {
        task.defer(() => {
            if (!disposed) bringFlow.resumeCopy();
        });
    }

    function setupDialogFor(step) {
        return FIT_STEPS[step] ? "setup-fit" : "setup";
    }

    // Which of the two is open: "setup", "setup-fit" or "".
    function setupShown() {
        return Dialog.IsOpen("setup") ? "setup" : Dialog.IsOpen("setup-fit") ? "setup-fit" : "";
    }

    function setupOpen() {
        return setupShown() !== "";
    }

    // The dialog's lifecycle: `uiState.setupDialog` and the one function that changes it.
    //   ask      set-up was asked for: Get started for free, a sign-in, run-setup, or the window
    //            finding an unfinished set-up that shows by itself
    //   shown    the open that was asked for has run
    //   close    X, Escape or a press outside closed it, or a command's dialog was found closed
    //   command  the dialog drew while `setupFrom` was "command"
    const SETUP_DIALOG = {
        auto: { ask: "opening", close: "held", command: "command" },
        opening: { ask: "opening", shown: "auto", close: "held", command: "command" },
        held: { ask: "opening", close: "held", command: "command" },
        command: { ask: "opening", close: "held", command: "command" },
    };
    function setupDialogEvent(event) {
        uiState.setupDialog = SETUP_DIALOG[uiState.setupDialog][event] || uiState.setupDialog;
    }

    // An unfinished set-up that opens by itself: the sidebar and the top row's link stay away.
    function setupShowsItself(st) {
        return st.stage === "setup" && (uiState.setupDialog === "auto" || uiState.setupDialog === "opening");
    }

    // The step the dialog draws, named as its forced screen is: `connect-gpt` for the ChatGPT page
    // of `connect`.
    function setupStepName() {
        return uiState.step === "connect" ? `connect-${uiState.prov}` : uiState.step;
    }

    // Opens the dialog that fits the step in `uiState.step`, in place of the other one.
    function showSetup() {
        const id = setupDialogFor(uiState.step);
        if (!Dialog.IsOpen(id)) Dialog.Open(id);
    }

    // The open an "ask" promised, once the asking code has returned. `always` is false for the
    // window's own open, which gives way to a stage that changed meanwhile and to the Sign in dialog.
    function openAsked(always) {
        task.defer(() => {
            if (disposed || uiState.setupDialog !== "opening") return;
            setupDialogEvent("shown");
            if (always || (readOnboarding().stage === "setup" && !setupOpen() && !Dialog.IsOpen("signin"))) showSetup();
        });
    }

    function setupEntry() {
        const st = readOnboarding();
        return !forced && st.stage === "setup" && st.resumePlatforms === true ? "models" : "ask";
    }

    // Try for free, both sign-ins and Run setup share the same entry point.
    function openSetupAt() {
        review.reset();
        bringFlow.endLook();
        uiState.off = {};
        uiState.open = {};
        uiState.step = setupEntry();
        uiState.setupRoute = "ask";
        uiState.setupFrom = "";
        setupDialogEvent("ask");
        uiState.connectError = "";
        // A profile that finished set-up stays finished when it runs set-up again.
        if (readOnboarding().stage !== "done") updateOnboarding({ stage: "setup" });
        else bump();
        openAsked(true);
    }

    function closeSetup() {
        // Keep the current step, edits, and any running import intact on first-run dismissal.
        if (!shared.actions.setup.canDismiss()) return showSetupAgain();
        stopTimers();
        review.reset();
        ownKeyEditor.SetText("");
        veniceKeyEditor.SetText("");
        if (setupOpen()) Dialog.Close();
        if (uiState.setupFrom === "command") {
            uiState.setupFrom = "";
        } else {
            // A look stops with the dialog, so its step is no longer one to come back to.
            bringFlow.endLook();
            if (uiState.step === "looking") uiState.step = "ask";
        }
        setupDialogEvent("close");
        bump();
    }

    // After a sign-in from the Sign in dialog: set-up comes back when it was open behind that
    // dialog. One the person had closed stays closed.
    function showSetupAgain() {
        if (!setupShowsItself(readOnboarding())) return;
        task.defer(() => {
            if (!disposed && setupShowsItself(readOnboarding())) showSetup();
        });
    }

    // Back: Looking and Bring return to how to start, and from there an unfinished set-up
    // returns to the welcome screen, as the boards link it.
    function backInSetup() {
        if (uiState.step !== "ask") {
            bringFlow.endLook();
            return goStep("ask");
        }
        Dialog.Close();
        if (readOnboarding().stage === "setup") updateOnboarding({ stage: "welcome" });
        else bump();
    }

    // Start fresh: on to the platforms step with nothing brought over. From how to start that
    // step's Back returns there; from Bring it returns to Bring.
    function startFresh() {
        bringFlow.endLook();
        if (uiState.step === "ask") uiState.setupRoute = "ask";
        goStep("models");
    }

    function lookForSetups() {
        uiState.step = "looking";
        uiState.setupRoute = "bring";
        bringFlow.startLook();
    }

    // Stop keeps what the apps already looked in hold and goes on to Bring with it. With nothing
    // found yet there is nothing to go on with, so it returns to how to start.
    function stopLooking() {
        bringFlow.endLook();
        goStep(uiState.tools.length ? "bring" : "ask");
    }

    // The step that "bring" means now. The platforms step's Back asks for it, and what it
    // returns to depends on how set-up came there: by Open Camp it is how to start; through the
    // look it is the look while that still runs or could not finish, the Bring list once
    // something was found, and how to start when nothing was.
    function bringOrBefore() {
        if (uiState.setupRoute !== "bring") return "ask";
        const phase = uiState.look.phase;
        if (phase === "looking" || phase === "failed") return "looking";
        return uiState.tools.length ? "bring" : "ask";
    }

    // Probe local Ollama (`localhost:11434`) or LM Studio (`localhost:1234`).
    function probeLocal(kind) {
        const addr = localAddrEditor.Text().trim() || (kind === "ollama" ? "http://localhost:11434" : "http://localhost:1234");
        task.spawn(async () => {
            const res = await providers.probeLocalServerAsync(Http, kind, addr);
            if (disposed) return;
            uiState.localStatus[kind] = {
                running: res.running,
                models: res.models,
                list: res.list,
                checked: true,
            };
            bump();
        });
    }

    // Start browser OAuth flow and poll completion in the background.
    function beginBrowserFlow(flowKey) {
        stopTimers();
        const request = { phase: "starting" };
        oauth = request;
        connectKeyEditor.SetText("");
        uiState.step = "connect";
        uiState.prov = flowKey;
        uiState.oauthUrl = "";
        uiState.oauthAttemptId = "";
        uiState.connectError = "";
        bump();

        task.spawn(async () => {
            const wanted = () => !disposed && oauth === request && uiState.step === "connect" && uiState.prov === flowKey;
            const started = await providers.startBrowserOAuthAsync({ Server, System, Process, wanted }, flowKey);
            if (!wanted()) {
                if (started.ok) await providers.cancelBrowserOAuthAsync(Server, started.serverId, started.attemptId);
                return;
            }
            if (!started.ok) {
                oauth = { phase: "failed" };
                uiState.connectError = started.error;
                bump();
                return;
            }
            const pending = { phase: "waiting", attempt: started.attempt, serverId: started.serverId };
            oauth = pending;
            System.OpenExternal(started.url);
            uiState.oauthUrl = started.url;
            uiState.oauthAttemptId = started.attemptId;
            uiState.oauthServerId = started.serverId;
            bump();

            if (started.attemptId) {
                const pollOnce = () => {
                    oauthPollHandle = task.delay(1.5, () => {
                        task.spawn(async () => {
                            if (disposed || oauth !== pending || uiState.step !== "connect" || uiState.prov !== flowKey) return;
                            const status = await providers.pollBrowserOAuthAsync(Server, started.serverId, started.attemptId);
                            if (disposed || oauth !== pending || uiState.step !== "connect" || uiState.prov !== flowKey) return;
                            if (status.done || Date.now() >= started.attempt.time.expires) {
                                oauth = { phase: status.ok ? "complete" : "failed" };
                                uiState.oauthUrl = "";
                                if (status.ok) {
                                    await confirmProvider(flowKey);
                                } else {
                                    uiState.connectError = "Sign-in did not complete, try opening the browser link again";
                                    bump();
                                }
                            } else {
                                pollOnce();
                            }
                        });
                    });
                };
                pollOnce();
            }
        });
    }

    // ── What the set-up's buttons do. Each is on `camp.actions` for the screen modules. ─────────

    function goStep(step) {
        // setup: see `bringOrBefore`.
        uiState.step = step === "bring" ? bringOrBefore() : step;
        uiState.connectError = "";
        bump();
    }

    function pickProvider(key) {
        uiState.connectError = "";
        if (key === "venice") {
            veniceKeyEditor.SetText("");
            uiState.step = "venice";
            bump();
            return;
        }
        if (key === "claude") {
            uiState.step = "connect";
            uiState.prov = "claude";
            bump();
            return;
        }
        const flow = providers.FLOWS[key];
        if (flow && flow.kind === "browser") {
            beginBrowserFlow(key);
            return;
        }
        if (flow && flow.kind === "local") {
            // The platform's own address: the one it was connected at, or where it listens by default.
            localAddrEditor.SetText((readOnboarding().localAddresses || {})[key] || flow.defaultAddr);
            uiState.step = "connect";
            uiState.prov = key;
            bump();
            probeLocal(key);
            return;
        }
        connectKeyEditor.SetText("");
        ownNameEditor.SetText("");
        ownUrlEditor.SetText("");
        ownKeyEditor.SetText("");
        ownModelEditor.SetText("");
        uiState.step = "connect";
        uiState.prov = key;
        bump();
    }

    function toggleMoreWays() {
        uiState.moreOpen = !uiState.moreOpen;
        bump();
    }

    async function refreshModelsNow() {
        await refreshLocal();
        // S’more's models are there once a workspace is chosen, not at sign-in alone.
        if (readOnboarding().account === "in" && smoreAccount.models().length === 0) await smoreAccount.signedIn(false);
    }

    function connectBack() {
        stopTimers();
        goStep("models");
    }

    async function openVenice() {
        const url = "https://venice.ai/settings/api";
        if (Browser && typeof Browser.Available === "function" && Browser.Available()) {
            const tab = await Browser.OpenAsync({ url });
            if (tab) return;
        }
        System.OpenExternal(url);
    }

    async function connectVenice() {
        const key = veniceKeyEditor.Text().trim();
        if (!key) {
            uiState.connectError = "Paste your Venice API key first";
            bump();
            return;
        }
        uiState.connectBusy = true;
        uiState.connectError = "";
        bump();
        const res = await providers.saveProviderKeyAsync(
            { Server, Process, Secrets },
            "venice",
            key,
            {
                id: "venice",
                name: "Venice",
                package: "@opencode/ai/providers/openai-compatible",
                baseURL: "https://api.venice.ai/api/v1",
                models: [
                    ["grok-4.7", "Grok 4.7"],
                    ["deepseek-v4-pro-0813", "DeepSeek V4 Pro 0813"],
                    ["kimi-k3", "Kimi K3"],
                ],
            },
        );
        uiState.connectBusy = false;
        if (res.ok) {
            await confirmProvider("venice");
        } else {
            uiState.connectError = res.error || "Could not connect Venice";
            bump();
        }
    }

    function copyOAuthLink() {
        const link = uiState.oauthUrl;
        if (link) {
            System.CopyText(link);
            Toast.Info("Link copied");
        }
    }

    // The platform's sign-in is waiting and takes a code pasted from its page.
    function canPasteOAuth() {
        return oauth.phase === "waiting" && Boolean(oauth.attempt.mode === "code" || oauth.attempt.paste);
    }

    async function submitOAuthCode() {
        if (!canPasteOAuth()) return beginBrowserFlow(uiState.prov);
        const pending = oauth;
        const ok = await providers.finishBrowserOAuthAsync(Server, uiState.oauthServerId, uiState.oauthAttemptId, connectKeyEditor.Text().trim());
        if (oauth !== pending) return;
        connectKeyEditor.SetText("");
        uiState.connectError = ok ? "" : "Couldn’t verify that code. Start again";
        bump();
    }

    function setRegion(value) {
        if (!value) return;
        uiState.region = value;
        bump();
    }

    // The connect page's main button, for every platform that does not sign in through a browser.
    async function connectProvider() {
        const pv = providers.FLOWS[uiState.prov] || providers.FLOWS.anti;
        uiState.connectBusy = true;
        uiState.connectError = "";
        bump();

        let ok = false;
        let err = "";
        if (pv.kind === "found") {
            const r = await providers.connectLocalClaudeAsync({ Server });
            ok = r.ok;
            err = r.error || "";
        } else if (pv.kind === "local") {
            const addr = localAddrEditor.Text().trim() || pv.defaultAddr;
            const probe = await providers.probeLocalServerAsync(Http, pv.key, addr);
            const r = await providers.saveLocalProviderAsync(
                { Process, Server },
                pv.key,
                addr,
                probe.list,
            );
            if (r.ok) {
                localModels[pv.key] = probe.list;
                updateOnboarding({ localAddresses: Object.assign({}, readOnboarding().localAddresses, { [pv.key]: addr }) });
            }
            ok = r.ok;
            err = r.error || "";
        } else if (pv.kind === "key") {
            const key = connectKeyEditor.Text().trim();
            let extraCfg = null;
            if (pv.key === "ali") {
                const reg = providers.REGIONS.find((x) => x.value === uiState.region) || providers.REGIONS[0];
                extraCfg = {
                    id: "bailian-token-plan",
                    name: "Alibaba Cloud Model Studio",
                    package: "@opencode/ai/providers/anthropic",
                    baseURL: reg.baseURL,
                    models: providers.BAILIAN_MODELS,
                };
            }
            const r = await providers.saveProviderKeyAsync(
                { Server, Process, Secrets },
                pv.serverId,
                key,
                extraCfg,
            );
            ok = r.ok;
            err = r.error || "";
        } else if (pv.kind === "own") {
            const customName = ownNameEditor.Text().trim() || "Custom provider";
            const baseURL = ownUrlEditor.Text().trim();
            const key = ownKeyEditor.Text().trim();
            if (!/^(https:\/\/[a-z0-9.-]+|http:\/\/(127\.0\.0\.1|localhost))(:\d+)?(\/[^\s?#]*)?$/i.test(baseURL) || !key) {
                ok = false;
                err = I18n.T("connect.own.error.address");
            } else {
                // The board asks for no model ID: the address lists its models, as an OpenAI-compatible
                // platform does at /models, and every one it lists is saved.
                const listed = await Http.FetchAsync({ url: `${baseURL.replace(/\/+$/, "")}/models`, headers: { Authorization: `Bearer ${key}` }, timeout: 10 });
                const models = (listed.ok && listed.json && Array.isArray(listed.json.data) ? listed.json.data : [])
                    .map((m) => String((m && m.id) || "").trim())
                    .filter(Boolean);
                const r = models.length
                    ? await providers.saveProviderKeyAsync(
                        { Server, Process, Secrets },
                        "custom",
                        key,
                        {
                            id: "custom",
                            name: customName,
                            package: "@opencode/ai/providers/openai-compatible",
                            baseURL,
                            models: models.map((m) => [m, m]),
                        },
                    )
                    : {
                        ok: false,
                        error: I18n.T(!listed.status ? "connect.own.error.answer" : listed.status === 401 || listed.status === 403 ? "connect.own.error.key" : "connect.own.error.models", {
                            host: baseURL.replace(/^https?:\/\//, "").replace(/\/+$/, ""),
                        }),
                    };
                ok = r.ok;
                err = r.error || "";
                if (ok) {
                    updateOnboarding({ customProviderName: customName });
                }
            }
        }

        uiState.connectBusy = false;
        if (ok) {
            await confirmProvider(pv.key);
        } else {
            uiState.connectError = err || "Could not connect provider";
            bump();
        }
    }

    async function saveSquadStep(resolved) {
        const saved = await squad.syncSquadToServerAsync(Process, Composer, resolved);
        if (!saved.ok) return Toast.Error("Couldn’t save Squad", saved.error);
        updateSquad(resolved);
        goStep("folder");
    }

    function setDirMode(mode) {
        uiState.dirMode = mode;
        bump();
    }

    async function pickFolder() {
        if (Workspace && typeof Workspace.PickDirectoryAsync === "function") {
            const picked = await Workspace.PickDirectoryAsync();
            if (picked) {
                uiState.pickedFolder = picked;
                bump();
            }
        }
    }

    // "Open the app": make or take the folder, finish set-up and open a new chat there.
    async function openTheApp() {
        uiState.openingApp = true;
        uiState.connectError = "";
        bump();

        const prep = await migration.prepareWorkspaceFolderAsync(Process, {
            mode: uiState.dirMode,
            folder: uiState.pickedFolder,
            repo: repoUrlEditor.Text().trim(),
        });
        uiState.openingApp = false;
        if (!prep.ok) {
            uiState.connectError = prep.error || "Could not prepare folder";
            bump();
            return;
        }

        const targetPath = prep.path || "";
        updateOnboarding({ stage: "done", workspaceDir: targetPath });
        Dialog.Close();
        if (targetPath) {
            Layout.NewDraft(targetPath);
        }
    }

    // Get started for free starts set-up without a S’more account.
    function startFree() {
        updateOnboarding({ account: "none", email: "" });
        openSetupAt();
    }

    // 1. Register S’more theme (`DesktopTheme.dc.html`).
    ctx.AddTheme(theme.THEME_SPEC);

    // 2. Title-bar `S’mores cloud` / `Log in` link (`DesktopFirst.dc.html` & `DesktopFirstAsk.dc.html`).
    function runTitlebarCloudOrSignIn() {
        const st = readOnboarding();
        if (st.account === "in") smoreAccount.openCloud();
        else openSignIn();
    }

    const titlebarItem = ctx.AddTitlebarItem({
        id: "cloud",
        alwaysInTitlebar: true,
        show() {
            // Rendered visibly with text at `titlebar.end` below so `S’mores cloud` / `Log in`
            // is always readable without hovering an icon pill.
            return null;
        },
        run() {
            runTitlebarCloudOrSignIn();
        },
    });

    ctx.AddSlot({
        id: "cloud-link",
        at: "titlebar.end",
        order: 99,
        render(view, props) {
            return drawWith("titlebar_link", "link", view, props, () => linkToday.render(view));
        },
    });
    const linkToday = {
        render(view) {
            const kind = linkKind();
            if (kind === "none") {
                return null;
            }
            const ver = `${onboardingStore.Version()}:${changed.Version()}:${kind}:${I18n.Locale().id}`;
            // `.oc-btn.ghost` at the row's end (`Desktop.dc.html`): 32 pt high, 12 pt and its 1 pt
            // border at each side, 13 pt medium words in the weak ink and, signed in, an arrow 8 pt
            // after them. Signed out it is `Log in`, with no arrow. The words are the catalog's
            // (`locales/en.json`: `titlebar.cloud`, `titlebar.signIn`).
            const signedIn = kind === "cloud";
            const label = I18n.T(signedIn ? "titlebar.cloud" : "titlebar.signIn");
            return view.Memo("smore-titlebar-link", ver, () =>
                ui.row(
                    {
                        key: signedIn ? "smore-titlebar-cloud" : "smore-titlebar-signin",
                        role: "button",
                        label,
                        h: 32,
                        px: 13,
                        gap: 8,
                        radius: 6,
                        align: "center",
                        shrink: false,
                        cursor: "pointer",
                        focusable: true,
                        hover: "surface-hover",
                        press: "surface-press",
                        onPress: view.Handler(() => runTitlebarCloudOrSignIn()),
                    },
                    [
                        ui.text(label, { size: 13, weight: 500, lineHeight: 20, color: "text-muted", noWrap: true }),
                        signedIn ? ui.icon("smore-openwork:arrow-out", { size: 16, color: "text-muted" }) : null,
                    ],
                ),
            );
        },
    };

    changed.Connect(() => {
        titlebarItem.Refresh();
    });

    // auth: the in-app S’more sign-in (`DesktopSignIn`, `DesktopSignUp`, `DesktopSignInWorkspace`,
    // drawn by view_auth.js). Its one state is `auth`, changed only here through auth_flow.js's
    // `step`; `uiState`'s welcomeAuth and auth* fields mirror it. The effects run below: auth.js
    // talks to S’more and browser_auth.js waits for the browser to come back.
    function sendAuth(event) {
        const answer = authFlow.step(auth, event);
        auth = answer.state;
        authFlow.project(auth, uiState);
        bump();
        answer.effects.forEach(runAuth);
    }

    // The form, on `mode`'s first page. It stays where it shows unless `from` is given ("welcome" or
    // "dialog"). A forced screen never opens a browser.
    function startAuth(mode, native, from) {
        sendAuth({ type: "start", mode, from: from || auth.from || "welcome", native: Boolean(native || forced) });
    }

    function openSignIn() {
        startAuth("signin", false, "dialog");
        Dialog.Open("signin");
    }

    function runAuth(effect) {
        if (effect.type === "stop") {
            stopListening();
        } else if (effect.type === "forget") {
            session.forgetSignIn();
        } else if (effect.type === "clear") {
            if (effect.fields.includes("code")) authCodeEditor.SetText("");
            if (effect.fields.includes("second")) authSecondEditor.SetText("");
        } else if (effect.type === "listen") {
            listenForBrowser(effect);
        } else if (effect.type === "open") {
            System.OpenExternal(effect.url);
        } else if (effect.type === "open_web") {
            System.OpenExternal(`${session.origin}/app/sign-in`);
        } else if (effect.type === "timer") {
            tickLater();
        } else if (effect.type === "save") {
            if (identity) updateOnboarding(identity);
        } else if (effect.type === "end") {
            if (effect.from === "dialog") afterDialogSignIn();
        } else {
            task.spawn(() => askAuth(effect));
        }
    }

    // The effects that wait on S’more. Each answer goes back as an event for the attempt that asked.
    async function askAuth(effect) {
        const attempt = effect.attempt;
        if (effect.type === "exchange") {
            const result = await session.exchange(effect.proof, () => !disposed && auth.attempt === attempt && auth.phase === "browser");
            if (!disposed) sendAuth({ type: "exchanged", attempt, ok: result.ok, workspaceId: result.workspaceId || "" });
        } else if (effect.type === "send") {
            const result = await session.sendCode(effect.email, effect.mode);
            if (!disposed) sendAuth(result.ok ? { type: "sent", attempt, email: effect.email, cool: result.resendAfter } : refused(attempt, result));
        } else if (effect.type === "verify") {
            const zone = typeof Intl === "object" && Intl.DateTimeFormat ? Intl.DateTimeFormat().resolvedOptions().timeZone : "";
            const result = await session.verifyCode(effect.email, effect.code, { mode: effect.mode, name: effect.name, timeZone: zone || "" });
            if (!disposed) sendAuth(result.ok ? { type: "verified", attempt, next: result.next } : refused(attempt, result));
        } else if (effect.type === "second") {
            const result = await session.secondStep(effect.typed, effect.backup);
            if (!disposed) sendAuth(result.ok ? { type: "passed", attempt } : refused(attempt, result));
        } else if (effect.type === "finish") {
            await finishAuth(effect);
        } else if (effect.type === "pick") {
            await smoreAccount.pick(effect.workspaceId);
            const found = smoreAccount.state();
            if (!disposed) sendAuth({ type: "picked", attempt, ok: found.phase === "ready" && found.workspace.id === effect.workspaceId });
        } else if (effect.type === "sign_out") {
            await session.signOut();
            await smoreAccount.signedOut();
            // Unless Back was pressed meanwhile.
            if (!disposed && auth.attempt === attempt) startAuth("signin", false, effect.from);
        }
    }

    function refused(attempt, result) {
        return { type: "failed", attempt, reason: result.reason, message: smoreAuth.messageFor(result) };
    }

    // This computer has its device token: who it is, then their workspaces. With more than one and
    // none chosen the workspace page asks where to; with one it is used.
    async function finishAuth(effect) {
        const attempt = effect.attempt;
        const who = await session.account();
        if (disposed) return;
        if (!who.ok) {
            if (who.reason === "signed_out") {
                await smoreAccount.signedOut();
                updateOnboarding({ account: "none", email: "", name: "" });
            }
            sendAuth({ type: "finished", attempt, outcome: who.reason === "signed_out" ? "signed_out" : "unreached", message: smoreAuth.messageFor(who) });
            return;
        }
        identity = { account: "in", userId: who.id || "", email: who.email, name: who.name || "" };
        await smoreAccount.signedIn(true, effect.workspaceId);
        if (disposed) return;
        const found = smoreAccount.state();
        const outcome = found.phase === "ready" ? "ready"
            : found.phase === "choosing" ? (found.workspaces.length ? "choosing" : "empty")
            : found.phase === "out" ? "signed_out" : "unreached";
        sendAuth({ type: "finished", attempt, outcome, message: authFlow.MESSAGES.unloaded });
    }

    // A fresh loopback listener for each browser sign-in; its answers come back for its attempt.
    function listenForBrowser(effect) {
        stopListening();
        const attempt = effect.attempt;
        listening = browserAuth.listen(Process, (event) => {
            if (disposed) return;
            if (event.phase === "waiting") {
                const result = event.result;
                const route = `/app/desktop/openwork?state=${result.state}&challenge=${result.challenge}&port=${result.port}`;
                const path = effect.mode === "signup" ? `/app/sign-up?return_to=${encodeURIComponent(route)}` : route;
                sendAuth({ type: "listening", attempt, match: result.state.slice(0, 8), url: session.origin + path });
            } else if (event.phase === "exchanging") {
                sendAuth({ type: "returned", attempt, proof: event.result });
            } else {
                sendAuth({ type: "listen_ended", attempt });
            }
        });
    }

    function stopListening() {
        if (listening) listening();
        listening = null;
    }

    // One "tick" a second while the code cannot be sent again, never two at once.
    function tickLater() {
        if (coolHandle != null) task.cancel(coolHandle);
        coolHandle = task.delay(1, () => {
            coolHandle = null;
            if (!disposed) sendAuth({ type: "tick" });
        });
    }

    // A sign-in from the Sign in dialog: the dialog closes, one line says so, and set-up comes back
    // when it was open behind the dialog.
    function afterDialogSignIn() {
        Dialog.Close();
        Toast.Success("Signed in to S’more", "Workspace selected");
        // setup: only a set-up that was open behind the sign-in comes back.
        showSetupAgain();
    }

    // 3. Full-window Welcome overlay (`Desktop.dc.html` on `window.overlay`).
    ctx.AddSlot({
        id: "welcome",
        at: "window.overlay",
        order: 1,
        render(view, props) {
            const st = readOnboarding();
            // The app's own chat and the Settings pages of a forced screen open once the window draws.
            if (forced && sample && sample.open && !uiState.sampleOpened) {
                uiState.sampleOpened = true;
                task.defer(openSample);
            }
            // setup: a connect dialog a command opened has closed, however it was closed.
            if (uiState.setupDialog === "command" && !setupOpen()) {
                uiState.setupFrom = "";
                setupDialogEvent("close");
            }
            // Unfinished set-up opens with the window. A forced screen opens at its sample's step. The
            // Sign in dialog opened from set-up stands in its place until it closes.
            if (st.stage === "setup" && uiState.setupDialog === "auto" && uiState.setupFrom !== "command" && !setupOpen() && !Dialog.IsOpen("signin")) {
                setupDialogEvent("ask");
                openAsked(false);
            }
            if (st.stage !== "welcome") {
                return null;
            }
            // auth: the signed-in page (view_welcome.js) once a sign-in from this page has ended.
            const name = !uiState.welcomeAuth ? (uiState.authStep === "done" && st.account === "in" ? "signed-in" : "welcome") : uiState.authStep === "workspace" ? "signin-workspace" : uiState.welcomeAuth;
            return draw("overlay", name, view, props, null);
        },
    });

    // 4. The Sign in dialog, opened from the top row's Log in, Settings and set-up (view_auth.js
    // draws its inside).
    ctx.AddDialog({
        id: "signin",
        title: "Sign in to S’more",
        size: "normal",
        onDismiss() {
            // auth: closing the dialog ends the sign-in it shows.
            sendAuth({ type: "back" });
            showSetupAgain();
        },
        render(view) {
            return draw("signin", "signin", view, null, null);
        },
    });

    // Helper rendering one Step 2 provider row (`Connect` button or `Connected` badge).
    function renderProviderRow(view, acct, isConnected) {
        return parts.listRow({
            key: `prov-row-${acct.key}`,
            leading: parts.markTile(acct.mark, acct.init),
            title: acct.name,
            description: here(acct.line),
            right: isConnected
                ? ui.badge({ text: "Connected", variant: "success" })
                : ui.button({
                    key: `prov-connect-${acct.key}`,
                    text: "Connect",
                    variant: "outline",
                    onPress: view.Handler(() => pickProvider(acct.key)),
                }),
        });
    }

    // 5. setup: the two set-up dialogs (see `FIT_STEPS`). The app draws the frame, the scrim and
    // the shadow, which are the boards': 680 wide, radius 12, 16 clear of the window's edges.
    for (const id of ["setup", "setup-fit"]) {
        ctx.AddDialog({
            id,
            title: "S’more Camp set-up",
            size: "large",
            fit: id === "setup-fit",
            radius: 12,
            onDismiss() {
                // A double press's second click outside the smaller dialog its first brought opens
                // set-up again (`view_setup.pressNext`).
                if (MODULES.view_setup.press(shared, { type: "dismiss", step: setupStepName(), at: Date.now() }) === "drop") return showSetup();
                closeSetup();
            },
            render(view) {
                if (uiState.setupFrom === "command") setupDialogEvent("command");
                // A step set by hand (`camp.state.step`) may belong in the other dialog: this
                // one draws it once and the right one opens in its place.
                if (setupDialogFor(uiState.step) !== id && !disposed) task.defer(showSetup);
                const name = setupStepName();
                // A press that moved set-up on holds this step's presses a moment (`view_setup.pressNext`).
                const steps = MODULES.view_setup.holding(view, shared, name);
                // The copy's count goes across the top of the dialog where the dialog hides its toast.
                return MODULES.view_setup.withCopy(steps, shared, id, draw("setup", name, steps, null, () => setupToday.render(steps)));
            },
        });
    }
    const setupToday = {
        render(view) {
            bringFlow.ensureLook();
            const st = readOnboarding();
            const sq = readSquad();
            // setup: a look that found nothing hands on "models-none", which today's platforms
            // step draws from the look's answer.
            const step = uiState.step === "models-none" ? "models" : uiState.step;
            const ver = [
                onboardingStore.Version(),
                squadStore.Version(),
                changed.Version(),
                veniceKeyEditor.Version(),
                connectKeyEditor.Version(),
                localAddrEditor.Version(),
                ownNameEditor.Version(),
                ownUrlEditor.Version(),
                ownKeyEditor.Version(),
                ownModelEditor.Version(),
                repoUrlEditor.Version(),
                review.version(),
            ].join(":");

            return view.Memo("setup-dialog", ver, () => {
                const hasSmore = st.account === "in";
                const conn = st.connected || {};
                // S’more's models are there once a workspace is chosen, not at sign-in alone.
                const smoreReady = hasSmore && smoreAccount.models().length > 0;
                const anyModelReady = smoreReady || providers.ALL_ACCOUNTS.some((a) => Boolean(conn[a.key] && (forcedScreen || (st.discovered && st.discovered[a.key] && st.discovered[a.key].length))));
                const noneFound = nothingFound();

                // Compute header (`title`, `description`, `stepNumber`).
                // setup: ask, looking and bring are view_setup.js's. What is left here is today's
                // platforms, connect, Squad and folder steps, for the modules that still ask for them.
                let headerTitle = "";
                let headerLine = "";
                let stepNum = 1;

                if (step === "models") {
                    headerTitle = "Connect your models";
                    headerLine = hasSmore
                        ? smoreReady ? "S’more models are available" : "Signed in. Waiting for available models"
                        : "Connect an account, or sign in to S’more";
                    stepNum = 2;
                } else if (step === "venice") {
                    headerTitle = "Connect your models";
                    headerLine = "Venice opens beside this window";
                    stepNum = 2;
                } else if (step === "connect") {
                    headerTitle = "Connect your models";
                    const pv = providers.FLOWS[uiState.prov] || providers.FLOWS.anti;
                    if (pv.kind === "local") {
                        const up = Boolean(uiState.localStatus[pv.key] && uiState.localStatus[pv.key].running);
                        headerLine = up ? `${pv.name} is running locally` : `${pv.name}’s server isn’t running`;
                    } else {
                        headerLine = here(pv.line);
                    }
                    stepNum = 2;
                } else if (step === "work") {
                    headerTitle = "Squad";
                    headerLine = "A lead model splits each request across team members";
                    stepNum = 3;
                } else if (step === "folder") {
                    headerTitle = "Choose where to work";
                    headerLine = "S’more works with the files in the folder you pick";
                    stepNum = 4;
                }

                let bodyNodes = [];
                let footerLeft = [];
                let footerRight = [];

                // ── STEP 2A: Connect your models (`DesktopModels.dc.html`) ────────────────
                if (step === "models") {
                    const smoreLine = hasSmore
                        ? (st.email ? `Signed in as ${st.email}` : "Signed in to your S’more account")
                        : "Sign in to use S’more’s models";
                    const smoreRow = parts.listRow({
                        key: "prov-row-smore",
                        leading: parts.flameTile(),
                        title: "S’more",
                        description: smoreLine,
                        right: hasSmore
                            ? ui.badge({ text: smoreReady ? "Models available" : "Signed in", variant: smoreReady ? "success" : "neutral" })
                            : ui.button({
                                key: "prov-signin-smore",
                                text: "Sign in",
                                variant: "outline",
                                onPress: view.Handler(openSignIn),
                            }),
                    });

                    // S’more sits after the sign-ins this computer already has and before the accounts that take a key.
                    const primaryRows = providers.PRIMARY_ACCOUNTS.flatMap((a) => {
                        const row = renderProviderRow(view, a, Boolean(conn[a.key]));
                        return a.key === "venice" ? [smoreRow, row] : [row];
                    });
                    const moreRows = providers.MORE_ACCOUNTS.map((a) =>
                        renderProviderRow(view, a, Boolean(conn[a.key])),
                    );

                    bodyNodes = [
                        parts.listCard("models-primary-list", primaryRows),
                        // `.oc-coll`: a chevron and a label that open the second list.
                        ui.row({ w: "full" }, [
                            ui.button({
                                key: "models-more-ways",
                                text: "More ways to connect",
                                icon: uiState.moreOpen ? "chevron-down" : "chevron-right",
                                variant: "ghost-muted",
                                onPress: view.Handler(toggleMoreWays),
                            }),
                        ]),
                        uiState.moreOpen ? parts.listCard("models-more-list", moreRows) : null,
                        ui.button({ text: "Refresh models", variant: "ghost", onPress: view.Handler(refreshModelsNow) }),
                    ];
                    footerLeft = [
                        noneFound ? null : ui.button({
                            key: "models-back",
                            text: "Back",
                            variant: "ghost-muted",
                            onPress: view.Handler(() => goStep("bring")),
                        }),
                        ui.button({ key: "models-later", text: "Set up later", variant: "ghost", onPress: view.Handler(() => goStep("folder")) }),
                    ];
                    footerRight = [
                        ui.button({
                            key: "models-continue",
                            text: "Continue",
                            variant: "primary",
                            disabled: !anyModelReady,
                            onPress: view.Handler(() => goStep("work")),
                        }),
                    ];
                }

                // ── STEP 2B: Venice side-by-side browser flow (`DesktopVenice.dc.html`) ───
                else if (step === "venice") {
                    const submitVenice = view.Handler(connectVenice);

                    bodyNodes = [
                        parts.listCard("venice-card", [
                            parts.listRow({
                                key: "venice-open-row",
                                leading: parts.markTile("venice", "V"),
                                title: "Venice",
                                description: "Sign up in the browser pane, then copy your key",
                                right: ui.button({
                                    key: "venice-open-btn",
                                    text: "Open Venice",
                                    variant: "outline",
                                    onPress: view.Handler(openVenice),
                                }),
                            }),
                            parts.listRow({
                                key: "venice-key-row",
                                title: "Venice API key",
                                description: "Paste it here to finish",
                                right: ui.field({
                                    key: "venice-key-input",
                                    editor: veniceKeyEditor,
                                    secure: true,
                                    placeholder: "••••••••••••",
                                    w: 330,
                                    onSubmit: submitVenice,
                                }),
                            }),
                        ]),
                        uiState.connectError
                            ? ui.text(uiState.connectError, { size: 12, color: "status-danger", role: "alert" })
                            : null,
                    ];
                    footerLeft = [
                        ui.button({
                            key: "venice-back",
                            text: "Back",
                            variant: "ghost-muted",
                            onPress: view.Handler(() => goStep("models")),
                        }),
                    ];
                    footerRight = [
                        ui.button({
                            key: "venice-connect-btn",
                            text: "Connect Venice",
                            variant: "primary",
                            loading: uiState.connectBusy,
                            onPress: submitVenice,
                        }),
                    ];
                }

                // ── STEP 2C: All 9 provider connect flows (`DesktopConnect*.dc.html`) ─────
                else if (step === "connect") {
                    const pv = providers.FLOWS[uiState.prov] || providers.FLOWS.anti;
                    const loc = pv.kind === "local" ? (uiState.localStatus[pv.key] || { running: false, models: 0 }) : null;
                    const up = Boolean(loc && loc.running);
                    const hostLabel = (localAddrEditor.Text().trim() || pv.defaultAddr || "").replace(/^https?:\/\//, "");

                    let statusText = pv.status || "";
                    let badgeText = "";
                    let badgeVariant = "neutral";
                    if (pv.kind === "browser") {
                        statusText = oauth.phase === "waiting" ? oauth.attempt.instructions || "Finish in your browser" : pv.line;
                        badgeText = oauth.phase === "failed" ? "Try again" : oauth.phase === "complete" ? "Checking models" : "Waiting";
                        badgeVariant = "neutral";
                    } else if (pv.kind === "found") {
                        statusText = uiState.claudeAuth && uiState.claudeAuth.email
                            ? `Signed in as ${uiState.claudeAuth.email}`
                            : "Run claude auth login in Terminal, then check your sign-in here";
                        badgeText = "";
                    } else if (pv.kind === "local") {
                        statusText = up
                            ? `Running at ${hostLabel}, ${loc.models} ${loc.models === 1 ? "model" : "models"} found`
                            : `Nothing answered at ${hostLabel}`;
                        badgeText = up ? "Running" : "Not running";
                        badgeVariant = up ? "success" : "neutral";
                    }

                    const rows = [
                        parts.listRow({
                            key: "connect-top-row",
                            leading: parts.markTile(pv.mark, pv.init),
                            title: pv.name,
                            description: statusText,
                            right: [
                                badgeText ? ui.badge({ text: badgeText, variant: badgeVariant }) : null,
                                pv.site
                                    ? ui.button({
                                        text: pv.site,
                                        variant: "outline",
                                        onPress: view.Handler(() => System.OpenExternal(pv.siteUrl)),
                                    })
                                    : null,
                            ],
                        }),
                    ];

                    if (pv.kind === "browser") {
                        rows.push(
                            parts.listRow({
                                key: "connect-browser-retry",
                                title: "Didn’t open?",
                                description: "Open it again, or copy the link into another browser",
                                right: [
                                    ui.button({
                                        text: "Copy link",
                                        disabled: !uiState.oauthUrl,
                                        variant: "ghost",
                                        onPress: view.Handler(copyOAuthLink),
                                    }),
                                    ui.button({
                                        text: "Start again",
                                        variant: "outline",
                                        onPress: view.Handler(() => beginBrowserFlow(uiState.prov)),
                                    }),
                                ],
                            }),
                        );
                        if (canPasteOAuth()) {
                            rows.push(authField("oauth-code", "Code or redirect URL", connectKeyEditor, "", { secure: true }));
                        }
                    }

                    if (pv.region) {
                        rows.push(
                            parts.listRow({
                                key: "connect-region-row",
                                title: "Region",
                                description: "Where your Model Studio account is",
                                right: ui.select({
                                    key: "connect-region-select",
                                    value: uiState.region,
                                    options: providers.REGIONS.map((r) => ({ value: r.value, label: r.label })),
                                    onChange: view.Handler((ev) => setRegion(ev && ev.value)),
                                }),
                            }),
                        );
                    }

                    if (pv.kind === "key") {
                        rows.push(
                            parts.listRow({
                                key: "connect-key-row",
                                title: pv.keyLabel || "API key",
                                description: "Paste it here to finish",
                                right: ui.field({
                                    key: "connect-key-input",
                                    editor: connectKeyEditor,
                                    secure: true,
                                    placeholder: "••••••••••••",
                                    w: 330,
                                }),
                            }),
                        );
                    }

                    if (pv.free) {
                        const free = providers.OPENROUTER_FREE_MODELS;
                        rows.push(
                            parts.listRow({
                                key: "connect-free-row",
                                title: "Free models",
                                description: `${free.length - 1} models and a router that picks one for you, all free to run`,
                                right: ui.badge({ text: "Free", variant: "success" }),
                            }),
                            ui.col({ key: "connect-free-grid", w: "full", px: 16, pt: 10, pb: 12, gap: 8, role: "list", label: "OpenRouter’s free models" }, [
                                ...[0, 3, 6, 9, 12].map((from) =>
                                    ui.row(
                                        { key: `free-row-${from}`, w: "full", cols: 3, gap: 16 },
                                        free.slice(from, from + 3).map((m) =>
                                            ui.col({ key: `free-${m[0]}`, gap: 0, role: "listitem" }, [
                                                ui.text(m[1], { size: 13, weight: "medium", lineHeight: 18, color: "text-base", truncate: true }),
                                                ui.text(m[2], { size: 12, lineHeight: 16, color: "text-weak", truncate: true }),
                                            ]),
                                        ),
                                    ),
                                ),
                                ui.text(
                                    "Free models allow 20 requests a minute and 50 a day, or 1,000 a day once your OpenRouter account has bought 10 credits. When a free model is busy, S’more tries another free one, never a paid one.",
                                    { size: 12, lineHeight: 16, color: "text-weak", wrap: true },
                                ),
                            ]),
                        );
                    }

                    if (pv.kind === "local" && !up) {
                        rows.push(
                            parts.listRow({
                                key: "connect-local-start",
                                title: "Start the server",
                                description: pv.how,
                                right: ui.button({
                                    text: "Check again",
                                    variant: "outline",
                                    onPress: view.Handler(() => probeLocal(pv.key)),
                                }),
                            }),
                        );
                    }

                    if (pv.kind === "local") {
                        rows.push(
                            parts.listRow({
                                key: "connect-local-addr",
                                title: "Address",
                                description: `Change it if ${pv.name} runs on another machine`,
                                right: ui.field({
                                    key: "connect-local-addr-input",
                                    editor: localAddrEditor,
                                    w: 330,
                                    onSubmit: view.Handler(() => probeLocal(pv.key)),
                                }),
                            }),
                        );
                    }

                    if (pv.kind === "own") {
                        rows.push(
                            parts.listRow({
                                key: "connect-own-name",
                                title: "Name",
                                description: "Any name you like",
                                right: ui.field({
                                    key: "connect-own-name-input",
                                    editor: ownNameEditor,
                                    placeholder: "My provider",
                                    w: 330,
                                }),
                            }),
                            parts.listRow({
                                key: "connect-own-url",
                                title: "Base URL",
                                description: "Any OpenAI-compatible address",
                                right: ui.field({
                                    key: "connect-own-url-input",
                                    editor: ownUrlEditor,
                                    placeholder: "https://api.example.com/v1",
                                    w: 330,
                                }),
                            }),
                            parts.listRow({
                                key: "connect-own-model",
                                title: "Model ID",
                                description: "Use the exact ID from your provider",
                                right: ui.field({
                                    key: "connect-own-model-input",
                                    editor: ownModelEditor,
                                    placeholder: "Model ID",
                                    w: 330,
                                }),
                            }),
                            parts.listRow({
                                key: "connect-own-key",
                                title: "API key",
                                description: "Kept on this computer",
                                right: ui.field({
                                    key: "connect-own-key-input",
                                    editor: ownKeyEditor,
                                    secure: true,
                                    placeholder: "••••••••••••",
                                    w: 330,
                                }),
                            }),
                        );
                    }

                    bodyNodes = [
                        parts.listCard("connect-flow-card", rows),
                        uiState.connectError
                            ? ui.text(uiState.connectError, { size: 12, color: "status-danger", role: "alert" })
                            : null,
                    ];

                    footerLeft = [
                        ui.button({
                            key: "connect-back",
                            text: "Back",
                            variant: "ghost-muted",
                            onPress: view.Handler(connectBack),
                        }),
                    ];

                    if (pv.kind === "browser") {
                        const canPaste = canPasteOAuth();
                        footerRight = [
                            ui.button({
                                text: canPaste ? "Submit code" : oauth.phase === "failed" ? "Retry" : "Waiting for sign-in",
                                variant: "neutral",
                                disabled: !canPaste && oauth.phase !== "failed",
                                onPress: view.Handler(submitOAuthCode),
                            }),
                        ];
                    } else if (pv.kind === "local" && !up) {
                        footerRight = [
                            ui.button({
                                text: pv.cta || `Connect ${pv.name}`,
                                variant: "neutral",
                                disabled: true,
                            }),
                        ];
                    } else {
                        footerRight = [
                            ui.button({
                                key: "connect-finish-btn",
                                text: pv.cta || `Connect ${pv.name}`,
                                variant: "primary",
                                loading: uiState.connectBusy,
                                onPress: view.Handler(connectProvider),
                            }),
                        ];
                    }
                }

                // ── STEP 3: Squad (`DesktopWork.dc.html`) ─────────────────────────────────
                else if (step === "work") {
                    const modelOptions = squad.buildModelOptions(st, Models, smoreAccount.models(), smoreAccount.text);
                    const resolved = squad.resolveSquadValues(sq, st, modelOptions);
                    bodyNodes = [
                        squad.renderSquadSection({
                            values: resolved,
                            options: modelOptions,
                            customName: st.customProviderName,
                            showPreview: true,
                            onSetLead: view.Handler((ev) => {
                                if (ev && ev.value) updateSquad({ lead: ev.value, defaultModel: ev.value });
                            }),
                            onSetCount: view.Handler((ev) => {
                                if (ev && ev.value) updateSquad({ count: ev.value });
                            }),
                            onSetCrew: view.Handler((ev) => {
                                if (ev && ev.value) updateSquad({ crew: ev.value });
                            }),
                        }),
                    ];
                    footerLeft = [
                        ui.button({
                            key: "work-back",
                            text: "Back",
                            variant: "ghost-muted",
                            onPress: view.Handler(() => goStep("models")),
                        }),
                    ];
                    footerRight = [
                        ui.button({
                            key: "work-continue",
                            text: "Continue",
                            disabled: !resolved.lead || !resolved.crew,
                            variant: "primary",
                            onPress: view.Handler(() => saveSquadStep(resolved)),
                        }),
                    ];
                }

                // ── STEP 4: Choose where to work (`DesktopFolder.dc.html`) ────────────────
                else if (step === "folder") {
                    const chooseFolder = view.Handler(pickFolder);

                    const modeCard = parts.listCard("folder-choices-card", [
                        parts.radioRow({
                            key: "dir-radio-new",
                            leading: parts.iconTile("folder-add-left", false),
                            title: "Start with a new folder",
                            description: "Best if you’re new. We make one for you",
                            checked: uiState.dirMode === "new",
                            onSelect: view.Handler(() => setDirMode("new")),
                        }),
                        parts.radioRow({
                            key: "dir-radio-folder",
                            leading: parts.iconTile("folder", false),
                            title: "Use a folder I already have",
                            description: "Documents, notes, a website or any other local project",
                            checked: uiState.dirMode === "folder",
                            onSelect: view.Handler(() => setDirMode("folder")),
                        }),
                        parts.radioRow({
                            key: "dir-radio-clone",
                            leading: parts.iconTile("arrow-down-to-line", false),
                            title: "Copy a project from GitHub",
                            description: "For code someone shared with you",
                            checked: uiState.dirMode === "clone",
                            onSelect: view.Handler(() => setDirMode("clone")),
                        }),
                    ]);

                    let detailCard = null;
                    if (uiState.dirMode === "new") {
                        detailCard = parts.listCard("folder-new-detail", [
                            parts.listRow({
                                key: "folder-new-row",
                                leading: parts.iconTile("folder", true),
                                title: "Camp",
                                description: "A new folder in Documents, made when you start",
                                right: ui.badge({ text: "Ready", variant: "success" }),
                            }),
                        ]);
                    } else if (uiState.dirMode === "folder") {
                        detailCard = parts.listCard("folder-existing-detail", [
                            uiState.pickedFolder
                                ? parts.listRow({
                                    key: "folder-picked-row",
                                    leading: parts.iconTile("folder", true),
                                    title: basenameOf(uiState.pickedFolder),
                                    description: parentHintOf(uiState.pickedFolder),
                                    right: ui.button({
                                        text: "Choose another",
                                        variant: "outline",
                                        onPress: chooseFolder,
                                    }),
                                })
                                : parts.listRow({
                                    key: "folder-unpicked-row",
                                    title: "No folder chosen yet",
                                    description: "Pick one in the window that opens",
                                    right: ui.button({
                                        text: "Choose a folder",
                                        variant: "outline",
                                        onPress: chooseFolder,
                                    }),
                                }),
                        ]);
                    } else {
                        detailCard = parts.listCard("folder-clone-detail", [
                            parts.listRow({
                                key: "folder-clone-row",
                                title: "GitHub link",
                                description: "Copy it from your browser’s address bar",
                                right: ui.field({
                                    key: "folder-clone-input",
                                    editor: repoUrlEditor,
                                    placeholder: "https://github.com/larkfield/booking",
                                    w: 280,
                                }),
                            }),
                        ]);
                    }

                    const canOpen = uiState.dirMode === "new"
                        || (uiState.dirMode === "folder" && Boolean(uiState.pickedFolder))
                        || (uiState.dirMode === "clone" && Boolean(repoUrlEditor.Text().trim()));

                    bodyNodes = [
                        modeCard,
                        detailCard,
                        ui.text("You can open other folders any time from Projects in the top bar", {
                            size: 13,
                            color: "text-weak",
                        }),
                        uiState.connectError
                            ? ui.text(uiState.connectError, { size: 12, color: "status-danger", role: "alert" })
                            : null,
                    ];

                    footerLeft = [
                        ui.button({
                            key: "folder-back",
                            text: "Back",
                            variant: "ghost-muted",
                            onPress: view.Handler(() => goStep("work")),
                        }),
                    ];
                    footerRight = [
                        ui.button({
                            key: "folder-open-app",
                            text: "Open the app",
                            variant: "primary",
                            disabled: !canOpen,
                            loading: uiState.openingApp,
                            onPress: view.Handler(openTheApp),
                        }),
                    ];
                }

                // setup: this list scrolls inside its dialog, so in the dialog that fits its
                // content it takes a height of its own until view_models.js draws the step.
                return ui.col({ w: "full", h: FIT_STEPS[step] ? 560 : "full" }, [
                    ui.dialogHeader({
                        key: "setup-header",
                        title: headerTitle,
                        description: headerLine,
                        badge: noneFound ? `${stepNum - 1} of 3` : `${stepNum} of 4`,
                        hideClose: !shared.actions.setup.canDismiss(),
                    }),
                    ui.col(
                        {
                            key: `setup-body-${step}`,
                            w: "full",
                            grow: 1,
                            shrink: true,
                            minH: 0,
                            scrollY: true,
                            px: 16,
                            pb: 16,
                            gap: 16,
                        },
                        bodyNodes,
                    ),
                    parts.dialogFooter(footerLeft, footerRight, false),
                ]);
            });
        },
    };

    // 6. Settings › Models is view_settings_models.js (`DesktopSettingsModels.dc.html`). accountfix: the
    // old Squad page that stood here wrote every field and switched the open session's model, so it went.

    memories.install(ctx, changed, forced ? (sample && sample.memories) || samples.MEMORIES : null);

    // 7. Timeline `Squad` card (`DesktopSquad.dc.html`).
    ctx.AddCodeBlock({
        id: "squad-card",
        languages: ["squad"],
        render(view, props) {
            return squad.renderSquadCodeBlock(
                view,
                props.code,
                readSquad(),
                readOnboarding(),
                Tabs,
            );
        },
    });

    // The squad's side panel and its header button (`DesktopApp.dc.html`, `squadOpen`).
    squadPanel.install(ctx, { Sessions: ctx.GetService("Sessions"), Layout, Tabs, readSquad, readOnboarding });

    // The camp team. Its editors are made here, after every editor above, so each keeps its place.
    campTeam = campSetup.install(ctx, {
        usableModel,
        cannotRun,
        campScene,
        readOnboarding,
        forcedScreen,
        // addmemberfix: no forced step here; view_add.js draws the add-a-team-member screens itself.
        draw,
        drawSidebar: (view, props, today) => drawWith("camp_sidebar", "sidebar", view, props, today),
        App,
        Layout,
        I18n,
        Store,
        Server,
        Process,
        Tabs,
        Toast,
        Sessions: ctx.GetService("Sessions"),
        Images: ctx.GetService("Images"),
        Notifications: ctx.GetService("Notifications"),
    });
    shared.team = campTeam;

    // 8. Commands & slash commands (`/setup` and `/squad`).
    ctx.AddCommand({
        id: "show-archive",
        title: `S’more Camp: Show last archive in ${fileManager}`,
        section: "general",
        run() {
            const dest = readOnboarding().archive;
            if (dest) System.Reveal(dest);
            else Toast.Info("No archive yet", "Use /setup to save a local archive");
        },
    });

    ctx.AddCommand({
        id: "run-setup",
        title: "S’more Camp: Run set-up",
        section: "general",
        slash: { name: "setup", description: "Open S’more Camp set-up" },
        run() {
            openSetupAt();
        },
    });

    ctx.AddCommand({
        id: "configure-squad",
        title: "S’more Camp: Configure squad",
        section: "model",
        slash: { name: "squad", description: "Choose lead model and team member count" },
        run() {
            // accountfix: the Squad rows are on Settings › Models now (view_settings_models.js).
            Layout.OpenSettings("smore-openwork.models");
        },
    });

    // 9. The main-pane pages. A page's module draws it; null leaves the pane to the app.
    for (const page of PAGES) {
        pages.addPage({
            id: page.id,
            render(view, props) {
                const mine = Boolean(forced && forced.kind === "page" && forced.page === page.id);
                const row = mine ? forced : screens.find(page.name);
                return MODULES[page.module].draw(view, {
                    name: row.name,
                    row,
                    hook: "page",
                    props: props || null,
                    forced: mine,
                    // Today the camp leader's page is the app's own new chat and no other page exists.
                    today: mine && !row.today ? null : page.id === "leader" ? () => null : null,
                }, shared);
            },
        });
    }

    // 10. The guides over the window: the first-open tour, then Google for Scout.
    ctx.AddSlot({
        id: "camp-guide",
        at: "window.overlay",
        order: 3,
        render(view, props) {
            return drawWith("camp_tour", "guide", view, props, null) || drawWith("camp_google", "guide", view, props, null);
        },
    });

    // 11. Each screen module's own start, after every editor above so each keeps its place.
    for (const name of Object.keys(MODULES)) installModule(name, MODULES[name], shared);
});

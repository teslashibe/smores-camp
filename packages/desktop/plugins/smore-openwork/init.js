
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
const authFlow = require("./auth_flow");
const squad = require("./squad");
const modelVariants = require("./model_variants");
const accountUi = require("./account_ui");
const screens = require("./screens");
const samples = require("./samples");
const readonly = require("./readonly");
const hostPages = require("./host_pages");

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
    camp_cloud: require("./camp_cloud"),
    camp_google: require("./camp_google"),
    camp_routines: require("./camp_routines"),
    scout_routines: require("./scout_routines"),
    penny_local: require("./penny_local"),
    penny_setup: require("./penny_setup"),
    penny_receipts: require("./penny_receipts"),
    penny_routines: require("./penny_routines"),
    penny_evidence: require("./penny_evidence"),
    penny_review: require("./penny_review"),
    penny_results: require("./penny_results"),
    penny_confirm: require("./penny_confirm"),
    camp_tour: require("./camp_tour"),
    camp_files: require("./camp_files"),
    camp_plugin_teammates: require("./camp_plugin_teammates"),
    camp_smore_mcp: require("./camp_smore_mcp"),
    camp_ollie_mcp: require("./camp_ollie_mcp"),
    camp_channel_relay: require("./camp_channel_relay"),
    camp_routines_command: require("./camp_routines_command"),
    camp_sidebar: require("./camp_sidebar"),
    titlebar_link: require("./titlebar_link"),
    theme_page: require("./theme_page"),
    kit_story: require("./kit_story"),
    account_dialogs: require("./account_dialogs"),
    account_page: require("./account_page"),
    account_dock: require("./account_dock"),
};
const upgrade = require("./upgrade");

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
    effort: "",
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

function plainPage(text) {
    const line = String(text).replace(/[^\s-]{24}(?=[^\s-])/g, "$&\u200b");
    return ui.col({ key: "camp-plain-page", w: "full", h: "full", pad: 24, fill: "bg-base", align: "center", justify: "center" }, [
        ui.text(line, { size: 14, lineHeight: 20, color: "text-strong", wrap: true, textAlign: "center", maxW: 560 }),
    ]);
}

function installModule(name, mod, camp) {
    try {
        if (name === "penny_local") return mod.install(camp, MODULES);
        if (name.startsWith("penny_")) {
            if (!camp.forced && camp.pennyLocal && typeof mod.installLocal === "function") mod.installLocal(camp);
            return;
        }
        if (typeof mod.install !== "function") return;
        mod.install(camp);
    } catch (err) {
        if (name.startsWith("penny_")) {
            if (name === "penny_local" && camp.pennyLocal) {
                camp.pennyLocal.dispose();
                delete camp.pennyLocal;
            }
            console.error("Penny’s local books are unavailable");
            return;
        }
        console.error(`plugin error: ${name} could not start: ${err && err.message ? err.message : err}`);
    }
}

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
    const thisComputer = App.Platform === "macos" ? "this Mac" : "this computer";
    const here = (text) => String(text || "").replace("this computer", thisComputer);

    const campScene = createCampScene(ctx);

    const onboardingStore = Store.Value("onboarding", DEFAULT_ONBOARDING);
    const squadStore = Store.Value("squad", DEFAULT_SQUAD);
    const changed = ctx.CreateSignal();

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
    const authFindEditor = ctx.CreateEditor("");
    const review = memories.create(ctx, changed);

    const uiState = {
        welcomeAuth: null,
        authStep: "email",
        authBusy: false,
        authError: "",
        authEmail: "",
        authCool: 0,
        authBackup: false,
        step: setupEntry(),
        setupFrom: "",
        setupDialog: "auto",
        setupRoute: "ask",
        windowSize: { w: 0, h: 0 },
        prov: "anti",
        moreOpen: false,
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
        dirMode: "new",
        pickedFolder: "",
        openingApp: false,
        sampleOpened: false,
    };

    let disposed = false;
    let oauthPollHandle = null;
    let oauth = { phase: "idle" };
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
        stopListening();
        stopTimers();
        bringFlow.dispose();
        if (coolHandle != null) {
            task.cancel(coolHandle);
            coolHandle = null;
        }
    });

    const pages = hostPages.create(ctx);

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
            authFind: authFindEditor,
            veniceKey: veniceKeyEditor,
            connectKey: connectKeyEditor,
            localAddr: localAddrEditor,
            ownName: ownNameEditor,
            ownUrl: ownUrlEditor,
            ownKey: ownKeyEditor,
            ownModel: ownModelEditor,
            repoUrl: repoUrlEditor,
        },
        actions: {
            bump,
            link: { press: runTitlebarCloudOrSignIn },
            welcome: {
                startFree,
                signUp: () => startAuth("signup", false, "welcome"),
                signIn: () => startAuth("signin", false, "welcome"),
            },
            auth: {
                start: (mode, native) => startAuth(mode, native),
                openDialog: openSignIn,
                back: () => sendAuth({ type: "back" }),
                sendCode: () => sendAuth({ type: "send", email: authEmailEditor.Text() }),
                verify: () => sendAuth({ type: "verify", code: authCodeEditor.Text(), name: authNameEditor.Text().trim() }),
                second: () => sendAuth({ type: "second", typed: authSecondEditor.Text() }),
                toggleBackup: () => sendAuth({ type: "toggle_backup" }),
                retry: () => sendAuth({ type: "retry" }),
                otherAccount: () => sendAuth({ type: "other_account" }),
                pick: (workspaceId) => sendAuth({ type: "pick", workspaceId }),
                openWeb: () => sendAuth({ type: "open_web" }),
            },
            setup: {
                open: openSetupAt,
                go: goStep,
                canDismiss: () => uiState.setupFrom === "command" || !setupShowsItself(readOnboarding()),
                dismiss: closeSetup,
                back: backInSetup,
                fresh: startFresh,
                show: showSetup,
            },
            bring: {
                look: lookForSetups,
                stopLook: stopLooking,
                start: () => bringFlow.startCopy(),
            },
            connect: {
                pick: pickProvider,
                toggleMore: toggleMoreWays,
                refresh: refreshModelsNow,
                back: connectBack,
                openVenice,
                saveVenice: connectVenice,
                save: connectProvider,
                confirm: confirmProvider,
                browser: beginBrowserFlow,
                copyLink: copyOAuthLink,
                submitCode: submitOAuthCode,
                setRegion,
                probeLocal,
            },
            squad: { save: saveSquadStep },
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
        ollieUser: "",
        team: undefined,
        notBuilt: (_view, name) => plainPage(`Not built yet: ${name}`),
        plainPage: (_view, text) => plainPage(text),
    };

    function linkKind() {
        if (forced) return forced.link;
        const st = readOnboarding();
        if (st.stage === "welcome" || setupShowsItself(st) || setupOpen()) return "none";
        return st.account === "in" ? "cloud" : "login";
    }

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

    function syncSidebar() {
        const hide = forced ? forced.behind === "empty" : setupShowsItself(readOnboarding());
        if (hide !== pages.sidebarHidden()) pages.hideSidebar(hide);
    }
    changed.Connect(syncSidebar);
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
        if (next.account !== "in" || next.userId !== shared.ollieUser) shared.ollieUser = "";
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

    function nothingFound() {
        return uiState.look.phase === "done" && uiState.tools.length === 0;
    }

    let discovery = null;
    const localModels = {};
    let providerAccess = null;
    let serverModelSpecs = null;
    let campTeam = null;
    async function refreshModels() {
        const request = {};
        discovery = request;
        const [linked, modelRes] = await Promise.all([
            providers.readConnectedIntegrationsAsync(Server),
            Server && typeof Server.RequestAsync === "function" && Server.IsLive()
                ? Server.RequestAsync("GET", "/api/model", null, { timeout: 5 }).catch(() => null)
                : Promise.resolve(null),
        ]);
        const access = linked && await providers.readProviderAccessAsync(Server, linked);
        if (disposed || discovery !== request) return;
        if (modelRes && modelRes.ok && modelRes.json && Array.isArray(modelRes.json.data)) {
            serverModelSpecs = modelRes.json.data;
        }
        providerAccess = access;
        const catalog = Models.List();
        const connected = {};
        const discovered = {};
        for (const a of providers.ALL_ACCOUNTS) {
            const local = a.key === "lm" || a.key === "ollama";
            const matched = catalog.filter((m) => providers.accountMatchesProvider(a, m.providerId) && m.modelId &&
                (!local || (localModels[a.key] || []).includes(m.modelId)));
            const ids = matched.map((m) => (m.providerId === a.serverId ? m.modelId : `${m.providerId}/${m.modelId}`));
            const agyAcpPresent = a.key === "anti" && matched.some((m) => m.providerId === "google-agy-acp");
            const linkedMatch = (linked || []).some((id) => providers.accountMatchesProvider(a, id));
            connected[a.key] = Boolean(ids.length && (local || linkedMatch || agyAcpPresent));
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

    function cannotRun(providerId, modelId) {
        if (!providerAccess || !providerAccess.disconnected.includes(providerId)) return false;
        const entry = Models.List().find((m) => m.providerId === providerId && m.modelId === modelId);
        if (!entry || entry.free) return false;
        const connected = readOnboarding().connected || {};
        return !providers.ALL_ACCOUNTS.some((a) => providers.accountMatchesProvider(a, providerId) && connected[a.key]);
    }

    function usableModel() {
        const chosen = Composer.Model();
        if (chosen && !modelVariants.isOpenRouterProvider(chosen.providerId) && !cannotRun(chosen.providerId, chosen.modelId)) {
            return modelVariants.sanitizeModelChoice(chosen, serverModelSpecs);
        }
        const agy = Models.List().find((m) => m && m.providerId === "google-agy-acp");
        if (agy) return { providerId: agy.providerId, modelId: agy.modelId };
        const free = Models.List().find((m) => m && m.free && !modelVariants.isOpenRouterProvider(m.providerId));
        return free ? { providerId: free.providerId, modelId: free.modelId } : modelVariants.sanitizeModelChoice(chosen, serverModelSpecs);
    }

    let modelCheckQueued = false;
    function startOnUsableModel() {
        if (modelCheckQueued || readOnboarding().modelChecked) return;
        modelCheckQueued = true;
        task.spawn(async () => {
            await task.wait(0.5);
            modelCheckQueued = false;
            if (readOnboarding().modelChecked || !providerAccess || !Composer.Active()) return;
            if (Sessions.Routed() || Tabs.List().some((t) => t.active && t.kind === "session")) return;
            if (!Composer.Model()) return;
            const usable = usableModel();
            if (!usable || cannotRun(usable.providerId, usable.modelId)) return;
            modelVariants.applyComposerModel(Composer, usable.providerId, usable.modelId, usable.variant || "");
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

    function modelsWaitNext(now, event) {
        if (now.at === "found" || now.at === "left") return now;
        if (event.type === "left") return { at: "left" };
        if (event.found) return { at: "found" };
        return now.at === "asking" && event.now >= now.until ? { at: "late" } : now;
    }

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
            if (!disposed && !result.ok) Toast.Error("Couldn’t prepare Camp", result.error || "Check your Camp settings");
        });
    }

    const session = smoreAuth.create(
        { Http, Secrets, Process, App, Toast },
        App && typeof App.Arg === "function" ? App.Arg("openwork-auth-origin") : "",
    );
    const smoreAccount = accountUi.install(ctx, {
        session,
        screen: forcedScreen,
        draw,
        changed,
        readOnboarding,
        updateOnboarding,
        signIn: openSignIn,
        restore: restoreAccount,
    });
    shared.session = session;
    shared.account = smoreAccount;
    const verifyXAccount = App.Platform === "macos" ? require("./smore_x_auth").install(ctx, {
        account: smoreAccount, onboarding: onboardingStore, changed, openSignIn,
        live: !forcedScreen && session.origin === smoreAuth.PRODUCTION_ORIGIN,
    }) : () => {};
    function verifiedAccount(id) {
        verifyXAccount(id);
        if (!forcedScreen && session.origin === smoreAuth.PRODUCTION_ORIGIN && id && readOnboarding().userId === id) {
            shared.ollieUser = id;
            bump();
        }
    }
    async function restoreAccount() {
        const attempt = auth.attempt;
        const who = await session.account();
        if (disposed || auth.attempt !== attempt) return;
        if (who.reason === "storage") throw new Error(smoreAuth.messageFor(who));
        const st = readOnboarding();
        if (who.ok || (who.reason !== "signed_out" && st.account === "in")) {
            await smoreAccount.signedIn(false);
            if (disposed || auth.attempt !== attempt) return;
            if (who.ok && smoreAccount.state().phase === "ready") {
                if (!forcedScreen && session.origin === smoreAuth.PRODUCTION_ORIGIN && who.id) shared.ollieUser = who.id;
                updateOnboarding({ account: "in", userId: who.id, email: who.email, name: who.name || "" });
                verifiedAccount(who.id);
                if (readOnboarding().stage === "welcome") sendAuth({ type: "found" });
            } else if (who.ok && smoreAccount.state().phase === "choosing") {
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
    }
    if (!forcedScreen && smoreAccount?.restore) task.spawn(smoreAccount.restore);
    function openSample() {
        const open = (sample && sample.open) || {};
        if (disposed) return;
        if (open.draft) Layout.NewDraft(open.draft);
        if (open.settings !== undefined) Layout.OpenSettings(open.settings || forced.page);
        if (open.page) pages.openPage(open.page);
    }
    if (forced && sample) {
        uiState.claudeAuth = { found: true, email: samples.PERSON.email };
        if (forced.behind === "settings-account") {
            task.defer(() => {
                if (!disposed) Layout.OpenSettings("account");
            });
        }
        smoreAccount.showSample(sample.account || null);
        if (sample.onboarding) updateOnboarding(sample.onboarding);
        Object.assign(uiState, sample.ui || {});
        const fields = sample.fields || {};
        for (const name of Object.keys(fields)) {
            if (shared.editors[name]) shared.editors[name].SetText(String(fields[name]));
        }
        if (sample.authError) uiState.authError = smoreAuth.messageFor(sample.authError);
        auth = authFlow.fromSample(uiState);
        authFlow.project(auth, uiState);
        Object.assign(uiState.localStatus, sample.local || {});
        const open = sample.open || {};
        if (open.settings !== undefined || open.page || (open.draft && sample.account && sample.account.kind === "dock")) {
            uiState.sampleOpened = Boolean(open.page || open.draft);
            task.defer(openSample);
        }
    }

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

    function setupShown() {
        return Dialog.IsOpen("setup") ? "setup" : Dialog.IsOpen("setup-fit") ? "setup-fit" : "";
    }

    function setupOpen() {
        return setupShown() !== "";
    }

    const SETUP_DIALOG = {
        auto: { ask: "opening", close: "held", command: "command" },
        opening: { ask: "opening", shown: "auto", close: "held", command: "command" },
        held: { ask: "opening", close: "held", command: "command" },
        command: { ask: "opening", close: "held", command: "command" },
    };
    function setupDialogEvent(event) {
        uiState.setupDialog = SETUP_DIALOG[uiState.setupDialog][event] || uiState.setupDialog;
    }

    function setupShowsItself(st) {
        return st.stage === "setup" && (uiState.setupDialog === "auto" || uiState.setupDialog === "opening");
    }

    function setupStepName() {
        return uiState.step === "connect" ? `connect-${uiState.prov}` : uiState.step;
    }

    function showSetup() {
        const id = setupDialogFor(uiState.step);
        if (!Dialog.IsOpen(id)) Dialog.Open(id);
    }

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
        if (readOnboarding().stage !== "done") updateOnboarding({ stage: "setup" });
        else bump();
        openAsked(true);
    }

    function closeSetup() {
        if (!shared.actions.setup.canDismiss()) return showSetupAgain();
        stopTimers();
        review.reset();
        ownKeyEditor.SetText("");
        veniceKeyEditor.SetText("");
        if (setupOpen()) Dialog.Close();
        if (uiState.setupFrom === "command") {
            uiState.setupFrom = "";
        } else {
            bringFlow.endLook();
            if (uiState.step === "looking") uiState.step = "ask";
        }
        setupDialogEvent("close");
        bump();
    }

    function showSetupAgain() {
        if (!setupShowsItself(readOnboarding())) return;
        task.defer(() => {
            if (!disposed && setupShowsItself(readOnboarding())) showSetup();
        });
    }

    function backInSetup() {
        if (uiState.step !== "ask") {
            bringFlow.endLook();
            return goStep("ask");
        }
        Dialog.Close();
        if (readOnboarding().stage === "setup") updateOnboarding({ stage: "welcome" });
        else bump();
    }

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

    function stopLooking() {
        bringFlow.endLook();
        goStep(uiState.tools.length ? "bring" : "ask");
    }

    function bringOrBefore() {
        if (uiState.setupRoute !== "bring") return "ask";
        const phase = uiState.look.phase;
        if (phase === "looking" || phase === "failed") return "looking";
        return uiState.tools.length ? "bring" : "ask";
    }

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


    function goStep(step) {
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
        const saved = await squad.syncSquadToServerAsync(Process, Composer, resolved, serverModelSpecs);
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

    function startFree() {
        updateOnboarding({ account: "none", email: "" });
        openSetupAt();
    }

    ctx.AddTheme(theme.THEME_SPEC);

    function runTitlebarCloudOrSignIn() {
        const st = readOnboarding();
        if (st.account === "in") smoreAccount.openCloud();
        else openSignIn();
    }

    const titlebarItem = ctx.AddTitlebarItem({
        id: "cloud",
        alwaysInTitlebar: true,
        show() {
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

    function sendAuth(event) {
        const answer = authFlow.step(auth, event);
        auth = answer.state;
        authFlow.project(auth, uiState);
        bump();
        answer.effects.forEach(runAuth);
    }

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
            if (identity) {
                if (!forcedScreen && session.origin === smoreAuth.PRODUCTION_ORIGIN && identity.userId) shared.ollieUser = identity.userId;
                updateOnboarding(identity);
                verifiedAccount(identity.userId);
            }
        } else if (effect.type === "end") {
            if (effect.from === "dialog") afterDialogSignIn();
        } else {
            task.spawn(() => askAuth(effect));
        }
    }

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
            if (!disposed && auth.attempt === attempt) startAuth("signin", false, effect.from);
        }
    }

    function refused(attempt, result) {
        return { type: "failed", attempt, reason: result.reason, message: smoreAuth.messageFor(result) };
    }

    async function finishAuth(effect) {
        const attempt = effect.attempt;
        const who = await session.account();
        if (disposed || auth.attempt !== attempt) return;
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

    function tickLater() {
        if (coolHandle != null) task.cancel(coolHandle);
        coolHandle = task.delay(1, () => {
            coolHandle = null;
            if (!disposed) sendAuth({ type: "tick" });
        });
    }

    function afterDialogSignIn() {
        Dialog.Close();
        Toast.Success("Signed in to S’more", "Workspace selected");
        showSetupAgain();
    }

    ctx.AddSlot({
        id: "welcome",
        at: "window.overlay",
        order: 1,
        render(view, props) {
            const st = readOnboarding();
            if (forced && sample && sample.open && !uiState.sampleOpened) {
                uiState.sampleOpened = true;
                task.defer(openSample);
            }
            if (uiState.setupDialog === "command" && !setupOpen()) {
                uiState.setupFrom = "";
                setupDialogEvent("close");
            }
            if (st.stage === "setup" && uiState.setupDialog === "auto" && uiState.setupFrom !== "command" && !setupOpen() && !Dialog.IsOpen("signin")) {
                setupDialogEvent("ask");
                openAsked(false);
            }
            if (st.stage !== "welcome") {
                return null;
            }
            const name = !uiState.welcomeAuth ? (uiState.authStep === "done" && st.account === "in" ? "signed-in" : "welcome") : uiState.authStep === "workspace" ? "signin-workspace" : uiState.welcomeAuth;
            return draw("overlay", name, view, props, null);
        },
    });

    ctx.AddDialog({
        id: "signin",
        title: "Sign in to S’more",
        size: "normal",
        onDismiss() {
            sendAuth({ type: "back" });
            showSetupAgain();
        },
        render(view) {
            return draw("signin", "signin", view, null, null);
        },
    });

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

    for (const id of ["setup", "setup-fit"]) {
        ctx.AddDialog({
            id,
            title: "S’more Camp set-up",
            size: "large",
            fit: id === "setup-fit",
            radius: 12,
            onDismiss() {
                if (MODULES.view_setup.press(shared, { type: "dismiss", step: setupStepName(), at: Date.now() }) === "drop") return showSetup();
                closeSetup();
            },
            render(view) {
                if (uiState.setupFrom === "command") setupDialogEvent("command");
                if (setupDialogFor(uiState.step) !== id && !disposed) task.defer(showSetup);
                const name = setupStepName();
                const steps = MODULES.view_setup.holding(view, shared, name);
                return MODULES.view_setup.withCopy(steps, shared, id, draw("setup", name, steps, null, () => setupToday.render(steps)));
            },
        });
    }
    const setupToday = {
        render(view) {
            require("./kit_core").begin(view);
            bringFlow.ensureLook();
            const st = readOnboarding();
            const sq = readSquad();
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
                const smoreReady = hasSmore && smoreAccount.models().length > 0;
                const anyModelReady = smoreReady || providers.ALL_ACCOUNTS.some((a) => Boolean(conn[a.key] && (forcedScreen || (st.discovered && st.discovered[a.key] && st.discovered[a.key].length))));
                const noneFound = nothingFound();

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

                    const primaryRows = providers.PRIMARY_ACCOUNTS.flatMap((a) => {
                        const row = renderProviderRow(view, a, Boolean(conn[a.key]));
                        return a.key === "venice" ? [smoreRow, row] : [row];
                    });
                    const moreRows = providers.MORE_ACCOUNTS.map((a) =>
                        renderProviderRow(view, a, Boolean(conn[a.key])),
                    );

                    bodyNodes = [
                        parts.listCard("models-primary-list", primaryRows),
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
                                    minW: 160,
                                    maxW: 330,
                                    grow: 1,
                                    shrink: true,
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
                                    minW: 160,
                                    maxW: 330,
                                    grow: 1,
                                    shrink: true,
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
                                    minW: 160,
                                    maxW: 330,
                                    grow: 1,
                                    shrink: true,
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
                                    minW: 160,
                                    maxW: 330,
                                    grow: 1,
                                    shrink: true,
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
                                    minW: 160,
                                    maxW: 330,
                                    grow: 1,
                                    shrink: true,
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
                                    minW: 160,
                                    maxW: 330,
                                    grow: 1,
                                    shrink: true,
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
                                    minW: 160,
                                    maxW: 330,
                                    grow: 1,
                                    shrink: true,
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
                                    minW: 160,
                                    maxW: 280,
                                    grow: 1,
                                    shrink: true,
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


    memories.install(ctx, changed, forced ? (sample && sample.memories) || samples.MEMORIES : null);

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

    squadPanel.install(ctx, { Sessions: ctx.GetService("Sessions"), Layout, Tabs, readSquad, readOnboarding });

    campTeam = campSetup.install(ctx, {
        usableModel,
        cannotRun,
        campScene,
        readOnboarding,
        forcedScreen,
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
            Layout.OpenSettings("smore-openwork.models");
        },
    });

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
                    today: mine && !row.today ? null : page.id === "leader" ? () => null : null,
                }, shared);
            },
        });
    }

    ctx.AddSlot({
        id: "camp-guide",
        at: "window.overlay",
        order: 3,
        render(view, props) {
            return drawWith("camp_tour", "guide", view, props, null) || drawWith("camp_google", "guide", view, props, null);
        },
    });

    for (const name of Object.keys(MODULES)) installModule(name, MODULES[name], shared);
});

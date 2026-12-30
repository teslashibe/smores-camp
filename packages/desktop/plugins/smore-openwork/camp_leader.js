// The camp leader's page: boards DesktopFirst, DesktopLeader, DesktopFirstAsk and DesktopFirstAnswer, and the
// block "Meet your camp leader" that DesktopWelcome, DesktopWelcomeTeam, DesktopWelcomeHome, DesktopGoogle,
// DesktopGoogleWaiting and DesktopGoogleDone draw on the same page.
//
// The page is the app's own session view of the profile's one camp leader session: the app draws its header,
// DesktopFirst's empty state, the hand-off line, the bubbles, the tool rows and the composer. This file adds:
//   openLeader(camp, quiet)       the leader's session: made when the profile has none, stored as
//                                 `leaderSessionId` in the onboarding record, marked as the leader's and opened
//   meetBlock(view, camp, props)  the block, in slot `session.empty` (the app then draws no header). It shows
//                                 while the leader's page has no message, on a profile whose first open began in
//                                 this build (set-up stored a `tour` value); otherwise DesktopFirst shows
//   the two tips                  "Passed to Scout" under the newest hand-off line (DesktopFirstAsk) and
//                                 "Scout’s draft is in Home" under the reply (DesktopFirstAnswer), each shown once.
//                                 Live, the first shows after the first real hand-off; the second waits for a
//                                 member's finished work to be in Home, which nothing reports yet
//   a message that can't be answered (no model that runs, the model can't be reached): one line and Platforms
//   draw(view, screen, camp)      the page hook. It draws nothing, so the session view shows
//   install(camp)                 the slot, the tips, a stored leader's mark and the watch of the page "leader",
//                                 so every way to that page ends on the leader's session
//
// One leader per profile. The leader's session id is fixed (LEADER_ID) and the server's create answers the
// session that already has an asked-for id instead of making a second one. So two windows, a restart in the
// middle of a create and a try after a failed one all end on the same session. Nothing is stored until the
// server has answered with the session. Every request goes to the app's own server and gives up at its timeout,
// so a try always ends. A failed try is made again by itself for about two minutes, again as the server's
// connection comes up and again at the next start, so a failed create leaves the profile without a leader only
// for as long as the server is away. In one window a second call made while the first is still out joins it.
//
// The leader is made with the agent and the model its first message runs on: a switch of either is a line in
// the session, and the page shows its empty state (and the block) only while the session has no line at all.
//
// Scout's card follows `camp.state.google`, which camp_google.js writes: "unavailable", "off", "waiting" or
// "ready". Its buttons call camp_google.js `connect(camp)` and `openAgain(camp)`.
//
// Words: the plugin's catalog (`leader.*` in locales/en.json), with WORDS as the English for a missing key.
// Platform words: none. Nothing here names the computer.

const ui = require("@opencode/ui");
const kit = require("./kit");
const campTeam = require("./camp_team");
const leaderConfig = require("./config");
const campGoogle = require("./camp_google");
const campTour = require("./camp_tour");

// The English of the catalog's `leader.*` keys.
const WORDS = {
    title: "Camp leader",
    noLeader: "Your camp leader couldn’t start, so try again in a moment",
    tryAgain: "Try again",
    heading: "Meet your camp leader",
    dek: "Ask here for anything and your camp leader sends the work out to your camp team",
    scene: "Your camp leader with Scout and Hoot at the campfire",
    connect: "Connect Google",
    connections: "Camp connections",
    connectionsLine: "Use your Camp tools for email and more",
    connectionsUnavailable: "Open a workspace to manage Camp connections",
    waitLine: "Finish in your browser, this page moves on by itself",
    waiting: "Waiting for Google",
    openAgain: "Open again",
    ready: "Ready",
    tip: "Camp leader tip",
    handoffTitle: "Passed to {{name}}",
    handoffBody: "Your camp leader picks who does the work, keep asking while they do it",
    gotIt: "Got it",
    draftTitle: "{{name}}’s draft is in Home",
    draftBody: "Open Home to read it and send it",
    later: "Later",
    openHome: "Open Home",
    noModel: "No model is connected yet, so your camp leader can’t answer",
    noAnswer: "Your camp leader couldn’t reach its model, so check your connection or your platforms",
    openPlatforms: "Open Platforms",
};

// One of the leader's words: the catalog's, else the English above. `args` fill its {{name}} places.
function say(name, args) {
    const key = `leader.${name}`;
    if (env && env.I18n.Has(key)) return env.I18n.T(key, args);
    return WORDS[name].replace(/\{\{(\w+)\}\}/g, (_all, arg) => (args && args[arg] != null ? String(args[arg]) : ""));
}

// The forced screens' made-up state, by screen name. `google` is Scout's card on the six screens that show the
// block; a screen with no `google` shows no block.
const SAMPLE = {
    "tour-leader": { google: "off" },
    "tour-team": { google: "off" },
    "tour-home": { google: "off" },
    google: { google: "off" },
    "google-waiting": { google: "waiting" },
    "google-done": { google: "ready" },
    // `tip`: the tip DesktopFirstAsk or DesktopFirstAnswer shows, about the member `name`.
    "leader-ask-no-account": { tip: "handoff", name: "Scout" },
    "leader-answer-no-account": { tip: "draft", name: "Scout" },
};

// The base for each scope’s stable leader session id.
const LEADER_ID = "ses_camp_leader";

// The leader's face, in the page header and DesktopFirst's empty state.
const FACE = "face:deer";

// Every request about the leader goes to the app's own server and gives up after 15 s.
const LOCAL = { server: "local", timeout: 15 };

// Set in `install`: the window's services.
let env = null;

// The page hook draws nothing: the leader's page is the app's own session view.
function draw() {
    return null;
}

// ── The leader's one session ─────────────────────────────────────────────────────────────────────────────────

// This window's way to the leader's session, as one state and one step function:
//   { phase: "idle" }
//   { phase: "making", joined, quiet }   asking the server; `joined` is the promise a second call is given, and
//                                        `quiet` holds while every caller so far asked for a quiet open
let making = { phase: "idle" };

function makeStep(state, event) {
    if (state.phase === "idle" && event.type === "start") return { phase: "making", joined: event.joined, quiet: event.quiet };
    if (state.phase === "making" && event.type === "join") return Object.assign({}, state, { quiet: state.quiet && event.quiet });
    if (state.phase === "making" && event.type === "end") return { phase: "idle" };
    return state;
}

// Opens the camp leader's session, making it first when the profile has none. It is called by set-up's last
// step, the sidebar's Camp leader row, the command open-leader, the page "leader", the window's start and the
// retries. It resolves to the session id, or "" when set-up is not done or the server did not answer (said in a
// toast unless every caller asked for `quiet`). On a forced screen it shows the page "leader" and writes nothing.
function openLeader(camp, quiet, background) {
    if (camp.forced) {
        camp.pages.openPage("leader");
        return Promise.resolve("");
    }
    const epoch = env.epoch, scope = camp.team.roster.scope();
    if (making.phase === "making" && (making.epoch !== epoch || making.scope !== scope)) {
        return making.joined.then(() => openLeader(camp, quiet, background));
    }
    if (making.phase === "making") {
        making.background = making.background && Boolean(background);
        making = makeStep(making, { type: "join", quiet: Boolean(quiet) });
        return making.joined;
    }
    let settle = null;
    const joined = new Promise((resolve) => {
        settle = resolve;
    });
    making = makeStep(making, { type: "start", joined, quiet: Boolean(quiet) });
    Object.assign(making, { epoch, scope, background: Boolean(background) });
    const end = (id) => {
        const asked = making.quiet, stayed = making.background;
        const current = !env.disposed && epoch === env.epoch && scope === camp.team.roster.scope();
        making = makeStep(making, { type: "end" });
        if (current && id) show(camp, id, asked, stayed);
        else if (current && camp.readOnboarding().stage === "done") failed(camp, asked);
        settle(current ? id : "");
    };
    leaderIdAsync(camp, epoch, scope).then(end, (err) => {
        console.warn(`camp leader: the leader's session was not opened: ${err && err.message ? err.message : err}`);
        end("");
    });
    return joined;
}

// The leader's session id: the stored one while the server has it, else the fixed one, made when the server
// does not have it yet. "" when set-up is not done or the server did not answer.
async function leaderIdAsync(camp, epoch, expectedScope) {
    if (camp.readOnboarding().stage !== "done") return "";
    const Server = env.Server;
    const current = () => !env.disposed && epoch === env.epoch && expectedScope === camp.team.roster.scope();
    // Just after the window opens the app's server may still be starting. When it takes longer, the window
    // tries again as the server's connection comes up (`install`).
    for (let i = 0; i < 20 && !Server.IsLive(); i += 1) await task.wait(0.5);
    if (!current() || !Server.IsLive()) {
        console.warn("camp leader: the app's server is not up yet, so the leader's session waits for it");
        return "";
    }
    const installed = await leaderConfig.installLeaderAsync(camp.ctx.GetService("Process"));
    if (!installed.ok || !current()) return "";
    Server.Invalidate("/api/agent");
    const onboarding = camp.readOnboarding();
    const scope = camp.team.roster.scope();
    const leaders = env.leaders.Get();
    const first = !Object.keys(leaders).length;
    const stored = leaders[scope] || (first && onboarding.leaderSessionId) || `${LEADER_ID}_${campTeam.scopeId(scope)}`;
    const usable = camp.models.usable();
    const model = usable ? Object.assign({ id: usable.modelId, providerID: usable.providerId }, usable.variant ? { variant: usable.variant } : {}) : null;
    const path = `/api/session/${Server.EncodeUri(stored)}`;
    // A timed request keeps the 404 of a session that isn't there (a plain one answers every refusal as 0).
    const have = await answeredAsync(() => Server.RequestAsync("GET", path, null, LOCAL));
    if (!current()) return "";
    if (have.ok) {
        const data = have.json && (have.json.data || have.json) || {};
        if (data.parentID || data.fork || data.metadata?.campScope && data.metadata.campScope !== scope) return "";
        const switched = await Server.RequestAsync("POST", `${path}/agent`, { agent: "camp-leader" }, LOCAL);
        if (!switched.ok || !current()) return "";
        const bound = await Server.RequestAsync("PATCH", path, { metadata: Object.assign({}, data.metadata, { campLeader: true, campScope: scope }) }, LOCAL);
        if (!bound.ok || !current()) return "";
        const verified = await Server.RequestAsync("GET", path, null, LOCAL);
        const actual = verified && verified.ok && verified.json && (verified.json.data || verified.json);
        if (!current() || !actual || actual.agent !== "camp-leader" || actual.parentID || actual.fork || actual.metadata?.campLeader !== true || actual.metadata?.campScope !== scope) return "";
        env.leaders.Set(Object.assign({}, leaders, { [scope]: stored }));
        if (data.time && data.time.archived) await Server.RequestAsync("PATCH", path, { archived: false }, LOCAL);
        const currentModel = data.model;
        if (model && (!currentModel || camp.models.cannotRun(currentModel.providerID, currentModel.id))) await Server.RequestAsync("POST", `${path}/model`, { model }, LOCAL);
        if (!await bindRosterAsync(camp, stored, actual, current) || !current()) return "";
        return stored;
    }
    if (have.status !== 404) {
        console.warn(`camp leader: the server answered ${have.status} for the leader's session${have.error ? `: ${have.error}` : ""}`);
        return "";
    }
    // The server makes the session under the fixed id, or answers the one that already has it. Without a model
    // of its own a session runs on the server's first model, which may not be connected, so it is made with the
    // model the person's sessions run on, and with the agent the composer would send its first message with.
    const folder = onboarding.workspaceDir;
    const agent = "camp-leader";
    const made = await Server.RequestAsync("POST", "/api/session", Object.assign(
        { id: stored, title: say("title"), metadata: { campLeader: true, campScope: scope } },
        folder ? { location: { directory: folder } } : {},
        agent ? { agent } : {},
        model ? { model } : {},
    ), LOCAL);
    const madeId = made && made.ok && made.json && made.json.data ? String(made.json.data.id || "") : "";
    if (madeId && current()) {
        env.leaders.Set(Object.assign({}, leaders, { [scope]: madeId }));
        const verified = await Server.RequestAsync("GET", `/api/session/${Server.EncodeUri(madeId)}`, null, LOCAL);
        const actual = verified && verified.ok && verified.json && (verified.json.data || verified.json);
        if (!actual || actual.agent !== "camp-leader" || actual.metadata?.campLeader !== true || actual.metadata?.campScope !== scope || actual.parentID || actual.fork || !current()) return "";
        if (!await bindRosterAsync(camp, madeId, actual, current) || !current()) return "";
    }
    if (!madeId) console.warn(`camp leader: the server answered ${made ? made.status : "nothing"} when asked to make the leader's session`);
    return current() ? madeId : "";
}

// A desktop-owned binding identifies the exact root; copied metadata never does.
async function bindRosterAsync(camp, id, actual, current) {
    if (typeof env.Server.RpcAsync !== "function") {
        env.Toast.Show({ title: "Team unavailable", description: "Update the local Camp service and try again", variant: "error" });
        return false;
    }
    const value = { scope: camp.team.roster.scope(), rootSessionID: id };
    const directory = actual.location && actual.location.directory;
    if (typeof directory !== "string" || !directory || directory.includes("\0")) return false;
    const options = Object.assign({}, LOCAL, { directory });
    // Installing the local plugin and invalidating agents does not mean its RPC
    // has registered yet. Give that activation a short, bounded grace period.
    for (const wait of [0, 0.25, 0.5, 1, 1]) {
        if (wait) await task.wait(wait);
        if (!current()) return false;
        const bound = await env.Server.RpcAsync("camp-leader", "bind", value, options);
        if (!current()) return false;
        if (bound && bound.ok && bound.json && bound.json.output && bound.json.output.ok) {
            const prior = env.root;
            env.root = { scope: value.scope, id, directory, epoch: env.epoch };
            // Startup refreshes may have run before the local binding existed.
            if (!prior || prior.epoch !== env.epoch || prior.id !== id || prior.directory !== directory) {
                if (camp.work) task.spawn(() => camp.work.refresh());
                if (camp.dispatch) task.spawn(() => camp.dispatch.recover().catch(() => camp.dispatch.changed.Fire()));
            }
            return true;
        }
    }
    env.Toast.Show({ title: "Team unavailable", description: "Reconnect to Camp and try again", variant: "error", actions: [{ label: "Try again", run: () => openLeader(camp) }] });
    return false;
}

const UNSAFE_SUMMARY_CHARS = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;

function cleanLabel(value, maxLen = 80) {
    if (typeof value !== "string") return "";
    return value.replace(/[\r\n\t]+/g, " ").replace(UNSAFE_SUMMARY_CHARS, "").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

function activeSmoreWorkspaceId(camp, Store) {
    if (camp.account && typeof camp.account.state === "function") {
        const state = camp.account.state();
        return state && state.phase === "ready" && state.workspace && typeof state.workspace.id === "string"
            ? state.workspace.id.trim()
            : "";
    }
    const onboarding = typeof camp.readOnboarding === "function" ? camp.readOnboarding() || {} : {};
    if (onboarding.account === "none" || onboarding.account === "out") return "";
    const saved = Store && typeof Store.Value === "function" ? Store.Value("account", {}).Get() : null;
    return saved && typeof saved.workspaceId === "string" ? saved.workspaceId.trim() : "";
}

function smoreWorkspaceReady(camp, Store) {
    return Boolean(activeSmoreWorkspaceId(camp, Store));
}

const HOST_CHANNEL_SUMMARIES = Object.freeze({
    ollie: Object.freeze({
        ready: "LinkedIn sender connected.",
        needs_setup: "Connect a LinkedIn sender in Ollie · LinkedIn (/smore-linkedin).",
        checking: "Checking connected LinkedIn sender.",
        unverified: "Open /smore-linkedin to verify channel account setup.",
    }),
    rufus: Object.freeze({
        ready: "Reddit account connected.",
        needs_setup: "Connect or select a Reddit account in Rufus · Reddit (/smore-reddit).",
        checking: "Checking connected Reddit account.",
        unverified: "Open /smore-reddit to verify channel account setup.",
    }),
    tweety: Object.freeze({
        ready: "X account connected.",
        needs_setup: "Connect an X account in Tweety · X (/smore-x).",
        checking: "Checking connected X account.",
        unverified: "Open /smore-x to verify channel account setup.",
    }),
});

const SIGNED_OUT_SUMMARY = "Sign in to S’more and choose a workspace in Settings → S’more account.";

function hostPluginSetupSummary(channelId, plugin, projected, raw, state, code, verified) {
    if (code === "signed_out") return SIGNED_OUT_SUMMARY;
    const known = Object.hasOwn(HOST_CHANNEL_SUMMARIES, channelId) ? HOST_CHANNEL_SUMMARIES[channelId] : null;
    if (known) return verified ? (known[state] || known.checking) : known.unverified;
    const slash = plugin && typeof plugin.slash === "string" && /^\/[a-z][a-z0-9-]{0,63}$/.test(plugin.slash) ? plugin.slash : "";
    const name = cleanLabel((plugin && plugin.name) || projected.name || (raw && raw.name) || projected.id, 40) || "plugin";
    const target = slash || name;
    if (!verified) return `Open ${target} to verify channel account setup.`;
    if (state === "ready") return `${name} connected.`;
    if (state === "needs_setup") return `Open ${target} to finish account setup.`;
    return `Checking ${name} account setup.`;
}

function pennySetupStatus(camp, rawMember, scope, Store) {
    let books = camp.pennyBooks && typeof camp.pennyBooks.read === "function" ? camp.pennyBooks.read() : null;
    if (books && books.scope && books.scope !== scope) books = null;
    if (!books && Store && typeof Store.Value === "function") {
        const pennySources = require("./penny_sources");
        if (pennySources && typeof pennySources.normalize === "function") {
            const saved = Store.Value("penny-books", { contexts: {} }).Get();
            const state = pennySources.normalize((saved && saved.contexts || {})[scope]);
            const business = state.businesses.find((b) => b.id === state.active) || null;
            const google = camp.googleAccess && typeof camp.googleAccess.state === "function" ? camp.googleAccess.state(rawMember) : null;
            books = {
                active: state.active,
                business,
                sources: business ? pennySources.PROVIDERS.map((p) => Object.assign({}, p, pennySources.source(p, business, google), { choice: business.sources[p.id].choice })) : [],
            };
        }
    }
    const business = books && books.business || null;
    const hasFolder = Boolean(business && typeof business.folder === "string" && business.folder.trim());
    const hasSource = Boolean(books && Array.isArray(books.sources) && books.sources.some((s) =>
        s && (
            s.ready === true ||
            s.connected === true ||
            ((s.choice === "selected" || s.choice === "connect") &&
                typeof s.status === "string" &&
                s.status !== "" &&
                s.status !== "Connect" &&
                s.status !== "Reconnect" &&
                s.status !== "Unavailable")
        )
    ));
    const hasOpenLocalBooks = Boolean(business && books && !Array.isArray(books.sources) && books.active === business.id);
    if (business && (hasFolder || hasSource || hasOpenLocalBooks)) {
        const detail = hasSource ? "Receipt source connected" : hasFolder ? "Local receipt folder configured" : "Local books open";
        const safeBusinessName = cleanLabel(business.name, 80);
        return {
            setupStatus: "ready",
            setupSummary: safeBusinessName ? `${detail} for ${safeBusinessName}.` : `${detail}.`,
        };
    }
    return {
        setupStatus: "needs_setup",
        setupSummary: "Open Penny settings → Books and receipt sources to choose a business and receipt folder or inbox.",
    };
}

function rivetSetupStatus(camp, scope, Store) {
    const readStore = (key, initial) => Store && typeof Store.Value === "function" ? Store.Value(key, initial).Get() : initial;
    const approvals = readStore("rivet-local-approvals", {});
    const hasApproval = Boolean(approvals && typeof approvals === "object" && Object.values(approvals).some((entry) =>
        entry && entry.scope === scope && entry.spec && typeof entry.spec.repo === "string" && entry.spec.repo.trim()
    ));
    const tasksByScope = readStore("rivet-engineering-tasks", {});
    const scopedTasks = tasksByScope && typeof tasksByScope === "object" ? tasksByScope[scope] : null;
    const hasTask = Boolean(scopedTasks && typeof scopedTasks === "object" && Object.values(scopedTasks).some((item) =>
        item && typeof item.approvalId === "string" && item.approvalId.trim()
    ));
    const hasLocal = Boolean(camp.rivetLocal && typeof camp.rivetLocal.configured === "function" && camp.rivetLocal.configured(scope)) || hasApproval || hasTask;
    const targets = readStore("rivet-cloud-targets", []);
    const selectedCloud = readStore("rivet-cloud-selected", "");
    const hasCloudTarget = Array.isArray(targets) && targets.some((entry) =>
        entry && entry.profile === scope && typeof entry.base === "string" && entry.base.trim() && (!selectedCloud || entry.id === selectedCloud)
    );
    const hasCloud = Boolean((camp.cloud && typeof camp.cloud.active === "function" && camp.cloud.active()) || (camp.cloud && camp.cloud.ready) || hasCloudTarget);
    if (hasLocal && hasCloud) return { setupStatus: "ready", setupSummary: "Camp Cloud and local engineering repository configured." };
    if (hasCloud) return { setupStatus: "ready", setupSummary: "Camp Cloud connected." };
    if (hasLocal) return { setupStatus: "ready", setupSummary: "Local engineering repository configured." };
    return {
        setupStatus: "needs_setup",
        setupSummary: "Open Rivet settings → Engineering location to connect Camp Cloud or choose a local repository.",
    };
}

function memberSetupStatus(camp, raw, projected, scope, Store) {
    const plugin = (raw && raw.plugin) ||
        (raw && typeof campTeam.pluginFor === "function" ? campTeam.pluginFor(raw) : null) ||
        (raw && raw.pluginId && typeof campTeam.presetById === "function" ? campTeam.presetById(raw.preset || raw.id) : null);
    if (Boolean((plugin && plugin.pluginId) || (raw && raw.pluginId))) {
        const requiresAuth = plugin ? Boolean(plugin.requiresSmoreAuth) : true;
        const currentWorkspaceId = activeSmoreWorkspaceId(camp, Store);
        if (requiresAuth && !currentWorkspaceId) {
            return { setupStatus: "needs_setup", setupSummary: SIGNED_OUT_SUMMARY };
        }
        const channelId = (plugin && plugin.id) || projected.id || (raw && raw.id) || "";
        const reported = plugin && plugin.setup;
        const matchingScope = Boolean(
            reported &&
            (reported.state === "ready" || reported.state === "needs_setup" || reported.state === "checking") &&
            (reported.scope === undefined || reported.scope === scope) &&
            (reported.workspaceId === undefined || reported.workspaceId === currentWorkspaceId)
        );
        if (matchingScope) {
            return {
                setupStatus: reported.state,
                setupSummary: hostPluginSetupSummary(channelId, plugin, projected, raw, reported.state, reported.code, true),
            };
        }
        return {
            setupStatus: "checking",
            setupSummary: hostPluginSetupSummary(channelId, plugin, projected, raw, "checking", "checking", false),
        };
    }
    const presetId = projected.preset || (raw && raw.preset) || projected.id;
    if (presetId === "scout") {
        const access = camp.googleAccess && typeof camp.googleAccess.state === "function" ? camp.googleAccess.state(raw || projected) : null;
        const googleState = camp.state && camp.state.google;
        const authorized = access != null && typeof access.authorized === "boolean"
            ? access.authorized
            : googleState === "ready";
        if (authorized) {
            return { setupStatus: "ready", setupSummary: "Google connected." };
        }
        if (googleState === "waiting") {
            return { setupStatus: "checking", setupSummary: "Waiting for Google sign-in in browser." };
        }
        return {
            setupStatus: "needs_setup",
            setupSummary: "Needs Google connected (click Connect Google on Camp leader or open Scout settings → Google access).",
        };
    }
    if (presetId === "hoot") {
        return { setupStatus: "ready", setupSummary: "Ready — no account connection needed." };
    }
    if (presetId === "penny") {
        return pennySetupStatus(camp, raw || projected, scope, Store);
    }
    if (presetId === "rivet") {
        return rivetSetupStatus(camp, scope, Store);
    }
    if (!projected.ready) {
        return { setupStatus: "checking", setupSummary: "Setting up local teammate session." };
    }
    return { setupStatus: "ready", setupSummary: "Ready." };
}

function availableSetupSummary(preset) {
    if (preset.id === "penny") {
        return "Not on team yet — add from Camp team (+) and configure Books and receipt sources.";
    }
    if (preset.id === "rivet") {
        return "Not on team yet — add from Camp team (+) and configure Engineering location (Camp Cloud or a local repository).";
    }
    if (preset.id === "scout") {
        return "Not on team yet — add from Camp team (+) and connect Google access.";
    }
    if (preset.id === "hoot") {
        return "Not on team yet — add from Camp team (+); no external account connection needed.";
    }
    return `Not on team yet — add from Camp team (+) and configure ${preset.name} settings if needed.`;
}

function leaderRoster(camp) {
    const rosterApi = camp && camp.team && camp.team.roster;
    const base = rosterApi && typeof rosterApi.read === "function" ? rosterApi.read() : null;
    const scope = (base && base.scope) || (rosterApi && typeof rosterApi.scope === "function" ? rosterApi.scope() : "");
    if (!base) return { scope, available: false, revision: 0, members: [], availableTeammates: [] };
    const Store = (() => {
        try { return camp.ctx && typeof camp.ctx.GetService === "function" ? camp.ctx.GetService("Store") : null; }
        catch (_) { return null; }
    })();
    const savedTeam = rosterApi && typeof rosterApi.team === "function" ? rosterApi.team() : null;
    const savedMembers = Array.isArray(savedTeam && savedTeam.members) ? savedTeam.members : [];
    const sidebar = typeof campTeam.sidebarMembers === "function" ? campTeam.sidebarMembers(savedMembers) : savedMembers;
    const byId = new Map((Array.isArray(base.members) ? base.members : []).map((m) => [m.id, m]));
    const seen = new Set();
    const combined = [];

    for (const raw of sidebar) {
        if (!raw || !raw.id || seen.has(raw.id)) continue;
        seen.add(raw.id);
        const existing = byId.get(raw.id);
        const projected = existing ? Object.assign({}, existing, {
            name: raw.name || existing.name,
            role: raw.role || existing.role,
            description: existing.description || raw.line || raw.does || "",
        }) : {
            id: raw.id,
            preset: raw.preset || "",
            name: String(raw.name || ""),
            role: String(raw.role || ""),
            description: String(raw.line || raw.does || ""),
            sessionId: String(raw.sessionId || ""),
            directory: String(raw.dir || ""),
            capabilities: Array.isArray(raw.capabilities) ? raw.capabilities.slice() : [],
            ready: Boolean(base.available && raw.ready && raw.dir && raw.sessionId),
            ambiguous: false,
        };
        combined.push({ raw, projected });
    }

    for (const existing of Array.isArray(base.members) ? base.members : []) {
        if (!existing || !existing.id || seen.has(existing.id)) continue;
        seen.add(existing.id);
        combined.push({ raw: existing, projected: Object.assign({}, existing) });
    }

    const members = combined.map(({ raw, projected }) => {
        const setup = memberSetupStatus(camp, raw, projected, scope, Store);
        return Object.assign({}, projected, setup);
    });
    for (const member of members) {
        member.ambiguous = members.some((other) => other.id !== member.id && other.name.toLowerCase() === member.name.toLowerCase());
    }

    const presets = Array.isArray(campTeam.PRESETS) ? campTeam.PRESETS : [];
    const availableTeammates = presets
        .filter((preset) => preset && !preset.pluginId && !members.some((m) => m.id === preset.id || m.preset === preset.id))
        .map((preset) => ({
            id: String(preset.id),
            name: String(preset.name),
            role: String(preset.role),
            description: String(preset.line || preset.does || ""),
            setupSummary: availableSetupSummary(preset),
        }));

    return Object.assign({}, base, { members, availableTeammates });
}

async function publishRosterAsync(camp, value) {
    if (typeof env.Server.RpcAsync !== "function") return;
    const scope = camp.team.roster.scope();
    const directory = value && camp.leaderDirectory(value.scope, value.rootSessionID);
    if (!directory) return;
    await env.Server.RpcAsync("camp-leader", "publish", {
        scope, rootSessionID: value.rootSessionID, requestID: value.requestID, roster: leaderRoster(camp),
    }, Object.assign({}, LOCAL, { directory }));
}

// A request's answer, asked again once a second while the server refuses the connection (status 0 at once), for
// up to 10 s: just after the app starts, its own server can refuse for a moment. A request that hangs ends at
// its timeout, which is past that, so it is not asked again.
async function answeredAsync(ask) {
    const start = Date.now();
    let res = await ask();
    while (res.status === 0 && Date.now() - start < 10000) {
        await task.wait(1);
        res = await ask();
    }
    return res;
}

// Stores, marks and opens the leader's session. A quiet open (the window's start, a try made again) leaves the
// window where the person took it since it opened.
function show(camp, id, quiet, background) {
    if (camp.readOnboarding().leaderSessionId !== id) camp.updateOnboarding({ leaderSessionId: id });
    mark(camp, id);
    if (background || quiet && movedOn(id)) return;
    if (!env.Tabs.Open({ sessionId: id, server: "local" })) failed(camp, quiet);
}

// Whether the person took the window somewhere since it opened: to a route other than the one it opened on (a
// restored session or draft) or the one this file last moved it to. The app's bare Home, the page "leader" and
// the leader's own session never count.
function movedOn(id) {
    const route = env.App.Route();
    if (!route || route.kind === "home" || (route.kind === "session" && route.sessionId === id) || (route.kind === "page" && route.page === "leader")) return false;
    return routeKey(route) !== env.landing;
}

// A route as one string, to tell two apart: its kind and the session, page, settings page or folder it shows.
function routeKey(route) {
    if (!route) return "";
    return `${route.kind}:${route.sessionId || route.page || route.settingsPage || route.directory || ""}`;
}

// Marks the session as the leader's: the app draws the leader's header and empty state for it and keeps it out
// of the Sessions list. The app keeps marks for the window only, so each window marks it again.
function mark(camp, id) {
    const folder = camp.readOnboarding().workspaceDir;
    env.Sessions.SetOwner(id, Object.assign({ kind: "leader", icon: FACE, hideFromList: true }, folder ? { folder } : {}));
    env.marked = id;
}

// The leader could not be opened. The window never rests on an empty pane: when it shows nothing (the app's bare
// Home) or the page "leader", it shows Camp's Home, which then counts as where the window opened. Anywhere else
// it stays. The leader is tried again by itself, and the toast's Try again tries at once.
function failed(camp, quiet) {
    const route = env.App.Route();
    if (!route || route.kind === "home" || (route.kind === "page" && camp.pages.currentPage() === "leader")) {
        camp.pages.openPage("home");
        env.landing = "page:home";
    }
    retryEvent(camp, { type: "failed" });
    if (quiet) return;
    env.Toast.Show({ title: say("noLeader"), duration: 12, actions: [{ label: say("tryAgain"), run: () => openLeader(camp) }] });
}

// After a failed try the leader is tried again, quietly, 2 s later and then twice as long each time up to 64 s,
// about two minutes in all: just after the window opens, the app's server can refuse requests for a while. As one
// state and one step function:
//   { phase: "idle" }            nothing is planned
//   { phase: "waiting", wait }   the next try runs `wait` seconds after the last one ended
//   { phase: "trying", wait }    that try is out
// Events: "failed" (a try failed), "due" (`needed`: still no leader, set-up done), "tried" (`id`, "" on failure).
let retry = { phase: "idle" };

function retryStep(state, event) {
    if (state.phase === "idle" && event.type === "failed") return { phase: "waiting", wait: 2 };
    if (state.phase === "waiting" && event.type === "due") return event.needed ? { phase: "trying", wait: state.wait } : { phase: "idle" };
    if (state.phase === "trying" && event.type === "tried") return event.id || state.wait >= 64 ? { phase: "idle" } : { phase: "waiting", wait: state.wait * 2 };
    return state;
}

// Steps the retry and runs what its new state asks for: a timer while waiting, a quiet open while trying.
function retryEvent(camp, event) {
    const before = retry;
    retry = retryStep(retry, event);
    if (retry === before) return;
    if (retry.phase === "waiting") {
        task.delay(retry.wait, () => {
            const onboarding = camp.readOnboarding();
            retryEvent(camp, { type: "due", needed: onboarding.stage === "done" });
        });
    }
    if (retry.phase === "trying") openLeader(camp, true, true).then((id) => retryEvent(camp, { type: "tried", id }));
}

// ── The block "Meet your camp leader" ──────────────────────────────────────────────────────────────────────────

// The block, in slot `session.empty`: drawn for the leader's page only, while it has no message (the app asks
// the slot only then). `props`: { sessionId, kind, width, height }, the size being the area above the composer.
// The app sets the node 24 under that area's top; the block scrolls inside the rest.
function meetBlock(view, camp, props) {
    if (!env || !props || props.kind !== "leader" || !blockShows(camp)) return null;
    kit.begin(view);
    // What it shows: the onboarding record (this window's and another's) and Google's state.
    camp.changed.Version();
    env.onboarding.Version();
    const illustration = env.scene(view, { key: "leader-meet-art", label: say("scene") });
    const height = props.height > 24 ? props.height - 24 : 0;
    const sceneH = sceneHeight(props.width, height);
    return ui.col(Object.assign({ key: "leader-meet", w: "full", scrollY: true, align: "center" }, height ? { h: height } : {}), [
        // `.oc-wel-in`: 752 at most, 24 at the sides and 16 under, 16 between its parts.
        ui.col({ key: "leader-meet-in", w: "full", maxW: 752, px: 24, pb: 16, gap: 16 }, [
            // `.oc-ct-scene`: 820 by 390, radius 16, on the board's --bg-strong (cream) while the picture loads. The
            // picture says what it shows; with none, the frame says it.
            sceneH === 0
                ? null
                : ui.frame(Object.assign({ key: "leader-meet-scene", direction: "box", w: "full", radius: 16, clip: true, fill: view.dark ? "#1e2420" : kit.color("cream"), shrink: false }, sceneH === null ? { aspect: 820 / 390 } : { h: sceneH }, illustration === null ? { role: "img", label: say("scene") } : {}), illustration === null ? [] : [illustration]),
            ui.col({ key: "leader-meet-head", w: "full", gap: 4, align: "center" }, [
                kit.text(say("heading"), "welcomeTitle", "text-strong", { role: "heading", textAlign: "center", wrap: true, shrink: true, minW: 0 }),
                kit.text(say("dek"), "body", "text-muted", { textAlign: "center", wrap: true, shrink: true, minW: 0 }),
            ]),
            ui.row({ key: "leader-meet-cards", w: "full", gap: 10, align: "stretch" }, [scoutCard(view, camp), hootCard()]),
        ]),
    ]);
}

// The scene's height in a block `height` tall in an area `width` wide: null keeps the board's 820 by 390 shape,
// as at 1440x900; in a shorter window the scene is cut down (the picture covers it), so Scout's Connect Google
// button and the tip under it stay above the composer; under SCENE_LEAST it is left out (0) and the block scrolls.
// SCENE_REST is everything else in the block with the cards' lines on two rows, as at 900x640.
const SCENE_REST = 16 + 52 + 16 + 162 + 16;
const SCENE_LEAST = 96;

function sceneHeight(width, height) {
    if (!width || !height) return null;
    const room = height - SCENE_REST;
    if (room >= ((Math.min(width, 752) - 48) * 390) / 820) return null;
    return room >= SCENE_LEAST ? room : 0;
}

// Whether the block shows: on a forced screen, the six that draw it; live, a profile whose set-up stored a `tour`
// value (from this build on). A profile from before this build gets DesktopFirst's empty state.
function blockShows(camp) {
    if (camp.forced) return Boolean(SAMPLE[camp.forced.name] && SAMPLE[camp.forced.name].google);
    return Boolean(camp.readOnboarding().tour);
}

// With Google unavailable, Scout can still work with what the user shares.
function scoutState(camp) {
    const set = camp.state.google;
    if (set === "unavailable" || set === "off" || set === "waiting" || set === "ready") return set;
    return camp.forced && SAMPLE[camp.forced.name] ? SAMPLE[camp.forced.name].google : "off";
}

function scoutCard(view, camp) {
    const state = scoutState(camp);
    const scout = campTeam.presetById("scout");
    const line = state === "waiting" ? say("waitLine") : scout.line;
    // Stable builds use OpenCode's own server manager. A configured MCP
    // server decides which tools and permissions it offers.
    if (state === "unavailable" && env.App.Platform === "macos" && env.App.Channel === "prod") {
        return card("leader-card-scout", scout, say("connectionsLine"), kit.button({
            key: "leader-card-scout-action", variant: "outline", full: true, text: say("connections"),
            onPress: view.Handler(() => {
                if (!env.Commands.Run("mcp.toggle")) env.Toast.Info(say("connectionsUnavailable"));
            }),
        }));
    }
    if (state === "unavailable" || state === "ready") return card("leader-card-scout", scout, line, readyPill("leader-card-scout-action"));
    if (state === "off") {
        return card("leader-card-scout", scout, line, kit.button({ key: "leader-card-scout-action", variant: "outline", full: true, text: say("connect"), onPress: view.Handler(() => campGoogle.connect(camp)) }));
    }
    // `.oc-wel-row`: the waiting tile takes the room the button leaves, 8 apart.
    return card("leader-card-scout", scout, line, ui.row({ key: "leader-card-scout-row", w: "full", gap: 8, align: "center" }, [
        // Local stand-in, not a kit part: the board's `.oc-wel-wait` tile, a status whose spinner turns. The kit's
        // busy button draws the same tile with a spinner that rests.
        ui.frame({ key: "leader-card-scout-wait", direction: "row", grow: 1, shrink: true, minW: 0, h: 32, px: 13, gap: 8, radius: 6, align: "center", justify: "center", fill: kit.color("tint"), role: "status", label: say("waiting") }, [
            kit.spinner({ spin: !view.reducedMotion, color: "text-strong" }),
            kit.text(say("waiting"), "bodyMedium", "text-strong", { truncate: true }),
        ]),
        kit.button({ key: "leader-card-scout-action", variant: "ghost", text: say("openAgain"), onPress: view.Handler(() => campGoogle.openAgain(camp)) }),
    ]));
}

// Hoot is ready from the start: the board's words, though a member only drafts (owner question 3).
function hootCard() {
    const hoot = campTeam.presetById("hoot");
    return card("leader-card-hoot", hoot, hoot.line, readyPill("leader-card-hoot-ready"));
}

// `.oc-ct-card`: white, radius 10, 14 inside, a 40 face beside the name and role, the line, then `foot`.
// The two share the row evenly and stand as tall as the taller.
function card(key, member, line, foot) {
    return kit.card({ key, kind: "team", grow: 1, w: 0, minW: 0, role: "group", label: member.name }, [
        ui.row({ w: "full", gap: 10, align: "center" }, [kit.face({ name: member.face, size: 40 }), kit.rowMain(member.name, member.role, { truncate: true })]),
        kit.text(line, "body", "text-muted", { wrap: true, grow: 1 }),
        foot,
    ]);
}

// `.oc-wel-ok`: "Ready" on the green fill, a status that takes no focus.
function readyPill(key) {
    return kit.button({ key, variant: "success", full: true, icon: "check", text: say("ready"), inert: true, role: "status" });
}

// ── The two tips ─────────────────────────────────────────────────────────────────────────────────────────────

// DesktopFirstAsk's tip under the newest hand-off line and DesktopFirstAnswer's under the camp leader's reply.
// The app frames a tip (264 wide, 12 inside, the arrow on its target) 12 left of the line's own left edge.
const TIPS = {
    handoff: { id: "leader-tip-handoff", nativeKey: "handoff-latest", gap: 10 },
    draft: { id: "leader-tip-draft", nativeKey: "reply-latest", gap: 12 },
};

// This file's tip, as one state and one step function. The plugin shows one tip at a time and other files open
// theirs, so a tip another took the place of waits until the window moves on:
//   { phase: "idle" }              none of this file's tips is showing
//   { phase: "open", tip }         the tip `tip` is showing
//   { phase: "held" }              another tip of the plugin took its place
let tips = { phase: "idle" };

function tipStep(state, event) {
    if (event.type === "opened") return { phase: "open", tip: event.tip };
    if (event.type === "closed") return event.reason === "replaced" && state.phase === "open" ? { phase: "held" } : { phase: "idle" };
    if (event.type === "moved" && state.phase === "held") return { phase: "idle" };
    return state;
}

// Opens a tip beside its line, `name` being the member it is about. False when its line is not on screen.
// The app answers true before it has drawn the window once, then closes the tip with "target" when the line
// isn't there: that close counts as not shown.
function openTip(which, name) {
    const spec = TIPS[which];
    const shown = env.Popover.Open({ id: spec.id, nativeKey: spec.nativeKey, side: "bottom", align: "start", gap: spec.gap, offset: -12, surface: "tip", data: { name } });
    if (shown === false) return false;
    tips = tipStep(tips, { type: "opened", tip: which });
    return true;
}

// The inside of a tip; the app draws its frame.
function tipBody(view, camp, which, name) {
    kit.begin(view);
    const done = (then) => view.Handler(() => {
        tipSeen(camp, which);
        env.Popover.Close(TIPS[which].id);
        // Closing it this way runs no onClose: a tour tip this one took the place of comes back now.
        campTour.resume();
        if (then) then();
    });
    if (which === "handoff") {
        return kit.tip({ frame: false, key: "leader-tip-handoff-in", title: say("handoffTitle", { name }), body: say("handoffBody"), actions: [
            kit.button({ key: "leader-tip-got-it", variant: "primary", size: "sm", text: say("gotIt"), onPress: done() }),
        ] });
    }
    return kit.tip({ frame: false, key: "leader-tip-draft-in", title: say("draftTitle", { name }), body: say("draftBody"), actions: [
        kit.button({ key: "leader-tip-later", variant: "ghost", onInk: true, size: "sm", text: say("later"), onPress: done() }),
        kit.button({ key: "leader-tip-open-home", variant: "primary", size: "sm", text: say("openHome"), onPress: done(() => camp.pages.openPage("home")) }),
    ] });
}

// The app closed a tip: Escape counts as its quiet button (Got it, Later); a tip whose line left the screen or
// that another tip took the place of counts as not shown, so it can show again.
function tipClosed(camp, which, reason) {
    tips = tipStep(tips, { type: "closed", reason });
    if (reason === "escape") tipSeen(camp, which);
    // A tour tip this one took the place of comes back, unless another tip took this one's place.
    if (reason !== "replaced") campTour.resume();
}

// A tip shows once: its button or Escape stores it in the onboarding record. A forced screen writes nothing.
function tipSeen(camp, which) {
    tips = tipStep(tips, { type: "closed", reason: "seen" });
    if (camp.forced) return;
    const seen = Object.assign({}, camp.readOnboarding().leaderTips);
    seen[which] = true;
    camp.updateOnboarding({ leaderTips: seen });
}

// A forced screen's tip, once its line is drawn: tried every 0.2 s for 4 s.
function showSampleTip(sample) {
    let tries = 0;
    const attempt = () => {
        if (env.Popover.IsOpen(TIPS[sample.tip].id) || tries >= 20) return;
        tries += 1;
        openTip(sample.tip, sample.name);
        task.delay(0.2, attempt);
    };
    task.defer(attempt);
}

// Live, the hand-off tip shows once, under the first real hand-off, while the leader's session is in front. A
// hand-off runs a member's session under the leader's, and that session's changes show the tip with no read. The
// leader's messages are read for one only as the leader's session comes to the front and as a turn of it ends.
// The draft tip waits for a member's finished work to be in Home, which nothing reports yet, so it shows on the
// forced screen only.
//
// The read of the leader's messages for it, as one state and one step function:
//   { phase: "idle" }      no read is out
//   { phase: "reading" }   a read is out
//   { phase: "again" }     a read is out and another look was asked for meanwhile: one more read follows it
let read = { phase: "idle" };

function readStep(state, event) {
    if (event.type === "look") return state.phase === "idle" ? { phase: "reading" } : { phase: "again" };
    if (event.type === "done") return state.phase === "again" ? { phase: "reading" } : { phase: "idle" };
    return state;
}

function checkHandoff(camp) {
    if (handoffWanted(camp)) readEvent(camp, { type: "look" });
}

// A member's session under the leader's changed: the member it runs as was handed work.
function handedOff(camp, session) {
    const name = memberName(memberOfAgent(session.agent));
    if (name && handoffWanted(camp)) openTip("handoff", name);
}

function handoffWanted(camp) {
    return tips.phase === "idle" && !seenTips(camp).handoff && leaderInFront();
}

// Steps the read and starts one each time the state enters "reading".
function readEvent(camp, event) {
    const before = read;
    read = readStep(read, event);
    if (read.phase !== "reading" || before.phase === "reading") return;
    handoffNameAsync().then((name) => {
        if (name && handoffWanted(camp)) openTip("handoff", name);
        readEvent(camp, { type: "done" });
    }, (err) => {
        console.warn(`camp leader: the leader's messages were not read: ${err && err.message ? err.message : err}`);
        readEvent(camp, { type: "done" });
    });
}

function seenTips(camp) {
    return camp.readOnboarding().leaderTips || {};
}

function leaderInFront() {
    const route = env.App.Route();
    return Boolean(env.marked && route && route.kind === "session" && route.sessionId === env.marked);
}

// The member the newest hand-off in the leader's last 8 messages went to, by name, or "". A hand-off is a
// subagent call to one of the camp team's agents.
async function handoffNameAsync() {
    const res = await env.Server.RequestAsync("GET", `/api/session/${env.Server.EncodeUri(env.marked)}/message?limit=8&order=desc`, null, LOCAL);
    const messages = res && res.ok && res.json && Array.isArray(res.json.data) ? res.json.data : [];
    return memberName(messages
        .flatMap((message) => (message && message.type === "assistant" && Array.isArray(message.content) ? message.content : []))
        .map(memberOfCall)
        .find((member) => member !== "") || "");
}

function memberOfCall(part) {
    if (!part || part.type !== "tool" || (part.name !== "subagent" && part.name !== "task")) return "";
    const input = part.state && part.state.input ? part.state.input : {};
    return memberOfAgent(input.agent || input.subagent_type);
}

// The member id a camp team agent names ("camp-team-<member id>", maybe with "--<face>" after it), or "".
function memberOfAgent(agent) {
    const text = String(agent || "");
    const member = env.roster.team().members.find((value) => campTeam.agentId(value) === text);
    return member ? member.id : "";
}

// A member's name on the camp team (or the preset's), or "".
function memberName(id) {
    if (!id) return "";
    const member = env.roster.team().members.find((m) => m.id === id);
    return member && typeof member.name === "string" ? member.name : "";
}

// ── The leader's turns ───────────────────────────────────────────────────────────────────────────────────────

// The leader's turn as this window sees it, as one state and one step function. The leader's messages are read
// when a turn ends, not on its streamed changes: for a hand-off, and for why it failed when it answered this
// window's message. The app counts a member's work under the leader's session as the leader's turn.
//   { phase: "quiet" }             no turn is running
//   { phase: "asked" }             this window sent a message with a model that runs, and its turn hasn't begun
//   { phase: "running", asked }    a turn is running; `asked` when it answers that message
// Events: { type: "sent", usable } and { type: "status", status }. The step answers the next state and what to
// run: "noModel" (the line about no model), "failure" (read why the turn failed) and "handoff" (look for one).
let turn = { phase: "quiet" };

const RUNNING = ["busy", "waiting-permission", "waiting-question"];

function turnStep(state, event) {
    if (event.type === "sent") {
        if (!event.usable) return { next: state, run: ["noModel"] };
        return { next: state.phase === "running" ? { phase: "running", asked: true } : { phase: "asked" }, run: [] };
    }
    if (RUNNING.includes(event.status)) return { next: state.phase === "running" ? state : { phase: "running", asked: state.phase === "asked" }, run: [] };
    // A turn ends when it stops running. The status stays "error" from a failed turn until the next one runs,
    // so before this window's message runs an error is the last turn's. (The server tries a model it can't
    // reach again for a while, so such a turn is seen running.)
    if (state.phase !== "running") return { next: state, run: [] };
    return { next: { phase: "quiet" }, run: state.asked && event.status === "error" ? ["failure", "handoff"] : ["handoff"] };
}

// Steps the turn and runs what the step asks for.
function turnEvent(camp, event) {
    const step = turnStep(turn, event);
    turn = step.next;
    step.run.forEach((what) => {
        if (what === "noModel") cannotAnswer(say("noModel"));
        if (what === "failure") readFailure();
        if (what === "handoff") checkHandoff(camp);
    });
}

// A message to the camp leader, from this window's composer.
function sent(camp, event) {
    if (!event || !env.marked || event.sessionId !== env.marked) return;
    const usable = camp.models.usable();
    turnEvent(camp, { type: "sent", usable: Boolean(usable) && !camp.models.cannotRun(usable.providerId, usable.modelId) });
}

// A message whose model's platform can't be reached gets one line and the way to fix it (Platforms). A limit,
// credits and other failures have lines of their own. The session's newest messages say why it failed.
const UNREACHABLE = ["provider.transport", "provider.timeout"];

function readFailure() {
    task.spawn(async () => {
        const res = await env.Server.RequestAsync("GET", `/api/session/${env.Server.EncodeUri(env.marked)}/message?limit=2&order=desc`, null, LOCAL);
        const failure = (res && res.ok && res.json && Array.isArray(res.json.data) ? res.json.data : []).find((m) => m && m.error);
        if (failure && UNREACHABLE.includes(failure.error.type)) cannotAnswer(say("noAnswer"));
    });
}

function cannotAnswer(line) {
    env.Toast.Show({ title: line, variant: "error", duration: 10, actions: [{ label: say("openPlatforms"), run: () => env.Layout.OpenSettings("providers") }] });
}

// ── Start ────────────────────────────────────────────────────────────────────────────────────────────────────

function install(camp) {
    const ctx = camp.ctx;
    kit.init(ctx);
    env = {
        epoch: 0,
        disposed: false,
        App: ctx.GetService("App"),
        Composer: ctx.GetService("Composer"),
        Commands: ctx.GetService("Commands"),
        I18n: ctx.GetService("I18n"),
        scene: require("./camp_leader_scene").create(ctx),
        Layout: ctx.GetService("Layout"),
        Popover: ctx.GetService("Popover"),
        Server: ctx.GetService("Server"),
        Sessions: ctx.GetService("Sessions"),
        Tabs: ctx.GetService("Tabs"),
        Toast: ctx.GetService("Toast"),
        onboarding: ctx.GetService("Store").Value("onboarding", {}),
        team: ctx.GetService("Store").Value("camp", campTeam.DEFAULT_TEAM),
        leaders: ctx.GetService("Store").Value("camp-leaders", {}),
        roster: camp.team.roster,
        // The session this window last marked as the leader's.
        marked: "",
        // Where the window opened, or where `failed` last moved it, as `routeKey` writes it (see `movedOn`).
        landing: "",
    };
    // Pending requests live in the plugin instance for one directory. Rivet
    // and the leader must use that same instance for both calls and replies.
    camp.leaderDirectory = (scope, id) => {
        const root = env.root;
        if (!root || env.disposed || !env.Server.IsLive() || root.epoch !== env.epoch ||
            root.scope !== scope || root.id !== id || scope !== camp.team.roster.scope() || env.leaders.Get()[scope] !== id) return "";
        return root.directory;
    };
    env.Server.OnEvent("rpc.camp-leader.refresh").Connect((event) => {
        if (event.serverId && event.serverId !== "local") return;
        task.spawn(() => publishRosterAsync(camp, event.data));
    });
    ctx.AddSlot({ id: "leader-meet", at: "session.empty", render: (view, props) => meetBlock(view, camp, props) });
    Object.keys(TIPS).forEach((which) => {
        ctx.AddPopover({
            id: TIPS[which].id,
            title: say("tip"),
            width: 264,
            render: (view, props) => tipBody(view, camp, which, props && props.data && props.data.name ? String(props.data.name) : ""),
            onClose: (reason) => tipClosed(camp, which, reason),
        });
    });
    if (camp.forced) {
        const sample = SAMPLE[camp.forced.name];
        if (sample && sample.tip) showSampleTip(sample);
        return;
    }

    require("./camp_dispatch").install(camp);
    require("./camp_decision").install(camp);
    require("./camp_jobs").install(camp);
    // The window has restored its tabs by now: the route it opened on.
    env.landing = routeKey(env.App.Route());
    // The leader made in another window is marked in this one too.
    env.onboarding.Changed.Connect(() => {
        const id = camp.readOnboarding().leaderSessionId;
        if (id && id !== env.marked) mark(camp, id);
    });
    // Every way to the page "leader" (the landing, a restart, any caller) ends on the leader's session.
    camp.pages.changed.Connect(() => {
        const route = env.App.Route();
        if (route && route.kind === "page" && camp.pages.currentPage() === "leader" && camp.readOnboarding().stage === "done") openLeader(camp);
    });
    // The hand-off tip: looked for as the window moves, as a member's session under the leader's changes and as
    // each of the leader's turns ends.
    env.App.RouteChanged.Connect(() => {
        tips = tipStep(tips, { type: "moved" });
        checkHandoff(camp);
    });
    env.Sessions.Changed.Connect((session) => {
        if (!session || !env.marked) return;
        if (session.id === env.marked) {
            turnEvent(camp, { type: "status", status: session.status || (session.busy ? "busy" : "idle") });
            return;
        }
        // The signal's record carries no parent or agent, so the whole one is read, and only while the tip is wanted.
        if (!handoffWanted(camp)) return;
        const full = env.Sessions.Get(session.id);
        if (full && full.parentId === env.marked) handedOff(camp, full);
    });
    env.Composer.Submitted.Connect((event) => sent(camp, event));
    // A stored UI owner is not proof of an active agent or RPC binding. Revalidate
    // after every reconnect, including profiles created before the leader bridge.
    env.Server.Connected.Connect((up) => {
        env.epoch += 1;
        if (up && camp.readOnboarding().stage === "done") openLeader(camp, true, true);
    });
    env.priorPresets = typeof campTeam.starterPresetIds === "function" ? campTeam.starterPresetIds(env.roster.team().members) : [];
    const ensureStarterTeam = (seed) => {
        if (camp.readOnboarding().stage !== "done" || typeof campTeam.normalize !== "function" || typeof campTeam.addReadyTeam !== "function") return;
        const currentTeam = campTeam.normalize(env.roster.team());
        if (currentTeam.stage === "new" && currentTeam.members.length === 0) {
            campTeam.addReadyTeam(camp, seed);
        }
    };
    env.roster.changed.Connect(() => {
        const currentTeam = typeof campTeam.normalize === "function" ? campTeam.normalize(env.roster.team()) : env.roster.team();
        if (currentTeam && Array.isArray(currentTeam.members) && currentTeam.members.length > 0 && typeof campTeam.starterPresetIds === "function") {
            env.priorPresets = campTeam.starterPresetIds(currentTeam.members);
        }
        const scope = env.roster.scope();
        if (scope === env.scope) return;
        env.scope = scope;
        env.epoch += 1;
        if (camp.readOnboarding().stage === "done") {
            openLeader(camp, true, true);
            ensureStarterTeam(env.priorPresets);
        }
    });
    env.scope = env.roster.scope();
    ctx.Disposing.Connect(() => { env.disposed = true; env.epoch += 1; });

    const onboarding = camp.readOnboarding();
    if (onboarding.stage !== "done") return;
    task.defer(() => ensureStarterTeam(env.priorPresets));
    if (onboarding.leaderSessionId) {
        mark(camp, onboarding.leaderSessionId);
        task.defer(() => openLeader(camp, true, true));
    }
    // A profile that finished set-up and has no leader yet gets one now, and the window opens on it unless the
    // person has moved it in the meantime.
    else task.defer(() => openLeader(camp, true));
}

module.exports = { draw, install, openLeader, leaderRoster };

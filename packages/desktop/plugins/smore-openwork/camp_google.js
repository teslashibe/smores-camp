const kit = require("./kit");

const WORDS = {
    "needs.label": "Guide, connect Google",
    "needs.title": "Connect Google to {{name}}",
    "needs.body": "Camp requests read and write access to Gmail, Calendar, Drive, Docs, Sheets and Contacts. {{name}}’s proactive checks are read-only. You approve each email on your Mac before it’s sent.",
    "needs.quiet": "Later",
    "needs.main": "Connect Google",
    "ready.label": "Guide, try {{name}}",
    "ready.title": "{{name}} is ready",
    "ready.body": "Try asking what needs you today",
    "ready.quiet": "Not now",
    "ready.main": "Try it",
    ask: "What needs me today?",
    connectCommand: "Connect Google for {{name}}",
    alreadyConnected: "Google is connected for {{name}}",
    checkCommand: "Check Gmail, Calendar and Drive for {{name}}",
    testCommand: "Send a test email to myself",
    sent: "Gmail sent the test message to your connected account",
    cancelled: "Email cancelled",
    uncertain: "Delivery unconfirmed. Check Sent in Gmail before trying again.",
    checkFailed: "Couldn’t check Google access. Reconnect Google and try again.",
    noClient: "Open Camp Staging with its Google desktop client",
    denied: "Google access wasn’t granted for all requested features",
    busy: "Finish connecting Google in the other Camp window",
    offline: "Scout needs the local Camp service. Reconnect and try again.",
    failed: "Google didn’t connect. Check your connection and try again.",
    noFill: "Couldn’t put the question in the box, so it’s ready for yours",
};

const SCOUT = "Scout";

const SAMPLES = {
    google: "off",
    "google-waiting": "waiting",
    "google-done": "ready",
};

const TIP_OF = { off: "needs", waiting: "", ready: "ready" };

const TIPS = {
    needs: {
        id: "google-needs",
        place: { anchorKey: "leader-card-scout-action", side: "bottom", align: "center", offset: -0.5, gap: 23.2 },
    },
    ready: {
        id: "google-ready",
        place: { nativeKey: "composer", side: "top", align: "start", offset: 12, gap: 10 },
    },
};

const SHOWN = "shown";

const RETRY = 0.25;
const RETRIES = 16;
const SETTLE = 1.5;

let env = null;

let guide = { phase: "idle", shown: false };

const run = { timer: null, conns: [] };

function draw() {
    return null;
}

function install(camp) {
    const App = camp.ctx.GetService("App");
    if (App.Platform !== "macos" || App.Channel !== "dev" || (!camp.forced && !camp.ctx.GetService("Server").CanWrite())) {
        camp.state.google = "unavailable";
        return;
    }
    const forced = camp.forced && camp.forced.module === "camp_google" ? camp.forced.name : "";
    camp.state.google = SAMPLES[forced] || "off";
    kit.init(camp.ctx);
    env = {
        camp,
        App,
        Server: camp.ctx.GetService("Server"),
        Process: camp.ctx.GetService("Process"),
        Popover: camp.ctx.GetService("Popover"),
        Toast: camp.ctx.GetService("Toast"),
        Composer: camp.ctx.GetService("Composer"),
        I18n: camp.ctx.GetService("I18n"),
        Sessions: camp.ctx.GetService("Sessions"),
        Store: camp.ctx.GetService("Store"),
    };
    camp.googleAccess = require("./camp_google_access").install(camp);
    addTip(camp, "needs", () => connect(camp));
    addTip(camp, "ready", () => tryIt());
    listen(camp);
    installGoogle(camp);
    task.defer(() => dispatch({ type: "check" }));
}

const SERVER_NAME = "camp-scout-google";
let attempt = null;
let generation = 0;
let justConnected = false;
let mounted = "";

function folder() {
    const member = scoutOf(env.camp);
    return member && member.dir && env.Server.IsLocal() && env.Server.IsLive() && env.Server.CanWrite() ? member.dir : "";
}

function show(state) {
    if (env.camp.state.google === state) return;
    env.camp.state.google = state;
    env.camp.changed.Fire();
    dispatch({ type: "check" });
}

async function status(directory) {
    const res = await env.Server.RequestAsync("GET", "local:/api/mcp", null, { directory, timeout: 10 });
    if (!res.ok || !res.json || !Array.isArray(res.json.data)) return "failed";
    const row = res.json.data.find((m) => m.name === SERVER_NAME);
    return row && row.status ? row.status.status : "absent";
}

async function attach(directory, current, manual) {
    const member = scoutOf(env.camp);
    if (!member) return false;
    const local = await env.camp.googleAccess.connection(member);
    if (!local || !current()) return false;
    const before = await status(directory);
    if (!current() || (!manual && before === "disabled")) return false;
    const path = "local:/api/experimental/mcp/" + SERVER_NAME;
    const config = { type: "local", protocol: "legacy", command: local.command, environment: local.environment };
    const added = await env.Server.RequestAsync("PUT", path, { config }, { directory, timeout: 20 });
    if (!added.ok || !current()) return false;
    for (let i = 0; i < 32 && current(); i++) {
        const state = await status(directory);
        if (state === "connected") return true;
        if (state !== "pending" && state !== "absent") break;
        await task.wait(0.25);
    }
    return false;
}

function restore() {
    if (attempt) return;
    const dir = folder();
    if (mounted === dir) return;
    mounted = dir;
    const ticket = ++generation;
    if (!dir) return show("off");
    const current = () => ticket === generation && dir === folder();
    task.spawn(async () => {
        let ready = false;
        try {
            ready = await attach(dir, current, false);
        } finally {
            if (current()) show(ready ? "ready" : "off");
        }
    });
}

function installGoogle(camp) {
    if (camp.forced) return;
    camp.ctx.AddCommand({
        id: "connect-google",
        title: word("connectCommand"),
        section: "general",
        slash: { name: "google", description: word("connectCommand") },
        enabled: () => Boolean(scoutOf(camp)),
        run() {
            if (attempt) return openAgain();
            if (camp.state.google === "ready") return env.Toast.Info(word("alreadyConnected"));
            connect(camp);
        },
    });
    for (const [name, title, action] of [["google-check", "checkCommand", "check"], ["google-test", "testCommand", "test-email"]]) {
        camp.ctx.AddCommand({
            id: name,
            title: word(title),
            section: "general",
            slash: { name, description: word(title) },
            enabled: () => camp.state.google === "ready" && Boolean(folder()),
            run() {
                if (camp.state.google !== "ready" || !folder()) return;
                task.spawn(async () => {
                    const result = await env.Process.RunAsync({ program: "openwork-google", args: [action], timeout: 125 });
                    if (!result.ok) {
                        const message = result.code === 6 ? "cancelled" : action === "test-email" ? "uncertain" : "checkFailed";
                        return env.Toast.Info(word(message));
                    }
                    env.Toast.Info(action === "check" ? result.stdout.trim() : word("sent"));
                });
            },
        });
    }
    camp.googleAccess.changed.Connect(() => { mounted = null; task.defer(restore); });
    env.Server.Connected.Connect(() => {
        mounted = null;
        task.defer(restore);
    });
    if (camp.team && camp.team.changed) camp.team.changed.Connect(() => task.defer(restore));
    env.Server.OnEvent("mcp.status.changed").Connect(() => {
        if (attempt || camp.state.google !== "ready") return;
        const dir = folder();
        const ticket = generation;
        task.spawn(async () => {
            const member = scoutOf(camp);
            const access = member && await camp.googleAccess.status(member);
            const connected = access && access.ready && dir && (await status(dir)) === "connected";
            if (ticket === generation && !connected) show("off");
        });
    });
    task.defer(restore);
}

function connect(camp) {
    if (camp.forced || camp.state.google === "unavailable") return;
    if (attempt) return;
    const dir = folder();
    if (!dir) return env.Toast.Info(word("offline"));
    const ticket = ++generation;
    const owner = scoutOf(camp);
    const scope = camp.team.roster.scope();
    const current = () => ticket === generation && dir === folder() && camp.team.roster.scope() === scope
        && scoutOf(camp)?.id === owner.id && scoutOf(camp)?.sessionId === owner.sessionId;
    const handle = env.Process.Spawn({ program: "openwork-google", args: ["connect"], env: { CAMP_GOOGLE_SCOUT: "1" }, timeout: 190, keepStdin: true });
    let output = "";
    const listener = handle.Output.Connect((stream, text) => {
        if (stream === "stdout") output = (output + text).slice(-1024);
    });
    attempt = handle;
    justConnected = false;
    show("waiting");
    task.spawn(async () => {
        let problem = "failed";
        try {
            const exit = await handle.WaitAsync();
            if (exit.code === 2) problem = "noClient";
            if (exit.code === 3) problem = "denied";
            if (exit.code === 4) problem = "busy";
            if (exit.code === 0 && !exit.killed && !exit.timedOut && current()) {
                const member = scoutOf(camp);
                const configured = member && await camp.googleAccess.configure(member);
                const attached = configured && current() && await attach(dir, current, true);
                if (attached && current()) problem = "";
                else problem = "offline";
            }
        } finally {
            listener.Disconnect();
            attempt = null;
            if (!current()) {
                mounted = null;
                show("off");
                return task.defer(restore);
            }
            if (problem) {
                show("off");
                env.Toast.Info(problem === "denied" ? deniedMessage(output) : word(problem));
            } else {
                justConnected = true;
                stopListening();
                guide = { phase: "idle", shown: false };
                listen(camp);
                show("ready");
                if (camp.scoutRoutines) {
                    try {
                        await camp.scoutRoutines.onConnected(owner, scope);
                    } catch {
                        if (current()) env.Toast.Info("Google connected. Open Scout checks to retry the first brief.");
                    }
                }
            }
        }
    });
}

function deniedMessage(output) {
    const labels = { "gmail.modify": "Gmail", "gmail.send": "Gmail sending", calendar: "Calendar",
        drive: "Drive", documents: "Docs", spreadsheets: "Sheets", contacts: "Contacts", openid: "identity", email: "email address" };
    try {
        const missing = JSON.parse(output).filter((id) => Object.hasOwn(labels, id)).map((id) => labels[id]);
        if (missing.length) return "Google access is missing for " + missing.join(", ") + ". Reconnect and allow these permissions.";
    } catch {}
    return word("denied");
}

function openAgain() {
    if (attempt && attempt.Running()) attempt.Write("reopen\n");
}

function step(s, ev, f) {
    if (s.phase === "done") return { state: s, fx: {} };
    if (ev.type === "quiet" || ev.type === "tried" || (ev.type === "closed" && ev.reason === "escape")) return finish(s, "closed");
    if (f.end === "over" || f.end === "gone" || (f.end === SHOWN && !shownHere(s))) return finish(s, f.end === "gone" ? "gone" : "");
    switch (ev.type) {
        case "closed":
            return closedBy(s, ev.reason, f.want);
        case "answer":
            return answered(s, ev.ok);
        case "settle":
            return settled(s, f.up);
        default:
            return checked(ev.type === "route" && s.phase === "yielded" ? { phase: "idle", shown: s.shown } : s, ev.type, f.want);
    }
}

function dispatch(ev) {
    let next = ev;
    while (next) {
        const out = step(guide, next, facts());
        guide = out.state;
        next = perform(out.fx);
    }
}

function facts() {
    const camp = env.camp;
    const held = shownTip(guide);
    const up = Boolean(held) && env.Popover.IsOpen(TIPS[held].id);
    const tip = TIP_OF[camp.state.google] || "";
    if (camp.forced) {
        if (camp.forced.module !== "camp_google" || !tip) return { want: "", end: "over", up };
        return { want: menuOpen() ? "" : tip, end: "", up };
    }
    const st = camp.readOnboarding();
    if (justConnected && tip === "ready") {
        const route = env.App.Route();
        const here = route && route.kind === "session" && route.sessionId === st.leaderSessionId;
        return { want: here && !menuOpen() ? "ready" : "", end: here ? "" : "over", up };
    }
    const mark = st.googleGuide || "";
    if ((mark && mark !== SHOWN) || tip !== "needs") return { want: "", end: "over", up };
    if (st.stage === "done" && !st.tour && !st.setupFinish) return { want: "", end: "over", up };
    const leader = st.leaderSessionId ? env.Sessions.Get(st.leaderSessionId) : null;
    if (leader && leader.messages > 0) return { want: "", end: "gone", up };
    const route = env.App.Route();
    const onLeader = Boolean(route) && route.kind === "session" && route.sessionId === st.leaderSessionId;
    const wanted = st.tour === "done" && Boolean(st.leaderSessionId) && onLeader && Boolean(scoutOf(camp)) && !menuOpen();
    return { want: wanted ? "needs" : "", end: mark ? SHOWN : "", up };
}

function perform(fx) {
    if (fx.close) closeTip(fx.close);
    if (fx.mark) storeMark(fx.mark);
    if (fx.timer !== undefined) arm(fx.timer);
    if (fx.stop) stopListening();
    if (!fx.open) return null;
    const spec = Object.assign({ id: TIPS[fx.open].id, surface: "tip" }, TIPS[fx.open].place);
    return { type: "answer", ok: Boolean(env.Popover.Open(spec)) };
}

function finish(s, mark) {
    return { state: { phase: "done" }, fx: { close: shownTip(s), timer: null, mark, stop: true } };
}

function closedBy(s, reason, want) {
    if (s.phase !== "open" && s.phase !== "opening") return { state: s, fx: {} };
    if (reason === "replaced") return { state: { phase: "yielded", shown: shownHere(s) }, fx: { timer: null } };
    if (!want) return { state: { phase: "idle", shown: shownHere(s) }, fx: { timer: null } };
    return askLater({ phase: "seeking", tip: s.tip, shown: shownHere(s), attempt: s.phase === "opening" ? s.attempt : 0 });
}

function answered(s, ok) {
    if (s.phase !== "seeking") return { state: s, fx: {} };
    if (ok) return { state: { phase: "opening", tip: s.tip, shown: s.shown, attempt: s.attempt }, fx: { timer: { after: SETTLE, event: "settle" } } };
    return askLater(s);
}

function settled(s, up) {
    if (s.phase !== "opening") return { state: s, fx: {} };
    if (up) return { state: { phase: "open", tip: s.tip }, fx: { mark: s.shown ? "" : SHOWN } };
    return askLater({ phase: "seeking", tip: s.tip, shown: s.shown, attempt: s.attempt });
}

function checked(s, type, want) {
    if (s.phase === "yielded") return { state: s, fx: {} };
    if (s.phase === "open" || s.phase === "opening") {
        if (want === s.tip) return { state: s, fx: {} };
        return { state: { phase: "idle", shown: shownHere(s) }, fx: { close: s.tip, timer: null } };
    }
    if (!want) return { state: { phase: "idle", shown: s.shown }, fx: { timer: null } };
    const attempt = type === "retry" && s.phase === "seeking" ? s.attempt + 1 : 1;
    return { state: { phase: "seeking", tip: want, shown: s.shown, attempt }, fx: { open: want } };
}

function askLater(s) {
    if (s.attempt < RETRIES) return { state: s, fx: { timer: { after: RETRY, event: "retry" } } };
    return { state: { phase: "idle", shown: s.shown }, fx: { timer: null } };
}

function shownTip(s) {
    return s.phase === "open" || s.phase === "opening" ? s.tip : "";
}

function shownHere(s) {
    return s.phase === "open" || Boolean(s.shown);
}

function listen(camp) {
    const soon = (type) => () => task.defer(() => dispatch({ type }));
    hook(env.App.RouteChanged, soon("route"));
    hook(env.Store.Value("onboarding", {}).Changed, soon("check"));
    hook(camp.team && camp.team.changed, soon("check"));
    hook(env.Composer.PickerChanged, soon("check"));
    if (!camp.forced) {
        hook(env.Sessions.Changed, (session) => {
            if (session && session.id === camp.readOnboarding().leaderSessionId) task.defer(() => dispatch({ type: "check" }));
        });
    }
}

function hook(signal, callback) {
    if (signal && typeof signal.Connect === "function") run.conns.push(signal.Connect(callback));
}

function stopListening() {
    for (const conn of run.conns) conn.Disconnect();
    run.conns.length = 0;
}

function arm(timer) {
    if (run.timer) task.cancel(run.timer);
    run.timer = timer
        ? task.delay(timer.after, () => {
              run.timer = null;
              dispatch({ type: timer.event });
          })
        : null;
}

function closeTip(tip) {
    const id = TIPS[tip].id;
    if (env.Popover.IsOpen(id)) env.Popover.Close(id);
}

function storeMark(mark) {
    const camp = env.camp;
    if (camp.forced) return;
    const now = camp.readOnboarding().googleGuide;
    if (now && !(now === SHOWN && mark === "closed")) return;
    camp.updateOnboarding({ googleGuide: mark });
}

function menuOpen() {
    return Boolean(env.Composer.Picker());
}

function scoutOf(camp) {
    const members = camp.team ? camp.team.read().members : [];
    return members.find((m) => m.preset === "scout" || m.id === "scout") || null;
}

function scoutName() {
    const scout = env && !env.camp.forced ? scoutOf(env.camp) : null;
    return (scout && String(scout.name || "").trim()) || SCOUT;
}

function tryIt() {
    dispatch({ type: "tried" });
    const empty = env.Composer.Active() && !String(env.Composer.Text() || "").trim();
    if (empty) env.Composer.SetText(word("ask"));
    if (!empty) env.Toast.Info(word("noFill"));
    env.Composer.Focus();
}

function addTip(camp, name, main) {
    const id = TIPS[name].id;
    camp.ctx.AddPopover({
        id,
        title: word(`${name}.label`),
        render(view) {
            kit.begin(view);
            return kit.tip({
                frame: false,
                key: `${id}-inside`,
                title: word(`${name}.title`),
                body: word(`${name}.body`),
                actions: [
                    kit.button({ key: `${id}-quiet`, text: word(`${name}.quiet`), variant: "ghost", size: "sm", onDark: true, shrink: true, onPress: view.Handler(() => dispatch({ type: "quiet" })) }),
                    kit.button({ key: `${id}-main`, text: word(`${name}.main`), variant: "primary", size: "sm", shrink: true, onPress: view.Handler(main) }),
                ],
            });
        },
        onClose(reason) {
            dispatch({ type: "closed", reason });
        },
    });
}

function word(key) {
    const name = scoutName();
    const id = `google.${key}`;
    if (env && env.I18n.Has(id)) return env.I18n.T(id, { name });
    return WORDS[key].replace("{{name}}", name);
}

module.exports = { draw, install, connect, openAgain };

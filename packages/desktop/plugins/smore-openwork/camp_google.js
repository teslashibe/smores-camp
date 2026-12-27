// Connecting Google for Scout: boards DesktopGoogle, DesktopGoogleWaiting and DesktopGoogleDone.
//
// This module owns two things.
//   camp.state.google  "unavailable", "off", "waiting" or "ready": the state Scout's card on the camp leader's page is
//                      drawn from (camp_leader.js draws the card; absent reads as "off"). Only this module
//                      writes it. Samples use fixed states. Live readiness requires both a Google
//                      grant and a connected local server in Scout’s workspace.
//   the guide's two tips, opened with Popover.Open as tips. The host draws the dark frame and the
//   pointer; the render here draws only the inside.
//     google-needs  "Scout needs Google", under the Connect Google button on Scout's card (element key
//                   `leader-card-scout-action`). Live it starts once, on the camp leader's page, after the
//                   tour, while Scout is on the team and that page has no message yet.
//     google-ready  "Scout is ready", above the composer. Shown after an interactive connection.
//
// Exports `draw`, which returns null on every call (a tip opens from `install` and from the guide's own
// state, never from a draw), `install(camp)`, `connect(camp)` and `openAgain(camp)`. Scout's card calls
// the last two, and the first tip's Connect Google calls `connect`.
//
// Live, the guide keeps one stored mark of its own, `googleGuide` in the onboarding record:
//   "shown"   the tip has been on screen in a window, so the guide does not start again
//   "closed"  the person closed it with Later or Escape, so it ends in every window
//   "gone"    the camp leader's session got a message before the tip was shown. Scout's card is drawn
//             only while that session is empty, so the tip can never have its target: it never starts
// Once the guide is over in a window, it listens to nothing and sets no timer.

const kit = require("./kit");

// The guide's own words. A key the plugin's catalog holds as `google.<key>` wins over the text here,
// and `{{name}}` is Scout's name on the team. No word here names a platform, so there is no table of
// platform words.
const WORDS = {
    "needs.label": "Guide, connect Google",
    "needs.title": "Connect Google to {{name}}",
    "needs.body": "{{name}} can read Gmail, Calendar and Drive, and send email after you approve each message",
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

// Scout's name in the words on a forced screen, as the boards print it, and live when the team gives none.
const SCOUT = "Scout";

// The state each forced screen's board draws Scout's card in, keyed by the screen's name.
const SAMPLES = {
    google: "off",
    "google-waiting": "waiting",
    "google-done": "ready",
};

// The tip each state of the card shows: none while it waits.
const TIP_OF = { off: "needs", waiting: "", ready: "ready" };

// The two tips, in the tip form of Popover.Open.
const TIPS = {
    needs: {
        id: "google-needs",
        // Under the middle of Scout's button, where the board puts it: the tip at [647, 638] for the
        // button at [515, 582.8, 317, 32]. The host starts a centred tip 26 left of the target's middle
        // and rounds, so -0.5 keeps it off the half point it would round up from. The gap is the board's,
        // measured from the button: the pointer meets the card's lower edge, 15 under the button.
        place: { anchorKey: "leader-card-scout-action", side: "bottom", align: "center", offset: -0.5, gap: 23.2 },
    },
    ready: {
        id: "google-ready",
        // Above the composer, 12 in from its left edge: the board's tip at [297, 655] over [285, 773].
        place: { nativeKey: "composer", side: "top", align: "start", offset: 12, gap: 10 },
    },
};

const SHOWN = "shown";

// A target that is not on screen yet is asked for again every RETRY seconds, RETRIES times in all from
// the event that started the asking; after that the guide waits for the next event. A tip counts as
// shown once it is still up SETTLE seconds after the host took it.
const RETRY = 0.25;
const RETRIES = 16;
const SETTLE = 1.5;

// This window's services and its camp, from `install`.
let env = null;

// The guide in this window, changed only by `step`. Its phases:
//   idle     nothing is wanted now; it waits for an event
//   seeking  it wants `tip`, whose target was not on screen at the last ask, and asks again when the
//            retry timer fires
//   opening  the host took `tip`; it counts as shown if it is still up when the settle timer fires (a
//            target asked about for the first time can still turn out to be missing)
//   open     `tip` is on screen
//   yielded  another tip of the plugin took its place; it is asked for again only after the route
//            changes, so that two guides do not take turns
//   done     over in this window
// `shown` says this window has had the tip on screen; `attempt` counts the asks since the event that
// started them.
let guide = { phase: "idle", shown: false };

// What `dispatch` keeps to carry out effects: the one pending timer and the signal connections.
const run = { timer: null, conns: [] };

function draw() {
    return null;
}

function install(camp) {
    // The matching helper is packaged only in Mac staging. Release builds never
    // restore a grant, install the command, or start the onboarding guide.
    const App = camp.ctx.GetService("App");
    // A read-only window has no writable roster. Publishing it as an empty
    // roster would revoke the active workspace's assignments on disk.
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
    // The first look waits until every module has started, so the page it looks for can be drawn.
    task.defer(() => dispatch({ type: "check" }));
}

// The app owns the browser flow. The local service only sees the signed
// helper's stdio command, scoped to Scout's folder for this service lifetime.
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
    // The welcome cards disappear after the first message. Keep the same
    // connect action available from the command palette and any chat.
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
    const current = () => ticket === generation && dir === folder();
    const handle = env.Process.Spawn({ program: "openwork-google", args: ["connect"], timeout: 190, keepStdin: true });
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
            if (exit.code === 0 && current()) {
                const member = scoutOf(camp);
                const configured = member && await camp.googleAccess.configure(member);
                const attached = configured && await attach(dir, current, true);
                if (attached && current()) problem = "";
                else problem = "offline";
            }
        } finally {
            attempt = null;
            if (!current()) {
                mounted = null;
                show("off");
                return task.defer(restore);
            }
            if (problem) {
                show("off");
                env.Toast.Info(word(problem));
            } else {
                justConnected = true;
                stopListening();
                guide = { phase: "idle", shown: false };
                listen(camp);
                show("ready");
                if (guide.phase === "done") env.Toast.Info(word("alreadyConnected"));
            }
        }
    });
}

function openAgain() {
    if (attempt && attempt.Running()) attempt.Write("reopen\n");
}

// ── The guide ──────────────────────────────────────────────────────────────────────────────────
//
// `step(state, event, facts)` is the one transition. It returns the next state and the effects for
// `dispatch` to carry out: `open` and `close` (a tip), `timer` ({ after, event } to set one, null for
// none, left out to keep the one set), `mark` (the stored mark) and `stop` (listen to nothing more).
// Events: check (something the guide reads may have changed), route (the window moved), retry and
// settle (their timers), answer (what Popover.Open said), closed (the host closed the tip: escape,
// target or replaced), quiet (Later or Not now) and tried (Try it).
function step(s, ev, f) {
    if (s.phase === "done") return { state: s, fx: {} };
    // The person's own close ends the guide: Later, Not now, Escape and Try it.
    if (ev.type === "quiet" || ev.type === "tried" || (ev.type === "closed" && ev.reason === "escape")) return finish(s, "closed");
    // So does what it reads: a close in another window, a target gone for good, or a guide another
    // window showed before this one did.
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

// Carries out `step` for one event and for the answer its ask gets.
function dispatch(ev) {
    let next = ev;
    while (next) {
        const out = step(guide, next, facts());
        guide = out.state;
        next = perform(out.fx);
    }
}

// What the guide reads, fresh for each event:
//   want  the tip it wants on screen now ("needs" or "ready"), or "" for none now
//   end   "" (nothing ends it), "shown" (shown already, in this window or another), "over" (closed by
//         the person, set up before this build, or not this screen) or "gone" (live: the leader's
//         session has a message)
//   up    whether the host shows the tip the guide holds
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
    // A profile that finished set-up before this build has no tour, so the guide never starts there.
    if (st.stage === "done" && !st.tour && !st.setupFinish) return { want: "", end: "over", up };
    const leader = st.leaderSessionId ? env.Sessions.Get(st.leaderSessionId) : null;
    if (leader && leader.messages > 0) return { want: "", end: "gone", up };
    const route = env.App.Route();
    const onLeader = Boolean(route) && route.kind === "session" && route.sessionId === st.leaderSessionId;
    const wanted = st.tour === "done" && Boolean(st.leaderSessionId) && onLeader && Boolean(scoutOf(camp)) && !menuOpen();
    return { want: wanted ? "needs" : "", end: mark ? SHOWN : "", up };
}

// Runs one step's effects, and answers the event that Popover.Open's answer makes when it asked.
function perform(fx) {
    if (fx.close) closeTip(fx.close);
    if (fx.mark) storeMark(fx.mark);
    if (fx.timer !== undefined) arm(fx.timer);
    if (fx.stop) stopListening();
    if (!fx.open) return null;
    const spec = Object.assign({ id: TIPS[fx.open].id, surface: "tip" }, TIPS[fx.open].place);
    return { type: "answer", ok: Boolean(env.Popover.Open(spec)) };
}

// ── Transitions ────────────────────────────────────────────────────────────────────────────────

// Over in this window: the tip put away, no timer, nothing listened to, and live the mark stored.
function finish(s, mark) {
    return { state: { phase: "done" }, fx: { close: shownTip(s), timer: null, mark, stop: true } };
}

// The host closed the tip for a reason that is not the person's: not seen, so it may come back.
function closedBy(s, reason, want) {
    if (s.phase !== "open" && s.phase !== "opening") return { state: s, fx: {} };
    if (reason === "replaced") return { state: { phase: "yielded", shown: shownHere(s) }, fx: { timer: null } };
    // Its target left the screen: looked for again shortly, while it is still wanted.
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

// check, route or retry: the tip wanted now against the one held.
function checked(s, type, want) {
    if (s.phase === "yielded") return { state: s, fx: {} };
    if (s.phase === "open" || s.phase === "opening") {
        if (want === s.tip) return { state: s, fx: {} };
        // Not wanted now (another page, a composer menu): put away until it is, not seen.
        return { state: { phase: "idle", shown: shownHere(s) }, fx: { close: s.tip, timer: null } };
    }
    if (!want) return { state: { phase: "idle", shown: s.shown }, fx: { timer: null } };
    // A retry goes on with its run of asks; any other event starts a new run.
    const attempt = type === "retry" && s.phase === "seeking" ? s.attempt + 1 : 1;
    return { state: { phase: "seeking", tip: want, shown: s.shown, attempt }, fx: { open: want } };
}

// Asks again after RETRY seconds while the run has asks left, else waits for the next event.
function askLater(s) {
    if (s.attempt < RETRIES) return { state: s, fx: { timer: { after: RETRY, event: "retry" } } };
    return { state: { phase: "idle", shown: s.shown }, fx: { timer: null } };
}

// The tip the host shows, or was asked to show, for this state.
function shownTip(s) {
    return s.phase === "open" || s.phase === "opening" ? s.tip : "";
}

function shownHere(s) {
    return s.phase === "open" || Boolean(s.shown);
}

// ── What the effects and facts touch ───────────────────────────────────────────────────────────

// Each signal the guide follows, while it is not over. Each event runs after the work that fired it,
// so a step never runs inside another (the mark's own store write fires one of these).
function listen(camp) {
    const soon = (type) => () => task.defer(() => dispatch({ type }));
    hook(env.App.RouteChanged, soon("route"));
    // The mark and the tour value, from any window.
    hook(env.Store.Value("onboarding", {}).Changed, soon("check"));
    hook(camp.team && camp.team.changed, soon("check"));
    // A composer menu draws under a tip, so the tip gives way while one is open.
    hook(env.Composer.PickerChanged, soon("check"));
    // Live, the leader's session: its first read says whether Scout's card can show, and its first
    // message ends the guide.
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

// Closing a tip this way does not run its onClose. Popover.Close with an id that is not an open tip
// would close the plugin's ordinary popover, so it is asked first.
function closeTip(tip) {
    const id = TIPS[tip].id;
    if (env.Popover.IsOpen(id)) env.Popover.Close(id);
}

// Live only. Written once, except that "closed" may follow "shown", so that a guide open in another
// window closes too.
function storeMark(mark) {
    const camp = env.camp;
    if (camp.forced) return;
    const now = camp.readOnboarding().googleGuide;
    if (now && !(now === SHOWN && mark === "closed")) return;
    camp.updateOnboarding({ googleGuide: mark });
}

// Whether one of the composer's menus (agent, model, effort, speed, project) is open.
function menuOpen() {
    return Boolean(env.Composer.Picker());
}

// Scout on the team: the ready-made member, under whatever name the person gave it.
function scoutOf(camp) {
    const members = camp.team ? camp.team.read().members : [];
    return members.find((m) => m.preset === "scout" || m.id === "scout") || null;
}

function scoutName() {
    const scout = env && !env.camp.forced ? scoutOf(env.camp) : null;
    return (scout && String(scout.name || "").trim()) || SCOUT;
}

// Try it: the question goes in the composer, which takes the keyboard, and nothing is sent. Words the
// person already typed stay; then, or with no composer to fill, a line says so and it only takes focus.
function tryIt() {
    dispatch({ type: "tried" });
    const empty = env.Composer.Active() && !String(env.Composer.Text() || "").trim();
    if (empty) env.Composer.SetText(word("ask"));
    if (!empty) env.Toast.Info(word("noFill"));
    env.Composer.Focus();
}

// One tip: its inside, its quiet button (Later or Not now, which Escape stands for) and its main button.
// Both buttons may shrink, so that longer words (a translation, a long name) end in an ellipsis inside
// the tip rather than run past its edge; the board's words fit as they are.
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

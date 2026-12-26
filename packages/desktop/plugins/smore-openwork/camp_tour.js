// The first-open tour: boards DesktopWelcome, DesktopWelcomeTeam and DesktopWelcomeHome. Three tips
// in the boards' dark frame, one at a time: "Ask here" above the composer, "Your camp team" beside the
// sidebar's Camp team heading and "Home" beside its Home row. The host draws each tip's frame, pointer
// and shadow beside its target (`Popover.Open` with `surface: "tip"`). This file draws the inside,
// from `kit.tip({ frame: false })`, and keeps how far the tour got.
//
// How far it got is the `tour` value of the onboarding record. Only this file moves it:
//   absent        set-up finished before this build: no tour, and nothing is ever written here
//   "new"         set-up just finished (view_models.js stores it): step 1 shows next
//   "1" "2" "3"   the step that shows. It is kept across restarts, so the tour resumes there
//   "done"        finished or skipped. camp_google.js starts its guide from here
// The tour shows only on the camp leader's page (the open session is the record's `leaderSessionId`)
// and in one window at a time: the first window on that page takes it and keeps it until the tour
// ends or that window closes. A sidebar step whose target is not on screen (the sidebar hidden, nobody
// on the team, a window too small for the sidebar) is skipped, so with neither sidebar target there
// the tour ends as "done" once "Ask here" is seen. "Ask here" waits for the composer instead: every
// camp leader page has one once its session has loaded and the server answers. A tip whose target
// leaves while it shows, or that another tip replaces, is not seen: it shows again once its target is
// back (see the waits below), or on the next visit to the camp leader's page. While a composer picker
// is open no tip shows, because the pickers open over the tips' places and take every press there; the
// tip comes back when the picker closes.
//
// Exports `draw`, `install(camp)` and `resume()`. `draw` is the guide layer over the window
// (`screen.hook` is "guide"): null on every call, since the tips are popovers that `install` opens,
// so the app's own camp leader session shows under them. `resume()` is for a module whose own tip
// took the place of a tour step: call it once that tip has closed.

const kit = require("./kit");
const campTeam = require("./camp_team");

// The tour's words. A key the plugin's catalog holds as `tour.<key>` wins over the text here.
const WORDS = {
    "ask.title": "Ask here",
    "ask.body": "Say what you need in your own words",
    "team.title": "Your camp team",
    "team.body.one": "{{a}} is here from the start, add more with +",
    "team.body.other": "{{a}} and {{b}} are here from the start, add more with +",
    "home.title": "Home",
    "home.body": "Finished work waits for you here",
    count: "{{n}} of {{total}}",
    label: "Tour, {{n}} of {{total}}",
    skip: "Skip",
    next: "Next",
    done: "Done",
};

// The forced screens of the three boards, keyed by screen name: the tour value each one shows and who
// is on its sample team. The rest of each board (the sidebar, the composer and the camp leader's page)
// is drawn by other modules from their own samples.
const FORCED = {
    "tour-leader": { tour: "1", team: ["Scout", "Hoot"] },
    "tour-team": { tour: "2", team: ["Scout", "Hoot"] },
    "tour-home": { tour: "3", team: ["Scout", "Hoot"] },
};

// The three tips in order, each placed as its board draws it: the composer's above it, its leading
// edge 12 in from the composer's and 10 clear of it; the sidebar's two 8 right of the sidebar, with
// the pointer on the middle of their row. `body` "team" is the camp team's own words, which name who
// is on the team. A `patient` step is never skipped: it waits for its target.
const STEPS = [
    { id: "camp-tour-1", place: { nativeKey: "composer", side: "top", align: "start", gap: 10, offset: 12 }, title: "ask.title", body: "ask.body", patient: true },
    { id: "camp-tour-2", place: { anchorKey: "side-team", side: "right", align: "center", gap: 8 }, title: "team.title", body: "team" },
    { id: "camp-tour-3", place: { anchorKey: "side-home", side: "right", align: "center", gap: 8 }, title: "home.title", body: "home.body" },
];

// The step each stored value shows.
const SHOWS = { new: 1, 1: 1, 2: 2, 3: 3 };

// While a step's target is not on screen it is asked for again, first after FIRST seconds and then
// after twice as long each time while the wait is at most LONGEST: a window's first frames can come
// before its sidebar. One still missing after SEEKS asks (three and a half seconds) is missing and its
// step is skipped, unless the step is patient. A target that left while its tip showed is asked for
// the same way, from one second. The last of these asks comes 31 or 31.5 seconds after the first,
// inside the 45 seconds the app gives an unused plugin before it may sleep (COLD_AFTER_SECS in its
// plugin warmth), so a target that stays away stops waking the plugin. The step then rests: it is
// asked for again only on a signal the tour hears while it is unfinished (see `listen`), and each
// one starts the waits again. Nothing tells a plugin that the sidebar came back, so a sidebar step
// whose target left shows again on the next of those signals. Once Popover.Open says yes, whether the
// host drew the tip is looked at every PROBE seconds, PROBES times, before the ask counts as one that
// found no target.
const FIRST = 0.5;
const LONGEST = 16;
const SEEKS = 4;
const PROBE = 0.1;
const PROBES = 20;

// The wait before the next ask, after `asks` asks, or 0 once the waits are over and the step rests.
function backoff(asks) {
    const seconds = FIRST * Math.pow(2, asks);
    return seconds > LONGEST ? 0 : seconds;
}

function draw() {
    return null;
}

// --- the tour in this window ----------------------------------------------------------------------
//
// One state at a time:
//   { phase: "off" }                           no tip here
//   { phase: "seeking", step, seeks }          asking for the step's tip; `seeks` asks have found no target
//   { phase: "opening", step, seeks, probes }  Popover.Open said yes; the host has not drawn the tip yet
//   { phase: "shown", step }                   the tip is on screen
//   { phase: "away", step, asks }              the tip showed and its target left: it shows again with
//                                              it; `asks` asks have looked for it since
//   { phase: "returning", step, asks, probes } the target is back and Popover.Open said yes
//   { phase: "parked", step }                  another tip took its place: it shows again on the next
//                                              visit to the camp leader's page, or on `resume()`
// A "seeking" or "away" state whose waits are over rests (see `resting`): no wait runs, and a "check"
// or "nudge" asks again.
// Events:
//   { type: "check", want, covered }  what should show now: a step, or 0 for nothing. `covered` while
//                                     a composer picker is open over the tips' places. It also comes
//                                     as the window or the composer gains or loses focus, or the
//                                     window shows again
//   { type: "resume", want, covered }
//   { type: "answer", ok }            what Popover.Open said
//   { type: "tick" }                  a wait ran out
//   { type: "probe", open }           whether the host has the tip open
//   { type: "nudge" }                 the server came back, and a missing target may have come with it
//   { type: "team", named }           the camp team changed; `named` while somebody is on it
//   { type: "closed", step, reason }  the host closed a tip: "escape", "target" or "replaced"
//   { type: "press", step, button }   "next", "skip" or "done"
// `step` answers the next state and the effects for the caller to run, each one of:
//   { open: n }      Popover.Open for step n; what it says comes back as an "answer" event
//   { close: n }     Popover.Close for step n
//   { probe: n }     Popover.IsOpen for step n; it comes back as a "probe" event
//   { wait: s }      a "tick" in s seconds, in place of any wait still running
//   { save: value }  the stored tour value
//   { begin: n }     the stored value moves from "new" to step n as its tip shows for the first time
const OFF = Object.freeze({ phase: "off" });

function step(state, ev) {
    if (ev.type === "check") return check(state, ev.want, ev.covered);
    if (ev.type === "resume") return state.phase === "parked" ? check(OFF, ev.want, ev.covered) : stay(state);
    if (ev.type === "answer") return answer(state, ev.ok);
    if (ev.type === "tick") return tick(state);
    if (ev.type === "probe") return probe(state, ev.open);
    if (ev.type === "nudge") return nudge(state);
    if (ev.type === "team") return team(state, ev.named);
    if (ev.type === "closed") return closed(state, ev);
    if (ev.type === "press") return press(state, ev);
    return stay(state);
}

function stay(state) {
    return { state, effects: [] };
}

// Whether the state's tip is on screen, or is about to be.
function up(state) {
    return state.phase === "opening" || state.phase === "shown" || state.phase === "returning";
}

// A composer picker over the tips' places shows no tip until it closes. A parked step stays parked,
// since a picker is no visit to the camp leader's page, and a step waiting for its target keeps
// waiting: no tip opens while a picker shows (see `openTip`).
function check(state, want, covered) {
    if (covered && (state.phase === "parked" || state.phase === "away")) return stay(state);
    const n = covered ? 0 : want;
    const shut = up(state) ? [{ close: state.step }] : [];
    if (!n) return { state: OFF, effects: shut };
    if (state.phase !== "off" && state.step === n) return resting(state) ? nudge(state) : stay(state);
    return { state: { phase: "seeking", step: n, seeks: 0 }, effects: shut.concat({ open: n }) };
}

// Whether a step waiting for its target has asked as often as its waits allow (see `backoff`).
function resting(state) {
    if (state.phase === "seeking") return backoff(state.seeks - 1) === 0;
    return state.phase === "away" && backoff(state.asks) === 0;
}

function answer(state, ok) {
    if (state.phase === "seeking" && ok) return { state: { phase: "opening", step: state.step, seeks: state.seeks, probes: 0 }, effects: [{ wait: PROBE }] };
    if (state.phase === "seeking") return missed(state.step, state.seeks + 1);
    if (state.phase === "away" && ok) return { state: { phase: "returning", step: state.step, asks: state.asks, probes: 0 }, effects: [{ wait: PROBE }] };
    if (state.phase === "away") return away(state.step, state.asks + 1);
    return stay(state);
}

// An ask that found no target: after SEEKS of them the step is skipped, unless it is patient.
function missed(n, seeks) {
    if (seeks >= SEEKS && !STEPS[n - 1].patient) return { state: OFF, effects: [{ save: after(n) }] };
    const wait = backoff(seeks - 1);
    return { state: { phase: "seeking", step: n, seeks }, effects: wait ? [{ wait }] : [] };
}

// Step n's tip showed and its target is gone: asked for again after `asks` asks.
function away(n, asks) {
    const wait = backoff(asks);
    return { state: { phase: "away", step: n, asks }, effects: wait ? [{ wait }] : [] };
}

function tick(state) {
    if (state.phase === "seeking" || state.phase === "away") return { state, effects: [{ open: state.step }] };
    if (state.phase === "opening" || state.phase === "returning") return { state, effects: [{ probe: state.step }] };
    return stay(state);
}

function probe(state, open) {
    if (state.phase === "opening" && open) return { state: { phase: "shown", step: state.step }, effects: [{ begin: state.step }] };
    if (state.phase === "returning" && open) return { state: { phase: "shown", step: state.step }, effects: [] };
    if (!(state.phase === "opening" || state.phase === "returning")) return stay(state);
    if (state.probes + 1 < PROBES) return { state: Object.assign({}, state, { probes: state.probes + 1 }), effects: [{ wait: PROBE }] };
    if (state.phase === "opening") return missed(state.step, state.seeks + 1);
    return away(state.step, state.asks + 1);
}

// The server came back: ask at once, and wait from the start again after that. A step that is not
// patient keeps its count, so it is still skipped in time.
function nudge(state) {
    if (state.phase === "seeking") return { state: Object.assign({}, state, { seeks: STEPS[state.step - 1].patient ? 0 : state.seeks }), effects: [{ open: state.step }] };
    if (state.phase === "away") return { state: Object.assign({}, state, { asks: 0 }), effects: [{ open: state.step }] };
    return stay(state);
}

// Nobody is left on the camp team while its step is on: the step has nothing to say and is skipped. A
// parked step waits for its turn, and is skipped then if the team is still empty.
function team(state, named) {
    if (named || state.phase === "off" || state.phase === "parked" || STEPS[state.step - 1].body !== "team") return stay(state);
    const shut = up(state) ? [{ close: state.step }] : [];
    return { state: OFF, effects: shut.concat({ save: after(state.step) }) };
}

function closed(state, ev) {
    if (!up(state) || state.step !== ev.step) return stay(state);
    // Escape is the tip's quiet button, Skip, and Done on the last tip: either ends the tour.
    if (ev.reason === "escape") return { state: OFF, effects: [{ save: "done" }] };
    if (ev.reason === "replaced") return { state: { phase: "parked", step: state.step }, effects: [] };
    // The target went. A tip that never showed found none; one that showed waits for it to come back.
    if (state.phase === "opening") return missed(state.step, state.seeks + 1);
    if (state.phase === "returning") return away(state.step, state.asks + 1);
    return away(state.step, 1);
}

function press(state, ev) {
    if (!up(state) || state.step !== ev.step) return stay(state);
    return { state: OFF, effects: [{ close: state.step }, { save: ev.button === "next" ? after(state.step) : "done" }] };
}

// What the stored value moves to once step n is seen or skipped.
function after(n) {
    return n < STEPS.length ? String(n + 1) : "done";
}

// --- the window the tour shows in --------------------------------------------------------------------
//
// One value every window shares, in the Store's memory, which is never saved, so a restart starts free:
//   { phase: "free" }
//   { phase: "held", by }   `by` is the token of the window the tour shows in
// The first window to want the tour takes it and keeps it until the tour ends or the window closes. A
// window alone in the app takes it from a window that is gone.
const FREE = Object.freeze({ phase: "free" });

// Events: { type: "take", by, alone } and { type: "give", by }. One that does not apply answers the same value.
function claimStep(claim, ev) {
    if (ev.type === "take" && (claim.phase === "free" || ev.alone)) return { phase: "held", by: ev.by };
    if (ev.type === "give" && claim.phase === "held" && claim.by === ev.by) return FREE;
    return claim;
}

// Set in `install`: the window's services, its token and the tour's state in it.
let env = null;

// Runs one event through `step` and the effects it answers. An event sent while another runs (a
// Popover.Open that answers at once, a save that fires the store's signal) waits its turn.
function send(ev) {
    if (!env || env.disposed) return;
    env.queue.push(ev);
    if (env.running) return;
    env.running = true;
    try {
        while (env.queue.length) {
            const next = env.queue.shift();
            const looks = next.type === "check" || next.type === "resume";
            const out = step(env.state, looks ? Object.assign({ want: wanted(), covered: Boolean(env.Composer.Picker()) }, next) : next);
            env.state = out.state;
            out.effects.forEach(run);
        }
    } finally {
        env.running = false;
    }
}

function run(effect) {
    if (effect.open) return send({ type: "answer", ok: openTip(effect.open) });
    if (effect.close) return env.Popover.Close(STEPS[effect.close - 1].id);
    if (effect.probe) return send({ type: "probe", open: env.Popover.IsOpen(STEPS[effect.probe - 1].id) });
    if (effect.wait) return waitFor(effect.wait);
    if (effect.save) return save(effect.save);
    if (effect.begin && env.camp.readOnboarding().tour === "new") env.camp.updateOnboarding({ tour: String(effect.begin) });
}

// The step that should show in this window now, or 0. A forced screen is its board: no page or other
// window to look at.
function wanted() {
    const n = SHOWS[env.camp.readOnboarding().tour] || 0;
    listen(n > 0);
    if (!n) giveClaim();
    if (!n || env.forced) return n;
    return onLeaderPage() && takeClaim() ? n : 0;
}

// The signals the tour hears only while it is unfinished, so an old profile or a finished tour wakes
// nothing on them: the page, another window letting go, a composer picker, the window's and the
// composer's focus, the window showing again, the server coming back and the camp team.
function listen(on) {
    if (on === Boolean(env.heard)) return;
    if (!on) {
        env.heard.forEach((c) => c.Disconnect());
        env.heard = null;
        return;
    }
    const check = () => send({ type: "check" });
    env.heard = [
        env.App.RouteChanged.Connect(check),
        env.claim.Changed.Connect(check),
        env.Composer.PickerChanged.Connect(check),
        env.camp.ctx.FocusChanged.Connect(check),
        env.Composer.FocusChanged.Connect(check),
        env.App.VisibilityChanged.Connect((shown) => {
            if (shown) check();
        }),
        env.Server.Connected.Connect((up) => {
            if (up) send({ type: "nudge" });
        }),
        env.team.Changed.Connect(() => send({ type: "team", named: teamNames().length > 0 })),
    ];
}

function onLeaderPage() {
    const route = env.App.Route();
    const leader = env.camp.readOnboarding().leaderSessionId;
    return Boolean(route && route.kind === "session" && leader && route.sessionId === leader);
}

function takeClaim() {
    const now = env.claim.Get() || FREE;
    if (now.phase === "held" && now.by === env.me) return true;
    const next = claimStep(now, { type: "take", by: env.me, alone: env.App.HostWindowCount() <= 1 });
    if (next === now) return false;
    env.claim.Set(next);
    return true;
}

function giveClaim() {
    const now = env.claim.Get() || FREE;
    const next = claimStep(now, { type: "give", by: env.me });
    if (next !== now) env.claim.Set(next);
}

// Popover.Open for step n. The camp team's tip names who is on the team, so with nobody on it the step
// has nothing to show and counts as one whose target is missing. No tip opens while a composer picker
// shows, so a step waiting for its target asks again later.
function openTip(n) {
    const s = STEPS[n - 1];
    if (s.body === "team" && !teamNames().length) return false;
    if (env.Composer.Picker()) return false;
    return env.Popover.Open(Object.assign({ id: s.id, surface: "tip" }, s.place)) === true;
}

function save(value) {
    env.camp.updateOnboarding({ tour: value });
    send({ type: "check" });
}

// One wait at a time: a new one takes the place of any still running.
function waitFor(seconds) {
    if (env.timer !== null) task.cancel(env.timer);
    env.timer = task.delay(seconds, () => {
        env.timer = null;
        send({ type: "tick" });
    });
}

// Who is on the camp team, in order: the sample's on a forced screen.
function teamNames() {
    if (env.forced) return env.forced.team;
    return campTeam
        .normalize(env.team.Get())
        .members.map((m) => (typeof m.name === "string" ? m.name.trim() : ""))
        .filter(Boolean);
}

// --- the tips ----------------------------------------------------------------------------------------

function fill(text, args) {
    return text.replace(/\{\{(\w+)\}\}/g, (_all, name) => (args && args[name] !== undefined ? String(args[name]) : ""));
}

function word(key, args) {
    const id = `tour.${key}`;
    if (env.I18n.Has(id)) return env.I18n.T(id, args);
    return fill(WORDS[key], args);
}

// The camp team's tip names the first two on the team, as the board names Scout and Hoot. With nobody
// on the team it has no words, for the moment before the step is skipped (see `team`).
function bodyOf(s) {
    if (s.body !== "team") return word(s.body);
    const names = teamNames().map(breakable);
    if (names.length > 1) return word("team.body.other", { a: names[0], b: names[1] });
    if (names.length) return word("team.body.one", { a: names[0] });
    return "";
}

// A name can be 24 letters with no space and the tip's words are 240 wide, so a run of letters gets a
// place to break every 12: a zero-width space, drawn as nothing. Letters are counted whole, by code
// point, and only those that stand alone count (Latin, Greek and Cyrillic letters, digits and signs).
// A combining accent belongs to the letter before it, so it neither counts nor ends the run. Anything
// else ends a run, and nothing that does not stand alone ever has a break put before it, so an accent,
// a joiner, an emoji or a letter of a script that joins its letters is never split from its letter.
function breakable(name) {
    return Array.from(name).reduce(
        (acc, ch) => {
            const cp = ch.codePointAt(0);
            if (cp >= 0x300 && cp <= 0x36f) return { text: acc.text + ch, run: acc.run };
            const alone = standsAlone(cp);
            const cut = alone && acc.run === 12;
            return { text: acc.text + (cut ? "\u200b" : "") + ch, run: alone ? (cut ? 1 : acc.run + 1) : 0 };
        },
        { text: "", run: 0 },
    ).text;
}

// No space, hyphen or soft hyphen (each already a place to break), and no combining mark.
function standsAlone(cp) {
    if (cp >= 0x21 && cp <= 0x7e) return cp !== 0x2d;
    if (cp >= 0xa1 && cp <= 0x2ff) return cp !== 0xad;
    return (cp >= 0x370 && cp <= 0x3ff) || (cp >= 0x400 && cp <= 0x482) || (cp >= 0x48a && cp <= 0x52f);
}

// The inside of step n's tip (`.oc-tip`): title, words, "n of 3", then Skip and Next, or Done on the last.
function tipInside(view, n) {
    kit.begin(view);
    env.I18n.Locale();
    env.team.Version();
    const s = STEPS[n - 1];
    const pressed = (button) => view.Handler(() => send({ type: "press", step: n, button }));
    const actions =
        n === STEPS.length
            ? [kit.button({ key: "tour-done", variant: "primary", size: "sm", text: word("done"), onPress: pressed("done") })]
            : [
                  kit.button({ key: `tour-skip-${n}`, variant: "ghost", size: "sm", onDark: true, text: word("skip"), onPress: pressed("skip") }),
                  kit.button({ key: `tour-next-${n}`, variant: "primary", size: "sm", text: word("next"), onPress: pressed("next") }),
              ];
    return kit.tip({ frame: false, key: `tour-tip-${n}`, title: word(s.title), body: bodyOf(s), step: word("count", { n, total: STEPS.length }), actions });
}

function install(camp) {
    const forced = camp.forced ? FORCED[camp.forced.name] || null : null;
    // Any other forced screen is a picture of a board with no tour on it.
    if (camp.forced && !forced) return;
    const ctx = camp.ctx;
    kit.init(ctx);
    const Store = ctx.GetService("Store");
    env = {
        camp,
        forced,
        I18n: ctx.GetService("I18n"),
        App: ctx.GetService("App"),
        Popover: ctx.GetService("Popover"),
        Composer: ctx.GetService("Composer"),
        Server: ctx.GetService("Server"),
        team: Store.Value("camp", campTeam.DEFAULT_TEAM),
        claim: Store.Memory("camp-tour-window", FREE),
        me: `${Date.now()}-${Math.random()}`,
        state: OFF,
        queue: [],
        running: false,
        timer: null,
        heard: null,
        disposed: false,
    };
    STEPS.forEach((s, i) =>
        ctx.AddPopover({
            id: s.id,
            title: word("label", { n: i + 1, total: STEPS.length }),
            width: 264,
            render: (view) => tipInside(view, i + 1),
            onClose: (reason) => send({ type: "closed", step: i + 1, reason }),
        }),
    );
    // A forced screen shows its board's step from a value in the window's memory (readonly.js keeps
    // every store there), so a press on Next or Skip walks on from it without touching the profile.
    if (forced) camp.updateOnboarding({ tour: forced.tour });
    const check = () => send({ type: "check" });
    // The record changes in this window or another. The rest is heard only while the tour is unfinished
    // (see `listen`).
    Store.Value("onboarding", {}).Changed.Connect(check);
    ctx.Disposing.Connect(() => {
        giveClaim();
        if (env.timer !== null) task.cancel(env.timer);
        env.disposed = true;
    });
    task.defer(check);
}

function resume() {
    send({ type: "resume" });
}

module.exports = { draw, install, resume };

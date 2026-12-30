// A team member's page: boards DesktopTeamMember and DesktopAddDone. The page is the app's own
// session view, which draws the header, the empty page, the run notes, the tool rows and the
// composer from the marks camp_owners.js sets. This module adds the one thing the app does not
// draw: the tip beside a member who was just added ("Juniper is on your team"), pointing at the
// member's row in the sidebar (`side-member-<member id>`, camp_sidebar.js), with Got it.
//
// `draw(view, screen, camp)` is asked for two hooks: "page" (the page "member", which nothing opens
// any more) and "add" (the add flow's last step, the screen `member-added`). Live, it draws what the
// app drew before this module (`screen.today`): the add flow's own last step, which closes the flow.
// Drawing nothing there would leave the flow's full-window layer up with nothing on it, and the
// window would take no clicks. On the forced screen the app stages the member's chat with the tip,
// so the step draws nothing. The saved-file card is camp_files.js's.
//
// When the tip shows: a member is just added when the add flow sets `camp.state.justAdded` to its
// id, which `install` takes and clears, or when a save of the team ("camp" in the plugin's store)
// brings exactly one member more. A team saved with several new members at once, as set-up saves
// one, shows no tip. From then on the tip shows while that member's chat is open and its row is on
// screen, and comes back when both are again, until the person presses Got it or Escape. The
// plugin shows one tip at a time: when another of its tips takes over, this one waits for the
// member's chat to be opened again. On the forced screen `member-added` it always shows.

const kit = require("./kit");
const campTeam = require("./camp_team");

const TIP = "member-added";

// The tip's words, as the catalog has them under `memberTip.`.
const WORDS = {
    tip: "New team member",
    title: "{{name}} is on your team",
    body: "Ask here, or tell your camp leader and it gets passed on",
    ok: "Got it",
};

// What each forced screen's board shows, keyed by the screen's name: the member the tip points
// at (camp_sidebar.js draws that member's row) and the member's name.
const SAMPLES = {
    "member-added": { member: "own-1", name: "Juniper" },
};

// The tip sits 8 right of the row, its middle level with the row's (the board's [272,216,264,128]
// beside the row [8,224,256,32]).
const TIP_GAP = 8;
const TIP_WIDTH = 264;
// While the tip should show and does not (its row is off screen, or the sidebar is hidden), it is
// asked for again after RETRY_S, twice as long each time after that, up to MAX_TRIES bounded attempts
// so Top-Tab mode or a collapsed sidebar never loops forever.
const RETRY_S = 1;
const RETRY_MAX_S = 8;
const MAX_TRIES = 4;
// After the route changes, the add flow may set `justAdded` a moment later.
const LATE_S = 0.5;

// The tip's one state, changed only by `tipStep`:
//   phase "none"     no tip to show
//   phase "waiting"  `member` was just added and has not seen the tip. `held` is true once another
//                    tip of the plugin took its place, until the member's chat is opened again.
//                    `tries` counts bounded attempts since its chat was opened
const NO_TIP = Object.freeze({ phase: "none", member: "", held: false, tries: 0 });

function tipStep(state, event) {
    if (event.type === "added") return { phase: "waiting", member: event.member, held: false, tries: 0 };
    if (state.phase !== "waiting") return state;
    if (event.type === "seen") return NO_TIP;
    if (event.type === "replaced") return { ...state, held: true };
    if (event.type === "visited" && event.member === state.member) return { ...state, held: false, tries: 0 };
    if (event.type === "lost") return { ...state, tries: Math.min(MAX_TRIES, state.tries + 1) };
    if (event.type === "retry") return { ...state, tries: Math.min(MAX_TRIES, state.tries + 1) };
    return state;
}

// Set in `install`.
let env = null;

function draw(_view, screen) {
    return screen && !screen.forced && typeof screen.today === "function" ? screen.today() : null;
}

function install(camp) {
    const ctx = camp.ctx;
    kit.init(ctx);
    const sample = camp.forced ? SAMPLES[camp.forced.name] : null;
    env = {
        camp,
        sample,
        I18n: ctx.GetService("I18n"),
        App: ctx.GetService("App"),
        Popover: ctx.GetService("Popover"),
        team: ctx.GetService("Store").Value("camp", campTeam.DEFAULT_TEAM),
        known: [],
        state: NO_TIP,
        retry: null,
    };
    ctx.AddPopover({
        id: TIP,
        title: word("tip"),
        width: TIP_WIDTH,
        render(view, props) {
            kit.begin(view);
            env.I18n.Locale();
            const name = props && props.data && typeof props.data.name === "string" ? props.data.name : "";
            return kit.tip({
                frame: false,
                key: "member-tip",
                title: word("title", { name }),
                body: word("body"),
                actions: [kit.button({ key: "member-tip-ok", text: word("ok"), variant: "primary", size: "sm", onPress: view.Handler(gotIt) })],
            });
        },
        // Escape is the tip's Got it. A tip the plugin's next tip replaced, or whose row left the
        // screen, has not been seen: the second is asked for again until its row is back.
        onClose(reason) {
            if (reason === "escape") return dispatch({ type: "seen" });
            if (reason === "replaced") return dispatch({ type: "replaced" });
            dispatch({ type: "lost" });
        },
    });
    if (sample) {
        dispatch({ type: "added", member: sample.member });
        return;
    }
    ctx.AddSlot({
        id: "scout-proactive",
        at: "session.header",
        render(view, props) {
            if (!camp.scoutRoutines || !props || !props.sessionId) return null;
            const member = camp.team.roster.read().members.find((item) => item.preset === "scout" && item.sessionId === props.sessionId);
            return member ? camp.scoutRoutines.draw(view, member, props) : null;
        },
    });
    env.known = memberIds();
    env.team.Changed.Connect(() => {
        const ids = memberIds();
        const fresh = ids.filter((id) => !env.known.includes(id));
        env.known = ids;
        if (fresh.length === 1) dispatch({ type: "added", member: fresh[0] });
    });
    env.App.RouteChanged.Connect(() => {
        take();
        const member = shownMember();
        if (member) dispatch({ type: "visited", member: member.id });
        else sync();
        task.delay(LATE_S, () => take());
    });
    camp.changed.Connect(() => take());
    ctx.Disposing?.Connect?.(() => later(0));
}

function dispatch(event) {
    env.state = tipStep(env.state, event);
    sync();
}

// The member the add flow just added, once: the value is cleared as it is read.
function take() {
    const id = env.camp.state.justAdded;
    if (typeof id !== "string" || !id) return;
    env.camp.state.justAdded = "";
    dispatch({ type: "added", member: id });
}

// Opens the tip while it should show and closes it while it should not. While it should show and
// is not open, it is asked for again later.
function sync() {
    const state = env.state;
    const sidebarHidden = Boolean(env.camp && env.camp.pages && typeof env.camp.pages.sidebarHidden === "function" && env.camp.pages.sidebarHidden());
    const member = state.phase === "waiting" && !state.held && !sidebarHidden ? memberOnPage(state.member) : null;
    const open = env.Popover.IsOpen(TIP);
    const exhausted = state.tries >= MAX_TRIES;
    if (member && !open && !exhausted) {
        const opened = env.Popover.Open({ id: TIP, surface: "tip", anchorKey: `side-member-${member.id}`, side: "right", align: "center", gap: TIP_GAP, data: { name: member.name } });
        if (opened === false && state.tries + 1 >= MAX_TRIES) {
            env.state = { ...state, tries: MAX_TRIES };
            later(0);
            return;
        }
    }
    if (!member && open) env.Popover.Close(TIP);
    later(member && !open && env.state.tries < MAX_TRIES ? Math.min(RETRY_S * 2 ** env.state.tries, RETRY_MAX_S) : 0);
}

// Asks for the tip again in `seconds`, or not at all for 0, and cancels an ask made earlier. The
// ask forgets its own handle first: cancelling the task that is running would stop it before it
// asks.
function later(seconds) {
    if (env.retry) task.cancel(env.retry);
    env.retry =
        seconds > 0
            ? task.delay(seconds, () => {
                  env.retry = null;
                  dispatch({ type: "retry" });
              })
            : null;
}

function gotIt() {
    env.Popover.Close(TIP);
    dispatch({ type: "seen" });
}

// { id, name } of member `id` while that member's chat is the one open, else null. A forced
// screen's sample member is always on its page.
function memberOnPage(id) {
    if (env.sample) return env.sample.member === id ? { id, name: env.sample.name } : null;
    const member = shownMember();
    return member && member.id === id ? { id, name: member.name } : null;
}

// The saved member whose chat is open, or null.
function shownMember() {
    const route = env.App.Route();
    if (!route || route.kind !== "session" || !route.sessionId) return null;
    return campTeam.normalize(env.team.Get()).members.find((m) => m.sessionId === route.sessionId && typeof m.name === "string") || null;
}

function memberIds() {
    return campTeam
        .normalize(env.team.Get())
        .members.map((m) => m.id)
        .filter((id) => typeof id === "string" && id);
}

// A word from the catalog (`memberTip.<key>`), else from the table above.
function word(key, args) {
    const id = `memberTip.${key}`;
    if (env.I18n.Has(id)) return env.I18n.T(id, args);
    return fill(WORDS[key], args);
}

function fill(text, args) {
    return text.replace(/\{\{(\w+)\}\}/g, (_all, name) => (args && args[name] !== undefined ? String(args[name]) : ""));
}

module.exports = { draw, install, tipStep, MAX_TRIES };

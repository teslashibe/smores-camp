// Out of credits: the dock that takes the composer's place once S’more turned a session's model
// call down for want of credits (DesktopNoCredits, DesktopNoCreditsMember).
//
// The slot `composer.replace` is drawn on session and New session pages. While its render returns
// the dock there is no composer; when it returns nothing the composer is back with what the person
// had typed. The render goes through the screen table (account_ui.js `dockState`, init.js `draw`),
// so a forced screen draws its board and a live window its own state.
//
// Live, the dock shows only for a refusal the account service confirms (`liveState`): no turn is
// running, the session's last call to S’more was turned down with 402, the composer is still on
// S’more, and the account's figures say the workspace has no credits or the person's own limit is
// spent. Credits and limits hold for every S’more model, so the dock stays while any of them is
// chosen. A 403 (this model needs a plan) draws no dock: credits would not help, another S’more
// model may run, and the session's own error line says what happened.
//
// The render only reads. When to ask the account service for its figures again is the watch
// machine's (`watchStep`), driven by signals: once for each refusal the figures on hand do not
// explain, and while the dock shows, as the window comes back and on a timer, so the dock leaves by
// itself once credits come or the person's limit is raised.
//
// The owner (who may buy) gets Buy credits. A member never does: their line says an admin adds
// credits.
//
// "Use another model" opens the model picker. On the camp leader's page and a team member's page a
// pick off S’mores is also saved to that session (camp_team.js `repairModelAsync`), so the jobs and
// hand-offs that run there without the composer run on it too.

const ui = require("@opencode/ui");
const kit = require("./kit");
const accountUi = require("./account_ui");
const campTeam = require("./camp_team");
const gateway = require("./gateway");

// The forced screens' sample values, by screen name.
const SAMPLES = {
    "no-credits": { workspace: "Larkfield", canBuy: true },
    "no-credits-member": { workspace: "Larkfield", canBuy: false },
};

// Local stand-in for a kit gap: `kit.badge` keeps its words on one line however long they are, so
// a workspace name longer than this is cut here, with an ellipsis, to keep the head row inside the dock.
const BADGE_MAX = 32;

// While the dock shows, the figures are read again every WATCH_SECONDS, WATCH_TICKS times from the
// dock's coming or the window's coming back, so a window left in the background stops asking.
const WATCH_SECONDS = 30;
const WATCH_TICKS = 10;

// "Use another model" as a machine.
//   idle     nothing asked
//   picking  the dock opened the model picker on `sessionId`'s page
//   saving   the person picked `model`, off S’mores, on the leader's or a member's page, and the
//            session is being moved onto it
// Events: press (the button, on `sessionId`'s page), closed (the picker closed: `picked` is the
// composer's model in the server's shape when it is off S’mores and the page still shows the dock's
// session, `owned` says that page is the leader's or a member's), left (the window moved off the
// dock's session while the picker was open), saved (the session took the model, or could not).
const IDLE = Object.freeze({ phase: "idle" });

function step(state, event) {
    switch (event.type) {
        case "press":
            return [{ phase: "picking", sessionId: event.sessionId }, "pick"];
        case "closed":
            if (state.phase !== "picking") return [state, "none"];
            if (!event.picked || !event.owned) return [IDLE, "none"];
            return [{ phase: "saving", sessionId: state.sessionId, model: event.picked }, "save"];
        case "left":
            return state.phase === "picking" ? [IDLE, "none"] : [state, "none"];
        case "saved":
            return state.phase === "saving" ? [IDLE, "none"] : [state, "none"];
        default:
            return [state, "none"];
    }
}

// The account's figures behind a live dock, as a machine: it says when to ask the account service
// for them again. Its events come from signals (the sessions, the account, the window's focus and
// its own timer), never from a render.
//   quiet     no dock on the open page
//   watching  the dock shows on `sessionId`'s page; `left` ticks of the timer are still to come
// Both carry `round`, which names the newest timer so that an older timer's tick is dropped, and
// `asked`, the last refusal (`sessionId:messages`) whose figures are known: the dock answered it
// with the figures on hand, or they were read for it once. The same refusal does not ask again as
// its session changes or the dock leaves. account.js keeps its own refusal key the same way, but the
// account handle has no way in for it.
// Events: page (the open page now: `sessionId`, `docked`, and `refusal`, the key of the refusal the
// dock may answer there or ""), tick (`round`), back (the window has the person again).
// Effects, run in order: "ask" reads the figures, "wait" starts this round's timer.
const QUIET = Object.freeze({ phase: "quiet", round: 0, asked: "" });

function watchStep(state, event) {
    switch (event.type) {
        case "page": {
            const ask = !event.docked && event.refusal !== "" && event.refusal !== state.asked;
            const asked = event.refusal || state.asked;
            const effects = ask ? ["ask"] : [];
            if (event.docked && state.phase === "watching" && state.sessionId === event.sessionId) {
                return [asked === state.asked ? state : Object.assign({}, state, { asked }), effects];
            }
            if (event.docked) {
                return [{ phase: "watching", sessionId: event.sessionId, round: state.round + 1, left: WATCH_TICKS, asked }, effects.concat(["wait"])];
            }
            if (state.phase === "quiet" && asked === state.asked) return [state, effects];
            return [{ phase: "quiet", round: state.round, asked }, effects];
        }
        case "tick":
            if (state.phase !== "watching" || event.round !== state.round || state.left === 0) return [state, []];
            return [Object.assign({}, state, { left: state.left - 1 }), state.left > 1 ? ["ask", "wait"] : ["ask"]];
        case "back":
            if (state.phase !== "watching") return [state, []];
            if (state.left > 0) return [Object.assign({}, state, { left: WATCH_TICKS }), ["ask"]];
            return [Object.assign({}, state, { round: state.round + 1, left: WATCH_TICKS }), ["ask", "wait"]];
        default:
            return [state, []];
    }
}

let machine = IDLE;
let watch = QUIET;
let camp = null;
let services = null;
let disposed = false;
// Fired as the machine moves, so the slot draws again with the composer's new model.
let redraw = null;

function install(campArg) {
    if (typeof accountUi.dockState !== "function" || !accountUi.dockState()) return;
    camp = campArg;
    const ctx = camp.ctx;
    kit.init(ctx);
    services = {
        I18n: ctx.GetService("I18n"),
        Composer: ctx.GetService("Composer"),
        Commands: ctx.GetService("Commands"),
        Server: ctx.GetService("Server"),
        Sessions: ctx.GetService("Sessions"),
    };
    redraw = ctx.CreateSignal();
    ctx.Disposing.Connect(() => {
        disposed = true;
    });
    services.Composer.PickerChanged.Connect((kind) => {
        if (kind) return;
        // The composer may be on another model now, which can bring the dock or take it away.
        if (machine.phase !== "picking") {
            if (!camp.forced) look();
            return;
        }
        // A pick made after the window moved on is that page's, never the dock's session's.
        const here = routedId() === machine.sessionId;
        send({ type: "closed", picked: here ? offSmores(services.Composer.Model()) : null, owned: here && ownedPage(machine.sessionId) });
    });
    ctx.AddSlot({
        id: "no-credits",
        at: "composer.replace",
        order: 1,
        render(view, props) {
            const dock = accountUi.dockState();
            return dock ? dock.render(view, props) : null;
        },
    });
    // A forced screen draws its board's sample and asks nothing of anyone.
    if (camp.forced) return;
    services.Sessions.RoutedChanged.Connect(() => {
        if (machine.phase === "picking" && routedId() !== machine.sessionId) send({ type: "left" });
        look();
    });
    // The signal carries no model or failure, so `look` reads the session itself.
    services.Sessions.Changed.Connect((changed) => {
        if (changed && changed.id === routedId()) look();
    });
    // Fires as the account's figures, or anything else of the plugin's, change.
    camp.changed.Connect(look);
    ctx.FocusChanged.Connect((focused) => {
        if (focused) watchSend({ type: "back" });
    });
    task.defer(look);
}

// The screen table's hook "dock": the board's dock on a forced screen, the live state otherwise.
function draw(view, screen) {
    const props = screen.props || {};
    if (!camp || !props.sessionId || props.draft) return null;
    const shown = screen.forced ? SAMPLES[screen.name] : liveState(props.sessionId);
    if (!shown) return null;
    kit.begin(view);
    const version = [shown.workspace, shown.canBuy, view.dark ? 1 : 0, services.I18n.Locale().id, redraw.Version()].join(":");
    return view.Memo(`smore-no-credits:${props.sessionId}`, version, () => dock(view, shown, props.sessionId));
}

// What the dock shows on a live page, or null for no dock: a refusal the account's figures confirm.
// Until the figures are read there is no dock.
function liveState(sessionId) {
    const dockState = accountUi.dockState();
    if (!dockState || !camp.account || !camp.account.billing()) return null;
    if (!refusalOn(sessionId) || !dockState.shows(sessionId)) return null;
    return { workspace: dockState.workspace, canBuy: dockState.canBuy };
}

// The session when the dock may answer its refusal, else null: its last call to S’mores was turned
// down with 402 (no credits, or the person's own limit), no turn runs now (until it ends, the last
// refusal is the turn before's), and the composer is still on S’mores, where the next message would
// be turned down too.
function refusalOn(sessionId) {
    const found = services.Sessions.Get(sessionId);
    if (!found || found.busy || found.providerId !== gateway.PROVIDER_ID || found.lastErrorStatus !== 402) return null;
    return offSmores(services.Composer.Model()) ? null : found;
}

// Tells the watch machine what the open page shows now. Runs after whatever the dock reads changes.
function look() {
    if (disposed) return;
    const sessionId = routedId();
    const found = sessionId ? refusalOn(sessionId) : null;
    const docked = Boolean(found && liveState(sessionId));
    // Every new refusal comes with new messages, so the count tells one refusal from the next. The
    // count also moves as the person's next message and the session's idle mark arrive, so a refusal
    // the figures cannot explain (the account service does not answer) asks two or three times a
    // turn, and never while nothing changes.
    watchSend({ type: "page", sessionId, docked, refusal: found ? `${found.id}:${found.messages || 0}` : "" });
}

function watchSend(event) {
    const [next, effects] = watchStep(watch, event);
    watch = next;
    for (const effect of effects) {
        // Deferred: `look` may run as another module's change is still being drawn.
        if (effect === "ask" && camp.account && typeof camp.account.refresh === "function") task.defer(() => task.spawn(() => camp.account.refresh()));
        if (effect === "wait") {
            const round = next.round;
            task.delay(WATCH_SECONDS, () => {
                if (!disposed) watchSend({ type: "tick", round });
            });
        }
    }
}

function dock(view, shown, sessionId) {
    const title = say("dock.title");
    const line = shown.canBuy ? say("dock.line.admin", { workspace: shown.workspace }) : say("dock.line.member");
    return kit.card({ key: "smore-no-credits", w: "full", minW: 0, pad: 16, gap: 10, border: "border-base", role: "region", label: title }, [
        ui.row({ w: "full", minW: 0, gap: 8, align: "center", wrap: true }, [
            ui.row({ gap: 8, align: "center", shrink: true, minW: 0 }, [
                kit.icon("alert-circle", 16, "text-strong", { shrink: false }),
                kit.text(title, "bodyMedium", "text-strong", { truncate: true, shrink: true, minW: 0 }),
            ]),
            shown.workspace ? kit.badge(cut(shown.workspace), "neutral", { shrink: true, maxW: "full" }) : null,
        ]),
        kit.text(line, "body", "text-strong", { wrap: true }),
        ui.row({ w: "full", minW: 0, gap: 8, mt: 4, align: "center", wrap: true, justify: "between" }, [
            kit.button({
                key: "smore-no-credits-other",
                text: say("dock.other"),
                variant: "ghost",
                shrink: true,
                onPress: view.Handler(() => send({ type: "press", sessionId })),
            }),
            shown.canBuy
                ? kit.button({ key: "smore-no-credits-buy", text: say("dock.buy"), variant: "primary", shrink: true, onPress: view.Handler(buy) })
                : null,
        ]),
    ]);
}

function send(event) {
    const [next, effect] = step(machine, event);
    machine = next;
    if (effect === "pick") services.Commands.Run("model");
    if (effect === "save") save(next);
    redraw.Fire();
    if (!camp.forced) look();
}

// Moves the leader's or member's session onto the picked model when its saved model is on S’mores.
// `repairModelAsync` reads the model from that session, so a session already moved is left alone.
// A forced screen keeps its sample and saves nothing.
function save(state) {
    const Server = services.Server;
    if (camp.forced || typeof campTeam.repairModelAsync !== "function" || !Server || !Server.IsLive()) {
        send({ type: "saved" });
        return;
    }
    campTeam.repairModelAsync(Server, state.sessionId, state.model, (providerId) => providerId === gateway.PROVIDER_ID).then(
        () => send({ type: "saved" }),
        (err) => {
            console.warn(`out of credits: the picked model was not saved to the session: ${err && err.message ? err.message : err}`);
            send({ type: "saved" });
        },
    );
}

function buy() {
    if (camp.account && typeof camp.account.buyFromNotice === "function") camp.account.buyFromNotice();
}

function routedId() {
    const routed = services.Sessions.Routed();
    return routed ? routed.id : "";
}

// The camp leader's page or a team member's page: the session id is the leader's, as the onboarding
// record holds it, or a member's, as the saved team does.
function ownedPage(sessionId) {
    if (!sessionId) return false;
    if (camp.readOnboarding().leaderSessionId === sessionId) return true;
    const team = camp.team && typeof camp.team.read === "function" ? camp.team.read() : null;
    return Boolean(team && team.members.some((member) => member.sessionId === sessionId));
}

// The composer's model in the server's shape when it is on another platform than S’mores, else null.
function offSmores(model) {
    if (!model || model.providerId === gateway.PROVIDER_ID) return null;
    const wire = { id: model.modelId, providerID: model.providerId };
    if (model.variant && model.variant !== "default") wire.variant = model.variant;
    return wire;
}

function say(key, args) {
    return services.I18n.T(key, args);
}

function cut(name) {
    const letters = Array.from(name);
    return letters.length > BADGE_MAX ? `${letters.slice(0, BADGE_MAX - 1).join("")}…` : name;
}

module.exports = { install, draw };

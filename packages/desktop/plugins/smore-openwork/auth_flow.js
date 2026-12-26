// The in-app S’more sign-in as one state machine: which page of it shows and what is running.
// init.js keeps the state, runs the effects and sends back what they answer; view_auth.js draws it.
//
// State is one of:
//   { phase: "closed", attempt }                                  no sign-in page shows
//   { phase: "browser", attempt, mode, from, wait, match, error } the browser is open for sign-in.
//        `wait`: "opening" (the listener is starting), "waiting" (the page is open and shows `match`,
//        the first 8 letters of its state), "exchanging" (the browser came back) or "ended"
//   { phase: "email", attempt, mode, from, busy, error }          the email page (DesktopSignIn, DesktopSignUp)
//   { phase: "code", attempt, mode, from, email, cool, busy, error }
//        the emailed code. `cool` is the seconds before the code can be sent again
//   { phase: "second", attempt, mode, from, email, backup, busy, error }
//        the account's second step. `backup` takes one of its backup codes
//   { phase: "setup", attempt, mode, from }                       the workspace asks for two-step sign-in,
//        which is set up in the web app
//   { phase: "workspace", attempt, mode, from, second, picking, error }   signed in, choosing where to
//        (DesktopSignInWorkspace). `picking` is the id being opened, "" before a press; `second` is
//        true when this sign-in went through the second step, for the step count
//   { phase: "retry", attempt, mode, from, busy, error }          signed in, the workspaces could not be read
//   { phase: "done", attempt }                                    signed in from the welcome page: the
//        signed-in page shows (view_welcome.js) until its Open Camp runs set-up
//
// `mode` is "signin" or "signup". `from` is where the sign-in shows: "welcome" (the welcome page's
// overlay) or "dialog" (the Sign in dialog). `busy` is true while a request is out, and a press then
// does nothing. `error` is the one plain line under the form, "" for none. `attempt` goes up with
// every start and every way out, and an answer that carries an older one is dropped.
//
// `step(state, event)` answers `{ state, effects }` and does nothing else.
//
// Events:
//   { type: "start", mode, from, native }    show the form: in the browser, or with `native` by emailed code
//   { type: "back" }                         back to the page the sign-in was opened from
//   { type: "resume", from, workspaces }     the app found someone signed in with no workspace chosen
//   { type: "found" }                        the app found someone signed in while the welcome page shows
//   { type: "listening", attempt, match, url }   the browser's listener is up: open the browser at `url`
//   { type: "returned", attempt, proof }     the browser came back with `proof`
//   { type: "listen_ended", attempt }        the listener stopped before the browser came back
//   { type: "exchanged", attempt, ok, workspaceId }   the browser's answer was turned into this Mac's token
//   { type: "send", email }                  Continue on the email page, or Send it again, with the address
//   { type: "sent", attempt, email, cool }   the code is on its way
//   { type: "failed", attempt, reason, message }  a request was refused: `message` is the line to show
//   { type: "tick" }                         a second passed while the code cannot be sent again
//   { type: "verify", code, name }           Verify on the code page
//   { type: "verified", attempt, next }      the code was right: "done", "two_step" or "two_step_setup"
//   { type: "second", typed }                Verify on the second step
//   { type: "passed", attempt }              the second step was right
//   { type: "toggle_backup" }
//   { type: "open_web" }                     Open S’more in your browser, on the two-step set-up page
//   { type: "finished", attempt, outcome, message }   the account was read after a sign-in. `outcome`:
//                                            "ready", "choosing", "empty" (no workspace), "signed_out" or
//                                            "unreached" (with `message`)
//   { type: "pick", workspaceId }            a workspace row was pressed
//   { type: "picked", attempt, ok }          the account opened that workspace, or did not
//   { type: "retry" }                        Retry after the workspaces could not be read
//   { type: "other_account" }                Use another account
//
// Effects, which the caller runs:
//   { type: "stop" }                         stop the browser's listener, if one runs
//   { type: "forget" }                       drop a half-done sign-in (auth.js `forgetSignIn`)
//   { type: "clear", fields }                empty these text fields: "code", "second"
//   { type: "listen", attempt, mode }        start a listener and send "listening" once it is up
//   { type: "open", url }                    open the browser
//   { type: "exchange", attempt, proof }
//   { type: "send", attempt, email, mode }
//   { type: "verify", attempt, email, code, mode, name }
//   { type: "second", attempt, typed, backup }
//   { type: "finish", attempt, workspaceId } read the account and its workspaces, then send "finished"
//   { type: "pick", attempt, workspaceId }   open a workspace, then send "picked"
//   { type: "timer" }                        send "tick" in one second, in place of a tick already due
//   { type: "sign_out", attempt, from }      sign out of S’more on this computer, then start again
//   { type: "save" }                         keep who signed in in the onboarding value
//   { type: "end", from }                    the sign-in is done: from the dialog it closes and says so
//   { type: "open_web" }                     S’more's sign-in page in the browser

// The lines the machine shows itself. Every other line comes in with the event that carries it.
const MESSAGES = {
    email: "Enter a valid email address",
    code: "Enter the six-digit code from the email",
    backup: "Enter one of your backup codes",
    app: "Enter the six-digit code from your authenticator app",
    ended: "Browser sign-in ended. Try again or use an email code",
    unconfirmed: "Couldn’t confirm sign-in. Start again or use an email code",
    expired: "Your sign-in expired. Sign in again",
    empty: "This account has no workspace. Check your invitation or use another account",
    unloaded: "Couldn’t load workspaces. Check your connection and try again",
    unpicked: "Couldn’t open that workspace. Try again",
};

const CLOSED = Object.freeze({ phase: "closed", attempt: 0 });
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function answer(state, effects) {
    return { state, effects: effects || [] };
}

function same(state) {
    return answer(state, []);
}

function next(state, patch) {
    return Object.assign({}, state, patch);
}

// A page of the form, with what every page carries.
function page(phase, state, patch) {
    return Object.assign({ phase, attempt: state.attempt, mode: state.mode, from: state.from, second: Boolean(state.second) || phase === "second" }, patch);
}

// An answer is taken only for the attempt that asked, while that page waits for it.
function current(state, event, phase) {
    return state.phase === phase && event.attempt === state.attempt;
}

function step(state, event) {
    switch (event.type) {
        case "start": {
            const attempt = state.attempt + 1;
            const base = { attempt, mode: event.mode, from: event.from, error: "" };
            const effects = [{ type: "stop" }, { type: "forget" }, { type: "clear", fields: ["code", "second"] }];
            if (event.native) return answer(Object.assign({ phase: "email", busy: false }, base), effects);
            return answer(
                Object.assign({ phase: "browser", wait: "opening", match: "" }, base),
                effects.concat([{ type: "listen", attempt, mode: event.mode }]),
            );
        }
        case "back":
            // The signed-in page has no way back: only its Open Camp leaves it.
            if (state.phase === "closed" || state.phase === "done") return same(state);
            return answer({ phase: "closed", attempt: state.attempt + 1 }, [{ type: "stop" }, { type: "forget" }]);
        case "resume": {
            if (state.phase !== "closed") return same(state);
            const base = { attempt: state.attempt + 1, mode: "signin", from: event.from, error: "" };
            return same(event.workspaces > 0
                ? Object.assign({ phase: "workspace", picking: "" }, base)
                : Object.assign({ phase: "retry", busy: false }, base, { error: MESSAGES.empty }));
        }
        case "found":
            return state.phase === "closed" ? same({ phase: "done", attempt: state.attempt + 1 }) : same(state);
        case "listening":
            if (!current(state, event, "browser") || state.wait !== "opening") return same(state);
            return answer(next(state, { wait: "waiting", match: event.match }), [{ type: "open", url: event.url }]);
        case "returned":
            if (!current(state, event, "browser") || state.wait === "exchanging" || state.wait === "ended") return same(state);
            return answer(next(state, { wait: "exchanging", error: "" }), [{ type: "exchange", attempt: state.attempt, proof: event.proof }]);
        case "listen_ended":
            if (!current(state, event, "browser") || state.wait === "exchanging" || state.wait === "ended") return same(state);
            return answer(next(state, { wait: "ended", error: MESSAGES.ended }), [{ type: "stop" }]);
        case "exchanged":
            if (!current(state, event, "browser") || state.wait !== "exchanging") return same(state);
            if (!event.ok) return answer(next(state, { wait: "ended", error: MESSAGES.unconfirmed }), [{ type: "stop" }]);
            return answer(state, [{ type: "stop" }, { type: "finish", attempt: state.attempt, workspaceId: event.workspaceId || "" }]);
        case "send":
            return send(state, event);
        case "sent":
            if (!(current(state, event, "email") || current(state, event, "code")) || !state.busy) return same(state);
            return answer(page("code", state, { email: event.email, cool: event.cool, busy: false, error: "" }),
                (state.phase === "email" ? [{ type: "clear", fields: ["code"] }] : []).concat(event.cool > 0 ? [{ type: "timer" }] : []));
        case "failed":
            return failed(state, event);
        case "tick":
            if (state.phase !== "code" || state.cool <= 0) return same(state);
            return answer(next(state, { cool: state.cool - 1 }), state.cool > 1 ? [{ type: "timer" }] : []);
        case "verify": {
            if (state.phase !== "code" || state.busy) return same(state);
            const code = String(event.code || "").replace(/\D/g, "");
            if (code.length !== 6) return same(next(state, { error: MESSAGES.code }));
            return answer(next(state, { busy: true, error: "" }),
                [{ type: "verify", attempt: state.attempt, email: state.email, code, mode: state.mode, name: state.mode === "signup" ? event.name || "" : "" }]);
        }
        case "verified":
            if (!current(state, event, "code") || !state.busy) return same(state);
            if (event.next === "done") return answer(next(state, { cool: 0 }), [{ type: "clear", fields: ["code"] }, { type: "finish", attempt: state.attempt, workspaceId: "" }]);
            if (event.next === "two_step") {
                return answer(page("second", state, { email: state.email, backup: false, busy: false, error: "" }), [{ type: "clear", fields: ["code", "second"] }]);
            }
            return answer(page("setup", state, {}), [{ type: "clear", fields: ["code"] }]);
        case "second": {
            if (state.phase !== "second" || state.busy) return same(state);
            const typed = String(event.typed || "").trim();
            const complete = state.backup ? typed.replace(/[\s-]/g, "").length >= 8 : typed.replace(/\D/g, "").length === 6;
            if (!complete) return same(next(state, { error: state.backup ? MESSAGES.backup : MESSAGES.app }));
            return answer(next(state, { busy: true, error: "" }), [{ type: "second", attempt: state.attempt, typed, backup: state.backup }]);
        }
        case "passed":
            if (!current(state, event, "second") || !state.busy) return same(state);
            return answer(state, [{ type: "clear", fields: ["second"] }, { type: "finish", attempt: state.attempt, workspaceId: "" }]);
        case "open_web":
            return state.phase === "setup" ? answer(state, [{ type: "open_web" }]) : same(state);
        case "toggle_backup":
            if (state.phase !== "second" || state.busy) return same(state);
            return answer(next(state, { backup: !state.backup, error: "" }), [{ type: "clear", fields: ["second"] }]);
        case "finished":
            return finished(state, event);
        case "pick":
            if (state.phase !== "workspace" || state.picking) return same(state);
            return answer(next(state, { picking: event.workspaceId, error: "" }), [{ type: "pick", attempt: state.attempt, workspaceId: event.workspaceId }]);
        case "picked":
            if (!current(state, event, "workspace") || !state.picking) return same(state);
            return event.ok ? end(state) : same(next(state, { picking: "", error: MESSAGES.unpicked }));
        case "retry":
            if (state.phase !== "retry" || state.busy) return same(state);
            return answer(next(state, { busy: true, error: "" }), [{ type: "finish", attempt: state.attempt, workspaceId: "" }]);
        case "other_account":
            if (state.phase !== "retry" || state.busy) return same(state);
            return answer(next(state, { busy: true, error: "" }), [{ type: "sign_out", attempt: state.attempt, from: state.from }]);
        default:
            return same(state);
    }
}

// Continue on the email page and Send it again on the code page.
function send(state, event) {
    if ((state.phase !== "email" && state.phase !== "code") || state.busy) return same(state);
    if (state.phase === "code" && state.cool > 0) return same(state);
    const email = state.phase === "code" ? state.email : String(event.email || "").trim();
    if (!EMAIL.test(email)) return same(next(state, { error: MESSAGES.email }));
    return answer(next(state, { busy: true, error: "" }), [{ type: "send", attempt: state.attempt, email, mode: state.mode }]);
}

// A refused request: its line shows, and a sign-in S’more no longer holds goes back to the email.
function failed(state, event) {
    const waiting = state.phase === "email" || state.phase === "code" || state.phase === "second" || state.phase === "retry";
    if (!waiting || event.attempt !== state.attempt || !state.busy) return same(state);
    if (event.reason === "start_again" && state.phase !== "retry") {
        return answer(page("email", state, { second: false, busy: false, error: event.message }), [{ type: "clear", fields: ["code", "second"] }, { type: "forget" }]);
    }
    return same(next(state, { busy: false, error: event.message }));
}

// What follows reading the account after a sign-in.
function finished(state, event) {
    if (event.attempt !== state.attempt) return same(state);
    const waiting = (state.phase === "browser" && state.wait === "exchanging") ||
        ((state.phase === "code" || state.phase === "second" || state.phase === "retry") && state.busy);
    if (!waiting) return same(state);
    if (event.outcome === "ready") return end(state);
    if (event.outcome === "choosing") return same(page("workspace", state, { picking: "", error: "" }));
    if (event.outcome === "empty") return same(page("retry", state, { busy: false, error: MESSAGES.empty }));
    if (event.outcome === "signed_out") {
        // A sign-in that came back through the browser starts again there; the others at the email.
        if (state.phase === "browser") return same(next(state, { wait: "ended", error: MESSAGES.expired }));
        return answer(page("email", state, { second: false, busy: false, error: MESSAGES.expired }), [{ type: "clear", fields: ["code", "second"] }]);
    }
    return same(page("retry", state, { busy: false, error: event.message || "" }));
}

// The sign-in is done. From the welcome page the signed-in page shows; from the dialog it closes.
function end(state) {
    const effects = [{ type: "stop" }, { type: "clear", fields: ["code", "second"] }, { type: "save" }, { type: "end", from: state.from }];
    const attempt = state.attempt + 1;
    return answer(state.from === "dialog" ? { phase: "closed", attempt } : { phase: "done", attempt }, effects);
}

// The old field-by-field sign-in state (`uiState` in init.js), which samples.js still writes and
// other modules read, from the machine's state.
function project(state, ui) {
    const page = state.phase !== "closed" && state.phase !== "done";
    ui.welcomeAuth = page ? state.mode : null;
    ui.authStep = state.phase === "closed" ? "email" : state.phase;
    ui.authBusy = Boolean(state.busy) || (state.phase === "browser" && state.wait === "exchanging") || Boolean(state.picking);
    ui.authError = state.error || "";
    ui.authEmail = state.email || "";
    ui.authCool = state.cool || 0;
    ui.authBackup = Boolean(state.backup);
}

// A forced screen's state from the old fields its sample wrote (samples.js `authPage`).
function fromSample(ui) {
    if (!ui.welcomeAuth) return ui.authStep === "done" ? { phase: "done", attempt: 0 } : CLOSED;
    const base = { attempt: 0, mode: ui.welcomeAuth, from: "welcome", error: ui.authError || "" };
    switch (ui.authStep) {
        case "browser":
            return Object.assign({ phase: "browser", wait: "waiting", match: "" }, base);
        case "code":
            return Object.assign({ phase: "code", email: ui.authEmail || "", cool: ui.authCool || 0, busy: false }, base);
        case "second":
            return Object.assign({ phase: "second", email: ui.authEmail || "", backup: Boolean(ui.authBackup), busy: false }, base);
        case "setup":
            return Object.assign({ phase: "setup" }, base);
        case "workspace":
            return Object.assign({ phase: "workspace", picking: "" }, base);
        case "retry":
            return Object.assign({ phase: "retry", busy: false }, base);
        default:
            return Object.assign({ phase: "email", busy: false }, base);
    }
}

module.exports = { CLOSED, MESSAGES, step, project, fromSample };

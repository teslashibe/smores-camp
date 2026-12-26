// The welcome page and the signed-in page: boards Desktop and DesktopSignedIn (`welcome`, `signed-in`).
// Exports `draw(view, screen, camp)`, the node for the whole window in the window's overlay layer, and
// `install(camp)`.
//
// `welcome` is the first thing a new profile sees. Its two buttons:
//   Try for free     `camp.actions.welcome.startFree()`: no S’more account, on to set-up
//   Log in           looks for S’more first, then `camp.actions.welcome.signIn()`, which sets
//                    `camp.state.welcomeAuth` to "signin" and opens the browser. While it looks the
//                    card says so in one line under the buttons; when S’more cannot be reached that
//                    line says so and no browser opens
// `signed-in` is what follows a sign-in that ended in the browser. init.js routes here by the name
// `signed-in`; live that is while `camp.state.authStep` is "done". Its button, Open Camp, runs the
// plugin command `run-setup`.
//
// Neither board shows sample content (no name, email, count or time), so a forced screen and a live
// one draw the same page and nothing here reads `camp.sample()`.

const ui = require("@opencode/ui");
const kit = require("./kit");
const parts = require("./parts");

// The boards' words, by the screen's name. The wordmark differs between the two boards as drawn.
// No phrase here names a platform. Each is read from the plugin's catalog under the screen's
// prefix in `CATALOG` (`welcome.page.title`, `signedIn.open`); the English here shows when the
// catalog lacks a key.
const CATALOG = { welcome: "welcome.page", "signed-in": "signedIn" };
const WORDS = {
    welcome: {
        wordmark: "S’mores",
        title: "Welcome to Camp",
        lede: "Camp is a free to use platform that allows you to use any AI platform to get your work done",
        free: "Try for free",
        login: "Already using S’mores? Log in",
    },
    "signed-in": {
        wordmark: "S’more",
        title: "You’re signed in",
        lede: "Go back to Camp to finish set-up",
        open: "Open Camp",
        close: "You can close this tab",
        owner: "© 2026 Zero Human Robot Corporation",
        terms: "Terms",
        privacy: "Privacy",
    },
};
// The plugin command Open Camp runs, as the app names it: plugin id, then the command's own id.
const RUN_SETUP = "smore-openwork.run-setup";
// Asked for before the browser opens, with no sign-in attached: any answer means S’more is in reach.
const REACH_PATH = "/api/me";
const REACH_TIMEOUT_S = 6;
// A whole-window page's top row, with the wordmark on its centre line.
const HEADER_H = 64;

// The Log in button, one value and one transition function.
//   idle      nothing asked
//   checking  looking for S’more before the browser opens. The card says so in one line, the
//             button keeps its look and the keyboard's place, and a second press does nothing
//   offline   S’more could not be reached: the same line says so until the next press
// Events: "press" (Log in), "reached", "unreached", "leave" (Try for free).
function step(state, event) {
    if (event === "leave") return { state: "idle" };
    if (event === "press") return state === "checking" ? { state } : { state: "checking", effect: "look" };
    if (state !== "checking") return { state };
    if (event === "reached") return { state: "idle", effect: "signIn" };
    if (event === "unreached") return { state: "offline" };
    return { state };
}

// The words of the screen `name`, each the catalog's when it has the key.
function wordsOf(camp, name) {
    const I18n = camp.ctx.GetService("I18n");
    const words = {};
    for (const key of Object.keys(WORDS[name])) {
        const id = `${CATALOG[name]}.${key}`;
        words[key] = I18n.Has(id) ? I18n.T(id) : WORDS[name][key];
    }
    return words;
}

// One Log in state a window: `camp` is the window's own handle.
const LOGIN = new WeakMap();

function loginOf(camp) {
    return LOGIN.get(camp) || "idle";
}

function send(camp, event) {
    const next = step(loginOf(camp), event);
    LOGIN.set(camp, next.state);
    camp.actions.bump();
    if (next.effect === "look") task.spawn(look, camp);
    if (next.effect === "signIn" && camp.readOnboarding().stage === "welcome") camp.actions.welcome.signIn();
}

async function look(camp) {
    const origin = camp.session && camp.session.origin;
    const answer = origin
        ? await camp.ctx.GetService("Http").FetchAsync({ url: origin + REACH_PATH, method: "GET", headers: { accept: "application/json" }, timeout: REACH_TIMEOUT_S }).catch(() => null)
        : null;
    if (task.signal.aborted) return;
    send(camp, answer && typeof answer.status === "number" && answer.status > 0 ? "reached" : "unreached");
}

function pressLogin(camp) {
    // A forced screen reaches nothing outside its window, so it goes straight to the sign-in page.
    if (camp.forced) return camp.actions.welcome.signIn();
    send(camp, "press");
}

function pressFree(camp) {
    send(camp, "leave");
    camp.actions.welcome.startFree();
}

function openCamp(camp) {
    camp.ctx.GetService("Commands").Run(RUN_SETUP);
}

// The 64 high top row with the wordmark. `pad` is the board's own padding before the wordmark's
// 8: 24 on the welcome page, 32 on the web-style pages. The window's own buttons come first:
// `insets` is `parts.windowInsets`' answer.
function header(insets, pad, word) {
    return ui.row({ key: "welcome-top", w: "full", h: HEADER_H, pl: insets.start + pad, pr: insets.end + pad, align: "center", shrink: false }, [
        kit.brand({ key: "welcome-brand", text: word }),
    ]);
}

// The plate, 480 wide, or the window less 16 a side where the window is narrower.
function plate(key, label, align, kids) {
    return ui.box({ key: `${key}-fit`, w: "full", maxW: 480, shrink: false, role: "group", label }, [
        kit.plate({ key, w: "full", pad: 40, gap: 20, align }, kids),
    ]);
}

// The title over the lede. The host does not break inside a word, so the column cuts a word wider
// than itself at its own edge, and it cannot run across the plate and the window.
function words(title, lede, align) {
    return ui.col({ w: "full", gap: 4, align, clip: true }, [
        kit.text(title, "displayTitle", "text-strong", { role: "heading", wrap: true, textAlign: align, w: "full" }),
        kit.text(lede, "webLede", "text-muted", { wrap: true, textAlign: align, w: "full" }),
    ]);
}

// The one line under the welcome buttons: looking for S’more, or not finding it. Both take the
// same room, so the card keeps one height from the press to the answer.
function loginLine(camp, login) {
    if (login === "idle") return null;
    const offline = login === "offline";
    const I18n = camp.ctx.GetService("I18n");
    return kit.text(I18n.T(offline ? "account.unreachable" : "welcome.looking"), "webSmall", offline ? "status-danger" : "text-muted", {
        key: offline ? "welcome-offline" : "welcome-looking",
        role: offline ? "alert" : "status",
        wrap: true,
        textAlign: "center",
        w: "full",
    });
}

function welcomePage(view, camp, insets) {
    const text = wordsOf(camp, "welcome");
    const login = loginOf(camp);
    return ui.box({ key: "smore-welcome-splash", w: "full", h: "full", fill: "bg-base", clip: true }, [
        // The winter camp scene across the bottom of the window (`.oc-art`, 1440 x 760).
        camp.campScene(view, { placement: "welcome" }),
        ui.col({ key: "welcome-column", w: "full", h: "full", raise: true }, [
            header(insets, 24, text.wordmark),
            // The card sits in the middle of the window: the room under the 64 high header, less
            // the same 64 at the bottom. Where the window is too short for it the middle scrolls,
            // so the card never rises over the wordmark or the window's own buttons. The two
            // springs share what room is left and give it all up when there is none, so a card
            // taller than the room starts at the top, where scrolling can reach all of it.
            ui.col({ key: "welcome-middle", w: "full", grow: 1, minH: 0, px: 16, pb: HEADER_H, align: "center", scrollY: true }, [
                ui.box({ grow: 1 }, []),
                plate("smore-welcome-card", text.title, "center", [
                    words(text.title, text.lede, "center"),
                    ui.col({ w: "full", gap: 8 }, [
                        kit.webButton({ key: "welcome-start-free", text: text.free, variant: "go", full: true, onPress: view.Handler(() => pressFree(camp)) }),
                        kit.webButton({ key: "welcome-sign-in", text: text.login, variant: "line", full: true, onPress: view.Handler(() => pressLogin(camp)) }),
                    ]),
                    loginLine(camp, login),
                ]),
                ui.box({ grow: 1 }, []),
            ]),
        ]),
    ]);
}

function signedInPage(view, camp, insets) {
    const text = wordsOf(camp, "signed-in");
    return ui.col({ key: "smore-signed-in", w: "full", h: "full", fill: "bg-weak", scrollY: true }, [
        header(insets, 32, text.wordmark),
        ui.col({ key: "signed-in-main", w: "full", grow: 1, pt: 40, px: 20, pb: 64, align: "center", shrink: false }, [
            plate("smore-signed-in-card", text.title, undefined, [
                words(text.title, text.lede, undefined),
                kit.webButton({ key: "signed-in-open", text: text.open, variant: "go", full: true, onPress: view.Handler(() => openCamp(camp)) }),
                ui.col({ w: "full", clip: true }, [kit.text(text.close, "webSmall", "text-muted", { wrap: true })]),
            ]),
        ]),
        ui.row({ key: "signed-in-foot", w: "full", pad: 20, gap: 20, justify: "center", align: "center", wrap: true, shrink: false }, [
            // Plain words on the board, not links. In a window too narrow for one row each wraps.
            kit.text(text.owner, "webFooter", "text-muted", { wrap: true, textAlign: "center", shrink: true }),
            kit.text(text.terms, "webFooter", "text-muted", { wrap: true, textAlign: "center", shrink: true }),
            kit.text(text.privacy, "webFooter", "text-muted", { wrap: true, textAlign: "center", shrink: true }),
        ]),
    ]);
}

function draw(view, screen, camp) {
    kit.begin(view);
    const signedIn = screen.name === "signed-in";
    const I18n = camp.ctx.GetService("I18n");
    const insets = parts.windowInsets({ Layout: camp.ctx.GetService("Layout"), I18n, App: camp.ctx.GetService("App") });
    const scene = signedIn ? "" : camp.campScene.state(view).status;
    const version = `${screen.name}:${camp.changed.Version()}:${view.dark ? "d" : "l"}:${scene}:${loginOf(camp)}:${insets.start}:${insets.end}:${I18n.Locale()}`;
    return view.Memo("welcome-page", version, () => (signedIn ? signedInPage(view, camp, insets) : welcomePage(view, camp, insets)));
}

function install(camp) {
    kit.init(camp.ctx);
}

module.exports = { draw, install };

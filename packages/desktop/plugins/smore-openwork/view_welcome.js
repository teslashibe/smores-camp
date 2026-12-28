const ui = require("@opencode/ui");
const kit = require("./kit");
const parts = require("./parts");

const CATALOG = { welcome: "welcome.page", "signed-in": "signedIn" };
const WORDS = {
    welcome: {
        wordmark: "S’more",
        title: "Welcome to Camp",
        lede: "Camp is a free to use platform that allows you to use any AI platform to get your work done",
        free: "Try for free",
        login: "Already using S’more? Log in",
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
const RUN_SETUP = "smore-openwork.run-setup";
const REACH_PATH = "/api/me";
const REACH_TIMEOUT_S = 6;
const HEADER_H = 64;

function step(state, event) {
    if (event === "leave") return { state: "idle" };
    if (event === "press") return state === "checking" ? { state } : { state: "checking", effect: "look" };
    if (state !== "checking") return { state };
    if (event === "reached") return { state: "idle", effect: "signIn" };
    if (event === "unreached") return { state: "offline" };
    return { state };
}

function wordsOf(camp, name) {
    const I18n = camp.ctx.GetService("I18n");
    const words = {};
    for (const key of Object.keys(WORDS[name])) {
        const id = `${CATALOG[name]}.${key}`;
        words[key] = I18n.Has(id) ? I18n.T(id) : WORDS[name][key];
    }
    return words;
}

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

function header(insets, pad, word) {
    return ui.row({ key: "welcome-top", w: "full", h: HEADER_H, pl: insets.start + pad, pr: insets.end + pad, align: "center", shrink: false }, [
        kit.brand({ key: "welcome-brand", text: word }),
    ]);
}

function plate(key, label, align, kids) {
    return ui.box({ key: `${key}-fit`, w: "full", maxW: 480, shrink: false, role: "group", label }, [
        kit.plate({ key, w: "full", pad: 40, gap: 20, align }, kids),
    ]);
}

function words(title, lede, align) {
    return ui.col({ w: "full", gap: 4, align, clip: true }, [
        kit.text(title, "displayTitle", "text-strong", { role: "heading", wrap: true, textAlign: align, w: "full" }),
        kit.text(lede, "webLede", "text-muted", { wrap: true, textAlign: align, w: "full" }),
    ]);
}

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

function welcomePage(view, camp, insets, revisit = false) {
    const text = wordsOf(camp, "welcome");
    const login = loginOf(camp);
    return ui.box({ key: "smore-welcome-splash", w: "full", h: "full", fill: "bg-base", clip: true }, [
        camp.campScene(view, { placement: "welcome" }),
        ui.col({ key: "welcome-column", w: "full", h: "full", raise: true }, [
            header(insets, 24, text.wordmark),
            ui.col({ key: "welcome-middle", w: "full", grow: 1, minH: 0, px: 16, pb: HEADER_H, align: "center", scrollY: true }, [
                ui.box({ grow: 1 }, []),
                plate("smore-welcome-card", text.title, "center", [
                    words(text.title, text.lede, "center"),
                    revisit ? kit.webButton({ key: "welcome-return", text: "Return to Camp", variant: "go", full: true,
                        onPress: view.Handler(() => camp.pages.closePage()) }) : ui.col({ w: "full", gap: 8 }, [
                        kit.webButton({ key: "welcome-start-free", text: text.free, variant: "go", full: true, onPress: view.Handler(() => pressFree(camp)) }),
                        kit.webButton({ key: "welcome-sign-in", text: text.login, variant: "line", full: true, onPress: view.Handler(() => pressLogin(camp)) }),
                    ]),
                    revisit ? null : loginLine(camp, login),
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
    if (camp.forced) return;
    camp.pages.addPage({
        id: "camp-welcome",
        render(view) {
            kit.begin(view);
            const service = (name) => camp.ctx.GetService(name);
            const insets = parts.windowInsets({ Layout: service("Layout"), I18n: service("I18n"), App: service("App") });
            return welcomePage(view, camp, insets, true);
        },
    });
    camp.ctx.AddCommand({
        id: "reopen-welcome",
        title: "S’more Camp · Show Welcome",
        section: "general",
        enabled: () => camp.readOnboarding().stage === "done",
        run() {
            if (camp.readOnboarding().stage === "done") camp.pages.openPage("camp-welcome");
        },
    });
}

module.exports = { draw, install };

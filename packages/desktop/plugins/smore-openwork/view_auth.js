// Signing up and in: boards DesktopSignIn, DesktopSignUp, DesktopSignInWorkspace and DesktopPaid
// (`signin`, `signup`, `signin-workspace`, `paid`). On the design they are pages of S’more's web
// site; here each is a page of the app's own, drawn over the whole window.
//
// Exports `draw(view, screen, camp)` and `install(camp)`. `screen.hook` is "overlay" for the whole
// window (the welcome page's in-app sign-in) and "signin" for the inside of the Sign in dialog.
//
// What it draws comes from the sign-in's one state, `camp.flow.auth()` (auth_flow.js lists its
// phases), and every press is one of `camp.actions.auth`'s events:
//   email      DesktopSignIn or DesktopSignUp, by `mode`: Continue sends the code
//   code       the emailed code (no board): Verify, Send it again, Use a different email
//   second     the account's second step (no board)
//   setup      the workspace asks for two-step sign-in, set up in the web app (no board)
//   workspace  DesktopSignInWorkspace: a row opens that workspace
//   browser    waiting on the browser (no board): Start again, Use an email code instead
//   retry      signed in, the workspaces could not be read (no board)
// `paid` is drawn only as its forced screen: the app has no page of its own for a checkout that
// came back, which the credits dialog's done state shows.
//
// Live, the pages show where the welcome page's Log in leads: it opens the browser and shows the
// browser page here, whose "Use an email code instead" opens DesktopSignIn. That page's "Get
// started for free" opens DesktopSignUp, and its "Sign in" goes back. After the code, an account
// with more than one workspace sees DesktopSignInWorkspace. The Sign in dialog draws the same
// pages smaller. A forced screen draws its board from SAMPLES below and changes nothing.

const ui = require("@opencode/ui");
const kit = require("./kit");
const parts = require("./parts");
const accountView = require("./account_view");

// The boards' words, character for character, and the words of the pages no board draws.
const WORDS = {
    wordmark: "S’more",
    owner: "© 2026 Zero Human Robot Corporation",
    terms: "Terms",
    privacy: "Privacy",
    steps: "Sign-in steps",
    step: { email: "Email", code: "Email code", second: "Second step", workspace: "Workspace" },
    signin: {
        title: "Sign in to S’more",
        lede: "Use all the features of S’more Camp on your computer and in the cloud",
        ask: "New here?",
        other: "Get started for free",
    },
    signup: {
        title: "Get started for free",
        lede: "Create a S’more account to access all of the features of the S’more platform",
        ask: "Have an account?",
        other: "Sign in",
    },
    name: "Your name",
    email: "Work email",
    emailHint: "We’ll email you a six-digit code",
    continue: "Continue",
    whereTo: "Where to?",
    whereToLine: "Your pick opens first next time",
    paidLede: "Go back to S’more Camp to carry on",
    paidOpen: "Open S’more Camp",
    paidClose: "You can close this tab",
    // No board draws what follows.
    back: "Back",
    codeTitle: "Check your email",
    codeLede: "We sent a code to {email}",
    codeLabel: "Six-digit code",
    codeHint: "Enter the code here within 10 minutes",
    verify: "Verify",
    resendIn: "Send again in 0:{seconds}",
    resend: "Send it again",
    otherEmail: "Use a different email",
    secondApp: "Enter the code from your authenticator app",
    secondBackup: "Enter one of your backup codes",
    backupLabel: "Backup code",
    useApp: "Use your authenticator app",
    useBackup: "Use a backup code",
    setupTitle: "Set up two-step sign-in first",
    setupLede: "Your workspace asks for it, and you set it up in the web app",
    openWeb: "Open S’more in your browser",
    startAgain: "Start again",
    opening: "Opening your browser…",
    confirm: "Confirm {match} in your browser to connect {computer}",
    signingIn: "Signing in…",
    native: "Use an email code instead",
    retry: "Retry",
    otherAccount: "Use another account",
    noWorkspaces: "No workspaces yet",
};

// This platform's words: the Mac's are the boards'.
const PLATFORM = {
    macos: { computer: "this Mac" },
    other: { computer: "this computer" },
};

// What the forced screens show, by the screen's name. The board's step count is the board's, and
// a live sign-in counts the steps the person really sees (`stepsOf`).
const SAMPLES = {
    signin: { email: "dana@larkfield.example", steps: { names: ["email", "code", "workspace"], at: 1 } },
    signup: { name: "Dana Kim", email: "dana@larkfield.example", steps: { names: ["email", "code"], at: 1 } },
    "signin-workspace": {
        steps: { names: ["email", "code", "workspace"], at: 3 },
        rows: [
            { id: "larkfield", letter: "L", name: "Larkfield", line: "Admin, 4 people, free trial", mark: "check" },
            { id: "dana", letter: "D", name: "Dana’s own workspace", line: "Personal, only you", mark: "chevron-right" },
        ],
    },
    paid: { title: "50,000 credits added" },
};

// The page's top row and its plate, as the boards measure them.
const HEADER_H = 64;
const PLATE_MIN = 256;
// Sign-up: the camp scene is pulled up by 22% of the page and is 760/1440 of it tall, so the page
// under the plate is 8.8 (22% of the 40 the scene is wider than the main column) plus 0.3078 of
// the width tall, and camp_scene.js hangs the scene from its bottom edge.
const SCENE_PAD = 8.8;
const SCENE_RISE = 760 / 1440 - 0.22;

function draw(view, screen, camp) {
    kit.begin(view);
    const flow = camp.flow.auth();
    const Layout = camp.ctx.GetService("Layout");
    const App = camp.ctx.GetService("App");
    const insets = parts.windowInsets({ Layout, I18n: camp.ctx.GetService("I18n"), App });
    const words = PLATFORM[App.Platform] || PLATFORM.other;
    const editors = camp.editors;
    const scene = screen.hook === "overlay" && withScene(screen, flow) ? camp.campScene.state(view).status : "";
    const version = [
        screen.hook,
        screen.name,
        camp.changed.Version(),
        camp.account ? camp.account.version() : "",
        view.dark ? "d" : "l",
        scene,
        insets.start,
        insets.end,
        editors.authName.Version(),
        editors.authEmail.Version(),
        editors.authCode.Version(),
        editors.authSecond.Version(),
        editors.authFind ? editors.authFind.Version() : "",
    ].join(":");
    const at = { view, screen, camp, flow, words, mode: pageMode(screen, flow), compact: screen.hook === "signin" };
    if (at.compact) return view.Memo("auth-dialog", version, () => dialogBody(at));
    return view.Memo("auth-page", version, () => page(at, insets));
}

function install(camp) {
    kit.init(camp.ctx);
}

// The camp scene is behind the sign-up pages: the email (DesktopSignUp) and the code after it.
function withScene(screen, flow) {
    return pageMode(screen, flow) === "signup" && (flow.phase === "email" || flow.phase === "code") && !(screen.forced && screen.name === "paid");
}

// "signin" or "signup": the sign-in's own, or the board's while nothing has started.
function pageMode(screen, flow) {
    if (flow.mode) return flow.mode;
    return screen.name === "signup" ? "signup" : "signin";
}

// ── The page ──────────────────────────────────────────────────────────────────────────────────

function page(at, insets) {
    const paid = at.screen.forced && at.screen.name === "paid";
    // Back is the live page's own way out, on every step; the boards draw none.
    const back = at.screen.forced ? null : at.view.Handler(() => at.camp.actions.auth.back());
    const head = header(insets, back, at.camp.ctx.GetService("I18n").Direction() === "rtl");
    const kids = paid ? paidKids(at) : pageKids(at);
    const label = paid ? SAMPLES.paid.title : titleOf(at);
    const wrap = ui.col({ key: "auth-wrap", w: "full", maxW: 480, gap: 24, align: "center", shrink: false }, [
        paid ? null : steps(at),
        plate("auth-plate", label, paid ? undefined : PLATE_MIN, kids),
    ]);
    const scene = !paid && withScene(at.screen, at.flow);
    const main = ui.col({ key: "auth-main", w: "full", grow: scene ? undefined : 1, pt: 40, px: 20, pb: scene ? 0 : 64, align: "center", shrink: false }, [wrap]);
    if (!scene) return sheet([head, main, footer()]);
    // DesktopSignUp: the camp scene behind the page, its base under the footer. The page is taller
    // than the window, so it scrolls.
    return sheet([
        ui.box({ key: "auth-upper", w: "full", grow: 1, shrink: false, clip: true }, [
            at.camp.campScene(at.view, { placement: "signup", key: "auth-scene" }),
            ui.col({ key: "auth-raised", w: "full", raise: true }, [
                head,
                main,
                ui.box({ key: "auth-scene-pad", w: "full", h: SCENE_PAD, shrink: false }),
                ui.box({ key: "auth-scene-room", w: "full", aspect: 1 / SCENE_RISE, shrink: false }),
            ]),
        ]),
        footer(),
    ]);
}

// The page scrolls in the window. Its ground is as tall as the page, and at least the window.
function sheet(kids) {
    return ui.col({ key: "auth-page", w: "full", h: "full", scrollY: true }, [
        ui.col({ key: "auth-sheet", w: "full", grow: 1, shrink: false, fill: "bg-weak" }, kids),
    ]);
}

// The 64 high top row: the flame and the wordmark, and Back on a live page.
function header(insets, back, rtl) {
    return ui.row({ key: "auth-top", w: "full", h: HEADER_H, pl: insets.start + 32, pr: insets.end + 24, align: "center", shrink: false }, [
        kit.brand({ key: "auth-brand", text: WORDS.wordmark }),
        back ? ui.spacer({ grow: 1 }) : null,
        back ? kit.button({ key: "auth-back", text: WORDS.back, variant: "ghost", icon: rtl ? "arrow-right" : "arrow-left", onPress: back }) : null,
    ]);
}

// The plate, 480 wide, or the window less 20 a side where the window is narrower.
function plate(key, label, minH, kids) {
    return ui.box({ key: `${key}-fit`, w: "full", maxW: 480, shrink: false, role: "group", label }, [
        kit.plate({ key, w: "full", pad: 40 }, [ui.col({ key: `${key}-body`, w: "full", gap: 20, minH }, kids)]),
    ]);
}

// Plain words on the boards, not links. In a window too narrow for one row each wraps.
function footer() {
    return ui.row({ key: "auth-foot", w: "full", pad: 20, gap: 20, justify: "center", align: "center", wrap: true, shrink: false }, [
        kit.text(WORDS.owner, "webFooter", "text-muted", { wrap: true, textAlign: "center", shrink: true }),
        kit.text(WORDS.terms, "webFooter", "text-muted", { wrap: true, textAlign: "center", shrink: true }),
        kit.text(WORDS.privacy, "webFooter", "text-muted", { wrap: true, textAlign: "center", shrink: true }),
    ]);
}

// The Sign in dialog: the same pages under the dialog's own title.
function dialogBody(at) {
    if (at.flow.phase === "closed" || at.flow.phase === "done") return ui.col({ key: "auth-dialog", w: "full" }, []);
    return ui.col({ key: "auth-dialog", w: "full", h: "full", scrollY: true, pad: 20, gap: 16 }, [steps(at), ui.col({ key: "auth-dialog-body", w: "full", gap: 20 }, pageKids(at))]);
}

// ── Steps ─────────────────────────────────────────────────────────────────────────────────────

// "Email" and "Step 1 of 2" over one bar per step. Live, an earlier bar goes back to the email.
function steps(at) {
    const known = at.screen.forced ? SAMPLES[at.screen.name] : null;
    const count = known && known.steps ? known.steps : stepsOf(at.flow);
    if (!count) return null;
    const restart = at.view.Handler(() => at.camp.actions.auth.start(at.mode, true));
    const back = !at.screen.forced && (at.flow.phase === "code" || at.flow.phase === "second" || at.flow.phase === "setup");
    return ui.col({ key: "auth-steps-group", w: "full", role: "group", label: WORDS.steps, shrink: false }, [
        kit.stepBars({
            key: "auth-steps",
            title: WORDS.step[count.names[count.at - 1]],
            step: `Step ${count.at} of ${count.names.length}`,
            count: count.names.length,
            at: count.at,
            onPress: (n) => (back && n === 1 ? restart : undefined),
        }),
    ]);
}

// The steps a live sign-in has shown and is on. The browser page and Retry have no bars.
function stepsOf(flow) {
    if (flow.phase === "email") return { names: ["email", "code"], at: 1 };
    if (flow.phase === "code") return { names: ["email", "code"], at: 2 };
    if (flow.phase === "second" || flow.phase === "setup") return { names: ["email", "code", "second"], at: 3 };
    if (flow.phase !== "workspace") return null;
    const names = ["email", "code"].concat(flow.second ? ["second"] : [], ["workspace"]);
    return { names, at: names.length };
}

// ── What a page holds ─────────────────────────────────────────────────────────────────────────

function titleOf(at) {
    if (at.flow.phase === "code") return WORDS.codeTitle;
    if (at.flow.phase === "second") return WORDS.step.second;
    if (at.flow.phase === "setup") return WORDS.setupTitle;
    if (at.flow.phase === "workspace") return WORDS.whereTo;
    return WORDS[at.mode].title;
}

function pageKids(at) {
    const phase = at.flow.phase;
    if (phase === "code") return codeKids(at);
    if (phase === "second") return secondKids(at);
    if (phase === "setup") return setupKids(at);
    if (phase === "workspace") return workspaceKids(at);
    if (phase === "browser") return browserKids(at);
    if (phase === "retry") return retryKids(at);
    return emailKids(at);
}

// DesktopSignIn and DesktopSignUp.
function emailKids(at) {
    const text = WORDS[at.mode];
    const sample = at.screen.forced ? SAMPLES[at.mode] : null;
    const auth = at.camp.actions.auth;
    const send = at.view.Handler(() => auth.sendCode());
    return [
        words(at, text.title, text.lede),
        at.mode === "signup" ? field(at, { key: "auth-name", label: WORDS.name, editor: at.camp.editors.authName, value: sample && sample.name, onSubmit: send }) : null,
        field(at, { key: "auth-email", label: WORDS.email, hint: WORDS.emailHint, editor: at.camp.editors.authEmail, value: sample && sample.email, onSubmit: send }),
        error(at),
        // kit.webButton has no busy look of its own (kit.button has a spinner), so a button that
        // waits for S’more is drawn disabled: dimmed and out of the Tab order until the answer.
        kit.webButton({ key: "auth-continue", text: WORDS.continue, variant: "go", full: true, busy: at.flow.busy, disabled: at.flow.busy, onPress: send }),
        small(at, text.ask, [kit.webLink({ key: "auth-switch", text: text.other, onPress: at.view.Handler(() => auth.start(at.mode === "signup" ? "signin" : "signup", true)) })]),
    ];
}

function codeKids(at) {
    const auth = at.camp.actions.auth;
    const verify = at.view.Handler(() => auth.verify());
    const cool = at.flow.cool || 0;
    return [
        words(at, WORDS.codeTitle, WORDS.codeLede.replace("{email}", at.flow.email || "")),
        field(at, { key: "auth-code", label: WORDS.codeLabel, hint: WORDS.codeHint, editor: at.camp.editors.authCode, onSubmit: verify }),
        error(at),
        kit.webButton({ key: "auth-verify", text: WORDS.verify, variant: "go", full: true, busy: at.flow.busy, disabled: at.flow.busy, onPress: verify }),
        ui.row({ key: "auth-code-links", w: "full", gap: 16, align: "center", wrap: true }, [
            cool > 0
                ? kit.text(WORDS.resendIn.replace("{seconds}", String(cool).padStart(2, "0")), "webStep", "text-muted", { key: "auth-resend-wait", role: "status" })
                : kit.webLink({ key: "auth-resend", text: WORDS.resend, onPress: at.view.Handler(() => auth.sendCode()) }),
            kit.webLink({ key: "auth-other-email", text: WORDS.otherEmail, onPress: at.view.Handler(() => auth.start(at.mode, true)) }),
        ]),
    ];
}

function secondKids(at) {
    const auth = at.camp.actions.auth;
    const second = at.view.Handler(() => auth.second());
    const backup = Boolean(at.flow.backup);
    return [
        words(at, WORDS.step.second, backup ? WORDS.secondBackup : WORDS.secondApp),
        field(at, { key: "auth-second", label: backup ? WORDS.backupLabel : WORDS.codeLabel, editor: at.camp.editors.authSecond, onSubmit: second }),
        error(at),
        kit.webButton({ key: "auth-second-verify", text: WORDS.verify, variant: "go", full: true, busy: at.flow.busy, disabled: at.flow.busy, onPress: second }),
        small(at, "", [kit.webLink({ key: "auth-backup", text: backup ? WORDS.useApp : WORDS.useBackup, onPress: at.view.Handler(() => auth.toggleBackup()) })]),
    ];
}

function setupKids(at) {
    const auth = at.camp.actions.auth;
    return [
        words(at, WORDS.setupTitle, WORDS.setupLede),
        kit.webButton({ key: "auth-open-web", text: WORDS.openWeb, variant: "go", full: true, onPress: at.view.Handler(() => auth.openWeb()) }),
        small(at, "", [kit.webLink({ key: "auth-restart", text: WORDS.startAgain, onPress: at.view.Handler(() => auth.start(at.mode, true)) })]),
    ];
}

// DesktopSignInWorkspace. Live, the list matches the web workspace picker: saved first then A-Z,
// a Find a workspace box above eight rows, Last opened / All workspaces sections, and a tick on the saved row.
function workspaceKids(at) {
    const rtl = at.camp.ctx.GetService("I18n").Direction() === "rtl";
    const auth = at.camp.actions.auth;
    if (at.screen.forced) return [words(at, WORDS.whereTo, WORDS.whereToLine), kit.list({ key: "auth-workspaces", inDialog: true }, SAMPLES["signin-workspace"].rows.map((row, i) => kit.row({ key: `auth-ws-${row.id}`, first: i === 0, label: row.name, inert: at.screen.forced ? undefined : Boolean(at.flow.picking) && at.flow.picking !== row.id }, [
        kit.workspaceBadge(row.letter),
        ui.col({ grow: 1, minW: 0 }, [
            kit.text(row.name, "webRowTitle", "text-strong", { truncate: true }),
            kit.text(row.line, "webRowSub", "text-muted", { truncate: true }),
        ]),
        kit.icon(rtl && row.mark === "chevron-right" ? "chevron-left" : row.mark, 18, "text-muted"),
    ]))), error(at)];
    const account = at.camp.account;
    const state = account ? account.state() : null;
    const env = { t: account ? account.text : (k) => k, num: account ? account.num : String };
    const workspaces = state && state.phase === "choosing" ? state.workspaces : [];
    const onboarding = at.camp.readOnboarding ? at.camp.readOnboarding() : {};
    const first = String(onboarding.name || "").trim().split(/\s+/)[0] || "";
    const saved = (state && state.saved) || "";
    const ordered = accountView.orderWorkspaces(env, workspaces, saved, first);
    const many = ordered.length > 8;
    const editor = at.camp.editors.authFind;
    const find = many && editor ? editor.Text() : "";
    const shown = many ? accountView.matchWorkspaces(env, ordered, find, first) : ordered;
    const sections = many && !find.trim() && Boolean(saved) && ordered[0] && ordered[0].id === saved;
    const rows = shown.map((workspace, i) => {
        const name = accountView.workspaceRowName(env, workspace, first);
        const left = accountView.initial(name);
        const current = Boolean(saved) && workspace.id === saved;
        const mark = current || at.flow.picking === workspace.id ? "check" : "chevron-right";
        return kit.row({ key: `auth-ws-${workspace.id}`, first: i === 0 || (sections && i === 1), label: name, onPress: at.view.Handler(() => auth.pick(workspace.id)), inert: Boolean(at.flow.picking) && at.flow.picking !== workspace.id }, [
            kit.workspaceBadge(left),
            ui.col({ grow: 1, minW: 0 }, [
                kit.text(name, "webRowTitle", "text-strong", { truncate: true }),
                kit.text(accountView.workspaceLine(env, workspace), "webRowSub", "text-muted", { truncate: true }),
            ]),
            kit.icon(rtl && mark === "chevron-right" ? "chevron-left" : mark, 18, "text-muted"),
        ]);
    });
    const list = [];
    if (sections) list.push(ui.frame({ key: "auth-ws-last", w: "full", px: 16, pt: 12, pb: 4 }, [kit.text(env.t("workspace.lastOpened"), "webHint", "text-muted")]));
    rows.forEach((row, i) => {
        if (sections && i === 1) list.push(ui.frame({ key: "auth-ws-all", w: "full", px: 16, pt: 12, pb: 4 }, [kit.text(env.t("workspace.all"), "webHint", "text-muted")]));
        list.push(row);
    });
    if (!rows.length) list.push(ui.col({ key: "auth-ws-none", w: "full", px: 16, py: 16 }, [kit.text(many && find.trim() ? env.t("workspace.none", { text: find.trim() }) : WORDS.noWorkspaces, "webSmall", "text-muted", { wrap: true })]));
    const findBox = many && editor ? kit.webField({ key: "auth-ws-find", editor, placeholder: env.t("workspace.find"), w: "full" }) : null;
    return [words(at, WORDS.whereTo, WORDS.whereToLine), findBox, kit.list({ key: "auth-workspaces", inDialog: true, scrollY: many, maxH: many ? 332 : undefined }, list), error(at)];
}

function liveRows(at) {
    const account = at.camp.account;
    const state = account ? account.state() : null;
    if (!state || state.phase !== "choosing") return [];
    const env = { t: account.text, num: account.num };
    return state.workspaces.map((workspace) => ({
        id: workspace.id,
        letter: accountView.initial(workspace.name),
        name: workspace.name,
        line: accountView.workspaceLine(env, workspace),
        mark: at.flow.picking === workspace.id ? "check" : "chevron-right",
    }));
}

// Waiting on the browser: the words it shows to match, then Start again or an emailed code.
function browserKids(at) {
    const text = WORDS[at.mode];
    const auth = at.camp.actions.auth;
    const wait = at.flow.wait;
    const line = wait === "opening" ? WORDS.opening
        : wait === "waiting" ? WORDS.confirm.replace("{match}", at.flow.match || "").replace("{computer}", at.words.computer)
        : wait === "exchanging" ? WORDS.signingIn : "";
    return [
        words(at, text.title, text.lede),
        line ? kit.text(line, "webLede", "text-strong", { key: "auth-browser-line", role: "status", wrap: true, w: "full" }) : null,
        error(at),
        kit.webButton({ key: "auth-browser-restart", text: WORDS.startAgain, variant: "go", full: true, busy: wait === "exchanging", disabled: wait === "exchanging", onPress: at.view.Handler(() => auth.start(at.mode, false)) }),
        wait === "exchanging" ? null : small(at, "", [kit.webLink({ key: "auth-native", text: WORDS.native, onPress: at.view.Handler(() => auth.start(at.mode, true)) })]),
    ];
}

function retryKids(at) {
    const text = WORDS[at.mode];
    const auth = at.camp.actions.auth;
    return [
        words(at, text.title, text.lede),
        error(at),
        kit.webButton({ key: "auth-retry", text: WORDS.retry, variant: "go", full: true, busy: at.flow.busy, disabled: at.flow.busy, onPress: at.view.Handler(() => auth.retry()) }),
        small(at, "", [kit.webLink({ key: "auth-other-account", text: WORDS.otherAccount, onPress: at.view.Handler(() => auth.otherAccount()) })]),
    ];
}

// DesktopPaid: drawn only as its forced screen, so nothing on it does anything.
function paidKids(at) {
    return [
        words(at, SAMPLES.paid.title, WORDS.paidLede),
        kit.webButton({ key: "auth-paid-open", text: WORDS.paidOpen, variant: "go", full: true }),
        ui.col({ w: "full", clip: true }, [kit.text(WORDS.paidClose, "webSmall", "text-muted", { wrap: true })]),
    ];
}

// ── Parts of a page ───────────────────────────────────────────────────────────────────────────

// The title over the lede. The dialog's is smaller: the dialog's own title is above it.
function words(at, title, lede) {
    return ui.col({ w: "full", gap: 4, clip: true }, [
        kit.text(title, at.compact ? "pageTitle" : "displayTitle", "text-strong", { role: "heading", wrap: true, w: "full" }),
        kit.text(lede, "webLede", "text-muted", { wrap: true, w: "full" }),
    ]);
}

// A field: the live editor. A forced board shows the value from SAMPLES; other forced pages show
// the sample's typed text, which init.js puts in the editor.
function field(at, o) {
    const forced = at.screen.forced;
    const fixed = forced && o.value !== undefined;
    return kit.webField({
        key: o.key,
        label: o.label,
        hint: o.hint,
        editor: fixed ? undefined : o.editor,
        value: fixed ? o.value : undefined,
        onSubmit: forced ? undefined : o.onSubmit,
    });
}

// The one plain line a refused step shows.
function error(at) {
    if (!at.flow.error) return null;
    return kit.text(at.flow.error, "webSmall", "status-danger", { key: "auth-error", role: "alert", wrap: true, w: "full" });
}

// `.small`: a muted line with its links.
function small(at, lead, links) {
    const rtl = at.camp.ctx.GetService("I18n").Direction() === "rtl";
    const prompt = lead ? kit.text(rtl ? lead : lead + " ", "webSmall", "text-muted") : null;
    return ui.row({ key: "auth-small", w: "full", align: "center", wrap: true, gap: rtl ? 4 : 0 }, [prompt].concat(links));
}

module.exports = { draw, install };

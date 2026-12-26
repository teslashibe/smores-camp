// The made-up state the `--openwork-screen` pictures show, in one place and keyed by the `sample`
// column of screens.js. Nothing here is read on a live run, and nothing here is ever saved: a
// forced screen's stores live in memory (readonly.js).
//
// A sample is plain data. init.js applies the parts it knows and hands the whole record to the
// module that draws the screen (`camp.sample()`), so a module adds its own fields beside these:
//   onboarding  a patch over the onboarding value (stage, account, email, name, connected)
//   ui          a patch over init.js's set-up and sign-in state (step, prov, welcomeAuth, authStep ...)
//   fields      text for the typed fields, by the editor's name in `camp.editors` (authEmail, authName, authCode,
//               localAddr, connectKey, veniceKey ...); a module's own editor reads its text from here too
//   authError   the sign-in refusal to show, as auth.js's messageFor takes it
//   local       what a local model server answered, by kind (ollama, lm)
//   bring       "bringing" or "brought": the copy part of the way through, or finished
//   account     the S’mores account behind the screen (see ACCOUNT below)
//   open        what to open once the window is up: { settings: pageId }, { draft: folder } or
//               { page: pageId }
//   add         the step of the add-a-team-member screens: team, own, jobs, tools or ready
//   memories    the saved memories the Memories page lists (MEMORIES, none saved, when left out)

const PERSON = { name: "Dana Kim", email: "dana@larkfield.example" };

const WORKSPACES = [
    { id: "larkfield", name: "Larkfield", personal: false, admin: true, people: 4 },
    { id: "dana", name: "Dana Kim", personal: true, admin: true, people: 1 },
];

const MODELS = [
    { id: "grok-4-7", name: "Grok 4.7", creditsIn: 2270, creditsOut: 6800 },
    { id: "deepseek-v4-pro", name: "DeepSeek V4 Pro", creditsIn: 1650, creditsOut: 4950 },
    { id: "kimi-k3", name: "Kimi K3", creditsIn: 3750, creditsOut: 18750 },
];

// What the memory helper answers to "list" when nothing is saved yet.
const MEMORIES = { version: 0, paused: false, notes: [] };

function billing(admin, credits) {
    return {
        available: true,
        admin,
        canBuy: admin,
        manageUrl: "",
        plan: null,
        credits,
        used: admin ? 0 : 20000,
        limit: admin ? null : 20000,
        plans: [
            { id: "pro", name: "Pro", priceCents: 1800, monthlyCredits: 20000, keepMonths: 1 },
            { id: "pro_plus", name: "Pro Plus", priceCents: 6800, monthlyCredits: 75000, keepMonths: 2 },
            { id: "max", name: "Max", priceCents: 20000, monthlyCredits: 225000, keepMonths: 3 },
        ],
        packs: [
            { pack: 0, credits: 10000, amountCents: 1000 },
            { pack: 1, credits: 50000, amountCents: 5000 },
            { pack: 2, credits: 200000, amountCents: 20000 },
        ],
    };
}

// The account's state as account_ui.js holds it, for a signed-in workspace.
function readyAccount(admin, credits) {
    const workspaces = WORKSPACES.map((w, i) => (i === 0 ? Object.assign({}, w, { admin }) : w));
    return {
        phase: "ready",
        attempt: 1,
        workspaces,
        workspace: workspaces[0],
        billing: { phase: "ready", data: billing(admin, credits) },
        models: MODELS,
        refused: "",
        turns: [],
    };
}

// ACCOUNT: `state` is "ready" (signed in, `admin` and `credits` say how), "choosing" (the
// workspace list at sign-in) or "out". `kind` is the account screen being shown ("page",
// "dialog", "dock" or "auth"), `open` what opens ("page", "workspaces" or "buy"), `buying` the
// buy dialog's state, and `check` asks the dialog to look for the payment once.
const BEHIND = { state: "ready", admin: true, credits: 2000 };
const SIGNED_IN = { stage: "done", account: "in", email: PERSON.email, connected: { venice: true } };
const SIGNED_IN_NAMED = Object.assign({}, SIGNED_IN, { name: PERSON.name });
const SIGNED_OUT = { stage: "done", account: "none", email: "", connected: { venice: true } };

function accountScreen(account) {
    return { onboarding: SIGNED_IN_NAMED, account: Object.assign({}, BEHIND, account) };
}

function buy(buying, more) {
    return accountScreen(Object.assign({ kind: "dialog", open: "buy", buying }, more || {}));
}

function authPage(mode, ui, fields) {
    return {
        onboarding: { stage: "welcome", account: "none" },
        ui: Object.assign({ welcomeAuth: mode, authEmail: PERSON.email }, ui || {}),
        fields: Object.assign({ authEmail: PERSON.email }, mode === "signup" ? { authName: PERSON.name } : {}, fields || {}),
    };
}

// A set-up step, signed in. `connected` is true on the steps that follow a connected platform.
function setupStep(ui, more, connected) {
    return Object.assign({
        onboarding: { stage: "setup", account: "in", email: PERSON.email, connected: connected ? { venice: true } : {} },
        ui,
        account: BEHIND,
    }, more || {});
}

function connect(prov, more) {
    return setupStep({ step: "connect", prov }, more);
}

const SAMPLES = {
    welcome: { onboarding: { stage: "welcome", account: "none" } },
    signup: authPage("signup"),
    "signup-code": authPage("signup", { authStep: "code", authCool: 30 }, { authCode: "482" }),
    signin: authPage("signin"),
    "signin-code": authPage("signin", { authStep: "code", authCool: 30 }, { authCode: "482" }),
    "signin-second": authPage("signin", { authStep: "second" }),
    "signin-wrong": Object.assign(authPage("signin", { authStep: "second" }), { authError: { reason: "code_wrong", attemptsLeft: 4 } }),
    "signin-backup": authPage("signin", { authStep: "second", authBackup: true }),
    "signin-setup": authPage("signin", { authStep: "setup" }),
    "signin-workspace": Object.assign(authPage("signin", { authStep: "workspace" }), { account: { state: "choosing", kind: "auth" } }),
    "signed-in": { onboarding: { stage: "welcome", account: "none" } },
    paid: { onboarding: { stage: "welcome", account: "none" } },
    theme: { onboarding: { stage: "welcome", account: "none" } },
    // The design parts' story pages stand over the app at rest: set-up finished, signed out.
    kit: { onboarding: { stage: "done", account: "none", email: "", connected: { venice: true } } },

    ask: setupStep({ step: "ask" }),
    looking: setupStep({ step: "looking" }),
    bring: setupStep({ step: "bring", open: { cc: true, "cc/sess": true } }),
    memories: setupStep({ step: "memories" }),
    bringing: setupStep({ step: "bringing" }, { bring: "bringing" }),
    brought: setupStep({ step: "brought" }, { bring: "brought" }),
    models: setupStep({ step: "models" }),
    "models-more": setupStep({ step: "models", moreOpen: true }),
    "models-none": setupStep({ step: "models-none" }),
    venice: setupStep({ step: "venice" }),
    work: setupStep({ step: "work" }, null, true),
    folder: setupStep({ step: "folder" }, null, true),
    "connect-anti": connect("anti"),
    "connect-gpt": connect("gpt"),
    "connect-claude": connect("claude"),
    "connect-claudeweb": connect("claude"),
    "connect-ali": connect("ali"),
    "connect-or": connect("or"),
    "connect-ollama": connect("ollama", { fields: { localAddr: "http://localhost:11434" } }),
    "connect-ollama-up": connect("ollama", {
        fields: { localAddr: "http://localhost:11434" },
        local: { ollama: { running: true, models: 3, list: ["qwen3:8b", "llama3.3", "deepseek-r1"], checked: true } },
    }),
    "connect-lm": connect("lm", { fields: { localAddr: "http://localhost:1234" } }),
    "connect-own": connect("own"),
    "connect-free": setupStep({ step: "connect-free" }),

    "tour-leader": { onboarding: SIGNED_OUT },
    "tour-team": { onboarding: SIGNED_OUT },
    "tour-home": { onboarding: SIGNED_OUT },
    google: { onboarding: SIGNED_OUT },
    "google-waiting": { onboarding: SIGNED_OUT },
    "google-done": { onboarding: SIGNED_OUT },
    // The camp leader's page, a team member's page and the session under the out of credits
    // notice are the app's own: it opens each from its own sample data, so nothing is opened here.
    "leader-ask-no-account": { onboarding: SIGNED_OUT },
    "leader-answer-no-account": { onboarding: SIGNED_OUT },

    "camp-team": { onboarding: SIGNED_OUT, account: BEHIND, add: "team" },
    "camp-own": { onboarding: SIGNED_OUT, account: BEHIND, add: "own" },
    "camp-jobs": { onboarding: SIGNED_OUT, account: BEHIND, add: "jobs" },
    "camp-tools": { onboarding: SIGNED_OUT, account: BEHIND, add: "tools" },
    "member-added": { onboarding: SIGNED_OUT, account: BEHIND },
    // The older name keeps the last step of adding a team member, over the whole window.
    "camp-ready": { onboarding: SIGNED_OUT, account: BEHIND, add: "ready" },

    home: { onboarding: SIGNED_IN, account: BEHIND, open: { page: "home" } },
    "home-list": { onboarding: SIGNED_IN, account: BEHIND, open: { page: "home" } },
    leader: { onboarding: SIGNED_IN, account: BEHIND },
    // pagekind: the older signed-out name is the app's own empty camp leader session, so nothing opens here.
    "done-no-account": { onboarding: SIGNED_OUT },
    "leader-passing": { onboarding: SIGNED_IN, account: BEHIND },
    "leader-file": { onboarding: SIGNED_IN, account: BEHIND },
    "member-scout": { onboarding: SIGNED_IN, account: BEHIND },

    // Behind a screen the app draws itself: set-up finished and signed in.
    app: { onboarding: SIGNED_IN, account: BEHIND },
    // A Settings page: the row's `page` says which.
    settings: { onboarding: SIGNED_IN, account: BEHIND, open: { settings: "" } },

    "settings-account": accountScreen({ kind: "page", open: "page" }),
    "settings-account-member": accountScreen({ kind: "page", open: "page", admin: false }),
    "settings-account-out": {
        onboarding: { stage: "done", account: "none", email: "", name: "", connected: { venice: true } },
        account: { state: "out", kind: "page", open: "page" },
    },
    workspaces: accountScreen({ kind: "dialog", open: "workspaces" }),
    credits: buy({ phase: "pick", attempt: 1, kind: "credits", choice: 1, error: "" }),
    plans: buy({ phase: "pick", attempt: 1, kind: "plan", choice: "", error: "" }),
    "credits-waiting": buy({ phase: "unknown", attempt: 1, kind: "credits", choice: 1, checkoutId: "sample", url: "" }, { check: true }),
    "credits-unknown": buy({ phase: "unknown", attempt: 1, kind: "credits", choice: 1, checkoutId: "sample", url: "" }),
    "credits-done": buy({ phase: "done", attempt: 1, kind: "credits", choice: 1, credits: 50000, total: 52000 }),
    "plan-done": buy({ phase: "done", attempt: 1, kind: "plan", choice: "pro_plus", credits: 75000, total: 77000 }),
    "credits-ended": buy({ phase: "ended", attempt: 1, kind: "credits", choice: 1 }),
    "no-credits": accountScreen({ kind: "dock", credits: 0 }),
    "no-credits-member": accountScreen({ kind: "dock", credits: 0, admin: false }),
};

// The sample for a key, or null. A set-up step's key may end `-no-account`: the same step,
// signed out and with no account behind it.
function get(key) {
    if (Object.prototype.hasOwnProperty.call(SAMPLES, key)) return SAMPLES[key];
    const base = typeof key === "string" && key.endsWith("-no-account") ? SAMPLES[key.slice(0, -"-no-account".length)] : null;
    if (!base) return null;
    const signedOut = Object.assign({}, base, { onboarding: Object.assign({}, base.onboarding, { account: "none", email: "" }) });
    delete signedOut.account;
    return signedOut;
}

module.exports = { PERSON, WORKSPACES, MODELS, MEMORIES, readyAccount, get };

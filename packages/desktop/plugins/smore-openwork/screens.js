// The one list of screens `--openwork-screen NAME` can draw: every design board has a row, and
// so has every older name the app took before the boards were named. A name with no row is an
// error (`unknown` below): the app logs it and draws a page that says so, never a guess.
//
// A row:
//   name    what follows `--openwork-screen`
//   board   the design board it stands for, "" for an older name or a story page, which have none
//   kind    where it is drawn: "overlay" (the whole window), "dialog" (over a page), "page" (the
//           main pane), "settings" (a Settings page of the plugin's), "dock" (above the composer)
//           or "native" (the app draws all of it and the plugin draws nothing)
//   module  the file that draws it, "" for a native row
//   sample  its key in samples.js, the made-up state the picture shows
//   behind  what shows behind a dialog or a dock, as its board draws it: "empty" is the empty pane
//           with the sidebar hidden, "leader" the camp leader's page, "member" a team member's
//           page, "settings-account" Settings on the account page, "session" a session, "" nothing
//   link    what the end of the top row reads on its board: "none", "login" or "cloud"
//   today   true where the app already draws this name, from before the table or as a screen of
//           its own on sample data: its module falls back to that drawing. False rows draw
//           "Not built yet: NAME" until their module is written
//   alias   on an older name, the row of the board nearest to it
//   page    on a Settings or main-pane row, the id of the page it opens

const ROWS = [];
const BY_NAME = {};

function add(name, board, kind, module, sample, behind, link, today, more) {
    const row = Object.assign({ name, board, kind, module, sample, behind, link, today, alias: "", page: "" }, more || {});
    ROWS.push(row);
    BY_NAME[name] = row;
}

// Try it free or log in
add("welcome", "Desktop", "overlay", "view_welcome", "welcome", "", "none", true);
add("signup", "DesktopSignUp", "overlay", "view_auth", "signup", "", "none", true);
add("signin", "DesktopSignIn", "overlay", "view_auth", "signin", "", "none", true);
add("signed-in", "DesktopSignedIn", "overlay", "view_welcome", "signed-in", "", "none", false);

// Set-up: the dialog over the empty pane, the sidebar hidden and no link in the top row
add("ask", "DesktopAsk", "dialog", "view_setup", "ask", "empty", "none", false);
add("looking", "DesktopLooking", "dialog", "view_setup", "looking", "empty", "none", false);
add("bring", "DesktopBring", "dialog", "view_setup", "bring", "empty", "none", true);
add("models", "DesktopModels", "dialog", "view_models", "models", "empty", "none", true);
add("venice", "DesktopVenice", "dialog", "view_models", "venice", "empty", "none", true);
add("models-none", "DesktopModelsNoneFound", "dialog", "view_models", "models-none", "empty", "none", false);
add("connect-anti", "DesktopConnectAnti", "dialog", "view_connect", "connect-anti", "empty", "none", true);
add("connect-gpt", "DesktopConnectGpt", "dialog", "view_connect", "connect-gpt", "empty", "none", true);
add("connect-claude", "DesktopConnectClaude", "dialog", "view_connect", "connect-claude", "empty", "none", true);
add("connect-claudeweb", "DesktopConnectClaudeWeb", "dialog", "view_connect", "connect-claudeweb", "empty", "none", true);
add("connect-ali", "DesktopConnectAli", "dialog", "view_connect", "connect-ali", "empty", "none", true);
add("connect-or", "DesktopConnectOr", "dialog", "view_connect_keys", "connect-or", "empty", "none", true);
add("connect-ollama-up", "DesktopConnectOllama", "dialog", "view_connect_keys", "connect-ollama-up", "empty", "none", true);
add("connect-lm", "DesktopConnectLm", "dialog", "view_connect_keys", "connect-lm", "empty", "none", true);
add("connect-own", "DesktopConnectOwn", "dialog", "view_connect_keys", "connect-own", "empty", "none", true);
add("connect-free", "DesktopConnectFree", "dialog", "view_connect_keys", "connect-free", "empty", "none", false);

// First open: the tour and Google, over the camp leader's page, signed out
add("tour-leader", "DesktopWelcome", "dialog", "camp_tour", "tour-leader", "leader", "login", false);
add("tour-team", "DesktopWelcomeTeam", "dialog", "camp_tour", "tour-team", "leader", "login", false);
add("tour-home", "DesktopWelcomeHome", "dialog", "camp_tour", "tour-home", "leader", "login", false);
add("google", "DesktopGoogle", "dialog", "camp_google", "google", "leader", "login", false);
add("google-waiting", "DesktopGoogleWaiting", "dialog", "camp_google", "google-waiting", "leader", "login", false);
add("google-done", "DesktopGoogleDone", "dialog", "camp_google", "google-done", "leader", "login", false);

// First ask. The app draws both itself, as the camp leader's session on its own sample data, and
// their samples open no page. camp_leader.js is reached once a sample asks with `open: { page }`
add("leader-ask-no-account", "DesktopFirstAsk", "page", "camp_leader", "leader-ask-no-account", "", "login", true, { page: "leader" });
add("leader-answer-no-account", "DesktopFirstAnswer", "page", "camp_leader", "leader-answer-no-account", "", "login", true, { page: "leader" });

// Add a team member with +
add("camp-team", "DesktopAddMember", "dialog", "view_add", "camp-team", "leader", "login", true);
add("camp-own", "DesktopAddOwn", "dialog", "view_add", "camp-own", "leader", "login", true);
add("camp-jobs", "DesktopAddJobs", "dialog", "view_add", "camp-jobs", "leader", "login", true);
add("camp-tools", "DesktopAddTools", "dialog", "view_add", "camp-tools", "leader", "login", true);
add("member-added", "DesktopAddDone", "dialog", "view_member", "member-added", "member", "login", true);

// Home
add("home", "DesktopHome", "page", "camp_home", "home", "", "cloud", false, { page: "home" });
add("home-list", "DesktopHomeList", "page", "camp_home", "home-list", "", "cloud", false, { page: "home" });

// In the app. The app draws all four itself, each a session at rest on its own sample data, and
// their samples open no page. A module is reached once its sample asks with `open: { page }`
add("leader", "DesktopFirst", "page", "camp_leader", "leader", "", "cloud", true, { page: "leader" });
add("leader-passing", "DesktopLeader", "page", "camp_leader", "leader-passing", "", "cloud", true, { page: "leader" });
add("leader-file", "DesktopFirstFile", "page", "view_member", "leader-file", "", "cloud", true, { page: "member" });
add("member-scout", "DesktopTeamMember", "page", "view_member", "member-scout", "", "cloud", true, { page: "member" });

// Sessions, for people who turn them on: the app draws these itself
[
    ["session", "DesktopApp"],
    ["session-view-options", "DesktopSidebar"],
    ["session-squad", "DesktopSquad"],
    ["session-question", "DesktopQuestion"],
    ["session-permission", "DesktopPermission"],
    ["session-review", "DesktopReview"],
    ["session-terminal", "DesktopTerminal"],
    ["model-picker", "DesktopModelPicker"],
    ["commands", "DesktopCommands"],
    ["mentions", "DesktopMentions"],
    ["attach", "DesktopAttach"],
    ["session-menu", "DesktopSessionMenu"],
    ["permissions", "DesktopPermissions"],
].forEach((pair) => add(pair[0], pair[1], "native", "", "app", "", "cloud", false));
// docks: the app's own checks that the question and permission docks keep their layout; no board
["session-question-many", "session-question-one", "session-permission-long"].forEach((name) => add(name, "", "native", "", "app", "", "cloud", false));

// Settings, page by page. The app draws all but Models and the S’mores account
add("settings-providers", "DesktopSettings", "native", "", "settings", "", "cloud", true, { page: "providers" });
// account: the plugin's own Models page (view_settings_models.js) is `smore-openwork.models`; "models" alone opens the app's model list.
add("settings-models", "DesktopSettingsModels", "settings", "view_settings_models", "settings", "", "cloud", true, { page: "smore-openwork.models" });
add("settings-appearance", "DesktopSettingsLook", "native", "", "settings", "", "cloud", true, { page: "appearance" });
add("settings-general", "DesktopSettingsPrefs", "native", "", "settings", "", "cloud", true, { page: "general" });
add("settings-notifications", "DesktopSettingsNotes", "native", "", "settings", "", "cloud", true, { page: "notifications" });
add("settings-shortcuts", "DesktopSettingsKeys", "native", "", "settings", "", "cloud", true, { page: "shortcuts" });
add("settings-extensions", "DesktopSettingsExt", "native", "", "settings", "", "cloud", true, { page: "extensions" });
add("settings-projects", "DesktopSettingsProjects", "native", "", "settings", "", "cloud", true, { page: "projects" });
add("settings-worktrees", "DesktopSettingsTrees", "native", "", "settings", "", "cloud", true, { page: "worktrees" });
add("settings-servers", "DesktopSettingsServer", "native", "", "settings", "", "cloud", true, { page: "servers" });
add("settings-experimental", "DesktopSettingsLab", "native", "", "settings", "", "cloud", true, { page: "experimental" });
add("settings-about", "DesktopSettingsAbout", "native", "", "settings", "", "cloud", true, { page: "about" });

// Workspaces, credits and plans
add("signin-workspace", "DesktopSignInWorkspace", "overlay", "view_auth", "signin-workspace", "", "none", true);
add("settings-account", "DesktopAccount", "settings", "account_page", "settings-account", "", "cloud", true, { page: "account" });
add("settings-account-member", "DesktopAccountMember", "settings", "account_page", "settings-account-member", "", "cloud", true, { page: "account" });
add("workspaces", "DesktopWorkspaces", "dialog", "account_dialogs", "workspaces", "settings-account", "cloud", true);
add("plans", "DesktopPlans", "dialog", "account_dialogs", "plans", "settings-account", "cloud", true);
add("credits", "DesktopCredits", "dialog", "account_dialogs", "credits", "settings-account", "cloud", true);
add("credits-waiting", "DesktopCreditsWaiting", "dialog", "account_dialogs", "credits-waiting", "settings-account", "cloud", true);
add("paid", "DesktopPaid", "overlay", "view_auth", "paid", "", "none", false);
add("credits-done", "DesktopCreditsDone", "dialog", "account_dialogs", "credits-done", "settings-account", "cloud", true);
add("no-credits", "DesktopNoCredits", "dock", "account_dock", "no-credits", "session", "cloud", true);
add("no-credits-member", "DesktopNoCreditsMember", "dock", "account_dock", "no-credits-member", "session", "cloud", true);
add("model-picker-credits", "DesktopModelPickerCredits", "native", "", "app", "", "cloud", false);

// The one theme
add("theme", "DesktopTheme", "overlay", "theme_page", "theme", "", "none", false);

// The design parts' own pages (kit_story.js): every part, every text style, and three board
// regions the parts are scored on. They have no board; each covers the app at rest.
["kit", "kit-type", "kit-bring-foot", "kit-team-card", "kit-plans-rows"].forEach((name) => add(name, "", "overlay", "kit_story", "kit", "", "login", true));

// Older names the app took before the boards were named. Each still draws what it drew.
function old(name, alias, sample, link, more) {
    const base = BY_NAME[alias];
    add(name, "", base.kind, base.module, sample || name, base.behind, link || base.link, true, Object.assign({ alias, page: base.page }, more || {}));
}
old("signup-code", "signup");
old("signin-code", "signin");
old("signin-second", "signin");
old("signin-wrong", "signin");
old("signin-backup", "signin");
old("signin-setup", "signin");
old("memories", "bring");
old("bringing", "bring");
old("brought", "bring");
old("work", "bring");
old("folder", "bring");
old("models-more", "models");
old("connect-ollama", "connect-ollama-up");
old("camp-ready", "member-added", "camp-ready");
old("done", "leader", "leader");
old("done-no-account", "leader", "done-no-account", "login");
old("settings-account-out", "settings-account", "settings-account-out", "login");
// accountfix: the old Squad page went; its name opens the Models page that holds its rows now.
old("settings-squad", "settings-models", "settings", "cloud", { page: "smore-openwork.models" });
old("settings-memories", "settings-account", "settings", "cloud", { module: "memories", page: "memories" });
// Older names of five Settings pages. The app still takes them and opens the page of today.
old("settings-preferences", "settings-general", "settings");
old("settings-keybinds", "settings-shortcuts", "settings");
old("settings-plugins", "settings-extensions", "settings");
old("settings-workspaces", "settings-worktrees", "settings");
old("settings-server", "settings-servers", "settings");
old("credits-unknown", "credits-waiting");
old("plan-done", "credits-done");
old("credits-ended", "credits");
// A set-up step took `-no-account` after its name to show it signed out.
ROWS.filter((row) => row.kind === "dialog" && row.behind === "empty" && row.today).forEach((row) => {
    old(`${row.name}-no-account`, row.alias || row.name);
});

// Which of init.js's hooks draws a row.
const DIALOG_HOOK = {
    view_setup: "setup",
    view_models: "setup",
    view_connect: "setup",
    view_connect_keys: "setup",
    view_add: "add",
    view_member: "add",
    camp_tour: "guide",
    camp_google: "guide",
    account_dialogs: "account",
};

function hookOf(row) {
    return row.kind === "dialog" ? DIALOG_HOOK[row.module] || "" : row.kind;
}

// The row for a name, or null. `null` and `undefined` are "no screen was asked for": ask `forced`.
function find(name) {
    return typeof name === "string" && Object.prototype.hasOwnProperty.call(BY_NAME, name) ? BY_NAME[name] : null;
}

// What `--openwork-screen` asked for: `{ row }` for a known name, `{ unknown }` for any other
// value, and null when the option was not given. An option with nothing after it reads as the
// next option (`--chrome`) and is unknown with no name.
function forced(value) {
    if (value === null || value === undefined) return null;
    const name = String(value).trim();
    const row = find(name);
    if (row) return { row };
    return { unknown: name.startsWith("--") ? "" : name };
}

module.exports = { ROWS, find, forced, hookOf };

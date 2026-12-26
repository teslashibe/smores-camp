// The step that brings a profile made by an older build (0.0.5-rc.1 or rc.2) up to this one.
//
// Exports `run(camp)`: init.js calls it once as a live window starts, before anything is drawn and
// never on a forced screen. `camp.session`, `camp.account` and `camp.team` are undefined here; the
// rest of `camp` (init.js lists it where `shared` is built) is in place.
//
// An older profile keeps, untouched: the sign-in (the token stays in the keychain under the same
// name), its connected platforms, its team as it was stored (members, their jobs, instructions,
// folders and sessions; a Hoot made as the researcher stays one), every session, the work folder
// (Documents/Camp stays where it is), the theme and the sidebar's width.
// Two parts change, once per profile, in this order:
//   sessions  "Sessions in the sidebar" gets a value: on when the profile has sessions of its own,
//             off when it has none. A choice the person made is never changed.
//   team      a profile whose set-up is done and that has no team gets Scout and Hoot through
//             camp_team.js's addReadyTeam, every job off, in Documents/Camp/Team, where the older
//             build kept a team. A team with members, or one the person saved with nobody on it,
//             stays as it is.
// It never writes a tour value, so neither the tour nor the block "Meet your camp leader" shows (they
// need the one this build's set-up stores), and it never opens set-up. It makes no camp leader: that
// is camp_leader.js's.
//
// A set-up an older build left unfinished opens at the step that matches, at every start until it
// is finished. Those builds kept their step in memory only, so the step is read from what that
// set-up left behind:
//   old step                   what it leaves               lands on
//   bring, memories, bringing  nothing                      ask
//   brought                    `archive`                    models
//   models, venice, connect    `connected`, once one is in  models (ask with nothing connected)
//   work                       the Squad choices            models
//   folder                     the Squad choices or nothing models (ask when it left nothing)
// The memories step is part of the bring-over that ask starts now, and Continue on models makes the
// work folder and finishes set-up, which the work and folder steps did.
//
// Safe to stop at any point and to start again: every part makes what is missing and nothing twice,
// and the record below says which parts are left. Before its first change it writes every value an
// older build stored, as it was, to BACKUP in the plugin's data folder.

const campTeam = require("./camp_team");

// This build's level. A build that upgrades further raises it, and this one leaves a profile with a
// higher level alone: that is a newer build's profile opened again by this one.
const LEVEL = 1;
// The parts, in the order they run. Each answers true when it is done, or has nothing to do.
const PARTS = { sessions: sessionsAsync, team: teamAsync };
// At the top of the plugin's data folder: the host refuses a write into a folder that isn't there
// yet ("parent directory unavailable"), whatever `createDirs` says.
const BACKUP = `upgrade-before-level-${LEVEL}.json`;
// The stores an older build kept. `home` is this build's own, made as it starts.
const STORES = ["onboarding", "camp", "squad", "account"];

// What a profile has been through is `upgrade` in the onboarding value, as one state:
//   absent                                 this build has not looked at the profile yet
//   { level, older: false, left: [] }      nothing to do: this build made it, or it never got past welcome
//   { level, older: true, left: [parts] }  an older build made it and it is backed up; `left` names
//                                          the parts still to do, in PARTS order
//   a higher level, or any other shape     a newer build's: left alone
// Events: { type: "looked", older } and { type: "did", part }. An event that does not apply answers
// the record as it was.
function recordStep(record, event) {
    if (record === undefined && event.type === "looked") return { level: LEVEL, older: event.older, left: event.older ? Object.keys(PARTS) : [] };
    if (mine(record) && event.type === "did") return Object.assign({}, record, { left: record.left.filter((part) => part !== event.part) });
    return record;
}

function mine(record) {
    return Boolean(record) && record.level === LEVEL && Array.isArray(record.left);
}

// One window does the work: the first to start. The turn lives in the Store's memory, which every
// window shares, as one state:
//   { phase: "free" }
//   { phase: "held", since }   a turn held longer than TURN_MS was left by a window that closed
//                              part-way, and the next window to start takes it
// Events: { type: "take", at } and { type: "give", since }.
const TURN_MS = 600000;
const TURN_FREE = Object.freeze({ phase: "free" });

function turnStep(state, event) {
    if (event.type === "take" && (state.phase === "free" || event.at - state.since >= TURN_MS)) return { phase: "held", since: event.at };
    if (event.type === "give" && state.phase === "held" && state.since === event.since) return TURN_FREE;
    return state;
}

function run(camp) {
    if (camp.forced) return;
    const st = camp.readOnboarding();
    const record = st.upgrade;
    const made = madeBy(st);
    // Every window opens an older build's unfinished set-up at the same step, until it is finished.
    if ((record === undefined || (mine(record) && record.older)) && made === "older" && st.stage === "setup") camp.state.step = landing(camp, st);
    if (record === undefined && made === "this") {
        camp.updateOnboarding({ upgrade: recordStep(record, { type: "looked", older: false }) });
        return;
    }
    if (record === undefined ? made !== "older" : !mine(record) || record.left.length === 0) return;
    const turn = camp.ctx.GetService("Store").Memory("camp-upgrade-turn", TURN_FREE);
    const now = turn.Get() || TURN_FREE;
    const held = turnStep(now, { type: "take", at: Date.now() });
    if (held === now) return;
    turn.Set(held);
    const give = () => turn.Set(turnStep(turn.Get() || TURN_FREE, { type: "give", since: held.since }));
    upgradeAsync(camp, Date.now()).then(give, (err) => {
        console.warn(`camp upgrade: stopped, the next start goes on from here: ${err && err.message ? err.message : err}`);
        give();
    });
}

// Which build made the profile: "older", "this" (or one that never got past welcome, which has
// nothing to bring up), or "" for a stage this build doesn't know, which is a newer build's.
// This build's set-up leaves `setupFinish` and a tour value behind; an older one left neither.
function madeBy(st) {
    if (st.stage === "welcome") return "this";
    if (st.stage !== "setup" && st.stage !== "done") return "";
    return st.setupFinish || st.tour !== undefined ? "this" : "older";
}

// The set-up step an unfinished older set-up opens at (see the table at the top).
function landing(camp, st) {
    const connected = Object.keys(st.connected || {}).some((key) => st.connected[key] === true);
    const squad = camp.ctx.GetService("Store").Value("squad", null).Get();
    return st.archive || connected || squad ? "models" : "ask";
}

// `startedAt` is when this window started the step: a session made after it, such as one the person
// opens while the step runs, is not one the profile brought with it.
async function upgradeAsync(camp, startedAt) {
    if (camp.readOnboarding().upgrade === undefined) {
        // Nothing has changed yet: a backup that fails leaves the profile as it was until the next start.
        if (!(await backUpAsync(camp))) return;
        camp.updateOnboarding({ upgrade: recordStep(undefined, { type: "looked", older: true }) });
        console.log(`camp upgrade: a profile from an older build, backed up to ${BACKUP}`);
    }
    // A name in `left` that is not in PARTS has nothing to run, so it is marked done.
    for (const part of camp.readOnboarding().upgrade.left.slice()) {
        if (PARTS[part] && !(await PARTS[part](camp, startedAt))) {
            console.warn(`camp upgrade: ${part} is left for the next start`);
            continue;
        }
        camp.updateOnboarding({ upgrade: recordStep(camp.readOnboarding().upgrade, { type: "did", part }) });
    }
}

async function backUpAsync(camp) {
    const Store = camp.ctx.GetService("Store");
    const Layout = camp.ctx.GetService("Layout");
    const App = camp.ctx.GetService("App");
    const before = {
        level: LEVEL,
        app: App.Version,
        at: new Date().toISOString(),
        // null is a value that was never stored.
        stores: Object.fromEntries(STORES.map((name) => [name, Store.Value(name, null).Get()])),
        sessionsSidebar: typeof Layout.SessionsSidebar === "function" ? Layout.SessionsSidebar() : null,
    };
    const saved = await App.WriteDataFileAsync(BACKUP, JSON.stringify(before, null, 2));
    if (saved && saved.ok) return true;
    console.warn(`camp upgrade: no backup, so nothing changes until the next start: ${(saved && saved.error) || "no answer"}`);
    return false;
}

// "Sessions in the sidebar" for a profile that has never chosen it. Answers false when the app's
// server couldn't list the sessions, so the next start asks again.
async function sessionsAsync(camp, startedAt) {
    const Layout = camp.ctx.GetService("Layout");
    // A host without the call has no such choice: the profile keeps that app's own rule.
    if (typeof Layout.SessionsSidebar !== "function" || typeof Layout.SetSessionsSidebar !== "function") return true;
    if (Layout.SessionsSidebar() != null) return true;
    const own = await ownSessionsAsync(camp, startedAt);
    if (own === null) return false;
    // The person can choose in Settings while the list is read.
    if (Layout.SessionsSidebar() == null) {
        Layout.SetSessionsSidebar(own);
        console.log(`camp upgrade: sessions in the sidebar ${own ? "on" : "off"}`);
    }
    return true;
}

// Whether the profile has a session of its own: not a subagent's, not put away, not a team member's
// or the camp leader's, and made before the step started. Null when the server could not say.
async function ownSessionsAsync(camp, startedAt) {
    const Server = camp.ctx.GetService("Server");
    if (!Server || !Server.IsLive()) return null;
    const team = campTeam.normalize(camp.ctx.GetService("Store").Value("camp", campTeam.DEFAULT_TEAM).Get());
    const camps = team.members.map((m) => m.sessionId).concat([camp.readOnboarding().leaderSessionId]).filter(Boolean);
    // The server leaves out subagents' and put-away sessions (the filters below). They are checked here
    // as well, for a server that doesn't know those filters and lists everything.
    const own = (s) => Boolean(s && s.id) && !s.parentID && !(s.time && s.time.archived) && !(s.time && s.time.created >= startedAt) &&
        camps.indexOf(s.id) < 0 && !Object.keys(s.metadata || {}).some((key) => key.startsWith("camp"));
    const until = Date.now() + ANSWER_MS;
    // Newest first. What the filters let through and `own` passes over is the team's and the leader's
    // sessions and any made since the step started, so the first page settles it unless it is all theirs.
    // A cursor carries the first page's filters.
    let cursor = "";
    for (let page = 0; page < 5; page += 1) {
        const path = cursor ? `/api/session?limit=100&cursor=${Server.EncodeUri(cursor)}` : "/api/session?limit=100&parentID=null&archived=false";
        const res = await getAsync(Server, path, until);
        if (!res || !res.ok || !res.json || !Array.isArray(res.json.data)) return null;
        if (res.json.data.some(own)) return true;
        cursor = (res.json.cursor && res.json.cursor.next) || "";
        if (!cursor || res.json.data.length === 0) return false;
    }
    return false;
}

// The app's server may still be starting as the window opens: IsLive() says only that the window
// works with a server rather than a fixture, and a request can still reach nothing. Such a request
// is sent again each second until `until`; any answer from the server, good or bad, is returned.
const ANSWER_MS = 60000;

async function getAsync(Server, path, until) {
    for (;;) {
        const res = await Server.RequestAsync("GET", path, null, { timeout: 15 });
        if ((res && res.status) || Date.now() >= until) return res;
        await task.wait(1);
    }
}

// Scout and Hoot for a finished profile with no team. Answers false when they couldn't be added, so
// the next start tries again. A set-up that is not done gets its team when it finishes (view_models.js).
async function teamAsync(camp) {
    const store = camp.ctx.GetService("Store").Value("camp", campTeam.DEFAULT_TEAM);
    const settled = () => {
        const team = campTeam.normalize(store.Get());
        return team.members.length > 0 || team.stage === "done";
    };
    if (camp.readOnboarding().stage !== "done" || settled()) return true;
    const Server = camp.ctx.GetService("Server");
    if (!Server || !Server.IsLive()) return false;
    const answer = await getAsync(Server, "/api/session?limit=1", Date.now() + ANSWER_MS);
    if (!answer || !answer.ok) return false;
    // The members start on the model new sessions run on, which is known once the models are read.
    // A read that another one overtook answers nothing, so it is asked again.
    for (let i = 0; i < 5 && !(await camp.models.refresh()); i += 1) await task.wait(1);
    await campFolderAsync(camp);
    await campTeam.addReadyTeam(camp);
    if (settled()) console.log("camp upgrade: Scout and Hoot added, every job off");
    return settled();
}

// addReadyTeam puts a new team under Documents/Camp when that folder is there, and under a new
// Documents/S’mores when it isn't (migration.js). The older build kept a team in Documents/Camp/Team
// whatever the work folder was, so Documents/Camp is made first, unless this build's Documents/S’mores
// is already there. When it can't be made, the team goes where addReadyTeam puts it.
const PY_CAMP_FOLDER = `
import os
home = os.environ.get("SMORE_OPENWORK_MIGRATION_HOME") or os.environ.get("RUNE_DIRS_ROOT") or os.path.expanduser("~")
docs = os.path.join(home, "Documents")
if not os.path.isdir(os.path.join(docs, "S\\u2019mores")) and not os.path.isdir(os.path.join(docs, "Camp")):
    os.makedirs(os.path.join(docs, "Camp"))
`;

async function campFolderAsync(camp) {
    const Process = camp.ctx.GetService("Process");
    if (!Process || typeof Process.RunAsync !== "function") return;
    const out = await Process.RunAsync({ program: "openwork-python", args: ["-I", "-c", PY_CAMP_FOLDER], timeout: 30 });
    if (out && out.ok) return;
    const why = out ? out.error || (out.stderr || "").trim().split("\n").pop() : "";
    console.warn(`camp upgrade: Documents/Camp was not made: ${why || "no answer"}`);
}

module.exports = { run };

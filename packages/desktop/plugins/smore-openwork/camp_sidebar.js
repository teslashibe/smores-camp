// The sidebar's Camp block, on every board with a sidebar (`DesktopHome.dc.html`, `aside.oc-side`):
// Camp leader, Home with its count, the Camp team heading with its + button, then one row per team
// member with face, name, state and a separate settings action.
// Exports `draw(view, screen, camp)`, the node for the sidebar's section (`screen.hook` is "sidebar"),
// and `install(camp)`, which adds the two commands `open-leader` and `open-home`.
//
// Element keys, which the guide tips point at: `side-leader`, `side-home`, `side-team` (the heading),
// `side-team-add` (its + button), `side-member-<member id>`, and `side-team-empty` (the one row of a
// team with nobody on it). Before set-up is finished the block is empty, or, once the person has
// closed set-up, the one row `side-setup`, which opens set-up again (`camp.actions.setup.open()`).
//
// What it leans on in other modules, each behind a check so this one draws while it is missing:
//   camp_leader.js openLeader(camp)            opens the camp leader; without it the page "leader" opens
//   camp_home.js needsYou(camp)                Home's count; without it no count shows
//   camp_home.js memberState(camp, memberId)   "needs", "working" or "idle"; without it a member's role shows
//   the plugin command `camp-team`             what the + button runs
// The team is read from the saved `camp` value through camp_team.js `normalize`, and `teamOf` below
// then keeps what a row can draw. A press on a member asks the server about a session the app does
// not hold, so that one the server no longer has is not opened.

const ui = require("@opencode/ui");
const kit = require("./kit");
const campTeam = require("./camp_team");
const campLeader = require("./camp_leader");
const campHome = require("./camp_home");

// The block's own words. A key the plugin's catalog holds as `sidebar.<key>` wins over the text here.
const WORDS = {
    leader: "Camp leader",
    home: "Home",
    "home.count.one": "Home, {{n}} needs you",
    "home.count.other": "Home, {{n}} need you",
    team: "Camp team",
    add: "Add a team member",
    needs: "Needs you",
    working: "Working",
    "jobs.one": "{{n}} job",
    "jobs.other": "{{n}} jobs",
    "member.label": "{{name}}, {{state}}",
    "member.noChat": "{{name}} has no chat yet",
    "member.noOpen": "Couldn’t open {{name}}’s chat",
    "member.settings": "{{name}} settings",
    "member.model": "Model and effort",
    "member.folder": "Show workspace folder",
    "member.google": "Google access",
    "member.brief": "Proactive checks and morning brief",
    "member.books": "Books and receipt sources",
    "member.checks": "Bookkeeping checks",
    "member.engineering": "Engineering location",
    "member.changed": "Your team changed, reopen settings",
    "command.leader": "S’more Camp: Open your camp leader",
    "command.home": "S’more Camp: Open Home",
    setup: "Finish set-up",
};

// The camp leader's face on every board.
const LEADER_FACE = "deer";

// A team of more members than this scrolls in its own column, six and a half rows high (a row is 32
// and they sit 1 apart), so that the app's own rows under the block stay on the window.
const MEMBERS_SHOWN = 6;
const MEMBERS_HEIGHT = 214;

// What each forced screen's board draws in this block, keyed by the screen's name. `on` is the row
// that reads as open ("leader", "home", a member's id or ""), `count` Home's count, and each member
// row is [member, state, what an idle row reads: "role" or "jobs"]. A state is what camp_home.js
// memberState answers. The boards differ in what an idle member reads: the first-open, tour, Google
// and add-a-member boards read the role, the camp leader's board the job count.
const SCOUT = { id: "scout", name: "Scout", face: "fox", role: "Assistant", jobs: 2, when: "every weekday at 7:30 am" };
const HOOT = { id: "hoot", name: "Hoot", face: "owl", role: "Planner", jobs: 1, when: "" };
const JUNIPER = { id: "own-1", name: "Juniper", face: "bird", role: "Weekly update", jobs: 1, when: "" };

const NEW_TEAM = [[SCOUT, "idle", "role"], [HOOT, "idle", "role"]];
const BUSY_TEAM = [[SCOUT, "needs", "jobs"], [HOOT, "working", "jobs"]];
const FIRST_OPEN = { on: "leader", count: 0, members: NEW_TEAM };
const ADDING = { on: "", count: 0, members: NEW_TEAM };
const AT_HOME = { on: "home", count: 2, members: BUSY_TEAM };
const LEADER_BUSY = { on: "leader", count: 2, members: BUSY_TEAM };
const IN_SESSION = { on: "", count: 2, members: BUSY_TEAM };

const SAMPLES = {
    "tour-leader": FIRST_OPEN,
    "tour-team": FIRST_OPEN,
    "tour-home": FIRST_OPEN,
    google: FIRST_OPEN,
    "google-waiting": FIRST_OPEN,
    "google-done": FIRST_OPEN,
    "leader-ask-no-account": { on: "leader", count: 0, members: [[SCOUT, "working", "role"], [HOOT, "idle", "role"]] },
    "leader-answer-no-account": { on: "leader", count: 1, members: [[SCOUT, "needs", "role"], [HOOT, "idle", "role"]] },
    "camp-team": ADDING,
    "camp-own": ADDING,
    "camp-jobs": ADDING,
    "camp-tools": ADDING,
    "member-added": { on: JUNIPER.id, count: 0, members: [[SCOUT, "idle", "role"], [HOOT, "idle", "role"], [JUNIPER, "idle", "role"]] },
    home: AT_HOME,
    "home-list": AT_HOME,
    leader: { on: "leader", count: 0, members: [[SCOUT, "idle", "jobs"], [HOOT, "idle", "jobs"]] },
    "leader-passing": LEADER_BUSY,
    "leader-file": LEADER_BUSY,
    // Scout's own page is open, so its row reads its jobs and not what waits there.
    "member-scout": { on: SCOUT.id, count: 2, members: BUSY_TEAM },
};

// A forced screen's sample: its own, else the one of the older name's board, else a session's.
function sampleFor(row) {
    if (!row) return IN_SESSION;
    return SAMPLES[row.name] || SAMPLES[row.alias] || IN_SESSION;
}

// Set in `install`: the services, the saved team and the signal that redraws the block.
let env = null;

function fill(text, args) {
    return text.replace(/\{\{(\w+)\}\}/g, (_all, name) => (args && args[name] !== undefined ? String(args[name]) : ""));
}

function word(key, args) {
    const id = `sidebar.${key}`;
    if (env && env.I18n.Has(id)) return env.I18n.T(id, args);
    return fill(WORDS[key], args);
}

function counted(key, n) {
    return word(`${key}.${n === 1 ? "one" : "other"}`, { n });
}

// Another module's answer, or `fallback` when the function is not there yet or throws. A throw is
// said once, as a warning: an error written while the section draws takes the section off the sidebar.
const failed = {};
function ask(mod, name, fallback, args) {
    if (!mod || typeof mod[name] !== "function") return fallback;
    try {
        const answer = mod[name].apply(mod, args);
        failed[name] = false;
        return answer;
    } catch (err) {
        if (!failed[name]) console.warn(`the sidebar could not ask ${name}: ${err && err.message ? err.message : err}`);
        failed[name] = true;
        return fallback;
    }
}

// Set-up is finished: the block shows, and its commands run.
function ready(camp) {
    const stage = camp.readOnboarding().stage;
    return stage !== "welcome" && stage !== "setup";
}

// The person closed set-up before finishing it (the dialog is held closed, init.js `SETUP_DIALOG`).
// The block is then one row that opens set-up again at its first step. The pane's landing composer
// does the same when it is pressed or typed into, since there is no folder for it to send from
// until set-up is finished. While set-up shows, or before the welcome page is left, the block shows
// nothing. No board draws this row.
function setupRow(view, camp) {
    if (camp.readOnboarding().stage !== "setup" || camp.state.setupDialog !== "held") return null;
    kit.begin(view);
    env.I18n.Locale();
    return ui.col({ key: "camp-side", w: "full", gap: 2 }, [
        kit.navRow({ key: "side-setup", text: word("setup"), icon: "list", onPress: view.Handler(() => camp.actions.setup.open()) }),
    ]);
}

// The saved team's members as a row can draw them: a member with no name is left out, and a role,
// session or job list of the wrong kind reads as none. A stand-in kept to this module until
// camp_team.js `normalize` answers typed members itself: one throw while the section draws takes the
// whole block off the sidebar for the rest of the run.
function teamOf(raw) {
    return campTeam.normalize(raw).members.filter((m) => typeof m.name === "string" && m.name).map((m) =>
        Object.assign({}, m, {
            role: typeof m.role === "string" ? m.role : "",
            sessionId: typeof m.sessionId === "string" ? m.sessionId : "",
            jobs: Array.isArray(m.jobs) ? m.jobs.filter((j) => j && typeof j === "object") : [],
        }),
    );
}

function readTeam() {
    return teamOf(env.store.Get());
}

// A member's jobs that are on.
function jobsOn(member) {
    return member.jobs.filter((j) => j.on);
}

function openLeader(camp) {
    if (typeof campLeader.openLeader === "function") campLeader.openLeader(camp);
    else camp.pages.openPage("leader");
}

function openHome(camp) {
    camp.pages.openPage("home");
}

// A member's row opens that member's session. One plain line says so when there is none to open.
// The app makes a tab for any id it is given, so a session it does not hold yet is asked of the
// server first, and one the server no longer has is not opened.
async function openMember(member) {
    if (!member.sessionId) {
        env.Toast.Info(word("member.noChat", { name: member.name }));
        return false;
    }
    const scope = env.roster.scope();
    const lost = !env.Sessions.Get(member.sessionId) && (await gone(member.sessionId));
    if (!lost && env.roster.isCurrent(scope) && env.Tabs.Open({ sessionId: member.sessionId })) return true;
    env.Toast.Info(word("member.noOpen", { name: member.name }));
    return false;
}

// The native model picker applies to the active session. Wait for the member's
// tab to be current so a click from Home cannot change the leader's model.
async function chooseModel(member, scope) {
    if (!await openMember(member)) return;
    for (let i = 0; i < 20 && env.roster.isCurrent(scope); i++) {
        const route = env.App.Route();
        if (route?.kind === "session" && route.sessionId === member.sessionId && env.Commands.Run("model")) return;
        await task.wait(0.05);
    }
    env.Toast.Info(word("member.noOpen", { name: member.name }));
}

async function memberSettings(camp, member) {
    const scope = env.roster.scope();
    const options = [];
    const add = (value) => options.push({ value, label: word("member." + value) });
    add("model");
    if (member.preset === "scout") {
        add("google");
        add("brief");
    } else if (member.preset === "penny") {
        add("books");
        add("checks");
    } else if (member.preset === "rivet") add("engineering");
    if (member.dir) add("folder");
    const choice = await env.Dialog.SelectAsync({
        title: word("member.settings", { name: member.name }),
        body: member.role,
        options,
    });
    if (!choice) return;
    const live = env.roster.read().members.find((m) => m.id === member.id);
    if (!env.roster.isCurrent(scope) || !live || live.sessionId !== member.sessionId || live.directory !== member.dir || live.preset !== member.preset) {
        return env.Toast.Info(word("member.changed"));
    }
    if (choice === "model") return chooseModel(live, scope);
    if (choice === "folder") return env.System.Reveal(live.directory);
    if (choice === "google") return camp.googleAccess.configure(member);
    if (choice === "brief") return camp.scoutRoutines.settings(live, scope);
    if (choice === "books") return camp.pennyBooks.open();
    if (choice === "checks") return camp.pennyRoutines.settings();
    if (choice === "engineering") env.Commands.Run(`${env.pluginId}.rivet-run`);
}

// The server says it has no such session. No answer, or any other one, is not a no. The time limit
// is what makes the host pass the status on: a GET with no options answers 0 for every failure.
async function gone(sessionId) {
    if (!env.Server.IsLive()) return false;
    const res = await env.Server.RequestAsync("GET", `/api/session/${env.Server.EncodeUri(sessionId)}`, undefined, { timeout: 10 });
    return Boolean(res && res.status === 404);
}

// The + button and the empty team's row: the add-a-team-member flow, through its command.
function addMember(camp) {
    if (env.Commands.Run(`${env.pluginId}.camp-team`)) return;
    if (camp.team && typeof camp.team.open === "function") camp.team.open("team");
}

// What the block shows on a live run: { on, count, members: [{ member, state, idle }] }.
function liveState(camp) {
    const route = env.App.Route() || {};
    const page = camp.pages.currentPage();
    const sessionId = route.kind === "session" ? route.sessionId || "" : "";
    const leaderSession = camp.readOnboarding().leaderSessionId || "";
    const members = readTeam();
    const shown = page === "member" ? route.pageParam || camp.pages.pageData() || "" : "";
    const open = members.find((m) => (m.sessionId && m.sessionId === sessionId) || m.id === shown);
    const on = page === "leader" || (leaderSession && leaderSession === sessionId) ? "leader" : page === "home" ? "home" : open ? open.id : "";
    return {
        on,
        count: Number(ask(campHome, "needsYou", 0, [camp])) || 0,
        members: members.map((member) => {
            // Until camp_home.js says what a member is doing, the row reads the member's role.
            const state = ask(campHome, "memberState", "", [camp, member.id]);
            return { member, state, idle: state ? "jobs" : "role", jobs: jobsOn(member).length, when: whenOf(member) };
        }),
    };
}

// A forced screen's sample in the same shape. A press that opens a page moves the open row with it.
function forcedState(camp, row) {
    const sample = sampleFor(row);
    const page = camp.pages.currentPage();
    return {
        on: page === "leader" || page === "home" ? page : sample.on,
        count: sample.count,
        members: sample.members.map((entry) => ({ member: entry[0], state: entry[1], idle: entry[2], jobs: entry[0].jobs, when: entry[0].when })),
    };
}

// When a member's first job that is on runs, in the middle of a sentence: "every weekday at 7:30 am".
function whenOf(member) {
    const first = jobsOn(member)[0];
    const label = first ? ask(campTeam, "scheduleLabel", "", [first.schedule]) : "";
    return label ? label.charAt(0).toLowerCase() + label.slice(1) : "";
}

// One member's row (`.oc-srow`): face, name, then the state words (`.m`, 12/20 in the faint ink)
// and, 10 after them, the dot of something waiting or the spinner of work under way. While the
// member's own page is open the row reads its jobs: what waits is already on screen.
function memberRow(view, camp, entry, on, forced) {
    const member = entry.member;
    const here = on === member.id;
    const working = entry.state === "working";
    const needs = entry.state === "needs" && !here;
    const role = member.role || "";
    const meta = working ? word("working") : needs ? word("needs") : entry.idle === "jobs" && entry.jobs > 0 ? counted("jobs", entry.jobs) : role;
    const mark = working ? kit.spinner({ spin: !view.reducedMotion }) : needs ? kit.dot("flame") : null;
    const chat = kit.navRow({
        key: `side-member-${member.id}`,
        text: member.name,
        label: meta ? word("member.label", { name: member.name, state: meta }) : member.name,
        help: [role, entry.when].filter(Boolean).join(", ") || undefined,
        lead: kit.face({ name: member.face, size: 20 }),
        on: here,
        // The name gives way first, down to the kit's 40; below that the state's words shorten too.
        trail: meta || mark ? ui.row({ gap: 10, align: "center", shrink: true, minW: 0 }, [meta ? kit.text(meta, here ? "metaMedium" : "meta", "text-faint", { truncate: true, maxW: 128 }) : null, mark]) : undefined,
        onPress: view.Handler(() => task.spawn(() => openMember(member))),
    });
    if (forced) return chat;
    const label = word("member.settings", { name: member.name });
    return ui.row({ key: `side-row-${member.id}`, w: "full", align: "center", gap: 2 }, [
        ui.col({ grow: 1, shrink: true, minW: 0 }, [chat]),
        kit.iconButton({
            key: `side-settings-${member.id}`, icon: "gear", size: 24, label, help: label,
            onPress: view.Handler(() => task.spawn(() => memberSettings(camp, member))),
        }),
    ]);
}

function draw(view, screen, camp) {
    if (!env) return null;
    // Set-up's stage and its dialog: closing set-up fires this as well.
    camp.changed.Version();
    if (!ready(camp)) return screen.forced ? null : setupRow(view, camp);
    kit.begin(view);
    // Everything the block shows: the saved team, its sessions, the open page and the language.
    env.changed.Version();
    env.store.Version();
    camp.pages.changed.Version();
    env.I18n.Locale();
    const state = screen.forced ? forcedState(camp, screen.row) : liveState(camp);
    const add = view.Handler(() => addMember(camp));
    const count = state.on === "home" ? 0 : state.count;
    // `.oc-side` is a column 2 apart; the heading brings its own 12 above, and the members sit 1 apart.
    return ui.col({ key: "camp-side", w: "full", gap: 2 }, [
        kit.navRow({
            key: "side-leader",
            text: word("leader"),
            lead: kit.face({ name: LEADER_FACE, size: 20 }),
            on: state.on === "leader",
            onPress: view.Handler(() => openLeader(camp)),
        }),
        kit.navRow({
            key: "side-home",
            text: word("home"),
            label: count > 0 ? counted("home.count", count) : word("home"),
            icon: "grid-plus",
            on: state.on === "home",
            shortcut: count > 0 ? String(count) : undefined,
            onPress: view.Handler(() => openHome(camp)),
        }),
        kit.sideHeading({
            key: "side-team",
            text: word("team"),
            action: kit.iconButton({ key: "side-team-add", icon: "plus", size: 24, label: word("add"), onPress: add }),
        }),
        state.members.length
            ? ui.col(
                  Object.assign({ key: "side-members", w: "full", gap: 1 }, state.members.length > MEMBERS_SHOWN ? { maxH: MEMBERS_HEIGHT, scrollY: true } : {}),
                  state.members.map((entry) => memberRow(view, camp, entry, state.on, screen.forced)),
              )
            : kit.navRow({ key: "side-team-empty", text: word("add"), lead: kit.blankFace({ size: 20 }), onPress: add }),
    ]);
}

function install(camp) {
    const ctx = camp.ctx;
    kit.init(ctx);
    const Sessions = ctx.GetService("Sessions");
    env = {
        pluginId: ctx.id,
        App: ctx.GetService("App"),
        Dialog: ctx.GetService("Dialog"),
        System: ctx.GetService("System"),
        roster: camp.team.roster,
        I18n: ctx.GetService("I18n"),
        Tabs: ctx.GetService("Tabs"),
        Sessions,
        Server: ctx.GetService("Server"),
        Toast: ctx.GetService("Toast"),
        Commands: ctx.GetService("Commands"),
        store: ctx.GetService("Store").Value("camp", campTeam.DEFAULT_TEAM),
        changed: ctx.CreateSignal(),
    };
    // A change in a member's session or the camp leader's redraws the block, so that what camp_home.js
    // answers about it is asked again.
    let watched = [];
    const watch = () => {
        watched = readTeam().map((m) => m.sessionId).filter(Boolean);
    };
    watch();
    env.store.Changed.Connect(watch);
    Sessions.Changed.Connect((session) => {
        if (session && (watched.includes(session.id) || session.id === camp.readOnboarding().leaderSessionId)) env.changed.Fire();
    });
    // Both rows as commands, so each is reachable from the palette in a layout with no sidebar.
    ctx.AddCommand({
        id: "open-leader",
        title: word("command.leader"),
        section: "general",
        enabled: () => ready(camp),
        // `enabled` keeps it off the palette during set-up. Commands.Run answers true for it then as
        // well, so the run looks for itself.
        run() {
            if (ready(camp)) openLeader(camp);
        },
    });
    ctx.AddCommand({
        id: "open-home",
        title: word("command.home"),
        section: "general",
        enabled: () => ready(camp),
        run() {
            if (ready(camp)) openHome(camp);
        },
    });
}

module.exports = { draw, install };

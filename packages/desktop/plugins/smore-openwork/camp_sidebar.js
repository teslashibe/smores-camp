const ui = require("@opencode/ui");
const kit = require("./kit");
const campTeam = require("./camp_team");
const campLeader = require("./camp_leader");
const campHome = require("./camp_home");

const WORDS = {
    leader: "Camp leader",
    home: "Home",
    "home.count.one": "Home, {{n}} needs you",
    "home.count.other": "Home, {{n}} need you",
    team: "Camp team",
    add: "Add a team member",
    needs: "Needs you",
    working: "Working",
    "member.label": "{{name}}, {{state}}",
    "member.noChat": "{{name}} has no chat yet",
    "member.noOpen": "Couldn’t open {{name}}’s chat",
    "member.settings": "{{name}} settings",
    "member.panel": "Open side panel",
    "member.chat": "Open teammate chat",
    "member.pending": "{{n}} waiting for review",
    "member.signIn": "Sign in or review locally in the side panel.",
    "member.model": "Model and effort",
    "member.routines": "Manage routines",
    "member.folder": "Show workspace folder",
    "member.google": "Google access",
    "member.brief": "Proactive checks and morning brief",
    "member.books": "Books and receipt sources",
    "member.checks": "Bookkeeping checks",
    "member.engineering": "Engineering location",
    "member.changed": "Your team changed, reopen settings",
    "command.leader": "S’more Camp: Open your camp leader",
    "command.home": "S’more Camp: Open Home",
    "setup.account": "Connect account",
    "setup.smore": "Sign in to S’more",
    "setup.google": "Connect Google",
    "setup.books": "Set up Books",
    "setup.engineering": "Set up Engineering",
    "setup.model": "Connect model",
    "setup.checking": "Checking set-up",
    setup: "Finish set-up",
};

const LEADER_FACE = "deer";

const MEMBERS_SHOWN = 6;
const MEMBERS_HEIGHT = 214;

const SCOUT = { id: "scout", name: "Scout", face: "fox", role: "Assistant", jobs: 2, when: "every weekday at 7:30 am" };
const HOOT = { id: "hoot", name: "Hoot", face: "owl", role: "Planner", jobs: 1, when: "" };
const JUNIPER = { id: "own-1", name: "Juniper", face: "bird", role: "Weekly update", jobs: 1, when: "" };

const NEW_TEAM = [[SCOUT, "idle"], [HOOT, "idle"]];
const BUSY_TEAM = [[SCOUT, "needs"], [HOOT, "working"]];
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
    "leader-ask-no-account": { on: "leader", count: 0, members: [[SCOUT, "working"], [HOOT, "idle"]] },
    "leader-answer-no-account": { on: "leader", count: 1, members: [[SCOUT, "needs"], [HOOT, "idle"]] },
    "camp-team": ADDING,
    "camp-own": ADDING,
    "camp-jobs": ADDING,
    "camp-tools": ADDING,
    "member-added": { on: JUNIPER.id, count: 0, members: [[SCOUT, "idle"], [HOOT, "idle"], [JUNIPER, "idle"]] },
    home: AT_HOME,
    "home-list": AT_HOME,
    leader: { on: "leader", count: 0, members: [[SCOUT, "idle"], [HOOT, "idle"]] },
    "leader-passing": LEADER_BUSY,
    "leader-file": LEADER_BUSY,
    "member-scout": { on: SCOUT.id, count: 2, members: BUSY_TEAM },
};

function sampleFor(row) {
    if (!row) return IN_SESSION;
    return SAMPLES[row.name] || SAMPLES[row.alias] || IN_SESSION;
}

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

function ready(camp) {
    const stage = camp.readOnboarding().stage;
    return stage !== "welcome" && stage !== "setup";
}

function setupRow(view, camp) {
    if (camp.readOnboarding().stage !== "setup" || camp.state.setupDialog !== "held") return null;
    kit.begin(view);
    env.I18n.Locale();
    return ui.col({ key: "camp-side", w: "full", gap: 2 }, [
        kit.navRow({ key: "side-setup", text: word("setup"), icon: "list", onPress: view.Handler(() => camp.actions.setup.open()) }),
    ]);
}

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
    const team = env.store.Get();
    return team?.rosterScope && !env.roster.isCurrent(team.rosterScope) ? [] : teamOf(team);
}

function guardRows() {
    const installed = env;
    const scope = env.roster?.scope();
    const team = env.store.Version();
    const account = env.account.Version();
    const onboarding = env.onboarding.Version();
    return (member, provisioned = false) => {
        if (env !== installed || env.disposed) return false;
        if (env.roster.isCurrent(scope) && (provisioned || team === env.store.Version()) && account === env.account.Version() &&
            onboarding === env.onboarding.Version() && (!member.plugin || campTeam.pluginFor(member) === member.plugin)) return true;
        env.Toast.Info(word("member.changed"));
        return false;
    };
}

function jobsOn(member) {
    return member.jobs.filter((j) => j.on);
}

function openLeader(camp) {
    env.navigation++;
    if (typeof campLeader.openLeader === "function") campLeader.openLeader(camp);
    else camp.pages.openPage("leader");
}

function openHome(camp) {
    env.navigation++;
    camp.pages.openPage("home");
}

function hasScopedLeaders(map) {
    return Object.values(map).some((value) => typeof value === "string" && value.length > 0);
}

function activeLeaderSession(camp) {
    const scope = env && env.roster && typeof env.roster.scope === "function" ? env.roster.scope() : "";
    const leaders = env && env.leaders ? env.leaders.Get() : null;
    const map = leaders && typeof leaders === "object" && !Array.isArray(leaders) ? leaders : {};
    if (scope) {
        const scoped = map[scope];
        if (typeof scoped === "string" && scoped) return scoped;
        if (hasScopedLeaders(map)) return "";
    }
    const onboarding = camp ? camp.readOnboarding() : env.onboarding.Get();
    return (onboarding && onboarding.leaderSessionId) || "";
}

async function openMember(member, current) {
    if (!current()) return false;
    const navigation = ++env.navigation;
    const preset = campTeam.channelFor(member.plugin) ? member.plugin : null;
    if (preset) {
        const scope = env.roster.scope();
        let saved = campTeam.channelMember(readTeam(), preset, scope);
        if (!saved?.ready) {
            const prepared = await env.teammates.ensure(preset);
            if (!current(true) || navigation !== env.navigation) return false;
            saved = campTeam.channelMember(readTeam(), preset, scope);
            if (!prepared || !saved || prepared.sessionId !== saved.sessionId || prepared.dir !== saved.dir) saved = null;
            const guard = guardRows();
            current = () => guard(member);
        }
        if (!saved?.ready || saved.sessionId === activeLeaderSession()) {
            env.Toast.Info(word("member.noChat", { name: member.name }));
            return false;
        }
        member = { ...saved, plugin: preset };
    }
    if (!member.sessionId) {
        env.Toast.Info(word("member.noChat", { name: member.name }));
        return false;
    }
    const lost = !env.Sessions.Get(member.sessionId) && (await gone(member.sessionId));
    if (!current() || navigation !== env.navigation) return false;
    const sessionId = member.sessionId;
    if (!lost) {
        env.opening = sessionId;
        try {
            if (env.Tabs.Open({ sessionId })) {
                if (preset && current()) env.Layout.OpenPanel(preset.panelId, { sessionId });
                return true;
            }
        } finally {
            env.opening = "";
        }
    }
    env.Toast.Info(word("member.noOpen", { name: member.name }));
    return false;
}

async function chooseModel(member, current) {
    if (!await openMember(member, current)) return;
    for (let i = 0; i < 20; i++) {
        if (!current()) return;
        const route = env.App.Route();
        if (route?.kind === "session" && route.sessionId === member.sessionId && env.Commands.Run("model")) return;
        await task.wait(0.05);
    }
    if (current()) env.Toast.Info(word("member.noOpen", { name: member.name }));
}

async function memberSettings(camp, member, current) {
    if (!current()) return;
    const scope = env.roster.scope();
    const options = [];
    const add = (value) => options.push({ value, label: word("member." + value) });
    add("model");
    if (camp.routinesCommand && typeof camp.routinesCommand.openFor === "function") add("routines");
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
    if (!choice || !current()) return;
    const live = env.roster.read().members.find((m) => m.id === member.id);
    if (!env.roster.isCurrent(scope) || !live || live.sessionId !== member.sessionId || live.directory !== member.dir || live.preset !== member.preset) {
        return env.Toast.Info(word("member.changed"));
    }
    if (choice === "model") return chooseModel(live, current);
    if (choice === "routines") return camp.routinesCommand.openFor(live.id);
    if (choice === "folder") return env.System.Reveal(live.directory);
    if (choice === "google") return camp.googleAccess.configure(member);
    if (choice === "brief") return camp.scoutRoutines.settings(live, scope);
    if (choice === "books") return camp.pennyBooks.open();
    if (choice === "checks") return camp.pennyRoutines.settings();
    if (choice === "engineering") env.Commands.Run(`${env.pluginId}.rivet-run`);
}

async function gone(sessionId) {
    if (!env.Server.IsLive()) return false;
    const res = await env.Server.RequestAsync("GET", `/api/session/${env.Server.EncodeUri(sessionId)}`, undefined, { timeout: 10 });
    return Boolean(res && res.status === 404);
}

function addMember(camp) {
    if (env.Commands.Run(`${env.pluginId}.camp-team`)) return;
    if (camp.team && typeof camp.team.open === "function") camp.team.open("team");
}

function liveState(camp) {
    const route = env.App.Route() || {};
    const page = camp.pages.currentPage();
    const sessionId = route.kind === "session" ? route.sessionId || "" : "";
    const leaderSession = activeLeaderSession(camp);
    const saved = readTeam();
    const members = camp.teammates ? camp.teammates.members(saved) : saved;
    const shown = page === "member" ? route.pageParam || camp.pages.pageData() || "" : "";
    const open = members.find((m) => {
        if (campTeam.channelFor(m.plugin)) {
            return m.sessionId && m.sessionId === sessionId && campTeam.channelMember(saved, m.plugin, env.roster.scope());
        }
        return (m.sessionId && m.sessionId === sessionId) || m.id === shown;
    });
    const on = page === "leader" || (leaderSession && leaderSession === sessionId) ? "leader" : page === "home" ? "home" : open ? open.id : "";
    return {
        on,
        count: Number(ask(campHome, "needsYou", 0, [camp])) || 0,
        leaderBusy: Boolean(leaderSession && env.Sessions.Get(leaderSession)?.busy),
        members: members.map((member) => {
            const state = ask(campHome, "memberState", "idle", [camp, member.id]);
            const busy = state === "idle" && member.sessionId && env.Sessions.Get(member.sessionId)?.busy;
            return { member, state: busy ? "working" : state, when: whenOf(member) };
        }),
    };
}

function forcedState(camp, row) {
    const sample = sampleFor(row);
    const page = camp.pages.currentPage();
    return {
        on: page === "leader" || page === "home" ? page : sample.on,
        count: sample.count,
        members: sample.members.map((entry) => ({ member: entry[0], state: entry[1], when: entry[0].when })),
    };
}

function whenOf(member) {
    const first = jobsOn(member)[0];
    const label = first ? ask(campTeam, "scheduleLabel", "", [first.schedule]) : "";
    return label ? label.charAt(0).toLowerCase() + label.slice(1) : "";
}

function activity(view, state) {
    if (state === "needs") return kit.icon("alert-circle", 16, "status-warning", { shrink: false });
    if (state !== "working") return null;
    const box = { w: 20, h: 20, align: "center", justify: "center", shrink: false };
    if (!view.reducedMotion) box.loop = "blink:1.45:0.54";
    return ui.frame(box, [kit.flame(12, 16)]);
}

async function pluginMenu(camp, member, current) {
    if (!current()) return;
    const preset = member.plugin;
    const options = [{ value: "panel", label: word("member.panel") }];
    if (member.sessionId && !campTeam.isPanelOnlyPlugin(preset)) options.push({ value: "chat", label: word("member.chat") });
    if (camp && camp.routinesCommand && typeof camp.routinesCommand.openFor === "function" && !campTeam.isPanelOnlyPlugin(preset)) {
        options.push({ value: "routines", label: word("member.routines") });
    }
    const choice = await env.Dialog.SelectAsync({
        title: word("member.settings", { name: member.name }),
        body: [preset.role, preset.line, preset.slash, preset.requiresSmoreAuth ? word("member.signIn") : ""].filter(Boolean).join("\n"),
        options,
    });
    if (!choice || !current()) return;
    if (choice === "routines" && camp && camp.routinesCommand && typeof camp.routinesCommand.openFor === "function") {
        return camp.routinesCommand.openFor(preset.id);
    }
    if (campTeam.channelFor(preset)) return openMember(member, current);
    if (choice === "panel") return campTeam.openPluginPanel(preset, env);
    if (choice !== "chat" || !member.sessionId || campTeam.isPanelOnlyPlugin(preset)) return;
    const saved = readTeam().find((m) => m.id === member.id);
    if (!saved || saved.sessionId !== member.sessionId || campTeam.pluginFor(saved) !== preset) return env.Toast.Info(word("member.changed"));
    return openMember(saved, current);
}

function hostSetupLabel(targetId, setup, isPlugin) {
    if (!setup) return "";
    if (setup.state === "checking") return isPlugin ? "" : word("setup.checking");
    if (setup.state !== "needs_setup") return "";
    if (setup.code === "signed_out") return word("setup.smore");
    if (isPlugin) return word("setup.account");
    if (targetId === "scout") return word("setup.google");
    if (targetId === "penny") return word("setup.books");
    if (targetId === "rivet") return word("setup.engineering");
    if (targetId === "leader") return word("setup.model");
    return word("setup");
}

function pluginRow(view, camp, member, current, on) {
    const preset = member.plugin;
    const channel = campTeam.channelFor(preset);
    const pending = campTeam.pendingPluginBadge(preset);
    const scope = env.roster?.scope();
    const workspaceId = env.onboarding.Get()?.account === "none" || env.onboarding.Get()?.account === "out"
        ? ""
        : String(env.account.Get()?.workspaceId || "").trim();
    const activeSetup = preset.setup && preset.setup.scope === scope &&
        (!preset.requiresSmoreAuth || preset.setup.code === "signed_out" || preset.setup.workspaceId === workspaceId)
        ? preset.setup
        : null;
    const setupText = hostSetupLabel(preset.id, activeSetup, true);
    const waitText = pending ? (typeof preset.badge === "number" ? word("member.pending", { n: preset.badge }) : pending.status) : "";
    const status = [waitText, setupText].filter(Boolean).join(", ");
    const trail = pending ? kit.badge(pending.badge, "wait") : setupText ? activity(view, "needs") : null;
    const menu = view.Handler(() => task.spawn(() => pluginMenu(camp, member, current)));
    return ui.row({ key: `side-member-${member.id}`, w: "full", align: "center", gap: 2 }, [
        ui.col({ grow: 1, minW: 0 }, [
            kit.navRow({
                key: `side-panel-${member.id}`,
                text: member.name,
                label: [member.name, member.role, status].filter(Boolean).join(", "),
                lead: kit.face({ name: member.face, label: member.name, size: 20 }),
                help: [member.role, preset.line, whenOf(member), status].filter(Boolean).join(" · "),
                on: channel ? on === member.id : Boolean(preset.panelId && env.Layout.PanelState(preset.panelId) === "visible"),
                trail,
                onPress: view.Handler(() => {
                    if (channel) return task.spawn(() => openMember(member, current));
                    if (current()) campTeam.openPluginPanel(preset, env);
                }),
                onContextMenu: menu,
            }),
        ]),
        kit.iconButton({ key: `side-menu-${member.id}`, icon: "dots", size: 24,
            label: word("member.settings", { name: member.name }), onPress: menu }),
    ]);
}

function memberRow(view, camp, entry, on, forced, guard) {
    const member = entry.member;
    const current = (provisioned) => guard(member, provisioned);
    if (!forced && camp.teammates && member.plugin) return pluginRow(view, camp, member, current, on);
    const reported = !forced && camp.teammates && typeof camp.teammates.statusFor === "function"
        ? camp.teammates.statusFor(member.id)
        : null;
    const pending = reported ? campTeam.pendingBadge(reported.badge) : null;
    const setupText = reported ? hostSetupLabel(member.preset || member.id, reported.setup, false) : "";
    const needsSetup = Boolean(reported?.setup?.state === "needs_setup");
    const baseState = pending
        ? word("member.pending", { n: pending.count })
        : entry.state === "working" || entry.state === "needs"
            ? word(entry.state)
            : "";
    const status = [baseState, setupText].filter(Boolean).join(", ");
    const trail = pending
        ? kit.badge(pending.badge, "wait")
        : entry.state === "working" || entry.state === "needs"
            ? activity(view, entry.state)
            : needsSetup
                ? activity(view, "needs")
                : null;
    return kit.navRow({
        key: `side-member-${member.id}`,
        text: member.name,
        label: status ? word("member.label", { name: member.name, state: status }) : member.name,
        help: [status, entry.when].filter(Boolean).join(", ") || undefined,
        lead: kit.face({ name: member.face, size: 20 }),
        on: on === member.id,
        trail,
        onPress: view.Handler(() => task.spawn(() => openMember(member, current))),
        onContextMenu: forced ? undefined : view.Handler(() => task.spawn(() => memberSettings(camp, member, current))),
    });
}

function memberList(view, camp, state, forced, guard) {
    const pinned = state.members.filter((entry) => campTeam.channelFor(entry.member.plugin));
    const others = state.members.filter((entry) => !campTeam.channelFor(entry.member.plugin));
    const row = (entry) => memberRow(view, camp, entry, state.on, forced, guard);
    const rows = pinned.map(row);
    if (state.members.length > MEMBERS_SHOWN) {
        rows.push(ui.col({ key: "side-members-scroll", w: "full", gap: 1, maxH: MEMBERS_HEIGHT, scrollY: true }, others.map(row)));
    } else rows.push(...others.map(row));
    return ui.col({ key: "side-members", w: "full", gap: 1 }, rows);
}

function navigation(view, forced) {
    if (forced) return [];
    return [["sessions", "Search sessions", "search"], ["automations.open", "Automations", "list"]].map(([command, text, icon]) =>
        kit.navRow({ key: "side-" + command, text, icon, onPress: view.Handler(() => env.Commands.Run(command)) }));
}

function draw(view, screen, camp) {
    if (!env || env.disposed) return null;
    camp.changed.Version();
    if (!ready(camp)) return screen.forced ? null : setupRow(view, camp);
    kit.begin(view);
    env.changed.Version();
    const guard = guardRows();
    camp.pages.changed.Version();
    env.I18n.Locale();
    const state = screen.forced ? forcedState(camp, screen.row) : liveState(camp);
    const add = view.Handler(() => addMember(camp));
    const count = state.on === "home" ? 0 : state.count;
    const leaderReported = !screen.forced && camp.teammates && typeof camp.teammates.statusFor === "function"
        ? camp.teammates.statusFor("leader")
        : null;
    const leaderPending = leaderReported ? campTeam.pendingBadge(leaderReported.badge) : null;
    const leaderSetup = leaderReported ? hostSetupLabel("leader", leaderReported.setup, false) : "";
    const leaderNeedsSetup = Boolean(leaderReported?.setup?.state === "needs_setup");
    const leaderStatus = [
        leaderPending ? word("member.pending", { n: leaderPending.count }) : state.leaderBusy ? word("working") : "",
        leaderSetup,
    ].filter(Boolean).join(", ");
    const leaderTrail = leaderPending
        ? kit.badge(leaderPending.badge, "wait")
        : state.leaderBusy
            ? activity(view, "working")
            : leaderNeedsSetup
                ? activity(view, "needs")
                : null;
    return ui.col({ key: "camp-side", w: "full", gap: 2 }, [
        kit.navRow({
            key: "side-leader",
            text: word("leader"),
            label: leaderStatus ? word("member.label", { name: word("leader"), state: leaderStatus }) : word("leader"),
            help: leaderStatus || undefined,
            trail: leaderTrail,
            lead: kit.face({ name: LEADER_FACE, size: 20 }),
            on: state.on === "leader",
            onPress: view.Handler(() => openLeader(camp)),
            onContextMenu: !screen.forced && camp.routinesCommand && typeof camp.routinesCommand.openFor === "function"
                ? view.Handler(() => task.spawn(() => camp.routinesCommand.openFor("leader")))
                : undefined,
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
        ...navigation(view, screen.forced),
        kit.sideHeading({
            key: "side-team",
            text: word("team"),
            action: kit.iconButton({ key: "side-team-add", icon: "plus", size: 24, label: word("add"), onPress: add }),
        }),
        state.members.length
            ? memberList(view, camp, state, screen.forced, guard)
            : kit.navRow({ key: "side-team-empty", text: word("add"), lead: kit.blankFace({ size: 20 }), onPress: add }),
    ]);
}

function install(camp) {
    const ctx = camp.ctx;
    kit.init(ctx);
    const Sessions = ctx.GetService("Sessions");
    const Store = ctx.GetService("Store");
    env = {
        pluginId: ctx.id,
        App: ctx.GetService("App"),
        Dialog: ctx.GetService("Dialog"),
        Layout: ctx.GetService("Layout"),
        System: ctx.GetService("System"),
        roster: camp.team.roster,
        teammates: camp.teammates,
        navigation: 0,
        opening: "",
        I18n: ctx.GetService("I18n"),
        Tabs: ctx.GetService("Tabs"),
        Sessions,
        Server: ctx.GetService("Server"),
        Toast: ctx.GetService("Toast"),
        Commands: ctx.GetService("Commands"),
        store: Store.Value("camp", campTeam.DEFAULT_TEAM),
        account: Store.Value("account", {}),
        onboarding: Store.Value("onboarding", {}),
        leaders: Store.Value("camp-leaders", {}),
        changed: ctx.CreateSignal(),
    };
    const installed = env;
    ctx.Disposing?.Connect(() => { installed.disposed = true; });
    if (camp.teammates) {
        camp.teammates.open = (preset) => {
            if (env !== installed || installed.disposed || campTeam.presetById(preset.id) !== preset) return;
            const member = camp.teammates.members(readTeam()).find((m) => m.plugin === preset);
            if (!member) return;
            const guard = guardRows();
            return task.spawn(() => openMember(member, (provisioned) => guard(member, provisioned)));
        };
        let bound = null;
        let redirect = null;
        function followWorkspace(sessionId, members) {
            const match = /^ses_camp_team_[a-f0-9]+_([a-z]+)$/.exec(sessionId);
            if (!match || !env.Server.IsLocal() || !env.account.Get().workspaceId) return;
            const preset = campTeam.presetById(match[1]);
            const scope = env.roster.scope();
            const target = campTeam.channelMember(members, preset, scope);
            if (!target?.ready || target.sessionId === sessionId || redirect?.target === target.sessionId) return;
            const pending = { target: target.sessionId, navigation: env.navigation };
            redirect = pending;
            task.spawn(async () => {
                try {
                    await Promise.resolve();
                    if (env !== installed || installed.disposed || redirect !== pending || env.navigation !== pending.navigation ||
                        !env.roster.isCurrent(scope) || env.App.Route()?.sessionId !== sessionId) return;
                    const guard = guardRows();
                    const member = { ...target, plugin: preset };
                    await openMember(member, () => guard(member));
                } finally {
                    if (redirect === pending) redirect = null;
                }
            });
        }
        function restore() {
            if (env !== installed || installed.disposed) return;
            const route = env.App.Route();
            const sessionId = route?.kind === "session" ? route.sessionId : "";
            const members = sessionId && sessionId !== activeLeaderSession(camp) ? readTeam() : [];
            const member = members.find((m) => m.sessionId === sessionId);
            if (!member && sessionId) followWorkspace(sessionId, members);
            const preset = member?.ready && campTeam.pluginFor(member);
            if (!preset || !campTeam.channelMember(members, preset, env.roster.scope())) {
                bound = null;
                return;
            }
            if (bound?.preset === preset && bound.sessionId === sessionId) return;
            bound = { preset, sessionId };
            if (env.opening !== sessionId && env.Layout.PanelState(preset.panelId, sessionId) !== "visible") {
                env.Layout.OpenPanel(preset.panelId, { sessionId });
            }
        }
        env.App.RouteChanged?.Connect(() => {
            if (env !== installed || installed.disposed) return;
            env.navigation++;
            restore();
            env.changed.Fire();
        });
        env.store.Changed.Connect(restore);
        camp.changed.Connect(restore);
        restore();
    }
    let watched = [];
    const watch = () => {
        watched = readTeam().map((m) => m.sessionId).filter(Boolean);
    };
    watch();
    env.store.Changed.Connect(watch);
    env.leaders.Changed?.Connect(() => env.changed.Fire());
    Sessions.Changed.Connect((session) => {
        if (session && (watched.includes(session.id) || session.id === activeLeaderSession(camp))) env.changed.Fire();
    });
    ctx.AddCommand({
        id: "open-leader",
        title: word("command.leader"),
        section: "general",
        enabled: () => ready(camp),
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

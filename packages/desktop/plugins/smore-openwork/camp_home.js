// Home presents the server work index, one card or list row per durable work ID.
// Questions stay grouped on their work; old results remain in History.

const ui = require("@opencode/ui");
const kit = require("./kit");
const campTeam = require("./camp_team");
const campWork = require("./camp_work");

// Every word Home shows that is not data. Each is read from the plugin's catalog under
// `home.<name>`; the English below is what shows when the catalog lacks a key.
const WORDS = {
    title: "Home",
    view: "View",
    board: "Board",
    list: "List",
    needs: "Needs you",
    working: "Working",
    done: "Done today",
    history: "History",
    emptyHistory: "No earlier work",
    review: "Review",
    answer: "Answer",
    // One line where a column has nothing.
    emptyNeeds: "Nothing needs you",
    emptyWorking: "No one is working",
    emptyDone: "Nothing finished yet today",
    // A card's title while its own words are not known.
    question: "{{name}} has a question",
    approval: "{{name}} needs your go-ahead",
    allow: "Allow {{action}}",
    allowWhat: "Allow {{action}}: {{what}}",
    job: "A job in progress",
    finished: "Finished a job",
    // The palette command that opens a member, and the heading of its list.
    openMember: "S’more Camp: Open a team member",
    pickMember: "Open a team member",
};

const SCOUT = { id: "scout", name: "Scout", face: "fox" };
const HOOT = { id: "hoot", name: "Hoot", face: "owl" };
const BOARD_CARDS = {
    needs: [
        { key: "reply", member: SCOUT, title: "Send the reply to Priya", action: "review" },
        { key: "invite", member: SCOUT, title: "Accept Dana’s invite for Friday?", action: "answer" },
    ],
    working: [
        { key: "venue", member: HOOT, title: "Find a venue for Saturday" },
        { key: "flights", member: HOOT, title: "Compare flights to Denver" },
    ],
    done: [
        { key: "call", member: SCOUT, title: "Move the Larkfield call to 2:00 pm", time: "9:12 am" },
        { key: "hotels", member: HOOT, title: "Check hotel prices in Denver", time: "9:10 am" },
        { key: "brief", member: SCOUT, title: "Morning brief", time: "7:30 am" },
    ],
};

// The sample state of this module's forced screens, by screen name. Nothing of it shows live.
const SAMPLE = {
    home: { view: "board", doneOpen: false, cards: BOARD_CARDS, states: { scout: "needs", hoot: "working" } },
    "home-list": { view: "list", doneOpen: false, cards: BOARD_CARDS, states: { scout: "needs", hoot: "working" } },
};

// Home stores only the chosen view and the Done today disclosure.
const DEFAULT_HOME = { view: "board", doneOpen: false };
// The narrowest a board column gets. Under it the three scroll sideways.
const COLUMN_MIN = 240;
// The page: its widest as a board and as a list, and the space at its sides.
const PAGE_MAX = 1120;
const LIST_MAX = 880;
const PAGE_PAD = 24;

let env = null;

// This window's services and what Home remembers between renders. Made on first use, so the two
// exported facts answer before `install` has run.
function setup(camp) {
    if (env && env.ctx === camp.ctx) {
        env.camp = camp;
        return env;
    }
    const ctx = camp.ctx;
    const safeService = (name) => {
        try { return ctx.GetService(name); } catch (_) { return null; }
    };
    const sample = camp.forced ? SAMPLE[camp.forced.name] || null : null;
    env = {
        ctx,
        camp,
        sample,
        Tabs: safeService("Tabs"),
        Dialog: safeService("Dialog"),
        I18n: safeService("I18n"),
        Layout: safeService("Layout"),
        Commands: safeService("Commands"),
        team: ctx.GetService("Store").Value("camp", campTeam.DEFAULT_TEAM),
        home: ctx.GetService("Store").Value("home", DEFAULT_HOME),
        changed: ctx.CreateSignal(),
    };
    // A forced screen's store is in memory only: it starts on the board's own view.
    if (sample) env.home.Set({ view: sample.view, doneOpen: sample.doneOpen });
    else if (camp.changed && typeof camp.changed.Connect === "function") {
        camp.changed.Connect(() => env.changed.Fire());
    }
    return env;
}

function fill(text, args) {
    return text.replace(/\{\{(\w+)\}\}/g, (all, name) => (args && args[name] != null ? String(args[name]) : ""));
}

// One of Home's words: the catalog's when it has the key, else the English of the table above.
function say(name, args) {
    const key = `home.${name}`;
    if (env && env.I18n.Has(key)) return env.I18n.T(key, args);
    return fill(WORDS[name], args);
}

function readHome(e) {
    return Object.assign({}, DEFAULT_HOME, e.home.Get() || {});
}

function writeHome(e, patch) {
    e.home.Set(Object.assign(readHome(e), patch));
    e.changed.Fire();
}

function members(e) {
    const raw = e.team.Get();
    const roster = e.camp && e.camp.team && e.camp.team.roster;
    if (raw && raw.rosterScope && roster && typeof roster.isCurrent === "function" && !roster.isCurrent(raw.rosterScope)) {
        return [];
    }
    return campTeam.normalize(raw).members;
}

function pluginNeeds(e) {
    const saved = members(e);
    const teammates = e.camp && e.camp.teammates;
    const list = teammates && typeof teammates.members === "function"
        ? teammates.members(saved)
        : Array.isArray(teammates)
            ? teammates
            : campTeam.sidebarMembers(saved);
    const pending = [];
    for (const item of list) {
        if (!item) continue;
        const preset = item.plugin || campTeam.pluginFor(item) || (item.pluginId ? item : null);
        const badge = campTeam.pendingPluginBadge(preset);
        if (!badge) continue;
        pending.push({
            preset,
            badge,
            member: {
                id: item.id || preset.id,
                name: item.name || preset.name,
                face: item.face || preset.face,
                role: item.role || preset.role || "",
            },
        });
    }
    return pending;
}

/** The number of things that need the person: the count of Home's Needs you cards. */
function needsYou(camp) {
    const e = setup(camp);
    if (e.sample) return e.sample.cards.needs.length;
    // Read so a render that asks draws again when Home learns more.
    e.changed.Version();
    if (camp.changed && typeof camp.changed.Version === "function") camp.changed.Version();
    const workNeeds = camp.work ? camp.work.read().items.filter((work) => work.state === "needs-user").length : 0;
    return workNeeds + pluginNeeds(e).length;
}

/** "needs", "working" or "idle" for one team member, by its id in the saved team. */
function memberState(camp, memberId) {
    const e = setup(camp);
    if (e.sample) return e.sample.states[memberId] || "idle";
    e.changed.Version();
    if (camp.changed && typeof camp.changed.Version === "function") camp.changed.Version();
    if (pluginNeeds(e).some((entry) => entry.member.id === memberId)) return "needs";
    const work = camp.work ? camp.work.read().items.filter((item) => item.memberId === memberId) : [];
    return work.some((item) => item.state === "needs-user") ? "needs" : work.some((item) => ["queued", "running", "verifying"].indexOf(item.state) >= 0) ? "working" : "idle";
}

// ---------------------------------------------------------------------------------------------
function today(at) {
    const d = new Date(at);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

// The palette's way to a member: a list of the team, and the chosen member's chat opens.
async function pickMember(e) {
    const team = members(e).filter((m) => m.sessionId);
    if (!team.length) return;
    const id = await e.Dialog.SelectAsync({ title: say("pickMember"), options: team.map((m) => (m.role ? { value: m.id, label: m.name, description: m.role } : { value: m.id, label: m.name })) });
    const member = team.find((m) => m.id === id);
    if (member) e.Tabs.Open({ sessionId: member.sessionId });
}

function install(camp) {
    kit.init(camp.ctx);
    const e = setup(camp);
    // A forced screen draws its sample and reads nothing.
    if (camp.forced) return;
    if (!camp.work) campWork.install(camp);
    require("./camp_reports").install(camp);
    camp.work.changed.Connect(() => e.changed.Fire());
    // The boards draw no control for a member with nothing in a column, so such a member is
    // reached from the palette, as the camp leader and Home are where no sidebar shows.
    camp.ctx.AddCommand({
        id: "open-member",
        title: say("openMember"),
        section: "general",
        enabled: () => members(e).some((m) => m.sessionId),
        run() {
            pickMember(e);
        },
    });
}

// ---------------------------------------------------------------------------------------------
// The columns' cards: { key, member: { id, name, face }, title, action?, time?, open }

// The boards write a time as "9:12 am". Another language writes it its own way.
function clock(e, at) {
    if (e.I18n.Locale().id !== "en") return e.I18n.Date(at, "time");
    const d = new Date(at);
    const mins = d.getMinutes() < 10 ? `0${d.getMinutes()}` : `${d.getMinutes()}`;
    return `${d.getHours() % 12 || 12}:${mins} ${d.getHours() < 12 ? "am" : "pm"}`;
}

function sampleCards(e, view) {
    // A sample member has no chat to open.
    const open = view.Handler(() => {});
    const pressable = (cards) => cards.map((card) => Object.assign({ open }, card));
    return { needs: pressable(e.sample.cards.needs), working: pressable(e.sample.cards.working), done: pressable(e.sample.cards.done), history: [] };
}

function liveCards(e, view) {
    const team = members(e);
    const cards = { needs: [], working: [], done: [], history: [] };
    for (const entry of pluginNeeds(e)) {
        const open = view.Handler(() => campTeam.openPluginPanel(entry.preset, e));
        cards.needs.push({
            key: `teammate-${entry.preset.id}`,
            member: entry.member,
            title: entry.badge.title,
            badge: entry.badge.badge,
            action: "review",
            pressRow: true,
            open,
        });
    }
    const work = e.camp.work ? e.camp.work.read() : { items: [] };
    for (const item of work.items) {
        const member = team.find((m) => m.id === item.memberId) || { id: item.memberId, name: "Former teammate", face: "deer" };
        const kind = item.state === "needs-user" ? "needs" : ["queued", "running", "verifying"].indexOf(item.state) >= 0 ? "working" : item.state === "done" && item.updatedAt >= today(Date.now()) ? "done" : "history";
        const labels = { queued: "Queued", running: "Working", verifying: "Verifying", "needs-user": "Needs you", done: "Completed", failed: "Failed", cancelled: "Cancelled", interrupted: "Interrupted" };
        const reply = item.state === "done" && item.result?.kind === "answer" && item.result.verified && Boolean(item.result.messageId);
        const title = item.title || item.brief || item.result && item.result.summary || "Job " + item.id;
        const origin = { direct: "Direct", scheduled: "Scheduled", leader: "Camp leader" }[item.origin && item.origin.kind] || "Job";
        cards[kind].push({ key: item.id, member, title, action: item.question && item.question.kind === "permission" ? "review" : "answer", time: (kind === "history" ? new Date(item.updatedAt).toLocaleDateString() + " · " : "") + clock(e, item.updatedAt),
            reply, status: reply ? "Replied" : labels[item.state] || item.state, details: [item.deliveryMessageId ? "Delivered" : "", origin, item.location || "Local"].filter(Boolean).join(" · "), questions: (item.questions || []).length, questionText: (item.questions || []).slice(0, 3).map((question) => question.text).join("\n"),
            open: view.Handler(() => e.camp.work.open(item.id, false)), output: item.result && item.result.verified ? view.Handler(() => e.camp.work.open(item.id, true)) : null,
            remote: item.remote && e.camp.openLinkedRemote ? view.Handler(() => task.spawn(() => e.camp.openLinkedRemote(item.remote))) : null,
            parent: item.parentWorkId ? view.Handler(() => e.camp.work.open(item.parentWorkId, false)) : null,
        });
    }
    return cards;
}

// ---------------------------------------------------------------------------------------------
// Drawing

function memberLabel(member) {
    return member.role ? member.name + " · " + member.role : member.name;
}

// The button says one word; read aloud it also says which card it belongs to.
function actionButton(card, size) {
    const word = say(card.action === "answer" ? "answer" : "review");
    return kit.button({ key: `home-act-${card.key}`, text: word, label: `${word}, ${card.title}, ${memberLabel(card.member)}`, variant: "outline", size, onPress: card.open });
}

// `.oc-kcard`: a board card. Needs you cards carry a button; the others are pressed whole.
function boardCard(view, kind, card) {
    const foot = [kit.face({ name: card.member.face, size: 20 }), kit.text(memberLabel(card.member), "body", "text-muted", { wrap: true, maxLines: 2, grow: 1, minW: 0 })];
    if (card.badge) foot.push(kit.badge(card.badge, "wait"));
    if (kind === "needs") foot.push(actionButton(card, "sm"));
    if (kind === "working") foot.push(kit.text(card.status || say("working"), "meta", "text-faint", { noWrap: true }));
    if (kind === "done") foot.push(kit.text(card.time, "meta", "text-faint", { noWrap: true }));
    const kids = [
        kit.text(card.title, "bodyMedium", "text-strong", { wrap: true, maxLines: 3, w: "full", minW: 0 }),
        card.details ? kit.text(card.details, "meta", "text-muted", { wrap: true, w: "full", minW: 0 }) : null,
        card.questions ? kit.text(`${card.questions} waiting question${card.questions === 1 ? "" : "s"}`, "meta", "text-muted", { wrap: true }) : null,
        card.questionText ? kit.text(card.questionText, "body", "text-muted", { wrap: true, maxLines: 4, w: "full", minW: 0 }) : null,
        card.status ? kit.text(`${card.status} · ${card.time}`, "meta", "text-muted", { wrap: true }) : null,
        card.details ? kit.button({ text: "Open thread", label: `Open thread, ${card.title}, ${memberLabel(card.member)}`, variant: "ghost", size: "sm", onPress: card.open }) : null,
        card.output ? kit.button({ text: card.reply ? "Open reply" : "Open verified result", variant: "outline", size: "sm", onPress: card.output }) : null,
        card.remote ? kit.button({ text: "Open Cloud job", variant: "outline", size: "sm", onPress: card.remote }) : null,
        card.parent ? kit.button({ text: "Open parent job", variant: "ghost", size: "sm", onPress: card.parent }) : null,
        ui.row({ w: "full", minH: 28, gap: 8, align: "center" }, foot),
    ];
    const props = { key: `home-${kind}-${card.key}`, kind: "board", w: "full" };
    if (card.pressRow) return kit.card(Object.assign(props, { role: "button", label: `${card.title}, ${memberLabel(card.member)}`, focusable: true, cursor: "pointer", onPress: card.open }), kids);
    if (kind === "needs" || card.details) return kit.card(props, kids);
    const said = kind === "working" ? say("working") : card.time;
    return kit.card(Object.assign(props, { role: "button", label: `${card.title}, ${memberLabel(card.member)}, ${said}`, focusable: true, cursor: "pointer", onPress: card.open }), kids);
}

function boardColumn(view, kind, title, cards, emptyLine) {
    return kit.column({ key: `home-col-${kind}`, minW: 0 }, [
        ui.row({ px: 4, pb: 4, align: "center" }, [kit.text(title, "bodyMedium", "text-muted", { role: "heading", noWrap: true }), kit.count(String(cards.length))]),
    ].concat(cards.length ? cards.map((card) => boardCard(view, kind, card)) : [kit.empty(emptyLine)]));
}

function board(view, cards, room) {
    // Three equal columns at least as tall as the page, as wide together as the page has room for.
    // In a window too narrow for them they keep their least width and the row scrolls sideways.
    // That scroll sits inside the board, not on it: in the page's column a frame that scrolls is
    // only as tall as the page leaves it, which cut off the cards under the window's bottom. The
    // board grows with its cards and the page scrolls down to them.
    const least = COLUMN_MIN * 3 + 24;
    const size = room ? { w: Math.max(room, least) } : { grow: 1, minW: least };
    return ui.frame({ key: "home-board", direction: "row", w: "full", grow: 1, align: "stretch" }, [
        ui.frame({ direction: "row", grow: 1, minW: 0, align: "stretch", scrollX: true }, [
            ui.frame(Object.assign({ cols: 3, gap: 12, align: "stretch" }, size), [
                boardColumn(view, "needs", say("needs"), cards.needs, say("emptyNeeds")),
                boardColumn(view, "working", say("working"), cards.working, say("emptyWorking")),
                boardColumn(view, "done", say("done"), cards.done, say("emptyDone")),
            ]),
        ]),
    ]);
}

// `.oc-row` of the list: the 28 face, the title over the member's name, then what the kind ends on.
function listRow(view, kind, card, first) {
    const kids = [kit.face({ name: card.member.face, size: 28 }), kit.rowMain(card.title, memberLabel(card.member) + (card.details ? " · " + card.details : ""), { truncate: true })];
    if (card.badge) kids.push(kit.badge(card.badge, "wait"));
    if (kind === "needs") kids.push(actionButton(card));
    if (card.status) kids.push(kit.text(card.status, "meta", "text-muted", { noWrap: true }));
    if (card.output) kids.push(kit.button({ text: card.reply ? "Reply" : "Result", variant: "outline", size: "sm", onPress: card.output }));
    if (kind === "done") kids.push(kit.text(card.time, "meta", "text-muted", { noWrap: true }));
    const key = `home-${kind}-${card.key}`;
    if (card.details) {
        kids.push(kit.button({ text: "Open thread", label: `Open thread, ${card.title}, ${memberLabel(card.member)}`, variant: "ghost", size: "sm", onPress: card.open }));
        if (card.remote) kids.push(kit.button({ text: "Cloud job", variant: "outline", size: "sm", onPress: card.remote }));
        if (card.parent) kids.push(kit.button({ text: "Parent", variant: "ghost", size: "sm", onPress: card.parent }));
        return kit.row({ key, first }, kids);
    }
    if (card.pressRow) return kit.row({ key, first, label: `${card.title}, ${memberLabel(card.member)}`, onPress: card.open }, kids);
    if (kind === "needs") return kit.row({ key, first }, kids);
    const said = kind === "working" ? say("working") : card.time;
    return kit.row({ key, first, label: `${card.title}, ${memberLabel(card.member)}, ${said}`, onPress: card.open }, kids);
}

function listBox(view, kind, cards, emptyLine) {
    return kit.list({ key: `home-list-${kind}` }, cards.length ? cards.map((card, i) => listRow(view, kind, card, i === 0)) : [kit.empty(emptyLine)]);
}

function listSection(view, kind, title, cards, emptyLine) {
    return ui.col({ key: `home-sec-${kind}`, w: "full", gap: 8 }, [
        ui.row({ align: "center" }, [kit.text(title, "bodyMedium", "text-muted", { role: "heading", noWrap: true }), kit.count(String(cards.length))]),
        listBox(view, kind, cards, emptyLine),
    ]);
}

function list(view, e, cards, doneOpen) {
    return ui.col({ key: "home-list", w: "full", gap: 24 }, [
        listSection(view, "needs", say("needs"), cards.needs, say("emptyNeeds")),
        listSection(view, "working", say("working"), cards.working, say("emptyWorking")),
        ui.col({ key: "home-sec-done", w: "full", gap: 8, align: "start" }, [
            kit.collapseButton({ key: "home-done-fold", text: say("done"), count: String(cards.done.length), open: doneOpen, onPress: view.Handler(() => writeHome(e, { doneOpen: !doneOpen })) }),
            doneOpen ? listBox(view, "done", cards.done, say("emptyDone")) : null,
        ]),
    ]);
}

function draw(view, screen, camp) {
    kit.begin(view);
    const e = setup(camp);
    if (screen.forced && !e.sample) return camp.notBuilt(view, screen.name);
    // Read in the render, so the page draws again when a card's words arrive or the view changes.
    e.changed.Version();
    if (camp.changed && typeof camp.changed.Version === "function") camp.changed.Version();
    const home = readHome(e);
    const asList = home.view === "list";
    const cards = screen.forced ? sampleCards(e, view) : liveCards(e, view);
    const height = screen.props && screen.props.height;
    const width = screen.props && screen.props.width;
    return ui.frame({ key: "camp-home", role: "region", label: say("title"), direction: "col", w: "full", h: "full", align: "center", scrollY: true }, [
        ui.col({ w: "full", maxW: asList ? LIST_MAX : PAGE_MAX, minH: height || undefined, px: PAGE_PAD, py: 40, gap: 24 }, [
            ui.row({ w: "full", gap: 16, align: "center", justify: "between" }, [
                kit.text(say("title"), "pageTitle", "text-strong", { role: "heading", truncate: true, shrink: true, minW: 0 }),
                kit.segmented({
                    key: "home-view",
                    label: say("view"),
                    value: asList ? "list" : "board",
                    items: [{ id: "board", text: say("board"), icon: "board-columns" }, { id: "list", text: say("list"), icon: "list" }],
                    onPress: (id) => view.Handler(() => writeHome(e, { view: id })),
                }),
            ]),
            !screen.forced && camp.work && !camp.work.read().available ? kit.button({ text: "Work is unavailable, try again", variant: "outline", onPress: view.Handler(() => camp.work.refresh()) }) : null,
            asList ? list(view, e, cards, Boolean(home.doneOpen)) : board(view, cards, width ? Math.min(width, PAGE_MAX) - PAGE_PAD * 2 : 0),
            listSection(view, "history", say("history"), cards.history, say("emptyHistory")),
            !screen.forced && camp.work && camp.work.read().next ? kit.button({ text: "Load earlier work", variant: "outline", onPress: view.Handler(() => camp.work.refresh(true)) }) : null,
        ]),
    ]);
}

module.exports = { draw, install, needsYou, memberState };

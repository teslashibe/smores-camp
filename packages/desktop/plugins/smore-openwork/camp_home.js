// Home: boards DesktopHome and DesktopHomeList (`home`, `home-list`).
//
// Exports:
//   draw(view, screen, camp)      the main pane for the page "home" (`screen.hook` is "page")
//   install(camp)                 starts the watch of the team's chats and adds the command open-member
//   needsYou(camp)                how many things wait on the person: the count of Needs you cards
//   memberState(camp, memberId)   "needs", "working" or "idle": the column a member's card is in
// The last two are the one source of those facts. The columns are built from the same answers.
//
// What a press does: a Working or Done today card, a row of the list, and a Needs you card's
// Review or Answer button each open that member's chat (`Tabs.Open`), where the question or
// approval is answered with the chat's own controls. Nothing is answered on Home itself. A member
// with no card is opened with the palette command open-member.
//
// Live, a column holds what is true now:
//   Needs you    one card for each question (Answer) and each approval (Review) that waits in a
//                member's chat. The server is asked for them when the window opens, and again
//                each time it says that one was asked, answered or withdrawn, wherever that was
//   Working      a member whose chat is running, named after the job or the request that started it
//   Done today   one line for each run of a member's chat that ended well today, read from the
//                marker the server writes into the chat when a run ends. A run that was stopped or
//                failed gets no line, and one that ended while the app was closed gets its line
//                when the window next opens. The lines are kept in the store "home" and emptied at
//                midnight. Nothing from before this version first ran on the profile is listed
// A draft waiting for review and a count of results have no source in the app, so they are drawn
// only on the forced screens, from SAMPLE below.

const ui = require("@opencode/ui");
const kit = require("./kit");
const campTeam = require("./camp_team");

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

// The store "home": the view the person chose, whether Done today is open in the list, the log,
// and the moment this version first ran on the profile (0 until then).
const DEFAULT_HOME = { view: "board", doneOpen: false, done: [], since: 0 };
// The log keeps this many lines of one day at most.
const LOG_CAP = 100;
// How many of a chat's newest messages one read of its runs takes.
const RUNS_READ = 60;
// The narrowest a board column gets. Under it the three scroll sideways.
const COLUMN_MIN = 240;
// The page: its widest as a board and as a list, and the space at its sides.
const PAGE_MAX = 1120;
const LIST_MAX = 880;
const PAGE_PAD = 24;

// What Home knows of one member's chat. `step` is the only thing that makes a new one.
//   chat      the id of the chat it is about, "" before the member's chat was first seen
//   phase     the chat's state as last followed: "new" before the first look, then "idle",
//             "working" or "needs"
//   asks      what waits in the chat as the server last told: [{ kind: "answer" | "review", title }]
//   title     the words of the run going on
//   todo      the reads still to make, in order: "asks" (what waits), "runs" (the chat's runs)
//   reading   the read being made now, "" for none
const UNMET = { chat: "", phase: "new", asks: [], title: "", todo: [], reading: "" };

let env = null;

// This window's services and what Home remembers between renders. Made on first use, so the two
// exported facts answer before `install` has run.
function setup(camp) {
    if (env && env.ctx === camp.ctx) return env;
    const ctx = camp.ctx;
    const sample = camp.forced ? SAMPLE[camp.forced.name] || null : null;
    env = {
        ctx,
        camp,
        sample,
        Sessions: ctx.GetService("Sessions"),
        Server: ctx.GetService("Server"),
        Tabs: ctx.GetService("Tabs"),
        Dialog: ctx.GetService("Dialog"),
        I18n: ctx.GetService("I18n"),
        team: ctx.GetService("Store").Value("camp", campTeam.DEFAULT_TEAM),
        home: ctx.GetService("Store").Value("home", DEFAULT_HOME),
        changed: ctx.CreateSignal(),
        // One record for each member, by member id.
        follow: {},
    };
    // A forced screen's store is in memory only: it starts on the board's own view.
    if (sample) env.home.Set({ view: sample.view, doneOpen: sample.doneOpen, done: [], since: 0 });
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
    return campTeam.normalize(e.team.Get()).members;
}

function sessionOf(e, member) {
    return member && member.sessionId ? e.Sessions.Get(member.sessionId) : null;
}

// A chat's state as the app knows it.
function chatState(session) {
    if (!session) return "idle";
    if (session.status === "waiting-question" || session.status === "waiting-permission") return "needs";
    return session.busy || session.status === "busy" ? "working" : "idle";
}

function record(e, id) {
    return e.follow[id] || UNMET;
}

// The one rule for a member's state: its chat's, and "needs" too while the server holds a question
// or an approval for it that the app has not heard of.
function stateOf(e, member) {
    const session = sessionOf(e, member);
    if (!member || !session) return "idle";
    meet(e, member, session);
    return record(e, member.id).asks.length ? "needs" : chatState(session);
}

// What waits on the person in a member's chat: each question and approval the server holds, or
// one thing without words while only the app has heard of it.
function waiting(e, member) {
    if (stateOf(e, member) !== "needs") return [];
    const asks = record(e, member.id).asks;
    if (asks.length) return asks;
    return [{ kind: sessionOf(e, member).status === "waiting-question" ? "answer" : "review", title: "" }];
}

/** The number of things that need the person: the count of Home's Needs you cards. */
function needsYou(camp) {
    const e = setup(camp);
    if (e.sample) return e.sample.cards.needs.length;
    // Read so a render that asks draws again when Home learns more.
    e.changed.Version();
    return members(e).reduce((count, m) => count + waiting(e, m).length, 0);
}

/** "needs", "working" or "idle" for one team member, by its id in the saved team. */
function memberState(camp, memberId) {
    const e = setup(camp);
    if (e.sample) return e.sample.states[memberId] || "idle";
    e.changed.Version();
    return stateOf(e, members(e).find((m) => m.id === memberId));
}

// ---------------------------------------------------------------------------------------------
// Following a member's chat: one record, one step

// The record after `event`. Events, each with the id of the chat it is about:
//   meet     the member's chat was seen for the first time
//   chat     the chat as the app shows it now: `state` is "idle", "working" or "needs"
//   asked    the server said that something was asked, answered or withdrawn in the chat
//   back     the server's event connection came back, so word may have been missed
//   take     the next read starts
//   asks     the server's answer about what waits: `asks`, absent when it did not answer
//   runs     the server's answer about the chat's runs: `current`, the words of the run going on
//   left     the member is no longer on the team with this chat
function step(rec, event) {
    if (event.type === "left") return UNMET;
    const same = event.chat === rec.chat;
    // A read that was started for another chat still ends on this record.
    const fresh = Object.assign({}, UNMET, { chat: event.chat, reading: rec.reading });
    if (event.type === "meet") return same ? rec : fresh;
    // Word about a chat the member no longer has is dropped. A read of it has still ended.
    if (!same && event.type !== "chat") return event.type === "asks" || event.type === "runs" ? Object.assign({}, rec, { reading: "" }) : rec;
    const next = Object.assign({}, same ? rec : fresh);
    const want = (read) => {
        if (!next.todo.includes(read)) next.todo = next.todo.concat([read]);
    };
    if (event.type === "chat") {
        const was = next.phase;
        const now = event.state;
        next.phase = now;
        // What waits is asked on the first look. The server's own word (`asked`) covers the rest;
        // a wait that starts or ends in the app is one more reason to ask.
        if (was === "new" || (was !== now && (now === "needs" || was === "needs" || next.asks.length))) want("asks");
        // A run that goes on after an answer keeps its words. A new one starts without any.
        if (now === "working" && was === "idle") next.title = "";
        // The chat's runs are read on the first look, when a run starts and when one ends.
        if (was === "new" || (was !== now && (now === "idle" || (now === "working" && !next.title)))) want("runs");
    }
    if (event.type === "asked" || event.type === "back") want("asks");
    if (event.type === "back") want("runs");
    if (event.type === "take") {
        next.reading = next.todo[0] || "";
        next.todo = next.todo.slice(1);
    }
    if (event.type === "asks") {
        next.reading = "";
        // What was known is kept when the server did not answer.
        if (event.asks) next.asks = event.asks;
    }
    if (event.type === "runs") {
        next.reading = "";
        if (next.phase === "idle") next.title = "";
        else if (event.current) next.title = event.current;
    }
    return next;
}

// Hands one event to `step`, keeps the record it answers, and starts what that record asks for.
function send(e, member, event) {
    const was = record(e, member.id);
    const next = step(was, event);
    if (next === was) return;
    e.follow[member.id] = next;
    // Seeing a chat for the first time happens inside a render and changes nothing that is drawn.
    if (event.type !== "meet" && (next.phase !== was.phase || next.title !== was.title || JSON.stringify(next.asks) !== JSON.stringify(was.asks))) e.changed.Fire();
    if (next.todo.length && !next.reading) work(e, member);
}

// Makes the next read of a member's chat. A member's reads are made one at a time, each from the
// chat as it then stands: the answer's own `send` starts the one after it.
async function work(e, member) {
    const rec = record(e, member.id);
    if (rec.reading || !rec.todo.length) return;
    const chat = rec.chat;
    const now = members(e).find((m) => m.id === member.id && m.sessionId === chat);
    if (!now) {
        send(e, member, { type: "left", chat });
        return;
    }
    const read = rec.todo[0];
    send(e, now, { type: "take", chat });
    if (read === "asks") {
        send(e, now, { type: "asks", chat, asks: await readAsks(e, now).catch(() => undefined) });
        return;
    }
    // A request lands in the chat a moment after the chat turns busy.
    if (rec.phase === "working") await task.wait(0.3);
    const runs = await readRuns(e, now).catch(() => undefined);
    if (runs) logDone(e, now, runs.finished, record(e, now.id).title);
    send(e, now, { type: "runs", chat, current: runs ? runs.current : "" });
}

// The first sight of a member's chat. The app loads its chats a moment after the window opens and
// says nothing when it has, so the first look starts from the first read that finds the chat. The
// look itself runs after that read, never inside a render.
function meet(e, member, session) {
    if (!session || record(e, member.id).chat === session.id) return;
    send(e, member, { type: "meet", chat: session.id });
    Promise.resolve().then(() => send(e, member, { type: "chat", chat: session.id, state: chatState(e.Sessions.Get(session.id)) }));
}

// ---------------------------------------------------------------------------------------------
// What the server tells about a member's chat

function good(res) {
    return Boolean(res && res.ok && res.json);
}

function rows(res) {
    if (!good(res)) return [];
    if (Array.isArray(res.json)) return res.json;
    return Array.isArray(res.json.data) ? res.json.data : [];
}

// One line from longer text: the first sentence of its first line, without the full stop, cut at
// a word.
function shortLine(text) {
    const first = String(text || "").trim().split(/\r?\n/)[0].replace(/\s+/g, " ");
    const sentence = first.split(/(?<=[.!?]) /)[0];
    // A stop that early ends a short form such as "e.g.", not a sentence.
    const line = (sentence.length < 12 ? first : sentence).replace(/[.!]+$/, "");
    if (line.length <= 72) return line;
    const cut = line.slice(0, 69);
    const at = cut.lastIndexOf(" ");
    return `${(at > 30 ? cut.slice(0, at) : cut).replace(/[,;:]+$/, "")}…`;
}

// Everything that waits in a member's chat, questions first: [{ kind, title }]. Nothing at all
// when the server did not answer.
async function readAsks(e, member) {
    const path = `/api/session/${e.Server.EncodeUri(member.sessionId)}`;
    const forms = await e.Server.RequestAsync("GET", `${path}/form`);
    const asks = await e.Server.RequestAsync("GET", `${path}/permission`);
    if (!good(forms) || !good(asks)) return undefined;
    const questions = rows(forms).map((row) => {
        const form = row.form || row;
        const field = Array.isArray(form.fields) ? form.fields.find((f) => !f.hidden && f.type !== "external") : null;
        return { kind: "answer", title: shortLine(form.title || (field && (field.description || field.title)) || "") };
    });
    const approvals = rows(asks).map((ask) => {
        const action = ask.action || ask.permission || "";
        const what = Array.isArray(ask.resources) ? ask.resources[0] : "";
        return { kind: "review", title: shortLine(ask.message || (what ? say("allowWhat", { action, what }) : say("allow", { action }))) };
    });
    return questions.concat(approvals);
}

// The words of a message that starts a run: the job that ran, else the request the person typed.
function startWords(member, message) {
    const auto = message.type === "synthetic" && message.metadata ? message.metadata.automation : null;
    if (auto) {
        const job = (member.jobs || []).find((j) => j.automationId && j.automationId === auto.id);
        return job ? job.title : shortLine(String(auto.name || "").replace(`${member.name}: `, ""));
    }
    return message.type === "user" && message.text ? shortLine(message.text) : "";
}

// A chat's newest runs, from its own messages: { current, finished }. `current` is the words of
// the run going on. `finished` lists each ended run, newest first, as { id, at, outcome, title },
// from the marker the server wrote when it ended. Nothing at all when the server did not answer.
async function readRuns(e, member) {
    const res = await e.Server.RequestAsync("GET", `/api/session/${e.Server.EncodeUri(member.sessionId)}/message?limit=${RUNS_READ}&order=desc`);
    if (!good(res)) return undefined;
    // The first is the run going on, which has no marker yet.
    const runs = [{ id: "", at: 0, outcome: "", title: "" }];
    for (const message of rows(res)) {
        if (message.type === "idle") {
            runs.push({ id: String(message.id), at: message.time ? Number(message.time.created) : 0, outcome: message.outcome, title: "" });
            continue;
        }
        // The messages come newest first, so the last words kept are those that started the run.
        const words = startWords(member, message);
        if (words) runs[runs.length - 1].title = words;
    }
    return { current: runs[0].title, finished: runs.slice(1) };
}

function today(at) {
    const d = new Date(at);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

// The log's lines of today, oldest first, one for each run.
function doneToday(e, now) {
    const start = today(now);
    const kept = {};
    return (readHome(e).done || []).filter((line) => {
        if (!line || !line.member || !(line.at >= start) || kept[line.key]) return false;
        kept[line.key] = true;
        return true;
    });
}

// Adds a line for each finished run the log lacks: one that ended well, today, and since this
// version first ran on the profile. A line's key is the chat and the server's own marker, so two
// windows, or a second read, never list a run twice. `kept` is what the newest run was called
// while it was going on.
function logDone(e, member, finished, kept) {
    const now = Date.now();
    const since = readHome(e).since;
    // Nothing is listed until `install` has stamped the profile.
    if (!since) return;
    const lines = doneToday(e, now);
    const from = Math.max(today(now), since);
    const added = finished
        .map((run, i) => ({ key: `${member.sessionId}:${run.id}`, member: member.id, title: run.title || (i === 0 && kept) || "", at: run.at, outcome: run.outcome }))
        .filter((line) => line.outcome === "succeeded" && line.at >= from && !lines.some((had) => had.key === line.key))
        .map((line) => ({ key: line.key, member: line.member, title: line.title, at: line.at }));
    if (!added.length) return;
    writeHome(e, { done: lines.concat(added).sort((a, b) => a.at - b.at).slice(-LOG_CAP) });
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
    // Done today lists nothing from before this version first ran on the profile.
    if (!readHome(e).since) writeHome(e, { since: Date.now() });
    e.Sessions.Changed.Connect((session) => {
        const member = session && session.id ? members(e).find((m) => m.sessionId === session.id) : null;
        if (member) send(e, member, { type: "chat", chat: session.id, state: chatState(e.Sessions.Get(session.id) || session) });
    });
    // The server says when a question or an approval is asked, answered or withdrawn, in any chat
    // and from anywhere, also in a chat the app has not opened.
    const asked = (event) => {
        const data = (event && event.data) || {};
        const chat = data.sessionID || (data.form && data.form.sessionID);
        const member = chat ? members(e).find((m) => m.sessionId === chat) : null;
        if (member) send(e, member, { type: "asked", chat });
    };
    e.Server.OnEvent("form.", { server: "*" }).Connect(asked);
    e.Server.OnEvent("permission.", { server: "*" }).Connect(asked);
    // Word that came while the server's event connection was down is lost, so each chat is read
    // again when the connection changes.
    e.Server.Connected.Connect(() => members(e).forEach((m) => send(e, m, { type: "back", chat: m.sessionId })));
    // The team as it stands when the window opens, and again whenever it is saved.
    const all = () => members(e).forEach((m) => meet(e, m, sessionOf(e, m)));
    e.team.Changed.Connect(all);
    all();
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
    return { needs: pressable(e.sample.cards.needs), working: pressable(e.sample.cards.working), done: pressable(e.sample.cards.done) };
}

function liveCards(e, view) {
    const team = members(e);
    const open = (member) => view.Handler(() => {
        if (member.sessionId) e.Tabs.Open({ sessionId: member.sessionId });
    });
    const cards = { needs: [], working: [], done: [] };
    for (const member of team) {
        // One card for each thing that waits. The first keeps the member's id as its key.
        waiting(e, member).forEach((ask, i) => {
            const title = ask.title || say(ask.kind === "answer" ? "question" : "approval", { name: member.name });
            cards.needs.push({ key: i ? `${member.id}-${i + 1}` : member.id, member, title, action: ask.kind, open: open(member) });
        });
        if (stateOf(e, member) === "working") cards.working.push({ key: member.id, member, title: record(e, member.id).title || say("job"), open: open(member) });
    }
    // The newest finish first, as the board lists them.
    for (const line of doneToday(e, Date.now()).reverse()) {
        const member = team.find((m) => m.id === line.member);
        if (member) cards.done.push({ key: line.key, member, title: line.title || say("finished"), time: clock(e, line.at), open: open(member) });
    }
    return cards;
}

// ---------------------------------------------------------------------------------------------
// Drawing

// The button says one word; read aloud it also says which card it belongs to.
function actionButton(card, size) {
    const word = say(card.action === "answer" ? "answer" : "review");
    return kit.button({ key: `home-act-${card.key}`, text: word, label: `${word}, ${card.title}, ${card.member.name}`, variant: "outline", size, onPress: card.open });
}

// `.oc-kcard`: a board card. Needs you cards carry a button; the others are pressed whole.
function boardCard(view, kind, card) {
    const foot = [kit.face({ name: card.member.face, size: 20 }), kit.text(card.member.name, "body", "text-muted", { truncate: true, grow: 1, minW: 0 })];
    if (kind === "needs") foot.push(actionButton(card, "sm"));
    if (kind === "working") foot.push(kit.spinner({ thin: true, spin: !view.reducedMotion }), kit.text(say("working"), "meta", "text-faint", { noWrap: true }));
    if (kind === "done") foot.push(kit.text(card.time, "meta", "text-faint", { noWrap: true }));
    const kids = [
        kit.text(card.title, "bodyMedium", "text-strong", { wrap: true, maxLines: 3, w: "full", minW: 0 }),
        ui.row({ w: "full", minH: 28, gap: 8, align: "center" }, foot),
    ];
    const props = { key: `home-${kind}-${card.key}`, kind: "board", w: "full" };
    if (kind === "needs") return kit.card(props, kids);
    const said = kind === "working" ? say("working") : card.time;
    return kit.card(Object.assign(props, { role: "button", label: `${card.title}, ${card.member.name}, ${said}`, focusable: true, cursor: "pointer", onPress: card.open }), kids);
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
    const kids = [kit.face({ name: card.member.face, size: 28 }), kit.rowMain(card.title, card.member.name, { truncate: true })];
    if (kind === "needs") kids.push(actionButton(card));
    if (kind === "working") kids.push(kit.spinner({ thin: true, spin: !view.reducedMotion }), kit.text(say("working"), "meta", "text-muted", { noWrap: true }));
    if (kind === "done") kids.push(kit.text(card.time, "meta", "text-muted", { noWrap: true }));
    const key = `home-${kind}-${card.key}`;
    if (kind === "needs") return kit.row({ key, first }, kids);
    const said = kind === "working" ? say("working") : card.time;
    return kit.row({ key, first, label: `${card.title}, ${card.member.name}, ${said}`, onPress: card.open }, kids);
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
            asList ? list(view, e, cards, Boolean(home.doneOpen)) : board(view, cards, width ? Math.min(width, PAGE_MAX) - PAGE_PAD * 2 : 0),
        ]),
    ]);
}

module.exports = { draw, install, needsYou, memberState };

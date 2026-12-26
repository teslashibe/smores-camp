// The saved-file card (board DesktopFirstFile, `.oc-saved`): the first file the camp leader saved,
// the folder it is in, where S’mores keeps the person's work, Show in Finder and Change folder. It
// is drawn in the `session.message.footer` slot, under the reply that saved that file.
//
// Live, there is one card, in the camp leader's chat only: the chat whose id the onboarding value
// keeps as `leaderSessionId`. It names the first file a finished write in that chat wrote (a write
// tool call, or one inside Code Mode's execute), under the reply that wrote it, once that reply is
// over. Later files and members' chats show no card: board DesktopTeamMember draws a member's
// written file with no card. While the leader's chat is not known there is no card. On a forced
// screen the card shows the screen's sample, from the table below, and nothing else does.
//
// The app draws a footer under each reply and names the reply's first assistant message. A reply
// runs from one user or shell message to the next, as `turn_footer_info` in the app's timeline
// counts it, so a job's run carries the reply before it on. The scan below reads the leader's chat
// the same way, oldest first, a page at a time, whenever the chat has changed and is not running.
// It reads only what came after the page before, and stops at the first file. Where it stopped is
// kept in the onboarding value's `leaderScan`, so the next start reads on from there: it never asks
// again for a page it has read.
//
// Show in Finder shows the file in the platform's file manager (System.Reveal). Change folder asks
// for a folder with the system's picker, moves the leader's chat there (POST
// `/api/session/:id/move`), so the leader's new work goes there, and makes it the work folder: the
// onboarding value's `workspaceDir`, where New session from a member's page opens (camp_owners.js).
// Nothing that exists moves. A move the server refuses changes nothing and says so. The line "S’mores
// keeps your work in this folder" shows while the file is in the leader's folder.
//
// `draw` draws nothing: the card is a slot of its own, which `install(camp)` adds.

const ui = require("@opencode/ui");
const kit = require("./kit");

// The platform's words are the catalog's `files.reveal.<platform>` and `files.keeps.<platform>`. Which
// platform's is read from init's words (`camp.text.fileManager`): its file manager names it, and any
// other name is linux. The boards say the Mac's, and a forced screen always prints those.
const PLATFORM_OF = { Finder: "macos", "File Explorer": "windows" };

// The rest of the card's words, as the catalog has them under `files.`.
const WORDS = {
    saved: "Saved in {{folder}}",
    home: "your home folder",
    change: "Change folder",
    pick: "Choose where new work goes",
    changed: "New work goes in {{folder}} from now on",
    notChanged: "Couldn’t change the folder",
};

// What each forced screen's board shows under its reply, keyed by the screen's name: the file's
// name and the folders from the home folder down to it.
const SAMPLES = {
    "leader-file": { name: "party-plan.pdf", folders: ["Documents", "S’mores", "Birthday party"], path: "", keeps: true, session: "" },
};

// The messages one read asks for, at most, and how long the scan waits after a read that failed.
const PAGE = 100;
const RETRY_S = 5;

// The board puts the card 16 under the reply's last line. The app puts the slot under the reply's
// lane, which is 41 tall and holds the row that shows Copy and the model under the pointer, and 4
// more under it: the card goes up the difference, over the lane's lower part.
const LANE = 41;
const SLOT_GAP = 4;
const UNDER_REPLY = 16;

// The scan's one state, changed only by `scanStep`:
//   phase "idle"     waiting until the leader's chat has changed and is not running. `from` is the
//                    cursor after the last message read ("" before the first read) and `last` that
//                    message's id. `span` holds the ids of the assistant messages since the last user
//                    or shell message, and `dir` the chat's folder at that point. `seen` is the chat's
//                    messagesVersion when the scan last read to the end (-1 to read again)
//   phase "reading"  a page is on its way; the same fields
//   phase "found"    `file` is { ids, path }: the reply's assistant messages up to the one that saved
//                    the leader's first file, and that file. The scan is over
// A new leader's chat starts from `resume`: where an earlier start's scan of that chat stopped (see
// `resumeOf`), or nothing, the top.
const NO_SCAN = Object.freeze({ phase: "idle", session: "", from: "", last: "", span: [], dir: "", seen: -1, file: null });

function scanStep(state, event) {
    if (event.type === "leader") return event.session === state.session ? state : { ...NO_SCAN, session: event.session, ...event.resume };
    if (event.type === "read") return state.phase === "idle" && state.session ? { ...state, phase: "reading" } : state;
    // What a read brings back counts only for the read the scan is waiting for.
    if (state.phase !== "reading" || event.session !== state.session || event.from !== state.from) return state;
    if (event.type === "failed" || event.type === "stale") return { ...state, phase: "idle", seen: -1 };
    if (event.type === "page") return paged(state, event);
    return state;
}

// A page of the leader's chat, oldest first. A user or shell message starts a new reply, and every
// other message carries the reply before it on. A move names the chat's folder from then on. The
// first write ends the scan. A page that comes back empty because the message it follows is gone
// (a reverted reply) starts the scan again from the top.
function paged(state, event) {
    if (event.gone) return { ...NO_SCAN, session: state.session };
    let span = state.span;
    let dir = state.from ? state.dir : event.start;
    for (const m of event.messages) {
        if (m.type === "user" || m.type === "shell") span = [];
        if (m.type === "location-switched" && m.location && m.location.directory) dir = m.location.directory;
        if (m.type !== "assistant") continue;
        span = [...span, m.id];
        const path = (Array.isArray(m.content) ? m.content : []).map(writtenPath).find(Boolean);
        if (path) return { ...state, phase: "found", file: { ids: span, path: resolved(path, dir) } };
    }
    const more = event.messages.length >= PAGE && Boolean(event.next);
    const last = event.messages.length ? event.messages[event.messages.length - 1].id : state.last;
    return { ...state, phase: "idle", span, dir, last, from: event.next || state.from, seen: more ? -1 : event.version };
}

// Set in `install`.
let env = null;

function draw() {
    return null;
}

function install(camp) {
    const ctx = camp.ctx;
    kit.init(ctx);
    const App = ctx.GetService("App");
    env = {
        camp,
        I18n: ctx.GetService("I18n"),
        System: ctx.GetService("System"),
        Server: ctx.GetService("Server"),
        Sessions: ctx.GetService("Sessions"),
        Workspace: ctx.GetService("Workspace"),
        Toast: ctx.GetService("Toast"),
        home: homeFolder(App.DownloadsDir()),
        platform: camp.forced ? "macos" : PLATFORM_OF[camp.text.fileManager] || "linux",
        scan: NO_SCAN,
        scanned: ctx.CreateSignal(),
        kept: "null",
        retry: null,
    };
    ctx.AddSlot({
        id: "saved-file",
        at: "session.message.footer",
        render(view, props) {
            kit.begin(view);
            env.I18n.Locale();
            const file = camp.forced ? SAMPLES[camp.forced.name] : shownFile(props);
            if (!file) return null;
            return ui.col({ key: "saved-files", w: "full", gap: 8, mt: UNDER_REPLY - LANE - SLOT_GAP }, [card(view, file, "saved-0")]);
        },
    });
    if (camp.forced) return;
    ctx.GetService("Store").Value("onboarding", {}).Changed.Connect(follow);
    env.Sessions.Changed.Connect((session) => {
        if (session && session.id === env.scan.session) task.spawn(scanLeader);
    });
    env.Sessions.RoutedChanged.Connect((session) => {
        if (session && session.id === env.scan.session) task.spawn(scanLeader);
    });
    follow();
}

// One card: `.oc-saved` hugs its words, at least 360 wide, from the column's leading edge. A forced
// screen's sample names no file and no chat, so there both buttons look the same and do nothing.
function card(view, file, key) {
    const folder = file.folders.length ? file.folders.join(" › ") : word("home");
    return ui.row({ key, w: "full" }, [
        kit.card({ kind: "saved", shrink: true }, [
            ui.row({ gap: 8, align: "center", minW: 0 }, [
                kit.icon("file", 16, "text-muted"),
                kit.text(file.name, "bodyMedium", "text-strong", { truncate: true, shrink: true, minW: 0 }),
            ]),
            kit.text(word("saved", { folder }), "body", "text-muted", { wrap: true }),
            file.keeps ? kit.text(word(`keeps.${env.platform}`), "body", "text-muted", { wrap: true }) : null,
            ui.row({ gap: 8, mt: 10, align: "center" }, [
                kit.button({ key: `${key}-reveal`, text: word(`reveal.${env.platform}`), variant: "outline", onPress: view.Handler(() => file.path && env.System.Reveal(file.path)) }),
                kit.button({ key: `${key}-folder`, text: word("change"), variant: "ghost", onPress: view.Handler(() => file.path && task.spawn(() => changeFolder(file.session))) }),
            ]),
        ]),
    ]);
}

// The leader's first file, for the footer of the reply that saved it once that reply is over, else
// null: { name, folders, path, keeps, session }. A file kept from an earlier start is known before
// the app knows the chat again, so the card waits for the chat (`Sessions.Get` draws it again when
// the chat comes) and never shows without the line its folder decides.
function shownFile(props) {
    env.scanned.Version();
    const scan = env.scan;
    if (!props || !props.completed || scan.phase !== "found" || props.sessionId !== scan.session) return null;
    if (!scan.file.ids.includes(props.messageId)) return null;
    const session = env.Sessions.Get(scan.session);
    if (!session) return null;
    return { ...fileAt(scan.file.path), keeps: inFolder(scan.file.path, session.directory), session: scan.session };
}

// The leader's chat, from the onboarding value. A new one starts the scan again, from where the
// value's `leaderScan` says an earlier start stopped in that chat.
function follow() {
    const onboarding = env.camp.readOnboarding();
    const session = typeof onboarding.leaderSessionId === "string" ? onboarding.leaderSessionId : "";
    step({ type: "leader", session, resume: resumeOf(onboarding.leaderScan, session) });
    task.spawn(scanLeader);
}

// What a kept `leaderScan` says about the scan of `session`, checked here once: the file it found,
// or the cursor, the last message read, the reply so far and the chat's folder there. Anything else,
// or another chat's, is nothing to start from.
function resumeOf(kept, session) {
    if (!session || !kept || kept.session !== session) return {};
    const text = (value) => (typeof value === "string" ? value : "");
    const texts = (list) => (Array.isArray(list) ? list.filter((value) => typeof value === "string") : []);
    if (kept.file && text(kept.file.path)) return { phase: "found", file: { ids: texts(kept.file.ids), path: kept.file.path } };
    return text(kept.from) ? { from: kept.from, last: text(kept.last), span: texts(kept.span), dir: text(kept.dir) } : {};
}

function step(event) {
    const before = env.scan;
    env.scan = scanStep(before, event);
    if (env.scan.file !== before.file) env.scanned.Fire();
    keep(env.scan, event.type === "leader");
}

// Keeps where this window's scan stopped as the onboarding value's `leaderScan`: the file once it is
// found, else the place after the last page read. It is written only when the scan moved here, so a
// start that resumes from it writes nothing, and neither does another window's write (each window
// scans on its own, and every place one keeps is at or before the first file). A scan back at the
// top keeps nothing, so a start after a reverted reply reads from the top as well. `env.kept` is
// this window's last place, as JSON.
function keep(state, resumed) {
    if (state.phase === "reading") return;
    const at = !state.session
        ? null
        : state.file
          ? { session: state.session, file: state.file }
          : state.from
            ? { session: state.session, from: state.from, last: state.last, span: state.span, dir: state.dir }
            : null;
    const text = JSON.stringify(at);
    if (text === env.kept) return;
    env.kept = text;
    if (!resumed) env.camp.updateOnboarding({ leaderScan: at });
}

// Reads page after page while the leader's chat has changed since the scan read to the end and is
// not running. After a read that failed it tries again in RETRY_S.
async function scanLeader() {
    for (;;) {
        const state = env.scan;
        const session = state.session ? env.Sessions.Get(state.session) : null;
        if (state.phase !== "idle" || !session || session.busy || session.messagesVersion === state.seen) return;
        step({ type: "read" });
        const event = await readPage(state, session);
        step(event);
        if (event.type === "failed") return later();
    }
}

function later() {
    if (env.retry) task.cancel(env.retry);
    env.retry = task.delay(RETRY_S, () => {
        env.retry = null;
        task.spawn(scanLeader);
    });
}

// The page of the leader's chat after `state.from`, as the event `scanStep` takes. A page read
// while the chat ran or changed is "stale" and is read again.
async function readPage(state, session) {
    const tag = { session: state.session, from: state.from };
    const base = `/api/session/${env.Server.EncodeUri(state.session)}/message`;
    const options = { server: session.serverId };
    const after = state.from ? `cursor=${env.Server.EncodeUri(state.from)}` : "order=asc";
    const res = await env.Server.RequestAsync("GET", `${base}?limit=${PAGE}&${after}`, undefined, options);
    const messages = res && res.ok && res.json && Array.isArray(res.json.data) ? res.json.data : null;
    if (!messages) return { ...tag, type: "failed" };
    const now = env.Sessions.Get(state.session);
    if (!now || now.busy || now.messagesVersion !== session.messagesVersion) return { ...tag, type: "stale" };
    // Before the first page: the folder the chat started in, which its first move names as the one it left.
    const moved = state.from ? null : await env.Server.RequestAsync("GET", `${base}?limit=1&order=asc&type=location-switched`, undefined, options);
    const left = moved && moved.ok && moved.json && Array.isArray(moved.json.data) ? moved.json.data[0] : null;
    const start = (left && left.previous && left.previous.location && left.previous.location.directory) || session.directory;
    // After a change, an empty page may follow a message that is gone.
    const gone = Boolean(state.from && state.last && !messages.length) && (await isGone(`${base}/${env.Server.EncodeUri(state.last)}`, options));
    const next = res.json.cursor && typeof res.json.cursor.next === "string" ? res.json.cursor.next : "";
    return { ...tag, type: "page", messages, next, version: session.messagesVersion, start, gone };
}

async function isGone(path, options) {
    const res = await env.Server.RequestAsync("GET", path, undefined, options);
    return Boolean(res) && res.status === 404;
}

// The first path a finished write in `part` wrote, or "". The write tool names it `path` (`filePath`
// in older records). Code Mode's execute lists the calls it made in its metadata.
function writtenPath(part) {
    if (!part || part.type !== "tool" || !part.state || part.state.status !== "completed") return "";
    const input = part.state.input || {};
    if (part.name === "write") return [input.path, input.filePath, input.file_path].find((v) => typeof v === "string" && v) || "";
    const calls = part.name === "execute" && part.state.metadata ? part.state.metadata.toolCalls : null;
    const call = Array.isArray(calls) ? calls.find((c) => c && c.tool === "write" && c.status === "completed" && c.input && typeof c.input.path === "string") : null;
    return call ? call.input.path : "";
}

// A written path as a path from the top: "~" is the home folder and a relative path is in `dir`,
// the chat's folder when it was written.
function resolved(path, dir) {
    if (/^~(?:[\\/]|$)/.test(path) && env.home) return joined(env.home, path.slice(2));
    if (ABSOLUTE.test(path) || !dir) return path;
    return joined(dir, path);
}

function joined(dir, path) {
    return path ? `${dir.replace(/[\\/]+$/, "")}${dir.includes("\\") ? "\\" : "/"}${path}` : dir;
}

// A path from the top of a drive or a share: it starts with a slash, a backslash or a drive letter.
const ABSOLUTE = /^(?:[\\/]|[A-Za-z]:[\\/])/;

function fileAt(path) {
    const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
    return { name: path.slice(cut + 1) || path, folders: foldersOf(path.slice(0, Math.max(cut, 0))), path };
}

function partsOf(path) {
    return String(path || "").split(/[\\/]+/).filter(Boolean);
}

// Names compare as the platform's file system does: without case on macOS and Windows.
function sameName(a, b) {
    return env.platform === "linux" ? a === b : a.toLowerCase() === b.toLowerCase();
}

// Whether `path` is inside the folder `dir`, at any depth.
function inFolder(path, dir) {
    const file = partsOf(path);
    const folder = partsOf(dir);
    return folder.length > 0 && folder.length < file.length && folder.every((part, i) => sameName(part, file[i]));
}

// The folders from the home folder down to `dir`, or from the top when it is not in the home folder.
function foldersOf(dir) {
    const parts = partsOf(dir);
    const home = partsOf(env.home);
    const inHome = home.length > 0 && home.length <= parts.length && home.every((part, i) => sameName(part, parts[i]));
    return inHome ? parts.slice(home.length) : parts;
}

// The home folder: the one the downloads folder is in, when that is two folders deep or more
// (`/Users/demo`, `C:\Users\demo`). Otherwise "", and a path is named from the top.
function homeFolder(downloads) {
    const dir = String(downloads || "").replace(/[\\/]+$/, "");
    const cut = Math.max(dir.lastIndexOf("/"), dir.lastIndexOf("\\"));
    const home = cut > 0 && dir.slice(cut + 1).toLowerCase() === "downloads" ? dir.slice(0, cut) : "";
    return partsOf(home).length >= 2 ? home : "";
}

// Change folder: the picker, then the leader's chat moves to the folder picked and the work folder
// follows. A cancelled picker, or the folder the chat is already in, changes nothing.
async function changeFolder(sessionId) {
    const picked = await env.Workspace.PickDirectoryAsync({ title: word("pick") });
    const session = picked && sessionId ? env.Sessions.Get(sessionId) : null;
    if (!session || samePath(picked, session.directory)) return;
    const res = await env.Server.RequestAsync("POST", `/api/session/${env.Server.EncodeUri(sessionId)}/move`, { directory: picked }, { server: session.serverId });
    if (!res || !res.ok) {
        env.Toast.Error(word("notChanged"));
        return;
    }
    env.camp.updateOnboarding({ workspaceDir: picked });
    env.scanned.Fire();
    env.Toast.Info(word("changed", { folder: foldersOf(picked).join(" › ") || word("home") }));
}

function samePath(a, b) {
    const left = partsOf(a);
    const right = partsOf(b);
    return left.length === right.length && left.every((part, i) => sameName(part, right[i]));
}

// A word from the catalog (`files.<key>`), else from WORDS. The platform's words are the catalog's alone.
function word(key, args) {
    const id = `files.${key}`;
    if (env.I18n.Has(id) || !WORDS[key]) return env.I18n.T(id, args);
    return fill(WORDS[key], args);
}

function fill(text, args) {
    return text.replace(/\{\{(\w+)\}\}/g, (_all, name) => (args && args[name] !== undefined ? String(args[name]) : ""));
}

module.exports = { draw, install };

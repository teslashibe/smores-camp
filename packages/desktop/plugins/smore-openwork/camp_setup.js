// The camp team in the window: the add-a-member flow's state and its save, the slot for the team's
// section at the top of the sidebar, and the notices a team member sends.
//
// The flow opens only when the person asks: the command `camp-team`, which the sidebar's + runs, and
// any card that offers it (`camp.team.open`). view_add.js draws it as a page of the main pane and
// follows it there (`attachPage`). A forced screen is a picture of its board: view_add.js draws it
// from its own samples and the flow stays closed.
//
// `install(ctx, env)`, `env`: { usableModel, cannotRun, forcedScreen, drawSidebar, I18n, Store,
// Server, Process, Sessions, Tabs, Images, Notifications, Toast }. `drawSidebar` is init.js's: it
// hands the sidebar's section to camp_sidebar.js.
//
// It returns the camp team as the screen modules use it: `camp.team`, and `screen.props.team` on the
// "sidebar" hook. Its members are listed where it is built, at the end of `install`.

const ui = require("@opencode/ui");
const camp = require("./camp_team");
const faces = require("./camp_faces");
const owners = require("./camp_owners");
const roster = require("./camp_roster");

// The add-a-member flow, as one state and one step function. `phase`:
//   closed                 nothing is drawn
//   team                   the ready-made members and "Make your own" (DesktopAddMember)
//   own | jobs | tools     the three steps of a member of the person's own making
//   saving                 the draft is being made on the server; `back` is the step it came from
// Events: { type: "open", step }, { type: "go", step }, "cancel", "save", "saved", "failed", and
// "left" (the app closed the page: a session, a draft or Automations opened in its place). An event
// that does not apply answers the same state.
const STEPS = ["team", "own", "jobs", "tools"];
const MOVES = { team: ["own"], own: ["team", "jobs"], jobs: ["own", "tools"], tools: ["jobs"] };
const CLOSED = Object.freeze({ phase: "closed" });

function flowStep(state, event) {
    const at = state.phase;
    if (event.type === "open") return at === "closed" ? { phase: event.step === "own" ? "own" : "team" } : state;
    if (at === "saving") {
        if (event.type === "saved") return CLOSED;
        if (event.type === "failed") return { phase: state.back };
        return state;
    }
    if (at === "closed") return state;
    if (event.type === "cancel" || event.type === "left") return CLOSED;
    if (event.type === "go") return MOVES[at].indexOf(event.step) >= 0 ? { phase: event.step } : state;
    if (event.type === "save") return at === "team" || at === "tools" ? { phase: "saving", back: at } : state;
    return state;
}

// The examples under the text area of the "own" step. `text` is what pressing one puts in the text
// area; `role` names the member it makes; `bubble` is what the member says over the scene while the
// text is the example's own; `jobs` are the example's other jobs, offered off on the jobs step.
const EXAMPLES = Object.freeze([
    {
        chip: "Write a weekly update",
        text: "Every Friday afternoon, read what we shipped this week on GitHub and write a short update in Notion for me to send to the team",
        role: "Weekly update",
        bubble: "Friday at 4, your update will be waiting",
        title: "Weekly update",
        line: "What shipped this week, written up in Notion for you to send",
        jobs: [
            { id: "job-2", title: "Review reminders", line: "Pull requests that have waited two days for a review", schedule: "wd-1000" },
            { id: "job-3", title: "Monday plan", line: "What the team means to ship this week", schedule: "mon-0900" },
        ],
    },
    { chip: "Watch competitor prices", text: "Every morning, check my competitors’ prices and tell me what changed", role: "Price watch" },
    { chip: "Remember birthdays", text: "Remember my friends’ birthdays and remind me a week before each one", role: "Birthdays" },
]);

// The start of a description that only says when, and the small words a role never ends on.
const LEADING_WHEN = /^(?:(?:every|each|on)\s+(?:other\s+)?(?:day|weekday|week|month|morning|afternoon|evening|night|hour|(?:mon|tues|wednes|thurs|fri|satur|sun)days?)|daily|weekly|monthly|hourly|tonight|today|tomorrow)(?:\s+(?:morning|afternoon|evening|night))?(?:\s+at\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?)?[\s,]*/i;
const TRAILING_SMALL = /(?:\s+(?:a|an|the|this|that|these|those|my|our|your|for|to|in|on|at|of|and|or|with|from|by|about))+$/i;

// The longest name a member of the person's own takes, in characters, as its card has room for.
const NAME_MAX = 24;

function clampUtf16Boundary(str, index) {
    const clamped = Math.max(0, Math.min(str.length, Number.isFinite(index) ? Math.floor(index) : str.length));
    if (clamped > 0 && clamped < str.length) {
        const hi = str.charCodeAt(clamped - 1);
        const lo = str.charCodeAt(clamped);
        if (hi >= 0xd800 && hi <= 0xdbff && lo >= 0xdc00 && lo <= 0xdfff) return clamped - 1;
    }
    return clamped;
}

function clampOwnName(rawText, caretUtf16, maxChars = NAME_MAX) {
    const text = String(rawText || "");
    const points = Array.from(text);
    const over = points.length - maxChars;
    if (over <= 0) return null;
    const caret = clampUtf16Boundary(text, caretUtf16 === undefined ? text.length : caretUtf16);
    const before = Array.from(text.slice(0, caret));
    const head = before.slice(0, Math.max(0, Math.min(maxChars, before.length - over)));
    while (head.length > 0 && head[head.length - 1] === "\u200d") head.pop();
    const headStr = head.join("");
    const tail = Array.from(text.slice(caret));
    const nextPoints = head.concat(tail).slice(0, maxChars);
    while (nextPoints.length > 0 && nextPoints[nextPoints.length - 1] === "\u200d") nextPoints.pop();
    const nextText = nextPoints.join("");
    const nextCaret = Math.min(headStr.length, nextText.length);
    return { text: nextText, caret: nextCaret };
}

// Internal OpenCode runtime plugins that should not appear as end-user teammate tools in Step 3.
const INTERNAL_PLUGIN = /(?:^|[/@_-])(?:opencode-agy-auth|agy-auth|camp-leader)(?:$|[/@_-])/i;

const BUILTIN_SMORE_PLUGINS = Object.freeze([
    { name: "smore-linkedin", title: "S’more LinkedIn", version: "0.1.0" },
    { name: "smore-reddit", title: "S’more Reddit", version: "0.1.0" },
    { name: "smore-x", title: "S’more X", version: "0.7.0" },
]);

const BUILTIN_SMORE_MCPS = Object.freeze([
    { name: "camp-scout-google", title: "Scout Google", status: "needs_auth" },
    { name: "camp_ollie_mcp", title: "S’more LinkedIn", status: "connected" },
]);

function isInternalPlugin(p) {
    const name = String((p && p.name) || "").trim();
    const title = String((p && p.title) || "").trim();
    return INTERNAL_PLUGIN.test(name) || /^(?:agy auth|camp leader)$/i.test(title);
}

function filterAndEnrichTools(tools) {
    if (!tools || tools.error) return [];
    const seenPlugins = new Set();
    const plugins = [];
    for (const p of tools.plugins || []) {
        if (!p || isInternalPlugin(p)) continue;
        const name = String(p.name || "");
        if (!name || seenPlugins.has(name)) continue;
        seenPlugins.add(name);
        plugins.push({
            key: `plugin:${name}`,
            kind: "plugin",
            name,
            title: p.title || name,
            group: /smore/i.test(name) || /s[’']more/i.test(String(p.title || "")) ? "smores" : "opencode",
            plugin: p,
        });
    }
    for (const b of BUILTIN_SMORE_PLUGINS) {
        if (seenPlugins.has(b.name)) continue;
        seenPlugins.add(b.name);
        plugins.push({
            key: `plugin:${b.name}`,
            kind: "plugin",
            name: b.name,
            title: b.title,
            group: "smores",
            plugin: { name: b.name, title: b.title, version: b.version },
        });
    }
    const seenMcp = new Set();
    const mcp = [];
    for (const s of tools.mcp || []) {
        if (!s || !s.name || seenMcp.has(s.name)) continue;
        seenMcp.add(s.name);
        mcp.push({
            key: `mcp:${s.name}`,
            kind: "mcp",
            name: s.name,
            title: s.title || s.name,
            group: "mcp",
            server: s,
        });
    }
    for (const b of BUILTIN_SMORE_MCPS) {
        if (seenMcp.has(b.name)) continue;
        seenMcp.add(b.name);
        mcp.push({
            key: `mcp:${b.name}`,
            kind: "mcp",
            name: b.name,
            title: b.title,
            group: "mcp",
            server: { name: b.name, title: b.title, status: b.status },
        });
    }
    return plugins.concat(mcp);
}

function install(ctx, env) {
    const { Store, Server, Process, Sessions, Tabs, Images, Notifications, Toast } = env;
    const store = Store.Value("camp", camp.DEFAULT_TEAM);
    const liveRoster = roster.install(ctx, store);
    // Members a save is making, written before it starts and cleared once the team is stored: a save
    // the app quit in the middle of is taken back at the next start. { members: [{ id, sessionId }] }.
    const pending = Store.Value("camp-team-pending", null);
    const changed = ctx.CreateSignal();
    // Appended after init.js's editors, in this order, so each keeps its text across a hot reload.
    // `name` is no longer drawn; it keeps its place.
    const nameEditor = ctx.CreateEditor("");
    const ownNameEditor = ctx.CreateEditor("");
    const ownDoesEditor = ctx.CreateEditor("");
    const jobEditor = ctx.CreateEditor("");
    const toolEditor = ctx.CreateEditor("");
    // The name field takes NAME_MAX characters: what is typed or pasted past that, just before the
    // caret, is not taken, as a field with a maximum length does.
    ownNameEditor.Changed.Connect((text) => {
        const caret = typeof ownNameEditor.SelectionUtf16 === "function" ? ownNameEditor.SelectionUtf16().stop : text.length;
        const clamped = clampOwnName(text, caret, NAME_MAX);
        if (!clamped) return;
        ownNameEditor.SetText(clamped.text);
        if (typeof ownNameEditor.SetSelectionUtf16 === "function") {
            ownNameEditor.SetSelectionUtf16(clamped.caret, clamped.caret);
        }
    });

    // The flow's state. `flow` is the step function's; the rest is what the steps hold:
    //   draft    the team as it will be saved, the ready-made members switched on or off
    //   own      the member of the person's own making: { face, jobs, tools, said, picked }; its name
    //            and words are in the editors. `said` is the text its first job was made from,
    //            `tools` the plugins and MCP servers switched on for it ({ "mcp:github": true }),
    //            `picked` the tools the person switched themselves
    //   tools    what is installed: null until read, { mcp, plugins, partial }, or { error }
    //   filter   the tools step's tab: all | smores | opencode | mcp
    //   error    what went wrong with the last save, in one line
    //   notice   one plain line, such as what Browse all says
    const state = {
        flow: CLOSED,
        draft: null,
        own: null,
        tools: null,
        filter: "all",
        error: "",
        notice: "",
        away: false,
        get phase() {
            return state.flow.phase;
        },
    };
    // view_add.js's page: { open(), close(), added(member) }. Null until it attaches.
    let page = null;
    const faceIds = {};
    // Sessions that were busy the last time they changed, to tell when a team member finishes a job.
    const working = {};
    // Sessions that were waiting on the user the last time they changed.
    const asking = {};
    let disposed = false;
    let forgetting = false;
    // Reading what is installed: idle, reading, or again when it was asked for while a read ran.
    let toolsRead = "idle";
    ctx.Disposing.Connect(() => {
        disposed = true;
    });

    function move(event) {
        state.flow = flowStep(state.flow, typeof event === "string" ? { type: event } : event);
        bump();
    }

    // A member that stopped to ask for a permission or an answer does nothing more until the user looks.
    function waiting(session) {
        return !!session && (session.status === "waiting-permission" || session.status === "waiting-question");
    }

    // The model a member's session runs on: one a new session of the user's own can run on.
    function composerModel() {
        const model = env.usableModel();
        if (!model) return null;
        return model.variant ? { id: model.modelId, providerID: model.providerId, variant: model.variant } : { id: model.modelId, providerID: model.providerId };
    }

    function bump() {
        changed.Fire();
    }

    function readTeam() {
        return camp.normalize(liveRoster.team());
    }

    function faceImage(face) {
        if (faceIds[face] === undefined) faceIds[face] = (faces.SVG[face] && Images.FromSvg(faces.SVG[face])) || null;
        return faceIds[face];
    }

    function face(name, size, radius) {
        const id = faceImage(name);
        return id
            ? ui.image({ key: `face-${name}`, image: id, w: size, h: size, radius, fit: "cover", shrink: false })
            : ui.box({ key: `face-${name}`, w: size, h: size, radius, fill: "surface-3", shrink: false });
    }

    // --- opening, moving, closing -------------------------------------------------------------

    // Opens the flow at "team" (the default) or "own". A save that is running is shown again.
    function open(step) {
        if (env.forcedScreen || disposed) return;
        if (state.phase === "saving") {
            if (page) page.open();
            return;
        }
        if (state.phase === "closed") {
            const saved = readTeam();
            state.draft = camp.clone(saved);
            state.own = freshOwn();
            state.tools = null;
            state.filter = "all";
            state.error = "";
            state.notice = "";
            state.away = false;
            for (const editor of [ownNameEditor, ownDoesEditor, jobEditor, toolEditor]) editor.SetText("");
            move({ type: "open", step });
            loadTools();
            // What a save that failed while the server was away had made is taken back before the next.
            task.spawn(forgetPending);
        } else if (step === "own" && state.phase === "team") {
            go("own");
        }
        if (page) page.open();
    }

    // Cancel and Escape: the flow closes and nothing is saved. What a failed save had made is taken back.
    function close() {
        if (state.phase === "saving" || state.phase === "closed") return;
        move("cancel");
        dropDraft();
        if (page) page.close();
        task.spawn(forgetPending);
    }

    // The app closed the page. A save that is running goes on, and its member's session is not opened.
    function left() {
        if (state.phase === "saving") state.away = true;
        if (state.phase === "closed" || state.phase === "saving") return;
        move("left");
        dropDraft();
        task.spawn(forgetPending);
    }

    function dropDraft() {
        state.draft = null;
        state.own = null;
        state.notice = "";
        state.error = "";
    }

    function go(step) {
        if (STEPS.indexOf(step) < 0) return;
        const from = state.phase;
        if (from === "own" && step === "jobs") firstJob();
        state.notice = "";
        state.error = "";
        move({ type: "go", step });
        if (state.phase !== "tools" || from === "tools") return;
        pickNamedTools();
        // What is installed couldn't be read before: reaching the step tries again.
        if (state.tools && state.tools.error) loadTools();
    }

    function next() {
        if (state.phase === "own" && saidText()) go("jobs");
        else if (state.phase === "jobs") go("tools");
    }

    function back() {
        if (state.phase === "own") go("team");
        else if (state.phase === "jobs") go("own");
        else if (state.phase === "tools") go("jobs");
    }

    // --- the team step ----------------------------------------------------------------------------

    // A ready-made member's Add or Added: on the team or off it. Panel-only outreach plugins
    // without scheduled chat jobs open their side panel directly rather than creating a dummy chat.
    function togglePreset(preset) {
        if (camp.isPanelOnlyPlugin(preset) || camp.channelFor(preset)) {
            close();
            camp.openPluginPanel(preset, { Layout: env.Layout, Commands: env.Commands });
            return;
        }
        if (!state.draft) return;
        const saved = readTeam().members.find((m) => m.id === preset.id);
        if (state.draft.members.some((m) => m.id === preset.id)) state.draft.members = state.draft.members.filter((m) => m.id !== preset.id);
        else state.draft.members.push(saved ? camp.clone(saved) : camp.memberFromPreset(preset));
        bump();
    }

    // --- the member of the person's own making --------------------------------------------------

    // Every member of the person's own making is the boards' chickadee: the deer is the camp
    // leader's face in the sidebar, and the other faces belong to the ready-made members.
    function freshOwn() {
        return { face: "bird", jobs: [], tools: {}, picked: {}, said: null };
    }

    function saidText() {
        return ownDoesEditor.Text().trim();
    }

    // The own member's name as it is shown and saved. The field holds at most NAME_MAX characters.
    function ownName() {
        return Array.from(ownNameEditor.Text().trim().replace(/\s+/g, " ")).slice(0, NAME_MAX).join("");
    }

    // The example whose words are in the text area, or null.
    function exampleFor(said) {
        return EXAMPLES.find((e) => e.text === said) || null;
    }

    function useExample(example) {
        ownDoesEditor.SetText(example.text);
        bump();
    }

    // What the member is called on its card: the example's role, or the words' first few.
    function roleFor(said) {
        const example = exampleFor(said);
        if (example) return example.role;
        if (!said) return "Any job";
        // A time at the start ("Every Monday morning,") says when, not what, so the role skips it.
        const what = said.replace(LEADING_WHEN, "").replace(/[.!?]+$/, "") || said;
        const words = what.split(/\s+/);
        let role = "";
        for (const word of words) {
            if ((role ? `${role} ${word}` : word).length > 24) break;
            role = role ? `${role} ${word}` : word;
        }
        // Nor does it end on a small word ("List the bills due this").
        role = role.replace(TRAILING_SMALL, "");
        return role ? role.charAt(0).toUpperCase() + role.slice(1) : camp.titleFrom(said);
    }

    // The jobs step's list starts from the words: its first job is what they say, and an example
    // brings its other jobs, off. Made again only when the words changed.
    function firstJob() {
        const said = saidText();
        if (!state.own || state.own.said === said) return;
        const example = exampleFor(said);
        const made = camp.customJob("job-1", said, "");
        if (example) Object.assign(made, { title: example.title, line: example.line });
        const extra = state.own.jobs.filter((j) => j.added);
        const offered = example ? example.jobs.map((j) => Object.assign(camp.customJob(j.id, j.line, j.schedule), { title: j.title, on: false })) : [];
        state.own.jobs = [made].concat(offered, extra);
        state.own.said = said;
    }

    function toggleJob(id) {
        const theJob = state.own && state.own.jobs.find((j) => j.id === id);
        if (!theJob || !camp.scheduleOf(theJob.schedule)) return;
        theJob.on = !theJob.on;
        bump();
    }

    // A time picked for a job. A job that had none is switched on with it.
    function setJobSchedule(id, schedule) {
        const theJob = state.own && state.own.jobs.find((j) => j.id === id);
        if (!theJob || !camp.scheduleOf(schedule)) return;
        if (!camp.scheduleOf(theJob.schedule)) theJob.on = true;
        theJob.schedule = schedule;
        bump();
    }

    // "Add job": a job from the words in the field, with the time its words say, or none and off.
    function addJob() {
        const said = jobEditor.Text().trim();
        if (!state.own || !said) return;
        const made = camp.customJob(camp.nextId("job-", state.own.jobs.map((j) => j.id)), said, "");
        made.added = true;
        state.own.jobs.push(made);
        jobEditor.SetText("");
        bump();
    }

    // --- tools ----------------------------------------------------------------------------------

    // Reads what is installed: the MCP servers and the plugins the app's server has. The server
    // loads its plugins and connects its MCP servers after it starts, so the lists are read again
    // each time it says they changed while the flow is open (see the end of install).
    async function loadTools() {
        if (env.forcedScreen) return;
        if (toolsRead !== "idle") {
            toolsRead = "again";
            return;
        }
        toolsRead = "reading";
        const dir = (readTeam().members.find((m) => m.dir) || {}).dir || "";
        const lists = await Promise.all([camp.listToolsAsync(Server, dir), camp.listPluginsAsync(Server, dir)]);
        const again = toolsRead === "again";
        toolsRead = "idle";
        if (disposed || state.phase === "closed") return;
        state.tools = !lists[0] && !lists[1]
            ? { error: true }
            : { mcp: lists[0] || [], plugins: lists[1] || [], partial: !lists[0] || !lists[1] };
        if (state.phase === "tools") pickNamedTools();
        bump();
        if (again) loadTools();
    }

    // Every tool installed, as the tools step lists it: { key, kind, name, title, group }.
    // `group`: smores | opencode | mcp.
    function installed() {
        return filterAndEnrichTools(state.tools);
    }

    // The installed tools the words name, by their name or title.
    function namedTools(said) {
        const words = ` ${String(said || "").toLowerCase()} `;
        return installed().filter((t) => [t.title, t.name].some((n) => {
            const name = String(n || "").toLowerCase().trim();
            return name.length >= 3 && words.indexOf(name) >= 0;
        }));
    }

    // On reaching the tools step, the tools the words name are switched on, except one the person
    // switched themselves.
    function pickNamedTools() {
        if (!state.own) return;
        for (const t of namedTools(saidText())) {
            if (!state.own.picked[t.key]) state.own.tools[t.key] = true;
        }
    }

    function toggleTool(key) {
        if (!state.own) return;
        state.own.tools[key] = !state.own.tools[key];
        state.own.picked[key] = true;
        bump();
    }

    function setFilter(id) {
        state.filter = id;
        bump();
    }

    function say(line) {
        state.notice = line || "";
        bump();
    }

    // --- saving -----------------------------------------------------------------------------------

    // The team the flow saves: the draft, and on the tools step the member of the person's own.
    function nextTeam() {
        const team = camp.clone(state.draft);
        if (state.phase !== "tools") return team;
        const name = ownName();
        const said = saidText();
        if (!name || !said) return null;
        firstJob();
        const example = exampleFor(said);
        const tools = installed().filter((t) => state.own.tools[t.key]).map((t) => ({ kind: t.kind, name: t.title || t.name }));
        // A job whose time was changed from the one its words say is saved without those words
        // (camp.timedJob). The member's own words go the same way as its first job's.
        const jobs = state.own.jobs.map((j) => {
            const copy = camp.timedJob(camp.clone(j));
            delete copy.added;
            return copy;
        });
        team.members.push(camp.customMember(team, {
            name,
            face: state.own.face,
            role: roleFor(said),
            does: camp.wordsFor(said, (jobs.find((j) => j.id === "job-1") || {}).schedule),
            jobs,
            tools,
        }));
        return team;
    }

    // What makes two teams the same to save: who is on them.
    function lineUp(team) {
        return team.members.map((m) => m.id).join(",");
    }

    // The team step's Done and the tools step's Add: makes the new members' folders, agents,
    // sessions and jobs, stores the team and opens the newest member's session.
    async function finish() {
        if (state.phase !== "team" && state.phase !== "tools") return;
        const team = nextTeam();
        if (!team) return;
        const before = readTeam();
        if (lineUp(team) === lineUp(before)) {
            close();
            return;
        }
        const added = team.members.filter((m) => !before.members.some((b) => b.id === m.id));
        move("save");
        const result = await camp.withTurn(Store, async () => {
            if (disposed) return null;
            const previous = readTeam();
            const scope = liveRoster.scope();
            pending.Set({ members: added.map((m) => ({ id: m.id, sessionId: camp.fixedSessionId(m) })) });
            // The saved team may have a session or a job this draft doesn't know of, made in another window
            // or before a member was taken off and put back. Those are used again, never made twice.
            for (const member of team.members) {
                const saved = previous.members.find((m) => m.id === member.id);
                if (!saved) continue;
                if (!member.sessionId) member.sessionId = saved.sessionId || "";
                if (!member.dir) member.dir = saved.dir || "";
                for (const theJob of member.jobs) {
                    const savedJob = (saved.jobs || []).find((j) => j.id === theJob.id);
                    if (savedJob && !theJob.automationId) theJob.automationId = savedJob.automationId || "";
                }
            }
            const applied = await camp.applyAsync({ Server, Process, I18n: env.I18n, previous, scope, model: composerModel(), cannotRun: env.cannotRun }, Object.assign({}, team, { stage: "done" }));
            if (disposed || !applied.ok) return applied;
            if (!liveRoster.isCurrent(scope)) return { ok: false, error: "The camp changed during setup, try again" };
            const made = added.map((m) => /^own-(\d+)$/.exec(m.id)).filter(Boolean).map((m) => Number(m[1]));
            applied.team.stage = "done";
            applied.team.ownMade = Math.max(Number(previous.ownMade) || 0, ...made);
            if (!liveRoster.save(applied.team)) return { ok: false, error: "The camp changed during setup, try again" };
            pending.Set(null);
            owners.mark(applied.team);
            return applied;
        });
        if (!result || disposed) return;
        if (!result.ok) {
            state.error = result.error;
            move("failed");
            // Left while it saved: nothing shows the error, so what was made is taken back.
            if (state.away) {
                move("cancel");
                dropDraft();
                task.spawn(forgetPending);
            }
            return;
        }
        const shown = !state.away;
        move("saved");
        dropDraft();
        const newest = added.length ? result.team.members.find((m) => m.id === added[added.length - 1].id) : null;
        if (!newest || !newest.sessionId) {
            if (shown && page) page.close();
            return;
        }
        // Marked again straight after the save and before its session opens, so the session never
        // shows as a plain one in the Sessions list.
        owners.mark(result.team);
        if (page) page.added(newest);
        if (shown) Tabs.Open({ sessionId: newest.sessionId });
    }

    // Takes back what a save that never finished made. Runs at the start and after a cancel.
    async function forgetPending() {
        const left = pending.Get();
        if (forgetting || env.forcedScreen || !left || !Array.isArray(left.members) || !left.members.length) return;
        forgetting = true;
        try {
            // The record is cleared in the same turn, so a save that starts next keeps its own.
            await camp.withTurn(Store, async () => {
                const now = pending.Get();
                if (!now || !Array.isArray(now.members) || !now.members.length) return;
                if ((await camp.forgetAsync({ Server, Process }, now.members, readTeam())) && !disposed) pending.Set(null);
            });
        } finally {
            forgetting = false;
        }
    }

    // --- the sidebar: the Camp block above the sessions --------------------------------------

    // camp_sidebar.js draws the whole section. Nothing is drawn here.
    ctx.AddSlot({
        id: "camp-team-sidebar",
        at: "sidebar.section",
        order: 1,
        render(view, props) {
            return env.drawSidebar(view, Object.assign({}, props, { team }));
        },
    });

    // A team member that goes from working to idle has something to read.
    if (Sessions && Sessions.Changed) {
        Sessions.Changed.Connect((session) => {
            if (!session) return;
            const member = readTeam().members.find((m) => m.sessionId === session.id);
            if (!member) return;
            const was = working[session.id];
            const asked = asking[session.id];
            working[session.id] = session.busy;
            asking[session.id] = waiting(session);
            if (!asked && waiting(session) && Notifications) {
                Notifications.Notify({
                    id: `camp-team-ask-${session.id}-${session.messagesVersion}`,
                    title: `${member.name} needs your answer`,
                    sessionId: session.id,
                });
            } else if (was && !session.busy && !waiting(session) && Notifications) {
                const failed = session.status === "error";
                Notifications.Notify({
                    id: `camp-team-${session.id}-${session.messagesVersion}`,
                    title: failed ? `${member.name} couldn’t finish a job` : `${member.name} has something for you`,
                    variant: failed ? "error" : "default",
                    sessionId: session.id,
                });
            }
            bump();
        });
    }

    owners.install(ctx);
    owners.mark(readTeam());
    // A team saved in another window is this window's team too.
    store.Changed.Connect(() => {
        owners.mark(readTeam());
        bump();
    });

    ctx.AddCommand({
        id: "camp-team",
        title: "S’more Camp: Set up your camp team",
        section: "general",
        slash: { name: "team", description: "Choose your camp team and their jobs" },
        run() {
            open("team");
        },
    });

    // A save the app quit in the middle of is taken back once the app's server answers. Just after
    // the window opens the settings file can be busy, so a take-back that fails is tried twice more.
    // While the flow is open, what is installed is read again when the server's plugins or MCP
    // servers change.
    if (!env.forcedScreen) {
        for (const kind of ["plugin.updated", "mcp.status.changed"]) {
            Server.OnEvent(kind).Connect(() => {
                if (!disposed && state.phase !== "closed" && state.phase !== "saving") loadTools();
            });
        }
        task.spawn(async () => {
            for (let tries = 0; tries < 3 && !disposed && pending.Get(); tries += 1) {
                if (tries) await task.wait(5);
                for (let i = 0; i < 40 && !disposed && !(Server && Server.IsLive()); i += 1) await task.wait(0.5);
                if (!disposed) await forgetPending();
            }
        });
    }

    // A member made while the composer sat on a model that needs an account fails every job. Each
    // session on a model known not to run moves to one that does.
    let repairing = false;
    async function repairModels() {
        const model = composerModel();
        if (repairing || !model || env.cannotRun(model.providerID, model.id)) return;
        // One pass at a time, so a session is not switched twice.
        repairing = true;
        try {
            for (const member of readTeam().members) {
                if (disposed) return;
                if (member.sessionId) await camp.repairModelAsync(Server, member.sessionId, model, env.cannotRun);
            }
        } finally {
            repairing = false;
        }
    }

    // "Run now" on a job: `item` is one of camp_team.js's firstUp answers.
    async function runNow(item) {
        const ran = await camp.runJobNowAsync(Server, item.job);
        if (!ran) {
            Toast.Error("Couldn’t run that job", "Try again in a moment");
            return;
        }
        Tabs.Open({ sessionId: item.member.sessionId });
    }

    // The camp team, for the modules that draw it.
    const team = {
        // The flow's state (see `state` above). `state.phase` is closed, team, own, jobs, tools or
        // saving. Call `bump()` after changing it.
        state,
        // The saved team, normalized: { stage, members, ownMade }.
        read: readTeam,
        roster: liveRoster,
        register: camp.register,
        runRoutineAsync: camp.runRoutineAsync,
        // Fires when the flow's state or the saved team changes: put `changed.Version()` in a memo's version.
        changed,
        bump,
        editors: { name: nameEditor, ownName: ownNameEditor, ownDoes: ownDoesEditor, job: jobEditor, tool: toolEditor },
        // The flow: opens at "team" or "own", closes without saving, moves between steps.
        open,
        close,
        left,
        go,
        next,
        back,
        // Saves: the team step's Done and the tools step's Add.
        finish,
        togglePreset,
        examples: EXAMPLES,
        exampleFor,
        useExample,
        roleFor,
        ownName,
        toggleJob,
        setJobSchedule,
        addJob,
        loadTools,
        installed,
        namedTools,
        toggleTool,
        setFilter,
        say,
        // view_add.js's page: `{ open(), close(), added(member) }`. `added` runs after a save, with
        // the newest member, before its session opens.
        attachPage(hooks) {
            page = hooks;
        },
        runNow,
        // A member's face as a node, and whether its session stopped to ask the user something.
        face,
        waiting,
        repairModels,
    };
    return team;
}

module.exports = { install, flowStep, clampOwnName, NAME_MAX, filterAndEnrichTools };

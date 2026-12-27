// The camp team: team members that do jobs on a schedule without being asked.
//
// A team member is an OpenCode agent (`camp-team-<id>` in the global config), a folder of its own, one
// session it reports in, and one server automation per job that prompts that session on a cron.
// This file holds the presets, the shape of the saved team and what gets written to the server.
// `addReadyTeam(camp)` gives a profile with no team the two members every new profile starts with.

const config = require("./config");
const migration = require("./migration");
const owners = require("./camp_owners");

const AGENT_PREFIX = "camp-team-";
const DEFAULT_TEAM = Object.freeze({ stage: "new", members: [] });

// When jobs run: the schedules the set-up offers, and reading one from someone's words.
const when = require("./camp_when");

const RULES = [
    "You run scheduled jobs in this session and report here, in this folder.",
    "Use the tools you have. If a job needs a tool you do not have, such as email or calendar access, say which one is missing in one line and stop.",
    "Write drafts for the user to read. Never send, post, pay, delete or change anything outside this folder unless the user tells you to in this session.",
    "Keep each report short, with what needs the user first.",
].join(" ");

// A ready-made member's job. Every one starts off and stays off until the person turns it on, so
// nothing that calls a model starts by itself.
function job(id, title, line, choices, prompt) {
    return { id, title, line, on: false, choices, schedule: choices[0], prompt };
}

// The ready-made members, in the order the board draws their cards (`DesktopAddMember`). The board
// says Hoot books flights; a member only writes drafts, and its instructions say so.
const PRESETS = [
    {
        id: "scout",
        name: "Scout",
        face: "fox",
        role: "Assistant",
        line: "Summarizes notes and drafts replies",
        says: "Your brief will be ready at 7:30",
        does: "You are the user’s assistant. Summarize notes and draft replies from what the user shares. Only read email, calendar events or Drive files when the relevant tools are connected. Only send an email when the user explicitly asks. Never retry an uncertain send or use a different tool to bypass review.",
        jobs: [
            job("brief", "Morning brief", "What needs you today, from your inbox and calendar", ["wd-0730", "d-0730", "wd-0900"],
                "Morning brief. From my inbox and calendar, list what needs me today: meetings with their times, messages waiting on a reply, and deadlines. Put the most urgent first and keep it to one screen."),
            job("replies", "Reply drafts", "Answers written for you to read and send", ["twice", "hourly", "wd-0900"],
                "Reply drafts. Find the emails that are waiting on an answer from me. Write a short draft reply to each for me to read. Do not send anything."),
            job("meetings", "Meeting notes", "Who you’re meeting and what was said last time", ["wd-0800", "d-1800", "d-0730"],
                "Meeting notes. For each meeting on my calendar in the next day, say who I am meeting and what was said or agreed last time, from my email and notes."),
        ],
    },
    {
        id: "hoot",
        name: "Hoot",
        face: "owl",
        role: "Planner",
        line: "Searches online, plans trips and books flights",
        says: "Tell me where and when, I’ll plan the rest",
        does: "You are the user’s planner. You search online and plan trips, with flights, places to stay and what to do, and write each plan in this folder for the user to read. You never book or pay for anything.",
        jobs: [
            job("trip", "Trip plan", "Flights, a place to stay and what to do, for each trip you list", ["mon-0800", "fri-1600", "d-0800"],
                "Trip plan. For each trip in trips.md in this folder, search online and write a plan with flight options, places to stay and what to do each day, with links and prices. Do not book or pay for anything. If trips.md is missing, ask me where I am going and when."),
            job("fares", "Fare watch", "Tells you when a flight you are watching changes price", ["d-0900", "hourly"],
                "Fare watch. Check the flights listed in watch.md in this folder and tell me which prices changed since the last check, with links. Do not book anything."),
            job("week", "Week ahead", "The travel and plans coming up this week", ["sun-1800", "mon-0800"],
                "Week ahead. From trips.md in this folder, and my calendar if you can read it, list the travel and plans coming up this week and what is still open."),
        ],
    },
    {
        id: "penny",
        name: "Penny",
        face: "beaver",
        role: "Books",
        line: "Files receipts and chases late invoices",
        says: "Send me the receipts, I’ll keep the books tidy",
        does: "You keep the user’s books. You file receipts from the receipts folder here into receipts.csv and draft reminders for late invoices.",
        jobs: [
            job("receipts", "File receipts", "Names each receipt and gives it a category", ["d-1800", "fri-0900", "hourly"],
                "File receipts. Look in the receipts folder here, and in my inbox if you can read it, for new receipts. Give each a clear name with the date, the seller and the amount, and add a line with a category to receipts.csv."),
            job("invoices", "Late invoices", "A polite nudge drafted for each overdue invoice", ["fri-0900", "mon-0900", "d-0900"],
                "Late invoices. List the invoices that are overdue and write a polite reminder for each, for me to read and send."),
            job("month", "Month summary", "Money in and money out for the month", ["first-0900", "fri-1600"],
                "Month summary. Add up money in and money out for last month from receipts.csv and my invoices, by category."),
        ],
    },
];

// Optional teammates register their preset and behavior here before setup opens.
// setup(env, member) returns { ok, error?, capabilities? } before any jobs are enabled.
// routine(env, member, job) is an explicit local routine entry point, never a timer.
const extensions = Object.create(null);
function register(extension) {
    const preset = extension && extension.preset;
    if (!preset || !/^[a-z][a-z0-9-]*$/.test(preset.id) || !preset.name || !Array.isArray(preset.jobs)) {
        throw new Error("A teammate needs a stable preset id, name and jobs");
    }
    if (extension.setup && typeof extension.setup !== "function") throw new Error("Invalid teammate setup");
    if (extension.routine && typeof extension.routine !== "function") throw new Error("Invalid teammate routine");
    const old = PRESETS.findIndex((value) => value.id === preset.id);
    const saved = Object.freeze(clone(preset));
    if (old < 0) PRESETS.push(saved);
    else PRESETS[old] = saved;
    extensions[preset.id] = extension;
}
for (const preset of PRESETS.slice()) register({ preset });
register(require("./camp_rivet"));

async function runRoutineAsync(env, member, theJob) {
    const extension = extensions[member.preset];
    if (!extension || !extension.routine) return { ok: false, error: "No local routine is registered" };
    return extension.routine(env, member, theJob);
}

// Who a new profile's team starts with: Scout the Assistant and Hoot the Planner.
const READY_TEAM = Object.freeze(["scout", "hoot"]);

// The face of a member of the person's own making. The deer is the camp leader's.
const OWN_FACES = Object.freeze([{ face: "bird", label: "Chickadee" }]);

const OWN_EXAMPLES = Object.freeze(["Write a weekly update", "Watch competitor prices", "Remember birthdays"]);

function clone(value) {
    return JSON.parse(JSON.stringify(value));
}

function presetById(id) {
    return PRESETS.find((p) => p.id === id) || null;
}

function memberFromPreset(preset) {
    return {
        id: preset.id,
        preset: preset.id,
        name: preset.name,
        face: preset.face,
        role: preset.role,
        line: preset.line,
        does: preset.does,
        dir: "",
        sessionId: "",
        jobs: clone(preset.jobs).map((j) => Object.assign(j, { automationId: "" })),
    };
}

// A short title for a job someone described: the whole sentence when it is short, else its first words.
function titleFrom(text) {
    const said = String(text || "").trim().replace(/\s+/g, " ").replace(/[.!?]+$/, "");
    if (said.length <= 44) return said;
    const cut = said.slice(0, 41);
    const at = cut.lastIndexOf(" ");
    return `${(at > 20 ? cut.slice(0, at) : cut).replace(/[,;:]+$/, "")}…`;
}

// A job someone described. Its time is the schedule given, else the one its words say. A job
// whose words say no time has none: it stays off until the person picks one.
function customJob(id, text, schedule) {
    const said = String(text || "").trim();
    const time = when.scheduleOf(schedule) ? schedule : when.parseWhen(said);
    return {
        id,
        title: titleFrom(said) || "Job",
        line: said,
        on: Boolean(time),
        choices: (time && when.ANY_SCHEDULE.indexOf(time) < 0 ? [time] : []).concat(when.ANY_SCHEDULE),
        schedule: time,
        prompt: said,
        automationId: "",
    };
}

function nextId(prefix, taken) {
    let n = 1;
    while (taken.indexOf(`${prefix}${n}`) >= 0) n += 1;
    return `${prefix}${n}`;
}

// The id the next member of the person's own making takes. `team.ownMade` counts the ones saved,
// so a member taken off never gives its id (and so its session, see fixedSessionId) to a new one,
// while a save the app quit in the middle of gives the same id to the next try, which then takes
// over what that save had made instead of making it twice.
function ownId(team) {
    const had = (team.members || []).map((m) => /^own-(\d+)$/.exec(m.id)).filter(Boolean).map((m) => Number(m[1]));
    return `own-${Math.max(Number(team.ownMade) || 0, ...had) + 1}`;
}

// A member of the person's own making. `spec`: { name, face, role, does, schedule, jobs, tools }.
// `jobs` (made with customJob) wins over `schedule`, which gives the one job `does` describes.
// `tools`, the plugins and MCP servers switched on for this member alone, goes into its
// instructions (see systemPrompt) and nowhere else.
// A job as it reads at its own time: a time its words name that is no longer its own is taken out
// of its title, line and prompt, so a job made from "Every evening at 7, sum up the day" and moved
// to Mondays at 9 reads "Sum up the day" and never runs with two times. A copy.
function timedJob(theJob) {
    const line = when.wordsFor(theJob.line, theJob.schedule);
    const title = theJob.title === titleFrom(theJob.line) ? titleFrom(line) : when.wordsFor(theJob.title, theJob.schedule);
    return Object.assign({}, theJob, { title, line, prompt: when.wordsFor(theJob.prompt, theJob.schedule) });
}

function customMember(team, spec) {
    const id = ownId(team);
    const said = String(spec.does || "").trim();
    const member = {
        id,
        preset: "",
        name: String(spec.name || "").trim(),
        face: spec.face || OWN_FACES[0].face,
        role: String(spec.role || "").trim() || "Your own",
        line: said,
        does: said,
        dir: "",
        sessionId: "",
        jobs: Array.isArray(spec.jobs) && spec.jobs.length ? clone(spec.jobs) : [customJob("job-1", said, spec.schedule)],
    };
    if (Array.isArray(spec.tools)) member.tools = spec.tools.map((t) => ({ kind: t.kind === "plugin" ? "plugin" : "mcp", name: String(t.name) }));
    return member;
}

function normalize(raw) {
    const team = Object.assign({}, DEFAULT_TEAM, raw || {});
    team.members = Array.isArray(team.members) ? team.members.filter((m) => m && m.id) : [];
    return team;
}

function scopeId(scope) {
    let a = 2166136261;
    let b = 5381;
    for (const char of String(scope || "")) {
        a = Math.imul(a ^ char.charCodeAt(0), 16777619);
        b = Math.imul(b, 33) ^ char.charCodeAt(0);
    }
    return (a >>> 0).toString(16) + (b >>> 0).toString(16);
}

function agentId(member) {
    return `${AGENT_PREFIX}${member.scope ? `${scopeId(member.scope)}-` : ""}${member.id}`;
}

// A member made with tools switched on for it alone is told to use those and no other: the app
// cannot hold one session to some of the plugins and MCP servers, so its instructions say so.
function systemPrompt(member) {
    // What a person typed may end without a full stop; the rules after it start a new sentence.
    const does = String(member.does || "").trim().replace(/([^.!?])$/, "$1.");
    const inspection = member.preset === "rivet"
        ? " For a read-only investigation without local tools, explain that a chat cannot grant file access. In Mac staging, the user can open Local engineering, choose Inspect repository and share committed excerpts with this task. Use any supplied snapshot as evidence without requesting shell access."
        : "";
    const said = `You are ${member.name}, a team member in S’more Camp. ${does} ${RULES}${inspection}`;
    if (!Array.isArray(member.tools)) return said;
    const names = member.tools.map((t) => t.name).filter(Boolean);
    return names.length
        ? `${said} Of the plugins and MCP servers, use only these: ${names.join(", ")}. Do not use any other plugin or MCP server.`
        : `${said} Do not use any plugin or MCP server.`;
}

function activeJobs(member) {
    return (member.jobs || []).filter((j) => j.on);
}

// The next few runs across the team, soonest first, for the last step: [{ member, job, at }].
function firstUp(team, now, count) {
    const rows = [];
    for (const member of team.members) {
        for (const theJob of activeJobs(member)) {
            const schedule = when.scheduleOf(theJob.schedule);
            const at = when.nextRun(schedule && schedule.cron, now);
            if (at) rows.push({ member, job: theJob, at });
        }
    }
    rows.sort((a, b) => a.at - b.at);
    return rows.slice(0, count);
}

const PY_SYNC_AGENTS = `
agents = data.setdefault("agents", {})
keep = set()
for m in payload["members"]:
    key = m["agentId"]
    keep.add(key)
    agents.setdefault(key, {}).update({"mode": "primary", "description": m["description"], "system": m["system"]})
for key in payload["remove"]:
    if key not in keep: agents.pop(key, None)
`;

const PY_FOLDERS = `
import json, os, re, sys

req = json.loads(sys.stdin.read())
home = os.environ.get("SMORE_OPENWORK_MIGRATION_HOME") or os.environ.get("RUNE_DIRS_ROOT") or os.path.expanduser("~")
# One root a profile. A team that has a folder keeps that folder's root. A team with none goes under
# the folder set-up makes for the person ("made"), and under Documents/Camp when that could not be read.
had = [os.path.dirname(m["dir"]) for m in req["members"] if m.get("dir")]
made = req.get("made") or ""
if had: root = had[0]
elif os.path.isabs(made): root = os.path.join(made, "Team")
else: root = os.path.join(home, "Documents", "Camp", "Team")
dirs = {}
used = set(m["dir"] for m in req["members"] if m.get("dir"))
for m in req["members"]:
    folder = m.get("dir")
    if not folder:
        base = os.path.join(root, re.sub(r"[^A-Za-z0-9 _-]", "", m["name"]).strip() or m["id"])
        folder, n = base, 2
        while folder in used:
            folder = base + " " + str(n)
            n += 1
    used.add(folder)
    os.makedirs(folder, exist_ok=True)
    dirs[m["id"]] = folder
os.makedirs(root, exist_ok=True)
print(json.dumps({"ok": True, "root": root, "dirs": dirs}))
`;

// Makes the team's root and a folder for each member that has none, and answers { ok, root, dirs }.
// A team with no folder yet goes under the folder set-up makes for the person, which migration.js
// names. The stored work folder is not used: it can be a project the person picked or cloned, and
// a team does not belong inside one.
async function foldersAsync(Process, members) {
    const failure = { ok: false };
    if (!Process || typeof Process.RunAsync !== "function") return failure;
    try {
        const prep = members.some((m) => m.dir) ? null : await migration.prepareWorkspaceFolderAsync(Process, { mode: "new" });
        const out = await Process.RunAsync({
            program: "openwork-python",
            args: ["-I", "-c", PY_FOLDERS],
            stdin: JSON.stringify({ made: prep && prep.ok && prep.path ? String(prep.path) : "", members: members.map((m) => ({ id: m.id, name: m.name, dir: m.dir || "" })) }),
            timeout: 30,
        });
        if (!out || !out.stdout) return failure;
        const result = JSON.parse(out.stdout.trim());
        return result.ok === true ? result : failure;
    } catch (_err) {
        return failure;
    }
}

function good(res) {
    return Boolean(res && res.ok);
}

// What PY_SYNC_AGENTS is given: one agent a member, and every other team agent taken out.
function agentsPayload(team, previous) {
    return {
        remove: normalize(previous).members.map(agentId),
        members: team.members.map((m) => ({ agentId: agentId(m), description: `${m.name}, ${m.role}: ${m.line}`.slice(0, 240), system: systemPrompt(m) })),
    };
}

const AUTOMATIONS = "/api/experimental/automation";

// Makes the saved team true on the server: agents, folders, one session a member, one automation a job
// that is on. Returns { ok, team, error } with the ids it was given filled into `team`.
// `env`: { Server, Process, I18n, previous (the team saved before), model, cannotRun }. `error` is
// in the person's language, from the catalog's `add.error.*` (I18n is the window's service).
// Call it inside `withTurn`, so two saves never run at once.
async function applyAsync(env, input) {
    const team = clone(normalize(input));
    if (env.scope) {
        team.rosterScope = env.scope;
        for (const member of team.members) member.scope = env.scope;
    }
    const Server = env.Server;
    if (!Server || typeof Server.RequestAsync !== "function" || !Server.IsLive()) {
        return { ok: false, team, error: sayError(env, "server") };
    }

    const folders = await foldersAsync(env.Process, team.members);
    if (!folders.ok) return { ok: false, team, error: sayError(env, "folder") };
    for (const member of team.members) member.dir = folders.dirs[member.id] || member.dir;

    const saved = await config.write(env.Process, PY_SYNC_AGENTS, agentsPayload(team, env.previous));
    if (!saved.ok) return { ok: false, team, error: saved.error };

    // Each member has a folder of its own, which the server opens cold, so they are set up side by side.
    const errors = await Promise.all(team.members.map((member) => syncMemberAsync(env, member)));

    // Whatever the previous team had that this one doesn't: stop its jobs and put its session away.
    // This runs even when a member couldn't be set up, so a job that was dropped never keeps running.
    for (const old of normalize(env.previous).members) {
        const now = team.members.find((m) => m.id === old.id);
        for (const oldJob of old.jobs || []) {
            const kept = now && now.jobs.find((j) => j.automationId && j.automationId === oldJob.automationId);
            if (oldJob.automationId && !kept) await Server.RequestAsync("DELETE", `${AUTOMATIONS}/${Server.EncodeUri(oldJob.automationId)}`);
        }
        if (old.sessionId && (!now || now.sessionId !== old.sessionId)) {
            await Server.RequestAsync("PATCH", `/api/session/${Server.EncodeUri(old.sessionId)}`, { archived: true });
        }
    }
    Server.Invalidate("/api/agent");
    Server.Invalidate(AUTOMATIONS);
    const failed = errors.find(Boolean);
    if (failed) return { ok: false, team, error: failed };
    return { ok: true, team, root: folders.root };
}

// A save's error from the catalog (`add.error.<name>` in locales/en.json).
function sayError(env, name, args) {
    return env.I18n ? env.I18n.T(`add.error.${name}`, args) : `add.error.${name}`;
}

// One member's session and jobs. Returns what went wrong in words, or "".
async function syncMemberAsync(env, member) {
    const Server = env.Server;
    const model = env.model;
    let needsBinding = true;
    member.ready = false;
    // A new member's session id is known before the session exists, so whoever saves it first (the
    // flow or addReadyTeam, in any window) makes the session and the rest find it, and a save the
    // app quit in the middle of is taken over by the next one.
    const fixed = fixedSessionId(member);
    const assumed = Boolean(fixed) && !member.sessionId;
    if (assumed) member.sessionId = fixed;
    const named = member.sessionId === fixed ? fixed : "";
    if (member.sessionId) {
        // A plain request answers every refusal as status 0. A timed one keeps the 404 of a session that isn't there.
        const have = await Server.RequestAsync("GET", `/api/session/${Server.EncodeUri(member.sessionId)}`, null, { timeout: 15 });
        if (have && have.status === 404) member.sessionId = "";
        else if (!good(have)) {
            // An id nobody confirmed is not kept.
            if (assumed) member.sessionId = "";
            // No answer at all is the server being away, which is no fault of this member's.
            if (!have || !have.status) return sayError(env, "unreachable");
            return sayError(env, "session", { name: member.name });
        } else {
            const path = `/api/session/${Server.EncodeUri(member.sessionId)}`;
            needsBinding = !have.json || !have.json.data || have.json.data.agent !== agentId(member);
            await Server.RequestAsync("PATCH", path, { title: member.name, archived: false }, { timeout: 15 });
            const current = have.json && have.json.data ? have.json.data.model : null;
            if (model && (!current || env.cannotRun(current.providerID, current.id))) await Server.RequestAsync("POST", `${path}/model`, { model });
            await adoptJobsAsync(Server, member);
        }
    }
    if (!member.sessionId) {
        const made = await createSessionAsync(Server, member, model, named);
        if (!made) return sayError(env, "start", { name: member.name });
        member.sessionId = made;
        for (const theJob of member.jobs) theJob.automationId = "";
    }
    // Creation with a fixed id may return an older session unchanged. Repair the
    // binding through switchAgent before declaring the member ready or syncing jobs.
    if (needsBinding) {
        const bound = await Server.RequestAsync("POST", `/api/session/${Server.EncodeUri(member.sessionId)}/agent`, { agent: agentId(member) }, { directory: member.dir, timeout: 15 });
        if (!good(bound)) return sayError(env, "session", { name: member.name });
    }
    const extension = extensions[member.preset];
    if (extension && extension.setup) {
        let result;
        try {
            result = await extension.setup(env, member);
        } catch (_err) {
            return `Couldn’t finish setting up ${member.name}`;
        }
        if (!result || !result.ok) return result && result.error || `Finish setting up ${member.name}`;
        member.capabilities = Array.isArray(result.capabilities) ? clone(result.capabilities) : [];
    }
    member.ready = true;
    for (const theJob of member.jobs) {
        const error = await syncJobAsync(env, member, theJob);
        if (error) return error;
    }
    return "";
}

// Moves one session off a model that is known not to run.
async function repairModelAsync(Server, sessionId, model, cannotRun) {
    const path = `/api/session/${Server.EncodeUri(sessionId)}`;
    const have = await Server.RequestAsync("GET", path, null, { timeout: 15 });
    const current = good(have) && have.json && have.json.data ? have.json.data.model : null;
    if (current && cannotRun(current.providerID, current.id)) await Server.RequestAsync("POST", `${path}/model`, { model });
}

// The agent was written to the config file a moment ago and a new folder loads it late. The session only
// keeps the agent's name, so a short wait is enough: the agent is there long before a job first runs.
// With `id` the server makes the session under that id, or answers the one that already has it, so
// asking twice never makes two.
async function createSessionAsync(Server, member, model, id) {
    for (let i = 0; i < 6; i += 1) {
        const agent = await Server.RequestAsync("GET", `/api/agent/${Server.EncodeUri(agentId(member))}`, null, { directory: member.dir, timeout: 5 });
        if (good(agent)) break;
        await task.wait(0.3);
    }
    const made = await Server.RequestAsync("POST", "/api/session", Object.assign(id ? { id } : {}, {
        title: member.name,
        agent: agentId(member),
        location: { directory: member.dir },
        metadata: { campTeam: member.id },
    }));
    const madeId = good(made) && made.json && made.json.data ? made.json.data.id : "";
    // A session with no model of its own runs on the server's first model, which may be one that isn't
    // connected. The member takes the model the user's own sessions run on.
    if (madeId && model) await Server.RequestAsync("POST", `/api/session/${Server.EncodeUri(madeId)}/model`, { model });
    return madeId;
}

async function syncJobAsync(env, member, theJob) {
    const Server = env.Server;
    const schedule = when.scheduleOf(theJob.schedule);
    const failed = sayError(env, "job", { name: member.name, title: theJob.title });
    // A job with no time yet is off and has nothing on the server to keep; one that had an
    // automation pauses it.
    if (!schedule) {
        if (theJob.on) return sayError(env, "noTime", { name: member.name, title: theJob.title });
        if (!theJob.automationId) return "";
        const paused = await Server.RequestAsync("POST", `${AUTOMATIONS}/${Server.EncodeUri(theJob.automationId)}/pause`, null, { timeout: 15 });
        if (paused && paused.status === 404) theJob.automationId = "";
        return good(paused) || !theJob.automationId ? "" : failed;
    }
    const body = {
        name: jobName(member, theJob),
        trigger: { type: "cron", cron: schedule.cron },
        action: { type: "prompt", prompt: theJob.prompt, to: { session: member.sessionId } },
    };
    if (theJob.automationId) {
        const path = `${AUTOMATIONS}/${Server.EncodeUri(theJob.automationId)}`;
        // Timed, so the 404 of an automation that is gone is not read as status 0.
        const patched = await Server.RequestAsync("PATCH", path, body, { timeout: 15 });
        if (patched && patched.status === 404) theJob.automationId = "";
        else if (!good(patched)) return failed;
        else {
            const state = await Server.RequestAsync("POST", `${path}/${theJob.on ? "resume" : "pause"}`);
            return good(state) ? "" : failed;
        }
    }
    if (!theJob.on) return "";
    const made = await Server.RequestAsync("POST", AUTOMATIONS, Object.assign({ sessionID: member.sessionId }, body));
    if (!good(made) || !made.json || !made.json.data) return failed;
    theJob.automationId = made.json.data.id;
    return "";
}

function jobName(member, theJob) {
    return `${member.name}: ${theJob.title}`;
}

// The automations on a session, or null when the server did not answer.
async function sessionJobsAsync(Server, sessionId) {
    const list = await Server.RequestAsync("GET", AUTOMATIONS, null, { timeout: 15 });
    if (!good(list) || !list.json || !Array.isArray(list.json.data)) return null;
    return list.json.data.filter((a) => a && a.sessionID === sessionId);
}

// A job with no automation yet takes back the one a save the app quit in the middle of made for it
// on this session, by its name, so the job never runs twice.
async function adoptJobsAsync(Server, member) {
    if (member.jobs.every((j) => j.automationId || !j.on)) return;
    const there = (await sessionJobsAsync(Server, member.sessionId)) || [];
    const taken = new Set(member.jobs.map((j) => j.automationId).filter(Boolean));
    for (const theJob of member.jobs) {
        const found = theJob.automationId ? null : there.find((a) => !taken.has(a.id) && a.name === jobName(member, theJob));
        if (!found) continue;
        theJob.automationId = found.id;
        taken.add(found.id);
    }
}

// The id a new member's session takes: the same every time for the same member, so a second
// window, a second call or a start after a crash finds the session the first try made. A ready-made
// member is its preset's id; one of the person's own never shares its id (see ownId). Members saved
// before this kept the id they were given.
function fixedSessionId(member) {
    return member.preset === member.id || /^own-\d+$/.test(member.id) ? readySessionId(member.scope ? `${scopeId(member.scope)}_${member.id}` : member.id) : "";
}

function readySessionId(memberId) {
    return `ses_camp_team_${memberId}`;
}

// Scout or Hoot as the preset makes them, whoever adds them: addReadyTeam or the flow.
function readyMember(member) {
    return member.preset === member.id && READY_TEAM.indexOf(member.id) >= 0;
}

// Puts away the session of a ready-made member that `keep` (a team) does not have: one made by an
// add that failed, or by an add that lost to a team saved meanwhile. A later add takes it out again.
async function putAwayReadyAsync(Server, keep) {
    if (!Server || !Server.IsLive()) return;
    for (const id of READY_TEAM) {
        const sessionId = readySessionId(id);
        if (keep.members.some((m) => m.sessionId === sessionId)) continue;
        await Server.RequestAsync("PATCH", `/api/session/${Server.EncodeUri(sessionId)}`, { archived: true });
    }
}

// --- the team's turn ---------------------------------------------------------------------------
//
// One save of the team at a time, in every window: the flow's save and addReadyTeam both take the
// turn. It lives in the Store's memory, which every window shares, as one state:
//   { phase: "free" }
//   { phase: "held", since }    `since` is when it was taken; a turn held longer than TURN_MS was
//                               left by a window that closed, and the next taker has it
const TURN_MS = 120000;
const TURN_FREE = Object.freeze({ phase: "free" });

// Events: { type: "take", at } and { type: "give", since }. An event that does not apply answers
// the same state, which is how a taker sees it has to wait.
function turnStep(state, event) {
    if (event.type === "take" && (state.phase === "free" || event.at - state.since >= TURN_MS)) return { phase: "held", since: event.at };
    if (event.type === "give" && state.phase === "held" && state.since === event.since) return TURN_FREE;
    return state;
}

// Waits for the team's turn, runs `work` with it held and answers what `work` answers.
// `Store` is the window's Store service.
async function withTurn(Store, work) {
    const turn = Store.Memory("camp-team-turn", TURN_FREE);
    let held = null;
    // 400 half seconds outlast a turn left behind, so the wait ends with the turn.
    for (let i = 0; i < 400 && !held; i += 1) {
        const now = turn.Get() || TURN_FREE;
        const next = turnStep(now, { type: "take", at: Date.now() });
        if (next === now) await task.wait(0.5);
        else {
            turn.Set(next);
            held = next;
        }
    }
    try {
        return await work();
    } finally {
        // A turn that ran out and was taken by another window is that window's to give back.
        if (held) turn.Set(turnStep(turn.Get() || TURN_FREE, { type: "give", since: held.since }));
    }
}

// --- the ready-made team -------------------------------------------------------------------------
//
// This window's add, as one state and one step function:
//   { phase: "idle" }
//   { phase: "waiting", joined, away }   for the app's server to answer, then for the team's turn;
//                                        `away` once it gave no answer, so the log says so once
//   { phase: "adding", joined, failed }  making the team, with `failed` tries behind it
//   { phase: "resting", joined }         the tries failed and what they made is put away; the next
//                                        round starts after REST_S seconds
//   { phase: "closing", joined }         the team is stored
// `joined` is the promise a second call in this window is given.
// Just after the window opens the settings file can be busy for a moment, so a failed try gets two more.
const READY_TRIES = 3;
const REST_S = 30;
let ready = { phase: "idle" };

// Events: "start" (with `joined`), "away", "turn", "made", "failed", "rested" and "end".
function readyStep(state, event) {
    if (state.phase === "idle") return event.type === "start" ? { phase: "waiting", joined: event.joined, away: false } : state;
    if (event.type === "end") return { phase: "idle" };
    if (state.phase === "waiting" && event.type === "away") return { phase: "waiting", joined: state.joined, away: true };
    if (state.phase === "waiting" && event.type === "turn") return { phase: "adding", joined: state.joined, failed: 0 };
    if (state.phase === "adding" && event.type === "failed" && state.failed + 1 < READY_TRIES) {
        return { phase: "adding", joined: state.joined, failed: state.failed + 1 };
    }
    if (state.phase === "adding" && event.type === "failed") return { phase: "resting", joined: state.joined };
    if (state.phase === "adding" && event.type === "made") return { phase: "closing", joined: state.joined };
    if (state.phase === "resting" && event.type === "rested") return { phase: "waiting", joined: state.joined, away: false };
    return state;
}

// Adds Scout and Hoot to a team that has no members, with their folders and sessions, and sets the
// team's stage to done. `camp` is what every screen module's `draw` and `install` are given.
// It resolves to the stored team once the team is stored or one of these holds, which it leaves as
// they are: a team that has members, a team the person saved with nobody on it (stage done: they
// took everyone off), a profile whose set-up is not done yet (call it again once it is), and a
// forced screen. Until then it keeps trying, also while the app's server is slow to start or away
// for a while. Set-up's last steps wait for it, so a start after a window closed part-way asks
// again (view_models.js).
// It is safe to call twice, in two windows at once, while the flow saves and again after a
// failure: every step makes what is missing and nothing a second time. Every job starts off, so
// no automation is made and no model is called.
function addReadyTeam(camp) {
    if (ready.phase !== "idle") return ready.joined;
    const Store = camp.ctx.GetService("Store");
    const store = Store.Value("camp", DEFAULT_TEAM);
    let settle = null;
    const joined = new Promise((resolve) => {
        settle = resolve;
    });
    ready = readyStep(ready, { type: "start", joined });
    const end = () => {
        ready = readyStep(ready, { type: "end" });
        settle(normalize(store.Get()));
    };
    addReadyTeamAsync(camp, Store, store).then(end, (err) => {
        console.warn(`camp team: the ready-made team was not added: ${err && err.message ? err.message : err}`);
        end();
    });
    return joined;
}

async function addReadyTeamAsync(camp, Store, store) {
    const stored = () => camp.team && camp.team.roster ? camp.team.read() : normalize(store.Get());
    const settled = () => stored().members.length > 0 || stored().stage === "done";
    if (camp.forced || camp.readOnboarding().stage !== "done") return;
    const Server = camp.ctx.GetService("Server");
    while (!settled() && ready.phase !== "closing") {
        if (ready.phase === "resting") {
            await task.wait(REST_S);
            ready = readyStep(ready, { type: "rested" });
            continue;
        }
        // IsLive() only says the window works with a server rather than a fixture: the app's server
        // can still be starting, or be away for a while. The turn is taken once it answers.
        const answer = Server && Server.IsLive() ? await Server.RequestAsync("GET", "/api/session?limit=1", null, { timeout: 15 }) : null;
        if (!answer || !answer.ok) {
            if (!ready.away) console.warn("camp team: the ready-made team was not added yet: the app’s server isn’t answering, so it is tried again until it does");
            ready = readyStep(ready, { type: "away" });
            await task.wait(3);
            continue;
        }
        await withTurn(Store, async () => {
            // A team saved while this waited is the person's own choice and stays.
            if (settled()) return;
            ready = readyStep(ready, { type: "turn" });
            const team = { stage: "done", members: READY_TEAM.map((id) => memberFromPreset(presetById(id))) };
            const usable = camp.models.usable();
            const env = {
                Server,
                Process: camp.ctx.GetService("Process"),
                I18n: camp.ctx.GetService("I18n"),
                previous: stored(),
                scope: camp.team && camp.team.roster ? camp.team.roster.scope() : "",
                model: usable ? Object.assign({ id: usable.modelId, providerID: usable.providerId }, usable.variant ? { variant: usable.variant } : {}) : null,
                cannotRun: camp.models.cannotRun,
            };
            let result = null;
            while (ready.phase === "adding") {
                result = await applyAsync(env, team);
                ready = readyStep(ready, { type: result.ok ? "made" : "failed" });
                if (ready.phase === "adding") await task.wait(2);
            }
            owners.install(camp.ctx);
            owners.mark(result.team);
            if (result.ok && !settled()) {
                const completed = Object.assign({}, result.team, { stage: "done" });
                if (camp.team && camp.team.roster) camp.team.roster.save(completed);
                else store.Set(completed);
                return;
            }
            if (!result.ok) console.warn(`camp team: the ready-made team was not added yet, so it is tried again in ${REST_S} s: ${result.error}`);
            // Nothing of a team that was not stored stays in the sessions list, now or after a restart.
            await putAwayReadyAsync(Server, stored());
        });
    }
}

async function runJobNowAsync(Server, theJob) {
    if (!theJob.automationId) return false;
    return good(await Server.RequestAsync("POST", `${AUTOMATIONS}/${Server.EncodeUri(theJob.automationId)}/run`));
}

// The MCP servers the app's server knows, with whether each is connected: [{ name, title, status, error }].
async function listToolsAsync(Server, directory) {
    if (!Server || typeof Server.RequestAsync !== "function" || !Server.IsLive()) return null;
    const res = await Server.RequestAsync("GET", "/api/mcp", null, directory ? { directory } : undefined);
    if (!good(res) || !res.json || !Array.isArray(res.json.data)) return null;
    return res.json.data.map((s) => ({
        name: s.name,
        title: s.title || "",
        status: (s.status && s.status.status) || "",
        error: (s.status && s.status.error) || "",
    }));
}

// The plugins the app's server loaded, other than its own built-in ones:
// [{ name, title, version, local, failed }], or null when the server did not answer.
async function listPluginsAsync(Server, directory) {
    if (!Server || typeof Server.RequestAsync !== "function" || !Server.IsLive()) return null;
    const res = await Server.RequestAsync("GET", "/api/plugin", null, Object.assign({ timeout: 15 }, directory ? { directory } : {}));
    if (!good(res) || !res.json || !Array.isArray(res.json.data)) return null;
    // Only a plugin's server part can give a session a tool, so a plugin with none (one for the
    // terminal or the app's window only) is left out. One that failed to load stays, to say so.
    return res.json.data
        .filter((p) => p && p.source && (p.source.type === "package" || p.source.type === "local"))
        .filter((p) => (p.features && p.features.server) || (p.state && p.state.status === "failed"))
        .map((p) => {
            const spec = p.source.type === "package" ? String(p.source.target || "") : String(p.source.path || "");
            const name = String(p.id || spec);
            return {
                name,
                title: pluginTitle(p.source.type === "package" ? spec.replace(/(.)@[^@/]*$/, "$1") : spec.split(/[\\/]/).filter(Boolean).pop() || name),
                version: p.source.type === "package" ? String(p.source.version || "") : "",
                local: p.source.type === "local",
                failed: p.state && p.state.status === "failed" ? String(p.state.error || "") : "",
            };
        });
}

// "@scope/opencode-web-search" reads as "Web search".
function pluginTitle(spec) {
    const base = String(spec).split("/").pop().replace(/\.(m?js|ts)$/, "").replace(/^(opencode|smore|plugin)[-_]/i, "").replace(/[-_]plugin$/i, "");
    const words = base.replace(/[-_]+/g, " ").trim();
    return words ? words.charAt(0).toUpperCase() + words.slice(1) : String(spec);
}

// Takes away what a save that never finished made for members the stored team does not have:
// their jobs' automations are deleted, their sessions put away and their agents taken out of the
// settings. Their folders stay. `pending`: [{ id, sessionId }]. Answers true when it is all done.
// Call it inside `withTurn`.
async function forgetAsync(env, pending, team) {
    const Server = env.Server;
    if (!Server || typeof Server.RequestAsync !== "function" || !Server.IsLive()) return false;
    const gone = (pending || []).filter((p) => p && p.id && !team.members.some((m) => m.id === p.id));
    for (const p of gone.filter((g) => g.sessionId)) {
        const jobs = await sessionJobsAsync(Server, p.sessionId);
        if (!jobs) return false;
        for (const a of jobs) await Server.RequestAsync("DELETE", `${AUTOMATIONS}/${Server.EncodeUri(a.id)}`);
        await Server.RequestAsync("PATCH", `/api/session/${Server.EncodeUri(p.sessionId)}`, { archived: true }, { timeout: 15 });
    }
    if (!gone.length) return true;
    const saved = await config.write(env.Process, PY_SYNC_AGENTS, agentsPayload(team, { members: gone }));
    Server.Invalidate("/api/agent");
    Server.Invalidate(AUTOMATIONS);
    return Boolean(saved.ok);
}

module.exports = {
    AGENT_PREFIX,
    scopeId,
    register,
    runRoutineAsync,
    DEFAULT_TEAM,
    PRESETS,
    READY_TEAM,
    OWN_FACES,
    OWN_EXAMPLES,
    ANY_SCHEDULE: when.ANY_SCHEDULE,
    normalize,
    clone,
    presetById,
    memberFromPreset,
    customMember,
    customJob,
    titleFrom,
    nextId,
    ownId,
    scheduleOf: when.scheduleOf,
    parseWhen: when.parseWhen,
    scheduleLabel: when.scheduleLabel,
    scheduleOptions: when.scheduleOptions,
    wordsFor: when.wordsFor,
    timedJob,
    activeJobs,
    firstUp,
    nextRun: when.nextRun,
    whenLabel: when.whenLabel,
    agentId,
    systemPrompt,
    applyAsync,
    withTurn,
    addReadyTeam,
    foldersAsync,
    runJobNowAsync,
    repairModelAsync,
    listToolsAsync,
    listPluginsAsync,
    fixedSessionId,
    forgetAsync,
};

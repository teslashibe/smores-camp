function builtin(name, label, actions) {
    const sourceID = "opencode.tool." + name;
    return { id: name, kind: "plugin", origin: "builtin", sourceID, name: sourceID, tool: name, version: "2.6.7", label, actions };
}

function google(access, tool, label) {
    return {
        id: "google-" + access, kind: "mcp", origin: "connector", sourceID: "camp-google", version: "0.0.5-rc.5",
        name: "camp-scout-google", tool, access, label, actions: [access],
    };
}

function validRelPath(value) {
    if (typeof value !== "string" || !value || value.length > 256 || /[\u0000-\u001f\\:]/.test(value)) return false;
    if (value.startsWith("/") || value.endsWith("/")) return false;
    return value.split("/").every((part) => part && part !== "." && part !== "..");
}

function pluginSkill({ id, pluginId, version = "1.0.0", label, actions = ["campaigns"], path = "skills/" + id, files }) {
    if (typeof id !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(id)) throw new Error("Invalid skill id");
    if (typeof pluginId !== "string" || !/^smore-[a-z][a-z0-9-]{0,63}$/.test(pluginId)) throw new Error("Invalid skill pluginId");
    if (typeof version !== "string" || !version.trim() || typeof label !== "string" || !label.trim()) throw new Error("Invalid skill metadata");
    if (!validRelPath(path)) throw new Error("Invalid skill path");
    if (!files || typeof files !== "object" || Array.isArray(files)) throw new Error("Invalid skill files");
    const keys = Object.keys(files);
    if (!keys.length || !Object.prototype.hasOwnProperty.call(files, "SKILL.md")) throw new Error("Skill requires SKILL.md");
    for (const rel of keys) {
        if (!validRelPath(rel) || typeof files[rel] !== "string" || !/^[0-9a-f]{64}$/.test(files[rel])) {
            throw new Error("Invalid skill file hash");
        }
    }
    const frozenFiles = Object.freeze({ ...files });
    return Object.freeze({
        id, kind: "skill", origin: "plugin", pluginId, sourceID: pluginId, version,
        name: id, tool: "skill", label, actions: Object.freeze(actions.slice()), path,
        memberPath: ".opencode/skills/" + id + "/SKILL.md",
        sha256: frozenFiles["SKILL.md"],
        files: frozenFiles,
    });
}

const baseReviewed = [
    {
        id: "camp-timing", kind: "mcp", origin: "embedded", sourceID: "camp-timing", version: "1.0.0",
        name: "camp-timing", tool: "total", label: "Total supplied clip durations locally", actions: ["timing"],
        memberPath: ".opencode/camp-timing.mcp.json",
        sha256: "20cf1c9cc803786b48279a51eb4654d5c212443b923688ef00b90f9e3a563c9c",
        stdioSha256: "9d03b5ebbd2eaafdd08729260bff73fcd494807f6be1d9b9fb18158fe1a8c4f9",
    },
    {
        id: "camp-outline", kind: "plugin", origin: "embedded", sourceID: "camp-outline", version: "1.0.0",
        name: "camp-outline", tool: "camp_outline", label: "Draft an episode or video outline from topics", actions: ["draft", "video"],
        memberPath: ".opencode/plugins/camp-outline.js",
    },
    {
        id: "camp-research", kind: "skill", origin: "embedded", sourceID: "camp-research", version: "1.0.0",
        name: "camp-research", tool: "skill", label: "Prepare a research worksheet", actions: ["research"],
        memberPath: ".opencode/skills/camp-research/SKILL.md",
    },
    {
        id: "openwork-memory", kind: "mcp", origin: "bundled", sourceID: "openwork-memory", version: "0.0.4",
        name: "openwork-memory", tool: "openwork_memories", label: "Read explicitly shared Camp notes", actions: ["shared-notes"],
        path: "openwork-memory/mcp.py", sha256: "9bf3c3e92390de7757c2b7098c5806be7b5501f232853ea7aec65343705bef5c",
    },
    {
        id: "open-ultracode", kind: "skill", origin: "bundled", sourceID: "open-ultracode", version: "2.0.1",
        name: "open-ultracode", tool: "skill", label: "Check work against requirements", actions: ["verify"],
        path: "skills/open-ultracode/SKILL.md", sha256: "7f87af2f44874b46b1e7478f40477456e858f2fd96931646769606de606af25d",
    },
    pluginSkill({
        id: "smore-linkedin-leads",
        pluginId: "smore-linkedin",
        version: "0.2.3",
        label: "Find active LinkedIn prospects and stage leads for review",
        actions: ["campaigns"],
        path: "skills/smore-linkedin-leads",
        files: {
            "SKILL.md": "ad63de423332bbae9944beed36e9dce903a967bf6e80e3023481edbea6388fc9",
            "leads.py": "02df4cebd8ee2fa56db477ee06d2d05c78cc0feeba83ed911816f285b5f92382",
        },
    }),
    {
        id: "smore", kind: "mcp", origin: "smore", sourceID: "smore", version: "1.0.0",
        name: "smore", tool: "smore_list_workspace_campaigns", label: "Read S’more workspace campaigns, leads and analytics", actions: ["campaigns"],
    },
    google("calendar", "google_calendar_free_busy", "Check calendar availability for guest scheduling"),
    google("inbox", "google_gmail_search", "Search the connected inbox"),
    builtin("websearch", "Find public sources on the web", ["search", "web"]),
    builtin("webfetch", "Read public pages from links", ["links", "web"]),
    builtin("glob", "Find files and video footage in the work folder", ["files"]),
    builtin("read", "Read documents in the work folder", ["read"]),
].map((entry) => Object.freeze({ ...entry, actions: Object.freeze(entry.actions) }));

const extraSkills = [];

function entries() {
    return baseReviewed.concat(extraSkills);
}

function registerSkill(spec) {
    const entry = pluginSkill(spec);
    if (entries().some((item) => item.id === entry.id)) throw new Error("Duplicate skill entry");
    extraSkills.push(entry);
    return entry;
}

function unregisterSkill(id) {
    const index = extraSkills.findIndex((item) => item.id === id);
    if (index < 0) return false;
    extraSkills.splice(index, 1);
    return true;
}

function lookup(id) {
    return entries().find((entry) => entry.id === id) || null;
}

function skillsFor(member, list = entries()) {
    if (!member || !Array.isArray(list)) return [];
    const skills = list.filter((entry) => entry && entry.kind === "skill");
    if (member.pluginId) {
        return skills.filter((entry) => entry.origin === "plugin" && entry.pluginId === member.pluginId);
    }
    const approved = new Set([
        ...(Array.isArray(member.capabilities) ? member.capabilities : []),
        ...(Array.isArray(member.skills) ? member.skills : []),
        ...(Array.isArray(member.setup?.components)
            ? member.setup.components.filter((c) => c?.status === "ready").map((c) => c.id)
            : []),
    ]);
    return skills.filter((entry) => approved.has(entry.id));
}

function smoreChat(member) {
    if (!member || member.campSmore === false || member.setup?.restricted?.includes("smore")) return false;
    if (member.tools === undefined) return !member.preset;
    return Array.isArray(member.tools) && member.tools.some((tool) => tool?.kind === "mcp" && tool.name === "smore");
}

function needsGoogle(server, camp) {
    if (server?.name !== lookup("google-inbox").name || ["connected", "pending", "disabled"].includes(server.status)) return false;
    camp.changed.Version();
    camp.googleAccess?.changed.Version();
    const scout = camp.team.read().members.find((member) => member.preset === "scout" && member.id === "scout");
    const authorized = scout && camp.googleAccess?.state(scout).authorized;
    return !authorized && camp.state.google !== "ready";
}

const rules = [
    ["timing", /\b(?:(?:clip|episode|video|segment) (?:durations?|lengths?|timing|run ?time)|(?:total|sum|calculate|add up) (?:the )?(?:durations?|lengths?|running time|run ?time))\b/],
    ["research", /\b(?:research(?:er|ing)?|investigat(?:e|ing)|look up|background on|(?:find|source) (?:guests?|topics?)|topic ideas|guest bios?|fact check|podcasts?|episodes?)\b/],
    ["draft", /\b(?:draft(?:s|ing)?|writ(?:e|ing)|outlin(?:es?|ing)|scripts?|show notes|talking points|interview questions|podcasts?|episodes?)\b/],
    ["video", /\b(?:(?:videos?|clips?)\b(?! (?:durations?|lengths?|timing|run ?time)\b)|footage|storyboards?|shorts?)\b/],
    ["calendar", /\b(?:schedul(?:e|ing)|calendars?|availability|(?:meeting|free) times?|open slots?|(?:arrange|coordinate|line up) (?:interviews?|guests?)|podcasts?)\b/],
    ["inbox", /\b(?:inbox|search (?:my )?(?:e?mail|messages)|read (?:my )?(?:e?mail|messages))\b/],
    ["drive", /\b(?:cloud files|shared drive|google drive)\b/],
    ["search", /\b(?:web search|search (?:the )?web|find (?:public )?sources|online research|research online|search online|look up)\b/],
    ["links", /\b(?:urls?|links?|web pages?)\b/],
    ["web", /\b(?:websites?|competitors?|watch prices|compare prices)\b/],
    ["shared-notes", /\b(?:shared (?:notes|memories)|camp memories|recall notes)\b/],
    ["files", /\b(?:(?:list|find|locate|catalog|organize|manage) (?:my |local )?(?:files|videos?|clips?|footage)|video library)\b/],
    ["read", /\b(?:read|review|summarize) (?:my |local )?(?:documents?|files?|transcripts?|briefs?)\b/],
    ["campaigns", /\b(?:s ?more|campaigns?|outreach|leads?|senders?|linkedin|reddit)(?:\s+(?:metrics?|analytics?|performance|stats?|status|reports?|reporting|activity|summaries|summary))?\b/],
    ["verify", /\b(?:verify|verification|quality assurance|spec audit|check requirements|audit (?:the )?work)\b/],
    ["book", /\b(?:book(?:ing)?|create events?)\b/],
    ["send", /\b(?:send|email guests?|invite guests?)\b/],
    ["publish", /\b(?:publish|upload|post online)\b/],
];

function match(input, keepNegated = false) {
    const raw = input.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const text = keepNegated ? raw : raw.replace(/\b(?:never|do not|don t|cannot|can t|must not|without|no)\s+(?:[a-z]+\s+(?:or|and)\s+)?[a-z]+(?:\s+(?:outreach|emails?|messages?|posts?|replies|anything|guests?|events?))?/g, " ");
    return rules.filter(([id, pattern]) => id === raw || pattern.test(text)).map(([id]) => id);
}

function requested(description, actions) {
    const explicit = actions.map((action) => match(action, true));
    const required = new Set(explicit.flat());
    const inferred = match(description);
    const wanted = rules.map(([id]) => id).filter((id) => required.has(id) || inferred.includes(id));
    if (!wanted.length || explicit.some((ids) => !ids.length)) wanted.push("other");
    return { wanted, required };
}

function folder(path) {
    if (typeof path !== "string" || path.length > 4096 || /[\u0000-\u001f]/.test(path)) return "";
    const windows = /^[a-z]:[\\/]/i.test(path);
    const absolute = windows ? path.replace(/\\/g, "/") : path;
    if (!absolute.startsWith("/") && !windows) return "";
    const parts = absolute.slice(windows ? 3 : 1).split("/");
    return parts.some((part) => !part || part === "." || part === ".." || /[\\:]/.test(part)) ? "" : absolute;
}

const timeoutMs = 3500;
const kinds = ["mcp", "plugin", "skill"];

async function wait(signal, timeout, request) {
    if (signal?.aborted || timeout <= 0) return null;
    let stop;
    const cancelled = new Promise((resolve) => { stop = () => resolve(null); });
    const timer = setTimeout(stop, timeout);
    signal?.addEventListener("abort", stop, { once: true });
    try {
        return await (request ? Promise.race([request(), cancelled]) : cancelled);
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", stop);
    }
}

async function inventory(Server, directory, signal, current) {
    const deadline = Date.now() + timeoutMs;
    const options = { server: "local", directory, timeout: 3 };
    async function read(kind, timeout = timeoutMs) {
        const result = await wait(signal, timeout, () => Server.RequestAsync("GET", "/api/" + kind, null, options));
        if (result?.ok !== true) return null;
        const location = result.json?.location;
        if (location?.workspaceID || folder(location?.directory) !== folder(directory)) return "stale";
        const data = result.json.data;
        return Array.isArray(data) && data.length <= 512 ? data : null;
    }
    async function snapshot(plugins, timeout) {
        const [mcp, plugin, skill] = await Promise.all([
            read("mcp", timeout), plugins ?? read("plugin", timeout), read("skill", timeout),
        ]);
        if (signal?.aborted || !current() || [mcp, plugin, skill].includes("stale")) return "stale";
        if (Date.now() >= deadline) return {};
        return { mcp, plugin, skill };
    }
    const first = await snapshot();
    if (first === "stale" || first.plugin?.length !== 0) return first;
    for (const delay of [150, 350, 750, 1250]) {
        if (signal?.aborted || Date.now() + delay >= deadline) break;
        await wait(signal, delay);
        if (signal?.aborted || !current()) return "stale";
        const plugin = await read("plugin", deadline - Date.now());
        if (signal?.aborted || !current() || plugin === "stale") return "stale";
        if (!plugin || Date.now() >= deadline) break;
        if (plugin.length) return snapshot(plugin, deadline - Date.now());
    }
    return { ...first, plugin: null };
}

const searches = [
    { term: "google-calendar-mcp", name: "@cocal/google-calendar-mcp", action: "calendar" },
    { term: "exa-mcp-server", name: "exa-mcp-server", action: "search" },
];

async function search(Http, query, signal) {
    const result = await wait(signal, timeoutMs, () => Http.FetchAsync({
        method: "GET", url: "https://registry.npmjs.org/-/v1/search?size=5&text=" + query.term,
        headers: { Accept: "application/json", "Cache-Control": "no-cache" }, timeout: 3,
    }));
    if (result?.ok !== true || result.status !== 200 || typeof result.text !== "string" || !result.text || result.text.length > 65536) return null;
    const data = result.json;
    const date = data?.time ?? result.headers?.date;
    const age = result.headers?.age ?? "0";
    if (typeof date !== "string" || date.length > 64 || typeof age !== "string" || !/^\d{1,4}$/.test(age) || Number(age) > 3600) return null;
    const time = Date.parse(date);
    if (!Number.isFinite(time) || Math.abs(Date.now() - time) > 3600000) return null;
    if (!Array.isArray(data?.objects) || data.objects.length > 5) return null;
    const matches = data.objects.filter((row) => row?.package?.name === query.name);
    if (!matches.length) return [];
    const version = matches[0].package.version;
    if (matches.length !== 1 || typeof version !== "string" || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version)) return null;
    return [{ action: query.action, sourceID: "npm", name: query.name, version, state: "needs-review" }];
}

function connector(options, entry) {
    const { member, scope, directory, googleAccess } = options;
    if (!scope || member?.preset !== "scout" || member.id !== "scout" || typeof googleAccess?.state !== "function") return false;
    const current = googleAccess.state(member);
    return current?.authorized === true && current.ready === true && current.scope === scope && current.member === member.id &&
        current.purpose === "scout" && current.directory === directory && !!current.version &&
        Array.isArray(current.capabilities) && current.capabilities.includes(entry.access);
}

function availability(options, entry, rows, version) {
    if (entry.origin === "smore") {
        if (options.member && !smoreChat(options.member)) return "unavailable";
        return Array.isArray(rows) && rows.some((row) => row?.name === "smore" && row.status?.status === "connected")
            ? "existing" : "unavailable";
    }
    if (entry.id === "camp-timing" && options.member &&
        (options.member.preset || !/^own-\d+$/.test(options.member.id))) return "unavailable";
    if (entry.origin === "plugin") {
        if (!options.member || options.member.pluginId !== entry.pluginId) return "unavailable";
        if (!rows) return "unknown";
    }
    if (!rows) return entry.origin === "embedded" || entry.origin === "bundled" ? "unknown" : "unavailable";
    const path = entry.memberPath && folder(options.directory) + "/" + entry.memberPath;
    const matches = rows.filter((row) => {
        if (entry.kind === "mcp") return row?.name === entry.name;
        if (row?.id === entry.name) return true;
        if (!path) return false;
        if (entry.kind === "skill") return folder(row?.path) === path;
        const source = row?.source;
        if (source?.type === "local") return folder(source.path) === path;
        if (source?.type !== "package" || typeof source.target !== "string") return false;
        const target = source.target.replace(/^npm:/, "");
        return target === entry.name || target.startsWith(entry.name + "@");
    });
    if (!matches.length) {
        if (entry.origin === "embedded" || entry.origin === "plugin") return "install";
        return entry.origin === "bundled" ? "manual" : "unavailable";
    }
    if (matches.length !== 1) return "conflict";
    const row = matches[0];
    if (row.version !== undefined && row.version !== entry.version) return "conflict";
    if (entry.kind === "mcp") {
        if (entry.origin === "embedded") return "conflict";
        if (row.integrationID !== undefined) return "conflict";
        if (row.status?.status !== "connected") return "unavailable";
        if (entry.origin === "bundled") return "manual";
        return connector(options, entry) ? "existing" : "unavailable";
    }
    if (row.id !== entry.name) return "conflict";
    if (entry.kind === "skill") {
        const expected = path || folder(options.directory) + "/.opencode/skills/" + entry.name + "/SKILL.md";
        if (row.name !== entry.name || folder(row.path) !== expected) return "conflict";
        if (row.autoinvoke === false || typeof row.content !== "string" || !row.content.trim()) return "unavailable";
        if (entry.origin === "plugin") return "existing";
        return entry.origin === "embedded" ? "verify" : "manual";
    }
    const source = row.source;
    if (entry.origin === "builtin") {
        if (source?.type !== "builtin" || version !== entry.version) return "conflict";
    } else if (source?.type !== "local" || folder(source.path) !== path) return "conflict";
    if (row.state?.status !== "active" || row.features?.server !== true) return "unavailable";
    return entry.origin === "builtin" ? "existing" : "verify";
}

const priority = { existing: 0, verify: 1, install: 2, unknown: 3, manual: 4 };
const pending = {
    manual: "This bundled component needs manual setup.",
    unknown: "Check the local inventory before setup.",
};
const reasons = {
    calendar: "Calendar access is unavailable for this teammate. Suggest times for review.",
    inbox: "Inbox access is unavailable for this teammate.",
    drive: "Drive access is unavailable for this teammate.",
    book: "Booking requires separate approval.",
    send: "Sending requires separate approval.",
    publish: "Publishing requires separate approval.",
    other: "No reviewed capability matched. Choose tools manually.",
};

function select(options, { wanted, required }, lists, version) {
    const choices = [];
    const conflicts = new Set();
    for (const entry of entries()) {
        const actions = entry.actions.filter((action) => wanted.includes(action));
        if (!actions.length) continue;
        const state = availability(options, entry, lists[entry.kind], version);
        if (state === "conflict") for (const action of actions) conflicts.add(action);
        if (state === "conflict" || state === "unavailable") continue;
        const { id, label, sourceID, kind } = entry;
        choices.push({ id, label, sourceID, kind, version: entry.version, state, actions });
    }
    const needed = (item) => item.actions.filter((action) => required.has(action)).length;
    choices.sort((a, b) => Number(a.state in pending) - Number(b.state in pending) ||
        needed(b) - needed(a) || priority[a.state] - priority[b.state] ||
        b.actions.length - a.actions.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const remaining = new Set(wanted);
    const candidates = [];
    const capabilities = [];
    const gaps = [];
    for (const item of choices) {
        if (!item.actions.some((action) => remaining.has(action))) continue;
        candidates.push(item);
        const reason = pending[item.state];
        if (!reason) capabilities.push({ id: item.id, label: item.label, sourceID: item.sourceID });
        for (const action of item.actions) {
            if (remaining.delete(action) && reason) gaps.push({ action, reason });
        }
        if (candidates.length === 6) break;
    }
    for (const action of remaining) {
        if (conflicts.has(action)) gaps.push({ action, reason: "A conflicting installation needs review." });
        else if (choices.some((item) => item.actions.includes(action))) gaps.push({ action, reason: "Add this capability in a follow-up." });
        else gaps.push({ action, reason: reasons[action] || "No healthy reviewed tool is available for this action." });
    }
    return { candidates, capabilities, gaps };
}

function stopped(status) {
    return { ok: false, status, candidates: [], capabilities: [], gaps: [], review: [], metadata: "offline", missingInventory: [] };
}

async function discover(options = {}) {
    const { Server, Servers, Http, directory, member, googleAccess, scope, description = options.brief ?? "", actions = [], online, isCurrent, signal } = options;
    if (!folder(directory) || (member && (member.dir || member.directory) !== directory) ||
        typeof description !== "string" || description.length > 8192 || !Array.isArray(actions) || actions.length > 32 ||
        actions.some((action) => typeof action !== "string" || action.length > 64)) return stopped("invalid");
    const id = member?.id;
    const session = member?.sessionId;
    const preset = member?.preset;
    const current = () => isCurrent(scope) === true && (!Servers || Servers.Current() === "local") &&
        (!Server?.IsLive() || Server.IsLocal()) && (!member || (member.id === id && member.sessionId === session && member.preset === preset &&
            (member.dir || member.directory) === directory && (member.scope === undefined || member.scope === scope)));
    if (signal?.aborted) return stopped("cancelled");
    if (typeof isCurrent !== "function" || !current()) return stopped("stale");
    const wanted = requested(description, actions);
    const live = Server?.IsLive() === true;
    const version = live ? Server.Version?.() : null;
    const sameLocation = () => current() && live === (Server?.IsLive() === true) && (!live || version === Server.Version?.());
    const [lists, remote] = await Promise.all([
        live ? inventory(Server, directory, signal, sameLocation) : {},
        online === true && !options.offline && live && Http ? Promise.all(searches.map((query) => search(Http, query, signal))) : [],
    ]);
    if (signal?.aborted) return stopped("cancelled");
    if (!sameLocation() || lists === "stale") return stopped("stale");
    const missingInventory = kinds.filter((kind) => !lists[kind]);
    const metadata = !remote.length ? "offline" : remote.every(Boolean) ? "online" : remote.some(Boolean) ? "partial" : "unavailable";
    if (live && missingInventory.length) return { ...stopped("unavailable"), missingInventory, metadata };
    const selected = select({ directory, member, googleAccess, scope }, wanted, lists, version);
    const review = remote.flatMap((rows) => rows || []).filter((row) => selected.gaps.some((gap) => gap.action === row.action));
    return { ok: true, status: "ok", ...selected, review, metadata, missingInventory };
}

module.exports = Object.freeze({
    discover,
    lookup,
    needsGoogle,
    smoreChat,
    pluginSkill,
    registerSkill,
    unregisterSkill,
    skillsFor,
    entries,
});

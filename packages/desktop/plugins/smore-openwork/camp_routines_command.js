const team = require("./camp_team");
const owners = require("./camp_owners");

const AUTOMATIONS = "/api/experimental/automation";

const DEFAULT_ROUTINE_DEFS = Object.freeze({
    scout: Object.freeze([
        Object.freeze({
            id: "scout-brief",
            title: "Proactive morning brief",
            line: "Read-only Gmail and next-24h Calendar check",
            choices: Object.freeze(["wd-0730", "d-0730", "wd-0900"]),
            schedule: "wd-0730",
            defaultOn: true,
        }),
        Object.freeze({
            id: "scout-watch",
            title: "Daytime watch",
            line: "Read-only daytime inbox and calendar updates",
            choices: Object.freeze(["cron:0 8-18 * * *", "hourly", "twice"]),
            schedule: "cron:0 8-18 * * *",
            defaultOn: true,
        }),
    ]),
    penny: Object.freeze([
        Object.freeze({
            id: "penny-books",
            title: "Books check",
            line: "Read-only receipt and bookkeeping check",
            choices: Object.freeze(["d-1800", "fri-0900", "first-0900"]),
            schedule: "d-1800",
            defaultOn: true,
        }),
    ]),
});

const DEFAULT_LEADER_JOBS = Object.freeze([
    Object.freeze({
        id: "daily-digest",
        title: "Team check-in",
        line: "What needs your decision, what is running and what finished across your team",
        on: false,
        choices: Object.freeze(["wd-0900", "d-0800", "d-1800"]),
        schedule: "wd-0900",
        prompt: "Team check-in. Check the live Camp roster and work board. Summarize what needs my decision first, what is running and what finished since the last check-in. Start no new tasks unless I ask.",
        automationId: "",
    }),
]);

const DEFAULT_EXTRA_JOBS = Object.freeze({
    rivet: Object.freeze([
        Object.freeze({
            id: "status-check",
            title: "Engineering check-in",
            line: "Blockers, active runs and shipped work across your engineering tasks",
            on: false,
            choices: Object.freeze(["wd-0900", "twice", "d-1800"]),
            schedule: "wd-0900",
            prompt: "Engineering check-in. Check the Camp board and engineering runs. Summarize blockers needing a decision first, work in progress and verified shipped changes. Start no new runs, pushes, merges or releases.",
            automationId: "",
        }),
    ]),
});

const DEFAULT_CHANNEL_JOBS = Object.freeze({
    ollie: Object.freeze([
        Object.freeze({
            id: "signal-hunt",
            title: "Signal hunt",
            line: "Find new leads and show what makes each one worth contacting",
            choices: Object.freeze(["wd-0900", "twice", "hourly"]),
            prompt: "Read playbook.md and run Signal hunt for the agreed ICP. Check every requested page, dedupe active people and stage only cited hooks. Never enroll, activate or send.",
        }),
        Object.freeze({
            id: "inbox-check",
            title: "Inbox check",
            line: "Summarize LinkedIn conversations waiting for your reply",
            choices: Object.freeze(["twice", "hourly", "wd-0900"]),
            prompt: "Read playbook.md and run Inbox check across all requested pages. Summarize who needs an answer. Direct the user to /smore-linkedin to reply. Change nothing.",
        }),
    ]),
    rufus: Object.freeze([
        Object.freeze({
            id: "trend-scan",
            title: "Trend scan",
            line: "Scan watched subreddits for rising signals, pain points and post ideas",
            choices: Object.freeze(["wd-0900", "twice", "hourly"]),
            prompt: "Check my watched subreddits in S’more for rising signals, pain points and solution requests. Summarize what is gaining traction with examples and offer post ideas to stage in /smore-reddit. Never change the watchlist, publish a post or send a reply.",
        }),
        Object.freeze({
            id: "comment-check",
            title: "Comment check",
            line: "Summarize new comments on tracked Reddit posts waiting for your reply",
            choices: Object.freeze(["twice", "hourly", "wd-0900"]),
            prompt: "Read my tracked Reddit posts and comments in S’more. Summarize the comments waiting on my reply, who wrote and what needs an answer. Point me to Threads in /smore-reddit to review or send replies. Never submit or send anything.",
        }),
    ]),
    tweety: Object.freeze([
        Object.freeze({
            id: "list-refresh",
            title: "List refresh",
            line: "Refresh due X lists within saved search limits and stage matching posts",
            choices: Object.freeze(["hourly", "twice", "wd-0900"]),
            prompt: "Run tweety_refresh_lists to refresh due hourly X lists within the saved query and post limits. Summarize new posts staged in Outbox and point me to /smore-x to review them. Never send or approve anything.",
        }),
        Object.freeze({
            id: "reply-check",
            title: "Reply check",
            line: "Summarize X conversations and replies waiting for your answer",
            choices: Object.freeze(["twice", "hourly", "wd-0900"]),
            prompt: "Read my X conversations in S’more and run tweety_list_outbox in read-only mode. Summarize who replied, what needs an answer and any opted-in follow-ups, then point me to Outbox in /smore-x. Change nothing and never send anything.",
        }),
    ]),
});

const KNOWN_TARGETS = Object.freeze([
    Object.freeze({ id: "ollie", name: "Ollie", kind: "channel" }),
    Object.freeze({ id: "rufus", name: "Rufus", kind: "channel" }),
    Object.freeze({ id: "tweety", name: "Tweety", kind: "channel" }),
    Object.freeze({ id: "scout", name: "Scout", kind: "builtin" }),
    Object.freeze({ id: "hoot", name: "Hoot", kind: "builtin" }),
    Object.freeze({ id: "penny", name: "Penny", kind: "builtin" }),
    Object.freeze({ id: "rivet", name: "Rivet", kind: "builtin" }),
    Object.freeze({ id: "leader", name: "Camp leader", kind: "leader" }),
]);

const relayHandlersByCtx = new WeakMap();
const ownedCommandsByCtx = new WeakMap();
const relayStateByCtx = new WeakMap();

function relayMap(ctx) {
    if (!ctx || typeof ctx !== "object") return null;
    let map = relayHandlersByCtx.get(ctx);
    if (!map) {
        map = new Map();
        relayHandlersByCtx.set(ctx, map);
    }
    return map;
}

function ownedCommandSet(ctx) {
    if (!ctx || typeof ctx !== "object") return null;
    let set = ownedCommandsByCtx.get(ctx);
    if (!set) {
        set = new Set();
        ownedCommandsByCtx.set(ctx, set);
    }
    return set;
}

function relayState(ctx) {
    if (!ctx || typeof ctx !== "object") return null;
    let state = relayStateByCtx.get(ctx);
    if (!state) {
        state = { active: new Set(), handled: new Set(), pauses: new Map(), scopePauses: new Map() };
        relayStateByCtx.set(ctx, state);
    }
    return state;
}

function relayKey(scope, memberId) {
    return `${scope}\0${memberId}`;
}

function scopeFromRelayKey(key) {
    const idx = key.indexOf("\0");
    return idx >= 0 ? key.slice(0, idx) : "";
}

function pruneRelayHandled(state, key) {
    if (!state || !state.handled.has(key)) return;
    if (state.active.has(key) || state.pauses.get(key)?.size) return;
    const scope = scopeFromRelayKey(key);
    if (scope && (state.scopePauses.get(scope) || 0) > 0) return;
    state.handled.delete(key);
}

function pruneRelayHandledForScope(state, scope) {
    if (!state || !scope) return;
    const prefix = `${scope}\0`;
    for (const key of [...state.handled]) {
        if (key.startsWith(prefix)) pruneRelayHandled(state, key);
    }
}

function clearRelayHandledForScope(ctx, scope) {
    const state = relayState(ctx);
    if (!state || !scope) return;
    const prefix = `${scope}\0`;
    for (const key of [...state.handled]) {
        if (key.startsWith(prefix) && !state.active.has(key) && !state.pauses.get(key)?.size) {
            state.handled.delete(key);
        }
    }
}

function setRelayActive(ctx, scope, memberId, isOn) {
    const state = relayState(ctx);
    if (!state || typeof scope !== "string" || !scope || typeof memberId !== "string" || !memberId) return;
    const key = relayKey(scope, memberId);
    if (isOn) {
        state.active.add(key);
        state.handled.delete(key);
    } else {
        state.active.delete(key);
        pruneRelayHandled(state, key);
    }
}

function trackRelayPause(ctx, scope, memberId, work) {
    const state = relayState(ctx);
    if (!state || typeof scope !== "string" || !scope || typeof memberId !== "string" || !memberId) return;
    const key = relayKey(scope, memberId);
    state.handled.add(key);
    const tracked = work && typeof work.finally === "function" ? work : Promise.resolve();
    let set = state.pauses.get(key);
    if (!set) {
        set = new Set();
        state.pauses.set(key, set);
    }
    set.add(tracked);
    tracked.finally(() => {
        set.delete(tracked);
        if (!set.size && state.pauses.get(key) === set) state.pauses.delete(key);
        pruneRelayHandled(state, key);
    });
}

function isRelayManaged(ctx, scope, memberId) {
    const state = relayState(ctx);
    if (!state) return false;
    const key = relayKey(scope, memberId);
    return state.active.has(key) || state.handled.has(key) || Boolean(state.pauses.get(key)?.size);
}

function registerRelay(ctx, id, handler) {
    const map = relayMap(ctx);
    if (!map || typeof id !== "string" || typeof handler !== "function") return { Withdraw() {} };
    map.set(id, handler);
    return {
        Withdraw() {
            if (map.get(id) === handler) map.delete(id);
        },
    };
}

function bindRelayCommand(ctx, options) {
    const targetId = options.memberId || String(options.id || "").replace(/-routines$/, "");
    const relay = registerRelay(ctx, targetId, options.run);
    const owned = ownedCommandSet(ctx);
    const command = owned && owned.has(options.id) ? null : addCommand(ctx, options);
    return {
        Withdraw() {
            relay.Withdraw();
            command?.Withdraw?.();
        },
    };
}

function toList(value) {
    if (Array.isArray(value)) return value;
    if (value && typeof value === "object" && Number.isInteger(value.length) && value.length >= 0) {
        const out = [];
        for (let i = 0; i < value.length; i++) {
            if (!Object.prototype.hasOwnProperty.call(value, String(i))) return [];
            out.push(value[i]);
        }
        return out;
    }
    return [];
}

function summaryOf(jobs) {
    const titles = toList(jobs).map((j) => j && j.title).filter(Boolean);
    if (titles.length > 1) return `${titles.slice(0, -1).join(", ")} and ${titles[titles.length - 1]}`;
    return titles[0] || "routines";
}

function commandSpec({ id, name, slashName = id, jobs, enabled, run }) {
    return {
        id,
        title: `Manage ${name}’s routines`,
        section: "general",
        ...(typeof enabled === "function" || typeof enabled === "boolean" ? { enabled } : {}),
        slash: { name: slashName, description: `Schedule or pause ${summaryOf(jobs)}` },
        run,
    };
}

function addCommand(ctx, options) {
    return ctx.AddCommand(commandSpec(options));
}

function defaultConfirmBody(memberOrKind, schedule) {
    const label = team.scheduleLabel(schedule);
    if (memberOrKind && (memberOrKind.pluginId || memberOrKind === "channel")) {
        return `${label}. Each run uses the chat model and may spend S’more credits. Outreach still requires sidebar approval.`;
    }
    if (memberOrKind === "routine") {
        return `${label}. Runs read-only checks on this schedule and never sends, posts or edits outside Camp.`;
    }
    return `${label}. Each run uses the chat model and may spend credits. Drafts stay here for review.`;
}

async function runDialog({ Dialog, Toast, name, items, confirmBody, canKeepOff, isCurrent = () => true, apply }) {
    if (!Dialog || typeof Dialog.SelectAsync !== "function" || !isCurrent()) return false;
    const rawList = typeof items === "function" ? await items() : items;
    const list = toList(rawList);
    if (!isCurrent()) return false;
    if (!list.length) {
        Toast?.Info?.(`No routines are configured for ${name}.`);
        return false;
    }
    const id = await Dialog.SelectAsync({
        title: `${name}’s routines`,
        options: list.map((job) => ({
            value: job.id,
            label: job.title,
            description: job.on ? team.scheduleLabel(job.schedule) : "Off",
        })),
    });
    const job = list.find((j) => j.id === id);
    if (!job || !isCurrent()) return false;
    const currentChoice = job.on ? job.schedule : "off";
    const options = [{ value: "off", label: "Off" }, ...team.scheduleOptions(job)];
    const schedule = await Dialog.SelectAsync({ title: job.title, body: job.line, value: currentChoice, options });
    const allowSameOff = schedule === "off" && currentChoice === "off" && typeof canKeepOff === "function" && Boolean(canKeepOff(job));
    if (!isCurrent() || !options.some((o) => o.value === schedule) || (schedule === currentChoice && !allowSameOff)) {
        return false;
    }
    if (schedule !== "off") {
        const body = typeof confirmBody === "function"
            ? confirmBody(job, schedule)
            : defaultConfirmBody(job.kind === "routine" ? "routine" : null, schedule);
        if (!await Dialog.ConfirmAsync({
            title: `Schedule ${job.title}?`,
            confirmLabel: "Schedule",
            body,
        })) return false;
    }
    if (!isCurrent()) return false;
    const updated = await apply({ id: job.id, job, schedule });
    if (isCurrent()) {
        Toast?.Info?.(updated ? `${name}’s schedule saved.` : `Check ${name}’s schedule before trying again.`);
    }
    return Boolean(updated);
}

function safeService(ctx, name) {
    try { return ctx && typeof ctx.GetService === "function" ? ctx.GetService(name) : null; }
    catch { return null; }
}

function serverIsWritable(Server, Servers) {
    return Boolean(
        Server &&
        typeof Server.IsLive === "function" &&
        Server.IsLive() &&
        (!Servers || typeof Servers.Current !== "function" || Servers.Current() === "local") &&
        (typeof Server.IsLocal !== "function" || Server.IsLocal()) &&
        (typeof Server.CanWrite !== "function" || Server.CanWrite()),
    );
}

function scopeWorkspaceDir(scope, camp) {
    if (typeof scope === "string" && scope.startsWith("[")) {
        try {
            const parsed = JSON.parse(scope);
            if (Array.isArray(parsed) && typeof parsed[4] === "string") return parsed[4];
        } catch {}
    }
    const live = camp?.readOnboarding?.()?.workspaceDir;
    return typeof live === "string" ? live : "";
}

function scopedLeaderSessionId(leaders, scope, onboarding) {
    const map = leaders && typeof leaders === "object" ? leaders : {};
    const scoped = scope ? map[scope] : "";
    if (typeof scoped === "string" && scoped) return scoped;
    if (Object.keys(map).length > 0) return "";
    const legacy = onboarding && onboarding.leaderSessionId;
    return typeof legacy === "string" ? legacy : "";
}

const CHANNEL_CONTRACTS = Object.freeze({
    ollie: Object.freeze({ smore: "camp.smore.mcp.linkedin", peer: "smore-linkedin.ollie" }),
    rufus: Object.freeze({ smore: "camp.smore.mcp.reddit", peer: "smore-reddit.rufus" }),
    tweety: Object.freeze({ smore: "camp.smore.mcp.x", peer: "smore-x.tweety" }),
});

function isRelayPauseEntryKey(parsed, memberId = "", scope = "") {
    return Array.isArray(parsed) && parsed.length === 5 &&
        typeof parsed[0] === "string" && Boolean(parsed[0]) &&
        parsed[0] !== "builtin" && parsed[0] !== "pending-pause" &&
        typeof parsed[3] === "string" && Boolean(parsed[3]) &&
        (!memberId || parsed[0] === memberId) &&
        (!scope || parsed[3] === scope);
}

function isSignedInCamp(camp, Store) {
    const ob = camp?.readOnboarding?.() || Store?.Value?.("onboarding", {})?.Get?.() || {};
    return ob.account !== "out" && ob.account !== "none" &&
        typeof ob.userId === "string" && Boolean(ob.userId.trim());
}

function expectedRelayContext(Store, camp, memberId) {
    const ob = camp?.readOnboarding?.() || Store?.Value?.("onboarding", {})?.Get?.() || {};
    const userId = ob.account !== "out" && ob.account !== "none" && typeof ob.userId === "string"
        ? ob.userId.trim()
        : "";
    if (!userId) return null;
    if (camp && Object.prototype.hasOwnProperty.call(camp, "ollieUser") && camp.ollieUser && camp.ollieUser !== userId) {
        return null;
    }
    const Contracts = safeService(camp?.ctx, "Contracts");
    const channelSpec = CHANNEL_CONTRACTS[memberId];
    let profile = "";
    if (Contracts && typeof Contracts.Use === "function" && channelSpec) {
        try {
            const smoreProf = Contracts.Use(channelSpec.smore)?.Get?.()?.account?.profile;
            const peerProf = Contracts.Use(channelSpec.peer)?.Get?.()?.profile;
            if (typeof smoreProf === "string" && smoreProf.trim()) profile = smoreProf.trim();
            else if (typeof peerProf === "string" && peerProf.trim()) profile = peerProf.trim();
        } catch {}
    }
    const login = Store?.Value?.("ollie-account", {})?.Get?.() || {};
    if (login && typeof login === "object" && login.userId && login.userId !== userId) {
        return null;
    }
    if (!profile && login && login.userId === userId && typeof login.profile === "string" && login.profile.trim()) {
        profile = login.profile.trim();
    }
    if (!profile && camp && Object.prototype.hasOwnProperty.call(camp, "ollieUser")) {
        return null;
    }
    const acctWs = Store?.Value?.("account", {})?.Get?.()?.workspaceId;
    const stateWs = camp?.account?.state?.()?.workspace?.id;
    const workspaceId = (typeof stateWs === "string" && stateWs.trim()) ||
        (typeof acctWs === "string" && acctWs.trim()) ||
        "";
    return { profile, workspaceId };
}

function findRememberedScopeJob(Store, camp, scope, memberId, jobId) {
    if (!Store || !scope || !memberId || !jobId) return null;
    const entries = Store.Value("camp-channel-routines", { entries: {} }).Get()?.entries || {};
    const builtinRows = entries[JSON.stringify(["builtin", scope])];
    if (Array.isArray(builtinRows)) {
        const hit = builtinRows.find((r) => r && r.memberId === memberId && r.id === jobId);
        if (hit) return hit;
    }
    if (memberId !== "leader" && isSignedInCamp(camp, Store)) {
        const relayCtx = expectedRelayContext(Store, camp, memberId);
        if (relayCtx) {
            for (const [k, v] of Object.entries(entries)) {
                let parsed;
                try { parsed = JSON.parse(k); } catch { parsed = null; }
                if (!isRelayPauseEntryKey(parsed, memberId, scope) || !Array.isArray(v)) continue;
                if (relayCtx.workspaceId && parsed[1] !== relayCtx.workspaceId) continue;
                if (relayCtx.profile && parsed[2] !== relayCtx.profile) continue;
                const hit = v.find((r) => r && r.id === jobId);
                if (hit) return hit;
            }
        }
    }
    return null;
}

function hasRememberedScopeJob(Store, camp, scope, memberId, jobId) {
    return Boolean(findRememberedScopeJob(Store, camp, scope, memberId, jobId));
}

function clearRememberedBuiltinJob(Store, scope, memberId, jobId) {
    if (!Store || !scope || !memberId || !jobId) return;
    const pausedStore = Store.Value("camp-channel-routines", { entries: {} });
    const cur = pausedStore.Get()?.entries || {};
    const entries = Object.assign({}, cur);
    let changed = false;
    const builtinKey = JSON.stringify(["builtin", scope]);
    if (Array.isArray(entries[builtinKey])) {
        const rows = entries[builtinKey];
        const filtered = rows.filter((r) => !r || r.memberId !== memberId || r.id !== jobId);
        if (filtered.length !== rows.length) {
            changed = true;
            if (filtered.length) entries[builtinKey] = filtered;
            else delete entries[builtinKey];
        }
    }
    for (const [k, v] of Object.entries(cur)) {
        if (k === builtinKey) continue;
        let parsed;
        try { parsed = JSON.parse(k); } catch { parsed = null; }
        if (!isRelayPauseEntryKey(parsed, memberId, scope)) continue;
        const rows = Array.isArray(v) ? v : [];
        const filtered = rows.filter((r) => !r || r.id !== jobId);
        if (filtered.length !== rows.length || !filtered.length) {
            changed = true;
            if (filtered.length) entries[k] = filtered;
            else delete entries[k];
        }
    }
    if (changed) pausedStore.Set({ entries });
}

function ownsAutomation(expectedSessionId, expectedDir, expectedPrompt, automationId, item) {
    if (!item || item.id !== automationId) return false;
    if (typeof expectedSessionId !== "string" || !expectedSessionId) return false;
    if (item.sessionID !== expectedSessionId) return false;
    if (expectedDir ? item.directory !== expectedDir : Boolean(item.directory)) return false;
    if (item.action?.type !== "prompt" || item.action?.prompt !== expectedPrompt) return false;
    if (item.action?.to?.session !== expectedSessionId) return false;
    return true;
}

function scopedPennyBooks(camp, scope) {
    if (!camp?.pennyBooks || typeof camp.pennyBooks.read !== "function") return null;
    let books = null;
    try { books = camp.pennyBooks.read(); } catch { books = null; }
    if (!books) return null;
    if (books.scope && scope && books.scope !== scope) return { mismatched: true };
    return books;
}

function scopedPennyBusiness(camp, Store, scope, bizId) {
    const books = scopedPennyBooks(camp, scope);
    if (books && !books.mismatched) {
        if (Array.isArray(books.businesses)) return books.businesses.find((b) => b && b.id === bizId) || null;
        if (books.business && books.business.id === bizId) return books.business;
        return null;
    }
    if (scope && Store) {
        const list = Store.Value("penny-books", { contexts: {} }).Get()?.contexts?.[scope]?.businesses;
        if (Array.isArray(list)) return list.find((b) => b && b.id === bizId) || null;
    }
    return null;
}

function scopedPennyBusinessIds(camp, Store, scope) {
    const books = scopedPennyBooks(camp, scope);
    if (books && !books.mismatched) {
        if (Array.isArray(books.businesses)) {
            return new Set(books.businesses.map((b) => b && typeof b.id === "string" ? b.id : "").filter(Boolean));
        }
        if (books.business && typeof books.business.id === "string" && books.business.id) {
            return new Set([books.business.id]);
        }
        return new Set();
    }
    const contexts = Store?.Value?.("penny-books", { contexts: {} })?.Get?.()?.contexts;
    if (books || (contexts && typeof contexts === "object" && Object.keys(contexts).length > 0)) {
        const list = scope && contexts && Array.isArray(contexts[scope]?.businesses) ? contexts[scope].businesses : [];
        return new Set(list.map((b) => b && typeof b.id === "string" ? b.id : "").filter(Boolean));
    }
    return null;
}

function scopedRegisteredRoutines(camp, Store, preset, scope) {
    const raw = typeof camp?.routines?.list === "function" ? camp.routines.list(preset, scope) : [];
    const list = Array.isArray(raw) ? raw : [];
    if (preset !== "penny" && !list.some((item) => item && typeof item.id === "string" && item.id.startsWith("penny-books-"))) {
        return list;
    }
    const bizIds = scopedPennyBusinessIds(camp, Store, scope);
    if (bizIds === null) return list;
    return list.filter((item) => {
        if (!item || typeof item.id !== "string" || !item.id.startsWith("penny-books-")) return true;
        return bizIds.has(item.id.slice("penny-books-".length));
    });
}

function routineTitleFor(spec, camp, scope = "", Store = null) {
    if (spec.id === "scout-brief") return "Proactive morning brief";
    if (spec.id === "scout-watch") return "Daytime watch";
    if (spec.id.startsWith("penny-books-")) {
        const bizId = spec.id.slice("penny-books-".length);
        const biz = scopedPennyBusiness(camp, Store, scope, bizId);
        return biz?.name ? `Books check (${biz.name})` : "Books check";
    }
    if (spec.id === "penny-books") return "Books check";
    return spec.title || spec.id;
}

function routineChoicesFor(spec) {
    if (Array.isArray(spec.choices) && spec.choices.length) return spec.choices.slice();
    if (spec.id === "scout-brief") return ["wd-0730", "d-0730", "wd-0900"];
    if (spec.id === "scout-watch") return ["cron:0 8-18 * * *", "hourly", "twice"];
    if (spec.preset === "penny") return ["d-1800", "fri-0900", "first-0900"];
    return [spec.schedule, ...team.ANY_SCHEDULE.filter((s) => s !== spec.schedule)];
}

async function routineItemsForAsync(camp, member) {
    if (!member || !member.preset) return [];
    const Store = safeService(camp.ctx, "Store");
    const scope = camp?.team?.roster?.scope?.() || "";
    const routineEntries = Store ? (Store.Value("camp-routines", { entries: {} }).Get()?.entries || {}) : {};
    const registered = scopedRegisteredRoutines(camp, Store, member.preset, scope);
    const defs = registered.length ? registered : (DEFAULT_ROUTINE_DEFS[member.preset] || []);
    const savedStates = member.routineStates && typeof member.routineStates === "object" ? member.routineStates : {};
    const out = [];
    for (const spec of defs) {
        const saved = savedStates[spec.id] ||
            (spec.id.startsWith("penny-books-") && defs.length === 1 ? savedStates["penny-books"] : undefined);
        const storeEntry = scope && member.id
            ? (routineEntries[JSON.stringify([scope, member.id, spec.id])] ||
                (spec.id.startsWith("penny-books-") && defs.length === 1
                    ? routineEntries[JSON.stringify([scope, member.id, "penny-books"])]
                    : undefined))
            : undefined;
        let status = null;
        if (registered.length && typeof camp?.routines?.status === "function") {
            try { status = await camp.routines.status(member.id, spec.id); } catch { status = null; }
        }
        let on = spec.defaultOn !== false;
        if (status && typeof status.desired === "boolean") {
            if (spec.id.startsWith("penny-books-") && status.state?.desired === undefined) {
                const bizId = spec.id.slice("penny-books-".length);
                const biz = scopedPennyBusiness(camp, Store, scope, bizId);
                on = biz && typeof biz.paused === "boolean" ? !biz.paused : status.desired;
            } else {
                on = status.desired;
            }
        } else if (storeEntry && typeof storeEntry.desired === "boolean") {
            on = storeEntry.desired;
        } else if (saved && typeof saved.on === "boolean") {
            on = saved.on;
        } else if (spec.id.startsWith("penny-books-")) {
            const bizId = spec.id.slice("penny-books-".length);
            const biz = scopedPennyBusiness(camp, Store, scope, bizId);
            if (biz && typeof biz.paused === "boolean") on = !biz.paused;
        }
        const schedule = (status && typeof status.desired === "boolean" && team.scheduleOf(status.schedule) ? status.schedule : "") ||
            (storeEntry && team.scheduleOf(storeEntry.schedule) ? storeEntry.schedule : "") ||
            (saved && team.scheduleOf(saved.schedule) ? saved.schedule : "") ||
            (status && team.scheduleOf(status.schedule) ? status.schedule : "") ||
            spec.schedule;
        out.push({
            id: spec.id,
            kind: "routine",
            title: routineTitleFor(spec, camp, scope, Store),
            line: spec.line || spec.brief || "",
            on,
            choices: routineChoicesFor(spec),
            schedule,
            automationId: saved?.automationId || "",
        });
    }
    return out;
}

function channelDescriptorJobs(camp, presetOrId) {
    const id = typeof presetOrId === "string" ? presetOrId : presetOrId?.id;
    if (!id) return [];
    const preset = typeof presetOrId === "object" ? presetOrId : team.presetById(id);
    const Contracts = safeService(camp.ctx, "Contracts");
    const live = Contracts && typeof Contracts.Use === "function" ? (() => {
        try { return Contracts.Use("camp.teammates")?.Get?.()?.list?.(); } catch { return null; }
    })() : null;
    const liveList = toList(live);
    const raw = liveList.find((item) => item && item.id === id) || null;
    const rawJobs = toList(raw?.jobs);
    const presetJobs = toList(preset?.jobs);
    const canonical = DEFAULT_CHANNEL_JOBS[id] || [];
    const source = rawJobs.length
        ? rawJobs
        : canonical.length
            ? canonical
            : presetJobs;
    return source.map((j) => {
        const fallback = canonical.find((c) => c.id === j.id);
        const choices = toList(j.choices);
        return {
            id: j.id,
            title: j.title,
            line: j.line,
            on: false,
            choices: choices.length ? choices.slice() : team.ANY_SCHEDULE.slice(),
            schedule: choices[0] ? choices[0] : "wd-0900",
            prompt: fallback ? fallback.prompt : j.prompt,
            automationId: "",
        };
    });
}

function defaultBuiltinJobs(id) {
    const extra = DEFAULT_EXTRA_JOBS[id];
    if (Array.isArray(extra) && extra.length) {
        return extra.map((j) => ({ ...j, choices: j.choices.slice() }));
    }
    return [];
}

function readLeaderJobs(Store, scope) {
    const rosters = Store.Value("camp-rosters", { contexts: {} }).Get();
    const saved = rosters?.contexts?.[scope]?.leaderJobs;
    if (Array.isArray(saved) && saved.length) return team.clone(saved);
    return DEFAULT_LEADER_JOBS.map((j) => ({ ...j, choices: j.choices.slice() }));
}

function saveLeaderJobs(Store, scope, jobs) {
    const rostersStore = Store.Value("camp-rosters", { contexts: {} });
    const state = rostersStore.Get() || { contexts: {} };
    const prev = state.contexts?.[scope] || { revision: 0, team: { stage: "done", members: [], rosterScope: scope }, removed: [] };
    const nextEntry = {
        ...prev,
        revision: (prev.revision || 0) + 1,
        leaderJobs: team.clone(jobs),
    };
    rostersStore.Set({
        ...state,
        contexts: { ...(state.contexts || {}), [scope]: nextEntry },
    });
    return true;
}

async function itemsForAsync(camp, targetId) {
    const Store = safeService(camp.ctx, "Store");
    const roster = camp.team.roster;
    const scope = roster.scope();
    if (targetId === "leader") {
        return readLeaderJobs(Store, scope).map((j) => ({ ...j, kind: "leader-job" }));
    }
    const saved = roster.team();
    const member = (saved.members || []).find((m) => m.id === targetId);
    const preset = team.presetById(targetId);
    if (!member && !preset) {
        if (Object.prototype.hasOwnProperty.call(DEFAULT_CHANNEL_JOBS, targetId)) {
            return channelDescriptorJobs(camp, targetId).map((j) => ({ ...j, kind: "job" }));
        }
        return defaultBuiltinJobs(targetId).map((j) => ({ ...j, kind: "job" }));
    }
    const base = member ? team.clone(member) : team.memberFromPreset(preset);
    const routineItems = await routineItemsForAsync(camp, base);
    let jobItems = Array.isArray(base.jobs) ? team.clone(base.jobs) : [];
    if (!jobItems.length && preset) {
        jobItems = team.channelFor(preset)
            ? channelDescriptorJobs(camp, preset)
            : team.memberFromPreset(preset).jobs;
    }
    if (!jobItems.length) {
        jobItems = defaultBuiltinJobs(targetId);
    }
    return [
        ...routineItems,
        ...jobItems.map((j) => ({ ...j, kind: "job" })),
    ];
}

function scopedDirectoryServer(Server, { directory = "", sessionId = "", prompt = "", isCurrent = () => true, adoptCreatedDirectory = null } = {}) {
    if (!Server) return Server;
    let activeDir = directory;
    const send = (method, path, body, options) => {
        const localPath = typeof path === "string" && path.startsWith("/") ? `local:${path}` : path;
        const nextOptions = activeDir ? Object.assign({ directory: activeDir }, options || {}) : options;
        return Server.RequestAsync(method, localPath, body, nextOptions);
    };
    const cleanupCreated = async (created) => {
        if (!created?.id || created.sessionID !== sessionId || created.action?.type !== "prompt" ||
            created.action?.prompt !== prompt || created.action?.to?.session !== sessionId) {
            return;
        }
        const cdir = typeof created.directory === "string" && !created.directory.includes("\0") ? created.directory : activeDir;
        const opts = cdir ? { directory: cdir, timeout: 10 } : { timeout: 10 };
        const target = `local:${AUTOMATIONS}/${Server.EncodeUri(created.id)}`;
        const deleted = await Server.RequestAsync("DELETE", target, null, opts).catch(() => null);
        if (!deleted?.ok && deleted?.status !== 404) {
            await Server.RequestAsync("POST", `${target}/pause`, null, opts).catch(() => null);
        }
    };
    return {
        IsLive: () => Boolean(isCurrent() && Server.IsLive()),
        EncodeUri: (s) => Server.EncodeUri(s),
        Invalidate: (s) => Server.Invalidate?.(s),
        async RequestAsync(method, path, body, options) {
            if (!isCurrent()) return null;
            const raw = typeof path === "string" ? path.replace(/^local:/, "") : "";
            const toggle = method === "POST" && raw.startsWith(`${AUTOMATIONS}/`) && /\/(?:pause|resume)$/.test(raw);
            const patch = method === "PATCH" && raw.startsWith(`${AUTOMATIONS}/`);
            if (toggle || patch) {
                const target = toggle ? raw.slice(0, raw.lastIndexOf("/")) : raw;
                const encodedId = target.slice(AUTOMATIONS.length + 1);
                let decodedId = "";
                try { decodedId = decodeURIComponent(encodedId); } catch { return null; }
                const check = await send("GET", target, null, options);
                if (!isCurrent()) return null;
                if (check?.status === 404) return check;
                const item = check?.json?.data;
                if (!check?.ok || !ownsAutomation(sessionId, activeDir, prompt, decodedId, item)) return null;
            }
            const res = await send(method, path, body, options);
            if (!isCurrent()) {
                if (res?.ok && method === "POST" && raw === AUTOMATIONS) {
                    await cleanupCreated(res.json?.data);
                }
                return null;
            }
            if (res?.ok && method === "POST" && raw === AUTOMATIONS) {
                const created = res.json?.data;
                if (!activeDir && typeof adoptCreatedDirectory === "function" &&
                    typeof created?.directory === "string" && created.directory && !created.directory.includes("\0")) {
                    activeDir = created.directory;
                    adoptCreatedDirectory(created.directory);
                }
                if (!created?.id || !ownsAutomation(sessionId, activeDir, prompt, created.id, created)) {
                    await cleanupCreated(created);
                    return null;
                }
            }
            return res;
        },
    };
}

async function openLeaderRoutinesAsync(camp) {
    const ctx = camp.ctx;
    const Dialog = safeService(ctx, "Dialog");
    const Toast = safeService(ctx, "Toast");
    const Store = safeService(ctx, "Store");
    const Server = safeService(ctx, "Server");
    const Servers = safeService(ctx, "Servers");
    const roster = camp.team.roster;
    const scope = roster.scope();
    const isCurrent = () => roster.isCurrent(scope);
    return runDialog({
        Dialog,
        Toast,
        name: "Camp leader",
        isCurrent,
        items: () => itemsForAsync(camp, "leader"),
        confirmBody: (_job, schedule) => defaultConfirmBody("leader", schedule),
        canKeepOff: (job) => hasRememberedScopeJob(Store, camp, scope, "leader", job.id),
        async apply({ id, schedule }) {
            if (!serverIsWritable(Server, Servers)) return false;
            return team.withTurn(Store, async () => {
                if (!isCurrent() || !serverIsWritable(Server, Servers)) return false;
                const jobs = readLeaderJobs(Store, scope);
                const job = jobs.find((j) => j.id === id);
                if (!job) return false;
                const leadersStore = Store.Value("camp-leaders", {});
                const scopeDir = scopeWorkspaceDir(scope, camp);
                const verifyLeaderSession = async (candidateId) => {
                    if (typeof candidateId !== "string" || !candidateId) return null;
                    const check = await Server.RequestAsync(
                        "GET",
                        `local:/api/session/${Server.EncodeUri(candidateId)}`,
                        null,
                        scopeDir ? { directory: scopeDir, timeout: 10 } : { timeout: 10 },
                    );
                    const data = check?.ok ? (check.json?.data || check.json) : null;
                    const sessionDir = typeof data?.location?.directory === "string" ? data.location.directory : "";
                    if (!isCurrent() || !data || sessionDir.includes("\0") || data.parentID || data.fork || data.time?.archived ||
                        data.location?.workspaceID || data.metadata?.campTeam ||
                        (data.agent && data.agent !== "camp-leader") ||
                        (scopeDir && sessionDir && sessionDir !== scopeDir) ||
                        (data.metadata?.campScope && data.metadata.campScope !== scope)) {
                        return null;
                    }
                    const priorDir = (!job.sessionId || job.sessionId === candidateId) &&
                        typeof job.directory === "string" && !job.directory.includes("\0")
                        ? job.directory
                        : "";
                    return { sessionId: candidateId, directory: sessionDir || scopeDir || priorDir };
                };
                const initialLeaders = leadersStore.Get() || {};
                const directScoped = scope && typeof initialLeaders[scope] === "string" ? initialLeaders[scope] : "";
                let verified = await verifyLeaderSession(
                    directScoped || scopedLeaderSessionId(initialLeaders, scope, camp.readOnboarding?.()),
                );
                if (!verified) {
                    const campLeader = (() => { try { return require("./camp_leader"); } catch { return null; } })();
                    if (campLeader && typeof campLeader.openLeader === "function") {
                        let opened = "";
                        try { opened = await campLeader.openLeader(camp, true, true); } catch { opened = ""; }
                        if (!isCurrent() || !serverIsWritable(Server, Servers)) return false;
                        const refreshedScoped = leadersStore.Get()?.[scope] || "";
                        verified = await verifyLeaderSession(opened || refreshedScoped);
                    }
                }
                if (!verified || !isCurrent() || !serverIsWritable(Server, Servers)) return false;
                const { sessionId, directory: dir } = verified;
                if (!leadersStore.Get()?.[scope]) {
                    leadersStore.Set({ ...(leadersStore.Get() || {}), [scope]: sessionId });
                }
                const nextJob = { ...job, on: schedule !== "off", sessionId, ...(dir ? { directory: dir } : {}) };
                if (nextJob.on) nextJob.schedule = schedule;
                const rememberedLeader = !nextJob.automationId ? findRememberedScopeJob(Store, camp, scope, "leader", id) : null;
                if (rememberedLeader?.automationId && (!rememberedLeader.prompt || rememberedLeader.prompt === nextJob.prompt)) {
                    nextJob.automationId = rememberedLeader.automationId;
                }
                const srv = scopedDirectoryServer(Server, {
                    directory: dir,
                    sessionId,
                    prompt: nextJob.prompt,
                    isCurrent,
                    adoptCreatedDirectory: !dir ? (assigned) => { nextJob.directory = assigned; } : null,
                });
                const err = await team.syncJobAsync(
                    { Server: srv, I18n: safeService(ctx, "I18n") },
                    { id: "leader", name: "Camp leader", sessionId, dir: nextJob.directory || dir },
                    nextJob,
                );
                if (err || (nextJob.on && !nextJob.automationId) || !isCurrent()) return false;
                Server.Invalidate?.(AUTOMATIONS);
                clearRememberedBuiltinJob(Store, scope, "leader", id);
                const nextJobs = jobs.map((j) => j.id === id ? nextJob : j);
                return saveLeaderJobs(Store, scope, nextJobs);
            });
        },
    });
}

async function openForAsync(camp, targetId) {
    if (!camp || !camp.team || !camp.team.roster) return false;
    if (targetId === "leader") return openLeaderRoutinesAsync(camp);
    const relays = relayMap(camp.ctx);
    const relayRun = relays && relays.get(targetId);
    if (typeof relayRun === "function") {
        return Boolean(await relayRun());
    }
    const ctx = camp.ctx;
    const Dialog = safeService(ctx, "Dialog");
    const Toast = safeService(ctx, "Toast");
    const Store = safeService(ctx, "Store");
    const Server = safeService(ctx, "Server");
    const Servers = safeService(ctx, "Servers");
    const Process = safeService(ctx, "Process");
    const I18n = safeService(ctx, "I18n");
    const roster = camp.team.roster;
    const scope = roster.scope();

    let member = (roster.team().members || []).find((m) => m.id === targetId);
    const preset = team.presetById(targetId);
    const knownChannel = Object.prototype.hasOwnProperty.call(DEFAULT_CHANNEL_JOBS, targetId);
    if ((!member || !member.ready) && preset && team.channelFor(preset) && serverIsWritable(Server, Servers) && typeof camp.teammates?.ensure === "function") {
        member = (await camp.teammates.ensure(preset)) || member;
    }
    if (!member && !preset && !knownChannel) {
        Toast?.Info?.("Teammate is not available in this workspace.");
        return false;
    }
    const knownTarget = KNOWN_TARGETS.find((t) => t.id === targetId);
    const displayName = (member && member.name) || (preset && preset.name) || (knownTarget && knownTarget.name) || targetId;
    const isChannel = Boolean((preset && team.channelFor(preset)) || knownChannel);
    const isCurrent = () => roster.isCurrent(scope);

    return runDialog({
        Dialog,
        Toast,
        name: displayName,
        isCurrent,
        items: () => itemsForAsync(camp, targetId),
        confirmBody: (job, schedule) => defaultConfirmBody(job.kind === "routine" ? "routine" : isChannel ? "channel" : member, schedule),
        canKeepOff: (job) => job.kind === "job" && hasRememberedScopeJob(Store, camp, scope, targetId, job.id),
        async apply({ id, job, schedule }) {
            if (isChannel) {
                const livePreset = team.presetById(targetId);
                if (!livePreset || !team.channelFor(livePreset) || !serverIsWritable(Server, Servers)) return false;
                const existing = team.channelMember(roster.team().members || [], livePreset, scope);
                if (!existing?.ready && typeof camp.teammates?.ensure === "function") {
                    await camp.teammates.ensure(livePreset);
                }
                if (!isCurrent() || !serverIsWritable(Server, Servers)) return false;
            }
            return team.withTurn(Store, async () => {
                if (!isCurrent()) return false;
                let latest = team.clone(roster.team());
                if (latest.rosterScope && latest.rosterScope !== scope) return false;
                latest.rosterScope = scope;
                let currentMember = latest.members.find((m) => m.id === targetId);
                if (isChannel) {
                    const livePreset = team.presetById(targetId);
                    if (!livePreset || !team.channelFor(livePreset) || !serverIsWritable(Server, Servers)) return false;
                    const verifiedChannel = team.channelMember(latest.members, livePreset, scope);
                    if (!verifiedChannel || !verifiedChannel.ready) return false;
                    currentMember = verifiedChannel;
                } else if (!currentMember && preset) {
                    if (!serverIsWritable(Server, Servers) || !Process) return false;
                    const seedMembers = latest.stage === "new" && latest.members.length === 0
                        ? team.READY_TEAM
                            .map((rid) => team.presetById(rid))
                            .filter((rp) => rp && !rp.pluginId && rp.id !== preset.id)
                            .map((rp) => ({ ...team.memberFromPreset(rp), scope }))
                        : [];
                    const candidate = { ...team.memberFromPreset(preset), scope };
                    const usable = camp.models?.usable?.();
                    const applied = await team.applyAsync({
                        Server,
                        Process,
                        I18n,
                        previous: latest,
                        scope,
                        model: usable ? { id: usable.modelId, providerID: usable.providerId, ...(usable.variant ? { variant: usable.variant } : {}) } : null,
                        cannotRun: camp.models?.cannotRun || (() => false),
                    }, { ...latest, stage: "done", members: [...latest.members, ...seedMembers, candidate] });
                    if (!applied.ok || !isCurrent()) return false;
                    latest = applied.team;
                    currentMember = latest.members.find((m) => m.id === targetId);
                }
                if (!currentMember) return false;

                if (job.kind === "routine") {
                    if ((Servers && typeof Servers.Current === "function" && Servers.Current() !== "local") ||
                        (Server && typeof Server.IsLocal === "function" && !Server.IsLocal())) {
                        return false;
                    }
                    const on = schedule !== "off";
                    const chosenSchedule = on ? schedule : job.schedule;
                    const scopedList = scopedRegisteredRoutines(camp, Store, currentMember.preset, scope);
                    let targetRoutineId = id;
                    if (id === "penny-books" && scopedList.length === 1) {
                        targetRoutineId = scopedList[0].id;
                    }
                    if (typeof camp.routines?.configure === "function") {
                        const registeredIds = typeof camp.routines.list === "function"
                            ? scopedList.map((r) => r.id)
                            : [targetRoutineId];
                        if (registeredIds.includes(targetRoutineId) || targetRoutineId === "penny-books") {
                            if (on && team.scheduleOf(chosenSchedule) && typeof camp.routines.reschedule === "function") {
                                await camp.routines.reschedule(currentMember.id, targetRoutineId, chosenSchedule);
                            }
                            await camp.routines.configure(currentMember.id, targetRoutineId, on);
                        }
                    }
                    if (targetRoutineId.startsWith("penny-books-") && typeof camp.pennyBooks?.pause === "function") {
                        const bizId = targetRoutineId.slice("penny-books-".length);
                        const biz = scopedPennyBusiness(camp, Store, scope, bizId);
                        if (biz && Boolean(biz.paused) === on) camp.pennyBooks.pause(bizId, !on);
                    }
                    const states = Object.assign({}, currentMember.routineStates || {});
                    if (targetRoutineId !== "penny-books") delete states["penny-books"];
                    states[targetRoutineId] = {
                        id: targetRoutineId,
                        on,
                        schedule: chosenSchedule,
                        automationId: states[targetRoutineId]?.automationId || `routine:${targetRoutineId}`,
                    };
                    currentMember.routineStates = states;
                    const saved = isCurrent() && roster.save(latest);
                    if (saved) camp.changed?.Fire?.();
                    return saved;
                }

                if (!serverIsWritable(Server, Servers)) return false;

                if (!isChannel && (!currentMember.sessionId || !currentMember.dir)) {
                    if (!Process) return false;
                    const usable = camp.models?.usable?.();
                    const applied = await team.applyAsync({
                        Server,
                        Process,
                        I18n,
                        previous: latest,
                        scope,
                        model: usable ? { id: usable.modelId, providerID: usable.providerId, ...(usable.variant ? { variant: usable.variant } : {}) } : null,
                        cannotRun: camp.models?.cannotRun || (() => false),
                    }, { ...latest, stage: "done" });
                    if (!applied.ok || !isCurrent()) return false;
                    latest = applied.team;
                    currentMember = latest.members.find((m) => m.id === targetId);
                    if (!currentMember) return false;
                }
                if (!currentMember.sessionId || !currentMember.dir) return false;

                if (!Array.isArray(currentMember.jobs) || !currentMember.jobs.length) {
                    const livePreset = team.presetById(targetId);
                    if (isChannel) currentMember.jobs = channelDescriptorJobs(camp, livePreset || targetId);
                    else if (livePreset) {
                        const presetJobs = team.memberFromPreset(livePreset).jobs;
                        currentMember.jobs = presetJobs.length ? presetJobs : defaultBuiltinJobs(targetId);
                    } else {
                        currentMember.jobs = defaultBuiltinJobs(targetId);
                    }
                }
                const targetJob = (currentMember.jobs || []).find((j) => j.id === id);
                if (!targetJob) return false;
                const updatedJob = { ...targetJob, on: schedule !== "off" };
                if (updatedJob.on) updatedJob.schedule = schedule;
                const rememberedJob = !updatedJob.automationId ? findRememberedScopeJob(Store, camp, scope, targetId, id) : null;
                if (rememberedJob?.automationId && (!rememberedJob.prompt || rememberedJob.prompt === updatedJob.prompt)) {
                    updatedJob.automationId = rememberedJob.automationId;
                }

                const srv = scopedDirectoryServer(Server, {
                    directory: currentMember.dir,
                    sessionId: currentMember.sessionId,
                    prompt: updatedJob.prompt,
                    isCurrent,
                });
                const err = await team.syncJobAsync({ Server: srv, I18n }, currentMember, updatedJob);
                if (err || (updatedJob.on && !updatedJob.automationId) || !isCurrent()) return false;
                Server.Invalidate?.(AUTOMATIONS);

                currentMember.jobs = currentMember.jobs.map((j) => j.id === id ? updatedJob : j);
                if (isChannel) {
                    const livePreset = team.presetById(targetId);
                    if (!livePreset || !team.channelMember(latest.members, livePreset, scope)) return false;
                }
                if (!isCurrent() || !roster.save(latest)) return false;
                const rState = relayState(ctx);
                if (rState) pruneRelayHandled(rState, relayKey(scope, targetId));
                clearRememberedBuiltinJob(Store, scope, targetId, id);
                try {
                    const livePreset = team.presetById(targetId);
                    if (livePreset && livePreset.pluginId) owners.refreshPlugin(livePreset);
                    else owners.mark(latest);
                } catch {}
                camp.changed?.Fire?.();
                return true;
            });
        },
    });
}

function localRoutedSessionId(App, Sessions, Servers) {
    if (Servers && typeof Servers.Current === "function" && Servers.Current() !== "local") return "";
    const route = App && typeof App.Route === "function" ? App.Route() : null;
    if (route && typeof route.kind === "string" && route.kind) {
        if (route.kind !== "session") return "";
        if (typeof route.server === "string" && route.server && route.server !== "local") return "";
        return typeof route.sessionId === "string" ? route.sessionId : "";
    }
    const routed = Sessions && typeof Sessions.Routed === "function" ? Sessions.Routed() : null;
    if (routed && typeof routed.serverId === "string" && routed.serverId && routed.serverId !== "local") return "";
    return routed && typeof routed.id === "string" ? routed.id : "";
}

function activeTargetId(camp, rawArg) {
    const arg = typeof rawArg === "string" ? rawArg.trim().toLowerCase() : "";
    if (arg) {
        if (arg === "leader" || arg === "camp leader" || arg === "camp-leader") return "leader";
        const saved = camp.team?.roster?.team?.()?.members || [];
        const byMember = saved.find((m) => m && (m.id.toLowerCase() === arg || String(m.name || "").toLowerCase() === arg));
        if (byMember) return byMember.id;
        const byKnown = KNOWN_TARGETS.find((t) => t.id === arg || t.name.toLowerCase() === arg);
        if (byKnown) return byKnown.id;
        const byPreset = (team.PRESETS || []).find((p) => p && (p.id.toLowerCase() === arg || String(p.name || "").toLowerCase() === arg));
        if (byPreset) return byPreset.id;
        return "";
    }
    const Servers = safeService(camp.ctx, "Servers");
    if (Servers && typeof Servers.Current === "function" && Servers.Current() !== "local") return "";
    const App = safeService(camp.ctx, "App");
    const route = App && typeof App.Route === "function" ? App.Route() : null;
    if (route && typeof route.server === "string" && route.server && route.server !== "local") return "";
    if (route && route.kind === "settings") return "";
    const page = camp.pages?.currentPage?.() || "";
    if ((!route?.kind || route.kind === "page") && page === "leader") return "leader";
    if ((!route?.kind || route.kind === "page") && page === "member") {
        const shown = route?.pageParam || camp.pages?.pageData?.() || "";
        if (shown) return shown;
    }
    const Sessions = safeService(camp.ctx, "Sessions");
    const Store = safeService(camp.ctx, "Store");
    const Layout = safeService(camp.ctx, "Layout");
    let sessionId = localRoutedSessionId(App, Sessions, Servers);
    if (!sessionId) return "";
    const rootSessionId = sessionId;
    const scope = camp.team?.roster?.scope?.() || "";
    const expectedScopeHash = scope ? team.scopeId(scope) : "";
    const leaders = Store ? Store.Value("camp-leaders", {}).Get() : null;
    const leaderId = scopedLeaderSessionId(leaders, scope, camp.readOnboarding?.());
    const scopedFixedLeader = scope ? `ses_camp_leader_${expectedScopeHash}` : "ses_camp_leader";
    const saved = camp.team?.roster?.team?.()?.members || [];
    const seen = new Set();
    while (sessionId && !seen.has(sessionId) && seen.size < 8) {
        const info = typeof Sessions?.Get === "function" ? Sessions.Get(sessionId) : null;
        if (info?.location?.workspaceID) return "";
        if ((leaderId && sessionId === leaderId) || sessionId === scopedFixedLeader) return "leader";
        const matched = saved.find((m) => m && m.sessionId === sessionId);
        if (matched) return matched.id;
        const fixedMatch = /^ses_camp_team_(?:([a-f0-9]+)_)?([a-z0-9-]+)$/.exec(sessionId);
        if (fixedMatch && (!fixedMatch[1] || !expectedScopeHash || fixedMatch[1] === expectedScopeHash)) {
            return fixedMatch[2];
        }
        seen.add(sessionId);
        sessionId = (info && (info.parentId || info.parentID)) || "";
    }
    if (Layout && typeof Layout.PanelState === "function") {
        const openPlugin = (team.PRESETS || []).find((p) =>
            p && p.pluginId && p.panelId && !team.channelFor(p) && Layout.PanelState(p.panelId, rootSessionId) === "visible",
        );
        if (openPlugin) return openPlugin.id;
    }
    return "";
}

async function openActiveOrPickAsync(camp, rawArg) {
    const trimmedArg = typeof rawArg === "string" ? rawArg.trim() : "";
    const direct = activeTargetId(camp, rawArg);
    if (direct) return openForAsync(camp, direct);
    if (trimmedArg) {
        const Toast = safeService(camp.ctx, "Toast");
        Toast?.Info?.("Teammate is not available in this workspace.");
        return false;
    }
    const Dialog = safeService(camp.ctx, "Dialog");
    if (!Dialog || typeof Dialog.SelectAsync !== "function") return false;
    const saved = camp.team?.roster?.team?.()?.members || [];
    const sidebar = typeof team.sidebarMembers === "function" ? team.sidebarMembers(saved) : saved;
    const options = [{ value: "leader", label: "Camp leader", description: "Coordinator" }];
    const seen = new Set(["leader"]);
    for (const m of sidebar) {
        if (!m || !m.id || seen.has(m.id)) continue;
        seen.add(m.id);
        options.push({ value: m.id, label: m.name || m.id, description: m.role || "" });
    }
    for (const preset of team.PRESETS) {
        if (!preset || seen.has(preset.id)) continue;
        seen.add(preset.id);
        options.push({ value: preset.id, label: preset.name, description: preset.role || "" });
    }
    const picked = await Dialog.SelectAsync({ title: "Choose a teammate", options });
    if (!picked) return false;
    return openForAsync(camp, picked);
}

function sameUserWorkspaceSwitch(prevScope, nextScope) {
    if (!prevScope || !nextScope || prevScope === nextScope) return false;
    try {
        const a = JSON.parse(prevScope);
        const b = JSON.parse(nextScope);
        return Array.isArray(a) && Array.isArray(b) && a.length >= 5 && b.length >= 5 &&
            typeof a[0] === "string" && a[0] === b[0] &&
            typeof a[1] === "string" && Boolean(a[1]) && a[1] === b[1];
    } catch {
        return false;
    }
}

function scopeOwnerIdentity(scope) {
    try {
        const a = JSON.parse(scope);
        if (Array.isArray(a) && a.length >= 2) return `${a[0]}\0${a[1]}`;
    } catch {}
    return typeof scope === "string" && scope ? `raw:${scope}` : "";
}

function scopeUserId(scope) {
    try {
        const a = JSON.parse(scope);
        if (Array.isArray(a) && typeof a[1] === "string") return a[1];
    } catch {}
    return "";
}

function installWorkspaceRecovery(camp, disposed) {
    const ctx = camp.ctx;
    const Store = safeService(ctx, "Store");
    const Server = safeService(ctx, "Server");
    const Servers = safeService(ctx, "Servers");
    if (!Store || !Server || !camp.team?.roster) return null;
    const roster = camp.team.roster;
    const rostersStore = Store.Value("camp-rosters", { contexts: {} });
    const pausedStore = Store.Value("camp-channel-routines", { entries: {} });
    const onboardingStore = Store.Value("onboarding", {});
    const loginStore = Store.Value("ollie-account", {});
    let currentScope = roster.scope();
    let wasSignedIn = isSignedInCamp(camp, Store);
    let lastOwner = scopeOwnerIdentity(currentScope);
    const currentLoginProfile = () => {
        const ob = camp?.readOnboarding?.() || onboardingStore.Get() || {};
        const uid = ob.account !== "out" && ob.account !== "none" && typeof ob.userId === "string" ? ob.userId.trim() : "";
        const st = loginStore.Get() || {};
        return uid && st.userId === uid && typeof st.profile === "string" ? st.profile.trim() : "";
    };
    let lastLoginProfile = currentLoginProfile();
    let ownerEpoch = 0;
    let retryHandle = null;
    let retryAttempts = 0;
    let chain = Promise.resolve();

    function cancelPendingPauseRetry() {
        if (retryHandle !== null && typeof task !== "undefined" && typeof task?.cancel === "function") {
            task.cancel(retryHandle);
        }
        retryHandle = null;
    }

    function pauseKey(scope) {
        return JSON.stringify(["builtin", scope]);
    }

    function pendingPauseKey(scope) {
        return JSON.stringify(["pending-pause", scope]);
    }

    function readPaused(key) {
        const rows = pausedStore.Get()?.entries?.[key];
        return Array.isArray(rows) ? rows : [];
    }

    function writePaused(key, rows) {
        const entries = Object.assign({}, pausedStore.Get()?.entries || {});
        if (rows && rows.length) entries[key] = rows;
        else delete entries[key];
        pausedStore.Set({ entries });
    }

    function setPendingPause(scope, remember) {
        if (!scope) return;
        const k = pendingPauseKey(scope);
        const entries = Object.assign({}, pausedStore.Get()?.entries || {});
        const prev = entries[k];
        const nextRemember = prev && typeof prev === "object" ? Boolean(prev.remember && remember) : Boolean(remember);
        entries[k] = { remember: nextRemember };
        pausedStore.Set({ entries });
    }

    function clearPendingPause(scope) {
        if (!scope) return;
        const k = pendingPauseKey(scope);
        const cur = pausedStore.Get()?.entries || {};
        if (!Object.prototype.hasOwnProperty.call(cur, k)) return;
        const entries = Object.assign({}, cur);
        delete entries[k];
        pausedStore.Set({ entries });
        if (!listPendingPauses().length) {
            retryAttempts = 0;
            cancelPendingPauseRetry();
        }
    }

    function clearResumablePendingPause(scope) {
        if (!scope) return;
        const k = pendingPauseKey(scope);
        const cur = pausedStore.Get()?.entries || {};
        const item = cur[k];
        if (!item || !item.remember) return;
        const entries = Object.assign({}, cur);
        delete entries[k];
        pausedStore.Set({ entries });
        if (!listPendingPauses().length) {
            retryAttempts = 0;
            cancelPendingPauseRetry();
        }
    }

    function listPendingPauses() {
        const cur = pausedStore.Get()?.entries || {};
        const out = [];
        for (const [k, v] of Object.entries(cur)) {
            let parsed;
            try { parsed = JSON.parse(k); } catch { parsed = null; }
            if (Array.isArray(parsed) && parsed[0] === "pending-pause" && typeof parsed[1] === "string" && parsed[1]) {
                out.push({ scope: parsed[1], remember: Boolean(v && v.remember) });
            }
        }
        return out;
    }

    function clearRelayEntriesForScope(scope) {
        if (!scope) return;
        const currentEntries = pausedStore.Get()?.entries || {};
        const nextEntries = {};
        let changed = false;
        for (const [k, v] of Object.entries(currentEntries)) {
            let parsed;
            try { parsed = JSON.parse(k); } catch { parsed = null; }
            if (isRelayPauseEntryKey(parsed, "", scope)) {
                changed = true;
            } else {
                nextEntries[k] = v;
            }
        }
        if (changed) pausedStore.Set({ entries: nextEntries });
    }

    function clearForeignBuiltinEntries(keepScope) {
        const keepOwner = scopeOwnerIdentity(keepScope);
        const signedIn = isSignedInCamp(camp, Store);
        const loginProfile = currentLoginProfile();
        const ob = camp?.readOnboarding?.() || onboardingStore.Get() || {};
        const liveUser = signedIn && typeof ob.userId === "string" ? ob.userId.trim() : "";
        const rawLogin = loginStore.Get() || {};
        const loginMismatch = Boolean(rawLogin.userId && liveUser && rawLogin.userId !== liveUser);
        const currentEntries = pausedStore.Get()?.entries || {};
        const nextEntries = {};
        let changed = false;
        for (const [k, v] of Object.entries(currentEntries)) {
            let parsed;
            try { parsed = JSON.parse(k); } catch { parsed = null; }
            if (Array.isArray(parsed) && parsed[0] === "builtin" && typeof parsed[1] === "string") {
                const entryUser = scopeUserId(parsed[1]);
                if (scopeOwnerIdentity(parsed[1]) !== keepOwner || (!signedIn && entryUser && entryUser !== "local")) {
                    changed = true;
                    continue;
                }
            } else if (Array.isArray(parsed) && parsed[0] === "pending-pause" && typeof parsed[1] === "string") {
                const entryUser = scopeUserId(parsed[1]);
                if ((scopeOwnerIdentity(parsed[1]) !== keepOwner || (!signedIn && entryUser && entryUser !== "local")) &&
                    v && v.remember) {
                    nextEntries[k] = { remember: false };
                    changed = true;
                    continue;
                }
            } else if (Array.isArray(parsed) && parsed.length === 5 && parsed[0] !== "builtin" && parsed[0] !== "pending-pause") {
                const relayScope = typeof parsed[3] === "string" ? parsed[3] : "";
                if (!signedIn || loginMismatch || !relayScope || scopeOwnerIdentity(relayScope) !== keepOwner ||
                    (loginProfile && parsed[2] !== loginProfile)) {
                    changed = true;
                    continue;
                }
            }
            nextEntries[k] = v;
        }
        if (changed) pausedStore.Set({ entries: nextEntries });
    }

    function syncAuthBoundary(keepScope = roster.scope()) {
        const nowSignedIn = isSignedInCamp(camp, Store);
        const nowOwner = scopeOwnerIdentity(keepScope);
        const nowProfile = currentLoginProfile();
        const signedOutTransition = wasSignedIn && !nowSignedIn;
        const ownerChanged = Boolean(lastOwner && nowOwner && nowOwner !== lastOwner);
        const profileChanged = Boolean(lastLoginProfile && nowProfile !== lastLoginProfile);
        const signStateFlipped = nowSignedIn !== wasSignedIn;
        wasSignedIn = nowSignedIn;
        if (nowOwner) lastOwner = nowOwner;
        lastLoginProfile = nowProfile;
        if (signedOutTransition || ownerChanged || profileChanged || signStateFlipped) {
            ownerEpoch += 1;
            clearForeignBuiltinEntries(keepScope);
            return true;
        }
        if (nowProfile) clearForeignBuiltinEntries(keepScope);
        return false;
    }

    function canStillRememberScope(scope, startEpoch) {
        if (disposed() || !scope) return false;
        if (startEpoch !== undefined && startEpoch !== ownerEpoch) return false;
        const liveScope = roster.scope();
        if (!liveScope || scopeOwnerIdentity(scope) !== scopeOwnerIdentity(liveScope)) return false;
        const entryUser = scopeUserId(scope);
        const signedIn = isSignedInCamp(camp, Store);
        if (entryUser && entryUser !== "local") {
            const ob = camp?.readOnboarding?.() || onboardingStore.Get() || {};
            const liveUser = typeof ob.userId === "string" ? ob.userId.trim() : "";
            if (!signedIn || liveUser !== entryUser) return false;
        } else if (signedIn) {
            return false;
        }
        const curPending = pausedStore.Get()?.entries?.[pendingPauseKey(scope)];
        if (curPending && typeof curPending === "object" && curPending.remember === false) return false;
        return true;
    }

    function schedulePendingPauseRetry() {
        if (disposed() || retryHandle !== null || retryAttempts >= 4) return;
        if (typeof task === "undefined" || typeof task?.delay !== "function") return;
        retryAttempts += 1;
        const token = task.delay(0.5, () => {
            if (retryHandle === token) retryHandle = null;
            if (!disposed()) queueResumeCurrent();
        });
        retryHandle = token;
    }

    function serverWritable() {
        return !disposed() && serverIsWritable(Server, Servers);
    }

    async function pauseScopeAsync(scope, remember, startEpoch = ownerEpoch) {
        if (disposed() || !scope) return;
        syncAuthBoundary();
        let effectiveRemember = Boolean(remember && canStillRememberScope(scope, startEpoch));
        const returnedSameSession = () => roster.isCurrent(scope) && canStillRememberScope(scope, startEpoch);
        if (returnedSameSession()) {
            clearPendingPause(scope);
            return;
        }
        const key = pauseKey(scope);
        const priorRemembered = effectiveRemember ? readPaused(key) : [];
        if (!effectiveRemember) {
            writePaused(key, []);
            clearRelayEntriesForScope(scope);
        }
        if (!serverWritable()) {
            setPendingPause(scope, effectiveRemember);
            return;
        }
        const contextEntry = rostersStore.Get()?.contexts?.[scope];
        if (!contextEntry) {
            clearPendingPause(scope);
            return;
        }
        const confirmed = [];
        const teamUpdates = [];
        const leaderUpdates = [];
        const snapshotMembers = Array.isArray(contextEntry.team?.members) ? team.clone(contextEntry.team.members) : [];
        let interrupted = false;
        let transientFailure = false;

        for (const member of snapshotMembers) {
            if (interrupted && (disposed() || returnedSameSession() || !serverWritable())) break;
            if (!member || !member.id) continue;
            if (team.channelFor(team.pluginFor(member)) && isRelayManaged(ctx, scope, member.id)) continue;
            for (const job of member.jobs || []) {
                if (!job || !job.on || !job.automationId) continue;
                if (disposed() || returnedSameSession() || !serverWritable()) {
                    interrupted = true;
                    break;
                }
                const path = `local:${AUTOMATIONS}/${Server.EncodeUri(job.automationId)}`;
                const opts = member.dir ? { directory: member.dir, timeout: 10 } : { timeout: 10 };
                const check = await Server.RequestAsync("GET", path, null, opts).catch(() => null);
                if (disposed() || returnedSameSession() || !serverWritable()) {
                    interrupted = true;
                    break;
                }
                if (check?.status === 404) {
                    teamUpdates.push({ memberId: member.id, jobId: job.id, automationId: job.automationId, notFound: true });
                    continue;
                }
                if (!check?.ok) {
                    interrupted = true;
                    transientFailure = true;
                    continue;
                }
                const item = check.json?.data;
                if (!ownsAutomation(member.sessionId, member.dir, job.prompt, job.automationId, item)) continue;
                if (item.status === "paused") {
                    teamUpdates.push({ memberId: member.id, jobId: job.id, automationId: job.automationId, notFound: false });
                    continue;
                }
                const res = await Server.RequestAsync("POST", `${path}/pause`, null, opts).catch(() => null);
                if (res?.ok || res?.status === 404) {
                    const notFound = res?.status === 404;
                    teamUpdates.push({ memberId: member.id, jobId: job.id, automationId: job.automationId, notFound });
                    if (effectiveRemember && !notFound && job.id) {
                        confirmed.push({
                            memberId: member.id,
                            id: job.id,
                            automationId: job.automationId,
                            sessionId: member.sessionId || "",
                            directory: member.dir || "",
                            schedule: job.schedule,
                            prompt: job.prompt,
                        });
                    }
                } else {
                    interrupted = true;
                    transientFailure = true;
                }
                if (disposed() || returnedSameSession() || !serverWritable()) {
                    interrupted = true;
                    break;
                }
            }
        }

        const snapshotLeaderJobs = Array.isArray(contextEntry.leaderJobs) ? team.clone(contextEntry.leaderJobs) : [];
        const leadersMap = Store.Value("camp-leaders", {}).Get() || {};
        const scopedLeaderId = typeof leadersMap[scope] === "string" ? leadersMap[scope] : "";
        for (const job of snapshotLeaderJobs) {
            if (interrupted && (disposed() || returnedSameSession() || !serverWritable())) break;
            if (!job || !job.on || !job.automationId) continue;
            if (disposed() || returnedSameSession() || !serverWritable()) {
                interrupted = true;
                break;
            }
            let leaderDir = job.directory || scopeWorkspaceDir(scope, camp);
            const expectedLeaderSession = job.sessionId || scopedLeaderId;
            if (!expectedLeaderSession) continue;
            if (!leaderDir) {
                const sessCheck = await Server.RequestAsync(
                    "GET",
                    `local:/api/session/${Server.EncodeUri(expectedLeaderSession)}`,
                    null,
                    { timeout: 10 },
                ).catch(() => null);
                if (disposed() || returnedSameSession() || !serverWritable()) {
                    interrupted = true;
                    break;
                }
                if (!sessCheck?.ok && sessCheck?.status !== 404) {
                    interrupted = true;
                    transientFailure = true;
                    continue;
                }
                const sessData = sessCheck?.ok ? (sessCheck.json?.data || sessCheck.json) : null;
                if (typeof sessData?.location?.directory === "string" && !sessData.location.directory.includes("\0")) {
                    leaderDir = sessData.location.directory;
                }
            }
            const path = `local:${AUTOMATIONS}/${Server.EncodeUri(job.automationId)}`;
            const opts = leaderDir ? { directory: leaderDir, timeout: 10 } : { timeout: 10 };
            const check = await Server.RequestAsync("GET", path, null, opts).catch(() => null);
            if (disposed() || returnedSameSession() || !serverWritable()) {
                interrupted = true;
                break;
            }
            if (check?.status === 404) {
                leaderUpdates.push({ jobId: job.id, automationId: job.automationId, notFound: true });
                continue;
            }
            if (!check?.ok) {
                interrupted = true;
                transientFailure = true;
                continue;
            }
            const item = check.json?.data;
            if (!ownsAutomation(expectedLeaderSession, leaderDir, job.prompt, job.automationId, item)) continue;
            if (item.status === "paused") {
                leaderUpdates.push({ jobId: job.id, automationId: job.automationId, notFound: false });
                continue;
            }
            const res = await Server.RequestAsync("POST", `${path}/pause`, null, opts).catch(() => null);
            if (res?.ok || res?.status === 404) {
                const notFound = res?.status === 404;
                leaderUpdates.push({ jobId: job.id, automationId: job.automationId, notFound });
                if (effectiveRemember && !notFound && job.id) {
                    confirmed.push({
                        memberId: "leader",
                        id: job.id,
                        automationId: job.automationId,
                        sessionId: item.sessionID || expectedLeaderSession,
                        directory: leaderDir,
                        schedule: job.schedule,
                        prompt: job.prompt,
                    });
                }
            } else {
                interrupted = true;
                transientFailure = true;
            }
            if (disposed() || returnedSameSession() || !serverWritable()) {
                interrupted = true;
                break;
            }
        }

        syncAuthBoundary();
        effectiveRemember = Boolean(effectiveRemember && canStillRememberScope(scope, startEpoch));
        if (effectiveRemember) {
            const keepPrior = (old) => {
                if (!old || !old.id || !old.automationId) return false;
                if (confirmed.some((c) => c.memberId === old.memberId && c.id === old.id)) return false;
                if (old.memberId === "leader") {
                    if (leaderUpdates.some((u) => u.jobId === old.id && u.notFound)) return false;
                    return snapshotLeaderJobs.some((j) => j && j.id === old.id && j.automationId === old.automationId && j.prompt === old.prompt);
                }
                if (teamUpdates.some((u) => u.memberId === old.memberId && u.jobId === old.id && u.notFound)) return false;
                const m = snapshotMembers.find((item) => item && item.id === old.memberId);
                return Boolean(m && (m.jobs || []).some((j) => j && j.id === old.id && j.automationId === old.automationId && j.prompt === old.prompt));
            };
            writePaused(key, priorRemembered.filter(keepPrior).concat(confirmed));
        } else {
            writePaused(key, []);
            clearRelayEntriesForScope(scope);
        }
        if (interrupted && !returnedSameSession()) {
            setPendingPause(scope, effectiveRemember);
            if (transientFailure && serverWritable()) schedulePendingPauseRetry();
        } else {
            clearPendingPause(scope);
        }
        if (disposed() || (!teamUpdates.length && !leaderUpdates.length)) return;

        if (roster.isCurrent(scope)) {
            let changedCurrentTeam = false;
            const liveTeam = team.clone(roster.team());
            if (liveTeam.rosterScope === scope && Array.isArray(liveTeam.members)) {
                for (const u of teamUpdates) {
                    const m = liveTeam.members.find((item) => item && item.id === u.memberId);
                    const j = m && (m.jobs || []).find((item) => item && item.id === u.jobId && item.automationId === u.automationId);
                    if (!j) continue;
                    if (j.on || u.notFound) {
                        j.on = false;
                        if (u.notFound) j.automationId = "";
                        changedCurrentTeam = true;
                    }
                }
                if (changedCurrentTeam) roster.save(liveTeam);
            }
            if (leaderUpdates.length) {
                let changedCurrentLeader = false;
                const liveLeaderJobs = readLeaderJobs(Store, scope);
                for (const u of leaderUpdates) {
                    const j = liveLeaderJobs.find((item) => item && item.id === u.jobId && item.automationId === u.automationId);
                    if (!j) continue;
                    if (j.on || u.notFound) {
                        j.on = false;
                        if (u.notFound) j.automationId = "";
                        changedCurrentLeader = true;
                    }
                }
                if (changedCurrentLeader) saveLeaderJobs(Store, scope, liveLeaderJobs);
            }
            Server.Invalidate?.(AUTOMATIONS);
            return;
        }

        const latestState = rostersStore.Get() || { contexts: {} };
        const curEntry = latestState.contexts?.[scope];
        if (!curEntry || disposed()) return;
        let changedTeam = false;
        let changedLeader = false;
        const freshTeam = curEntry.team ? team.clone(curEntry.team) : null;
        if (freshTeam && Array.isArray(freshTeam.members)) {
            for (const u of teamUpdates) {
                const m = freshTeam.members.find((item) => item && item.id === u.memberId);
                const j = m && (m.jobs || []).find((item) => item && item.id === u.jobId && item.automationId === u.automationId);
                if (!j) continue;
                if (j.on || u.notFound) {
                    j.on = false;
                    if (u.notFound) j.automationId = "";
                    changedTeam = true;
                }
            }
        }
        const freshLeaderJobs = Array.isArray(curEntry.leaderJobs) ? team.clone(curEntry.leaderJobs) : null;
        if (freshLeaderJobs) {
            for (const u of leaderUpdates) {
                const j = freshLeaderJobs.find((item) => item && item.id === u.jobId && item.automationId === u.automationId);
                if (!j) continue;
                if (j.on || u.notFound) {
                    j.on = false;
                    if (u.notFound) j.automationId = "";
                    changedLeader = true;
                }
            }
        }
        if (changedTeam || changedLeader) {
            rostersStore.Set({
                ...latestState,
                contexts: {
                    ...(latestState.contexts || {}),
                    [scope]: {
                        ...curEntry,
                        revision: (curEntry.revision || 0) + 1,
                        ...(changedTeam && freshTeam ? { team: freshTeam } : {}),
                        ...(changedLeader && freshLeaderJobs ? { leaderJobs: freshLeaderJobs } : {}),
                    },
                },
            });
            Server.Invalidate?.(AUTOMATIONS);
        }
    }

    async function resumeScopeAsync(scope, startEpoch = ownerEpoch) {
        if (disposed() || !roster.isCurrent(scope) || !serverWritable()) return;
        syncAuthBoundary();
        if (!canStillRememberScope(scope, startEpoch)) return;
        const key = pauseKey(scope);
        const remembered = readPaused(key);
        if (!remembered.length) return;
        const initialTeam = roster.team();
        if (initialTeam.rosterScope !== scope) return;
        const remaining = [];
        const resumedMembers = [];
        const resumedLeaders = [];
        const leadersMap = Store.Value("camp-leaders", {}).Get() || {};
        const leaderSessionId = scopedLeaderSessionId(leadersMap, scope, camp.readOnboarding?.());

        for (let idx = 0; idx < remembered.length; idx += 1) {
            if (disposed() || !roster.isCurrent(scope) || !serverWritable()) {
                remaining.push(...remembered.slice(idx));
                break;
            }
            const row = remembered[idx];
            if (!row || !row.automationId || !row.id) continue;
            if (row.memberId === "leader") {
                const curLeaderJobs = readLeaderJobs(Store, scope);
                const lJob = curLeaderJobs.find((j) => j.id === row.id && j.prompt === row.prompt);
                if (!lJob) continue;
                let leaderDir = row.directory || lJob.directory || scopeWorkspaceDir(scope, camp);
                const expectedSession = row.sessionId || lJob.sessionId || leaderSessionId;
                if (!expectedSession) continue;
                if (!leaderDir) {
                    const sessCheck = await Server.RequestAsync(
                        "GET",
                        `local:/api/session/${Server.EncodeUri(expectedSession)}`,
                        null,
                        { timeout: 10 },
                    ).catch(() => null);
                    if (disposed() || !roster.isCurrent(scope) || !serverWritable()) {
                        remaining.push(...remembered.slice(idx));
                        break;
                    }
                    if (!sessCheck?.ok && sessCheck?.status !== 404) {
                        remaining.push(row);
                        continue;
                    }
                    const sessData = sessCheck?.ok ? (sessCheck.json?.data || sessCheck.json) : null;
                    if (typeof sessData?.location?.directory === "string" && !sessData.location.directory.includes("\0")) {
                        leaderDir = sessData.location.directory;
                    }
                }
                const path = `local:${AUTOMATIONS}/${Server.EncodeUri(row.automationId)}`;
                const opts = leaderDir ? { directory: leaderDir, timeout: 10 } : { timeout: 10 };
                const check = await Server.RequestAsync("GET", path, null, opts).catch(() => null);
                if (disposed() || !roster.isCurrent(scope) || !serverWritable()) {
                    remaining.push(...remembered.slice(idx));
                    break;
                }
                if (check?.status === 404) {
                    resumedLeaders.push({ ...row, notFound: true });
                    continue;
                }
                const item = check?.json?.data;
                if (!check?.ok) {
                    remaining.push(row);
                    continue;
                }
                if (!ownsAutomation(expectedSession, leaderDir, row.prompt, row.automationId, item)) continue;
                if (item.status === "active") {
                    resumedLeaders.push({ ...row, sessionId: expectedSession, directory: leaderDir, notFound: false });
                    continue;
                }
                const res = await Server.RequestAsync("POST", `${path}/resume`, null, opts).catch(() => null);
                if (res?.ok) {
                    resumedLeaders.push({ ...row, sessionId: expectedSession, directory: leaderDir, notFound: false });
                } else if (res?.status === 404) {
                    resumedLeaders.push({ ...row, notFound: true });
                } else {
                    remaining.push(row);
                }
                if (disposed() || !roster.isCurrent(scope) || !serverWritable()) {
                    remaining.push(...remembered.slice(idx + 1));
                    break;
                }
                continue;
            }

            const curMembers = roster.team().members || [];
            const member = curMembers.find((m) => m && m.id === row.memberId);
            const job = member && (member.jobs || []).find((j) => j.id === row.id && j.prompt === row.prompt);
            if (!member || !job) continue;
            const dir = member.dir || row.directory || "";
            const expectedSession = member.sessionId || row.sessionId || "";
            if (!expectedSession) continue;
            const path = `local:${AUTOMATIONS}/${Server.EncodeUri(row.automationId)}`;
            const opts = dir ? { directory: dir, timeout: 10 } : { timeout: 10 };
            const check = await Server.RequestAsync("GET", path, null, opts).catch(() => null);
            if (disposed() || !roster.isCurrent(scope) || !serverWritable()) {
                remaining.push(...remembered.slice(idx));
                break;
            }
            if (check?.status === 404) {
                resumedMembers.push({ ...row, notFound: true });
                continue;
            }
            const item = check?.json?.data;
            if (!check?.ok) {
                remaining.push(row);
                continue;
            }
            if (!ownsAutomation(expectedSession, dir, row.prompt, row.automationId, item)) continue;
            if (item.status === "active") {
                resumedMembers.push({ ...row, notFound: false });
                continue;
            }
            const res = await Server.RequestAsync("POST", `${path}/resume`, null, opts).catch(() => null);
            if (res?.ok) {
                resumedMembers.push({ ...row, notFound: false });
            } else if (res?.status === 404) {
                resumedMembers.push({ ...row, notFound: true });
            } else {
                remaining.push(row);
            }
            if (disposed() || !roster.isCurrent(scope) || !serverWritable()) {
                remaining.push(...remembered.slice(idx + 1));
                break;
            }
        }

        syncAuthBoundary();
        writePaused(key, canStillRememberScope(scope, startEpoch) ? remaining : []);
        if (disposed()) return;

        if (!roster.isCurrent(scope)) {
            if (!resumedMembers.length && !resumedLeaders.length) return;
            const latestState = rostersStore.Get() || { contexts: {} };
            const curEntry = latestState.contexts?.[scope];
            if (!curEntry) return;
            let changedStoredTeam = false;
            let changedStoredLeader = false;
            const freshTeam = curEntry.team ? team.clone(curEntry.team) : null;
            if (freshTeam && Array.isArray(freshTeam.members)) {
                for (const r of resumedMembers) {
                    const member = freshTeam.members.find((m) => m && m.id === r.memberId);
                    const job = member && (member.jobs || []).find((j) => j.id === r.id && j.prompt === r.prompt);
                    if (!job) continue;
                    if (r.notFound) {
                        if (job.on || job.automationId === r.automationId) {
                            job.on = false;
                            if (job.automationId === r.automationId) job.automationId = "";
                            changedStoredTeam = true;
                        }
                    } else {
                        job.on = true;
                        job.automationId = r.automationId;
                        if (team.scheduleOf(r.schedule)) job.schedule = r.schedule;
                        changedStoredTeam = true;
                    }
                }
            }
            const freshLeaderJobs = Array.isArray(curEntry.leaderJobs) ? team.clone(curEntry.leaderJobs) : null;
            if (freshLeaderJobs) {
                for (const r of resumedLeaders) {
                    const lJob = freshLeaderJobs.find((j) => j.id === r.id && j.prompt === r.prompt);
                    if (!lJob) continue;
                    if (r.notFound) {
                        if (lJob.on || lJob.automationId === r.automationId) {
                            lJob.on = false;
                            if (lJob.automationId === r.automationId) lJob.automationId = "";
                            changedStoredLeader = true;
                        }
                    } else {
                        lJob.on = true;
                        lJob.automationId = r.automationId;
                        if (r.sessionId) lJob.sessionId = r.sessionId;
                        if (r.directory) lJob.directory = r.directory;
                        if (team.scheduleOf(r.schedule)) lJob.schedule = r.schedule;
                        changedStoredLeader = true;
                    }
                }
            }
            if (changedStoredTeam || changedStoredLeader) {
                rostersStore.Set({
                    ...latestState,
                    contexts: {
                        ...(latestState.contexts || {}),
                        [scope]: {
                            ...curEntry,
                            revision: (curEntry.revision || 0) + 1,
                            ...(changedStoredTeam && freshTeam ? { team: freshTeam } : {}),
                            ...(changedStoredLeader && freshLeaderJobs ? { leaderJobs: freshLeaderJobs } : {}),
                        },
                    },
                });
                Server.Invalidate?.(AUTOMATIONS);
            }
            return;
        }

        let updatedTeam = false;
        let updatedLeader = false;
        if (resumedMembers.length) {
            const latest = team.clone(roster.team());
            if (latest.rosterScope === scope) {
                for (const r of resumedMembers) {
                    const member = (latest.members || []).find((m) => m && m.id === r.memberId);
                    const job = member && (member.jobs || []).find((j) => j.id === r.id && j.prompt === r.prompt);
                    if (!job) continue;
                    if (r.notFound) {
                        if (job.on || job.automationId === r.automationId) {
                            job.on = false;
                            if (job.automationId === r.automationId) job.automationId = "";
                            updatedTeam = true;
                        }
                    } else {
                        job.on = true;
                        job.automationId = r.automationId;
                        if (team.scheduleOf(r.schedule)) job.schedule = r.schedule;
                        updatedTeam = true;
                    }
                }
                if (updatedTeam && roster.isCurrent(scope)) roster.save(latest);
            }
        }
        if (resumedLeaders.length && roster.isCurrent(scope)) {
            const leaderJobs = readLeaderJobs(Store, scope);
            for (const r of resumedLeaders) {
                const lJob = leaderJobs.find((j) => j.id === r.id && j.prompt === r.prompt);
                if (!lJob) continue;
                if (r.notFound) {
                    if (lJob.on || lJob.automationId === r.automationId) {
                        lJob.on = false;
                        if (lJob.automationId === r.automationId) lJob.automationId = "";
                        updatedLeader = true;
                    }
                } else {
                    lJob.on = true;
                    lJob.automationId = r.automationId;
                    if (r.sessionId) lJob.sessionId = r.sessionId;
                    if (r.directory) lJob.directory = r.directory;
                    if (team.scheduleOf(r.schedule)) lJob.schedule = r.schedule;
                    updatedLeader = true;
                }
            }
            if (updatedLeader && roster.isCurrent(scope)) saveLeaderJobs(Store, scope, leaderJobs);
        }
        if ((updatedTeam || updatedLeader) && roster.isCurrent(scope)) {
            Server.Invalidate?.(AUTOMATIONS);
            try { owners.mark(roster.team()); } catch {}
        }
    }

    function queueResumeCurrent() {
        if (disposed()) return;
        syncAuthBoundary();
        const targetScope = roster.scope();
        if (targetScope) clearResumablePendingPause(targetScope);
        const pendingPauses = listPendingPauses();
        const hasResumable = Boolean(targetScope && readPaused(pauseKey(targetScope)).length);
        if ((!pendingPauses.length && !hasResumable) || !serverWritable()) return;
        const queuedEpoch = ownerEpoch;
        chain = chain
            .then(() => team.withTurn(Store, async () => {
                for (const item of listPendingPauses()) {
                    if (disposed() || !serverWritable()) break;
                    if (item.remember && roster.isCurrent(item.scope) && canStillRememberScope(item.scope, queuedEpoch)) {
                        clearPendingPause(item.scope);
                        continue;
                    }
                    await pauseScopeAsync(item.scope, item.remember, queuedEpoch);
                }
                const liveScope = roster.scope();
                if (liveScope) await resumeScopeAsync(liveScope, ownerEpoch);
            }))
            .catch(() => null);
    }

    if (onboardingStore?.Changed && typeof onboardingStore.Changed.Connect === "function") {
        onboardingStore.Changed.Connect(() => {
            if (disposed()) return;
            syncAuthBoundary();
        });
    }
    if (loginStore?.Changed && typeof loginStore.Changed.Connect === "function") {
        loginStore.Changed.Connect(() => {
            if (disposed()) return;
            syncAuthBoundary();
        });
    }
    if (roster.changed && typeof roster.changed.Connect === "function") {
        roster.changed.Connect(() => {
            if (disposed()) return;
            const nextScope = roster.scope();
            const authChanged = syncAuthBoundary(nextScope);
            if (nextScope === currentScope) {
                queueResumeCurrent();
                return;
            }
            const prevScope = currentScope;
            currentScope = nextScope;
            if (nextScope) clearResumablePendingPause(nextScope);
            clearRelayHandledForScope(ctx, nextScope);
            const nowSignedIn = isSignedInCamp(camp, Store);
            const pauseEpoch = ownerEpoch;
            const remember = !authChanged &&
                sameUserWorkspaceSwitch(prevScope, nextScope) &&
                (nowSignedIn || (scopeUserId(prevScope) === "local" && scopeUserId(nextScope) === "local"));
            if (!remember) clearForeignBuiltinEntries(nextScope);
            const rState = relayState(ctx);
            if (rState && prevScope) {
                rState.scopePauses.set(prevScope, (rState.scopePauses.get(prevScope) || 0) + 1);
            }
            chain = chain
                .then(() => team.withTurn(Store, async () => {
                    try {
                        await pauseScopeAsync(prevScope, remember, pauseEpoch);
                    } finally {
                        if (rState && prevScope) {
                            const left = (rState.scopePauses.get(prevScope) || 1) - 1;
                            if (left > 0) rState.scopePauses.set(prevScope, left);
                            else rState.scopePauses.delete(prevScope);
                            pruneRelayHandledForScope(rState, prevScope);
                        }
                    }
                    for (const item of listPendingPauses()) {
                        if (disposed() || !serverWritable()) break;
                        if (item.scope === prevScope) continue;
                        if (item.remember && roster.isCurrent(item.scope) && canStillRememberScope(item.scope, ownerEpoch)) {
                            clearPendingPause(item.scope);
                            continue;
                        }
                        await pauseScopeAsync(item.scope, item.remember, ownerEpoch);
                    }
                    await resumeScopeAsync(nextScope, ownerEpoch);
                }))
                .catch(() => null);
        });
    }
    if (Server.Connected && typeof Server.Connected.Connect === "function") {
        Server.Connected.Connect((up) => {
            if (up !== false) {
                retryAttempts = 0;
                queueResumeCurrent();
            }
        });
    }
    if (Servers && Servers.Changed && typeof Servers.Changed.Connect === "function") {
        Servers.Changed.Connect(() => {
            retryAttempts = 0;
            queueResumeCurrent();
        });
    }
    task.defer(() => {
        queueResumeCurrent();
    });
    return { dispose: cancelPendingPauseRetry };
}

const DRAFT_RECOVERY = Object.freeze({
    pluginStore: "camp-smore-chats",
    pluginField: "composerDrafts",
    desktopOwner: "packages/desktop/features/restore",
    cause: "Desktop window restore drops a saved session route on cold boot when the Camp session is not yet in open tabs or loaded server sessions, or if the app terminates before the debounced window-doc flush completes; smore-openwork persists plain-text Camp composer drafts per [scope, sessionId] in camp-smore-chats and restores them on route and composer readiness, while attachment, undo and non-Camp session draft storage remain owned by packages/desktop/features/restore.",
});

function installDraftKeeper(camp, disposed) {
    const ctx = camp.ctx;
    const Store = safeService(ctx, "Store");
    const Composer = safeService(ctx, "Composer");
    const App = safeService(ctx, "App");
    const Sessions = safeService(ctx, "Sessions");
    const Server = safeService(ctx, "Server");
    const Servers = safeService(ctx, "Servers");
    if (!Store || !Composer || !App) return null;
    const chatsStore = Store.Value("camp-smore-chats", {});
    let restoring = false;
    let syncedRouteKey = "";
    let pendingRestore = null;

    function routedSessionId() {
        return localRoutedSessionId(App, Sessions, Servers);
    }

    function isCampSession(sessionId) {
        if (typeof sessionId !== "string" || !sessionId) return false;
        const scope = camp.team?.roster?.scope?.() || "";
        const leaders = Store.Value("camp-leaders", {}).Get();
        const leaderId = scopedLeaderSessionId(leaders, scope, camp.readOnboarding?.());
        if (leaderId && sessionId === leaderId) return true;
        const scopedFixedLeader = scope ? `ses_camp_leader_${team.scopeId(scope)}` : "ses_camp_leader";
        if (sessionId === scopedFixedLeader) return true;
        const savedTeam = camp.team?.roster?.team?.();
        const members = (!savedTeam?.rosterScope || !scope || savedTeam.rosterScope === scope)
            ? (savedTeam?.members || [])
            : [];
        if (members.some((m) => m && m.sessionId === sessionId)) return true;
        const scopedTeamPrefix = scope ? `ses_camp_team_${team.scopeId(scope)}_` : "ses_camp_team_";
        if (sessionId.startsWith(scopedTeamPrefix)) {
            const tail = sessionId.slice(scopedTeamPrefix.length);
            return /^(?:own-\d+|[a-z][a-z0-9-]{0,63})$/.test(tail);
        }
        return false;
    }

    function draftKey(sessionId) {
        const scope = camp.team?.roster?.scope?.() || "";
        return `${scope}\0${sessionId}`;
    }

    function saveDraft(sessionId, text) {
        if (disposed() || restoring || !isCampSession(sessionId)) return;
        const value = typeof text === "string" ? text : "";
        if (value.length > 65536) return;
        const key = draftKey(sessionId);
        const state = chatsStore.Get() || {};
        const prevDrafts = state.composerDrafts && typeof state.composerDrafts === "object" ? state.composerDrafts : {};
        if (!value) {
            if (!Object.prototype.hasOwnProperty.call(prevDrafts, key)) return;
            const nextDrafts = { ...prevDrafts };
            delete nextDrafts[key];
            chatsStore.Set({ ...state, composerDrafts: nextDrafts });
            return;
        }
        if (prevDrafts[key] === value) return;
        const entries = Object.entries(prevDrafts).filter(([k]) => k !== key).slice(-31);
        entries.push([key, value]);
        chatsStore.Set({ ...state, composerDrafts: Object.fromEntries(entries) });
    }

    function restoreDraft() {
        if (disposed()) return false;
        const sessionId = routedSessionId();
        if (!isCampSession(sessionId)) {
            syncedRouteKey = "";
            pendingRestore = null;
            return false;
        }
        const key = draftKey(sessionId);
        if (pendingRestore && pendingRestore.key !== key) pendingRestore = null;
        if (typeof Composer.Active === "function" && !Composer.Active()) {
            syncedRouteKey = "";
            return false;
        }
        const currentText = typeof Composer.Text === "function" ? String(Composer.Text() || "") : "";
        const saved = chatsStore.Get()?.composerDrafts?.[key];
        if (currentText) {
            pendingRestore = null;
            syncedRouteKey = key;
            if (!saved) saveDraft(sessionId, currentText);
            return false;
        }
        if (typeof saved !== "string" || !saved || typeof Composer.SetText !== "function") {
            pendingRestore = null;
            syncedRouteKey = key;
            return false;
        }
        if (pendingRestore && pendingRestore.key === key && Date.now() - pendingRestore.at < 50) {
            syncedRouteKey = key;
            return true;
        }
        restoring = true;
        try {
            pendingRestore = { key, text: saved, at: Date.now() };
            Composer.SetText(saved);
            if (typeof Composer.Text === "function" && String(Composer.Text() || "") === saved) {
                pendingRestore = null;
            }
            syncedRouteKey = key;
            return true;
        } finally {
            restoring = false;
        }
    }

    if (Composer.TextChanged && typeof Composer.TextChanged.Connect === "function") {
        Composer.TextChanged.Connect((text) => {
            if (typeof Composer.Active === "function" && !Composer.Active()) {
                syncedRouteKey = "";
                return;
            }
            const sessionId = routedSessionId();
            if (!sessionId || !isCampSession(sessionId)) return;
            const key = draftKey(sessionId);
            const incoming = typeof text === "string" ? text : "";
            if (pendingRestore && pendingRestore.key === key) {
                if (incoming === pendingRestore.text) {
                    pendingRestore = null;
                    syncedRouteKey = key;
                    return;
                }
                if (!incoming && Date.now() - pendingRestore.at < 1000) {
                    return;
                }
                pendingRestore = null;
            }
            if (syncedRouteKey !== key) {
                if (!incoming && chatsStore.Get()?.composerDrafts?.[key]) {
                    restoreDraft();
                    return;
                }
                syncedRouteKey = key;
            }
            saveDraft(sessionId, incoming);
        });
    }
    if (Composer.Submitted && typeof Composer.Submitted.Connect === "function") {
        Composer.Submitted.Connect((event) => {
            const sessionId = (event && event.sessionId) || routedSessionId();
            if (sessionId) {
                if (pendingRestore && pendingRestore.key === draftKey(sessionId)) pendingRestore = null;
                saveDraft(sessionId, "");
            }
        });
    }
    if (App.RouteChanged && typeof App.RouteChanged.Connect === "function") {
        App.RouteChanged.Connect(() => {
            restoreDraft();
        });
    }
    if (Sessions && Sessions.RoutedChanged && typeof Sessions.RoutedChanged.Connect === "function") {
        Sessions.RoutedChanged.Connect(() => {
            restoreDraft();
        });
    }
    if (Sessions && Sessions.Changed && typeof Sessions.Changed.Connect === "function") {
        Sessions.Changed.Connect(() => {
            const sid = routedSessionId();
            if (!syncedRouteKey || (sid && syncedRouteKey !== draftKey(sid))) restoreDraft();
        });
    }
    if (Composer.FocusChanged && typeof Composer.FocusChanged.Connect === "function") {
        Composer.FocusChanged.Connect(() => {
            const sid = routedSessionId();
            if (!syncedRouteKey || (sid && syncedRouteKey !== draftKey(sid))) restoreDraft();
        });
    }
    if (camp.team && camp.team.roster && camp.team.roster.changed && typeof camp.team.roster.changed.Connect === "function") {
        camp.team.roster.changed.Connect(() => {
            restoreDraft();
        });
    }
    if (Server && Server.Connected && typeof Server.Connected.Connect === "function") {
        Server.Connected.Connect(() => {
            restoreDraft();
        });
    }
    if (Servers && Servers.Changed && typeof Servers.Changed.Connect === "function") {
        Servers.Changed.Connect(() => {
            restoreDraft();
        });
    }
    task.defer(() => {
        restoreDraft();
    });
    return { saveDraft, restoreDraft, info: DRAFT_RECOVERY };
}

function install(camp) {
    if (!camp || camp.forced || !camp.ctx || !camp.team?.roster) return null;
    const { ctx } = camp;
    let disposed = false;
    const ready = () => {
        const stage = camp.readOnboarding?.()?.stage;
        return !disposed && stage !== "welcome" && stage !== "setup";
    };

    const owned = ownedCommandSet(ctx);
    const contributions = [];
    const registerOwned = (id, spec) => {
        owned?.add(id);
        contributions.push(ctx.AddCommand(spec));
    };

    registerOwned("routines", {
        id: "routines",
        title: "S’more Camp: Manage teammate routines",
        section: "general",
        enabled: ready,
        slash: { name: "routines", description: "View, schedule or pause this teammate’s routines" },
        run: (input) => openActiveOrPickAsync(camp, input),
    });

    const perTeammate = [
        { id: "ollie", name: "Ollie", enabled: ready },
        { id: "rufus", name: "Rufus", enabled: ready },
        { id: "tweety", name: "Tweety", enabled: ready },
        { id: "scout", name: "Scout", enabled: ready },
        { id: "hoot", name: "Hoot", enabled: ready },
        { id: "penny", name: "Penny", enabled: ready },
        { id: "rivet", name: "Rivet", enabled: ready },
        { id: "leader", name: "Camp leader", enabled: ready },
    ];
    for (const spec of perTeammate) {
        const preset = spec.id === "leader"
            ? { jobs: DEFAULT_LEADER_JOBS }
            : team.presetById(spec.id) || { jobs: DEFAULT_CHANNEL_JOBS[spec.id] || [] };
        const baseJobs = preset?.jobs?.length
            ? preset.jobs
            : (DEFAULT_CHANNEL_JOBS[spec.id] || DEFAULT_EXTRA_JOBS[spec.id] || []);
        const specJobs = [...(DEFAULT_ROUTINE_DEFS[spec.id] || []), ...baseJobs];
        const cmdId = `${spec.id}-routines`;
        registerOwned(cmdId, commandSpec({
            id: cmdId,
            name: spec.name,
            jobs: specJobs,
            enabled: spec.enabled,
            run: () => openForAsync(camp, spec.id),
        }));
    }

    const recovery = installWorkspaceRecovery(camp, () => disposed);
    const drafts = installDraftKeeper(camp, () => disposed);

    if (ctx.Disposing && typeof ctx.Disposing.Connect === "function") {
        ctx.Disposing.Connect(() => {
            disposed = true;
            recovery?.dispose?.();
            owned?.clear();
            const rState = relayStateByCtx.get(ctx);
            if (rState) {
                rState.active.clear();
                rState.handled.clear();
                rState.pauses.clear();
                rState.scopePauses.clear();
            }
            for (const item of contributions.splice(0)) item?.Withdraw?.();
        });
    }

    const api = {
        openFor: (targetId) => openForAsync(camp, targetId),
        openActive: (arg) => openActiveOrPickAsync(camp, arg),
        itemsFor: (targetId) => itemsForAsync(camp, targetId),
        drafts,
    };
    camp.routinesCommand = api;
    return api;
}

module.exports = {
    install,
    commandSpec,
    addCommand,
    bindRelayCommand,
    setRelayActive,
    trackRelayPause,
    isRelayManaged,
    sameUserWorkspaceSwitch,
    runDialog,
    summaryOf,
    defaultConfirmBody,
    registerRelay,
    itemsForAsync,
    openForAsync,
    openActiveOrPickAsync,
    DEFAULT_ROUTINE_DEFS,
    DEFAULT_LEADER_JOBS,
    DEFAULT_EXTRA_JOBS,
    DEFAULT_CHANNEL_JOBS,
    KNOWN_TARGETS,
    DRAFT_RECOVERY,
};

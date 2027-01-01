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
        state = { active: new Set(), handled: new Set(), pauses: new Map() };
        relayStateByCtx.set(ctx, state);
    }
    return state;
}

function relayKey(scope, memberId) {
    return `${scope}\0${memberId}`;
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
    }
}

function trackRelayPause(ctx, scope, memberId, work) {
    const state = relayState(ctx);
    if (!state || typeof scope !== "string" || !scope || typeof memberId !== "string" || !memberId) return;
    const key = relayKey(scope, memberId);
    state.handled.add(key);
    if (work && typeof work.finally === "function") {
        let set = state.pauses.get(key);
        if (!set) {
            set = new Set();
            state.pauses.set(key, set);
        }
        set.add(work);
        work.finally(() => {
            set.delete(work);
            if (!set.size && state.pauses.get(key) === set) state.pauses.delete(key);
        });
    }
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

async function runDialog({ Dialog, Toast, name, items, confirmBody, isCurrent = () => true, apply }) {
    if (!Dialog || typeof Dialog.SelectAsync !== "function" || !isCurrent()) return false;
    const list = typeof items === "function" ? await items() : items;
    if (!isCurrent()) return false;
    if (!Array.isArray(list) || !list.length) {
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
    const options = [{ value: "off", label: "Off" }, ...team.scheduleOptions(job)];
    const schedule = await Dialog.SelectAsync({ title: job.title, body: job.line, options });
    if (!isCurrent() || !options.some((o) => o.value === schedule) || schedule === (job.on ? job.schedule : "off")) {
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
            if (Array.isArray(parsed) && typeof parsed[4] === "string" && parsed[4]) return parsed[4];
        } catch {}
    }
    const live = camp?.readOnboarding?.()?.workspaceDir;
    return typeof live === "string" ? live : "";
}

function ownsAutomation(expectedSessionId, expectedDir, expectedPrompt, automationId, item) {
    if (!item || item.id !== automationId) return false;
    if (expectedSessionId && item.sessionID !== expectedSessionId) return false;
    if (expectedDir && item.directory && item.directory !== expectedDir) return false;
    if (item.action?.type !== "prompt" || item.action?.prompt !== expectedPrompt) return false;
    if (expectedSessionId && item.action?.to?.session !== expectedSessionId) return false;
    return true;
}

function routineTitleFor(spec, camp) {
    if (spec.id === "scout-brief") return "Proactive morning brief";
    if (spec.id === "scout-watch") return "Daytime watch";
    if (spec.id.startsWith("penny-books-")) {
        const bizId = spec.id.slice("penny-books-".length);
        const biz = camp?.pennyBooks?.read?.()?.businesses?.find?.((b) => b.id === bizId);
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
    const registered = typeof camp?.routines?.list === "function" ? camp.routines.list(member.preset) : [];
    const defs = registered.length ? registered : (DEFAULT_ROUTINE_DEFS[member.preset] || []);
    const savedStates = member.routineStates && typeof member.routineStates === "object" ? member.routineStates : {};
    const out = [];
    for (const spec of defs) {
        const saved = savedStates[spec.id] ||
            (spec.id.startsWith("penny-books-") && defs.length === 1 ? savedStates["penny-books"] : undefined);
        let status = null;
        if (registered.length && typeof camp?.routines?.status === "function") {
            try { status = await camp.routines.status(member.id, spec.id); } catch { status = null; }
        }
        const statusHasExplicitDesired = Boolean(
            status && typeof status.desired === "boolean" &&
            (status.managedByJob || !status.state || typeof status.state.desired === "boolean"),
        );
        let on = spec.defaultOn !== false;
        if (statusHasExplicitDesired) on = status.desired;
        else if (saved && typeof saved.on === "boolean") on = saved.on;
        else if (spec.id.startsWith("penny-books-")) {
            const bizId = spec.id.slice("penny-books-".length);
            const biz = camp?.pennyBooks?.read?.()?.businesses?.find?.((b) => b.id === bizId);
            if (biz && typeof biz.paused === "boolean") on = !biz.paused;
        } else if (status && typeof status.desired === "boolean") {
            on = status.desired;
        }
        const statusHasExplicitSchedule = Boolean(
            status && team.scheduleOf(status.schedule) &&
            (status.managedByJob || !status.state || Boolean(status.state.schedule)),
        );
        const schedule = (statusHasExplicitSchedule ? status.schedule : "") ||
            (saved && team.scheduleOf(saved.schedule) ? saved.schedule : "") ||
            (status && team.scheduleOf(status.schedule) ? status.schedule : "") ||
            spec.schedule;
        out.push({
            id: spec.id,
            kind: "routine",
            title: routineTitleFor(spec, camp),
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

function scopedDirectoryServer(Server, { directory = "", sessionId = "", prompt = "", isCurrent = () => true } = {}) {
    if (!Server) return Server;
    const send = (method, path, body, options) => {
        const localPath = typeof path === "string" && path.startsWith("/") ? `local:${path}` : path;
        const nextOptions = directory ? Object.assign({ directory }, options || {}) : options;
        return Server.RequestAsync(method, localPath, body, nextOptions);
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
                if (!check?.ok || !ownsAutomation(sessionId, directory, prompt, decodedId, item)) return null;
            }
            const res = await send(method, path, body, options);
            if (!isCurrent()) return null;
            if (res?.ok && method === "POST" && raw === AUTOMATIONS) {
                const created = res.json?.data;
                if (!created?.id || !ownsAutomation(sessionId, directory, prompt, created.id, created)) return null;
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
        async apply({ id, schedule }) {
            if (!serverIsWritable(Server, Servers)) return false;
            return team.withTurn(Store, async () => {
                if (!isCurrent() || !serverIsWritable(Server, Servers)) return false;
                const jobs = readLeaderJobs(Store, scope);
                const job = jobs.find((j) => j.id === id);
                if (!job) return false;
                const leadersStore = Store.Value("camp-leaders", {});
                let sessionId = leadersStore.Get()?.[scope] || camp.readOnboarding?.()?.leaderSessionId || "";
                if (!sessionId) {
                    const campLeader = (() => { try { return require("./camp_leader"); } catch { return null; } })();
                    if (campLeader && typeof campLeader.openLeader === "function") {
                        sessionId = await campLeader.openLeader(camp, true, true);
                    }
                }
                if (!sessionId) sessionId = `ses_camp_leader_${team.scopeId(scope)}`;
                const dir = scopeWorkspaceDir(scope, camp);
                const nextJob = { ...job, on: schedule !== "off", ...(dir ? { directory: dir } : {}) };
                if (nextJob.on) nextJob.schedule = schedule;
                const srv = scopedDirectoryServer(Server, {
                    directory: dir,
                    sessionId,
                    prompt: nextJob.prompt,
                    isCurrent,
                });
                const err = await team.syncJobAsync(
                    { Server: srv, I18n: safeService(ctx, "I18n") },
                    { id: "leader", name: "Camp leader", sessionId, dir },
                    nextJob,
                );
                if (err || (nextJob.on && !nextJob.automationId) || !isCurrent()) return false;
                Server.Invalidate?.(AUTOMATIONS);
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
        await relayRun();
        return true;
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
                    }, { ...latest, stage: "done", members: [...latest.members, candidate] });
                    if (!applied.ok || !isCurrent()) return false;
                    latest = applied.team;
                    currentMember = latest.members.find((m) => m.id === targetId);
                }
                if (!currentMember) return false;

                if (job.kind === "routine") {
                    const on = schedule !== "off";
                    const chosenSchedule = on ? schedule : job.schedule;
                    let targetRoutineId = id;
                    if (id === "penny-books" && typeof camp.routines?.list === "function") {
                        const pennyList = camp.routines.list("penny");
                        if (pennyList.length === 1) targetRoutineId = pennyList[0].id;
                    }
                    if (typeof camp.routines?.configure === "function") {
                        const registeredIds = typeof camp.routines.list === "function"
                            ? camp.routines.list(currentMember.preset).map((r) => r.id)
                            : [targetRoutineId];
                        if (registeredIds.includes(targetRoutineId)) {
                            await camp.routines.configure(currentMember.id, targetRoutineId, on);
                            if (on && team.scheduleOf(chosenSchedule)) {
                                await camp.routines.reschedule(currentMember.id, targetRoutineId, chosenSchedule);
                            }
                        }
                    }
                    if (targetRoutineId.startsWith("penny-books-") && typeof camp.pennyBooks?.pause === "function") {
                        const bizId = targetRoutineId.slice("penny-books-".length);
                        const biz = camp.pennyBooks.read?.()?.businesses?.find?.((b) => b.id === bizId);
                        if (biz && Boolean(biz.paused) === on) camp.pennyBooks.pause(bizId, !on);
                    }
                    const states = Object.assign({}, currentMember.routineStates || {});
                    states[id] = {
                        id,
                        on,
                        schedule: chosenSchedule,
                        automationId: states[id]?.automationId || `routine:${targetRoutineId}`,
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

function activeTargetId(camp, rawArg) {
    const arg = typeof rawArg === "string" ? rawArg.trim().toLowerCase() : "";
    if (arg) {
        if (arg === "leader" || arg === "camp leader" || arg === "camp-leader") return "leader";
        const saved = camp.team?.roster?.team?.()?.members || [];
        const byMember = saved.find((m) => m && (m.id.toLowerCase() === arg || String(m.name || "").toLowerCase() === arg));
        if (byMember) return byMember.id;
        const byKnown = KNOWN_TARGETS.find((t) => t.id === arg || t.name.toLowerCase() === arg);
        if (byKnown) return byKnown.id;
    }
    const page = camp.pages?.currentPage?.() || "";
    if (page === "leader") return "leader";
    const App = safeService(camp.ctx, "App");
    if (page === "member") {
        const shown = App?.Route?.()?.pageParam || camp.pages?.pageData?.() || "";
        if (shown) return shown;
    }
    const Sessions = safeService(camp.ctx, "Sessions");
    const Store = safeService(camp.ctx, "Store");
    let sessionId = Sessions?.Routed?.()?.id || (App?.Route?.()?.kind === "session" ? App.Route().sessionId : "") || "";
    if (!sessionId) return "";
    const scope = camp.team?.roster?.scope?.() || "";
    const leaderId = (Store ? Store.Value("camp-leaders", {}).Get()?.[scope] : "") || camp.readOnboarding?.()?.leaderSessionId || "";
    const saved = camp.team?.roster?.team?.()?.members || [];
    const seen = new Set();
    while (sessionId && !seen.has(sessionId) && seen.size < 8) {
        if (sessionId === leaderId || /^ses_camp_leader(?:_|$)/.test(sessionId)) return "leader";
        const matched = saved.find((m) => m && m.sessionId === sessionId);
        if (matched) return matched.id;
        const fixedMatch = /^ses_camp_team_(?:[a-f0-9]+_)?([a-z0-9-]+)$/.exec(sessionId);
        if (fixedMatch) return fixedMatch[1];
        seen.add(sessionId);
        const info = typeof Sessions?.Get === "function" ? Sessions.Get(sessionId) : null;
        sessionId = (info && (info.parentId || info.parentID)) || "";
    }
    return "";
}

async function openActiveOrPickAsync(camp, rawArg) {
    const direct = activeTargetId(camp, rawArg);
    if (direct) return openForAsync(camp, direct);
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
    return "";
}

function installWorkspaceRecovery(camp, disposed) {
    const ctx = camp.ctx;
    const Store = safeService(ctx, "Store");
    const Server = safeService(ctx, "Server");
    const Servers = safeService(ctx, "Servers");
    if (!Store || !Server || !camp.team?.roster) return;
    const roster = camp.team.roster;
    const rostersStore = Store.Value("camp-rosters", { contexts: {} });
    const pausedStore = Store.Value("camp-channel-routines", { entries: {} });
    let currentScope = roster.scope();
    let chain = Promise.resolve();

    function pauseKey(scope) {
        return JSON.stringify(["builtin", scope]);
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

    function clearForeignBuiltinEntries(keepScope) {
        const keepOwner = scopeOwnerIdentity(keepScope);
        const currentEntries = pausedStore.Get()?.entries || {};
        const nextEntries = {};
        let changed = false;
        for (const [k, v] of Object.entries(currentEntries)) {
            let parsed;
            try { parsed = JSON.parse(k); } catch { parsed = null; }
            if (Array.isArray(parsed) && parsed[0] === "builtin" && typeof parsed[1] === "string" &&
                scopeOwnerIdentity(parsed[1]) !== keepOwner) {
                changed = true;
            } else {
                nextEntries[k] = v;
            }
        }
        if (changed) pausedStore.Set({ entries: nextEntries });
    }

    function serverWritable() {
        return !disposed() && serverIsWritable(Server, Servers);
    }

    async function pauseScopeAsync(scope, remember) {
        if (disposed() || roster.isCurrent(scope)) return;
        const key = pauseKey(scope);
        if (!remember) writePaused(key, []);
        if (!serverWritable()) return;
        const contextEntry = rostersStore.Get()?.contexts?.[scope];
        if (!contextEntry) return;
        const confirmed = [];
        const teamUpdates = [];
        const leaderUpdates = [];
        const snapshotMembers = Array.isArray(contextEntry.team?.members) ? team.clone(contextEntry.team.members) : [];

        for (const member of snapshotMembers) {
            if (!member || !member.id) continue;
            if (team.channelFor(team.pluginFor(member)) && isRelayManaged(ctx, scope, member.id)) continue;
            for (const job of member.jobs || []) {
                if (!job || !job.on || !job.automationId) continue;
                if (disposed() || roster.isCurrent(scope) || !serverWritable()) return;
                const path = `local:${AUTOMATIONS}/${Server.EncodeUri(job.automationId)}`;
                const opts = member.dir ? { directory: member.dir, timeout: 10 } : { timeout: 10 };
                const check = await Server.RequestAsync("GET", path, null, opts);
                if (disposed() || roster.isCurrent(scope) || !serverWritable()) return;
                if (check?.status === 404) {
                    teamUpdates.push({ memberId: member.id, jobId: job.id, automationId: job.automationId, notFound: true });
                    continue;
                }
                const item = check?.json?.data;
                if (!check?.ok || !ownsAutomation(member.sessionId, member.dir, job.prompt, job.automationId, item)) continue;
                if (item.status === "paused") {
                    teamUpdates.push({ memberId: member.id, jobId: job.id, automationId: job.automationId, notFound: false });
                    continue;
                }
                const res = await Server.RequestAsync("POST", `${path}/pause`, null, opts);
                if (disposed() || roster.isCurrent(scope)) return;
                if (res?.ok || res?.status === 404) {
                    const notFound = res?.status === 404;
                    teamUpdates.push({ memberId: member.id, jobId: job.id, automationId: job.automationId, notFound });
                    if (remember && !notFound && job.id) {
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
                }
            }
        }

        const snapshotLeaderJobs = Array.isArray(contextEntry.leaderJobs) ? team.clone(contextEntry.leaderJobs) : [];
        const leaderSessionId = Store.Value("camp-leaders", {}).Get()?.[scope] || "";
        for (const job of snapshotLeaderJobs) {
            if (!job || !job.on || !job.automationId) continue;
            if (disposed() || roster.isCurrent(scope) || !serverWritable()) return;
            const leaderDir = job.directory || scopeWorkspaceDir(scope, camp);
            const path = `local:${AUTOMATIONS}/${Server.EncodeUri(job.automationId)}`;
            const opts = leaderDir ? { directory: leaderDir, timeout: 10 } : { timeout: 10 };
            const check = await Server.RequestAsync("GET", path, null, opts);
            if (disposed() || roster.isCurrent(scope) || !serverWritable()) return;
            if (check?.status === 404) {
                leaderUpdates.push({ jobId: job.id, automationId: job.automationId, notFound: true });
                continue;
            }
            const item = check?.json?.data;
            if (!check?.ok || !ownsAutomation(leaderSessionId, leaderDir, job.prompt, job.automationId, item)) continue;
            if (item.status === "paused") {
                leaderUpdates.push({ jobId: job.id, automationId: job.automationId, notFound: false });
                continue;
            }
            const res = await Server.RequestAsync("POST", `${path}/pause`, null, opts);
            if (disposed() || roster.isCurrent(scope)) return;
            if (res?.ok || res?.status === 404) {
                const notFound = res?.status === 404;
                leaderUpdates.push({ jobId: job.id, automationId: job.automationId, notFound });
                if (remember && !notFound && job.id) {
                    confirmed.push({
                        memberId: "leader",
                        id: job.id,
                        automationId: job.automationId,
                        sessionId: item.sessionID || leaderSessionId,
                        directory: leaderDir,
                        schedule: job.schedule,
                        prompt: job.prompt,
                    });
                }
            }
        }

        if (disposed() || roster.isCurrent(scope)) return;
        writePaused(key, remember ? confirmed : []);
        if (!teamUpdates.length && !leaderUpdates.length) return;

        const latestState = rostersStore.Get() || { contexts: {} };
        const curEntry = latestState.contexts?.[scope];
        if (!curEntry || disposed() || roster.isCurrent(scope)) return;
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

    async function resumeScopeAsync(scope) {
        if (disposed() || !roster.isCurrent(scope) || !serverWritable()) return;
        const key = pauseKey(scope);
        const remembered = readPaused(key);
        if (!remembered.length) return;
        const initialTeam = roster.team();
        if (initialTeam.rosterScope !== scope) return;
        const remaining = [];
        const resumedMembers = [];
        const resumedLeaders = [];
        const leaderSessionId = Store.Value("camp-leaders", {}).Get()?.[scope] || camp.readOnboarding?.()?.leaderSessionId || "";

        for (const row of remembered) {
            if (disposed() || !roster.isCurrent(scope) || !serverWritable()) return;
            if (!row || !row.automationId || !row.id) continue;
            if (row.memberId === "leader") {
                const curLeaderJobs = readLeaderJobs(Store, scope);
                const lJob = curLeaderJobs.find((j) => j.id === row.id && j.prompt === row.prompt);
                if (!lJob) continue;
                const leaderDir = row.directory || lJob.directory || scopeWorkspaceDir(scope, camp);
                const expectedSession = row.sessionId || leaderSessionId;
                const path = `local:${AUTOMATIONS}/${Server.EncodeUri(row.automationId)}`;
                const opts = leaderDir ? { directory: leaderDir, timeout: 10 } : { timeout: 10 };
                const check = await Server.RequestAsync("GET", path, null, opts);
                if (disposed() || !roster.isCurrent(scope) || !serverWritable()) return;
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
                    resumedLeaders.push({ ...row, directory: leaderDir, notFound: false });
                    continue;
                }
                const res = await Server.RequestAsync("POST", `${path}/resume`, null, opts);
                if (disposed() || !roster.isCurrent(scope)) return;
                if (res?.ok) {
                    resumedLeaders.push({ ...row, directory: leaderDir, notFound: false });
                } else if (res?.status === 404) {
                    resumedLeaders.push({ ...row, notFound: true });
                } else {
                    remaining.push(row);
                }
                continue;
            }

            const curMembers = roster.team().members || [];
            const member = curMembers.find((m) => m && m.id === row.memberId);
            const job = member && (member.jobs || []).find((j) => j.id === row.id && j.prompt === row.prompt);
            if (!member || !job) continue;
            const dir = member.dir || row.directory || "";
            const expectedSession = member.sessionId || row.sessionId || "";
            const path = `local:${AUTOMATIONS}/${Server.EncodeUri(row.automationId)}`;
            const opts = dir ? { directory: dir, timeout: 10 } : { timeout: 10 };
            const check = await Server.RequestAsync("GET", path, null, opts);
            if (disposed() || !roster.isCurrent(scope) || !serverWritable()) return;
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
            const res = await Server.RequestAsync("POST", `${path}/resume`, null, opts);
            if (disposed() || !roster.isCurrent(scope)) return;
            if (res?.ok) {
                resumedMembers.push({ ...row, notFound: false });
            } else if (res?.status === 404) {
                resumedMembers.push({ ...row, notFound: true });
            } else {
                remaining.push(row);
            }
        }

        if (disposed() || !roster.isCurrent(scope)) return;
        writePaused(key, remaining);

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

    roster.changed?.Connect?.(() => {
        if (disposed()) return;
        const nextScope = roster.scope();
        if (nextScope === currentScope) return;
        const prevScope = currentScope;
        currentScope = nextScope;
        const remember = sameUserWorkspaceSwitch(prevScope, nextScope);
        if (!remember) clearForeignBuiltinEntries(nextScope);
        chain = chain
            .then(() => team.withTurn(Store, async () => {
                await pauseScopeAsync(prevScope, remember);
                await resumeScopeAsync(nextScope);
            }))
            .catch(() => null);
    });
}

function installDraftKeeper(camp, disposed) {
    const ctx = camp.ctx;
    const Store = safeService(ctx, "Store");
    const Composer = safeService(ctx, "Composer");
    const App = safeService(ctx, "App");
    const Sessions = safeService(ctx, "Sessions");
    const Server = safeService(ctx, "Server");
    if (!Store || !Composer || !App) return null;
    const chatsStore = Store.Value("camp-smore-chats", {});
    let restoring = false;
    let syncedRouteKey = "";
    let pendingRestore = null;

    function routedSessionId() {
        const route = typeof App.Route === "function" ? App.Route() : null;
        if (route && route.kind === "session" && typeof route.sessionId === "string" && route.sessionId) {
            return route.sessionId;
        }
        const routed = typeof Sessions?.Routed === "function" ? Sessions.Routed() : null;
        return routed && typeof routed.id === "string" ? routed.id : "";
    }

    function isCampSession(sessionId) {
        if (typeof sessionId !== "string" || !sessionId) return false;
        if (/^ses_camp_(?:team|leader)/.test(sessionId)) return true;
        const scope = camp.team?.roster?.scope?.() || "";
        const leaderId = Store.Value("camp-leaders", {}).Get()?.[scope] || camp.readOnboarding?.()?.leaderSessionId || "";
        if (leaderId && sessionId === leaderId) return true;
        const members = camp.team?.roster?.team?.()?.members || [];
        return members.some((m) => m && m.sessionId === sessionId);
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
        if (typeof Composer.Active === "function" && !Composer.Active()) return false;
        const key = draftKey(sessionId);
        if (pendingRestore && pendingRestore.key !== key) pendingRestore = null;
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

    Composer.TextChanged?.Connect?.((text) => {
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
    Composer.Submitted?.Connect?.((event) => {
        const sessionId = (event && event.sessionId) || routedSessionId();
        if (sessionId) {
            if (pendingRestore && pendingRestore.key === draftKey(sessionId)) pendingRestore = null;
            saveDraft(sessionId, "");
        }
    });
    App.RouteChanged?.Connect?.(() => {
        restoreDraft();
    });
    Sessions?.RoutedChanged?.Connect?.(() => {
        restoreDraft();
    });
    Sessions?.Changed?.Connect?.(() => {
        if (!syncedRouteKey) restoreDraft();
    });
    Composer.FocusChanged?.Connect?.(() => {
        if (!syncedRouteKey) restoreDraft();
    });
    camp.team?.roster?.changed?.Connect?.(() => {
        restoreDraft();
    });
    Server?.Connected?.Connect?.(() => {
        restoreDraft();
    });
    task.defer(() => {
        restoreDraft();
    });
    return { saveDraft, restoreDraft };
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
        const specJobs = preset?.jobs?.length
            ? preset.jobs
            : (DEFAULT_CHANNEL_JOBS[spec.id] || DEFAULT_EXTRA_JOBS[spec.id] || []);
        const cmdId = `${spec.id}-routines`;
        registerOwned(cmdId, commandSpec({
            id: cmdId,
            name: spec.name,
            jobs: specJobs,
            enabled: spec.enabled,
            run: () => openForAsync(camp, spec.id),
        }));
    }

    installWorkspaceRecovery(camp, () => disposed);
    const drafts = installDraftKeeper(camp, () => disposed);

    ctx.Disposing?.Connect?.(() => {
        disposed = true;
        owned?.clear();
        const rState = relayStateByCtx.get(ctx);
        if (rState) {
            rState.active.clear();
            rState.handled.clear();
            rState.pauses.clear();
        }
        for (const item of contributions.splice(0)) item?.Withdraw?.();
    });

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
};

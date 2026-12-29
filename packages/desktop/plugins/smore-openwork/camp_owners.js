let Sessions = null;
let I18n = null;
let onboarding = null;
let marked = null;
let folderMarked = "";
let again = null;

const REMARK_MAX_S = 3600;

const WORDS = {
    "note.wd-0600": "Every weekday at 6:00 am",
    "note.wd-0730": "Every weekday at 7:30 am",
    "note.wd-0800": "Every weekday at 8:00 am",
    "note.wd-0900": "Every weekday at 9:00 am",
    "starts.today": "{{name}} starts today at {{time}}",
    "starts.tomorrow": "{{name}} starts tomorrow at {{time}}",
    "starts.later": "{{name}} starts {{when}}",
};

function install(ctx) {
    if (Sessions) return;
    Sessions = ctx.GetService("Sessions");
    I18n = ctx.GetService("I18n");
    onboarding = ctx.GetService("Store").Value("onboarding", {});
    onboarding.Changed.Connect(() => {
        if (marked && workFolder() !== folderMarked) mark(marked);
    });
}

function mark(team) {
    if (!Sessions || typeof Sessions.SetOwner !== "function") return;
    const campTeam = require("./camp_team");
    const now = Date.now();
    marked = team;
    folderMarked = workFolder();
    const soonest = ((team && team.members) || []).reduce((first, member) => {
        if (!member || !member.sessionId) return first;
        const preset = campTeam.pluginFor(member);
        const label = preset || member;
        const job = campTeam.activeJobs(member)[0];
        const next = campTeam.firstUp({ members: [member] }, now, 1)[0];
        Sessions.SetOwner(member.sessionId, {
            hideFromList: true,
            kind: "member",
            icon: label.face ? `face:${label.face}` : undefined,
            badge: label.role || undefined,
            name: label.name || undefined,
            note: job ? word(`note.${job.schedule}`) || campTeam.scheduleLabel(job.schedule) || undefined : preset?.slash,
            emptyTitle: next && label.name ? startsLine(campTeam, label.name, next.at, now) : preset?.says,
            folder: folderMarked || undefined,
        });
        return next && (!first || next.at < first) ? next.at : first;
    }, 0);
    markAgain(soonest ? Math.min((soonest - now) / 1000 + 60, REMARK_MAX_S) : 0);
}

function workFolder() {
    const value = onboarding ? onboarding.Get() : null;
    return value && typeof value.workspaceDir === "string" ? value.workspaceDir : "";
}

function startsLine(campTeam, name, at, now) {
    const days = Math.round((dayStart(at) - dayStart(now)) / 86400000);
    if (days === 0) return word("starts.today", { name, time: clock(at) });
    if (days === 1) return word("starts.tomorrow", { name, time: clock(at) });
    return word("starts.later", { name, when: campTeam.whenLabel(at, now) });
}

function dayStart(ms) {
    const d = new Date(ms);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function clock(ms) {
    const d = new Date(ms);
    const mins = d.getMinutes();
    return `${d.getHours() % 12 || 12}:${mins < 10 ? "0" : ""}${mins} ${d.getHours() < 12 ? "am" : "pm"}`;
}

function word(key, args) {
    const id = `owners.${key}`;
    if (I18n && I18n.Has(id)) return I18n.T(id, args);
    return WORDS[key] ? WORDS[key].replace(/\{\{(\w+)\}\}/g, (_all, name) => (args && args[name] !== undefined ? String(args[name]) : "")) : "";
}

function markAgain(seconds) {
    if (again) task.cancel(again);
    again =
        seconds > 0
            ? task.delay(seconds, () => {
                  again = null;
                  if (marked) mark(marked);
              })
            : null;
}

module.exports = { install, mark };

// The one place that marks a team member's session as that member's page (`Sessions.SetOwner`
// with kind "member"). The app then keeps the session out of the sessions list and draws it as the
// boards draw a member's page (DesktopTeamMember, DesktopAddDone): the face and name in the header
// with the role beside them, at the header's right end the schedule of the member's first job that
// is on, the first line of a page with no message yet ("Juniper starts Friday at 4:00 pm"), and the
// folder New session opens in from that page.
//
// Everything is worked out from the member's saved record and its jobs that are on. The header
// names the same job as the member's row in the sidebar (camp_sidebar.js): the first one that is
// on. The first line of the empty page names the next time any of its jobs really runs, so nothing
// names a run that was missed, and each member is marked again as that time passes. A member with
// no job on gets no schedule line and the app's own empty page.
//
// New session from a member's page opens in the person's work folder (`workspaceDir` of the
// onboarding value), never in the member's own folder. A new work folder marks every member again.
//
// `install(ctx)` runs as the window starts (camp_setup.js) and keeps the window's services. Calling
// it again changes nothing.
// `mark(team)` marks every member's session. `team` is camp_team.js's shape, { stage, members }.
// It is called when the window starts, when a team is saved and when the stored team changes in
// another window. The host keeps the marks for the window only, so they are set again at each start.

let Sessions = null;
let I18n = null;
let onboarding = null;
// What was marked last, so a new work folder or a run that passed marks the same team again.
let marked = null;
let folderMarked = "";
let again = null;

// The longest wait before the members are marked again, so a day's name in the empty page ("Friday")
// becomes "today" on the day.
const REMARK_MAX_S = 3600;

// The words, as the catalog has them under `owners.`. The header says a weekday schedule as the
// boards do ("Every weekday at 7:30 am"), where the add flow's label for it says "Weekdays at 7:30
// am"; every other schedule is said with that label (camp_team.js).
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
    // camp_team.js requires this file, so it is required here, once both have loaded.
    const campTeam = require("./camp_team");
    const now = Date.now();
    marked = team;
    folderMarked = workFolder();
    const soonest = ((team && team.members) || []).reduce((first, member) => {
        if (!member || !member.sessionId) return first;
        const job = campTeam.activeJobs(member)[0];
        const next = campTeam.firstUp({ members: [member] }, now, 1)[0];
        Sessions.SetOwner(member.sessionId, {
            hideFromList: true,
            kind: "member",
            icon: member.face ? `face:${member.face}` : undefined,
            badge: member.role || undefined,
            name: member.name || undefined,
            note: job ? word(`note.${job.schedule}`) || campTeam.scheduleLabel(job.schedule) || undefined : undefined,
            emptyTitle: next && member.name ? startsLine(campTeam, member.name, next.at, now) : undefined,
            folder: folderMarked || undefined,
        });
        return next && (!first || next.at < first) ? next.at : first;
    }, 0);
    markAgain(soonest ? Math.min((soonest - now) / 1000 + 60, REMARK_MAX_S) : 0);
}

// The person's work folder, "" while set-up has not chosen one.
function workFolder() {
    const value = onboarding ? onboarding.Get() : null;
    return value && typeof value.workspaceDir === "string" ? value.workspaceDir : "";
}

// The first line of the empty page: "Juniper starts today at 4:00 pm", "... tomorrow at ...", and
// from the day after on, the add flow's words for the day ("Juniper starts Friday at 4:00 pm").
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

// A time as camp_team.js writes one: "4:00 pm".
function clock(ms) {
    const d = new Date(ms);
    const mins = d.getMinutes();
    return `${d.getHours() % 12 || 12}:${mins < 10 ? "0" : ""}${mins} ${d.getHours() < 12 ? "am" : "pm"}`;
}

// A word from the catalog (`owners.<key>`), else from the table above, else "".
function word(key, args) {
    const id = `owners.${key}`;
    if (I18n && I18n.Has(id)) return I18n.T(id, args);
    return WORDS[key] ? WORDS[key].replace(/\{\{(\w+)\}\}/g, (_all, name) => (args && args[name] !== undefined ? String(args[name]) : "")) : "";
}

// The run forgets its own handle first: cancelling the task that is running would stop it before
// it marks the team again.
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

// The squad pane (`DesktopSquad`, `.oc-sq`): the lead and each helper of the session on show, what
// each is doing and how its run stands. It opens beside the chat by itself when the first helper
// starts, and the session header keeps a button for it ("4 helpers").
//
// A helper is a child session of the lead that runs with the `camp-member` agent (`squad.js` sets
// the agent up). The app tells each one's title, model and run state, so the pane counts states
// honestly: a failed helper shows as failed, never as done. A count of what was found shows only
// once the lead reports one, which no lead does yet, so live rows carry none. The `session-squad`
// picture (`--openwork-screen`) fills those in from the board (`SAMPLE`), and nothing else does.

const ui = require("@opencode/ui");
const kit = require("./kit");

const PANEL = "squad";
const MEMBER = "camp-member";
// The one picture that draws the board's made-up progress.
const PICTURE = "session-squad";

// The pane's words, together: the plugin catalog (`locales/`) is another file's. None names a
// platform, so there is no table of Mac words.
const WORDS = {
    title: "Squad",
    howTitle: "How this is done",
    how: (n) => `The lead plans and checks, and ${helpers(n)} ${n === 1 ? "does" : "do"} the parts`,
    howSmall: "Smaller models do the parts, which uses less of your plan",
    howSettings: "Change in Settings",
    close: "Close",
    lead: "Lead",
    helper: (i) => `Helper ${i}`,
    leadLine: "Plans the parts and checks what comes back",
    done: (done, n) => `${done} of ${n} ${n === 1 ? "helper" : "helpers"} done`,
    onModels: (lead, n, crew) => (lead && crew && lead === crew ? `Lead and ${helpers(n)} on ${lead}` : [lead ? `Lead on ${lead}` : "", crew ? `${helpers(n)} on ${crew}` : ""].filter(Boolean).join(", ")),
    severalModels: "several models",
    working: "Working",
    finished: "Done",
    failed: "Failed",
    notStarted: "Not started",
    question: "Question",
    needsYou: "Needs you",
    open: (name) => `Open ${name}`,
    show: "Show squad",
    hide: "Hide squad",
};

// `.oc-squadpane`: 380 beside the chat. The side region has no width of its own (the chat keeps
// one), so the pane asks for its 380 when it opens the region (`Layout.ResizeSide`), asks again
// from its first drawing (`fitPane`), and keeps the region's width when another pane already
// shows there.
const PANE_W = 380;

function helpers(n) {
    return `${n} ${n === 1 ? "helper" : "helpers"}`;
}

// The board's made-up progress, for `session-squad` only: what each helper was asked, what it has
// found, how long it has worked and how far the squad has got.
const SAMPLE = {
    heading: "27 of 40 clinics found",
    progress: 0.68,
    lead: "Split Austin into four areas, then checks and joins the four lists",
    working: "Working 3m",
    helpers: {
        "North Austin": { task: "Clinics north of the river, owner and email for each", found: 6 },
        "South Austin": { task: "Clinics south of the river, owner and email for each", found: 10 },
        "East Austin": { task: "Clinics east of I-35, owner and email for each", found: 4 },
        "West Austin": { task: "Clinics west of Mopac, owner and email for each", found: 7 },
    },
    per: 10,
};

// The squad of one session, from the sessions the app holds: the lead and its helpers, oldest first.
function read(Sessions, sessionId) {
    const lead = sessionId ? Sessions.Get(sessionId) : null;
    if (!lead) return { lead: null, team: [] };
    const team = (Sessions.List({ directory: lead.directory }) || [])
        .filter((s) => s.parentId === lead.id && s.agent === MEMBER)
        .sort((a, b) => (a.created || 0) - (b.created || 0) || (a.id < b.id ? -1 : 1));
    return { lead, team };
}

// How a helper's run stands, as its badge says it: a failure is never counted as done.
function stateOf(s) {
    if (s.status === "error") return { key: "failed", text: WORDS.failed, tone: "warn" };
    if (s.status === "waiting-question") return { key: "question", text: WORDS.question, tone: "warn" };
    if (s.status === "waiting-permission") return { key: "needs", text: WORDS.needsYou, tone: "warn" };
    if (s.busy || s.status === "busy") return { key: "working", text: WORDS.working, tone: "neutral" };
    // Made and never changed since: it has not run, so it is not counted as done either.
    if (s.created && s.updated && s.updated <= s.created) return { key: "waiting", text: WORDS.notStarted, tone: "wait" };
    return { key: "done", text: WORDS.finished, tone: "success" };
}

// A helper's own name: its title without the " (@agent subagent)" a subagent's title may end in.
function nameOf(s, index) {
    return String(s.title || "").replace(/\s*\(@[^)]*subagent\)\s*$/, "") || WORDS.helper(index + 1);
}

// What a helper was asked: its first prompt, while the app holds its messages.
function taskOf(Timeline, s) {
    const first = (Timeline.Turns(s.id) || []).find((t) => t.role === "user");
    return first && first.text ? String(first.text).trim() : "";
}

function modelOf(Models, s) {
    if (!s || !s.providerId || !s.modelId) return null;
    const info = Models.Get(s.providerId, s.modelId) || {};
    return { model: info.modelName || s.modelId, provider: info.providerName || s.providerId };
}

// `.oc-how`: what a squad is, until the person closes it.
function note(view, env, n) {
    return kit.note({ key: "squad-how", w: "full", align: "start", mb: 12 }, [
        ui.row({ w: "full", h: 20, align: "center", justify: "between" }, [
            kit.text(WORDS.howTitle, "bodyMedium", "text-strong", { truncate: true, shrink: true, minW: 0 }),
            // `.oc-x`: the icon ends with the note's inside, so its 20 point box hangs 3 out.
            ui.frame({ mr: -3 }, [kit.iconButton({ key: "squad-how-close", size: 20, icon: "close", label: WORDS.close, onPress: view.Handler(() => env.closeNote()) })]),
        ]),
        kit.text(WORDS.how(n), "body", "text-strong", { wrap: true }),
        kit.text(WORDS.howSmall, "caption", "text-muted", { wrap: true }),
        ui.frame({ mt: 4, mb: -4, ml: -8 }, [kit.button({ key: "squad-how-settings", variant: "ghost", text: WORDS.howSettings, onPress: view.Handler(() => env.Layout.OpenSettings("smore-openwork.models")) })]),
    ]);
}

// `.oc-sq-top`: how far the squad has got and what it runs on.
function top(env, lead, team, sample) {
    const done = team.filter((s) => stateOf(s).key === "done").length;
    const leadModel = modelOf(env.Models, lead);
    const crews = team.map((s) => modelOf(env.Models, s)).filter(Boolean);
    const crew = crews.length && crews.every((m) => m.model === crews[0].model) ? crews[0].model : crews.length ? WORDS.severalModels : "";
    const line = WORDS.onModels(leadModel ? leadModel.model : "", team.length, crew);
    const heading = sample ? sample.heading : helpers(team.length);
    return ui.col({ key: "squad-top", w: "full", gap: 8, pt: 4, pb: 16 }, [
        kit.text(heading, "bodyMedium", "text-strong", { wrap: true }),
        kit.progress({ key: "squad-progress", value: sample ? sample.progress : team.length ? done / team.length : 0, label: sample ? sample.heading : WORDS.done(done, team.length) }),
        line ? kit.text(line, "caption", "text-muted", { wrap: true }) : null,
    ]);
}

// `.oc-sq-row`: the 28 point tile, then the words 12 after it, ruled above. Local stand-in (squad):
// `kit.row` centres its row, keeps it 56 high and 16 in, and this row is set at the top, full width.
function row(o, kids) {
    const props = { key: o.key, w: "full", direction: "row", align: "start", gap: 12, py: 12, border: "border-weak", borderSides: [1, 0, 0, 0] };
    if (!o.onPress) return ui.frame(props, kids);
    return ui.frame(Object.assign(props, { role: "button", label: o.label, focusable: true, cursor: "pointer", onPress: o.onPress }), kids);
}

function leadRow(env, lead, sample) {
    const m = modelOf(env.Models, lead);
    return row({ key: "squad-lead" }, [
        kit.tile({ key: "squad-lead-tile", size: "l", lead: true, text: m ? m.provider.slice(0, 1).toUpperCase() : "L" }),
        ui.col({ grow: 1, shrink: true, minW: 0, gap: 2 }, [
            kit.text(WORDS.lead, "bodyMedium", "text-strong", { truncate: true }),
            kit.text(sample ? sample.lead : WORDS.leadLine, "body", "text-muted", { wrap: true }),
            m ? kit.text(`${m.model} (${m.provider})`, "caption", "text-muted", { truncate: true }) : null,
        ]),
    ]);
}

// One helper: its number, name and state, then what it was asked and, once known, what it found.
function helperRow(view, env, s, index, sample) {
    const name = nameOf(s, index);
    const state = stateOf(s);
    const made = sample && sample.helpers[name];
    const task = made ? made.task : taskOf(env.Timeline, s);
    const badge = made && state.key === "working" ? sample.working : state.text;
    return row({ key: `squad-helper-${s.id}`, label: WORDS.open(name), onPress: view.Handler(() => env.Tabs.Open({ sessionId: s.id })) }, [
        kit.tile({ key: `squad-helper-tile-${s.id}`, size: "l", own: true, text: String(index + 1) }),
        ui.col({ grow: 1, shrink: true, minW: 0, gap: 2 }, [
            ui.row({ w: "full", gap: 8, align: "center", justify: "between" }, [
                kit.text(name, "bodyMedium", "text-muted", { truncate: true, shrink: true, minW: 0 }),
                kit.badge(badge, state.tone),
            ]),
            task ? kit.text(task, "body", "text-muted", { wrap: true, maxLines: 2, truncate: true }) : null,
            made ? ui.frame({ w: "full", mt: 6 }, [kit.progress({ key: `squad-helper-progress-${s.id}`, value: made.found / sample.per, label: `${made.found} of ${sample.per} found` })]) : null,
            made ? kit.text(`${made.found} of ${sample.per} found`, "caption", "text-muted", { truncate: true }) : null,
        ]),
    ]);
}

function render(view, env, sessionId) {
    kit.begin(view);
    const { lead, team } = read(env.Sessions, sessionId);
    // No empty state: without a helper the panel is withdrawn (`enabled`), so this is only the
    // moment before the host drops it.
    if (!lead || !team.length) return ui.col({ key: "squad-pane", w: "full" });
    const sample = env.picture ? SAMPLE : null;
    return ui.col({ key: "squad-pane", w: "full", h: "full", scrollY: true, pt: 12, px: 16, pb: 16 }, [
        env.noteClosed(lead.id) ? null : note(view, Object.assign({}, env, { closeNote: () => env.closeNote(lead.id) }), team.length),
        top(env, lead, team, sample),
        leadRow(env, lead, sample),
        // One Tab stop for the helpers, as the sidebar's rows are: the arrows move between them,
        // and Return or Space opens the one with focus (a button alone takes only Space).
        ui.frame({ key: "squad-helpers", w: "full", role: "list", label: helpers(team.length), focusGroup: true }, team.map((s, index) => helperRow(view, env, s, index, sample))),
    ]);
}

// `env`: `{ Sessions, Layout, Tabs }`; the rest it reads from `ctx`.
function install(ctx, env) {
    const { Sessions, Layout } = env;
    const changed = ctx.CreateSignal();
    // The leads whose squad has opened the pane once. Closing it then stays the person's choice.
    const opened = new Set();
    // Leads whose pane opened the side region and has yet to check its 380, by how it opened:
    // "auto" by itself, "asked" from the header's button, "check" once asked again. Until a
    // session's side region first shows, the host keeps the window's width from wherever it last
    // measured it, so the first ask can miss; the pane's first drawing knows (`fitPane`).
    const fitting = new Map();
    // The leads whose "How this is done" the person closed, until the window closes.
    const closedNotes = new Set();
    const shared = Object.assign({}, env, {
        Models: ctx.GetService("Models"),
        Timeline: ctx.GetService("Timeline"),
        picture: ctx.GetService("App").Arg("openwork-screen") === PICTURE,
        noteClosed: (id) => closedNotes.has(id),
        closeNote: (id) => {
            closedNotes.add(id);
            changed.Fire();
        },
    });

    ctx.AddPanel({
        id: PANEL,
        title: WORDS.title,
        icon: "kit-people",
        launcher: false,
        transient: true,
        // `.oc-squadpane`: 380 beside the chat (the host sizes panels by the chat, so `show` and
        // the header's button ask for it with `Layout.ResizeSide`).
        width: PANE_W,
        enabled: (sessionId) => read(Sessions, sessionId).team.length > 0,
        tabTitle: () => WORDS.title,
        render: (view, props) => {
            changed.Version();
            fitPane(props.sessionId, props.width);
            return render(view, shared, props.sessionId);
        },
    });

    // The pane's first drawing after it opened the region, when the host has just measured the
    // window: off its 380, it asks again. Opened by itself and still short of 380 once asked (the
    // chat keeps its least width), it shuts, as the window has no room for it; the header's button
    // and the line still open it. The board's picture keeps the pane its screen draws. `side` is
    // the width the pane was laid out at: a drawing that reads `Layout.SideWidth()` makes the
    // host's panel tabs ask every panel's `wide` again while it reads its answers, which panics.
    function fitPane(sessionId, side) {
        const step = fitting.get(sessionId);
        if (!step) return;
        fitting.delete(sessionId);
        if (step === "check") {
            if (side < PANE_W - 1 && !shared.picture) Layout.ClosePanel(PANEL, { sessionId, transition: "none" });
            return;
        }
        if (Math.abs(side - PANE_W) <= 1) return;
        Layout.ResizeSide(PANE_W);
        if (step === "auto" && side < PANE_W) {
            fitting.set(sessionId, "check");
            changed.Fire();
        }
    }

    // `.oc-revbtn.on`: the header's button for the squad, filled while its pane shows. The ring
    // before it is the app's own, which every working session's header draws.
    ctx.AddSlot({
        id: "squad-button",
        at: "session.header",
        order: 30,
        render(view, props) {
            changed.Version();
            kit.begin(view);
            const sessionId = props.sessionId || "";
            const n = read(Sessions, sessionId).team.length;
            if (!n) return null;
            const shown = Layout.PanelState(PANEL, sessionId) === "visible";
            return kit.reviewButton({
                key: "squad-header-button",
                on: shown,
                text: props.compact ? String(n) : helpers(n),
                label: helpers(n),
                help: shown ? WORDS.hide : WORDS.show,
                // Lands at once: once a pane was shut, the side region's slide can stay 0 wide.
                onPress: view.Handler(() => {
                    const opens = !shown && !Layout.RegionOpen(sessionId);
                    Layout.TogglePanel(PANEL, { sessionId, transition: "none" });
                    if (opens) {
                        Layout.ResizeSide(PANE_W);
                        fitting.set(sessionId, "asked");
                    } else if (shown) {
                        fitting.delete(sessionId);
                    }
                }),
            });
        },
    });

    // The pane opens by itself, once a lead, when its first helper starts while the lead shows.
    // Where the window has no room for its 380 beside the chat it shuts again (`fitPane`), so a
    // small window keeps its chat; the header's button still opens it.
    function openFor(leadId) {
        if (!leadId || opened.has(leadId) || Layout.Narrow()) return;
        if (!read(Sessions, leadId).team.some((s) => stateOf(s).key === "working")) return;
        const region = Layout.RegionOpen(leadId);
        opened.add(leadId);
        Layout.OpenPanel(PANEL, { sessionId: leadId, transition: "none" });
        if (region) return;
        Layout.ResizeSide(PANE_W);
        fitting.set(leadId, "auto");
    }

    Sessions.Changed.Connect((session) => {
        if (!session || session.agent !== MEMBER || !session.parentId) return;
        changed.Fire();
        const routed = Sessions.Routed();
        if (routed && routed.id === session.parentId) openFor(routed.id);
    });
    Sessions.RoutedChanged.Connect(() => {
        const routed = Sessions.Routed();
        if (routed) openFor(routed.id);
    });
}

module.exports = { PANEL, install };

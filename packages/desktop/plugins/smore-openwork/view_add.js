// Adding a team member: a page of the main pane beside the sidebar, boards DesktopAddMember
// (`camp-team`), DesktopAddOwn (`camp-own`), DesktopAddJobs (`camp-jobs`) and DesktopAddTools
// (`camp-tools`). camp_setup.js keeps the flow's state and saves it (`camp.team`); this file draws
// the page and places the page's four tips, and draws the forced screens from view_add_board.js's
// SAMPLE. Its words are the catalog's `add.*` (locales/en.json).
//
// `install(camp)` registers the page "add-member" and the tips, and follows the flow: the page opens
// when the flow does and the flow closes when the app closes the page. `draw` is init.js's "add"
// hook, which nothing calls now: the flow is a page, not a layer over the window.
//
// After a member is added, `camp.state.justAdded` is its id (view_member.js says so and clears it)
// and its session opens.

const ui = require("@opencode/ui");
const kit = require("./kit");
const core = require("./kit_core");
const model = require("./camp_team");
const sceneTeam = require("./camp_scene_team");
const board = require("./view_add_board");
const parts = require("./view_add_parts");

const PAGE_ID = "add-member";

const TIPS = board.TIPS;

// A page narrower than this draws the member's card 200 wide and its tips 200 wide (NARROW_TIP).
const NARROW_PAGE = 840;
const NARROW_TIP = 200;
// A jobs column narrower than this puts each job's time under its words.
const NARROW_JOBS = 520;
// A page this tall draws a scene over the steps and keeps each tip clear of the footer (the board's
// page is 846 high).
const TALL = 832;
// Where the steps start down the page, how tall the member's card is, and the footer.
const STEPS_TOP = 82;
const ME_H = 226;
const FOOT_H = 57;
// How tall each tip is, as wide as the board draws it and 200 wide, for its words in English.
const TIP_H = { wide: { team: 128, own: 128, jobs: 108, tools: 128 }, narrow: { team: 148, own: 148, jobs: 128, tools: 148 } };

let env = null;

// The page's words: the catalog's `add.<name>`.
function say(name, args) {
    return env.I18n.T(`add.${name}`, args);
}

// A word with the member's name in it, or its form for a member with no name yet.
function named(word, name, args) {
    return name ? say(word, Object.assign({ name }, args)) : say(`${word}NoName`, args);
}

function install(camp) {
    kit.init(camp.ctx);
    const T = camp.team;
    if (!T) return;
    const ctx = camp.ctx;
    const Popover = ctx.GetService("Popover");
    const Layout = ctx.GetService("Layout");
    const Store = ctx.GetService("Store");
    const sample = camp.forced ? board.SAMPLE[camp.forced.name] || null : null;
    const scene = sceneTeam.create(ctx);
    env = { camp, T, I18n: ctx.GetService("I18n"), Popover, Layout, Menu: ctx.GetService("Menu"), sample, scene };

    // Tips: one state each, `want` to show on its step, `open`, `yielded` to another tip until its
    // step is shown again, or `seen` (Got it, Escape, or a job added for the jobs tip), which a live
    // window keeps. `openAs` is the place each open tip was opened in (tipSpec).
    const seenStore = sample ? null : Store.Value("camp-add-tips", {});
    const seen = Object.assign({}, (seenStore && seenStore.Get()) || {});
    const tips = { team: "idle", own: "idle", jobs: "idle", tools: "idle" };
    const openAs = { team: null, own: null, jobs: null, tools: null };
    let shownStep = "";
    let trying = false;
    let pageSeen = false;

    function closeTip(step) {
        if (openAs[step]) Popover.Close(openAs[step].id);
        openAs[step] = null;
    }

    function markSeen(step) {
        closeTip(step);
        tips[step] = "seen";
        seen[step] = true;
        if (seenStore) seenStore.Set(Object.assign({}, seen));
    }

    // The Got it button of the tip that is showing, or "".
    function gotKey() {
        const spec = shownStep && tips[shownStep] === "open" ? openAs[shownStep] : null;
        return spec ? `${spec.id}-got` : "";
    }

    function current() {
        return sample ? forcedModel(sample) : liveModel(T);
    }

    // Asks the host to show the step's tip, where tipSpec places it, once the page has drawn its
    // target. An open tip whose place changed (the window was resized, or the tools listed changed)
    // closes and opens in its new place, or waits while no place fits. The host counts a target as
    // shown while it is anywhere in the window, also when the page has scrolled it out of sight, so
    // the tools tip only points at a card in view, worked out from the page's scroll. (A frame's
    // onScroll doesn't reach the plugin yet, so today that is the scroll at the top.)
    function tryTip(step) {
        if (tips[step] === "open") {
            if (sameSpec(tipSpec(step, env.g, current()), openAs[step])) return;
            closeTip(step);
            tips[step] = "want";
        }
        if (trying || tips[step] !== "want") return;
        trying = true;
        task.defer(() => {
            trying = false;
            if (tips[step] !== "want" || shownStep !== step) return;
            const spec = tipSpec(step, env.g, current());
            if (!spec || Popover.Open(spec) === false) return;
            tips[step] = "open";
            openAs[step] = spec;
        });
    }

    // The page drew `step`: the last step's tip closes and this one's is wanted.
    function onStep(step) {
        if (step === shownStep) return;
        if (shownStep) closeTip(shownStep);
        if (shownStep && tips[shownStep] !== "seen") tips[shownStep] = "idle";
        shownStep = step;
        env.scrollY = 0;
        if (step && tips[step] !== "seen") tips[step] = seen[step] && !sample ? "seen" : "want";
    }

    // "Add job": a job added is what the jobs tip asks for, so that tip has been seen.
    env.addJob = () => {
        const count = () => (T.state.own ? T.state.own.jobs.length : 0);
        const before = count();
        T.addJob();
        if (count() > before) markSeen("jobs");
    };

    // Each step's tip twice: as its board draws it, 264 wide, and 200 wide for a narrow page.
    for (const step of Object.keys(TIPS)) {
        for (const narrow of [false, true]) {
            const id = narrow ? `${TIPS[step].id}-narrow` : TIPS[step].id;
            ctx.AddPopover(Object.assign(narrow ? { width: NARROW_TIP } : {}, {
                id,
                title: say(`tip${cap(step)}Label`),
                render(view) {
                    kit.begin(view);
                    // Tab on Got it goes back to the flow's first control.
                    const got = kit.button({ key: `${id}-got`, text: say("tips"), variant: "primary", size: "sm", onPress: view.Handler(() => markSeen(step)) });
                    return kit.tip(Object.assign({ frame: false, key: `${id}-in`, w: narrow ? NARROW_TIP : 264 }, tipWords(step, current()), {
                        actions: [sample ? got : ui.frame({ direction: "row", shrink: false, keys: ["Tab"], onKey: view.Handler(() => Layout.Focus("add-cancel")) }, [got])],
                    }));
                },
                onClose(reason) {
                    openAs[step] = null;
                    if (reason === "escape") markSeen(step);
                    else if (reason === "replaced") tips[step] = "yielded";
                    else if (tips[step] !== "seen") tips[step] = "want";
                },
            }));
        }
    }

    // Escape: the tip goes first, as Got it; then the flow closes.
    function escape() {
        if (shownStep && tips[shownStep] === "open") {
            markSeen(shownStep);
            return;
        }
        if (!sample) T.close();
    }

    function closePage() {
        onStep("");
        if (camp.pages.currentPage() === PAGE_ID) camp.pages.closePage();
    }

    T.attachPage({
        open() {
            pageSeen = false;
            if (camp.pages.currentPage() !== PAGE_ID) camp.pages.openPage(PAGE_ID);
            focusSoon();
        },
        close: closePage,
        added(member) {
            camp.state.justAdded = member.id;
            camp.actions.bump();
        },
    });

    // Escape in one of the flow's fields is handed over (liveField, liveArea) and does what it does on the page.
    if (!sample) {
        for (const name of Object.keys(T.editors)) {
            T.editors[name].KeyPressed.Connect((key) => {
                if (key === "Escape" && camp.pages.currentPage() === PAGE_ID) escape();
            });
        }
    }

    // The keyboard goes to the step's first control once it is drawn. A forced screen draws no focus.
    let focusFor = "";
    function focusSoon() {
        if (sample) return;
        task.spawn(async () => {
            await task.wait(0.15);
            const key = firstControl(T.state.phase);
            if (key && focusFor !== `${T.state.phase}`) {
                focusFor = T.state.phase;
                Layout.Focus(key);
            }
        });
    }
    T.changed.Connect(() => {
        if (T.state.phase === "closed") focusFor = "";
        else if (focusFor && focusFor !== T.state.phase) focusSoon();
    });

    // The app closed the page (a session or a draft opened in its place): the flow closes.
    camp.pages.changed.Connect(() => {
        const here = camp.pages.currentPage() === PAGE_ID;
        if (here) pageSeen = true;
        else if (pageSeen) {
            pageSeen = false;
            onStep("");
            if (!sample) T.left();
        }
    });

    camp.pages.addPage({
        id: PAGE_ID,
        render(view, props) {
            kit.begin(view);
            T.changed.Version();
            const m = sample ? forcedModel(sample) : liveModel(T);
            if (!m) {
                // A page the app opened again on its own, with no flow behind it.
                task.defer(() => {
                    if (T.state.phase === "closed" && !sample && camp.pages.currentPage() === PAGE_ID) camp.pages.closePage();
                });
                return null;
            }
            env.g = geometry(props || {});
            onStep(m.step);
            tryTip(m.step);
            return page(view, m, env.g, {
                escape,
                // Tab on the page's last control: to the tip that is showing, else back to the top.
                afterLast() {
                    Layout.Focus(gotKey() || "add-cancel");
                },
                focusLast() {
                    Layout.Focus(gotKey() || env.lastKey || "add-cancel");
                },
                scrolled(e) {
                    env.scrollY = e && e.maxY ? (e.fy || 0) * e.maxY : 0;
                    tryTip(m.step);
                },
            });
        },
    });

    // A forced screen of this page opens it as the window starts.
    if (sample) {
        task.defer(() => camp.pages.openPage(PAGE_ID));
    }
}

function cap(word) {
    return word.charAt(0).toUpperCase() + word.slice(1);
}

// The tip's words for a step, from what the step shows. A live member is asked to keep to the
// tools switched on for it, which the app doesn't hold it to, so the live tools tip says so; the
// forced screen keeps its board's words.
function tipWords(step, m) {
    const name = m ? m.name : "";
    if (step === "own") return { title: say("tipOwnTitle"), body: named("tipOwnBody", name) };
    if (step === "jobs") return { title: say("tipJobsTitle"), body: say("tipJobsBody") };
    if (step === "tools") {
        const on = m && m.tools ? m.tools.filter((t) => t.on).length : 0;
        const who = name || say("they");
        const these = on === 1 ? say("these1") : on === 2 ? say("these2") : on === 3 ? say("these3") : say("theseN", { n: on });
        if (m && m.forced) return { title: say("tipToolsTitle"), body: say("tipToolsBody", { name: who, these }) };
        return { title: say("tipToolsTitle"), body: on ? say("tipToolsAsked", { name: who, these }) : say("tipToolsAskedNone", { name: who }) };
    }
    return { title: say("tipTeamTitle"), body: say("tipTeamBody") };
}

// Where a step's tip opens: where its board puts it when that covers nothing, else beside its target
// where it covers none of the step's controls, with its arrow on the target. In a narrow page it is
// 200 wide and 7.5 from its target, so that its arrow, which reaches 7.5 past its edge, touches it.
// null while no place fits. Sizes are in points down the page: the steps start at STEPS_TOP (under a
// scene when there is one), the member's card on the left is ME_H high and the footer FOOT_H.
function tipSpec(step, g, m) {
    if (!g || !m || m.step !== step) return null;
    const tip = TIPS[step];
    const narrow = g.cw < NARROW_PAGE;
    const tipH = TIP_H[narrow ? "narrow" : "wide"][step];
    const top = STEPS_TOP + (step === "own" || step === "jobs" ? sceneH(g, step) : 0);
    const meBottom = top + ME_H + 8;
    const footTop = g.height - FOOT_H - (m.error || m.notice ? 28 : 0) - 8;
    const spec = (o) => Object.assign({ id: narrow ? `${tip.id}-narrow` : tip.id, anchorKey: tip.anchor, side: tip.side, align: tip.align, gap: narrow ? 7.5 : tip.gap, offset: tip.offset, surface: "tip" }, o);
    if (step === "team") {
        // With three cards a row, the tip goes right of "Make your own", where the second row has room.
        if (g.cw >= 860) return spec({});
        return spec({ anchorKey: "add-card-own", side: "right", align: "start", gap: 7.5, offset: 0 });
    }
    if (step === "own") {
        // Left of the read-back, under the member's card. The examples above it wrap to two rows
        // in a narrow column.
        const gotTop = top + 20 + 12 + 104 + 12 + (g.rw >= 480 ? 28 : 64) + 12 + 20 + 12;
        const offset = Math.max(narrow ? 0 : tip.offset, meBottom - gotTop);
        return gotTop + offset + tipH <= footTop ? spec({ offset }) : null;
    }
    if (step === "jobs") {
        // Under the field when it fits there, as on the board, else left of it, under the member's card.
        const fieldBottom = top + jobsH(m, g.rw) + 12 + 32;
        if (fieldBottom + (narrow ? 7.5 : tip.gap) + tipH <= footTop) return spec({});
        return fieldBottom - tipH >= meBottom ? spec({ side: "left", align: "end", gap: narrow ? 7.5 : 40, offset: 0 }) : null;
    }
    // The tools tip points at a tool's card, a card switched on first: left of it as on the board,
    // under the member's card with its arrow still on the card. Else, 200 wide, right of a card in
    // the left column where nothing is beside it, and short of the sections' Browse all.
    if (m.toolsState !== "ready") return null;
    const cards = toolCards(m, g.rw);
    const order = cards.filter((c) => c.tool.on).concat(cards.filter((c) => !c.tool.on));
    const left = order.find((c) => {
        const at = Math.max(c.top + tip.offset, meBottom);
        return at <= c.top + 32 && at + tipH <= footTop;
    });
    if (left) return spec({ anchorKey: toolKey(left.tool), offset: Math.max(tip.offset, meBottom - left.top) });
    const h = TIP_H.narrow.tools;
    const free = (c) => !cards.some((o) => o.col === 1 && o.top < c.top + h + 8 && o.top + 62 > c.top - 8);
    const right = (g.rw - 8) / 2 >= NARROW_TIP + 90 && order.find((c) => c.col === 0 && c.top >= 0 && c.top + h <= footTop && free(c));
    return right ? spec({ id: `${tip.id}-narrow`, anchorKey: toolKey(right.tool), side: "right", gap: 7.5, offset: 0 }) : null;
}

function sameSpec(a, b) {
    return Boolean(a && b) && Object.keys(a).every((k) => a[k] === b[k]) && Object.keys(b).every((k) => a[k] === b[k]);
}

// How tall the scene over a step is, with its gap, or 0 for none.
function sceneH(g, step) {
    if (step === "team") return g.tall ? sceneTeam.heightFor(g.cw, false) + 16 : g.cw >= 860 ? sceneTeam.heightFor(g.cw, true) + 16 : 0;
    return g.tall ? sceneTeam.heightFor(g.cw, true) + 16 : 0;
}

// How tall the jobs list is, from its rows: at least 56 high with 12 above and below their words,
// 13 point words on 20 point lines, about 6.6 points a letter, and in a narrow column the time
// under the words. An estimate: the page can't measure what it drew.
function jobsH(m, rw) {
    const lines = (text, w) => Math.max(1, Math.ceil((String(text || "").length * 6.6) / w));
    return 2 + m.jobs.reduce((sum, j) => {
        if (rw < NARROW_JOBS) return sum + 24 + 20 * lines(j.title, rw - 76) + (j.line ? 20 * lines(j.line, rw - 76) : 0) + 4 + 32;
        return sum + Math.max(56, 24 + 20 + (j.line ? 20 * lines(j.line, rw - 76 - 12 - (j.w || 170)) : 0));
    }, 0);
}

// Where each tool's card starts down the page and its column, from the step's fixed sizes: the top
// padding 24, the head 42 and its gap 16, the find row (32, or 72 when stacked) and its gap 12, then
// each section: a 32 head, gap 8, rows of 62 high cards 8 apart (or one 20 high line), and 12 to
// the next. [{ tool, top, col }].
function toolCards(m, rw) {
    const cols = rw >= 480 ? 2 : 1;
    const cards = [];
    let y = STEPS_TOP + (rw >= 560 ? 32 : 72) + 12 - (env.scrollY || 0);
    for (const gr of GROUPS) {
        if (m.filter !== "all" && m.filter !== gr.id) continue;
        const shown = visibleTools(m).filter((t) => t.group === gr.id);
        shown.forEach((tool, i) => cards.push({ tool, top: y + 40 + Math.floor(i / cols) * 70, col: i % cols }));
        const rows = Math.ceil(shown.length / cols);
        y += 40 + (rows ? rows * 70 - 8 : 20) + 12;
    }
    return cards;
}

function firstControl(phase) {
    if (phase === "team") return "add-card-scout-button";
    if (phase === "own") return "add-name-input";
    if (phase === "jobs") return "add-job-field-input";
    if (phase === "tools") return "add-search-input";
    return "";
}

// --- what a step draws ---------------------------------------------------------------------------
//
// Every step draws from one plain object, from board.SAMPLE on a forced screen and from the flow's state
// live: { step, forced, name, face, role, ... }.

function forcedModel(s) {
    const m = Object.assign({ forced: true, busy: false, error: "", notice: "" }, s);
    if (s.step === "team") {
        m.on = s.on.slice();
        m.count = s.on.length;
    }
    if (s.step === "tools") {
        m.tools = s.tools.map((t) => ({ key: `sample:${t[1]}`, group: t[0], title: t[1], sub: t[2], on: s.on.indexOf(t[1]) >= 0 }));
        m.filter = "all";
        m.query = "";
        m.toolsState = "ready";
    }
    return m;
}

function liveModel(T) {
    const st = T.state;
    const phase = st.phase === "saving" ? st.flow.back : st.phase;
    if (!phase || phase === "closed" || !st.draft) return null;
    const ed = T.editors;
    const name = T.ownName();
    const said = ed.ownDoes.Text().trim();
    const m = { step: phase, forced: false, busy: st.phase === "saving", error: st.error, notice: st.notice, name, face: st.own ? st.own.face : "bird", role: T.roleFor(said), said };
    if (phase === "team") {
        m.on = st.draft.members.map((x) => x.id);
        m.count = st.draft.members.length;
        return m;
    }
    if (phase === "own") {
        const example = T.exampleFor(said);
        const when = model.parseWhen(said);
        m.chip = example ? example.chip : "";
        m.when = when ? model.scheduleLabel(when) : "";
        m.bubble = example ? example.bubble : m.when ? say("bubble", { when: m.when }) : "";
        m.does = said;
        m.uses = st.tools && !st.tools.error ? T.namedTools(said).map((t) => t.title) : null;
        m.usesState = !st.tools ? "loading" : st.tools.error ? "error" : "ready";
        return m;
    }
    if (phase === "jobs") {
        m.jobs = (st.own ? st.own.jobs : []).map((j) => {
            const shown = model.timedJob(j);
            return { id: j.id, title: shown.title, line: shown.line, on: j.on, when: model.scheduleLabel(j.schedule), job: j };
        });
        return m;
    }
    m.tools = T.installed().map((t) => ({ key: t.key, group: t.group, title: t.title, sub: toolSub(t), on: Boolean(st.own && st.own.tools[t.key]) }));
    m.filter = st.filter;
    m.query = ed.tool.Text().trim().toLowerCase();
    m.toolsState = !st.tools ? "loading" : st.tools.error ? "error" : "ready";
    return m;
}

function toolSub(t) {
    if (t.kind === "mcp") {
        const s = t.server || {};
        const status = { connected: "connected", pending: "pending", disabled: "disabled", needs_auth: "needsAuth", failed: "failed" }[s.status];
        return status ? say(status) : say("mcp");
    }
    const p = t.plugin || {};
    if (p.failed) return say("pluginFailed");
    if (p.local) return say("localPlugin");
    return p.version ? say("version", { v: p.version }) : say("plugin");
}

function toolKey(t) {
    return `add-tool-${String(t.key).replace(/[^A-Za-z0-9_-]/g, "-")}`;
}

function visibleTools(m) {
    return m.tools.filter((t) => (m.filter === "all" || m.filter === t.group) && (!m.query || t.title.toLowerCase().indexOf(m.query) >= 0));
}

// --- the page --------------------------------------------------------------------------------------

// The page's sizes: the content width (the board's 960 in a 1158 wide pane), the page's height,
// whether it is tall enough for a scene over each step (TALL), and the right column's width.
function geometry(props) {
    const width = props.width || 1158;
    const height = props.height || 846;
    const cw = Math.max(240, Math.min(width, 1008) - 48);
    return { cw, height, tall: height >= TALL, rw: cw - (cw >= NARROW_PAGE ? 312 : 224) };
}

function page(view, m, g, hooks) {
    const heads = {
        team: [say("teamTitle"), say("teamSub"), ""],
        own: [say("ownTitle"), say("ownSub"), say("stepOf", { n: 1 })],
        jobs: [named("jobsTitle", m.name), say("jobsSub"), say("stepOf", { n: 2 })],
        tools: [named("toolsTitle", m.name), named("toolsSub", m.name), say("stepOf", { n: 3 })],
    }[m.step];
    const body = m.step === "team" ? teamStep(view, m, g) : m.step === "own" ? ownStep(view, m, g) : m.step === "jobs" ? jobsStep(view, m, g) : toolsStep(view, m, g);
    const line = m.error || m.notice;
    return ui.frame({ key: "add-page", direction: "col", w: "full", h: "full", fill: "bg-base", role: "region", label: say("region"), keys: ["Escape"], onKey: view.Handler(() => hooks.escape()) }, [
        // One scrolling frame a step, so that each step starts at its top.
        ui.frame({ key: `add-scroll-${m.step}`, direction: "col", w: "full", grow: 1, minH: 0, scrollY: true, align: "center", onScroll: view.Handler((e) => hooks.scrolled(e)) }, [
            ui.col({ w: "full", maxW: 1008, px: 24, pt: 24, pb: 16, gap: 16 }, [
                ui.row({ w: "full", gap: 12, align: "start" }, [
                    ui.col({ grow: 1, minW: 0 }, [
                        ui.row({ gap: 8, align: "center" }, [
                            kit.text(heads[0], "dialogTitle", "text-strong", { truncate: true, shrink: true, minW: 0, role: "heading" }),
                            heads[2] ? kit.badge(heads[2]) : null,
                        ]),
                        kit.text(heads[1], "body", "text-muted", { wrap: true, mt: 2 }),
                    ]),
                    edge(view, m, "shift+Tab", () => hooks.focusLast(), kit.button({ key: "add-cancel", text: say("cancel"), variant: "ghost", disabled: m.busy, onPress: m.forced ? undefined : view.Handler(() => env.T.close()) })),
                ]),
            ].concat(body)),
        ]),
        line ? ui.row({ key: "add-line", w: "full", justify: "center", shrink: false }, [
            ui.row({ w: "full", maxW: 1008, px: 24, pb: 8 }, [kit.text(line, "body", m.error ? "status-danger" : "text-muted", { wrap: true, grow: 1, minW: 0, role: "status" })]),
        ]) : null,
        footer(view, m, hooks),
    ]);
}

function footer(view, m, hooks) {
    const T = env.T;
    const live = !m.forced;
    const press = (fn) => (live ? view.Handler(fn) : undefined);
    const toFirst = () => hooks.afterLast();
    let start = null;
    let end = null;
    if (m.step === "team") {
        start = kit.text(m.count ? say("onTeam", { n: m.count }) : say("nobody"), "body", "text-muted", { truncate: true, shrink: true, minW: 0 });
        end = edge(view, m, "Tab", toFirst, kit.button({ key: "add-done", text: say("done"), variant: "primary", busy: m.busy, onPress: press(() => T.finish()) }));
        env.lastKey = "add-done";
    } else {
        const off = m.step === "tools" ? live && !m.name : live && m.step === "own" && !m.said;
        // With its last button switched off, Back is the flow's last control.
        env.lastKey = off ? "add-back" : m.step === "tools" ? "add-member" : "add-next";
        start = kit.button({ key: "add-back", text: say("back"), variant: "ghost", disabled: m.busy, onPress: press(() => T.back()) });
        if (off) start = edge(view, m, "Tab", toFirst, start);
        if (m.step === "tools") {
            end = kit.button({ key: "add-member", text: m.name ? say("addMember", { name: m.name }) : say("add"), variant: "primary", busy: m.busy, disabled: off, onPress: press(() => T.finish()) });
        } else {
            end = kit.button({ key: "add-next", text: say("next"), variant: "primary", disabled: off, onPress: press(() => T.next()) });
        }
        if (!off) end = edge(view, m, "Tab", toFirst, end);
    }
    return ui.frame({ key: "add-foot", direction: "row", w: "full", justify: "center", border: "border-weak", borderSides: [1, 0, 0, 0], shrink: false }, [
        ui.row({ w: "full", maxW: 1008, px: 24, py: 12, gap: 8, align: "center" }, [start, ui.spacer({ grow: 1 }), end]),
    ]);
}

// The flow keeps Tab inside itself, as a dialog does: Tab on its last control goes to its first and
// Shift+Tab on its first to its last (or to the tip that is showing, which comes after the page). A
// frame's keys reach it only while focus is on the control inside, so these frames act at the ends.
function edge(view, m, chord, go, kid) {
    if (m.forced) return kid;
    return ui.frame({ direction: "row", shrink: false, keys: [chord], onKey: view.Handler(go) }, [kid]);
}

function sceneNode(view, m, g, short, kids) {
    const bird = m.step !== "team" && m.face === "bird";
    return env.scene(view, { key: "add-scene", w: g.cw, short, bird, label: say(short && bird ? "sceneBird" : "scene"), kids });
}

// --- DesktopAddMember -----------------------------------------------------------------------------

function teamStep(view, m, g) {
    const T = env.T;
    const cols = g.cw >= 860 ? 5 : 3;
    const w = (g.cw - 10 * (cols - 1)) / cols;
    const cards = model.PRESETS.map((preset) => {
        const on = m.on.indexOf(preset.id) >= 0;
        return kit.teamCard({
            key: `add-card-${preset.id}`,
            face: preset.face,
            name: preset.name,
            role: preset.role,
            about: board.atBoard(preset.line, w),
            on,
            w,
            h: 182,
            action: {
                key: `add-card-${preset.id}-button`,
                text: on ? say("added") : say("add"),
                icon: on ? "check" : undefined,
                label: `${on ? say("added") : say("add")}, ${preset.name}`,
                disabled: m.busy,
                onPress: m.forced ? undefined : view.Handler(() => T.togglePreset(preset)),
            },
        });
    });
    cards.push(kit.card({ key: "add-card-own", kind: "team", w, h: 182 }, [
        ui.row({ key: "add-own-who", gap: 10, align: "center" }, [kit.blankFace({ size: 40 }), kit.rowMain(say("ownName"), say("ownRole"), { truncate: true })]),
        kit.text(board.atBoard(say("ownAbout"), w), "body", "text-muted", { grow: 1, wrap: true, maxLines: 3 }),
        kit.button({ key: "add-card-own-button", text: say("describe"), variant: "outline", full: true, disabled: m.busy, onPress: m.forced ? undefined : view.Handler(() => T.go("own")) }),
    ]));
    const rows = [];
    for (let i = 0; i < cards.length; i += cols) rows.push(ui.row({ w: "full", gap: 10 }, cards.slice(i, i + cols)));
    // A short page keeps the cards in view: the scene is short over one row of cards and left out
    // over two (sceneH).
    return [
        g.tall || cols === 5 ? sceneNode(view, m, g, !g.tall) : null,
        ui.col({ key: "add-cards", w: "full", gap: 10 }, rows),
    ];
}

// --- the member of your own: the card on the left --------------------------------------------------

function meCard(view, m, w) {
    const T = env.T;
    const field = m.forced
        // Local stand-in for kit.field (view_add only): the board centres the name in its field, and
        // a live field's text is set at the start (`ui.field` has no text alignment).
        ? ui.frame({ key: "add-name", role: "group", label: say("name"), direction: "row", align: "center", justify: "center", w: "full", h: 32, px: 10, radius: 6, fill: "bg-base", border: "border-base", borderWidth: 1 }, [
            kit.text(m.name, "body", "text-strong", { truncate: true, textAlign: "center" }),
        ])
        : parts.liveField({ key: "add-name", label: say("name"), editor: T.editors.ownName, placeholder: say("name"), disabled: m.busy, onSubmit: view.Handler(() => T.next()) });
    return kit.card({ key: "add-me", kind: "me", w, align: "center", shrink: false }, [
        kit.face({ name: m.face, size: 96 }),
        field,
        kit.text(m.role, "body", "text-muted", { textAlign: "center", wrap: true, maxLines: 2 }),
    ]);
}

function ownColumns(view, m, g, right) {
    const me = g.cw >= NARROW_PAGE ? 280 : 200;
    const gap = g.cw >= NARROW_PAGE ? 32 : 24;
    return ui.row({ key: "add-own", w: "full", gap, align: "start" }, [
        meCard(view, m, me),
        ui.col({ grow: 1, minW: 0, gap: 12 }, right(g.cw - me - gap)),
    ]);
}

// --- DesktopAddOwn ------------------------------------------------------------------------------------

function ownStep(view, m, g) {
    const T = env.T;
    const kids = [];
    if (g.tall) {
        const h = sceneTeam.heightFor(g.cw, true);
        // The board centres the bubble 16% across the scene with its bottom 48% up it.
        const across = 0.16 * g.cw;
        const bubble = m.bubble
            ? [ui.frame({ pin: { left: 0, bottom: 0.48 * h }, w: across * 2, direction: "row", justify: "center" }, [parts.speech(m.bubble, across * 2)])]
            : [];
        kids.push(sceneNode(view, m, g, true, bubble));
    }
    kids.push(ownColumns(view, m, g, (rw) => [
        kit.text(named("ask", m.name), "bodyMedium", "text-strong", { wrap: true }),
        m.forced
            ? parts.areaWords({ key: "add-said", label: named("ask", m.name), value: m.said })
            : parts.liveArea({ key: "add-said", label: named("ask", m.name), editor: T.editors.ownDoes, placeholder: say("askPlaceholder"), disabled: m.busy }),
        ui.row({ key: "add-examples", role: "group", label: say("examples"), w: "full", gap: 8, wrap: true }, T.examples.map((example, i) => kit.teamChip({
            key: `add-example-${i}`,
            text: example.chip,
            on: m.chip === example.chip,
            onPress: m.forced ? undefined : view.Handler(() => T.useExample(example)),
        }))),
        kit.text(say("understood"), "bodyMedium", "text-muted", { wrap: true }),
        understood(m, rw),
    ]));
    return kids;
}

// "What Camp understood": only what was worked out from the words, and one plain line for a part
// that could not be.
function understood(m, rw) {
    const plain = (text) => kit.text(text, "body", "text-muted", { wrap: true, grow: 1, minW: 0 });
    const usesLine = m.usesState === "loading" ? say("usesLoading") : m.usesState === "error" ? say("usesError") : say("usesNone");
    const uses = m.uses && m.uses.length
        ? ui.row({ grow: 1, minW: 0, gap: 6, wrap: true }, m.uses.map((name) => kit.badge(name)))
        : plain(usesLine);
    const row = (term, value, first) => ui.row({ w: "full", gap: 12, align: "start", mt: first ? 0 : 10 }, [
        kit.text(term, "body", "text-muted", { w: rw >= 360 ? 64 : 48, shrink: false, truncate: true }),
        value,
    ]);
    return kit.card({ key: "add-own-got", w: "full", px: 16, py: 14 }, [
        row(say("when"), m.when ? kit.text(m.when, "body", "text-strong", { wrap: true, grow: 1, minW: 0 }) : plain(say("whenUnknown")), true),
        row(say("does"), m.does ? kit.text(m.forced ? board.atBoard(m.does, rw) : m.does, "body", "text-strong", { wrap: true, grow: 1, minW: 0 }) : plain(say("doesNone"))),
        row(say("uses"), uses),
    ]);
}

// --- DesktopAddJobs ---------------------------------------------------------------------------------

function jobsStep(view, m, g) {
    const T = env.T;
    const kids = [];
    if (g.tall) kids.push(sceneNode(view, m, g, true));
    kids.push(ownColumns(view, m, g, (rw) => [
        m.jobs.length
            ? kit.list({ key: "add-jobs" }, m.jobs.map((j, i) => jobRow(view, m, j, i === 0, rw)))
            : kit.list({ key: "add-jobs" }, [kit.empty(say("noJobs"))]),
        ui.row({ w: "full", gap: 8, align: "center" }, [
            ui.col({ grow: 1, minW: 0 }, [(m.forced ? kit.field : parts.liveField)({
                key: "add-job-field",
                label: named("jobPlaceholder", m.name),
                editor: m.forced ? undefined : T.editors.job,
                placeholder: named("jobPlaceholder", m.name),
                disabled: m.busy,
                onSubmit: m.forced ? undefined : view.Handler(() => env.addJob()),
            })]),
            kit.button({ key: "add-job", text: say("addJob"), icon: "plus", variant: "outline", disabled: m.busy, onPress: m.forced ? undefined : view.Handler(() => env.addJob()) }),
        ]),
    ]));
    return kids;
}

function jobRow(view, m, j, first, rw) {
    const T = env.T;
    const when = j.when || say("pickTime");
    const toggle = kit.toggle({ key: `add-job-${j.id}-switch`, label: j.title, on: j.on, disabled: m.busy || !m.forced && !j.when, onPress: m.forced ? undefined : view.Handler(() => T.toggleJob(j.id)) });
    // In a narrow column the time goes under the words, as wide as it needs.
    const narrow = rw < NARROW_JOBS;
    const select = parts.timeSelect({ key: `add-job-${j.id}-when`, text: when, label: `${when}, ${j.title}`, w: narrow ? undefined : j.w, maxW: narrow ? rw - 76 : Math.max(120, rw * 0.45), busy: m.busy, onPress: m.forced ? undefined : view.Handler(() => pickTime(j)) });
    return kit.row({ key: `add-job-${j.id}`, first }, narrow
        ? [toggle, ui.col({ grow: 1, minW: 0, gap: 4, align: "start" }, [parts.rowWords(j.title, j.line), select])]
        : [toggle, kit.rowMain(j.title, j.line), select]);
}

async function pickTime(j) {
    const T = env.T;
    const picked = await env.Menu.OpenAsync({
        anchorKey: `add-job-${j.id}-when`,
        label: say("runsWhen", { title: j.title }),
        align: "end",
        items: model.scheduleOptions(j.job).map((o) => ({ id: o.value, title: o.label, checked: o.value === j.job.schedule })),
    });
    if (picked) T.setJobSchedule(j.id, picked);
}

// --- DesktopAddTools --------------------------------------------------------------------------------

const GROUPS = [
    { id: "smores", title: "smoresPlugins", tab: "smores", none: "noSmores" },
    { id: "opencode", title: "opencodePlugins", tab: "opencode", none: "noOpencode" },
    { id: "mcp", title: "mcpServers", tab: "mcp", none: "noMcp" },
];

function toolsStep(view, m, g) {
    const T = env.T;
    return [ownColumns(view, m, g, (rw) => {
        const tabs = kit.tabs({
            key: "add-tabs",
            label: say("search"),
            pill: true,
            value: m.filter,
            items: [{ id: "all", text: say("all") }].concat(GROUPS.map((gr) => ({ id: gr.id, text: say(gr.tab) }))),
            onPress: m.forced ? undefined : (id) => view.Handler(() => T.setFilter(id)),
        });
        const search = parts.searchField({ key: "add-search", label: say("search"), editor: m.forced ? undefined : T.editors.tool, placeholder: say("search") });
        const find = rw >= 560
            ? ui.row({ w: "full", gap: 12, align: "center" }, [ui.col({ grow: 1, minW: 0 }, [search]), tabs])
            : ui.col({ w: "full", gap: 12 }, [search, tabs]);
        // Until what is installed is read, one plain line stands for all three sections.
        if (m.toolsState !== "ready") {
            return [find, kit.text(say(m.toolsState === "loading" ? "toolsLoading" : "toolsError"), "body", "text-muted", { key: "add-tools-line", wrap: true, role: "status" })];
        }
        const sections = GROUPS.filter((gr) => m.filter === "all" || m.filter === gr.id).map((gr) => toolSection(view, m, gr, rw));
        return [find].concat(sections);
    })];
}

function toolSection(view, m, gr, rw) {
    const T = env.T;
    const browse = kit.button({ key: `add-browse-${gr.id}`, text: say("browse"), variant: "ghost", onPress: m.forced ? undefined : view.Handler(() => T.say(say("browseNotReady"))) });
    const all = m.tools.filter((t) => t.group === gr.id);
    const shown = all.filter((t) => !m.query || t.title.toLowerCase().indexOf(m.query) >= 0);
    let kids;
    if (!all.length) kids = [plainLine(say(gr.none))];
    else if (!shown.length) kids = [plainLine(say("noMatch"))];
    else {
        const two = rw >= 480;
        const w = two ? (rw - 8) / 2 : rw;
        const cards = shown.map((t) => toolCard(view, m, t, w));
        const rows = [];
        for (let i = 0; i < cards.length; i += two ? 2 : 1) rows.push(ui.row({ w: "full", gap: 8 }, cards.slice(i, i + (two ? 2 : 1))));
        kids = [ui.col({ w: "full", gap: 8 }, rows)];
    }
    return kit.section({ key: `add-sec-${gr.id}`, title: say(gr.title), action: browse }, kids);
}

function plainLine(text) {
    return kit.text(text, "body", "text-muted", { wrap: true });
}

function toolCard(view, m, t, w) {
    const T = env.T;
    return kit.card({ key: toolKey(t), kind: "tool", w }, [
        kit.tile({ text: t.title.charAt(0).toUpperCase(), size: "l" }),
        kit.rowMain(t.title, t.sub, { truncate: true }),
        kit.toggle({ key: `${toolKey(t)}-switch`, label: t.title, on: t.on, disabled: m.busy, onPress: m.forced ? undefined : view.Handler(() => T.toggleTool(t.key)) }),
    ]);
}

// init.js's "add" hook. The flow is a page now, so nothing is drawn over the window.
function draw() {
    return null;
}

module.exports = { install, draw, PAGE_ID };

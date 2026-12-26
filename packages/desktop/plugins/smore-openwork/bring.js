// Set-up's look and bring-over, without their drawing (view_setup.js draws them).
//
// `rows`, `total` and `leave` read what the look found by kind: projects, instructions, skills,
// memories, connected tools and past sessions, each with the apps it comes from. `create` makes
// the two things that run: the look, app by app, and the copy, which goes on in a toast while
// set-up moves to the platforms step.
//
// Both are explicit state machines kept on `camp.state`:
//   look  { phase: "idle" | "looking" | "done" | "failed", apps: { cc: { state, seen } } }
//         an app's state is "next", "looking", "found" or "none"
//   copy  { phase: "idle" | "running" | "done" | "failed", at, of, result }
// `off` holds the keys left behind ("cc/sess": Claude Code's past sessions), `open` the kinds
// opened to see their apps, and `days` how far back past sessions go (7, 14 or 30).

const migration = require("./migration");

const APPS = migration.APPS;
const APP = {};
for (const app of APPS) APP[app.id] = app;

// How long the finished toast stays, in seconds.
const DONE_FOR = 8;
// How many later windows go on with a copy that ended early, so one that can never end does not
// start again with every launch.
const RESUMES = 2;

function key(tool, kind) {
    return `${tool.id}/${kind}`;
}

/**
 * The Bring list: one row per kind something was found for. `apps` are the apps that keep some
 * of it ({ id, name, mark, n, on }), `n` is how many are ticked, `of` how many were found and
 * `value` the tick box: true, false or "mixed". An app with past sessions in the widest range
 * stays in their row whatever range is picked, so a short range with none keeps the row and its
 * range picker; `n` is then 0 and nothing of it comes over.
 */
function rows(tools, off, days) {
    const widest = migration.RANGES[migration.RANGES.length - 1];
    return migration.KINDS.map((kind) => {
        const apps = (tools || [])
            .filter((tool) => migration.count(tool, kind, widest) > 0)
            .map((tool) => ({ id: tool.id, key: key(tool, kind), name: APP[tool.id].name, mark: APP[tool.id].mark, n: migration.count(tool, kind, days), on: !off[key(tool, kind)] }));
        const of = apps.reduce((sum, app) => sum + app.n, 0);
        const n = apps.reduce((sum, app) => sum + (app.on ? app.n : 0), 0);
        const ticked = apps.filter((app) => app.on).length;
        return { id: kind, apps, n, of, value: ticked === apps.length ? true : ticked ? "mixed" : false };
    }).filter((row) => row.apps.length);
}

/** How many items are ticked. */
function total(tools, off, days) {
    return rows(tools, off, days).reduce((sum, row) => sum + row.n, 0);
}

/**
 * The keys of what stays behind, for the copy: an app the look did not find, and each kind of a
 * found app that is unticked or that the list did not show, so the copy takes only what was on
 * screen.
 */
function leave(tools, off, days) {
    const out = APPS.filter((app) => !(tools || []).some((tool) => tool.id === app.id)).map((app) => app.id);
    for (const tool of tools || []) {
        for (const kind of migration.KINDS) {
            if (off[key(tool, kind)] || !migration.count(tool, kind, days)) out.push(key(tool, kind));
        }
    }
    return out;
}

/** The names of the apps something was found in, in the look's order. */
function foundIn(tools) {
    return APPS.filter((app) => (tools || []).some((tool) => tool.id === app.id)).map((app) => app.name);
}

function restLook() {
    const apps = {};
    for (const app of APPS) apps[app.id] = { state: "next", seen: 0 };
    return { phase: "idle", apps };
}

function restCopy() {
    return { phase: "idle", at: 0, of: 0, result: null };
}

/**
 * The look and the copy. `deps`: `Process`, `state` (camp.state), `changed()` to redraw,
 * `alive()` false once the window half is gone, `readOnboarding`, `updateOnboarding`, and
 * `onCopied(result)` once a copy has ended and its toast has gone. `result` is the copy's own
 * (`copied`, `kept`, `skipped`, `failed`, `dest`), or `{ cut: true, at, of, again, dest }` for a
 * copy that ended early: how far it got, and whether the next window goes on with it.
 */
function create(deps) {
    const state = deps.state;
    let stopLook = () => {};
    let stopCopy = () => {};
    state.look = restLook();
    state.copy = restCopy();
    state.days = 30;

    // What the look ends on: the Bring step with something found, else the platforms step's
    // "none found" form. Only while the Looking step is still the one on screen.
    function leaveLooking() {
        if (state.step === "looking") state.step = state.tools.length ? "bring" : "models-none";
    }

    function onLook(event) {
        if (!deps.alive() || state.look.phase !== "looking") return;
        if (event.phase === "app") {
            state.look.apps[event.id].state = "looking";
        } else if (event.phase === "seen") {
            state.look.apps[event.id].seen = event.n;
        } else if (event.phase === "found") {
            state.look.apps[event.id].state = event.tool ? "found" : "none";
            if (event.tool) state.tools = state.tools.concat([event.tool]);
        } else if (event.phase === "done") {
            state.look.phase = "done";
            state.claudeAuth = event.claudeAuth;
            leaveLooking();
        } else {
            state.look.phase = "failed";
            restApps();
        }
        deps.changed();
    }

    // A look that stops leaves no app being looked in.
    function restApps() {
        for (const app of APPS) {
            if (state.look.apps[app.id].state === "looking") state.look.apps[app.id] = { state: "next", seen: 0 };
        }
    }

    /** Starts the look again from the first app. */
    function startLook() {
        stopLook();
        state.look = restLook();
        state.look.phase = "looking";
        state.tools = [];
        state.off = {};
        state.open = {};
        stopLook = migration.look(deps.Process, onLook);
        deps.changed();
    }

    /**
     * The look for a caller that only needs its answer: starts it unless it has run or is running.
     * A forced screen has no Process and never looks.
     */
    function ensureLook() {
        if (state.look.phase === "idle" && deps.Process) startLook();
    }

    /** Ends a look that is running. What the finished apps keep stays found. */
    function endLook() {
        stopLook();
        stopLook = () => {};
        if (state.look.phase !== "looking") return;
        restApps();
        state.look.phase = state.tools.length ? "done" : "idle";
        deps.changed();
    }

    function onCopy(event) {
        if (!deps.alive() || state.copy.phase !== "running") return;
        if (event.phase === "progress") {
            state.copy.at = Math.min(event.at, state.copy.of);
            deps.changed();
            return;
        }
        if (event.phase === "cut") {
            // The copy ended without its result: what it had dealt with is in the archive and the
            // rest is not. Its order stays with the profile so the next window goes on with it.
            const order = deps.readOnboarding().bringing || {};
            const cuts = (Number(order.cuts) || 0) + 1;
            const again = event.at > 0 && cuts <= RESUMES;
            deps.updateOnboarding({ bringing: again ? Object.assign({}, order, { cuts }) : null });
            return endCopy("failed", 0, { cut: true, at: Math.min(event.at, state.copy.of), of: state.copy.of, again, dest: deps.readOnboarding().archive || "" });
        }
        const result = event.result;
        const moved = (result.copied || 0) + (result.kept || 0);
        deps.updateOnboarding({ bringing: null, archive: result.dest || deps.readOnboarding().archive || null });
        // The count ends on what was really dealt with, which the look's count only forecast.
        endCopy(moved ? "done" : "failed", moved, result);
    }

    // The toast's last state, then the result once the toast has gone.
    function endCopy(phase, moved, result) {
        const shown = { phase, at: moved, of: moved, result };
        state.copy = shown;
        deps.changed();
        task.spawn(async () => {
            if (phase === "done") await task.wait(DONE_FOR);
            if (!deps.alive() || state.copy !== shown) return;
            state.copy = restCopy();
            deps.changed();
            deps.onCopied(result);
        });
    }

    function runCopy(order) {
        stopCopy();
        state.copy = { phase: "running", at: 0, of: order.of, result: null };
        stopCopy = migration.importMacTools(deps.Process, order.leave, order.days, onCopy);
        deps.changed();
    }

    /**
     * Bring it over: starts the copy of what is ticked and hands set-up on to the platforms step.
     * The order is kept with the profile until the copy ends, so a copy cut short by quitting
     * starts again with the next window. With nothing ticked there is nothing to copy. While a
     * copy is already running the button only moves on, and that copy carries on in its toast.
     */
    function startCopy() {
        if (state.copy.phase === "running") {
            state.step = "models";
            return deps.changed();
        }
        const order = { leave: leave(state.tools, state.off, state.days), days: state.days, of: total(state.tools, state.off, state.days) };
        state.step = "models";
        if (!order.of) return deps.changed();
        deps.updateOnboarding({ bringing: order });
        runCopy(order);
    }

    /** As the window starts: goes on with a copy that quitting cut short. */
    function resumeCopy() {
        const order = deps.readOnboarding().bringing;
        if (!order || !Array.isArray(order.leave) || state.copy.phase === "running") return;
        runCopy({ leave: order.leave, days: order.days, of: Number(order.of) || 0 });
    }

    function dispose() {
        stopLook();
        stopCopy();
    }

    return { startLook, ensureLook, endLook, startCopy, resumeCopy, dispose };
}

module.exports = { APPS, rows, total, leave, foundIn, create };

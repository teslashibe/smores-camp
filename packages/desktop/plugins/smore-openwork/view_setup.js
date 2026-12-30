// Set-up up to the platforms step: how to start (`DesktopAsk`), the look for other apps'
// set-ups (`DesktopLooking`), what comes over (`DesktopBring`), and the toast the copy runs in
// (`DesktopModels`, `DesktopVenice`). init.js owns the dialog itself and calls `draw` for the
// steps `ask`, `looking` and `bring`, and `holding` for the presses of every step; bring.js runs
// the look and the copy.
//
// From `camp`: `state` (step, look, tools, off, open, days, copy, windowSize), `actions.setup`
// (dismiss, back, fresh), `actions.bring` (look, stopLook, start), `actions.bump`, `setupShown`,
// `text.thisComputer`, `changed`, `forced` and `ctx`. Every word is a `setup.*` string of the
// plugin's catalog (`locales/en.json`).

const ui = require("@opencode/ui");
const kit = require("./kit");
const bring = require("./bring");

// Wording that names the computer, as catalog keys: the boards' words for a Mac, then the words
// every other system gets. Windows and Linux can be given words of their own here.
const COMPUTER = {
    // "Camp looks in ... on this Mac, and you choose what gets copied"
    looksIn: ["setup.ask.over.line.mac", "setup.ask.over.line.other"],
    // "Search my Mac"
    search: ["setup.ask.over.button.mac", "setup.ask.over.button.other"],
    // "This can take a minute on a Mac with years of sessions"
    aMinute: ["setup.looking.line.mac", "setup.looking.line.other"],
    // "Show in Finder"
    reveal: ["setup.copied.reveal.mac", "setup.copied.reveal.other"],
};

// What each forced screen shows, by screen name: the boards' sample values. A live screen reads
// none of this.
const one = (id, proj, ins, skills, mem, tools, sess) => ({ id, n: { proj, ins, skills, mem, tools, sess } });
const FOUND = [one("cc", 8, 1, 6, 30, 3, [31, 97, 258]), one("cx", 4, 1, 3, 11, 0, [12, 44, 121]), one("cu", 2, 1, 0, 0, 1, [3, 9, 33])];
const SAMPLES = {
    ask: {},
    looking: { looking: { id: "cc", seen: 5200 } },
    bring: { tools: FOUND },
    bringing: { tools: FOUND, copy: { phase: "running", at: 211, of: 483 } },
    brought: { tools: FOUND, copy: { phase: "done", at: 483, of: 483 } },
};

const RANGES = [7, 14, 30];

// The copy's toast and the set-up dialog, as the boards place them: the toast 16 from the window's
// right and bottom edges, the dialog in the middle and 704 high where the window has the room.
const TOAST = { w: 296, h: 60, inset: 16, pad: 12 };
const DIALOG = { w: 680, h: 704, inset: 16 };

let I18n = null;

function t(key, args) {
    return I18n.T(key, args);
}

// 5200 as "5,200".
function num(n) {
    return I18n.Number(Math.max(0, Math.round(Number(n) || 0)));
}

// A counted phrase: the catalog holds its `.one` and `.other` forms.
function counted(key, n, args) {
    return t(key, Object.assign({ count: n, n: num(n) }, args));
}

// "Claude Code, ChatGPT/Codex and Cursor"
function listed(names) {
    return names.length < 2 ? names.join("") : t("setup.bring.and", { first: names.slice(0, -1).join(", "), last: names[names.length - 1] });
}

function computer(camp, phrase) {
    return t(COMPUTER[phrase][camp.text.thisComputer === "this Mac" ? 0 : 1]);
}

// The forced screen a row stands for: `bring-no-account` and `bringing` are rows of their own.
function sampleOf(camp) {
    if (!camp.forced) return null;
    return SAMPLES[camp.forced.name.replace("-no-account", "")] || SAMPLES[camp.forced.alias] || null;
}

function showsCopy(copy) {
    return copy.phase === "running" || copy.phase === "done";
}

/**
 * Where the copy's count can be seen while the set-up dialog `id` ("setup", "setup-fit" or "")
 * is open in a window of `size`: "corner" is the boards' toast, and "dialog" a line inside the
 * dialog, for a window so small that the dialog would hide the toast. Beside the dialog the
 * toast may lose its own padding to it and no more, which keeps the boards' toast in a window of
 * the size the app first opens at (1280 wide). The fixed dialog's height is known; the one that
 * fits its content may reach as far down as the toast.
 */
function toastPlace(size, id) {
    if (!id || !size.w) return "corner";
    if ((size.w + DIALOG.w) / 2 <= size.w - TOAST.inset - TOAST.w + TOAST.pad) return "corner";
    const tall = Math.min(DIALOG.h, size.h - 2 * DIALOG.inset);
    if (id === "setup" && (size.h + tall) / 2 <= size.h - TOAST.inset - TOAST.h) return "corner";
    return "dialog";
}

function copyWords(copy) {
    return {
        title: t(copy.phase === "done" ? "setup.copy.done" : "setup.copy.running"),
        count: t("setup.copy.count", { at: num(copy.at), of: num(copy.of) }),
        value: copy.of ? copy.at / copy.of : 1,
    };
}

function install(camp) {
    kit.init(camp.ctx);
    I18n = camp.ctx.GetService("I18n");
    const sample = sampleOf(camp);
    if (sample) {
        // A forced screen's state, in this window's memory only.
        const state = camp.state;
        state.tools = sample.tools || [];
        if (sample.looking) {
            state.look.phase = "looking";
            state.look.apps[sample.looking.id] = { state: "looking", seen: sample.looking.seen };
        }
        if (sample.copy) state.copy = Object.assign({ result: null }, sample.copy);
    }
    // The copy's toast, 16 from the window's right and bottom edges as the boards place it.
    // HOST-WAIT: `Toast.Show` has no progress bar, so the toast is drawn here; and a plugin's
    // overlay slot sits under an open dialog, where the boards draw the toast over the scrim.
    camp.ctx.AddSlot({
        id: "setup-toast",
        at: "window.overlay",
        order: 2,
        render(view, props) {
            kit.begin(view);
            const state = camp.state;
            const shown = camp.setupShown();
            // The dialog is not told the window's size, so the size seen here is kept for it,
            // and it draws again when the count moves between the corner and the dialog.
            const size = props && props.width ? { w: props.width, h: props.height } : state.windowSize;
            if (size.w !== state.windowSize.w || size.h !== state.windowSize.h) {
                const moved = toastPlace(size, shown) !== toastPlace(state.windowSize, shown);
                state.windowSize = size;
                if (moved && showsCopy(state.copy)) task.defer(camp.actions.bump);
            }
            if (!showsCopy(state.copy) || toastPlace(size, shown) === "dialog") return null;
            return ui.frame({ key: "setup-toast-place", pin: { right: TOAST.inset, bottom: TOAST.inset } }, [
                kit.toast(Object.assign({ key: "setup-toast" }, copyWords(state.copy))),
            ]);
        },
    });
}

/**
 * The dialog's content under a line with the copy's count, in a window where the dialog would
 * hide the toast (`toastPlace`). Everywhere else it is the content as it came. `id` is the
 * dialog. The line is at the top because the dialog that fits its content scrolls as a whole
 * once it is as tall as the window lets it be, and its top is what always shows.
 */
function withCopy(view, camp, id, content) {
    const copy = camp.state.copy;
    if (!showsCopy(copy) || toastPlace(camp.state.windowSize, id) !== "dialog") return content;
    kit.begin(view);
    const words = copyWords(copy);
    const fit = id === "setup-fit";
    return ui.col(fit ? { key: "setup-with-copy", w: "full" } : { key: "setup-with-copy", w: "full", h: "full" }, [
        ui.frame({ key: "setup-copy-line", direction: "row", align: "center", w: "full", minH: 41, px: 16, py: 10, gap: 12, border: "border-weak", borderSides: [0, 0, 1, 0], shrink: false }, [
            kit.text(words.title, "bodyMedium", "text-strong", { noWrap: true }),
            ui.frame({ direction: "row", grow: 1, minW: 24 }, [kit.progress({ key: "setup-copy-bar", value: words.value, label: `${words.title}, ${words.count}` })]),
            kit.text(words.count, "bodyTabular", "text-muted", { noWrap: true }),
        ]),
        // The step takes what the line leaves, in both dialogs. A step drawn as tall as its parent
        // (the platforms step) took the whole height under the line too, and in the dialog as tall
        // as its content that pushed its footer out of the dialog.
        ui.frame({ key: "setup-under-copy", direction: "col", w: "full", grow: 1, minH: 0 }, [content]),
    ]);
}

// A press that moves set-up on holds the next step's presses for a moment. The first click of a
// quick double press on a step's main button moves set-up on, and the second lands on what the
// next step draws in the same place: Open Camp's place is the Google card's, whose sign-in it then
// started. So a press is dropped when the press before it was on another step less than
// PRESS_HOLD ago, the double-click time macOS and Windows set by default. A step that comes by
// itself (the look ends) or a set-up opened from outside takes its first press at once.
//   { step, at }   the step of the last press taken, and the time (ms) of the last press, taken
//                  or dropped, so the third click of a quick triple press is dropped too
// Events: { type: "press", step, at } for a press, change, select or link on a step's control,
// and { type: "dismiss", step, at } for Esc or a press outside the dialog: the second click lands
// there when the step it brought shows in the smaller dialog. The one effect is "pass" or "drop".
const PRESS_HOLD = 500;
const HELD_KINDS = { press: true, "middle-press": true, change: true, select: true, link: true };
const presses = new WeakMap();

function pressNext(state, event) {
    if (state.step !== event.step && event.at - state.at < PRESS_HOLD) return { state: { step: state.step, at: event.at }, effects: ["drop"] };
    if (event.type === "dismiss") return { state, effects: ["pass"] };
    return { state: { step: event.step, at: event.at }, effects: ["pass"] };
}

function press(camp, event) {
    const next = pressNext(presses.get(camp) || { step: "", at: -Infinity }, event);
    presses.set(camp, next.state);
    return next.effects[0];
}

// The dialog's view for the controls of `step`: their presses, changes, selects and links go
// through `pressNext`, and every other event goes straight on.
function holding(view, camp, step) {
    return {
        dark: view.dark,
        reducedMotion: view.reducedMotion,
        Memo: (key, version, build) => view.Memo(key, version, build),
        Handler: (callback) => view.Handler((event) => {
            if (event && HELD_KINDS[event.kind] && press(camp, { type: "press", step, at: Date.now() }) === "drop") return undefined;
            return callback(event);
        }),
    };
}

/**
 * Once a copy has ended and its toast has gone: what was really done, in the app's own toast.
 * The copy is an archive folder that nothing in Camp reads yet, and the line says so. A copy
 * that ended early says how far it got.
 */
function copied(camp, result) {
    const Toast = camp.ctx.GetService("Toast");
    const reveal = result.dest ? [{ label: computer(camp, "reveal"), revealPath: result.dest, variant: "secondary" }] : [];
    if (result.cut && result.at) {
        Toast.Show({
            variant: "error",
            title: t("setup.cut.title"),
            description: t(result.again ? "setup.cut.line.again" : "setup.cut.line.end", { at: num(result.at), of: num(result.of) }),
            duration: 12,
            actions: reveal,
        });
        return;
    }
    const moved = (result.copied || 0) + (result.kept || 0);
    if (!moved) {
        Toast.Show({ variant: "error", title: t("setup.notCopied.title"), description: t("setup.notCopied.line"), duration: 10 });
        return;
    }
    const facts = [counted("setup.copied.saved", moved)];
    if (result.failed) facts.push(t("setup.copied.failed", { n: num(result.failed) }));
    if (result.skipped) facts.push(t("setup.copied.skipped", { n: num(result.skipped) }));
    Toast.Show({ title: t("setup.copied.title"), description: t("setup.copied.line", { facts: facts.join(", ") }), duration: 12, actions: reveal });
}

// ---------------------------------------------------------------------------------------------
// The steps. Each returns the dialog's header, body and footer.

function closeButton(view, camp) {
    if (!camp.actions.setup.canDismiss()) return {};
    return { closeKey: "setup-close", onClose: view.Handler(camp.actions.setup.dismiss) };
}

function back(view, camp) {
    return kit.button({ key: "setup-back", variant: "ghost", text: t("setup.back"), onPress: view.Handler(camp.actions.setup.back) });
}

function option(o, marks, button) {
    return kit.card({ key: o.key, kind: "option", main: o.main, grow: 1, w: 180, minW: 180, role: "group", label: o.title }, [
        ui.row({ gap: 6, wrap: true }, marks),
        ui.col({ gap: 4, grow: 1, minW: 0 }, [
            kit.text(o.title, "dialogTitle", "text-strong", { role: "heading", wrap: true }),
            kit.text(o.line, "body", "text-muted", { wrap: true }),
        ]),
        button,
    ]);
}

function ask(view, camp) {
    const actions = camp.actions;
    return [
        kit.dialogHeader(Object.assign({ key: "setup-head", title: t("setup.ask.title") }, closeButton(view, camp))),
        kit.dialogBody({ key: "setup-body", gap: 20 }, [
            ui.row({ w: "full", gap: 12, align: "stretch", wrap: true }, [
                option({ key: "setup-fresh", main: true, title: t("setup.ask.fresh.title"), line: t("setup.ask.fresh.line") },
                    [kit.tile({ size: "l", own: true })],
                    kit.button({ key: "setup-open-camp", variant: "primary", text: t("setup.ask.fresh.button"), full: true, onPress: view.Handler(actions.setup.fresh) })),
                option({ key: "setup-over", title: t("setup.ask.over.title"), line: computer(camp, "looksIn") },
                    bring.APPS.map((app) => kit.tile({ size: "l", own: true, mark: app.mark, markSize: 16 })),
                    kit.button({ key: "setup-search", text: computer(camp, "search"), full: true, onPress: view.Handler(actions.bring.look) })),
            ]),
        ]),
        kit.dialogFooter({ key: "setup-foot" }, [back(view, camp)], []),
    ];
}

// What a row of the Looking list says for its app.
function lookFact(app, look) {
    if (app.state === "looking") return app.seen ? counted("setup.looking.soFar", app.seen) : t("setup.looking.now");
    if (app.state === "found") return app.seen ? counted("setup.looking.sessions", app.seen) : t("setup.looking.found");
    if (app.state === "none") return t("setup.looking.none");
    return t(look.phase === "looking" ? "setup.looking.next" : "setup.looking.notLooked");
}

function looking(view, camp) {
    const look = camp.state.look;
    const failed = look.phase === "failed";
    return [
        kit.dialogHeader(Object.assign({
            key: "setup-head",
            title: t("setup.looking.title"),
            count: t("setup.count"),
            description: failed ? t("setup.looking.failed") : computer(camp, "aMinute"),
        }, closeButton(view, camp))),
        kit.dialogBody({ key: "setup-body", grow: 1, minH: 0, scrollY: true }, [
            kit.list({ key: "setup-apps", role: "list", label: t("setup.looking.list") }, bring.APPS.map((app, i) => {
                const at = look.apps[app.id];
                return kit.row({ key: `setup-app-${app.id}`, first: i === 0 }, [
                    kit.tile({ size: "l", own: true, mark: app.mark }),
                    kit.rowMain(app.name, null, { truncate: true }),
                    at.state === "looking" ? kit.spinner({ spin: true, label: t("setup.looking.now") }) : null,
                    kit.text(lookFact(at, look), "bodyTabular", "text-muted", { noWrap: true }),
                ]);
            })),
        ]),
        kit.dialogFooter({ key: "setup-foot" }, [back(view, camp)], [
            failed
                ? kit.button({ key: "setup-again", variant: "outline", text: t("setup.looking.again"), onPress: view.Handler(camp.actions.bring.look) })
                : kit.button({ key: "setup-stop", variant: "outline", text: t("setup.looking.stop"), onPress: view.Handler(camp.actions.bring.stopLook) }),
        ]),
    ];
}

// The count at the right of a kind's row. On a forced screen the memories are the board's "merged
// into one list"; a live copy keeps the notes as files, so a live row gives the count alone.
function kindFact(row, forced) {
    if (row.id === "proj") return counted("setup.bring.fromApps", row.apps.length, { n: num(row.of), apps: num(row.apps.length) });
    if (row.id === "ins") return counted("setup.bring.files", row.of);
    if (row.id === "mem" && forced) return t("setup.bring.merged", { n: num(row.of) });
    return num(row.of);
}

function kindNode(view, camp, row, i) {
    const state = camp.state;
    const kind = t(`setup.kind.${row.id}.in`);
    const open = Boolean(state.open[row.id]);
    const flip = (change) => view.Handler(() => {
        change();
        camp.changed.Fire();
    });
    return ui.frame({ key: `setup-kind-${row.id}`, direction: "col", ml: 8, mr: 16, border: i ? "border-weak" : undefined, borderSides: i ? [1, 0, 0, 0] : undefined }, [
        kit.row({ first: true, mx: 0 }, [
            kit.iconButton({ key: `setup-open-${row.id}`, icon: "chevron-right", size: 24, tree: true, open, label: t("setup.bring.where", { kind }), onPress: flip(() => {
                state.open[row.id] = !open;
            }) }),
            kit.checkbox({ key: `setup-pick-${row.id}`, label: t("setup.bring.pick", { kind }), value: row.value, onPress: flip(() => {
                // A box that is ticked or partly ticked clears every app; an empty one ticks them all.
                for (const app of row.apps) state.off[app.key] = row.value !== false;
            }) }),
            kit.rowMain(t(`setup.kind.${row.id}`), null, { truncate: true }),
            row.id === "tools" ? kit.badge(t("setup.bring.signInAgain")) : null,
            row.id === "sess"
                ? kit.segmented({
                    key: "setup-range",
                    label: t("setup.bring.range"),
                    items: RANGES.map((days) => ({ id: days, text: t("setup.bring.range.short", { n: days }), label: t("setup.bring.range.long", { n: days }) })),
                    value: state.days,
                    onPress: (days) => flip(() => {
                        state.days = days;
                    }),
                })
                : kit.text(kindFact(row, Boolean(camp.forced)), "bodyTabular", "text-muted", { noWrap: true }),
        ]),
        open ? ui.col({ pl: 32, pb: 8 }, row.apps.map((app) => ui.row({ key: `setup-from-${app.key}`, minH: 32, gap: 8, align: "center" }, [
            kit.checkbox({ key: `setup-pick-${app.key}`, label: t("setup.bring.pickFrom", { kind, app: app.name }), value: app.on, onPress: flip(() => {
                state.off[app.key] = app.on;
            }) }),
            kit.mark(app.mark, 14),
            kit.text(app.name, "body", "text-strong", { grow: 1, minW: 0, truncate: true }),
            kit.text(num(app.n), "bodyTabular", "text-muted", { noWrap: true }),
        ]))) : null,
    ]);
}

// The line under the Bring title says only what is so: where set-ups were found, that a finished
// look found none, or that Camp has not looked.
function bringLine(state) {
    const names = bring.foundIn(state.tools);
    if (names.length) return t("setup.bring.foundIn", { apps: listed(names) });
    return t(state.look.phase === "done" ? "setup.bring.none" : "setup.bring.notLooked");
}

function bringStep(view, camp) {
    const state = camp.state;
    const rows = bring.rows(state.tools, state.off, state.days);
    return [
        kit.dialogHeader(Object.assign({ key: "setup-head", title: t("setup.bring.title"), count: t("setup.count"), description: bringLine(state) }, closeButton(view, camp))),
        kit.dialogBody({ key: "setup-body", grow: 1, minH: 0, scrollY: true }, [
            kit.list({ key: "setup-kinds", role: "group", label: t("setup.bring.list") }, rows.length
                ? rows.map((row, i) => kindNode(view, camp, row, i))
                : [kit.empty(t("setup.bring.empty"))]),
        ]),
        kit.dialogFooter({ key: "setup-foot" }, [
            back(view, camp),
            kit.button({ key: "setup-start-fresh", variant: "ghost", text: t("setup.bring.fresh"), onPress: view.Handler(camp.actions.setup.fresh) }),
        ], [
            kit.button({ key: "setup-bring", variant: "primary", text: t("setup.bring.go"), onPress: view.Handler(camp.actions.bring.start) }),
        ]),
    ];
}

const STEPS = { ask, looking, bring: bringStep };

function draw(view, screen, camp) {
    kit.begin(view);
    // The older screen names Squad and folder still draw what the app drew for them.
    const old = screen.forced ? screen.name.replace("-no-account", "") : "";
    if ((old === "work" || old === "folder") && screen.today) return screen.today();
    // A forced row stands for its board's step: `bringing`, `brought` and `memories` for Bring.
    // Live, the Bring list waits for a look that is still running: the Looking step shows it.
    const name = screen.forced ? screen.row.alias || screen.name : screen.name;
    const step = !screen.forced && name === "bring" && camp.state.look.phase === "looking" ? looking : STEPS[name] || bringStep;
    const fit = step === ask;
    return view.Memo("setup-steps", `${camp.changed.Version()}:${view.dark ? "d" : "l"}:${screen.name}:${I18n.Locale().id}`, () =>
        // The Ask dialog is as tall as what it holds; the other two fill the dialog's 704 points
        // (less in a short window), with the list taking what the header and footer leave.
        ui.col(fit ? { key: "setup-step", w: "full" } : { key: "setup-step", w: "full", h: "full" }, step(view, camp)));
}

module.exports = { install, draw, copied, withCopy, holding, press };

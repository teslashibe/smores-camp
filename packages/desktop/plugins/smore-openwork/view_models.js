// Set-up's platforms step: boards DesktopModels, DesktopModelsNoneFound and DesktopVenice.
// Exports `draw(view, screen, camp)`: everything inside the set-up dialog (header, body, footer)
// while `camp.state.step` is "models", "models-none" or "venice" (`screen.hook` is "setup"), and
// `install(camp)`.
//
// A card shows real state: it is ticked while its platform is connected. Pressing one opens that
// platform's own dialog by setting `camp.state.step` ("connect" with `camp.state.prov`,
// "connect-free", or "venice", which is drawn here). Continue finishes set-up (`finish` below).
//
// The dialog's frame, scrim, shadow and size are set-up's in init.js. Each step is a column of
// header, body, free room and footer: in a dialog as tall as its content (`fit: true`) the free
// room is nothing, and in one of a set height it keeps the footer at the bottom. The boards draw
// the two models steps as tall as their content and Venice 704 high, so Venice asks for that
// height itself. In a window too short for a step its body scrolls and the footer stays put
// (`room` below), whichever of the two frames the step is in.

const ui = require("@opencode/ui");
const kit = require("./kit");
const providers = require("./providers");
const migration = require("./migration");
const campTeam = require("./camp_team");
const campLeader = require("./camp_leader");

// What the boards draw that a forced screen cannot read from the app, by the screen's name:
// which cards are ticked and the import toast. Never read on a live run.
const BRINGING = { title: "Bringing your set-up over", count: "211 of 483", value: 211 / 483 };
const BROUGHT = { title: "Your set-up is here", count: "483 of 483", value: 1 };
const SAMPLES = {
    models: { ticked: ["free"], toast: BRINGING },
    "models-no-account": { ticked: ["free"], toast: BRINGING },
    "models-more": { ticked: ["free"] },
    "models-more-no-account": { ticked: ["free"] },
    "models-none": { ticked: ["free"] },
    venice: { ticked: [], toast: BROUGHT },
    "venice-no-account": { ticked: [], toast: BROUGHT },
};

// The toast's place on the boards: 296 by 60, 16 from the window's right and bottom edges.
const TOAST = { id: "platforms-import-toast", w: 296, h: 60, edge: 16 };
// The set-up dialog on every board: 680 wide, 704 high where it is not as tall as its content,
// a 72 high header and a 57 high footer.
const DIALOG = { w: 680, h: 704, head: 72, foot: 57 };
// The room a dialog keeps clear of the window's top and foot together: 16 each in a window with
// no buttons of its own over the content, and the 44 point top row each where it has them (the
// most on any platform).
const CLEAR = { bare: 32, buttons: 88 };
// How far a keyboard ring reaches past its control.
const RING = 4;
// The models step's status line with the room under it: one 20 point line and 16.
const STATUS_ROW = 36;

// This window's own state for the step.
// `finish`: "idle", "running" or "failed".
// `server`: the check of what is connected. "unknown" before the first ask, "asking" while that
//   ask is out, then "up" or "down" from its answer, and "asking-again" while a later ask is out
//   after "down", so the line about the server stays until the server has answered. It moves
//   only through `serverNext`.
// `winH`: the window's height in points as the overlay slot last gave it, 0 before that.
const local = { finish: "idle", server: "unknown", note: "", winH: 0, toastAt: "" };

const SERVER_NEXT = {
    unknown: { ask: "asking" },
    asking: { up: "up", down: "down" },
    up: { ask: "asking" },
    down: { ask: "asking-again" },
    "asking-again": { up: "up", down: "down" },
};

function serverNext(state, event) {
    return SERVER_NEXT[state][event] || state;
}

let I18n = null;
let Layout = null;

function t(key, args) {
    return I18n ? I18n.T(key, args) : key;
}

function install(camp) {
    kit.init(camp.ctx);
    I18n = camp.ctx.GetService("I18n");
    Layout = camp.ctx.GetService("Layout");
    providers.useCatalog(I18n);
    watchWindow(camp);
    if (camp.forced) return;
    // The free models arrive with the catalogue, which can land after the step has drawn. A
    // server that gave no answer is asked again when the catalogue changes or its connection
    // comes up, and one that was answering when its connection drops.
    camp.ctx.GetService("Models").Changed.Connect(() => {
        if (local.server === "down") askServer(camp);
        if (showing(camp)) camp.actions.bump();
    });
    camp.ctx.GetService("Server").Connected.Connect((up) => {
        if (local.server === "down" || (local.server === "up" && !up)) askServer(camp);
    });
    task.defer(() => resumeFinish(camp));
}

function isMine(step) {
    return step === "models" || step === "models-none" || step === "venice";
}

// Whether one of the steps is on screen now.
function showing(camp) {
    if (camp.forced) return camp.forced.module === "view_models";
    return camp.ctx.GetService("Dialog").AnyOpen() && isMine(camp.state.step);
}

function draw(view, screen, camp) {
    kit.begin(view);
    // Draw again whenever the plugin's state changes.
    camp.changed.Version();
    const sample = screen.forced ? SAMPLES[screen.name] || SAMPLES.models : null;
    const step = screen.forced ? stepOf(screen.name) : camp.state.step;
    if (!sample && local.server === "unknown") askServer(camp);
    return step === "venice" ? drawVenice(view, camp, sample) : drawModels(view, camp, sample, step);
}

function stepOf(name) {
    if (name.startsWith("venice")) return "venice";
    return name === "models-none" ? "models-none" : "models";
}

// ── The platforms ──────────────────────────────────────────────────────────────────────────────

function drawModels(view, camp, sample, step) {
    const state = camp.state;
    const ticked = sample ? fromList(sample.ticked) : connectedNow(camp);
    const busy = local.finish === "running";
    // Only set-up that came through Search my Mac says the look found nothing. Claude's step runs
    // the look too, and by Open Camp nobody asked for one.
    const noneFound = step === "models-none" || (!sample && camp.state.setupRoute === "bring" && camp.scan.nothingFound());
    const press = (card) => view.Handler(() => pressCard(camp, card.key));
    const line = sample ? "" : statusLine(camp, ticked);
    return ui.col({ key: "platforms-step", w: "full", h: "full" }, [
        kit.dialogHeader({
            key: "platforms-head",
            title: t("platforms.title"),
            count: t("platforms.step"),
            description: t(noneFound ? "platforms.line.none" : "platforms.line"),
            onClose: camp.actions.setup.canDismiss() ? view.Handler(() => closeDialog(camp)) : undefined,
        }),
        kit.dialogBody(Object.assign({ key: "platforms-body", gap: 12, pb: line ? 12 : 16 }, room(line ? STATUS_ROW : 0)), [
            ui.frame({ key: "platforms-cards", role: "group", label: t("platforms.group"), direction: "row", cols: 3, gap: 12, w: "full" },
                providers.SETUP_CARDS.map((card) => tile(card, Boolean(ticked[card.key]), false, press(card)))),
            ui.col({ key: "platforms-more", w: "full", gap: 8, align: "start" }, [
                kit.collapseButton({ key: "platforms-more-toggle", text: t("platforms.more"), open: Boolean(state.moreOpen), onPress: view.Handler(() => toggleMore(camp)) }),
                state.moreOpen
                    ? ui.frame({ key: "platforms-more-cards", role: "group", label: t("platforms.more"), direction: "row", cols: 3, gap: 12, w: "full" },
                        providers.SETUP_MORE_CARDS.map((card) => tile(card, Boolean(ticked[card.key]), true, press(card))))
                    : null,
            ]),
        ]),
        // Under the body, not in it, so the line stays in view while the cards scroll.
        line ? ui.frame({ key: "platforms-status-row", direction: "col", w: "full", px: 16, pb: 16, shrink: false }, [statusText(line.text, line.alert)]) : null,
        // Nothing in a dialog as tall as its content, the free room in one of a set height.
        ui.spacer({ grow: 1 }),
        kit.dialogFooter({ key: "platforms-foot" },
            [kit.button({ key: "platforms-back", variant: "ghost", text: t("platforms.back"), disabled: busy, onPress: view.Handler(() => goBack(camp)) })],
            [kit.button({ key: "platforms-continue", variant: "primary", text: t("platforms.continue"), busy, onPress: view.Handler(() => finish(camp)) })]),
    ]);
}

// KIT-GAP stand-in for `kit.platformTile`, with the same sizes, edges and fills. The kit's tile is
// a radio button ("Claude, chosen") with one line of words. The boards' cards are tick boxes, any
// number of them ticked at once, and the first has a second line. Take this out once the kit's
// tile takes `role: "checkbox"` and `sub`.
function tile(card, on, row, onPress) {
    // hostparts: `.oc-plat-in` keeps a 1 point edge; the ticked card's is ink with an inset 0 0 0 1px ink ring inside it.
    const edge = 1;
    const ring = on ? [{ x: 0, y: 0, blur: 0, spread: 1, color: kit.color("ink"), inset: true }] : undefined;
    const name = t(card.text);
    const lead = card.mark === "flame" ? kit.flame(row ? 12 : 17, row ? 16 : 22) : kit.mark(card.mark, row ? 16 : 22);
    const words = kit.text(name, "bodyMedium", "text-strong", { textAlign: "center", wrap: true, shrink: true, minW: 0 });
    const shape = row
        ? { direction: "row", align: "center", minH: 44, px: 13 - edge, py: 9 - edge, gap: 8 }
        : { direction: "col", align: "center", justify: "center", minH: 92, pad: 13 - edge, gap: 6 };
    return ui.frame(Object.assign({
        key: `platforms-card-${card.key}`,
        role: "checkbox",
        label: I18n.T(on ? "kit.state.ticked" : "kit.state.notTicked", { label: name }),
        focusable: true,
        cursor: "pointer",
        onPress,
        radius: 10,
        fill: "surface-1",
        hover: "surface-hover",
        border: on ? kit.color("ink") : "border-base",
        borderWidth: edge,
        shadow: ring,
    }, shape), [
        lead,
        words,
        card.line && !row ? kit.text(t(card.line), "body", "text-muted", { textAlign: "center", wrap: true, shrink: true, minW: 0 }) : null,
    ]);
}

// What lets a step's body give way in a window too short for it: it scrolls and the footer stays
// where it is. In a dialog of a set height the body shrinks to the room that is left. A dialog as
// tall as its content would scroll the whole step instead, footer and all, so the body is also
// held to what the tallest dialog this window allows leaves between a header and a footer.
function room(taken) {
    const most = local.winH ? Math.max(tallest() - DIALOG.head - DIALOG.foot - taken, 96) + RING : undefined;
    // A body that scrolls cuts what is drawn past its edge. The cards' keyboard ring reaches 4
    // past the top row, so the body starts 4 higher, in the room under the header.
    return { shrink: true, minH: 0, scrollY: true, maxH: most, mt: -RING, pt: RING };
}

// How tall the set-up dialog can be in this window, at most the boards' 704. Reading the insets
// draws the step again when they change.
function tallest() {
    const insets = Layout.WindowInsets();
    return Math.min(DIALOG.h, local.winH - (insets.left || insets.right ? CLEAR.buttons : CLEAR.bare));
}

// One line under the cards, drawn only when there is something to say.
function statusText(value, alert) {
    return kit.text(value, "body", alert ? "status-danger" : "text-muted", { key: "platforms-status", role: alert ? "alert" : "status", wrap: true });
}

function fromList(keys) {
    const out = {};
    keys.forEach((key) => {
        out[key] = true;
    });
    return out;
}

// What is connected now, by card key. The free models count once the catalogue lists one, and
// S’more once the person is signed in.
function connectedNow(camp) {
    const st = camp.readOnboarding();
    const out = Object.assign({}, st.connected || {});
    out.free = camp.ctx.GetService("Models").List().some((m) => m.free);
    out.smore = st.account === "in";
    return out;
}

// What the step cannot reach or could not do, most pressing first. Null when all is well.
function statusLine(camp, ticked) {
    if (local.finish === "failed") return { text: t("platforms.error.folder"), alert: true };
    if (camp.state.connectError) return { text: camp.state.connectError, alert: true };
    if (local.server === "down" || local.server === "asking-again") return { text: t("platforms.status.server"), alert: false };
    if (local.server === "up" && !ticked.free) return { text: t("platforms.status.free"), alert: false };
    if (local.note) return { text: local.note, alert: false };
    return null;
}

// Asks the server what is connected: when the step first draws on a live run, and again when
// something says a server that gave no answer may now give one. One ask is out at a time.
function askServer(camp) {
    const next = serverNext(local.server, "ask");
    if (next === local.server) return;
    local.server = next;
    task.spawn(async () => {
        const linked = await providers.readConnectedIntegrationsAsync(camp.ctx.GetService("Server"));
        if (linked) await camp.models.refresh();
        local.server = serverNext(local.server, linked ? "up" : "down");
        camp.actions.bump();
    });
}

function pressCard(camp, key) {
    const state = camp.state;
    state.connectError = "";
    local.note = "";
    if (local.finish === "failed") local.finish = "idle";
    if (key === "smore") {
        const st = camp.readOnboarding();
        if (st.account !== "in") {
            camp.actions.auth.openDialog();
            return;
        }
        // Nothing to connect: say who is signed in.
        local.note = st.email ? t("platforms.status.smore", { email: st.email }) : t("platforms.status.smore.plain");
    } else if (key === "free") {
        state.step = "connect-free";
    } else if (key === "venice") {
        camp.editors.veniceKey.SetText("");
        state.step = "venice";
        // The keyboard goes to the one field of the step, once it is drawn.
        task.defer(() => Layout.Focus("venice-key"));
    } else {
        // Opens the platform's dialog the way a command does: a local server gets its own address,
        // a browser sign-in starts, and a key field starts empty.
        camp.actions.connect.pick(key);
    }
    camp.actions.bump();
}

function toggleMore(camp) {
    camp.state.moreOpen = !camp.state.moreOpen;
    camp.actions.bump();
}

// Back goes to the step set-up came from: the list of what was found, with its choices, or the
// first question. Set-up knows which (init.js `bringOrBefore`).
function goBack(camp) {
    local.note = "";
    camp.actions.setup.go("bring");
}

// The header's X: set-up's own close, as Escape and the X of every other step do. Closing the
// dialog alone left set-up to open itself again at once.
function closeDialog(camp) {
    camp.actions.setup.dismiss();
}

// ── Finishing set-up ───────────────────────────────────────────────────────────────────────────

// Continue: the work folder, then set-up is done and the dialog closes, then the camp leader's page,
// the ready-made team and the tour. `setupFinish` in the onboarding record says how far the
// rest has come: "pending" once set-up is done, "team" once the ready-made team had its turn,
// "done" at the end. A window that starts after the app was quit in between picks the rest up
// from there (`resumeFinish`), so the team is asked for again only when its turn was cut short.
async function finish(camp) {
    if (camp.forced || local.finish === "running") return;
    // The step can be reached again after set-up, from a platform's own dialog: nothing to finish.
    if (camp.readOnboarding().stage === "done") {
        camp.ctx.GetService("Dialog").Close();
        return;
    }
    local.finish = "running";
    local.note = "";
    camp.state.connectError = "";
    camp.actions.bump();
    const prep = await migration.prepareWorkspaceFolderAsync(camp.ctx.GetService("Process"), { mode: "new" });
    if (!prep || !prep.ok || !prep.path) {
        local.finish = "failed";
        camp.actions.bump();
        return;
    }
    camp.updateOnboarding({ workspaceDir: prep.path });
    camp.updateOnboarding({ stage: "done", setupFinish: "pending" });
    camp.ctx.GetService("Dialog").Close();
    // The app finishes its own first open on the plugin's first draft in a folder: that adds the work
    // folder as a project, and until then every start shows an empty pane. The camp leader's page
    // then opens over it, as the forced screens open a draft and then the page.
    Layout.NewDraft(prep.path);
    await afterDone(camp);
    local.finish = "idle";
}

async function afterDone(camp) {
    // Set-up leads straight to the camp leader's page. The ready-made team joins the sidebar once it is added,
    // so a page the person opens in the meantime stays open.
    campLeader.openLeader(camp);
    if (camp.readOnboarding().setupFinish === "pending") {
        if (typeof campTeam.addReadyTeam === "function") {
            try {
                await campTeam.addReadyTeam(camp);
            } catch (err) {
                console.error(`plugin error: the ready-made team was not added: ${err && err.message ? err.message : err}`);
            }
        }
        camp.updateOnboarding({ setupFinish: "team" });
    }
    camp.updateOnboarding({ tour: "new", setupFinish: "done" });
}

function resumeFinish(camp) {
    const st = camp.readOnboarding();
    if (st.stage !== "done" || (st.setupFinish !== "pending" && st.setupFinish !== "team") || local.finish === "running") return;
    local.finish = "running";
    task.spawn(async () => {
        await afterDone(camp);
        local.finish = "idle";
    });
}

// ── Venice ─────────────────────────────────────────────────────────────────────────────────────

function drawVenice(view, camp, sample) {
    const state = camp.state;
    const editor = camp.editors.veniceKey;
    const save = view.Handler(() => saveVenice(camp));
    const busy = Boolean(state.connectBusy);
    // The board's 704, or as tall as the dialog can be in this window.
    const tall = local.winH ? tallest() : undefined;
    return ui.col({ key: "venice-step", w: "full", h: "full", minH: tall }, [
        kit.dialogHeader({
            key: "venice-head",
            title: t("platforms.venice.title"),
            count: t("platforms.step"),
            description: t("platforms.venice.line"),
            onClose: camp.actions.setup.canDismiss() ? view.Handler(() => closeDialog(camp)) : undefined,
        }),
        kit.dialogBody(Object.assign({ key: "venice-body" }, room(0)), [
            kit.list({ key: "venice-list" }, [
                kit.row({ key: "venice-open-row", first: true }, [
                    kit.tile({ own: true, size: "l", mark: "venice" }),
                    kit.rowMain(t("platforms.venice.row"), t("platforms.venice.row.line")),
                    kit.button({ key: "venice-open", variant: "outline", text: t("platforms.venice.open"), onPress: view.Handler(() => camp.actions.connect.openVenice()) }),
                ]),
                kit.row({ key: "venice-key-row" }, [
                    kit.rowMain(t("platforms.venice.key"), t("platforms.venice.key.line")),
                    // A forced screen draws the board's empty field as the kit's own. Live, the field hides what is typed.
                    sample
                        ? kit.field({ key: "venice-key", label: t("platforms.venice.key"), placeholder: t("platforms.venice.key.placeholder"), w: 331 })
                        : keyField({ key: "venice-key", label: t("platforms.venice.key"), editor, placeholder: t("platforms.venice.key.placeholder"), w: 331, disabled: busy, onSubmit: save }),
                ]),
            ]),
            !sample && state.connectError ? statusText(state.connectError, true) : null,
        ]),
        ui.spacer({ grow: 1 }),
        kit.dialogFooter({ key: "venice-foot" },
            [kit.button({ key: "venice-back", variant: "ghost", text: t("platforms.back"), disabled: busy, onPress: view.Handler(() => veniceBack(camp)) })],
            [kit.button({ key: "venice-connect", variant: "primary", text: t("platforms.venice.connect"), busy, onPress: save })]),
    ]);
}

// KIT-GAP stand-in for `kit.field`: the kit's field has no way to hide what is typed, and a key
// must not show. This is the host's own field, the only one that takes `secure`. Take this out
// once the kit's field takes `secure`.
function keyField(o) {
    return ui.field({ key: o.key, label: o.label, editor: o.editor, placeholder: o.placeholder, secure: true, w: o.w, disabled: o.disabled ? true : undefined, onSubmit: o.onSubmit });
}

// An empty field is answered here, in the catalog's words. The save itself is set-up's.
function saveVenice(camp) {
    if (camp.forced) return;
    if (!camp.editors.veniceKey.Text().trim()) {
        camp.state.connectError = t("platforms.venice.error.empty");
        camp.actions.bump();
        return;
    }
    camp.actions.connect.saveVenice();
}

function veniceBack(camp) {
    camp.editors.veniceKey.SetText("");
    camp.state.connectError = "";
    camp.state.step = "models";
    camp.actions.bump();
}

// ── The window, and the import toast of the two boards ─────────────────────────────────────────

// A slot that draws nothing: it is how a plugin learns the window's size. The steps read the
// height (`room`, Venice's height), and one that is on screen draws again when it changes.
//
// Forced screens only: the boards draw the copy's toast over the dialog, at the window's bottom
// right. A popover is the one thing a plugin can draw above its own dialog; live, set-up shows
// the toast itself. In a window too narrow for the toast to sit beside the dialog it would cover
// Continue, so it is left out there.
function watchWindow(camp) {
    const sample = camp.forced && camp.forced.module === "view_models" ? SAMPLES[camp.forced.name] : null;
    const toast = sample && sample.toast;
    const Popover = camp.ctx.GetService("Popover");
    const Dialog = camp.ctx.GetService("Dialog");
    if (toast) {
        camp.ctx.AddPopover({
            id: TOAST.id,
            title: toast.title,
            width: TOAST.w,
            render(view) {
                kit.begin(view);
                return kit.toast({ key: "platforms-toast", title: toast.title, count: toast.count, value: toast.value });
            },
        });
    }
    camp.ctx.AddSlot({
        id: "platforms-window",
        at: "window.overlay",
        order: 9,
        render(_view, props) {
            const width = (props && props.width) || 0;
            const height = (props && props.height) || 0;
            if (height !== local.winH) {
                local.winH = height;
                if (showing(camp)) task.defer(() => camp.actions.bump());
            }
            const at = width && height ? `${width}x${height}` : "";
            if (toast && at && at !== local.toastAt && Dialog.AnyOpen()) {
                local.toastAt = at;
                const x = width - TOAST.edge - TOAST.w;
                const clear = x >= (width + DIALOG.w) / 2;
                task.defer(() => {
                    if (clear) Popover.Open({ id: TOAST.id, x, y: height - TOAST.edge - TOAST.h, side: "bottom", align: "start", gap: 0 });
                    else if (Popover.IsOpen(TOAST.id)) Popover.Close();
                });
            }
            return null;
        },
    });
}

module.exports = { draw, install };

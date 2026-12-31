// The surfaces of S’more Camp's design parts: cards, lists, rows and sections, the green plate,
// dialogs, menus and popovers, the tour tip, the toast and the progress bars. Screens import
// `./kit`, which hands these on.
//
// Words that come from data or a translation never leave their part: prose wraps, and a line that
// must stay one line ends in an ellipsis.

const ui = require("@opencode/ui");
const core = require("./kit_core");
const controls = require("./kit_controls");
const marks = require("./kit_marks");

const { color, text, icon, press, frame, strip, elevation, stateLabel, needKey, warn, t } = core;

// ---------------------------------------------------------------------------------------------
// Cards, lists, rows, sections

const CARDS = {
    plain: {},
    team: { pad: 14, gap: 10 }, // .oc-ct-card
    board: { pad: 12, gap: 10 }, // .oc-kcard
    saved: { px: 16, py: 14, gap: 4, minW: 360 }, // .oc-saved
    tool: { px: 12, py: 10, gap: 12, direction: "row", align: "center" }, // .oc-ct-tool
    me: { pt: 28, px: 20, pb: 20, gap: 14 }, // .oc-ct-me
    option: { pad: 16, gap: 12 }, // .oc-opt on the ask board
};

/**
 * The shared card surface: white, radius 10, 1 point `border-weak`. `kind` sets the board's padding
 * and gap: plain | team | board | saved | tool | me | option. `on` draws the ink edge of a picked
 * card, `main` the stronger edge of the ask board's first option. Other layout props pass through.
 */
exports.card = function (o, kids) {
    if (o.kind && !CARDS[o.kind]) warn(`no card kind named "${o.kind}", drawn as plain`);
    const kind = CARDS[o.kind] || CARDS.plain;
    const props = Object.assign({ direction: "col", radius: 10, fill: "surface-1", border: o.on ? color("ink") : o.main ? "border-base" : "border-weak", borderWidth: 1 }, kind, o);
    delete props.kind;
    delete props.on;
    delete props.main;
    return frame(props, kids);
};

/**
 * `.oc-ct-card`: one team card. `face` (a face name), `name`, `role`, `about`, and `action`: the
 * options of its full-width button. `on` draws the picked card: ink edge and the dark button.
 * `name` and `role` keep to one line. With a set `h`, `about` shows the lines that fit above the
 * button (three in the boards' 182 high card) and ends in an ellipsis; without one the card grows.
 * HOST-WAIT: the board lifts the card 2 points under the pointer with the shadow
 * `0 8px 20px #1e2a2214`; a frame has no `hoverOffset` or `hoverShadow`.
 */
exports.teamCard = function (o) {
    // What a card holds besides `about`: its edge 2, padding 28, the face row 40, two gaps 20, the button 32.
    const baseH = o.wrapRole ? 142 : 122;
    const lines = typeof o.h === "number" ? Math.max(1, Math.floor((o.h - baseH) / 20)) : undefined;
    return exports.card({ key: o.key, kind: "team", on: o.on, w: o.w, h: o.h, grow: o.grow }, [
        ui.row({ gap: 10, align: "center" }, [
            marks.face({ name: o.face, size: 40, label: "" }),
            rowMain(o.name, o.role, o.wrapRole ? { truncateTitle: true } : { truncate: true }),
        ]),
        text(o.about || "", "body", "text-muted", { grow: lines ? 1 : undefined, wrap: true, maxLines: lines }),
        controls.button(Object.assign({ full: true, variant: o.on ? "dark" : "outline" }, o.action)),
    ]);
};

/** `.oc-kcol`: a board column, tinted, radius 10, padding 12 8 8, gap 8. */
exports.column = function (o, kids) {
    return frame(Object.assign({ direction: "col", pt: 12, px: 8, pb: 8, gap: 8, radius: 10, fill: color("tint") }, o), kids);
};

/** `.oc-tcard-h`: the 44 high header row of a card with no padding, ruled below. */
exports.cardHeader = function (o, kids) {
    return frame(Object.assign({ direction: "row", align: "center", w: "full", h: 44, px: 16, py: 8, gap: 12, border: "border-weak", borderSides: [0, 0, 1, 0] }, o), kids);
};

/**
 * `.oc-plat-in`: a platform tile, at least 92 high, radius 10, a 22 mark over 13/20 medium words
 * that wrap. `on` draws the picked tile: a 1 point ink edge with a 1 point inset ink ring inside
 * it. `row: true` is the short form inside "more": 44 high, 16 mark.
 */
exports.platformTile = function (o) {
    // `.oc-plat-in`: a 1 point edge; the chosen one is ink with the board's `inset 0 0 0 1px` of ink inside it.
    const ring = o.on ? [{ x: 0, y: 0, blur: 0, spread: 1, color: color("ink"), inset: true }] : undefined;
    const lead = o.lead || (o.mark ? marks.mark(o.mark, o.row ? 16 : 22) : null);
    return press(Object.assign({}, o, { role: "radio", label: stateLabel(o, o.on ? "chosen" : "notChosen") }), o.row
        ? { w: o.w, grow: o.grow, minH: 44, px: 12, py: 8, gap: 8, radius: 10, fill: "surface-1", hover: "surface-hover", border: o.on ? color("ink") : "border-base", borderWidth: 1, shadow: ring }
        : { direction: "col", w: o.w, grow: o.grow, minH: 92, pad: 12, gap: 6, justify: "center", radius: 10, fill: "surface-1", hover: "surface-hover", border: o.on ? color("ink") : "border-base", borderWidth: 1, shadow: ring },
    [lead, text(o.text, "bodyMedium", "text-strong", { textAlign: "center", wrap: true, shrink: true, minW: 0 })]);
};

/** `.oc-list`: the white list card. `inDialog` gives it the paper fill it has inside a small dialog. */
exports.list = function (o, rows) {
    return frame(Object.assign({ direction: "col", w: "full", radius: 10, fill: o.inDialog ? "bg-base" : "surface-1", border: "border-weak", borderWidth: 1 }, o, { inDialog: undefined }), rows);
};

/**
 * `.oc-row`: one list row, at least 56 high, 16 in from the list's edges, ruled above unless
 * `first`. `fact: true` is the 44 high `.oc-fact` row. With `onPress` the row is a button.
 */
exports.row = function (o, kids) {
    const props = { key: o.key, direction: "row", align: "center", wrap: o.wrap ? true : undefined, mx: o.mx === undefined ? 16 : o.mx, minH: o.fact ? 44 : 56, py: o.fact ? 10 : 12, gap: 12 };
    if (!o.first) {
        props.border = "border-weak";
        props.borderSides = [1, 0, 0, 0];
    }
    return o.onPress ? press(o, Object.assign(props, { shrink: undefined }), kids) : frame(props, kids);
};

/**
 * `.oc-row-main`: a row's words, 13/20 medium title over a 13/20 muted second line. It takes the
 * row's free room and its lines wrap; `{ truncate: true }` keeps each to one line with an
 * ellipsis, as the team and tool cards do.
 */
function rowMain(title, sub, o) {
    const fit = o && o.truncate ? { truncate: true } : { wrap: true };
    const titleFit = o && o.truncateTitle ? { truncate: true } : fit;
    return ui.col({ grow: 1, minW: 0 }, [
        text(title, "bodyMedium", "text-strong", titleFit),
        sub ? text(sub, "body", "text-muted", fit) : null,
    ]);
}

/** `.oc-sec`: a section, gap 8, under its 13/20 medium muted title. `action` sits at the right of a title row at least 32 high. */
exports.section = function (o, kids) {
    const head = o.action
        ? ui.row({ minH: 32, gap: 8, align: "center" }, [o.title ? text(o.title, "bodyMedium", "text-muted", { wrap: true, shrink: true, minW: 0 }) : null, o.count ? controls.count(o.count) : null, ui.spacer({ grow: 1 }), o.action])
        : o.title ? text(o.title, "bodyMedium", "text-muted", { wrap: true }) : null;
    return ui.col({ key: o.key, w: o.w === undefined ? "full" : o.w, gap: 8 }, [head].concat(kids));
};

/** `.oc-empty`: two lines, set left, where a list has nothing, padding 20 16 as the board measures. */
exports.empty = function (title, sub) {
    return ui.col({ w: "full", gap: 2, px: 16, py: 20 }, [text(title, "bodyMedium", "text-muted", { wrap: true }), sub ? text(sub, "body", "text-muted", { wrap: true }) : null]);
};

/** `.oc-how`: a tinted note, radius 10, padding 12, gap 4. */
exports.note = function (o, kids) {
    return frame(Object.assign({ direction: "col", pad: 12, gap: 4, radius: 10, fill: color("tint") }, o), kids);
};

/** `.oc-code`: a tinted block of mono text, radius 6, padding 10 12. Long lines wrap. */
exports.code = function (value) {
    return ui.frame({ direction: "row", px: 12, py: 10, radius: 6, fill: color("tint"), shrink: true, minW: 0 }, [text(value, "mono", "text-strong", { selectable: true, wrap: true, shrink: true, minW: 0 })]);
};

/** `.oc-cmd`: a tinted command inline, radius 4, padding 4 8. */
exports.command = function (value) {
    return ui.frame({ direction: "row", px: 8, py: 4, radius: 4, fill: color("tint"), shrink: false }, [text(value, "mono", "text-strong", { noWrap: true })]);
};

/**
 * `.oc-ct-say`: a speech bubble, radius 14, white, 13/20 medium on one line, with a 10 point tail
 * under it at `tail` from the left. With `w` the bubble keeps to that width and its words wrap.
 */
exports.speech = function (o) {
    return ui.frame(strip({ key: o.key, direction: "box", w: o.w, shrink: false }), [
        ui.frame({ pin: { left: o.tail === undefined ? 24 : o.tail, bottom: -4 }, w: 10, h: 10, radius: 2, rotate: 45, fill: "surface-1" }, []),
        ui.frame(strip({ direction: "row", w: o.w === undefined ? undefined : "full", px: 14, py: 8, radius: 14, fill: "surface-1", shadow: elevation("speech") }), [text(o.text, "bodyMedium", "text-strong", o.w === undefined ? undefined : { wrap: true, shrink: true, minW: 0 })]),
    ]);
};

/** `.plate`: the green plate, radius 14, with its hairline frame 8 in. `pad` is 24, or 40 on the sign-in panel and splash card. */
exports.plate = function (o, kids) {
    return ui.frame(strip({ key: o.key, direction: "box", w: o.w, radius: 14, fill: color("mist"), shrink: false }), [
        ui.frame({ pin: { left: 8, top: 8, right: 8, bottom: 8 }, radius: 6, border: color("mistLine"), borderWidth: 1 }, []),
        ui.frame(strip({ direction: "col", w: "full", pad: o.pad || 24, gap: o.gap, align: o.align }), kids),
    ]);
};

/** The web-style `.card`: paper, radius 14, padding 20. */
exports.webCard = function (o, kids) {
    return frame(Object.assign({ direction: "col", pad: 20, radius: 14, fill: "bg-base", border: "border-weak", borderWidth: 1 }, o), kids);
};

// ---------------------------------------------------------------------------------------------
// Dialogs

/** The dimmed layer behind a dialog, filling its parent and centring what it holds. */
exports.scrim = function (o, kids) {
    return frame(Object.assign({ direction: "box", w: "full", h: "full", pad: 16, center: true, fill: color("scrim") }, o), kids);
};

/**
 * The dialog surface: 680 wide, radius 12, paper (`large`), or 480 wide, radius 6, white. In a
 * window too narrow for that it is as wide as its parent allows.
 */
exports.dialog = function (o, kids) {
    const props = Object.assign({ direction: "col", w: "full", maxW: o.large ? 680 : 480, radius: o.large ? 12 : 6, fill: o.large ? "bg-base" : "surface-1", shadow: elevation("dialog"), role: "group", label: o.label }, o);
    delete props.large;
    return frame(props, kids);
};

/**
 * `.oc-dh`: the dialog header, padding 16. `title` 15/20 medium, `count` a neutral badge beside it
 * ("1 of 2"), `description` 13/20 muted, and a 32 close button when `onClose` is given. The title
 * and the description wrap. The close button's key is `closeKey`, else `key` with "-close" after
 * it; give one of them when two dialogs can show at once.
 */
exports.dialogHeader = function (o) {
    return ui.frame(strip({ key: o.key, direction: "row", align: o.description ? "start" : "center", w: "full", pad: 16, gap: 12, shrink: false }), [
        ui.col({ grow: 1, minW: 0 }, [
            ui.row({ gap: 8, align: "center" }, [text(o.title, "dialogTitle", "text-strong", { role: "heading", wrap: true, shrink: true, minW: 0 }), o.count ? controls.badge(o.count) : null]),
            o.description ? text(o.description, "body", "text-muted", { wrap: true }) : null,
        ]),
        o.onClose || o.close ? controls.iconButton({ key: o.closeKey || (o.key ? `${o.key}-close` : "dialog-close"), icon: "close", label: o.closeLabel || t("kit.close"), onPress: o.onClose }) : null,
    ]);
};

/** `.oc-body`: the dialog body, padding 0 16 16, gap 16 (pass `gap` for 12 or 20). */
exports.dialogBody = function (o, kids) {
    return frame(Object.assign({ direction: "col", w: "full", px: 16, pb: 16, gap: 16 }, o), kids);
};

/**
 * `.oc-foot`: the dialog footer. `left` and `right` are lists of parts with the free space between
 * them. The large dialog's is ruled above and 57 high; `small: true` is the 44 high one.
 */
exports.dialogFooter = function (o, left, right) {
    const kids = (left || []).concat([ui.spacer({ grow: 1 })], right || []);
    if (o.small) return ui.frame({ key: o.key, direction: "row", align: "center", w: "full", px: 16, pb: 12, gap: 8, shrink: false }, kids);
    return ui.frame({ key: o.key, direction: "row", align: "center", w: "full", px: 16, py: 12, gap: 8, border: "border-weak", borderSides: [1, 0, 0, 0], shrink: false }, kids);
};

// ---------------------------------------------------------------------------------------------
// Menus and popovers

/** `.oc-pop`: a popover surface, white, radius 10, padding 12, gap 8. */
exports.popover = function (o, kids) {
    return frame(Object.assign({ direction: "col", pad: 12, gap: 8, radius: 10, fill: "surface-1", border: "border-weak", borderWidth: 1, shadow: elevation("popover") }, o), kids);
};

/** `.oc-menu`: a menu, 216 wide, padding 8, rows 1 apart. */
exports.menu = function (o, kids) {
    return exports.popover(Object.assign({ w: 216, pad: 8, gap: 1, role: "list" }, o), kids);
};

/**
 * `.oc-opt`: a menu row, 32 high, radius 6, 13/20. `icon` or `lead` first, `text`, then `trail` or
 * a faint `detail`. `on` fills it and sets medium weight, `sub` makes the two-line row (at least
 * 48 high), `more` draws muted words, `disabled` faint ones. Words that do not fit end in an
 * ellipsis; `detail` keeps to 96 points at most.
 */
exports.menuRow = function (o) {
    const ink = o.disabled ? "text-faint" : o.more ? "text-muted" : "text-strong";
    const words = o.sub
        ? ui.col({ grow: 1, minW: 40 }, [text(o.text, o.on ? "bodyMedium" : "body", ink, { truncate: true }), text(o.sub, "body", "text-muted", { truncate: true })])
        : text(o.text, o.on ? "bodyMedium" : "body", ink, { grow: 1, minW: 40, truncate: true });
    return press(Object.assign({ dim: 1 }, o, { role: "listitem", label: o.on ? stateLabel(o, "chosen") : o.label || o.text }), {
        w: "full",
        h: o.sub ? undefined : 32,
        minH: o.sub ? 48 : undefined,
        px: 8,
        py: o.sub ? 6 : undefined,
        gap: 8,
        radius: 6,
        fill: o.on ? color("selected") : undefined,
        hover: o.on ? undefined : "surface-hover",
        shrink: undefined,
    }, [
        o.lead || (o.icon ? icon(o.icon, 16, "icon-weak") : null),
        words,
        o.trail || (o.detail ? text(o.detail, "meta", "text-faint", { truncate: true, maxW: 96 }) : null),
    ]);
};

/** `.oc-pop-sep`: a 1 point rule with 4 above and below. */
exports.menuSeparator = function () {
    return ui.frame({ w: "full", h: 1, my: 4, fill: "border-weak", shrink: false }, []);
};

/** `.oc-pop-t`: a menu's small heading, label 12/16 medium, faint. */
exports.menuTitle = function (value) {
    return ui.frame({ direction: "row", w: "full", px: 8, pt: 8, pb: 4 }, [text(value, "label", "text-faint", { grow: 1, truncate: true })]);
};

/** `.oc-pop-row`: a muted label and a control with the free space between them. */
exports.popoverRow = function (label, control) {
    return ui.row({ w: "full", gap: 12, align: "center", justify: "between" }, [text(label, "body", "text-muted", { wrap: true, shrink: true, minW: 0 }), control]);
};

// ---------------------------------------------------------------------------------------------
// Tour tip, toast, progress

const ARROWS = {
    top: (at) => ({ left: at === undefined ? 20 : at, top: -5 }),
    bottom: (at) => ({ left: at === undefined ? 20 : at, bottom: -5 }),
    "bottom-end": (at) => ({ right: at === undefined ? 182 : at, bottom: -5 }),
    left: (at) => ({ left: -5, top: at === undefined ? 18 : at }),
    right: (at) => ({ right: -5, top: at === undefined ? 18 : at }),
};

const ARROW_EDGES = {
    top: [1, 0, 0, 1],
    bottom: [0, 1, 1, 0],
    "bottom-end": [0, 1, 1, 0],
    left: [0, 0, 1, 1],
    right: [1, 1, 0, 0],
};

/**
 * `.oc-tip`: the tour tip, 264 wide, radius 10, with its 12 point pointer. `arrow`: top |
 * bottom | bottom-end | left | right, `at` moves the pointer along that side. `title` and `body`
 * wrap, `step` ("1 of 3") keeps to one line, and `actions` are 28 high buttons (`kit.button` with
 * `size: "sm"`; the ghost one takes `onDark`). The design has no hover tooltip: a part's `help`
 * shows the host's.
 */
exports.tip = function (o) {
    if (o.arrow && !ARROWS[o.arrow]) warn(`no tip arrow named "${o.arrow}", drawn at the top`);
    const dir = o.arrow && ARROWS[o.arrow] ? o.arrow : "top";
    const place = ARROWS[dir];
    const lift = core.isDark() ? core.SHADOWS.tip.darkLayers : core.SHADOWS.tip.layers;
    return ui.frame(strip({ key: o.key, direction: "box", w: o.w || 264, shrink: false, role: "group", label: o.title }), [
        ui.frame({ direction: "col", w: "full", pad: 12, gap: 4, radius: 10, fill: color("tipSurface"), border: color("tipBorder"), borderWidth: 1, shadow: lift }, [
            text(o.title, "bodyMedium", "tipInk", { wrap: true }),
            o.body ? text(o.body, "body", "tipInkSoft", { wrap: true }) : null,
            ui.row({ w: "full", gap: 4, mt: 8, align: "center" }, [text(o.step || "", "meta", "tipInkFaint", { grow: 1, minW: 0, truncate: true })].concat(o.actions || [])),
        ]),
        // After the body, so the body's shadow does not fall on the pointer.
        ui.frame({ pin: place(o.at), w: 12, h: 12, radius: 2, rotate: 45, fill: color("tipSurface"), border: color("tipBorder"), borderSides: ARROW_EDGES[dir] }, []),
    ]);
};

/** `.oc-prog`: a 6 high bar, radius 3, flame on a tinted track. `value` 0 to 1; `w` is 96 in a copy row. */
exports.progress = function (o) {
    const part = Math.max(0, Math.min(1, o.value || 0));
    return ui.frame(strip({ key: o.key, role: "status", label: o.label, direction: "row", w: o.w === undefined ? "full" : o.w, h: 6, radius: 3, fill: color("tint"), shrink: false }), [
        ui.frame({ w: `${Math.round(part * 1000) / 10}%`, h: 6, radius: 3, fill: "accent" }, []),
    ]);
};

/** The toast: 296 wide, white, radius 10. A medium `title`, a muted `count`, then the progress bar when `value` is given. */
exports.toast = function (o) {
    // `.oc-toast`: the board's one shadow layer beside its own 1 point border. The boards draw only
    // light, and that layer hardly shows on a dark page, so in dark the toast keeps its floating lift.
    const lift = color("ink") === core.COLORS.ink[1] ? elevation("toast") : core.SHADOWS.toast.layers;
    return ui.frame(strip({ key: o.key, role: "status", direction: "col", w: 296, pad: 12, gap: 8, radius: 10, fill: "surface-1", border: "border-weak", borderWidth: 1, shadow: lift, shrink: false }), [
        ui.row({ w: "full", gap: 8, align: "center" }, [text(o.title, "bodyMedium", "text-strong", { grow: 1, minW: 40, truncate: true }), o.count ? text(o.count, "body", "text-muted", { truncate: true, maxW: 120 }) : null]),
        o.value === undefined ? null : exports.progress({ value: o.value, label: o.title }),
    ]);
};

/**
 * `.si-prog`: the sign-in steps. A Geist row (`title` medium, `step` muted) over `count` bars, each
 * 4 high in a 24 high press area; bars up to `at` (from 1) are ink, and a bar turns to the muted
 * green under the pointer. `onPress(n)` returns a handler; without it the bars only show the step.
 */
exports.stepBars = function (o) {
    const key = needKey(o, "stepBars");
    const bars = [];
    for (let n = 1; n <= o.count; n += 1) {
        const handler = o.onPress && o.onPress(n);
        bars.push(press({ key: `${key}-${n}`, label: t("kit.step", { n }), onPress: handler, disabled: !handler, dim: 1 }, { grow: 1, h: 24, hoverGroup: handler ? true : undefined }, [
            ui.frame({ direction: "box", w: "full", h: 4, radius: 2, fill: n <= o.at ? color("ink") : color("barRest") }, handler
                ? [ui.frame({ pin: { left: 0, top: 0, right: 0, bottom: 0 }, radius: 2, fill: color("barHover"), revealOnHover: true }, [])]
                : []),
        ]));
    }
    return ui.col({ key, w: o.w === undefined ? "full" : o.w, gap: 8 }, [
        ui.row({ w: "full", gap: 16, align: "end" }, [text(o.title || "", "webStepMedium", "text-muted", { grow: 1, minW: 40, truncate: true }), text(o.step || "", "webStep", "text-muted", { truncate: true, maxW: 120 })]),
        ui.row({ w: "full", gap: 8 }, bars),
    ]);
};

exports.rowMain = rowMain;

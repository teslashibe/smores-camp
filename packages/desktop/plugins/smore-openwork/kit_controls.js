// The controls of S’more Camp's design parts: buttons, fields, tick boxes, radios, switches,
// segments, tabs, badges, chips, dots and the spinner. Screens import `./kit`, which hands these on.
//
// Words that come from data or a translation never leave their part: a one-line label ends in an
// ellipsis once its part has a set width (`w`, `full` or `grow`), and prose wraps.

const ui = require("@opencode/ui");
const core = require("./kit_core");

const { color, text, icon, turned, press, strip, stateLabel, needKey, warn, tracked } = core;

// A hover look the pointer's own frame cannot draw: an edge of another colour over the part's own,
// shown while the part's hover group is under the pointer or has the keyboard. The part sets
// `hoverGroup: true`; `edge` is the width of its own border, which the overlay covers.
function hoverEdge(radius, ink, edge) {
    return ui.frame({ pin: { left: -edge, top: -edge, right: -edge, bottom: -edge }, radius, border: color(ink), borderWidth: edge, revealOnHover: true }, []);
}

// ---------------------------------------------------------------------------------------------
// Buttons

const BUTTONS = {
    neutral: { fill: "tint", ink: "text-strong" },
    primary: { fill: "accent", ink: "text-on-accent" },
    outline: { border: "border-base", ink: "text-strong" },
    ghost: { ink: "text-muted", hover: "surface-hover" },
    dark: { fill: "ink", ink: "paper" },
    success: { fill: "status-success-bg", ink: "status-success" },
};

/**
 * `.oc-btn`: 32 high (28 with `size: "sm"`), radius 6, 13/20 medium, icon 16, gap 8.
 * variant: neutral (default) | primary | outline | ghost | dark | success. Also `icon`, `iconRight`,
 * `full`, `w`, `grow`, `justify`, `disabled`, `busy` (a spinner in place of the icon; it cannot be
 * pressed) and `onDark` (the ghost button inside a tour tip). A button is as wide as its words, as
 * `.oc-btn` is; with `full`, `w`, `grow` or `shrink: true` words that do not fit end in an ellipsis.
 */
exports.button = function (o) {
    if (o.variant && !BUTTONS[o.variant]) warn(`no button variant named "${o.variant}", drawn as neutral`);
    const v = BUTTONS[o.variant] || BUTTONS.neutral;
    const ghostOnInk = Boolean(o.onInk && v === BUTTONS.ghost);
    const ghostOnDark = Boolean(!ghostOnInk && o.onDark && v === BUTTONS.ghost);
    const ink = ghostOnInk ? "onInkSoft" : ghostOnDark ? "tipInkSoft" : v.ink;
    const hover = ghostOnInk ? "onInkHover" : ghostOnDark ? "tipHover" : v.hover;
    const kids = [];
    if (o.busy) kids.push(spinner({ color: ink }));
    else if (o.icon) kids.push(icon(o.icon, 16, ink));
    if (o.text) kids.push(text(o.text, "bodyMedium", ink, { truncate: true }));
    if (o.iconRight) kids.push(icon(o.iconRight, 16, ink));
    return press(o, {
        h: o.size === "sm" ? 28 : 32,
        w: o.full ? "full" : o.w,
        grow: o.grow,
        px: v.border ? 12 : 13,
        gap: 8,
        radius: 6,
        justify: o.justify || "center",
        fill: v.fill ? color(v.fill) : undefined,
        border: v.border ? color(v.border) : undefined,
        borderWidth: v.border ? 1 : undefined,
        hover: hover ? color(hover) : undefined,
    }, kids);
};

/** The web-style `.btn` of the sign-in pages: 36 high, radius 10, Geist 14/20 medium. variant: go (default) | line. */
exports.webButton = function (o) {
    const line = o.variant === "line";
    const ink = line ? "text-strong" : "text-on-accent";
    const kids = [];
    if (o.icon) kids.push(icon(o.icon, 16, ink));
    kids.push(text(o.text, "webButton", ink, { truncate: true }));
    if (o.iconRight) kids.push(icon(o.iconRight, 16, ink));
    // `.btn-line` also darkens its edge under the pointer.
    if (line && !o.disabled) kids.push(hoverEdge(10, "lineEdgeHover", 1));
    return press(Object.assign({ dim: 0.45 }, o), {
        h: 36,
        w: o.full ? "full" : o.w,
        px: line ? 16 : 17,
        gap: 8,
        radius: 10,
        justify: "center",
        fill: line ? "bg-base" : "accent",
        border: line ? "border-base" : undefined,
        borderWidth: line ? 1 : undefined,
        hover: line ? "surface-1" : color("flameHover"),
        hoverGroup: line ? true : undefined,
        pressOffset: { x: 0, y: 1 },
    }, kids);
};

/** `.si-a`: the underlined Geist text link of the sign-in pages. Its underline turns to ink under the pointer. */
exports.webLink = function (o) {
    const style = { size: 13, lineHeight: 20, weight: 500, family: "Geist", color: color("text-muted") };
    return press(Object.assign({ role: "link" }, o), { hoverGroup: true }, [
        ui.frame({ direction: "box" }, [
            ui.rich([{ text: o.text, underline: color("border-base") }], style),
            // The same words again with the ink underline, over the first, only while hovered.
            ui.rich([{ text: o.text, underline: color("ink") }], Object.assign({ pin: { left: 0, top: 0 }, revealOnHover: true }, style, { color: color("clear") })),
        ]),
    ]);
};

/**
 * `.oc-ib`: a square icon button, 32 with a 16 icon. `size: 24` is the sidebar heading's, `size: 20`
 * the `.oc-x` close of a tab (14 icon, radius 4), `tree: true` the 24 `.oc-tw` opener (14 icon,
 * radius 4, turned a quarter while `open`). `on` fills it as selected, `send` is the composer's.
 */
exports.iconButton = function (o) {
    const size = o.size || 32;
    const small = size === 20 || o.tree;
    const ink = o.on || o.send ? "icon-base" : "icon-weak";
    return press(o, {
        w: size,
        h: size,
        radius: small ? 4 : 6,
        justify: "center",
        fill: o.on ? color("selected") : o.send ? color("tint") : undefined,
        hover: "surface-hover",
    }, [turned(icon(o.icon, small ? 14 : 16, ink), o.tree && o.open)]);
};

/** `.oc-revbtn`: the 28 high review button, label 12/16 medium, outlined; `on` fills it. */
exports.reviewButton = function (o) {
    const kids = [];
    if (o.icon) kids.push(icon(o.icon, 16, o.on ? "icon-base" : "icon-weak"));
    kids.push(text(o.text, "label", "text-strong", { truncate: true }));
    return press(o, o.on
        ? { h: 28, w: o.w, px: 9, gap: 6, radius: 6, fill: color("selected") }
        : { h: 28, w: o.w, px: 8, gap: 6, radius: 6, border: "border-base", borderWidth: 1 }, kids);
};

/** `.oc-hand`: the 28 high hand-off button, a picture or icon then 13/20 muted text. */
exports.handButton = function (o) {
    return press(o, { h: 28, w: o.w, pl: 4, pr: 8, gap: 8, radius: 6, hover: "surface-hover" }, [
        o.lead || (o.icon ? icon(o.icon, 16, "icon-weak") : null),
        text(o.text, "body", "text-muted", { truncate: true }),
    ]);
};

/** `.oc-coll` and `.oc-more summary`: a 28 high opener, 14 chevron turned a quarter while `open`, an optional faint `count`. */
exports.collapseButton = function (o) {
    return press(Object.assign({}, o, { label: stateLabel(o, o.open ? "open" : "closed") }), { h: 28, w: o.w, pl: 4, pr: 8, gap: 6, radius: 6, hover: "surface-hover" }, [
        turned(icon("chevron-right", 14, "icon-weak"), o.open),
        text(o.text, "bodyMedium", "text-muted", { truncate: true }),
        o.count === undefined ? null : text(o.count, "body", "text-faint", { noWrap: true, ml: 6 }),
    ]);
};

/** The top row's link: the ghost button with the 16 arrow after it ("S’more Cloud"). */
exports.topLink = function (o) {
    return exports.button(Object.assign({ variant: "ghost", iconRight: "arrow-up-right" }, o));
};

// ---------------------------------------------------------------------------------------------
// Fields
//
// HOST-WAIT field text: `ui.field` draws its text at 13/20 Inter in a 28 high box whatever the
// frame around it. That is the board's `.oc-field`. The text area (14/22) and the web field
// (Geist 14/20) need `ui.field` props `size`, `lineHeight` and `family` to match.

// The edge of a field's box. While its editor has the keyboard it is the boards' focus ring: 2
// points of `border-focus` from 1 point inside the edge, drawn as the edge itself plus 1 point
// around it. Reading the editor's version redraws the box when the focus moves.
function fieldEdge(o, rest) {
    const focused = o.editor && !o.disabled ? (o.editor.Version(), o.editor.Focused()) : false;
    return focused
        ? { border: "border-focus", borderWidth: 1, outline: "border-focus", outlineWidth: 1 }
        : { border: rest, borderWidth: 1 };
}

// What sits in a field's box: the live editor, or `value` or `placeholder` as text. A disabled
// editor takes no keyboard and no typing.
function fieldInner(o, style) {
    if (o.editor) {
        return ui.field(strip({ key: o.key ? `${o.key}-input` : undefined, label: o.label, editor: o.editor, placeholder: o.placeholder || "", variant: "bare", grow: 1, mono: Boolean(o.mono), multiline: Boolean(o.multiline), disabled: o.disabled ? true : undefined, onSubmit: o.onSubmit }));
    }
    return text(o.value || o.placeholder || "", style, o.value ? "text-strong" : "text-faint", o.multiline ? { grow: 1, minW: 0, wrap: true } : { grow: 1, truncate: true });
}

/** `.oc-field`: 32 high, radius 6, paper fill, 1 point edge, 13/20. `editor` makes it a live field; without one it draws `value` or `placeholder`. `mono` for IBM Plex Mono, `search` for the 16 search icon, `disabled` for half strength and no typing. */
exports.field = function (o) {
    const kids = [];
    if (o.search) kids.push(icon("search", 16, "icon-weak"));
    kids.push(fieldInner(o, o.mono ? "mono" : "body"));
    return ui.frame(strip(Object.assign({ key: o.key, role: "group", label: o.label, direction: "row", align: "center", w: o.w === undefined ? "full" : o.w, h: 32, px: 10, gap: 8, radius: 6, fill: "bg-base", opacity: o.disabled ? 0.5 : undefined }, fieldEdge(o, "border-base"))), kids);
};

/** `.oc-search`: the field with its search icon. */
exports.searchField = function (o) {
    return exports.field(Object.assign({ search: true }, o));
};

/** `.oc-ct-area`: the text area, at least 104 high, radius 10, white, 14/22. `disabled` as on `kit.field`. */
exports.textArea = function (o) {
    return ui.frame(strip(Object.assign({ key: o.key, role: "group", label: o.label, direction: "row", align: "start", w: o.w === undefined ? "full" : o.w, minH: o.minH || 104, px: 14, py: 12, radius: 10, fill: "surface-1", opacity: o.disabled ? 0.5 : undefined }, fieldEdge(o, "border-base"))), [
        fieldInner(Object.assign({ multiline: true }, o), "userMessage"),
    ]);
};

/** `.oc-select`: 32 high, no edge, 13/20 medium, 14 chevron 8 from the right. Pressing it opens the caller's menu. */
exports.select = function (o) {
    return press(o, { h: 32, w: o.w, pl: 8, pr: 8, gap: 6, radius: 6, hover: "surface-hover", menuTrigger: o.menu ? true : undefined }, [
        text(o.text, "bodyMedium", "text-strong", { truncate: true }),
        icon("chevron-down", 14, "icon-weak"),
    ]);
};

/**
 * The web-style `.input` with its label above and hint below: 40 high, radius 10, white, strong
 * edge that turns to ink under the pointer. `disabled` draws it at the web parts' .45 and takes
 * no typing. The label and the hint wrap.
 */
exports.webField = function (o) {
    return ui.col(strip({ key: o.key, w: o.w === undefined ? "full" : o.w, gap: 4, opacity: o.disabled ? 0.45 : undefined }), [
        o.label ? text(o.label, "webLabel", "text-strong", { wrap: true }) : null,
        ui.frame(strip(Object.assign({ role: "group", label: o.label, direction: "row", align: "center", w: "full", h: 40, px: 12, radius: 10, fill: "surface-1", hoverGroup: true, onHover: o.disabled ? undefined : tracked() }, fieldEdge(o, "border-strong"))), [
            fieldInner(o, "webLede"),
            o.disabled ? null : hoverEdge(10, "ink", 1),
        ]),
        o.hint ? text(o.hint, "webHint", "text-muted", { wrap: true }) : null,
    ]);
};

// ---------------------------------------------------------------------------------------------
// Tick box, radio, switch

/**
 * The 16 by 16 tick box alone: `value` false, true or "mixed". Not pressable: put it in `kit.pick` or `kit.checkbox`.
 *
 * The boards draw the browser's own tick box with the ink accent, measured at 4x against Chromium. Ticked: radius 2,
 * no edge, and the tick `icons/kit-tick.svg`: a 2.56 thick line through (3.2, 8), (6.4, 11.2) and (12.8, 3.2) with
 * square ends and a mitred corner, in onInk (white in light). Not ticked: surface-1 (white in light) with the 1 point
 * `control` edge the browser strokes half a point in, so its corners are radius 2.5 outside and 1.5 inside. Half
 * ticked is the boards' `.oc-box.mixed`: radius 3, ink, an 8 by 2 bar of radius 1 in paper. The tick is not a design
 * icon, so it skips `kit.icon`.
 */
function tickBox(value) {
    if (value === "mixed") {
        return ui.frame({ w: 16, h: 16, radius: 3, fill: color("ink"), direction: "box", center: true, shrink: false }, [ui.frame({ w: 8, h: 2, radius: 1, fill: color("paper") }, [])]);
    }
    if (value) {
        return ui.frame({ w: 16, h: 16, radius: 2, fill: color("ink"), direction: "box", shrink: false }, [ui.icon("kit-tick", { size: 16, color: color("onInk") })]);
    }
    return ui.frame({ w: 16, h: 16, radius: 2.5, fill: "surface-1", border: color("control"), borderWidth: 1, shrink: false }, []);
}

/** The 16 by 16 radio button alone. */
function radioDot(on) {
    return ui.frame({ w: 16, h: 16, radius: 8, fill: "surface-1", border: on ? color("ink") : color("control"), borderWidth: 1, direction: "box", center: true, shrink: false }, on ? [ui.frame({ w: 10, h: 10, radius: 5, fill: color("ink") }, [])] : []);
}

function tickState(value) {
    return value === "mixed" ? "partlyTicked" : value ? "ticked" : "notTicked";
}

/** A tick box on its own (`.oc-box`): `value` false, true or "mixed". */
exports.checkbox = function (o) {
    return press(Object.assign({}, o, { role: "checkbox", label: stateLabel(o, tickState(o.value)) }), { radius: 3 }, [tickBox(o.value)]);
};

/** A radio button on its own. */
exports.radio = function (o) {
    return press(Object.assign({}, o, { role: "radio", label: stateLabel(o, o.on ? "chosen" : "notChosen") }), { radius: 8 }, [radioDot(o.on)]);
};

/**
 * `.oc-pick`: a tick box or radio with its words, gap 10. `kind`: "checkbox" (default) | "radio";
 * `value` (false, true, "mixed"); `title` 13/20 medium and an optional `sub` 13/20, both of which
 * wrap. The title is muted as on most boards; `strong: true` draws it in ink. `center: true`
 * centres the control on a two-line pick, as the plans list does.
 */
exports.pick = function (o) {
    const radio = o.kind === "radio";
    const state = radio ? (o.value ? "chosen" : "notChosen") : tickState(o.value);
    return press(Object.assign({}, o, { role: radio ? "radio" : "checkbox", label: stateLabel(o, state) }), { gap: 10, align: o.center ? "center" : "start", w: o.w, grow: o.grow, radius: 4 }, [
        ui.frame({ mt: 2, shrink: false }, [radio ? radioDot(Boolean(o.value)) : tickBox(o.value)]),
        ui.col({ grow: 1, minW: 0 }, [
            text(o.title, "bodyMedium", o.strong ? "text-strong" : "text-muted", { wrap: true }),
            o.sub ? text(o.sub, "body", "text-muted", { wrap: true }) : null,
        ]),
    ]);
};

/** A to-do line's 14 box: empty with a strong edge, or filled when `done`. */
exports.todoBox = function (done) {
    return ui.frame({ w: 14, h: 14, radius: 4, shrink: false, fill: done ? color("good") : undefined, border: done ? color("good") : "border-strong", borderWidth: 1 }, []);
};

/** The switch: 32 by 20, ink track when `on`, a 16 knob 2 in from the edge. */
exports.toggle = function (o) {
    return press(Object.assign({}, o, { role: "switch", label: stateLabel(o, o.on ? "on" : "off") }), { w: 32, h: 20, radius: 10, pl: o.on ? 14 : 2, fill: o.on ? color("ink") : color("inkHalf") }, [
        ui.frame({ w: 16, h: 16, radius: 8, fill: color("paper") }, []),
    ]);
};

// ---------------------------------------------------------------------------------------------
// Segmented control, tabs, badges, chips, dots, spinner

/**
 * `.oc-seg`: a 28 high track holding 24 high segments, label 12/16 medium. `items`: [{ id, text,
 * icon }], `value` the chosen id, `onPress(id)` returns the handler for a segment. Without
 * `onPress` the segments show the choice and take no focus. With `w` (or `full: true`) the
 * segments share that width and their words end in an ellipsis.
 */
exports.segmented = function (o) {
    const key = needKey(o, "segmented");
    const w = o.full ? "full" : o.w;
    return ui.frame(strip({ key, role: "group", label: o.label, direction: "row", w, h: 28, pad: 2, radius: 6, fill: color("tint"), shrink: false }), o.items.map((item) => {
        const on = item.id === o.value;
        const ink = on ? "text-strong" : "text-muted";
        const handler = o.onPress && o.onPress(item.id);
        // The chosen segment's ring is the board's shadow `0 0 0 1px` of `border-weak`, one layer.
        return press({ key: `${key}-${item.id}`, role: "tab", label: stateLabel(item, on ? "chosen" : "notChosen"), onPress: handler, disabled: o.disabled, inert: !handler }, {
            h: 24,
            grow: w === undefined ? undefined : 1,
            px: 8,
            gap: 6,
            radius: 4,
            justify: "center",
            fill: on ? "surface-1" : undefined,
            shadow: on ? [{ x: 0, y: 0, blur: 0, spread: 1, color: "border-weak" }] : undefined,
        }, [item.icon ? icon(item.icon, 14, on ? "icon-base" : "icon-weak") : null, text(item.text, "label", ink, { truncate: true })]);
    }));
};

/** `.oc-tab`: 28 high, radius 6, 13/20 medium; `on` fills it. `icon` or `lead` (a face or tile) goes first; `pill: true` pads both sides by 10. */
exports.tab = function (o) {
    const lead = o.lead || (o.icon ? icon(o.icon, 16, o.on ? "icon-base" : "icon-weak") : null);
    return press(Object.assign({}, o, { role: "tab", label: stateLabel(o, o.on ? "chosen" : "notChosen") }), { h: 28, w: o.w, pl: o.pill || !lead ? 10 : 6, pr: 10, gap: 8, radius: 6, fill: o.on ? color("selected") : undefined, hover: o.on ? undefined : "surface-hover" }, [
        lead,
        text(o.text, "bodyMedium", o.on ? "text-strong" : "text-muted", { truncate: true }),
        o.trail || null,
    ]);
};

/**
 * A row of tabs, gap 4. `items`: [{ id, text, icon, lead }], `value`, `onPress(id)`. Without
 * `onPress` the tabs show the choice and take no focus. With `w` the row keeps to that width and
 * the tabs' words end in an ellipsis.
 */
exports.tabs = function (o) {
    const key = needKey(o, "tabs");
    return ui.row(strip({ key, role: "group", label: o.label, w: o.w, gap: 4, align: "center" }), o.items.map((item) => {
        const handler = o.onPress && o.onPress(item.id);
        return exports.tab({ key: `${key}-${item.id}`, text: item.text, icon: item.icon, lead: item.lead, pill: o.pill, on: item.id === o.value, onPress: handler, inert: !handler, shrink: o.w !== undefined });
    }));
};

const BADGES = {
    neutral: ["tint", "text-muted"],
    success: ["status-success-bg", "status-success"],
    warn: ["status-warning-bg", "status-warning"],
    wait: ["waitFill", "waitInk"],
};

/** `.oc-badge`: 16 high, radius 4, label 12/16 medium. tone: neutral (default) | success | warn | wait. */
exports.badge = function (label, tone, extra) {
    if (tone && !BADGES[tone]) warn(`no badge tone named "${tone}", drawn as neutral`);
    const pair = BADGES[tone] || BADGES.neutral;
    const canShrink = Boolean(extra && (extra.shrink || extra.maxW !== undefined));
    return ui.frame(strip(Object.assign({ direction: "row", align: "center", h: 16, px: 6, radius: 4, fill: color(pair[0]), shrink: canShrink ? true : false, minW: canShrink ? 0 : undefined }, extra)), [
        text(label, "label", pair[1], canShrink ? { truncate: true, shrink: true, minW: 0 } : { noWrap: true }),
    ]);
};

/** `.oc-chip`: 28 high, radius 6, 13/20, an optional 16 icon; `open` keeps the hover fill. */
exports.chip = function (o) {
    return press(o, { h: 28, w: o.w, px: 8, gap: 6, radius: 6, fill: o.open ? "surface-hover" : undefined, hover: "surface-hover" }, [
        o.lead || (o.icon ? icon(o.icon, 16, "icon-base") : null),
        text(o.text, "body", "text-strong", { truncate: true, minW: o.detail ? 24 : undefined }),
        o.detail ? text(o.detail, "body", "text-faint", { truncate: true }) : null,
    ]);
};

/** `.oc-ct-chip`: the team flow's round chip, 28 high, radius 14, outlined; `on` fills it. */
exports.teamChip = function (o) {
    return press(Object.assign({}, o, { label: stateLabel(o, o.on ? "chosen" : "notChosen") }), { h: 28, w: o.w, px: 12, radius: 14, border: o.on ? color("ink") : "border-base", borderWidth: 1, fill: o.on ? color("selected") : undefined, hover: o.on ? undefined : "surface-hover" }, [
        text(o.text, o.on ? "bodyMedium" : "body", "text-strong", { truncate: true }),
    ]);
};

const DOTS = { flame: "accent", warn: "graham", good: "good" };

/** `.oc-dot`: an 8 point dot. tone: flame (default) | warn | good. */
exports.dot = function (tone) {
    if (tone && !DOTS[tone]) warn(`no dot tone named "${tone}", drawn as flame`);
    return ui.frame({ w: 8, h: 8, radius: 4, fill: color(DOTS[tone] || DOTS.flame), shrink: false }, []);
};

/**
 * `.oc-spin`: a 12 point ring, 2 thick (1.5 with `thin`), its top quarter in ink. It rests unless `spin` is set.
 * One box, as the boards have it: the quarter is the box's own top edge and the ring is an outline round its core,
 * which has no fill or border of its own.
 */
function spinner(o) {
    const opts = o || {};
    const line = opts.thin ? 1.5 : 2;
    return ui.frame(strip({ w: 12, h: 12, radius: 6, border: color(opts.color || "ink"), borderSides: [line, 0, 0, 0], direction: "box", shrink: false, role: "status", label: opts.label, loop: opts.spin ? "spin:1" : undefined }), [
        ui.frame({ pin: { left: line, top: 0 }, w: 12 - line * 2, h: 12 - line * 2, radius: 6 - line, outline: "border-base", outlineWidth: line }, []),
    ]);
}

/** `.cnt`: the faint count after a heading, 6 from it. */
exports.count = function (value) {
    return text(value, "body", "text-faint", { ml: 6, noWrap: true });
};

exports.spinner = spinner;
exports.tickBox = tickBox;
exports.radioDot = radioDot;

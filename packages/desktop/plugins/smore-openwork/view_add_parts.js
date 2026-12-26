// Parts of the add-a-team-member page (view_add.js) that the kit draws differently from its boards
// or can't draw yet. Each one is a local stand-in for a kit part, used by that page only; the kit is
// left as it is.

const ui = require("@opencode/ui");
const kit = require("./kit");
const core = require("./kit_core");

// Local stand-in for kit.speech (add page only): the board paints the bubble's tail over the
// bubble, 19 left of its middle and 5 under it, and kit.speech paints it under the bubble, 4 under,
// at a set distance from the left. Keep the dark preset on dark surfaces.
function speech(words, maxW) {
    return ui.frame({ key: "add-say", direction: "box", maxW, shrink: false }, [
        ui.frame({ direction: "row", maxW, px: 14, py: 8, radius: 14, fill: "surface-1", shadow: core.color("ink") === core.COLORS.ink[1] ? kit.SHADOWS.speech.preset : kit.SHADOWS.speech.layers }, [
            kit.text(words, "bodyMedium", "text-strong", { truncate: true, minW: 0 }),
        ]),
        ui.frame({ pin: { left: 0, right: 0, bottom: -5 }, h: 10, direction: "row", justify: "center" }, [
            ui.frame({ w: 10, h: 10, mr: 38, radius: 2, rotate: 45, fill: "surface-1" }, []),
        ]),
    ]);
}

// Local stand-in for kit.textArea showing words with no editor (forced screens, add page only): the
// board's measure takes a text area's words as one line at its top, so the words get one line's
// height here; the lines after it still show below.
function areaWords(o) {
    return ui.frame({ key: o.key, role: "group", label: o.label, direction: "row", align: "start", w: "full", minH: 104, px: 14, py: 12, radius: 10, fill: "surface-1", border: "border-base", borderWidth: 1 }, [
        kit.text(o.value, "userMessage", "text-strong", { grow: 1, minW: 0, wrap: true, h: 22 }),
    ]);
}

// Local stand-in for kit.rowMain (add page only): kit.rowMain grows to take its row's free room,
// and in a narrow job row it sits in a column over the time, where growing would take the column's
// height and push the time out of the row. These words keep to their own height.
function rowWords(title, line) {
    return ui.col({ w: "full", minW: 0 }, [
        kit.text(title, "bodyMedium", "text-strong", { wrap: true }),
        line ? kit.text(line, "body", "text-muted", { wrap: true }) : null,
    ]);
}

// Local stand-in for kit.select (add page only): the board's select is as wide as its longest time,
// with its chevron 8 from the right edge; kit.select keeps the chevron beside the words.
// `o`: { key, label, text, w or maxW, onPress, busy }.
function timeSelect(o) {
    const size = o.w ? { w: o.w } : { maxW: o.maxW };
    return core.press({ key: o.key, label: o.label, onPress: o.onPress, disabled: o.busy, inert: !o.onPress, dim: 1 }, Object.assign({ h: 32, pl: 8, pr: 8, gap: 6, radius: 6, hover: "surface-hover", menuTrigger: true }, size), [
        // With a set width the words take the room and the chevron keeps to the right edge; without
        // one the select is as wide as its words.
        kit.text(o.text, "bodyMedium", "text-strong", o.w ? { truncate: true, grow: 1, shrink: true, minW: 0 } : { truncate: true }),
        kit.icon("chevron-down", 14, "icon-weak"),
    ]);
}

// Local stand-in for kit.searchField (add page only): the board's search input keeps the browser's
// own 2 point padding, so its words start 2 further in than kit.searchField's do.
function searchField(o) {
    if (o.editor) return liveField(Object.assign({ search: true }, o));
    return ui.frame({ key: o.key, role: "group", label: o.label, direction: "row", align: "center", w: "full", h: 32, px: 10, gap: 8, radius: 6, fill: "bg-base", border: "border-base", borderWidth: 1 }, [
        kit.icon("search", 16, "icon-weak"),
        kit.text(o.placeholder, "body", "text-faint", { grow: 1, truncate: true, ml: 2 }),
    ]);
}

// Local stand-in for kit.field (add page only): kit.field hands no keys to its editor, so Escape in
// it only leaves the field. This one hands Escape over and the flow closes on it, as it does from
// anywhere else on the page. Same box as kit.field; `search` adds the search icon, with the
// board's 2 more before the words.
function liveField(o) {
    const focused = !o.disabled && (o.editor.Version(), o.editor.Focused());
    const edge = focused ? { border: "border-focus", borderWidth: 1, outline: "border-focus", outlineWidth: 1 } : { border: "border-base", borderWidth: 1 };
    const field = { key: `${o.key}-input`, label: o.label, editor: o.editor, placeholder: o.placeholder || "", variant: "bare", grow: 1, keys: ["Escape"] };
    if (o.search) field.ml = 2;
    if (o.disabled) field.disabled = true;
    if (o.onSubmit) field.onSubmit = o.onSubmit;
    return ui.frame(Object.assign({ key: o.key, role: "group", label: o.label, direction: "row", align: "center", w: "full", h: 32, px: 10, gap: 8, radius: 6, fill: "bg-base" }, edge, o.disabled ? { opacity: 0.5 } : {}), [
        o.search ? kit.icon("search", 16, "icon-weak") : null,
        ui.field(field),
    ]);
}

// Local stand-in for kit.textArea (add page only): with an editor kit.textArea is one line, since
// the host draws a bare field before it looks at multiline. This is the host's own multi-line
// field, which grows with what is typed, and like liveField it hands Escape to the flow.
function liveArea(o) {
    const field = { key: `${o.key}-input`, label: o.label, editor: o.editor, placeholder: o.placeholder || "", multiline: true, w: "full", minH: 104, keys: ["Escape"] };
    if (o.disabled) field.disabled = true;
    return ui.col({ key: o.key, role: "group", label: o.label, w: "full" }, [ui.field(field)]);
}

module.exports = { speech, areaWords, rowWords, timeSelect, searchField, liveField, liveArea };

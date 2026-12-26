// S’more Camp's shared design parts: one function per part of the approved boards, drawn from
// `ui.frame`, `ui.text`, `ui.rich`, `ui.icon` and `ui.image` so each comes out at the board's size,
// padding, radius, border, fill, text style and icon.
//
// Use: call `kit.init(ctx)` once when the window half starts and `kit.begin(view)` first in every
// render, then build with the parts. A pressable part takes `key`, `label` (or `text`), `onPress`
// (already wrapped in `view.Handler`) and `disabled`; it has a role, takes Tab focus and presses on
// Enter and Space. Every label a part is given is already a string of the plugin's catalog
// (`locales/`); the words the kit adds itself (a state after a label, "Close") come from there too.
//
// This file is the one import. The parts live beside it, each file under 800 lines:
//   kit_core.js      the colour, text and shadow tables and the helpers every part is built from
//   kit_controls.js  buttons, fields, tick boxes, radios, switches, segments, tabs, badges, chips
//   kit_marks.js     tiles, faces, marks, the flame, keyboard hints and the sidebar
//   kit_surfaces.js  cards, lists, the plate, dialogs, menus, the tour tip, the toast, progress
// A new part goes in the file of its kind and is reached through `kit` with no change here.

const core = require("./kit_core");

module.exports = Object.assign({}, require("./kit_controls"), require("./kit_marks"), require("./kit_surfaces"), {
    init: core.init,
    begin: core.begin,
    COLORS: core.COLORS,
    TYPE: core.TYPE,
    SHADOWS: core.SHADOWS,
    color: core.color,
    text: core.text,
    icon: core.icon,
    // popover: `kit.tip({ frame: false, ... })` hands back only the inside of a tip (title, body,
    // step count, buttons) for a tip the host frames: `Popover.Open` with `surface: "tip"` draws
    // the frame, the pointer and the shadow. Without `frame: false` the tip is drawn whole.
    tip(o) {
        if (!o || o.frame !== false) return require("./kit_surfaces").tip(o);
        const ui = require("@opencode/ui");
        return ui.frame(core.strip({ key: o.key, direction: "col", w: "full", gap: 4 }), [
            core.text(o.title, "bodyMedium", "onInk", { wrap: true }),
            o.body ? core.text(o.body, "body", "onInkSoft", { wrap: true }) : null,
            ui.row({ w: "full", gap: 4, mt: 8, align: "center" }, [core.text(o.step || "", "meta", "onInkFaint", { grow: 1, minW: 0, truncate: true })].concat(o.actions || [])),
        ]);
    },
});

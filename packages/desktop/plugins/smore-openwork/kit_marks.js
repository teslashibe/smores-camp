// The small pictures and the sidebar of S’more Camp's design parts: letter tiles, team faces,
// provider marks, the flame and wordmark, keyboard hints, and the sidebar's rows, headings and
// team block. Screens import `./kit`, which hands these on.

const ui = require("@opencode/ui");
const core = require("./kit_core");
const controls = require("./kit_controls");
const kitIcons = require("./kit_icons");

const { color, text, icon, press, strip, stateLabel, needKey, warn, t } = core;

// ---------------------------------------------------------------------------------------------
// Tiles, faces, marks, keyboard hints

/**
 * `.oc-tile`: a letter tile, 20 square, radius 4, pine with cream initials. `size`: "l" (28,
 * radius 6) | "sub" (16, 10 point initials). `own` is the tinted tile with the flame (or ink
 * `text`), `lead` the ink tile, `mark` a provider mark instead of letters (22 in the large tile,
 * 16 otherwise, or `markSize`), `dim` half strength.
 */
exports.tile = function (o) {
    const side = o.size === "l" ? 28 : o.size === "sub" ? 16 : 20;
    const ink = o.own ? "text-strong" : o.lead ? "onLead" : "cream";
    // setup: `markSize` is for the ask board, whose 28 tiles hold 16 point marks.
    const inner = o.mark ? exports.mark(o.mark, o.markSize || (o.size === "l" ? 22 : 16), ink)
        : o.own && !o.text ? exports.flame(12, 16)
        : text(o.text || "", o.size === "sub" ? "initialsSmall" : "initials", ink);
    return ui.frame(strip({ key: o.key, w: side, h: side, radius: o.size === "l" ? 6 : 4, direction: "box", center: true, shrink: false, fill: color(o.own ? "tint" : o.lead ? "ink" : "pine"), opacity: o.dim ? 0.5 : undefined }), [inner]);
};

/** `.ws-badge`: the 24 square workspace badge, radius 6, Geist 12/16 semibold. */
exports.workspaceBadge = function (value) {
    return ui.frame({ w: 24, h: 24, radius: 6, direction: "box", center: true, shrink: false, fill: color("pine") }, [text(value, "webInitials", "cream")]);
};

exports.faceLabel = function (name, explicitLabel) {
    if (explicitLabel !== undefined) return String(explicitLabel || "");
    const key = `kit.face.${name}`;
    const translated = t(key);
    if (translated && translated !== key) return translated;
    const match = /^plugin-([a-z][a-z0-9-]*?)(?:-\d+)?$/i.exec(String(name || ""));
    if (match) {
        return match[1].split("-").filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
    }
    return "";
};

/** `.oc-face`: a camp team face as a circle. `name`: fox | raccoon | beaver | owl | deer | bird. `size` 20 (default), 24, 28, 32, 36, 40, 56 or 96. */
exports.face = function (o) {
    const size = o.size || 20;
    const svg = kitIcons.faceSvg(o.name);
    if (!svg) warn(`no team face named "${o.name}", drawn as an empty circle`);
    const image = core.picture(`face-${o.name}`, svg);
    if (!image) return ui.frame({ key: o.key, w: size, h: size, radius: size / 2, fill: color("mist"), shrink: false }, []);
    const label = exports.faceLabel(o.name, o.label);
    return ui.image(strip({ key: o.key, image, w: size, h: size, radius: size / 2, fit: "cover", shrink: false, role: label ? "img" : undefined, label: label || undefined }));
};

/**
 * `.oc-face.blank`: the empty seat, a 40 circle with a plus.
 * HOST-WAIT: the board's ring is dashed; a frame's border is solid until it takes `borderStyle: "dashed"`.
 */
exports.blankFace = function (o) {
    const size = (o && o.size) || 40;
    return ui.frame({ w: size, h: size, radius: size / 2, direction: "box", center: true, shrink: false, border: "border-strong", borderWidth: 1 }, [icon("plus", 16, "icon-weak")]);
};

/** `.oc-mark`: a provider mark in the colour of the words around it. `size` 14 (model picker), 16 (tiles, option rows) or 22 (set-up). */
exports.mark = function (name, size, ink) {
    if (!kitIcons.hasMark(name)) warn(`no provider mark named "${name}", drawn as the app's icon of that name`);
    return ui.icon(kitIcons.mark(name), { size: size || 16, color: color(ink || "text-strong") });
};

/** The S’more flame as the boards draw it, fixed flame colour: 14 by 18 beside the wordmark, 12 by 16 in a tile, 17 by 22 on a platform tile. */
exports.flame = function (w, h) {
    const image = core.picture("flame", kitIcons.FLAME_SVG);
    if (!image) return ui.frame({ w, h, shrink: false }, []);
    return ui.image({ image, w, h, fit: "fill", shrink: false, role: "img", label: t("kit.brand") });
};

/** The brand: the flame and the Funnel Display wordmark, gap 8, in a 32 high row padded 8. `text` is the word ("S’more" unless given). */
exports.brand = function (o) {
    return ui.row({ key: o && o.key, minH: 32, px: 8, gap: 8, align: "center" }, [
        ui.frame({ mt: -2, shrink: false }, [exports.flame(14, 18)]),
        text((o && o.text) || t("kit.wordmark"), "brandWordmark", "text-strong", { noWrap: true }),
    ]);
};

/**
 * `.kbd`: a keyboard hint, 18 high, at least 20 wide, outlined and tinted, label 12/16 medium.
 * `web: true` is the tinted Geist Mono one. The label names Inter so a key sign such as ⌘ is drawn
 * from Inter, as the boards draw it, and not from the system's symbol font.
 */
exports.kbd = function (value, o) {
    if (o && o.web) return ui.frame({ direction: "row", align: "center", justify: "center", h: 20, px: 4, radius: 4, fill: color("tint"), shrink: false }, [text(value, "webMonoSmall", "text-muted")]);
    return ui.frame({ direction: "row", align: "center", justify: "center", minW: 20, h: 18, px: 4, radius: 4, fill: color("tint"), border: "border-base", borderWidth: 1, shrink: false }, [text(value, "label", "text-muted", { family: "Inter" })]);
};

/** A run of keyboard hints, 6 apart (4 with `tight`, as `.oc-keys`). */
exports.keys = function (values, o) {
    return ui.row({ gap: o && o.tight ? 4 : 6, align: "center" }, values.map((value) => exports.kbd(value)));
};

// ---------------------------------------------------------------------------------------------
// Sidebar

/**
 * `.oc-nav` and `.oc-srow`: a sidebar row, 32 high, radius 6, 13/20. `icon` (16) or `lead` (a 20
 * face or tile) first, then `text`, then a faint `shortcut` or `trail`. `on` fills it with medium
 * words; `child: true` is the 28 high muted row set in under its parent. Words that do not fit
 * end in an ellipsis; the shortcut keeps to 96 points at most so the row's own words stay readable.
 */
exports.navRow = function (o) {
    return press(Object.assign({}, o, { label: o.on ? stateLabel(o, "chosen") : o.label || o.text }), { w: "full", h: o.child ? 28 : 32, pl: o.child ? 22 : 8, pr: 8, gap: 10, radius: 6, fill: o.on ? color("selected") : undefined, hover: o.on ? undefined : "surface-hover", shrink: undefined }, [
        o.lead || (o.icon ? icon(o.icon, 16, "icon-weak") : null),
        text(o.text, o.on ? "bodyMedium" : "body", o.child ? "text-muted" : "text-strong", { grow: 1, minW: 40, truncate: true }),
        o.trail || (o.shortcut ? text(o.shortcut, "meta", "text-faint", { truncate: true, maxW: 96, family: "Inter" }) : null),
    ]);
};

/** `.oc-sh`: a sidebar section heading, 28 high, 12 above, label 12/16 medium muted, with an optional 24 icon button (`action`) at the right. */
exports.sideHeading = function (o) {
    return ui.row({ key: o.key, w: "full", h: 28, mt: o.first ? 0 : 12, pl: 8, pr: 4, align: "center" }, [text(o.text, "label", "text-muted", { grow: 1, truncate: true, role: "heading" }), o.action || null]);
};

/** `.oc-gh`: a group heading inside a list, 24 high, label 12/16 medium, faint. */
exports.groupHeading = function (value) {
    return ui.row({ w: "full", h: 24, px: 8, gap: 6, align: "center" }, [text(value, "label", "text-faint", { grow: 1, truncate: true })]);
};

/**
 * The team block of the sidebar: its heading with the add button, then, 2 under it, one row per
 * member, 1 apart. `members`: [{ key, name, face, on, onPress, trail }]. `title` and `addLabel`
 * are the catalog's "Team" and "Add a team member" unless given.
 */
exports.teamBlock = function (o) {
    const key = needKey(o, "teamBlock");
    const add = o.onAdd || o.add ? controls.iconButton({ key: `${key}-add`, icon: "plus", size: 24, label: o.addLabel || t("kit.team.add"), onPress: o.onAdd }) : null;
    return ui.col({ key, w: "full", gap: 2 }, [
        exports.sideHeading({ text: o.title || t("kit.team.title"), action: add, first: o.first }),
        o.members.length ? ui.col({ w: "full", gap: 1 }, o.members.map((m) => exports.navRow({ key: m.key, text: m.name, lead: exports.face({ name: m.face, size: 20 }), on: m.on, onPress: m.onPress, trail: m.trail }))) : null,
    ]);
};

// The design's own drawings, by the names the design's icon list gives them.
//
// Line icons are the files `icons/kit-<name>.svg` (24 box, stroke 1.6, round ends, drawn in the
// colour the part gives them). The `kit-` in front keeps them apart from the app's own icons: a
// plugin's `icons/<name>.svg` wins over the app's icon of the same name wherever the plugin names
// it, and a screen that has not moved onto the kit yet must keep drawing the app's `check`, `plus`
// or `folder`. Name a design icon through `kit.icon("check")`, never `ui.icon("check")`.
//
// The host keeps at most 64 icon files for one plugin. Eight provider marks are the same drawing
// as a file that was already here, so those names point at the older file and only the three new
// marks were added. Faces and the flame are pictures with their own colours and are drawn as
// images, not icons: they take no icon slot.
//
// `icons/kit-tick.svg` is the browser tick box's tick, not a design line icon: a 16 box, a 2.56 stroke with
// square ends, drawn by `kit.tickBox` through `ui.icon` and measured at 4x against Chromium, so do not redraw
// it. It uses one of the plugin's 64 icon slots.

const faces = require("./camp_faces");

const LINE = [
    "menu", "sidebar", "plus", "mic", "arrow-up", "arrow-up-right", "arrow-left", "search", "grid-plus", "gear",
    "help-circle", "chevron-down", "check", "pencil-line", "sliders", "dots", "terminal", "file", "pencil", "eye",
    "shield", "close", "slash", "at", "prompt", "chevron-right", "board-columns", "list", "folder", "alert-circle",
    "lock", "minus", "plus-minus", "close-small", "pin", "circle", "bell", "copy", "download", "trash",
    "check-large", "people",
];

// Design name -> icon file name. A mark takes the colour of the text around it.
const MARK = {
    claude: "claude",
    openai: "openai",
    cursor: "mark-cursor",
    antigravity: "mark-antigravity",
    opencode: "opencode",
    alibaba: "alibaba",
    openrouter: "openrouter",
    lmstudio: "lmstudio",
    ollama: "ollama",
    key: "mark-key",
    venice: "venice",
};

// The S’more flame as the boards draw it: a 20 by 26 teardrop whose fill is fixed. `icons/flame.svg`
// is an older drawing on a 24 box that other screens still use, so this one is kept here.
const FLAME_SVG =
    "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 26'><path d='M10 1 C 13.6 7.2 17.5 10.6 17.5 16 A 7.5 7.5 0 1 1 2.5 16 C 2.5 10.6 6.4 7.2 10 1 Z' fill='#ff6a2b'/></svg>";

const known = {};
LINE.forEach((name) => {
    known[name] = `kit-${name}`;
});
Object.keys(MARK).forEach((name) => {
    known[`mark-${name}`] = MARK[name];
});

/** The icon name `ui.icon` takes for a design name (`"check"`, `"mark-claude"`). Unknown names pass through, so an app icon still works. */
exports.icon = function (name) {
    return known[name] || name;
};

/** Whether the design has an icon of this name. */
exports.has = function (name) {
    return Object.prototype.hasOwnProperty.call(known, name);
};

/** The icon name of a provider mark (`"claude"`, `"key"`). */
exports.mark = function (name) {
    return MARK[name] || name;
};

/** Whether the design has a provider mark of this name. */
exports.hasMark = function (name) {
    return Object.prototype.hasOwnProperty.call(MARK, name);
};

/** The SVG text of a camp team face (`"fox"`, `"owl"`, `"deer"`, `"bird"`, `"raccoon"`, `"beaver"`), or null. */
exports.faceSvg = function (name) {
    return faces.SVG[name] || null;
};

exports.LINE = LINE;
exports.MARKS = Object.keys(MARK);
exports.FACES = faces.ORDER;
exports.FLAME_SVG = FLAME_SVG;

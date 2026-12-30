// The base of S’more Camp's design parts: the colour, text and shadow tables of the approved boards,
// and the helpers every part is built from. Screens import `./kit`, which hands these on.
//
// Parts the host cannot draw as the board does yet are marked HOST-WAIT, each behind one function,
// with the host prop that would finish it.

const ui = require("@opencode/ui");
const kitIcons = require("./kit_icons");

// Colours of the design that no theme token holds. Everything else in the kit names a token.
//                 light        dark
const COLORS = {
    tint: ["#2f382e0f", "#ffffff0f"], // neutral button, badge, segment track, progress track, code
    ink: ["#2f382e", "#ededed"], // dark button, switch that is on, tick box, host tip, picked card edge
    paper: ["#fbfaf6", "#161616"], // what sits on ink: switch knob, half-tick bar, dark button text
    onInk: ["#ffffff", "#161616"], // host tip title, the tick box's tick
    onInkSoft: ["#ffffffd9", "#161616d9"], // host tip body and its ghost button
    onInkFaint: ["#ffffffa6", "#161616a6"], // host tip step count
    onInkHover: ["#ffffff14", "#16161612"], // ghost button hover on host ink surface
    tipSurface: ["#2f382e", "#242424"], // standalone kit.tip card surface
    tipBorder: ["#2f382e", "#3d3d3d"], // standalone kit.tip card border
    tipInk: ["#ffffff", "#f5f5f5"], // standalone kit.tip title
    tipInkSoft: ["#ffffffd9", "#d4d4d4"], // standalone kit.tip body and its ghost button
    tipInkFaint: ["#ffffffa6", "#9e9e9e"], // standalone kit.tip step count
    tipHover: ["#ffffff14", "#ffffff14"], // ghost button hover on standalone kit.tip
    selected: ["#eaeee7", "#3a3a3a"], // selected row, tab, chip and review button
    inkHalf: ["#2f382e80", "#ffffff4d"], // switch that is off
    control: ["#767676", "#8a8a8a"], // edge of an empty tick box or radio button
    mist: ["#dce4da", "#1e2a22"], // the green plate
    mistLine: ["#2f382e33", "#ffffff29"], // the plate's inner hairline
    pine: ["#2c3c31", "#3a5242"], // letter tile
    cream: ["#f5f4ee", "#f5f4ee"], // letter tile initials
    onLead: ["#f5f4ee", "#161616"], // initials on the lead (ink) tile
    graham: ["#d29a62", "#d29a62"], // warning dot
    good: ["#4b6753", "#6bd586"], // good dot, done to-do box
    scrim: ["#1e2a223d", "#00000080"], // behind a dialog
    flameHover: ["#f25e1f", "#ff814b"], // web-style primary button under the pointer
    barRest: ["#2f382e29", "#ffffff29"], // sign-in step still to come
    barHover: ["#4b6753", "#a0a0a0"], // sign-in step under the pointer
    lineEdgeHover: ["#2f382e57", "#ffffff1c"], // laid over the web-style line button's edge under the pointer: the two make the stronger edge
    clear: ["#00000000", "#00000000"], // words that only carry an underline: the web link's ink underline under the pointer
    waitFill: ["#f6e6b0", "#4b4025"], // waiting badge
    waitInk: ["#57400c", "#f2cf76"],
};

// Text styles of the design: size, line height, weight, family, letter spacing, tabular figures.
const TYPE = {
    body: [13, 20, 400],
    bodyMedium: [13, 20, 500],
    bodyTabular: [13, 20, 400, null, 0, true],
    label: [12, 16, 500],
    meta: [12, 20, 400],
    metaMedium: [12, 20, 500],
    caption: [12, 16, 400],
    initials: [12, 16, 600],
    initialsSmall: [10, 16, 600],
    composerInput: [14, 20, 400],
    userMessage: [14, 22, 400],
    answerProse: [14, 24, 400],
    questionTitle: [14, 22, 500],
    dialogTitle: [15, 20, 500],
    aboutTitle: [16, 24, 500],
    pageTitle: [20, 28, 500],
    welcomeTitle: [22, 28, 500, "Inter"],
    mono: [13, 20, 400, "IBM Plex Mono"],
    monoMedium: [13, 20, 500, "IBM Plex Mono"],
    monoDiff: [12, 22, 400, "IBM Plex Mono"],
    monoCount: [12, 16, 500, "IBM Plex Mono"],
    monoTerminal: [13, 22, 400, "IBM Plex Mono"],
    monoStatus: [12, 16, 600, "IBM Plex Mono"],
    webSmall: [13, 20, 400, "Geist"],
    webSmallMedium: [13, 24, 500, "Geist"],
    webLabel: [13, 20, 500, "Geist"],
    webLede: [14, 20, 400, "Geist"],
    webButton: [14, 20, 500, "Geist"],
    webRowTitle: [14, 20, 500, "Geist"],
    webRowSub: [13, 16, 400, "Geist"],
    webFooter: [12, 20, 400, "Geist"],
    webHint: [12, 16, 400, "Geist"],
    webStep: [13, 20, 400, "Geist", 0, true],
    webStepMedium: [13, 20, 500, "Geist", 0, true],
    webTableStrong: [13, 20, 600, "Geist"],
    webTableHead: [12, 16, 500, "Geist"],
    webInitials: [12, 16, 600, "Geist"],
    webMonoSmall: [12, 20, 400, "Geist Mono"],
    webCode: [13, 20, 400, "Geist Mono"],
    brandWordmark: [20, 24, 500, "Funnel Display", -0.6],
    displayTitle: [30, 36, 500, "Funnel Display", -0.9],
};

// HOST-WAIT shadows: a frame takes only the presets `raised`, `floating` and `overlay`, and none
// equals a board shadow. Each part draws the nearest preset until `ui.frame` takes the layers
// themselves (`shadow: [{ x, y, blur, spread, color }]`); then `elevation` returns `layers`.
const SHADOWS = {
    dialog: { preset: "overlay", layers: [{ x: 0, y: 24, blur: 60, spread: 0, color: "#1e2a2229" }] },
    popover: { preset: "floating", layers: [{ x: 0, y: 16, blur: 40, spread: 0, color: "#1e2a2224" }] },
    tip: {
        preset: "floating",
        layers: [{ x: 0, y: 16, blur: 40, spread: 0, color: "#1e2a223d" }],
        darkLayers: [{ x: 0, y: 16, blur: 40, spread: 0, color: "#0000007a" }],
    },
    toast: { preset: "floating", layers: [{ x: 0, y: 8, blur: 24, spread: 0, color: "#1e2a2229" }] },
    speech: { preset: "floating", layers: [{ x: 0, y: 6, blur: 18, spread: 0, color: "#1e2a2224" }] },
};

let dark = false;
let handlers = null;
let idle = null;
let Images = null;
let I18n = null;
const pictures = {};
const warned = {};

/** Once, as the window half starts: gives the kit the services its pictures, words and colours need. Calling it again changes nothing. */
exports.init = function (ctx) {
    if (I18n) return;
    I18n = ctx.GetService("I18n");
    Images = ctx.GetService("Images");
    const Theme = ctx.GetService("Theme");
    dark = Theme.IsDark();
    Theme.Changed.Connect(() => {
        dark = Theme.IsDark();
    });
};

/** First in every render: the scheme this render draws in. */
exports.begin = function (view) {
    dark = Boolean(view && view.dark);
    handlers = view || null;
    idle = null;
};

// A handler that does nothing, one a render. The host follows the pointer only over a frame that
// is pressable or has `onHover`, so a hover group on a plain frame (a field's box) takes this.
function tracked() {
    if (!handlers || !handlers.Handler) return undefined;
    if (!idle) idle = handlers.Handler(() => {});
    return idle;
}

// One console line per mistake, however often the part is drawn.
function warn(what) {
    if (warned[what]) return;
    warned[what] = true;
    console.warn(`kit: ${what}`);
}

/** A string of the plugin's catalog (`locales/`), in the interface language. */
function t(key, args) {
    if (I18n) return I18n.T(key, args);
    warn("kit.init(ctx) has not run, so the kit's own words read as their keys");
    return key;
}

/** A colour by name from the table above, for the scheme in use. A token or a literal passes through. */
function color(name) {
    const pair = COLORS[name];
    return pair ? pair[dark ? 1 : 0] : name;
}

function elevation(kind) {
    return SHADOWS[kind].preset;
}

// Drops the props a part left unset, so the host sees only the ones that are meant.
function strip(props) {
    for (const name in props) {
        if (props[name] === undefined || props[name] === null) delete props[name];
    }
    return props;
}

function frame(props, kids) {
    return ui.frame(strip(props), kids || []);
}

/** Text in a named style of `kit.TYPE` and a colour (a token or a name of `kit.COLORS`). */
function text(value, style, ink, extra) {
    if (style && !TYPE[style]) warn(`no text style named "${style}", drawn as body`);
    const s = TYPE[style] || TYPE.body;
    const props = { size: s[0], lineHeight: s[1], weight: s[2], color: color(ink || "text-strong") };
    if (s[3]) props.family = s[3];
    if (s[4]) props.tracking = s[4];
    if (s[5]) props.tabular = true;
    return ui.text(String(value), extra ? strip(Object.assign(props, extra)) : props);
}

/** A design icon by its name, at the size and colour the board draws it. */
function icon(name, size, ink, extra) {
    if (!kitIcons.has(name)) warn(`no design icon named "${name}", drawn as the app's icon of that name`);
    const props = { size: size || 16, color: color(ink || "icon-weak") };
    return ui.icon(kitIcons.icon(name), extra ? Object.assign(props, extra) : props);
}

// An icon turned a quarter, as an opener's chevron is while it is open. `ui.icon` has no `rotate`.
function turned(node, on) {
    return on ? ui.frame({ rotate: 90, shrink: false }, [node]) : node;
}

// A picture made once from SVG text and kept. Null until `init` has run.
function picture(id, svg) {
    if (!Images || !svg) return null;
    if (pictures[id] === undefined) pictures[id] = Images.FromSvg(svg) || null;
    return pictures[id];
}

// The shared shape of every pressable part: a role, a label, Tab focus, Enter and Space, and the
// disabled look. A frame with `onPress` already presses on Enter and Space while it has focus.
// `inert` is a part with nothing to press: it keeps its role and label and takes no focus.
//
// The host draws the focus ring on the focused frame: 2 points of `border-focus`, 2 points out from
// the edge, which is the boards' ring. A field draws its own (see `fieldEdge` in `kit_controls`).
// HOST-WAIT focus ring colour: the boards' platform tile has a flame ring. It needs a frame prop
// such as `focusRing: { color: "accent" }`.
// HOST-WAIT selected state: `selected: true` paints the theme's own selected fill over `fill`, so
// parts show selection by fill alone and put the state in the label of a switch, tick box or radio.
function press(o, props, kids) {
    const p = Object.assign({ key: o.key, role: o.role || "button", label: o.label || o.text, direction: "row", align: "center", shrink: false }, props);
    if (o.help) p.help = o.help;
    if (!p.label) warn(`the pressable part with the key "${o.key}" has no text and no label, so a screen reader has nothing to say`);
    // A part that takes a share of its row, or is told it may `shrink`, gives room back, so its
    // words can end in an ellipsis. Left alone a part is as wide as its words, as the boards' are.
    if (p.grow || o.shrink) {
        p.shrink = true;
        p.minW = 0;
    }
    if (o.disabled || o.busy) {
        p.disabled = true;
        delete p.hover;
        if (o.disabled) p.opacity = o.dim || 0.5;
    } else if (o.inert) {
        delete p.hover;
    } else {
        p.focusable = true;
        p.cursor = "pointer";
        if (o.onPress) p.onPress = o.onPress;
        if (o.onContextMenu) p.onContextMenu = o.onContextMenu;
    }
    return frame(p, kids);
}

// A part's label with its state after it ("Pro, chosen"), as the catalog words it. `state`: ticked,
// notTicked, partlyTicked, chosen, notChosen, on, off, open or closed.
function stateLabel(o, state) {
    return t(`kit.state.${state}`, { label: o.label || o.text || o.title || "" });
}

// The key a part made of several pressable pieces builds its pieces' keys from.
function needKey(o, part) {
    if (o.key) return o.key;
    warn(`kit.${part} needs a key, its pieces took the key "kit-${part}"`);
    return `kit-${part}`;
}

function isDark() {
    return dark;
}

exports.COLORS = COLORS;
exports.TYPE = TYPE;
exports.SHADOWS = SHADOWS;
exports.isDark = isDark;
exports.warn = warn;
exports.t = t;
exports.color = color;
exports.elevation = elevation;
exports.strip = strip;
exports.frame = frame;
exports.text = text;
exports.icon = icon;
exports.turned = turned;
exports.picture = picture;
exports.press = press;
exports.stateLabel = stateLabel;
exports.needKey = needKey;
exports.tracked = tracked;

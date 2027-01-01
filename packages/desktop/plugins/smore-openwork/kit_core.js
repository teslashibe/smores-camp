
const ui = require("@opencode/ui");
const kitIcons = require("./kit_icons");

const COLORS = {
    tint: ["#2f382e0f", "#ffffff0f"],
    ink: ["#2f382e", "#ededed"],
    paper: ["#fbfaf6", "#161616"],
    onInk: ["#ffffff", "#161616"],
    onInkSoft: ["#ffffffd9", "#161616d9"],
    onInkFaint: ["#ffffffa6", "#161616a6"],
    onInkHover: ["#ffffff14", "#16161612"],
    tipSurface: ["#2f382e", "#242424"],
    tipBorder: ["#2f382e", "#3d3d3d"],
    tipInk: ["#ffffff", "#f5f5f5"],
    tipInkSoft: ["#ffffffd9", "#d4d4d4"],
    tipInkFaint: ["#ffffffa6", "#9e9e9e"],
    tipHover: ["#ffffff14", "#ffffff14"],
    selected: ["#eaeee7", "#3a3a3a"],
    inkHalf: ["#2f382e80", "#ffffff4d"],
    control: ["#767676", "#8a8a8a"],
    mist: ["#dce4da", "#1e2a22"],
    mistLine: ["#2f382e33", "#ffffff29"],
    pine: ["#2c3c31", "#3a5242"],
    cream: ["#f5f4ee", "#f5f4ee"],
    onLead: ["#f5f4ee", "#161616"],
    graham: ["#d29a62", "#d29a62"],
    good: ["#4b6753", "#6bd586"],
    scrim: ["#1e2a223d", "#00000080"],
    flameHover: ["#f25e1f", "#ff814b"],
    barRest: ["#2f382e29", "#ffffff29"],
    barHover: ["#4b6753", "#a0a0a0"],
    lineEdgeHover: ["#2f382e57", "#ffffff1c"],
    clear: ["#00000000", "#00000000"],
    waitFill: ["#f6e6b0", "#4b4025"],
    waitInk: ["#57400c", "#f2cf76"],
};

const TYPE = {
    body: [14, 20, 400],
    bodyMedium: [14, 20, 500],
    bodyTabular: [14, 20, 400, null, 0, true],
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

exports.begin = function (view) {
    dark = Boolean(view && view.dark);
    handlers = view || null;
    idle = null;
};

function tracked() {
    if (!handlers || !handlers.Handler) return undefined;
    if (!idle) idle = handlers.Handler(() => {});
    return idle;
}

function warn(what) {
    if (warned[what]) return;
    warned[what] = true;
    console.warn(`kit: ${what}`);
}

function t(key, args) {
    if (I18n) return I18n.T(key, args);
    warn("kit.init(ctx) has not run, so the kit's own words read as their keys");
    return key;
}

function color(name) {
    const pair = COLORS[name];
    return pair ? pair[dark ? 1 : 0] : name;
}

function elevation(kind) {
    return SHADOWS[kind].preset;
}

function strip(props) {
    for (const name in props) {
        if (props[name] === undefined || props[name] === null) delete props[name];
    }
    return props;
}

function frame(props, kids) {
    return ui.frame(strip(props), kids || []);
}

function text(value, style, ink, extra) {
    if (style && !TYPE[style]) warn(`no text style named "${style}", drawn as body`);
    const s = TYPE[style] || TYPE.body;
    const props = { size: s[0], lineHeight: s[1], weight: s[2], color: color(ink || "text-strong") };
    if (s[3]) props.family = s[3];
    if (s[4]) props.tracking = s[4];
    if (s[5]) props.tabular = true;
    return ui.text(String(value), extra ? strip(Object.assign(props, extra)) : props);
}

function icon(name, size, ink, extra) {
    if (!kitIcons.has(name)) warn(`no design icon named "${name}", drawn as the app's icon of that name`);
    const props = { size: size || 16, color: color(ink || "icon-weak") };
    return ui.icon(kitIcons.icon(name), extra ? Object.assign(props, extra) : props);
}

function turned(node, on) {
    return on ? ui.frame({ rotate: 90, shrink: false }, [node]) : node;
}

function picture(id, svg) {
    if (!Images || !svg) return null;
    if (pictures[id] === undefined) pictures[id] = Images.FromSvg(svg) || null;
    return pictures[id];
}

function press(o, props, kids) {
    const p = Object.assign({ key: o.key, role: o.role || "button", label: o.label || o.text, direction: "row", align: "center", shrink: false }, props);
    if (o.help) p.help = o.help;
    if (!p.label) warn(`the pressable part with the key "${o.key}" has no text and no label, so a screen reader has nothing to say`);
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

function stateLabel(o, state) {
    return t(`kit.state.${state}`, { label: o.label || o.text || o.title || "" });
}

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

// The one theme: board DesktopTheme (`theme`), a page of the design's ten colours for light and dark.
// Exports `draw(view, screen, camp)`: the node for the whole window, drawn in the window's overlay layer,
// and `install(camp)`, which on the forced screen says in the log where the page's printed colours differ
// from the theme this plugin registers (theme.js). Any other start it does nothing.
//
// The forced screen prints the board's own table, character for character. Drawn any other way the page
// prints the colours the plugin registers, so a live page never shows a colour the app does not have.
// Nothing in the app opens this page yet: it is reached by its screen name alone.
//
// The page is as tall as its content and scrolls. It lays out as the board's style sheet does: a 64 point
// header, a column at most 1160 wide with 20 at each side, 32 between its blocks, and a footer.
//
// Its words are English in every language (they are this file's own, not the catalog's), so the page reads
// left to right whatever way the window runs.

const ui = require("@opencode/ui");
const kit = require("./kit");
const parts = require("./parts");
const theme = require("./theme");

// The ten theme colours, in the order the app's theme palette lists them, and what each paints.
const KEYS = ["neutral", "ink", "primary", "success", "warning", "error", "info", "interactive", "diffAdd", "diffDelete"];
const PAINTS = {
    neutral: "Window, panes and cards",
    ink: "Text and icons",
    primary: "The main button, switches that are on, progress",
    success: "Done and connected",
    warning: "Needs attention",
    error: "Failed or blocked",
    info: "Neutral notes",
    interactive: "Links",
    diffAdd: "Added lines",
    diffDelete: "Removed lines",
};

// The design's name for each of its colours.
const NAMES = {
    "#FBFAF6": "Paper",
    "#161616": "Obsidian",
    "#1F1F1F": "Charcoal",
    "#1E2A22": "Flame ink",
    "#2F382E": "Ink",
    "#EDEDED": "Chalk",
    "#F1ECE8": "Warm chalk",
    "#F5F4EE": "Cream",
    "#FF6A2B": "Flame",
    "#4B6753": "Moss",
    "#12C905": "Signal green",
    "#C8FFC4": "Diff mint",
    "#A6DDB0": "Mint",
    "#D29A62": "Graham",
    "#FCD53A": "Amber",
    "#F2CB5E": "Gold",
    "#9B2C1D": "Bad ink",
    "#FC533A": "Coral red",
    "#F7DDD6": "Bad tint",
    "#2C3C31": "Pine",
    "#EDB2F1": "Lilac",
    "#DCE4DA": "Mist",
};

// The theme as the board prints it, aligned with the registered light and dark S’more palettes (`theme.js`).
const BOARD = {
    id: "smore",
    name: "S’more",
    light: { neutral: "#FBFAF6", ink: "#2F382E", primary: "#FF6A2B", success: "#4B6753", warning: "#D29A62", error: "#9B2C1D", info: "#2C3C31", interactive: "#2F382E", diffAdd: "#4B6753", diffDelete: "#9B2C1D" },
    dark: { neutral: "#1F1F1F", ink: "#F1ECE8", primary: "#FF6A2B", success: "#12C905", warning: "#FCD53A", error: "#FC533A", info: "#EDB2F1", interactive: "#FF6A2B", diffAdd: "#C8FFC4", diffDelete: "#FC533A" },
};

// The board's words.
const WORDS = {
    brand: "S’more",
    product: "Camp",
    title: "Desktop theme",
    lede: "Every colour in the desktop app comes from this one theme",
    head: ["Theme colour", "What it paints", "Light", "Dark"],
    code: "The theme as the app registers it",
    adds: "What the fork adds",
    addsRows: [
        ["The theme", "Ten S’more colors for light mode and ten for dark mode", "ctx.AddTheme"],
        ["Welcome screen", "One full-window layer with the wordmark and the camp scene as images", "ctx.AddSlot"],
        ["Set-up", "Dialogs built from the app’s own rows, buttons, fields and badges", "ctx.AddDialog"],
        ["S’more Cloud", "One link at the end of the title bar", "ctx.AddTitlebarItem"],
    ],
    stays: "What stays OpenCode’s",
    staysRows: [
        ["Fonts", "Inter and IBM Plex Mono, as the app ships them"],
        ["Window and controls", "Their shapes, sizes and spacing"],
        ["Shades", "The app works out hovers, borders and tints from the ten colours"],
    ],
    footer: "makesmores.com",
    // New wording, not on the board: what the brand link says when pressed. It has nowhere to lead yet.
    notReady: "This link is not ready in this build",
};

// The table's four columns, as the board sets them: each one's share of the table in hundredths.
const COLUMNS = [14, 38, 24, 24];
// The least each column takes, as the browser works it out for the board: its widest cell on one line,
// and a tenth of a point so a name that just fits is never cut. Only the second column's cells wrap, so
// its least is its heading.
const COLUMN_MIN = [104.27, 101.77, 153.02, 168.69];
// The narrowest the table gets before it scrolls sideways.
const TABLE_MIN = COLUMN_MIN.reduce((sum, least) => sum + least, 0);
// The code block's own text colour. The design has it nowhere else and the kit has no name for it.
const CODE_INK = "#E6ECE3";
// How far one letter of the code moves the next: Geist Mono at 13 points.
const CODE_ADVANCE = 7.8;

function hex(value) {
    return String(value || "").toUpperCase();
}

/** The theme this plugin registers (theme.js), as the ten colours of each scheme. */
function registered() {
    const spec = theme.THEME_SPEC;
    const side = (variant) => {
        const palette = (variant && variant.palette) || {};
        const out = {};
        for (const key of KEYS) out[key] = hex(palette[key]);
        return out;
    };
    return { id: spec.id, name: spec.name, light: side(spec.light), dark: side(spec.dark) };
}

/** Every printed colour of the board that the registered theme does not have, as `{ scheme, key, printed, registered }`. */
function drift() {
    const real = registered();
    const out = [];
    for (const scheme of ["light", "dark"]) {
        for (const key of KEYS) {
            if (BOARD[scheme][key] !== real[scheme][key]) out.push({ scheme, key, printed: BOARD[scheme][key], registered: real[scheme][key] });
        }
    }
    return out;
}

// The code sample, built from the same rows as the table, as the board builds it.
function codeOf(shown) {
    const side = (values) => KEYS.map((key) => `      ${key}: "${values[key]}"`).join(",\n");
    return [
        "ctx.AddTheme({",
        `  id: "${shown.id}",`,
        `  name: "${shown.name}",`,
        "  light: {",
        "    palette: {",
        side(shown.light),
        "    }",
        "  },",
        "  dark: {",
        "    palette: {",
        side(shown.dark),
        "    }",
        "  }",
        "})",
    ].join("\n");
}

// The four columns' widths in a table `inner` wide, as the browser's table works them out. Each takes its
// share while every share is at least the column's least. Narrower than that, each wants its share or
// its least, whichever is more, and all give up the same part of what they want over their least, so the
// four still add up to the table. Narrower than the four leasts, each is its least and the table scrolls.
// Shares where the width is not known.
function columns(inner) {
    if (!(inner > 0) || COLUMNS.every((share, i) => (share * inner) / 100 >= COLUMN_MIN[i])) return COLUMNS.map((share) => `${share}%`);
    if (inner <= TABLE_MIN) return COLUMN_MIN.slice();
    const want = COLUMNS.map((share, i) => Math.max((share * inner) / 100, COLUMN_MIN[i]));
    const part = (inner - TABLE_MIN) / (want.reduce((sum, w) => sum + w, 0) - TABLE_MIN);
    return want.map((w, i) => COLUMN_MIN[i] + (w - COLUMN_MIN[i]) * part);
}

// One table cell, `w` wide. A rule under a row is its cells' bottom edge, as the board's `td` has it.
// What does not fit a cell is cut at its edge and never drawn over the next one.
function cell(index, w, rule, extra, kids) {
    const props = Object.assign({ direction: "row", align: "center", w, minW: 0, shrink: typeof w === "string", clip: true, pl: index === 0 ? 16 : 12, pr: index === 3 ? 16 : 12 }, extra);
    if (rule) {
        props.border = rule;
        props.borderSides = [0, 0, 1, 0];
    }
    return ui.frame(props, kids);
}

// `.th-c`: the swatch, the colour's name and its value. A colour the design has no name for shows its value alone.
// A name too long for its cell ends in an ellipsis, so the value after it stays in the cell.
function colour(value) {
    return ui.row({ gap: 8, align: "center", shrink: true, minW: 0 }, [
        ui.frame({ w: 16, h: 16, radius: 4, fill: value || kit.color("clear"), border: "border-base", borderWidth: 1, shrink: false }, []),
        NAMES[value] ? kit.text(NAMES[value], "webSmall", "text-strong", { noWrap: true, truncate: true, shrink: true, minW: 0 }) : null,
        kit.text(value, "webMonoSmall", "text-muted", { noWrap: true, shrink: false }),
    ]);
}

// `.tbl-wrap` and `.tbl`: the head row is 40 high, a row is 44 plus its rule, and the last row has no rule.
// The board collapses the table's borders, so each rule sits astride the line between two rows.
function table(shown, room) {
    // The table inside its card's 1 point border.
    const inner = room > 0 ? room - 2 : 0;
    const w = columns(inner);
    const head = ui.row({ key: "theme-head", w: "full", align: "stretch" }, WORDS.head.map((word, i) => cell(i, w[i], "border-base", { h: 40.5 }, [kit.text(word, "webTableHead", "text-muted", { noWrap: true })])));
    const rows = KEYS.map((key, n) => {
        const rule = n === KEYS.length - 1 ? null : "border-weak";
        return ui.row({ key: `theme-row-${key}`, w: "full", align: "stretch" }, [
            cell(0, w[0], rule, { py: 12 }, [kit.text(key, "webTableStrong", "text-strong", { noWrap: true })]),
            cell(1, w[1], rule, { py: 12 }, [kit.text(PAINTS[key], "webSmall", "text-strong", { wrap: true, shrink: true, minW: 0 })]),
            cell(2, w[2], rule, { py: 12 }, [colour(shown.light[key])]),
            cell(3, w[3], rule, { py: 12 }, [colour(shown.dark[key])]),
        ]);
    });
    // `overflow-x: auto`: the table scrolls sideways only where the column is too narrow for it. It then
    // takes the keyboard too, so the arrow keys can bring the last column into view.
    const narrow = inner > 0 && inner < TABLE_MIN;
    const props = { key: "theme-table", direction: "col", w: "full", radius: 14, fill: "bg-base", border: "border-weak", borderWidth: 1, clip: true, scrollX: narrow };
    if (narrow) Object.assign(props, { focusable: true, role: "group", label: WORDS.title });
    return ui.frame(props, [ui.col({ w: narrow ? TABLE_MIN : "full" }, [head].concat(rows))]);
}

// `pre.code`: the pine block, 16 in, with the browser's own 13 above and below a `pre`. Its lines never
// wrap: where one is wider than the block, the block scrolls sideways and takes the keyboard, as the table does.
function code(shown, room) {
    const value = codeOf(shown);
    const wide = Math.ceil(Math.max(...value.split("\n").map((line) => line.length)) * CODE_ADVANCE);
    const narrow = room > 0 && wide + 32 > room;
    return ui.frame({ key: "theme-code", role: "group", label: WORDS.code, direction: "col", w: "full", my: 13, pad: 16, radius: 10, fill: kit.color("pine"), clip: true, scrollX: narrow, focusable: narrow }, [
        kit.text(value, "webCode", CODE_INK, narrow ? { selectable: true, w: wide, shrink: false } : { selectable: true }),
    ]);
}

// `.kbd` on this board: the tinted Geist Mono chip in ink.
// A stand-in for `kit.kbd(value, { web: true })`, which draws the same chip in the muted green.
// A chip wider than `cap` ends in an ellipsis there, so the row's words keep their room.
function chip(value, cap) {
    const props = { direction: "row", align: "center", justify: "center", h: 20, px: 4, radius: 4, fill: kit.color("tint"), shrink: false };
    if (cap > 0) props.maxW = cap;
    return ui.frame(props, [kit.text(value, "webMonoSmall", "text-strong", { noWrap: true, truncate: true, shrink: true, minW: 0 })]);
}

// `.card.stack` with `.rows`: a row is at least 56 high with 12 above and below its words and a rule
// over it; the first has no rule and nothing above, the last nothing below.
// A stand-in: the kit has the card (`kit.webCard`) and no part for its rows.
function card(key, title, rows, room) {
    // Half the row, inside the card's border and its 20 of padding, is the most a chip takes.
    const cap = room > 0 ? (room - 42) / 2 : 0;
    return kit.webCard({ key, w: "full", gap: 12, role: "region", label: title }, [
        kit.text(title, "webRowTitle", "text-strong", { weight: 600, role: "heading", wrap: true }),
        ui.col({ w: "full" }, rows.map((row, n) => {
            const first = n === 0;
            const props = { key: `${key}-${n}`, direction: "row", align: "center", w: "full", gap: 12, minH: 56, pt: first ? 0 : 12, pb: n === rows.length - 1 ? 0 : 12 };
            if (!first) {
                props.border = "border-weak";
                props.borderSides = [1, 0, 0, 0];
            }
            return ui.frame(props, [
                // A word too long to break is cut at the words' own edge and never drawn over the chip.
                ui.col({ grow: 1, minW: 0, clip: true }, [
                    kit.text(row[0], "webRowTitle", "text-strong", { wrap: true }),
                    kit.text(row[1], "webRowSub", "text-muted", { wrap: true }),
                ]),
                row[2] ? chip(row[2], cap) : null,
            ]);
        })),
    ]);
}

// `.brand`: the flame, the wordmark and the product's name, one link. The board's link leads to the
// welcome page. Nothing leads to this page yet, so there is nowhere to go back to: a press says so.
function brand(view, camp) {
    const Toast = camp.ctx.GetService("Toast");
    return ui.frame({
        key: "theme-brand",
        role: "link",
        label: `${WORDS.brand} ${WORDS.product}`,
        direction: "row",
        align: "center",
        pr: 8,
        radius: 6,
        shrink: false,
        focusable: true,
        cursor: "pointer",
        onPress: view.Handler(() => Toast.Info(WORDS.notReady)),
    }, [
        kit.brand({ text: WORDS.brand }),
        kit.text(WORDS.product, "webSmallMedium", "text-muted", { noWrap: true }),
    ]);
}

function draw(view, screen, camp) {
    // The design parts start here, with the page, and not with every window: nothing opens the page yet.
    kit.init(camp.ctx);
    kit.begin(view);
    const shown = screen.forced ? BOARD : registered();
    const env = { Layout: camp.ctx.GetService("Layout"), I18n: camp.ctx.GetService("I18n"), App: camp.ctx.GetService("App") };
    // The window's size, when the layer is told it: the page is at least as tall as the window, and
    // the column is the window less 20 at each side, 1160 at most.
    const size = screen.props || {};
    const room = size.width > 0 ? Math.min(1160, size.width - 40) : 0;
    // The board's style sheet for a window 860 wide or less: a smaller title, and a header 12 in from the
    // top and 16 from the sides. Beside the window's own buttons the header keeps its height, so the
    // wordmark stays on their line.
    const small = size.width > 0 && size.width <= 860;
    // The window's own buttons by the side they are on: the page reads left to right in every language.
    const insets = parts.windowInsets(env);
    const start = insets.left;
    const edge = small ? 16 : 32;
    const page = { key: "theme-page", direction: "col", w: "full", fill: "bg-weak", shrink: false };
    if (size.height > 0) page.minH = size.height;
    return ui.frame({ key: "theme-scroll", dir: "ltr", direction: "col", w: "full", h: "full", scrollY: true }, [
        ui.frame(page, [
            // `.pub-nav`
            ui.row({ key: "theme-nav", w: "full", h: small && start === 0 ? 56 : 64, pl: start + edge, pr: insets.right + edge, align: "center", shrink: false }, [brand(view, camp)]),
            // `.pub-main` and `.wrap`
            ui.col({ key: "theme-main", w: "full", grow: 1, pt: 40, px: 20, pb: 64, align: "center", shrink: false }, [
                ui.col({ key: "theme-wrap", w: "full", maxW: 1160, gap: 32 }, [
                    ui.col({ w: "full" }, [
                        kit.text(WORDS.title, "displayTitle", "text-strong", small ? { role: "heading", wrap: true, size: 26, lineHeight: 32, tracking: -0.78 } : { role: "heading", wrap: true }),
                        kit.text(WORDS.lede, "webLede", "text-muted", { wrap: true, mt: 4, maxW: 512 }),
                    ]),
                    table(shown, room),
                    code(shown, room),
                    card("theme-adds", WORDS.adds, WORDS.addsRows, room),
                    card("theme-stays", WORDS.stays, WORDS.staysRows, room),
                ]),
            ]),
            // `.pub-foot`
            ui.row({ key: "theme-foot", w: "full", pad: 20, justify: "center", shrink: false }, [kit.text(WORDS.footer, "webFooter", "text-muted", { wrap: true, textAlign: "center", shrink: true, minW: 0 })]),
        ]),
    ]);
}

function install(camp) {
    if (!camp.forced || camp.forced.module !== "theme_page") return;
    const off = drift();
    if (off.length) console.warn(`theme page: ${off.length} of ${KEYS.length * 2} printed colours are not the registered theme's: ${off.map((d) => `${d.scheme} ${d.key} prints ${d.printed}, registered ${d.registered}`).join("; ")}`);
}

module.exports = { draw, install, registered, drift };

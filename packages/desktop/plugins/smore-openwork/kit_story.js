// The kit's story pages: every shared part in every variant with its name beside it (`kit`), and
// every text style (`kit-type`). Shown with `--openwork-screen kit` and `--openwork-screen kit-type`.
// Three more pages copy one region of a board at the board's own place, to score the parts against
// the design: `kit-bring-foot`, `kit-team-card` and `kit-plans-rows`.
//
// The five names are rows of the screen table (screens.js, module `kit_story`, sample `kit`), so
// each is a forced screen like any other: read-only, over the app at rest with set-up finished.
// Exports `install(camp)`, which adds the page's layer when one of the five was asked for, and
// `draw(view, screen, camp)`, which draws it.
//
// The last section of `kit` draws the parts that hold words from data with one very long name, each
// at its board width: nothing may leave its part.
//
// Everything here is sample content held in this window's memory. Pressing a part only records
// its name at the top of the page.

const ui = require("@opencode/ui");
const kit = require("./kit");
const kitIcons = require("./kit_icons");

const SAMPLE = "Camp keeps your team’s work in one place 0123456789";
// One name far longer than any part has room for, as a workspace, a person or a translation can be.
const LONG = "Bartholomew Featherstonehaugh-Cholmondeley the Third of Larkfield and Upper Larkfield";

function slug(name) {
    return `kit-${name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`;
}

// One named sample: the part in its own frame, then its name.
function cell(name, node, w) {
    return ui.row({ key: `cell-${slug(name)}`, gap: 10, align: "center" }, [
        ui.frame(w ? { key: `part-${slug(name)}`, direction: "row", w, shrink: false } : { key: `part-${slug(name)}`, direction: "row", shrink: false }, [node]),
        kit.text(name, "caption", "text-faint", { noWrap: true }),
    ]);
}

function section(title, cells) {
    return ui.col({ key: `section-${slug(title)}`, w: "full", gap: 12 }, [
        kit.text(title, "dialogTitle", "text-strong", { role: "heading" }),
        ui.row({ w: "full", wrap: true, gap: 20, align: "center" }, cells),
    ]);
}

function page(key, kids) {
    return ui.frame({ key, direction: "col", w: "full", h: "full", fill: "bg-base", scrollY: true, pad: 24, gap: 28 }, kids);
}

function partsPage(view, env) {
    const st = env.state;
    const on = (name, act) => view.Handler(() => {
        st.last = name;
        st.presses += 1;
        if (act) act();
        env.changed.Fire();
    });
    // A pressable sample: its key and its press handler come from its name.
    const P = (name, make, o, w) => cell(name, make(Object.assign({ key: slug(name), onPress: on(name) }, o)), w);
    const B = (name, o, w) => P(name, kit.button, Object.assign({ text: "Continue" }, o), w);

    return page("kit-story", [
        ui.col({ gap: 4 }, [
            kit.text("Camp design parts", "pageTitle", "text-strong", { role: "heading" }),
            kit.text(`Last pressed: ${st.last || "nothing yet"} · ${st.presses} presses`, "body", "text-muted", { key: "kit-last" }),
        ]),

        section("Buttons", [
            B("button neutral", {}),
            B("button primary", { variant: "primary", text: "Bring it over" }),
            B("button outline", { variant: "outline", text: "Add to team" }),
            B("button ghost", { variant: "ghost", text: "Back" }),
            B("button dark", { variant: "dark", text: "Added", icon: "check" }),
            B("button success", { variant: "success", text: "Connected", icon: "check" }),
            B("button small primary", { variant: "primary", size: "sm", text: "Next" }),
            B("button small ghost", { variant: "ghost", size: "sm", text: "Skip" }),
            B("button leading icon", { icon: "plus", text: "New session" }),
            B("button trailing icon", { variant: "outline", iconRight: "arrow-up-right", text: "Open" }),
            B("button full width", { variant: "primary", full: true }, 200),
            B("button disabled", { variant: "primary", disabled: true }),
            B("button busy", { busy: true, text: "Waiting for your browser" }),
            cell("button ghost on tip", ui.frame({ pad: 8, radius: 10, fill: kit.color("tipSurface") }, [kit.button({ key: slug("button ghost on tip"), variant: "ghost", size: "sm", onDark: true, text: "Skip", onPress: on("button ghost on tip") })])),
            P("top link", kit.topLink, { text: "S’more Cloud" }),
            P("web button go", kit.webButton, { text: "Continue" }),
            P("web button line", kit.webButton, { variant: "line", text: "Use a passkey" }),
            P("web button disabled", kit.webButton, { text: "Continue", disabled: true }),
            P("web link", kit.webLink, { text: "Use another way" }),
        ]),

        section("Icon buttons and small buttons", [
            P("icon button", kit.iconButton, { icon: "close", label: "Close" }),
            P("icon button 24", kit.iconButton, { icon: "plus", size: 24, label: "Add" }),
            P("icon button 24 on", kit.iconButton, { icon: "sliders", size: 24, on: true, label: "Filters" }),
            P("icon button send", kit.iconButton, { icon: "arrow-up", send: true, label: "Send" }),
            P("icon button close 20", kit.iconButton, { icon: "close-small", size: 20, label: "Close tab" }),
            P("icon button tree", kit.iconButton, { icon: "chevron-right", size: 24, tree: true, label: "Show" }),
            P("icon button tree open", kit.iconButton, { icon: "chevron-right", size: 24, tree: true, open: true, label: "Hide" }),
            P("icon button disabled", kit.iconButton, { icon: "mic", label: "Dictate", disabled: true }),
            P("review button", kit.reviewButton, { text: "Unified", icon: "list" }),
            P("review button on", kit.reviewButton, { text: "Split", icon: "board-columns", on: true }),
            P("hand button", kit.handButton, { text: "Scout", lead: kit.face({ name: "fox", size: 20 }) }),
            P("collapse button", kit.collapseButton, { text: "Done today", count: "3" }),
            P("collapse button open", kit.collapseButton, { text: "Done today", count: "3", open: true }),
        ]),

        section("Fields", [
            cell("field", kit.field({ key: slug("field"), label: "Name", placeholder: "Name your camp" }), 240),
            cell("field value", kit.field({ key: slug("field value"), label: "Name", value: "Larkfield" }), 240),
            cell("field live", kit.field({ key: slug("field live"), label: "Name", editor: env.editors.field, placeholder: "Type here" }), 240),
            cell("field mono", kit.field({ key: slug("field mono"), label: "Key", value: "sk-camp-0000", mono: true }), 240),
            cell("field disabled", kit.field({ key: slug("field disabled"), label: "Name, not ready", editor: env.editors.off, placeholder: "Not ready in this build", disabled: true }), 240),
            cell("search field", kit.searchField({ key: slug("search field"), label: "Search", placeholder: "Search" }), 240),
            P("select", kit.select, { text: "Every week" }),
            cell("text area", kit.textArea({ key: slug("text area"), label: "What they do", placeholder: "What should they do?" }), 320),
            cell("text area live", kit.textArea({ key: slug("text area live"), label: "What they do", editor: env.editors.area, placeholder: "What should they do?" }), 320),
            cell("text area disabled", kit.textArea({ key: slug("text area disabled"), label: "What they do, not ready", editor: env.editors.offArea, placeholder: "Not ready in this build", disabled: true }), 320),
            cell("web field", kit.webField({ key: slug("web field"), label: "Email", placeholder: "you@example.com", hint: "We send a code to this address" }), 320),
            cell("web field live", kit.webField({ key: slug("web field live"), label: "Email", editor: env.editors.web, placeholder: "you@example.com" }), 320),
            cell("web field disabled", kit.webField({ key: slug("web field disabled"), label: "Email, not ready", editor: env.editors.offWeb, placeholder: "Not ready in this build", disabled: true }), 320),
        ]),

        section("Tick boxes, radios and switches", [
            P("checkbox off", kit.checkbox, { label: "Projects", value: false }),
            P("checkbox on", kit.checkbox, { label: "Instructions", value: true }),
            P("checkbox mixed", kit.checkbox, { label: "Skills", value: "mixed" }),
            cell("checkbox live", kit.checkbox({ key: slug("checkbox live"), label: "Sessions", value: st.check, onPress: on("checkbox live", () => { st.check = st.check === false ? true : st.check === true ? "mixed" : false; }) })),
            P("radio off", kit.radio, { label: "Pro", on: false }),
            P("radio on", kit.radio, { label: "Pro Plus", on: true }),
            P("pick checkbox", kit.pick, { title: "Keep a local archive", value: true }),
            P("pick radio two lines", kit.pick, { kind: "radio", title: "Pro Plus", sub: "75,000 credits a month, kept for 2 months", value: true, center: true }),
            P("pick strong", kit.pick, { kind: "radio", title: "A new folder", value: false, strong: true }),
            cell("to-do box", kit.todoBox(false)),
            cell("to-do box done", kit.todoBox(true)),
            P("switch off", kit.toggle, { label: "Start at login", on: false }),
            P("switch on", kit.toggle, { label: "Show the team", on: true }),
            cell("switch live", kit.toggle({ key: slug("switch live"), label: "Sample switch", on: st.toggle, onPress: on("switch live", () => { st.toggle = !st.toggle; }) })),
            P("switch disabled", kit.toggle, { label: "Not ready in this build", on: false, disabled: true }),
        ]),

        section("Segments, tabs, badges, chips and dots", [
            cell("segmented", kit.segmented({ key: slug("segmented"), label: "View", value: st.seg, items: [{ id: "list", text: "List" }, { id: "board", text: "Board" }], onPress: (id) => on(`segmented ${id}`, () => { st.seg = id; }) })),
            cell("segmented icons", kit.segmented({ key: slug("segmented icons"), label: "Layout", value: "board", items: [{ id: "list", text: "List", icon: "list" }, { id: "board", text: "Board", icon: "board-columns" }], onPress: (id) => on(`segmented icons ${id}`) })),
            cell("tabs", kit.tabs({ key: slug("tabs"), label: "Pane", value: st.tab, items: [{ id: "review", text: "Review", icon: "eye" }, { id: "files", text: "Files", icon: "folder" }, { id: "terminal", text: "Terminal", icon: "terminal" }], onPress: (id) => on(`tabs ${id}`, () => { st.tab = id; }) })),
            cell("tabs pill", kit.tabs({ key: slug("tabs pill"), label: "Kind", pill: true, value: "all", items: [{ id: "all", text: "All" }, { id: "mine", text: "Mine" }], onPress: (id) => on(`tabs pill ${id}`) })),
            cell("badge", kit.badge("1 of 2")),
            cell("badge success", kit.badge("Connected", "success")),
            cell("badge warn", kit.badge("Needs a key", "warn")),
            cell("badge wait", kit.badge("Waiting", "wait")),
            P("chip", kit.chip, { text: "Camp" }),
            P("chip icon", kit.chip, { text: "main", icon: "folder", detail: "/" }),
            P("chip open", kit.chip, { text: "Scout", open: true }),
            P("team chip", kit.teamChip, { text: "Email" }),
            P("team chip on", kit.teamChip, { text: "Calendar", on: true }),
            cell("dot", kit.dot()),
            cell("dot warn", kit.dot("warn")),
            cell("dot good", kit.dot("good")),
            cell("spinner", kit.spinner({ label: "Working" })),
            cell("spinner thin", kit.spinner({ thin: true, label: "Working" })),
            cell("count", ui.row({ align: "center" }, [kit.text("Sessions", "bodyMedium", "text-muted"), kit.count("12")])),
        ]),

        section("Tiles, faces, marks and keys", [
            cell("tile", kit.tile({ text: "L" })),
            cell("tile large", kit.tile({ text: "L", size: "l" })),
            cell("tile sub", kit.tile({ text: "L", size: "sub" })),
            cell("tile own", kit.tile({ own: true })),
            cell("tile own large mark", kit.tile({ own: true, size: "l", mark: "claude" })),
            cell("tile lead", kit.tile({ text: "S", lead: true })),
            cell("tile dim", kit.tile({ text: "L", dim: true })),
            cell("workspace badge", kit.workspaceBadge("LF")),
            cell("faces", ui.row({ gap: 8, align: "center" }, [20, 24, 28, 32, 36, 40, 56].map((size, i) => kit.face({ key: `kit-face-${size}`, name: kitIcons.FACES[i % kitIcons.FACES.length], size })))),
            cell("face 96", kit.face({ key: "kit-face-96", name: "owl", size: 96 })),
            cell("blank face", kit.blankFace()),
            cell("marks 16", ui.row({ gap: 8, align: "center" }, kitIcons.MARKS.map((name) => kit.mark(name, 16)))),
            cell("mark 22", kit.mark("claude", 22)),
            cell("mark 14", kit.mark("openai", 14)),
            cell("flame", ui.row({ gap: 8, align: "end" }, [kit.flame(12, 16), kit.flame(14, 18), kit.flame(17, 22)])),
            cell("brand", kit.brand({ key: "kit-brand" })),
            cell("kbd", kit.kbd("⌘")),
            cell("keys", kit.keys(["⌘", "K"])),
            cell("keys tight", kit.keys(["⌘", "⇧", "P"], { tight: true })),
            cell("kbd web", kit.kbd("Enter", { web: true })),
        ]),

        section("Line icons", [
            ui.row({ key: "kit-line-icons", w: "full", wrap: true, gap: 14 }, kitIcons.LINE.map((name) => ui.row({ key: `icon-${name}`, gap: 6, align: "center" }, [kit.icon(name, 16, "icon-weak"), kit.text(name, "caption", "text-faint")]))),
        ]),

        section("Cards, lists and sections", [
            cell("team card", kit.teamCard({ key: slug("team card"), face: "owl", name: "Hoot", role: "Planner", about: "Plans the week and keeps the list in order", w: 184, h: 182, action: { key: slug("team card add"), text: "Add to team", onPress: on("team card add") } })),
            cell("team card on", kit.teamCard({ key: slug("team card on"), face: "fox", name: "Scout", role: "Assistant", about: "Handles your email, calendar and Gmail work", on: true, w: 184, h: 182, action: { key: slug("team card added"), text: "Added", icon: "check", onPress: on("team card added") } })),
            cell("list", kit.list({ key: slug("list") }, [
                kit.row({ key: "kit-row-1", first: true }, [kit.tile({ text: "L", size: "l" }), kit.rowMain("Larkfield", "Pro Plus, 4 people"), kit.badge("Current", "success")]),
                kit.row({ key: "kit-row-2", label: "Open the plan", onPress: on("list row") }, [kit.tile({ own: true, size: "l" }), kit.rowMain("S’more credits", "61,200 left this month"), kit.icon("chevron-right", 16, "icon-weak")]),
                kit.row({ key: "kit-row-3", fact: true }, [kit.text("Renews", "body", "text-muted", { grow: 1 }), kit.text("3 January", "bodyTabular", "text-strong")]),
            ]), 380),
            cell("section", kit.section({ key: slug("section"), title: "Team", count: "3", action: kit.button({ key: slug("section action"), variant: "ghost", size: "sm", text: "Manage", onPress: on("section action") }) }, [kit.list({}, [kit.row({ first: true }, [kit.rowMain("Scout", "Assistant")])])]), 300),
            cell("empty", kit.list({}, [kit.empty("No sessions yet", "Start one from the sidebar")]), 260),
            cell("card saved", kit.card({ kind: "saved" }, [kit.text("Saved to Camp", "bodyMedium", "text-strong"), kit.text("14 projects and 3 instruction files", "body", "text-muted")])),
            cell("card tool", kit.card({ kind: "tool", w: 280 }, [kit.tile({ own: true, size: "l", mark: "key" }), kit.rowMain("Gmail", "Read and send mail"), kit.toggle({ key: slug("card tool switch"), label: "Gmail", on: true, onPress: on("card tool switch") })])),
            cell("card option", kit.card({ kind: "option", main: true, w: 240 }, [kit.text("Use Camp’s models", "bodyMedium", "text-strong"), kit.text("Nothing to set up", "body", "text-muted")])),
            cell("board column", kit.column({ w: 220 }, [kit.text("Doing", "bodyMedium", "text-muted"), kit.card({ kind: "board" }, [kit.text("Draft the launch note", "bodyMedium", "text-strong"), ui.row({ minH: 28, gap: 8, align: "center" }, [kit.face({ name: "deer", size: 20 }), kit.text("Fern", "body", "text-muted")])])])),
            cell("card header", kit.card({ w: 300 }, [kit.cardHeader({}, [kit.text("Changes", "bodyMedium", "text-strong"), kit.text("3 files", "body", "text-muted", { grow: 1 })]), ui.frame({ h: 24 }, [])])),
            P("platform tile", kit.platformTile, { text: "Claude", mark: "claude", w: 120 }),
            P("platform tile on", kit.platformTile, { text: "S’more", lead: kit.flame(17, 22), on: true, w: 120 }),
            P("platform tile row", kit.platformTile, { text: "Ollama", mark: "ollama", row: true, w: 160 }),
            cell("note", kit.note({ w: 260 }, [kit.text("How it works", "bodyMedium", "text-strong"), kit.text("Camp copies, it never moves", "body", "text-muted")])),
            cell("code", kit.code("camp start --team")),
            cell("command", kit.command("/setup")),
            cell("speech", ui.frame({ pb: 8 }, [kit.speech({ key: slug("speech"), text: "I can take that" })])),
            cell("plate", kit.plate({ key: slug("plate"), w: 280 }, [kit.text("Welcome to S’more Camp", "aboutTitle", "text-strong"), kit.text("Your team is ready", "body", "text-muted")])),
            cell("web card", kit.webCard({ w: 240 }, [kit.text("Workspace", "webRowTitle", "text-strong"), kit.text("Larkfield", "webRowSub", "text-muted")])),
        ]),

        section("Dialogs, menus, tips and toasts", [
            cell("dialog small", kit.dialog({ key: slug("dialog small") }, [
                kit.dialogHeader({ title: "Choose a plan", description: "For Larkfield, billed each month", closeKey: slug("dialog small close"), onClose: on("dialog small close") }),
                kit.dialogBody({}, [kit.list({ inDialog: true }, [kit.row({ first: true }, [kit.pick({ key: slug("dialog small pick"), kind: "radio", title: "Pro", sub: "20,000 credits a month", value: true, center: true, grow: 1, onPress: on("dialog small pick") }), kit.text("$18 a month", "bodyMedium", "text-strong")])])]),
                kit.dialogFooter({ small: true }, [kit.text("Paid on Stripe", "body", "text-muted")], [kit.button({ key: slug("dialog small go"), variant: "primary", text: "Continue to Stripe", onPress: on("dialog small go") })]),
            ]), 480),
            cell("dialog large", kit.dialog({ key: slug("dialog large"), large: true }, [
                kit.dialogHeader({ title: "Bring your set-up over", count: "1 of 2", description: "Found in Claude Code, ChatGPT/Codex and Cursor", closeKey: slug("dialog large close"), onClose: on("dialog large close") }),
                kit.dialogBody({}, [kit.progress({ value: 0.4, label: "Copying" })]),
                kit.dialogFooter({}, [kit.button({ key: slug("dialog large back"), variant: "ghost", text: "Back", onPress: on("dialog large back") })], [kit.button({ key: slug("dialog large go"), variant: "primary", text: "Bring it over", onPress: on("dialog large go") })]),
            ]), 680),
            cell("menu", kit.menu({ key: slug("menu") }, [
                kit.menuTitle("Workspace"),
                kit.menuRow({ key: slug("menu row"), text: "Settings", icon: "gear", onPress: on("menu row") }),
                kit.menuRow({ key: slug("menu row on"), text: "Larkfield", lead: kit.tile({ text: "L" }), on: true, onPress: on("menu row on") }),
                kit.menuRow({ key: slug("menu row two"), text: "Scout", sub: "Assistant", lead: kit.face({ name: "fox", size: 20 }), onPress: on("menu row two") }),
                kit.menuSeparator(),
                kit.menuRow({ key: slug("menu row more"), text: "More models", more: true, onPress: on("menu row more") }),
                kit.menuRow({ key: slug("menu row disabled"), text: "Not ready in this build", disabled: true }),
            ])),
            cell("popover", kit.popover({ key: slug("popover"), w: 260 }, [kit.popoverRow("Layout", kit.segmented({ key: slug("popover segmented"), label: "Layout", value: "split", items: [{ id: "unified", text: "Unified" }, { id: "split", text: "Split" }], onPress: (id) => on(`popover segmented ${id}`) })), kit.popoverRow("Keys", kit.keys(["⌘", "K"], { tight: true }))])),
            cell("toast", kit.toast({ key: slug("toast"), title: "Bringing your set-up over", count: "6 of 14", value: 0.43 })),
            cell("progress", kit.progress({ key: slug("progress"), value: 0.4, label: "Copying" }), 200),
            cell("progress 96", kit.progress({ key: slug("progress 96"), value: 0.75, w: 96, label: "Copying" })),
            cell("step bars", kit.stepBars({ key: slug("step bars"), title: "Your details", step: "2 of 4", count: 4, at: 2, onPress: (n) => on(`step bars ${n}`) }), 320),
        ].concat(["top", "bottom", "bottom-end", "left", "right"].map((arrow) =>
            cell(`tip ${arrow}`, ui.frame({ pad: 10 }, [kit.tip({ key: slug(`tip ${arrow}`), arrow, title: "Meet your team", body: "Each member takes one kind of work off your hands", step: "1 of 3", actions: [
                kit.button({ key: slug(`tip ${arrow} skip`), variant: "ghost", size: "sm", onDark: true, text: "Skip", onPress: on(`tip ${arrow} skip`) }),
                kit.button({ key: slug(`tip ${arrow} next`), variant: "primary", size: "sm", text: "Next", onPress: on(`tip ${arrow} next`) }),
            ] })]))))),

        section("Sidebar", [
            cell("sidebar", ui.col({ key: slug("sidebar"), w: 256, gap: 2 }, [
                kit.navRow({ key: slug("nav row"), text: "New session", icon: "pencil-line", shortcut: "⌘N", onPress: on("nav row") }),
                kit.navRow({ key: slug("nav row on"), text: "Search", icon: "search", on: true, onPress: on("nav row on") }),
                kit.teamBlock({ key: slug("team block"), title: "Team", onAdd: on("team block add"), members: [
                    { key: slug("team scout"), name: "Scout", face: "fox", onPress: on("team scout") },
                    { key: slug("team hoot"), name: "Hoot", face: "owl", on: true, onPress: on("team hoot") },
                ] }),
                kit.groupHeading("Today"),
                kit.navRow({ key: slug("nav row child"), text: "Draft the launch note", child: true, onPress: on("nav row child") }),
            ])),
        ]),

        section("Long words", [
            B("long button full width", { variant: "primary", full: true, text: LONG }, 184),
            P("long web button", kit.webButton, { text: LONG, full: true }, 240),
            cell("long button in a row", ui.row({ w: "full", gap: 8 }, [kit.button({ key: slug("long button in a row"), variant: "outline", text: LONG, shrink: true, onPress: on("long button in a row") }), kit.button({ key: slug("long button beside"), variant: "primary", text: "Continue", onPress: on("long button beside") })]), 240),
            cell("long segmented", kit.segmented({ key: slug("long segmented"), label: "View", value: "a", w: 240, items: [{ id: "a", text: LONG }, { id: "b", text: LONG }], onPress: (id) => on(`long segmented ${id}`) })),
            cell("long tabs", kit.tabs({ key: slug("long tabs"), label: "Views", value: "a", w: 240, items: [{ id: "a", text: LONG, icon: "board-columns" }, { id: "b", text: LONG }], onPress: (id) => on(`long tabs ${id}`) })),
            P("long team chip", kit.teamChip, { text: LONG, w: 160 }),
            P("long review button", kit.reviewButton, { text: LONG, w: 160 }),
            P("long collapse button", kit.collapseButton, { text: LONG, count: "3", w: 160 }),
            P("long chip with detail", kit.chip, { text: LONG, detail: LONG, w: 200 }),
            P("long select", kit.select, { text: LONG, w: 160 }),
            P("long chip", kit.chip, { text: LONG, w: 160 }),
            cell("long field", kit.field({ key: slug("long field"), label: "Name", value: LONG }), 240),
            cell("long web field", kit.webField({ key: slug("long web field"), label: LONG, value: LONG, hint: LONG }), 240),
            P("long pick", kit.pick, { kind: "radio", title: LONG, sub: LONG, value: true, w: 280 }),
            cell("long team card", kit.teamCard({ key: slug("long team card"), face: "deer", name: LONG, role: LONG, about: `${LONG} ${LONG}`, w: 184, h: 182, action: { key: slug("long team card add"), text: LONG, onPress: on("long team card add") } })),
            cell("long team card free height", kit.teamCard({ key: slug("long team card free height"), face: "raccoon", name: LONG, role: LONG, about: LONG, w: 184, action: { key: slug("long team card free add"), text: "Add to team", onPress: on("long team card free add") } })),
            P("long platform tile", kit.platformTile, { text: LONG, mark: "openrouter", w: 120 }),
            P("long platform tile row", kit.platformTile, { text: LONG, mark: "ollama", row: true, w: 160 }),
            cell("long list", kit.list({ key: slug("long list") }, [
                kit.row({ key: "kit-long-row-1", first: true }, [kit.tile({ text: "B", size: "l" }), kit.rowMain(LONG, LONG), kit.badge("Current", "success")]),
                kit.row({ key: "kit-long-row-2" }, [kit.pick({ key: slug("long list pick"), kind: "radio", title: LONG, sub: LONG, value: false, center: true, grow: 1, onPress: on("long list pick") }), kit.text("$18 a month", "bodyMedium", "text-strong", { noWrap: true })]),
            ]), 380),
            cell("long section", kit.section({ key: slug("long section"), title: LONG, count: "3", action: kit.button({ key: slug("long section action"), variant: "ghost", size: "sm", text: "Manage", onPress: on("long section action") }) }, [kit.list({}, [kit.empty(LONG, LONG)])]), 300),
            cell("long dialog header", kit.dialog({ key: slug("long dialog") }, [
                kit.dialogHeader({ key: slug("long dialog header"), title: LONG, count: "1 of 2", description: `${LONG} ${LONG}`, onClose: on("long dialog close") }),
            ]), 480),
            cell("long menu", kit.menu({ key: slug("long menu") }, [
                kit.menuTitle(LONG),
                kit.menuRow({ key: slug("long menu row"), text: LONG, icon: "gear", detail: LONG, onPress: on("long menu row") }),
                kit.menuRow({ key: slug("long menu row two"), text: LONG, sub: LONG, lead: kit.face({ name: "bird", size: 20 }), onPress: on("long menu row two") }),
            ])),
            cell("long toast", kit.toast({ key: slug("long toast"), title: LONG, count: LONG, value: 0.5 })),
            cell("long tip", ui.frame({ pad: 10 }, [kit.tip({ key: slug("long tip"), arrow: "left", title: LONG, body: LONG, step: LONG, actions: [kit.button({ key: slug("long tip next"), variant: "primary", size: "sm", text: "Next", onPress: on("long tip next") })] })])),
            cell("long step bars", kit.stepBars({ key: slug("long step bars"), title: LONG, step: LONG, count: 3, at: 1, onPress: (n) => on(`long step bars ${n}`) }), 320),
            cell("long sidebar", ui.col({ key: slug("long sidebar"), w: 256, gap: 2 }, [
                kit.navRow({ key: slug("long nav row"), text: LONG, icon: "pencil-line", shortcut: LONG, onPress: on("long nav row") }),
                kit.teamBlock({ key: slug("long team block"), title: LONG, onAdd: on("long team block add"), members: [{ key: slug("long team member"), name: LONG, face: "beaver", onPress: on("long team member") }] }),
                kit.groupHeading(LONG),
            ])),
            cell("long speech", ui.frame({ pb: 6 }, [kit.speech({ key: slug("long speech"), text: LONG, w: 200 })])),
            cell("long code", kit.code(`camp start --team "${LONG}"`), 300),
        ]),
    ]);
}

function typePage() {
    return page("kit-type-story", [
        kit.text("Camp text styles", "pageTitle", "text-strong", { role: "heading" }),
        ui.col({ w: "full", gap: 10 }, Object.keys(kit.TYPE).map((name) => {
            const s = kit.TYPE[name];
            const spec = `${name} · ${s[3] || "Inter"} ${s[0]}/${s[1]} ${s[2]}${s[4] ? ` · spacing ${s[4]}` : ""}${s[5] ? " · tabular" : ""}`;
            return ui.row({ key: `type-${name}`, w: "full", gap: 16, align: "center" }, [
                ui.frame({ w: 250, shrink: false }, [kit.text(spec, "caption", "text-faint", { wrap: true })]),
                ui.frame({ grow: 1, minW: 0 }, [kit.text(SAMPLE, name, "text-strong", { key: `sample-${name}`, wrap: true })]),
            ]);
        })),
    ]);
}

// --- board regions, at the board's own place -------------------------------------------------

function nothing(view) {
    return view.Handler(() => {});
}

// DesktopBring: the footer of the large set-up dialog, at [380, 745, 680, 57].
function bringFoot(view) {
    return ui.frame({ key: "kit-bring-foot", direction: "box", w: "full", h: "full", fill: "bg-weak" }, [
        kit.dialog({ large: true, h: 704, pin: { left: 380, top: 98 }, label: "Bring your set-up over" }, [
            ui.spacer({ grow: 1 }),
            kit.dialogFooter({}, [
                kit.button({ key: "kit-bring-back", variant: "ghost", text: "Back", onPress: nothing(view) }),
                kit.button({ key: "kit-bring-fresh", variant: "ghost", text: "Start fresh", onPress: nothing(view) }),
            ], [kit.button({ key: "kit-bring-go", variant: "primary", text: "Bring it over", onPress: nothing(view) })]),
        ]),
    ]);
}

// DesktopAddMember: the first team card, at [372, 599.58, 184, 182].
function teamCard(view) {
    return ui.frame({ key: "kit-team-card", direction: "box", w: "full", h: "full", fill: "bg-base" }, [
        ui.frame({ pin: { left: 372, top: 599.58 } }, [
            kit.teamCard({ key: "kit-card-scout", face: "fox", name: "Scout", role: "Assistant", about: "Handles your email, calendar and Gmail work", on: true, w: 184, h: 182, action: { key: "kit-card-scout-added", text: "Added", icon: "check", onPress: nothing(view) } }),
        ]),
    ]);
}

// DesktopPlans: the plan rows of the small dialog, list at [496, 325.5, 448, 261], over the
// settings page's own boxes so the region holds what the board holds.
function plansRows(view) {
    const plans = [
        ["Pay as you go", "Buy credits when you need them", "No monthly charge", false],
        ["Pro", "20,000 credits a month", "$18 a month", false],
        ["Pro Plus", "75,000 credits a month, kept for 2 months", "$68 a month", true],
        ["Max", "225,000 credits a month, kept for 3 months", "$200 a month", false],
    ];
    // No cover of its own: the window is already the page colour, and the pane below hides the shell.
    return ui.frame({ key: "kit-plans-rows", direction: "box", w: "full", h: "full" }, [
        ui.frame({ pin: { left: 8, top: 44 }, w: 1424, h: 848, radius: 10, fill: "bg-base", border: "border-weak", borderWidth: 1 }, []),
        ui.frame({ pin: { left: 321, top: 291 }, w: 764 }, [kit.list({}, [kit.row({ first: true }, [ui.frame({ h: 40 }, [])])])]),
        ui.frame({ pin: { left: 321, top: 401 }, w: 764 }, [kit.list({}, [kit.row({ first: true }, [ui.frame({ h: 40 }, [])]), kit.row({}, [ui.frame({ h: 40 }, [])])])]),
        kit.scrim({ pin: { left: 0, top: 0 } }, [
            kit.dialog({ label: "Choose a plan" }, [
                kit.dialogHeader({ title: "Choose a plan", description: "For Larkfield, billed each month", closeKey: "kit-plans-close", onClose: nothing(view) }),
                kit.dialogBody({}, [
                    kit.list({ inDialog: true }, plans.map((p, i) => kit.row({ key: `kit-plan-${i}`, first: i === 0 }, [
                        kit.pick({ key: `kit-plan-pick-${i}`, kind: "radio", title: p[0], sub: p[1], value: p[3], center: true, grow: 1, onPress: nothing(view) }),
                        kit.text(p[2], "bodyMedium", "text-strong", { noWrap: true }),
                    ]))),
                ]),
                kit.dialogFooter({ small: true }, [kit.text("Paid on Stripe", "body", "text-muted")], [kit.button({ key: "kit-plans-go", variant: "primary", text: "Continue to Stripe", onPress: nothing(view) })]),
            ]),
        ]),
    ]);
}

const PAGES = {
    kit: partsPage,
    "kit-type": typePage,
    "kit-bring-foot": bringFoot,
    "kit-team-card": teamCard,
    "kit-plans-rows": plansRows,
};

// What the page's parts remember while the window is open: the last press, the switches and the
// typed text. Made by `install`, null on every run that did not ask for a story page.
let env = null;

function draw(view, screen, _camp) {
    if (!env || !screen.forced || !Object.prototype.hasOwnProperty.call(PAGES, screen.name)) return null;
    env.changed.Version();
    kit.begin(view);
    return PAGES[screen.name](view, env);
}

// The story page covers the window from a layer of its own, above the app at rest.
function install(camp) {
    const row = camp.forced;
    if (!row || row.module !== "kit_story") return;
    const ctx = camp.ctx;
    kit.init(ctx);
    env = {
        changed: ctx.CreateSignal(),
        state: { last: "", presses: 0, toggle: false, check: false, seg: "list", tab: "review" },
        editors: { field: ctx.CreateEditor(""), area: ctx.CreateEditor(""), web: ctx.CreateEditor(""), off: ctx.CreateEditor(""), offArea: ctx.CreateEditor(""), offWeb: ctx.CreateEditor("") },
    };
    ctx.AddSlot({
        id: "kit-story",
        at: "window.overlay",
        order: 9,
        render: (view, props) => draw(view, { name: row.name, row, hook: "overlay", props: props || null, forced: true, today: null }, camp),
    });
}

module.exports = { draw, install };

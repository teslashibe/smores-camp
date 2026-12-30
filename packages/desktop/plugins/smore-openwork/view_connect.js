// Set-up, connecting one platform by signing in: boards DesktopConnectAnti, DesktopConnectGpt,
// DesktopConnectClaude, DesktopConnectClaudeWeb and DesktopConnectAli.
// Exports `draw(view, screen, camp)`: everything inside the set-up dialog (`screen.hook` is "setup"),
// and the one body layout `view_connect_keys.js` draws its five boards with (`dialog`, `top`, `line`,
// `field`, `say`, `save`, `openSite`).
// `install(camp)` registers one command per platform that opens its dialog outside set-up
// (`connect-anti` .. `connect-free`) and one that disconnects it (`disconnect-` and the same name).
// From `camp` (init.js lists all of it where `shared` is built): `state` (step, prov, setupFrom,
// claudeAuth, scan, region, oauthUrl, connectBusy, connectError, localStatus), `flow`, `editors`,
// `actions.connect`, `actions.setup.dismiss`, `actions.bring.rescan`, `scan.ensure`, `models.refresh`,
// `readOnboarding`, `updateOnboarding`, `changed` and `text.thisComputer`.

const ui = require("@opencode/ui");
const kit = require("./kit");
const data = require("./connect_data");
const providers = require("./providers");
const config = require("./config");

const P = data.PLATFORMS;
const t = data.t;

// What these dialogs keep for one window: the plain line under the list, which free group is open,
// the check of a local server (`view_connect_keys.js` owns that value), whether a save is under
// way, and where a command-opened dialog stands (`stand` below owns that value).
const IDLE = { at: "idle" };
const windows = new WeakMap();
function mine(camp) {
    if (!windows.has(camp)) windows.set(camp, { sig: "", note: "", local: null, asked: "", open: { camp: true, or: false }, working: false, stand: IDLE });
    return windows.get(camp);
}

function service(camp, name) {
    return camp.ctx.GetService(name);
}

// One plain line under the list, such as what a control answers when this build has nothing behind it.
function say(camp, words) {
    mine(camp).note = words || "";
    camp.state.connectError = "";
    camp.actions.bump();
}

// The dialog's own close button: what closing set-up does today, then the dialog goes.
function close(camp) {
    camp.actions.setup.dismiss();
    stand(camp, { type: "dismissed" });
    service(camp, "Dialog").Close();
}

// Back, and Done on the free models: stops a sign-in that is waiting and goes to the platforms
// step. A dialog a command opened closes there instead (see `install`).
function back(camp) {
    mine(camp).note = "";
    camp.actions.connect.back();
}

// One piece of work at a time: a second Enter or press while a save or a look for models is
// under way starts nothing, so one key is saved once.
async function once(camp, work) {
    const st = mine(camp);
    if (st.working || camp.state.connectBusy) return;
    st.working = true;
    st.note = "";
    try {
        await work();
    } finally {
        st.working = false;
        camp.actions.bump();
    }
}

/** A save or a look for models is under way: the main button shows it and takes no press. */
function busy(camp) {
    return Boolean(camp.state.connectBusy || mine(camp).working);
}

// The main button of a platform that takes a key, a local server or Claude Code.
function save(camp) {
    return once(camp, () => camp.actions.connect.save());
}

function openSite(camp, url) {
    service(camp, "System").OpenExternal(url);
}

function sample(screen) {
    return screen.forced ? data.SAMPLES[screen.name] || {} : {};
}

// ---------------------------------------------------------------------------------------------
// The body layout all ten boards share

/** The first row of a list: the platform's mark in a 28 tile, its name over one line, then `right`. `oneLine` ends words that do not fit in an ellipsis, for a line that holds what someone typed. */
function top(o) {
    return kit.row({ key: o.key, first: true, wrap: true }, [
        kit.tile({ size: "l", own: true, mark: o.mark }),
        ui.col({ grow: 1, shrink: true, minW: 120 }, [kit.rowMain(o.title, o.sub, o.oneLine ? { truncate: true } : undefined)]),
    ].concat(o.right || []));
}

/** Any later row: a title over one line, then `right`. */
function line(key, title, sub, right) {
    return kit.row({ key, wrap: true }, [
        ui.col({ grow: 1, shrink: true, minW: 120 }, [kit.rowMain(title, sub)]),
    ].concat(right || []));
}

/**
 * A field at a row's right end, up to 331 wide and shrinking gracefully down to 160 before wrapping.
 * A forced screen draws the board's words in the box and takes no typing; a live window draws the editor.
 */
function field(screen, o) {
    const inner = screen.forced
        ? kit.field({ key: o.key, label: o.label, value: o.editor.Text(), placeholder: o.placeholder, w: "full" })
        : o.secret
            ? secretField(o)
            : kit.field({ key: o.key, label: o.label, editor: o.editor, placeholder: o.placeholder, w: "full", onSubmit: o.onSubmit });
    return ui.frame({ direction: "row", grow: 2, shrink: true, minW: 160, maxW: 331 }, [inner]);
}

// STAND-IN (connect): `kit.field` cannot hide what is typed: it draws the host's bare field, and
// the bare field does not take `secure`. A key must not show, so a live key field is the host's
// own field, the only one that hides its text. It goes when `kit.field` takes `secure: true`.
function secretField(o) {
    return ui.field({ key: o.key, label: o.label, editor: o.editor, placeholder: o.placeholder || "", secure: true, w: "full", grow: 1, shrink: true, minW: 0, onSubmit: o.onSubmit });
}

/**
 * One connect dialog. `build()` answers `{ key, description, rows, main, note }`: the list's rows,
 * the footer's main button (the options of `kit.button`) and, when the board's state has one, the
 * plain line under the list. The header, that line, Back and the footer are the same on every board.
 */
function dialog(view, screen, camp, build) {
    kit.begin(view);
    const st = mine(camp);
    const sig = `${camp.state.step}:${camp.state.prov}`;
    if (st.sig !== sig) {
        st.sig = sig;
        st.note = "";
    }
    stand(camp, { type: "drawn", step: camp.state.step, prov: camp.state.prov });
    const e = camp.editors;
    const version = [screen.name, sig, camp.changed.Version(), e.connectKey.Version(), e.localAddr.Version(), e.ownName.Version(), e.ownUrl.Version(), e.ownKey.Version(), view.dark ? 1 : 0].join(":");
    return view.Memo("connect-dialog", version, () => {
        const spec = build();
        const wrong = camp.state.connectError;
        // The line under the list: what the server answered, else what the board's state has to
        // say (`spec.note`), else what the last pressed control answered.
        const said = spec.note || st.note;
        const under = wrong
            ? kit.text(wrong, "body", "status-danger", { key: "connect-error", role: "alert", wrap: true })
            : said ? kit.text(said, "body", "text-muted", { key: "connect-note", role: "status", wrap: true }) : null;
        return ui.col({ w: "full", h: "full" }, [
            kit.dialogHeader({
                key: "connect-header",
                title: t(data.COMMON.title),
                count: t(data.COMMON.count),
                description: spec.description,
                closeKey: "connect-close",
                onClose: camp.actions.setup.canDismiss() ? view.Handler(() => close(camp)) : undefined,
            }),
            kit.dialogBody({ key: `connect-body-${spec.key}`, grow: 1, shrink: true, minH: 0, scrollY: true }, [kit.list({ key: `connect-list-${spec.key}` }, spec.rows), under]),
            kit.dialogFooter({ key: "connect-footer" }, [kit.button({ key: "connect-back", text: t(data.COMMON.back), variant: "ghost", onPress: view.Handler(() => back(camp)) })], spec.main ? [kit.button(spec.main)] : []),
        ]);
    });
}

// ---------------------------------------------------------------------------------------------
// Antigravity and ChatGPT: a sign-in in the browser

function paste(camp) {
    if (!camp.flow.canPaste()) return say(camp, t(data.NOT_READY.paste));
    mine(camp).note = "";
    camp.actions.connect.submitCode();
}

// Signed in and no models came: looks for them once more, with the sign-in kept.
function lookAgain(camp, key) {
    return once(camp, () => {
        camp.state.connectError = "";
        camp.actions.bump();
        return camp.actions.connect.confirm(key);
    });
}

function browser(view, screen, camp, key) {
    const p = P[key];
    const w = data.BROWSER;
    const held = sample(screen);
    const phase = held.waiting ? "waiting" : camp.flow.oauth().phase;
    const link = Boolean(held.link || camp.state.oauthUrl);
    const waiting = phase === "starting" || phase === "waiting";
    // The sign-in went through. Its models are being looked for, or none came: that is not a failed
    // sign-in, so it keeps the sign-in and offers to look again.
    const checking = phase === "complete" && !camp.state.connectError;
    const noModels = phase === "complete" && !checking;
    const again = view.Handler(() => {
        // A forced screen starts no sign-in.
        if (screen.forced) return;
        mine(camp).note = "";
        camp.actions.connect.browser(key);
    });
    const rows = [
        top({ key: "connect-top", mark: p.mark, title: t(p.title), sub: t(p.sub), right: [kit.badge(t(waiting ? w.waiting : checking ? w.checking : noModels ? w.signedIn : w.failed), noModels ? "success" : undefined)] }),
        line("connect-retry", t(w.retryTitle), t(w.retrySub), [
            kit.button({ key: "connect-copy-link", text: t(w.copyLink), variant: "ghost", disabled: !link, onPress: view.Handler(() => camp.actions.connect.copyLink()) }),
            kit.button({ key: "connect-open-again", text: t(w.openAgain), variant: "outline", onPress: again }),
        ]),
    ];
    // ChatGPT's board always draws the paste row. Antigravity's has none, and shows it only while
    // its sign-in is waiting for an address to be pasted.
    if (p.paste || (!screen.forced && camp.flow.canPaste())) {
        rows.push(line("connect-paste", t(w.pasteTitle), t(w.pasteSub), [
            field(screen, { key: "connect-paste-field", label: t(w.pasteSub), editor: camp.editors.connectKey, placeholder: t(w.pastePlaceholder), onSubmit: view.Handler(() => paste(camp)) }),
        ]));
    }
    p.rows.forEach((words, i) => rows.push(line(`connect-fact-${i}`, t(words[0]), t(words[1]))));
    const main = waiting || checking
        ? { key: "connect-main", text: t(checking ? w.checking : w.waitingFor), disabled: true, busy: checking }
        : noModels
            ? { key: "connect-main", text: t(w.checkModels), variant: "primary", onPress: view.Handler(() => lookAgain(camp, key)) }
            : { key: "connect-main", text: t(w.tryAgain), variant: "primary", onPress: again };
    return { key, description: t(p.description), rows, main };
}

// ---------------------------------------------------------------------------------------------
// Claude: the sign-in Claude Code already has on this computer

// Check again: looks for Claude Code's sign-in once more. Found, the dialog turns into the one
// that offers it; not found, it says so, since the rows look the same as before.
async function checkClaude(camp) {
    mine(camp).note = "";
    camp.actions.bring.rescan();
    for (let i = 0; i < 100 && camp.state.scan === "pending"; i += 1) await task.wait(0.2);
    if (camp.state.step !== "connect" || camp.state.prov !== "claude") return;
    if (!camp.state.claudeAuth || !camp.state.claudeAuth.found) say(camp, t(P.claude.missing.still));
}

function claude(view, screen, camp) {
    const p = P.claude;
    const auth = sample(screen).claude || camp.state.claudeAuth || { found: false, email: "" };
    const saving = busy(camp);
    if (auth.found) {
        const f = p.found;
        const rows = [
            top({ key: "connect-top", mark: p.mark, title: t(p.title), oneLine: true, sub: auth.email ? t(f.signedInAs, { email: auth.email }) : t(f.signedIn), right: [kit.badge(data.here(camp, screen.forced, f.badge), "success")] }),
        ];
        f.rows.forEach((words, i) => rows.push(line(`connect-fact-${i}`, t(words[0]), t(words[1]))));
        rows.push(line("connect-other", t(f.otherTitle), t(f.otherSub), [
            kit.button({ key: "connect-add-account", text: t(f.other), variant: "outline", onPress: view.Handler(() => say(camp, t(data.NOT_READY.claudeAccount))) }),
        ]));
        return { key: "claude", description: data.here(camp, screen.forced, f.description), rows, main: { key: "connect-main", text: t(f.cta), variant: "primary", busy: saving, onPress: view.Handler(() => save(camp)) } };
    }
    const m = p.missing;
    const looking = !screen.forced && camp.state.scan === "pending";
    const rows = [
        top({ key: "connect-top", mark: p.mark, title: t(p.title), sub: t(m.sub), right: [kit.badge(t(looking ? data.COMMON.checking : m.badge))] }),
        line("connect-run", t(m.runTitle), t(m.runSub), [
            kit.command(m.command),
            kit.button({
                key: "connect-copy-command",
                text: t(m.copy),
                variant: "ghost",
                onPress: view.Handler(() => {
                    service(camp, "System").CopyText(m.command);
                    service(camp, "Toast").Info(t(data.COMMON.copied));
                }),
            }),
        ]),
        line("connect-install", data.here(camp, screen.forced, m.installTitle), t(m.installSub), [
            kit.button({ key: "connect-install-claude", text: t(m.install), variant: "outline", onPress: view.Handler(() => openSite(camp, m.installUrl)) }),
        ]),
    ];
    return { key: "claude", description: t(m.description), rows, main: { key: "connect-main", text: t(m.cta), variant: "primary", busy: saving || looking, onPress: view.Handler(() => checkClaude(camp)) } };
}

// ---------------------------------------------------------------------------------------------
// Alibaba Model Studio: a region and a key

async function pickRegion(camp) {
    const picked = await service(camp, "Menu").OpenAsync({
        anchorKey: "connect-region",
        label: t(P.ali.regionTitle),
        align: "end",
        items: providers.REGIONS.map((r) => ({ id: r.value, title: r.label, checked: r.value === camp.state.region })),
    });
    if (picked) camp.actions.connect.setRegion(picked);
}

function ali(view, screen, camp) {
    const p = P.ali;
    const region = providers.REGIONS.find((r) => r.value === camp.state.region) || providers.REGIONS[0];
    const go = view.Handler(() => save(camp));
    const rows = [
        top({ key: "connect-top", mark: p.mark, title: t(p.title), sub: t(p.sub), right: [kit.button({ key: "connect-site", text: t(p.site), variant: "outline", onPress: view.Handler(() => openSite(camp, p.siteUrl)) })] }),
        line("connect-region-row", t(p.regionTitle), t(p.regionSub), [kit.select({ key: "connect-region", text: region.label, label: `${t(p.regionTitle)}, ${region.label}`, menu: true, onPress: view.Handler(() => pickRegion(camp)) })]),
        line("connect-key-row", t(p.keyTitle), t(p.keySub), [field(screen, { key: "connect-key", label: t(p.keyTitle), editor: camp.editors.connectKey, placeholder: t(data.KEY_PLACEHOLDER), secret: true, onSubmit: go })]),
    ];
    return { key: "ali", description: t(p.description), rows, main: { key: "connect-main", text: t(p.cta), variant: "primary", busy: busy(camp), onPress: go } };
}

const BOARDS = {
    anti: (view, screen, camp) => browser(view, screen, camp, "anti"),
    gpt: (view, screen, camp) => browser(view, screen, camp, "gpt"),
    claude,
    ali,
};

function draw(view, screen, camp) {
    const build = camp.state.step === "connect" ? BOARDS[camp.state.prov] : null;
    if (!build) return screen.today ? screen.today() : null;
    if (camp.state.prov === "claude" && !screen.forced) camp.scan.ensure();
    return dialog(view, screen, camp, () => build(view, screen, camp));
}

// ---------------------------------------------------------------------------------------------
// The commands

// A dialog that a command opened is the set-up dialog with one fixed value,
// `state.setupFrom = "command"`: the onboarding stage is never written, and Back and a finished
// connect close the dialog. Where it stands is one value, `mine(camp).stand`, moved by `standNext`:
//   { at: "idle" }                 no such dialog: nothing is open, or the dialog is set-up's own
//   { at: "opening", step, prov }  a command asked for the dialog and it has not been drawn yet
//   { at: "open", step, prov }     it is drawn and shows that platform
function standNext(now, event) {
    switch (event.type) {
        // A connect command ran. While set-up runs the dialog is set-up's and only moves to the platform.
        case "command":
            return event.setup ? IDLE : { at: "opening", step: event.step, prov: event.prov };
        // The dialog drew a platform.
        case "drawn":
            if (now.at === "idle" || (now.at === "open" && now.step === event.step && now.prov === event.prov)) return now;
            return { at: "open", step: event.step, prov: event.prov };
        // Back or a finished connect went to the platforms step ("left"); the X, Escape or a press
        // outside closed the dialog ("dismissed"); set-up was started over it ("setup").
        case "left":
        case "dismissed":
        case "setup":
            return IDLE;
        default:
            return now;
    }
}

// Sends one event, and does what the move asks of the window: `state.setupFrom` says "command"
// exactly while the value is not idle, and leaving closes the dialog, which keeps drawing the
// platform it showed while it goes.
function stand(camp, event) {
    const st = mine(camp);
    const before = st.stand;
    st.stand = standNext(before, event);
    if (st.stand === before) return;
    if (st.stand.at !== "idle") camp.state.setupFrom = "command";
    else if (camp.state.setupFrom === "command") camp.state.setupFrom = "";
    if (event.type !== "left") return;
    camp.state.step = before.step;
    camp.state.prov = before.prov;
    service(camp, "Dialog").Close();
}

// Opens a platform's dialog outside set-up.
function open(camp, name) {
    const st = mine(camp);
    const Dialog = service(camp, "Dialog");
    const setup = camp.readOnboarding().stage === "setup" || (Dialog.IsOpen("setup") && st.stand.at === "idle");
    const step = name === "free" ? "connect-free" : name === "venice" ? "venice" : "connect";
    stand(camp, { type: "command", setup, step, prov: step === "connect" ? name : camp.state.prov });
    st.sig = "";
    st.asked = "";
    if (name === "free") {
        camp.state.step = "connect-free";
        camp.state.connectError = "";
    } else {
        camp.actions.connect.pick(name);
    }
    if (!Dialog.IsOpen("setup")) Dialog.Open("setup");
    // The Venice key view lives in view_models, outside the regular connect dialog.
    if (!setup && name === "venice" && Dialog.IsOpen("setup")) stand(camp, { type: "drawn", step, prov: camp.state.prov });
    camp.actions.bump();
}

const PY_DROP_PROVIDER = `
entries = data.get("providers")
if isinstance(entries, dict) and payload["id"] in entries:
    del entries[payload["id"]]
`;

function fine(response) {
    return Boolean(response && response.status >= 200 && response.status < 300);
}

// Removes one platform's saved key or sign-in and nothing else. It does not ask first.
// A key or sign-in is a credential on the server; a local server is its entry in the settings file
// and its saved address. Answers "done", "nothing" or "failed".
async function disconnect(camp, name) {
    const Toast = service(camp, "Toast");
    if (name === "free") {
        Toast.Info(t(data.NOT_READY.freeNothing));
        return "nothing";
    }
    const flow = providers.FLOWS[name];
    const label = { name: t(P[name].name) };
    const Server = service(camp, "Server");
    const failed = (why) => {
        Toast.Error(t(data.DISCONNECT.failed, label), why || undefined);
        return "failed";
    };
    let removed = 0;
    if (flow.kind === "local") {
        const saved = await config.write(service(camp, "Process"), PY_DROP_PROVIDER, { id: flow.serverId });
        if (!saved.ok) return failed(saved.error);
        const addresses = Object.assign({}, camp.readOnboarding().localAddresses);
        if (saved.changed || addresses[name]) removed = 1;
        delete addresses[name];
        camp.updateOnboarding({ localAddresses: addresses });
    } else {
        if (!Server.IsLive()) return failed(t(data.DISCONNECT.noServer));
        // A plain GET flattens an HTTP error to status 0 in the host; a timed one keeps the 404
        // of a platform the server does not list, which has nothing to remove.
        const info = await Server.RequestAsync("GET", `/api/integration/${Server.EncodeUri(flow.serverId)}`, null, { timeout: 3 });
        if (!fine(info) && info.status !== 404) return failed(t(data.DISCONNECT.noServer));
        const held = (fine(info) && info.json && info.json.data && info.json.data.connections) || [];
        for (const one of held) {
            if (!one || one.type !== "credential" || !one.id) continue;
            const gone = await Server.RequestAsync("DELETE", `/api/credential/${Server.EncodeUri(one.id)}`);
            if (!fine(gone)) return failed(t(data.DISCONNECT.noServer));
            removed += 1;
        }
    }
    if (removed) camp.updateOnboarding({ connected: { [name]: false } });
    Server.Invalidate("/api/integration");
    await camp.models.refresh();
    Toast.Info(t(removed ? data.DISCONNECT.done : data.DISCONNECT.nothing, label));
    return removed ? "done" : "nothing";
}

function install(camp) {
    kit.init(camp.ctx);
    data.init(camp.ctx);
    const st = mine(camp);
    const Dialog = service(camp, "Dialog");
    // What happens to a dialog a command opened is learnt here, as the window's state changes.
    camp.changed.Connect(() => {
        // Away from these dialogs: the next one starts clean.
        if (camp.state.step !== "connect" && camp.state.step !== "connect-free") {
            st.sig = "";
            st.asked = "";
        }
        const now = st.stand;
        if (now.at === "idle") return;
        // Set-up's own close cleared the value.
        if (camp.state.setupFrom !== "command") return stand(camp, { type: "dismissed" });
        // Set-up was started while the dialog was up: the dialog is set-up's from here on.
        if (camp.readOnboarding().stage === "setup") return stand(camp, { type: "setup" });
        // It was drawn and is gone some other way (Escape, a press outside).
        if (now.at === "open" && !Dialog.IsOpen("setup")) return stand(camp, { type: "dismissed" });
        // It never shows the platforms step: Back and a finished connect close it.
        if (camp.state.step === "models") stand(camp, { type: "left" });
    });
    // The free models dialog lists what the catalog holds, so it draws again as the catalog loads.
    service(camp, "Models").Changed.Connect(() => {
        if (camp.state.step === "connect-free" && Dialog.IsOpen("setup")) camp.actions.bump();
    });
    for (const name of data.COMMANDS) {
        const hidden = name === "or" || name === "free" ? () => true : undefined;
        camp.ctx.AddCommand({
            id: `connect-${name}`,
            title: t(`command.connect.${name}`),
            section: "model",
            hidden,
            run() {
                open(camp, name);
            },
        });
        camp.ctx.AddCommand({
            id: `disconnect-${name}`,
            title: t(`command.disconnect.${name}`),
            section: "model",
            hidden,
            run() {
                task.spawn(() => disconnect(camp, name));
            },
        });
    }
}

module.exports = { draw, install, dialog, top, line, field, say, save, busy, back, openSite, sample, mine, service, open, disconnect };

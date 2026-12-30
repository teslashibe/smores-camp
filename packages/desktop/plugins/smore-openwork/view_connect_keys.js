// Set-up, connecting one platform by a key or a server on this computer, and the free models:
// boards DesktopConnectOr, DesktopConnectOllama, DesktopConnectLm, DesktopConnectOwn and DesktopConnectFree.
// Exports `draw(view, screen, camp)`: everything inside the set-up dialog (`screen.hook` is "setup").
// The body layout, the commands and the words are `view_connect.js`'s and `connect_data.js`'s.
// From `camp` (init.js lists all of it where `shared` is built): `state` (step, prov, localStatus,
// connectBusy), `editors` (connectKey, localAddr, ownName, ownUrl, ownKey),
// `actions.connect` (pick, save), `actions.bump`, `readOnboarding().connected` and `ctx`.

const ui = require("@opencode/ui");
const kit = require("./kit");
const data = require("./connect_data");
const providers = require("./providers");
const shell = require("./view_connect");

const P = data.PLATFORMS;
const t = data.t;
const { top, line, field, say, save, sample, mine, service } = shell;

// ---------------------------------------------------------------------------------------------
// OpenRouter: a key

function openrouter(view, screen, camp) {
    const p = P.or;
    const go = view.Handler(() => save(camp));
    const rows = [
        top({ key: "connect-top", mark: p.mark, title: t(p.title), sub: t(p.sub), right: [kit.button({ key: "connect-site", text: t(p.site), variant: "outline", onPress: view.Handler(() => shell.openSite(camp, p.siteUrl)) })] }),
        line("connect-key-row", t(p.keyTitle), t(p.keySub), [field(screen, { key: "connect-key", label: t(p.keyTitle), editor: camp.editors.connectKey, placeholder: t(data.KEY_PLACEHOLDER), secret: true, onSubmit: go })]),
        line("connect-paid", t(p.paidTitle), t(p.paidSub), [kit.badge(t(p.paidBadge))]),
        line("connect-free-limits", t(p.freeTitle), t(p.freeSub)),
    ];
    return { key: "or", description: t(p.description), rows, main: { key: "connect-main", text: t(p.cta), variant: "primary", busy: shell.busy(camp), onPress: go } };
}

// ---------------------------------------------------------------------------------------------
// Ollama and LM Studio: a server on this computer or another one

// An address on this computer. The board's lines say "this Mac", so an address elsewhere gets lines of its own.
const THIS_COMPUTER = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/v1)?$/i;

// The address as it is asked and saved: no slash at its end, and http:// when no scheme was typed.
function address(camp, kind) {
    const typed = camp.editors.localAddr.Text().trim().replace(/\/+$/, "") || P[kind].addr;
    return /^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `http://${typed}`;
}

// The check of a local server is one value, `mine(camp).local`, moved by `localNext` alone, and
// the rows are drawn from it alone. `phase` is one of:
//   "unchecked"  nothing was asked at this address yet
//   "asking"     the address was asked and has not answered
//   "running"    it answered, with `models` models
//   "stopped"    nothing answered
//   "gaveUp"     nothing answered within the limit, so the wait was ended
// init.js keeps a status of its own for the platforms step (`state.localStatus`) and asks the
// default address by itself as a platform is picked. That answer can come late, so it is never read here.
const NOT_ASKED = { phase: "unchecked", kind: "", addr: "", models: 0, list: [] };

function localNext(now, event) {
    switch (event.type) {
        // The dialog shows `kind` with this address in its field. A check of another address, or
        // of another platform, says nothing about it.
        case "address":
            return now.kind === event.kind && now.addr === event.addr ? now : { phase: "unchecked", kind: event.kind, addr: event.addr, models: 0, list: [] };
        // Enter in the field, Check again, or the dialog coming up.
        case "ask":
            return { phase: "asking", kind: event.kind, addr: event.addr, models: 0, list: [] };
        // The address answered or the wait ended. An answer to a question the value has left is dropped.
        case "answer": {
            if (now !== event.asked || now.phase !== "asking") return now;
            const found = event.found;
            if (found.running) return { phase: "running", kind: now.kind, addr: now.addr, models: found.models, list: found.list };
            return { phase: event.waited >= data.PROBE_SECONDS - 0.25 ? "gaveUp" : "stopped", kind: now.kind, addr: now.addr, models: 0, list: [] };
        }
        default:
            return now;
    }
}

// Starts a check of the address in the field, and answers the value it left behind.
function ask(camp, kind) {
    const st = mine(camp);
    st.local = localNext(st.local || NOT_ASKED, { type: "ask", kind, addr: address(camp, kind) });
    return st.local;
}

// Asks the address for its models and tells the value what came of it.
async function hear(camp, kind, asked) {
    const st = mine(camp);
    if (asked.phase !== "asking") return;
    const started = Date.now();
    const found = await providers.probeLocalServerAsync(service(camp, "Http"), kind, asked.addr);
    const next = localNext(st.local || NOT_ASKED, { type: "answer", asked, found, waited: (Date.now() - started) / 1000 });
    if (next === st.local) return;
    st.local = next;
    // For the platforms step, which reads init.js's status.
    camp.state.localStatus[kind] = { running: found.running, models: found.models, list: found.list, checked: true };
    camp.actions.bump();
}

// Enter in the field, and Check again.
function probe(camp, kind) {
    const asked = ask(camp, kind);
    say(camp, "");
    return hear(camp, kind, asked);
}

// The main button. The save reads the field, so the field takes the address that was checked.
function connectLocal(camp, kind) {
    const now = mine(camp).local;
    if (!now || now.phase !== "running" || now.kind !== kind) return undefined;
    if (camp.editors.localAddr.Text() !== now.addr) camp.editors.localAddr.SetText(now.addr);
    return save(camp);
}

// The board breaks the address line before its last word. The host evens out the lines of a wrapped
// text and has no prop to stop it, so the words before the last one are held together.
function lastWordBelow(words) {
    const at = words.lastIndexOf(" ");
    return at < 0 ? words : `${words.slice(0, at).replace(/ /g, "\u00a0")} ${words.slice(at + 1)}`;
}

// What the dialog shows now. A forced screen shows what its sample holds and asks nothing. A live
// window tells the value which address is in the field: the field has no signal of its own for an
// edit, so the draw is where one is learnt.
function localNow(screen, camp, kind) {
    if (screen.forced) {
        const held = camp.state.localStatus[kind] || {};
        return { phase: held.running ? "running" : "stopped", kind, addr: address(camp, kind), models: held.models || 0, list: [] };
    }
    const st = mine(camp);
    st.local = localNext(st.local || NOT_ASKED, { type: "address", kind, addr: address(camp, kind) });
    return st.local;
}

function local(view, screen, camp, kind) {
    const p = P[kind];
    const w = data.LOCAL;
    const now = localNow(screen, camp, kind);
    const words = { name: t(p.name), host: now.addr.replace(/^https?:\/\//, ""), n: now.models, count: now.models };
    const up = now.phase === "running";
    const asking = now.phase === "asking";
    const unchecked = now.phase === "unchecked";
    const away = !THIS_COMPUTER.test(now.addr);
    const check = view.Handler(() => probe(camp, kind));
    const rows = [
        top({
            key: "connect-top",
            mark: p.mark,
            title: words.name,
            oneLine: true,
            sub: t(up ? w.found : asking ? w.asking : unchecked ? w.unchecked : w.nothing, words),
            right: [kit.badge(t(up ? w.badgeUp : asking ? data.COMMON.checking : unchecked ? w.badgeUnchecked : w.badgeDown), up ? "success" : undefined)],
        }),
    ];
    if (!up) {
        rows.push(line("connect-start", t(p.startTitle), away ? t(p.startAway) : data.here(camp, screen.forced, p.startSub), [
            kit.button({ key: "connect-check-again", text: t(w.again), variant: "outline", busy: asking, onPress: check }),
        ]));
    }
    rows.push(line("connect-address", t(w.addrTitle), lastWordBelow(t(w.addrSub, words)), [
        field(screen, { key: "connect-address-field", label: t(w.addrTitle), editor: camp.editors.localAddr, placeholder: p.addr, onSubmit: check }),
    ]));
    return {
        key: kind,
        description: up ? (away ? t(w.runningAway, words) : data.here(camp, screen.forced, w.running, words)) : t(asking ? w.looking : unchecked ? w.notChecked : w.stopped, words),
        rows,
        note: now.phase === "gaveUp" ? t(data.GAVE_UP, { name: words.name, n: data.PROBE_SECONDS }) : "",
        main: up
            ? { key: "connect-main", text: t(p.cta), variant: "primary", busy: shell.busy(camp), onPress: view.Handler(() => connectLocal(camp, kind)) }
            : { key: "connect-main", text: t(p.cta), disabled: true },
    };
}

// ---------------------------------------------------------------------------------------------
// Your own API key

// The board asks for a name, an address and a key. The save asks the address for its model IDs.
function ownKey(view, screen, camp) {
    const p = P.own;
    const e = camp.editors;
    const go = view.Handler(() => save(camp));
    const rows = [
        top({ key: "connect-top", mark: p.mark, title: t(p.title), sub: t(p.sub) }),
        line("connect-own-name", t(p.nameTitle), t(p.nameSub), [field(screen, { key: "connect-own-name-field", label: t(p.nameTitle), editor: e.ownName, placeholder: t(p.namePlaceholder), onSubmit: go })]),
        line("connect-own-url", t(p.urlTitle), t(p.urlSub), [field(screen, { key: "connect-own-url-field", label: t(p.urlTitle), editor: e.ownUrl, placeholder: t(p.urlPlaceholder), onSubmit: go })]),
        line("connect-own-key", t(p.keyTitle), data.here(camp, screen.forced, p.keySub), [field(screen, { key: "connect-own-key-field", label: t(p.keyTitle), editor: e.ownKey, placeholder: t(data.KEY_PLACEHOLDER), secret: true, onSubmit: go })]),
    ];
    return { key: "own", description: t(p.description), rows, main: { key: "connect-main", text: t(p.cta), variant: "primary", busy: shell.busy(camp), onPress: go } };
}

// ---------------------------------------------------------------------------------------------
// The free models

function short(tokens) {
    if (!tokens) return "";
    return tokens >= 1000000 ? `${Math.round(tokens / 100000) / 10}M` : `${Math.round(tokens / 1000)}K`;
}

// The models that run with no key or account, largest context first. A forced screen draws the
// board's twelve; a live window draws what the catalog has loaded.
function campFree(screen, camp) {
    if (screen.forced) return (sample(screen).free || []).map((m) => [m[0], t(data.FREE.context, { n: m[1] })]);
    const Models = service(camp, "Models");
    return Models.List()
        .filter((m) => m.free && m.providerId !== providers.FLOWS.or.serverId)
        .map((m) => ({ name: m.name || m.modelId, limit: (Models.Get(m.providerId, m.modelId) || {}).contextLimit || 0 }))
        .sort((a, b) => b.limit - a.limit)
        .map((m) => [m.name, m.limit ? t(data.FREE.context, { n: short(m.limit) }) : ""]);
}

// `.oc-freegrid`: three equal columns, 6 between rows and 16 between columns, 26 in from the row's
// left edge, with a name over what it holds.
function grid(key, label, items) {
    const rows = [];
    for (let i = 0; i < items.length; i += 3) {
        const cells = [0, 1, 2].map((n) => {
            const item = items[i + n];
            if (!item) return ui.frame({ grow: 1, minW: 0, w: 0 }, []);
            return ui.frame({ direction: "col", grow: 1, minW: 0, w: 0, role: "listitem", label: item[1] ? `${item[0]}, ${item[1]}` : item[0] }, [
                kit.text(item[0], "label", "text-muted", { truncate: true }),
                item[1] ? kit.text(item[1], "caption", "text-muted", { truncate: true }) : null,
            ]);
        });
        rows.push(ui.frame({ direction: "row", w: "full", gap: 16 }, cells));
    }
    return ui.frame({ key, direction: "col", w: "full", pl: 26, pb: 12, gap: 6, role: "list", label }, rows);
}

// STAND-IN (connect): `.oc-fgrp`, a row that opens to show a grid, with a 14 chevron and a 28 tile
// holding a 16 mark. `kit.row` has no opener and `kit.tile` at size "l" always draws a 22 mark.
// The opener is the row's left part, so a button at its right end stays a control of its own.
function group(view, camp, o) {
    const state = service(camp, "I18n").T(o.open ? "kit.state.open" : "kit.state.closed", { label: o.title });
    const chevron = kit.icon("chevron-right", 14, "icon-weak");
    const opener = kit.row({ key: `${o.key}-opener`, first: true, mx: 0, label: state, onPress: o.onToggle }, [
        o.open ? ui.frame({ rotate: 90, shrink: false }, [chevron]) : chevron,
        ui.frame({ w: 28, h: 28, radius: 6, direction: "box", center: true, shrink: false, fill: kit.color("tint") }, [kit.mark(o.mark, 16)]),
        kit.rowMain(o.title, o.sub),
    ]);
    const props = { key: o.key, direction: "col", mx: 16 };
    if (!o.first) {
        props.border = "border-weak";
        props.borderSides = [1, 0, 0, 0];
    }
    return ui.frame(props, [
        ui.frame({ direction: "row", align: "center", w: "full", gap: 12, wrap: true }, [ui.frame({ direction: "col", grow: 1, shrink: true, minW: 140 }, [opener]), o.right]),
        o.open ? o.body : null,
    ]);
}

function free(view, screen, camp) {
    const w = data.FREE;
    const st = mine(camp);
    const models = campFree(screen, camp);
    const keyed = !screen.forced && Boolean((camp.readOnboarding().connected || {}).or);
    const toggle = (name) => view.Handler(() => {
        st.open[name] = !st.open[name];
        camp.actions.bump();
    });
    const rows = [
        group(view, camp, {
            key: "connect-free-camp",
            first: true,
            open: st.open.camp,
            mark: "opencode",
            title: t(w.campTitle),
            sub: models.length ? t(w.campSub, { n: models.length, count: models.length }) : t(w.campNone),
            right: kit.badge(t(models.length ? w.connected : w.notLoaded), models.length ? "success" : undefined),
            body: models.length ? grid("connect-free-camp-grid", t(w.campLabel), models) : null,
            onToggle: toggle("camp"),
        }),
        group(view, camp, {
            key: "connect-free-or",
            open: st.open.or,
            mark: "openrouter",
            title: t(w.orTitle),
            sub: t(w.orSub),
            right: keyed
                ? kit.badge(t(w.connected), "success")
                : kit.button({ key: "connect-free-add-key", text: t(w.addKey), variant: "outline", onPress: view.Handler(() => camp.actions.connect.pick("or")) }),
            body: grid("connect-free-or-grid", t(w.orLabel), providers.OPENROUTER_FREE_MODELS.map((m) => [m[1], m[2]])),
            onToggle: toggle("or"),
        }),
        kit.row({ key: "connect-free-note" }, [kit.text(t(w.note), "caption", "text-muted", { grow: 1, minW: 0, wrap: true })]),
        line("connect-free-paid", t(w.paidTitle), t(w.paidSub)),
    ];
    return { key: "free", description: t(w.description), rows, main: { key: "connect-main", text: t(w.done), variant: "primary", onPress: view.Handler(() => shell.back(camp)) } };
}

const BOARDS = {
    or: openrouter,
    ollama: (view, screen, camp) => local(view, screen, camp, "ollama"),
    lm: (view, screen, camp) => local(view, screen, camp, "lm"),
    own: ownKey,
};

// A local server is asked once as its dialog comes up. The value moves at once, so the first
// frame already says that the address is being asked.
function arrive(camp, kind) {
    const st = mine(camp);
    if (st.asked === `${camp.state.step}:${kind}`) return;
    st.asked = `${camp.state.step}:${kind}`;
    const asked = ask(camp, kind);
    task.defer(() => hear(camp, kind, asked));
}

function draw(view, screen, camp) {
    const step = camp.state.step;
    const build = step === "connect-free" ? free : step === "connect" ? BOARDS[camp.state.prov] : null;
    if (!build) {
        mine(camp).asked = "";
        return screen.today ? screen.today() : null;
    }
    const kind = camp.state.prov;
    if (step === "connect" && (kind === "ollama" || kind === "lm")) {
        if (!screen.forced) arrive(camp, kind);
    } else {
        mine(camp).asked = "";
    }
    return shell.dialog(view, screen, camp, () => build(view, screen, camp));
}

module.exports = { draw };

// Settings, Models (`DesktopSettingsModels`, screen `settings-models`): what a new session starts
// on (model and effort) and what a new squad starts on (lead model, helpers and the helpers' model).
//
// `install(camp)` registers the page in the place of the app's own Models page (`replaces:
// "models"`), so the rail's Models row opens it; its id is `smore-openwork.models`. The app's own
// list of which models the model picker shows stays one press away: the Model list button at the
// end of the page's header (`renderActions`) opens it with `Layout.OpenSettings("models")`. A forced
// screen draws the board's values from SAMPLES and its header has no button, as the board has none.
//
// The choices come from squad.js (`buildModelOptions`, `resolveSquadValues`): the models of every
// connected platform, S’more's own and Camp's free ones. The Model row shows what a new session
// starts on: the model this page saved while it is offered, else the server's default model
// (`GET /api/model/default`, which follows `model` in OpenCode's global config). A pick writes that
// one choice and nothing else (`squad.saveChoiceAsync`): the Model row the default model, the Effort
// row its effort, a squad row its part of the `camp-team` command and the `camp-member` agent. No
// pick touches the composer, so the session that is open keeps its model. The page keeps each pick
// at once with `camp.squad.update`, then saves it from the squad as it stands when its turn comes
// (`choose` says which picks wait for which).
//
// Every word comes from the plugin's catalog (`models.page.*` in `locales/en.json`).

const ui = require("@opencode/ui");
const kit = require("./kit");
const squad = require("./squad");

// The forced screen's values, by screen name: the board's options and what each select shows.
const BOARD_MODELS = [
    "S’mores Max", "S’mores Flash", "Grok 4.7 (Venice)", "DeepSeek V4 Pro 0813 (Venice)", "Kimi K3 (Venice)",
    "Free Models Router (OpenRouter, free)", "INTELLECT-4 (OpenRouter, free)", "GLM 5.3 (OpenRouter, free)",
    "Nemotron 3 Ultra (OpenRouter, free)", "Nemotron 3.5 Super VL (OpenRouter, free)", "Nemotron 3.5 Lightning (OpenRouter, free)",
    "ScaleDown Toolcall (OpenRouter, free)", "Flint 1.1 (OpenRouter, free)", "Gemma 4 31B (OpenRouter, free)",
    "Gemma 4 26B A4B (OpenRouter, free)", "LFM3 1.7B (OpenRouter, free)", "Nemotron 3 Nano Omni (OpenRouter, free)",
    "ScaleDown Toolcall Fast (OpenRouter, free)", "Opus (Claude)", "Sonnet (Claude)", "Haiku (Claude)",
].map((label) => ({ value: label, label }));
const SAMPLES = {
    "settings-models": {
        options: BOARD_MODELS,
        values: { defaultModel: "Grok 4.7 (Venice)", effort: "high", lead: "Grok 4.7 (Venice)", count: "4", crew: "Kimi K3 (Venice)" },
    },
};

// A select is as wide as its longest option up to this: the board's widest (306 for its longest
// option) fits whole, and a longer model name is cut short with an ellipsis. The menu shows every
// name whole.
const SELECT_MAX = 320;

// Fired after each save and when the server says its config or its models changed, so the
// server's default model is read again. Set by `install` on a live window.
let refresh = null;
// The saves in line, by what they write (`choose`).
const saving = {};

function install(camp) {
    kit.init(camp.ctx);
    const t = words(camp);
    if (!camp.forced) {
        refresh = camp.ctx.CreateSignal();
        const Server = service(camp, "Server");
        for (const prefix of ["config.updated", "model.updated"]) Server.OnEvent(prefix).Connect(() => refresh.Fire());
    }
    camp.ctx.AddSettingsPage({
        id: "models",
        title: t("models.page.title"),
        description: t("models.page.line"),
        icon: "models",
        replaces: "models",
        render(view) {
            return page(view, camp);
        },
        renderActions(view) {
            if (forcedRow(camp)) return null;
            kit.begin(view);
            return kit.button({
                key: "camp-models-list",
                text: t("models.page.list"),
                label: t("models.page.list.label"),
                variant: "outline",
                onPress: view.Handler(() => service(camp, "Layout").OpenSettings("models")),
            });
        },
    });
}

// The screen table's hook. The page draws itself from `install`, so this only hands it on.
function draw(view, _screen, camp) {
    return page(view, camp);
}

function page(view, camp) {
    kit.begin(view);
    const forced = forcedRow(camp);
    const look = `${service(camp, "I18n").Locale().id}:${view.dark}`;
    if (forced) {
        const sample = SAMPLES[forced.name] || SAMPLES["settings-models"];
        return view.Memo("camp-models-page", `${forced.name}:${look}`, () => body(view, camp, sample, true));
    }
    // The page follows the plugin's state, the catalog's models by id (a catalog can change and keep
    // its size) and the server's default model.
    const models = service(camp, "Models").List();
    const ids = models.map((m) => `${m.providerId}/${m.modelId}${m.free ? "*" : ""}`).join(" ");
    const def = serverDefault(camp, ids);
    const version = `${camp.changed.Version()}:${ids}:${def ? def.generation : ""}:${look}`;
    return view.Memo("camp-models-page", version, () => body(view, camp, liveChoices(camp, def && def.model), false));
}

// The server's default model, read again when `refresh` fires or the catalog changes. Null when
// the window has no live server. `model` is the server's `Model.Info`, or null while there is none.
function serverDefault(camp, ids) {
    const Server = service(camp, "Server");
    if (!refresh || !Server.IsLive()) return null;
    const res = Server.Resource("/api/model/default", `${refresh.Version()}:${ids}`);
    const data = res && res.json ? res.json.data : null;
    return { generation: res ? res.generation : 0, model: data && data.providerID && data.id ? data : null };
}

// The live choices: the models of every connected platform, S’more's own and Camp's free ones, the
// saved squad with anything no longer offered moved to a model that is, and the Model row on what
// a new session starts on. `def` is the server's default model, or null.
function liveChoices(camp, def) {
    const st = camp.readOnboarding();
    const acct = camp.account;
    const options = squad.buildModelOptions(st, service(camp, "Models"), acct ? acct.models() : [], words(camp));
    const saved = camp.squad.read();
    const defaultModel = startsOn(camp, saved, options, def);
    const values = squad.resolveSquadValues(saved, st, options);
    values.defaultModel = defaultModel;
    return { options, values, def };
}

// What a new session starts on: the model this page saved while it is offered, else the server's
// default model (added first to `options` when no platform lists it), else the first model offered,
// or "" when there is none.
function startsOn(camp, saved, options, def) {
    const offered = (value) => Boolean(value) && options.some((o) => o.value === value);
    if (offered(saved.defaultModel)) return saved.defaultModel;
    if (!def) return options[0].value;
    const value = `${def.providerID}/${def.id}`;
    if (!offered(value)) {
        const entry = service(camp, "Models").List().find((m) => m.providerId === def.providerID && m.modelId === def.id);
        // The row that says no model is connected goes: there is one.
        if (!options[0].value) options.shift();
        options.unshift({ value, label: `${def.name || def.id} (${(entry && entry.providerName) || def.providerID})` });
    }
    return value;
}

function body(view, camp, choices, forced) {
    const t = words(camp);
    const I18n = service(camp, "I18n");
    const sizes = squad.SQUAD_SIZES.map((n) => ({ value: n, label: I18n.Number(Number(n)) }));
    const efforts = squad.EFFORT_OPTIONS.map((o) => ({ value: o.value, label: t(`models.page.effort.${o.value}`) }));
    // In a right-to-left language the catalog isolates its English words; a model's name or a number
    // is isolated the same way, so every select's value sits on the same side.
    const rtl = I18n.Direction() === "rtl";
    const control = (key, title, options, field) => {
        const current = choices.values[field];
        const shown = options.find((o) => o.value === current) || options[0] || { label: "" };
        return select({
            key,
            options,
            text: rtl && shown.label ? `\u2068${shown.label}\u2069` : shown.label,
            label: `${title}, ${shown.label}`,
            onPress: view.Handler(() => task.spawn(() => choose(camp, { key, title, options, field, current, forced, def: choices.def }))),
        });
    };
    const modelTitle = t("models.page.model");
    const effortTitle = t("models.page.effort");
    const leadTitle = t("models.page.lead");
    const helpersTitle = t("models.page.helpers");
    const helperTitle = t("models.page.helper");
    return ui.col({ key: "camp-models-page", w: "full", gap: 16 }, [
        kit.section({ key: "camp-models-new", title: t("models.page.newSessions") }, [
            kit.list({ key: "camp-models-new-list" }, [
                row("camp-models-model", true, modelTitle, t("models.page.model.line"), control("camp-models-model-select", modelTitle, choices.options, "defaultModel")),
                row("camp-models-effort", false, effortTitle, t("models.page.effort.line"), control("camp-models-effort-select", effortTitle, efforts, "effort")),
            ]),
        ]),
        kit.section({ key: "camp-models-squad", title: t("models.page.squad") }, [
            kit.list({ key: "camp-models-squad-list" }, [
                row("camp-models-lead", true, leadTitle, t("models.page.lead.line"), control("camp-models-lead-select", leadTitle, choices.options, "lead")),
                row("camp-models-helpers", false, helpersTitle, t("models.page.helpers.line"), control("camp-models-helpers-select", helpersTitle, sizes, "count")),
                row("camp-models-helper", false, helperTitle, t("models.page.helper.line"), control("camp-models-helper-select", helperTitle, choices.options, "crew")),
            ]),
        ]),
    ]);
}

// A select's menu, then the pick kept and saved. A forced screen opens the menu and keeps nothing.
// The select shows the pick at once (a window behind others may not draw again when the save ends).
// Picks that write the same value save one after another, in the order they were made: the Model
// and Effort rows both write the default model, and a row picked twice writes its value twice. Each
// squad row writes only its own part under Camp's config lock, so picks on different squad rows
// save at once without waiting on each other.
async function choose(camp, o) {
    const items = o.options.filter((x) => x.value).map((x) => ({ id: x.value, title: x.label, checked: x.value === o.current }));
    if (items.length === 0) {
        service(camp, "Toast").Info(words(camp)("squad.model.none"));
        return;
    }
    const picked = await service(camp, "Menu").OpenAsync({ anchorKey: o.key, label: o.title, align: "end", items });
    if (o.forced || !picked || picked === o.current) return;
    const before = camp.squad.read()[o.field];
    camp.squad.update(kept(camp, o.field, picked, o.def));
    const lane = o.field === "effort" ? "defaultModel" : o.field;
    const turn = (saving[lane] || Promise.resolve()).then(() => save(camp, o.field, picked, before, o.def));
    saving[lane] = turn.catch(() => {});
    await turn;
}

// What the page keeps for a pick: the Model and Effort rows their own value; a squad row the squad
// as the page shows it with the pick in, which is what the save writes where the config has none.
// `def` is the server's default model the page was drawn with: a row with nothing saved can show it,
// so the squad is worked out with it as the page did.
function kept(camp, field, picked, def) {
    if (field === "defaultModel" || field === "effort") return { [field]: picked };
    const values = Object.assign({}, liveChoices(camp, def).values, { [field]: picked });
    return { lead: values.lead, count: values.count, crew: values.crew };
}

// Writes one pick, from the squad as it stands now. When the save fails, the select goes back to
// what it showed before, unless a later pick has changed it since.
async function save(camp, field, picked, before, def) {
    const t = words(camp);
    const values = Object.assign({}, liveChoices(camp, def).values, { [field]: picked });
    const saved = await squad.saveChoiceAsync(service(camp, "Process"), field, values);
    // The server's default model is read again, and the plugin's screens hear of the change.
    if (refresh) refresh.Fire();
    camp.actions.bump();
    if (!saved.ok) {
        if (camp.squad.read()[field] === picked) camp.squad.update({ [field]: before });
        service(camp, "Toast").Error(t("models.page.notSaved"), saved.error);
        return;
    }
    // No default model is set yet, so the effort waits for one.
    if (field === "effort" && saved.changed === false) service(camp, "Toast").Info(t("models.page.effort.later"));
}

function row(key, first, title, sub, control) {
    return kit.row({ key, first }, [kit.rowMain(title, sub), control]);
}

// STAND-IN for kit.select (package "account"): the board's select (`.oc-select`) is as wide as its
// longest option, with the value at its left and the chevron at its right end, as a native select
// is; kit.select is as wide as the value and puts the chevron straight after it. Here every option
// sits unseen in a column of no height above the value, so the longest sets the width, up to
// SELECT_MAX, past which the value is cut short. Reported for the kit's owner.
function select(o) {
    const sizer = ui.col({ h: 0, clip: true, opacity: 0 }, o.options.map((x) => kit.text(x.label, "bodyMedium", "text-strong", { noWrap: true })));
    return ui.frame({
        key: o.key,
        role: "button",
        label: o.label,
        menuTrigger: true,
        focusable: true,
        cursor: "pointer",
        direction: "row",
        align: "center",
        shrink: false,
        maxW: SELECT_MAX,
        h: 32,
        pl: 8,
        pr: 8,
        gap: 6,
        radius: 6,
        hover: "surface-hover",
        onPress: o.onPress,
    }, [
        ui.col({ shrink: true, minW: 0 }, [sizer, kit.text(o.text, "bodyMedium", "text-strong", { truncate: true })]),
        kit.icon("chevron-down", 14, "icon-weak"),
    ]);
}

// The forced row when this screen is forced, else null.
function forcedRow(camp) {
    return camp.forced && camp.forced.module === "view_settings_models" ? camp.forced : null;
}

// The plugin's catalog: t(key, args).
function words(camp) {
    const I18n = service(camp, "I18n");
    return (key, args) => I18n.T(key, args);
}

function service(camp, name) {
    return camp.ctx.GetService(name);
}

module.exports = { draw, install };

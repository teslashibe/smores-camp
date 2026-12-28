const ui = require("@opencode/ui");
const kit = require("./kit");
const squad = require("./squad");
const config = require("./config");

const BOARD_MODELS = [
    "S’more Max", "S’more Flash", "Grok 4.7 (Venice)", "DeepSeek V4 Pro 0813 (Venice)", "Kimi K3 (Venice)",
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

const SELECT_MAX = 320;

let refresh = null;
const saving = {};

const limits = new Set(["provider.quota", "provider.chatgpt-limit", "provider.chatgpt-workspace-limit",
    "provider.free-limit", "provider.go-limit", "provider.budget-limit", "provider.model-budget-limit", "provider.rate-limit"]);

function sessionModels(camp) {
    const Tabs = service(camp, "Tabs");
    const App = service(camp, "App");
    const Models = service(camp, "Models");
    const Composer = service(camp, "Composer");
    const Server = service(camp, "Server");
    const Dialog = service(camp, "Dialog");
    const seen = new Set(Tabs.List().filter((tab) => !tab.active || tab.kind !== "draft" || Composer.Text()).map((tab) => tab.id));
    const active = () => Tabs.List().find((tab) => tab.active);
    const key = (model) => model && model.providerId + "/" + model.modelId;
    const pending = new Set();
    const store = service(camp, "Store").Value("squad", null);
    const validEffort = (value) => squad.EFFORT_OPTIONS.some((item) => item.value === value);
    const hasPreference = () => {
        const stored = store.Get();
        return stored?.defaultModel || validEffort(stored?.effort);
    };
    const readDefault = () => Server.RequestAsync("GET", "/api/model/default", null, { timeout: 5 }).catch(() => null);
    let editing = null;
    let disposed = false;
    let reconciled = false;
    let reconciling = false;
    async function reconcile() {
        if (disposed || reconciled || reconciling || !Server.IsLive() || !Models.List().length) return;
        if (!hasPreference()) return;
        reconciling = true;
        try {
            const reply = await readDefault();
            if (!reply?.ok || disposed || !Server.IsLive()) return;
            const def = reply.json?.data;
            const serverModel = def?.providerID && def.id ? def.providerID + "/" + def.id : null;
            const turn = (saving.defaultModel || Promise.resolve()).then(async () => {
                if (disposed || !Server.IsLive() || !hasPreference()) return;
                const saved = camp.squad.read();
                const target = saved.defaultModel || serverModel;
                if (!target || !Models.List().some((row) => key(row) === target)) return;
                const effort = validEffort(saved.effort) ? saved.effort : "high";
                if (target === serverModel && effort === def?.variant) {
                    reconciled = true;
                    return;
                }
                const result = await saveDefault(service(camp, "Process"), { defaultModel: target, effort }, words(camp));
                reconciled = result.ok;
                if (result.ok && result.changed && !disposed) refresh?.Fire();
            });
            saving.defaultModel = turn.catch(() => {});
            await turn;
        } finally {
            reconciling = false;
        }
    }
    async function initialize() {
        const tabs = Tabs.List();
        for (const id of seen) if (!tabs.some((tab) => tab.id === id)) seen.delete(id);
        const tab = tabs.find((item) => item.active);
        if (!tab || tab.kind !== "draft" || seen.has(tab.id) || disposed || pending.has(tab.id) || editing?.id === tab.id
            || !Composer.Active() || App.Route()?.kind !== "draft" || !Models.List().length) return;
        pending.add(tab.id);
        try {
            const prefs = camp.squad.read();
            let def = null;
            if (!prefs.defaultModel) {
                if (!Server.IsLive()) return;
                const reply = await readDefault();
                if (reply?.ok && reply.json?.data?.providerID && reply.json.data.id) def = reply.json.data;
            }
            if (disposed || seen.has(tab.id) || editing?.id === tab.id || active()?.id !== tab.id
                || !Composer.Active() || App.Route()?.kind !== "draft") return;
            const current = Composer.Model();
            const saved = camp.squad.read();
            const target = saved.defaultModel || (def && def.providerID + "/" + def.id);
            const model = Models.List().find((row) => key(row) === target);
            if (!model) return;
            const effort = validEffort(saved.effort) ? saved.effort : "high";
            if (key(current) !== target || current.variant !== effort) {
                Composer.SetModel(model.providerId, model.modelId, effort);
            }
            seen.add(tab.id);
        } finally {
            pending.delete(tab.id);
        }
    }
    const schedule = () => task.defer(initialize);
    Tabs.Changed.Connect(schedule);
    App.RouteChanged.Connect(schedule);
    const sync = () => {
        schedule();
        task.defer(reconcile);
    };
    Models.Changed.Connect(sync);
    Server.Connected.Connect(sync);
    store.Changed.Connect(sync);
    Composer.PickerChanged.Connect((kind) => {
        const tab = active();
        const current = tab?.kind === "draft" ? Composer.Model() : null;
        if (editing && editing.id === tab?.id && (editing.key !== key(current) || editing.variant !== current?.variant)) {
            seen.add(tab.id);
        }
        editing = tab?.kind === "draft" && (kind === "model" || kind === "effort")
            ? { id: tab.id, key: key(current), variant: current?.variant } : null;
        if (!editing) schedule();
    });
    sync();
    camp.ctx.Disposing.Connect(() => { disposed = true; });

    function alternatives(failed) {
        const available = new Set(Models.List().map(key));
        return liveChoices(camp, null).options.filter((row) => row.value && row.value !== key(failed) && available.has(row.value))
            .sort((a, b) => Number(a.value.startsWith(failed.providerId + "/")) - Number(b.value.startsWith(failed.providerId + "/")));
    }
    let showing = false;
    Server.OnEvent("session.step.failed").Connect((event) => {
        if (showing || disposed || !limits.has(event.data?.error?.type)) return;
        const tab = active();
        const failed = Composer.Model();
        const here = () => !disposed && tab?.kind === "session" && tab.server === event.serverId && tab.sessionId === event.data.sessionID
            && active()?.id === tab.id && Composer.Active() && key(Composer.Model()) === key(failed);
        if (!failed || !here()) return;
        showing = true;
        task.spawn(async () => {
            try {
                const options = alternatives(failed);
                const title = "Usage limit reached for " + (failed.name || failed.modelId);
                const body = "The provider has limited requests for this model. Wait for the limit to reset or choose another model for this chat. Your new-session default stays the same.";
                if (!options.length) return await Dialog.AlertAsync({ title, body: "Wait for the provider limit to reset or connect another model in Settings → Models." });
                const choice = await Dialog.SelectAsync({ title, body, options });
                if (!choice || !here() || !alternatives(failed).some((row) => row.value === choice)) return;
                const model = Models.List().find((row) => key(row) === choice);
                if (model) Composer.SetModel(model.providerId, model.modelId);
            } finally { showing = false; }
        });
    });
}

function install(camp) {
    kit.init(camp.ctx);
    const t = words(camp);
    if (!camp.forced) {
        refresh = camp.ctx.CreateSignal();
        sessionModels(camp);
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
    const models = service(camp, "Models").List();
    const ids = models.map((m) => `${m.providerId}/${m.modelId}${m.free ? "*" : ""}`).join(" ");
    const def = serverDefault(camp, ids);
    const prefs = camp.squad.read();
    const version = `${camp.changed.Version()}:${prefs.defaultModel}:${prefs.effort}:${ids}:${def ? def.generation : ""}:${look}`;
    return view.Memo("camp-models-page", version, () => body(view, camp, liveChoices(camp, def && def.model), false));
}

function serverDefault(camp, ids) {
    const Server = service(camp, "Server");
    if (!refresh || !Server.IsLive()) return null;
    const res = Server.Resource("/api/model/default", `${refresh.Version()}:${ids}`);
    const data = res && res.json ? res.json.data : null;
    return { generation: res ? res.generation : 0, model: data && data.providerID && data.id ? data : null };
}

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

function startsOn(camp, saved, options, def) {
    const value = saved.defaultModel || (def && def.providerID + "/" + def.id);
    if (!value) return options[0].value;
    if (!options.some((o) => o.value === value)) {
        const entry = service(camp, "Models").List().find((m) => m.providerId + "/" + m.modelId === value);
        const info = def && def.providerID + "/" + def.id === value ? def : null;
        const slash = value.indexOf("/");
        const name = entry?.name || info?.name || value.slice(slash + 1);
        const provider = entry?.providerName || value.slice(0, slash);
        if (!options[0].value) options.shift();
        options.unshift({ value, label: `${name} (${provider})` });
    }
    return value;
}

function body(view, camp, choices, forced) {
    const t = words(camp);
    const I18n = service(camp, "I18n");
    const sizes = squad.SQUAD_SIZES.map((n) => ({ value: n, label: I18n.Number(Number(n)) }));
    const efforts = squad.EFFORT_OPTIONS.map((o) => ({ value: o.value, label: t(`models.page.effort.${o.value}`) }));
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
                row("camp-models-model", true, modelTitle, forced ? t("models.page.model.line") : "Changes in the chat picker apply only to that chat.", control("camp-models-model-select", modelTitle, choices.options, "defaultModel")),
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

async function choose(camp, o) {
    const items = o.options.filter((x) => x.value).map((x) => ({ id: x.value, title: x.label, checked: x.value === o.current }));
    if (items.length === 0) {
        service(camp, "Toast").Info(words(camp)("squad.model.none"));
        return;
    }
    const picked = await service(camp, "Menu").OpenAsync({ anchorKey: o.key, label: o.title, align: "end", items });
    if (o.forced || !picked || (picked === o.current && o.field !== "defaultModel")) return;
    const before = camp.squad.read()[o.field];
    const lane = o.field === "effort" ? "defaultModel" : o.field;
    if (lane !== "defaultModel") camp.squad.update(kept(camp, o.field, picked, o.def));
    const turn = (saving[lane] || Promise.resolve()).then(() => save(camp, o.field, picked, before, o.def));
    saving[lane] = turn.catch(() => {});
    await turn;
}

function kept(camp, field, picked, def) {
    const values = Object.assign({}, liveChoices(camp, def).values, { [field]: picked });
    return { lead: values.lead, count: values.count, crew: values.crew };
}

async function save(camp, field, picked, before, def) {
    const t = words(camp);
    const values = Object.assign({}, liveChoices(camp, def).values, { [field]: picked });
    const defaults = field === "defaultModel" || field === "effort";
    const Process = service(camp, "Process");
    const saved = defaults ? await saveDefault(Process, values, t) : await squad.saveChoiceAsync(Process, field, values);
    if (saved.ok && defaults) camp.squad.update({ defaultModel: values.defaultModel, effort: values.effort });
    if (!saved.ok) {
        if (!defaults && camp.squad.read()[field] === picked) camp.squad.update({ [field]: before });
        service(camp, "Toast").Error(t("models.page.notSaved"), saved.error);
    }
    if (refresh) refresh.Fire();
    camp.actions.bump();
}

function saveDefault(Process, values, t) {
    const slash = values.defaultModel.indexOf("/");
    if (slash < 1 || slash === values.defaultModel.length - 1 || values.defaultModel.includes("#")) {
        return { ok: false, error: t("squad.model.none") };
    }
    return config.write(Process, 'data["model"] = payload', {
        providerID: values.defaultModel.slice(0, slash),
        model: values.defaultModel.slice(slash + 1),
        variant: values.effort,
    });
}

function row(key, first, title, sub, control) {
    return kit.row({ key, first }, [kit.rowMain(title, sub), control]);
}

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

function forcedRow(camp) {
    return camp.forced && camp.forced.module === "view_settings_models" ? camp.forced : null;
}

function words(camp) {
    const I18n = service(camp, "I18n");
    return (key, args) => I18n.T(key, args);
}

function service(camp, name) {
    return camp.ctx.GetService(name);
}

module.exports = { draw, install, sessionModels };

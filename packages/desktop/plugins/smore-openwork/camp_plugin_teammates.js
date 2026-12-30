const team = require("./camp_team");
const faces = require("./camp_faces");
const owners = require("./camp_owners");

const fields = ["id", "pluginId", "name", "role", "faceSvg", "line", "says", "panelId", "slash", "requiresSmoreAuth", "jobs"];
const jobFields = ["id", "title", "line", "choices", "prompt"];
const identifier = /^[a-z][a-z0-9-]{0,63}$/;

function hasOwnKey(value, key) {
    return Object.prototype.hasOwnProperty.call(value, key);
}

function keys(value, expected) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const own = Object.keys(value);
    if (own.length !== expected.length) return false;
    for (let i = 0; i < expected.length; i++) {
        if (!hasOwnKey(value, expected[i])) return false;
    }
    return true;
}

function text(value, limit) {
    return typeof value === "string" && value.trim().length > 0 && value.length <= limit &&
        !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(value);
}

function toList(value) {
    if (Array.isArray(value)) return value;
    if (value && typeof value === "object" && Number.isInteger(value.length) && value.length >= 0) {
        const list = [];
        for (let i = 0; i < value.length; i++) {
            if (!hasOwnKey(value, String(i))) return null;
            list.push(value[i]);
        }
        return list;
    }
    return null;
}

function warnRegistration(input, err) {
    if (typeof console !== "undefined" && console && typeof console.warn === "function") {
        const id = input && typeof input === "object" && input.id ? String(input.id) : "unknown";
        console.warn(`Camp teammate registration failed for ${id}: ${err && err.message ? err.message : err}`);
    }
}

function descriptor(input) {
    const jobs = input && typeof input === "object" ? toList(input.jobs) : null;
    if (!keys(input, fields) || !text(input.id, 64) || !identifier.test(input.id) ||
        /^(?:own-|leader$|home$|constructor$|prototype$)/.test(input.id) ||
        !text(input.pluginId, 64) || !/^smore-[a-z][a-z0-9-]*$/.test(input.pluginId) || input.pluginId === "smore-openwork" ||
        !text(input.panelId, 129) || !input.panelId.startsWith(input.pluginId + ":") ||
        !identifier.test(input.panelId.slice(input.pluginId.length + 1)) ||
        !text(input.slash, 65) || !/^\/[a-z][a-z0-9-]*$/.test(input.slash) ||
        !text(input.name, 40) || !/^[A-Za-z][A-Za-z ’'-]*$/.test(input.name) || !text(input.role, 80) ||
        !text(input.line, 160) || !text(input.says, 160) || typeof input.requiresSmoreAuth !== "boolean" ||
        !jobs || jobs.length > 12) throw new Error("Invalid teammate descriptor");
    const seen = Object.create(null);
    const normalizedJobs = [];
    for (let i = 0; i < jobs.length; i++) {
        const job = jobs[i];
        const choices = job && typeof job === "object" ? toList(job.choices) : null;
        if (!keys(job, jobFields) || !text(job.id, 64) || !identifier.test(job.id) || seen[job.id] ||
            !text(job.title, 80) || !text(job.line, 160) || !text(job.prompt, 512) ||
            !choices || !choices.length || choices.length > 12) {
            throw new Error("Invalid teammate job");
        }
        const seenChoices = Object.create(null);
        for (let j = 0; j < choices.length; j++) {
            const key = choices[j];
            if (!text(key, 24) || !identifier.test(key) || seenChoices[key] || !team.scheduleOf(key)) {
                throw new Error("Invalid teammate job");
            }
            seenChoices[key] = true;
        }
        seen[job.id] = true;
        normalizedJobs.push({
            id: job.id,
            title: job.title,
            line: job.line,
            choices: choices.slice(),
            prompt: job.prompt,
        });
    }
    if (typeof input.faceSvg !== "string" || input.faceSvg.length > 16384) throw new Error("Invalid SVG face");
    return team.clone({
        id: input.id,
        pluginId: input.pluginId,
        name: input.name,
        role: input.role,
        faceSvg: input.faceSvg,
        line: input.line,
        says: input.says,
        panelId: input.panelId,
        slash: input.slash,
        requiresSmoreAuth: input.requiresSmoreAuth,
        jobs: normalizedJobs,
    });
}

function install(camp) {
    if (camp.forced) return;
    const { ctx, changed } = camp;
    const Contracts = ctx.GetService("Contracts");
    const System = ctx.GetService("System");
    const entries = new Map();
    let disposed = false;

    function refresh(preset) {
        if (disposed) return;
        try {
            owners.refreshPlugin(preset);
        } catch {
            console.warn("Camp could not refresh the teammate’s session label");
        }
        changed.Fire();
    }

    function register(input) {
        try {
            if (disposed || entries.size >= 64) throw new Error("Teammate registration unavailable");
            const data = descriptor(input);
            if (team.PRESETS.some((p) => p.id === data.id || p.name.toLowerCase() === data.name.trim().toLowerCase() ||
                p.panelId === data.panelId || p.slash === data.slash)) throw new Error("Duplicate teammate");
            const handle = System.RandomId();
            if (!handle || entries.has(handle)) throw new Error("Teammate registration unavailable");
            const face = faces.add(data.id, data.faceSvg);
            const preset = team.addPlugin(data, face);
            entries.set(handle, { data, preset });
            refresh(preset);
            return handle;
        } catch (err) {
            warnRegistration(input, err);
            throw err;
        }
    }

    function unregister(handle) {
        const entry = entries.get(handle);
        if (!entry) return false;
        entries.delete(handle);
        team.removePlugin(entry.preset);
        faces.remove(entry.preset.face);
        refresh(entry.preset);
        return true;
    }

    function list() {
        return Array.from(entries.values(), ({ data, preset }) => ({ ...team.clone(data), badge: preset.badge }));
    }

    function setBadge(handle, count) {
        const entry = entries.get(handle);
        if (!entry || !Number.isSafeInteger(count) || count < 0) return false;
        if (entry.preset.badge !== count) {
            entry.preset.badge = count;
            changed.Fire();
        }
        return true;
    }

    const contribution = Contracts.Provide("camp.teammates", { register, unregister, list, setBadge });
    ctx.AddSlot?.({
        id: "camp-plugin-teammate-panel",
        at: "session.header",
        order: 28,
        render(view, props) {
            if (disposed || !props || !props.sessionId || !camp.team || typeof camp.team.read !== "function") return null;
            changed.Version();
            const saved = camp.team.read().members || [];
            const member = saved.find((item) => item && item.sessionId === props.sessionId);
            const preset = member ? team.pluginFor(member) : null;
            if (!preset || !team.isPanelOnlyPlugin(preset)) return null;
            const Layout = (() => {
                try { return ctx.GetService("Layout"); } catch (_) { return null; }
            })();
            const kit = require("./kit");
            kit.begin?.(view);
            const shown = Boolean(Layout && typeof Layout.PanelState === "function" && Layout.PanelState(preset.panelId, props.sessionId) === "visible");
            const label = `Open ${preset.name} panel`;
            const text = props.compact ? preset.name : `Open ${preset.name}`;
            const onPress = view.Handler(() => {
                if (disposed) return;
                if (Layout && typeof Layout.TogglePanel === "function" && preset.panelId) {
                    Layout.TogglePanel(preset.panelId, { sessionId: props.sessionId });
                } else {
                    team.openPluginPanel(preset, { Layout });
                }
            });
            return kit.reviewButton
                ? kit.reviewButton({ key: `plugin-panel-${preset.id}`, on: shown, text, label, help: preset.slash || label, onPress })
                : kit.button({ key: `plugin-panel-${preset.id}`, text, label, help: preset.slash || label, variant: "outline", size: "sm", onPress });
        },
    });
    ctx.Disposing.Connect(() => {
        if (disposed) return;
        disposed = true;
        for (const handle of entries.keys()) unregister(handle);
        contribution.Withdraw();
    });
    camp.teammates = { members: team.sidebarMembers };
}

module.exports = { install, descriptor };

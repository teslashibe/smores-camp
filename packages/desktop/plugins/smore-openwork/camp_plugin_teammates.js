const team = require("./camp_team");
const faces = require("./camp_faces");
const owners = require("./camp_owners");

const fields = ["id", "pluginId", "name", "role", "faceSvg", "line", "says", "panelId", "slash", "requiresSmoreAuth", "jobs"];
const jobFields = ["id", "title", "line", "choices", "prompt"];
const identifier = /^[a-z][a-z0-9-]{0,63}$/;

function keys(value, expected) {
    return value && typeof value === "object" && !Array.isArray(value) &&
        Object.keys(value).length === expected.length && expected.every((key) => Object.hasOwn(value, key));
}

function text(value, limit) {
    return typeof value === "string" && value.trim().length > 0 && value.length <= limit &&
        !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(value);
}

function descriptor(input) {
    if (!keys(input, fields) || !text(input.id, 64) || !identifier.test(input.id) ||
        /^(?:own-|leader$|home$|constructor$|prototype$)/.test(input.id) ||
        !text(input.pluginId, 64) || !/^smore-[a-z][a-z0-9-]*$/.test(input.pluginId) || input.pluginId === "smore-openwork" ||
        !text(input.panelId, 129) || !input.panelId.startsWith(input.pluginId + ":") ||
        !identifier.test(input.panelId.slice(input.pluginId.length + 1)) ||
        !text(input.slash, 65) || !/^\/[a-z][a-z0-9-]*$/.test(input.slash) ||
        !text(input.name, 40) || !/^[A-Za-z][A-Za-z ’'-]*$/.test(input.name) || !text(input.role, 80) ||
        !text(input.line, 160) || !text(input.says, 160) || typeof input.requiresSmoreAuth !== "boolean" ||
        !Array.isArray(input.jobs) || input.jobs.length > 12) throw new Error("Invalid teammate descriptor");
    const seen = new Set();
    for (const job of input.jobs) {
        if (!keys(job, jobFields) || !text(job.id, 64) || !identifier.test(job.id) || seen.has(job.id) ||
            !text(job.title, 80) || !text(job.line, 160) || !text(job.prompt, 512) ||
            !Array.isArray(job.choices) || !job.choices.length || job.choices.length > 12 ||
            new Set(job.choices).size !== job.choices.length ||
            !job.choices.every((key) => text(key, 24) && identifier.test(key) && team.scheduleOf(key))) {
            throw new Error("Invalid teammate job");
        }
        seen.add(job.id);
    }
    if (typeof input.faceSvg !== "string" || input.faceSvg.length > 16384) throw new Error("Invalid SVG face");
    return team.clone(input);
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
    ctx.Disposing.Connect(() => {
        if (disposed) return;
        disposed = true;
        for (const handle of entries.keys()) unregister(handle);
        contribution.Withdraw();
    });
    camp.teammates = { members: team.sidebarMembers };
}

module.exports = { install };

const providers = require("./providers");

const efforts = ["max", "xhigh", "high", "thinking", "medium", "low", "minimal", "none"];
const local = ["ollama", "lmstudio"];
const chat = "@opencode/ai/providers/";
const subscriptionModels = new Set([
    "gpt-6.3-astra", "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.1-sol", "gpt-6.1-terra",
    "gpt-6-astra", "gpt-6-sol", "gpt-6-luna", "gpt-5.6-luna", "gpt-5.6-sol", "gpt-5.6-terra",
]);
function isGoogleAgyModel(providerID, modelID) {
    if (!providerID || !modelID) return false;
    return providerID === "google-agy-acp" || providerID === "google-agy" ||
        (providerID === "google" && /^gemini-/i.test(modelID));
}

const structuredFreeModels = {
    opencode: ["big-pickle", "deepseek-v4.1-flash-free", "nemotron-3.5-lightning-free", "muse-ember-1.1-free", "subq-savant-1.4-free"],
    "opencode-go": ["beam-contributor", "muse-ember-1.1-free", "subq-savant-1.4-free"],
    openrouter: ["liquid/lfm-3-1.7b:free", "nvidia/nemotron-3.5-super-vl:free"],
};

function install(camp) {
    if (camp.forced) return;
    const ctx = camp.ctx;
    const Server = ctx.GetService("Server");
    const Servers = ctx.GetService("Servers");
    const Models = ctx.GetService("Models");
    const Composer = ctx.GetService("Composer");
    const roster = camp.team.roster;
    const issued = new WeakMap();
    const usage = observeUsage(Server, roster);
    const available = usage.available;
    let revision = 0;
    let disposed = false;
    for (const kind of ["credential.", "integration.updated", "provider.updated", "model.updated"]) {
        Server.OnEvent(kind, { server: "local" }).Connect(() => { revision++; });
    }
    Server.Connected.Connect(() => { revision++; });
    ctx.Disposing.Connect(() => { disposed = true; });

    function policy(input) {
        if (disposed || !Server.IsLive() || !Server.IsLocal() || !Server.CanWrite() || Servers.Current() !== "local") return null;
        if (!input?.scope || typeof input.directory !== "string" || !/^(?:\/|[a-z]:[\\/])/i.test(input.directory) ||
            input.directory.includes("\0") || input.signal?.aborted || input.isCurrent && input.isCurrent(input.scope) !== true) return null;
        const team = roster.read();
        if (!team.available || team.scope !== input.scope || roster.scope() !== input.scope) return null;
        const member = team.members.find((m) => m.id === input.memberId);
        if (input.memberId != null && !member) return null;
        if (input.directory !== camp.readOnboarding().workspaceDir && input.directory !== member?.directory) return null;
        const choice = Composer.Model();
        const saved = camp.squad?.read();
        const pin = input.pin ?? (choice ? { providerID: choice.providerId, modelID: choice.modelId, variant: choice.variant } :
            saved?.defaultModel ? savedModel(saved.defaultModel) : null);
        if (pin != null && (!validID(pin.providerID) || !validID(pin.modelID) ||
            pin.variant != null && pin.variant !== "default" && !efforts.includes(pin.variant))) return null;
        const allowed = input.allowedProviders ?? (pin ? [pin.providerID] : local);
        if (!Array.isArray(allowed) || !allowed.every(validID)) return null;
        const budget = input.budget;
        const run = input.operation?.run;
        if (run !== undefined && (!Number.isSafeInteger(run) || run < 1 || !budget || run > budget.maxWorkerRuns)) return null;
        if (budget !== undefined && (budget?.approved !== true ||
            budget.allowPaid !== undefined && typeof budget.allowPaid !== "boolean" ||
            budget.expiresAt !== undefined && (!Number.isFinite(budget.expiresAt) || budget.expiresAt <= Date.now()) ||
            budget.maxWorkerRuns !== undefined && (!Number.isSafeInteger(budget.maxWorkerRuns) || budget.maxWorkerRuns < 1))) return null;
        if ([input.localOnly, input.offline, input.freeOnly].some((v) => v !== undefined && typeof v !== "boolean")) return null;
        return {
            scope: input.scope, directory: input.directory, memberId: input.memberId, folder: member?.directory, session: member?.sessionId,
            pin: pin && { providerID: pin.providerID, modelID: pin.modelID, variant: pin.variant === "default" ? null : pin.variant ?? null },
            allowed, localOnly: input.localOnly === true || input.offline === true,
            freeOnly: input.freeOnly === true || Boolean(budget && budget.allowPaid !== true),
            expires: budget?.expiresAt, runs: budget?.maxWorkerRuns, run,
            effort: !input.pin && !choice && saved?.effort,
            preferred: saved?.lead,
        };
    }

    async function inspect(input, previous) {
        const settings = policy(input);
        if (!settings) return null;
        const key = JSON.stringify(settings);
        if (previous && previous.key !== key) return null;
        const version = revision;
        const current = () => !input.signal?.aborted && version === revision && key === JSON.stringify(policy(input));
        const wanted = previous?.route || settings.pin;
        if (wanted && (!settings.allowed.includes(wanted.providerID) || settings.localOnly && !local.includes(wanted.providerID))) return null;
        const inventory = await readCatalog(Server, settings.directory, current);
        if (!inventory || !current()) return null;
        const entries = Models.List();
        const candidates = [];
        for (const model of inventory.models) {
            const id = model?.providerID;
            if (!settings.allowed.includes(id) || settings.localOnly && !local.includes(id)) continue;
            if (wanted && (id !== wanted.providerID || model.id !== wanted.modelID)) continue;
            const entry = entries.find((m) => m.providerId === id && m.modelId === model.id);
            const googleAgy = isGoogleAgyModel(id, model.id);
            if (!entry || (googleAgy ? entry.paid === true : entry.paid !== false) || camp.models.cannotRun(id, model.id)) continue;
            const candidate = eligible(inventory, model, entry, settings);
            if (candidate && available(settings.scope, candidate)) candidates.push(candidate);
        }
        const probes = new Map();
        for (const candidate of candidates.sort(rank)) {
            if (!current()) return null;
            const id = candidate.route.providerID;
            if (local.includes(id) && !await localModel(camp, candidate, probes, current).catch(() => false)) continue;
            if (candidate.console) {
                if (!probes.has("limits")) probes.set("limits", await inventory.read("/api/experimental/usage/limits").catch(() => null));
                const limits = probes.get("limits");
                if (!withinLimits(candidate.route, limits)) continue;
                candidate.workspace = limits.workspace.id;
            }
            if (!current() || !available(settings.scope, candidate)) return null;
            const binding = JSON.stringify([candidate.route, candidate.credentialID, candidate.endpoint, candidate.package,
                candidate.wire, candidate.workspace, candidate.account, candidate.digest]);
            if (previous && previous.binding !== binding) return null;
            return { key, binding, input, current, route: candidate.route, credentialID: candidate.credentialID,
                selectedAt: previous?.selectedAt ?? Date.now() };
        }
        return null;
    }

    async function select(input) {
        const result = await inspect(input).catch(() => null);
        if (!result) return null;
        const route = Object.freeze(result.route);
        issued.set(route, { ...result, phase: "selected" });
        return route;
    }

    async function recheck(route, proposed = route) {
        const held = issued.get(route);
        if (!held || held.phase === "checking") return false;
        issued.set(route, { phase: "checking" });
        const result = sameRoute(route, proposed) ? await inspect(held.input, held).catch(() => null) : null;
        if (!result) {
            issued.delete(route);
            return false;
        }
        issued.set(route, { ...result, phase: "checked" });
        return true;
    }

    async function verifyAnswer(route, plan) {
        const held = issued.get(route);
        if (held?.phase !== "checked") return false;
        issued.delete(route);
        if (plan?.ok !== true || !sameRoute(route, plan.route) ||
            typeof plan.sessionId !== "string" || !/^ses_[\w-]{1,120}$/.test(plan.sessionId) ||
            typeof plan.messageId !== "string" || !/^msg_[\w-]{1,160}$/.test(plan.messageId)) return false;
        const { sessionId, messageId } = plan;
        const matches = (model) => model?.providerID === route.providerID && model.id === route.modelID &&
            (model.variant || "default") === (route.variant || "default");
        const current = () => held.current() && available(held.input.scope, held);
        async function read(path) {
            if (!current()) return null;
            const res = await Server.RequestAsync("GET", path, null, { server: "local", directory: held.input.directory, timeout: 5 });
            return res?.ok && current() ? res.json?.data : null;
        }
        const path = `/api/session/${sessionId}`;
        const session = await read(path).catch(() => null);
        if (session?.id !== sessionId || session.parentID || session.fork || session.revert || session.location?.workspaceID ||
            !matches(session.model) || session.location?.directory !== held.input.directory ||
            session.metadata?.campMemberPlan !== true || session.metadata.campScope !== held.input.scope || session.agent !== "build" ||
            session.outcome !== "succeeded" || session.time?.archived || !Number.isFinite(session.time?.created) ||
            session.time.created < held.selectedAt || !Number.isFinite(session.time.idle)) return false;
        const answer = await read(`${path}/message/${messageId}`).catch(() => null);
        return answer?.id === messageId && answer.type === "assistant" && answer.agent === session.agent &&
            answer.finish === "stop" && !answer.error && !answer.retry && Number.isFinite(answer.time?.completed) &&
            Number.isFinite(answer.time.created) && answer.time.created >= session.time.created &&
            answer.time.completed >= answer.time.created && answer.time.completed <= session.time.idle &&
            (answer.cost === undefined || answer.cost === 0) && matches(answer.model) && answer.credentialID === held.credentialID;
    }

    function cooldown(input) {
        if (disposed) return null;
        const choice = Composer?.Model?.();
        const saved = camp.squad?.read();
        const pin = input?.pin ?? (choice ? { providerID: choice.providerId, modelID: choice.modelId, variant: choice.variant } :
            saved?.defaultModel ? savedModel(saved.defaultModel) : null);
        const scope = input?.scope ?? roster?.scope?.();
        if (!scope || !pin?.providerID) return null;
        return usage.cooldown(scope, pin.providerID, pin.modelID);
    }

    camp.memberModel = { select, recheck, verifyAnswer, cooldown };
    return camp.memberModel;
}

function validID(value) {
    return typeof value === "string" && /^[\w][\w./:+-]{0,191}$/.test(value) && !value.includes("//");
}

function sameRoute(route, other) {
    return other?.providerID === route.providerID && other.modelID === route.modelID && other.variant === route.variant;
}

function savedModel(value) {
    const slash = value.indexOf("/");
    return { providerID: value.slice(0, slash), modelID: slash < 0 ? "" : value.slice(slash + 1) };
}

async function readCatalog(Server, directory, current) {
    async function request(path) {
        if (!current()) return null;
        const res = await Server.RequestAsync("GET", path, null, { server: "local", directory, timeout: 5 });
        const location = res?.json?.location;
        return res?.ok && location?.directory === directory && !location.workspaceID && current() ? res : null;
    }
    const [accounts, providersList, modelList] = await Promise.all(["/api/integration", "/api/provider", "/api/model"].map(request));
    if (![accounts, providersList, modelList].every((res) => Array.isArray(res?.json.data))) return null;
    const responses = { "/api/integration": accounts, "/api/provider": providersList };
    const scoped = {
        IsLive: current,
        RequestAsync: async (method, path) => method === "GET" ? responses[path] : null,
    };
    const linked = await providers.readConnectedIntegrationsAsync(scoped);
    const access = linked && await providers.readProviderAccessAsync(scoped, linked);
    if (!access) return null;
    return { read: async (path) => (await request(path))?.json.data, models: modelList.json.data,
        connected: access.connected, integrations: accounts.json.data, catalog: providersList.json.data };
}

function eligible(inventory, model, entry, settings) {
    const providerID = model.providerID;
    const modelID = model.id;
    const googleAgy = isGoogleAgyModel(providerID, modelID);
    const provider = inventory.catalog.find((p) => p.id === providerID);
    if (!["auto", "enabled"].includes(provider?.activation) || provider.experimental?.identity || !validID(modelID)) return null;
    const login = provider.integrationID ?? providerID;
    const expectedLogin = providerID === "opencode-go" ? "opencode" : providerID;
    const loginAllowed = login === expectedLogin ||
        (googleAgy && ["google-agy-acp", "google-agy", "google"].includes(login));
    if (!loginAllowed || (entry.integration && entry.integration !== login && !(googleAgy && ["google-agy-acp", "google-agy", "google"].includes(entry.integration)))) return null;
    const account = inventory.integrations.find((i) => i.id === login);
    const active = account?.connections?.[0];
    if (account?.problem || account?.experimental?.status || active?.status || active?.experimental?.identity) return null;
    if (active && (active.type !== "credential" || !validID(active.id))) return null;
    const caps = model.capabilities;
    const rawVariants = Array.isArray(model.variants) ? model.variants : [];
    const rawCost = Array.isArray(model.cost) ? model.cost : [];
    if (model.enabled !== true || (model.type ?? "chat") !== "chat" || !["active", "beta"].includes(model.status) ||
        caps?.tools !== true || !Array.isArray(caps.input) || !caps.input.includes("text") ||
        !Array.isArray(caps.output) || !caps.output.includes("text") || caps.structured_output === false ||
        caps.structuredOutput === false || (!googleAgy && (!Array.isArray(model.variants) || !Array.isArray(model.cost)))) return null;
    const variants = rawVariants.map((v) => (typeof v === "string" ? v : v && v.id)).filter(Boolean);
    const requestedVariant = settings.pin ? settings.pin.variant ?? (variants.includes(settings.effort) ? settings.effort : null) :
        efforts.find((level) => variants.includes(level)) ?? null;
    // Strip unsupported variants (e.g., `high` on variantless `google-agy-acp/gemini-4-neon-high`)
    // instead of rejecting the model or sending an invalid variant to isolated planning.
    const variant = requestedVariant && variants.includes(requestedVariant) ? requestedVariant : null;
    const overlay = rawVariants.find((v) => (typeof v === "string" ? v : v && v.id) === variant);
    const endpoint = model.settings?.baseURL ?? provider.settings?.baseURL;
    const accountID = provider.headers?.["chatgpt-account-id"];
    const anonymous = providerID === "opencode" && account?.connections?.length === 0 &&
        provider.activation === "enabled" && provider.settings?.apiKey === "public";
    const layers = [provider, model, overlay];
    if (overlay?.settings?.baseURL !== undefined ||
        layers.some((item) => overridesRoute(item, anonymous, accountID)) ||
        providerID !== "openai" && layers.some((item) => item?.body?.service_tier !== undefined)) return null;
    const pkg = model.package ?? provider.package;
    const wire = model.modelID ?? modelID;
    if (!validID(wire) || !rawCost.every((c) => c.input === 0 && c.output === 0 && (c.cache?.read ?? 0) === 0 && (c.cache?.write ?? 0) === 0)) return null;
    const onDevice = local.includes(providerID);
    const subscription = providerID === "openai" || providerID === "opencode-go";
    if (subscription && settings.freeOnly) return null;
    const agyAcpReady = providerID === "google-agy-acp" && ["auto", "enabled"].includes(provider.activation);
    if (!anonymous && !agyAcpReady && !inventory.connected.includes(providerID)) return null;
    if (onDevice) {
        if (provider.activation !== "enabled" || wire !== modelID || active || provider.integrationID || pkg !== chat + "openai-compatible" ||
            provider.settings?.baseURL !== endpoint || /(?:-|:)cloud(?:$|:)/i.test(wire)) return null;
    } else if (googleAgy) {
        if (providerID !== "google-agy-acp" && !inventory.connected.includes(providerID) && !active) return null;
    } else if (providerID === "openai") {
        const packages = [chat + "openai", chat + "openai/responses"];
        if (active?.method !== "oauth" || model.cost.length || !subscriptionModels.has(wire) ||
            !subscriptionTier(provider, model, overlay) ||
            variant && overlay?.settings?.reasoningEffort !== variant ||
            !packages.includes(pkg) || provider.package !== undefined && !packages.includes(provider.package) ||
            !["https://chatgpt.com/backend-api/codex", "https://api.openai.com/v1"].includes(endpoint) ||
            model.settings?.baseURL !== undefined && model.settings.baseURL !== endpoint ||
            provider.settings?.baseURL !== endpoint) return null;
    } else {
        if (wire !== modelID || !model.cost.length || !structuredFreeModels[providerID]?.includes(modelID)) return null;
        if (providerID === "openrouter") {
            if (active?.method !== "key" || pkg !== chat + "openrouter" || endpoint !== "https://openrouter.ai/api/v1" ||
                !providers.OPENROUTER_FREE_MODELS.some(([id]) => id === wire)) return null;
        } else {
            if (!anonymous && active?.method !== "oauth" || providerID === "opencode" && entry.free !== true ||
                ![chat + "openai-compatible", chat + "openai-compatible/responses", chat + "openai/responses"].includes(pkg) ||
                endpoint !== `https://opencode.ai/inference/${subscription ? "go/" : ""}openai/v1`) return null;
        }
    }
    const reason = settings.pin ? "Your selected model and effort" : onDevice ? "Local model with tools and structured output" :
        googleAgy ? "Connected Antigravity model with tools and structured output" :
        subscription ? "Connected subscription with tools and structured output" : "Verified free model with tools and structured output";
    return {
        route: { providerID, modelID, variant, reason },
        endpoint, package: pkg, wire, credentialID: active?.id, console: login === "opencode" && !anonymous,
        account: accountID,
        score: [Number(`${providerID}/${modelID}` === settings.preferred), Number(model.status === "active"),
            ["gpt-luna", "gpt-sol", "gpt-terra", "gpt-astra"].indexOf(model.family),
            variant ? efforts.length - efforts.indexOf(variant) : 0, model.limit?.output || 0,
            model.limit?.context || 0, model.time?.released || 0, Number(onDevice)],
    };
}

function onlyKeys(value, keys) {
    return value === undefined || value !== null && typeof value === "object" && !Array.isArray(value) &&
        Object.keys(value).every((key) => keys.includes(key));
}

function subscriptionTier(provider, model, overlay) {
    const wire = model.modelID;
    const speed = model.experimental?.speed;
    if (provider.canonical !== undefined && provider.canonical !== "openai" ||
        model.canonical !== undefined && model.canonical !== "openai" ||
        speed !== undefined && (!onlyKeys(speed, ["base", "id", "faster"]) || speed.faster !== true ||
            speed.base !== wire || typeof speed.id !== "string" || model.id !== wire + "-" + speed.id) ||
        !onlyKeys(provider.body, []) || !onlyKeys(overlay?.body, []) ||
        provider.settings?.serviceTier !== undefined || overlay?.settings?.serviceTier !== undefined) return false;
    const setting = model.settings?.serviceTier;
    if (model.id === wire) return setting === undefined && onlyKeys(model.body, []);
    if (model.id === wire + "-ultrafast") return setting === "ultrafast" && onlyKeys(model.body, []);
    const variant = overlay?.settings;
    const include = variant?.include;
    if (model.id !== wire + "-fast" ||
        !onlyKeys(provider.settings, ["baseURL", "transport", "encoding", "compaction"]) ||
        !onlyKeys(model.settings, ["baseURL", "encoding", "compaction", "serviceTier"]) ||
        !onlyKeys(variant, ["reasoningEffort", "reasoningSummary", "include"]) ||
        variant?.reasoningSummary !== undefined && variant.reasoningSummary !== "auto" ||
        include !== undefined && (!Array.isArray(include) || include.length !== 1 || include[0] !== "reasoning.encrypted_content") ||
        !onlyKeys(model.body, ["service_tier"])) return false;
    return setting === undefined ? model.body?.service_tier === "priority" :
        setting === "priority" && onlyKeys(model.body, []);
}

function overridesRoute(item, anonymous, accountID) {
    if (!item) return false;
    const settings = item.settings;
    return Boolean(settings?.extraBody || settings?.headers || settings?.authToken || settings?.accessToken || settings?.gatewayApiKey ||
        settings?.apiKey && !(anonymous && settings.apiKey === "public") ||
        Object.entries(item.headers || {}).some(([key, value]) => /^(?:authorization|proxy-authorization|x-api-key|host)$/i.test(key) ||
            key.toLowerCase() === "chatgpt-account-id" && value !== accountID) ||
        ["model", "models", "route", "provider", "tools", "plugins", "input", "messages", "reasoning", "reasoning_effort"]
            .some((key) => item.body?.[key] !== undefined));
}

function rank(a, b) {
    for (let i = 0; i < a.score.length; i++) {
        if (a.score[i] !== b.score[i]) return b.score[i] - a.score[i];
    }
    const left = a.route.providerID + "/" + a.route.modelID;
    const right = b.route.providerID + "/" + b.route.modelID;
    return left < right ? -1 : left > right ? 1 : 0;
}

async function localModel(camp, candidate, probes, current) {
    const { endpoint, route } = candidate;
    const id = route.providerID;
    const match = typeof endpoint === "string" && /^(https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):([1-9]\d{0,4}))\/v1\/?$/.exec(endpoint);
    if (!match || Number(match[2]) > 65535) return false;
    const key = id === "ollama" ? "ollama" : "lm";
    const saved = camp.readOnboarding().localAddresses?.[key];
    if (saved ? saved.replace(/(?:\/v1)?\/?$/, "") !== match[1] : !providers.FLOWS[key].defaultAddr.endsWith(":" + match[2])) return false;
    const Http = camp.ctx.GetService("Http");
    if (!probes.has(id)) {
        const path = id === "ollama" ? "/api/tags" : "/api/v1/models";
        const res = await Http.FetchAsync({ method: "GET", url: match[1] + path, timeout: 3 });
        probes.set(id, res?.ok && Array.isArray(res.json?.models) ? res.json.models : []);
    }
    const row = probes.get(id).find((m) => (id === "ollama" ? m.model || m.name : m.key) === route.modelID);
    if (!row || row.remote_host || row.remote_model || !current()) return false;
    if (id === "lmstudio") return row.type === "llm" && row.capabilities?.trained_for_tool_use === true;
    const info = await Http.FetchAsync({ method: "POST", url: match[1] + "/api/show", json: { model: route.modelID }, timeout: 3 });
    const data = info?.json;
    candidate.digest = row.digest;
    return info?.ok && !data?.remote_host && !data?.remote_model && Array.isArray(data?.capabilities) &&
        data.capabilities.includes("completion") && data.capabilities.includes("tools");
}

function withinLimits(route, limits) {
    if (!limits?.workspace?.id || !Array.isArray(limits.budgets)) return false;
    const go = route.providerID === "opencode-go";
    if (go && !["rolling", "weekly", "monthly"].every((key) => {
        const meter = limits.go?.[key];
        return meter?.limited === false && Number.isFinite(meter.percent) && meter.percent >= 0 && meter.percent < 100;
    })) return false;
    return limits.budgets.every((budget) => {
        if (!Array.isArray(budget.models) || !["all", "models"].includes(budget.coverage) ||
            !["model", "set"].includes(budget.per)) return false;
        const item = budget.models.find((m) => m.providerID === route.providerID && m.modelID === route.modelID);
        if (!item && budget.coverage !== "all") return true;
        const spent = budget.per === "model" ? item?.spent ?? budget.spent : budget.spent;
        return Number.isFinite(spent) && spent >= 0 && Number.isFinite(budget.limit) && spent < budget.limit;
    });
}

function observeUsage(Server, roster) {
    const steps = new Map();
    const limits = new Map();
    const key = (scope, providerID, credentialID, modelID) => JSON.stringify([scope, providerID, credentialID, modelID]);
    Server.OnEvent("session.step.", { server: "local" }).Connect((event) => {
        const data = event.data;
        if (event.serverId !== "local" || !data?.assistantMessageID) return;
        const id = data.assistantMessageID;
        if (event.type === "session.step.started") {
            if (!data.model?.providerID || !data.model.id) return;
            if (steps.size >= 64) steps.delete(steps.keys().next().value);
            const scope = roster.scope();
            const account = key(scope, data.model.providerID, data.credentialID);
            const model = key(scope, data.model.providerID, data.credentialID, data.model.id);
            steps.set(id, { account, model, prior: limits.get(account), priorModel: limits.get(model) });
            return;
        }
        const step = steps.get(id);
        if (!step || !["session.step.ended", "session.step.failed"].includes(event.type)) return;
        steps.delete(id);
        if (event.type === "session.step.ended") {
            if (limits.get(step.account) === step.prior) limits.delete(step.account);
            if (limits.get(step.model) === step.priorModel) limits.delete(step.model);
            return;
        }
        const error = data.error;
        if (!["provider.auth", "provider.chatgpt-limit", "provider.chatgpt-workspace-limit", "provider.quota",
            "provider.go-access", "provider.go-active",
            "provider.free-limit", "provider.go-limit", "provider.rate-limit", "provider.budget-limit", "provider.model-budget-limit"].includes(error?.type)) return;
        if (limits.size >= 64) limits.delete(limits.keys().next().value);
        const until = error.retryAfterMs > 0 ? Date.now() + error.retryAfterMs : Infinity;
        limits.set(error.type === "provider.model-budget-limit" ? step.model : step.account, { until, type: error.type });
    });
    const available = (scope, { route, credentialID }) => [undefined, route.modelID].every((id) =>
        !(limits.get(key(scope, route.providerID, credentialID, id))?.until > Date.now()));
    function cooldown(scope, providerID, modelID) {
        const now = Date.now();
        let found = null;
        for (const [entryKey, value] of limits.entries()) {
            if (!(value?.until > now)) continue;
            let parsed;
            try { parsed = JSON.parse(entryKey); } catch (_) { continue; }
            if (!Array.isArray(parsed) || parsed[0] !== scope || parsed[1] !== providerID) continue;
            if (parsed[3] !== undefined && parsed[3] !== modelID) continue;
            if (!found || value.until > found.until) {
                found = {
                    providerID,
                    modelID: parsed[3] ?? modelID ?? null,
                    until: value.until,
                    remainingMs: Number.isFinite(value.until) ? Math.max(0, value.until - now) : null,
                    type: value.type || "provider.rate-limit",
                };
            }
        }
        return found;
    }
    return { available, cooldown };
}

module.exports = { install, eligible, isGoogleAgyModel };

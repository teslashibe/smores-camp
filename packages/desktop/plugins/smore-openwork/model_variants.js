// Model variant validation and OpenRouter filtering shared across Settings -> Models,
// draft session initialization, Squad saves, and teammate session defaults.

const KNOWN_EFFORTS = Object.freeze(["minimal", "low", "medium", "high", "xhigh", "max"]);
const SUFFIX_EFFORT = /-(?:minimal|low|medium|high|xhigh|max)$/i;

function isOpenRouterProvider(providerId) {
    return providerId === "openrouter" || providerId === "openrouter-free";
}

function parseModelKey(value) {
    const raw = String(value || "").trim();
    const slash = raw.indexOf("/");
    if (slash < 1 || slash === raw.length - 1 || raw.includes("#")) return null;
    return { providerID: raw.slice(0, slash), modelID: raw.slice(slash + 1) };
}

function variantsOfModel(spec) {
    if (!spec || !Array.isArray(spec.variants)) return [];
    const out = [];
    for (let i = 0; i < spec.variants.length; i++) {
        const entry = spec.variants[i];
        const id = typeof entry === "string" ? entry.trim() : entry && typeof entry.id === "string" ? entry.id.trim() : "";
        if (id && !out.includes(id)) out.push(id);
    }
    return out;
}

function findModelSpec(serverModels, providerID, modelID) {
    if (!Array.isArray(serverModels) || !providerID || !modelID) return null;
    for (let i = 0; i < serverModels.length; i++) {
        const item = serverModels[i];
        if (!item) continue;
        const pid = item.providerID || item.providerId;
        const mid = item.id || item.modelId;
        if (pid === providerID && mid === modelID) return item;
    }
    return null;
}

// Returns the list of supported variant ids when the model is found in `serverModels` (or on
// `fallbackEntry`), or `null` when schema metadata has not been loaded yet.
function supportedVariantsFor(serverModels, providerID, modelID, fallbackEntry) {
    const spec = findModelSpec(serverModels, providerID, modelID);
    if (spec) return variantsOfModel(spec);
    if (fallbackEntry && Array.isArray(fallbackEntry.variants)) return variantsOfModel(fallbackEntry);
    return null;
}

// Models whose provider or model ID already bakes effort into the model ID (such as
// `google-agy-acp/gemini-4-neon-high`) must never receive a speculative effort variant before
// server schema metadata arrives.
function likelyVariantless(providerID, modelID) {
    if (!providerID || !modelID) return false;
    if (providerID === "google-agy-acp") return true;
    return SUFFIX_EFFORT.test(modelID);
}

// Normalizes `requestedVariant` against the model's supported variants.
// Returns `""` (Default / omit variant) whenever the model defines 0 variants or does not support
// the requested variant.
function resolveVariantForModel(serverModels, providerID, modelID, requestedVariant, fallbackEntry) {
    const req = typeof requestedVariant === "string" ? requestedVariant.trim() : "";
    if (!req || req === "default") return "";
    const supported = supportedVariantsFor(serverModels, providerID, modelID, fallbackEntry);
    if (supported !== null) {
        return supported.includes(req) ? req : "";
    }
    if (likelyVariantless(providerID, modelID)) return "";
    return KNOWN_EFFORTS.includes(req) ? req : "";
}

function sanitizeModelChoice(choice, serverModels) {
    if (!choice || !choice.providerId || !choice.modelId) return choice;
    const normalized = resolveVariantForModel(serverModels, choice.providerId, choice.modelId, choice.variant, choice);
    if (!normalized) {
        if (!choice.variant) return choice;
        const copy = Object.assign({}, choice);
        delete copy.variant;
        return copy;
    }
    if (choice.variant === normalized) return choice;
    return Object.assign({}, choice, { variant: normalized });
}

function applyComposerModel(Composer, providerId, modelId, variant) {
    if (!Composer || typeof Composer.SetModel !== "function" || !providerId || !modelId) return;
    const clean = typeof variant === "string" && variant && variant !== "default" ? variant : "";
    Composer.SetModel(providerId, modelId, clean || undefined);
    if (typeof Composer.SetVariant === "function") {
        if (!clean) {
            Composer.SetVariant("");
        } else if (Composer.SetVariant(clean) === false) {
            Composer.SetVariant("");
        }
    }
}

module.exports = {
    KNOWN_EFFORTS,
    isOpenRouterProvider,
    parseModelKey,
    variantsOfModel,
    findModelSpec,
    supportedVariantsFor,
    likelyVariantless,
    resolveVariantForModel,
    sanitizeModelChoice,
    applyComposerModel,
};

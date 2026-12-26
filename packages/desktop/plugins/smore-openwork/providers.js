// Provider catalog, live Ollama / LM Studio probes, and live OpenCode server integration
// wiring for Set-up Step 2 (`DesktopModels.dc.html`, `DesktopVenice.dc.html`, `DesktopConnect*.dc.html`).

const config = require("./config");

// The plugin's catalog (`locales/`), handed over once as the window half starts (`useCatalog`,
// from the platforms step's `install`). Every sentence this file answers with is a catalog key.
let I18n = null;

function useCatalog(service) {
    I18n = service;
}

function say(key, args) {
    return I18n ? I18n.T(key, args) : key;
}

// The accounts in the order of `DesktopModels.dc.html`: the sign-ins already on this computer
// first, then the ones that take a key, then the local ones. `mark` names the icon in `icons/`;
// "this computer" in a line reads "this Mac" on macOS.
const PRIMARY_ACCOUNTS = [
    { key: "claude", serverId: "claude-agent", init: "CL", mark: "claude", name: "Claude", line: "Uses Claude Code on this computer" },
    { key: "gpt", serverId: "openai", init: "CG", mark: "openai", name: "ChatGPT", line: "Sign in with ChatGPT, also runs Codex" },
    { key: "anti", serverId: "google-agy", init: "G", mark: "google", name: "Google", line: "Sign in with Antigravity in your browser" },
    { key: "venice", serverId: "venice", init: "V", mark: "venice", name: "Venice", line: "Private, open-weight models" },
    { key: "or", serverId: "openrouter", init: "OR", mark: "openrouter", name: "OpenRouter", line: "Free models with a free account" },
    { key: "ollama", serverId: "ollama", init: "OL", mark: "ollama", name: "Ollama", line: "Local models that run on this computer" },
];

const MORE_ACCOUNTS = [
    { key: "ali", serverId: "bailian-token-plan", init: "AM", mark: "alibaba", name: "Alibaba Model Studio", line: "API key" },
    { key: "lm", serverId: "lmstudio", init: "LM", mark: "lmstudio", name: "LM Studio", line: "Local models that run on this computer" },
    { key: "own", serverId: "custom", init: "KY", mark: "", name: "Your own API key", line: "Any other provider" },
];

const ALL_ACCOUNTS = PRIMARY_ACCOUNTS.concat(MORE_ACCOUNTS);

// The cards of set-up's platforms step in the order of `DesktopModels.dc.html`: six cards, then
// the five under "Other platforms". `key` is an account's key above, or "free" (the models that
// need no account) or "smore" (the S’more sign-in). `mark` is a design mark of the kit, "flame"
// the S’more flame. `text` and `line` are keys of the plugin's catalog (`locales/`).
const SETUP_CARDS = [
    { key: "free", mark: "openrouter", text: "platforms.card.free", line: "platforms.card.free.line" },
    { key: "claude", mark: "claude", text: "platforms.card.claude" },
    { key: "gpt", mark: "openai", text: "platforms.card.gpt" },
    { key: "anti", mark: "antigravity", text: "platforms.card.anti" },
    { key: "smore", mark: "flame", text: "platforms.card.smore" },
    { key: "venice", mark: "venice", text: "platforms.card.venice" },
];

const SETUP_MORE_CARDS = [
    { key: "or", mark: "openrouter", text: "platforms.card.or" },
    { key: "ollama", mark: "ollama", text: "platforms.card.ollama" },
    { key: "lm", mark: "lmstudio", text: "platforms.card.lm" },
    { key: "ali", mark: "alibaba", text: "platforms.card.ali" },
    { key: "own", mark: "key", text: "platforms.card.own" },
];

const REGIONS = [
    { value: "intl", label: "International (Singapore)", baseURL: "https://token-plan.ap-southeast-1.maas.aliyuncs.com/apps/anthropic/v1" },
    { value: "us", label: "US (Virginia)", baseURL: "https://dashscope-intl.aliyuncs.com/apps/anthropic/v1" },
    { value: "cn", label: "China (Beijing)", baseURL: "https://dashscope.aliyuncs.com/apps/anthropic/v1" },
];

const FLOWS = {
    venice: { ...PRIMARY_ACCOUNTS.find((account) => account.key === "venice"), kind: "key" },
    anti: {
        key: "anti",
        serverId: "google-agy",
        // The npm plugin that adds this sign-in. Loading it runs the Antigravity program found on
        // the PATH, so it goes in the config only once the person picks this platform.
        plugin: "@anthonyhaussman/opencode-agy-auth",
        init: "G",
        mark: "google",
        name: "Antigravity",
        kind: "browser",
        line: "Antigravity opens in your browser",
        fallbackUrl: "https://idx.google.com",
    },
    gpt: {
        key: "gpt",
        serverId: "openai",
        init: "CG",
        mark: "openai",
        name: "ChatGPT",
        kind: "browser",
        line: "ChatGPT opens in your browser",
        fallbackUrl: "https://chatgpt.com",
    },
    claude: {
        key: "claude",
        serverId: "claude-agent",
        init: "CL",
        mark: "claude",
        name: "Claude",
        kind: "found",
        line: "Connect through Claude Code on this computer",
        cta: "Check Claude sign-in",
        site: "Set up Claude Code",
        siteUrl: "https://code.claude.com/docs/en/setup",
    },
    ali: {
        key: "ali",
        serverId: "bailian-token-plan",
        init: "AM",
        mark: "alibaba",
        name: "Alibaba Model Studio",
        kind: "key",
        region: true,
        line: "Paste a key from Model Studio",
        status: "Make a key in the Model Studio console, then paste it below",
        site: "Open Model Studio",
        siteUrl: "https://modelstudio.console.alibabacloud.com/",
        keyLabel: "Model Studio API key",
        cta: "Connect Model Studio",
    },
    or: {
        key: "or",
        serverId: "openrouter",
        init: "OR",
        mark: "openrouter",
        name: "OpenRouter",
        kind: "key",
        line: "Paste a key from OpenRouter",
        status: "Make a free key in your OpenRouter settings, then paste it below",
        free: true,
        site: "Open OpenRouter",
        siteUrl: "https://openrouter.ai/keys",
        keyLabel: "OpenRouter API key",
        cta: "Connect OpenRouter",
    },
    ollama: {
        key: "ollama",
        serverId: "ollama",
        init: "OL",
        mark: "ollama",
        name: "Ollama",
        kind: "local",
        defaultAddr: "http://localhost:11434",
        how: "Open the Ollama app on this computer",
        cta: "Connect Ollama",
    },
    lm: {
        key: "lm",
        serverId: "lmstudio",
        init: "LM",
        mark: "lmstudio",
        name: "LM Studio",
        kind: "local",
        defaultAddr: "http://localhost:1234",
        how: "In LM Studio, start the server from the Developer tab",
        cta: "Connect LM Studio",
    },
    own: {
        key: "own",
        serverId: "custom",
        init: "KY",
        name: "Your own API key",
        kind: "own",
        line: "Add any provider by its address and key",
        status: "It shows in the model picker under the name you give it",
        cta: "Connect",
    },
};

// OpenRouter's free models that can call tools (openrouter.ai/api/v1/models, read 2026-12-21:
// price 0 for prompt and completion). Its free router comes first and only ever hands a
// request to another free model; the rest go by context size.
const OPENROUTER_FREE_MODELS = [
    ["openrouter/free", "Free Models Router", "OpenRouter, 200K context"],
    ["prime-intellect/intellect-4:free", "INTELLECT-4", "Prime Intellect, 1M context"],
    ["z-ai/glm-5.3:free", "GLM 5.3", "Z.ai, 1M context"],
    ["nvidia/nemotron-3-ultra-550b-a55b:free", "Nemotron 3 Ultra", "NVIDIA, 1M context"],
    ["nvidia/nemotron-3.5-super-vl:free", "Nemotron 3.5 Super VL", "NVIDIA, 1M context"],
    ["nvidia/nemotron-3.5-lightning:free", "Nemotron 3.5 Lightning", "NVIDIA, 1M context"],
    ["scaledown/toolcall:free", "ScaleDown Toolcall", "ScaleDown, 1M context"],
    ["recursive/flint-v1.1:free", "Flint 1.1", "Recursive, 262K context"],
    ["google/gemma-4-31b-it:free", "Gemma 4 31B", "Google, 262K context"],
    ["google/gemma-4-26b-a4b-it:free", "Gemma 4 26B A4B", "Google, 262K context"],
    ["liquid/lfm-3-1.7b:free", "LFM3 1.7B", "LiquidAI, 262K context"],
    ["nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free", "Nemotron 3 Nano Omni", "NVIDIA, 256K context"],
    ["scaledown/toolcall-fast:free", "ScaleDown Toolcall Fast", "ScaleDown, 100K context"],
];

const BAILIAN_MODELS = [
    ["auto", "Auto"],
    ["qwen4-max", "Qwen4 Max"],
    ["qwen3.8-max", "Qwen3.8 Max"],
    ["qwen3.8-flash", "Qwen3.8 Flash"],
    ["qwen3.7-max", "Qwen3.7 Max"],
    ["qwen3.7-plus", "Qwen3.7 Plus"],
    ["qwen3.6-plus", "Qwen3.6 Plus"],
    ["qwen3.6-flash", "Qwen3.6 Flash"],
    ["deepseek-v4.1-flash", "DeepSeek V4.1 Flash"],
    ["deepseek-v4.1-flash-1017", "DeepSeek V4.1 Flash 1017"],
    ["deepseek-v4-pro", "DeepSeek V4 Pro"],
    ["deepseek-v4-pro-0813", "DeepSeek V4 Pro 0813"],
    ["deepseek-v4-flash-0731", "DeepSeek V4 Flash 0731"],
    ["kimi-k2.7-code", "Kimi K2.7 Code"],
    ["kimi-k2.6", "Kimi K2.6"],
    ["kimi-k2.5", "Kimi K2.5"],
    ["glm-5.4", "GLM-5.4"],
    ["glm-5.3", "GLM-5.3"],
    ["glm-5.2", "GLM-5.2"],
    ["glm-5.1", "GLM-5.1"],
    ["glm-5", "GLM-5"],
    ["MiniMax-M2.5", "MiniMax M2.5"],
];

const PY_WRITE_PROVIDER_CFG = `
providers = data.setdefault("providers", {})
pid = payload["id"]
entry = providers.get(pid) or {}
if payload.get("name"):
    entry["name"] = payload["name"]
if payload.get("package"):
    entry["package"] = payload["package"]
settings = entry.setdefault("settings", {})
if payload.get("baseURL"):
    # Your own platform saved at another address moves there, with only the models that address lists.
    if pid == "custom" and settings.get("baseURL", payload["baseURL"]) != payload["baseURL"]:
        listed = [mid for mid, _ in payload.get("models") or []]
        entry["models"] = {mid: spec for mid, spec in (entry.get("models") or {}).items() if mid in listed}
    settings["baseURL"] = payload["baseURL"]
if payload.get("models"):
    models = entry.setdefault("models", {})
    for mid, mname in payload["models"]:
        models.setdefault(mid, {
            "name": mname,
            "capabilities": {"tools": True, "input": ["text"], "output": ["text"]},
            "limit": {"context": 262144, "output": 65536},
        })
providers[pid] = entry
`;

function success(response) {
    return response && response.status >= 200 && response.status < 300;
}

// Asks Ollama or LM Studio for its models, at an address on this computer or another one.
async function probeLocalServerAsync(Http, kind, rawAddr) {
    const base = String(rawAddr || "").trim().replace(/\/+$/, "");
    if (!/^https?:\/\/[^\s/?#]+(\/v1)?$/i.test(base) || !Http || typeof Http.FetchAsync !== "function") {
        return { running: false, models: 0, list: [] };
    }
    const root = base.replace(/\/v1$/, "");
    const url = kind === "ollama" ? `${root}/api/tags` : `${root}/v1/models`;
    try {
        const res = await Http.FetchAsync({
            method: "GET",
            url,
            timeout: 3,
        });
        if (res && res.status >= 200 && res.status < 300) {
            let parsed = res.json;
            if (!parsed && typeof res.text === "string" && res.text.trim()) {
                parsed = JSON.parse(res.text);
            }
            const arr = kind === "ollama"
                ? (parsed && Array.isArray(parsed.models) ? parsed.models : [])
                : (parsed && Array.isArray(parsed.data) ? parsed.data : []);
            const ids = arr
                .map((m) => String((m && (m.name || m.id)) || "").trim())
                .filter(Boolean);
            return { running: true, models: ids.length, list: ids };
        }
    } catch (_err) {
        // Server not running locally
    }
    return { running: false, models: 0, list: [] };
}

async function saveProviderKeyAsync(services, providerId, apiKey, extraCfg) {
    const { Server, Process } = services;
    const trimmed = String(apiKey || "").trim();
    if (!trimmed) {
        return { ok: false, error: say("platforms.error.key") };
    }
    const silent = { ok: false, error: say("platforms.error.server") };
    if (!Server || !Server.IsLive()) return silent;
    if (!Server.IsLocal()) return { ok: false, error: say("platforms.error.remote") };
    // Nothing is written for a server that gives no answer. A timed request keeps its status,
    // and 0 means nothing answered.
    if (!(await answers(Server))) return silent;
    if (extraCfg) {
        const saved = await config.write(Process, PY_WRITE_PROVIDER_CFG, extraCfg);
        if (!saved.ok) return saved;
    }
    try {
        // New providers appear asynchronously after the config watcher reads the file.
        if (extraCfg) {
            // A plain GET flattens HTTP errors to status 0 in the desktop host.
            // A timed request preserves 404 while the new integration loads.
            for (let i = 0; i < 10; i++) {
                const info = await Server.RequestAsync("GET", `/api/integration/${Server.EncodeUri(providerId)}`, null, { timeout: 3 });
                if (success(info)) break;
                if (!info.status) return silent;
                // Only a platform the person typed an address for can have a wrong one.
                if ((info.status !== 404 && info.status !== 503) || i === 9) return { ok: false, error: say(providerId === "custom" ? "platforms.error.address" : "platforms.error.loading") };
                await task.wait(0.35);
            }
        }
        if (!Server.IsLocal()) return { ok: false, error: say("platforms.error.remote") };
        // A key saved again replaces the one held: the new key takes its name, then the old one goes,
        // so the platform keeps one connection.
        const held = await Server.RequestAsync("GET", `/api/integration/${Server.EncodeUri(providerId)}`, null, { timeout: 3 });
        const old = ((success(held) && held.json && held.json.data && held.json.data.connections) || [])
            .filter((one) => one && one.type === "credential" && one.method === "key" && one.id);
        const result = await Server.RequestAsync(
            "POST", `/api/integration/${Server.EncodeUri(providerId)}/connect/key`, old.length ? { key: trimmed, label: old[0].label } : { key: trimmed },
        );
        if (success(result)) {
            for (const one of old) await Server.RequestAsync("DELETE", `/api/credential/${Server.EncodeUri(one.id)}`);
            Server.Invalidate("/api/integration");
            return { ok: true };
        }
    } catch (_err) {
        // The runtime owns the credential. Never keep a second, unusable copy.
    }
    return { ok: false, error: say("platforms.error.save") };
}

// Whether the server gives any answer at all, within 3 seconds.
async function answers(Server) {
    try {
        const res = await Server.RequestAsync("GET", "/api/integration", null, { timeout: 3 });
        return Boolean(res && res.status);
    } catch (_err) {
        return false;
    }
}

async function saveLocalProviderAsync(services, kind, rawAddr, discoveredModels) {
    const { Process, Server } = services;
    const base = String(rawAddr || "").trim().replace(/\/+$/, "");
    const baseURL = base.endsWith("/v1") ? base : `${base}/v1`;
    const id = kind === "ollama" ? "ollama" : "lmstudio";
    const name = kind === "ollama" ? "Ollama" : "LM Studio";
    if (!base || !discoveredModels || !discoveredModels.length) return { ok: false, error: say("platforms.error.local") };
    const models = discoveredModels.map((m) => [m, m]);
    const result = await config.write(Process, PY_WRITE_PROVIDER_CFG, {
        id, name, package: "@opencode/ai/providers/openai-compatible", baseURL, models,
    });
    if (!result.ok) return result;
    if (Server && typeof Server.Invalidate === "function") {
        Server.Invalidate("/api/integration");
    }
    return { ok: true };
}

async function connectLocalClaudeAsync(services) {
    const { Server } = services;
    if (Server && typeof Server.RequestAsync === "function" && Server.IsLive()) {
        try {
            const info = await Server.RequestAsync("GET", "/api/integration/claude-agent");
            const methods = (info && info.json && info.json.data && info.json.data.methods) || [];
            const ext = methods.find((m) => m && m.type === "external") || methods[0];
            if (success(info) && ext && ext.type === "external") {
                const result = await Server.RequestAsync("POST", "/api/integration/claude-agent/connect/external", {
                    methodID: ext.id,
                });
                if (!success(result)) return { ok: false };
                Server.Invalidate("/api/integration");
                return { ok: true };
            }
        } catch (_err) {
            // Fall through
        }
    }
    return { ok: false, error: say("platforms.error.claude") };
}

// Puts `payload.plugin` in the global config's plugins unless a copy of it is there already.
const PY_ADD_PLUGIN = `
plugins = data.setdefault("plugins", [])
name = payload["plugin"].rsplit("/", 1)[-1]
if not any((isinstance(p, str) and name in p) or (isinstance(p, dict) and name in str(p.get("package", ""))) for p in plugins):
    plugins.append(payload["plugin"])
`;

// How long a picked platform waits for the server to install and load its plugin.
const PLUGIN_WAIT_SECONDS = 120;

async function startBrowserOAuthAsync(services, flowKey) {
    const { Server } = services;
    const flow = FLOWS[flowKey] || FLOWS.anti;
    let url = "";
    let attemptId = "";
    const serverId = flow.serverId;
    let attempt = null;

    if (Server && typeof Server.RequestAsync === "function" && Server.IsLive()) {
        try {
            const oauthMethod = await oauthMethodAsync(services, flow);
            if (oauthMethod) {
                const started = await Server.RequestAsync(
                    "POST",
                    `/api/integration/${Server.EncodeUri(serverId)}/connect/oauth`,
                    { methodID: oauthMethod.id },
                );
                const data = success(started) && started.json && started.json.data;
                if (data && typeof data.url === "string" && /^https:\/\//i.test(data.url)) {
                    url = data.url;
                    attempt = data;
                }
                if (data && typeof data.attemptID === "string") {
                    attemptId = data.attemptID;
                }
            }
        } catch (_err) {
            // Only a URL from a live attempt can complete this connection.
        }
    }

    if (!url || !attemptId || !attempt.time || !(attempt.time.expires > Date.now()) || !["auto", "code"].includes(attempt.mode)) {
        if (attemptId) await cancelBrowserOAuthAsync(Server, serverId, attemptId);
        return { ok: false, error: say("platforms.error.signin", { name: flow.name }), url: "", attemptId: "", serverId };
    }
    return { ok: true, url, attemptId, serverId, attempt };
}

// The OAuth method of `flow`'s integration, if the server has it. A platform whose sign-in comes
// from an npm plugin (`flow.plugin`) gets it in the global config when it is picked; the server
// installs and loads it by itself, so this waits for the integration while `services.wanted()`.
async function oauthMethodAsync(services, flow) {
    const { Server, Process } = services;
    const path = `/api/integration/${Server.EncodeUri(flow.serverId)}`;
    const oauth = (info) => success(info) && ((info.json && info.json.data && info.json.data.methods) || []).find((m) => m && m.type === "oauth");
    const found = oauth(await Server.RequestAsync("GET", path));
    if (found || !flow.plugin || !Server.IsLocal() || !(await config.write(Process, PY_ADD_PLUGIN, { plugin: flow.plugin })).ok) return found;
    for (let waited = 0; waited < PLUGIN_WAIT_SECONDS; waited++) {
        await task.wait(1);
        if (services.wanted && !services.wanted()) return undefined;
        const loaded = oauth(await Server.RequestAsync("GET", path, null, { timeout: 3 }));
        if (loaded) return loaded;
    }
    return undefined;
}

async function cancelBrowserOAuthAsync(Server, serverId, attemptId) {
    try {
        await Server.RequestAsync("DELETE", `/api/integration/${Server.EncodeUri(serverId)}/connect/oauth/${Server.EncodeUri(attemptId)}`);
    } catch (_err) {
        // A disconnected server expires its own attempts.
    }
}

async function finishBrowserOAuthAsync(Server, serverId, attemptId, code) {
    try {
        const path = `/api/integration/${Server.EncodeUri(serverId)}/connect/oauth/${Server.EncodeUri(attemptId)}`;
        return success(await Server.RequestAsync("POST", `${path}/complete`, { code }));
    } catch (_err) {
        return false;
    }
}

async function pollBrowserOAuthAsync(Server, serverId, attemptId) {
    if (!Server || !attemptId || !Server.IsLive()) {
        return { done: false };
    }
    try {
        const res = await Server.RequestAsync(
            "GET",
            `/api/integration/${Server.EncodeUri(serverId)}/connect/oauth/${Server.EncodeUri(attemptId)}`,
        );
        if (!success(res)) return { done: true, ok: false };
        const st = res.json && res.json.data;
        if (st && (st.status === "complete" || st.status === "connected" || st.status === "succeeded")) {
            Server.Invalidate("/api/integration");
            return { done: true, ok: true };
        }
        if (st && (st.status === "failed" || st.status === "cancelled" || st.status === "expired")) {
            return { done: true, ok: false };
        }
    } catch (_err) {
        return { done: false };
    }
    return { done: false };
}

// The ids of the server's integrations that hold a working connection, or null when the server
// gave no answer.
async function readConnectedIntegrationsAsync(Server) {
    if (!Server || typeof Server.RequestAsync !== "function" || !Server.IsLive()) {
        return null;
    }
    try {
        const res = await Server.RequestAsync("GET", "/api/integration");
        const list = res && res.json && (res.json.data || res.json);
        if (!success(res) || !Array.isArray(list)) {
            return null;
        }
        return list
            .filter((item) => item && item.id && !item.problem && !(item.experimental && item.experimental.status) &&
                (Array.isArray(item.connections) ? item.connections : []).some((c) => c && c.type && !c.status))
            .map((item) => item.id);
    } catch (_err) {
        return null;
    }
}

// Only a provider we know needs an account can justify replacing a saved model.
// During startup the catalog can get ahead of /api/provider. Missing rows and
// custom providers without recognizable credentials are inconclusive.
async function readProviderAccessAsync(Server, linked) {
    if (!Server || typeof Server.RequestAsync !== "function" || !Server.IsLive()) {
        return null;
    }
    try {
        const res = await Server.RequestAsync("GET", "/api/provider");
        const list = res && res.json && (res.json.data || res.json);
        if (!success(res) || !Array.isArray(list)) return null;
        const connected = linked.slice();
        const disconnected = [];
        for (const item of list) {
            if (!item || !item.id || linked.includes(item.id)) continue;
            if (ownKey(item) || (item.integrationID ? linked.includes(item.integrationID) : onThisComputer(item.settings && item.settings.baseURL))) {
                connected.push(item.id);
            } else if (item.integrationID || item.id === "opencode" || ALL_ACCOUNTS.some((a) => a.serverId === item.id)) {
                disconnected.push(item.id);
            }
        }
        return { connected, disconnected };
    } catch (_err) {
        return null;
    }
}

// A key or a header of the provider's own that holds something. The server sends a provider's
// headers beside its settings, never in them, wherever the config wrote them. OpenCode's own
// provider holds the key "public" while nobody has signed in, for its free models only, and the
// server counts that as no key (`packages/core/src/plugin/provider/opencode.ts`).
function ownKey(item) {
    const key = item.settings && item.settings.apiKey;
    return (filled(key) && !(item.id === "opencode" && key === "public")) || Object.values(item.headers || {}).some(filled);
}

// A value that holds something: the server reads a key left empty, or an unset `{env:...}`, as "".
function filled(value) {
    return typeof value === "string" && value.trim() !== "";
}

function onThisComputer(url) {
    const at = typeof url === "string" ? url.indexOf("://") : -1;
    const host = at < 0 ? "" : url.slice(at + 3).split(/[/?#]/)[0].split("@").pop();
    const name = host.startsWith("[") && host.includes("]") ? host.slice(0, host.indexOf("]") + 1) : host.split(":")[0];
    return name.toLowerCase() === "localhost" || name.endsWith(".localhost") || name.startsWith("127.") || name === "[::1]" || name === "0.0.0.0";
}

const PY_SEED_DEFAULTS = config.BUNDLED + `
import shutil
defaults = payload
if paths:
    print(json.dumps({"ok":True, "changed":False}))
    sys.exit(0)
bundled_dir = find_bundled()
if bundled_dir:
    defaults_file = os.path.join(bundled_dir, "opencode-defaults.json")
    if os.path.isfile(defaults_file):
        try:
            defaults = json.load(open(defaults_file, "r", encoding="utf-8"))
        except Exception:
            pass
    for sub in ("agents", "commands", "skills"):
        sp = os.path.join(bundled_dir, sub)
        dp = os.path.join(cfg_dir, sub)
        if os.path.isdir(sp):
            os.makedirs(dp, exist_ok=True)
            for entry in os.listdir(sp):
                if entry.startswith("."):
                    continue
                s_item = os.path.join(sp, entry)
                d_item = os.path.join(dp, entry)
                if not os.path.exists(d_item):
                    if os.path.isdir(s_item):
                        shutil.copytree(s_item, d_item, symlinks=False)
                    elif os.path.isfile(s_item):
                        shutil.copy2(s_item, d_item)
    v_src = os.path.join(bundled_dir, "vendor")
    v_dst = os.path.join(cfg_dir, "vendor")
    if os.path.isdir(v_src):
        os.makedirs(v_dst, exist_ok=True)
        for entry in os.listdir(v_src):
            if entry.startswith("."):
                continue
            s_item = os.path.join(v_src, entry)
            d_name = "open-ultracode" if entry == "OpenUltraCode" else entry
            d_item = os.path.join(v_dst, d_name)
            if not os.path.exists(d_item) and os.path.isdir(s_item):
                src_target = os.path.join(s_item, ".opencode", "plugins", "open-ultracode") if entry == "OpenUltraCode" else s_item
                if entry == "OpenUltraCode":
                    full_uc = os.path.join(v_dst, "OpenUltraCode")
                    if not os.path.exists(full_uc):
                        shutil.copytree(s_item, full_uc, symlinks=False)
                    src_target = os.path.join(full_uc, ".opencode", "plugins", "open-ultracode")
                    if os.path.isdir(src_target) and os.name == "nt":
                        shutil.copytree(src_target, d_item)
                    elif os.path.isdir(src_target):
                        os.symlink(src_target, d_item)
                else:
                    shutil.copytree(src_target, d_item, symlinks=False)

data.setdefault("$schema", "https://opencode.ai/config.json")
providers = data.setdefault("providers", {})
for pid, pspec in (defaults.get("providers") or {}).items():
    if pid not in providers:
        providers[pid] = pspec
    else:
        existing_models = providers[pid].setdefault("models", {})
        for mid, mspec in (pspec.get("models") or {}).items():
            existing_models.setdefault(mid, mspec)

exp = data.setdefault("experimental", {})
exp.setdefault("artifacts", True)

`;

async function seedOpenWorkDefaultsAsync(Process) {
    if (!Process || typeof Process.RunAsync !== "function") {
        return { ok: false };
    }
    // The `smore` provider is not seeded: it is S’more's gateway, written when someone is
    // signed in and has chosen a workspace (`gateway.js`).
    const embeddedDefaults = {
        providers: {
            venice: {
                name: "Venice",
                env: ["VENICE_API_KEY"],
                package: "@opencode/ai/providers/openai-compatible",
                settings: { baseURL: "https://api.venice.ai/api/v1" },
                models: {
                    "grok-4.7": {
                        name: "Grok 4.7",
                        capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
                        limit: { context: 262144, output: 65536 },
                    },
                    "deepseek-v4-pro-0813": {
                        name: "DeepSeek V4 Pro 0813",
                        capabilities: { tools: true, input: ["text"], output: ["text"] },
                        limit: { context: 262144, output: 65536 },
                    },
                    "kimi-k3": {
                        name: "Kimi K3",
                        capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
                        limit: { context: 262144, output: 98304 },
                    },
                },
            },
            "bailian-token-plan": {
                name: "Alibaba Cloud Model Studio",
                env: ["BAILIAN_API_KEY"],
                package: "@opencode/ai/providers/anthropic",
                settings: { baseURL: REGIONS[0].baseURL },
                models: Object.fromEntries(
                    BAILIAN_MODELS.map(([id, name]) => [
                        id,
                        {
                            name,
                            capabilities: { tools: true, input: ["text"], output: ["text"] },
                            limit: { context: 262144, output: 65536 },
                        },
                    ]),
                ),
            },
        },
    };
    return config.write(Process, PY_SEED_DEFAULTS, embeddedDefaults);
}

module.exports = {
    PRIMARY_ACCOUNTS,
    MORE_ACCOUNTS,
    ALL_ACCOUNTS,
    SETUP_CARDS,
    SETUP_MORE_CARDS,
    REGIONS,
    FLOWS,
    BAILIAN_MODELS,
    OPENROUTER_FREE_MODELS,
    probeLocalServerAsync,
    useCatalog,
    saveProviderKeyAsync,
    saveLocalProviderAsync,
    connectLocalClaudeAsync,
    startBrowserOAuthAsync,
    cancelBrowserOAuthAsync,
    finishBrowserOAuthAsync,
    pollBrowserOAuthAsync,
    readConnectedIntegrationsAsync,
    readProviderAccessAsync,
    seedOpenWorkDefaultsAsync,
};

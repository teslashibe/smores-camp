const PRODUCTION_ORIGIN = "https://app.makesmores.com";
const DEVICE_TOKEN_PREFIX = "smd_";
const TOKEN_SECRET = "smore.session";
const MCP_TOKEN_PATH = "/api/camp/mcp/token";
const MCP_PATH = "/api/v1/mcp";
const SHARED_SERVICE = "smore-openwork.model-gateway";
const SHARED_SERVICE_DEV = "smore-openwork.model-gateway.dev";
const SHARED_LABEL = "S’more Camp model access";
const SECURITY_TOOL = "/usr/bin/security";
const SECURITY_SHELL = 'if [ -n "$RUNE_DIRS_ROOT" ]; then exit 0; fi; exec /usr/bin/security -i';
const DEVICE_NAME_MAX = 64;
const TIMEOUT_S = 20;

function resolveOrigin(arg) {
    const match = /^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}$/.exec(String(arg || ""));
    return match ? match[0] : PRODUCTION_ORIGIN;
}

function digits(text) {
    return String(text || "").replace(/\D/g, "");
}

function retryAfterSeconds(headers) {
    const n = Number(headers && headers["retry-after"]);
    return Number.isFinite(n) && n > 0 ? Math.ceil(n) : 0;
}

function isDeviceToken(value) {
    return typeof value === "string" && value.startsWith(DEVICE_TOKEN_PREFIX) && value.length > DEVICE_TOKEN_PREFIX.length;
}

function sharedName(name) {
    return /^[A-Za-z0-9.-]{1,64}$/.test(String(name || "")) ? String(name) : "";
}

function create(services, originArg) {
    const windows = services.App && services.App.Platform === "windows";
    const linux = services.App && services.App.Platform === "linux";
    const viaApp = windows || linux;
    const USER_AGENT = windows ? "SmoreOpenWork (Windows)" : linux ? "SmoreOpenWork (Linux)" : "SmoreOpenWork (Macintosh)";
    const Http = services.Http;
    const Process = services.Process;
    const origin = resolveOrigin(originArg);
    const Secrets = origin === PRODUCTION_ORIGIN ? services.Secrets : null;
    const sharedService = origin === PRODUCTION_ORIGIN ? SHARED_SERVICE : SHARED_SERVICE_DEV;

    let signInToken = "";
    let tokenInMemory = "";
    let reading = null;
    let mcp = null;
    let deviceChanges = 0;
    let deviceName = "";
    if (Process && typeof Process.RunAsync === "function") {
        Promise.resolve()
            .then(() => Process.RunAsync(viaApp
                ? { program: "openwork-python", args: ["-I", "-c", "import platform; print(platform.node())"], timeout: 5 }
                : { program: "/usr/sbin/scutil", args: ["--get", "ComputerName"], timeout: 5 }))
            .then((out) => {
                const name = out && out.ok && typeof out.stdout === "string" ? out.stdout.trim() : "";
                deviceName = Array.from(name).slice(0, DEVICE_NAME_MAX).join("");
            })
            .catch(() => {});
    }

    async function send(method, path, json, bearer, workspaceId, extraHeaders) {
        const headers = { accept: "application/json", "user-agent": USER_AGENT, ...extraHeaders };
        if (bearer) {
            headers.authorization = `Bearer ${bearer}`;
        }
        if (workspaceId) {
            headers["x-workspace-id"] = workspaceId;
        }
        const request = { url: origin + path, method, headers, timeout: TIMEOUT_S };
        if (json) {
            request.json = json;
        }
        try {
            const res = await Http.FetchAsync(request);
            return res && typeof res.status === "number" ? res : { status: 0, headers: {}, json: null };
        } catch (_err) {
            return { status: 0, headers: {}, json: null };
        }
    }

    function failure(res) {
        const word = res.json && typeof res.json.error === "string" ? res.json.error : "";
        if (res.status === 0) {
            return { ok: false, reason: "offline" };
        }
        if (res.status === 429 && word !== "start_again") {
            return { ok: false, reason: "too_many", retryAfter: retryAfterSeconds(res.headers) };
        }
        if (res.status === 401 || word === "start_again") {
            return { ok: false, reason: "start_again" };
        }
        if (word === "code_wrong" || word === "code_expired" || word === "code_spent" || word === "email_not_sent") {
            const attemptsLeft = res.json && Number.isInteger(res.json.attemptsLeft) ? res.json.attemptsLeft : null;
            return { ok: false, reason: word, attemptsLeft };
        }
        if (res.status === 400 && res.json && res.json.code === "invalid_request") {
            return { ok: false, reason: res.json.field === "email" ? "email" : "invalid" };
        }
        if (res.status === 403) {
            return { ok: false, reason: "rejected" };
        }
        return { ok: false, reason: "unavailable" };
    }

    async function forgetStored() {
        if (Secrets && Secrets.Available()) {
            try {
                await Secrets.DeleteAsync(TOKEN_SECRET);
            } catch (_err) {}
        }
    }

    async function storedToken() {
        if (tokenInMemory) {
            return tokenInMemory;
        }
        if (!Secrets || !Secrets.Available()) {
            return "";
        }
        let stored;
        try {
            stored = await Secrets.GetAsync(TOKEN_SECRET);
        } catch (_err) {
            return null;
        }
        if (stored == null || stored === "") {
            return "";
        }
        if (!isDeviceToken(stored)) {
            return null;
        }
        return stored;
    }

    async function readToken() {
        const active = mcp;
        if (!reading) reading = storedToken();
        const pending = reading;
        const token = await pending;
        if (reading === pending) reading = null;
        if (active && active === mcp && token !== null) {
            if (!token || (active.device && active.device !== token)) mcp = null;
            else active.device = token;
        }
        return token;
    }

    async function writeToken(token) {
        mcp = null;
        reading = null;
        deviceChanges++;
        tokenInMemory = "";
        try {
            if (Secrets && Secrets.Available()) {
                try {
                    if (await Secrets.SetAsync(TOKEN_SECRET, token)) return;
                } catch (_err) {}
            }
            tokenInMemory = token;
            if (Secrets && services.Toast) services.Toast.Info("Camp couldn’t save your login", "You’ll need to sign in again after quitting");
        } finally {
            deviceChanges--;
        }
    }

    async function clearToken(revoke = false) {
        mcp = null;
        reading = null;
        deviceChanges++;
        try {
            if (revoke) {
                const token = await readToken();
                if (token) await send("POST", "/auth/logout", null, token);
            }
            tokenInMemory = "";
            signInToken = "";
            await forgetStored();
        } finally {
            deviceChanges--;
        }
    }

    async function accept(res) {
        const next = res.json && typeof res.json.next === "string" ? res.json.next : "";
        if (next === "two_step" || next === "two_step_setup") {
            signInToken = typeof res.json.signInToken === "string" ? res.json.signInToken : "";
            if (!signInToken) {
                return { ok: false, reason: "unavailable" };
            }
            return { ok: true, next };
        }
        const token = res.json && res.json.token;
        if (next !== "done" || !isDeviceToken(token)) {
            return { ok: false, reason: "unavailable" };
        }
        signInToken = "";
        await writeToken(token);
        return { ok: true, next: "done" };
    }

    async function exchange(proof, current) {
        const res = await send("POST", "/auth/device/exchange", proof);
        if (res.status !== 200) return failure(res);
        if (!current() || !res.json || !res.json.workspaceId) {
            if (res.json && isDeviceToken(res.json.token)) await send("POST", "/auth/logout", null, res.json.token);
            return { ok: false, reason: "start_again" };
        }
        const result = await accept(res);
        return Object.assign({}, result, { workspaceId: res.json.workspaceId });
    }

    async function sendCode(email, mode) {
        const res = await send("POST", "/auth/device/code", { email, mode }, "");
        if (res.status === 202) {
            const wait = res.json && Number.isFinite(res.json.resendAfter) ? res.json.resendAfter : 30;
            return { ok: true, resendAfter: Math.max(0, Math.ceil(wait)) };
        }
        return failure(res);
    }

    async function verifyCode(email, code, profile) {
        const body = { email, code: digits(code), mode: profile.mode };
        if (profile.name) {
            body.name = profile.name;
        }
        if (profile.timeZone) {
            body.timeZone = profile.timeZone;
        }
        if (deviceName) {
            body.deviceName = deviceName;
        }
        const res = await send("POST", "/auth/device/verify", body, "");
        return res.status === 200 ? accept(res) : failure(res);
    }

    async function secondStep(code, isBackup) {
        if (!signInToken) {
            return { ok: false, reason: "start_again" };
        }
        const body = isBackup ? { backupCode: String(code || "").trim() } : { code: digits(code) };
        if (deviceName) {
            body.deviceName = deviceName;
        }
        const res = await send("POST", "/auth/device/second-step", body, signInToken);
        if (res.status === 200) {
            return accept(res);
        }
        const failed = failure(res);
        if (failed.reason === "start_again") {
            signInToken = "";
        }
        return failed;
    }

    async function account() {
        const active = mcp;
        const token = await readToken();
        if (token === null) return { ok: false, reason: "storage" };
        if (!token) {
            return { ok: false, reason: "signed_out" };
        }
        const res = await send("GET", "/api/me", null, token);
        if (res.status === 200 && res.json && typeof res.json.email === "string") {
            if (active && active === mcp && active.userId !== res.json.id) mcp = null;
            const twoStep = res.json.twoStep && typeof res.json.twoStep === "object" ? res.json.twoStep : {};
            return {
                ok: true,
                id: typeof res.json.id === "string" ? res.json.id : "",
                email: res.json.email,
                name: typeof res.json.name === "string" ? res.json.name : "",
                twoStepOn: twoStep.on === true,
            };
        }
        if (res.status === 401) {
            await clearToken();
            return { ok: false, reason: "signed_out" };
        }
        return { ok: false, reason: res.status === 0 ? "offline" : "unavailable" };
    }

    function signOut() {
        return clearToken(true);
    }

    function forgetSignIn() {
        signInToken = "";
    }

    function devicePath(path) {
        if (typeof path !== "string" || !path.startsWith("/api/") || /[\x00-\x20\\#\x7f]/.test(path)) return false;
        const pathname = path.split("?", 1)[0];
        if (pathname.split("/").slice(1).some(part => !part || part === "." || part === ".." || part.includes("%"))) return false;
        return pathname !== MCP_TOKEN_PATH && pathname !== MCP_PATH;
    }

    function exposesCredential(json, device) {
        const text = JSON.stringify(json ?? null);
        return text.includes(device) || /smcp_[\w-]{43}/.test(text);
    }

    async function request(method, path, json, workspaceId) {
        if (!devicePath(path)) return { status: 403, json: null, signedOut: false };
        const token = await readToken();
        if (!token) {
            return { status: 0, json: null, signedOut: token !== null };
        }
        const res = await send(method, path, json || null, token, workspaceId || "");
        if (exposesCredential(res.json, token)) {
            return { status: 403, json: null, signedOut: false };
        }
        return { status: res.status, json: res.json == null ? null : res.json, signedOut: false };
    }

    function setMcpWorkspace(workspaceId, userId) {
        if (origin !== PRODUCTION_ORIGIN || deviceChanges || typeof workspaceId !== "string" || !/^[!-~]+$/.test(workspaceId) ||
            typeof userId !== "string" || !/^[!-~]+$/.test(userId)) {
            mcp = null;
        } else if (mcp?.workspaceId !== workspaceId || mcp.userId !== userId) {
            mcp = { workspaceId, userId, device: "", audiences: new Map() };
        }
    }

    async function mintMcp(active, audience, cache) {
        const start = Date.now();
        const res = await send("POST", MCP_TOKEN_PATH, { audience }, active.device, active.workspaceId, {
            "x-smore-expected-user": active.userId,
        });
        if (active !== mcp) return { status: 401 };
        if (res.status !== 200) return { status: res.status };
        const body = res.json;
        if (body?.workspace_id !== active.workspaceId || body.audience !== audience || body.token_type !== "Bearer" ||
            typeof body.access_token !== "string" || !/^smcp_[A-Za-z0-9_-]{43}$/.test(body.access_token) ||
            !Number.isInteger(body.expires_in) || body.expires_in <= 0 || body.expires_in > 300) {
            return { status: 502 };
        }
        const latest = await readToken();
        if (latest === null) return { status: 503 };
        if (latest !== active.device || active !== mcp) return { status: 401 };
        const ttl = body.expires_in * 1000;
        const expires = start + ttl - Math.min(15000, ttl / 10);
        if (expires <= Date.now()) return { status: 502 };
        cache.grant = { token: body.access_token, expires };
        return cache.grant;
    }

    function mcpRequest(workspaceId, rpc, idempotencyKey, audience = "chat") {
        if (audience !== "sidebar" && audience !== "chat") return Promise.resolve({ status: 403, json: null });
        return grantRequest(workspaceId, audience, MCP_PATH, rpc, idempotencyKey);
    }

    function xRequest(workspaceId, path, body) {
        const uuid = "[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}";
        const receipt = "key%3A[1-9][0-9]{0,29}%3A(?:[a-zA-Z0-9_.-]|%3A){8,128}";
        const get = new RegExp(`^/api/(?:v1/x/accounts\\?view=connections|v1/x/outreach\\?id=(?:${uuid}|${receipt})|v1/drafts/${uuid}|connect/x-replies/${uuid}/status)$`);
        const ok = body === undefined ? get.test(path) : body && typeof body === "object" && !Array.isArray(body) &&
            (path === "/api/v1/x/outreach?action=submit" || path === "/api/connect/x-replies" ||
                path === "/api/v1/drafts" && body.platform === "x" && body.type === "reply");
        if (typeof path !== "string" || !ok) return Promise.resolve({ status: 403, json: null });
        return grantRequest(workspaceId, "x", path, body);
    }

    async function grantRequest(workspaceId, audience, path, body, idempotencyKey) {
        const active = mcp;
        const denied = { status: 401, json: null };
        if (!active || active.workspaceId !== workspaceId) return denied;
        const device = await readToken();
        if (device === null) return { status: 503, json: null };
        if (!device || active !== mcp) return denied;
        if (!active.audiences.has(audience)) active.audiences.set(audience, {});
        const cache = active.audiences.get(audience);
        let grant = cache.grant;
        if (!grant || grant.expires <= Date.now()) {
            if (!cache.pending) cache.pending = mintMcp(active, audience, cache).finally(() => { cache.pending = null; });
            grant = await cache.pending;
            if (active !== mcp) return denied;
            if (!grant.token) return { status: grant.status, json: null };
            if (cache.grant !== grant || grant.expires <= Date.now()) return denied;
        }
        const headers = { accept: audience === "x" ? "application/json" : "application/json, text/event-stream" };
        if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
        const res = await send(body === undefined ? "GET" : "POST", path, body, grant.token, workspaceId, headers);
        if (active !== mcp) return denied;
        if (res.status === 401 && grant === cache.grant) cache.grant = null;
        const latest = await readToken();
        if (latest === null) return { status: 503, json: null };
        if (latest !== device || active !== mcp) return denied;
        const json = res.json ?? null;
        if (exposesCredential(json, device)) return { status: 502, json: null };
        return { status: res.status, json };
    }

    async function security(stdin) {
        if (!Process || typeof Process.RunAsync !== "function") {
            return { ok: false, text: "" };
        }
        try {
            const out = await Process.RunAsync({ program: "/bin/sh", args: ["-c", SECURITY_SHELL], stdin, timeout: 120 });
            return { ok: Boolean(out && out.ok), text: out && typeof out.stdout === "string" ? out.stdout.trim() : "" };
        } catch (_err) {
            return { ok: false, text: "" };
        }
    }

    async function share(name) {
        const account = sharedName(name);
        const token = await readToken();
        if (!account || !/^smd_[A-Za-z0-9_-]{16,256}$/.test(token)) {
            return false;
        }
        if (viaApp) return Boolean(Secrets && Secrets.Available() && await Secrets.SetAsync(`gateway.${account}`, token));
        const item = `-s ${sharedService} -a ${account}`;
        const found = await security(`find-generic-password ${item} -w\n`);
        if (found.ok && found.text === token) {
            return true;
        }
        if (found.ok) {
            await security(`delete-generic-password ${item}\n`);
        }
        const added = await security(
            `add-generic-password -U ${item} -l "${SHARED_LABEL}" -T ${SECURITY_TOOL} -w ${token}\n`,
        );
        return added.ok;
    }

    async function unshare(name) {
        const account = sharedName(name);
        if (!account) {
            return false;
        }
        if (viaApp) return Boolean(Secrets && Secrets.Available() && await Secrets.DeleteAsync(`gateway.${account}`));
        const removed = await security(`delete-generic-password -s ${sharedService} -a ${account}\n`);
        return removed.ok;
    }

    function sharedCommand(name) {
        const account = sharedName(name);
        if (viaApp && account) return [windows ? "opencode-desktop.exe" : "smore-camp", "--openwork-model-identity", account];
        return account ? [SECURITY_TOOL, "find-generic-password", "-s", sharedService, "-a", account, "-w"] : null;
    }

    return {
        origin,
        exchange,
        sendCode,
        verifyCode,
        secondStep,
        account,
        signOut,
        forgetSignIn,
        request,
        setMcpWorkspace,
        mcpRequest,
        xRequest,
        share,
        unshare,
        sharedCommand,
    };
}

function messageFor(result) {
    const reason = result && result.reason;
    if (reason === "storage") return "Camp couldn’t reach your saved login. Unlock your Mac and try again";
    if (reason === "email") return "Enter a valid email address";
    if (reason === "email_not_sent") return "We couldn’t send the email, try again in a minute";
    if (reason === "code_wrong") {
        if (result.attemptsLeft === 1) return "That code isn’t right, 1 try left";
        if (Number.isInteger(result.attemptsLeft)) return `That code isn’t right, ${result.attemptsLeft} tries left`;
        return "That code isn’t right, check it and try again";
    }
    if (reason === "code_expired") return "That code has expired, send a new one";
    if (reason === "code_spent") return "That code was already used, send a new one";
    if (reason === "too_many") {
        const minutes = Math.ceil((result.retryAfter || 0) / 60);
        return minutes > 0
            ? `Too many tries, wait ${minutes} ${minutes === 1 ? "minute" : "minutes"} and try again`
            : "Too many tries, wait a few minutes and try again";
    }
    if (reason === "start_again") return "This sign-in ran out of time, start again";
    if (reason === "offline") return "Can’t reach S’more, check your connection";
    return "S’more can’t sign you in right now, try again shortly";
}

module.exports = { create, messageFor, resolveOrigin, PRODUCTION_ORIGIN };

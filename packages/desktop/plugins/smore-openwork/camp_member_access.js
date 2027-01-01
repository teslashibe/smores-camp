const catalog = require("./camp_member_catalog");

const marker = "camp.member.v1";
const assets = Object.freeze(["camp-outline", "camp-research", "camp-timing"]);
const barriers = ["skill", "execute", "subagent"].map((action) => ({ action, resource: "*", effect: "deny" }));

const PY_PROVISION_SKILLS = String.raw`
import base64, hashlib, json, os, re, stat, sys, tempfile
from pathlib import Path

os.umask(0o077)
req = json.loads(sys.stdin.read())
root = Path(req["directory"])
if not root.is_absolute() or root.resolve() != root or root.is_symlink() or not root.is_dir():
    raise ValueError("Invalid member folder")

def safe_rel(value):
    if not isinstance(value, str) or not value or len(value) > 256 or value.startswith("/") or value.endswith("/"):
        return False
    parts = value.split("/")
    return all(p and p not in (".", "..") and not any(c in p for c in "\\:\x00") for p in parts)

def ensure_dir(path):
    if os.path.lexists(path):
        info = path.lstat()
        if not stat.S_ISDIR(info.st_mode):
            raise ValueError("Unsafe skill directory")
        return
    path.mkdir(mode=0o700, exist_ok=True)

def candidate_roots(explicit):
    if explicit:
        return [Path(explicit)]
    roots = []
    seen = set()
    def add(p):
        key = str(p)
        if key not in seen and os.path.isdir(p) and not os.path.islink(p):
            seen.add(key)
            roots.append(Path(p))
    env_dir = os.environ.get("SMORE_OPENWORK_PLUGINS_DIR") or ""
    if env_dir:
        add(Path(env_dir))
    bundled = os.environ.get("SMORE_OPENWORK_BUNDLED_DIR") or ""
    if bundled:
        b = Path(bundled)
        add(b / "plugins")
        for anc in [b, *b.parents]:
            add(anc / "packages" / "desktop" / "plugins")
            add(anc / "plugins")
    exe_path = Path(sys.executable).resolve() if sys.executable else None
    if exe_path:
        for anc in exe_path.parents:
            add(anc / "plugins")
            add(anc / "packages" / "desktop" / "plugins")
    cwd = Path.cwd()
    for anc in [cwd, *cwd.parents]:
        add(anc / "packages" / "desktop" / "plugins")
        add(anc / "plugins")
        if anc.name == "plugins":
            add(anc)
    home = os.environ.get("SMORE_OPENWORK_MIGRATION_HOME") or os.environ.get("RUNE_DIRS_ROOT") or os.path.expanduser("~")
    src_env = os.environ.get("CAMP_PLUGIN_SOURCES") or ""
    if src_env:
        add(Path(src_env))
    if home:
        h = Path(home)
        add(h / ".config" / "opencode" / "plugins")
        add(h / ".config" / "opencode" / "plugins-override")
        add(h / ".local" / "share" / "opencode" / "plugins")
        for app_id in (
            "com.makesmores.openwork.dev",
            "com.makesmores.openwork",
            "com.makesmores.openwork.beta",
            "smore-openwork",
            "smore-openwork.debug",
            "smore-openwork.stable",
            "smore-openwork.beta",
            "rune-opencode",
        ):
            add(h / "Library" / "Application Support" / app_id / "plugins")
    return roots

explicit_root = req.get("pluginRoot") or ""
roots = candidate_roots(explicit_root)
strict = bool(req.get("strict", True))
written = []
unchanged = []
skipped = []

skills = req.get("skills") or []
if skills:
    opencode_dir = root / ".opencode"
    ensure_dir(opencode_dir)
    skills_root = opencode_dir / "skills"
    ensure_dir(skills_root)
    for item in skills:
        sid = item.get("id") or ""
        pid = item.get("pluginId") or ""
        rel_dir = item.get("path") or ""
        files = item.get("files") or {}
        embedded = item.get("embedded") or {}
        if (not re.fullmatch(r"[a-z][a-z0-9-]{0,63}", sid)
                or not re.fullmatch(r"smore-[a-z][a-z0-9-]{0,63}", pid)
                or not safe_rel(rel_dir)
                or not isinstance(files, dict)
                or not isinstance(embedded, dict)
                or "SKILL.md" not in files):
            raise ValueError("Invalid skill entry")
        skill_dir = skills_root / sid
        ensure_dir(skill_dir)
        for rel_file, expected in files.items():
            if not safe_rel(rel_file) or not isinstance(expected, str) or not re.fullmatch(r"[0-9a-f]{64}", expected):
                raise ValueError("Invalid skill file")
            parts = rel_file.split("/")
            cur = skill_dir
            for seg in parts[:-1]:
                cur = cur / seg
                ensure_dir(cur)
            target = cur / parts[-1]
            if os.path.lexists(target):
                st = target.lstat()
                if not stat.S_ISREG(st.st_mode) or st.st_nlink != 1:
                    raise ValueError("Unsafe target skill file")
                if hashlib.sha256(target.read_bytes()).hexdigest() == expected:
                    unchanged.append(f"{sid}/{rel_file}")
                    continue
            payload = None
            for cand in roots:
                for src in (cand / pid / rel_dir / rel_file, cand / pid / "gui" / rel_dir / rel_file):
                    if not os.path.lexists(src) or src.is_symlink():
                        continue
                    st = src.lstat()
                    if not stat.S_ISREG(st.st_mode):
                        continue
                    data = src.read_bytes()
                    if hashlib.sha256(data).hexdigest() == expected:
                        payload = data
                        break
                if payload is not None:
                    break
            if payload is None and not explicit_root and rel_file in embedded:
                b64 = embedded[rel_file]
                if not isinstance(b64, str) or not re.fullmatch(r"[A-Za-z0-9_-]*", b64):
                    raise ValueError("Invalid embedded skill file")
                raw = base64.urlsafe_b64decode(b64 + "=" * (-len(b64) % 4))
                if hashlib.sha256(raw).hexdigest() != expected:
                    raise ValueError("Embedded skill hash mismatch")
                payload = raw
            if payload is None:
                if strict:
                    raise ValueError(f"Missing verified skill source for {sid}/{rel_file}")
                skipped.append(f"{sid}/{rel_file}")
                continue
            with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as out:
                out.write(payload)
                out.flush()
                os.fsync(out.fileno())
                tmp = out.name
            try:
                os.chmod(tmp, 0o600)
                if os.path.lexists(target) and (target.is_symlink() or not stat.S_ISREG(target.lstat().st_mode)):
                    raise ValueError("Unsafe target skill file")
                os.replace(tmp, target)
            finally:
                if os.path.exists(tmp):
                    os.unlink(tmp)
            written.append(f"{sid}/{rel_file}")

print(json.dumps({"ok": True, "written": written, "unchanged": unchanged, "skipped": skipped}))
`;

const timingServer = `const { createInterface } = require("node:readline");
const { name, version, tool } = JSON.parse(process.env.CAMP_MCP_MANIFEST);
const owner = process.env.CAMP_MCP_OWNER;
if (!owner || name !== "camp-timing" || version !== "1.0.0" || tool.name !== "total") process.exit(1);

function total(args) {
    if (!args || Object.keys(args).length !== 1 || !Object.hasOwn(args, "seconds")) return;
    const values = args.seconds;
    if (!Array.isArray(values) || !values.length || values.length > 64 ||
        !values.every((n) => Number.isInteger(n) && n >= 0 && n <= 86400)) return;
    const sum = values.reduce((n, value) => n + value, 0);
    return [Math.floor(sum / 3600), Math.floor(sum / 60) % 60, sum % 60]
        .map((part) => String(part).padStart(2, "0")).join(":");
}

let phase = "new";
function send(id, data) {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, ...data }) + "\\n");
}
function handle(message) {
    if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string")
        return send(null, { error: { code: -32600, message: "Invalid request" } });
    const { id, method, params } = message;
    if (id === undefined) {
        if (phase === "opening" && method === "notifications/initialized") phase = "ready";
        return;
    }
    const reply = (result) => send(id, { result: { resultType: "complete", ...result } });
    if (phase === "new" && method === "initialize" && typeof params?.protocolVersion === "string") {
        phase = "opening";
        return reply({ protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name, version } });
    }
    if (method === "ping") return reply({});
    if (phase === "ready" && method === "tools/list") return reply({ tools: [tool] });
    if (phase === "ready" && method === "tools/call") {
        const text = params?.name === tool.name && params._meta?.["ai.opencode/sessionID"] === owner && total(params.arguments);
        if (text) return reply({ content: [{ type: "text", text }] });
        return send(id, { error: { code: -32602, message: "Invalid tool call" } });
    }
    send(id, { error: { code: -32601, message: "Method unavailable" } });
}
createInterface({ input: process.stdin, crlfDelay: Infinity }).on("line", (line) => {
    try {
        handle(JSON.parse(line));
    } catch {
        send(null, { error: { code: -32700, message: "Invalid JSON" } });
    }
});`;

function allowsSkill(member, skillId, list) {
    if (typeof skillId !== "string" || !skillId || skillId === "*") return false;
    return catalog.skillsFor(member, list).some((entry) => entry.name === skillId && entry.id === skillId);
}

function skillPermissions(member, list) {
    return catalog.skillsFor(member, list).map((entry) => ({
        action: "skill",
        resource: entry.name,
        effect: "allow",
    }));
}

function sessionPermissions(baseRules, member, list) {
    const out = Array.isArray(baseRules) ? baseRules.map((rule) => ({ ...rule })) : [];
    for (const rule of skillPermissions(member, list)) {
        if (!out.some((item) => item.action === rule.action && item.resource === rule.resource && item.effect === rule.effect)) {
            out.push(rule);
        }
    }
    return out;
}

function wildcardMatch(input, pattern) {
    if (typeof input !== "string" || typeof pattern !== "string") return false;
    let escaped = pattern
        .replaceAll("\\", "/")
        .replace(/[.+^${}()|[\]\\]/g, "\\$&")
        .replace(/\*/g, ".*")
        .replace(/\?/g, ".");
    if (escaped.endsWith(" .*")) escaped = escaped.slice(0, -3) + "( .*)?";
    return new RegExp("^" + escaped + "$", "s").test(input.replaceAll("\\", "/"));
}

function evaluateRuleEffect(rules, action, resource, fallbackEffect) {
    if (!Array.isArray(rules)) return fallbackEffect;
    for (let i = rules.length - 1; i >= 0; i -= 1) {
        const rule = rules[i];
        if (!rule || typeof rule !== "object") continue;
        if (wildcardMatch(action, rule.action) && wildcardMatch(resource, rule.resource)) {
            return rule.effect;
        }
    }
    return fallbackEffect;
}

function pluginSkillsPayload(member, list) {
    return catalog.skillsFor(member, list)
        .filter((entry) => entry.origin === "plugin" && entry.files && Object.keys(entry.files).length > 0)
        .map((entry) => ({
            id: entry.id,
            pluginId: entry.pluginId,
            path: entry.path,
            files: { ...entry.files },
            ...(entry.embedded ? { embedded: { ...entry.embedded } } : {}),
        }));
}

async function provisionSkillsAsync(Process, member, options = {}) {
    const dir = member && (member.dir || member.directory);
    if (typeof dir !== "string" || !dir) return { ok: false, error: "Missing member directory" };
    const skills = pluginSkillsPayload(member, options.entries);
    if (!skills.length) return { ok: true, written: [], unchanged: [], skipped: [] };
    if (!Process || typeof Process.RunAsync !== "function") return { ok: false, error: "Process unavailable" };
    try {
        const out = await Process.RunAsync({
            program: "openwork-python",
            args: ["-I", "-S", "-B", "-c", PY_PROVISION_SKILLS],
            stdin: JSON.stringify({
                directory: dir,
                pluginRoot: options.pluginRoot || "",
                strict: options.strict !== false,
                skills,
            }),
            timeout: 20,
        });
        if (!out || !out.ok || !out.stdout) return { ok: false, error: "Skill provisioning failed" };
        const parsed = JSON.parse(out.stdout.trim());
        if (parsed?.ok !== true) return { ok: false, error: "Skill provisioning failed" };
        const written = Array.isArray(parsed.written) ? parsed.written : [];
        const unchanged = Array.isArray(parsed.unchanged) ? parsed.unchanged : [];
        const skipped = Array.isArray(parsed.skipped) ? parsed.skipped : [];
        if (written.length && options.Server && typeof options.Server.Invalidate === "function") {
            options.Server.Invalidate("/api/skill");
        }
        return { ok: true, written, unchanged, skipped };
    } catch {
        return { ok: false, error: "Skill provisioning failed" };
    }
}

function timingApproval(member) {
    return { member: member.id, scope: member.scope, session: member.sessionId, directory: member.dir, version: "1.0.0", tool: "total" };
}

function timingApproved(member) {
    const expected = timingApproval(member);
    return member.setup?.managed === true && Object.keys(expected).every((key) => member.setup.timing?.[key] === expected[key]);
}

function capabilities(installed, member) {
    if (!Array.isArray(installed) || installed.length > assets.length) return null;
    const ids = [];
    for (const asset of installed) {
        if (!asset || asset.version !== "1.0.0" || !assets.includes(asset.id) || ids.includes(asset.id) ||
            asset.sourceID !== undefined && asset.sourceID !== asset.id) return null;
        if (asset.id === "camp-timing") {
            if (!timingApproved(member) || asset.sourceID !== asset.id || !["installed", "ready"].includes(asset.status) ||
                member.setup.restricted?.includes(asset.id)) return null;
        } else if (asset.status !== undefined && asset.status !== "ready") return null;
        ids.push(asset.id);
    }
    return ids.sort();
}

function permissions(rules, resource) {
    const previous = rules ?? [];
    if (!Array.isArray(previous)) return null;
    const index = previous.findIndex((r) => r && r.action === marker);
    if (index >= 0 && (index !== previous.length - 4 || previous[index].effect !== "deny" ||
        !barriers.every((r, i) => {
            const rule = previous[index + i + 1];
            return rule && rule.action === r.action && rule.effect === r.effect && rule.resource === r.resource;
        }))) return null;
    const base = index < 0 ? previous : previous.slice(0, index);
    return base.concat({ action: marker, resource, effect: "deny" }, barriers.map((r) => ({ ...r })));
}

function session(member) {
    return { metadata: { campTeam: member.id, campMemberAccess: 1 }, permissions: permissions([], "closed") };
}

function install(camp, options) {
    const Server = camp.ctx.GetService("Server");
    const Servers = camp.ctx.GetService("Servers");
    const System = camp.ctx.GetService("System");
    const Store = camp.ctx.GetService("Store");
    const store = Store.Value("camp-rosters", { contexts: {} });
    const chats = Store.Value("camp-smore-chats", {});
    const roster = camp.team.roster;
    const agentId = require("./camp_team").agentId;
    const { smoreChat } = catalog;
    const verify = options && options.verify;
    const refused = { ok: false, error: "Teammate access is unavailable." };
    const key = (member) => JSON.stringify([member.scope, member.id]);
    const probes = new Map();
    const records = (member) => member.setup ? store : chats;
    const read = (member) => records(member).Get().memberAccess?.[key(member)];
    const write = (member, entry) => {
        const target = records(member);
        const state = target.Get();
        const next = { ...state.memberAccess };
        if (entry) next[key(member)] = entry;
        else delete next[key(member)];
        target.Set({ ...state, memberAccess: next });
    };
    const stamp = () => System?.RandomId() || Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
    let epoch = stamp();
    let scope = roster.scope();
    let disposed = false;
    function current(member) {
        return !disposed && member && !member.preset && member.scope === scope && roster.isCurrent(scope) &&
            Servers.Current() === "local" && Server.IsLocal() && Server.IsLive() && Server.CanWrite() &&
            typeof member.dir === "string" && member.dir && /^own-\d+$/.test(member.id) &&
            /^ses_[a-zA-Z0-9_-]{1,200}$/.test(member.sessionId);
    }
    function committed(member) {
        if (!current(member)) return;
        const team = roster.read();
        if (!team.available || team.scope !== member.scope) return;
        const owners = roster.team().members.filter((m) => m.sessionId === member.sessionId || m.id === member.id || m.dir === member.dir);
        const row = owners[0];
        if (owners.length === 1 && row.scope === member.scope && !row.preset && row.id === member.id &&
            row.dir === member.dir && row.sessionId === member.sessionId) return row;
    }
    function registered(member, entry) {
        const row = committed(member);
        if (!row?.ready || !entry || entry.state !== "active" || !entry.receipt || entry.sessionId !== row.sessionId ||
            entry.directory !== row.dir || entry.agent !== agentId(row) ||
            JSON.stringify(read(member)) !== JSON.stringify(entry)) return false;
        if (entry.chatOnly) return !row.setup && entry.ids.length === 0;
        if (row.setup?.phase !== "active" || row.setup.revision !== entry.revision || !Array.isArray(row.setup.components)) return false;
        const ids = capabilities(row.setup.components.filter((item) => assets.includes(item.id) &&
            (item.status === "ready" || item.id === "camp-timing" && item.status === "installed")), row);
        return ids && JSON.stringify(ids) === JSON.stringify(entry.ids) && ids.every((id) => row.capabilities?.includes(id));
    }
    async function verified(member, ids) {
        const proof = {};
        for (const id of ids) {
            if (!current(member) || !verify) return false;
            const result = await verify(member, { id, version: "1.0.0" });
            if (id === "camp-timing") {
                if (!timingApproved(member) || typeof result !== "string" || !result || result.length > 512) return false;
                proof.timing = result;
            } else if (result !== true) return false;
        }
        return proof;
    }
    async function request(member, method, body) {
        if (!current(member)) return null;
        const url = "/api/session/" + Server.EncodeUri(member.sessionId);
        const response = await Server.RequestAsync(method, url, body, { directory: member.dir, server: "local", timeout: 10 });
        if (!response || !response.ok || !current(member)) return null;
        if (method === "PATCH") return true;
        const info = response.json && response.json.data;
        if (!info || info.id !== member.sessionId || info.parentID || info.fork || info.time?.archived ||
            info.agent !== agentId(member) || info.location?.directory !== member.dir || info.location.workspaceID ||
            info.metadata?.campTeam !== member.id) return null;
        return info;
    }
    async function confirmed(member, revision, expected) {
        const info = await request(member, "GET", null);
        const resource = member.sessionId + "/" + revision;
        const rules = info?.permissions;
        if (info?.metadata?.campMemberAccess !== 1 || !permissions(rules, resource) ||
            !rules?.some((r) => r.action === marker && r.resource === resource)) return false;
        return !expected || rules.length === expected.length && rules.every((rule, i) => rule.action === expected[i].action &&
            rule.effect === expected[i].effect && rule.resource === expected[i].resource);
    }
    async function refresh(member, installed, valid, chatOnly = false) {
        const ids = capabilities(installed, member);
        const attempt = stamp();
        const start = epoch;
        const fresh = () => start === epoch && committed(member) && (!valid || valid() === true);
        try {
            if (!fresh() || !ids) return refused;
            const entry = { sessionId: member.sessionId, directory: member.dir, agent: agentId(member), ids };
            const old = read(member);
            if (old && (old.sessionId !== entry.sessionId || old.directory !== entry.directory)) return refused;
            if (chatOnly) {
                if (old && !old.chatOnly || ids.length) return refused;
                entry.chatOnly = true;
            }
            write(member, { ...entry, state: "pending", attempt });
            const pending = () => fresh() && read(member)?.attempt === attempt;
            if (!await verified(member, ids) || !pending()) return refused;
            const info = await request(member, "GET", null);
            if (!info || !pending()) return refused;
            const eligible = (session) => !chatOnly || session.metadata.campSmore !== false &&
                (session.metadata.campMemberAccess === undefined || session.metadata.campSmoreChat === true);
            if (!eligible(info)) return refused;
            const bound = await Server.RpcAsync("camp-member-access", "bind", {
                rootID: member.sessionId, memberID: member.id, agent: entry.agent, ids,
            }, { server: "local", directory: member.dir, timeout: 10 });
            const result = bound?.ok && bound.json?.output;
            if (!pending() || !result || !/^[0-9a-f]{64}$/.test(result.revision) ||
                typeof result.receipt !== "string" || !result.receipt) return refused;
            const { revision, receipt } = result;
            const latest = await request(member, "GET", null);
            if (!latest || !pending() || !eligible(latest)) return refused;
            const rules = permissions(latest.permissions, member.sessionId + "/" + revision);
            if (!rules || !await request(member, "PATCH", {
                metadata: { ...latest.metadata, campMemberAccess: 1, ...(chatOnly ? { campSmoreChat: true } : {}) }, permissions: rules,
            }) || !pending() || !await confirmed(member, revision, rules) || !pending()) return refused;
            write(member, { ...entry, revision, receipt, state: "active" });
            return { ok: true, revision };
        } catch (_) {
            return refused;
        }
    }
    const binding = new Set();
    async function connectChat(member) {
        const valid = () => {
            const row = committed(member);
            return Boolean(row?.ready && !row.setup && smoreChat(row) && camp.smoreMcp?.connected(row.dir));
        };
        if (!valid() || binding.has(key(member)) || registered(member, read(member))) return;
        binding.add(key(member));
        try {
            return await refresh(member, [], valid, true);
        } finally {
            binding.delete(key(member));
        }
    }
    function revoke(member, revision) {
        const entry = read(member);
        if (!entry) return true;
        if (entry.sessionId !== member.sessionId || entry.directory !== member.dir || revision && entry.revision !== revision) return false;
        write(member, null);
        return true;
    }
    async function active(member, revision) {
        try {
            const entry = read(member);
            const start = epoch;
            return Boolean(registered(member, entry) && (!revision || entry.revision === revision) &&
                await verified(member, entry.ids) && await confirmed(member, entry.revision) &&
                start === epoch && registered(member, entry));
        } catch (_) {
            return false;
        }
    }
    async function prepareTiming(member, revision, seconds) {
        const probe = seconds === undefined;
        const values = probe ? [3600, 120, 3] : seconds;
        if (!revision || !System?.RandomId || !Array.isArray(values) || !values.length || values.length > 64 ||
            !Array.from(values).every((n) => Number.isInteger(n) && n >= 0 && n <= 86400)) return "";
        let pending;
        try {
            const start = epoch;
            const request = { id: System.RandomId(), seconds: values.slice() };
            const expected = request.seconds.reduce((sum, value) => sum + value, 0);
            pending = { request, token: System.RandomId() };
            if (!request.id || !pending.token || !await active(member, revision)) return "";
            const entry = read(member);
            if (!entry?.ids.includes("camp-timing") || entry.revision !== revision || start !== epoch ||
                !probe && !committed(member)?.setup.components.some((c) => c.id === "camp-timing" && c.status === "ready")) return "";
            probes.set(revision, pending);
            const response = await Server.RpcAsync("camp-member-timing", probe ? "probe" : "prepare",
                { rootID: member.sessionId, revision, requestID: request.id }, { server: "local", directory: member.dir, timeout: 12 });
            const output = response?.ok && response.json?.output;
            if (start !== epoch || probes.get(revision) !== pending || !registered(member, entry) ||
                typeof output !== "string" || !output.endsWith("/" + pending.token)) return "";
            const text = output.slice(0, -pending.token.length - 1);
            if (!/^\d{2,4}:[0-5]\d:[0-5]\d$/.test(text)) return "";
            const [h, m, s] = text.split(":").map(Number);
            return h * 3600 + m * 60 + s === expected ? text : "";
        } catch (_) {
            return "";
        } finally {
            if (pending && probes.get(revision) === pending) probes.delete(revision);
        }
    }
    async function permits(member, revision, id) {
        if (id === "camp-timing") return await prepareTiming(member, revision) === "01:02:03";
        try {
            const start = epoch;
            if (id === "camp-outline") {
                if (!revision || !await active(member, revision)) return false;
                const entry = read(member);
                if (!entry?.ids.includes(id) || entry.revision !== revision || start !== epoch) return false;
                const response = await Server.RpcAsync("camp-member-access", "outlineAllowed",
                    { rootID: member.sessionId, revision }, { server: "local", directory: member.dir, timeout: 12 });
                return Boolean(response?.ok && response.json?.output === true && start === epoch && registered(member, entry));
            }
            const skillEntry = catalog.lookup(id);
            if (disposed || !member || !skillEntry || skillEntry.kind !== "skill") return false;
            if (!member.preset && !member.pluginId) {
                if (!revision || !await active(member, revision)) return false;
                const entry = read(member);
                const row = committed(member);
                if (!row || !entry?.ids.includes(id) || entry.revision !== revision || start !== epoch || !allowsSkill(row, id)) return false;
                const info = await request(member, "GET", null);
                if (!info || start !== epoch || !registered(member, entry)) return false;
                const resource = member.sessionId + "/" + revision;
                const rules = info.permissions;
                if (info.metadata?.campMemberAccess !== 1 || !Array.isArray(rules) || rules.length < 4 ||
                    !permissions(rules, resource)) return false;
                const markerRule = rules[rules.length - 4];
                if (!markerRule || markerRule.action !== marker || markerRule.resource !== resource || markerRule.effect !== "deny") {
                    return false;
                }
                const baseRules = rules.slice(0, rules.length - 4);
                return evaluateRuleEffect(baseRules, "skill", id, "allow") === "allow";
            }
            if (revision || !roster.isCurrent(scope) || Servers.Current() !== "local" ||
                !Server.IsLocal() || !Server.IsLive() || !Server.CanWrite() ||
                typeof member.dir !== "string" || !member.dir || !/^ses_[a-zA-Z0-9_-]{1,200}$/.test(member.sessionId)) return false;
            const teamState = roster.read();
            if (!teamState.available || teamState.scope !== scope) return false;
            const matchRow = () => {
                const owners = roster.team().members.filter((m) => m.sessionId === member.sessionId || m.id === member.id || m.dir === member.dir);
                const row = owners[0];
                if (owners.length !== 1 || !row?.ready || row.scope !== scope || row.id !== member.id ||
                    (row.preset || "") !== (member.preset || "") || (row.pluginId || "") !== (member.pluginId || "") ||
                    row.dir !== member.dir || row.sessionId !== member.sessionId) return null;
                return row;
            };
            const row = matchRow();
            if (!row || !allowsSkill(row, id)) return false;
            const url = "/api/session/" + Server.EncodeUri(row.sessionId);
            const response = await Server.RequestAsync("GET", url, null, { directory: row.dir, server: "local", timeout: 10 });
            const info = response?.ok && response.json?.data;
            if (disposed || start !== epoch || !roster.isCurrent(scope) || !info || info.id !== row.sessionId ||
                info.parentID || info.fork || info.time?.archived || info.agent !== agentId(row) ||
                info.location?.directory !== row.dir || info.location.workspaceID ||
                info.metadata?.campTeam !== row.id || !matchRow()) return false;
            return evaluateRuleEffect(info.permissions, "skill", id, "deny") === "allow";
        } catch (_) {
            return false;
        }
    }
    async function respond(event) {
        const data = event.data;
        if (disposed || event.type !== "rpc.camp-member-access.check" || event.serverId !== "local" ||
            !event.directory || data?.eventLocation?.directory !== event.directory || data.eventLocation.workspaceID !== undefined ||
            !/^[a-f0-9-]{36}$/.test(data.requestID) || !/^[a-f0-9]{64}$/.test(data.revision)) return;
        const start = epoch;
        const member = roster.team().members.find((m) => m.sessionId === data.rootID && m.dir === event.directory);
        if (!member || !current(member)) return;
        const entry = read(member);
        const probe = probes.get(data.revision);
        const valid = () => start === epoch && registered(member, entry) && entry.revision === data.revision &&
            (!member.setup?.components.some((c) => c.id === "camp-timing" && c.status === "installed") ||
                probe && probes.get(data.revision) === probe);
        const proof = valid() && await verified(member, entry.ids).catch(() => false);
        const allowed = proof && valid();
        if (!current(member) || epoch !== start) return;
        const smore = allowed && smoreChat(committed(member)) && camp.smoreMcp?.catalog(member.dir);
        await Server.RpcAsync("camp-member-access", "reply", {
            requestID: data.requestID, epoch: allowed ? start : "", receipt: allowed ? entry.receipt : "",
            ids: allowed ? entry.ids : [],
            ...(smore ? { smore } : {}),
            ...(allowed && proof.timing ? { timing: proof.timing, program: timingServer } : {}),
            ...(allowed && proof.timing && probe && probes.get(data.revision) === probe
                ? { timingProbe: probe.token, timingRequest: probe.request } : {}),
        }, { server: "local", directory: event.directory, timeout: 5 });
    }
    Server.OnEvent("rpc.camp-member-access.check", { server: "local" }).Connect((event) => task.spawn(() => respond(event).catch(() => {})));
    roster.changed.Connect(() => {
        if (scope === roster.scope()) return;
        scope = roster.scope();
        epoch = stamp();
    });
    Server.Connected.Connect(() => { epoch = stamp(); });
    camp.ctx.Disposing.Connect(() => { disposed = true; });
    return { session, refresh, active, permits, revoke, timingApproval, timingApproved, prepareTiming, connectChat, allowsSkill, skillPermissions, sessionPermissions, provisionSkillsAsync };
}

module.exports = {
    install,
    session,
    permissions,
    allowsSkill,
    skillPermissions,
    sessionPermissions,
    pluginSkillsPayload,
    provisionSkillsAsync,
    PY_PROVISION_SKILLS,
};

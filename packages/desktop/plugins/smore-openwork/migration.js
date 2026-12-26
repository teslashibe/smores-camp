// The look for other apps' set-ups and the copy-only importer behind set-up's Looking and Bring
// steps (`DesktopLooking.dc.html`, `DesktopBring.dc.html`), plus the work folder a profile gets.
//
// The look goes app by app and says so as it goes: a line as it starts on an app, a line with the
// sessions seen so far, and a line with what the app keeps, counted by kind. The copy takes the
// keys of what stays behind (an app, or one kind of an app) and how many days of past sessions to
// take, and copies the rest into one archive folder. A file already there is left as it is, so a
// copy that was cut short can run again and copies nothing twice. It never copies a config file:
// Camp's settings get each connected tool by its address or command alone, with no key, and the
// folder of Codex's skills.

const config = require("./config");

const SOURCES = config.PARSER + config.BUNDLED + `
import glob, hashlib, json, os, re, sqlite3, subprocess, sys
from pathlib import Path
from urllib.parse import unquote, urlparse

# When Camp ends without quitting (a crash or Force Quit) this process gets another parent, and
# nothing would stop it any more, so it ends then. On Windows the app's job object ends it.
if os.name != "nt":
    import threading, time
    def watch_parent(parent=os.getppid()):
        while os.getppid() == parent:
            time.sleep(1)
        os._exit(1)
    threading.Thread(target=watch_parent, daemon=True).start()

scratch = os.environ.get("SMORE_OPENWORK_MIGRATION_HOME") or os.environ.get("RUNE_DIRS_ROOT")
home = os.path.realpath(scratch or os.path.expanduser("~"))
oc_cfg_dir = os.path.join(home, ".config", "opencode") if scratch else os.environ.get("OPENCODE_CONFIG_DIR") or os.path.join(os.environ.get("XDG_CONFIG_HOME") or os.path.join(home,".config"), "opencode")
cc_dir = os.path.join(home, ".claude")
cx_dir = os.path.join(home, ".codex")
cu_dir = os.path.join(home, ".cursor")
ag_dir = os.path.join(home, ".gemini", "antigravity")
oc_db = os.path.join(home, ".local", "share", "opencode", "opencode.db")
# Cursor keeps its chats with its editor settings, in the folder each system gives an app
if sys.platform == "darwin":
    cu_user = os.path.join(home, "Library", "Application Support", "Cursor", "User")
elif os.name == "nt":
    cu_user = os.path.join((not scratch and os.environ.get("APPDATA")) or os.path.join(home, "AppData", "Roaming"), "Cursor", "User")
else:
    cu_user = os.path.join((not scratch and os.environ.get("XDG_CONFIG_HOME")) or os.path.join(home, ".config"), "Cursor", "User")

# The tool each list of connected-tool names belongs to
MCP_OWNER = {"claude": "cc", "claude-settings": "cc", "codex": "cx", "opencode": "oc", "opencode-jsonc": "oc", "cursor": "cu", "antigravity": "ag"}

# Called for each session file the look passes: the look counts them out loud, the copy does not
def tick():
    pass

# A path with no link anywhere in it
def plain(p):
    return os.path.realpath(p) == os.path.abspath(p)

# The connected tools each list holds: { label: { name: its settings, or None when only the name is known } }
def mcp_servers(sources):
    result = {}
    for source, label, p in (("cc", "claude", Path(home)/".claude.json"), ("cc", "claude-settings", Path(cc_dir)/"settings.json"), ("oc", "opencode", Path(oc_cfg_dir)/"opencode.json"), ("oc", "opencode-jsonc", Path(oc_cfg_dir)/"opencode.jsonc"), ("cu", "cursor", Path(cu_dir)/"mcp.json"), ("ag", "antigravity", Path(ag_dir)/"mcp_config.json")):
        if source not in sources: continue
        if p.resolve() != p.absolute() or not p.is_file(): continue
        try:
            d, _ = parse(p.read_text(encoding="utf8"))
            servers = d.get("mcpServers") or d.get("mcp",{}).get("servers",{})
            if isinstance(servers,dict):
                result[label] = {k: v for k, v in servers.items() if re.fullmatch("[a-zA-Z0-9_.-]{1,64}", k)}
        except (ValueError, OSError, AttributeError):
            continue
    codex = Path(cx_dir)/"config.toml"
    if "cx" in sources and codex.is_file() and codex.resolve()==codex.absolute():
        # A file that is not valid UTF-8 is read past its bad bytes, so one odd file cannot end the look
        text = codex.read_text(encoding="utf8", errors="replace")
        result["codex"] = dict.fromkeys(re.findall(r"(?m)^\\s*\\[mcp_servers\\.([A-Za-z0-9_-]{1,64})\\]", text))
        # Settings need Python's TOML reader (3.11 on); without it Codex's tools are names only
        try:
            import tomllib
            found = tomllib.loads(text).get("mcp_servers")
            if isinstance(found, dict): result["codex"] = {k: found.get(k) for k in result["codex"]}
        except (ImportError, ValueError):
            pass
    return result

def names_only(sources):
    return {label: sorted(found) for label, found in mcp_servers(sources).items()}

def camp_skills():
    # Camp puts its own skills in OpenCode's folder on first start: they are not OpenCode's to bring over
    bundled = find_bundled()
    root = os.path.join(bundled, "skills")
    return set(os.listdir(root)) if bundled and os.path.isdir(root) else set()

def skill_files(folder):
    if not plain(folder): return []
    own = camp_skills() if os.path.realpath(folder) == os.path.realpath(os.path.join(oc_cfg_dir, "skills")) else set()
    return [p for p in Path(folder).glob("*/SKILL.md") if not p.parent.name.startswith(".") and p.parent.name not in own and p.is_file() and not p.parent.is_symlink() and not p.is_symlink()]

def transcripts(folder):
    if not plain(folder): return []
    return sorted(os.path.join(root, name) for root, dirs, files in os.walk(folder, followlinks=False)
                  for name in files if name.endswith(".jsonl"))

def notes(folder, pattern):
    root = Path(folder)
    if root.resolve() != root or not root.is_dir(): return 0
    return sum(1 for p in root.glob(pattern) if not p.name.startswith(".") and p.resolve()==p and p.is_file())

# A short, stable id for a folder path, so a path never has to travel as a key
def short(text):
    return hashlib.sha1(str(text).encode("utf8", "replace")).hexdigest()[:12]

def leaf(path):
    return os.path.basename(str(path).rstrip("/\\\\"))

# The folder a transcript was made in: Claude Code writes it on each line, Codex in its first line's payload
def first_cwd(path):
    try:
        with open(path, "r", encoding="utf8", errors="replace") as f:
            for _ in range(8):
                line = f.readline(262144)
                if not line: break
                try:
                    d = json.loads(line)
                except ValueError:
                    continue
                if not isinstance(d, dict): continue
                payload = d.get("payload") if isinstance(d.get("payload"), dict) else {}
                cwd = d.get("cwd") or payload.get("cwd")
                if isinstance(cwd, str) and cwd: return cwd
    except OSError:
        pass
    return ""

# Claude Code keeps one folder of transcripts per project
def cc_projects():
    base = os.path.join(cc_dir, "projects")
    if not plain(base) or not os.path.isdir(base): return []
    out = []
    for d in sorted(os.listdir(base)):
        folder = os.path.join(base, d)
        if d.startswith(".") or os.path.islink(folder) or not os.path.isdir(folder): continue
        files = sorted(glob.glob(os.path.join(glob.escape(folder), "*.jsonl")))
        for _ in files: tick()
        if files: out.append((d, files))
    return out

# Codex files its transcripts by date, so they are grouped here by the folder each one was made in
def cx_projects():
    groups = {}
    for fp in transcripts(os.path.join(cx_dir, "sessions")):
        tick()
        groups.setdefault(first_cwd(fp), []).append(fp)
    return sorted(groups.items(), key=lambda kv: (-len(kv[1]), kv[0]))

def cu_rules():
    out = []
    p = Path(home)/".cursorrules"
    if p.is_file() and p.resolve() == p.absolute(): out.append(p)
    folder = Path(cu_dir)/"rules"
    if folder.is_dir() and folder.resolve() == folder.absolute():
        out += sorted(q for q in folder.iterdir() if q.suffix in (".md", ".mdc") and q.is_file() and not q.is_symlink())
    return out

def cu_workspace_name(folder):
    try:
        d = json.loads((Path(folder)/"workspace.json").read_text(encoding="utf8"))
        name = leaf(unquote(urlparse(str(d.get("folder") or d.get("workspace") or "")).path))
        return name[:-15] if name.endswith(".code-workspace") else name
    except (OSError, ValueError, AttributeError):
        return ""

# Cursor's chats, by workspace. Older builds keep a list in each workspace's own store, newer ones
# keep one table of chat headers for every workspace, and a machine can hold both.
def cu_chats():
    root = os.path.join(cu_user, "workspaceStorage")
    found = {}
    if plain(root) and os.path.isdir(root):
        for ws in sorted(os.listdir(root)):
            db = os.path.join(root, ws, "state.vscdb")
            if not os.path.isfile(db) or not plain(db): continue
            try:
                con = sqlite3.connect("file:" + db + "?mode=ro", uri=True)
                row = con.execute("SELECT value FROM ItemTable WHERE key='composer.composerData'").fetchone()
                con.close()
                data = json.loads(row[0]) if row else {}
            except Exception:
                continue
            chats = data.get("allComposers") if isinstance(data, dict) else None
            for c in chats if isinstance(chats, list) else []:
                if isinstance(c, dict) and c.get("composerId") and not c.get("isDraft"):
                    found.setdefault(ws, {})[str(c["composerId"])] = {"name": str(c.get("name") or "")[:200], "created": c.get("createdAt")}
    shared = os.path.join(cu_user, "globalStorage", "state.vscdb")
    if os.path.isfile(shared) and plain(shared):
        try:
            con = sqlite3.connect("file:" + shared + "?mode=ro", uri=True)
            for cid, ws, created in con.execute("SELECT composerId, workspaceId, createdAt FROM composerHeaders WHERE isSubagent = 0"):
                if cid and ws: found.setdefault(str(ws), {}).setdefault(str(cid), {"name": "", "created": created})
            con.close()
        except Exception:
            pass
    out = [(ws, cu_workspace_name(os.path.join(root, ws)) or "Other", chats) for ws, chats in found.items() if chats]
    return sorted(out, key=lambda x: (-len(x[2]), x[1].lower(), x[0]))

# Antigravity keeps one file per conversation and its rules beside Gemini's
def ag_chats():
    folder = os.path.join(ag_dir, "conversations")
    if not plain(folder) or not os.path.isdir(folder): return []
    return sorted(os.path.join(folder, n) for n in os.listdir(folder) if n.endswith(".pb") and os.path.isfile(os.path.join(folder, n)) and not os.path.islink(os.path.join(folder, n)))

def ag_rules():
    p = Path(home)/".gemini"/"GEMINI.md"
    return [p] if p.is_file() and p.resolve() == p.absolute() else []

# The memory notes an app keeps, as (name in the archive, path)
def memory_files(tool):
    root, pattern = {"cc": (Path(cc_dir)/"projects", "*/memory/*.md"), "cx": (Path(cx_dir)/"memories", "*.md"), "oc": (Path(oc_cfg_dir)/"memories", "*.md")}.get(tool, (None, ""))
    if root is None or root.resolve() != root.absolute() or not root.is_dir(): return []
    return [(str(p.relative_to(root)), str(p)) for p in sorted(root.glob(pattern)) if not p.name.startswith(".") and p.resolve() == p.absolute() and p.is_file()]

# Whether something last changed within this many days. A time may be in seconds or milliseconds.
import time
NOW = time.time()
def within(stamp, days):
    try:
        stamp = float(stamp)
    except (TypeError, ValueError):
        return False
    if stamp > 1e11: stamp /= 1000.0
    return NOW - stamp <= days * 86400

def changed(path):
    try:
        return os.path.getmtime(path)
    except OSError:
        return 0

# OpenCode's sessions as (folder, last change), newest first
def oc_rows():
    if not os.path.isfile(oc_db) or not plain(oc_db): return []
    try:
        con = sqlite3.connect("file:" + oc_db + "?mode=ro", uri=True)
        rows = [{"id": r[0], "title": r[1], "directory": r[2], "created": r[3], "updated": r[4]}
                for r in con.execute("SELECT id, title, directory, time_created, time_updated FROM session ORDER BY time_updated DESC")]
        con.close()
        return rows
    except Exception:
        return []
`;


const PY_SCAN = SOURCES + `
RANGES = (7, 14, 30)

def say(o):
    print(json.dumps(o), flush=True)

# The sessions passed so far in the app being looked in, said a few times a second
seen = {"tool": "", "n": 0, "at": 0.0}
def tick():
    seen["n"] += 1
    now = time.time()
    if now - seen["at"] >= 0.25:
        seen["at"] = now
        say({"seen": seen["tool"], "n": seen["n"]})

def by_age(stamps):
    stamps = list(stamps)
    return [sum(1 for s in stamps if within(s, d)) for d in RANGES]

names = names_only({"cc", "cx", "oc", "cu", "ag"})

def mcp(*labels):
    return sum(len(names.get(label, [])) for label in labels)

def files_in(folder, wanted):
    return sum(1 for n in wanted if os.path.isfile(os.path.join(folder, n)))

def kinds(proj, ins, skills, mem, tools, sess):
    return {"proj": proj, "ins": ins, "skills": skills, "mem": mem, "tools": tools, "sess": sess}

def look_cc():
    projects = cc_projects()
    return kinds(len(projects), files_in(cc_dir, ["CLAUDE.md"]), len(skill_files(os.path.join(cc_dir, "skills"))), len(memory_files("cc")),
                 mcp("claude", "claude-settings"), by_age(changed(f) for _, files in projects for f in files))

def look_cx():
    projects = cx_projects()
    return kinds(sum(1 for cwd, _ in projects if cwd), files_in(cx_dir, ["AGENTS.md", "instructions.md"]), len(skill_files(os.path.join(cx_dir, "skills"))), len(memory_files("cx")),
                 mcp("codex"), by_age(changed(f) for _, files in projects for f in files))

def look_cu():
    chats = cu_chats()
    for _, _, found in chats:
        for _ in found: tick()
    return kinds(len(chats), len(cu_rules()), 0, 0, mcp("cursor"), by_age(chat["created"] for _, _, found in chats for chat in found.values()))

def look_ag():
    chats = ag_chats()
    for _ in chats: tick()
    return kinds(0, len(ag_rules()), 0, 0, mcp("antigravity"), by_age(changed(f) for f in chats))

def look_oc():
    rows = oc_rows()
    for _ in rows: tick()
    return kinds(len({r["directory"] for r in rows if r["directory"]}), files_in(oc_cfg_dir, ["AGENTS.md"]), len(skill_files(os.path.join(oc_cfg_dir, "skills"))), len(memory_files("oc")),
                 mcp("opencode", "opencode-jsonc"), by_age(r["updated"] for r in rows))

claude_email = ""
for p in (os.path.join(home, ".claude.json"), os.path.join(cc_dir, "settings.json")):
    if os.path.isfile(p) and plain(p):
        try:
            d = json.load(open(p, "r", encoding="utf-8"))
            acct = d.get("oauthAccount") or {}
            if isinstance(acct, dict) and acct.get("emailAddress") and not claude_email:
                claude_email = str(acct["emailAddress"])
        except Exception:
            pass
has_claude_creds = bool(claude_email) or os.path.isfile(os.path.join(cc_dir, ".credentials.json"))
if sys.platform == "darwin" and not has_claude_creds and not scratch:
    try:
        r = subprocess.run(
            ["/usr/bin/security", "find-generic-password", "-s", "Claude Code-credentials"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        has_claude_creds = r.returncode == 0
    except Exception:
        pass

# App by app, in the order the Looking step lists them
tools = []
for tid, look in (("cc", look_cc), ("cx", look_cx), ("cu", look_cu), ("ag", look_ag), ("oc", look_oc)):
    seen.update(tool=tid, n=0, at=0.0)
    say({"look": tid})
    try:
        n = look()
    except Exception:
        n = None
    tool = None
    if n and (n["proj"] or n["ins"] or n["skills"] or n["mem"] or n["tools"] or n["sess"][-1]):
        tool = {"id": tid, "n": n}
        tools.append(tool)
    say({"found": tid, "tool": tool, "sessions": seen["n"]})

say({"result": {"tools": tools, "claudeAuth": {"found": has_claude_creds, "email": claude_email}}})
`;

const PY_IMPORT = SOURCES + `
import shutil

os.umask(0o077)
leave = json.loads(sys.argv[1])
if not isinstance(leave, list) or not all(isinstance(k, str) for k in leave):
    raise ValueError("Unexpected selection")
leave = set(leave)
days = int(sys.argv[2])
if days not in (7, 14, 30):
    raise ValueError("Unexpected range")

# Everything found comes over unless its app, or that kind of the app, was left behind
def picked(tool, kind):
    return tool not in leave and tool + "/" + kind not in leave

base = os.environ.get("SMORE_OPENWORK_IMPORT_DEST") or os.path.join(home, ".config", "smore-openwork", "imported")
if not plain(base): raise ValueError("Unexpected archive path")
# One archive for every copy, so a copy that runs again finds what is already there
dest_root = os.path.join(base, "archive")
os.makedirs(dest_root, exist_ok=True)
if not plain(dest_root): raise ValueError("Unexpected archive path")
if os.name == "nt":
    import openwork_win
    openwork_win.protect(dest_root)

done = {"copied": 0, "kept": 0, "skipped": 0, "failed": 0}
by_kind = {"proj": 0, "ins": 0, "skills": 0, "mem": 0, "tools": 0, "sess": 0}
# Transcripts copied per app, and rows in a list
MAX_TRANSCRIPTS = 200
MAX_ROWS = 500

# One line per item, so the window can count the copy as it runs
def step(kind, what, n=1):
    if n <= 0: return
    done[what] += n
    if what in ("copied", "kept"): by_kind[kind] += n
    print(json.dumps({"at": sum(done.values())}), flush=True)

def copy_file(src, dst, kind):
    if not os.path.isfile(src):
        return
    if not plain(src):
        return step(kind, "skipped")
    try:
        # Already here from an earlier copy: left as it is
        if os.path.isfile(dst) and os.path.getsize(dst) == os.path.getsize(src):
            return step(kind, "kept")
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        part = dst + ".part"
        with open(src, "rb") as fsrc, open(part, "wb") as fdst:
            shutil.copyfileobj(fsrc, fdst)
        os.replace(part, dst)
        step(kind, "copied")
    except OSError:
        step(kind, "failed")

# A list of what was found, written whole. The same list as last time is left as it is.
def write_list(path, rows, kind, n=None):
    n = len(rows) if n is None else n
    if not n: return
    text = json.dumps(rows, indent=2)
    dst = os.path.join(dest_root, *path)
    try:
        if os.path.isfile(dst) and open(dst, "r", encoding="utf-8").read() == text:
            return step(kind, "kept", n)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        with open(dst + ".part", "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(dst + ".part", dst)
        step(kind, "copied", n)
    except OSError:
        step(kind, "failed", n)

# Camp's settings for a connected tool: its address, or its command, switched off if it was off.
# None when it can't come over this way: no key, header or environment setting is copied, and a
# tool whose address or command shows a key, or what looks like one, stays a name in the archive.
def camp_server(entry):
    if not isinstance(entry, dict): return None
    off = {"disabled": True} if entry.get("disabled") is True or entry.get("enabled") is False else {}
    url, command, args = entry.get("url") or entry.get("serverUrl") or entry.get("httpUrl"), entry.get("command"), entry.get("args", [])
    texts = [url] if isinstance(url, str) else [command] + args if isinstance(command, str) and command.strip() and isinstance(args, list) and all(isinstance(a, str) for a in args) else []
    if not texts or any(re.search(r"(?i)key|token|secret|passw|bearer|authoriz|credential", t) or any(re.search(r"\\d", r) and re.search(r"[A-Za-z]", r) for r in re.findall(r"[A-Za-z0-9_-]{24,}", t)) for t in texts): return None
    if isinstance(url, str):
        try:
            u = urlparse(url)
            if u.scheme not in ("http", "https") or not u.hostname or u.username or u.password or u.query or u.fragment: return None
        except ValueError:
            return None
        return dict({"type": "remote", "url": url}, **off)
    return dict({"type": "local", "command": texts}, **off)

# Past the cap the newest rows stay. A time may be in seconds or milliseconds.
def capped(rows, kind, field):
    step(kind, "skipped", len(rows) - MAX_ROWS)
    return sorted(rows, key=lambda r: -float(r[field]) / (1000.0 if float(r[field]) > 1e11 else 1.0))[:MAX_ROWS]

# 1. Instructions and rules
for tool, folder, prefix, wanted in (("cc", cc_dir, "claude", ["CLAUDE.md"]), ("cx", cx_dir, "codex", ["AGENTS.md", "instructions.md"]), ("oc", oc_cfg_dir, "opencode", ["AGENTS.md"])):
    for n in wanted:
        if picked(tool, "ins"):
            copy_file(os.path.join(folder, n), os.path.join(dest_root, "instructions", prefix + "-" + n), "ins")
for tool, prefix, rules in (("cu", "cursor", cu_rules), ("ag", "antigravity", ag_rules)):
    if picked(tool, "ins"):
        for p in rules():
            copy_file(str(p), os.path.join(dest_root, "instructions", prefix + "-" + p.name.lstrip(".")), "ins")

# 2. Skills
for tool, folder, namespace in (("cc", os.path.join(cc_dir, "skills"), "claude"), ("cx", os.path.join(cx_dir, "skills"), "codex"), ("oc", os.path.join(oc_cfg_dir, "skills"), "opencode")):
    if not picked(tool, "skills"): continue
    for source in skill_files(folder):
        copy_file(str(source), os.path.join(dest_root, "skills", namespace, source.parent.name, "SKILL.md"), "skills")
# Camp reads skills where they are once its settings name their folder. It already reads Claude
# Code's and its own, so Codex's is the folder that goes in.
skill_dirs = [os.path.join(cx_dir, "skills")] if picked("cx", "skills") and skill_files(os.path.join(cx_dir, "skills")) else []

# 3. Memory notes
for tool, namespace in (("cc", "claude"), ("cx", "codex"), ("oc", "opencode")):
    if not picked(tool, "mem"): continue
    for rel, path in memory_files(tool):
        copy_file(path, os.path.join(dest_root, "memories", namespace, rel), "mem")

# 4. Connected tools: their names go in the archive, and each one another app reaches by an address
#    or a plain command comes into Camp's settings to sign in to again
summary, servers = {}, {}
for label, found in mcp_servers({"cc", "cx", "oc", "cu", "ag"}).items():
    if not picked(MCP_OWNER[label], "tools") or not found: continue
    summary[label] = sorted(found)
    for name in summary[label]:
        if MCP_OWNER[label] != "oc" and name not in servers and camp_server(found[name]): servers[name] = camp_server(found[name])
write_list(("tools", "connected-mcps.json"), summary, "tools", sum(len(v) for v in summary.values()))

# 5. Past sessions and chats changed in the chosen days (a bounded snapshot: transcripts for Claude
#    Code and Codex, a list for the others), and the folders they were made in as the projects
projects = []
sess_dir = os.path.join(dest_root, "sessions")
cc_found = cc_projects() if picked("cc", "sess") or picked("cc", "proj") else []
cx_found = cx_projects() if picked("cx", "sess") or picked("cx", "proj") else []
if picked("cc", "proj"):
    projects += [{"app": "claude", "name": leaf(first_cwd(files[0])) or d, "folder": first_cwd(files[0])} for d, files in cc_found]
if picked("cx", "proj"):
    projects += [{"app": "codex", "name": leaf(cwd), "folder": cwd} for cwd, _ in cx_found if cwd]
for tool, found, name_of in (("cc", cc_found, lambda key, fp: os.path.join("claude", key, os.path.basename(fp))),
                             ("cx", cx_found, lambda key, fp: os.path.join("codex", os.path.relpath(fp, os.path.join(cx_dir, "sessions"))))):
    if not picked(tool, "sess"): continue
    # Past the cap the newest come over: file names say nothing of age (Codex's even sort oldest first)
    recent = sorted(((changed(fp), key, fp) for key, files in found for fp in files if within(changed(fp), days)), key=lambda c: -c[0])
    for _, key, fp in recent[:MAX_TRANSCRIPTS]:
        copy_file(fp, os.path.join(sess_dir, name_of(key, fp)), "sess")
    step("sess", "skipped", len(recent) - MAX_TRANSCRIPTS)
rows = oc_rows() if picked("oc", "sess") or picked("oc", "proj") else []
if picked("oc", "proj"):
    projects += [{"app": "opencode", "name": leaf(d), "folder": d} for d in sorted({r["directory"] for r in rows if r["directory"]})]
if picked("oc", "sess"):
    write_list(("sessions", "opencode-sessions.json"), capped([r for r in rows if within(r["updated"], days)], "sess", "updated"), "sess")
chats = cu_chats() if picked("cu", "sess") or picked("cu", "proj") else []
if picked("cu", "proj"):
    projects += [{"app": "cursor", "name": name, "folder": ""} for _, name, _ in chats]
if picked("cu", "sess"):
    write_list(("sessions", "cursor-chats.json"), capped([{"workspace": name, "id": cid, "name": chat["name"], "created": chat["created"]}
                                                        for ws, name, found in chats for cid, chat in found.items() if within(chat["created"], days)], "sess", "created"), "sess")
if picked("ag", "sess"):
    write_list(("sessions", "antigravity-conversations.json"), capped([{"id": os.path.basename(fp)[:-3], "changed": int(changed(fp))} for fp in ag_chats() if within(changed(fp), days)], "sess", "changed"), "sess")
write_list(("projects.json",), projects, "proj")

if not os.listdir(dest_root):
    try:
        os.rmdir(dest_root)
        dest_root = ""
    except OSError:
        pass

print(json.dumps({"result": {"ok": done["failed"] == 0, "copied": done["copied"], "kept": done["kept"], "skipped": done["skipped"], "failed": done["failed"], "dest": dest_root, "kinds": by_kind, "settings": {"servers": servers, "skills": skill_dirs}}}))
`;

// Adds the connected tools and skill folders a copy brought over to Camp's settings. A server already
// there under the same name is never replaced, in either shape: OpenCode's older one sits directly
// under "mcp". Skill folders go in "skills", a list or, in the older shape, its "paths".
const PY_CONNECT = `
mcp = data.get("mcp", {})
if not isinstance(mcp, dict): raise ValueError("Unexpected mcp settings")
native = mcp.get("servers", {})
new = {k: v for k, v in payload["servers"].items() if not (isinstance(native, dict) and k in native) and not (k not in ("servers", "timeout") and isinstance(mcp.get(k), dict))}
if new:
    if not isinstance(native, dict) or "type" in native: raise ValueError("Unexpected mcp.servers")
    native.update(new)
    mcp["servers"] = native
    data["mcp"] = mcp
skills = data.get("skills", [])
listed = skills.get("paths", []) if isinstance(skills, dict) else skills
more = [p for p in payload.get("skills", []) if not isinstance(listed, list) or p not in listed]
if more:
    if not isinstance(listed, list): raise ValueError("Unexpected skills")
    if isinstance(skills, dict): skills["paths"] = listed + more
    else: data["skills"] = listed + more
`;

const PY_PREP_DIR = `
import json, os, re, subprocess, sys

req = json.loads(sys.argv[1])
mode = req.get("mode") or "new"
home = os.environ.get("SMORE_OPENWORK_MIGRATION_HOME") or os.environ.get("RUNE_DIRS_ROOT") or os.path.expanduser("~")
docs = os.path.join(home, "Documents")
os.makedirs(docs, exist_ok=True)

if mode == "folder":
    if not req.get("folder") or not os.path.isdir(req["folder"]):
        print(json.dumps({"ok":False, "error":"Choose an existing folder"}))
        sys.exit(0)
    target = os.path.expanduser(str(req["folder"]))
    print(json.dumps({"ok": True, "path": target}))
elif mode == "clone":
    repo = str(req.get("repo") or "").strip()
    m = re.fullmatch(r"(?:(?:https://github\\.com/|git@github\\.com:))?([A-Za-z0-9-]+)/([A-Za-z0-9._-]+?)(?:\\.git)?/?", repo)
    if not m or m[2] in (".",".."):
        print(json.dumps({"ok":False, "error":"Enter a GitHub URL or owner/repository"}))
        sys.exit(0)
    name = m[2]
    if not repo.startswith(("https://","git@")): repo = "https://github.com/"+repo
    target = os.path.join(docs, name)
    if os.path.lexists(target):
        print(json.dumps({"ok": False, "error":"That name already exists in Documents. Choose the existing folder or rename it first."}))
        sys.exit(0)
    r = subprocess.run(["git", "clone", "--depth", "1", "--", repo, target], capture_output=True, text=True,env=dict(os.environ,GIT_TERMINAL_PROMPT="0"))
    if r.returncode != 0:
        print(json.dumps({"ok": False, "error": "Couldn’t clone the repository. Check the address and GitHub access."}))
        sys.exit(0)
    print(json.dumps({"ok": True, "path": target}))
else:
    # A profile that already works in Documents/Camp keeps that folder. A new one gets
    # Documents/S’mores (the name is written with its escape so it survives any command line).
    old = os.path.join(docs, "Camp")
    target = old if os.path.isdir(old) else os.path.join(docs, "S\\u2019mores")
    os.makedirs(target, exist_ok=True)
    print(json.dumps({"ok": True, "path": target}))
`;

// The apps the look goes through, in the order the Looking step lists them.
const APPS = [
    { id: "cc", name: "Claude Code", mark: "claude" },
    { id: "cx", name: "ChatGPT/Codex", mark: "openai" },
    { id: "cu", name: "Cursor", mark: "cursor" },
    { id: "ag", name: "Antigravity", mark: "antigravity" },
    { id: "oc", name: "OpenCode", mark: "opencode" },
];
// What comes over, in the order the Bring step lists it, and the day ranges of past sessions.
const KINDS = ["proj", "ins", "skills", "mem", "tools", "sess"];
const RANGES = [7, 14, 30];

// How many of one kind an app keeps: `tool.n` is the look's count by kind, and past sessions are
// counted once per range.
function count(tool, kind, days) {
    const n = tool.n[kind];
    return kind === "sess" ? n[Math.max(0, RANGES.indexOf(days))] : n;
}

// Starts a script and hands on each line it prints as JSON. `onEnd` runs once when it has
// exited without `stop` being asked. Returns the function that stops it.
function run(Process, args, timeout, onLine, onEnd) {
    const child = Process.Spawn({ program: "openwork-python", args: ["-I", "-u", "-c"].concat(args), timeout });
    let phase = "running";
    // HOST-WAIT: a script's output can sit undelivered while nothing else happens in the window,
    // and then arrives with the next key or pointer event. Seen in a headless window, every time
    // for the look the platforms step starts by itself. A timer that is due keeps the window's
    // clock turning, so one runs for as long as the script does.
    const beat = () => {
        if (phase === "running") task.delay(0.25, beat);
    };
    beat();
    // Process.Output delivers pipe chunks. A JSON line may span several callbacks.
    let buffer = "";
    child.Output.Connect((stream, text) => {
        if (stream !== "stdout" || phase !== "running") return;
        buffer += text;
        while (phase === "running" && buffer.includes("\n")) {
            const end = buffer.indexOf("\n");
            const line = buffer.slice(0, end).trim();
            buffer = buffer.slice(end + 1);
            if (line.startsWith("{")) onLine(JSON.parse(line));
        }
    });
    // The last output can arrive just after the exit, so the exit waits a turn before it counts.
    child.Exited.Connect(() => task.defer(() => {
        if (phase !== "running") return;
        phase = "ended";
        onEnd();
    }));
    return () => {
        if (phase !== "running") return;
        phase = "stopped";
        if (child.Running()) child.Kill();
    };
}

// The look, app by app. `onEvent` gets `{ phase: "app", id }` as it starts on an app,
// `{ phase: "seen", id, n }` with the sessions passed so far, `{ phase: "found", id, tool }` with
// what the app keeps (`tool` is null when it keeps nothing), then one
// `{ phase: "done", tools, claudeAuth }` or `{ phase: "failed" }`. Returns the function that stops it.
function look(Process, onEvent) {
    if (!Process || typeof Process.Spawn !== "function") {
        task.defer(() => onEvent({ phase: "failed" }));
        return () => {};
    }
    let result = null;
    return run(Process, [PY_SCAN], 600, (line) => {
        if (line.look) onEvent({ phase: "app", id: line.look });
        else if (line.seen) onEvent({ phase: "seen", id: line.seen, n: line.n });
        else if (line.found) onEvent({ phase: "found", id: line.found, tool: line.tool, sessions: line.sessions });
        else if (line.result) result = line.result;
    }, () => onEvent(result ? { phase: "done", tools: result.tools || [], claudeAuth: result.claudeAuth || { found: false, email: "" } } : { phase: "failed" }));
}

// Runs the copy and reports as it goes: `{ phase: "progress", at }` with the items dealt with so
// far, then one `{ phase: "done", result }`, or `{ phase: "cut", at }` when it ended without its
// result (its time ran out, or it was stopped from outside): what it had dealt with by then is
// in the archive. `leave` is the keys of what stays behind ("cc" or "cc/sess") and `days` how far
// back past sessions go. Returns the function that stops it.
function importMacTools(Process, leave, days, onEvent) {
    if (!Array.isArray(leave) || !RANGES.includes(days) || !Process || typeof Process.Spawn !== "function") {
        task.defer(() => onEvent({ phase: "cut", at: 0 }));
        return () => {};
    }
    let result = null;
    let at = 0;
    return run(Process, [PY_IMPORT, JSON.stringify(leave), String(days)], 300, (line) => {
        if (line.result) result = line.result;
        else if (line.at !== undefined) {
            at = line.at;
            onEvent({ phase: "progress", at });
        }
    }, () => {
        if (!result) return onEvent({ phase: "cut", at });
        const settings = result.settings || {};
        if (!Object.values(settings).some((v) => Object.keys(v).length)) return onEvent({ phase: "done", result });
        // What Camp reads from its settings goes in them before the copy counts as done
        task.spawn(async () => {
            const saved = await config.write(Process, PY_CONNECT, settings);
            if (!saved.ok) console.warn("bring: not added to Camp's settings: " + saved.error);
            onEvent({ phase: "done", result });
        });
    });
}

// The whole look and the whole copy as one answer each, for a caller that has `Process.RunAsync`
// and no window: the release checks run them this way against the packaged Python
// (.github/openwork/capture.ps1). The app itself uses `look` and `importMacTools` above.
async function whole(Process, args, timeout) {
    if (!Process || typeof Process.RunAsync !== "function") return null;
    try {
        const out = await Process.RunAsync({ program: "openwork-python", args: ["-I", "-c"].concat(args), timeout });
        if (!out || !(out.ok || out.code === 0 || out.exitCode === 0) || !out.stdout) return null;
        // Each script prints a line as it goes and its result last.
        const last = JSON.parse(out.stdout.trim().split("\n").pop());
        return last.result || null;
    } catch (_err) {
        return null;
    }
}

/** Answers `{ tools, claudeAuth }`, with `error: true` when the look could not run. */
async function scanMacToolsAsync(Process) {
    const result = await whole(Process, [PY_SCAN], 600);
    if (!result) return { tools: [], error: true, claudeAuth: { found: false, email: "" } };
    return { tools: result.tools || [], claudeAuth: result.claudeAuth || { found: false, email: "" } };
}

/** Answers the copy's result (`ok`, `copied`, `kept`, `skipped`, `failed`, `dest`, `kinds`, `settings`), and writes no settings. `days` is 30 when left out. */
async function importMacToolsAsync(Process, leave, days) {
    const range = days === undefined ? 30 : days;
    if (!Array.isArray(leave) || !RANGES.includes(range)) return { ok: false, copied: 0, kept: 0, failed: 1 };
    return (await whole(Process, [PY_IMPORT, JSON.stringify(leave), String(range)], 300)) || { ok: false, copied: 0, kept: 0, failed: 1 };
}

async function prepareWorkspaceFolderAsync(Process, spec) {
    if (!Process || typeof Process.RunAsync !== "function") {
        return { ok: false, error: "Folder access is unavailable" };
    }
    try {
        const out = await Process.RunAsync({
            program: "openwork-python",
            args: ["-I", "-c", PY_PREP_DIR, JSON.stringify(spec)],
            timeout: 180,
        });
        if (out && (out.ok || out.code === 0 || out.exitCode === 0) && out.stdout) {
            return JSON.parse(out.stdout.trim());
        }
    } catch (err) {
        return { ok: false, error: String(err) };
    }
    return { ok: false, error: "Could not prepare workspace folder" };
}

module.exports = {
    PY_SCAN,
    PY_IMPORT,
    APPS,
    KINDS,
    RANGES,
    count,
    look,
    importMacTools,
    scanMacToolsAsync,
    importMacToolsAsync,
    prepareWorkspaceFolderAsync,
};

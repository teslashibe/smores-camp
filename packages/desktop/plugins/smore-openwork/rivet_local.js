// Native-only grants for a selected engineering task. This module never exposes
// a shell tool or approves a request received from the model.
const SCRIPT = `
import hashlib, json, os, re, shutil, signal, subprocess, sys, tempfile
from pathlib import Path

try:
    req = json.loads(sys.stdin.read())
    spec = req["spec"]
    if not re.fullmatch(r"engineering-[a-f0-9]{24}", spec["taskId"]): raise ValueError("Invalid task identity")
    repo = Path(spec["repo"]).resolve(strict=True)
    clean_env = {k:os.environ[k] for k in ("PATH","TMPDIR","TMP","TEMP","LANG","LC_ALL","SYSTEMROOT","WINDIR") if k in os.environ}
    clean_env.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1", GIT_TERMINAL_PROMPT="0")
    git = shutil.which("git")
    if not git: raise ValueError("Git is unavailable on this Mac")

    def command(args, cwd=repo):
        out = subprocess.run([git,"--no-optional-locks","-c","core.fsmonitor=false","-c","core.hooksPath="+os.devnull,"-c","submodule.recurse=false", "-C",str(cwd)]+args, env=clean_env, capture_output=True, timeout=60)
        if out.returncode: raise ValueError(out.stderr.decode("utf8","replace")[-2000:] or "Git did not complete")
        return out.stdout

    top = Path(command(["rev-parse","--show-toplevel"]).decode().strip()).resolve()
    if top != repo: raise ValueError("Select the repository root")
    base = command(["rev-parse","--verify","--end-of-options",spec["base"]+"^{commit}"]).decode().strip()
    if not re.fullmatch(r"[a-f0-9]{40,64}",base): raise ValueError("The selected base is not a commit")
    home = Path(os.environ.get("SMORE_OPENWORK_MIGRATION_HOME") or os.environ.get("RUNE_DIRS_ROOT") or Path.home())
    root = home/".local"/"share"/"smore-camp"/"engineering"/hashlib.sha256(req["scope"].encode()).hexdigest()[:16]/spec["taskId"]
    root.mkdir(parents=True,exist_ok=True,mode=0o700)
    work = root/"checkout"
    manifest_path = root/"manifest.json"
    branch = "rivet-"+spec["taskId"]
    contract = {"repo":str(repo),"base":base,"branch":branch,"files":spec["files"],"checks":spec["checks"]}

    def save(value):
        with tempfile.NamedTemporaryFile(dir=root,delete=False,mode="w") as f:
            json.dump(value,f); tmp=f.name
        os.chmod(tmp,0o600); os.replace(tmp,manifest_path)

    def inside(name):
        candidate = (work/name).resolve()
        return candidate == work.resolve() or work.resolve() in candidate.parents

    def allowed(name):
        return any(name == value.rstrip("/") or value.endswith("/") and name.startswith(value) for value in spec["files"])

    if req["operation"] == "inspect":
        print(json.dumps({"ok":True,"repo":str(repo),"base":base,"dirty":bool(command(["status","--porcelain=v1","--untracked-files=all"]))})); sys.exit()
    if manifest_path.exists():
        state = json.loads(manifest_path.read_text())
        if state["contract"] != contract: raise ValueError("This task has another approved scope or base")
    else:
        state = {"contract":contract,"worktree":str(work),"checks":[]}
        save(state)
    if req["operation"] in ("prepare","verify"):
        if req["operation"] == "verify" and not work.exists(): raise ValueError("The granted worktree is unavailable")
        if not work.exists():
            exists = subprocess.run([git,"-C",str(repo),"show-ref","--verify","--quiet","refs/heads/"+branch],env=clean_env).returncode == 0
            command(["worktree","add"]+([] if exists else ["-b",branch])+[str(work),branch if exists else base])
        common = Path(command(["rev-parse","--git-common-dir"],work).decode().strip())
        common = (work/common).resolve() if not common.is_absolute() else common.resolve()
        original = Path(command(["rev-parse","--git-common-dir"]).decode().strip())
        original = (repo/original).resolve() if not original.is_absolute() else original.resolve()
        if common != original: raise ValueError("The worktree belongs to another repository")
        for name in spec["files"]:
            if not inside(name.rstrip("/")): raise ValueError("An approved path leaves this worktree")
        for folder, directories, names in os.walk(work,followlinks=False):
            directories[:] = [name for name in directories if name != ".git"]
            for name in directories+names:
                entry = Path(folder)/name
                if entry.is_symlink() and not inside(str(entry.relative_to(work))): raise ValueError("A readable symlink leaves the granted worktree")
        # Keep the native grant stable when a worker creates an approved file.
        roots = {name.rstrip("/") for name in spec["files"] if "/" not in name.rstrip("/")}
        read_paths = sorted(roots | {entry.name for entry in work.iterdir() if entry.name != ".git"})
        if any(not inside(name) for name in read_paths): raise ValueError("A readable path leaves the granted worktree")
        save(state)
        print(json.dumps({"ok":True,"readPaths":read_paths,"taskId":spec["taskId"],"worktree":str(work),"base":base,"branch":branch,"manifest":str(manifest_path)})); sys.exit()
    if not work.is_dir(): raise ValueError("Prepare the approved worktree first")
    if req["operation"] == "evidence":
        patch = root/"changes.patch"
        logs = [{"id":c["id"],"ok":c["ok"],"log":(root/("check-"+c["id"]+".log")).read_text(errors="replace")[:65536]} for c in state["checks"]]
        print(json.dumps({"ok":True,"patchText":patch.read_text(errors="replace")[:2097152] if patch.exists() else "","checks":logs})); sys.exit()
    if req["operation"] == "patch":
        tracked = command(["diff","--name-only","-z",base,"--"],work).decode("utf8","surrogateescape").split(chr(0))
        new = command(["ls-files","--others","--exclude-standard","-z"],work).decode("utf8","surrogateescape").split(chr(0))
        changed = sorted(set(name for name in tracked+new if name))
        outside = [name for name in changed if not allowed(name) or not inside(name)]
        if outside: raise ValueError("Changes exceed the approved files: "+", ".join(outside[:10]))
        if any(new): command(["add","--intent-to-add","--"]+[name for name in new if name],work)
        patch = command(["diff","--binary","--no-ext-diff","--no-textconv",base,"--"],work)
        dest = root/"changes.patch"; dest.write_bytes(patch); os.chmod(dest,0o600)
        state["patch"] = str(dest); state["changed"] = changed; save(state)
        print(json.dumps({"ok":True,"path":str(dest),"bytes":len(patch),"sha256":hashlib.sha256(patch).hexdigest(),"changed":changed})); sys.exit()
    if req["operation"] == "check":
        check = next((c for c in spec["checks"] if c["id"] == req["checkId"]),None)
        if not check: raise ValueError("This check was not approved")
        dest = root/("check-"+check["id"]+".log")
        timed_out = False
        with dest.open("wb") as out:
            child = subprocess.Popen([check["program"]]+check["args"],cwd=work,env=clean_env,stdout=out,stderr=subprocess.STDOUT,start_new_session=True)
            def end_child(sig, frame):
                if child.poll() is None:
                    os.killpg(child.pid,signal.SIGTERM)
                    try: child.wait(timeout=2)
                    except subprocess.TimeoutExpired:
                        os.killpg(child.pid,signal.SIGKILL); child.wait()
                raise SystemExit(130)
            signal.signal(signal.SIGTERM,end_child)
            try: code=child.wait(timeout=check["timeout"])
            except subprocess.TimeoutExpired:
                os.killpg(child.pid,signal.SIGKILL); child.wait(); code=-1; timed_out=True
        os.chmod(dest,0o600)
        result = {"id":check["id"],"ok":code==0,"code":code,"timedOut":timed_out,"path":str(dest)}
        state["checks"] = [c for c in state["checks"] if c["id"] != check["id"]]+[result]; save(state)
        print(json.dumps({"ok":True,"result":result})); sys.exit()
    raise ValueError("Unknown local task operation")
except (OSError, ValueError, subprocess.SubprocessError) as error:
    print(json.dumps({"ok":False,"reason":str(error)[-2000:]}))
`;

function valid(spec) {
    if (!spec || typeof spec.outcome !== "string" || !spec.outcome.trim() || !/^engineering-[a-f0-9]{24}$/.test(spec.taskId) || !String(spec.repo || "").startsWith("/") || !spec.base || String(spec.base).startsWith("-")) return false;
    if (!Array.isArray(spec.files) || !spec.files.length || spec.files.some((path) => typeof path !== "string" || !path || path.startsWith("/") || path.includes("\\") || path.split("/").some((part) => part === ".." || part.toLowerCase() === ".git") || /[\0\r\n*?]/.test(path))) return false;
    if (!Array.isArray(spec.checks) || !spec.checks.length || spec.checks.some((check) => !check || typeof check.id !== "string" || !/^[a-z0-9-]+$/.test(check.id) || typeof check.program !== "string" || !check.program || !Array.isArray(check.args) || check.args.some((arg) => typeof arg !== "string") || !Number.isSafeInteger(check.timeout) || check.timeout < 1 || check.timeout > 90)) return false;
    if (new Set(spec.checks.map((check) => check.id)).size !== spec.checks.length) return false;
    if (!Array.isArray(spec.actions) || spec.actions.some((action) => !["read", "edit", "check"].includes(action))) return false;
    return Boolean(spec.budget && Number.isSafeInteger(spec.budget.maxWorkerRuns) && spec.budget.maxWorkerRuns > 0 && spec.budget.allowPaid === false);
}

function approvalText(spec) {
    return `Local engineering task\n${spec.outcome}\nRepository\n${spec.repo}\nBase revision\n${spec.base}\nRead access\nThe selected repository checkout\nFiles Rivet may edit\n${spec.files.join(", ")}\nChecks\n${spec.checks.map((check) => [check.program].concat(check.args).join(" ")).join(", ")}\nUp to ${spec.budget.maxWorkerRuns} tracked worker runs, paid calls disabled\nChecks execute the selected project code under your Mac account\nWork stays in a separate checkout, with no automatic push, merge or cloud fallback`;
}

function create(ctx, options) {
    const Process = ctx.GetService("Process");
    const Store = ctx.GetService("Store");
    const grants = Store.Value("rivet-local-approvals", {});
    const runs = Store.Value("rivet-local-runs", {});
    const active = new Map();
    const scope = options.scope;
    function approval(id, taskId) {
        const value = grants.Get()[id];
        return value && value.scope === scope() && valid(value.spec) && value.spec.taskId === taskId ? value.spec : null;
    }
    async function approve(spec, confirm) {
        if (!valid(spec) || typeof confirm !== "function") return { ok: false, reason: "Choose the repository, files, checks, permitted actions and a worker-run budget first" };
        if (!await confirm(approvalText(spec))) return { ok: false, reason: "Local task was not approved" };
        const id = `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
        grants.Set(Object.assign({}, grants.Get(), { [id]: { scope: scope(), spec: JSON.parse(JSON.stringify(spec)) } }));
        const inspected = await call("inspect", id, spec.taskId);
        if (!inspected.ok) { const next = Object.assign({}, grants.Get()); delete next[id]; grants.Set(next); return inspected; }
        const frozen = Object.assign({}, spec, { repo: inspected.repo, base: inspected.base });
        grants.Set(Object.assign({}, grants.Get(), { [id]: { scope: scope(), spec: JSON.parse(JSON.stringify(frozen)) } }));
        return { ok: true, approvalId: id };
    }
    async function call(operation, id, taskId, extra) {
        const spec = approval(id, taskId);
        const permission = operation === "prepare" ? "edit" : operation === "check" ? "check" : "read";
        if (!spec || !spec.actions.includes(permission)) return { ok: false, reason: `Approve ${permission} access for this local task` };
        if (!Process || typeof Process.RunAsync !== "function") return { ok: false, reason: "The local engineering helper is unavailable" };
        if (operation === "prepare") {
            const conflict = Object.values(runs.Get()).find((run) => run.scope === scope() && run.spec.taskId !== taskId && run.spec.repo === spec.repo && run.status !== "done" && spec.files.some((path) => run.spec.files.some((other) => path === other || path.startsWith(other.endsWith("/") ? other : other+"/") || other.startsWith(path.endsWith("/") ? path : path+"/"))));
            if (conflict) return { ok: false, reason: "Another local task owns these files", taskId: conflict.spec.taskId };
            runs.Set(Object.assign({}, runs.Get(), { [taskId]: { scope: scope(), spec, status: "preparing" } }));
        }
        const selectedCheck = operation === "check" ? spec.checks.find((check) => check.id === extra.checkId) : null;
        if (operation === "check" && !selectedCheck) return { ok: false, reason: "That check was not approved" };
        const request = { program: "openwork-python", args: ["-I", "-c", SCRIPT], stdin: JSON.stringify(Object.assign({ operation, scope: scope(), spec }, extra || {})), timeout: operation === "check" ? selectedCheck.timeout+10 : 90 };
        let out;
        if (operation === "check" && typeof Process.Spawn === "function") {
            out = await new Promise((resolve) => {
                const child = Process.Spawn(request);
                let didStop;
                const stopped = new Promise((resolve) => { didStop = resolve; });
                active.set(taskId, { child, stopped });
                let stdout = "";
                child.Output.Connect((stream, text) => { if (stream === "stdout") stdout = (stdout+text).slice(-65536); });
                child.Exited.Connect((result) => task.defer(() => { active.delete(taskId); didStop(); resolve({ ok: result.code === 0 && !result.killed, stdout }); }));
            });
        } else if (operation === "check") return { ok: false, reason: "This helper cannot cancel checks, open the worktree to run the approved check locally" };
        else out = await Process.RunAsync(request);
        if (!out || !out.ok) return { ok: false, reason: "The local operation did not finish, review its saved worktree before retrying" };
        let result;
        try { result = JSON.parse(out.stdout); } catch (_error) { return { ok: false, reason: "The local helper returned no result" }; }
        if (result.ok && operation === "prepare") runs.Set(Object.assign({}, runs.Get(), { [taskId]: { scope: scope(), spec, status: "ready", worktree: result.worktree } }));
        return result;
    }
    return {
        approve, approval,
        revoke(id) { const next = Object.assign({}, grants.Get()); delete next[id]; grants.Set(next); },
        inspect: (id, taskId) => call("inspect", id, taskId),
        prepare: (id, taskId) => call("prepare", id, taskId),
        patch: (id, taskId) => call("patch", id, taskId),
        async verify(id, taskId) { const run = runs.Get()[taskId]; if (!run || run.scope !== scope() || run.status !== "ready") return { ok: false, reason: "Prepare the granted worktree before dispatch" }; return call("verify", id, taskId); },
        evidence: (id, taskId) => call("evidence", id, taskId),
        check: (id, taskId, checkId) => call("check", id, taskId, { checkId }),
        async cancel(taskId) { const running = active.get(taskId); if (running) { if (running.child.Running()) running.child.Kill(); await running.stopped; } },
        finish(taskId) { const run = runs.Get()[taskId]; if (run && run.scope === scope()) runs.Set(Object.assign({}, runs.Get(), { [taskId]: Object.assign({}, run, { status: "done" }) })); },
    };
}
module.exports = { create, approvalText };

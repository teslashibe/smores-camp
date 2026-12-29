import type { Files } from "./queue"

const script = String.raw`
import fcntl, hashlib, json, os, secrets, stat, sys

os.umask(0o077)
spec = json.load(sys.stdin)
root = spec["directory"]
name = spec["name"]
if name not in ("queue", "settings", "icp") or not os.path.isabs(root) or os.path.realpath(root) != root:
    sys.exit(1)
file = "smore-linkedin-" + name + ".json"
flags = os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY
parent = os.open(root, flags)
try:
    os.mkdir(".opencode", mode=0o700, dir_fd=parent)
except FileExistsError:
    pass
folder = os.open(".opencode", flags, dir_fd=parent)
fcntl.flock(folder, fcntl.LOCK_EX)
identity = [str(n) for n in (os.fstat(parent).st_dev, os.fstat(parent).st_ino, os.fstat(folder).st_dev, os.fstat(folder).st_ino)]
if spec.get("identity", identity) != identity:
    sys.exit(1)

def load():
    try:
        fd = os.open(file, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=folder)
    except FileNotFoundError:
        return None
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            sys.exit(1)
        return stream.read().decode("utf-8")

def digest(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest() if text is not None else ""

before = load()
version = digest(before)
if spec.get("version", version) != version:
    sys.exit(1)
if "write" not in spec:
    offset = spec["offset"]
    part = (before or "")[offset:offset+524288]
    end = offset + len(part)
    print(json.dumps(dict(identity=identity, version=version, part=part, next=end if end < len(before or "") else None)))
    sys.exit(0)
if "version" not in spec:
    sys.exit(1)
temp = "." + file + "." + secrets.token_hex(16)
with os.fdopen(os.open(temp, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600, dir_fd=folder), "wb") as stream:
    try:
        stream.write(spec["write"].encode("utf-8"))
        stream.flush()
        os.fsync(stream.fileno())
        if load() != before or not os.path.samestat(os.stat(os.path.join(root, ".opencode"), follow_symlinks=False), os.fstat(folder)):
            sys.exit(1)
        os.replace(temp, file, src_dir_fd=folder, dst_dir_fd=folder)
        os.fsync(folder)
    finally:
        try:
            os.unlink(temp, dir_fd=folder)
        except FileNotFoundError:
            pass
print(json.dumps(dict(version=digest(spec["write"]))))
`

export function OllieFolder(process: ProcessService, directory: string, session: string, current: () => boolean,
    validate: (value: Files[keyof Files], kind: keyof Files) => boolean) {
  const saved = new Map<keyof Files, { version: string; sessions: Record<string, unknown> }>()
  let identity: string[] | undefined
  let writing = Promise.resolve()
  function check() {
    if (!current()) throw new Error("Session changed")
  }
  async function access(name: keyof Files, offset: number, version?: string, write?: string) {
    check()
    const result = await process.RunAsync({
      program: "openwork-python", args: ["-I", "-S", "-B", "-c", script], timeout: 30,
      stdin: JSON.stringify({ directory, name, identity, offset, version, write }),
    })
    check()
    if (!result.ok) throw new Error("Couldn’t verify Ollie’s folder. Reload before continuing.")
    const data = JSON.parse(result.stdout)
    if (typeof data.version !== "string" || !/^(?:[0-9a-f]{64})?$/.test(data.version)) throw new Error("Invalid saved data")
    return data
  }
  async function read<K extends keyof Files>(name: K, fallback: Files[K]): Promise<Files[K]> {
    await writing
    let version: string | undefined
    let offset = 0
    const parts: string[] = []
    for (;;) {
      const data = await access(name, offset, version)
      const id = data.identity
      if (!Array.isArray(id) || id.length !== 4 || (identity && JSON.stringify(identity) !== JSON.stringify(id)) ||
          (version !== undefined && data.version !== version) || typeof data.part !== "string") throw new Error("Session changed")
      identity = id
      version = data.version as string
      parts.push(data.part)
      if (data.next === null) break
      if (!Number.isSafeInteger(data.next) || data.next <= offset) throw new Error("Invalid saved data")
      offset = data.next
    }
    const data = version ? JSON.parse(parts.join("")) : { version: 1, sessions: {} }
    if (data?.version !== 1 || !data.sessions || typeof data.sessions !== "object" || Array.isArray(data.sessions)) {
      throw new Error("Invalid saved data")
    }
    if (!Object.hasOwn(data.sessions, session)) {
      saved.set(name, { version, sessions: data.sessions })
      return fallback
    }
    const value = data.sessions[session]
    if (!validate(value, name)) throw new Error("Invalid saved data")
    saved.set(name, { version, sessions: data.sessions })
    return value
  }
  function write<K extends keyof Files>(name: K, value: Files[K]) {
    const copy = JSON.parse(JSON.stringify(value))
    const result = writing.then(async () => {
      const before = saved.get(name)
      if (!identity || !before || !validate(copy, name)) throw new Error("Invalid saved data")
      const sessions = { ...before.sessions, [session]: copy }
      const after = JSON.stringify({ version: 1, sessions })
      const result = await access(name, 0, before.version, after)
      saved.set(name, { version: result.version, sessions })
    })
    writing = result.catch(() => {})
    return result
  }
  return { read, write }
}

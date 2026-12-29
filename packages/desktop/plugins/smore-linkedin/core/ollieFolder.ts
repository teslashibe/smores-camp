import type { Files, ProfileLocks, SaveQueue } from "./queue"

const script = String.raw`
import fcntl, hashlib, json, os, secrets, stat, sys, time

os.umask(0o077)
spec = json.load(sys.stdin)
root = spec["directory"]
if not os.path.isabs(root) or os.path.realpath(root) != root:
    sys.exit(1)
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

def path(name):
    if name not in ("queue", "settings", "icp"):
        sys.exit(1)
    return "smore-linkedin-" + name + ".json"

def load(file):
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

def check_folder():
    if not os.path.samestat(os.stat(os.path.join(root, ".opencode"), follow_symlinks=False), os.fstat(folder)):
        sys.exit(1)

def check_deadline():
    if "deadline" in spec and time.time() * 1000 >= spec["deadline"]:
        sys.exit(1)

def stage(file, text):
    temp = "." + file + ".pending-" + secrets.token_hex(16)
    with os.fdopen(os.open(temp, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600, dir_fd=folder), "wb") as stream:
        try:
            stream.write(text.encode("utf-8"))
            stream.flush()
            os.fsync(stream.fileno())
        except OSError:
            os.unlink(temp, dir_fd=folder)
            raise
    return temp

def publish(temp, file):
    check_folder()
    os.replace(temp, file, src_dir_fd=folder, dst_dir_fd=folder)
    os.fsync(folder)

settings = path("settings")
icp = path("icp")
preference = "learningEnabled" if spec.get("optOut") else "tickCadence" if spec.get("pause") else None
disabled = False if spec.get("optOut") else 0

def saved_preference(data):
    value = data["sessions"][spec["session"]]
    if data["version"] != 1 or not isinstance(value["channel"], dict) or type(value["learningEnabled"]) is not bool:
        sys.exit(1)
    return value

def recover():
    before = load(settings)
    if before is None:
        return
    data = json.loads(before)
    if "targeting" not in data:
        return
    pending = data.pop("targeting")
    actual = digest(load(icp))
    if actual == pending["after"]:
        data["sessions"][pending["session"]] = pending["value"]
    elif actual != pending["before"]:
        sys.exit(1)
    temp = stage(settings, json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    try:
        publish(temp, settings)
    finally:
        discard(temp)

def discard(temp):
    try:
        os.unlink(temp, dir_fd=folder)
    except FileNotFoundError:
        pass

check_folder()
check_deadline()
if spec.get("verify"):
    if any(update["name"] == "settings" for update in spec["verify"]):
        recover()
    versions = {}
    for update in spec["verify"]:
        actual = load(path(update["name"]))
        if actual != update["write"]:
            if preference and update["name"] == "settings" and saved_preference(json.loads(actual))[preference] == disabled:
                print(json.dumps(dict(merged=True)))
                sys.exit(0)
            sys.exit(1)
        versions[update["name"]] = digest(actual)
    print(json.dumps(dict(versions=versions)))
    sys.exit(0)
if "updates" not in spec:
    if spec["name"] == "settings" and spec["offset"] == 0:
        prefixes = tuple("." + file + ".pending-" for file in (settings, icp, path("queue")))
        for temp in os.listdir(folder):
            if not temp.startswith(prefixes):
                continue
            token = temp.rsplit("-", 1)[-1]
            if len(token) != 32 or any(ch not in "0123456789abcdef" for ch in token) or temp[:-32] not in prefixes:
                continue
            info = os.stat(temp, dir_fd=folder, follow_symlinks=False)
            if stat.S_ISREG(info.st_mode) and info.st_uid == os.geteuid() and stat.S_IMODE(info.st_mode) == 0o600 and info.st_nlink == 1:
                discard(temp)
    if spec["name"] in ("settings", "icp"):
        recover()
    if "settingsVersion" in spec and digest(load(settings)) != spec["settingsVersion"]:
        sys.exit(1)
    before = load(path(spec["name"]))
    version = digest(before)
    if spec.get("version", version) != version:
        sys.exit(1)
    offset = spec["offset"]
    part = (before or "")[offset:offset+524288]
    end = offset + len(part)
    print(json.dumps(dict(identity=identity, version=version, part=part, next=end if end < len(before or "") else None)))
    sys.exit(0)
versions = {}
originals = {}
staged = {}
prepared = None
merged = False
try:
    if preference:
        recover()
    for update in spec["updates"]:
        name = update["name"]
        file = path(name)
        before = load(file)
        if file in originals:
            sys.exit(1)
        if digest(before) != update["version"]:
            if not preference or file != settings:
                print(json.dumps(dict(conflict=True)))
                sys.exit(0)
            data = json.loads(before)
            saved_preference(data)[preference] = disabled
            update["write"] = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
            merged = True
        originals[file] = before
        if before != update["write"]:
            staged[file] = stage(file, update["write"])
        versions[name] = digest(update["write"])
    if settings in staged and icp in staged:
        data = json.loads(originals[settings]) if originals[settings] is not None else dict(version=1, sessions={})
        session = spec["session"]
        value = json.loads(load(staged[settings]))["sessions"][session]
        data["targeting"] = dict(before=digest(originals[icp]), after=versions["icp"], session=session, value=value)
        prepared = stage(settings, json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    if any(load(file) != before for file, before in originals.items()):
        sys.exit(1)
    check_deadline()
    if prepared:
        publish(prepared, settings)
        check_deadline()
    for file in (icp, settings, path("queue")):
        if file in staged:
            publish(staged[file], file)
finally:
    for temp in [*staged.values(), prepared]:
        if temp:
            discard(temp)
print(json.dumps(dict(versions=versions, merged=merged)))
`

const writes = {
  settings: new Map<string, Promise<void>>(),
  icp: new Map<string, Promise<void>>(),
  queue: new Map<string, Promise<void>>(),
}
const failedOptOut = new Set<string>()

export function pendingTargeting(directory: string) {
  return writes.icp.get(directory)
}

function profileLocks(session: string, legacy: string, sessions: Record<string, Files["queue"]>): ProfileLocks {
  const replies: { member?: string; conversation: string; sent?: string }[] = []
  const sequences = new Map<string, number>()
  for (const [key, prior] of Object.entries(sessions)) {
    if (key === legacy || key === session) continue
    let parts
    try { parts = JSON.parse(key) } catch { continue }
    if (!Array.isArray(parts) || parts.length !== 4 || typeof parts[3] !== "string" ||
        !parts[3] || JSON.stringify(parts.slice(0, 3)) !== session) continue
    if (Array.isArray(prior?.replies)) for (const reply of prior.replies) {
      if (!reply?.args?.conversation_urn || reply.receipt?.state === "blocked") continue
      replies.push({ member: reply.sender_urn, conversation: reply.args.conversation_urn,
        sent: reply.receipt?.state === "sent" ? reply.args.anchor_message_urn || reply.args.expected_inbound_urn : undefined })
    }
    if (Array.isArray(prior?.activations)) for (const a of prior.activations) {
      const member = a?.review?.sender?.member_urn
      if (!a?.key || !member || a.state === "new") continue
      if (a.state === "checking") sequences.set(member, Infinity)
      else if (a.state === "applied" || (a.state === "blocked" && !a.restage)) {
        sequences.set(member, Math.max(sequences.get(member) ?? 0, a.revision))
      }
    }
  }
  return {
    reply: (member, conversation, anchor) => replies.some(r => r.conversation === conversation &&
      (!r.member || r.member === member) && (!r.sent || r.sent === anchor)),
    sequence: (member, revision) => (sequences.get(member) ?? 0) >= revision,
  }
}

export function OllieFolder(process: ProcessService, directory: string, session: string, current: () => boolean,
    validate: (value: Files[keyof Files], kind: keyof Files) => boolean, legacy?: string) {
  const saved = new Map<keyof Files, { version: string; sessions: Record<string, unknown> }>()
  let locks: ProfileLocks | undefined
  const preference = JSON.stringify([directory, session, legacy])
  let identity: string[] | undefined
  let writing = Promise.resolve()
  function check() {
    if (!current()) throw new Error("Session changed")
  }
  async function run(request: object) {
    const result = await process.RunAsync({
      program: "openwork-python", args: ["-I", "-S", "-B", "-c", script], timeout: 30,
      stdin: JSON.stringify({ directory, identity, ...request }),
    })
    if (!result.ok) throw new Error("Couldn’t verify Ollie’s folder. Reload before continuing.")
    return JSON.parse(result.stdout)
  }
  async function access(request: object) {
    check()
    const data = await run(request)
    check()
    return data
  }
  async function read<K extends keyof Files>(name: K, fallback: Files[K], remember = true): Promise<Files[K]> {
    if (remember) await writing
    await writes[name].get(directory)
    let version: string | undefined
    let offset = 0
    const parts: string[] = []
    for (;;) {
      const settingsVersion = name === "icp" ? saved.get("settings")?.version : undefined
      const data = await access({ name, offset, version, settingsVersion })
      if (typeof data.version !== "string" || !/^(?:[0-9a-f]{64})?$/.test(data.version)) throw new Error("Invalid saved data")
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
    const present = Object.hasOwn(data.sessions, session)
    let value = present ? data.sessions[session] : fallback
    if (present && !validate(value, name)) throw new Error("Invalid saved data")
    if (name === "queue" && legacy && Object.hasOwn(data.sessions, legacy)) {
      const prior = data.sessions[legacy]
      if (!validate(prior, name)) throw new Error("Invalid saved data")
      value = { ...value, replies: [...value.replies, ...prior.replies],
        activations: [...value.activations, ...prior.activations.filter((a: Files["queue"]["activations"][number]) => a.key)] }
      if (!validate(value, name)) throw new Error("Invalid saved data")
    }
    if (remember && name === "queue" && legacy) locks = profileLocks(session, legacy, data.sessions)
    if (remember) saved.set(name, { version, sessions: data.sessions })
    return value
  }
  function track(name: keyof Files, work: Promise<void>) {
    const active = writes[name]
    const pending = Promise.all([active.get(directory), work.catch(() => {})]).then(() => {
      if (active.get(directory) === pending) active.delete(directory)
    })
    active.set(directory, pending)
  }
  function commit(entries: [keyof Files, Files[keyof Files]][],
      { deadline, reserved, pause, verify, optOut }: {
        deadline?: number; reserved?: boolean; pause?: boolean; verify?: () => void; optOut?: boolean
      } = {}) {
    const copies: typeof entries = JSON.parse(JSON.stringify(entries))
    const result = writing.then(async () => {
      if (!reserved && !current()) {
        if (copies.length === 1 && copies[0][0] === "queue") return "cancelled" as const
        throw new Error("Session changed")
      }
      if (optOut) failedOptOut.add(preference)
      try { verify?.() } catch (error) {
        if (copies.length === 1 && copies[0][0] === "queue") return "cancelled" as const
        throw error
      }
      const next = new Map<keyof Files, Record<string, unknown>>()
      const updates = copies.map(([name, copy]) => {
        const before = saved.get(name)
        if (!identity || !before || !validate(copy, name)) throw new Error("Invalid saved data")
        const sessions = { ...before.sessions, [session]: copy }
        if (pause) {
          const settings = (before.sessions[session] ?? copy) as Files["settings"]
          sessions[session] = { ...settings, tickCadence: 0 }
        }
        if (name === "queue" && legacy && Object.hasOwn(before.sessions, legacy)) {
          const prior = before.sessions[legacy] as Files["queue"]
          const queue = copy as Files["queue"]
          const keys = new Set(prior.replies.map(r => r.key))
          const replies = queue.replies.filter(r => keys.has(r.key))
          if (replies.length !== keys.size) throw new Error("Invalid saved data")
          const approvals = new Set(prior.activations.flatMap(a => a.key ? [a.key] : []))
          const owned = (a: Files["queue"]["activations"][number]) => !!a.key && approvals.has(a.key)
          sessions[legacy] = { ...prior, replies, activations: [...prior.activations.filter(a => !a.key), ...queue.activations.filter(owned)] }
          sessions[session] = { ...queue, replies: queue.replies.filter(r => !keys.has(r.key)), activations: queue.activations.filter(a => !owned(a)) }
        }
        next.set(name, sessions)
        return { name, version: before.version, write: JSON.stringify({ version: 1, sessions }) }
      })
      if (deadline !== undefined && Date.now() >= deadline) throw new Error("Targeting request expired")
      let result
      let recovered = false
      try {
        result = await run({ updates, session, deadline, optOut, pause })
      } catch (error) {
        if (!next.has("settings") && !next.has("queue")) throw error
      }
      if (result?.conflict) throw new Error("Saved data changed. Reload before continuing.")
      if (!result?.versions || (deadline !== undefined && Date.now() >= deadline)) {
        result = await run({ verify: updates, session, optOut, pause })
        recovered = true
      }
      if ((optOut || pause) && result?.merged) {
        if (optOut) failedOptOut.delete(preference)
        return "reload" as const
      }
      const versions = result?.versions
      for (const name of next.keys()) {
        if (typeof versions?.[name] !== "string" || !/^[0-9a-f]{64}$/.test(versions[name])) throw new Error("Invalid saved data")
      }
      for (const [name, sessions] of next) saved.set(name, { version: versions[name], sessions })
      if (optOut || (next.get("settings")?.[session] as Files["settings"] | undefined)?.learningEnabled === false) {
        failedOptOut.delete(preference)
      }
      if (!next.has("queue")) check()
      else if (recovered) return "unacknowledged" as const
    })
    writing = result.then(() => {}, () => {})
    for (const [name] of copies) track(name, writing)
    return result
  }
  function finishSettlement(schedule: (save: SaveQueue) => Promise<void>) {
    check()
    const result = schedule(async queue => { await commit([["queue", queue]], { reserved: true }) })
    track("queue", result)
    return result
  }
  function optOut(settings: Files["settings"]) {
    check()
    if (settings.learningEnabled !== false) throw new Error("Invalid saved data")
    return commit([["settings", settings]], { reserved: true, optOut: true })
  }
  function pauseTicks(settings: Files["settings"]) {
    check()
    return commit([["settings", settings]], { reserved: true, pause: true })
  }
  async function write<K extends keyof Files>(name: K, value: Files[K], verify?: () => void) {
    const outcome = await commit([[name, value]], { verify })
    if (outcome !== "reload") return outcome
  }
  function saveTargeting(settings: Files["settings"], icp: NonNullable<Files["icp"]>, deadline: number, verify?: () => void) {
    return commit([["settings", settings], ["icp", icp]], { deadline: deadline - 1000, verify })
  }
  return { read, write, saveTargeting, finishSettlement, optOut, pauseTicks, optOutFailed: () => failedOptOut.has(preference),
    get locks() { return locks } }
}

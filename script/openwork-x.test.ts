import { expect, mock, test } from "bun:test"
import { createHash, randomUUID } from "node:crypto"
import { install } from "../packages/desktop/plugins/smore-openwork/smore_x_auth.js"

const settle = () => new Promise<void>(resolve => setImmediate(resolve))
const digest = (s: string) => createHash("sha256").update(s).digest("hex")

function signal() {
  const listeners = new Set<() => void>()
  return {
    Connect(fn: () => void) { listeners.add(fn) },
    Fire() { for (const fn of listeners) fn() },
    Version: () => 0,
  }
}

function value<T>(data: T) {
  const Changed = signal()
  return {
    Get: () => data,
    Set(next: T) { data = next; Changed.Fire() },
    Changed,
  }
}

type Contract = { hint(): string; openSignIn(): void }
type Job = { stdin: string; args: string[]; cwd: string; program: string }

function bridge(live = true, platform = "macos") {
  const stored = value({ workspaceId: "team", shared: "kept", xSalt: "" })
  const onboarding = value({ account: "none", userId: "" })
  const changed = signal(), disposing = signal()
  const h = {
    stored, onboarding, changed, disposing, state: { phase: "out", workspace: { id: "" } },
    jobs: [] as Job[], publications: [] as Contract[], opened: 0,
    get current() { return this.publications.at(-1)! },
    run: async (job: Job) => ({ ok: true, stdout: digest(job.stdin) + "\n" }),
  }
  const services = {
    App: { Platform: platform },
    Store: { Value(name: string) { expect(name).toBe("account"); return stored } },
    System: { RandomId: randomUUID },
    Contracts: { Provide(name: string, exposed: Contract) {
      expect(name).toBe("smore-openwork.x")
      h.publications.push(exposed)
    } },
    Process: { RunAsync(job: Job) { h.jobs.push(job); return h.run(job) } },
  }
  const verify = install({ Disposing: disposing, GetService: (name: keyof typeof services) => services[name] }, {
    live, changed, onboarding, account: { state: () => h.state }, openSignIn() { h.opened++ },
  })
  const ready = () => {
    h.state = { phase: "ready", workspace: { id: "team" } }
    onboarding.Set({ account: "in", userId: "person" })
    changed.Fire()
  }
  return { h, verify, ready }
}

test("the Camp account must be verified before exposing a workspace hint", async () => {
  const { h, verify, ready } = bridge()
  expect(Object.keys(h.current).sort()).toEqual(["hint", "openSignIn"])
  expect(h.current.hint()).toBe("")
  h.current.openSignIn()
  expect(h.opened).toBe(1)
  ready()
  verify("another")
  expect(h.current.hint()).toBe("")
  expect(h.jobs).toBeEmpty()
  verify("person")
  expect(h.current.hint()).toBe("")
  await settle()
  const { xSalt, shared } = h.stored.Get()
  expect(shared).toBe("kept")
  const input = ["smore.x.camp.v1", xSalt, "team", "person"].join("\0")
  expect(h.jobs).toHaveLength(1)
  expect(h.jobs[0]).toMatchObject({ program: "/usr/bin/python3", cwd: "/", stdin: input })
  expect(h.jobs[0].args.slice(0, 4)).toEqual(["-I", "-S", "-B", "-c"])
  expect(h.jobs[0].args.join(" ")).not.toContain("person")
  expect(h.current.hint()).toBe(xSalt + "." + digest(input))
  h.current.openSignIn()
  h.changed.Fire()
  expect(h.opened).toBe(1)
  expect(h.jobs).toHaveLength(1)
})

test("another window's switch or sign-out invalidates access before the next change event", async () => {
  const { h, verify, ready } = bridge()
  ready()
  verify("person")
  await settle()
  const initial = h.current, first = initial.hint()
  expect(first).toBeTruthy()
  h.stored.Get().workspaceId = "second"
  expect(initial.hint()).toBe("")
  h.stored.Changed.Fire()
  expect(h.current.hint()).toBe("")
  h.state.workspace.id = "second"
  h.changed.Fire()
  await settle()
  expect(h.current.hint()).toBeTruthy()
  expect(h.current.hint()).not.toBe(first)
  expect(initial.hint()).toBe("")
  h.onboarding.Get().account = "none"
  expect(h.current.hint()).toBe("")
  h.onboarding.Changed.Fire()
  expect(h.stored.Get().xSalt).toBe("")
  expect(h.stored.Get().shared).toBe("kept")
  h.stored.Set({ ...h.stored.Get(), workspaceId: "team" })
  ready()
  await settle()
  expect(h.current.hint()).toBe("")
  verify("person")
  await settle()
  expect(h.current.hint()).toBeTruthy()
  expect(h.current.hint().split(".")[0]).not.toBe(first.split(".")[0])
})

test("an old workspace digest and work completed after disposal are discarded", async () => {
  const { h, verify, ready } = bridge()
  const finish: (() => void)[] = []
  h.run = job => new Promise(resolve => finish.push(() => resolve({ ok: true, stdout: digest(job.stdin) })))
  ready()
  verify("person")
  h.current.openSignIn()
  expect(finish).toHaveLength(1)
  h.state.workspace.id = "next"
  h.stored.Set({ ...h.stored.Get(), workspaceId: "next" })
  expect(finish).toHaveLength(2)
  const count = h.publications.length
  finish[0]()
  await settle()
  expect(h.publications).toHaveLength(count)
  h.disposing.Fire()
  finish[1]()
  await settle()
  expect(h.publications).toHaveLength(count)
  expect(h.current.hint()).toBe("")
  h.onboarding.Set({ account: "none", userId: "" })
  h.current.openSignIn()
  expect(h.opened).toBe(0)
})

test("a failed account check stays signed out until an explicit retry succeeds", async () => {
  const { h, verify, ready } = bridge()
  ready()
  const run = h.run
  h.run = async () => ({ ok: false, stdout: "a".repeat(64) })
  verify("person")
  await settle()
  h.changed.Fire()
  expect(h.jobs).toHaveLength(1)
  expect(h.current.hint()).toBe("")
  h.run = run
  h.current.openSignIn()
  await settle()
  expect(h.current.hint()).toBeTruthy()
  h.state.phase = "choosing"
  h.changed.Fire()
  expect(h.current.hint()).toBe("")
})

test("sample screens, development servers and other platforms provide no production account", () => {
  for (const { h, verify, ready } of [bridge(false), bridge(true, "linux"), bridge(true, "windows")]) {
    ready()
    verify("person")
    expect(h.publications).toBeEmpty()
    expect(h.jobs).toBeEmpty()
    expect(h.stored.Get().xSalt).toBe("")
  }
})

test("the bundled entry skips forced screens and waits for Camp before accessing Keychain", async () => {
  mock.module("@opencode/plugin", () => ({ default: { defineWindow: (setup: Function) => setup } }))
  mock.module("@opencode/ui", () => ({ default: new Proxy({}, { get: (_, kind) => (...args: unknown[]) => ({ kind, args }) }) }))
  const { default: start } = await import("../packages/desktop/plugins/smore-x/camp")
  const session = { id: "ses_1", serverId: "local", directory: "/one" }
  const services: Record<string, unknown> = {
    App: { Arg: () => "welcome" },
    Store: { Value: (_: string, initial: unknown) => value(initial), Memory: (_: string, initial: unknown) => value(initial),
      SessionValue: () => value({}) },
    Contracts: { Use: () => value(null) },
    Sessions: { Routed: () => session, RoutedChanged: signal() },
    Workspace: { ReadFileAsync: async () => ({}), StatAsync: async () => ({ exists: false }) },
    Server: { IsLocal: () => true },
  }
  const requested: string[] = []
  const panels: any[] = []
  const ctx = {
    GetService(name: string) { requested.push(name); return services[name] || {} },
    CreateEditor: () => ({ Changed: signal(), KeyPressed: signal(), SetText() {}, Version: () => 0 }),
    CreateSignal: signal, Disposing: signal(), AddPanel(spec: unknown) { panels.push(spec) },
    AddSlot() {}, AddDialog() {}, AddCommand() {},
  }
  start(ctx)
  expect(requested).toEqual(["App"])
  services.App = { Arg: () => null }
  start(ctx)
  await settle()
  expect(panels).toHaveLength(1)
  const tree = panels[0].render({ Memo: (_: string, __: string, render: Function) => render() },
    { width: 350, height: 600, sessionId: session.id })
  expect(JSON.stringify(tree)).toContain("Sign in to S’more")
  expect(requested).not.toContain("Secrets")
  expect(requested).not.toContain("Http")
  expect(requested).not.toContain("Process")
  ctx.Disposing.Fire()
})

import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import vm from "node:vm"

test("Rivet UI installs without prompts and rejects unsolicited approval or foreign-scope requests", async () => {
  let prompts = 0,
    operations = 0,
    eventHandler: any
  const commands: any[] = [],
    dialogs: any[] = [],
    slots: any[] = [],
    deferred: Promise<any>[] = []
  const routes: string[] = []
  const values = new Map<string, any>([["camp-leaders", { fixture: "leader" }]])
  const signal = { Fire() {}, Version() {}, Connect() {} }
  const services: any = {
    Store: {
      Value: (key: string, initial: any) => ({
        Get: () => (values.has(key) ? values.get(key) : initial),
        Set: (value: any) => {
          values.set(key, value)
        },
      }),
    },
    Server: {
      IsLocal: () => true,
      IsLive: () => true,
      CanWrite: () => true,
      OnEvent: () => ({
        Connect: (fn: any) => {
          eventHandler = fn
        },
      }),
      RpcAsync: async (_plugin: string, method: string, _input: unknown, options: { directory: string }) => {
        routes.push(method + ":" + options.directory)
        return { ok: true, json: { output: { ok: true } } }
      },
    },
    Dialog: {
      ConfirmAsync: async () => {
        prompts++
        return true
      },
      PromptAsync: async () => {
        prompts++
        return null
      },
    },
    Process: {
      RunAsync: async () => {
        operations++
        return { ok: false }
      },
    },
  }
  const localModule = { exports: {} as any }
  const root = join(import.meta.dir, "../../packages/desktop/plugins/smore-openwork")
  const runtime = { module: localModule, exports: localModule.exports, task: { defer: queueMicrotask } }
  vm.runInNewContext(readFileSync(join(root, "rivet_local.js"), "utf8"), runtime)
  const jobsModule = { exports: {} as any }
  vm.runInNewContext(readFileSync(join(root, "rivet_engineering_jobs.js"), "utf8"), {
    module: jobsModule,
    exports: jobsModule.exports,
    task: { defer: queueMicrotask },
  })
  const module = { exports: {} as any }
  vm.runInNewContext(readFileSync(join(root, "camp_rivet_local.js"), "utf8"), {
    module,
    exports: module.exports,
    require: (name: string) =>
      name === "./rivet_local" ? localModule.exports : name === "./rivet_engineering_jobs" ? jobsModule.exports : {},
    task: {
      spawn: (fn: () => Promise<any>) => {
        deferred.push(fn())
      },
    },
  })
  module.exports.install({
    leaderDirectory: (scope: string, id: string) => scope === "fixture" && id === "leader" ? "/verified-root" : "",
    ctx: {
      GetService: (name: string) => services[name] || {},
      CreateSignal: () => signal,
      AddCommand: (value: any) => commands.push(value),
      AddDialog: (value: any) => dialogs.push(value),
      AddSlot: (value: any) => slots.push(value),
      Disposing: signal,
    },
    team: { roster: { scope: () => "fixture" }, read: () => ({ members: [{ id: "rivet", preset: "rivet" }] }) },
  })
  expect(commands[0].slash.name).toBe("engineering")
  expect(dialogs[0].title).toBe("Rivet local engineering")
  expect(slots[0].at).toBe("session.header")
  eventHandler({ serverId: "local", data: { scope: "fixture", operation: "approve", args: [] } })
  eventHandler({ serverId: "local", data: { scope: "foreign", operation: "inspect", args: [] } })
  eventHandler({ serverId: "cloud", data: { scope: "fixture", operation: "inspect", args: [] } })
  eventHandler({
    serverId: "local",
    data: {
      scope: "fixture",
      operation: "approval",
      args: ["missing", "engineering-000000000000000000000000"],
      requestID: "request",
    },
  })
  await Promise.all(deferred)
  expect(routes).toEqual(["reply:/verified-root"])
  expect(prompts).toBe(0)
  expect(operations).toBe(0)
})

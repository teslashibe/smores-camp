import { expect, test } from "bun:test"
import type { Mcp } from "@opencode/core/mcp/index"
import { spawnSync } from "node:child_process"
import { Effect } from "effect"
import { runtimeRelays } from "../src/handlers/camp-relays"

function config(name: string, pid: number) {
  const header = name === "smore" ? "X-Camp-Smore" : "X-Camp-Ollie"
  return {
    type: "remote" as const,
    url: "http://127.0.0.1:23456/mcp",
    headers: { [header]: "fixture", "X-Camp-Relay-Pid": String(pid) },
    oauth: false as const,
    pool: false,
  }
}

function fixture() {
  const entries = new Map<string, Mcp.ServerInfo>()
  const removed: string[] = []
  const service = {
    servers: () => Effect.sync(() => Array.from(entries.values())),
    add: (name: string) => Effect.sync(() => {
      entries.set(name, { name, status: { status: "connected" } })
    }),
    remove: (name: string) => Effect.sync(() => {
      entries.delete(name)
      removed.push(name)
    }),
  }
  return { entries, removed, service, relay: runtimeRelays(service) }
}

const exited = spawnSync(process.execPath, ["-e", "process.exit(0)"]).pid

test("a warm local server retires both exited Camp relays once and accepts replacements", async () => {
  const { relay, service, removed } = fixture()
  for (const name of ["smore", "smore-linkedin"]) await Effect.runPromise(relay.add(name, config(name, exited)))
  const next = runtimeRelays(service)
  await Promise.all([Effect.runPromise(next.list()), Effect.runPromise(next.list())])
  expect(removed).toEqual(["smore", "smore-linkedin"])
  await Effect.runPromise(next.add("smore", config("smore", process.pid)))
  expect((await Effect.runPromise(next.list())).map(row => row.name)).toEqual(["smore"])
})

test("configured, disabled, nonlocal and replaced servers survive a stale relay in another location", async () => {
  const { entries, relay, removed } = fixture()
  const other = fixture()
  const dead = config("smore", exited)
  await Effect.runPromise(other.relay.add("smore", dead))
  entries.set("smore", { name: "smore", status: { status: "connected" } })
  await Effect.runPromise(relay.add("smore-linkedin", config("smore-linkedin", exited)))
  entries.set("smore-linkedin", { name: "smore-linkedin", status: { status: "disabled" } })
  await Effect.runPromise(relay.list())
  await Effect.runPromise(other.relay.list())
  expect(other.removed).toEqual(["smore"])
  for (const replacement of [
    { ...dead, headers: {} },
    { ...dead, url: "https://example.invalid/mcp" },
    config("smore", process.pid),
  ]) {
    await Effect.runPromise(relay.add("smore", dead))
    await Effect.runPromise(relay.add("smore", replacement))
    await Effect.runPromise(relay.list())
  }
  expect(removed).toEqual([])
  expect(entries.size).toBe(2)
})

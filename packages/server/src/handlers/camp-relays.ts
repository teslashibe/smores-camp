import type { Mcp } from "@opencode/core/mcp/index"
import type { Mcp as Schema } from "@opencode/schema/mcp"
import { Effect, Semaphore } from "effect"

type Service = Pick<Mcp.Interface, "servers" | "add" | "remove">
const instances = new WeakMap<Service, ReturnType<typeof create>>()

function owner(name: string, config: Schema.ServerConfig) {
  if (config.type !== "remote" || config.oauth !== false || config.pool !== false || config.disabled) return
  if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/mcp$/.test(config.url)) return
  const key = name === "smore" ? "X-Camp-Smore" : name === "smore-linkedin" ? "X-Camp-Ollie" : undefined
  if (!key || !config.headers?.[key]) return
  const pid = config.headers["X-Camp-Relay-Pid"]
  if (pid && /^[1-9]\d{0,9}$/.test(pid) && Number(pid) <= 2147483647) return Number(pid)
}

function exited(pid: number) {
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH"
  }
}

function create(service: Service) {
  const lock = Semaphore.makeUnsafe(1)
  const owners = new Map<string, number>()
  return {
    add(name: string, config: Schema.ServerConfig) {
      return lock.withPermit(Effect.gen(function* () {
        const pid = owner(name, config)
        if (pid) owners.set(name, pid)
        else owners.delete(name)
        yield* service.add(name, config)
      }))
    },
    remove(name: string) {
      return lock.withPermit(Effect.gen(function* () {
        owners.delete(name)
        yield* service.remove(name)
      }))
    },
    list() {
      return lock.withPermit(Effect.gen(function* () {
        const rows = yield* service.servers()
        let changed = false
        for (const row of rows) {
          const pid = owners.get(row.name)
          if (!pid || row.integrationID || row.status.status === "disabled" || !exited(pid)) continue
          yield* service.remove(row.name).pipe(Effect.ignore)
          owners.delete(row.name)
          changed = true
        }
        return changed ? yield* service.servers() : rows
      }))
    },
  }
}

export function runtimeRelays(service: Service) {
  const existing = instances.get(service)
  if (existing) return existing
  const instance = create(service)
  instances.set(service, instance)
  return instance
}

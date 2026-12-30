import { randomUUID } from "node:crypto"
import type { WorkStorage } from "./work.js"

export type SetupStatus = "ready" | "needs_setup" | "checking"

export interface Member {
  id: string
  preset: string
  name: string
  role: string
  description: string
  sessionId: string
  directory: string
  capabilities: string[]
  ready: boolean
  ambiguous: boolean
  setupStatus?: SetupStatus
  setupSummary?: string
}
export interface AvailableTeammate {
  id: string
  name: string
  role: string
  description: string
  setupSummary: string
}
export interface Roster {
  scope: string
  available: boolean
  revision: number
  members: Member[]
  availableTeammates?: AvailableTeammate[]
}
export interface Binding {
  scope: string
  rootSessionID: string
}
export interface Storage extends WorkStorage {}
export interface Context {
  storage: Storage
  session: { get(input: { sessionID: string }): Promise<any> }
  rpc: {
    register(
      definition: any,
      handlers: any,
    ): Promise<{ dispose(): Promise<void>; events: { emit(name: string, input: any): Promise<void> } }>
  }
}
const object = { type: "object", additionalProperties: true } as const
const binding = {
  type: "object",
  properties: {
    scope: { type: "string", minLength: 1, maxLength: 4096 },
    rootSessionID: { type: "string", minLength: 1, maxLength: 200 },
  },
  required: ["scope", "rootSessionID"],
  additionalProperties: false,
} as const
export const RosterRpc = {
  id: "camp-leader",
  methods: {
    bind: { input: binding, output: object },
    publish: {
      input: {
        type: "object",
        properties: { ...binding.properties, requestID: { type: "string", maxLength: 200 }, roster: object },
        required: ["scope", "rootSessionID", "roster"],
        additionalProperties: false,
      },
      output: object,
    },
  },
  events: {
    refresh: {
      schema: {
        ...binding,
        properties: { ...binding.properties, requestID: { type: "string" } },
        required: ["scope", "rootSessionID", "requestID"],
      },
    },
  },
} as const
const key = (id: string) => `leader/binding/${encodeURIComponent(id)}`
export async function isLeader(ctx: Context, value: Binding) {
  try {
    const data = await ctx.session.get({ sessionID: value.rootSessionID })
    return Boolean(
      data &&
        !data.time?.archived &&
        !data.parentID &&
        !data.fork &&
        data.agent === "camp-leader" &&
        data.metadata?.campLeader === true &&
        data.metadata?.campScope === value.scope,
    )
  } catch {
    return false
  }
}
export function validRoster(value: unknown, scope: string): value is Roster {
  if (!value || typeof value !== "object") return false
  const roster = value as Roster
  if (
    roster.scope !== scope ||
    typeof roster.available !== "boolean" ||
    !Number.isSafeInteger(roster.revision) ||
    roster.revision < 0 ||
    !Array.isArray(roster.members) ||
    roster.members.length > 1000
  )
    return false
  const ids = new Set<string>()
  const membersValid = roster.members.every((member) => {
    if (!member || typeof member.id !== "string" || !member.id || ids.has(member.id)) return false
    ids.add(member.id)
    const validSetupStatus =
      member.setupStatus === undefined ||
      member.setupStatus === "ready" ||
      member.setupStatus === "needs_setup" ||
      member.setupStatus === "checking"
    const cleanRosterField = (text: unknown, limit = 512) =>
      typeof text === "string" &&
      text.length <= limit &&
      !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(text)
    const validSetupSummary = member.setupSummary === undefined || cleanRosterField(member.setupSummary, 512)
    return (
      [member.name, member.role, member.description, member.sessionId, member.directory].every(
        (text) => typeof text === "string" && text.length <= 8192,
      ) &&
      typeof member.ready === "boolean" &&
      Array.isArray(member.capabilities) &&
      member.capabilities.every((capability) => typeof capability === "string") &&
      validSetupStatus &&
      validSetupSummary
    )
  })
  if (!membersValid) return false
  if (roster.availableTeammates !== undefined) {
    if (!Array.isArray(roster.availableTeammates) || roster.availableTeammates.length > 100) return false
    const availableIds = new Set<string>()
    const availableValid = roster.availableTeammates.every((item) => {
      if (
        !item ||
        typeof item !== "object" ||
        typeof item.id !== "string" ||
        !item.id ||
        item.id.length > 512 ||
        /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(item.id) ||
        availableIds.has(item.id)
      )
        return false
      availableIds.add(item.id)
      return [item.name, item.role, item.description, item.setupSummary].every(
        (text) =>
          typeof text === "string" &&
          text.length <= 512 &&
          !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(text),
      )
    })
    if (!availableValid) return false
  }
  return true
}
export async function createRosterBridge(ctx: Context) {
  let disposed = false
  const pending = new Map<string, { binding: Binding; resolve(value: Roster): void }>()
  const unavailable = (scope = ""): Roster => ({ scope, available: false, revision: 0, members: [] })
  const registration = await ctx.rpc.register(RosterRpc, {
    bind: async (value: Binding) => {
      if (disposed || !(await isLeader(ctx, value))) return { ok: false }
      await ctx.storage.set(key(value.rootSessionID), value)
      return { ok: true }
    },
    publish: async (value: Binding & { roster: Roster; requestID?: string }) => {
      const saved = (await ctx.storage.get(key(value.rootSessionID))) as Binding | undefined
      if (
        disposed ||
        !saved ||
        saved.scope !== value.scope ||
        !validRoster(value.roster, value.scope) ||
        !(await isLeader(ctx, saved))
      )
        return { ok: false }
      if (value.requestID) {
        const request = pending.get(value.requestID)
        if (!request || request.binding.rootSessionID !== value.rootSessionID || request.binding.scope !== value.scope)
          return { ok: false }
        request.resolve(value.roster)
      }
      return { ok: true }
    },
  })
  async function binding(sessionID: string): Promise<Binding | undefined> {
    const saved = (await ctx.storage.get(key(sessionID))) as Binding | undefined
    return !disposed && saved && (await isLeader(ctx, saved)) ? saved : undefined
  }
  async function read(sessionID: string): Promise<Roster> {
    const saved = await binding(sessionID)
    if (!saved) return unavailable()
    const requestID = randomUUID()
    let timer: ReturnType<typeof setTimeout>
    const result = new Promise<Roster>((resolve) => {
      pending.set(requestID, { binding: saved, resolve })
      timer = setTimeout(() => resolve(unavailable(saved.scope)), 2000)
    })
    try {
      await registration.events.emit("refresh", { ...saved, requestID })
      const value = await result
      // Revalidate the actual root after the native answer crosses a suspended
      // hook; a matching request ID alone cannot make an old roster current.
      const current = await binding(sessionID)
      return current && current.scope === saved.scope && current.rootSessionID === saved.rootSessionID && validRoster(value, saved.scope)
        ? value
        : unavailable(saved.scope)
    } catch {
      return unavailable(saved.scope)
    } finally {
      clearTimeout(timer!)
      pending.delete(requestID)
    }
  }
  return {
    read,
    binding,
    dispose: async () => {
      disposed = true
      for (const request of pending.values()) request.resolve(unavailable(request.binding.scope))
      pending.clear()
      await registration.dispose()
    },
  }
}

import { test, expect } from "bun:test"
import { CampLeaderPlugin } from "../../bundled/camp-leader/index"
import { createWorkStore } from "../../bundled/camp-leader/work"
import { validRoster } from "../../bundled/camp-leader/roster"

function fixture() {
  const scope = "fixture-owner/workspace"
  const sessions: Record<string, any> = {
    root: { id: "root", agent: "camp-leader", metadata: { campLeader: true, campScope: scope } },
    fork: {
      id: "fork",
      agent: "camp-leader",
      fork: { sessionID: "root" },
      metadata: { campLeader: true, campScope: scope },
    },
    scout: { id: "scout", agent: "camp-team-scout" },
    build: { id: "build", agent: "build" },
  }
  const stored = new Map()
  const hooks: Record<string, any> = {}
  const tools: Record<string, any> = {}
  const member = {
    id: "scout",
    preset: "scout",
    name: "Scout",
    role: "Assistant",
    description: "Email and calendar",
    sessionId: "scout",
    directory: "/fixture/scout",
    capabilities: [],
    ready: true,
    ambiguous: false,
  }
  let value = { scope, available: true, revision: 1, members: [member] }
  let handlers: any
  let online = true
  const ctx: any = {
    storage: {
      get: async (key: string) => stored.get(key),
      set: async (key: string, value: unknown) => {
        stored.set(key, value)
      },
      remove: async (key: string) => {
        stored.delete(key)
      },
      scan: async ({ prefix, after, limit = 100 }: any) => {
        const keys = [...stored.keys()].filter((key) => key.startsWith(prefix) && (!after || key > after)).sort()
        const selected = keys.slice(0, limit)
        return {
          entries: selected.map((key) => ({ key, value: stored.get(key) })),
          next: keys.length > limit ? selected.at(-1) : undefined,
        }
      },
    },
    session: {
      get: async ({ sessionID }: any) => sessions[sessionID],
      hook: async (name: string, fn: unknown) => {
        hooks[name] = fn
        return { dispose: async () => {} }
      },
    },
    rpc: {
      register: async (definition: any, input: any) => {
        if (definition.id !== "camp-leader") return { dispose: async () => {}, events: { emit: async () => {} } }
        handlers = input
        return {
          dispose: async () => {},
          events: {
            emit: async (_name: string, event: any) => {
              if (online) await handlers.publish({ ...event, roster: value })
            },
          },
        }
      },
    },
    tool: {
      transform: async (register: any) => {
        register({
          add: (value: any) => {
            tools[value.name] = value
          },
        })
        return { dispose: async () => {} }
      },
    },
  }
  return {
    ctx,
    sessions,
    scope,
    hooks,
    tools,
    handlers: () => handlers,
    setRoster: (next: any) => {
      value = next
    },
    getRoster: () => value,
    offline: () => {
      online = false
    },
  }
}

test("leader reads newly saved members on every relevant turn", async () => {
  const f = fixture()
  const dispose = await CampLeaderPlugin.setup(f.ctx)
  expect(await f.handlers().bind({ scope: f.scope, rootSessionID: "root" })).toEqual({ ok: true })
  const event = { sessionID: "root", agent: "camp-leader", system: [], tools: { camp_roster: {} } }
  await f.hooks.context(event)
  expect(JSON.stringify(event.system)).toContain("Scout")
  f.setRoster({
    ...f.getRoster(),
    revision: 2,
    members: [...f.getRoster().members, { ...f.getRoster().members[0], id: "penny", name: "Penny", role: "Books" }],
  })
  const next = { ...event, system: [] }
  await f.hooks.context(next)
  expect(JSON.stringify(next.system)).toContain("Penny")
  expect(JSON.stringify(next.system)).toContain("revision 2")
  await dispose!()
})

test("copied markers, Build and direct member chats do not acquire leader identity", async () => {
  const f = fixture()
  await CampLeaderPlugin.setup(f.ctx)
  expect(await f.handlers().bind({ scope: f.scope, rootSessionID: "fork" })).toEqual({ ok: false })
  for (const [sessionID, agent] of [
    ["fork", "camp-leader"],
    ["build", "build"],
    ["scout", "camp-team-scout"],
  ]) {
    const event = { sessionID, agent, system: [], tools: { camp_roster: {} } }
    await f.hooks.context(event)
    expect(event.system).toEqual([])
    expect(event.tools).toEqual({})
  }
})

test("an unavailable desktop bridge produces an explicit retryable state", async () => {
  const f = fixture()
  await CampLeaderPlugin.setup(f.ctx)
  await f.handlers().bind({ scope: f.scope, rootSessionID: "root" })
  f.offline()
  const event = { sessionID: "root", agent: "camp-leader", system: [], tools: {} }
  await f.hooks.context(event)
  expect(JSON.stringify(event.system)).toContain("Camp team is unavailable")
})

test("roster validation rejects foreign scope and duplicate IDs", () => {
  const f = fixture()
  expect(validRoster(f.getRoster(), "other-owner")).toBe(false)
  expect(
    validRoster({ ...f.getRoster(), members: [f.getRoster().members[0], f.getRoster().members[0]] }, f.scope),
  ).toBe(false)
})

test("older plugin contexts fail safely without RPC support", async () => {
  await expect(CampLeaderPlugin.setup({} as any)).resolves.toBeUndefined()
})

test("camp_work exposes only the verified leader's scoped index", async () => {
  const f = fixture()
  await CampLeaderPlugin.setup(f.ctx)
  await f.handlers().bind({ scope: f.scope, rootSessionID: "root" })
  const own = createWorkStore(f.ctx.storage, f.scope)
  const work = await own.create({
    memberId: "scout",
    ownerSessionId: "root",
    childSessionId: "child",
    attemptId: "one",
    origin: { kind: "leader", key: "request" },
  })
  const other = createWorkStore(f.ctx.storage, "foreign-profile")
  const foreign = await other.create({
    memberId: "penny",
    ownerSessionId: "other",
    attemptId: "one",
    origin: { kind: "direct", key: "request" },
  })
  const listed = JSON.parse((await f.tools.camp_work.execute({}, { sessionID: "root", agent: "camp-leader" })).content)
  expect(listed.items.map((item: any) => item.id)).toEqual([work.id])
  const hidden = JSON.parse(
    (await f.tools.camp_work.execute({ workId: foreign.id }, { sessionID: "root", agent: "camp-leader" })).content,
  )
  expect(hidden.work).toBeNull()
  const fork = await f.tools.camp_work.execute({}, { sessionID: "fork", agent: "camp-leader" })
  expect(fork.content).toBe("Camp work unavailable for this session")
})

test("a leader sees the latest status of its own assignment without copying private results into context", async () => {
  const f = fixture()
  await CampLeaderPlugin.setup(f.ctx)
  await f.handlers().bind({ scope: f.scope, rootSessionID: "root" })
  const store = createWorkStore(f.ctx.storage, f.scope)
  const input = {
    memberId: "scout",
    ownerSessionId: "scout",
    childSessionId: "child",
    attemptId: "one",
    origin: { kind: "leader" as const, key: JSON.stringify(["root", "message", "call"]) },
  }
  const work = await store.create(input)
  const context = async () => {
    const event = { sessionID: "root", agent: "camp-leader", system: [], tools: {} }
    await f.hooks.context(event)
    return JSON.stringify(event.system)
  }
  await store.apply({
    eventId: "started", type: "started", sequence: 1, workId: work.id, attemptId: "one", childSessionId: "child",
    at: work.createdAt + 1, source: { type: "session.execution.started", sessionId: "child", eventId: "run" },
  })
  await store.apply({
    eventId: "ask", type: "question", sequence: 2, workId: work.id, attemptId: "one", childSessionId: "child",
    at: work.createdAt + 2, source: { type: "form.created", sessionId: "child", eventId: "question", after: "run" },
    question: { kind: "form", id: "decision-1", text: "private-question" },
  })
  const blocked = await context()
  expect(blocked).toContain("decision-1")
  expect(blocked).not.toContain("private-question")
  await store.apply({
    eventId: "answer", type: "answered", sequence: 3, workId: work.id, attemptId: "one", childSessionId: "child",
    at: work.createdAt + 3, source: { type: "form.replied", sessionId: "child", eventId: "answer", after: "run" },
    questionId: "decision-1",
  })
  await store.apply({
    eventId: "end", type: "completed", sequence: 4, workId: work.id, attemptId: "one", childSessionId: "child",
    at: work.createdAt + 4, source: { type: "session.execution.succeeded", sessionId: "child", eventId: "end", after: "run" },
    result: { kind: "answer", verified: true, messageId: "answer-1", summary: "private-result" },
  })
  const result = await context()
  expect(result).toContain("answer-1")
  expect(result).not.toContain("private-result")
  expect(result).not.toContain("decision-1")
  expect((await store.list()).items).toHaveLength(1)
  f.setRoster({ ...f.getRoster(), revision: 2, members: [{ ...f.getRoster().members[0], sessionId: "replacement" }] })
  expect(await context()).not.toContain("answer-1")
  f.sessions.root.time = { archived: 1 }
  expect(await context()).toBe("[]")
})

test("validRoster accepts optional setupStatus, setupSummary and availableTeammates while staying backwards-compatible", () => {
  const f = fixture()
  const base = f.getRoster()
  // Backwards-compatible without optional fields
  expect(validRoster(base, f.scope)).toBe(true)

  // Valid enriched payload
  const enriched = {
    ...base,
    members: [
      {
        ...base.members[0],
        setupStatus: "needs_setup" as const,
        setupSummary: "Needs Google connected.",
      },
      {
        ...base.members[0],
        id: "ollie",
        preset: "ollie",
        name: "Ollie",
        role: "LinkedIn outreach",
        ready: false,
        sessionId: "",
        directory: "",
        setupStatus: "ready" as const,
        setupSummary: "LinkedIn sender connected.",
      },
    ],
    availableTeammates: [
      {
        id: "penny",
        name: "Penny",
        role: "Books",
        description: "Files receipts and chases late invoices",
        setupSummary: "Not on team yet — add from Camp team (+) and configure Books and receipt sources.",
      },
      {
        id: "rivet",
        name: "Rivet",
        role: "Engineering Manager",
        description: "Coordinates engineering work on this Mac or in Camp Cloud",
        setupSummary: "Not on team yet — add from Camp team (+) and configure Engineering location.",
      },
    ],
  }
  expect(validRoster(enriched, f.scope)).toBe(true)

  // Reject invalid setupStatus enum
  expect(
    validRoster(
      { ...enriched, members: [{ ...enriched.members[0], setupStatus: "connected" }] },
      f.scope,
    ),
  ).toBe(false)

  // Reject oversized (>512) or control/bidi setupSummary and availableTeammates strings
  expect(
    validRoster(
      { ...enriched, members: [{ ...enriched.members[0], setupSummary: "x".repeat(513) }] },
      f.scope,
    ),
  ).toBe(false)
  expect(
    validRoster(
      { ...enriched, members: [{ ...enriched.members[0], setupSummary: "bad\nline" }] },
      f.scope,
    ),
  ).toBe(false)
  expect(
    validRoster(
      { ...enriched, members: [{ ...enriched.members[0], setupSummary: "bidi\u202eoverride" }] },
      f.scope,
    ),
  ).toBe(false)
  expect(
    validRoster(
      { ...enriched, availableTeammates: [{ ...enriched.availableTeammates[0], setupSummary: "x".repeat(513) }] },
      f.scope,
    ),
  ).toBe(false)
  expect(
    validRoster(
      { ...enriched, availableTeammates: [{ ...enriched.availableTeammates[0], description: "bidi\u2066bad" }] },
      f.scope,
    ),
  ).toBe(false)

  // Reject duplicate or invalid availableTeammates
  expect(
    validRoster(
      { ...enriched, availableTeammates: [enriched.availableTeammates[0], enriched.availableTeammates[0]] },
      f.scope,
    ),
  ).toBe(false)
  expect(validRoster({ ...enriched, availableTeammates: "penny" }, f.scope)).toBe(false)
  expect(
    validRoster(
      {
        ...enriched,
        availableTeammates: Array.from({ length: 101 }, (_, i) => ({
          ...enriched.availableTeammates[0],
          id: `extra-${i}`,
        })),
      },
      f.scope,
    ),
  ).toBe(false)
})

test("Camp leader context and camp_roster expose setupStatus, setupSummary and availableTeammates", async () => {
  const f = fixture()
  const dispose = await CampLeaderPlugin.setup(f.ctx)
  await f.handlers().bind({ scope: f.scope, rootSessionID: "root" })
  f.setRoster({
    scope: f.scope,
    available: true,
    revision: 3,
    members: [
      {
        ...f.getRoster().members[0],
        ready: true,
        setupStatus: "needs_setup",
        setupSummary: "Needs Google connected (click Connect Google on Camp leader or open Scout settings → Google access).",
      },
      {
        ...f.getRoster().members[0],
        id: "ollie",
        preset: "ollie",
        name: "Ollie",
        role: "LinkedIn outreach",
        sessionId: "",
        directory: "",
        ready: false,
        setupStatus: "needs_setup",
        setupSummary: "Connect a LinkedIn sender in Ollie · LinkedIn (/smore-linkedin).",
      },
    ],
    availableTeammates: [
      {
        id: "penny",
        name: "Penny",
        role: "Books",
        description: "Files receipts and chases late invoices",
        setupSummary: "Not on team yet — add from Camp team (+) and configure Books and receipt sources.",
      },
      {
        id: "rivet",
        name: "Rivet",
        role: "Engineering Manager",
        description: "Coordinates engineering work on this Mac or in Camp Cloud",
        setupSummary: "Not on team yet — add from Camp team (+) and configure Engineering location.",
      },
    ],
  })

  const event = { sessionID: "root", agent: "camp-leader", system: [] as any[], tools: { camp_roster: {} } }
  await f.hooks.context(event)
  const systemText = event.system.map((s) => s.text).join("\n")
  expect(systemText).toContain("setupStatus")
  expect(systemText).toContain("needs_setup")
  expect(systemText).toContain("availableTeammates")
  expect(systemText).toContain("Ollie")
  expect(systemText).toContain("Penny")
  expect(systemText).toContain("Rivet")
  expect(systemText).toContain("Never claim all teammates have their required access ready")

  const toolOut = JSON.parse((await f.tools.camp_roster.execute({}, { sessionID: "root", agent: "camp-leader" })).content)
  expect(toolOut.members.map((m: any) => [m.id, m.ready, m.setupStatus])).toEqual([
    ["scout", true, "needs_setup"],
    ["ollie", false, "needs_setup"],
  ])
  expect(toolOut.availableTeammates.map((m: any) => m.id)).toEqual(["penny", "rivet"])
  await dispose!()
})

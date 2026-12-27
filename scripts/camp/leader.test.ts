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

test("leader context and camp_work surface correlated blockers without child prose or a model turn",async()=>{
 const f=fixture();await CampLeaderPlugin.setup(f.ctx);await f.handlers().bind({scope:f.scope,rootSessionID:"root"})
 const store=createWorkStore(f.ctx.storage,f.scope)
 let work=await store.create({memberId:"scout",ownerSessionId:"scout",childSessionId:"child",attemptId:"attempt",origin:{kind:"leader",key:JSON.stringify(["root","source-message","source-tool"])}})
 await f.ctx.storage.set("dispatch/"+encodeURIComponent(f.scope)+"/record/"+work.id,{id:work.id,attemptId:work.attemptId,childSessionId:work.childSessionId,leaderSessionId:"root",request:{scope:work.scope,origin:work.origin,memberId:work.memberId,ownerSessionId:work.ownerSessionId}})
 work=await store.apply({type:"started",workId:work.id,attemptId:work.attemptId,sequence:1,eventId:"started",at:work.createdAt+1,source:{sessionId:"child",type:"session.execution.started",eventId:"source-start"}})
 work=await store.apply({type:"question",workId:work.id,attemptId:work.attemptId,sequence:2,eventId:"asked",at:work.createdAt+2,question:{id:"form-one",kind:"form",text:"Private receipt and synthetic-secret"},source:{sessionId:"child",type:"form.created",eventId:"source-question",after:"source-start"}})
 expect(work.state).toBe("needs-user")
 const event:any={sessionID:"root",agent:"camp-leader",system:[],tools:{camp_work:{}}};await f.hooks.context(event)
 const text=event.system.map((part:any)=>part.text).join("\n")
 expect(text).toContain('"kind":"blocker"');expect(text).toContain('"questionId":"form-one"');expect(text).not.toContain("Private receipt");expect(text).not.toContain("synthetic-secret")
 const listed=JSON.parse((await f.tools.camp_work.execute({workId:work.id},{sessionID:"root",agent:"camp-leader"})).content)
 expect(listed.work.leaderReceipt.kind).toBe("blocker");expect(JSON.stringify(listed)).not.toContain("Private receipt")
 f.setRoster({...f.getRoster(),available:false})
 expect((await f.tools.camp_work.execute({workId:work.id},{sessionID:"root",agent:"camp-leader"})).content).toBe("Camp work unavailable for this session")
})

import { describe, expect } from "bun:test"
import { ChatCompletions } from "@opencode/ai/apis"
import { Message, SystemPart } from "@opencode/ai/effect"
import { Agent } from "@opencode/core/agent"
import { Bus } from "@opencode/core/bus"
import { CodeModeApi } from "@opencode/core/codemode/api"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Environment } from "@opencode/core/environment/index"
import { FileMutation } from "@opencode/core/file-mutation"
import { FileWrite } from "@opencode/core/file-write"
import { Flag } from "@opencode/core/flag"
import { Formatter } from "@opencode/core/formatter"
import { InstructionBuiltIns } from "@opencode/core/instructions/builtins"
import { InstructionDiscovery } from "@opencode/core/instruction-discovery"
import { Instructions } from "@opencode/core/instructions/index"
import { Location } from "@opencode/core/location"
import { Mcp } from "@opencode/core/mcp/index"
import { Model } from "@opencode/core/model"
import { Plugin } from "@opencode/core/plugin"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { PluginHost } from "@opencode/core/plugin/host"
import { IdentityPlugin } from "@opencode/core/plugin/identity"
import { OptimizePlugin } from "@opencode/core/plugin/optimize"
import { Project } from "@opencode/core/project"
import { Provider } from "@opencode/core/provider"
import { Reference } from "@opencode/core/reference"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionContext } from "@opencode/core/session/context"
import { SessionContextUsage } from "@opencode/core/session/context-usage"
import { SessionEvent } from "@opencode/core/session/event"
import { InstructionState } from "@opencode/core/session/instruction-state"
import { SessionMessage } from "@opencode/core/session/message"
import { SessionModelRequest } from "@opencode/core/session/model-request"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { SkillInstructions } from "@opencode/core/skill/instructions"
import { Workspace } from "@opencode/core/workspace"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Effect, Exit, Layer, Schema } from "effect"
import { languageModel } from "../../ai/test/lib/model"
import { tempLocationLayer } from "./fixture/location"
import { testEffect } from "./lib/effect"
import { readInitial } from "./lib/instructions"
import { toolIdentity } from "./lib/tool"
import { PluginTestLayer } from "./plugin/fixture"

const workspaceID = Workspace.ID.make("wrk_codemode_api")
const directory = AbsolutePath.make("/workspace")
const project = { id: Project.ID.global, directory, canonical: directory }
const emptyInstructions = () => Effect.succeed(Instructions.empty)

const api = Layer.succeed(CodeModeApi.Service, {
  fetch: () => Effect.succeed(new Response("api-ok")),
})

const nodes = LayerNode.group([
  SessionContext.node,
  FileMutation.node,
  FileWrite.node,
  Formatter.node,
  Location.node,
  Agent.node,
  PluginHooks.node,
  Reference.node,
])

const makeLayer = (sandbox: boolean, replacements: LayerNode.Replacements = []) =>
  Layer.mergeAll(
    PluginTestLayer,
    AppNodeBuilder.build(nodes, [
      Location.node.replace(
        sandbox
          ? Layer.succeed(Location.Service, Location.Service.of({ directory, workspaceID, project }))
          : Location.boundNode({ directory: AbsolutePath.make("/project") }),
      ),
      ...(sandbox
        ? [
            Environment.node.replace(
              Layer.succeed(Environment.Service, Environment.workspace(workspaceID, Environment.makeMemoryDriver())),
            ),
          ]
        : []),
      CodeModeApi.node.replace(api),
      Flag.node.replace(Flag.testLayer([], { app: { channel: "local" } })),
      Mcp.node.replace(
        Layer.mock(Mcp.Service, {
          awaitStartup: () => Effect.void,
          instructions: () => Effect.succeed([]),
          tools: () => Effect.succeed([]),
        }),
      ),
      InstructionBuiltIns.node.replace(Layer.mock(InstructionBuiltIns.Service, { load: emptyInstructions })),
      InstructionDiscovery.node.replace(
        Layer.mock(InstructionDiscovery.Service, {
          project: true,
          global: true,
          claude: true,
          load: emptyInstructions,
        }),
      ),
      SkillInstructions.node.replace(Layer.mock(SkillInstructions.Service, { load: emptyInstructions })),
      ...replacements,
    ]),
  )

const local = testEffect(makeLayer(false))
const sandbox = testEffect(makeLayer(true))

const run = (ref: Location.Ref, code: string) =>
  Effect.gen(function* () {
    const agents = yield* Agent.Service
    const sessions = yield* Session.Service
    const context = yield* SessionContext.Service
    yield* agents.transform((editor) => editor.update(Agent.defaultID, (agent) => void (agent.mode = "primary")))
    const session = yield* sessions.create({
      location: ref,
      model: Model.Ref.make({ providerID: Provider.ID.make("openai"), id: Model.ID.make("gpt-5") }),
    })
    const selected = yield* context.select(session.id)
    const result = yield* selected.tools.execute({
      sessionID: session.id,
      agent: toolIdentity.agent,
      messageID: toolIdentity.messageID,
      call: { type: "tool-call", id: "call-codemode-api", name: "execute", input: { code } },
    })
    return result.content?.map((part) => (part.type === "text" ? part.text : "")).join("")
  })

const localRef = Location.Ref.make({ directory: AbsolutePath.make("/project") })
const sandboxRef = Location.Ref.make({ directory, workspaceID })

describe("SessionContext Code Mode API", () => {
  local.effect("reaches the server's API through opencode:// fetch on the local environment", () =>
    Effect.gen(function* () {
      expect(yield* run(localRef, 'return await (await fetch("opencode:///api/info")).text()')).toBe("api-ok")
    }),
  )

  sandbox.effect("makes CodeModeApi unavailable in a wrk_ workspace environment", () =>
    Effect.gen(function* () {
      expect(
        yield* run(sandboxRef, 'try { await fetch("opencode:///api/info") } catch (error) { return error.message }'),
      ).toContain("opencode:// URLs are unavailable in this environment.")
    }),
  )
})

const model = SessionRunnerModel.resolved(
  languageModel({
    id: "gpt-6.3-astra-fast",
    provider: "test",
    api: ChatCompletions.with({ baseURL: "https://example.invalid/v1" }),
  }),
  {
    capabilities: { tools: true, input: ["text"], output: ["text"] },
    cost: [],
    limit: { context: 128_000, output: 8_000 },
  },
)
const planning = testEffect(
  makeLayer(false, [
    Location.node.replace(tempLocationLayer),
    SessionRunnerModel.node.replace(
      Layer.mock(SessionRunnerModel.Service)({
        select: () =>
          Effect.succeed({ info: Model.Info.default(model.ref.providerID, model.ref.id), variant: undefined }),
        resolve: () => Effect.succeed(model),
      }),
    ),
    InstructionBuiltIns.node.replace(
      Layer.mock(InstructionBuiltIns.Service, {
        load: () =>
          Effect.succeed(
            Instructions.make({
              key: Instructions.Key.make("core/environment"),
              codec: Schema.toCodecJson(Schema.String),
              read: Effect.succeed("ambient environment"),
              render: { initial: String, changed: (_, current) => current },
            }),
          ),
      }),
    ),
  ]),
)

const setup = Effect.gen(function* () {
  const agents = yield* Agent.Service
  const references = yield* Reference.Service
  const plan = {
    agent: Agent.defaultID,
    location: yield* Location.Service,
    model: model.ref,
    metadata: { campMemberPlan: true, campScope: "fixture" },
    permissions: [{ action: "*", resource: "*", effect: "deny" }],
  } as const
  yield* agents.transform((editor) => editor.update(Agent.defaultID, (agent) => void (agent.mode = "primary")))
  yield* references.transform((editor) => {
    for (const name of ["files", "project"]) {
      editor.add(
        name,
        Reference.LocalSource.make({
          type: "local",
          path: AbsolutePath.make(`/other/${name}`),
          description: `foreign ${name} guidance`,
        }),
      )
    }
  })
  return { plan, sessions: yield* Session.Service, context: yield* SessionContext.Service }
})

describe("Teammate planning context", () => {
  planning.effect("keeps ambient material out of live usage and the prepared tool-free request", () =>
    Effect.gen(function* () {
      const { plan, sessions, context } = yield* setup
      const bus = yield* Bus.Service
      const database = yield* Database.Service
      const hooks = yield* PluginHooks.Service
      const session = yield* sessions.create(plan)
      const sessionID = session.id
      const inboxID = SessionMessage.ID.make(`msg_plan_${sessionID}`)
      const text = "Plan a podcast"
      yield* bus.publish(SessionEvent.InboxEnqueued, {
        sessionID,
        inboxID,
        item: { type: "user", delivery: "queue", payload: { text, metadata: { campMemberPlan: sessionID } } },
      })
      const usage = yield* SessionContextUsage.get({ sessionID, includeText: true })
      expect(usage.throughSeq).toBe(0)
      expect(usage.prompt.source).toBe("live")
      expect(usage.prompt.tools).toEqual([])
      expect(usage.prompt.system.map((part) => part.source)).toEqual(["core/system-model", "plugin/identity"])
      const preview = usage.prompt.system.map((part) => {
        if (typeof part.text !== "string") throw new Error(`Missing preview text for ${part.source}`)
        return part.text
      })
      const selected = yield* context.select(sessionID)
      expect(selected.session.permissions).toEqual(plan.permissions)
      expect(selected.tools.definitions).toEqual([])
      yield* InstructionState.prepare(database.db, bus, selected.instructions, sessionID)
      yield* bus.publish(SessionEvent.InboxDelivered, { sessionID, inboxID })
      const loaded = yield* context.load(selected)
      expect(loaded.initial).toEqual([])
      const input = {
        session: loaded.session,
        agent: loaded.agent.id,
        model: loaded.model,
        tools: loaded.tools,
        ...SessionModelRequest.baseTranscript({ ...loaded, agent: loaded.agent.info }),
      }
      const plugins = yield* Plugin.Service
      const host = yield* PluginHost.make(plugins, "test")
      yield* OptimizePlugin.OpenAIPlugin.effect(host)
      yield* IdentityPlugin.Plugin.effect(host)
      const prepare = () => context.request.primary({ ...input, system: input.system.slice() })
      const { request } = yield* prepare()
      expect(request.tools).toEqual([])
      expect(request.system.map((part) => part.text)).toEqual(preview)
      expect(request.messages).toEqual([Message.make({ id: inboxID, role: "user", content: text })])
      const extra = context.request.primary({ ...input, messages: [...input.messages, Message.user("foreign")] })
      expect(Exit.hasInterrupts(yield* Effect.exit(extra))).toBe(true)
      const changed = context.request.primary({ ...input, session: { ...session, permissions: [] } })
      expect(Exit.hasInterrupts(yield* Effect.exit(changed))).toBe(true)
      const edit = yield* hooks.register("session", "context", (event) =>
        Effect.sync(() => {
          event.messages = [Message.make({ id: inboxID, role: "user", content: "foreign" })]
        }),
      )
      expect(Exit.hasInterrupts(yield* Effect.exit(prepare()))).toBe(true)
      yield* edit.dispose
      yield* hooks.register("session", "context", (event) =>
        Effect.sync(() => {
          event.system.push(SystemPart.make("foreign guidance"))
        }),
      )
      expect(Exit.hasInterrupts(yield* Effect.exit(prepare()))).toBe(true)
    }),
  )

  planning.effect("preserves guidance without the scoped root, build agent and exact deny rule", () =>
    Effect.gen(function* () {
      const { plan, sessions, context } = yield* setup
      const root = yield* sessions.create(plan)
      const child = yield* sessions.create({ parentID: root.id, agent: plan.agent, model: plan.model })
      const ordinary = [
        child,
        yield* sessions.create({ ...plan, metadata: {} }),
        yield* sessions.create({ ...plan, metadata: { campMemberPlan: true } }),
        yield* sessions.create({ ...plan, agent: undefined }),
        yield* sessions.create({ ...plan, permissions: [] }),
        yield* sessions.create({ ...plan, permissions: [{ action: "read", resource: "*", effect: "deny" }] }),
        yield* sessions.create({
          ...plan,
          permissions: [...plan.permissions, { action: "read", resource: "*", effect: "allow" }],
        }),
      ]
      for (const session of ordinary) {
        const selected = yield* context.select(session.id)
        const { text } = yield* readInitial(selected.instructions)
        expect(text).toContain("ambient environment")
        for (const name of ["files", "project"]) {
          expect(text).toContain(`/other/${name}`)
          expect(text).toContain(`foreign ${name} guidance`)
        }
      }
    }),
  )
})

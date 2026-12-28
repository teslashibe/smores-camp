export * as SessionContext from "./context.js"

import type { Message } from "@opencode/ai/effect"
import { Model } from "../model.js"
import { Permission } from "../permission.js"
import { Context, Effect, Layer } from "effect"
import { Agent } from "../agent.js"
import type { SessionRequestKind } from "@opencode/plugin/effect/session"
import { CodeModeAgents } from "../codemode/agents.js"
import { CodeModeApi } from "../codemode/api.js"
import { CodeModeInstructions } from "../codemode/instructions.js"
import { CodeModeRepl } from "../codemode/repl.js"
import { CodeModeTool } from "../codemode/tool.js"
import { BlobStore } from "../blob-store.js"
import { Config } from "../config.js"
import { Database } from "../database/database.js"
import { Environment } from "../environment/index.js"
import { FileAccess } from "../file-access.js"
import { FileMutation } from "../file-mutation.js"
import { FileWrite } from "../file-write.js"
import { Flag } from "../flag.js"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { InstructionDiscovery } from "../instruction-discovery.js"
import { Instructions } from "../instructions/index.js"
import { AgentInstructions } from "../instructions/agent.js"
import { InstructionBuiltIns } from "../instructions/builtins.js"
import { Location } from "../location.js"
import { MachineInstructions } from "../machine/instructions.js"
import { Environments } from "../environments.js"
import { McpInstructions } from "../mcp/instructions.js"
import { McpTool } from "../tool/mcp.js"
import { EnvSecretInstructions } from "../env-secret/instructions.js"
import { IdentityPlugin } from "../plugin/identity.js"
import { OptimizePlugin } from "../plugin/optimize.js"
import { ReferenceInstructions } from "../reference/instructions.js"
import { SkillInstructions } from "../skill/instructions.js"
import { Tool } from "../tool.js"
import { modelTools } from "../tool/model-policy.js"
import { WebSearch } from "../websearch.js"
import { SessionCwd } from "./cwd.js"
import { SessionCwdInstructions } from "./cwd-instructions.js"
import { AgentNotFoundError } from "./error.js"
import { SessionHistory } from "./history.js"
import { InstructionEntry } from "./instruction-entry.js"
import { SessionMessage } from "./message.js"
import { SessionModelRequest } from "./model-request.js"
import { SessionRunnerModel } from "./runner/model.js"
import { SessionSchema } from "./schema.js"
import { SessionStore } from "./store.js"
import { SessionSystemPrompt } from "./system-prompt.js"
import { ThinkingSignature } from "./thinking-signature.js"
import { SessionBlob } from "./blob.js"
import type { AttachmentPaths } from "./runner/to-llm-message.js"
import { SubagentDepth } from "./subagent-depth.js"

export interface Selection {
  readonly session: SessionSchema.Info
  readonly agent: Agent.Selection & { readonly info: Agent.Info }
  readonly instructions: Instructions.List
  readonly tools: Tool.Snapshot
  readonly replModeKey?: string
}

export interface Loaded {
  readonly session: SessionSchema.Info
  readonly agent: Agent.Selection & { readonly info: Agent.Info }
  readonly model: SessionRunnerModel.Resolved
  readonly initial: ReadonlyArray<Instructions.Rendered>
  readonly messages: ReadonlyArray<SessionMessage.Info>
  readonly tools: Tool.Snapshot
  readonly attachmentPaths?: AttachmentPaths
}

export interface Interface {
  readonly select: (sessionID: SessionSchema.ID) => Effect.Effect<Selection, AgentNotFoundError>
  readonly replay: (
    sessionID: SessionSchema.ID,
    checkpoint: SessionMessage.ID,
  ) => Effect.Effect<ReadonlyArray<Message> | undefined, AgentNotFoundError | SessionRunnerModel.Error>
  readonly load: (selection: Selection) => Effect.Effect<Loaded, SessionRunnerModel.Error>
  readonly attachmentPaths: (messages: ReadonlyArray<SessionMessage.Info>) => Effect.Effect<AttachmentPaths | undefined>
  readonly resolveModel: (
    session: SessionSchema.Info,
    request: { readonly kind: SessionRequestKind; readonly agent: Agent.ID },
  ) => Effect.Effect<SessionRunnerModel.Resolved, SessionRunnerModel.Error>
  readonly selectTitle: (session: SessionSchema.Info) => Effect.Effect<
    | {
        readonly agent: Agent.Info
        readonly primary: SessionRunnerModel.Resolved | undefined
        readonly selected: SessionRunnerModel.Resolved
      }
    | undefined
  >
  readonly request: SessionModelRequest.Interface
}

export class Service extends Context.Service<Service, Interface>()("@opencode/SessionContext") {}

function isMemberPlan(session: SessionSchema.Info) {
  const rules = session.permissions
  return (
    session.metadata?.campMemberPlan === true &&
    typeof session.metadata.campScope === "string" &&
    session.metadata.campScope.trim().length > 0 &&
    session.agent === Agent.defaultID &&
    session.model !== undefined &&
    !session.parentID &&
    !session.fork &&
    !session.revert &&
    !session.location.workspaceID &&
    !session.time.archived &&
    !session.time.idle &&
    !session.outcome &&
    rules?.length === 1 &&
    rules[0]?.action === "*" &&
    rules[0].resource === "*" &&
    rules[0].effect === "deny"
  )
}

function planText(sessionID: SessionSchema.ID, messages: ReadonlyArray<Message>) {
  const message = messages[0]
  if (messages.length !== 1 || message?.role !== "user" || message.id !== `msg_plan_${sessionID}`) return
  const part = message.content[0]
  if (message.content.length === 1 && part?.type === "text") return part.text
}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const agents = yield* Agent.Service
    const builtins = yield* InstructionBuiltIns.Service
    const model = yield* Model.Service
    const db = (yield* Database.Service).db
    const discovery = yield* InstructionDiscovery.Service
    const entries = yield* InstructionEntry.Service
    const flags = yield* Flag.Service
    const blobs = yield* BlobStore.Service
    const config = yield* Config.Service
    const environment = yield* Environment.Service
    const location = yield* Location.Service
    const sessionCwd = yield* SessionCwd.make
    const cwdInstructions = yield* SessionCwdInstructions.Service
    const machineInstructions = yield* MachineInstructions.Service
    const mcpInstructions = yield* McpInstructions.Service
    const mcpTools = yield* McpTool.Service
    const models = yield* SessionRunnerModel.Service
    const request = yield* SessionModelRequest.Service
    const envSecretInstructions = yield* EnvSecretInstructions.Service
    const referenceInstructions = yield* ReferenceInstructions.Service
    const skillInstructions = yield* SkillInstructions.Service
    const store = yield* SessionStore.Service
    const registry = yield* Tool.Service
    const services = yield* CodeModeTool.services
    const api = yield* CodeModeApi.Service
    const agentRunner = yield* CodeModeAgents.Service
    const websearch = yield* WebSearch.Service
    const signatures = yield* ThinkingSignature.Service

    const resolveModel = (
      session: SessionSchema.Info,
      request: { readonly kind: SessionRequestKind; readonly agent: Agent.ID },
    ) => models.resolve(session, model.available, request).pipe(Effect.map(signatures.apply))

    const selectTitle = Effect.fn("SessionContext.selectTitle")(function* (session: SessionSchema.Info) {
      const agent = yield* agents.get(Agent.ID.make("title"))
      if (!agent) return
      const titleSession =
        session.model?.variant === "persistent"
          ? { ...session, model: Model.Ref.make({ id: session.model.id, providerID: session.model.providerID }) }
          : session
      const primary = yield* resolveModel(titleSession, { kind: "title", agent: agent.id }).pipe(
        Effect.orElseSucceed(() => undefined),
      )
      const candidate = yield* Effect.gen(function* () {
        if (agent.model) {
          const info = yield* model.get(agent.model.providerID, agent.model.id)
          return info && { info, variant: agent.model.variant ?? minimalVariant(info) }
        }
        if (!primary) return
        const small = yield* model.small(primary.ref.providerID)
        if (small) return { info: small, variant: minimalVariant(small) }
        const info = yield* model.get(primary.ref.providerID, primary.ref.id)
        const variant = info && lowerVariant(info, primary.ref.variant)
        return variant && { info, variant }
      })
      const preferred =
        candidate &&
        (yield* resolveModel(
          {
            ...session,
            model: Model.Ref.make({
              providerID: candidate.info.providerID,
              id: candidate.info.id,
              ...(candidate.variant ? { variant: candidate.variant } : {}),
            }),
          },
          { kind: "title", agent: agent.id },
        ).pipe(Effect.orElseSucceed(() => undefined)))
      const selected = preferred ?? primary
      if (!selected) return
      return { agent, primary, selected }
    })

    const selectSession = Effect.fnUntraced(function* (sessionID: SessionSchema.ID) {
      const session = yield* store.get(sessionID)
      if (!session) return yield* Effect.die(new Error(`Session not found: ${sessionID}`))
      if (session.location.directory !== location.directory || session.location.workspaceID !== location.workspaceID)
        return yield* Effect.interrupt
      return session
    })

    const selectAgent = Effect.fnUntraced(function* (session: SessionSchema.Info) {
      const agent = yield* agents.select(session.agent)
      if (!agent.info) return yield* new AgentNotFoundError({ sessionID: session.id, agent: session.agent ?? agent.id })
      return { ...agent, info: agent.info }
    })

    const select = Effect.fn("SessionContext.select")(function* (sessionID: SessionSchema.ID) {
      const session = yield* selectSession(sessionID)
      yield* mcpTools.flush
      const agent = yield* selectAgent(session)
      const policy = Permission.Policy.fromRules(agent.info.permissions, session.permissions ?? [])
      const [selected, hasWebSearch, fullCodeMode, replFlag, opencodeApi, agentsFlag, agentsImplementation] =
        yield* Effect.all(
          [
            models.select(session, model.available).pipe(Effect.orElseSucceed(() => undefined)),
            websearch.available(),
            flags.enabled("full_codemode"),
            flags.enabled("codemode_repl"),
            flags.enabled("opencode_api"),
            flags.enabled("codemode_agents"),
            agentRunner.current,
          ],
          { concurrency: "unbounded" },
        )
      const codeModeAgents = agentsFlag && agentsImplementation !== undefined
      const fallbackRef = session.model ?? agent.info.model
      const policyModel = selected?.info ?? (fallbackRef && Model.Info.default(fallbackRef.providerID, fallbackRef.id))
      const full = fullCodeMode && Tool.codeModeAvailable(policy)
      const mode = {
        full,
        agents: codeModeAgents,
        ...(full && replFlag ? { repl: true, ...(session.parentID !== undefined ? { subagent: true } : {}) } : {}),
      }
      const available = modelTools({ model: policyModel, websearch: hasWebSearch, fullCodeMode: mode.full })
      const delegate =
        !Permission.Policy.isActionDenied(policy, "subagent") &&
        (yield* SubagentDepth.reached(session, store, config)) === undefined
      if (!delegate) available.hidden.add("subagent")
      const tools = yield* registry.snapshot(policy, {
        mode,
        services,
        api: Context.make(
          CodeModeApi.Service,
          environment.id === Environment.localID ? (opencodeApi ? api : CodeModeApi.disabled) : CodeModeApi.unavailable,
        ).pipe(Context.add(Location.Service, location)),
        agents: agentRunner,
        tools: available,
      })
      if (isMemberPlan(session) && tools.definitions.length === 0) {
        return {
          session,
          agent,
          tools,
          instructions: Instructions.combine([yield* entries.load(sessionID), AgentInstructions.make(agent.info)]),
        }
      }
      const cwd = yield* sessionCwd.current(session.id)
      const loaded = yield* Effect.all(
        {
          builtins: builtins.load({ cwd: cwd && SessionCwd.describe(cwd, environment.id) }),
          cwd: cwdInstructions.load(cwd, session.id),
          secrets: envSecretInstructions.load(),
          discovery: discovery.load(),
          skills: skillInstructions.load(policy),
          references: referenceInstructions.load(),
          mcp: mcpInstructions.load(tools),
          machines: machineInstructions.load(),
          entries: entries.load(sessionID),
        },
        { concurrency: "unbounded" },
      )
      return {
        session,
        agent,
        instructions: Instructions.combine([
          CodeModeInstructions.make(tools.codeModeCatalog),
          CodeModeAgents.instructions(codeModeAgents && tools.codeModeCatalog !== undefined, delegate),
          loaded.mcp,
          loaded.references,
          loaded.skills,
          loaded.machines,
          loaded.discovery,
          loaded.builtins,
          loaded.cwd,
          loaded.secrets,
          loaded.entries,
          AgentInstructions.make(agent.info),
        ]),
        tools,
        ...(mode.repl === true ? { replModeKey: CodeModeRepl.modeKey(mode.agents) } : {}),
      }
    })

    const attachmentPaths = Effect.fn("SessionContext.attachmentPaths")(function* (
      messages: ReadonlyArray<SessionMessage.Info>,
    ) {
      if (!blobs.supported || !(yield* flags.enabled("media_blob"))) return undefined
      return SessionBlob.attachmentPaths(blobs, messages)
    })

    const primary = Effect.fnUntraced(function* (
      session: SessionSchema.Info,
      agent: Selection["agent"],
      instructions?: Instructions.List,
    ) {
      const model = yield* resolveModel(session, { kind: "primary", agent: agent.id })
      const history = yield* SessionHistory.entriesForRunner(db, session.id, instructions, model)
      const messages = history.entries.map((entry) => entry.message)
      return { model, initial: history.initial, messages, attachmentPaths: yield* attachmentPaths(messages) }
    })

    const replay = Effect.fn("SessionContext.replay")(function* (
      sessionID: SessionSchema.ID,
      checkpoint: SessionMessage.ID,
    ) {
      const session = yield* selectSession(sessionID)
      const agent = yield* selectAgent(session)
      const loaded = yield* primary(session, agent)
      if (loaded.messages[0]?.id !== checkpoint) return
      return SessionModelRequest.replay(loaded).messages
    })

    const load = Effect.fn("SessionContext.load")(function* (selection: Selection) {
      return {
        session: selection.session,
        agent: selection.agent,
        tools: selection.tools,
        ...(yield* primary(selection.session, selection.agent, selection.instructions)),
      }
    })

    const prepare = Effect.fnUntraced(function* (input: SessionModelRequest.Input) {
      const session = input.session
      const marked = input.messages[0]?.metadata?.campMemberPlan === session.id
      if (!isMemberPlan(session)) {
        if (marked && planText(session.id, input.messages)) return yield* Effect.interrupt
        return yield* request.primary(input)
      }
      const text = planText(session.id, input.messages)
      const base = SessionSystemPrompt.make([])
      if (
        !marked ||
        !text ||
        input.agent !== Agent.defaultID ||
        input.tools?.definitions.length !== 0 ||
        input.system.length !== 1 ||
        input.system[0]?.text !== base
      )
        return yield* Effect.interrupt

      const prepared = yield* request.primary(input)
      const result = prepared.request
      const ref = input.model.ref
      const info = (yield* model.get(ref.providerID, ref.id)) ?? Model.Info.default(ref.providerID, ref.id)
      const system = result.system
      if (
        result.tools.length !== 0 ||
        planText(session.id, result.messages) !== text ||
        (system[0]?.text !== base && system[0]?.text !== OptimizePlugin.apply(base, info, [])) ||
        (system.length !== 1 &&
          (system.length !== 2 || system[1]?.text !== IdentityPlugin.identity({ name: info.name, ref })))
      )
        return yield* Effect.interrupt
      return prepared
    })

    return Service.of({
      select,
      load,
      replay,
      attachmentPaths,
      resolveModel,
      selectTitle,
      request: { ...request, primary: prepare },
    })
  }),
)

const MINIMAL_REASONING_VARIANTS = ["none", "minimal", "low"].map((id) => Model.VariantID.make(id))

const minimalVariant = (info: Model.Info) =>
  MINIMAL_REASONING_VARIANTS.find((id) => info.variants.some((item) => item.id === id))

const lowerVariant = (info: Model.Info, selected: Model.VariantID | undefined) => {
  const rank = (id: Model.VariantID | undefined) => info.variants.findIndex((item) => item.id === id)
  return MINIMAL_REASONING_VARIANTS.find((id) => rank(id) !== -1 && (id !== "low" || rank(id) < rank(selected)))
}

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [
    Agent.node,
    BlobStore.node,
    CodeModeAgents.node,
    CodeModeApi.node,
    Config.node,
    Model.node,
    Database.node,
    Environment.node,
    FileAccess.node,
    FileMutation.node,
    FileWrite.node,
    Flag.node,
    InstructionBuiltIns.node,
    InstructionDiscovery.node,
    InstructionEntry.node,
    Location.node,
    MachineInstructions.node,
    Environments.node,
    McpInstructions.node,
    McpTool.node,
    EnvSecretInstructions.node,
    ReferenceInstructions.node,
    SessionCwdInstructions.node,
    SessionRunnerModel.node,
    SessionModelRequest.node,
    SessionStore.node,
    SkillInstructions.node,
    ThinkingSignature.node,
    Tool.node,
    WebSearch.node,
  ],
})

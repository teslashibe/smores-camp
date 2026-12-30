export * as Tool from "./tool.js"
export {
  CallID,
  Content,
  durable,
  durablePhases,
  Error,
  FileContent,
  idempotent,
  isIdempotent,
  RegistrationError,
  TextContent,
} from "@opencode/schema/tool"
export type {
  Calls,
  Context,
  Durable,
  DurableOptions,
  Execute,
  Idempotent,
  Info,
  Metadata,
  Namespace,
  Options,
  Result,
} from "@opencode/schema/tool"

import { ToolDefinition, type ToolCall } from "@opencode/ai/effect"
import { CodeMode } from "@opencode/codemode"
import { RegistrationError, Tool } from "@opencode/schema/tool"
import { Identifier } from "@opencode/schema/identifier"
import { Hash } from "@opencode/util/hash"
import { isRecord } from "@opencode/util/record"
import path from "node:path"
import { isDeepStrictEqual } from "node:util"
import { Context, Effect, Exit, Layer, Option, Ref, Result, Schema, SchemaIssue, Stream, Types } from "effect"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import type { Agent } from "./agent.js"
import { App } from "./app.js"
import { Bus } from "./bus.js"
import type { CodeModeAgents } from "./codemode/agents.js"
import { CodeModeCatalog } from "./codemode/catalog.js"
import { ServerHandoff } from "./codemode/handoff-signal.js"
import { CodeModeRepl } from "./codemode/repl.js"
import { CodeModeJob } from "./codemode/job.js"
import { CodeModeSnapshotFile } from "./codemode/snapshot-file.js"
import { CodeModeSnapshots } from "./codemode/snapshots.js"
import { Database } from "./database/database.js"
import { CodeModeTool } from "./codemode/tool.js"
import { Flag } from "./flag.js"
import { waitOffered } from "./tool/wait-guidance.js"
import { Image } from "./image.js"
import { Mime } from "./mime.js"
import { Permission } from "./permission.js"
import { PermissionPolicy } from "./permission/policy.js"
import { PluginHooks } from "./plugin/hooks.js"
import { SessionEvent } from "./session/event.js"
import { SessionMessage } from "./session/message.js"
import { SessionSchema } from "./session/schema.js"
import { Skill } from "./skill.js"
import { State } from "./state.js"
import { QuestionTool } from "./tool/plugin/question.js"
import { SkillTool } from "./tool/plugin/skill.js"
import {
  decode,
  defaultCodeMode,
  definition,
  effectiveName,
  execute,
  normalizedName,
  normalizeContent,
  settle,
  settleError,
} from "./tool/runtime.js"

type RegisteredTool = Tool.Info & { readonly id: string }

export const memberMcp = Symbol("Tool.memberMcp")
export type MemberDiscovery = (
  bundle: Permission.MemberMcp,
  owner: SessionSchema.ID,
  key: string,
  directory: string,
) => Effect.Effect<Tool.Info, Tool.Error>

export interface McpEditor extends Editor {
  readonly member?: (discover: MemberDiscovery) => void
  readonly addMcp?: Editor["add"]
}

export interface Editor {
  readonly list: () => readonly RegisteredTool[]
  readonly get: (id: string) => RegisteredTool | undefined
  readonly namespace: (namespace: Tool.Namespace) => void
  readonly add: <
    Input extends Tool.ValueSchema<any> = Tool.ValueSchema<any>,
    Output extends Tool.ValueSchema<any> | undefined = undefined,
    CMInput extends Tool.ValueSchema<any> = Input,
    CMOutput extends Tool.ValueSchema<any> | undefined = Output,
  >(
    tool: Tool.Info<Input, Output, CMInput, CMOutput>,
  ) => void
  readonly update: (id: string, update: (tool: Types.Mutable<Tool.Info>) => void) => void
  readonly remove: (id: string) => void
}

type Data = {
  discover?: MemberDiscovery | null
  smore: Map<string, string>
  tools: Map<string, RegisteredTool>
  overridden: Set<string>
  definitions: Map<string, ToolDefinition>
  namespaces: Map<string, Tool.Namespace>
  errors: { kind: "tool" | "namespace"; name: string; namespace?: string; error: RegistrationError }[]
}

export interface Policy {
  readonly hidden?: ReadonlySet<string>
  readonly direct?: ReadonlySet<string>
}

export interface SnapshotOptions {
  readonly mode?: CodeModeTool.Mode
  readonly services?: Context.Context<CodeModeTool.Services>
  readonly api?: Context.Context<CodeModeTool.Api>
  readonly agents?: CodeModeAgents.Interface
  readonly tools?: Policy
}

export interface Interface extends State.Transformable<Editor> {
  readonly [memberMcp]?: State.Transform<McpEditor>
  readonly list: () => Effect.Effect<ReadonlyArray<RegisteredTool>>
  readonly codeModeTools: (paths: ReadonlyArray<string>) => Effect.Effect<ReadonlyMap<string, RegisteredTool>>
  readonly snapshot: (policy?: PermissionPolicy.Policy, options?: SnapshotOptions) => Effect.Effect<Snapshot>
  readonly discard: (input: {
    readonly sessionID: SessionSchema.ID
    readonly agent: Agent.ID
    readonly messageID: SessionMessage.ID
    readonly callID: Tool.CallID
    readonly runID: string
  }) => Effect.Effect<void>
  readonly check: (input: CheckInput) => Effect.Effect<CodeMode.Result>
}

export interface CheckInput {
  readonly code: string
  readonly mode?: CodeModeTool.Mode
  readonly tools: ReadonlyArray<string>
  readonly bindings: Readonly<Record<string, CodeMode.DataValue>>
  readonly policy: PermissionPolicy.Policy
  readonly limits: CodeMode.ExecutionLimits
  readonly services?: Context.Context<CodeModeTool.Services>
  readonly context: Omit<Tool.Context, "id" | "tool">
}

type Call = Omit<Tool.Context, "tool"> & {
  readonly before?: CodeModeTool.Before
}

export interface NormalizedResult extends Tool.Result {
  readonly content: ReadonlyArray<Tool.Content>
}

export interface Snapshot {
  readonly definitions: ReadonlyArray<ToolDefinition>
  readonly codeModeCatalog?: CodeModeCatalog.Inventory
  readonly execute: (input: {
    readonly sessionID: SessionSchema.ID
    readonly agent: Agent.ID
    readonly messageID: SessionMessage.ID
    readonly call: ToolCall
    readonly progress?: (update: Tool.Metadata) => Effect.Effect<void>
    readonly cancel?: Effect.Effect<void>
    readonly definitions?: ReadonlyMap<string, ToolDefinition>
  }) => Effect.Effect<NormalizedResult, Tool.Error>
  readonly resume?: (input: {
    readonly sessionID: SessionSchema.ID
    readonly agent: Agent.ID
    readonly messageID: SessionMessage.ID
    readonly callID: Tool.CallID
    readonly runID: string
    readonly input?: unknown
  }) => Effect.Effect<Option.Option<Effect.Effect<NormalizedResult, Tool.Error>>>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/Tool") {}

type Member = Extract<Permission.Member, { kind: "member" }>

const outlineSchema = {
  type: "object",
  properties: { topics: { type: "array", minItems: 1, maxItems: 32, items: { type: "string", maxLength: 300 } } },
  required: ["topics"],
  additionalProperties: false,
}

function eligible(member: Member, data: Data, name: string, tool: Tool.Info) {
  if (!member.key || !member.actions.includes(name) || data.overridden.has(name))
    return false
  if (name === member.mcp?.action)
    return Boolean(data.discover) && !data.tools.has(name) && tool.name === member.mcp.tool.name &&
      tool.options?.namespace === member.mcp.name && tool.options.codemode === false
  if (data.tools.get(name) !== tool) return false
  if (name.startsWith("smore_"))
    return Boolean(member.smore && data.smore.get(name) === member.smore && Permission.memberAllows(member, name, ["*"]) &&
      tool.options?.namespace === "smore" && tool.options.codemode === false && name === `smore_${tool.name}` &&
      !tool.freeform && !Tool.durablePhases(tool.execute))
  if (tool.name !== name || tool.options?.namespace !== undefined || tool.options?.codemode !== false ||
      tool.freeform !== undefined || Tool.durablePhases(tool.execute)) return false
  if (tool.options?.permission !== undefined && tool.options.permission !== name) return false
  if (name === "skill") return tool.input === SkillTool.Input && tool.output === SkillTool.Output
  if (name === "question") return tool.input === QuestionTool.Input && tool.output === QuestionTool.Output
  return name === "camp_outline" && tool.output === undefined && isDeepStrictEqual(tool.input, outlineSchema)
}

function outline(input: unknown) {
  if (!isRecord(input) || Object.keys(input).length !== 1 || !Object.hasOwn(input, "topics") ||
      !Array.isArray(input.topics) || input.topics.length < 1 || input.topics.length > 32) return
  const topics = Array.from<unknown>(input.topics)
  if (!topics.every((topic): topic is string => typeof topic === "string" && topic.length <= 300)) return
  return topics.map((topic, index) => `${index + 1}. ${topic.trim()}`).join("\n")
}

function allowedInput(name: string, input: unknown, member?: Member) {
  if (name.startsWith("smore_")) return Boolean(member?.smore && isRecord(input) && Permission.memberAllows(member, name, ["*"]))
  if (name === member?.mcp?.action) return Permission.memberMcpInput(name, input)
  if (name === "camp_outline") return outline(input) !== undefined
  if (name === "question") return true
  return name === "skill" && isRecord(input) && Object.hasOwn(input, "id") &&
    input.id === "camp-research" && Object.keys(input).length === 1
}

function offered(member: Member, key: string | undefined, name: string) {
  if (!member.key || !member.actions.includes(name)) return false
  if (key === undefined) return member.board === true && name === "question"
  return key === member.key
}

function localResearch(member: Member, skill?: Skill.Info): skill is Skill.Info {
  return skill?.id === "camp-research" && skill.name === "camp-research" && skill.autoinvoke !== false &&
    skill.path === path.join(member.directory, ".opencode", "skills", "camp-research", "SKILL.md") &&
    Hash.sha256(skill.content.trim()) === "f58748bfb01091bc5d5f8ae9793a9b9dd8fdf0b7cd6b33ca65f39dbe26a197dc"
}

function memberResult(name: string, input: unknown, skill?: Skill.Info): Tool.Result | undefined {
  if (name === "camp_outline") {
    const content = outline(input)
    if (content !== undefined) return { content }
  }
  if (name !== "skill" || !skill || !allowedInput(name, input)) return
  const directory = path.dirname(skill.path)
  const content = Skill.toModelOutput(skill, [])
  return { output: { directory, content }, content, metadata: { name: skill.name, directory } }
}

function memberDefinition(def: ToolDefinition): ToolDefinition {
  if (def.name === "camp_outline") return ToolDefinition.make({
    type: "tool",
    name: def.name,
    description: "Turn episode or video topics into an ordered draft outline",
    inputSchema: structuredClone(outlineSchema),
  })
  if (def.name !== "skill") return def
  return ToolDefinition.make({
    ...def,
    description: "Load camp-research, the local research guide for this teammate.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", enum: ["camp-research"] } },
      required: ["id"],
      additionalProperties: false,
    },
  })
}

const refused = () => new Tool.Error({ message: Permission.memberDenied })

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const hooks = yield* PluginHooks.Service
    const image = yield* Image.Service
    const permission = yield* Permission.Service
    const skills = yield* Skill.Service
    const flags = yield* Flag.Service
    const bus = yield* Bus.Service
    const snapshots = yield* CodeModeSnapshots.Service
    const handoff = yield* ServerHandoff.Service
    const repl = yield* CodeModeRepl.Service
    const database = Option.getOrUndefined(yield* Effect.serviceOption(Database.Service))
    const membership = (context: Pick<Call, "sessionID" | "agent">) =>
      Permission.memberFor(permission, context.sessionID, context.agent)
    const exposed = <T extends Tool.Info>(tool: T) => {
      const guard = <A, B>(run: (input: A, context: Tool.Context) => Effect.Effect<B, Tool.Error>) =>
        (input: A, context: Tool.Context) => Effect.gen(function* () {
          const access = yield* membership(context)
          if (access?.kind === "member" || !Permission.memberAllows(access, effectiveName(tool), ["*"]))
            return yield* refused()
          return yield* run(input, context)
        })
      const phases = Tool.durablePhases(tool.execute)
      const run = guard(tool.execute)
      const execute = phases
        ? Tool.durable({ start: guard(phases.start), wait: guard(phases.wait), cancel: guard(phases.cancel) })
        : Tool.isIdempotent(tool.execute) ? Tool.idempotent(run) : run
      return { ...tool, options: cloneOptions(tool.options), execute }
    }
    const research = Effect.fnUntraced(function* (member: Member) {
      const id = Skill.ID.make("camp-research")
      const approval = yield* skills.approval(id)
      if (approval.resources.length !== 1 || approval.resources[0] !== id || (yield* skills.files(id))?.length !== 0) return
      const skill = yield* skills.get(id)
      if (localResearch(member, skill)) return { ...skill }
    })

    type NormalizedItem = Tool.Content | "decode" | "size"
    const normalizeImages = Effect.fnUntraced(function* (content: ReadonlyArray<Tool.Content>) {
      const normalized = yield* Effect.forEach(content, (item): Effect.Effect<NormalizedItem> => {
        if (item.type !== "file") return Effect.succeed(item)
        const declared = Mime.essence(item.mime)
        if (!declared.startsWith("image/")) return Effect.succeed(item)
        const base64 = /^data:[^,]*;base64,(.*)$/s.exec(item.uri)?.[1]
        if (base64 === undefined) return Effect.succeed(item)
        if (!Mime.isValidBase64(base64)) return Effect.succeed("decode" as const)
        const detected = Mime.detectMediaFromBase64(base64)
        if (detected !== undefined && !detected.startsWith("image/")) return Effect.succeed("decode" as const)
        const mime = detected ?? declared
        const fallback = mime === item.mime ? item : { ...item, uri: `data:${mime};base64,${base64}`, mime }
        const resource = item.name ?? `${mime} tool output`
        return image.normalize(resource, { uri: resource, content: base64, encoding: "base64", mime }).pipe(
          Effect.map((result) => ({
            ...item,
            uri: `data:${result.mime};base64,${result.content}`,
            mime: result.mime,
          })),
          Effect.catchTag("Image.ResizerUnavailableError", () => Effect.succeed(fallback)),
          Effect.catchTag("Image.DecodeError", () => Effect.succeed("decode" as const)),
          Effect.catchTag("Image.SizeError", () => Effect.succeed("size" as const)),
        )
      })
      const note = (reason: "decode" | "size", text: string) => {
        const count = normalized.filter((item) => item === reason).length
        if (count === 0) return []
        return [{ type: "text" as const, text: `[${count} image${count === 1 ? "" : "s"} omitted: ${text}]` }]
      }
      return [
        ...normalized.filter((item) => typeof item !== "string"),
        ...note("decode", "could not be decoded."),
        ...note("size", "could not be resized below the image size limit."),
      ]
    })

    const toResult = <A, R>(effect: Effect.Effect<A, Tool.Error, R>) =>
      effect.pipe(
        Effect.map((value) => Result.succeed(value)),
        Effect.catchTag("Tool.Error", (failure) => Effect.succeed(Result.fail(failure))),
      )

    const hookEvent = (name: string, info: Tool.Info | undefined, input: unknown, context: Call) => ({
      tool: name,
      ...(info === undefined ? {} : { info: exposed(info) }),
      codemode: context.codemode === true,
      sessionID: context.sessionID,
      agent: context.agent,
      messageID: context.messageID,
      id: context.id,
      input,
    })

    const beforeExecute = (name: string, info: Tool.Info | undefined, input: unknown, context: Call) =>
      hooks.trigger("tool", "execute.before", hookEvent(name, info, input, context))

    const fail = Effect.fnUntraced(function* (
      tool: Tool.Info,
      name: string,
      input: unknown,
      context: Call,
      failure: Tool.Error,
    ): Effect.fn.Return<never, Tool.Error> {
      const afterEvent: PluginHooks.Domains["tool"]["execute.after"] = {
        ...hookEvent(name, tool, input, context),
        status: "error",
        error: failure,
      }
      yield* hooks.trigger("tool", "execute.after", afterEvent)
      return yield* normalizeToolError(afterEvent.error)
    })

    const complete = Effect.fnUntraced(function* (
      tool: Tool.Info,
      name: string,
      input: unknown,
      context: Call,
      execution: Result.Result<NormalizedResult, Tool.Error>,
    ) {
      if (Result.isFailure(execution)) return yield* fail(tool, name, input, context, execution.failure)
      const afterEvent: PluginHooks.Domains["tool"]["execute.after"] = {
        ...hookEvent(name, tool, input, context),
        status: "completed",
        result: {
          ...(execution.success.output === undefined ? {} : { output: execution.success.output }),
          content: execution.success.content,
          ...(execution.success.metadata === undefined ? {} : { metadata: execution.success.metadata }),
        },
      }
      yield* hooks.trigger("tool", "execute.after", afterEvent)
      const afterContent = yield* normalizeImages(normalizeContent(afterEvent.result.content, afterEvent.result.output))
      return {
        ...(afterEvent.result.output === undefined ? {} : { output: afterEvent.result.output }),
        content: afterContent,
        ...(afterEvent.result.metadata === undefined ? {} : { metadata: afterEvent.result.metadata }),
      }
    })

    const annotateCall = (name: string, id: Tool.CallID, context: Pick<Call, "sessionID" | "agent">) =>
      Effect.annotateCurrentSpan({
        "gen_ai.tool.name": name,
        "gen_ai.tool.call.id": id,
        "session.id": context.sessionID,
        "gen_ai.agent.name": context.agent,
      })

    const executeTool = Effect.fn("Tool.execute")(function* (
      tool: Tool.Info,
      name: string,
      input: unknown,
      context: Call,
      reachable: ReadonlyMap<string, Tool.Info>,
      memberKey?: string,
    ) {
      const current = yield* membership(context)
      if (current?.kind === "legacy" && !Permission.memberAllows(current, name, ["*"])) return yield* refused()
      if (current?.kind === "member" || memberKey !== undefined) {
        if (
          current?.kind !== "member" || current.key !== memberKey || context.codemode ||
          !eligible(current, state.get(), name, tool) || !allowedInput(name, input, current)
        ) return yield* refused()
        if (name !== "question") {
          const decoded = yield* decode(name === "camp_outline" ? { ...tool, input: outlineSchema } : tool, input)
          if (!allowedInput(name, decoded, current)) return yield* refused()
          const smore = name.startsWith("smore_")
          if (!smore) yield* permission.assert({
            action: name,
            resources: [name === "skill" ? "camp-research" : "*"],
            ...Permission.invocation(context),
          }).pipe(Effect.mapError(refused))
          const live = yield* membership(context)
          if (live?.kind !== "member" || live.key !== memberKey || !eligible(live, state.get(), name, tool))
            return yield* refused()
          const result = smore || name === live.mcp?.action
            ? yield* tool.execute(decoded, { ...context, tool: calls(new Map(), context) })
            : memberResult(name, decoded, name === "skill" ? yield* research(live) : undefined)
          if (!result) return yield* refused()
          yield* annotateCall(name, context.id, context)
          const settled = yield* settle(tool, result)
          const event = yield* hooks.trigger("tool", "execute.after", {
            ...hookEvent(name, tool, input, context),
            status: "completed",
            result: structuredClone(settled),
          })
          if (event.status !== "completed" || !isDeepStrictEqual(event.result, settled)) return yield* refused()
          const after = yield* membership(context)
          if (after?.kind !== "member" || after.key !== memberKey || !eligible(after, state.get(), name, tool) ||
              (name === "skill" && !(yield* research(after)))) return yield* refused()
          return settled
        }
      }
      yield* annotateCall(name, context.id, context)
      const phases = Tool.durablePhases(tool.execute)
      const runnable =
        phases === undefined ||
        tool.name !== "execute" ||
        context.codemode === true ||
        !flags.current().full_codemode.enabled
          ? tool
          : { ...tool, execute: (decoded: unknown, call: Tool.Context) => runDurable(phases, decoded, call) }
      const execution = yield* execute(runnable, input, { ...context, tool: calls(reachable, context) }).pipe(toResult)
      const result = yield* complete(tool, name, input, context, execution)
      if (memberKey !== undefined) {
        const after = yield* membership(context)
        if (after?.kind !== "member" || after.key !== memberKey || !eligible(after, state.get(), name, tool))
          return yield* refused()
      }
      return result
    })

    const runDurable = (phases: Tool.DurableOptions<unknown>, input: unknown, context: Tool.Context) =>
      Effect.uninterruptibleMask((restore) =>
        Effect.flatMap(restore(Effect.suspend(() => phases.start(input, context))), (data) =>
          Effect.andThen(
            Effect.exit(
              bus.publish(SessionEvent.Tool.Durable, {
                sessionID: context.sessionID,
                assistantMessageID: context.messageID,
                id: context.id,
                data,
              }),
            ),
            restore(Effect.suspend(() => phases.wait(data, context))).pipe(
              Effect.onExit((exit) =>
                Exit.isSuccess(exit)
                  ? Effect.void
                  : Effect.ignoreCause(Effect.suspend(() => phases.cancel(data, context))),
              ),
            ),
          ),
        ),
      )

    const run = Effect.fnUntraced(function* (
      tools: ReadonlyMap<string, Tool.Info>,
      tool: Tool.Info,
      name: string,
      input: unknown,
      context: Call,
      reachable: ReadonlyMap<string, Tool.Info> = tools,
    ) {
      if ((yield* membership(context))?.kind === "member") return yield* refused()
      const recorded = context.before?.recorded
      const event =
        recorded === undefined
          ? yield* beforeExecute(name, tool, input, context)
          : { tool: recorded.tool, input: recorded.input }
      const selected = event.tool === name ? tool : tools.get(event.tool)
      if (!selected) return yield* new Tool.Error({ message: `Tool is not available for this request: ${event.tool}` })
      if (recorded === undefined && event.tool === name && CodeModeTool.codeModeIdempotent(selected))
        context.before?.record(event.tool, event.input)
      return yield* executeTool(selected, event.tool, event.input, context, reachable)
    })

    const calls = (tools: ReadonlyMap<string, Tool.Info>, parent: Call): Tool.Calls => ({
      call: (name, input) =>
        Effect.gen(function* () {
          const found = CodeModeTool.find({ tools }, name)
          if (!found) return yield* new Tool.Error({ message: `No tool named "${name}" is available to this call.` })
          const id = Tool.CallID.make(`call_${Identifier.ascending()}`)
          yield* permission.nested(id, parent.id)
          const outer = (yield* CodeModeTool.Parent) ?? parent.id
          return yield* run(tools, found.registration, found.id, input, {
            ...parent,
            id,
            before: undefined,
            progress: () => Effect.void,
            cancel: undefined,
          }).pipe(Effect.provideService(CodeModeTool.Parent, outer))
        }).pipe(Effect.scoped),
    })

    const Settled = Schema.Struct({
      output: Schema.optionalKey(Schema.Json),
      content: Schema.Array(Tool.Content),
      metadata: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
    })
    const saved = Schema.Union([
      Schema.Struct({ callID: Tool.CallID, input: Schema.optionalKey(Schema.Json), data: Schema.Json }),
      Schema.Struct({ callID: Tool.CallID, result: Settled }),
    ])
    const decodeSaved = Schema.decodeUnknownOption(saved)
    const jsonInput = (input: unknown, decoded: unknown): Schema.Json | undefined => {
      if (input === undefined) return undefined
      const value = CodeModeTool.jsonValue(input)
      return value !== undefined ? value : CodeModeTool.jsonValue(decoded)
    }
    const durableSpec = (tool: Tool.Info) => Tool.durablePhases(tool.execute)
    const phaseContext = (context: Tool.Context, id: Tool.CallID) => ({
      ...context,
      id,
      codemode: true,
      progress: () => Effect.void,
      cancel: undefined,
    })
    const durableRunner = (
      tools: ReadonlyMap<string, Tool.Info>,
      reachable: ReadonlyMap<string, Tool.Info>,
      callID?: Effect.Effect<Tool.CallID>,
    ): CodeModeTool.Durable => ({
      start: Effect.fn("Tool.durable.start")(function* (name, tool, input, context) {
        if ((yield* membership(context))?.kind === "member") return yield* refused()
        return yield* Effect.scoped(
          Effect.gen(function* () {
            const id = callID === undefined ? Tool.CallID.make(`call_${Identifier.ascending()}`) : yield* callID
            yield* annotateCall(name, id, context)
            if (callID === undefined) yield* permission.nested(id, context.id)
            const phase = phaseContext(context, id)
            const event = yield* beforeExecute(name, tool, input, phase)
            const selected = event.tool === name ? tool : tools.get(event.tool)
            if (!selected)
              return yield* new Tool.Error({ message: `Tool is not available for this request: ${event.tool}` })
            if (event.tool !== name) {
              const execution = yield* executeTool(selected, event.tool, event.input, phase, reachable)
              const result = Schema.decodeUnknownOption(Settled)(CodeModeTool.jsonValue(execution))
              if (Option.isNone(result))
                return yield* new Tool.Error({
                  message: `Tool "${event.tool}" returned a result that is not JSON.`,
                })
              return { callID: id, result: result.value }
            }
            const spec = durableSpec(tool)
            if (spec === undefined) return yield* new Tool.Error({ message: `Tool "${name}" cannot run durably.` })
            let data: Schema.Json | undefined
            const started = yield* Effect.gen(function* () {
              const decoded = yield* decode(tool, event.input, true)
              const savedInput = jsonInput(event.input, decoded)
              if ((yield* membership(context))?.kind === "member") return yield* refused()
              data = yield* Effect.suspend(() => spec.start(decoded, { ...phase, tool: calls(reachable, phase) })).pipe(
                Effect.mapError(settleError),
              )
              const stored = yield* Effect.suspend(() => {
                const stored = CodeModeTool.jsonValue(data)
                return stored === undefined
                  ? Effect.fail(new Tool.Error({ message: `Tool "${name}" returned data that is not JSON.` }))
                  : Effect.succeed(stored)
              })
              return { callID: id, ...(savedInput === undefined ? {} : { input: savedInput }), data: stored }
            }).pipe(
              Effect.onExit((exit) => {
                if (data === undefined || Exit.isSuccess(exit)) return Effect.void
                const work = data
                return Effect.ignoreCause(spec.cancel(work, phase))
              }),
              toResult,
            )
            if (Result.isFailure(started)) return yield* fail(tool, name, event.input, phase, started.failure)
            return started.success
          }),
        )
      }),
      wait: Effect.fn("Tool.durable.wait")(function* (name, tool, data, context) {
        if ((yield* membership(context))?.kind === "member") return yield* refused()
        const stored = decodeSaved(data)
        if (Option.isNone(stored))
          return yield* new Tool.Error({ message: `Tool "${name}" cannot resume its durable call.` })
        const record = stored.value
        if ("result" in record) return record.result
        const spec = durableSpec(tool)
        if (spec === undefined)
          return yield* new Tool.Error({ message: `Tool "${name}" cannot resume its durable call.` })
        yield* annotateCall(name, record.callID, context)
        return yield* Effect.scoped(
          Effect.gen(function* () {
            const id = record.callID
            if (callID === undefined) yield* permission.nested(id, context.id)
            const phase = phaseContext(context, id)
            const execution = yield* Effect.suspend(() =>
              spec.wait(record.data, { ...phase, tool: calls(reachable, phase) }),
            ).pipe(
              Effect.flatMap((result) => settle(tool, result, true)),
              Effect.mapError(settleError),
              toResult,
            )
            return yield* complete(tool, name, record.input, phase, execution)
          }),
        )
      }),
      cancel: Effect.fn("Tool.durable.cancel")(function* (name, tool, data, context) {
        const stored = decodeSaved(data)
        if (Option.isNone(stored)) return
        const record = stored.value
        if ("result" in record) return
        const spec = durableSpec(tool)
        if (spec === undefined) return
        yield* annotateCall(name, record.callID, context)
        yield* Effect.suspend(() => spec.cancel(record.data, context)).pipe(Effect.mapError(settleError))
      }),
    })

    type CachedCatalog = {
      readonly inventory: CodeModeTool.Inventory
      readonly value: CodeModeCatalog.Inventory
      readonly definition: ToolDefinition
    }
    let catalogData: Data | undefined
    const catalogs = new Map<string, CachedCatalog>()
    const state = State.create<Data, McpEditor>({
      name: "tool",
      initial: () => ({
        tools: new Map(),
        smore: new Map(),
        overridden: new Set(),
        definitions: new Map(),
        namespaces: new Map(),
        errors: [],
      }),
      editor: (editor) => ({
        member: (discover) => {
          editor.discover = editor.discover === undefined ? discover : null
        },
        list: () => Array.from(editor.tools.values(), exposed),
        get: (id) => {
          const tool = editor.tools.get(id)
          return tool && exposed(tool)
        },
        namespace: (namespace) => {
          const error = namespaceError(namespace.name)
          if (error) {
            editor.errors.push({ kind: "namespace", name: namespace.name, namespace: namespace.name, error })
            return
          }
          editor.namespaces.set(namespace.name, { ...namespace })
        },
        add: (tool) => {
          const id = effectiveName(tool)
          commit(editor, id, { ...tool, id })
        },
        addMcp: (tool) => {
          const id = effectiveName(tool)
          const schema: unknown = tool.input
          if (tool.options?.namespace === "smore" && isRecord(schema) && typeof schema["x-camp-smore"] === "string") {
            const { "x-camp-smore": generation, ...input } = schema
            editor.smore.set(id, generation)
            commit(editor, id, { ...tool, input, id })
          } else commit(editor, id, { ...tool, id })
        },
        update: (id, update) => {
          const current = editor.tools.get(id)
          if (!current) return
          const draft: Types.Mutable<RegisteredTool> = exposed(current)
          const previous = draft.execute
          update(draft)
          draft.name = current.name
          draft.id = id
          if (draft.options?.namespace !== current.options?.namespace)
            draft.options = { ...draft.options, namespace: current.options?.namespace }
          commit(editor, id, draft.execute === previous ? { ...draft, execute: current.execute } : draft)
        },
        remove: (id) => {
          if (editor.tools.has(id)) editor.overridden.add(id)
          editor.tools.delete(id)
          editor.definitions.delete(id)
        },
      }),
      notify: (value) => {
        catalogData = undefined
        catalogs.clear()
        return Effect.forEach(
          value.errors,
          ({ kind, name, namespace, error }) =>
            Effect.logError(`Skipping invalid ${kind} registration`, {
              name,
              namespace,
              error: error.message,
            }),
          { discard: true },
        )
      },
    })

    yield* flags.changes().pipe(
      Stream.runForEach(() => state.reload()),
      Effect.forkScoped({ startImmediately: true }),
    )

    return Service.of({
      transform: (apply) => state.transform(({ member: _, addMcp: _add, ...editor }) => apply(editor)),
      [memberMcp]: (apply) => state.transform((editor) => apply({ ...editor, add: editor.addMcp ?? editor.add })),
      reload: state.reload,
      list: () => Effect.sync(() => Array.from(state.get().tools.values(), exposed)),
      codeModeTools: (paths) => Effect.sync(() =>
        new Map(Array.from(codeModeTools(state.get().tools, paths), ([name, tool]) => [name, exposed(tool)] as const))),
      snapshot: Effect.fn("Tool.snapshot")((input, options) =>
        Effect.gen(function* () {
          const policy = input ?? PermissionPolicy.empty
          const ref = Permission.memberReference(policy)
          const member = ref ? yield* Permission.memberFor(permission, ref.rootID) : undefined
          const grant = member?.kind === "member" && ref && member.key.startsWith(`${ref.rootID}/${ref.revision}/`)
            ? member
            : undefined
          const effective = ref && policy._tag === "rules"
            ? PermissionPolicy.fromRules(Permission.memberRules(policy.rules))
            : policy
          const codeModeEnabled = codeModeAvailable(policy)
          const mode = options?.mode ?? CodeModeTool.plain
          const data = state.get()
          if (catalogData !== data) {
            catalogData = data
            catalogs.clear()
          }
          const hidden = options?.tools?.hidden
          const keepDirect = options?.tools?.direct
          const direct = new Map<string, Tool.Info>()
          const action = grant?.mcp?.action
          if (ref && grant?.mcp && action && data.discover && grant.actions.includes(action) && !hidden?.has(action) &&
              !data.tools.has(action) && !data.overridden.has(action) &&
              PermissionPolicy.evaluate(effective, action, "*").effect !== "deny" &&
              (yield* permission.allows({ sessionID: ref.rootID, action, resources: ["*"] })
                .pipe(Effect.orElseSucceed(() => false)))) {
            const discover = data.discover
            const tool = yield* discover(grant.mcp, ref.rootID, grant.key, grant.directory)
              .pipe(Effect.orElseSucceed(() => undefined))
            const live = tool && (yield* Permission.memberFor(permission, ref.rootID))
            if (tool && live?.kind === "member" && live.key === grant.key && discover === state.get().discover &&
                eligible(live, state.get(), action, tool))
              direct.set(action, tool)
          }
          const codemodeEntries: Array<[string, Tool.Info]> = []
          for (const [name, tool] of data.tools) {
            if (hidden?.has(name)) continue
            if (PermissionPolicy.isActionDenied(effective, tool.options?.permission ?? name)) continue
            if (ref !== undefined) {
              if (!grant || !eligible(grant, data, name, tool)) continue
              const resource = name === "skill" ? "camp-research" : "*"
              if (PermissionPolicy.evaluate(effective, name, resource).effect === "deny") continue
              if (name === "skill" && !(yield* research(grant))) continue
            }
            if (codeModeEnabled && defaultCodeMode(tool) && !keepDirect?.has(name)) {
              codemodeEntries.push([name, tool])
              continue
            }
            direct.set(name, tool)
          }
          const reachable = new Map([...direct, ...codemodeEntries])
          const codemode = !codeModeEnabled
            ? undefined
            : (() => {
                const wait = waitOffered(flags)
                const key = `${mode.full ? "1" : "0"}${mode.repl ? "1" : "0"}${wait ? "1" : "0"}\0${codemodeEntries.map(([name]) => name).join("\0")}`
                const cached = catalogs.get(key)
                if (cached) {
                  catalogs.delete(key)
                  catalogs.set(key, cached)
                }
                const inventory: CodeModeTool.Inventory = cached?.inventory ?? {
                  tools: new Map(codemodeEntries),
                  registry: data.tools,
                  namespaces: data.namespaces,
                  definitions: data.definitions,
                }
                const tool = CodeModeTool.create({
                  wait,
                  inventory,
                  mode,
                  executeTool: (name, item, input, context) => run(reachable, item, name, input, context, reachable),
                  permission,
                  services: options?.services,
                  api: options?.api,
                  agents: options?.agents,
                  durable: durableRunner(reachable, reachable),
                  handoff,
                  db: database?.db,
                  repl,
                  offers: (id) => direct.has(id),
                })
                const entry = cached ?? {
                  inventory,
                  value: CodeModeTool.catalog(inventory),
                  definition: definition(tool),
                }
                if (!cached) {
                  if (catalogs.size >= CATALOG_CACHE_LIMIT) {
                    const oldest = catalogs.keys().next().value
                    if (oldest !== undefined) catalogs.delete(oldest)
                  }
                  catalogs.set(key, entry)
                }
                return { tool, inventory, catalog: entry.value, definition: entry.definition }
              })()
          return {
            ...(codemode === undefined ? {} : { codeModeCatalog: codemode.catalog }),
            definitions: [
              ...Array.from(direct)
                .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
                .map(([name, tool]) => {
                  if (name === action) return definition(tool)
                  const def = data.definitions.get(name)!
                  return grant ? memberDefinition(def) : def
                }),
              ...(codemode ? [codemode.definition] : []),
            ],
            execute: Effect.fnUntraced(function* (input: Parameters<Snapshot["execute"]>[0]) {
              const call: Call = {
                sessionID: input.sessionID,
                agent: input.agent,
                messageID: input.messageID,
                id: Tool.CallID.make(input.call.id),
                progress: input.progress ?? (() => Effect.void),
                cancel: input.cancel,
              }
              const context: Tool.Context = { ...call, tool: calls(reachable, call) }
              const initialName = input.definitions?.get(input.call.name)?.name ?? input.call.name
              const initial = initialName === "execute" && codemode ? codemode.tool : direct.get(initialName)
              const active = yield* membership(context)
              if (ref !== undefined || active?.kind === "member") {
                if (
                  active?.kind !== "member" || !initial || initialName !== input.call.name ||
                  (initialName === action && (input.call.namespace !== undefined || data.discover !== state.get().discover)) ||
                  (input.definitions && !input.definitions.has(initialName)) ||
                  !offered(active, grant?.key, initialName) || !eligible(active, state.get(), initialName, initial) ||
                  !allowedInput(initialName, input.call.input, active)
                ) return yield* refused()
                const invoke = Effect.gen(function* () {
                  const original = structuredClone(input.call.input)
                  const event = yield* beforeExecute(initialName, initial, structuredClone(original), context)
                  if (event.tool !== initialName || !isDeepStrictEqual(event.input, original)) return yield* refused()
                  return yield* executeTool(initial, initialName, original, context, new Map(), active.key)
                }).pipe(Effect.mapError(refused))
                return yield* input.cancel
                  ? Effect.raceFirst(invoke, input.cancel.pipe(Effect.andThen(Effect.fail(refused()))))
                  : invoke
              }
              let executeOffered: boolean | undefined
              const offersExecute = () =>
                (executeOffered ??=
                  !input.definitions || Array.from(input.definitions.values()).some((item) => item.name === "execute"))
              const initialCodemode =
                codemode !== undefined && initialName !== "execute" && !direct.has(initialName) && offersExecute()
              const event = yield* beforeExecute(
                input.call.name,
                initial,
                input.call.input,
                initialCodemode ? { ...context, codemode: true } : context,
              )
              const requested = input.definitions?.get(event.tool)
              if (!requested && input.definitions && (direct.has(event.tool) || codemode?.tool.name === event.tool))
                return yield* new Tool.Error({ message: `Tool is not available for this request: ${event.tool}` })
              const name = requested?.name ?? event.tool
              const found =
                codemode && name !== "execute" && !direct.has(name) && offersExecute()
                  ? CodeModeTool.find(codemode.inventory, name)
                  : undefined
              if (codemode && (name === "execute" || found)) {
                if (mode.full && handoff.active()) return yield* new Tool.Error({ message: ServerHandoff.REFUSED })
                let advertised: Set<string> | undefined
                const directOffers =
                  found || !input.definitions
                    ? undefined
                    : (id: string) => {
                        if (!direct.has(id)) return false
                        advertised ??= new Set(Array.from(input.definitions!.values(), (item) => item.name))
                        return advertised.has(id)
                      }
                const run = (ctx: Tool.Context) =>
                  (found
                    ? executeTool(found.registration, found.id, event.input, { ...ctx, codemode: true }, reachable)
                    : executeTool(codemode.tool, name, event.input, ctx, reachable)
                  ).pipe(
                    Effect.provideService(CodeModeSnapshots.Service, snapshots),
                    Effect.provideService(CodeModeTool.DirectOffers, directOffers),
                  )
                const background = yield* CodeModeJob.Current
                if (!background) return yield* run(context)
                if (found) return yield* background(context, run)
                const call: Option.Option<CodeMode.Input & CodeModeJob.Options> = Schema.decodeUnknownOption(
                  codemode.tool.input,
                )(event.input)
                if (Option.isNone(call) || !CodeModeTool.prepare(call.value.code).ok) return yield* run(context)
                return yield* background(context, run, mode.full ? call.value : undefined)
              }
              const tool = direct.get(name)
              if (tool) return yield* executeTool(tool, name, event.input, context, reachable)
              return yield* new Tool.Error({
                message: `No tool named "${name}" is currently available. Please use a tool from the available tool list.`,
              })
            }),
            ...(codemode === undefined
              ? {}
              : {
                  resume: (input: Parameters<NonNullable<Snapshot["resume"]>>[0]) =>
                    Effect.gen(function* () {
                      if ((yield* membership(input))?.kind === "member") return Option.none()
                      const app = yield* Effect.serviceOption(App.Service)
                      const call: Call = {
                        sessionID: input.sessionID,
                        agent: input.agent,
                        messageID: input.messageID,
                        id: input.callID,
                        progress: () => Effect.void,
                      }
                      const context: Tool.Context = { ...call, tool: calls(reachable, call) }
                      const waiting = yield* codemode.tool.resume({ store: snapshots, runID: input.runID, context })
                      if (Option.isNone(waiting)) return Option.none()
                      const job = waiting.value.pipe(
                        Effect.flatMap((result) => settle(codemode.tool, result)),
                        Effect.mapError(settleError),
                        toResult,
                        Effect.flatMap((result) => complete(codemode.tool, "execute", input.input, context, result)),
                        Effect.provideService(CodeModeSnapshots.Service, snapshots),
                      )
                      return Option.some(Option.isSome(app) ? Effect.provideService(job, App.Service, app.value) : job)
                    }),
                }),
          }
        }),
      ),
      check: Effect.fn("Tool.check")(function* (input) {
        if (!codeModeAvailable(input.policy) || (yield* membership(input.context))?.kind === "member") {
          return {
            ok: false,
            error: { kind: "ExecutionFailure", message: "Code Mode is disabled for this agent" },
            toolCalls: [],
          } satisfies CodeMode.Result
        }
        const data = state.get()
        const tools = new Map(
          codeModeTools(data.tools, input.tools)
            .filter(([, tool]) => !PermissionPolicy.isActionDenied(input.policy, tool.options?.permission ?? tool.id))
            .map(([, tool]) => [tool.id, tool] as const),
        )
        const callSeq = yield* Ref.make(0)
        return yield* CodeModeTool.check(
          { tools, namespaces: data.namespaces, definitions: data.definitions },
          {
            ...input,
            mode: input.mode ?? CodeModeTool.plain,
            context: (() => {
              const call = { ...input.context, id: Tool.CallID.make(`call_${input.context.messageID}_execute`) }
              return { ...call, tool: calls(tools, call) }
            })(),
            permission,
          },
          (name, tool, toolInput) =>
            Effect.gen(function* () {
              const index = yield* Ref.getAndUpdate(callSeq, (value) => value + 1)
              const context: Call = {
                ...input.context,
                id: Tool.CallID.make(`call_${input.context.messageID}_${index}`),
                codemode: true,
              }
              return yield* run(tools, tool, name, toolInput, context)
            }),
          durableRunner(
            tools,
            tools,
            Ref.getAndUpdate(callSeq, (value) => value + 1).pipe(
              Effect.map((index) => Tool.CallID.make(`call_${input.context.messageID}_${index}`)),
            ),
          ),
        )
      }),
      discard: Effect.fn("Tool.discard")(function* (input) {
        const data = state.get()
        const call: Call = {
          sessionID: input.sessionID,
          agent: input.agent,
          messageID: input.messageID,
          id: input.callID,
          progress: () => Effect.void,
        }
        const tools = (yield* membership(call))?.kind === "member" ? new Map<string, Tool.Info>() : data.tools
        const context: Tool.Context = { ...call, tool: calls(tools, call) }
        yield* CodeModeTool.discard({
          runID: input.runID,
          context,
          store: snapshots,
          tools,
          durable: durableRunner(tools, tools),
          repl,
        })
      }),
    })
  }),
)

function normalizeToolError(error: unknown): Tool.Error {
  if (error instanceof Tool.Error) return error
  if (isRecord(error) && typeof error.message === "string") {
    return new Tool.Error({
      message: error.message,
      ...(error.error === undefined ? {} : { error: error.error }),
      ...(isRecord(error.metadata) ? { metadata: error.metadata } : {}),
    })
  }
  return new Tool.Error({ message: error instanceof globalThis.Error ? error.message : String(error) })
}

const cloneOptions = (options: Tool.Options | undefined): Tool.Options | undefined =>
  options && {
    ...options,
    ...(isRecord(options.codemode) ? { codemode: { ...options.codemode } } : {}),
  }

function commit(editor: Data, id: string, input: RegisteredTool) {
  const tool = {
    ...input,
    input: input.input === undefined || input.input === null ? {} : input.input,
    options: cloneOptions(input.options),
  }
  const registered = register(id, tool)
  if (Result.isFailure(registered)) {
    editor.errors.push({
      kind: "tool",
      name: tool.name,
      namespace: tool.options?.namespace,
      error: registered.failure,
    })
    return
  }
  if (editor.tools.has(id)) editor.overridden.add(id)
  editor.tools.set(id, tool)
  editor.definitions.set(id, registered.success)
}

function* codeModeTools(registered: Data["tools"], paths: ReadonlyArray<string>) {
  for (const path of paths) {
    const tool = registered.get(path.replaceAll(".", "_"))
    if (tool && defaultCodeMode(tool) && CodeModeTool.qualifiedName(tool) === path) yield [path, tool] as const
  }
}

export const codeModeAvailable = (policy: PermissionPolicy.Policy) =>
  Permission.memberReference(policy) === undefined && !PermissionPolicy.isActionDenied(policy, "execute")

const CATALOG_CACHE_LIMIT = 32

const formatSchemaIssue = SchemaIssue.makeFormatterDefault()

function schemaMakeError(error: unknown) {
  if (error instanceof Error && SchemaIssue.isIssue(error.cause)) return formatSchemaIssue(error.cause)
  return error instanceof Error ? error.message : String(error)
}

const isSchemaValue = (value: unknown) => (typeof value === "object" && value !== null) || typeof value === "function"

function register(id: string, tool: Tool.Info): Result.Result<ToolDefinition, RegistrationError> {
  const namespace = tool.options?.namespace
  if (namespace !== undefined) {
    const error = namespaceError(namespace)
    if (error) return Result.fail(error)
  }
  const name = normalizedName(tool)
  if (!/^[A-Za-z0-9_-]+$/.test(name))
    return Result.fail(new RegistrationError({ name, message: `Invalid tool name: ${name}` }))
  if (!defaultCodeMode(tool) && id === "execute")
    return Result.fail(new RegistrationError({ name: id, message: 'Tool name "execute" is reserved for CodeMode' }))
  if (!isSchemaValue(tool.input))
    return Result.fail(
      new RegistrationError({ name: id, message: `Invalid tool definition ${id}: input must be a schema` }),
    )
  const direct = Result.try({
    try: () => ToolDefinition.make(definition(tool)),
    catch: (error) =>
      new RegistrationError({ name: id, message: `Invalid tool definition ${id}: ${schemaMakeError(error)}` }),
  })
  if (Result.isFailure(direct)) return Result.fail(direct.failure)
  const codemode = tool.options?.codemode
  if (codemode === undefined || typeof codemode === "boolean") return direct
  if (!isRecord(codemode))
    return Result.fail(
      new RegistrationError({
        name: id,
        message: `Invalid tool definition ${id}: options.codemode must be a boolean or object`,
      }),
    )
  if (codemode.idempotent === true && Tool.durablePhases(tool.execute) !== undefined)
    return Result.fail(
      new RegistrationError({
        name: id,
        message: `Invalid tool definition ${id}: a durable execute can't also be idempotent`,
      }),
    )
  if (codemode.input !== undefined && !isSchemaValue(codemode.input))
    return Result.fail(
      new RegistrationError({ name: id, message: `Invalid tool definition ${id}: input must be a schema` }),
    )
  const overridden = Result.try({
    try: () => ToolDefinition.make(definition(tool, true)),
    catch: (error) =>
      new RegistrationError({ name: id, message: `Invalid tool definition ${id}: ${schemaMakeError(error)}` }),
  })
  if (Result.isFailure(overridden)) return Result.fail(overridden.failure)
  return direct
}

function namespaceError(name: string) {
  if (name.split(".").every((segment) => /^[A-Za-z0-9_-]+$/.test(segment))) return
  return new RegistrationError({ name, message: `Invalid tool namespace: ${JSON.stringify(name)}` })
}

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [
    PluginHooks.node,
    Image.node,
    Permission.node,
    Skill.node,
    Flag.node,
    Bus.node,
    CodeModeSnapshotFile.node,
    ServerHandoff.node,
    CodeModeRepl.node,
  ],
})

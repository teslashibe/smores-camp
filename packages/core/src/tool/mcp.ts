export * as McpTool from "./mcp.js"

import { ToolFailure } from "@opencode/ai/effect"
import { McpEvent } from "@opencode/schema/mcp-event"
import { Context, Effect, Fiber, type JsonSchema, Layer, Option, PlatformError, PubSub, Result, Schema, Semaphore, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { isRecord } from "@opencode/util/record"
import { Session } from "@opencode/schema/session"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { isDeepStrictEqual } from "node:util"
import { extension } from "mime-types"
import { Bus } from "../bus.js"
import { Environment } from "../environment/index.js"
import { Flag } from "../flag.js"

import { Mcp } from "../mcp/index.js"
import { McpTarget } from "../mcp/target.js"
import { Mime } from "../mime.js"
import { Permission } from "../permission.js"
import { Rpc } from "../rpc.js"
import { SessionErrors } from "../session/error.js"
import { SessionStore } from "../session/store.js"
import { Tool } from "../tool.js"
import { ToolOutput } from "../tool-output.js"
import { ReadToolFileSystem } from "./read-filesystem.js"
import { effectiveName, normalizedName } from "./runtime.js"

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))
const decodeAppResult = Schema.decodeUnknownEffect(Mcp.AppCallResult)

export const namespace = (server: string) => normalizedName({ name: server })
export const name = (server: string, tool: string) =>
  effectiveName({ name: tool, options: { namespace: namespace(server) } })

const loadClient = () => import("../mcp/client.js")
const denied = () => new Tool.Error({ message: Permission.memberDenied })

function openMember(bundle: Permission.MemberMcp, owner: Session.ID, directory: string, environment: Environment.Interface) {
  return Effect.gen(function* () {
    if (!environment.local || !environment.available || environment.id !== Environment.localID ||
        !path.isAbsolute(process.execPath)) return yield* denied()
    const pinned = Permission.memberBundle(bundle.manifest, bundle.program)
    if (!pinned || !isDeepStrictEqual(pinned, bundle)) return yield* denied()
    const { McpClient } = yield* Effect.tryPromise({ try: loadClient, catch: denied })
    const cwd = yield* Effect.acquireRelease(
      Effect.tryPromise({ try: () => mkdtemp(path.join(tmpdir(), "camp-mcp-")), catch: denied }),
      (dir) => Effect.tryPromise(() => rm(dir, { recursive: true, force: true })).pipe(Effect.ignore),
    )
    const config = path.join(cwd, "bunfig.toml")
    const script = path.join(cwd, "server.cjs")
    yield* Effect.tryPromise({
      try: async () => {
        await writeFile(config, '[install]\nauto = "disable"\n', { flag: "wx", mode: 0o600 })
        await writeFile(script, pinned.program, { flag: "wx", mode: 0o600 })
      },
      catch: denied,
    })
    const args = process.versions.bun ? ["--no-env-file", "--no-install", `--config=${config}`, script] : [script]
    const target = McpTarget.local(pinned.name, {
      type: "local", command: [process.execPath, ...args], cwd, protocol: "legacy", pool: false, codemode: false,
    })
    if (Result.isFailure(target)) return yield* denied()
    const spawner = ChildProcessSpawner.make((cmd) => {
      if (cmd._tag !== "StandardCommand" || cmd.command !== process.execPath || cmd.args.length !== args.length ||
          cmd.args.some((arg, index) => arg !== args[index]))
        return Effect.fail(PlatformError.badArgument({ module: "ChildProcess", method: "spawn", description: Permission.memberDenied }))
      return environment.spawner.spawn(ChildProcess.make(process.execPath, args, {
        ...cmd.options, cwd, shell: false, extendEnv: false,
        env: {
          HOME: cwd, USERPROFILE: cwd, XDG_CONFIG_HOME: cwd, BUN_BE_BUN: "1",
          CAMP_MCP_MANIFEST: pinned.manifest, CAMP_MCP_OWNER: owner,
          ...(process.platform === "win32" && process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
        },
      }))
    })
    const connection = yield* McpClient.connect({
      server: pinned.name, directory, roots: false, target: target.success,
    }).pipe(Effect.provideService(Environment.Service, { ...environment, spawner }))
    const tools = yield* connection.tools()
    const tool = tools[0]
    if (tools.length !== 1 || tool.name !== pinned.tool.name || tool.description !== pinned.tool.description ||
        !isDeepStrictEqual(tool.inputSchema, pinned.tool.inputSchema) || !isDeepStrictEqual(tool.annotations, pinned.tool.annotations) ||
        tool.outputSchema || tool.execution || tool._meta || tool.title !== undefined) return yield* denied()
    return (args: Record<string, unknown>) => Effect.gen(function* () {
      if (!Permission.memberMcpInput(pinned.action, args)) return yield* denied()
      const result = yield* connection.callTool({ name: pinned.tool.name, args, sessionID: owner })
      const part = result.content[0]
      if (result.isError || result.content.length !== 1 || part.type !== "text" || !part.text || part.text.length > 128)
        return yield* denied()
      return part.text
    })
  })
}

function memberTools(permission: Permission.Interface, environment: Environment.Interface): Tool.MemberDiscovery {
  return (bundle, owner, key, directory) =>
    Effect.gen(function* (): Effect.fn.Return<Tool.Info, Tool.Error> {
      const open = openMember(bundle, owner, directory, environment)
      yield* open.pipe(Effect.scoped, Effect.timeout("3 seconds"), Effect.mapError(denied))
      return {
        name: bundle.tool.name,
        options: { namespace: bundle.name, codemode: false },
        description: bundle.tool.description,
        input: structuredClone(bundle.tool.inputSchema),
        execute: (input: unknown, context: Tool.Context) => Effect.gen(function* () {
          if (context.sessionID !== owner || context.codemode || !isRecord(input)) return yield* denied()
          const call = yield* open
          const access = yield* Permission.memberFor(permission, owner, context.agent)
          if (access?.kind !== "member" || key !== access.key || !isDeepStrictEqual(access.mcp, bundle) ||
              !Permission.memberAllows(access, bundle.action, ["*"]) ||
              !(yield* permission.allows({ action: bundle.action, resources: ["*"], ...Permission.invocation(context) })))
            return yield* denied()
          return { content: yield* call(input) }
        }).pipe(Effect.scoped, Effect.timeout("5 seconds"), Effect.mapError(denied)),
      }
    })
}

function prepareMember(tools: Tool.Interface, permission: Permission.Interface, sessions: SessionStore.Interface,
  environment: Environment.Interface, rootID: Session.ID, revision: string, requestID: string) {
  return Effect.gen(function* () {
    const root = yield* sessions.get(rootID)
    if (!root?.agent || !requestID || !/^[0-9a-f]{64}$/.test(revision)) return ""
    const policy = Permission.Policy.fromRules(root.permissions ?? [])
    const ref = Permission.memberReference(policy)
    if (ref?.rootID !== rootID || ref.revision !== revision) return ""
    const access = yield* Permission.memberFor(permission, rootID, root.agent)
    if (access?.kind !== "member" || !access.key.startsWith(`${rootID}/${revision}/`) ||
        !access.mcp || access.preparation?.id !== requestID) return ""
    const pending = access.preparation
    const action = access.mcp.action
    const request = { sessionID: rootID, agent: root.agent, action, resources: ["*"] }
    if (!Permission.memberAllows(access, action, ["*"]) || !(yield* permission.allows(request))) return ""
    const snapshot = yield* tools.snapshot(policy)
    if (!snapshot.definitions.some((tool) => tool.name === action)) return ""
    const call = yield* openMember(access.mcp, rootID, access.directory, environment)
    const current = Effect.gen(function* () {
      const live = yield* Permission.memberFor(permission, rootID, root.agent)
      return live?.kind === "member" && live.key === access.key && isDeepStrictEqual(live.mcp, access.mcp) &&
        isDeepStrictEqual(live.preparation, pending) &&
        Permission.memberAllows(live, action, ["*"]) && (yield* permission.allows(request))
    })
    if (!(yield* current)) return ""
    const text = yield* call(pending.args)
    return (yield* current) ? `${text}/${pending.proof}` : ""
  }).pipe(Effect.scoped, Effect.timeout("10 seconds"), Effect.orElseSucceed(() => ""))
}

const timingMethod = {
  input: Schema.Struct({ rootID: Session.ID, revision: Schema.String, requestID: Schema.String.check(Schema.isMaxLength(128)) }),
  output: Schema.String,
}

const timingRpc = Rpc.define({
  id: "camp-member-timing",
  methods: { probe: timingMethod, prepare: timingMethod },
  events: {},
})

export class AppRefusedError extends Schema.TaggedError<AppRefusedError>()("McpTool.AppRefusedError", {
  message: Schema.String,
}) {}

export interface Interface {
  readonly flush: Effect.Effect<void>
  readonly appResource: (input: {
    readonly sessionID: Session.ID
    readonly server: string
    readonly uri: string
  }) => Effect.Effect<Mcp.ResourceContent, AppRefusedError | SessionErrors.NotFoundError | Mcp.NotFoundError>
  readonly appCall: (input: {
    readonly sessionID: Session.ID
    readonly server: string
    readonly name: string
    readonly args: Record<string, unknown>
  }) => Effect.Effect<Mcp.AppCallResult, AppRefusedError | SessionErrors.NotFoundError>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/McpTool") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const mcp = yield* Mcp.Service
    const tools = yield* Tool.Service
    const bus = yield* Bus.Service
    const permission = yield* Permission.Service
    const rpc = yield* Rpc.Service
    const sessions = yield* SessionStore.Service
    const environment = yield* Environment.Service
    const discover = memberTools(permission, environment)
    const prepare = (input: typeof timingMethod.input.Type) =>
      prepareMember(tools, permission, sessions, environment, input.rootID, input.revision, input.requestID)
    yield* rpc.register(timingRpc, { probe: prepare, prepare }).pipe(Effect.orDie)
    const toolOutput = yield* ToolOutput.Service
    const apps = yield* Flag.enabled("mcp_apps")
    const lock = Semaphore.makeUnsafe(1)
    let discovered: Mcp.Tool[] = []
    const permitted = Effect.fnUntraced(function* (sessionID: Session.ID, server: string) {
      const access = yield* Permission.memberFor(permission, sessionID)
      return Permission.memberServer(access, server)
    })

    const initial = yield* lock
      .withPermit(
        Effect.gen(function* () {
          discovered = yield* mcp.tools()
          const transform = tools[Tool.memberMcp] ?? tools.transform
          yield* transform((editor: Tool.McpEditor) => {
            editor.member?.(discover)
            for (const tool of discovered) {
              if (apps && !appView(tool).visibility.includes("model")) continue
              const view = apps ? appView(tool).resourceUri : undefined
              editor.add({
                name: tool.name,
                options: {
                  namespace: namespace(tool.server),
                  codemode:
                    tool.codemode === false
                      ? false
                      : tool.annotations?.readOnlyHint === true || tool.annotations?.idempotentHint === true
                        ? { idempotent: true }
                        : true,
                },
                description: tool.description ?? "",
                input: tool.inputSchema as JsonSchema.JsonSchema,
                output: (tool.outputSchema ?? {}) as JsonSchema.JsonSchema,
                execute: (input, context) =>
                  Effect.gen(function* () {
                    if (!(yield* permitted(context.sessionID, tool.server)))
                      return yield* new ToolFailure({ message: Permission.memberDenied })
                    yield* permission.assert({
                      action: name(tool.server, tool.name),
                      resources: ["*"],
                      save: ["*"],
                      metadata: { input: input ?? {} },
                      ...Permission.invocation(context),
                    })
                    if (!(yield* permitted(context.sessionID, tool.server)))
                      return yield* new ToolFailure({ message: Permission.memberDenied })
                    const result = yield* mcp
                      .callTool({
                        server: tool.server,
                        name: tool.name,
                        args: (input ?? {}) as Record<string, unknown>,
                        sessionID: context.sessionID,
                      })
                      .pipe(
                        Effect.catchTags({
                          "MCP.NotFoundError": (error) =>
                            new ToolFailure({ message: `MCP server "${error.server}" is not available` }),
                          "MCP.ToolCallError": (error) => new ToolFailure({ message: error.message }),
                        }),
                      )
                    if (!(yield* permitted(context.sessionID, tool.server)))
                      return yield* new ToolFailure({ message: Permission.memberDenied })
                    if (result.isError) {
                      const text = result.content
                        .flatMap((part) => (part.type === "text" ? [part.text] : []))
                        .join("\n")
                        .trim()
                      const message =
                        result.structured != null && (context.codemode || !text)
                          ? JSON.stringify(result.structured)
                          : text || "MCP tool returned an error"
                      return yield* new ToolFailure({ message })
                    }
                    const content = yield* Effect.forEach(result.content, (part) => toContent(part, toolOutput))
                    const text = content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n")
                    const output = () => {
                      if (result.structured !== undefined) return result.structured
                      if (text === "") return null
                      if (tool.outputSchema === undefined && (text.startsWith("{") || text.startsWith("[")))
                        return Option.getOrElse(decodeJson(text), () => text)
                      return text
                    }
                    return {
                      output: output(),
                      ...(content.length === 0 ? {} : { content }),
                      ...(view
                        ? {
                            metadata: {
                              mcpApp: {
                                server: tool.server,
                                resourceUri: view,
                                content: result.blocks.filter(
                                  (block) =>
                                    block.type === "text" ||
                                    block.type === "resource_link" ||
                                    (block.type === "resource" && isRecord(block.resource) && "text" in block.resource),
                                ),
                                ...(result.structured === undefined ? {} : { structuredContent: result.structured }),
                                ...(result.meta ? { meta: result.meta } : {}),
                              },
                            },
                          }
                        : {}),
                    }
                  }).pipe(
                    Effect.mapError((error) => {
                      if (error instanceof ToolFailure) return error
                      if (error instanceof Permission.BlockedError)
                        return new ToolFailure({ message: error.message, error })
                      if (error instanceof Permission.CorrectedError)
                        return new ToolFailure({ message: error.feedback, error })
                      return new ToolFailure({ message: `Unable to execute ${name(tool.server, tool.name)}`, error })
                    }),
                  ),
              })
            }
          })
        }),
      )
      .pipe(Effect.forkScoped)
    const reconcile = lock.withPermit(
      Effect.gen(function* () {
        discovered = yield* mcp.tools()
        yield* tools.reload()
      }),
    )

    const changes = yield* PubSub.sliding<void>(1)
    yield* bus.subscribe(McpEvent.ToolsChanged).pipe(
      Stream.runForEach(() => PubSub.publish(changes, undefined)),
      Effect.forkScoped({ startImmediately: true }),
    )
    const updates = yield* PubSub.subscribe(changes)
    yield* Stream.fromSubscription(updates).pipe(
      Stream.debounce("100 millis"),
      Stream.runForEach(() => reconcile),
      Effect.forkScoped({ startImmediately: true }),
    )
    const refuse = (message: string) => new AppRefusedError({ message })
    const ask = (input: Permission.AssertInput) =>
      permission.assert(input).pipe(
        Effect.catchDefect((defect) => {
          if (defect instanceof Permission.CancelledError) return Effect.fail(refuse(defect.message))
          if (defect instanceof Permission.DeclinedError) return Effect.fail(refuse("The user declined the request"))
          return Effect.die(defect)
        }),
        Effect.catchTags({
          "Permission.BlockedError": (error) => Effect.fail(refuse(error.message)),
          "Permission.CorrectedError": (error) => Effect.fail(refuse(error.feedback)),
        }),
      )
    const enabled = apps ? Effect.void : Effect.fail(refuse("MCP Apps are not enabled"))

    return Service.of({
      appResource: Effect.fn("McpTool.appResource")(function* (input) {
        yield* enabled
        if (!(yield* permitted(input.sessionID, input.server))) return yield* refuse(Permission.memberDenied)
        if (!input.uri.startsWith("ui://")) {
          yield* ask({
            action: "opencode_read_mcp_resource",
            resources: [`${input.server}:${input.uri}`],
            save: [`${input.server}:*`],
            metadata: { server: input.server, uri: input.uri },
            sessionID: input.sessionID,
          })
          if (!(yield* permitted(input.sessionID, input.server))) return yield* refuse(Permission.memberDenied)
        }
        const content = yield* mcp
          .readResource({ server: input.server, uri: input.uri })
          .pipe(Effect.mapError((error) => (error instanceof Mcp.NotFoundError ? error : refuse(error.message))))
        if (!(yield* permitted(input.sessionID, input.server))) return yield* refuse(Permission.memberDenied)
        if (!content) return yield* refuse(`MCP server "${input.server}" offers no resources`)
        return content
      }),
      appCall: Effect.fn("McpTool.appCall")(function* (input) {
        yield* enabled
        if (!(yield* permitted(input.sessionID, input.server))) return yield* refuse(Permission.memberDenied)
        const tool = (yield* mcp.tools()).find((tool) => tool.server === input.server && tool.name === input.name)
        if (!tool || !appView(tool).visibility.includes("app"))
          return yield* refuse(`MCP server "${input.server}" has no tool "${input.name}" its app can call`)
        yield* ask({
          action: name(tool.server, tool.name),
          resources: ["*"],
          save: ["*"],
          metadata: { input: input.args, app: true },
          sessionID: input.sessionID,
        })
        if (!(yield* permitted(input.sessionID, input.server))) return yield* refuse(Permission.memberDenied)
        const result = yield* mcp
          .callTool({ server: tool.server, name: tool.name, args: input.args, sessionID: input.sessionID })
          .pipe(
            Effect.flatMap((result) =>
              decodeAppResult({
                isError: result.isError,
                content: result.blocks,
                ...(result.structured === undefined ? {} : { structuredContent: result.structured }),
                ...(result.meta === undefined ? {} : { _meta: result.meta }),
              }),
            ),
            Effect.catch((error) =>
              Effect.succeed({ isError: true, content: [{ type: "text", text: error.message }] }),
            ),
          )
        if (!(yield* permitted(input.sessionID, input.server))) return yield* refuse(Permission.memberDenied)
        return result
      }),
      flush: Effect.gen(function* () {
        yield* Fiber.await(initial)
        yield* mcp.awaitStartup()
        const current = yield* mcp.tools()
        if (current.length !== discovered.length || current.some((tool, index) => tool !== discovered[index]))
          yield* reconcile
      }),
    })
  }),
)

const appView = (tool: Mcp.Tool) => {
  const ui = isRecord(tool._meta?.ui) ? tool._meta.ui : {}
  const uri = typeof ui.resourceUri === "string" ? ui.resourceUri : tool._meta?.["ui/resourceUri"]
  return {
    resourceUri: typeof uri === "string" && uri.startsWith("ui://") ? uri : undefined,
    visibility: Array.isArray(ui.visibility) ? ui.visibility : ["model", "app"],
  }
}

const toContent = Effect.fnUntraced(function* (part: Mcp.ToolResultContent, toolOutput: ToolOutput.Interface) {
  if (part.type === "text") return { type: "text" as const, text: part.text }
  const mime = Mime.essence(part.mimeType)
  if (ReadToolFileSystem.MEDIA_MIMES.has(mime))
    return { type: "file" as const, uri: `data:${mime};base64,${part.data}`, mime }
  const bytes = Buffer.from(part.data, "base64")
  const label = part.uri ?? "content"
  if (Mime.isTextual(mime))
    return { type: "text" as const, text: `[Resource ${label} (${part.mimeType})]\n${bytes.toString("utf8")}` }
  const ext = extension(mime)
  const file = yield* toolOutput.save(bytes, ext ? `.${ext}` : "")
  return {
    type: "text" as const,
    text: `[Binary resource ${label} (${part.mimeType}, ${bytes.byteLength} bytes) saved to ${file}]`,
  }
})

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [Tool.node, Mcp.node, Bus.node, Permission.node, ToolOutput.node, Flag.node, Rpc.node, SessionStore.node, Environment.node],
})

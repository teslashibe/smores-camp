export * as Permission from "./permission.js"

import { makeLocationNode } from "@opencode/util/effect/app-node"
import { Hash } from "@opencode/util/hash"
import { isRecord } from "@opencode/util/record"
import { randomUUID } from "node:crypto"
import path from "node:path"
import { Context, DateTime, Deferred, Effect, type JsonSchema, Layer, Option, Schema, Scope, Stream } from "effect"
import { Permission } from "@opencode/schema/permission"
import type { Tool } from "@opencode/schema/tool"
import { Bus } from "./bus.js"
import { Config } from "./config.js"
import { Environment } from "./environment/index.js"
import { KV } from "./kv.js"
import { Location } from "./location.js"
import { Machines } from "./machine/machines.js"
import { ManagedPolicy } from "./managed-policy.js"
import { Agent } from "./agent.js"
import { SessionErrors } from "./session/error.js"
import { SessionEvent } from "./session/event.js"
import { InteractionSettlement } from "./session/interaction-settlement.js"
import { SessionSchema } from "./session/schema.js"
import { SessionStore } from "./session/store.js"
import { PermissionPolicy } from "./permission/policy.js"
import { PermissionSaved } from "./permission/saved.js"
import { PluginHooks } from "./plugin/hooks.js"
import { Rpc } from "./rpc.js"

export * as Policy from "./permission/policy.js"
const PermissionEffect = Permission.Effect
export { PermissionEffect as Effect }
export { Rule, Ruleset } from "@opencode/schema/permission"
const missingAgentPermissions: Permission.Ruleset = [{ action: "*", resource: "*", effect: "deny" }]

export const ID = Permission.ID
export type ID = typeof ID.Type

export const Source = Permission.Source
export type Source = typeof Source.Type

export const Request = Permission.Request
export type Request = typeof Request.Type

export const Reply = Permission.Reply
export type Reply = typeof Reply.Type

export interface AssertInput extends Omit<Request, "id" | "message"> {
  readonly id?: ID
  readonly agent?: Agent.ID
}

export const invocation = (context: Pick<Tool.Context, "sessionID" | "agent" | "messageID" | "id">) => ({
  sessionID: context.sessionID,
  agent: context.agent,
  source: { type: "tool" as const, messageID: context.messageID, id: context.id },
})

export interface ReplyInput {
  readonly requestID: ID
  readonly reply: Reply
  readonly message?: string
}

export interface AskResult {
  readonly id: ID
  readonly effect: Permission.Effect
}

export { Event } from "@opencode/schema/permission"

export const Unattended = Context.Reference<Permission.Ruleset | undefined>("@opencode/Permission/Unattended", {
  defaultValue: () => undefined,
})

export class DeclinedError extends Schema.TaggedError<DeclinedError>()("Permission.DeclinedError", {}) {}

export class CancelledError extends Schema.TaggedError<CancelledError>()("Permission.CancelledError", {}) {
  override get message() {
    return "Permission request cancelled because the location shut down."
  }
}

export class CorrectedError extends Schema.TaggedError<CorrectedError>()("Permission.CorrectedError", {
  feedback: Schema.String,
}) {
  override get message() {
    return this.feedback
  }
}

export class BlockedError extends Schema.TaggedError<BlockedError>()("Permission.BlockedError", {
  rules: Permission.Ruleset,
  permission: Schema.String,
  resources: Schema.Array(Schema.String),
  reason: Schema.String.pipe(Schema.optional),
}) {
  override get message() {
    return this.reason ?? `Permission denied: ${this.permission}`
  }
}

export class NotFoundError extends Schema.TaggedError<NotFoundError>()("Permission.NotFoundError", {
  requestID: ID,
}) {}

export class AlreadyExistsError extends Schema.TaggedError<AlreadyExistsError>()("Permission.AlreadyExistsError", {
  requestID: ID,
}) {
  override get message() {
    return `Permission request already pending: ${this.requestID}`
  }
}

export type Error = BlockedError | CorrectedError

export { type EvaluateOptions, ignoresCase, pathActions } from "./permission/policy.js"

export const evaluateOptions = Effect.gen(function* () {
  const environment = Option.getOrUndefined(yield* Effect.serviceOption(Environment.Service))
  const location = Option.getOrUndefined(yield* Effect.serviceOption(Location.Service))
  const machines = Option.getOrUndefined(yield* Effect.serviceOption(Machines.Service))
  const isServerLocation =
    (!environment || environment.id === Environment.localID) && location?.workspaceID === undefined
  const caseInsensitive = locationCaseInsensitive(environment, location)
  const machineCaseInsensitive =
    isServerLocation && machines
      ? (machine: string) => machines.caseInsensitive(Environment.ID.make(machine))
      : undefined
  if (caseInsensitive === undefined && machineCaseInsensitive === undefined) return undefined
  return {
    ...(caseInsensitive !== undefined ? { caseInsensitive } : {}),
    ...(machineCaseInsensitive ? { machineCaseInsensitive } : {}),
  } satisfies PermissionPolicy.EvaluateOptions
})

function locationCaseInsensitive(environment?: Environment.Interface, location?: Location.Interface) {
  if (environment && !environment.local) return environment.caseInsensitive ?? environment.path === path.win32
  if (location?.workspaceID !== undefined) return false
  return environment?.caseInsensitive
}

export function site(url: string) {
  const origin = /^https?:\/\/[^/\\?#@\s*]+(?=[/\\?#]|$)/i.exec(url)?.[0]
  if (origin) return [origin, `${origin}/*`]
  return /[*?]/.test(url) ? [] : [url]
}

export function evaluate(action: string, resource: string, ...rulesets: Permission.Ruleset[]): Permission.Rule {
  return PermissionPolicy.evaluate(PermissionPolicy.fromRules(...rulesets), action, resource)
}

export function isActionDenied(action: string, ...rulesets: Permission.Ruleset[]): boolean {
  return PermissionPolicy.isActionDenied(PermissionPolicy.fromRules(...rulesets), action)
}

const marker = "camp.member.v1"
const barriers = ["skill", "execute", "subagent"]
export const memberDenied = "This tool is unavailable for this teammate."

export interface MemberMcp {
  readonly action: string
  readonly name: string
  readonly manifest: string
  readonly program: string
  readonly tool: {
    readonly name: string
    readonly description: string
    readonly inputSchema: JsonSchema.JsonSchema
    readonly annotations: Record<string, unknown>
  }
}

export function memberBundle(manifest?: string, program?: string): MemberMcp | undefined {
  if (!manifest || !program || Hash.sha256(manifest) !== "20cf1c9cc803786b48279a51eb4654d5c212443b923688ef00b90f9e3a563c9c")
    return
  const config: unknown = JSON.parse(manifest)
  if (!isRecord(config) || config.name !== "camp-timing" || config.version !== "1.0.0" ||
      config.stdio !== Hash.sha256(program) || !isRecord(config.tool)) return
  const { name, description, inputSchema, annotations } = config.tool
  if (name !== "total" || typeof description !== "string" || !isRecord(inputSchema) || !isRecord(annotations)) return
  return { action: `${config.name}_${name}`, name: config.name, manifest, program, tool: { name, description, inputSchema, annotations } }
}

export function memberMcpInput(action: string, input: unknown) {
  return action === "camp-timing_total" && isRecord(input) && Object.hasOwn(input, "seconds") &&
    Object.keys(input).length === 1 && Array.isArray(input.seconds) && input.seconds.length > 0 &&
    input.seconds.length <= 64 && Array.from(input.seconds).every((n) => Number.isInteger(n) && n >= 0 && n <= 86400)
}

export type Member =
  | { readonly kind: "legacy"; readonly memberID: string }
  | {
      readonly kind: "member"
      readonly key: string
      readonly actions: readonly string[]
      readonly approval?: readonly string[]
      readonly directory: string
      readonly board?: boolean
      readonly mcp?: MemberMcp
      readonly smore?: string
      readonly preparation?: { readonly id: string; readonly proof: string; readonly args: Record<string, unknown> }
    }

const locked = { kind: "member", key: "", actions: [], directory: "" } as const

export function memberReference(policy: PermissionPolicy.Policy) {
  const rules = PermissionPolicy.relevant(policy, marker).filter((rule) => rule.action === marker)
  if (!rules.length) return undefined
  if (rules.length !== 1 || rules[0].effect !== "deny") return null
  const match = /^(ses_[a-zA-Z0-9_-]{1,200})\/([a-f0-9]{64})$/.exec(rules[0].resource)
  return match ? { rootID: SessionSchema.ID.make(match[1]), revision: match[2] } : null
}

export function memberRules(rules: Permission.Ruleset) {
  const index = rules.findIndex((rule) => rule.action === marker)
  if (index < 0 || index !== rules.length - barriers.length - 1 || rules[index].effect !== "deny") return rules
  if (!barriers.every((action, i) => {
    const rule = rules[index + i + 1]
    return rule.action === action && rule.resource === "*" && rule.effect === "deny"
  })) return rules
  return rules.slice(0, index)
}

function localRoot(root: SessionSchema.Info, location: Location.Interface, memberID: string, agent: string) {
  return !root.parentID && !root.fork && !root.time.archived && root.metadata?.campTeam === memberID &&
    /^own-\d+$/.test(memberID) && root.agent === agent && agent.startsWith("camp-team-") &&
    agent.endsWith(`-${memberID}`) && root.location.workspaceID === undefined && location.workspaceID === undefined &&
    root.location.directory === location.directory
}

function memberKey(root: SessionSchema.Info) {
  return `${marker}/${root.id}/${DateTime.toEpochMillis(root.time.created)}`
}

function memberRevision(root: SessionSchema.Info, receipt: string, ids: readonly string[]) {
  return Hash.sha256(JSON.stringify([
    marker, root.id, DateTime.toEpochMillis(root.time.created), root.agent, root.metadata?.campTeam,
    root.location.directory, ids, receipt,
  ]))
}

function binding(chain: readonly SessionSchema.Info[], location: Location.Interface, agent?: Agent.ID) {
  const root = chain.at(-1)!
  const id = root.metadata?.campTeam
  const marked = chain.some((s) => s.metadata?.campMemberAccess !== undefined || s.permissions?.some((r) => r.action === marker))
  if (!marked) {
    if (chain.some((s) =>
      /^camp-team-(?:[a-f0-9]+-)?own-\d+$/.test(s.agent ?? "") ||
      /^ses_camp_team_(?:[a-f0-9]+_)?own-\d+$/.test(s.id) ||
      (typeof s.metadata?.campTeam === "string" && /^own-\d+$/.test(s.metadata.campTeam))
    )) return locked
    if (typeof id !== "string") {
      const reserved = /^camp-team-(?:[a-f0-9]+-)?(?:scout|penny|own-\d+)$/
      if (reserved.test(agent ?? "") || chain.some((s) => reserved.test(s.agent ?? ""))) return locked
      return undefined
    }
    const same = !location.workspaceID && root.agent?.startsWith("camp-team-") && root.agent.endsWith(`-${id}`) &&
      (!agent || agent === root.agent) && chain.every((session) =>
        !session.fork && !session.time.archived && session.location.directory === location.directory &&
        session.location.workspaceID === location.workspaceID && session.agent === root.agent &&
        (session.metadata?.campMemberId === undefined || session.metadata.campMemberId === id) &&
        (session.metadata?.campTeam === undefined || session.metadata.campTeam === id))
    return { kind: "legacy" as const, memberID: same ? id : "" }
  }
  const ref = memberReference(PermissionPolicy.fromRules(root.permissions ?? []))
  if (
    !ref || ref.rootID !== root.id || root.metadata?.campMemberAccess !== 1 ||
    typeof id !== "string" || !root.agent || !localRoot(root, location, id, root.agent) ||
    (agent !== undefined && agent !== root.agent)
  ) return locked
  let board = false
  for (const session of chain) {
    if (
      session.time.archived || session.fork || session.agent !== root.agent ||
      session.location.directory !== location.directory || session.location.workspaceID !== undefined ||
      (session.metadata?.campMemberAccess !== undefined && session.metadata.campMemberAccess !== 1) ||
      (session.metadata?.campTeam !== undefined && session.metadata.campTeam !== id) ||
      (session.metadata?.campMemberId !== undefined && session.metadata.campMemberId !== id)
    ) return locked
    const rules = session.permissions ?? []
    const child = memberReference(PermissionPolicy.fromRules(rules))
    if (child === undefined && session === chain[0] && session.parentID === root.id && session.metadata?.campMemberId === id &&
        session.metadata.campWorkId && session.metadata.campAttemptId && session.id === `ses_camp_${session.metadata.campAttemptId}`) {
      board = true
      continue
    }
    if (child?.rootID !== root.id || child.revision !== ref.revision || memberRules(rules) === rules) return locked
  }
  return { kind: "check" as const, ...ref, agent: root.agent, board }
}

export function memberServer(member: Member | undefined, server: string) {
  if (member === undefined) return true
  if (member.kind === "member")
    return server === "smore" && Boolean(member.key && member.smore) && !member.board && member.actions.some(smoreAction)
  if (server === "camp-scout-google") return member.memberID === "scout"
  if (server === "camp-google-penny") return member.memberID === "penny"
  return !/^camp-(scout-google|google-penny)(?:[^a-zA-Z0-9-]|$)/i.test(server)
}

function smoreAction(name: string) {
  return /^smore_(?:(?:list|get|lookup|search|find|draft|preview|stage)_[a-z0-9_]+|research_files|research_results|discover_research_sources|propose_research_plan|save_research_plan|check_reddit_mention_recall|choose_draft|cancel_draft_batch|create_reddit_draft|update_reddit_draft|generate_reddit_posts|pick_reddit_campaign_option|plan_reddit_campaign|rewrite_text)$/.test(name)
}

export function memberAllows(member: Member | undefined, action: string, resources: readonly string[]) {
  if (member === undefined) return true
  if (member.kind === "legacy") {
    if (action === "opencode_list_mcp_resources" || action === "opencode_list_mcp_events" || action === "opencode_watch_mcp_event")
      return resources.every((server) => memberServer(member, server))
    if (action === "opencode_read_mcp_resource")
      return resources.every((resource) => memberServer(member, resource.split(":")[0]))
    const server = /^(camp-scout-google|camp-google-penny)_/i.exec(action)
    if (server) return memberServer(member, server[1])
    return true
  }
  if (action.startsWith("smore_") && (!smoreAction(action) || !memberServer(member, "smore"))) return false
  return Boolean(member.key) && member.actions.includes(action) && resources.length === 1 &&
    resources[0] === (action === "skill" ? "camp-research" : "*")
}

const memberIDs = Schema.Array(Schema.Literals(["camp-outline", "camp-research", "camp-timing"])).check(Schema.isMaxLength(3))
const memberReply = Schema.Struct({
  requestID: Schema.String,
  epoch: Schema.String,
  receipt: Schema.String,
  ids: memberIDs,
  smore: Schema.optionalKey(Schema.Struct({
    generation: Schema.String.check(Schema.isMaxLength(128)),
    actions: Schema.Array(Schema.String.check(Schema.isMaxLength(128))).check(Schema.isMaxLength(512)),
  })),
  timing: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(512))),
  program: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4096))),
  timingProbe: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(128))),
  timingRequest: Schema.optionalKey(Schema.Struct({
    id: Schema.String.check(Schema.isMaxLength(128)),
    seconds: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 86400 }))).check(
      Schema.isMinLength(1), Schema.isMaxLength(64),
    ),
  })),
})

const memberRpc = Rpc.define({
  id: "camp-member-access",
  methods: {
    bind: {
      input: Schema.Struct({ rootID: SessionSchema.ID, memberID: Schema.String, agent: Agent.ID, ids: memberIDs }),
      output: Schema.NullOr(Schema.Struct({ revision: Schema.String, receipt: Schema.String })),
    },
    outlineAllowed: {
      input: Schema.Struct({ rootID: SessionSchema.ID, revision: Schema.String }),
      output: Schema.Boolean,
    },
    reply: { input: memberReply, output: Schema.Boolean },
  },
  events: { check: { schema: Schema.Struct({ requestID: Schema.String, rootID: Schema.String, revision: Schema.String }) } },
})

function memberPolicy(
  chain: readonly SessionSchema.Info[],
  board: boolean,
  ids: readonly string[],
  permissions: Permission.Ruleset,
  statements: ReturnType<typeof ManagedPolicy.statements>,
  options?: PermissionPolicy.EvaluateOptions,
  smore?: typeof memberReply.Type.smore,
) {
  const policies = [
    PermissionPolicy.fromRules(permissions),
    ...chain.map((s) => PermissionPolicy.fromRules(permissions, memberRules(s.permissions ?? []))),
  ]
  const actions = ["question"]
  if (!board && chain.length === 1 && smore?.generation && chain[0].metadata?.campSmore !== false)
    actions.push(...new Set(smore.actions.filter(smoreAction)))
  if (!board && chain.length === 1 && ids.includes("camp-outline")) actions.push("camp_outline")
  if (!board && chain.length === 1 && ids.includes("camp-timing")) actions.push("camp-timing_total")
  if (!board && ids.includes("camp-research")) actions.push("skill")
  const approval: string[] = []
  const allowed = actions.filter((action) => {
    const resources = [action === "skill" ? "camp-research" : "*"]
    const effects = policies.map((policy) => PermissionPolicy.evaluateAll(policy, action, resources, options))
    const mandatory = ManagedPolicy.toolPolicy(statements, { action, resources }, options)
    if (effects.includes("deny") || mandatory?.effect === "deny") return false
    if (action === "camp-timing_total" && (effects.includes("ask") || mandatory?.effect === "ask")) return false
    if (effects.includes("ask") || mandatory?.effect === "ask") approval.push(action)
    return true
  })
  return { actions: allowed, approval }
}

export interface Interface {
  readonly member?: (sessionID: SessionSchema.ID, agent?: Agent.ID) => Effect.Effect<Member | undefined>
  readonly close: Effect.Effect<void>
  readonly ask: (input: AssertInput) => Effect.Effect<AskResult, SessionErrors.NotFoundError | AlreadyExistsError>
  readonly assert: (input: AssertInput) => Effect.Effect<void, Error | SessionErrors.NotFoundError>
  readonly assertNotDenied: (input: AssertInput) => Effect.Effect<void, BlockedError | SessionErrors.NotFoundError>
  readonly allows: (input: AssertInput) => Effect.Effect<boolean, SessionErrors.NotFoundError>
  readonly reply: (input: ReplyInput) => Effect.Effect<void, NotFoundError>
  readonly get: (id: ID) => Effect.Effect<Request | undefined>
  readonly forSession: (sessionID: SessionSchema.ID) => Effect.Effect<ReadonlyArray<Request>>
  readonly list: () => Effect.Effect<ReadonlyArray<Request>>
  readonly nested: (call: Tool.CallID, parent: Tool.CallID) => Effect.Effect<void, never, Scope.Scope>
}

export function memberFor(service: Interface, sessionID: SessionSchema.ID, agent?: Agent.ID) {
  return Object.hasOwn(service, "member") && service.member ? service.member(sessionID, agent) : Effect.undefined
}

export class Service extends Context.Service<Service, Interface>()("@opencode/Permission") {}

interface Pending {
  readonly request: Request
  readonly agent?: Agent.ID
  readonly deferred: Deferred.Deferred<void, DeclinedError | CancelledError | CorrectedError>
}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const config = yield* Config.Service
    const location = yield* Location.Service
    const agents = yield* Agent.Service
    const sessions = yield* SessionStore.Service
    const saved = yield* PermissionSaved.Service
    const hooks = yield* PluginHooks.Service
    const rpc = yield* Rpc.Service
    const kv = yield* KV.Service
    const environment = yield* Environment.Service
    const local = environment.local && environment.available && environment.id === Environment.localID
    const options = yield* evaluateOptions
    const pending = new Map<ID, Pending>()
    const parents = new Map<string, Tool.CallID>()
    const checks = new Map<string, Deferred.Deferred<typeof memberReply.Type>>()
    let closed = false
    const bridge = yield* rpc.register(memberRpc, {
      bind: (input) => Effect.gen(function* () {
        if (closed || !local || new Set(input.ids).size !== input.ids.length) return null
        const root = yield* sessions.get(input.rootID)
        if (!root || !localRoot(root, location, input.memberID, input.agent)) return null
        const receipt = randomUUID()
        const revision = memberRevision(root, receipt, input.ids)
        yield* kv.set(memberKey(root), revision)
        return { receipt, revision }
      }),
      outlineAllowed: (input) => Effect.gen(function* (): Effect.fn.Return<boolean> {
        const access = yield* member(input.rootID)
        if (access?.kind !== "member" || !access.key.startsWith(`${input.rootID}/${input.revision}/`) ||
            !memberAllows(access, "camp_outline", ["*"])) return false
        const result = yield* evaluateInput({ sessionID: input.rootID, action: "camp_outline", resources: ["*"] }).pipe(
          Effect.catchTag("Session.NotFoundError", () => Effect.undefined),
        )
        return result?.effect === "allow" && "access" in result && result.access?.kind === "member" &&
          result.access.key === access.key
      }),
      reply: (answer) => {
        const check = checks.get(answer.requestID)
        return check ? Deferred.succeed(check, answer) : Effect.succeed(false)
      },
    }).pipe(Effect.orDie)

    const resolveMember = Effect.fnUntraced(function* (
      session: SessionSchema.Info,
      agent?: Agent.ID,
    ): Effect.fn.Return<Member | undefined> {
      const chain = [session]
      const seen = new Set([session.id])
      let next = session.parentID ?? session.fork?.sessionID
      while (next) {
        if (seen.has(next) || seen.size >= 64) return locked
        seen.add(next)
        const parent = yield* sessions.get(next)
        if (!parent) return locked
        chain.push(parent)
        next = parent.parentID ?? parent.fork?.sessionID
      }
      const root = chain.at(-1)!
      const ref = binding(chain, location, agent)
      if (ref?.kind !== "check") {
        if (ref?.kind === "member") return locked
        if ((yield* kv.get(memberKey(root), { onInvalid: true })) !== undefined) return locked
        return ref
      }
      if (closed || !local || (yield* kv.get(memberKey(root))) !== ref.revision) return locked
      const requestID = randomUUID()
      const check = yield* Deferred.make<typeof memberReply.Type>()
      checks.set(requestID, check)
      const answer = yield* bridge.events.emit("check", { requestID, rootID: ref.rootID, revision: ref.revision }).pipe(
        Effect.andThen(Deferred.await(check)),
        Effect.timeoutOption("5 seconds"),
        Effect.orElseSucceed(() => Option.none<typeof memberReply.Type>()),
        Effect.ensuring(Effect.sync(() => checks.delete(requestID))),
      )
      if (closed || Option.isNone(answer)) return locked
      const reply = answer.value
      if (!reply.epoch || !reply.receipt || memberRevision(root, reply.receipt, reply.ids) !== ref.revision)
        return locked
      const mcp = reply.ids.includes("camp-timing") ? memberBundle(reply.timing, reply.program) : undefined
      if (reply.ids.includes("camp-timing") && !mcp) return locked
      for (const [index, original] of chain.entries()) {
        const latest = yield* sessions.get(original.id)
        if (!latest || latest.parentID !== original.parentID ||
            DateTime.toEpochMillis(latest.time.created) !== DateTime.toEpochMillis(original.time.created)) return locked
        chain[index] = latest
      }
      const current = binding(chain, location, agent)
      if (current?.kind !== "check" || current.revision !== ref.revision || current.agent !== ref.agent ||
          current.board !== ref.board || memberRevision(chain.at(-1)!, reply.receipt, reply.ids) !== ref.revision ||
          (yield* kv.get(memberKey(root))) !== ref.revision) return locked
      const info = yield* agents.resolve(ref.agent)
      if (!info) return locked
      const statements = ManagedPolicy.statements(yield* config.entries())
      const smore = chain.length === 1 && chain[0].metadata?.campSmore !== false ? reply.smore : undefined
      return {
        kind: "member",
        key: `${ref.rootID}/${ref.revision}/${reply.epoch}${smore?.generation ? "/" + smore.generation : ""}`,
        ...memberPolicy(chain, ref.board, reply.ids, info.permissions, statements, options, smore),
        ...(smore?.generation ? { smore: smore.generation } : {}),
        ...(chain.length === 1 && mcp ? { mcp } : {}),
        ...(chain.length === 1 && mcp && reply.timingProbe && reply.timingRequest ? {
          preparation: {
            id: reply.timingRequest.id, proof: reply.timingProbe, args: { seconds: reply.timingRequest.seconds },
          },
        } : {}),
        directory: location.directory,
        board: ref.board,
      }
    })

    const member = Effect.fnUntraced(function* (sessionID: SessionSchema.ID, agent?: Agent.ID) {
      const session = yield* sessions.get(sessionID)
      if (!session) return agent?.startsWith("camp-team-") || sessionID.startsWith("ses_camp_") ? locked : undefined
      return yield* resolveMember(session, agent)
    })

    yield* hooks.register("session", "prompt", (event) => Effect.gen(function* () {
      if (!event.prompt.skills?.length && !event.prompt.agents?.length) return
      if ((yield* member(event.sessionID))?.kind !== "member") return
      delete event.prompt.skills
      delete event.prompt.agents
    }))

    for (const name of ["context", "generate", "compaction"] as const) {
      yield* hooks.register("session", name, (event) => Effect.gen(function* () {
        const access = yield* member(event.sessionID, event.agent)
        if (!access) return
        for (const action of Object.keys(event.tools)) {
          if (!memberAllows(access, action, [action === "skill" ? "camp-research" : "*"])) delete event.tools[action]
        }
      }))
    }

    const close = Effect.gen(function* () {
      closed = true
      yield* Effect.forEach(checks.values(), (check) =>
        Deferred.succeed(check, { requestID: "", receipt: "", epoch: "", ids: [] }), { discard: true })
      checks.clear()
      yield* Effect.forEach(Array.from(pending.values()), (item) =>
        bus
          .publish(Permission.Event.Replied, {
            sessionID: item.request.sessionID,
            requestID: item.request.id,
            reply: "reject",
          })
          .pipe(Effect.ensuring(Deferred.fail(item.deferred, new CancelledError()))),
      )
      pending.clear()
    }).pipe(Effect.uninterruptible)
    yield* Effect.addFinalizer(() => close)

    const savedPolicy = Effect.fnUntraced(function* () {
      return PermissionPolicy.fromRules(
        (yield* saved.list({ projectID: location.project.id })).map(
          (item): Permission.Rule => ({
            action: item.action,
            resource: item.resource,
            effect: "allow",
          }),
        ),
      )
    })

    const configured = Effect.fnUntraced(function* (sessionID: SessionSchema.ID, agentID?: Agent.ID) {
      const session = yield* sessions.get(sessionID)
      if (!session) return yield* new SessionErrors.NotFoundError({ sessionID })
      const access = yield* resolveMember(session, agentID)
      const agent = yield* agents.resolve(agentID ?? session.agent)
      const rules = session.permissions ?? []
      const base = PermissionPolicy.fromRules(
        agent?.permissions ?? missingAgentPermissions,
        access?.kind === "member" && access.key ? memberRules(rules) : rules,
      )
      return { base, access }
    })

    const nested: Interface["nested"] = (call, parent) =>
      Effect.acquireRelease(
        Effect.sync(() => void parents.set(call, parents.get(parent) ?? parent)),
        () => Effect.sync(() => void parents.delete(call)),
      )

    function row(source: AssertInput["source"]) {
      const parent = source && parents.get(source.id)
      return parent ? { ...source, id: parent } : source
    }

    const evaluateInput = Effect.fnUntraced(function* (input: AssertInput) {
      const statements = ManagedPolicy.statements(yield* config.entries())
      const { base, access } = yield* configured(input.sessionID, input.agent)
      if (!memberAllows(access, input.action, input.resources))
        return { effect: "deny" as const, message: memberDenied, policy: PermissionPolicy.empty }
      if (PermissionPolicy.evaluateAll(base, input.action, input.resources, options) === "deny")
        return { effect: "deny" as const, policy: base }
      const policy = ManagedPolicy.toolPolicy(statements, input, options)
      if (policy?.effect === "deny") return { effect: "deny" as const, message: policy.message, policy: base }
      const saveDenied = access?.kind === "member" || ManagedPolicy.saveDenied(statements, input, options)
      const effective = saveDenied ? base : PermissionPolicy.fallback(base, yield* savedPolicy())
      const effect = access?.kind === "member" && access.approval?.includes(input.action)
        ? "ask" as const
        : PermissionPolicy.evaluateAll(effective, input.action, input.resources, options)
      const event = yield* hooks.trigger("permission", "evaluate", {
        sessionID: input.sessionID,
        agent: input.agent,
        action: input.action,
        resources: input.resources,
        metadata: input.metadata,
        source: row(input.source),
        effect,
      })
      const unattended = yield* Unattended
      if (event.effect !== "deny" && (policy?.effect === "ask" ||
          access?.kind === "member" && (effect === "ask" || event.effect === "ask"))) {
        if (unattended === undefined)
          return { effect: "ask" as const, message: event.message, policy: effective, required: true, access }
        return {
          effect: "deny" as const,
          message: `Permission ${input.action} needs approval, and nobody is present to give it`,
          policy: effective,
        }
      }
      const save = saveDenied ? undefined : input.save
      if (event.effect !== "ask" || unattended === undefined)
        return { effect: event.effect, message: event.message, policy: effective, save, access }
      const settled =
        effect === "ask" ? PermissionPolicy.override(effective, unattended) : PermissionPolicy.fromRules(unattended)
      if (
        (effect === "ask" || input.resources.length > 0) &&
        PermissionPolicy.evaluateAll(settled, input.action, input.resources, options) === "allow"
      )
        return { effect: "allow" as const, policy: effective }
      return {
        effect: "deny" as const,
        message: `Permission ${input.action} needs approval, and nobody is present to give it`,
        policy: effective,
      }
    })

    const blocked = (
      input: AssertInput,
      result: { readonly policy: PermissionPolicy.Policy; readonly message?: string },
    ) =>
      new BlockedError({
        rules: PermissionPolicy.relevant(result.policy, input.action),
        permission: result.message === memberDenied ? marker : input.action,
        resources: result.message === memberDenied ? [] : input.resources,
        reason: result.message,
      })

    function request(
      input: AssertInput,
      result: { readonly message?: string; readonly required?: boolean; readonly save?: readonly string[] },
    ): Request {
      const base = input.metadata && withoutUndefined(input.metadata)
      const metadata = result.required ? { ...base, required: true } : base
      return {
        id: input.id ?? ID.create(),
        sessionID: input.sessionID,
        action: input.action,
        resources: input.resources,
        save: result.save,
        metadata,
        source: row(input.source),
        message: result.message,
      }
    }

    const create = (request: Request, agent?: Agent.ID) =>
      Effect.uninterruptible(
        Effect.gen(function* () {
          const deferred = yield* Deferred.make<void, DeclinedError | CancelledError | CorrectedError>()
          const item = { request, agent, deferred }
          if (closed) {
            yield* Deferred.fail(deferred, new CancelledError())
            return item
          }
          if (pending.has(request.id)) return yield* new AlreadyExistsError({ requestID: request.id })
          pending.set(request.id, item)
          yield* bus
            .publish(Permission.Event.Asked, request)
            .pipe(Effect.onError(() => Effect.sync(() => pending.delete(request.id))))
          return item
        }),
      )

    const ask = Effect.fn("Permission.ask")(function* (input: AssertInput) {
      if (closed) return { id: input.id ?? ID.create(), effect: "deny" as const }
      const result = yield* evaluateInput(input)
      const value = request(input, result)
      if (result.effect === "ask") yield* create(value, input.agent)
      return { id: value.id, effect: result.effect }
    })

    const assert = Effect.fn("Permission.assert")((input: AssertInput) =>
      Effect.gen(function* () {
        const result = yield* evaluateInput(input)
        return yield* Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            if (result.effect === "deny") return yield* blocked(input, result)
            if (result.effect === "allow") return
            const item = yield* create(request(input, result), input.agent).pipe(
              Effect.catchTag("Permission.AlreadyExistsError", (error) => Effect.die(error)),
            )
            yield* restore(Deferred.await(item.deferred)).pipe(
              Effect.catchTag(["Permission.DeclinedError", "Permission.CancelledError"], Effect.die),
              Effect.ensuring(
                Effect.sync(() => {
                  pending.delete(item.request.id)
                }),
              ),
            )
            if ("access" in result && result.access?.kind === "member") {
              const now = yield* restore(member(input.sessionID, input.agent))
              if (now?.kind !== "member" || now.key !== result.access.key || !memberAllows(now, input.action, input.resources))
                return yield* blocked(input, { policy: PermissionPolicy.empty, message: memberDenied })
            }
          }),
        )
      }),
    )

    const assertNotDenied = Effect.fn("Permission.assertNotDenied")(function* (input: AssertInput) {
      const result = yield* evaluateInput(input)
      if (result.effect !== "deny") return
      return yield* blocked(input, result)
    })

    const allows = Effect.fn("Permission.allows")(function* (input: AssertInput) {
      return (yield* evaluateInput(input)).effect === "allow"
    })

    const reply = Effect.fn("Permission.reply")((input: ReplyInput) =>
      Effect.uninterruptible(
        Effect.gen(function* () {
          const existing = pending.get(input.requestID)
          if (!existing) return yield* new NotFoundError({ requestID: input.requestID })
          yield* bus.publish(Permission.Event.Replied, {
            sessionID: existing.request.sessionID,
            requestID: existing.request.id,
            reply: input.reply,
          })

          if (input.reply === "reject") {
            yield* Deferred.fail(
              existing.deferred,
              input.message ? new CorrectedError({ feedback: input.message }) : new DeclinedError(),
            )
            pending.delete(input.requestID)
            for (const [id, item] of pending) {
              if (item.request.sessionID !== existing.request.sessionID) continue
              if (item.request.source?.messageID !== existing.request.source?.messageID) continue
              yield* bus.publish(Permission.Event.Replied, {
                sessionID: item.request.sessionID,
                requestID: item.request.id,
                reply: "reject",
              })
              yield* Deferred.fail(
                item.deferred,
                input.message ? new CorrectedError({ feedback: input.message }) : new DeclinedError(),
              )
              pending.delete(id)
            }
            return
          }

          if (input.reply === "always" && existing.request.save?.length) {
            yield* saved.add({
              projectID: location.project.id,
              action: existing.request.action,
              resources: existing.request.save,
            })
          }
          yield* Deferred.succeed(existing.deferred, undefined)
          pending.delete(input.requestID)
          if (input.reply !== "always" || !existing.request.save?.length) return

          for (const [id, item] of pending) {
            if (item.request.metadata?.required === true) continue
            const result = yield* evaluateInput({ ...item.request, agent: item.agent }).pipe(
              Effect.catchTag("Session.NotFoundError", () => Effect.undefined),
            )
            if (result?.effect !== "allow") continue
            yield* bus.publish(Permission.Event.Replied, {
              sessionID: item.request.sessionID,
              requestID: item.request.id,
              reply: "always",
            })
            yield* Deferred.succeed(item.deferred, undefined)
            pending.delete(id)
          }
        }),
      ),
    )

    const list = Effect.fn("Permission.list")(function* () {
      return Array.from(pending.values(), (item) => item.request)
    })

    const get = Effect.fn("Permission.get")(function* (id: ID) {
      return pending.get(id)?.request
    })

    const forSession = Effect.fn("Permission.forSession")(function* (sessionID: SessionSchema.ID) {
      return Array.from(pending.values(), (item) => item.request).filter((request) => request.sessionID === sessionID)
    })

    yield* bus.subscribe(SessionEvent.Deleted).pipe(
      Stream.runForEach((event) =>
        InteractionSettlement.settle({ sessionID: event.data.sessionID, permission: { forSession, reply } }),
      ),
      Effect.forkScoped({ startImmediately: true }),
    )

    return Service.of({ member, ask, assert, assertNotDenied, allows, reply, get, forSession, list, nested, close })
  }),
)

function withoutUndefined(record: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(record)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, isRecord(value) ? withoutUndefined(value) : value]),
  )
}

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [
    Bus.node,
    Config.node,
    Environment.node,
    KV.node,
    Location.node,
    Machines.node,
    Agent.node,
    SessionStore.node,
    PermissionSaved.node,
    PluginHooks.node,
    Rpc.node,
  ],
})

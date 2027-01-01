import { blueprint } from "../blueprint"
import { RedditCache } from "../core/cache"
import { filterCounts, visible } from "../core/visible"
import { tokens } from "../core/tokens"
import type { Item } from "../core/types"

type TestNode = {
  kind: string
  text?: string
  name?: string
  props: Record<string, any>
  children: TestNode[]
}

const nodeFrom = (kind: string, props: Record<string, any> = {}, children: any[] = [], extra: Record<string, any> = {}): TestNode => ({
  kind,
  props,
  ...extra,
  children: (children ?? []).flat().filter(Boolean),
})

const uiStub: Record<string, any> = {
  text: (value: string, props: Record<string, any> = {}) => nodeFrom("text", props, [], { text: String(value) }),
  col: (props: Record<string, any> = {}, children: any[] = []) => nodeFrom("col", props, children),
  row: (props: Record<string, any> = {}, children: any[] = []) => nodeFrom("row", props, children),
  box: (props: Record<string, any> = {}, children: any[] = []) => nodeFrom("box", props, children),
  frame: (props: Record<string, any> = {}, children: any[] = []) => nodeFrom("frame", props, children),
  button: (props: Record<string, any> = {}) => nodeFrom("button", props),
  iconButton: (props: Record<string, any> = {}) => nodeFrom("iconButton", props),
  select: (props: Record<string, any> = {}) => nodeFrom("select", props),
  field: (props: Record<string, any> = {}) => nodeFrom("field", props),
  switch: (props: Record<string, any> = {}) => nodeFrom("switch", props),
  tabs: (props: Record<string, any> = {}) => nodeFrom("tabs", props),
  segmented: (props: Record<string, any> = {}) => nodeFrom("segmented", props),
  badge: (props: Record<string, any> = {}) => nodeFrom("badge", props),
  icon: (name: string, props: Record<string, any> = {}) => nodeFrom("icon", props, [], { name }),
  embed: (props: Record<string, any> = {}) => nodeFrom("embed", props),
  canvas: (props: Record<string, any> = {}) => nodeFrom("canvas", props),
  collapsible: (props: Record<string, any> = {}, children: any[] = []) => nodeFrom("collapsible", props, children),
  virtualList: (props: Record<string, any> = {}) => {
    const items: TestNode[] = []
    for (let i = 0; i < (props.count ?? 0); i++) items.push(props.renderRow(i))
    return nodeFrom("virtualList", props, items)
  },
}

const runtimeGlobal = globalThis as Record<string, any>
runtimeGlobal.__redditUiStub = uiStub
if (runtimeGlobal.Bun?.plugin) {
  runtimeGlobal.Bun.plugin({
    name: "reddit-panel-test-stubs",
    setup(build: any) {
      build.onResolve({ filter: /^@(?:opencode|rune)\// }, (args: any) => ({ path: args.path, namespace: "reddit-test-stub" }))
      build.onLoad({ filter: /.*/, namespace: "reddit-test-stub" }, (args: any) => ({
        contents: args.path === "@opencode/plugin"
          ? "export default { defineWindow: (fn) => fn };"
          : "export default globalThis.__redditUiStub;",
        loader: "js",
      }))
    },
  })
}

const bunTestModule = "bun:test"
const nodeFsModule = "node:fs"
const nodePathModule = "node:path"
const nodeUrlModule = "node:url"

const { describe, expect, mock, test } = await import(bunTestModule)
const fs = await import(nodeFsModule)
const pathMod = await import(nodePathModule)
const urlMod = await import(nodeUrlModule)

mock.module("@opencode/plugin", () => ({
  default: { defineWindow: (fn: any) => fn },
}))
mock.module("@opencode/ui", () => ({
  default: uiStub,
}))

const currentDir = pathMod.dirname(urlMod.fileURLToPath((import.meta as Record<string, any>).url))
const redditDir = pathMod.resolve(currentDir, "..")
const linkedInDir = pathMod.resolve(redditDir, "../smore-linkedin")

function makeSignal() {
  const listeners = new Set<(...args: any[]) => void>()
  let version = 0
  return {
    Version: () => version,
    Connect(fn: (...args: any[]) => void) {
      listeners.add(fn)
      return { Connected: true, Disconnect: () => listeners.delete(fn) }
    },
    Once(fn: (...args: any[]) => void) {
      const wrap = (...args: any[]) => {
        listeners.delete(wrap)
        fn(...args)
      }
      listeners.add(wrap)
      return { Connected: true, Disconnect: () => listeners.delete(wrap) }
    },
    Fire(...args: any[]) {
      version++
      for (const fn of [...listeners]) fn(...args)
    },
  }
}

function makeEditor(initial = "") {
  let content = initial
  let version = 0
  let focused = false
  const Changed = makeSignal()
  const KeyPressed = makeSignal()
  const Submitted = makeSignal()
  const FocusChanged = makeSignal()
  return {
    Text: () => content,
    SetText(next: string) {
      content = String(next)
      version++
      Changed.Fire(content)
    },
    Insert(chunk: string) {
      content += chunk
      version++
      Changed.Fire(content)
    },
    Version: () => version,
    Focus() { focused = true; FocusChanged.Fire(true) },
    Blur() { focused = false; FocusChanged.Fire(false) },
    Focused: () => focused,
    SelectAll() {},
    Changed,
    KeyPressed,
    Submitted,
    FocusChanged,
  }
}

function walk(root: TestNode | null | undefined, visit: (node: TestNode) => void) {
  if (!root) return
  visit(root)
  for (const child of root.children ?? []) walk(child, visit)
}

function findAll(root: TestNode | null | undefined, pred: (node: TestNode) => boolean): TestNode[] {
  const found: TestNode[] = []
  walk(root, node => { if (pred(node)) found.push(node) })
  return found
}

function findOne(root: TestNode | null | undefined, pred: (node: TestNode) => boolean): TestNode | undefined {
  return findAll(root, pred)[0]
}

function allTexts(root: TestNode | null | undefined): string[] {
  return findAll(root, node => node.kind === "text" && typeof node.text === "string").map(node => node.text!)
}

const initModule = await import("../init")
const mountWindow = initModule.default as unknown as (ctx: any) => void

interface HarnessOptions {
  signedIn?: boolean
  standalone?: boolean
  initialRouted?: any
  savedOAuth?: Record<string, any>
  embedsAvailable?: boolean
  workspaceId?: string
  workspaceName?: string
  profile?: string
  connections?: any[]
  holdTrends?: boolean
  explicitRelayConnected?: boolean
}

function createHarness(opts: HarnessOptions = {}) {
  let nowMs = 1_767_225_600_000
  const OriginalDate = globalThis.Date
  class ControlledDate extends OriginalDate {
    constructor(...args: any[]) {
      if (args.length === 0) super(nowMs)
      else super(...(args as [any]))
    }
    static override now() {
      return nowMs
    }
  }
  runtimeGlobal.Date = ControlledDate

  let holdTrends = opts.holdTrends ?? false
  let holdQueue = false
  let queueHoldGate: (() => void) | undefined

  runtimeGlobal.task = {
    spawn: (fn: () => any) => Promise.resolve().then(fn),
    defer: (fn: () => any) => Promise.resolve().then(fn),
    wait: () => (holdTrends || heldRpcNames.size > 0
      ? new Promise<void>(resolve => runtimeGlobal.setTimeout(resolve, 5))
      : Promise.resolve()),
    delay(seconds: number, fn: () => void) {
      const entry = { id: nextTimerId++, afterMs: seconds * 1000, atMs: nowMs + seconds * 1000, fn, cancelled: false }
      timers.push(entry)
      return { cancel() { entry.cancelled = true } }
    },
    cancel(handle?: { cancel?: () => void }) {
      handle?.cancel?.()
    },
  }

  const timers: { id: number; afterMs: number; atMs: number; fn: () => void; cancelled: boolean }[] = []
  let nextTimerId = 1
  const files = new Map<string, string>()
  const quotes: any[] = []
  const externalUrls: string[] = []
  const dialogSelectCalls: any[] = []
  const rpcCalls: { name: string; args: any; key?: string }[] = []
  const embedsCreated: any[] = []
  const postedEmbedMessages: any[] = []
  let openAccountCalls = 0
  let loopbackCalls = 0
  let httpCalls = 0

  let workspaceId = opts.workspaceId ?? "01234567-89ab-4def-8123-456789abcdef"
  let workspaceName = opts.workspaceName ?? "Camp Staging"
  let profile = opts.profile ?? "profile-rufus"
  let signedIn = opts.signedIn ?? true
  let smoreGeneration = 1
  let connections = opts.connections ?? [
    { connection_id: "conn_1", username: "u/garden_pro", status: "connected", can_send: true, karma: { total: 420 }, account_age_days: 365 },
    { connection_id: "conn_2", username: "u/trail_scout", status: "connected", can_send: true, karma: { total: 120 }, account_age_days: 90 },
  ]

  let watchingData = {
    schema_version: 1,
    limit: 10,
    view: "full",
    subreddits: [
      { name: "gardening", key: "gardening", stage: "ready", status: "breaking", eta_seconds: null, delayed: false },
      { name: "composting", key: "composting", stage: "ready", status: "building", eta_seconds: null, delayed: false },
    ],
  }
  let signalTerm = "Soil moisture sensors"
  let trendHoldGate: (() => void) | undefined

  let routed: any = "initialRouted" in opts
    ? opts.initialRouted
    : { id: "ses_camp_team_abc123_rufus", serverId: "local", directory: "/camp/Rufus", agent: "camp-team-abc123-rufus" }
  let panelVisible = true
  let relaySession: string | null = null
  let relayConnectedState = true
  const relayQueue = new Map<string, any>()
  const secretsStore = new Map<string, string>()
  if (opts.savedOAuth) secretsStore.set(`smore.oauth.${blueprint.id}`, JSON.stringify(opts.savedOAuth))
  const promptQueue: (string | null)[] = []
  let customResponder: ((name: string, args: any, fallback: () => any) => any) | undefined
  const heldRpcNames = new Set<string>()
  let rpcHoldGates: (() => void)[] = []

  const campChanged = makeSignal()
  const rosterChanged = makeSignal()
  const rufusChanged = makeSignal()
  const routedChanged = makeSignal()
  const serverConnected = makeSignal()
  const embedChanged = makeSignal()
  const embedMessage = makeSignal()
  const disposing = makeSignal()

  const providedContracts = new Map<string, any>()
  const registeredTeammates = new Map<string, any>()
  let panelSpec: any
  const slots = new Map<string, any>()
  const commands = new Map<string, any>()

  const allToolSchemas = blueprint.requiredTools.map(name => ({
    name,
    inputSchema: { type: "object", properties: {} },
  }))

  const pendingRpcResults = new Map<string, string>()
  let rpcSeq = 0

  function buildToolResponse(name: string, args: any) {
    if (name === "smore_list_reddit_connections") {
      return { connections }
    }
    if (name === "smore_get_watching") {
      return watchingData
    }
    if (name === "smore_get_signals") {
      return {
        schema_version: 1,
        summary: {
          sub: args.subreddit,
          built_at: "2026-12-31T12:00:00Z",
          terms: [
            { sub: args.subreddit, term: signalTerm, status: "Breaking", last_24h: 14, context: "Growers comparing probes", examples: [{ title_untrusted: "Best sensor for raised beds?" }] },
          ],
        },
      }
    }
    if (name === "smore_get_pain_points") {
      return {
        schema_version: 1,
        pain_points: [
          { subreddit: args.subreddit, label: "Sensor battery drain", trend: "rising", people: 6, then_share: 0.02, now_share: 0.08, examples: [{ title_untrusted: "Batteries die every winter" }] },
        ],
      }
    }
    if (name === "smore_get_solution_requests") {
      return {
        schema_version: 1,
        solution_requests: [
          { subreddit: args.subreddit, label: "Solar drip timer", trend: "steady", people: 3, then_share: 0.03, now_share: 0.03, examples: [] },
        ],
      }
    }
    if (name === "smore_get_top_posts") {
      return {
        schema_version: 1,
        subreddit: { name: args.subreddit, partial: false },
        as_of: "2026-12-31T12:00:00Z",
        base_rate: 0.1,
        eligible_posts: 80,
        formats: [{ group: "type", label: "Text guide", posts: 25, rate: 0.2, lift: 2.0 }],
        best_window: { label: "Morning", from: "13:00", to: "16:00", rate: 0.22, lift: 2.2 },
        top_posts: [
          { title_untrusted: "My 3-year mulch experiment", excerpt_untrusted: "Measured moisture weekly.", media: "text", posted_on: "2026-12-29", score_36h: 410, commenters_36h: 64, body_words: 140 },
        ],
        rules_untrusted: ["Be helpful and cite your setup."],
        ai_policy: { status: "no_rule_found", rule_untrusted: null },
        next: null,
      }
    }
    if (name === "smore_get_reddit_posting_context") {
      const sub = args.subreddit || "gardening"
      const postFullname = args.post_fullname || "t3_post1"
      const commentFullname = args.parent_comment_fullname || "t1_comm1"
      return {
        connection_id: args.connection_id,
        observed_at: "2026-12-31T12:05:00Z",
        metadata: { name: sub, can_submit: true, is_banned: false },
        rules: [{ short_name: "Cite setup", description: "Share zone and soil details" }],
        site_rules: [],
        flairs: [{ id: "flair_1", text: "Guide", text_editable: false, mod_only: false }],
        capabilities: {
          flair_required: false,
          link_flair_templates: [],
          post_kinds: { self: true, link: true },
          post_requirements: {},
        },
        requirements: { is_flair_required: false },
        karma_minimum: 10,
        karma_minimum_status: "stated",
        account_age_minimum_days: 7,
        account_age_minimum_status: "stated",
        thread: {
          post: {
            fullname: postFullname,
            post_fullname: postFullname,
            subreddit: sub,
            author: args.parent_comment_fullname ? "garden_pro" : "garden_pro",
            title: "Raised bed watering schedule",
            body: "Here is what worked in zone 7.",
            locked: false,
            archived: false,
            removed: false,
          },
          parent: {
            fullname: commentFullname,
            post_fullname: postFullname,
            parent_fullname: postFullname,
            subreddit: sub,
            author: "curious_grower",
            body: "Which probe depth did you use for tomatoes?",
            locked: false,
            archived: false,
            removed: false,
          },
        },
      }
    }
    if (name === "smore_get_reddit_posts_state") {
      return {
        posts: (args.ids ?? []).map((id: string) => ({
          fullname: id,
          subreddit: "gardening",
          state: "live",
          num_comments: 2,
          latest_metrics: { ok: true, read_at: "2026-12-31T12:10:00Z", upvotes: 28, upvote_ratio: 0.94, comments: 2 },
        })),
      }
    }
    if (name === "smore_get_reddit_post_metrics" || name === "smore_get_reddit_post_insights") {
      return { post_fullname: args.post_fullname, subreddit: "gardening", connection_id: "conn_1", readings: [] }
    }
    if (name === "smore_get_reddit_post_comments") {
      return {
        post_fullname: args.post_fullname,
        comments: [
          {
            comment_fullname: "t1_comm1",
            parent_fullname: args.post_fullname,
            post_fullname: args.post_fullname,
            subreddit: "gardening",
            author_untrusted: "u/alice_gardener",
            body_untrusted: "How deep did you bury the probe?",
            created_at: "2026-12-31T11:30:00Z",
            score: 5,
            permalink: "/r/gardening/comments/post1/c1",
          },
          {
            comment_fullname: "t1_comm2",
            parent_fullname: args.post_fullname,
            post_fullname: args.post_fullname,
            subreddit: "gardening",
            author_untrusted: "u/bob_compost",
            body_untrusted: "Does mulch affect the reading?",
            created_at: "2026-12-31T11:45:00Z",
            score: 3,
            permalink: "/r/gardening/comments/post1/c2",
          },
        ],
      }
    }
    if (name === "smore_search_subreddits") {
      return { results: [{ name: args.query, state: "new", stage: "ready", records30d: 120 }] }
    }
    return {}
  }

  function makeAccountBridge() {
    if (!signedIn) return null
    return {
      profile,
      workspaceId,
      workspaceName,
      generation: smoreGeneration,
      sidebarRequest(raw: string, idempotencyKey?: string) {
        const rpc = JSON.parse(raw)
        const jobId = `rpc-${++rpcSeq}`
        const finish = () => {
          if (rpc.method === "tools/list") {
            pendingRpcResults.set(jobId, JSON.stringify({
              status: 200,
              json: { jsonrpc: "2.0", id: rpc.id, result: { tools: allToolSchemas } },
            }))
            return
          }
          const toolName = rpc.params?.name
          const toolArgs = rpc.params?.arguments ?? {}
          rpcCalls.push({ name: toolName, args: toolArgs, key: idempotencyKey })
          const fallback = () => buildToolResponse(toolName, toolArgs)
          try {
            const content = customResponder ? customResponder(toolName, toolArgs, fallback) : fallback()
            pendingRpcResults.set(jobId, JSON.stringify({
              status: 200,
              json: { jsonrpc: "2.0", id: rpc.id, result: { structuredContent: content } },
            }))
          } catch {
            pendingRpcResults.set(jobId, JSON.stringify({ status: 503 }))
          }
        }
        if (rpc.params?.name && heldRpcNames.has(rpc.params.name)) {
          rpcHoldGates.push(finish)
        } else if (holdTrends && ["smore_get_watching", "smore_get_signals", "smore_get_pain_points", "smore_get_solution_requests", "smore_get_top_posts"].includes(rpc.params?.name)) {
          const prev = trendHoldGate
          trendHoldGate = () => {
            prev?.()
            finish()
          }
        } else {
          finish()
        }
        return jobId
      },
      result(jobId: string) {
        const val = pendingRpcResults.get(jobId) ?? null
        if (val !== null) pendingRpcResults.delete(jobId)
        return val
      },
    }
  }

  const services: Record<string, any> = {
    App: { PluginOptions: () => ({ campSharedLogin: !opts.standalone }) },
    Layout: {
      OpenPanel() { panelVisible = true },
      TogglePanel() { panelVisible = !panelVisible },
      PanelState: () => (panelVisible ? "visible" : "closed"),
    },
    Server: { IsLocal: () => true, IsLive: () => true, Connected: serverConnected },
    Sessions: {
      Routed: () => routed,
      RoutedChanged: routedChanged,
      Get: (id: string) => (routed && routed.id === id ? routed : null),
    },
    Contracts: {
      Provide(name: string, api: any) {
        providedContracts.set(name, api)
        return { Withdraw: () => providedContracts.delete(name) }
      },
      Use(name: string) {
        if (name === "camp.teammates") {
          return {
            Get: () => (opts.standalone ? null : {
              register(desc: any) {
                const h = `tm-${registeredTeammates.size + 1}`
                registeredTeammates.set(h, { desc, badge: 0, setup: null })
                return h
              },
              unregister(h: string) { registeredTeammates.delete(h) },
              setBadge(h: string, badge: number) {
                const row = registeredTeammates.get(h)
                if (row) row.badge = badge
              },
              setSetup(h: string, setup: any) {
                const row = registeredTeammates.get(h)
                if (row) row.setup = setup
                return true
              },
            }),
            Changed: rosterChanged,
            Generation: () => rosterChanged.Version(),
          }
        }
        if (name === "camp.smore.mcp.reddit") {
          return {
            Get: () => (opts.standalone ? null : {
              account: makeAccountBridge(),
              workspaceName,
              openAccount() { openAccountCalls++ },
            }),
            Changed: campChanged,
            Generation: () => smoreGeneration,
          }
        }
        if (name === "camp.rufus.mcp") {
          return {
            Get: () => ({
              take(id: string) {
                const req = relayQueue.get(id) ?? null
                relayQueue.delete(id)
                return req
              },
              session: () => relaySession,
              ...(opts.explicitRelayConnected ? { connected: () => Boolean(relaySession && relayConnectedState) } : {}),
            }),
            Changed: rufusChanged,
            Generation: () => rufusChanged.Version(),
          }
        }
        throw new Error(`Unexpected contract: ${name}`)
      },
    },
    Secrets: {
      Available: () => Boolean(opts.standalone),
      async GetAsync(k: string) { return secretsStore.get(k) ?? null },
      async SetAsync(k: string, v: string) { secretsStore.set(k, v); return true },
      async DeleteAsync(k: string) { secretsStore.delete(k); return true },
    },
    Http: {
      async FetchAsync(req: any) {
        httpCalls++
        if (opts.standalone && typeof req?.url === "string" && req.url.endsWith("/api/v1/mcp")) {
          const rpc = req.json
          if (rpc?.method === "tools/list") {
            return {
              ok: true,
              status: 200,
              json: { jsonrpc: "2.0", id: rpc.id, result: { tools: allToolSchemas } },
            }
          }
          const content = buildToolResponse(rpc.params?.name, rpc.params?.arguments ?? {})
          return {
            ok: true,
            status: 200,
            json: { jsonrpc: "2.0", id: rpc.id, result: { structuredContent: content } },
          }
        }
        throw new Error("unexpected http")
      },
    },
    Process: { Spawn() { loopbackCalls++; throw new Error("unexpected spawn") } },
    System: {
      RandomId: () => `id_${Math.random().toString(36).slice(2, 10)}`,
      OpenExternal(url: string) { externalUrls.push(url) },
      CopyText() {},
    },
    Dialog: {
      async SelectAsync(spec: any) {
        dialogSelectCalls.push(spec)
        return null
      },
      async PromptAsync() {
        return promptQueue.length ? promptQueue.shift()! : null
      },
      async ConfirmAsync() { return true },
    },
    Workspace: {
      async StatAsync(filePath: string) {
        if (filePath === "gui/plugin.toml") return { exists: true, isDir: false, size: 64, modified: 1 }
        return { exists: files.has(filePath), isDir: false, size: files.get(filePath)?.length ?? 0, modified: 1 }
      },
      async ReadFileAsync(filePath: string) {
        if (filePath === "gui/plugin.toml") return { text: 'id = "smore-reddit"\n' }
        if (filePath === "gui/init.ts") return { text: fs.readFileSync(pathMod.join(redditDir, "init.ts"), "utf8") }
        if (filePath.startsWith("gui/core/")) {
          const name = filePath.slice("gui/core/".length)
          const full = pathMod.join(redditDir, "core", name)
          if (fs.existsSync(full)) return { text: fs.readFileSync(full, "utf8") }
        }
        if (!files.has(filePath)) return { text: "", error: "ENOENT" }
        if (holdQueue && filePath.endsWith("-queue.json")) {
          await new Promise<void>(resolve => {
            const prev = queueHoldGate
            queueHoldGate = () => {
              prev?.()
              resolve()
            }
          })
        }
        return { text: files.get(filePath)! }
      },
      async WriteFileAsync(filePath: string, content: string) {
        files.set(filePath, String(content))
        return { ok: true }
      },
    },
    Audio: { ListInputDevicesAsync: async () => [] },
    Embeds: {
      Available: () => Boolean(opts.embedsAvailable),
      async CreateAsync(spec: any) {
        const embedId = `embed_${embedsCreated.length + 1}`
        embedsCreated.push({ id: embedId, spec })
        return embedId
      },
      State: () => ({ status: "ready" }),
      EvalAsync: async (_id: string, expr: string) => {
        if (expr.includes("regionAt")) return "button"
        return true
      },
      PostMessage(embedId: string, payload: any) {
        postedEmbedMessages.push({ embedId, payload })
        return true
      },
      Close() {},
      Changed: embedChanged,
      Message: embedMessage,
    },
    Composer: {
      Active: () => true,
      Directory: () => routed?.directory ?? "",
      Quotable: () => true,
      AttachQuote(quote: any) { quotes.push(quote) },
      AttachNote(note: any) { quotes.push(note); return true },
      Focus() {},
    },
  }

  const ctx = {
    GetService: (name: string) => services[name],
    CreateSignal: makeSignal,
    CreateEditor: makeEditor,
    AddPanel(spec: any) { panelSpec = spec },
    AddSlot(spec: any) { slots.set(spec.id, spec) },
    AddCommand(spec: any) { commands.set(spec.id, spec) },
    Disposing: disposing,
  }

  mountWindow(ctx)

  async function settle(turns = 8) {
    for (let i = 0; i < turns; i++) {
      await new Promise<void>(resolve => runtimeGlobal.setTimeout(resolve, 0))
    }
  }

  function advanceTime(ms: number) {
    nowMs += ms
    for (const timer of [...timers]) {
      if (!timer.cancelled && timer.atMs <= nowMs) {
        timer.cancelled = true
        timer.fn()
      }
    }
  }

  function renderPanel(width: number = tokens.panel.width, dark = false): TestNode {
    const view = {
      dark,
      reducedMotion: false,
      Memo: (_k: string, _v: any, build: () => any) => build(),
      Handler: (fn: any) => fn,
    }
    return panelSpec.render(view, { active: true, width, height: 760, sessionId: routed?.id })
  }

  function startRelayRequest(
    method: "tools/list" | "tools/call",
    params: Record<string, any> = {},
    targetLoc?: { directory: string; sessionId: string },
  ) {
    const peer = providedContracts.get("smore-reddit.rufus")
    expect(peer).toBeDefined()
    const reqId = `rel_${Math.random().toString(36).slice(2, 10)}`
    relayQueue.set(reqId, {
      workspaceId,
      directory: targetLoc?.directory ?? routed?.directory ?? "/camp/Rufus",
      sessionId: targetLoc?.sessionId ?? routed?.id ?? "ses_camp_team_abc123_rufus",
      method,
      params,
    })
    expect(peer.request(reqId)).toBe(true)
    return {
      async result() {
        for (let i = 0; i < 30; i++) {
          const raw = peer.take(reqId)
          if (typeof raw === "string") return JSON.parse(raw)
          await settle(2)
        }
        throw new Error(`Relay request ${reqId} did not complete`)
      },
    }
  }

  async function sendRelayRequest(
    method: "tools/list" | "tools/call",
    params: Record<string, any> = {},
    targetLoc?: { directory: string; sessionId: string },
  ) {
    return startRelayRequest(method, params, targetLoc).result()
  }

  return {
    files,
    secretsStore,
    quotes,
    externalUrls,
    dialogSelectCalls,
    rpcCalls,
    embedsCreated,
    postedEmbedMessages,
    providedContracts,
    registeredTeammates,
    commands,
    slots,
    embedMessage,
    get openAccountCalls() { return openAccountCalls },
    get loopbackCalls() { return loopbackCalls },
    get httpCalls() { return httpCalls },
    pushPrompts(...items: (string | null)[]) {
      promptQueue.push(...items)
    },
    setToolResponder(fn?: (name: string, args: any, fallback: () => any) => any) {
      customResponder = fn
    },
    holdRpc(name: string) {
      heldRpcNames.add(name)
    },
    releaseRpc(name?: string) {
      if (name) heldRpcNames.delete(name)
      else heldRpcNames.clear()
      const gates = rpcHoldGates.splice(0)
      for (const fn of gates) fn()
    },
    setSignedIn(value: boolean) {
      signedIn = value
      smoreGeneration++
      campChanged.Fire("active")
    },
    setWorkspace(nextId: string, nextName = "Second Workspace") {
      workspaceId = nextId
      workspaceName = nextName
      smoreGeneration++
      campChanged.Fire("active")
    },
    setConnections(next: any[]) {
      connections = next
    },
    setSignalTerm(next: string) {
      signalTerm = next
    },
    setHoldTrends(value: boolean) {
      holdTrends = value
    },
    releaseTrends() {
      const release = trendHoldGate
      trendHoldGate = undefined
      holdTrends = false
      release?.()
    },
    setHoldQueue(value: boolean) {
      holdQueue = value
    },
    releaseQueue() {
      const release = queueHoldGate
      queueHoldGate = undefined
      holdQueue = false
      release?.()
    },
    setRelaySession(sessionId: string | null, isConnected = true) {
      relaySession = sessionId
      relayConnectedState = isConnected
      rufusChanged.Fire("active")
    },
    setRelayConnected(isConnected: boolean) {
      relayConnectedState = isConnected
      if (isConnected) providedContracts.get("smore-reddit.rufus")?.connected?.()
      else providedContracts.get("smore-reddit.rufus")?.disconnect?.()
    },
    setRouted(next: any) {
      routed = next
      routedChanged.Fire()
    },
    settle,
    advanceTime,
    renderPanel,
    startRelayRequest,
    sendRelayRequest,
    dispose() {
      disposing.Fire("quit")
      runtimeGlobal.Date = OriginalDate
    },
  }
}

describe("Slice 1: Shared components and the sign-in page", () => {
  test("shared core files are byte-identical to smore-linkedin, surface/runtime are removed and embeds is declared", () => {
    for (const file of ["tokens.ts", "fieldGuide.ts", "signInWeb.ts", "signInApp.ts"]) {
      const redditBytes = fs.readFileSync(pathMod.join(redditDir, "core", file))
      const linkedInBytes = fs.readFileSync(pathMod.join(linkedInDir, "core", file))
      expect(redditBytes.equals(linkedInBytes)).toBe(true)
    }
    expect(fs.existsSync(pathMod.join(redditDir, "core/surface.ts"))).toBe(false)
    expect(fs.existsSync(pathMod.join(redditDir, "core/runtime.ts"))).toBe(false)
    expect(fs.existsSync(pathMod.join(redditDir, "core/visible.ts"))).toBe(true)

    const manifest = fs.readFileSync(pathMod.join(redditDir, "plugin.toml"), "utf8")
    expect(manifest).toContain('"embeds"')

    const sampleItems: Item[] = [
      { id: "1", title: "A", context: "", body: "", state: "pending", timestamp: 10, fields: {} },
      { id: "2", title: "B", context: "", body: "", state: "sent", timestamp: 30, fields: {} },
      { id: "3", title: "C", context: "", body: "", state: "skipped", timestamp: 20, fields: {} },
    ]
    expect(visible(sampleItems, "New").map(i => i.id)).toEqual(["1"])
    expect(visible(sampleItems, "Replied").map(i => i.id)).toEqual(["2"])
    expect(visible(sampleItems, "Skipped").map(i => i.id)).toEqual(["3"])
    expect(filterCounts(sampleItems)).toEqual({ New: 1, Replied: 1, Skipped: 1, All: 3 })
  })

  test("SignInWeb renders via Embeds when available and Camp sign-in opens the Camp account page without browser OAuth", async () => {
    const embedded = createHarness({ signedIn: false, embedsAvailable: true })
    try {
      await embedded.settle()
      const firstTree = embedded.renderPanel()
      expect(firstTree).toBeDefined()
      await embedded.settle()
      expect(embedded.embedsCreated.length).toBe(1)
      const secondTree = embedded.renderPanel()
      const embedNode = findOne(secondTree, n => n.kind === "embed" && n.props.key === "smoreSignIn")
      expect(embedNode).toBeDefined()
      expect(embedded.postedEmbedMessages.at(-1)?.payload.title).toBe("Sign in to S’more")
      expect(embedded.postedEmbedMessages.at(-1)?.payload.hint).toBe("Choose your S’more account in Camp")

      const version = embedded.postedEmbedMessages.at(-1)?.payload.version
      embedded.embedMessage.Fire(embedded.embedsCreated[0].id, { version, key: "signIn" })
      await embedded.settle()
      expect(embedded.openAccountCalls).toBe(1)
      expect(embedded.loopbackCalls).toBe(0)
      expect(embedded.httpCalls).toBe(0)
      expect(embedded.externalUrls).toEqual([])
    } finally {
      embedded.dispose()
    }

    const fallback = createHarness({ signedIn: false, embedsAvailable: false })
    try {
      await fallback.settle()
      const tree = fallback.renderPanel(900)
      const headingNode = findOne(tree, n => n.kind === "text" && n.text === "Sign in to S’more")
      expect(headingNode).toBeDefined()
      expect(headingNode?.props.size).toBe(30)
      expect(headingNode?.props.lineHeight).toBe(36)
      const signInBtn = findOne(tree, n => n.props.key === "signIn" && n.props.role === "button")
      expect(signInBtn).toBeDefined()
      signInBtn?.props.onPress()
      await fallback.settle()
      expect(fallback.openAccountCalls).toBe(1)
      expect(fallback.loopbackCalls).toBe(0)
      expect(fallback.httpCalls).toBe(0)
    } finally {
      fallback.dispose()
    }
  })
})

describe("Slice 2: Navigation, inline account picker, avatar rows, empty states and search", () => {
  test("renders counted tabs, inline account select without dialogs, 32px avatar + card + chevron rows, empty states and search filter", async () => {
    const h = createHarness({ signedIn: true })
    try {
      await h.settle(12)
      let tree = h.renderPanel(tokens.panel.splitWidth)

      const nav = findOne(tree, n => n.props.key === "navigation")
      expect(nav).toBeDefined()
      const tabKeys = ["tab-Trends", "tab-Posts", "tab-Threads", "tab-Settings"]
      for (const tabKey of tabKeys) {
        const tab = findOne(nav, n => n.props.key === tabKey)
        expect(tab).toBeDefined()
      }
      const heading = findOne(tree, n => n.kind === "text" && n.props.role === "heading" && n.text === "Trends")
      expect(heading?.props.size).toBe(30)
      expect(heading?.props.lineHeight).toBe(36)

      const inlineSelect = findOne(tree, n => n.kind === "select" && n.props.key === "account")
      expect(inlineSelect).toBeDefined()
      expect(inlineSelect?.props.options).toEqual([
        { value: "conn_1", label: "u/garden_pro" },
        { value: "conn_2", label: "u/trail_scout" },
      ])
      inlineSelect?.props.onChange({ value: "conn_1" })
      await h.settle(12)
      expect(h.dialogSelectCalls).toEqual([])

      const postsTab = findOne(h.renderPanel(tokens.panel.splitWidth), n => n.props.key === "tab-Posts")
      postsTab?.props.onPress()
      await h.settle()
      tree = h.renderPanel(tokens.panel.splitWidth)

      const emptyPosts = findOne(tree, n => n.props.key === "empty-posts")
      expect(emptyPosts).toBeDefined()
      expect(emptyPosts?.props.radius).toBe(tokens.radius.l)
      expect(emptyPosts?.props.pad).toBe(tokens.space.l)
      expect(allTexts(emptyPosts)).toContain("No post drafts yet")

      const threadsTab = findOne(tree, n => n.props.key === "tab-Threads")
      threadsTab?.props.onPress()
      await h.settle()
      tree = h.renderPanel(tokens.panel.splitWidth)
      const emptyThreads = findOne(tree, n => n.props.key === "empty-threads")
      expect(emptyThreads).toBeDefined()
      expect(allTexts(emptyThreads)).toContain("No comments waiting for a reply")

      h.setRelaySession("ses_camp_team_abc123_rufus")
      await h.sendRelayRequest("tools/list")
      await h.sendRelayRequest("tools/call", {
        name: "rufus_track_post",
        arguments: { connection_id: "conn_1", subreddit: "gardening", post_fullname: "t3_post1" },
      })
      tree = h.renderPanel(tokens.panel.splitWidth)
      const tickBtn = findOne(tree, n => n.kind === "button" && n.props.key === "tick")
      expect(tickBtn).toBeDefined()
      tickBtn?.props.onPress()
      await h.settle(12)

      tree = h.renderPanel(tokens.panel.splitWidth)
      const listCol = findOne(tree, n => n.props.key === "threads-list:New")
      expect(listCol?.props.w).toBe(272)

      const commentCard = findOne(tree, n => n.props.key === "selectComment:t1_comm1")
      expect(commentCard).toBeDefined()
      expect(commentCard?.props.radius).toBe(14)
      expect(commentCard?.props.pad).toBe(16)
      const avatarCircle = findOne(commentCard, n => n.kind === "col" && n.props.w === 32 && n.props.h === 32 && n.props.radius === 16)
      expect(avatarCircle).toBeDefined()
      expect(allTexts(avatarCircle)).toEqual(["AG"])
      const chevron = findOne(commentCard, n => n.kind === "icon" && n.name === "chevron-right")
      expect(chevron).toBeDefined()

      const countedFilter = findOne(tree, n => n.props.key === "filter")
      expect(allTexts(countedFilter)).toContain("2")

      const searchField = findOne(tree, n => n.kind === "field" && n.props.key === "search")
      expect(searchField).toBeDefined()
      searchField?.props.editor.SetText("bob_compost")
      tree = h.renderPanel(tokens.panel.splitWidth)
      expect(findOne(tree, n => n.props.key === "selectComment:t1_comm1")).toBeUndefined()
      expect(findOne(tree, n => n.props.key === "selectComment:t1_comm2")).toBeDefined()

      searchField?.props.editor.SetText("nonexistent_keyword_xyz")
      tree = h.renderPanel(tokens.panel.splitWidth)
      expect(allTexts(findOne(tree, n => n.props.key === "empty-threads"))).toContain("No matching comments")
      searchField?.props.editor.SetText("")
    } finally {
      h.dispose()
    }
  })
})

describe("Slice 3: Chat relay staging, jobs declaration and 15-second reconnect hold", () => {
  test("blueprint declares trend-scan and comment-check, relay stages drafts without sending, and reconnect notice holds 15s then clears", async () => {
    expect(blueprint.teammate?.jobs.map(j => j.id)).toEqual(["trend-scan", "comment-check"])

    const h = createHarness({
      signedIn: true,
      connections: [{ connection_id: "conn_1", username: "u/garden_pro", status: "connected", can_send: true }],
    })
    try {
      await h.settle(12)
      h.setRelaySession("ses_camp_team_abc123_rufus")

      const listed = await h.sendRelayRequest("tools/list")
      expect(listed.ok).toBe(true)
      const toolNames = listed.value.map((t: any) => t.name)
      expect(toolNames).toContain("smore_list_reddit_connections")
      expect(toolNames).not.toContain("smore_submit_reddit_outreach")
      expect(toolNames).not.toContain("smore_set_watching")

      const forbidden = await h.sendRelayRequest("tools/call", {
        name: "smore_submit_reddit_outreach",
        arguments: { connection_id: "conn_1", idempotency_key: "k1", rows: [] },
      })
      expect(forbidden).toEqual({ ok: false, error: "missing_scope" })

      const stagedReply = await h.sendRelayRequest("tools/call", {
        name: "rufus_stage_reply",
        arguments: {
          connection_id: "conn_1",
          subreddit: "r/gardening",
          post_fullname: "t3_post1",
          comment_fullname: "t1_comm9",
          body: "We buried ours 6 inches deep near the drip line.",
        },
      })
      expect(stagedReply).toEqual({
        ok: true,
        value: { staged: true, id: "t1_comm9", subreddit: "gardening", action: "reply" },
      })
      expect(h.rpcCalls.some(c => c.name === "smore_submit_reddit_outreach")).toBe(false)

      let tree = h.renderPanel(tokens.panel.splitWidth)
      expect(findOne(tree, n => n.props.key === "selectComment:t1_comm9")).toBeDefined()
      const replyEditorField = findOne(tree, n => n.kind === "field" && n.props.key === "reply-body:input")
      expect(replyEditorField?.props.editor.Text()).toBe("We buried ours 6 inches deep near the drip line.")

      const stagedPost = await h.sendRelayRequest("tools/call", {
        name: "rufus_stage_post",
        arguments: {
          connection_id: "conn_1",
          subreddit: "gardening",
          kind: "self",
          title: "What 30 days of moisture logging taught me",
          body: "Full notes from two raised beds.",
        },
      })
      expect(stagedPost.ok).toBe(true)
      expect(stagedPost.value.action).toBe("post")
      expect(h.rpcCalls.some(c => c.name === "smore_submit_reddit_outreach")).toBe(false)

      tree = h.renderPanel(tokens.panel.splitWidth)
      const postCard = findOne(tree, n => n.props.key === `selectPost:${stagedPost.value.id}`)
      expect(postCard).toBeDefined()
      expect(findOne(postCard, n => n.kind === "icon" && n.name === "chevron-right")).toBeDefined()

      h.setRelaySession(null)
      await h.settle(4)
      tree = h.renderPanel(tokens.panel.splitWidth)
      expect(allTexts(tree)).toContain("Reconnecting Rufus’s chat relay…")
      expect(findOne(tree, n => n.props.key === `selectPost:${stagedPost.value.id}`)).toBeDefined()

      h.advanceTime(10000)
      tree = h.renderPanel(tokens.panel.splitWidth)
      expect(allTexts(tree)).toContain("Reconnecting Rufus’s chat relay…")

      h.advanceTime(5000)
      tree = h.renderPanel(tokens.panel.splitWidth)
      expect(allTexts(tree)).not.toContain("Reconnecting Rufus’s chat relay…")
    } finally {
      h.dispose()
    }
  })
})

describe("Slice 4: Cached-data captions and in-memory trends/posts cache", () => {
  test("RedditCache isolates accounts and clears on workspace change", () => {
    const cache = RedditCache(() => 100)
    const watching = { limit: 5, partial: false, subreddits: [{ name: "gardening", stage: "ready" as const, status: "breaking" as const, eta_seconds: null, delayed: false }] }
    const feed = { subreddit: "gardening", built_at: "2026-12-31T00:00:00Z", signals: [], painPoints: [], requests: [] }
    cache.saveWatching("ws-1", "c1:alice", watching)
    cache.saveCommunity("ws-1", "c1:alice", "gardening", { feed })
    cache.savePosts("ws-1", "c1:alice", [
      { id: "post:1", title: "Saved title", body: "Body", context: "", state: "pending", timestamp: 10, fields: { action: "post", subreddit: "gardening", connectionId: "c1", sender: "alice" } },
    ])

    expect(cache.trends("ws-1", "c1:alice", "gardening")?.feed?.built_at).toBe("2026-12-31T00:00:00Z")
    expect(cache.posts("ws-1", "c1:alice")?.value.length).toBe(1)
    expect(cache.posts("ws-1", "c2:bob")).toBeUndefined()

    cache.syncWorkspace("ws-2")
    expect(cache.trends("ws-1", "c1:alice", "gardening")).toBeUndefined()
    expect(cache.posts("ws-1", "c1:alice")).toBeUndefined()
  })

  test("panel shows saved trends and posts with a saved-data caption while fresh data loads and removes the caption once fresh data arrives", async () => {
    const h = createHarness({
      signedIn: true,
      connections: [{ connection_id: "conn_1", username: "u/garden_pro", status: "connected", can_send: true }],
    })
    try {
      await h.settle(12)
      h.setRelaySession("ses_camp_team_abc123_rufus")
      await h.sendRelayRequest("tools/list")
      await h.sendRelayRequest("tools/call", {
        name: "rufus_stage_post",
        arguments: {
          connection_id: "conn_1",
          subreddit: "gardening",
          kind: "self",
          title: "Saved spring planting post",
          body: "Initial post body",
        },
      })

      let tree = h.renderPanel(tokens.panel.width)
      const trendsNav = findOne(tree, n => n.props.key === "tab-Trends")
      trendsNav?.props.onPress()
      tree = h.renderPanel(tokens.panel.width)
      expect(allTexts(tree)).toContain("Soil moisture sensors")
      expect(allTexts(tree).some(t => t.includes("Showing saved data"))).toBe(false)

      h.setSignalTerm("Winter greenhouse heating")
      h.setRelaySession(null)
      await h.settle(2)
      h.setHoldTrends(true)
      h.setHoldQueue(true)
      h.setRouted({ id: "ses_other", serverId: "local", directory: "/camp/Other" })
      await h.settle(2)
      h.setRouted({ id: "ses_camp_team_abc123_rufus", serverId: "local", directory: "/camp/Rufus", agent: "camp-team-abc123-rufus" })
      await h.settle(3)

      tree = h.renderPanel(tokens.panel.width)
      expect(allTexts(tree)).toContain("Soil moisture sensors")
      expect(allTexts(tree).some(t => t.includes("Showing saved data"))).toBe(true)

      h.releaseTrends()
      await new Promise<void>(resolve => runtimeGlobal.setTimeout(resolve, 15))
      await h.settle(10)
      tree = h.renderPanel(tokens.panel.width)
      expect(allTexts(tree)).toContain("Winter greenhouse heating")
      expect(allTexts(tree)).not.toContain("Soil moisture sensors")
      expect(allTexts(tree).some(t => t.includes("Showing saved data"))).toBe(false)

      h.releaseQueue()
      await h.settle(10)

      h.setHoldQueue(true)
      h.setRouted({ id: "ses_other", serverId: "local", directory: "/camp/Other" })
      await h.settle(2)
      h.setRouted({ id: "ses_camp_team_abc123_rufus", serverId: "local", directory: "/camp/Rufus", agent: "camp-team-abc123-rufus" })
      await h.settle(3)

      const postsNavWhileCached = findOne(h.renderPanel(tokens.panel.width), n => n.props.key === "tab-Posts")
      expect(postsNavWhileCached).toBeDefined()
      postsNavWhileCached?.props.onPress()
      tree = h.renderPanel(tokens.panel.width)
      expect(allTexts(tree)).toContain("Saved spring planting post")
      expect(allTexts(tree).some(t => t.includes("Showing saved data"))).toBe(true)

      h.releaseQueue()
      await h.settle(10)

      tree = h.renderPanel(tokens.panel.width)
      expect(allTexts(tree)).toContain("Saved spring planting post")
      expect(allTexts(tree).some(t => t.includes("Showing saved data"))).toBe(false)

      h.setHoldTrends(true)
      h.setWorkspace("fedcba98-7654-4321-8123-abcdef012345", "Another Workspace")
      await h.settle(3)
      tree = h.renderPanel(tokens.panel.width)
      expect(allTexts(tree)).not.toContain("Winter greenhouse heating")
      h.releaseTrends()
    } finally {
      h.dispose()
    }
  })
})

describe("Slice 5: Debug toolbar and Comment quote attachment", () => {
  test("Debug opens the inspector toolbar and Debug -> Comment attaches an unsent quote to the current chat", async () => {
    const h = createHarness({
      signedIn: true,
      connections: [{ connection_id: "conn_1", username: "u/garden_pro", status: "connected", can_send: true }],
    })
    try {
      await h.settle(12)
      let tree = h.renderPanel(tokens.panel.splitWidth)

      const debugToggle = findOne(tree, n => n.props.key === "debug" && n.props.label === "Debug")
      expect(debugToggle).toBeDefined()
      debugToggle?.props.onPress()

      tree = h.renderPanel(tokens.panel.splitWidth)
      const toolbar = findOne(tree, n => n.props.key === "sim-toolbar")
      expect(toolbar).toBeDefined()
      const commentBtn = findOne(toolbar, n => n.kind === "button" && n.props.key === "comment")
      expect(commentBtn).toBeDefined()
      commentBtn?.props.onPress()

      tree = h.renderPanel(tokens.panel.splitWidth)
      const commentBarNode = findOne(tree, n => n.props.key === "comment-bar")
      expect(commentBarNode).toBeDefined()
      const surfaceCanvas = findOne(tree, n => n.kind === "canvas" && n.props.key === "comment-surface")
      expect(surfaceCanvas).toBeDefined()

      const refreshPick = findOne(tree, n => n.kind === "button" && n.props.key === "refresh")
      refreshPick?.props.onPress()
      await h.settle(4)

      tree = h.renderPanel(tokens.panel.splitWidth)
      const commentField = findOne(tree, n => n.kind === "field" && n.props.key === "comment-text")
      expect(commentField).toBeDefined()
      commentField?.props.editor.SetText("Check spacing on the header controls")

      tree = h.renderPanel(tokens.panel.splitWidth)
      const attachBtn = findOne(tree, n => n.kind === "button" && n.props.key === "add-comment")
      expect(attachBtn?.props.disabled).toBe(false)
      attachBtn?.props.onPress()
      await h.settle(6)

      expect(h.quotes.length).toBe(1)
      expect(h.quotes[0].source).toBe("Plugin · smore-reddit · main · gui/init.ts · Trends")
      expect(h.quotes[0].label).toBe("Refresh")
      expect(h.quotes[0].text).toMatch(/Refresh · gui\/init\.ts:\d+/)
      expect(h.quotes[0].text).toContain("Check spacing on the header controls")
      expect(h.quotes[0].focus).toBe(true)
    } finally {
      h.dispose()
    }
  })

  test("Debug -> Comment resolves exact source line numbers across Settings, post rows, comment rows and action buttons", async () => {
    const h = createHarness({
      signedIn: true,
      connections: [{ connection_id: "conn_1", username: "u/garden_pro", status: "connected", can_send: true }],
    })
    try {
      await h.settle(12)
      h.setRelaySession("ses_camp_team_abc123_rufus")
      await h.sendRelayRequest("tools/list")
      const stagedPost = await h.sendRelayRequest("tools/call", {
        name: "rufus_stage_post",
        arguments: { connection_id: "conn_1", subreddit: "gardening", kind: "self", title: "Debug post", body: "Post body" },
      })
      await h.sendRelayRequest("tools/call", {
        name: "rufus_stage_reply",
        arguments: { connection_id: "conn_1", subreddit: "gardening", post_fullname: "t3_post1", comment_fullname: "t1_comm9", body: "Reply body" },
      })

      const attachQuoteOn = async (
        tabKey: string,
        pickNode?: (tree: TestNode) => TestNode | undefined,
      ) => {
        const nav = findOne(h.renderPanel(tokens.panel.splitWidth), n => n.props.key === tabKey)
        nav?.props.onPress()
        await h.settle(4)

        let tree = h.renderPanel(tokens.panel.splitWidth)
        const debugToggle = findOne(tree, n => n.props.key === "debug" && n.props.label === "Debug")
        debugToggle?.props.onPress()
        tree = h.renderPanel(tokens.panel.splitWidth)
        findOne(tree, n => n.kind === "button" && n.props.key === "comment")?.props.onPress()

        tree = h.renderPanel(tokens.panel.splitWidth)
        if (pickNode) {
          const target = pickNode(tree)
          expect(target).toBeDefined()
          target?.props.onPress()
          await h.settle(4)
          tree = h.renderPanel(tokens.panel.splitWidth)
        }
        findOne(tree, n => n.kind === "field" && n.props.key === "comment-text")?.props.editor.SetText("Inspect target")
        tree = h.renderPanel(tokens.panel.splitWidth)
        findOne(tree, n => n.kind === "button" && n.props.key === "add-comment")?.props.onPress()
        await h.settle(6)

        const hideBtn = findOne(h.renderPanel(tokens.panel.splitWidth), n => n.kind === "button" && n.props.key === "debug")
        hideBtn?.props.onPress()
        return h.quotes.at(-1)
      }

      const settingsQuote = await attachQuoteOn("tab-Settings")
      expect(settingsQuote.source).toBe("Plugin · smore-reddit · main · gui/init.ts · Settings")
      expect(settingsQuote.text).toMatch(/\ngui\/init\.ts:\d+$/)

      const postRowQuote = await attachQuoteOn("tab-Posts", tree =>
        findOne(tree, n => n.props.key === `selectPost-row:${stagedPost.value.id}`))
      expect(postRowQuote.label).toBe("Post row")
      expect(postRowQuote.text).toMatch(/Post row · gui\/init\.ts:\d+$/)

      const commentRowQuote = await attachQuoteOn("tab-Threads", tree =>
        findOne(tree, n => n.props.key === "selectComment-row:t1_comm9"))
      expect(commentRowQuote.label).toBe("Comment row")
      expect(commentRowQuote.text).toMatch(/Comment row · gui\/init\.ts:\d+$/)

      const actionBtnQuote = await attachQuoteOn("tab-Trends", tree =>
        findOne(tree, n => n.kind === "button" && n.props.key === "loadWatched"))
      expect(actionBtnQuote.label).toBe("Load watched")
      expect(actionBtnQuote.text).toMatch(/Load watched · gui\/init\.ts:\d+$/)
    } finally {
      h.dispose()
    }
  })
})

describe("Regression coverage: caching, storage recovery, split editors, relay safety and standalone OAuth", () => {
  test("switching accounts inline refreshes trends and clears saved-data caption, and browsing an uncached subreddit clears cachedTrends", async () => {
    const h = createHarness({ signedIn: true })
    try {
      await h.settle(12)
      let tree = h.renderPanel(tokens.panel.splitWidth)
      const select = findOne(tree, n => n.kind === "select" && n.props.key === "account")
      select?.props.onChange({ value: "conn_1" })
      await h.settle(12)

      tree = h.renderPanel(tokens.panel.splitWidth)
      expect(allTexts(tree)).toContain("Soil moisture sensors")
      expect(allTexts(tree).some(t => t.includes("Showing saved data"))).toBe(false)

      h.setSignalTerm("Raised bed trellis ideas")
      h.setHoldTrends(true)
      findOne(h.renderPanel(tokens.panel.splitWidth), n => n.kind === "select" && n.props.key === "account")?.props.onChange({ value: "conn_2" })
      await h.settle(6)

      tree = h.renderPanel(tokens.panel.splitWidth)
      expect(allTexts(tree).some(t => t.includes("Showing saved data"))).toBe(true)

      h.releaseTrends()
      await new Promise<void>(resolve => runtimeGlobal.setTimeout(resolve, 15))
      await h.settle(12)

      tree = h.renderPanel(tokens.panel.splitWidth)
      expect(allTexts(tree)).toContain("Raised bed trellis ideas")
      expect(allTexts(tree).some(t => t.includes("Showing saved data"))).toBe(false)

      h.setHoldTrends(true)
      findOne(tree, n => n.kind === "button" && n.props.key === "refreshCommunity")?.props.onPress()
      await h.settle(3)
      h.setToolResponder((name, _args, fallback) => {
        if (name === "smore_get_signals" || name === "smore_get_pain_points" || name === "smore_get_solution_requests" || name === "smore_get_top_posts") {
          throw new Error("offline")
        }
        return fallback()
      })
      h.releaseTrends()
      await new Promise<void>(resolve => runtimeGlobal.setTimeout(resolve, 15))
      await h.settle(10)

      h.setToolResponder(undefined)
      h.setHoldTrends(true)
      tree = h.renderPanel(tokens.panel.splitWidth)
      const compostingBtn = findOne(tree, n => n.kind === "button" && n.props.key === "sub:composting")
      expect(compostingBtn).toBeDefined()
      compostingBtn?.props.onPress()
      await h.settle(3)

      tree = h.renderPanel(tokens.panel.splitWidth)
      expect(allTexts(tree).some(t => t.includes("Showing saved data"))).toBe(false)

      h.releaseTrends()
      await new Promise<void>(resolve => runtimeGlobal.setTimeout(resolve, 15))
      await h.settle(10)
    } finally {
      h.dispose()
    }
  })

  test("voice or ledger validation errors enter failed state without overwriting saved drafts and keep Reload working", async () => {
    const h = createHarness({
      signedIn: true,
      connections: [{ connection_id: "conn_1", username: "u/garden_pro", status: "connected", can_send: true }],
    })
    try {
      await h.settle(12)
      h.setRelaySession("ses_camp_team_abc123_rufus")
      await h.sendRelayRequest("tools/list")
      await h.sendRelayRequest("tools/call", {
        name: "rufus_stage_post",
        arguments: { connection_id: "conn_1", subreddit: "gardening", kind: "self", title: "Precious saved draft", body: "Do not lose me" },
      })

      const queueSnapshot = h.files.get(".opencode/smore-reddit-queue.json")
      expect(queueSnapshot).toContain("Precious saved draft")
      const parsedQueue = JSON.parse(queueSnapshot!)
      const accountScopeKey = Object.keys(parsedQueue.sessions)[0]

      h.files.set(".opencode/smore-reddit-voice.json", JSON.stringify({
        version: 1,
        sessions: {
          [accountScopeKey]: [{ key: "unmatched_key", body: "tampered sample" }],
        },
      }))

      h.setRelaySession(null)
      h.setRouted({ id: "ses_other", serverId: "local", directory: "/camp/Other" })
      await h.settle(2)
      h.setRouted({ id: "ses_camp_team_abc123_rufus", serverId: "local", directory: "/camp/Rufus", agent: "camp-team-abc123-rufus" })
      await h.settle(12)

      let tree = h.renderPanel(tokens.panel.splitWidth)
      expect(allTexts(tree)).toContain("Couldn’t save or verify your local data. Copy any unsaved text, then reload.")
      expect(h.files.get(".opencode/smore-reddit-queue.json")).toBe(queueSnapshot)

      const reloadBtn = findOne(tree, n => n.kind === "button" && n.props.key === "reloadPanel")
      expect(reloadBtn).toBeDefined()
      expect(reloadBtn?.props.disabled).toBe(false)

      h.files.delete(".opencode/smore-reddit-voice.json")
      reloadBtn?.props.onPress()
      await h.settle(12)

      const postsNav = findOne(h.renderPanel(tokens.panel.splitWidth), n => n.props.key === "tab-Posts")
      postsNav?.props.onPress()
      await h.settle(4)
      tree = h.renderPanel(tokens.panel.splitWidth)
      expect(allTexts(tree)).toContain("Precious saved draft")
      expect(allTexts(tree)).not.toContain("Couldn’t save or verify your local data. Copy any unsaved text, then reload.")
    } finally {
      h.dispose()
    }
  })

  test("split-view Posts auto-selects the first draft, populates editors and saves edits when selected was unset", async () => {
    const h = createHarness({
      signedIn: true,
      connections: [{ connection_id: "conn_1", username: "u/garden_pro", status: "connected", can_send: true }],
    })
    try {
      await h.settle(12)
      h.setRelaySession("ses_camp_team_abc123_rufus")
      await h.sendRelayRequest("tools/list")
      await h.sendRelayRequest("tools/call", {
        name: "rufus_stage_post",
        arguments: {
          connection_id: "conn_1",
          subreddit: "gardening",
          kind: "self",
          title: "Initial split title",
          body: "Initial split body",
          prompt: "Compost warmth",
        },
      })

      findOne(h.renderPanel(tokens.panel.splitWidth), n => n.props.key === "tab-Trends")?.props.onPress()
      await h.settle(2)
      findOne(h.renderPanel(tokens.panel.splitWidth), n => n.props.key === "tab-Posts")?.props.onPress()
      await h.settle(2)

      const tree = h.renderPanel(tokens.panel.splitWidth)
      const headlineField = findOne(tree, n => n.kind === "field" && n.props.key === "headline:input")
      const bodyField = findOne(tree, n => n.kind === "field" && n.props.key === "body:input")
      const promptField = findOne(tree, n => n.kind === "field" && n.props.key === "prompt:input")
      expect(headlineField?.props.editor.Text()).toBe("Initial split title")
      expect(bodyField?.props.editor.Text()).toBe("Initial split body")
      expect(promptField?.props.editor.Text()).toBe("Compost warmth")

      headlineField?.props.editor.SetText("Updated split title")
      promptField?.props.editor.SetText("Updated Ember topic")
      await h.settle(8)

      const savedQueue = h.files.get(".opencode/smore-reddit-queue.json") ?? ""
      expect(savedQueue).toContain("Updated split title")
      expect(savedQueue).toContain("Updated Ember topic")
    } finally {
      h.dispose()
    }
  })

  test("relay works while another session or no session is routed, guards mid-call account switches, validates thread subreddits and prevents duplicate IDs", async () => {
    const h = createHarness({ signedIn: true })
    const rufusLoc = { directory: "/camp/Rufus", sessionId: "ses_camp_team_abc123_rufus" }
    try {
      await h.settle(12)
      findOne(h.renderPanel(tokens.panel.splitWidth), n => n.kind === "select" && n.props.key === "account")?.props.onChange({ value: "conn_1" })
      await h.settle(12)

      h.setRelaySession(rufusLoc.sessionId)
      expect((await h.sendRelayRequest("tools/list", {}, rufusLoc)).ok).toBe(true)

      h.setRouted({ id: "ses_leader", serverId: "local", directory: "/camp/Leader" })
      await h.settle(4)

      const crossSessionPost = await h.sendRelayRequest("tools/call", {
        name: "rufus_stage_post",
        arguments: { connection_id: "conn_1", subreddit: "gardening", kind: "self", title: "Background routine draft", body: "Staged from routine" },
      }, rufusLoc)
      expect(crossSessionPost.ok).toBe(true)

      h.setRouted(null)
      await h.settle(4)
      const unroutedTrack = await h.sendRelayRequest("tools/call", {
        name: "rufus_track_post",
        arguments: { connection_id: "conn_1", subreddit: "gardening", post_fullname: "t3_post1" },
      }, rufusLoc)
      expect(unroutedTrack).toEqual({ ok: true, value: { tracked: true, post_fullname: "t3_post1" } })

      h.setRouted({ id: rufusLoc.sessionId, serverId: "local", directory: rufusLoc.directory, agent: "camp-team-abc123-rufus" })
      await h.settle(4)

      h.setToolResponder((name, args, fallback) => {
        const res = fallback()
        if (name === "smore_get_reddit_posting_context" && args.parent_comment_fullname === "t1_badsub") {
          res.thread.parent.subreddit = "other_sub"
        }
        return res
      })
      const badSub = await h.sendRelayRequest("tools/call", {
        name: "rufus_stage_reply",
        arguments: { connection_id: "conn_1", subreddit: "gardening", post_fullname: "t3_post1", comment_fullname: "t1_badsub", body: "Test" },
      }, rufusLoc)
      expect(badSub).toEqual({ ok: false, error: "invalid_request" })
      h.setToolResponder(undefined)

      h.holdRpc("smore_get_reddit_posting_context")
      const concurrentReplyA = h.startRelayRequest("tools/call", {
        name: "rufus_stage_reply",
        arguments: { connection_id: "conn_1", subreddit: "gardening", post_fullname: "t3_post1", comment_fullname: "t1_dup1", body: "First draft" },
      }, rufusLoc)
      const concurrentReplyB = h.startRelayRequest("tools/call", {
        name: "rufus_stage_reply",
        arguments: { connection_id: "conn_1", subreddit: "gardening", post_fullname: "t3_post1", comment_fullname: "t1_dup1", body: "Second draft" },
      }, rufusLoc)
      await h.settle(4)
      h.releaseRpc("smore_get_reddit_posting_context")
      const [resA, resB] = await Promise.all([concurrentReplyA.result(), concurrentReplyB.result()])
      expect(resA.ok).toBe(true)
      expect(resB.ok).toBe(true)

      const treeAfterDup = h.renderPanel(tokens.panel.splitWidth)
      expect(allTexts(treeAfterDup)).not.toContain("Couldn’t save or verify your local data. Copy any unsaved text, then reload.")

      h.holdRpc("smore_get_reddit_posting_context")
      const switchedReply = h.startRelayRequest("tools/call", {
        name: "rufus_stage_reply",
        arguments: { connection_id: "conn_1", subreddit: "gardening", post_fullname: "t3_post1", comment_fullname: "t1_switch1", body: "Wrong account target" },
      }, rufusLoc)
      await h.settle(4)
      findOne(h.renderPanel(tokens.panel.splitWidth), n => n.kind === "select" && n.props.key === "account")?.props.onChange({ value: "conn_2" })
      await h.settle(12)
      h.releaseRpc("smore_get_reddit_posting_context")
      expect(await switchedReply.result()).toEqual({ ok: false, error: "connection_required" })
    } finally {
      h.dispose()
    }
  })

  test("reconnect notice does not clear prematurely during tools/list or flash across failed rebuild retries", async () => {
    const h = createHarness({
      signedIn: true,
      explicitRelayConnected: true,
      connections: [{ connection_id: "conn_1", username: "u/garden_pro", status: "connected", can_send: true }],
    })
    try {
      await h.settle(12)
      h.setRelaySession("ses_camp_team_abc123_rufus", false)
      expect((await h.sendRelayRequest("tools/list")).ok).toBe(true)
      h.setRelayConnected(true)
      await h.settle(2)

      h.setRelaySession(null, false)
      await h.settle(4)
      expect(allTexts(h.renderPanel(tokens.panel.splitWidth))).toContain("Reconnecting Rufus’s chat relay…")

      h.advanceTime(2000)
      h.setRelaySession("ses_camp_team_abc123_rufus", false)
      expect((await h.sendRelayRequest("tools/list")).ok).toBe(true)
      expect(allTexts(h.renderPanel(tokens.panel.splitWidth))).toContain("Reconnecting Rufus’s chat relay…")

      h.setRelaySession(null, false)
      h.setRelayConnected(false)
      await h.settle(4)
      expect(allTexts(h.renderPanel(tokens.panel.splitWidth))).toContain("Reconnecting Rufus’s chat relay…")

      h.advanceTime(13000)
      expect(allTexts(h.renderPanel(tokens.panel.splitWidth))).not.toContain("Reconnecting Rufus’s chat relay…")

      h.setRelaySession("ses_camp_team_abc123_rufus", false)
      expect((await h.sendRelayRequest("tools/list")).ok).toBe(true)
      h.setRelaySession(null, false)
      h.setRelayConnected(false)
      await h.settle(4)
      expect(allTexts(h.renderPanel(tokens.panel.splitWidth))).not.toContain("Reconnecting Rufus’s chat relay…")

      h.setRelaySession("ses_camp_team_abc123_rufus", true)
      h.setRelayConnected(true)
      await h.settle(2)
      h.setRelaySession(null, false)
      await h.settle(4)
      expect(allTexts(h.renderPanel(tokens.panel.splitWidth))).toContain("Reconnecting Rufus’s chat relay…")
      h.setRelaySession("ses_camp_team_abc123_rufus", true)
      h.setRelayConnected(true)
      await h.settle(2)
      expect(allTexts(h.renderPanel(tokens.panel.splitWidth))).not.toContain("Reconnecting Rufus’s chat relay…")
    } finally {
      h.dispose()
    }
  })

  test("standalone OAuth Enter workspace ID succeeds even when no session is routed", async () => {
    const wsId = "01234567-89ab-4def-8123-456789abcdef"
    const h = createHarness({
      standalone: true,
      initialRouted: null,
      embedsAvailable: false,
      savedOAuth: {
        resource: "https://app.makesmores.com/api/v1/mcp",
        client: "client_test_123",
        access: "access_token_test_123",
        refresh: "refresh_token_test_123",
        scopes: blueprint.scopes,
        workspace: "",
      },
    })
    try {
      await h.settle(10)
      let tree = h.renderPanel(900)
      expect(allTexts(tree)).toContain("Choose your workspace")

      const chooseBtn = findOne(tree, n => n.props.key === "choose" && n.props.role === "button")
      expect(chooseBtn).toBeDefined()
      h.pushPrompts(wsId)
      chooseBtn?.props.onPress()
      await h.settle(12)

      const savedRaw = h.secretsStore.get(`smore.oauth.${blueprint.id}`)
      expect(savedRaw).toBeDefined()
      expect(JSON.parse(savedRaw!).workspace).toBe(wsId)

      tree = h.renderPanel(900)
      expect(allTexts(tree)).toContain("Open a local session to use Rufus.")
    } finally {
      h.dispose()
    }
  })
})

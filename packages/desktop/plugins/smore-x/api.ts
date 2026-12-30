import type { ConnectedSender } from "./types"

const issuer = "https://app.makesmores.com"
const secret = "oauth.pair.v1"
const scopes = {
  mcp: "x:signals:read",
  x: "outreach:read outreach:send x:inbox:read reddit:posts:read reddit:posts:write",
}
type Audience = keyof typeof scopes
const resource = (audience: Audience) => `${issuer}/api/v1/${audience}`
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const receiptKey = /^key:[1-9]\d{0,29}:[a-zA-Z0-9_.:-]{8,128}$/
const signInAgain = "Sign in to S’more again."
const unavailable = "S’more couldn’t complete the request."
const submitPath = "/api/v1/x/outreach?action=submit"
const reviews = "/api/connect/x-replies"

export class SubmitRejected extends Error {}

const listener = `
import base64, hashlib, http.server, json, os, re, secrets, time
from urllib.parse import parse_qs

class Callback(http.server.BaseHTTPRequestHandler):
    timeout = 3
    def log_message(self, *args): pass
    def answer(self, status, text=""):
        self.send_response(status)
        if status == 303: self.send_header("Location", "/approved")
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
        self.end_headers()
        self.wfile.write(text.encode())
    def do_GET(self):
        path, _, query = self.path.partition("?")
        if self.headers.get_all("Host") != [host]: return self.answer(404)
        if self.path == "/approved" and server.reply:
            server.returned = True
            return self.answer(200, "Approve the second request to finish signing in." if step == 0 else "Return to S’more X.")
        if path != "/callback" or server.reply is not None or len(query) > 1024:
            return self.answer(404)
        fields = parse_qs(query, keep_blank_values=True)
        if fields.get("iss") != ["${issuer}"] or fields.get("state") != [state]:
            return self.answer(400)
        if "error" in fields:
            server.reply = {}
            return self.answer(400, "Sign-in cancelled. Return to S’more X.")
        codes = fields.get("code", [])
        if len(codes) != 1 or not re.fullmatch("[A-Za-z0-9_-]{43}", codes[0]):
            return self.answer(400)
        server.reply = dict(iss=fields["iss"][0], state=state, code=codes[0])
        self.answer(303)

parent = os.getppid()
deadline = time.monotonic() + 600
def active():
    return time.monotonic() < deadline and (os.name != "posix" or (parent > 1 and os.getppid() == parent))

with http.server.HTTPServer(("127.0.0.1", 0), Callback) as server:
    server.timeout = 1
    server.handle_error = lambda *args: None
    host = "127.0.0.1:" + str(server.server_port)
    for step in range(2):
        state = secrets.token_urlsafe(32)
        verifier = secrets.token_urlsafe(32)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
        server.reply = None
        server.returned = False
        print(json.dumps(dict(port=server.server_port, state=state, challenge=challenge)), flush=True)
        while server.reply is None and active():
            server.handle_request()
        if not server.reply or not active(): break
        until = time.monotonic() + 2
        while not server.returned and time.monotonic() < until and active():
            server.handle_request()
        print(json.dumps(dict(server.reply, verifier=verifier)), flush=True)
`

function listen(ctx: WindowContext) {
  const windows = ctx.GetService("App").Platform === "windows"
  const child = ctx.GetService("Process").Spawn({
    program: windows ? "openwork-python" : "/usr/bin/python3", ...(windows ? {} : { cwd: "/" }),
    args: ["-I", "-S", "-B", "-u", "-c", listener], timeout: 610,
  })
  let buffer = "", ended = false
  let wake: (() => void) | undefined
  function end() { ended = true; wake?.() }
  child.Exited.Connect(end)
  child.Output.Connect((stream, text) => {
    if (stream !== "stdout" || ended) return
    buffer += text
    wake?.()
  })
  return {
    async next(): Promise<Record<string, unknown>> {
      while (!buffer.includes("\n")) {
        if (ended) throw new Error(signInAgain)
        await new Promise<void>(resolve => { wake = resolve })
      }
      const i = buffer.indexOf("\n")
      const line = buffer.slice(0, i)
      buffer = buffer.slice(i + 1)
      return JSON.parse(line)
    },
    close() {
      end()
      try { if (child.Running()) child.Kill() } catch {}
    },
  }
}

function form(fields: Record<string, string>) {
  return Object.entries(fields).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join("&")
}

function nonce(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value)
}

function credential(value: unknown): value is string {
  return nonce(value) && !/^(?:smd|smr)_/.test(value)
}

type Grant = {
  client: string
  resource: string
  scope: string
  binding: string
  access: string
  refresh: string
  expires: number
}
type Pair = Record<Audience, Grant> & { hint: "" }
type CampAccount = {
  profile: string
  workspaceId: string
  workspaceName?: string
  generation?: number | string
  request(rpcJSON: string, idempotencyKey?: string): string
  result(id: string): string | null
}
type CampChannel = { account: CampAccount | null; standalone?: boolean; openAccount?(): void }
type Tool = "smore_list_x_stored_connections" | "smore_lookup_x_search" | "smore_get_x_outreach" |
  "smore_draft_x_reply" | "smore_get_draft"
type StillValid = () => boolean | Promise<boolean>
type ReplyDraft = {
  idempotency_key: string
  platform: "x"
  type: "reply"
  model: string
  count: number
  thread: { from: string; body: string }[]
  goal: string
  facts: string[]
  sender_user_id?: string
  learning_threshold?: number
}

function validate(grant: Grant, audience: Audience) {
  if (!grant || !nonce(grant.client) || grant.resource !== resource(audience) ||
      typeof grant.scope !== "string" || grant.scope.split(" ").sort().join(" ") !== scopes[audience].split(" ").sort().join(" ") ||
      typeof grant.binding !== "string" || !/^[0-9a-f]{64}$/.test(grant.binding) ||
      !credential(grant.access) || !credential(grant.refresh) || !Number.isSafeInteger(grant.expires) || grant.expires <= 0)
    throw new Error(signInAgain)
  return grant
}

function paired({ mcp, x, hint }: Pair): Pair {
  validate(mcp, "mcp")
  validate(x, "x")
  if (hint !== "" || mcp.client !== x.client || mcp.binding !== x.binding ||
      new Set([mcp.access, mcp.refresh, x.access, x.refresh]).size !== 4)
    throw new Error(signInAgain)
  return { mcp, x, hint }
}

function stored(raw: string | null) {
  if (raw) {
    try { return paired(JSON.parse(raw)) } catch {}
  }
}

let pending = Promise.resolve()
function exclusive<T>(run: () => Promise<T>) {
  const result = pending.then(run)
  pending = result.then(() => {}, () => {})
  return result
}

function senders(value: unknown): ConnectedSender[] {
  const items = (value as { items?: unknown })?.items
  if (!Array.isArray(items)) throw new Error(unavailable)
  return items.flatMap(item => {
    if (item?.status !== "connected" || (item.state && item.state !== "connected") || item.challenge ||
        typeof item.connection_id !== "string" || !uuid.test(item.connection_id) ||
        typeof item.x_user_id !== "string" || !/^[1-9]\d{0,29}$/.test(item.x_user_id) ||
        typeof item.handle !== "string" || !/^@?\w{1,15}$/.test(item.handle) ||
        (item.account_id != null && (typeof item.account_id !== "string" || !uuid.test(item.account_id)))) return []
    return [{
      handle: "@" + item.handle.replace(/^@/, ""), connectionId: item.connection_id,
      accountId: item.account_id ?? item.x_user_id, userId: item.x_user_id,
      sentRepliesCount: Number.isSafeInteger(item.sent_replies_count) && item.sent_replies_count >= 0 ? item.sent_replies_count : 0,
    }]
  })
}

function rejected(status: number, code: unknown) {
  return (status === 400 && code === "invalid_request") || (status === 401 && code === "invalid_token") ||
    (status === 403 && (code === "insufficient_scope" || code === "paid_required" || code === "account_forbidden")) ||
    (status === 409 && code === "connection_required")
}

export function createAPI(ctx: WindowContext, requireCamp = false) {
  const store = ctx.GetService("Store")
  const camp = ctx.GetService("Contracts").Use<CampChannel>("camp.smore.mcp")
  const generation = store.Memory<number>("oauth-generation", 0)
  const updated = store.Memory<number>("oauth-session", 0)
  const writing = store.Memory<number>("oauth-writing-until", 0)
  let signing: Promise<string> | undefined
  let stop: (() => void) | undefined
  let usesCamp = requireCamp || !!camp.Get()
  let published = 0
  camp.Changed.Connect(cancel)

  function publish() {
    published = updated.Get() + 1
    updated.Set(published)
  }

  const accountChanged = {
    Connect(listener: () => void) {
      camp.Changed.Connect(listener)
      updated.Changed.Connect(value => { if (value !== published) listener() })
    },
  }

  function campSession() {
    try {
      const channel = camp.Get()
      if (!channel) return usesCamp ? null : undefined
      usesCamp = true
      const account = channel.account
      if (account === null && channel.standalone) return undefined
      if (!account?.profile?.trim() || !account.workspaceId?.trim()) return null
      const version = camp.Generation?.() ?? generation.Get()
      const binding = "camp:" + JSON.stringify([account.profile, account.workspaceId, version, account.generation])
      return { account, binding }
    } catch { return null }
  }

  function keychain() {
    if (campSession() !== undefined) throw new Error(unavailable)
    const store = ctx.GetService("Secrets")
    if (!store.Available()) throw new Error(signInAgain)
    return store
  }

  function current(start: number) {
    if (start !== generation.Get() || campSession() !== undefined) throw new Error(signInAgain)
  }

  function advance() {
    const next = generation.Get() + 1
    generation.Set(next)
    return next
  }

  async function replace(start: number, prior: string | null, next: string) {
    const keys = keychain()
    if (writing.Get() > Date.now()) throw new Error(signInAgain)
    const until = Date.now() + 60000
    writing.Set(until)
    try {
      if (await keys.GetAsync(secret) !== prior || writing.Get() !== until) throw new Error(signInAgain)
      current(start)
      if (!await keys.SetAsync(secret, next) || await keys.GetAsync(secret) !== next) throw new Error(signInAgain)
      if (start !== generation.Get()) {
        await keys.DeleteAsync(secret)
        throw new Error(signInAgain)
      }
    } finally {
      if (writing.Get() === until) writing.Set(0)
    }
  }

  async function http(request: HttpRequest) {
    try { return await ctx.GetService("Http").FetchAsync(request) }
    catch { throw new Error(unavailable) }
  }

  async function exchange(start: number, audience: Audience, client: string, fields: Record<string, string>) {
    current(start)
    const now = Date.now()
    const res = await http({
      url: issuer + "/oauth/token", method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form({ ...fields, client_id: client, resource: resource(audience), smore_account_binding: "1" }),
    })
    current(start)
    const token = res.json
    if (!res.ok || token?.token_type !== "Bearer" || (token.iss !== undefined && token.iss !== issuer) ||
        (token.client_id !== undefined && token.client_id !== client) ||
        !Number.isInteger(token.expires_in) || token.expires_in < 1 || token.expires_in > 3600) throw new Error(signInAgain)
    return validate({
      client, resource: token.resource, scope: token.scope, binding: token.smore_account_binding,
      access: token.access_token, refresh: token.refresh_token, expires: now + token.expires_in * 1000,
    }, audience)
  }

  async function authorize(start: number) {
    const prior = await exclusive(() => keychain().GetAsync(secret))
    current(start)
    const browser = listen(ctx)
    stop = browser.close
    try {
      let client = "", redirect = "", lastCode = "", lastState = "", lastChallenge = ""
      const approve = async (audience: Audience) => {
        const { port, state, challenge } = await browser.next()
        current(start)
        if (typeof port !== "number" || !Number.isInteger(port) || port < 1024 || port > 65535 ||
            !nonce(state) || !nonce(challenge) || state === lastState || challenge === lastChallenge) throw new Error(signInAgain)
        const callback = `http://127.0.0.1:${port}/callback`
        if (!client) {
          const res = await http({ url: issuer + "/oauth/register", method: "POST", json: {
            client_name: "S’more X", application_type: "native", redirect_uris: [callback],
            token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"],
          } })
          current(start)
          const registration = res.json
          if (!res.ok || !nonce(registration?.client_id) || registration.token_endpoint_auth_method !== "none" ||
              registration.redirect_uris?.length !== 1 || registration.redirect_uris[0] !== callback) throw new Error(signInAgain)
          client = registration.client_id
          redirect = callback
        }
        if (callback !== redirect) throw new Error(signInAgain)
        ctx.GetService("System").OpenExternal(issuer + "/oauth/authorize?" + form({
          response_type: "code", client_id: client, redirect_uri: redirect, scope: scopes[audience],
          state, code_challenge: challenge, code_challenge_method: "S256", resource: resource(audience),
        }))
        const reply = await browser.next()
        current(start)
        if (reply.iss !== issuer || reply.state !== state || !nonce(reply.code) || !nonce(reply.verifier) || reply.code === lastCode)
          throw new Error(signInAgain)
        lastCode = reply.code
        lastState = state
        lastChallenge = challenge
        return exchange(start, audience, client, {
          grant_type: "authorization_code", redirect_uri: redirect, code: reply.code, code_verifier: reply.verifier,
        })
      }
      const mcp = await approve("mcp")
      current(start)
      const x = await approve("x")
      const grants = paired({ mcp, x, hint: "" })
      await exclusive(() => replace(start, prior, JSON.stringify(grants)))
      current(start)
      publish()
      return x.binding
    } finally {
      if (stop === browser.close) stop = undefined
      browser.close()
    }
  }

  function cancel() {
    advance()
    signing = undefined
    stop?.()
    stop = undefined
  }

  function signIn() {
    const shared = campSession()
    if (shared !== undefined) return Promise.resolve(shared?.binding ?? "")
    if (!signing) {
      const start = advance()
      const attempt: Promise<string> = authorize(start).catch(() => {
        if (start !== generation.Get()) throw new Error("Sign-in cancelled.")
        throw new Error("Check your system keychain and Python 3, then approve both requests with the same S’more account.")
      }).finally(() => { if (signing === attempt) signing = undefined })
      signing = attempt
    }
    return signing
  }

  async function signOut() {
    cancel()
    if (campSession() !== undefined) {
      updated.Set(updated.Get() + 1)
      camp.Get()?.openAccount?.()
      return
    }
    await exclusive(async () => {
      try {
        const keys = keychain()
        if (await keys.DeleteAsync(secret) || await keys.SetAsync(secret, "signed-out")) return
      } catch {}
      throw new Error("Unlock your system keychain to sign out.")
    })
    publish()
  }

  async function session() {
    const start = generation.Get()
    try {
      const shared = campSession()
      if (shared !== undefined) return shared?.binding ?? ""
      const grants = await exclusive(async () => stored(await keychain().GetAsync(secret)))
      current(start)
      return !signing && grants ? grants.x.binding : ""
    } catch { return "" }
  }

  async function access(start: number, binding: string, audience: Audience) {
    const raw = await keychain().GetAsync(secret)
    const pair = stored(raw)
    current(start)
    if (signing || !pair || pair.x.binding !== binding) throw new Error(signInAgain)
    const old = pair[audience]
    if (old.expires > Date.now() + 30000) return old.access
    const marker = "rotating." + ctx.GetService("System").RandomId()
    await replace(start, raw, marker)
    const next = await exchange(start, audience, old.client, { grant_type: "refresh_token", refresh_token: old.refresh })
    if (next.binding !== binding || new Set([old.refresh, old.access, next.refresh, next.access]).size !== 4)
      throw new Error(signInAgain)
    pair[audience] = next
    await replace(start, marker, JSON.stringify(paired(pair)))
    return next.access
  }

  async function request(binding: string, path: string, json?: object, stillValid?: StillValid): Promise<unknown> {
    const start = generation.Get()
    const mcp = path === "/api/v1/mcp"
    const submit = path === submitPath
    if (campSession() !== undefined || binding.startsWith("camp:")) {
      if (submit) throw new SubmitRejected("Sending requires a reviewed X submission.")
      throw new Error(unavailable)
    }
    let token: string
    try {
      token = await exclusive(() => access(start, binding, mcp ? "mcp" : "x"))
      if (submit && (!json || !stillValid)) throw new Error(signInAgain)
      if (stillValid && !await stillValid()) throw new Error(signInAgain)
      current(start)
    } catch {
      if (submit) throw new SubmitRejected("Check your account and review this message again.")
      throw new Error(signInAgain)
    }
    const res = await http({
      url: issuer + path, method: json ? "POST" : "GET", ...(json ? { json } : {}),
      headers: { authorization: `Bearer ${token}`, accept: mcp ? "application/json, text/event-stream" : "application/json" },
    })
    if (!res.ok) {
      const message = res.status === 401 ? signInAgain : unavailable
      if (res.status === 401 && (res.json?.code === "invalid_token" || res.json?.error === "invalid_token")) {
        await exclusive(async () => {
          const keys = keychain()
          const pair = stored(await keys.GetAsync(secret))
          if (start === generation.Get() && pair?.[mcp ? "mcp" : "x"].access === token) {
            await keys.DeleteAsync(secret)
            publish()
          }
        }).catch(() => {})
      }
      if (submit && rejected(res.status, res.json?.code)) throw new SubmitRejected(message)
      throw new Error(message)
    }
    if (res.json == null || start !== generation.Get() || await session() !== binding) throw new Error(unavailable)
    return res.json
  }

  async function campRequest(binding: string, rpc: object, stillValid?: StillValid, idempotencyKey?: string): Promise<unknown> {
    const start = generation.Get()
    const active = () => {
      const shared = campSession()
      if (!shared || shared.binding !== binding || generation.Get() !== start) throw new Error(unavailable)
      return shared.account
    }
    if (stillValid) {
      active()
      if (!await stillValid()) throw new Error(unavailable)
    }
    const account = active()
    if (typeof account.request !== "function" || typeof account.result !== "function") throw new Error(unavailable)
    const body = JSON.stringify(rpc)
    const id = idempotencyKey === undefined ? account.request(body) : account.request(body, idempotencyKey)
    if (typeof id !== "string" || !id) throw new Error(unavailable)
    for (let i = 0; i < 600; i++) {
      active()
      const raw = account.result(id)
      if (raw !== null) {
        let reply: { status: number; json: unknown }
        try { reply = JSON.parse(raw) } catch { throw new Error(unavailable) }
        if (!Number.isInteger(reply?.status) || reply.status < 200 || reply.status >= 300 || reply.json == null)
          throw new Error(unavailable)
        return reply.json
      }
      await task.wait(0.1)
    }
    throw new Error(unavailable)
  }

  async function tool(binding: string, name: Tool, args: object, stillValid?: StillValid, idempotencyKey?: string): Promise<unknown> {
    const rpc = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }
    const result = await (name === "smore_lookup_x_search" && !binding.startsWith("camp:")
      ? request(binding, "/api/v1/mcp", rpc, stillValid)
      : campRequest(binding, rpc, stillValid, idempotencyKey)) as {
      jsonrpc: string; id: number; error?: unknown; result?: {
        isError?: boolean; structuredContent?: unknown; content?: { type: string; text?: string }[]
      }
    }
    if (binding.startsWith("camp:") && campSession()?.binding !== binding) throw new Error(unavailable)
    const data = result.result
    if (result.jsonrpc === "2.0" && result.id === rpc.id && !result.error && data && !data.isError) {
      if (data.structuredContent != null) return data.structuredContent
      const text = Array.isArray(data.content) && data.content.find(block => block?.type === "text")?.text
      if (typeof text === "string") {
        try { return JSON.parse(text) } catch {}
      }
    }
    throw new Error(name === "smore_lookup_x_search" ? "X search failed. Check your credits before trying again." : unavailable)
  }

  return {
    session, signIn, signOut, cancel, accountChanged,
    async connections(binding: string) {
      if (!binding.startsWith("camp:")) return senders(await request(binding, "/api/v1/x/accounts?view=connections"))
      let items: ConnectedSender[] = []
      try {
        items = senders(await tool(binding, "smore_list_x_stored_connections", {}))
      } catch {}
      if (campSession()?.binding !== binding) throw new Error(unavailable)
      return items
    },
    search(binding: string, query: string, limit: number, cursor?: string, stillValid?: StillValid) {
      return tool(binding, "smore_lookup_x_search", { query, queryType: "Latest", limit, ...(cursor ? { cursor } : {}) }, stillValid)
    },
    async reviewReply(binding: string, body: object, stillValid: () => boolean) {
      const start = generation.Get()
      const deadline = Date.now() + 300000
      const active = () => start === generation.Get() && Date.now() < deadline && stillValid()
      const { review_id: id } = await request(binding, reviews, body, active) as { review_id?: unknown }
      if (typeof id !== "string" || !uuid.test(id) || !active()) throw new Error(unavailable)
      const path = reviews + "/" + id
      ctx.GetService("System").OpenExternal(issuer + path)
      for (let i = 0; i < 150 && active(); i++) {
        await task.wait(2)
        if (!active()) break
        const status = await request(binding, path + "/status", undefined, active) as { review_id?: unknown; approved?: unknown }
        if (status.review_id !== id || !active()) break
        if (status.approved === true) return id
        if (status.approved !== false) break
      }
      throw new Error(unavailable)
    },
    submit(binding: string, body: object, stillValid: StillValid) {
      return request(binding, submitPath, body, stillValid)
    },
    async receipt(binding: string, id: string) {
      if (typeof id !== "string" || !(uuid.test(id) || receiptKey.test(id))) throw new Error("Invalid receipt ID.")
      if (binding.startsWith("camp:")) {
        if (!uuid.test(id)) throw new Error(unavailable)
        return tool(binding, "smore_get_x_outreach", { batch_id: id })
      }
      return request(binding, "/api/v1/x/outreach?id=" + encodeURIComponent(id))
    },
    async draft(binding: string, body: ReplyDraft, stillValid?: StillValid): Promise<string> {
      const { platform, type, idempotency_key, model, count, thread, goal, facts, sender_user_id, learning_threshold } = body
      const shared = binding.startsWith("camp:")
      if (shared && (platform !== "x" || type !== "reply" || typeof idempotency_key !== "string")) throw new Error(unavailable)
      const result = await (shared
        ? tool(binding, "smore_draft_x_reply", {
          idempotency_key, model, count, thread, goal, facts, sender_user_id, learning_threshold,
        }, stillValid, idempotency_key)
        : request(binding, "/api/v1/drafts", body, stillValid)) as { draft_id?: unknown }
      if (typeof result.draft_id !== "string" || !uuid.test(result.draft_id)) throw new Error(unavailable)
      return result.draft_id
    },
    async getDraft(binding: string, id: string) {
      if (typeof id !== "string" || !uuid.test(id)) throw new Error("Invalid draft ID.")
      if (binding.startsWith("camp:")) return tool(binding, "smore_get_draft", { draft_id: id })
      return request(binding, "/api/v1/drafts/" + id)
    },
  }
}

import type { BeforeSend, Blueprint, Dispatch, Phase, Result, RpcRequest } from "./types"

const production = "https://app.makesmores.com"
const random = /^[A-Za-z0-9_-]{43}$/
const localWrites = new Map<string, Promise<void>>()

export function origin(development?: string) {
  if (development === undefined) return production
  const match = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):([1-9]\d{0,4})$/.exec(development)
  if (!match || Number(match[1]) > 65535) throw new Error("Invalid development address")
  return development
}

interface Challenge {
  port: number
  state: string
  verifier: string
  challenge: string
}

interface Pending extends Challenge {
  redirect: string
  client: string
  url: string
  scopes: string[]
}

interface Credential {
  resource: string
  client: string
  access: string
  refresh: string
  scopes: string[]
  workspace: string
  workspaceName?: string
  camp?: string
  generation?: number
}

export interface CampAccount {
  profile: string
  workspaceId: string
  workspaceName?: string
  name?: string
  generation?: number | string
  sidebarRequest?(rpcJSON: string, idempotencyKey?: string): string
  result?(id: string): string | null
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function workspaceTitle(value: unknown) {
  if (typeof value !== "string") return ""
  const trimmed = value.trim()
  return trimmed && !uuidPattern.test(trimmed) && !/[\u0000-\u001f\u007f-\u009f]/.test(trimmed) ? trimmed : ""
}

export function shortWorkspaceId(value: string) {
  const trimmed = value.trim()
  return uuidPattern.test(trimmed) ? `${trimmed.slice(0, 8)}…${trimmed.slice(-4)}` : trimmed
}

interface Listener {
  ready: Promise<Challenge>
  stop(): void
}

type Listen = (accept: (url: string) => void, expire: () => void) => Listener

const program = `
import base64, hashlib, http.server, json, os, re, secrets, time
from urllib.parse import parse_qs, urlsplit

state = secrets.token_urlsafe(32)
verifier = secrets.token_urlsafe(32)
challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")

class Callback(http.server.BaseHTTPRequestHandler):
    timeout = 3
    def log_message(self, *args):
        pass
    def do_GET(self):
        path = urlsplit(self.path)
        params = parse_qs(path.query, keep_blank_values=True)
        code = params.get("code", [])
        valid = self.headers.get_all("Host") == [host] and self.path.startswith("/callback?") and not path.fragment and len(self.path) <= 4096 and params.get("state") == [state]
        valid = valid and ((len(code) == 1 and re.fullmatch("[a-zA-Z0-9_-]{43}", code[0])) or "error" in params)
        self.send_response(200 if valid else 400)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
        self.end_headers()
        if valid:
            print(json.dumps({"url": "http://" + host + self.path}), flush=True)
        self.wfile.write(b"Return to the sidebar to finish." if valid else b"Invalid sign-in link.")

with http.server.HTTPServer(("127.0.0.1", 0), Callback) as server:
    host = "127.0.0.1:" + str(server.server_port)
    parent = os.getppid()
    deadline = time.monotonic() + 600
    server.timeout = 1
    print(json.dumps(dict(port=server.server_port, state=state, verifier=verifier, challenge=challenge)), flush=True)
    while time.monotonic() < deadline and (os.name != "posix" or parent > 1 and os.getppid() == parent):
        server.handle_request()
`

export function loopback(process: ProcessService): Listen {
  return (accept, expire) => {
    let stopped = false
    let buffer = ""
    const child = process.Spawn({ program: "openwork-python", args: ["-I", "-S", "-B", "-u", "-c", program], timeout: 610 })
    function stop() {
      stopped = true
      if (child.Running()) child.Kill()
    }
    const ready = new Promise<Challenge>((resolve, reject) => {
      child.Output.Connect((stream, text) => {
        if (stopped || stream !== "stdout") return
        buffer += text
        while (buffer.includes("\n")) {
          const end = buffer.indexOf("\n")
          const line = buffer.slice(0, end)
          buffer = buffer.slice(end + 1)
          try {
            const event = JSON.parse(line)
            if (event.url) accept(event.url)
            else resolve(event)
          } catch {
            stop()
            reject(new Error("Invalid callback"))
            expire()
          }
        }
      })
      child.Exited.Connect(() => {
        reject(new Error("Listener closed"))
        if (!stopped) expire()
      })
    })
    return { ready, stop }
  }
}

function form(values: Record<string, string>) {
  return Object.entries(values).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("&")
}

function callback(url: string, pending: Pending, issuer: string) {
  if (!url.startsWith(pending.redirect + "?") || url.includes("#") || url.length > 4096) return
  const params = new Map<string, string>()
  for (const pair of url.slice(pending.redirect.length + 1).split("&")) {
    const i = pair.indexOf("=")
    if (i < 1) return
    const key = decodeURIComponent(pair.slice(0, i))
    if (params.has(key)) return
    params.set(key, decodeURIComponent(pair.slice(i + 1)))
  }
  if (params.get("state") !== pending.state || (params.has("iss") && params.get("iss") !== issuer)) return
  if (params.has("error")) return params.get("error") === "invalid_scope" ? "invalid_scope" : "denied"
  const code = params.get("code")
  if (code && random.test(code)) return code
}

export function Grant(blueprint: Blueprint, secrets: SecretsService, http: HttpService,
                      listen: Listen, open: (url: string) => void, changed: () => void,
                      account: () => CampAccount | null | undefined = () => undefined, openAccount = () => {},
                      store?: Pick<StoreService, "Memory">) {
  const base = origin(blueprint.developmentOrigin)
  const resource = base + "/api/v1/mcp"
  const key = `smore.oauth.${blueprint.id}`
  const session = store?.Memory(`${key}.session`, { generation: 0, signedOut: false })
  const writing = store?.Memory(`${key}.writing`, false)
  const queue = writing && !writing.Changed ? localWrites : undefined
  const version = () => session?.Get().generation ?? 0
  const full = [...new Set(blueprint.scopes)]
  const required = full.filter(scope => !blueprint.optionalScopes?.includes(scope))
  let camp = readAccount()
  let phase: Phase = camp ? "ready" : "signed_out"
  let pending: Pending | undefined
  let listener: Listener | undefined
  let credential: Credential | undefined
  let refresh: Promise<void> | undefined
  let revision = 0
  let generation = version()
  let writes = Promise.resolve()
  let message = ""
  let removePending = false
  let disposed = false

  function readAccount() {
    const info = account()
    return info ? { ...info } : info
  }

  function publish(signedOut: boolean) {
    if (session) session.Set({ generation: ++generation, signedOut })
  }

  function sync() {
    const next = version()
    if (generation === next) return
    generation = next
    removePending = false
    reset()
    show(camp ? "ready" : "signed_out")
  }

  function matches(now: CampAccount | null | undefined) {
    if (!now || !camp) return now === camp
    return now.workspaceId === camp.workspaceId && now.profile === camp.profile && now.generation === camp.generation &&
      typeof now.sidebarRequest === typeof camp.sidebarRequest && typeof now.result === typeof camp.result
  }

  function aligned() {
    sync()
    return !disposed && matches(account())
  }

  function current(attempt: number) {
    return aligned() && attempt === revision
  }

  function rebind() {
    if (disposed) return
    sync()
    const latest = readAccount()
    if (matches(latest)) {
      const renamed = latest && camp && workspaceTitle(latest.workspaceName ?? latest.name) !== workspaceTitle(camp.workspaceName ?? camp.name)
      camp = latest
      if (renamed) changed()
      return
    }
    reset()
    camp = latest
    if (camp) return show("ready")
    show(removePending ? "error" : "signed_out", removePending ? "Unlock your keychain to remove the saved sign-in." : "")
    if (camp !== null) void restore()
  }

  function permitted(scopes: string[], requested: string[]) {
    return scopes.length > 0 && scopes.every(scope => requested.includes(scope)) &&
      required.every(scope => scopes.includes(scope))
  }

  function show(next: Phase, text = "") {
    phase = next
    message = text
    changed()
  }

  function reset() {
    revision++
    listener?.stop()
    listener = undefined
    pending = undefined
    credential = undefined
    refresh = undefined
    return revision
  }

  function save(value?: Credential, signIn = false) {
    const attempt = revision
    const expected = generation
    const write = (queue?.get(key) ?? writes).then(async () => {
      while (writing?.Changed && writing.Get()) await writing.Changed.Wait()
      if (expected !== version() || (value && !current(attempt))) return
      if (!secrets.Available()) throw new Error("Keychain unavailable")
      writing?.Set(true)
      try {
        if (value) {
          const record = session ? { ...value, generation: signIn ? expected + 1 : expected } : value
          if (!await secrets.SetAsync(key, JSON.stringify(record))) throw new Error("Keychain unavailable")
          if (signIn && current(attempt)) publish(false)
        } else if (!await secrets.DeleteAsync(key)) {
          throw new Error("Could not remove sign-in")
        }
      } finally { writing?.Set(false) }
    })
    writes = write.catch(() => {})
    queue?.set(key, writes)
    return write
  }

  async function restore() {
    if (camp !== undefined || !aligned() || session?.Get().signedOut || removePending || credential || phase === "waiting") return
    const attempt = revision
    try {
      if (!secrets.Available()) throw new Error()
      await (queue?.get(key) ?? writes)
      if (!current(attempt)) return
      const raw = await secrets.GetAsync(key)
      if (!current(attempt) || !raw) return
      const data: Credential = JSON.parse(raw)
      if (generation && data.generation !== generation) return
      if (data.camp !== undefined) return
      if (data.resource !== resource || !validToken(data.client) || !validToken(data.access) || !validToken(data.refresh) ||
          !Array.isArray(data.scopes) || !data.scopes.every(s => typeof s === "string") ||
          (data.workspaceName !== undefined && typeof data.workspaceName !== "string") ||
          typeof data.workspace !== "string" || (data.workspace && !validWorkspace(data.workspace))) throw new Error()
      if (!permitted(data.scopes, full)) return expire()
      revision++
      credential = data
      show(data.workspace ? "ready" : "workspace")
    } catch {
      if (current(attempt)) show("error", "Unlock your keychain to sign in.")
    }
  }

  function validToken(value: unknown): value is string {
    return typeof value === "string" && /^[A-Za-z0-9._~-]{1,2048}$/.test(value)
  }

  async function token(client: string, params: Record<string, string>, workspace = "") {
    if (camp !== undefined || !aligned()) throw new Error("Sign in again")
    const response = await http.FetchAsync({
      method: "POST", url: base + "/oauth/token", timeout: 20,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form({ ...params, client_id: client, resource }),
    })
    const data = response.json
    if (!response.ok || data?.resource !== resource || data.token_type !== "Bearer" ||
        !validToken(data.access_token) || !validToken(data.refresh_token) || typeof data.scope !== "string") throw new Error("Sign in again")
    const label = workspaceTitle(data.workspace_name ?? data.workspaceName ?? data.workspace?.name)
    return { resource, client, access: data.access_token as string, refresh: data.refresh_token as string,
      scopes: [...new Set((data.scope as string).trim().split(/\s+/))], workspace,
      ...(label ? { workspaceName: label } : {}) }
  }

  async function accept(url: string) {
    if (!aligned()) return
    const request = pending
    if (!request) return
    const attempt = revision
    let code: string | undefined
    try { code = callback(url.trim(), request, base) } catch {}
    if (!code) return show("waiting", "Paste the complete return address from this sign-in.")
    pending = undefined
    listener?.stop()
    if (code === "invalid_scope") return show("signed_out", request.scopes.length > required.length
      ? "Some permissions are unavailable. Choose limited sign-in to request only the required permissions."
      : "This workspace doesn’t offer the required permissions. Check access with your S’more admin.")
    if (code === "denied") return show("signed_out", "Access was declined.")
    show("waiting", "Finishing sign-in…")
    try {
      const grant = await token(request.client, { grant_type: "authorization_code", code,
        redirect_uri: request.redirect, code_verifier: request.verifier })
      if (!current(attempt)) return
      if (!permitted(grant.scopes, request.scopes)) {
        return show("error", "The permissions didn’t match. Sign in again and approve the required access.")
      }
      credential = grant
      await save(grant, true)
      if (!current(attempt)) return
      show("workspace")
    } catch {
      if (!current(attempt)) return
      credential = undefined
      show("error", "Sign-in failed. Check your connection and keychain.")
    }
  }

  function reopen() {
    if (aligned() && pending) {
      try { open(pending.url) } catch { show("waiting", "Choose Open again to continue in your browser.") }
    }
  }

  async function start(mode: "full" | "limited" = "full") {
    if (!aligned()) return rebind()
    if (camp || credential || removePending) return
    if (camp === null) return openAccount()
    const attempt = reset()
    const scopes = mode === "full" ? full : mode === "limited" ? required : []
    if (!scopes.length || scopes.some(scope => !scope || /\s/.test(scope)) ||
        (mode === "limited" && required.length === full.length)) {
      return show("error", "Check the permissions for this sign-in option.")
    }
    show("waiting", "Opening sign-in…")
    try {
      if (!secrets.Available()) throw new Error()
      listener = listen(url => { if (current(attempt)) void accept(url) }, () => {
        if (current(attempt)) {
          reset()
          show("expired", "The sign-in link expired.")
        }
      })
      const challenge = await listener.ready
      if (!current(attempt)) return
      if (!Number.isInteger(challenge.port) || challenge.port < 1 || challenge.port > 65535 ||
          ![challenge.verifier, challenge.challenge, challenge.state].every(s => random.test(s))) throw new Error()
      const redirect = `http://127.0.0.1:${challenge.port}/callback`
      const result = await http.FetchAsync<{ client_id: string }>({
        method: "POST", url: base + "/oauth/register", timeout: 20,
        json: { client_name: blueprint.name, redirect_uris: [redirect], token_endpoint_auth_method: "none",
          application_type: "native", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] },
      })
      if (!current(attempt)) return
      const client = result.json?.client_id
      if (!result.ok || !validToken(client)) throw new Error()
      const url = base + "/oauth/authorize?" + form({
        client_id: client, redirect_uri: redirect, response_type: "code", scope: scopes.join(" "),
        resource, state: challenge.state, code_challenge: challenge.challenge, code_challenge_method: "S256",
      })
      pending = { ...challenge, client, redirect, url, scopes }
      show("waiting")
      reopen()
    } catch {
      if (!current(attempt)) return
      reset()
      show("error", "Couldn’t open sign-in. Check your connection, keychain and Python installation.")
    }
  }

  function validWorkspace(value: string) {
    return /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value)
  }

  async function choose(workspace: string, verify: () => Promise<unknown>) {
    if (!aligned() || !credential || credential.workspace || phase !== "workspace") return
    if (!validWorkspace(workspace)) {
      return show("workspace", "Choose the same workspace you approved in your browser.")
    }
    const attempt = ++revision
    credential = { ...credential, workspace }
    try {
      await verify()
      if (!current(attempt)) return
      await save(credential)
      if (current(attempt)) show("ready")
    } catch {
      if (!current(attempt)) return
      credential = { ...credential, workspace: "" }
      revision++
      show("workspace", "Check the approved workspace ID and access, then try again.")
    }
  }

  async function forget(attempt: number, next: "signed_out" | "expired") {
    removePending = true
    publish(true)
    show(next, next === "expired" ? "Sign in again to continue." : "")
    try {
      await save()
      removePending = false
    } catch {
      if (current(attempt)) show("error", "Unlock your keychain and retry removing the saved sign-in.")
    }
  }

  function expire() {
    return forget(reset(), "expired")
  }

  async function renew(previous: Credential) {
    try {
      const refreshed = await token(previous.client, { grant_type: "refresh_token", refresh_token: previous.refresh }, previous.workspace)
      const next = refreshed.workspaceName || !previous.workspaceName ? refreshed : { ...refreshed, workspaceName: previous.workspaceName }
      if (!aligned() || credential !== previous) return
      if (!permitted(next.scopes, previous.scopes) || previous.scopes.some(scope => !next.scopes.includes(scope))) throw new Error()
      await save(next)
      if (aligned() && credential === previous) credential = next
    } catch {
      if (aligned() && credential === previous) await expire()
    }
  }

  async function postShared(shared: CampAccount, request: RpcRequest, idempotency: string | undefined,
                            valid: () => boolean, dispatch?: Dispatch): Promise<Result> {
    if (typeof shared.sidebarRequest !== "function" || typeof shared.result !== "function" || !valid()) return { status: 401 }
    const body = JSON.stringify(request)
    try { dispatch?.start() } catch (withheld) { return { status: 0, withheld } }
    try {
      if (!valid()) {
        dispatch?.unauthorized?.()
        return { status: 401 }
      }
      const id = idempotency === undefined ? shared.sidebarRequest(body) : shared.sidebarRequest(body, idempotency)
      if (!id) {
        dispatch?.unauthorized?.()
        return { status: 401 }
      }
      if (typeof id !== "string") return { status: 0 }
      for (let poll = 0; poll <= 600; poll++) {
        if (poll) await task.wait(0.1)
        if (!valid()) return { status: 401 }
        const raw = shared.result(id)
        if (raw === null) continue
        if (!valid()) return { status: 401 }
        const answer = JSON.parse(raw)
        if (!Number.isInteger(answer?.status)) return { status: 0 }
        if (answer.status === 401) dispatch?.unauthorized?.()
        return { status: answer.status, json: answer.json }
      }
    } catch {}
    return { status: 0 }
  }

  async function post(request: RpcRequest, idempotency?: string, active = () => true, beforeSend?: BeforeSend, dispatch?: Dispatch): Promise<Result> {
    if (!active() || !aligned() || (!camp && !credential?.workspace) || (phase !== "ready" && request.method !== "tools/list")) return { status: 401 }
    const attempt = revision
    const shared = camp
    const valid = () => active() && current(attempt)
    let used = credential
    async function send(retry: boolean): Promise<Result> {
      if (beforeSend) {
        try { await beforeSend(retry) }
        catch (withheld) { return { status: 0, withheld } }
      }
      if (shared) return postShared(shared, request, idempotency, valid, dispatch)
      if (!valid() || !credential) return { status: 401 }
      used = credential
      try { dispatch?.start() } catch (withheld) { return { status: 0, withheld } }
      const answer = await http.FetchAsync({
        url: resource, method: "POST", timeout: 30, json: request,
        headers: { Authorization: `Bearer ${used.access}`, "X-Workspace-ID": used.workspace,
          Accept: "application/json, text/event-stream", ...(idempotency ? { "Idempotency-Key": idempotency } : {}) },
      }).catch(() => ({ status: 0 }))
      if (answer.status === 401) dispatch?.unauthorized?.()
      return answer
    }
    let result = await send(false)
    if (!valid()) return !shared && dispatch?.receipt ? result : { status: 401 }
    if (shared) return result
    if (result.status === 401 && phase === "ready") {
      if (used === credential) {
        refresh ??= renew(used).finally(() => { if (attempt === revision) refresh = undefined })
        await refresh
      }
      if (!valid() || !credential) return { status: 401 }
      result = await send(true)
      if (result.status === 401 && valid()) await expire()
    }
    return dispatch?.receipt || valid() ? result : { status: 401 }
  }

  async function signOut() {
    if (!aligned()) return rebind()
    if (camp) return openAccount()
    const previous = credential
    const attempt = reset()
    if (previous || removePending) await forget(attempt, "signed_out")
    else show("signed_out")
    if (!previous) return
    try {
      const metadata = await http.FetchAsync({ url: base + "/.well-known/oauth-authorization-server", timeout: 10 })
      if (metadata.ok && metadata.json?.issuer === base && metadata.json.revocation_endpoint === base + "/oauth/revoke") {
        const revoked = await http.FetchAsync({ url: base + "/oauth/revoke", method: "POST", timeout: 10,
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: form({ client_id: previous.client, token: previous.refresh, token_type_hint: "refresh_token" }) })
        if (revoked.ok) return
      }
    } catch {}
    if (!current(attempt)) return
    show(phase, `${message} To revoke access, open S’more Settings → Connections. Under MCP and API, remove ${blueprint.name} for this device.`.trim())
    try { open(base + "/app/settings/connections") } catch {}
  }

  const subscription = session?.Changed?.Connect(sync)
  return { start, accept, reopen, restore, choose, signOut, post, rebind, aligned, openAccount,
    dispose() { disposed = true; subscription?.Disconnect(); return reset() },
    get camp() { return camp },
    cancel() { sync(); if (phase === "waiting") return signOut() },
    get removalFailed() { sync(); return removePending && phase === "error" },
    get phase() { sync(); return phase }, get revision() { sync(); return revision }, get message() { sync(); return message },
    get waiting() { sync(); return !!pending }, get workspace() { sync(); return camp?.workspaceId ?? credential?.workspace ?? "" },
    get workspaceName() { sync(); return workspaceTitle(camp?.workspaceName ?? camp?.name) || workspaceTitle(credential?.workspaceName) },
    get scopes() { sync(); return camp ? full.slice() : credential?.scopes.slice() ?? [] },
    get limited() {
      sync()
      const granted = credential?.scopes
      return !!granted && full.some(scope => !granted.includes(scope))
    },
  }
}

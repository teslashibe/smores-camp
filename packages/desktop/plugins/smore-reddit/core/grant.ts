import type { Blueprint, Phase, Result, RpcRequest } from "./types"

const production = "https://app.makesmores.com"
const random = /^[A-Za-z0-9_-]{43}$/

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
}

interface Credential {
  resource: string
  client: string
  access: string
  refresh: string
  scopes: string[]
  workspace: string
  workspaceName?: string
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
  if (params.has("error")) return "denied"
  const code = params.get("code")
  if (code && random.test(code)) return code
}

export function Grant(blueprint: Blueprint, secrets: SecretsService, http: HttpService,
                      listen: Listen, open: (url: string) => void, changed: () => void,
                      account: () => CampAccount | null | undefined = () => undefined,
                      openAccount: () => void = () => {}) {
  const base = origin(blueprint.developmentOrigin)
  const resource = base + "/api/v1/mcp"
  const key = `smore.oauth.${blueprint.id}`
  let camp = snapshot()
  let phase: Phase = camp ? "ready" : "signed_out"
  let pending: Pending | undefined
  let listener: Listener | undefined
  let credential: Credential | undefined
  let refresh: Promise<void> | undefined
  let revision = 0
  let writes = Promise.resolve()
  let message = ""
  let removePending = false
  let disposed = false

  function snapshot() {
    const info = account()
    return info && { ...info }
  }
  function sameAccount(latest: CampAccount | null | undefined) {
    return camp === latest || (!!camp && !!latest && camp.profile === latest.profile &&
      camp.workspaceId === latest.workspaceId && camp.generation === latest.generation &&
      typeof camp.sidebarRequest === typeof latest.sidebarRequest && typeof camp.result === typeof latest.result)
  }
  function aligned() {
    return !disposed && sameAccount(account())
  }
  function rebind() {
    if (disposed) return
    const latest = snapshot()
    if (sameAccount(latest)) {
      const renamed = latest && camp && workspaceTitle(latest.workspaceName ?? latest.name) !== workspaceTitle(camp.workspaceName ?? camp.name)
      camp = latest
      if (renamed) changed()
      return
    }
    const previous = camp?.workspaceId ?? credential?.workspace
    const attempt = reset()
    camp = latest
    if (camp) {
      if (phase === "ready" && previous === camp.workspaceId) show("signed_out")
      if (revision === attempt) show("ready")
      return
    }
    show(removePending ? "error" : "signed_out", removePending ? "Unlock your keychain to remove the saved sign-in." : "")
    if (!removePending && camp === undefined) void restore()
  }
  function sync() {
    if (!aligned()) rebind()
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

  function save(value?: Credential) {
    const write = writes.then(async () => {
      if (!secrets.Available()) throw new Error("Keychain unavailable")
      if (value) {
        if (!await secrets.SetAsync(key, JSON.stringify(value))) throw new Error("Keychain unavailable")
      } else if (!await secrets.DeleteAsync(key)) {
        throw new Error("Could not remove sign-in")
      }
    })
    writes = write.catch(() => {})
    return write
  }

  async function restore() {
    sync()
    if (disposed || removePending || camp !== undefined) return
    const attempt = revision
    try {
      if (!secrets.Available()) throw new Error()
      const raw = await secrets.GetAsync(key)
      if (!aligned() || attempt !== revision || !raw) return
      const data: Credential = JSON.parse(raw)
      if (Object.hasOwn(data, "camp")) return
      if (data.resource !== resource || !validToken(data.client) || !validToken(data.access) || !validToken(data.refresh) ||
          !Array.isArray(data.scopes) || !data.scopes.every(s => typeof s === "string") ||
          (data.workspaceName !== undefined && typeof data.workspaceName !== "string") ||
          typeof data.workspace !== "string" || (data.workspace && !validWorkspace(data.workspace))) throw new Error()
      credential = data
      show(data.workspace ? "ready" : "workspace")
    } catch {
      if (attempt === revision) show("error", "Unlock your keychain to sign in.")
    }
  }

  function validToken(value: unknown): value is string {
    return typeof value === "string" && /^[A-Za-z0-9._~-]{1,2048}$/.test(value)
  }

  async function token(client: string, params: Record<string, string>, workspace = "") {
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
      scopes: (data.scope as string).split(/\s+/), workspace,
      ...(label ? { workspaceName: label } : {}) }
  }

  async function accept(url: string) {
    sync()
    const request = pending
    if (!request) return
    const attempt = revision
    let code: string | undefined
    try { code = callback(url.trim(), request, base) } catch {}
    if (!code) return show("waiting", "Paste the complete return address from this sign-in.")
    pending = undefined
    listener?.stop()
    if (code === "denied") return show("signed_out", "Access was declined.")
    show("waiting", "Finishing sign-in…")
    try {
      const grant = await token(request.client, { grant_type: "authorization_code", code,
        redirect_uri: request.redirect, code_verifier: request.verifier })
      if (!aligned() || attempt !== revision) return
      credential = grant
      await save(grant)
      if (!aligned() || attempt !== revision) return
      show("workspace")
    } catch {
      if (attempt !== revision) return
      credential = undefined
      show("error", "Sign-in failed. Check your connection and keychain.")
    }
  }

  function reopen() {
    sync()
    if (pending) {
      try { open(pending.url) } catch { show("waiting", "Choose Open again to continue in your browser.") }
    }
  }

  async function start() {
    sync()
    if (disposed || camp) return
    if (camp === null) return openAccount()
    if (credential || removePending) return
    const attempt = reset()
    show("waiting", "Opening sign-in…")
    try {
      if (!secrets.Available() || !blueprint.scopes.length) throw new Error()
      listener = listen(url => { if (attempt === revision) void accept(url) }, () => {
        if (attempt === revision) {
          reset()
          show("expired", "The sign-in link expired.")
        }
      })
      const challenge = await listener.ready
      if (!aligned() || attempt !== revision) return
      if (!Number.isInteger(challenge.port) || challenge.port < 1 || challenge.port > 65535 ||
          ![challenge.verifier, challenge.challenge, challenge.state].every(s => random.test(s))) throw new Error()
      const redirect = `http://127.0.0.1:${challenge.port}/callback`
      const result = await http.FetchAsync<{ client_id: string }>({
        method: "POST", url: base + "/oauth/register", timeout: 20,
        json: { client_name: blueprint.name, redirect_uris: [redirect], token_endpoint_auth_method: "none",
          application_type: "native", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] },
      })
      if (!aligned() || attempt !== revision) return
      const client = result.json?.client_id
      if (!result.ok || !validToken(client)) throw new Error()
      const url = base + "/oauth/authorize?" + form({
        client_id: client, redirect_uri: redirect, response_type: "code", scope: blueprint.scopes.join(" "),
        resource, state: challenge.state, code_challenge: challenge.challenge, code_challenge_method: "S256",
      })
      pending = { ...challenge, client, redirect, url }
      show("waiting")
      reopen()
    } catch {
      if (attempt !== revision) return
      reset()
      show("error", "Couldn’t open sign-in. Check your connection, keychain and Python installation.")
    }
  }

  function validWorkspace(value: string) {
    return /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value)
  }

  async function choose(workspace: string, verify: () => Promise<unknown>) {
    sync()
    if (!credential || phase !== "workspace") return
    const granted = credential.scopes
    if (blueprint.scopes.some(scope => !granted.includes(scope))) {
      return show("workspace", "Some permissions are missing. Sign out and approve the requested access to continue.")
    }
    if (!validWorkspace(workspace)) return show("workspace", "Enter the workspace ID approved in your browser.")
    const attempt = ++revision
    credential = { ...credential, workspace }
    try {
      await verify()
      if (!aligned() || attempt !== revision) return
      await save(credential)
      if (aligned() && attempt === revision) show("ready")
    } catch {
      if (attempt !== revision) return
      credential = { ...credential, workspace: "" }
      revision++
      show("workspace", "Check the approved workspace ID and access, then try again.")
    }
  }

  async function forget(attempt: number) {
    removePending = true
    try {
      await save()
      removePending = false
    } catch {
      if (attempt === revision) show("error", "Unlock your keychain and retry removing the saved sign-in.")
    }
  }

  async function expire() {
    const attempt = reset()
    show("expired", "Sign in again to continue.")
    await forget(attempt)
  }

  async function renew(previous: Credential) {
    try {
      const refreshed = await token(previous.client, { grant_type: "refresh_token", refresh_token: previous.refresh }, previous.workspace)
      const next = refreshed.workspaceName || !previous.workspaceName ? refreshed : { ...refreshed, workspaceName: previous.workspaceName }
      if (!aligned() || credential !== previous) return
      if (previous.scopes.some(scope => !next.scopes.includes(scope))) throw new Error()
      await save(next)
      if (credential === previous) credential = next
    } catch {
      if (credential === previous) await expire()
    }
  }

  async function post(request: RpcRequest, idempotency?: string, active = () => true): Promise<Result> {
    const attempt = revision
    const current = () => active() && attempt === revision && aligned()
    if (!current()) return { status: 401 }
    if (camp) {
      const bridge = account() ?? camp
      if (typeof bridge?.sidebarRequest !== "function" || typeof bridge.result !== "function") return { status: 503 }
      if (request.method === "tools/call" && request.params.name === "smore_submit_reddit_outreach") {
        const args = request.params.arguments as { idempotency_key?: string }
        if (!idempotency || args?.idempotency_key !== idempotency) return { status: 403 }
      }
      const rpc = JSON.stringify(request)
      if (!current()) return { status: 401 }
      const live = () => account() ?? bridge
      const id = idempotency ? live().sidebarRequest!(rpc, idempotency) : live().sidebarRequest!(rpc)
      if (typeof id !== "string" || !id) return { status: 403 }
      for (let poll = 0; poll < 300; poll++) {
        if (poll) await task.wait(0.2)
        if (!current()) return { status: 401 }
        const raw = live().result!(id)
        if (raw === null) continue
        if (!current()) return { status: 401 }
        try {
          const result: Result = JSON.parse(raw)
          if (result?.status === 0 || (Number.isInteger(result?.status) && result.status >= 100 && result.status <= 599)) {
            return { status: result.status, json: result.json }
          }
        } catch {}
        return { status: 502 }
      }
      return { status: 504 }
    }
    const previous = credential
    if (!previous?.workspace) return { status: 401 }
    const send = (grant: Credential) => http.FetchAsync({
      url: resource, method: "POST", timeout: 30, json: request,
      headers: { Authorization: `Bearer ${grant.access}`, "X-Workspace-ID": grant.workspace,
        Accept: "application/json, text/event-stream", ...(idempotency ? { "Idempotency-Key": idempotency } : {}) },
    })
    let result = await send(previous)
    if (!current()) return { status: 401 }
    if (result.status === 401 && phase === "ready") {
      if (previous === credential) {
        refresh ??= renew(previous).finally(() => { if (attempt === revision) refresh = undefined })
        await refresh
      }
      if (!current() || !credential) return { status: 401 }
      result = await send(credential)
      if (result.status === 401 && current()) await expire()
    }
    return current() ? result : { status: 401 }
  }

  async function signOut() {
    sync()
    if (disposed) return
    if (camp) return openAccount()
    const previous = credential
    const attempt = reset()
    show("signed_out")
    if (previous || removePending) await forget(attempt)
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
    if (attempt !== revision) return
    show(phase, `${message} To revoke access, open S’more Settings → Connections. Under MCP and API, remove ${blueprint.name} for this device.`.trim())
    try { open(base + "/app/settings/connections") } catch {}
  }

  return { start, accept, reopen, restore, choose, signOut, post, rebind, aligned, openAccount,
    dispose() { disposed = true; reset(); camp = null; phase = "signed_out" },
    cancel() { if (phase === "waiting") return signOut() },
    get removalFailed() { sync(); return removePending && phase === "error" },
    get phase() { sync(); return phase }, get revision() { sync(); return revision }, get message() { sync(); return message },
    get waiting() { sync(); return !!pending }, get workspace() { sync(); return camp?.workspaceId ?? credential?.workspace ?? "" },
    get workspaceName() { sync(); return workspaceTitle(camp?.workspaceName ?? camp?.name) || workspaceTitle(credential?.workspaceName) },
    get camp() { sync(); return camp },
    get scopes() { sync(); return camp ? blueprint.scopes.slice() : credential?.scopes.slice() ?? [] },
  }
}

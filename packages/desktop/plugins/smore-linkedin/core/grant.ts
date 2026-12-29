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
  scopes: string[]
}

interface Credential {
  resource: string
  client: string
  access: string
  refresh: string
  scopes: string[]
  workspace: string
  camp?: string
}

export interface CampAccount { profile: string; workspaceId: string }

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
                      account: () => CampAccount | null | undefined = () => undefined, openAccount = () => {}) {
  const base = origin(blueprint.developmentOrigin)
  const resource = base + "/api/v1/mcp"
  const key = `smore.oauth.${blueprint.id}`
  const full = [...new Set(blueprint.scopes)]
  const required = full.filter(scope => !blueprint.optionalScopes?.includes(scope))
  let phase: Phase = "signed_out"
  let pending: Pending | undefined
  let listener: Listener | undefined
  let credential: Credential | undefined
  let refresh: Promise<void> | undefined
  let revision = 0
  let writes = Promise.resolve()
  let message = ""
  let removePending = false
  let camp = account()

  function aligned() {
    const now = account()
    return now && camp ? now.workspaceId === camp.workspaceId && now.profile === camp.profile : now === camp
  }

  function binding() {
    return camp ? JSON.stringify([camp.profile, camp.workspaceId]) : undefined
  }

  function rebind() {
    if (aligned()) return
    reset()
    camp = account()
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
    if (camp === null || !aligned() || removePending || credential || phase === "waiting") return
    const attempt = revision
    try {
      if (!secrets.Available()) throw new Error()
      await writes
      if (attempt !== revision || !aligned()) return
      const raw = await secrets.GetAsync(key)
      if (attempt !== revision || !aligned() || !raw) return
      const data: Credential = JSON.parse(raw)
      if (data.camp !== binding() || (camp && data.workspace && data.workspace !== camp.workspaceId)) return
      if (data.resource !== resource || !validToken(data.client) || !validToken(data.access) || !validToken(data.refresh) ||
          !Array.isArray(data.scopes) || !data.scopes.every(s => typeof s === "string") ||
          typeof data.workspace !== "string" || (data.workspace && !validWorkspace(data.workspace))) throw new Error()
      if (!permitted(data.scopes, full)) return expire()
      revision++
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
    if (camp === null || !aligned()) throw new Error("Sign in again")
    const marker = binding()
    const response = await http.FetchAsync({
      method: "POST", url: base + "/oauth/token", timeout: 20,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form({ ...params, client_id: client, resource }),
    })
    const data = response.json
    if (!response.ok || data?.resource !== resource || data.token_type !== "Bearer" ||
        !validToken(data.access_token) || !validToken(data.refresh_token) || typeof data.scope !== "string") throw new Error("Sign in again")
    return { resource, client, access: data.access_token as string, refresh: data.refresh_token as string,
      scopes: [...new Set((data.scope as string).trim().split(/\s+/))], workspace, camp: marker }
  }

  async function accept(url: string) {
    const request = pending
    if (!request || !aligned()) return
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
      if (attempt !== revision || !aligned()) return
      if (!permitted(grant.scopes, request.scopes)) {
        return show("error", "The permissions didn’t match. Sign in again and approve the required access.")
      }
      credential = grant
      await save(grant)
      if (attempt !== revision) return
      show("workspace")
    } catch {
      if (attempt !== revision) return
      credential = undefined
      show("error", "Sign-in failed. Check your connection and keychain.")
    }
  }

  function reopen() {
    if (pending) {
      try { open(pending.url) } catch { show("waiting", "Choose Open again to continue in your browser.") }
    }
  }

  async function start(mode: "full" | "limited" = "full") {
    if (credential || removePending) return
    if (!aligned()) return rebind()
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
      listener = listen(url => { if (attempt === revision) void accept(url) }, () => {
        if (attempt === revision) {
          reset()
          show("expired", "The sign-in link expired.")
        }
      })
      const challenge = await listener.ready
      if (attempt !== revision || !aligned()) return
      if (!Number.isInteger(challenge.port) || challenge.port < 1 || challenge.port > 65535 ||
          ![challenge.verifier, challenge.challenge, challenge.state].every(s => random.test(s))) throw new Error()
      const redirect = `http://127.0.0.1:${challenge.port}/callback`
      const result = await http.FetchAsync<{ client_id: string }>({
        method: "POST", url: base + "/oauth/register", timeout: 20,
        json: { client_name: blueprint.name, redirect_uris: [redirect], token_endpoint_auth_method: "none",
          application_type: "native", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] },
      })
      if (attempt !== revision || !aligned()) return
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
      if (attempt !== revision) return
      reset()
      show("error", "Couldn’t open sign-in. Check your connection, keychain and Python installation.")
    }
  }

  function validWorkspace(value: string) {
    return /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value)
  }

  async function choose(workspace: string, verify: () => Promise<unknown>) {
    if (!credential || credential.workspace || phase !== "workspace" || !aligned()) return
    if (!validWorkspace(workspace) || (camp && workspace !== camp.workspaceId)) {
      return show("workspace", "Choose the same workspace you approved in your browser.")
    }
    const attempt = ++revision
    credential = { ...credential, workspace }
    try {
      await verify()
      if (attempt !== revision || !aligned()) return
      await save(credential)
      if (attempt === revision) show("ready")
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
      const next = await token(previous.client, { grant_type: "refresh_token", refresh_token: previous.refresh }, previous.workspace)
      if (credential !== previous || !aligned()) return
      if (!permitted(next.scopes, previous.scopes) || previous.scopes.some(scope => !next.scopes.includes(scope))) throw new Error()
      await save(next)
      if (credential === previous) credential = next
    } catch {
      if (credential === previous) await expire()
    }
  }

  async function post(request: RpcRequest, idempotency?: string, active = () => true): Promise<Result> {
    const current = credential
    if (!active() || !aligned() || !current?.workspace || (phase !== "ready" && request.method !== "tools/list")) return { status: 401 }
    const attempt = revision
    const send = (grant: Credential) => http.FetchAsync({
      url: resource, method: "POST", timeout: 30, json: request,
      headers: { Authorization: `Bearer ${grant.access}`, "X-Workspace-ID": grant.workspace,
        Accept: "application/json, text/event-stream", ...(idempotency ? { "Idempotency-Key": idempotency } : {}) },
    }).catch(() => ({ status: 0 }))
    let result = await send(current)
    if (!active() || !aligned() || attempt !== revision) return { status: 401 }
    if (result.status === 401 && phase === "ready") {
      if (current === credential) {
        refresh ??= renew(current).finally(() => { if (attempt === revision) refresh = undefined })
        await refresh
      }
      if (!active() || !aligned() || !credential || attempt !== revision) return { status: 401 }
      result = await send(credential)
      if (result.status === 401 && active() && attempt === revision) await expire()
    }
    return active() && aligned() && attempt === revision ? result : { status: 401 }
  }

  async function signOut() {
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

  return { start, accept, reopen, restore, choose, signOut, post, dispose: reset, rebind, aligned, openAccount,
    get camp() { return camp },
    cancel() { if (phase === "waiting") return signOut() },
    get removalFailed() { return removePending && phase === "error" },
    get phase() { return phase }, get revision() { return revision }, get message() { return message },
    get waiting() { return !!pending }, get workspace() { return credential?.workspace ?? "" },
    get scopes() { return credential?.scopes.slice() ?? [] },
    get limited() {
      const granted = credential?.scopes
      return !!granted && full.some(scope => !granted.includes(scope))
    },
  }
}

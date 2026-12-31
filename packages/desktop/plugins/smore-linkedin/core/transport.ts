import type { BeforeSend, Dispatch, Receipt, RpcRequest, Session } from "./types"

export function Transport(grant: Session, current = () => true) {
  let next = 0
  let logged = false

  async function rpc(method: RpcRequest["method"], params: RpcRequest["params"], key?: string, beforeSend?: BeforeSend, dispatch?: Dispatch) {
    if (!current() || !grant.workspace) {
      if (!logged) {
        logged = true;
        console.warn("smore-linkedin: S’more request refused before sending: " + (!current() ? "session changed" : "no workspace"));
      }
      throw { status: 401 }
    }
    if (key !== undefined && (typeof key !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(key))) throw { code: "invalid_key" }
    const revision = grant.revision
    const workspace = grant.workspace
    const active = () => current() && revision === grant.revision && workspace === grant.workspace
    const id = ++next
    const answer = await grant.post({ jsonrpc: "2.0", method, id, params }, key, active, beforeSend, dispatch).catch(() => {
      throw { status: active() ? 0 : 401 }
    })
    if (!dispatch?.receipt && !active()) throw { status: 401 }
    if ("withheld" in answer) throw answer.withheld
    if (answer.status < 200 || answer.status >= 300) {
      const challenge = answer.headers?.["www-authenticate"] ?? answer.headers?.["WWW-Authenticate"] ?? ""
      const denied = /\berror\s*=\s*"?insufficient_scope\b/i.test(challenge)
      throw { status: answer.status, data: answer.json ?? answer.text, code: denied ? "insufficient_scope" : "" }
    }
    const body = answer.json as { id?: number; jsonrpc?: string; result?: unknown; error?: unknown }
    if (body?.jsonrpc !== "2.0" || body.id !== id || ("error" in body) === ("result" in body)) {
      throw { code: "invalid_response" }
    }
    if ("error" in body) throw body.error
    return body.result
  }

  return { rpc, get revision() { return grant.revision }, get scopes(): readonly string[] { return current() ? grant.scopes : [] },
    get workspace() { return current() ? grant.workspace : "" } }
}

export async function pollReceipt(read: () => Promise<Receipt>, wait: (seconds: number) => Promise<unknown>,
                                  current: () => boolean, attempts = 4) {
  let last: Receipt = { state: "checking" }
  for (let i = 0; i < attempts && current(); i++) {
    if (i) await wait(2 ** i)
    if (!current()) break
    last = await read()
    if (last.state === "sent" || last.state === "blocked") break
  }
  return last
}

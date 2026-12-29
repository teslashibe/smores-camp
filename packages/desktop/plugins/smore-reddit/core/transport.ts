import type { Receipt, RpcRequest, Session } from "./types"

export function Transport(grant: Session, current = () => true) {
  let next = 0

  async function rpc(method: RpcRequest["method"], params: RpcRequest["params"], key?: string) {
    if (!current() || !grant.workspace) throw { status: 401 }
    if (key !== undefined && !/^[A-Za-z0-9._:-]{1,128}$/.test(key)) throw { code: "invalid_key" }
    const revision = grant.revision
    const id = ++next
    const answer = await grant.post({ jsonrpc: "2.0", method, id, params }, key, current).catch(() => {
      throw { status: 0 }
    })
    if (!current() || revision !== grant.revision) throw { status: 401 }
    if (answer.status < 200 || answer.status >= 300) {
      const challenge = answer.headers?.["www-authenticate"] ?? ""
      throw { status: answer.status, data: answer.json, code: challenge.includes("insufficient_scope") ? "missing_scope" : "" }
    }
    const body = answer.json as { id?: number; jsonrpc?: string; result?: unknown; error?: unknown }
    if (body?.jsonrpc !== "2.0" || body.id !== id || ("error" in body) === ("result" in body)) {
      throw { code: "invalid_response" }
    }
    if ("error" in body) throw body.error
    return body.result
  }

  return { rpc, get revision() { return grant.revision }, get scopes() { return grant.scopes },
    get workspace() { return grant.workspace } }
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

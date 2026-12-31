import { Contract, linkedInWorkspace } from "./contract"
import { Grant } from "./grant"
import { Transport } from "./transport"
import type { Blueprint, Contract as API } from "./types"
import type { CampaignChoice } from "../adapter"

const tool = "smore_create_workspace_campaign"

export function campaignAccess(blueprint: Blueprint, workspace: string, http: HttpService, listen: Parameters<typeof Grant>[3],
    open: (url: string) => void, current: () => boolean, changed: () => void, manualRevoke: () => void) {
  const config: Blueprint = {
    ...blueprint, id: `${blueprint.id}-campaign`, name: `${blueprint.name} campaign creation`,
    scopes: ["linkedin:outreach:read", "admin:write"], optionalScopes: [], requiredTools: [tool],
    toolScopes: { [tool]: ["admin:write"] }, permits: name => name === tool || name === "smore_list_linkedin_connections",
  }
  const transient = { Available: () => true, GetAsync: async () => null, SetAsync: async () => true, DeleteAsync: async () => true }
  let resolve: (api?: API) => void
  let reject: (error: Error) => void
  let ended = false
  const access = new Promise<API | undefined>((yes, no) => { resolve = yes; reject = no })
  function notify() {
    if (ended) return
    if (!current()) return cancel()
    if (grant.phase === "workspace" && !grant.workspace && !grant.message) {
      void grant.discover((result, base) => linkedInWorkspace(result, base) === workspace ? workspace : "", api.tools)
    } else if (grant.phase === "ready" && grant.workspace === workspace) {
      resolve(api)
    } else if (grant.phase !== "waiting") {
      reject(new Error("Couldn’t verify campaign creation access. Choose an existing campaign or approve as an owner or admin of this workspace."))
    }
    changed()
  }
  const grant = Grant(config, transient, http, listen, url => {
    if (!ended) open(url)
    else if (current()) manualRevoke()
  }, notify)
  const api = Contract(config, Transport(grant, () => !ended && current()))
  function cancel() {
    if (ended) return
    ended = true
    resolve()
    void grant.signOut().finally(() => grant.dispose())
  }
  return {
    cancel, reopen: grant.reopen, paste: grant.accept,
    get waiting() { return grant.waiting },
    async authorize() {
      if (!current() || ended) return
      void grant.start()
      return access
    },
  }
}

export async function createCampaign(api: API, name: string, key: string, verify: () => void): Promise<CampaignChoice> {
  verify()
  const result = await api.call<{ id: string; name: string; type: string; status: string }>(tool,
    { name, type: "lead_list", idempotency_key: key }, key, async () => verify())
  verify()
  if (!result || typeof result.id !== "string" || !result.id.trim() || result.name !== name ||
      result.status !== "active" || result.type !== "lead_list") {
    throw new Error("Couldn’t confirm the new campaign. Refresh Lists before trying again.")
  }
  return { id: result.id, name }
}

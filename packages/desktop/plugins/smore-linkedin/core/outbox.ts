import { citedSignal, dedupe, profile, workspaceCampaigns, writingMinimum, validateLead, type Lead, type Sender } from "../adapter"
import type { Contract } from "./types"
import { text as nonempty, type Card, type QueueStore } from "./queue"

const fields = new Set(["name", "headline", "company", "profile_url", "signal_type", "signal_summary", "source_url",
  "observed_at", "invitation_note", "first_message"])
const envelope = new Set(["workspace", "connection", "member", "session", "leads", "name", "campaign", "confirmed"])

export function listKey(card: Card) {
  return card.list?.id ?? "unfiled"
}

export function listGroups(cards: Card[]) {
  const groups = new Map<string, Card[]>()
  for (const card of cards) {
    const key = listKey(card)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(card)
  }
  return [...groups].map(([id, rows]) => ({ id, name: rows[0].list?.name ?? "Unfiled leads", rows }))
}

export async function importDrafts(app: Pick<AppService, "ReadDataFileAsync" | "DeleteDataFileAsync">, api: Contract,
    queue: ReturnType<typeof QueueStore>, workspace: string, session: string, sender: Sender, verify: () => void,
    id: () => string, noteLimit = 300) {
  if (!/^ses_[a-zA-Z0-9_-]{1,120}$/.test(session)) throw new Error("Open a local session to import drafts.")
  const file = `drafts-${session}.json`
  const text = await app.ReadDataFileAsync(file)
  if (text === null) return 0
  if (text.length > 5000000) throw new Error("Shorten this draft batch.")
  const data = JSON.parse(text)
  if (data?.session !== session || Object.keys(data).some(k => !envelope.has(k)) || data.workspace !== workspace ||
      data.connection !== sender.connection_id || !nonempty(data.name) || data.name.length > 160 || /[\p{Cc}]/u.test(data.name) ||
      typeof data.confirmed !== "boolean" || typeof data.campaign !== "string" ||
      data.member !== sender.member_urn || !Array.isArray(data.leads) || !data.leads.length || data.leads.length > 1000) {
    throw new Error("Check the workspace, sender and session for these drafts.")
  }
  const leads: Lead[] = data.leads.map((row: unknown): Lead => {
    if (!citedSignal(row) || Object.keys(row).some(k => !fields.has(k)) || Date.parse(row.observed_at) > Date.now() ||
        ((row.invitation_note || row.first_message) && validateLead(row, noteLimit))) throw new Error("Check the draft and its source.")
    return row
  })
  verify()
  if (leads.some(row => row.invitation_note || row.first_message) && (!data.confirmed || !await writingMinimum(api, sender))) {
    throw new Error("Write the first 100 invitations and 100 second messages yourself. Import these profiles with both fields blank.")
  }
  verify()
  const campaign = data.campaign ? (await workspaceCampaigns(api)).find(c => c.id === data.campaign) : undefined
  if (data.campaign && !campaign) throw new Error("Check the campaign in S’more.")
  verify()
  const { rows } = await dedupe<Lead>(api, leads)
  verify()
  const list = { id: id(), name: data.name.trim(), member: sender.member_urn }
  let added = 0
  await queue.update(q => {
    const existing = new Set(q.cards.map(card => profile(card.profile_url)))
    for (const row of rows) {
      const url = profile(row.profile_url)
      if (existing.has(url)) continue
      existing.add(url)
      q.cards.push({ ...row, list, campaign, connection_id: sender.connection_id, row_id: id(), state: "new", detail: "" })
      added++
    }
  }, verify)
  verify()
  if (await app.ReadDataFileAsync(file) === text) {
    verify()
    if (!await app.DeleteDataFileAsync(file)) throw new Error("Couldn’t remove the imported file. Check the Outbox before retrying.")
  }
  return added
}

import type { Contract } from "./types"
import type { CampaignChoice } from "../adapter"
import type { Conversation } from "../inbox"
import type { Card, CrmStatus } from "./queue"

export type Period = 7 | 30 | 90
export type Totals = { invited: number; accepted: number; replied: number }
export type Activity = Totals & { from: number; to: number; daily: number[] }
export type Overview = { period: Period; zone: string; current?: Activity; prior?: Activity; loaded?: boolean }
export type Person = {
  id: string; name: string; title: string; company: string; url: string; state: string
  invited: string; accepted: string; replied: string; campaign?: CampaignChoice
}
export type Directory = { people?: Person[]; campaigns?: CampaignChoice[]; loading: boolean }

const personFields = ["name", "title", "company", "url", "state", "invited", "accepted", "replied"] as const

export function sharedPersonFields(previous?: readonly Person[]) {
  const campaigns = new Map<string, CampaignChoice>()
  const fields = new Map<string, string>()
  const contacts = new Map<string, Person>()
  for (const p of previous ?? []) contacts.set(p.id, p)
  function share(value: string) {
    const previous = fields.get(value)
    if (previous !== undefined) return previous
    if (fields.size < 512) fields.set(value, value)
    return value
  }
  return (p: Person) => {
    const prior = contacts.get(p.id)
    if (prior) {
      p.id = prior.id
      let unchanged = prior.campaign?.id === p.campaign?.id && prior.campaign?.name === p.campaign?.name
      if (unchanged) p.campaign = prior.campaign
      for (const k of personFields) {
        if (prior[k] === p[k]) p[k] = prior[k]
        else unchanged = false
      }
      if (unchanged) return prior
    }
    if (p.campaign) {
      const campaign = campaigns.get(p.campaign.id)
      if (campaign?.name === p.campaign.name) p.campaign = campaign
      else if (campaigns.size < 1000) campaigns.set(p.campaign.id, p.campaign)
    }
    p.state = share(p.state)
    p.title = share(p.title)
    p.company = share(p.company)
    p.invited = share(p.invited)
    p.accepted = share(p.accepted)
    p.replied = share(p.replied)
    return p
  }
}

export function cardCampaign(c: Card, campaigns?: readonly CampaignChoice[]): CampaignChoice | undefined {
  if (c.campaign) return c.campaign
  if (c.pendingCampaign) {
    const name = c.pendingCampaign
    let match: CampaignChoice | undefined
    for (const campaign of campaigns ?? []) {
      if (campaign.name !== name) continue
      if (match) return { id: `local:${name}`, name }
      match = campaign
    }
    return match ?? { id: `local:${name}`, name }
  }
  if (c.list && !c.key) return { id: `list:${c.list.id}`, name: c.list.name }
}

export function cardStatus(c: Card): CrmStatus {
  if (c.crm) return c.crm
  if (c.state === "enrolled" || c.state === "checking") return "Working"
  if (c.state === "skipped" || c.state === "blocked") return "Unqualified"
  return c.invitation_note.trim() && (c.campaign || c.pendingCampaign || c.list) ? "Open" : "New"
}

export function matchesLead(c: Card, state: { campaignFilter?: CampaignChoice; campaigns?: CampaignChoice[]; personFilter?: string; leadSearch?: Editor }) {
  const query = state.leadSearch?.Text().trim().toLowerCase()
  return (!state.campaignFilter || (cardCampaign(c, state.campaigns)?.id ?? "") === state.campaignFilter.id) &&
    (!state.personFilter || state.personFilter === "All" || cardStatus(c) === state.personFilter) &&
    (!query || [c.name, c.company, c.headline, c.list?.name, c.pendingCampaign, c.campaign?.name].some(s => s?.toLowerCase().includes(query)))
}

export function personStatus(p: Person, override?: CrmStatus): CrmStatus {
  if (override) return override
  if (p.state === "stopped" || p.state === "invite_failed") return "Unqualified"
  if (p.replied || p.accepted || p.invited) return "Working"
  return "New"
}

const day = 86400000

export function periods(days: Period, zone: string, now = Date.now()) {
  function windows(zone: string, local: (ms: number) => number) {
    const end = local(now)
    const midnight = Math.floor(end / day) * day
    function instant(wall: number) {
      let ms = wall
      for (let i = 0; i < 3; i++) ms += wall - local(ms)
      return ms
    }
    return {
      zone, current: { from: instant(midnight - (days - 1) * day), to: now, start: midnight - (days - 1) * day },
      prior: { from: instant(midnight - (2 * days - 1) * day), to: instant(end - days * day), start: midnight - (2 * days - 1) * day },
    }
  }
  try {
    const clock = new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
      hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    return windows(zone, ms => {
      const parts = Object.fromEntries(clock.formatToParts(ms).map(p => [p.type, Number(p.value)]))
      return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second, ms % 1000)
    })
  } catch { return windows("UTC", ms => ms) }
}

function count(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0
}

export async function overview(api: Contract, sender: string, period: Period, zone: string): Promise<Overview> {
  const ranges = periods(period, zone)
  async function read({ from, to, start }: typeof ranges.current): Promise<Activity> {
    const query = { mode: "activity", time_zone: ranges.zone, sender_urn: sender,
      from: new Date(from).toISOString(), to: new Date(to).toISOString() }
    const data = await api.call<{ filters: typeof query; invitations_sent: number; accepted_connections: number;
      people_who_replied: number; daily: { day: string; invited: number }[] }>("smore_get_linkedin_outbound_stats", query)
    const { filters, invitations_sent: invited, accepted_connections: accepted, people_who_replied: replied } = data
    if (filters?.sender_urn !== sender || filters.mode !== query.mode || filters.time_zone !== query.time_zone ||
        Date.parse(filters.from) !== from || Date.parse(filters.to) !== to || !count(invited) || !count(accepted) || !count(replied)) {
      throw new Error("Couldn’t verify LinkedIn activity.")
    }
    const daily = Array<number>(period).fill(0)
    for (const row of data.daily ?? []) {
      const index = (Date.parse(row.day) - start) / day
      if (count(index) && index < period && count(row.invited)) daily[index] = row.invited
    }
    return { from, to, invited, accepted, replied, daily: daily.reduce((a, b) => a + b, 0) === invited ? daily : [] }
  }
  const [current, prior] = await Promise.all([read(ranges.current).catch(() => undefined), read(ranges.prior).catch(() => undefined)])
  return { period, zone: ranges.zone, current, prior }
}

export function meetings(rows: Conversation[], period?: Activity) {
  if (!period) return
  const booked = new Set<string>()
  for (const row of rows) {
    if (row.conversation_state !== "meeting_booked") continue
    const stamp = Date.parse(row.conversation_state_at ?? "")
    if (!Number.isFinite(stamp) || !row.urn) return
    if (stamp >= period.from && stamp < period.to) booked.add(row.urn)
  }
  return booked.size
}

type CampaignRow = CampaignChoice & Totals & { people: number; outbox: number }

export function campaignGroups(directory: Directory, cards: readonly Card[] = [], local: readonly CampaignChoice[] = []) {
  const byId = new Map<string, CampaignRow>()
  function group(c: CampaignChoice) {
    const existing = byId.get(c.id)
    if (existing) return existing
    const row = { ...c, invited: 0, accepted: 0, replied: 0, people: 0, outbox: 0 }
    byId.set(c.id, row)
    return row
  }
  for (const c of directory.campaigns ?? []) group(c)
  for (const c of local) if (!directory.campaigns?.some(item => item.name === c.name)) group(c)
  const slugOf = (url: string) => /linkedin\.com\/in\/([^/?#\s]+)/i.exec(url)?.[1]?.toLowerCase() ?? ""
  const profiles = new Set<string>()
  for (const card of cards) {
    const choice = cardCampaign(card, directory.campaigns)
    if (!choice && card.state !== "enrolled" && card.state !== "new") continue
    const row = group(choice ?? { id: "", name: "Account campaign only" })
    const slug = slugOf(card.profile_url)
    if (!slug || !profiles.has(`${row.id}:${slug}`)) {
      if (slug) profiles.add(`${row.id}:${slug}`)
      row.people++
    }
    if (card.state === "new" && card.crm !== "Unqualified") row.outbox++
  }
  for (const person of directory.people ?? []) {
    if (!person.campaign && !person.invited) continue
    const row = group(person.campaign ?? { id: "", name: "Account campaign only" })
    if (!profiles.size || !profiles.delete(`${row.id}:${slugOf(person.url)}`)) row.people++
    if (!person.invited) continue
    row.invited++
    if (person.accepted) row.accepted++
    if (person.replied) row.replied++
  }
  const ready: CampaignRow[] = []
  const other: CampaignRow[] = []
  for (const row of byId.values()) {
    if (row.outbox) ready.push(row)
    else other.push(row)
  }
  const byName = (a: CampaignRow, b: CampaignRow) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
  ready.sort((a, b) => b.outbox - a.outbox || byName(a, b))
  other.sort(byName)
  return { ready, other }
}

export function campaignRows(directory: Directory, cards: readonly Card[] = [], local: readonly CampaignChoice[] = []) {
  const { ready, other } = campaignGroups(directory, cards, local)
  return ready.concat(other)
}

import type { CampaignChoice } from "../adapter"
import type { Activity, Overview, Period, Person } from "./dashboard"
import type { Panel } from "./panel"

type Account = NonNullable<Panel["account"]>
export type CachedDashboard = {
  directory?: { at: number; people: Person[]; campaigns: CampaignChoice[] }
  account?: { at: number; value: Account }
  overviews: Partial<Record<Period, { at: number; value: Overview }>>
}
type Entry = CachedDashboard & { key: string; at: number }
type Storage = Pick<AppService, "ReadDataFileAsync" | "WriteDataFileAsync">
const path = "dashboard-v1.json"
const hour = 3600000
const limit = 8000000
const periods: Period[] = [7, 30, 90]
const recent = (at: unknown, max = 7 * 24 * hour): at is number =>
  typeof at === "number" && Number.isSafeInteger(at) && at > 0 && at <= Date.now() && Date.now() - at < max
const content = (value: unknown) => typeof value === "string" && !!value.trim() && !/[\u0000\ud800-\udfff]/u.test(value)
const number = (value: unknown, min = 0) => typeof value === "number" && Number.isSafeInteger(value) && value >= min
const date = (value: unknown) => value === "" || typeof value === "string" && Number.isFinite(Date.parse(value))

function campaigns(value: unknown): value is CampaignChoice[] {
  return Array.isArray(value) && value.length <= 1000 && value.every(c => c && content(c.id) && content(c.name)) &&
    new Set(value.map(c => c.id)).size === value.length
}

function people(value: unknown): value is Person[] {
  return Array.isArray(value) && value.length <= 25000 && value.every(p => p && content(p.id) && content(p.name) &&
    typeof p.title === "string" && typeof p.company === "string" && content(p.state) && typeof p.url === "string" &&
    date(p.invited) && date(p.accepted) && date(p.replied) && (p.campaign === undefined || p.campaign && content(p.campaign.id) && content(p.campaign.name))) &&
    new Set(value.map(p => p.id)).size === value.length
}

function activity(value: unknown, period: Period): value is Activity {
  const item = value as Activity
  return !!item && typeof item === "object" && number(item.from, 1) && number(item.to, item.from) &&
    number(item.invited) && number(item.accepted) && number(item.replied) &&
    Array.isArray(item.daily) && (item.daily.length === 0 || item.daily.length === period &&
      item.daily.every(n => number(n)) && item.daily.reduce((a, b) => a + b, 0) === item.invited)
}

function totals(value: unknown, period: Period): value is Overview {
  const item = value as Overview
  return !!item && item.period === period && item.loaded === true && content(item.zone) &&
    (item.current === undefined || activity(item.current, period) && item.current.to - item.current.from >= (period - 1) * 86400000) &&
    (item.prior === undefined || activity(item.prior, period) && item.prior.to - item.prior.from >= (period - 1) * 86400000)
}

function parse(value: unknown): Entry | undefined {
  if (!value || typeof value !== "object") return
  const entry = value as Entry
  if (!content(entry.key) || !recent(entry.at)) return
  const directory = entry.directory && recent(entry.directory.at) && people(entry.directory.people) && campaigns(entry.directory.campaigns) ? entry.directory : undefined
  const account = entry.account && recent(entry.account.at) && entry.account.value && content(entry.account.value.status) &&
    content(entry.account.value.name) && number(entry.account.value.follow_up_delay_seconds) ? entry.account : undefined
  const overviews: CachedDashboard["overviews"] = {}
  if (entry.overviews && typeof entry.overviews === "object") {
    for (const period of periods) {
      const saved = entry.overviews[period]
      if (saved && recent(saved.at) && totals(saved.value, period)) overviews[period] = saved
    }
  }
  if (!directory && !account && !Object.keys(overviews).length) return
  return { key: entry.key, at: entry.at, ...(directory ? { directory } : {}), ...(account ? { account } : {}), overviews }
}

export function DashboardCache(app: Storage, lock: StoreValue<boolean>, scope: string, connection: string, member: string) {
  const key = JSON.stringify([scope, connection, member])
  let entry: Entry | undefined
  let pending: Promise<void> = Promise.resolve()
  async function entries(): Promise<Entry[]> {
    const data = JSON.parse(await app.ReadDataFileAsync(path) || "[]")
    if (!Array.isArray(data)) return []
    return data.map(parse).filter((row): row is Entry => !!row)
  }
  async function load() {
    try {
      const found = (await entries()).find(row => row.key === key)
      if (!found) return
      entry = found
      return { ...(found.directory ? { directory: found.directory } : {}), ...(found.account ? { account: found.account } : {}),
        overviews: found.overviews }
    } catch { return }
  }
  function save() {
    pending = pending.then(async () => {
      if (!entry || lock.Get()) return
      lock.Set(true)
      try {
        const others = await entries().catch(() => [])
        if (others.some(row => row.key === key && row.at > entry!.at)) return
        const next = [entry, ...others.filter(row => row.key !== key)].slice(0, 4)
        let data = JSON.stringify(next)
        while (data.length > limit && next.length > 1) {
          next.pop()
          data = JSON.stringify(next)
        }
        if (data.length > limit && entry?.directory) delete entry.directory
        data = JSON.stringify(next)
        if (data.length <= limit) await app.WriteDataFileAsync(path, data)
      } catch { return }
      finally { lock.Set(false) }
    }).catch(() => {})
    return pending
  }
  function update(active: () => boolean, change: (value: Entry) => void) {
    if (!active()) return
    entry ??= { key, at: Date.now(), overviews: {} }
    change(entry)
    entry.at = Date.now()
    return save()
  }
  return {
    load,
    directory(value: { people: Person[]; campaigns: CampaignChoice[] }, active: () => boolean) {
      return update(active, row => { row.directory = { at: Date.now(), people: value.people, campaigns: value.campaigns } })
    },
    account(value: Account, active: () => boolean) {
      const { status, name, follow_up_delay_seconds } = value
      return update(active, row => { row.account = { at: Date.now(), value: { status, name, follow_up_delay_seconds } } })
    },
    overview(period: Period, value: Overview, active: () => boolean) {
      return update(active, row => { row.overviews = { ...row.overviews, [period]: { at: Date.now(), value } } })
    },
  }
}

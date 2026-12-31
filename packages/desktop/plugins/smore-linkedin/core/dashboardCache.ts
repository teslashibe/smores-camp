import type { CampaignChoice } from "../adapter"
import type { Activity, Overview, Period, Person } from "./dashboard"
import type { Panel } from "./panel"

type Account = NonNullable<Panel["account"]>
export type CachedDashboard = {
  directory?: { at: number; people: Person[]; campaigns: CampaignChoice[] }
  account?: { at: number; value: Account }
  overviews: Partial<Record<Period, { at: number; value: Overview }>>
}
type Index = { at: number; campaigns: CampaignChoice[]; token: string; count: number; size: number }
type Entry = Omit<CachedDashboard, "directory"> & { key: string; at: number; directory?: Index }
type Storage = Pick<AppService, "ReadDataFileAsync" | "WriteDataFileAsync" | "DeleteDataFileAsync" | "ListDataDirAsync">
const path = "dashboard-v1.json"
const hour = 3600000
const limit = 8000000
const pageSize = 500
const fileLimit = 1000000
const pageFile = (token: string, offset: number) => `dashboard-people-${token}-${offset}.json`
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

function validPerson(p: Person) {
  return content(p.id) && content(p.name) &&
    typeof p.title === "string" && typeof p.company === "string" && content(p.state) && typeof p.url === "string" &&
    date(p.invited) && date(p.accepted) && date(p.replied) && (p.campaign === undefined || p.campaign && content(p.campaign.id) && content(p.campaign.name))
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
    activity(item.current, period) && item.current.to - item.current.from >= (period - 1) * 86400000 - 3600000 &&
    (item.prior === undefined || activity(item.prior, period) && item.prior.to - item.prior.from >= (period - 1) * 86400000)
}

function parse(value: unknown): Entry | undefined {
  if (!value || typeof value !== "object") return
  const entry = value as Entry
  if (!content(entry.key) || !recent(entry.at)) return
  const d = entry.directory
  const directory = d && recent(d.at) && campaigns(d.campaigns) && typeof d.token === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(d.token) &&
    number(d.count) && d.count <= 25000 && number(d.size) && d.size <= limit ? d : undefined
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

export function DashboardCache(app: Storage, lock: StoreValue<boolean>, scope: string, connection: string, member: string, random: () => string) {
  const key = JSON.stringify([scope, connection, member])
  let pending: Promise<void> = Promise.resolve()
  async function entries(): Promise<Entry[]> {
    const raw = await app.ReadDataFileAsync(path)
    if (!raw || raw.length > fileLimit) return []
    let data
    try { data = JSON.parse(raw) } catch { return [] }
    if (!Array.isArray(data) || data.length > 4) return []
    return data.map(parse).filter((row): row is Entry => !!row)
  }
  async function restore(d: Index, active: () => boolean, share: (p: Person) => Person) {
    const rows: Person[] = []
    const ids = new Set<string>()
    let size = 0
    for (let offset = 0; offset < d.count; offset += pageSize) {
      if (!active()) return
      const raw = await app.ReadDataFileAsync(pageFile(d.token, offset))
      if (!raw || raw.length > fileLimit || (size += raw.length) > d.size) return
      const page = JSON.parse(raw)
      if (page?.key !== key || page.token !== d.token || page.offset !== offset || !Array.isArray(page.items) ||
          page.items.length !== Math.min(pageSize, d.count - offset)) return
      for (const item of page.items) {
        if (!Array.isArray(item) || item.length !== 10) return
        const [id, name, title, company, url, state, invited, accepted, replied, campaign] = item
        const person = { id, name, title, company, url, state, invited, accepted, replied, ...(campaign !== null && { campaign }) }
        if (!validPerson(person) || ids.has(id)) return
        ids.add(id)
        rows.push(share(person))
      }
    }
    if (size === d.size) return { at: d.at, people: rows, campaigns: d.campaigns }
  }
  async function load(active = () => true, share: (p: Person) => Person = p => p): Promise<CachedDashboard | undefined> {
    try {
      const found = (await entries()).find(row => row.key === key)
      if (!found || !active()) return
      const directory = found.directory && await restore(found.directory, active, share).catch(() => undefined)
      if (!active() || !directory && !found.account && !Object.keys(found.overviews).length) return
      return { directory, account: found.account, overviews: found.overviews }
    } catch { return }
  }
  async function prune(entries: Entry[]) {
    const keep = new Set<string>()
    for (const { directory } of entries) if (directory) {
      for (let offset = 0; offset < directory.count; offset += pageSize) keep.add(pageFile(directory.token, offset))
    }
    for (const file of await app.ListDataDirAsync() ?? []) {
      if (!file.isDir && /^dashboard-people-[a-zA-Z0-9_-]{1,100}-\d+\.json$/.test(file.name) && !keep.has(file.name)) {
        await app.DeleteDataFileAsync(file.name)
      }
    }
  }
  function update(active: () => boolean, change: (value: Entry, at: number, saved: Entry[], staged: string[]) => void | Promise<void>) {
    const at = Date.now()
    pending = pending.then(async () => {
      if (!active() || lock.Get()) return
      lock.Set(true)
      const staged: string[] = []
      try {
        const saved = await entries()
        const previous = saved.find(row => row.key === key)
        if (!active() || previous && previous.at > at) return
        const entry: Entry = { overviews: {}, ...previous, key, at }
        await change(entry, at, saved, staged)
        const next = [entry, ...saved.filter(row => row.key !== key)].slice(0, 4)
        while (active() && next.length) {
          const data = JSON.stringify(next)
          if (data.length <= fileLimit && next.reduce((size, row) => size + (row.directory?.size ?? 0), data.length) <= limit) {
            if ((await app.WriteDataFileAsync(path, data)).ok) {
              staged.length = 0
              await prune(next)
            }
            return
          }
          next.pop()
        }
      } catch { return }
      finally {
        for (const file of staged) {
          try { await app.DeleteDataFileAsync(file) } catch {}
        }
        lock.Set(false)
      }
    }).catch(() => {})
    return pending
  }
  return {
    load,
    directory(value: { people: Person[]; campaigns: CampaignChoice[] }, active: () => boolean) {
      if (value.people.length > 25000 || !campaigns(value.campaigns)) return
      return update(active, async (row, at, saved, staged) => {
        const token = random()
        if (!/^[a-zA-Z0-9_-]{1,100}$/.test(token) || saved.some(e => e.directory?.token === token)) throw new Error()
        let size = 0
        const ids = new Set<string>()
        for (let offset = 0; offset < value.people.length; offset += pageSize) {
          if (!active()) return
          const items = value.people.slice(offset, offset + pageSize).map(p => {
            if (!validPerson(p) || ids.has(p.id)) throw new Error()
            ids.add(p.id)
            return [p.id, p.name, p.title, p.company, p.url, p.state, p.invited, p.accepted, p.replied, p.campaign ?? null]
          })
          const data = JSON.stringify({ key, token, offset, items })
          size += data.length
          const file = pageFile(token, offset)
          if (size > limit || data.length > fileLimit || !(await app.WriteDataFileAsync(file, data)).ok) throw new Error()
          staged.push(file)
        }
        row.directory = { at, campaigns: value.campaigns, token, count: value.people.length, size }
      })
    },
    account(value: Account, active: () => boolean) {
      const { status, name, follow_up_delay_seconds } = value
      return update(active, (row, at) => { row.account = { at, value: { status, name, follow_up_delay_seconds } } })
    },
    overview(period: Period, value: Overview, active: () => boolean) {
      if (totals(value, period)) return update(active, (row, at) => { row.overviews[period] = { at, value } })
    },
  }
}

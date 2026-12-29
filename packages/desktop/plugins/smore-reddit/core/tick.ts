import type { Adapter, Contract, Lists, Source } from "./types"

export function Tick(api: Contract, adapter: Adapter, lists: Lists, current: () => boolean,
                     commit: (items: Source[]) => Promise<void>, delay: TaskLibrary["delay"],
                     failed: (error: unknown) => void) {
  let timer: TaskHandle | undefined
  let running: Promise<void> | undefined
  let disposed = false
  const active = () => !disposed && current()

  async function discover() {
    await api.tools()
    if (!active()) return
    const setup = JSON.stringify(lists)
    const rows = await adapter.discover(api, lists)
    if (!active() || JSON.stringify(lists) !== setup) return
    const seen = new Set<string>()
    const latest: Source[] = []
    for (const row of rows.sort((a, b) => b.timestamp - a.timestamp)) {
      if (seen.has(row.id) || !row.id.trim() || !Number.isFinite(row.timestamp)) continue
      latest.push(row)
      seen.add(row.id)
      if (latest.length >= lists.settings.maxItemsPerTick) break
    }
    await commit(latest)
  }

  function now() {
    if (!active()) return Promise.resolve()
    running ??= discover().finally(() => { running = undefined })
    return running
  }

  function schedule() {
    timer?.cancel()
    timer = undefined
    const minutes = lists.settings.tickCadence
    if (!active() || !minutes) return
    const scheduled = delay(minutes * 60, async () => {
      if (timer !== scheduled || !active()) return
      try { await now() } catch (error) { if (active()) failed(error) }
      if (timer === scheduled) schedule()
    })
    timer = scheduled
  }
  return { now, schedule, dispose() { disposed = true; timer?.cancel() } }
}

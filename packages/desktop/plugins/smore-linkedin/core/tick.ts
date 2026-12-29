import type { Adapter, Contract, Lists, Source } from "./types"

export function Tick(api: Contract, adapter: Pick<Adapter, "discover">, lists: Lists, current: () => boolean,
                     commit: (items: Source[]) => Promise<void>, delay: TaskLibrary["delay"],
                     failed: (error: unknown) => void) {
  let timer: TaskHandle | undefined
  let running: Promise<void> | undefined
  let disposed = false
  const active = () => !disposed && current()

  async function discover() {
    const setup = JSON.stringify(lists)
    await api.tools()
    if (!active() || JSON.stringify(lists) !== setup) return
    const rows = await adapter.discover(api, lists)
    if (!active() || JSON.stringify(lists) !== setup) return
    const latest = new Map<string, Source>()
    for (const row of rows) {
      if (!row.id.trim() || !Number.isFinite(row.timestamp)) continue
      const previous = latest.get(row.id)
      if (!previous || previous.timestamp < row.timestamp) latest.set(row.id, row)
    }
    await commit([...latest.values()].sort((a, b) => b.timestamp - a.timestamp))
  }

  function now() {
    if (!active()) return Promise.resolve()
    running ??= discover().finally(() => { running = undefined })
    return running
  }

  function schedule() {
    timer?.cancel()
    timer = undefined
    if (!active() || lists.settings.tickCadence !== 60) return
    const scheduled = delay(3600, async () => {
      if (timer !== scheduled || !active() || lists.settings.tickCadence !== 60) return
      try { await now() } catch (error) { if (active()) failed(error) }
      if (timer === scheduled) schedule()
    })
    timer = scheduled
  }
  return { now, schedule, dispose() { disposed = true; timer?.cancel() } }
}

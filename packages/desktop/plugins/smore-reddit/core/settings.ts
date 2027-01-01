import type { Blueprint, Settings } from "./types"

export type Numeric = "learningThreshold" | "tickCadence" | "maxItemsPerTick"
const limits = { learningThreshold: [1, 10000], tickCadence: [0, 1440], maxItemsPerTick: [1, 100] }
export const titles = {
  learningThreshold: "Learning threshold",
  tickCadence: "Minutes between checks (0 for manual)",
  maxItemsPerTick: "Items per check",
}

export function allowed(key: Numeric, value: number) {
  return Number.isInteger(value) && value >= limits[key][0] && value <= limits[key][1]
}

export function Settings(blueprint: Blueprint, saved?: Partial<Settings>): Settings {
  const settings: Settings = {
    learningEnabled: saved?.learningEnabled === true, learningThreshold: 100, tickCadence: 0, maxItemsPerTick: 25,
    microphone: typeof saved?.microphone === "string" ? saved.microphone : "", channel: {},
  }
  for (const key of Object.keys(titles) as Numeric[]) {
    const value = saved?.[key]
    if (value !== undefined && allowed(key, value)) settings[key] = value
  }
  for (const { key, initial } of blueprint.settings ?? []) {
    const value = saved?.channel?.[key]
    settings.channel[key] = typeof value === "string" ? value : initial
  }
  return settings
}

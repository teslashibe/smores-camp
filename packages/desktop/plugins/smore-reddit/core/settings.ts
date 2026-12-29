import type { Blueprint, Settings } from "./types"
import type { Palette } from "./tokens"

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

export type Setting = Numeric | "learningEnabled" | "microphone" | "workspace" | "signOut" | "channel"

export function settingsView(ui: UiLibrary, t: Palette, blueprint: Blueprint, settings: Settings, count: number,
                             workspace: string, change: (key: Setting, field?: string) => void) {
  const control = (key: Setting, text: string, field?: string) => ui.button({
    key: field ?? key, text, variant: t.button.normal, onPress: () => change(key, field),
  })
  return ui.col({ gap: t.space.m, w: "full" }, [
    ui.text(workspace ? `Workspace: ${workspace}` : "Local review", { ...t.type.body, color: t.text, wrap: true }),
    control("workspace", workspace ? "Switch workspace" : "Sign in to S’more"),
    workspace ? control("signOut", "Sign out") : null,
    ui.text(`${count} / ${settings.learningThreshold} confirmed sends`, { ...t.type.row, color: t.text }),
    ui.text("Only messages you mark for learning after delivery can guide a suggested draft.",
      { ...t.type.body, color: t.secondary, wrap: true }),
    control("learningEnabled", settings.learningEnabled ? "Turn learning off" : "Turn learning on"),
    ...(Object.keys(titles) as Numeric[]).map(key => control(key, `${titles[key]}: ${settings[key]}`)),
    control("microphone", "Choose microphone"),
    ...(blueprint.settings ?? []).map(({ key, label }) => control("channel", `${label}: ${settings.channel[key] || "Set up"}`, key)),
  ])
}

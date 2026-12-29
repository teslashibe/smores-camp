import type { Blueprint, Settings } from "./types"
import type { Palette } from "./tokens"

export type Numeric = "learningThreshold" | "tickCadence"
export const titles = {
  learningThreshold: "Learning threshold",
  tickCadence: "Auto-tick",
}

export function allowed(key: Numeric, value: number) {
  if (key === "tickCadence") return value === 0 || value === 60
  return key === "learningThreshold" && Number.isSafeInteger(value) && value >= 1
}

export function Settings(blueprint: Blueprint, saved?: Partial<Settings>): Settings {
  const settings: Settings = {
    learningEnabled: saved?.learningEnabled === true, learningThreshold: 100, tickCadence: 0,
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
    ui.text("Only approved messages with confirmed delivery count toward learning.",
      { ...t.type.body, color: t.secondary, wrap: true }),
    control("learningEnabled", settings.learningEnabled ? "Turn learning off" : "Turn learning on"),
    control("learningThreshold", `${titles.learningThreshold}: ${settings.learningThreshold}`),
    control("tickCadence", `${titles.tickCadence}: ${settings.tickCadence === 60 ? "Hourly" : "Off"}`),
    control("microphone", "Choose microphone"),
    ...(blueprint.settings ?? []).map(({ key, label }) => control("channel", `${label}: ${settings.channel[key] || "Set up"}`, key)),
  ])
}

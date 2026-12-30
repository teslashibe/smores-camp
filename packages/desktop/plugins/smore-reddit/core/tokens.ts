export const tokens = {
  cream: "#F5F4EE", paper: "#FBFAF6", white: "#FFFFFF", ink: "#2F382E", pine: "#2C3C31",
  moss: "#4B6753", sage: "#A3C7AC", leaf: "#B9D39A", mint: "#A6DDB0", mist: "#DCE4DA",
  graham: "#D29A62", chocolate: "#8B5632", gold: "#F2CB5E", flame: "#FF6A2B", flameInk: "#1E2A22",
  muted: "#4B6753", faint: "#66776A", line: "#2F382E1F", lineStrong: "#2F382E3D",
  tint: "#2F382E0F", hover: "#2F382E0A", selected: "#EAEEE7",
  good: { bg: "#CFEBD4", fg: "#22402C" }, wait: { bg: "#F6E6B0", fg: "#57400C" },
  warn: { bg: "#F3DCC8", fg: "#74401F" }, bad: { bg: "#F7DDD6", fg: "#9B2C1D" },
  font: { display: "Funnel Display", body: "Geist", mono: "Geist Mono" },
  size: { xs: 12, s: 13, m: 14, l: 16 },
  type: {
    body: { size: 13, lineHeight: 20 }, caption: { size: 12, lineHeight: 16 },
    row: { size: 14, lineHeight: 20, weight: "medium" },
    heading: { size: 20, lineHeight: 28, weight: "medium" },
  },
  space: { xs: 4, s: 8, m: 12, l: 16, xl: 24 },
  radius: { xs: 4, s: 6, m: 10, l: 14 },
  shadow: {
    dialog: { preset: "overlay", x: 0, y: 24, blur: 60, color: "#1E2A2229" },
    popover: { preset: "floating", x: 0, y: 16, blur: 40, color: "#1E2A2224" },
  },
  button: { normal: "outline", accent: "primary", size: "small" },
  panel: { width: 460, minEditorHeight: 112 },
} as const

export function Tokens(_dark: boolean) {
  return {
    ...tokens,
    surface: "bg-base" as const,
    raised: "surface-1" as const,
    text: "text-strong" as const,
    secondary: "text-muted" as const,
    border: "border-weak" as const,
    highlight: "surface-hover" as const,
    banner: { bg: "status-warning-bg", fg: "status-warning" } as const,
  }
}

export type Palette = ReturnType<typeof Tokens>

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
    heading: { size: 30, lineHeight: 36, weight: "medium" },
    name: { size: 16, lineHeight: 24, weight: "medium" },
    message: { size: 14, lineHeight: 20 },
  },
  space: { xs: 4, s: 8, m: 12, l: 16, xl: 24 },
  radius: { xs: 4, s: 6, m: 10, l: 14 },
  shadow: {
    dialog: { preset: "overlay", x: 0, y: 24, blur: 60, color: "#1E2A2229" },
    popover: { preset: "floating", x: 0, y: 16, blur: 40, color: "#1E2A2224" },
  },
  button: { normal: "outline", accent: "primary", size: "small" },
  panel: { width: 460, minEditorHeight: 112, splitWidth: 864, splitAt: 704, listWidth: 272, searchWidth: 264 },
} as const

export function Tokens(dark: boolean) {
  return {
    ...tokens,
    surface: dark ? "#161616" as const : tokens.cream,
    raised: dark ? "#242424" as const : tokens.paper,
    sheet: dark ? "#303030" as const : tokens.white,
    active: dark ? "#34483B" as const : tokens.mist,
    text: dark ? "#EDEDED" as const : tokens.ink,
    secondary: dark ? "#A3C7AC" as const : tokens.moss,
    border: dark ? "#FFFFFF29" as const : tokens.line,
    highlight: dark ? "#3A3A3A" as const : tokens.selected,
    banner: dark ? { bg: "#4B4025", fg: "#F2CF76" } as const : tokens.wait,
  }
}

export type Palette = ReturnType<typeof Tokens>

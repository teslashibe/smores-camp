export const tokens = {
  cream: "#F5F4EE", paper: "#FBFAF6", white: "#FFFFFF", ink: "#2F382E", pine: "#2C3C31",
  moss: "#4B6753", sage: "#A3C7AC", leaf: "#B9D39A", mint: "#A6DDB0", mist: "#DCE4DA",
  graham: "#D29A62", chocolate: "#8B5632", gold: "#F2CB5E", flame: "#FF6A2B", flameInk: "#1E2A22",
  muted: "#4B6753", faint: "#66776A", line: "#2F382E1F", line2: "#2F382E3D", line3: "#2F382E80",
  tint: "#2F382E0F", hover: "#2F382E0A", sel: "#EAEEE7", goodBg: "#CFEBD4", goodFg: "#22402C",
  waitBg: "#F6E6B0", waitFg: "#57400C", warnBg: "#F3DCC8", warnFg: "#74401F", badBg: "#F7DDD6",
  badFg: "#9B2C1D",
  lineStrong: "#2F382E3D", selected: "#EAEEE7",
  good: { bg: "#CFEBD4", fg: "#22402C" }, wait: { bg: "#F6E6B0", fg: "#57400C" }, warn: { bg: "#F3DCC8", fg: "#74401F" }, bad: { bg: "#F7DDD6", fg: "#9B2C1D" },
  flameHover: "#F25E1F", plateLine: "#2F382E33", trackLine: "#2F382E29",
  font: { display: "Funnel Display", body: "Geist", mono: "Geist Mono" },
  size: { xs: 12, s: 13, m: 14, l: 16 },
  radius: { xs: 4, s: 6, m: 10, l: 14 },
  control: { height: 36, small: 32 },
  motion: { fast: 110, slow: 240, ease: "cubic-bezier(.2, 0, .38, .9)" },
  type: {
    body: { size: 14, lineHeight: 20 }, caption: { size: 12, lineHeight: 16 },
    row: { size: 14, lineHeight: 20, weight: "medium" },
    heading: { size: 30, lineHeight: 36, weight: "medium" },
    subhead: { size: 20, lineHeight: 24, weight: "medium" },
    name: { size: 16, lineHeight: 24, weight: "medium" },
    message: { size: 14, lineHeight: 20 },
  },
  space: { xs: 4, s: 8, m: 12, l: 16, xl: 24 },
  shadow: {
    dialog: { preset: "overlay", x: 0, y: 24, blur: 60, color: "#1E2A2229" },
    popover: { preset: "floating", x: 0, y: 16, blur: 40, color: "#1E2A2224" },
  },
  button: { normal: "outline", accent: "primary", size: "small" },
  panel: { width: 460, minEditorHeight: 112, splitWidth: 864, splitAt: 704, listWidth: 272, searchWidth: 264 },
} as const

export function Tokens(dark: boolean) {
  const border = dark ? "#FFFFFF29" as const : tokens.line
  return {
    ...tokens,
    surface: dark ? "#161616" as const : tokens.cream,
    raised: dark ? "#242424" as const : tokens.paper,
    sheet: dark ? "#303030" as const : tokens.white,
    active: dark ? "#34483B" as const : tokens.mist,
    text: dark ? "#EDEDED" as const : tokens.ink,
    secondary: dark ? "#A3C7AC" as const : tokens.moss,
    border,
    underline: dark ? border : tokens.line2,
    inputBorder: dark ? border : tokens.line3,
    plateBorder: dark ? border : tokens.plateLine,
    track: dark ? border : tokens.trackLine,
    highlight: dark ? "#3A3A3A" as const : tokens.sel,
    banner: dark ? { bg: "#4B4025", fg: "#F2CF76" } as const : tokens.wait,
  }
}

export type Palette = ReturnType<typeof Tokens>

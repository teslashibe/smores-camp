import type { Palette } from "./tokens"
import type { Inspect, SignInRenderer, WebPage } from "./signInWeb"

type Children = (UiNode | null)[]
type Tab = { id: string; label: string; count?: number }
export type SignInSpec = WebPage & {
  detail?: UiNode
  foot?: UiNode
}

export function FieldGuide(ui: UiLibrary, t: Palette, panel?: Pick<PanelProps, "width" | "height">, open?: (url: string) => void,
                           web?: SignInRenderer, inspect?: Inspect) {
  const { type, space, radius } = t
  const hover = (name: string, anchor: string) => inspect ? (event: UiEvent) => {
    if (event.entered) inspect(name, anchor, "fieldGuide", true)
  } : undefined
  const heading = (text: string) => ui.text(text, { ...type.heading, role: "heading", color: t.text, wrap: true })
  const title = (text: string) => ui.text(text, { ...type.row, color: t.text, wrap: true })
  const note = (text: string) => ui.text(text, { ...type.body, color: t.secondary, wrap: true })
  const caption = (text: string) => ui.text(text, { ...type.caption, color: t.secondary, wrap: true, tabular: true })
  const frame = { radius: radius.l, fill: t.raised, border: t.border, borderWidth: 1 }
  const card = (key: string | undefined, children: Children) =>
    ui.col({ key, w: "full", pad: space.l, gap: space.s, ...frame }, children)
  function tabs(key: string, label: string, items: Tab[], value: string, disabled: boolean,
                select: (id: string) => void, small = false) {
    return ui.tabs({
      key, label, value, variant: "underline", size: small ? "small" : "normal",
      items: items.map(({ id, label, count }) => ({ id, label, disabled, badge: count?.toString() })),
      onChange: event => {
        if (!disabled && event.value && items.some(item => item.id === event.value)) select(event.value)
      },
    })
  }
  function navigation(label: string, items: Tab[], value: string, disabled: boolean, select: (id: string) => void, width: number) {
    const compact = width < 600
    return ui.row({ key: "navigation", role: "group", label, w: "full", scrollX: true, align: "end" }, [
      ...items.map(item => {
        const selected = item.id === value
        const count = item.count === undefined ? "" : String(item.count)
        const hot = (item.count ?? 0) > 0 && (selected || item.id === "Inbox" || item.id === "Outreach")
        return ui.col({
          key: `tab-${item.id}`, role: "tab", label: count ? `${item.label} (${count})` : item.label, selected,
          focusable: true, disabled: !inspect && disabled, hover: t.highlight, shrink: false,
          onHover: hover("Navigation tab", "function navigation("),
          onPress: () => { if (inspect) inspect("Navigation tab", "function navigation(", "fieldGuide")
            else if (!disabled && !selected) select(item.id) },
        }, [
          ui.row({ align: "center", h: 38, px: compact ? 8 : space.m, gap: compact ? space.xs : space.s }, [
            ui.text(item.label, { ...type.row, size: compact ? t.size.s : t.size.m, color: selected ? t.text : t.secondary }),
            count ? ui.col({ minW: 20, px: 5, radius: radius.xs, align: "center", fill: hot ? t.text : t.highlight }, [
              ui.text(count, { ...type.caption, tabular: true, weight: "medium", color: hot ? t.surface : t.secondary }),
            ]) : null,
          ]),
          ui.col({ w: "full", h: selected ? 2 : 1, fill: selected ? t.text : t.border }, []),
        ])
      }),
      ui.col({ grow: 1, h: 1, fill: t.border }, []),
    ])
  }
  function countedTabs(key: string, label: string, items: readonly string[], counts: Record<string, number>,
                       value: string, disabled: boolean, select: (id: string) => void, compact: boolean) {
    return ui.row({ key, role: "group", label, align: "end" }, items.map(id => {
      const selected = value === id
      const count = String(counts[id] ?? 0)
      const hot = (counts[id] ?? 0) > 0 && (selected || id === "Needs reply" || id === "New")
      return ui.col({
        key: `tab-${id}`, role: "tab", label: `${id} (${count})`, selected, disabled: !inspect && disabled, focusable: true, shrink: false,
        onHover: hover("Filter tab", "function countedTabs("),
        hover: t.highlight, onPress: () => { if (inspect) inspect("Filter tab", "function countedTabs(", "fieldGuide")
          else if (!disabled && !selected) select(id) },
      }, [
        ui.row({ align: "center", h: 38, px: compact ? 7 : space.m, gap: compact ? space.xs : space.s }, [
          ui.text(id, { ...type.row, size: compact ? t.size.s : t.size.m, color: selected ? t.text : t.secondary }),
          ui.col({ minW: 20, px: 5, radius: radius.xs, align: "center", fill: hot ? t.text : t.highlight }, [
            ui.text(count, { ...type.caption, tabular: true, weight: "medium", color: hot ? t.surface : t.secondary }),
          ]),
        ]),
        ui.col({ w: "full", h: selected ? 2 : 1, fill: selected ? t.text : t.border }, []),
      ])
    }))
  }
  function avatar(name: string, compact = false) {
    const words = name.trim().split(/\s+/)
    const letter = (s: string) => Array.from(s)[0] ?? ""
    const initials = letter(words[0]) + (words.length > 1 ? letter(words[words.length - 1]) : "")
    const size = compact ? 24 : 32
    return ui.col({ w: size, h: size, radius: size / 2, fill: t.active, align: "center", justify: "center" }, [
      ui.text(initials.toUpperCase(), { ...type.caption, size: compact ? 10 : 12, weight: "semibold", color: t.text }),
    ])
  }
  function search(editor: Editor, label: string, full: boolean) {
    if (inspect) return ui.row({ key: "search", role: "button", label, focusable: true, w: full ? "full" : t.panel.searchWidth,
      h: 36, ...frame, px: space.m, align: "center", hover: t.highlight, onHover: hover("Search", "function search("),
      onPress: () => inspect("Search", "function search(", "fieldGuide") },
      [note(editor.Text() || label)])
    return ui.field({ key: "search", editor, label, placeholder: label, icon: "magnifying-glass", clearable: true,
      w: full ? "full" : t.panel.searchWidth, h: 36 })
  }
  function authButton(key: string, text: string, onPress: () => void, primary = false, disabled = false) {
    return { key, text, onPress, primary, disabled }
  }
  function nativeButton({ key, text, onPress, primary, disabled }: ReturnType<typeof authButton>) {
    return ui.row({
      key, role: "button", label: text, focusable: true, disabled: !inspect && disabled, w: "full", minH: 36, px: space.l,
      align: "center", justify: "center", radius: radius.m, opacity: disabled ? 0.45 : 1,
      fill: primary ? t.flame : t.raised, hover: primary ? "#F25E1F" : t.highlight, pressOffset: { x: 0, y: 1 },
      cursor: inspect ? "crosshair" : disabled ? "not-allowed" : "pointer",
      onHover: hover("Account button", "function nativeButton("),
      onPress: () => { if (inspect) inspect("Account button", "function nativeButton(", "fieldGuide")
        else if (!disabled) onPress() },
    }, [ui.text(text, { ...type.row, color: primary ? t.flameInk : t.text, wrap: true })])
  }
  function link(key: string, text: string, onPress: () => void, small = false) {
    return ui.col({ key, role: "link", label: text, focusable: true, cursor: "pointer",
      onHover: hover("Account link", "function link("),
      onPress: inspect ? () => inspect("Account link", "function link(", "fieldGuide") : onPress, hover: t.tint }, [
      ui.text(text, { ...type.body, tracking: -0.24, size: small ? t.size.xs : t.size.s, weight: small ? undefined : "medium", color: t.secondary }),
      small ? null : ui.col({ w: "full", h: 1, mt: -1, fill: t.surface === t.cream ? t.lineStrong : t.border }, []),
    ])
  }
  function signInStart(tool: string, camp: boolean | undefined, message: string, disabled: boolean,
                       signIn: () => void, manual?: () => void) {
    const action = { key: "signIn", label: "Sign in" }
    const hint = camp === false ? "Choose your S’more account in Camp" :
      camp ? "Approve your Camp workspace in your browser" : "You’ll approve access in your browser"
    return signInPage({
      key: "sign-in", title: "Sign in to S’more", lede: "One account for the app, console and docs",
      notice: message, app: tool, hint, manual, signup: !manual && camp === undefined && !!open,
      detail: ui.col({ w: "full", gap: space.xs }, [
        ui.text("App requesting access", { ...type.body, weight: "medium", color: t.text }),
        ui.row({ w: "full", minH: 40, radius: radius.m, px: space.m, gap: space.s, align: "center",
          fill: t.sheet, border: t.surface === t.cream ? "#2F382E80" : t.border, borderWidth: 1 }, [
          ui.icon("speech-bubble", { size: 16, color: t.secondary }),
          ui.text(tool, { ...type.message, color: t.text, grow: 1, wrap: true }),
        ]),
        ui.text(hint, { ...type.caption, tracking: -0.24, color: t.secondary, wrap: true }),
      ]),
      actions: [authButton(action.key, action.label, signIn, true, disabled)],
      foot: manual ? ui.row({}, [link("manual", "Review locally", manual)]) : camp === undefined && open ?
        ui.row({ align: "center", wrap: true, gap: space.xs }, [
          note("New here?"), link("sign-up", "Get started for free", () => open("https://app.makesmores.com/app/sign-up")),
        ]) : undefined,
    })
  }
  function signInPage(spec: SignInSpec) {
    const embedded = spec.key !== "campaign-access" && web?.({ ...spec, inspect })
    if (embedded) return embedded
    const width = panel?.width ?? t.panel.width
    const compact = width <= 860
    const inset = width <= 560 ? 24 : 40
    const steps = ["Sign in", "Approve access", "Workspace"]
    const step = spec.step ?? 1
    const where = `Step ${step} of ${steps.length}`
    const progress = ui.col({ key: "sign-in-steps", w: "full", gap: space.s }, [
      ui.row({ w: "full", align: "center", justify: "between", gap: space.l }, [
        ui.text(steps[step - 1], { ...type.body, weight: "medium", color: t.text }),
        ui.text(where, { ...type.body, tracking: -0.24, tabular: true, color: t.secondary }),
      ]),
      ui.row({ role: "img", label: where, w: "full", py: 10, gap: space.s }, steps.map((name, index) => ui.col({
        key: `step:${index + 1}`, grow: 1, h: 4, radius: 2, help: `Step ${index + 1}, ${name}`,
        fill: index < step ? t.text : t.surface === t.cream ? "#2F382E29" : t.border,
      }, []))),
    ])
    const plate = ui.col({ key: spec.key, w: "full", radius: radius.l, fill: t.active, pad: space.s }, [
      ui.col({ w: "full", radius: radius.s, border: t.surface === t.cream ? "#2F382E33" : t.border, borderWidth: 1,
        pad: inset - space.s }, [
        ui.col({ w: "full", gap: 20, minH: inset === 40 ? 256 : 0 }, [
          ui.col({ w: "full", gap: space.xs }, [
            ui.text(spec.title, { ...type.heading, size: compact ? 26 : 30, lineHeight: compact ? 32 : 36,
              tracking: -0.12, role: "heading", color: t.text, wrap: true }),
            ui.text(spec.lede, { ...type.message, tracking: -0.32, color: t.secondary, wrap: true }),
          ]),
          spec.detail ?? null,
          spec.workspace ? ui.col({ w: "full", gap: space.xs, pad: space.m, radius: radius.m, fill: t.raised }, [
            title("Workspace"), ui.text(spec.workspace, { ...type.body, color: t.secondary, wrap: true, selectable: true }),
          ]) : null,
          spec.notice ? ui.col({ role: "status", w: "full", fill: t.banner.bg, radius: radius.m, pad: space.s }, [
            ui.text(spec.notice, { ...type.body, color: t.banner.fg, wrap: true, selectable: true }),
          ]) : null,
          ui.col({ w: "full", gap: space.s }, spec.actions.map(a => a && nativeButton(a))),
          spec.foot ?? null,
        ]),
      ]),
    ])
    return ui.col({ key: `auth:${spec.key}`, w: "full", grow: 1, minH: 0, scrollY: true, fill: t.surface }, [
      ui.col({ w: "full", minH: panel?.height, shrink: false }, [
        ui.row({ w: "full", px: compact ? 16 : 32, py: compact ? 12 : 16, align: "center" }, [
          ui.row({ key: "brand", role: "link", label: "S’more", focusable: !!open, cursor: "pointer",
            onHover: hover("Brand", "function signInPage("),
            onPress: () => inspect ? inspect("Brand", "function signInPage(", "fieldGuide") : open?.("https://makesmores.com/"),
            px: space.s, minH: 32, gap: space.s, align: "center" }, [
            ui.icon("smore-flame", { size: 18, mx: -2, mt: -2, color: t.flame }),
            ui.text("S’more", { ...type.name, size: 20, tracking: -0.25, color: t.text }),
          ]),
        ]),
        ui.col({ w: "full", px: 20, pt: 40, pb: 64, align: "center", shrink: false }, [
          ui.col({ w: "full", maxW: 480, gap: space.xl }, [progress, plate]),
        ]),
        ui.col({ grow: 1 }, []),
        ui.row({ w: "full", align: "center", justify: "center", wrap: true, gap: 20, pad: 20 }, [
          ui.text("© 2026 Zero Human Robot Corporation", { ...type.caption, tracking: -0.28, lineHeight: 20, color: t.secondary, wrap: true }),
          open ? link("terms", "Terms", () => open("https://makesmores.com/terms"), true) : null,
          open ? link("privacy", "Privacy", () => open("https://makesmores.com/privacy"), true) : null,
        ]),
      ]),
    ])
  }
  return { heading, title, note, caption, frame, card, tabs, navigation, countedTabs, avatar, search, signInPage, signInStart, authButton }
}

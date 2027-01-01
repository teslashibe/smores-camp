import type { Palette } from "../tokens"

export type Point = { x: number; y: number }
export type Dimensions = { width: number; height: number }
export type Selection = { detail: string; point?: Point; end?: Point; element?: string }

export function selectionFor(size: Dimensions, start: Point, end: Point): Selection {
  const area = Math.hypot(end.x - start.x, end.y - start.y) >= 6
  const point = area ? { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y) } : end
  const corner = area ? { x: Math.max(start.x, end.x), y: Math.max(start.y, end.y) } : undefined
  const bounds = corner ? ` to (${corner.x}, ${corner.y})` : ""
  return { detail: `(${point.x}, ${point.y})${bounds} on ${size.width} × ${size.height} pt`, point, end: corner }
}

export function attachComment(composer: ComposerService, source: string, selection: Selection | undefined, value: string, origin: string) {
  const detail = [selection?.element, selection?.detail].filter(Boolean).join(" · ")
  const text = [value.trim(), source, detail].filter(Boolean).join("\n")
  if (composer.Quotable()) {
    composer.AttachQuote({ label: selection?.element || source, source, text, focus: true })
  } else {
    const attached = composer.AttachNote({ title: source, text, origin })
    if (!attached) throw new Error("This chat cannot accept a comment yet")
    composer.Focus()
  }
}

export function commentButton(ui: UiLibrary, width: number, enabled: boolean, active: boolean, onPress: () => void) {
  return ui.button({
    key: "comment", text: width >= 365 ? "Comment" : undefined, label: "Comment", icon: "comment",
    size: "small", pressed: active, variant: active ? "primary" : "ghost", disabled: !enabled && !active,
    help: active ? "Cancel comment" : enabled ? "Select a spot and add a quote to chat" : "Open a preview to comment",
    onPress,
  })
}

export function commentBar(ui: UiLibrary, t: Palette, hint: string, selected: Selection | undefined, editor: Editor,
                           cancel: () => void, attach: (text: string) => void, saving = false) {
  return ui.col({ key: "comment-bar", px: t.space.m, py: t.space.s, gap: t.space.xs + 2, fill: t.raised }, [
    ui.row({ gap: t.space.xs + 2, align: "center" }, [
      ui.text(selected ? [selected.element, selected.detail].filter(Boolean).join(" · ") : hint,
        { grow: 1, truncate: true, ...t.type.caption, color: t.secondary }),
      ui.iconButton({ key: "cancel-comment", icon: "close", label: "Cancel comment", onPress: cancel }),
    ]),
    ui.row({ gap: t.space.xs + 2, align: "center" }, [
      ui.field({ key: "comment-text", grow: 1, editor, readOnly: saving, placeholder: "Add a comment",
        keys: ["Escape"], onSubmit: ({ text }) => attach(text ?? editor.Text()) }),
      ui.button({ key: "add-comment", text: "Add to chat", variant: "primary", disabled: saving || !editor.Text().trim(),
        onPress: () => attach(editor.Text()) }),
    ]),
  ])
}

export function commentPin(ui: UiLibrary, t: Palette, mark: Selection, w: number, h: number, size: Dimensions) {
  if (!mark.point) return null
  const scale = Math.min(w / size.width, h / size.height)
  const { x, y } = mark.point
  const left = (w - size.width * scale) / 2 + x * scale
  const top = (h - size.height * scale) / 2 + y * scale
  const end = mark.end
  return ui.box({
    key: "comment-pin", pin: { left: left - (end ? 0 : 7), top: top - (end ? 0 : 7) },
    w: end ? Math.max(4, (end.x - x) * scale) : 14, h: end ? Math.max(4, (end.y - y) * scale) : 14,
    radius: end ? t.radius.xs - 1 : t.radius.s + 1, borderWidth: 2, border: t.text,
    fill: end ? undefined : t.text, disabled: true, raise: true,
  }, [])
}

import type { Palette } from "./tokens"
import type { Action, Tab } from "./panel"
import { attachComment, commentBar, commentButton, commentPin, selectionFor, type Dimensions, type Point, type Selection } from "./comment"

type File = "linkedInView" | "fieldGuide" | "signInWeb"
type Target = { name: string; anchor: string; file: File }
type Draft = {
  editor: Editor; page: Target; target?: Target; screen: string; error?: string; saving?: boolean; label?: string
  start?: Point; size?: Dimensions; mark?: Selection; sampling?: Selection; source?: Promise<string>
}
export type PickControl = (name: string, anchor: string, file?: File, hover?: boolean) => void
export type Inspector = {
  pick?: PickControl; toggle: UiNode | null; bar: UiNode | null; live: () => boolean
  overlay: (build: () => UiNode) => UiNode; hovering?: () => boolean
}

const sections: Record<Tab, string> = {
  Dashboard: "dashboard", Leads: "leads", Lists: "leadLists", Outreach: "outreach", Inbox: "inbox", Settings: "settings",
}
const controls: Partial<Record<Action, [string, string]>> = {
  thread: ["Conversation row", "conversation"], person: ["Lead row", "summary"], showList: ["List row", "summary"],
  showLead: ["Outbox row", "summary"], campaignLeads: ["Campaign row", "dashboard"], period: ["Activity period", "periodPicker"],
  crm: ["Lead status", "crmPicker"], profile: ["LinkedIn profile", "link"], source: ["Source link", "link"],
  refresh: ["Refresh", "refreshButton"], refreshLists: ["Refresh lists", "refreshButton"], overview: ["Refresh activity", "refreshButton"],
  learning: ["Learn from confirmed sends", "settings"], cadence: ["Auto-tick", "settings"], campaign: ["Campaign selector", "leadLists"],
  sender: ["Sender selector", "senderSelect"], defaults: ["S’more defaults", "leadLists"],
}

export function pickAction(pick: PickControl, action: Action) {
  const entry = controls[action]
  if (entry) return pick(entry[0], `function ${entry[1]}(`)
  const label = action.replace(/[A-Z]/g, c => ` ${c.toLowerCase()}`)
  pick(label[0].toUpperCase() + label.slice(1), `button("${action}"`)
}

export function Debug(ctx: WindowContext, ui: UiLibrary, location: { directory: string; id: string },
                      current: () => boolean, refresh: () => void, describe: (nx: number, ny: number, pick: PickControl) => Promise<void>,
                      editor: Editor = ctx.CreateEditor()) {
  let draft: Draft | undefined
  let disconnect: (() => void) | undefined
  let enabled = false
  let generation = 0
  let frame = 0
  const routed = () => {
    const session = ctx.GetService("Sessions").Routed()
    return !!location.id && current() && session?.id === location.id && session.directory === location.directory &&
      session.serverId === "local"
  }
  const visible = () => routed() && ctx.GetService("Layout").PanelState("main") === "visible"
  function clear(close = true) {
    generation++
    if (close) enabled = false
    const old = draft
    draft = undefined
    disconnect?.()
    disconnect = undefined
    if (old) {
      old.editor.Blur()
      old.editor.SetText("")
    }
  }
  function finish() {
    clear(false)
    refresh()
  }
  async function sourceFor({ file: name, anchor }: Target) {
    const file = `gui/core/${name}.ts`
    const fallback = `${file} · ${anchor.replace(/^function |\($/g, "")}`
    try {
      const disk = ctx.GetService("Workspace")
      const manifest = (await disk.ReadFileAsync("gui/plugin.toml")).text
      if (!manifest || !/^id = "smore-linkedin"$/m.test(manifest) || !visible()) return fallback
      const code = (await disk.ReadFileAsync(file)).text
      if (!code) return fallback
      const lines = code.split("\n").flatMap((line, i) =>
        (anchor.startsWith("function ") ? line.trimStart().startsWith(anchor) : line.includes(anchor)) ? [i + 1] : [])
      if (lines.length === 1) return `${file}:${lines[0]}`
    } catch {}
    return fallback
  }
  async function attach(item: Draft, value: string) {
    if (!value.trim() || item !== draft || item.saving || !visible()) return
    item.saving = true
    item.error = undefined
    refresh()
    try {
      const source = await (item.source ?? sourceFor(item.page))
      if (item !== draft || !visible()) return
      const composer = ctx.GetService("Composer")
      if (!composer.Active() || composer.Directory() !== location.directory) throw new Error()
      attachComment(composer, `Plugin · smore-linkedin · main · gui/init.ts · ${item.screen}`,
        { element: item.target?.name, detail: [source, item.mark?.detail].filter(Boolean).join(" · ") }, value, "smore-linkedin")
      finish()
    } catch {
      if (item !== draft) return
      item.error = "Open the original chat and try again"
    } finally {
      item.saving = false
      if (item === draft) refresh()
    }
  }
  function view(render: View, t: Palette, props: PanelProps, tab: Tab, page: "Sign in" | "Review" | "Campaign access" | undefined, recording: boolean): Inspector {
    const screen = page ?? (tab === "Outreach" ? "Outbox" : tab)
    if (draft && draft.screen !== screen) clear(false)
    const at = generation
    const live = () => generation === at && !draft && current()
    const item = draft
    const account = page === "Sign in" || page === "Campaign access"
    const surface = (build: () => UiNode, layers: (UiNode | null)[] = []) => {
      const version = item ? `${at}:${props.width}:${props.height}:${render.dark}` : ++frame
      const body = account ? build() : render.Memo(`comment:${location.id}`, version, build)
      return ui.col({ key: item && account ? "comment-selection" : "comment-view", w: "full", grow: 1, minH: 0, clip: true }, [
        body, ...layers,
      ])
    }
    if (!enabled) {
      const toggle = props.active && routed() ? ui.row({
        key: "debug", role: "button", focusable: true, gap: t.space.xs, align: "center", h: 32, px: t.space.s,
        radius: t.radius.s, fill: account ? t.cream : t.surface, hover: account ? t.selected : t.highlight,
        label: "Debug", help: "Show the Debug toolbar",
        onPress() {
          if (!live() || !visible()) return
          enabled = true
          generation++
          refresh()
        },
      }, [
        ui.icon("code", { size: 16, color: account ? t.moss : t.secondary }),
        props.width >= 420 || page ? ui.text("Debug", { ...t.type.body, color: account ? t.moss : t.secondary }) : null,
      ]) : null
      return { live, toggle, bar: null, overlay: surface }
    }
    const cancel = () => { if (item && draft === item) finish() }
    const toolbar = ui.frame({
      key: "sim-toolbar", direction: "row", w: "full", px: 10, py: 6, gap: 6, align: "center", justify: "between",
      fill: "surface-1", border: "border-weak", borderSides: [0, 0, 1, 0],
    }, [
      ui.button({ key: "debug", text: "Debug", icon: "code", size: "small", variant: "ghost", pressed: true, help: "Hide the Debug toolbar",
        onPress() { if (at === generation && visible()) { clear(); refresh() } } }),
      commentButton(ui, props.width, !recording, !!item, () => {
        if (item) return cancel()
        if (recording || !live() || !visible()) return
        generation++
        const section = page === "Sign in" ? "gate" : page === "Review" ? "confirmation" : page ? "content" : sections[tab]
        const next: Draft = { screen, editor, page: { name: screen, anchor: `function ${section}(`, file: "linkedInView" } }
        draft = next
        const pressed = next.editor.KeyPressed.Connect(key => { if (draft === next && key === "Escape") finish() })
        const changed = next.editor.Changed.Connect(() => { if (draft === next) refresh() })
        disconnect = () => { pressed.Disconnect(); changed.Disconnect() }
        refresh()
      }),
    ])
    const tools = (editor?: UiNode) => ui.col({ key: "debug-tools", raise: true, w: "full", shrink: false }, [toolbar, editor])
    if (!item) return { live, toggle: null, bar: tools(), overlay: surface }
    const valid = () => draft === item && !item.saving && visible()
    const focus = () => task.defer(() => { if (valid()) item.editor.Focus() })
    const hovering = () => !!item.sampling && item.sampling === item.mark && valid()
    const pick: PickControl = (name, anchor, file = "linkedInView", hover = false) => {
      if (!valid() || (hover && !hovering())) return
      if (!item.sampling) item.mark = undefined
      item.sampling = undefined
      const target = item.target = { name, anchor, file }
      item.source = sourceFor(target)
      item.label = undefined
      void item.source.then(label => {
        if (valid() && item.target === target) { item.label = label; refresh() }
      })
      item.error = undefined
      refresh()
      focus()
    }
    function point(e: UiEvent) {
      if (!valid() || !e.inside || !e.width || !e.height || e.x === undefined || e.y === undefined) return
      return { x: Math.min(Math.round(e.x), Math.ceil(e.width) - 1), y: Math.min(Math.round(e.y), Math.ceil(e.height) - 1) }
    }
    const overlay = (build: () => UiNode) => {
      const capture = ui.canvas({ key: "comment-surface", pin: { left: 0, top: 0, right: 0, bottom: 0 },
        cursor: "crosshair", shapes: [],
        onPointerDown(e) { item.start = e.button === "left" ? point(e) : undefined },
        onPointerUp(e) {
          const start = item.start
          item.start = undefined
          const end = point(e)
          if (!start || !end) return
          const size = item.size = { width: e.width!, height: e.height! }
          const mark = item.mark = selectionFor(size, start, end)
          item.target = item.source = item.error = item.label = item.sampling = undefined
          if (!mark.end) {
            item.sampling = mark
            if (page === "Sign in") void describe(end.x / size.width, end.y / size.height, (name, anchor, file) => {
              if (item.sampling === mark) pick(name, anchor, file, true)
            })
            task.delay(0.1, () => {
              if (item.sampling !== mark || draft !== item) return
              item.sampling = undefined
              refresh()
            })
          }
          refresh()
          focus()
        },
      })
      const size = item.size
      const mark = item.mark
      return surface(build, [
        item.sampling ? null : capture,
        mark && size && !item.sampling ? commentPin(ui, mark, size.width, size.height, size) : null,
      ])
    }
    const selected = item.error ? { detail: item.error } : item.target || item.mark ? {
      element: item.target?.name, detail: [item.label, item.mark?.detail].filter(Boolean).join(" · "),
    } : undefined
    const bar = tools(commentBar(ui, "Pick a control or drag over the panel", selected, item.editor, cancel, text => void attach(item, text), item.saving))
    return { live, pick, toggle: null, bar, overlay, hovering }
  }
  return { active: () => !!draft, clear, view }
}

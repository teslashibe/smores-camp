import type { Palette } from "./tokens"
import { attachComment, commentBar, commentButton, commentPin, selectionFor, type Dimensions, type Point, type Selection } from "./comment"

export type DebugTab = "Trends" | "Posts" | "Threads" | "Settings"
type File = "init" | "fieldGuide" | "signInWeb"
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

const sections: Record<DebugTab, string> = {
  Trends: "trends", Posts: "posts", Threads: "threads", Settings: "settingsView",
}
const controls: Record<string, [string, string]> = {
  account: ["Account selector", "accountSelect"],
  refresh: ["Refresh", "refreshButton"],
  selectPost: ["Post row", "listRowCard"],
  selectComment: ["Comment row", "listRowCard"],
  composeSelf: ["Text post", "posts"],
  composeLink: ["Link post", "posts"],
  track: ["Track post", "threads"],
  tick: ["Check comments", "threads"],
  dictate: ["Dictate", "replyDetail"],
  learning: ["Learn from confirmed sends", "preferences"],
  cadence: ["Check interval", "preferences"],
  maxItems: ["Max comments per check", "preferences"],
  microphone: ["Choose microphone", "preferences"],
  watch: ["Watch subreddit", "communities"],
  unwatch: ["Stop watching", "communities"],
  draftTrend: ["Draft from trend", "trends"],
  sub: ["Watched subreddit", "trends"],
  chooseOption: ["Choose draft option", "composer"],
  openSettings: ["Open S’more Settings", "accountPicker"],
  workspace: ["Switch workspace", "settingsView"],
  signOut: ["Sign out", "settingsView"],
  backPosts: ["Back to posts", "composer"],
  backThreads: ["Back to threads", "replyDetail"],
  reloadPanel: ["Reload", "reloadBannerButton"],
  signIn: ["Sign in", "gate"],
  reopen: ["Open again", "gate"],
  paste: ["Paste return address", "gate"],
  cancel: ["Cancel", "gate"],
  choose: ["Choose workspace", "gate"],
}

export function pickAction(pick: PickControl, action: string) {
  const base = action.split(":")[0]
  const entry = controls[action] ?? controls[base]
  if (entry) return pick(entry[0], `function ${entry[1]}(`)
  const label = base.replace(/[A-Z]/g, c => ` ${c.toLowerCase()}`)
  pick(label[0].toUpperCase() + label.slice(1), `actionButton("${base}"`)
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
    const file = name === "init" ? "gui/init.ts" : `gui/core/${name}.ts`
    const fallback = `${file} · ${anchor.replace(/^function |\($/g, "")}`
    try {
      const disk = ctx.GetService("Workspace")
      const manifest = (await disk.ReadFileAsync("gui/plugin.toml")).text
      if (!manifest || !/^id = "smore-reddit"$/m.test(manifest) || !visible()) return fallback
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
      attachComment(composer, `Plugin · smore-reddit · main · gui/init.ts · ${item.screen}`,
        { element: item.target?.name, detail: [source, item.mark?.detail].filter(Boolean).join(" · ") }, value, "smore-reddit")
      finish()
    } catch {
      if (item !== draft) return
      item.error = "Open the original chat and try again"
    } finally {
      item.saving = false
      if (item === draft) refresh()
    }
  }
  function view(render: View, t: Palette, props: PanelProps, tab: DebugTab, page: "Sign in" | "Review" | undefined, recording: boolean): Inspector {
    const screen = page ?? tab
    if (draft && draft.screen !== screen) clear(false)
    const at = generation
    const live = () => generation === at && !draft && current()
    const item = draft
    const account = page === "Sign in"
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
        const section = page === "Sign in" ? "gate" : page === "Review" ? "confirmation" : sections[tab]
        const next: Draft = { screen, editor, page: { name: screen, anchor: `function ${section}(`, file: "init" } }
        draft = next
        const pressed = next.editor.KeyPressed.Connect(key => { if (draft === next && key === "Escape") finish() })
        const changed = next.editor.Changed.Connect(() => { if (draft === next) refresh() })
        disconnect = () => { pressed.Disconnect(); changed.Disconnect() }
        refresh()
      }),
    ])
    const tools = (editorNode?: UiNode) => ui.col({ key: "debug-tools", raise: true, w: "full", shrink: false }, [toolbar, editorNode ?? null])
    if (!item) return { live, toggle: null, bar: tools(), overlay: surface }
    const valid = () => draft === item && !item.saving && visible()
    const focus = () => task.defer(() => { if (valid()) item.editor.Focus() })
    const hovering = () => !!item.sampling && item.sampling === item.mark && valid()
    const pick: PickControl = (name, anchor, file = "init", hover = false) => {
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

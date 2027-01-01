import { css, page, progress, secondary } from "./signInApp"

export type SignInAction = { key: string; text: string; onPress: () => void; primary: boolean; disabled: boolean }
export type Inspect = (name: string, anchor: string, file: "fieldGuide" | "signInWeb", hover?: boolean) => void
export type WebPage = {
  key: string
  step?: 1 | 2 | 3
  title: string
  lede: string
  workspace?: string
  notice?: string
  app?: string
  hint?: string
  manual?: () => void
  signup?: boolean
  inspect?: Inspect
  actions: (SignInAction | null)[]
}
export type SignInRenderer = (spec: WebPage) => UiNode | undefined

const links: Record<string, string> = {
  "https://makesmores.com/": "https://makesmores.com/",
  "https://makesmores.com/terms": "https://makesmores.com/terms",
  "https://makesmores.com/privacy": "https://makesmores.com/privacy",
  "/app/sign-up": "https://app.makesmores.com/app/sign-up",
}
const regions = {
  button: "Sign-in button", field: "Account field", link: "Sign-in link", heading: "Heading",
  progress: "Progress bar", form: "Sign-in form", footer: "Footer", header: "Header", page: "Sign-in page",
}

export const signInDocument = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in to S’more</title>
<style>${css}
html[data-pick] #root * { cursor: crosshair }
html[data-pick] :is(a,button,.field,h1,.ob-prog):hover { outline: 2px solid #4B6753; outline-offset: 2px }
</style></head><body><div id="root">${page}</div>
<template id="line">${secondary}</template>${progress.map((p, i) => `<template id="step${i + 1}">${p}</template>`).join("")}
<script>
const find = selector => document.querySelector(selector)
const clone = selector => find(selector).content.firstElementChild.cloneNode(true)
const primary = find(".btn-go").cloneNode(true)
const field = find(".field").cloneNode(true)
const foot = find(".auth .small").cloneNode(true)
const form = find(".auth")
const buttons = find(".si-acts")
let version
function send(key) { window.opencode.postMessage({ version, key }) }
form.onsubmit = event => event.preventDefault()
function regionAt(target) {
  const area = [["button","button"],[".field","field"],["a","link"],["h1,.lede","heading"],[".ob-prog","progress"],
    [".auth","form"],[".pub-foot","footer"],[".pub-nav","header"]].find(([selector]) => target?.closest(selector))
  return area?.[1] || "page"
}
document.addEventListener("click", event => {
  if (!document.documentElement.hasAttribute("data-pick")) return
  event.preventDefault()
  event.stopImmediatePropagation()
  window.opencode.postMessage({ version, region: regionAt(event.target) })
}, true)
document.addEventListener("click", event => {
  const anchor = event.target.closest("a")
  if (!anchor) return
  event.preventDefault()
  send(anchor.getAttribute("href"))
})
document.addEventListener("auxclick", event => event.preventDefault())
window.addEventListener("opencode:message", event => {
  const next = event.detail
  version = next.version
  document.documentElement.toggleAttribute("data-pick", next.inspect)
  const focused = document.activeElement?.dataset.action
  find(".ob-prog").replaceWith(clone("#step" + (next.step || 1)))
  find("h1").textContent = next.title
  find(".lede").textContent = next.lede
  form.querySelectorAll(".field,.small,.err").forEach(el => el.remove())
  if (next.app || next.workspace) {
    const row = field.cloneNode(true)
    row.querySelector("input").value = next.app || next.workspace
    if (next.workspace) row.querySelector("label").textContent = "Workspace"
    if (next.hint) row.querySelector(".hint").textContent = next.hint
    else row.querySelector(".hint").remove()
    buttons.before(row)
  }
  if (next.notice) {
    const notice = document.createElement("span")
    notice.className = "err"
    notice.setAttribute("role","alert")
    notice.textContent = next.notice
    buttons.before(notice)
  }
  buttons.replaceChildren()
  for (const action of next.actions) {
    const button = action.primary ? primary.cloneNode(true) : clone("#line")
    button.type = "button"
    button.dataset.action = action.key
    button.textContent = action.text
    button.disabled = action.disabled && !next.inspect
    button.onclick = () => send(action.key)
    buttons.append(button)
    if (action.key === focused) button.focus()
  }
  if (next.manual || next.signup) {
    const row = foot.cloneNode(true)
    if (next.manual) {
      const a = row.querySelector("a")
      a.href = "#manual"
      a.textContent = "Review locally"
      row.replaceChildren(a)
    }
    form.append(row)
  }
  document.documentElement.dataset.version = String(version)
})
document.documentElement.dataset.smore = "ready"
</script></body></html>`

export function SignInWeb(ctx: WindowContext, ui: UiLibrary, current: () => boolean, refresh: () => void) {
  let engine: EmbedsService | undefined
  let id = ""
  let failure = false
  let loading = false
  let ready = false
  let generation = 0
  let version = 0
  let last = ""
  let spec: WebPage | undefined
  let disconnect: (() => void) | undefined
  let deadline: TaskHandle | undefined

  function close() {
    generation++
    if (deadline) task.cancel(deadline)
    deadline = undefined
    disconnect?.()
    disconnect = undefined
    const old = id
    id = last = ""
    spec = undefined
    loading = ready = false
    if (old) engine?.Close(old)
  }
  function fail(at: number) {
    if (generation !== at) return
    failure = true
    close()
    if (current()) refresh()
  }
  function identify(value: unknown, pick: Inspect) {
    if (typeof value !== "string" || !Object.hasOwn(regions, value)) return
    const part = value as keyof typeof regions
    if (part === "button" && spec?.key === "sign-in") pick(regions[part], "function signInStart(", "fieldGuide")
    else pick(regions[part], "export const signInDocument", "signInWeb")
  }
  async function describe(nx: number, ny: number, pick: Inspect) {
    const at = version
    if (!ready || !current() || !spec?.inspect || !engine || ![nx, ny].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) return
    try {
      const region = await engine.EvalAsync(id, `regionAt(document.elementFromPoint(innerWidth * ${nx}, innerHeight * ${ny}))`)
      if (ready && current() && at === version) identify(region, pick)
    } catch {}
  }
  function update(at: number) {
    if (at !== generation || !ready || !spec || !current()) return
    const { key, title, lede, step, workspace, notice, app, hint, signup, manual, actions } = spec
    const model = { key, title, lede, step, workspace, notice, app, hint, signup, manual: !!manual, inspect: !!spec.inspect,
      actions: actions.flatMap(a => a ? [{ key: a.key, text: a.text, primary: a.primary, disabled: a.disabled }] : []) }
    const text = JSON.stringify(model)
    if (last === text) return
    last = text
    try {
      if (!engine?.PostMessage(id, { ...model, version: ++version })) fail(at)
    } catch { fail(at) }
  }
  async function mount(service: EmbedsService, at: number) {
    if (at !== generation || !current()) return
    try {
      deadline = task.delay(10, () => { deadline = undefined; fail(at) })
      const created = await service.CreateAsync({ html: signInDocument, backgroundColor: "#F5F4EE", title: "Sign in to S’more" })
      if (at !== generation || !current()) return service.Close(created)
      id = created
      let checking = false
      const check = async (changed: string) => {
        if (changed !== created || generation !== at) return
        try {
          const state = service.State(created)
          if (state.status === "loading" && !ready) return
          if (state.status !== "ready") return fail(at)
          if (checking || ready) return
          checking = true
          const ok = await service.EvalAsync(created, `document.fonts.ready.then(() => document.documentElement.dataset.smore === "ready" && typeof window.opencode?.postMessage === "function")`)
          if (!ok) return fail(at)
          if (generation !== at || !current()) return
          if (deadline) task.cancel(deadline)
          deadline = undefined
          ready = true
          update(at)
          refresh()
        } catch { fail(at) }
      }
      const change = service.Changed.Connect(e => void check(e))
      const message = service.Message.Connect((source, data) => {
        if (generation !== at || source !== created || !ready || !current() || !spec || data?.version !== version ||
          ctx.GetService("Layout").PanelState("main") !== "visible") return
        if (spec.inspect) return identify(data.region, spec.inspect)
        if (typeof data.key !== "string" || data.region !== undefined) return
        const action = spec.actions.find(item => item?.key === data.key)
        if (action && !action.disabled) action.onPress()
        else if (data.key === "#manual") spec.manual?.()
        else if (Object.hasOwn(links, data.key) && (data.key !== "/app/sign-up" || spec.signup)) {
          ctx.GetService("System").OpenExternal(links[data.key])
        }
      })
      disconnect = () => { change.Disconnect(); message.Disconnect() }
      refresh()
      await check(created)
    } catch { fail(at) }
  }
  const render: SignInRenderer = next => {
    if (failure) return
    if (!loading) {
      try {
        const service = ctx.GetService("Embeds")
        if (!service?.Available()) return
        engine = service
        loading = true
        const at = ++generation
        task.defer(() => void mount(service, at))
      } catch { failure = true; return }
    }
    if (spec && (!!spec.inspect !== !!next.inspect || spec.key !== next.key)) {
      version++
      last = ""
    }
    spec = next
    const at = generation
    if (ready) task.defer(() => update(at))
    return ui.col({ w: "full", grow: 1, minH: 0, fill: "#F5F4EE" }, [
      id ? ui.embed({ key: "smoreSignIn", embed: id, label: next.title, w: "full", grow: 1, minH: 0, opacity: ready ? 1 : 0 }) : null,
    ])
  }
  return { render, close, describe }
}

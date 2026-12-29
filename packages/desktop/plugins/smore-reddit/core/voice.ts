import type { Adapter, Contract, Item, Sample, Settings, Writing } from "./types"

export function learn(samples: Sample[], item: Item, settings: Settings) {
  if (!settings.learningEnabled || item.fields.learn === "false" || item.state !== "sent" || !item.receiptId || !item.approval?.key ||
      item.body !== item.approval.body || !item.body.trim() || samples.some(s => s.key === item.approval?.key)) return false
  samples.push({ key: item.approval.key, body: item.body })
  return true
}

export function examples(samples: Sample[], settings: Settings) {
  if (!settings.learningEnabled || samples.length < settings.learningThreshold) return []
  return samples.slice(-10).map(s => s.body)
}

function style(text: string) {
  const words = text.trim().split(/\s+/).length
  return [Math.log(words), (text.match(/[?!]/g) ?? []).length, (text.match(/\n/g) ?? []).length,
    (text.match(/[,;:]/g) ?? []).length / words]
}

function choose(options: string[], samples: readonly string[]) {
  if (!samples.length) return options[0]
  const mean = samples.map(style).reduce((a, b) => a.map((n, i) => n + b[i])).map(n => n / samples.length)
  const distance = (text: string) => style(text).reduce((sum, n, i) => sum + Math.abs(n - mean[i]), 0)
  return options.sort((a, b) => distance(a) - distance(b))[0]
}

export async function suggest(api: Contract, adapter: Adapter, item: Item, samples: readonly string[]) {
  const pending = item.suggestion
  if (pending && Date.now() < pending.after) return { pending, message: "Still writing. Check again shortly." }
  const draft = pending ? await api.call<Writing>("smore_get_draft", { draft_id: pending.id }) :
    await adapter.draft(api, item, samples)
  if (typeof draft === "string") return { text: draft }
  if (!draft?.draft_id || !draft.type || !draft.platform ||
      (pending && (pending.id !== draft.draft_id || pending.type !== draft.type || pending.platform !== draft.platform))) {
    throw new Error("Unrecognized draft")
  }
  if (draft.ai_policy && draft.ai_policy.status !== "no_rule_found") {
    return { message: "Check the community’s rules on writing assistance. Your draft is unchanged." }
  }
  if (draft.state === "failed") return { message: "No suggestion was available. Your draft is unchanged." }
  if (draft.state === "ready" && Array.isArray(draft.options)) {
    const options = draft.options.filter(option => option?.facts?.local_check === "pass" &&
      (!option.claims || option.claims.status === "pass") && (!option.checks || option.checks.clean === true) &&
      (!option.guard || (option.guard.ran === true && option.guard.passed === true &&
        Array.isArray(option.guard.failed) && option.guard.failed.length === 0)) &&
      typeof option.body === "string" && option.body.trim())
    if (options.length) return { text: choose(options.map(option => option.body), samples) }
    return { message: "No suggestion passed the checks. Your draft is unchanged." }
  }
  if (!["queued", "writing", "ready"].includes(draft.state)) throw new Error("Unrecognized draft")
  const after = Date.now() + Math.max(0, draft.poll_after_s ?? 0) * 1000
  return { pending: { id: draft.draft_id, type: draft.type, platform: draft.platform, after },
    message: "Suggestion requested. Check it here when ready." }
}

function encode(bytes: Uint8Array) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
  const chunks: string[] = []
  let chunk = ""
  for (let i = 0; i < bytes.length; i += 3) {
    const n = bytes[i] << 16 | bytes[i + 1] << 8 | bytes[i + 2]
    chunk += alphabet[n >> 18] + alphabet[n >> 12 & 63] +
      (i + 1 < bytes.length ? alphabet[n >> 6 & 63] : "=") + (i + 2 < bytes.length ? alphabet[n & 63] : "=")
    if (chunk.length >= 4096) { chunks.push(chunk); chunk = "" }
  }
  return chunks.join("") + chunk
}

export function Voice(audio: AudioService, server: ServerService, directory: string,
                      active: () => boolean, redraw: () => void) {
  let take: { editor: Editor; text: string; handle?: AudioCaptureHandle } | undefined
  let busy = false
  function cancel() {
    const previous = take
    take = undefined
    previous?.handle?.Cancel()
    redraw()
  }

  async function toggle(editor: Editor, deviceId: string) {
    if (busy || !active()) return
    busy = true
    const recording = take
    try {
      if (!recording) {
        const next = { editor, text: editor.Text() }
        take = next
        const handle = await audio.StartCaptureAsync({ deviceId: deviceId || undefined, format: "wav",
          sampleRate: 16000, channels: 1, maxSeconds: 60 })
        if (!handle) throw new Error()
        if (!active() || take !== next) {
          handle.Cancel()
          if (take === next) take = undefined
        }
        else take.handle = handle
        return
      }
      if (!recording.handle) return
      const bytes = await recording.handle.StopAsync()
      if (take !== recording || !active() || !bytes.length) return
      const response = await server.RpcAsync<{ output?: { text: string }; text?: string }>(
        "voice-dictation.voice", "nemotronTranscribe",
        { language: "en", model: "q8_0", mime: "audio/wav", audio: encode(bytes) },
        { directory, server: "local", timeout: 40 })
      if (take !== recording || !active() || recording.editor !== editor || editor.Text() !== recording.text) return
      const words = (response.json?.output?.text ?? response.json?.text)?.trim()
      if (!response.ok || !words) throw new Error()
      editor.Insert(words)
    } catch {
      cancel()
      throw new Error("Check microphone access and local dictation.")
    } finally {
      if (recording) take = undefined
      busy = false
      redraw()
    }
  }

  async function choose(dialog: DialogService, value: string) {
    const inputs = await audio.ListInputDevicesAsync()
    return dialog.SelectAsync({ title: "Microphone", value, options: [
      { label: "System default", value: "" }, ...inputs.map(input => ({ label: input.name, value: input.id })),
    ] })
  }
  return { toggle, cancel, choose, get recording() { return !!take } }
}

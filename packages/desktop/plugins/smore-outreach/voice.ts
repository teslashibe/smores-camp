type Phase = "idle" | "starting" | "recording" | "transcribing"
export interface MicSettings {
  deviceId: string
  live: boolean
}

interface Recording {
  directory: string
  editor: Editor
  original: string
  selection: EditorSelection
  preview: string
  words?: string
  id?: string
  handle?: AudioCaptureHandle
  levels?: Connection
  started: number
}

// The Desktop JS runtime has no Buffer or btoa.
export function encodeWav(bytes: Uint8Array) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
  const chunks: string[] = []
  let chunk = ""
  for (let i = 0; i < bytes.length; i += 3) {
    const v = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2]
    chunk += alphabet[v >> 18] + alphabet[(v >> 12) & 63] +
      (i + 1 < bytes.length ? alphabet[(v >> 6) & 63] : "=") + (i + 2 < bytes.length ? alphabet[v & 63] : "=")
    if (chunk.length >= 4096) { chunks.push(chunk); chunk = "" }
  }
  return chunks.join("") + chunk
}

// Desktop returns 16 kHz, mono, signed PCM16 in a 44-byte WAV container.
// The local recognizer filters quiet recordings before inference. A short
// spoken phrase between pauses can fall below its whole-recording threshold.
export function prepareSpeech(wav: Uint8Array) {
  if (!wav || wav.length < 44 + 8000) throw new Error("Recording too short. Wait for the meter, speak, then press Stop")
  if (wav[0] !== 82 || wav[8] !== 87 || wav[20] !== 1 || wav[22] !== 1 ||
      wav[24] !== 128 || wav[25] !== 62 || wav[34] !== 16 || wav[36] !== 100 || wav.length % 2)
    throw new Error("OpenCode returned an unexpected audio format. Try Live preview")

  // Measure 20 ms windows. Avoid turning digital silence or steady low-level
  // background noise into speech, and leave normal recordings untouched.
  let peak = 0, loudest = 0, quietest = Infinity, total = 0
  for (let start = 44; start < wav.length; start += 640) {
    const end = Math.min(start + 640, wav.length)
    let energy = 0
    for (let i = start; i < end; i += 2) {
      const sample = ((wav[i] | (wav[i + 1] << 8)) << 16) >> 16
      if (sample > peak) peak = sample
      if (-sample > peak) peak = -sample
      energy += sample * sample
    }
    const rms = Math.sqrt(energy * 2 / (end - start))
    loudest = Math.max(loudest, rms)
    quietest = Math.min(quietest, rms)
    total += energy
  }
  if (!peak) throw new Error("The mic returned silence. Allow OpenCode in System Settings → Privacy & Security → Microphone, or choose another input")
  const rms = Math.sqrt(total * 2 / (wav.length - 44))
  if (loudest < 12 || (rms < 40 && loudest < 2 * quietest))
    throw new Error("Input was too quiet. Select a microphone and speak closer to it")
  const gain = Math.min(16, 24000 / peak, 900 / rms)
  if (gain >= 1.5) {
    for (let i = 44; i < wav.length; i += 2) {
      const s = Math.round((((wav[i] | (wav[i + 1] << 8)) << 16) >> 16) * gain)
      wav[i] = s & 255
      wav[i + 1] = (s >> 8) & 255
    }
  }
  return wav
}

export function speechEdit(original: string, selection: EditorSelection, transcript: string) {
  const before = original.slice(0, selection.start)
  const after = original.slice(selection.stop)
  const left = /\S$/.test(before) && !/^[,.:;!?]/.test(transcript) ? " " : ""
  const right = /^[^\s,.:;!?]/.test(after) ? " " : ""
  const insert = left + transcript + right
  return { value: before + insert + after, insert, caret: before.length + insert.length }
}

export function createVoice(server: ServerService, active: () => boolean, redraw: () => void,
                            commit: () => void, audio: AudioService, prefs: StoreValue<MicSettings>) {
  const state = { phase: "idle" as Phase, seconds: 0, desktop: true, level: 0, heard: false,
    name: "", message: "", live: prefs.Get().live }
  let take: Recording | undefined
  let timer: TaskHandle | undefined
  const devices = async () => {
    try { return await audio.ListInputDevicesAsync() || [] } catch { return [] }
  }

  async function chooseMic(menu: MenuService) {
    if (take) return
    const inputs = await devices()
    if (take || !active()) return
    const { deviceId, live } = prefs.Get()
    const choice = await menu.OpenAsync({
      anchorKey: "mic-options", label: "Dictation settings", side: "top", minWidth: 240,
      items: [
        { kind: "group", title: "Microphone" },
        { id: "default", title: "System default", detail: inputs.find(d => d.isDefault)?.name, checked: !deviceId },
        ...inputs.map((d, n) => ({ id: `input-${n}`, title: d.name, checked: deviceId === d.id })),
        { kind: "separator" },
        { kind: "group", title: "Transcription" },
        { id: "native", title: "Insert on stop", detail: "Input meter", checked: !live },
        { id: "live", title: "Live preview", checked: live },
      ],
    })
    if (take || !choice || !active()) return
    const selected = inputs.find((_, n) => choice === `input-${n}`)
    const next = {
      deviceId: choice === "default" ? "" : selected?.id ?? deviceId,
      live: choice === "live" || (choice !== "native" && live),
    }
    prefs.Set(next)
    state.live = next.live
    state.message = ""
    redraw()
  }

  // Use the installed Voice dictation plugin's local streaming backend, without
  // attaching a sessionID. Its chat submission hook must never own this capture.
  async function rpc<T>(r: Recording, method: string, input: object): Promise<T> {
    const result = await server.RpcAsync<{ output: T; message?: string }>("voice-dictation.voice", method, input,
      { server: "local", directory: r.directory, timeout: method === "nemotronCapturePoll" ? 10 : 40 })
    if (!result.ok || !result.json) throw new Error(result.error || result.json?.message || "Check the local Voice dictation plugin")
    return result.json.output ?? result.json as T
  }

  function discard(r: Recording) {
    try { r.handle?.Cancel() } catch { /* Already stopped. */ }
    if (r.id) void rpc(r, "nemotronCancel", { id: r.id }).catch(() => {})
  }

  function finish(r: Recording, transcript?: string) {
    if (take !== r) return
    timer?.cancel()
    timer = undefined
    r.levels?.Disconnect()
    const { editor, original, selection } = r
    const unchanged = editor.Text() === r.preview
    if (unchanged) {
      // Only the final result is an edit. Undo returns to the user's original text.
      if (original !== r.preview) editor.SetText(original)
      editor.SetSelectionUtf16(selection.start, selection.stop)
      if (transcript) {
        const edit = speechEdit(original, selection, transcript)
        editor.Insert(edit.insert)
        if (editor.Text() !== edit.value) editor.SetText(edit.value)
        editor.SetSelectionUtf16(edit.caret, edit.caret)
      }
    }
    take = undefined
    state.phase = "idle"
    state.level = 0
    redraw()
    if (transcript && unchanged) {
      commit()
      task.defer(() => { if (!take && active()) editor.Focus() })
    }
  }

  function cancel() {
    if (!take) return
    discard(take)
    finish(take)
  }

  function error(r: Recording, e: unknown) {
    if (r !== take) return
    state.message = String(e).replace(/^Error: /, "").slice(0, 240)
    cancel()
  }

  async function stop() {
    const r = take
    if (!r || state.phase !== "recording") return
    if (!active()) return cancel()
    timer?.cancel()
    state.phase = "transcribing"
    redraw()
    try {
      let result: { text: string }
      if (r.handle) {
        r.levels?.Disconnect()
        r.levels = undefined
        const bytes = await r.handle.StopAsync()
        if (r !== take) return
        if (!active()) return cancel()
        result = await rpc(r, "nemotronTranscribe", {
          language: "en", model: "q8_0", mime: "audio/wav", audio: encodeWav(prepareSpeech(bytes)),
        })
      } else result = await rpc(r, "nemotronStop", { id: r.id })
      if (r !== take) return
      if (!active()) return cancel()
      const text = result.text?.trim()
      if (!text && !r.words) throw new Error(r.handle ? "Couldn’t make out the words. Try a different input or Live preview"
        : "Live preview returned no words. Try Insert on stop to check the mic level")
      if (!text) state.message = "Kept the live preview. Review the wording before approving"
      finish(r, text || r.words)
    } catch (e) { error(r, e) }
  }

  async function listen(r: Recording) {
    if (take !== r || state.phase !== "recording") return
    // A timed stop must not cancel the task that will transcribe the audio.
    timer = undefined
    if (!active()) return cancel()
    state.seconds = Math.floor((Date.now() - r.started) / 1000)
    if (state.seconds >= 60) return stop()
    if (r.handle) {
      if (!r.handle.Recording()) return error(r, "Microphone disconnected. Select another input")
      redraw()
      timer = task.delay(0.25, () => listen(r))
      return
    }
    try {
      const update = await rpc<{ committed: string; tentative: string; error: string }>(
        r, "nemotronCapturePoll", { id: r.id })
      if (take !== r || state.phase !== "recording") return
      if (!active() || r.editor.Text() !== r.preview) return cancel()
      if (update.error) throw new Error(update.error)
      const words = `${update.committed || ""} ${update.tentative || ""}`.trim()
      if (words) {
        r.words = words
        const edit = speechEdit(r.original, r.selection, words)
        if (r.preview !== edit.value) {
          r.preview = edit.value
          r.editor.SetText(edit.value)
          r.editor.SetSelectionUtf16(edit.caret, edit.caret)
        }
      }
      redraw()
      timer = task.delay(0.25, () => listen(r))
    } catch (e) {
      if (state.phase === "recording") error(r, e)
    }
  }

  async function start(editor: Editor, directory: string) {
    if (take || !active()) return
    if (!server.IsLocal()) return
    const { deviceId, live } = prefs.Get()
    const original = editor.Text()
    const r: Recording = { editor, original, selection: editor.SelectionUtf16(), directory, preview: original, started: 0 }
    take = r
    state.phase = "starting"
    state.seconds = 0
    state.desktop = !live
    state.live = live
    state.message = ""
    state.name = ""
    state.level = 0
    state.heard = false
    redraw()
    try {
      const inputs = await devices()
      if (take !== r) return
      if (!active()) return cancel()
      const input = inputs.find(d => deviceId ? d.id === deviceId : d.isDefault)
      if (deviceId && !input) throw new Error("Selected microphone is unavailable. Choose another input")
      state.name = input?.name || "System microphone"
      if (!live) {
        const handle = await audio.StartCaptureAsync({ deviceId: input?.id, sampleRate: 16000, channels: 1, format: "wav", maxSeconds: 65 })
        if (!handle) throw new Error("Allow OpenCode to use the microphone in System Settings → Privacy & Security")
        r.handle = handle
      } else {
        const result = await rpc<{ id: string }>(r, "nemotronCaptureStart",
          { language: "en", model: "q8_0", chunkMs: 240, device: deviceId ? state.name : "" })
        r.id = result.id
        if (!r.id) throw new Error("Couldn’t start the microphone")
      }
      if (take !== r) return discard(r)
      if (!active()) return cancel()
      state.phase = "recording"
      r.started = Date.now()
      if (r.handle) r.levels = r.handle.Level.Connect(level => {
        if (take !== r || state.phase !== "recording") return
        if (level > 0.001) state.heard = true
        // A logarithmic meter gives quiet speech a visible range.
        state.level = Math.max(0, Math.min(1, (20 * Math.log10(Math.max(0.0001, level)) + 72) / 66))
        redraw()
      })
      editor.Focus()
      redraw()
      void listen(r)
    } catch (e) { error(r, e) }
  }
  return { state, start, stop, cancel, chooseMic, dismiss: () => { state.message = ""; redraw() } }
}

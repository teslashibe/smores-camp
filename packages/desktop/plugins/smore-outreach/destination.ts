// This file belongs to the workspace, independently of its drafts and open tabs.
// Resolve titles from OpenCode. A copied file, a renamed tab or a matching title
// must never silently select a different session.
export const destinationPath = ".opencode/outreach-session.json"

export type Scope = Pick<Session, "serverId" | "directory">
export type Pin = Scope & { id: string; createdAt: number }
export type Destination = Pin & { title: string }

interface SessionInfo {
  id: string
  title?: string
  parentID?: string
  time?: { created: number; archived?: number }
  location?: { directory: string }
}

function validID(id: string) {
  return typeof id === "string" && /^ses_[A-Za-z0-9_-]+$/.test(id)
}

export function parsePin(raw: string | undefined, scope: Scope): Pin | undefined {
  if (!raw) return
  try {
    const pin = JSON.parse(raw)
    if (pin?.directory === scope.directory && pin.serverId === scope.serverId &&
        validID(pin.id) && Number.isSafeInteger(pin.createdAt) && pin.createdAt > 0)
      return { ...scope, id: pin.id, createdAt: pin.createdAt }
  } catch { /* An invalid pin disables all handoffs until explicitly replaced. */ }
}

export function samePin(a?: Pin, b?: Pin) {
  return !!a && !!b && a.id === b.id && a.serverId === b.serverId && a.directory === b.directory && a.createdAt === b.createdAt
}

function destination(scope: Scope, info?: SessionInfo): Destination | undefined {
  if (!info || !validID(info.id) || info.location?.directory !== scope.directory || info.parentID ||
      !info.time || info.time.archived != null || !Number.isSafeInteger(info.time.created) || info.time.created <= 0) return
  const title = typeof info.title === "string" ? info.title.replace(/[\s\u202a-\u202e\u2066-\u2069]+/g, " ").trim() : ""
  return { directory: scope.directory, serverId: scope.serverId, id: info.id, createdAt: info.time.created, title: title || info.id }
}

function options(scope: Scope) {
  return { directory: scope.directory, server: scope.serverId, timeout: 10 }
}

export async function verifyDestination(server: ServerService, pin: Pin) {
  try {
    const path = `/api/session/${server.EncodeUri(pin.id)}`
    const result = await server.RequestAsync<{ data: SessionInfo }>("GET", path, undefined, options(pin))
    const session = result.ok ? destination(pin, result.json?.data) : undefined
    if (samePin(pin, session)) return session
  } catch { /* Offline, moved, deleted and inaccessible all fail closed. */ }
}

export async function chooseDestination(server: ServerService, dialog: DialogService, scope: Scope,
                                        active: string, pinned: string | undefined, current: () => boolean) {
  // A closed tab is still a valid destination. Query the server, including
  // sessions outside the set Desktop has cached for its sidebar.
  const path = `/api/session?directory=${server.EncodeUri(scope.directory)}&parentID=null&archived=false&limit=100`
  let cursor: string | undefined
  do {
    const url = path + (cursor ? `&cursor=${server.EncodeUri(cursor)}` : "")
    const res = await server.RequestAsync<{ data: SessionInfo[]; cursor?: { next?: string } }>("GET", url, undefined, options(scope))
    if (!current()) return
    if (!res.ok || !Array.isArray(res.json?.data)) throw new Error()
    const choices = res.json.data.map(s => destination(scope, s)).filter((s): s is Destination => !!s)
    cursor = res.json.cursor?.next
    const entries: DialogSelectOption[] = choices.map(s => ({
      value: s.id, label: s.title,
      description: [s.id === pinned ? "Pinned" : "", s.id === active ? "Current tab" : "", s.id].filter(Boolean).join(" · "),
    }))
    if (cursor) entries.push({ value: "more", label: "Show older sessions…" })
    if (!entries.length) throw new Error()
    const picked = await dialog.SelectAsync({
      title: "Pin an outbox session", placeholder: "Find a session in this folder",
      body: "Approvals and draft feedback always go to this session, even when you switch tabs",
      options: entries, value: pinned,
    })
    if (!current() || !picked) return
    if (picked !== "more") return choices.find(s => s.id === picked)
  } while (cursor)
}

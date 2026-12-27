import { realpath, stat } from "node:fs/promises"
import { isAbsolute, relative, resolve } from "node:path"
import { createWorkStore, type WorkQuery } from "./work.js"
import type { Binding, Context } from "./roster.js"

const object = { type: "object", additionalProperties: true } as const
const fields = {
  scope: { type: "string", minLength: 1, maxLength: 4096 },
  rootSessionID: { type: "string", minLength: 1, maxLength: 200 },
  workId: { type: "string", minLength: 1, maxLength: 200 },
}
export const BoardRpc = {
  id: "camp-work",
  methods: {
    list: {
      input: {
        type: "object",
        properties: {
          scope: fields.scope,
          rootSessionID: fields.rootSessionID,
          cursor: { type: "string" },
          limit: { type: "integer", minimum: 1, maximum: 100 },
        },
        required: ["scope", "rootSessionID"],
        additionalProperties: false,
      },
      output: object,
    },
    open: {
      input: {
        type: "object",
        properties: { ...fields, result: { type: "boolean" } },
        required: ["scope", "rootSessionID", "workId"],
        additionalProperties: false,
      },
      output: object,
    },
  },
  events: {},
} as const
function inside(root: string, path: string) {
  const value = relative(root, path)
  return value === "" || (!isAbsolute(value) && value !== ".." && !value.startsWith("../") && !value.startsWith("..\\"))
}
export async function createBoardBridge(
  ctx: Context,
  roster: { binding(session: string): Promise<Binding | undefined> },
) {
  async function store(input: Binding) {
    const binding = await roster.binding(input.rootSessionID)
    if (!binding || binding.scope !== input.scope) return null
    const work = createWorkStore(ctx.storage, binding.scope)
    await work.recover()
    return work
  }
  return ctx.rpc.register(BoardRpc, {
    list: async (input: Binding & WorkQuery) => {
      const work = await store(input)
      if (!work) return { available: false, items: [] }
      const page = await work.list({ cursor: input.cursor, limit: input.limit })
      // Active work stays visible even when newer completed history fills a page.
      const active = []
      for (const state of ["queued", "running", "verifying", "needs-user"] as const) {
        let cursor: string | undefined
        do {
          const part = await work.list({ state, cursor, limit: 100 })
          active.push(...part.items)
          cursor = part.next
        } while (cursor)
      }
      const ids = [...new Set([...active, ...page.items].map((item) => item.id))]
      const items = (await Promise.all(ids.map((id) => work.get(id)))).filter(
        (item) => item && item.scope === input.scope,
      )
      if (!(await store(input))) return { available: false, items: [] }
      return { available: true, items, next: page.next ?? null }
    },
    open: async (input: Binding & { workId: string; result?: boolean }) => {
      const work = await store(input)
      const item = work && (await work.get(input.workId))
      if (!item || item.scope !== input.scope || !item.childSessionId) return { available: false }
      let child
      try {
        child = await ctx.session.get({ sessionID: item.childSessionId })
      } catch {
        return { available: false }
      }
      if (!child || child.parentID !== item.ownerSessionId || !(await store(input))) return { available: false }
      const target = {
        available: true,
        sessionId: item.childSessionId,
        ...(input.result && item.result?.verified && item.result.messageId ? { messageId: item.result.messageId } : {}),
      }
      if (!input.result || !item.result?.verified || item.result.kind !== "file" || !item.result.path) return target
      // Never send an arbitrary file URL to the desktop. Canonicalize on the
      // owning server and require both the child's and Camp's workspace boundary.
      try {
        const root = await ctx.session.get({ sessionID: input.rootSessionID })
        const campPath = await realpath(root.location.directory)
        const childPath = await realpath(child.location.directory)
        const requested = item.result.path
        if (/^[a-z][a-z0-9+.-]*:/i.test(requested) || !inside(campPath, childPath))
          return { ...target, reason: "Output is outside this Camp workspace" }
        const path = await realpath(resolve(childPath, requested))
        if (!inside(childPath, path) || !(await stat(path)).isFile())
          return { ...target, reason: "Output is outside this job workspace" }
        if (!(await store(input))) return { available: false }
        return { ...target, path }
      } catch {
        return { ...target, reason: "The file is unavailable, opening its source message" }
      }
    },
  })
}

import { createHash } from "node:crypto"
import { realpath, stat } from "node:fs/promises"
import { isAbsolute, relative, resolve } from "node:path"
import { createWorkStore, type WorkQuery,type Work } from "./work.js"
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
// This is a read model, never a chat message or an instruction to run a model.
// Its ID is stable across read/restart replay and changes with the source event.
export async function leaderReceipt(ctx:Context,rootSessionID:string,work:Work){
  if(work.origin.kind!=="leader"||work.parentWorkId||!work.childSessionId)return
  const delivery=await ctx.storage.get("dispatch/"+encodeURIComponent(work.scope)+"/record/"+work.id)
  if(!delivery||delivery.id!==work.id||delivery.attemptId!==work.attemptId||delivery.childSessionId!==work.childSessionId||delivery.request?.scope!==work.scope||delivery.request?.origin?.kind!=="leader"||delivery.request?.origin?.key!==work.origin.key||delivery.request.ownerSessionId!==work.ownerSessionId||delivery.request.memberId!==work.memberId||delivery.request.role||delivery.request.operation)return
  let origin=delivery.leaderSessionId
  // Older locally-created leader deliveries encoded the runtime tool call in
  // their origin. This fallback only exposes correlated status, never content.
  try{const key=JSON.parse(work.origin.key);if(Array.isArray(key)&&key.length===3&&key.every((v)=>typeof v==="string"&&v)){if(origin&&origin!==key[0])return;origin=key[0]}}catch{}
  if(origin!==rootSessionID)return
  try{const root=await ctx.session.get({sessionID:rootSessionID});if(!root||root.parentID||root.fork||root.time?.archived||root.agent!=="camp-leader"||root.metadata?.campLeader!==true||root.metadata?.campScope!==work.scope)return}catch{return}
  let kind:string|undefined
  if(work.state==="needs-user"&&work.question)kind="blocker"
  else if(work.state==="failed"||work.state==="interrupted")kind="failure"
  else if(work.state==="done"&&work.result?.verified&&work.result.messageId)kind=work.result.kind==="file"?"artifact-ready":"response-ready"
  if(!kind)return
  const source=work.question?.id||work.result?.messageId||work.lastEventId
  const id="receipt-"+createHash("sha256").update(JSON.stringify([work.scope,rootSessionID,work.id,work.attemptId,work.lastEventId,kind,source])).digest("hex").slice(0,24)
  return {id,scope:work.scope,rootSessionID,workId:work.id,attemptId:work.attemptId,childSessionId:work.childSessionId,memberId:work.memberId,ownerSessionId:work.ownerSessionId,kind,state:work.state,sequence:work.lastSequence,
    ...(work.question?{questionId:work.question.id,questionKind:work.question.kind}:{}),
    ...(work.result?.verified?{resultMessageId:work.result.messageId,resultKind:work.result.kind}:{}),
    completionVerified:false}
}
export async function leaderWork(ctx:Context,rootSessionID:string,work:Work){
  // Child prose, paths and provider errors stay in the linked child. Only the
  // first-party native reader may open those original sources after validation.
  const {result,question,questions}=work
  return {id:work.id,scope:work.scope,state:work.state,memberId:work.memberId,ownerSessionId:work.ownerSessionId,childSessionId:work.childSessionId,parentWorkId:work.parentWorkId,attempt:work.attempt,attemptId:work.attemptId,createdAt:work.createdAt,updatedAt:work.updatedAt,lastSequence:work.lastSequence,
    questions:(questions||[]).map(({id,kind})=>({id,kind})),...(question?{question:{id:question.id,kind:question.kind}}:{}),
    ...(result?{result:{verified:result.verified,kind:result.kind,messageId:result.messageId}}:{}),leaderReceipt:await leaderReceipt(ctx,rootSessionID,work)}

}
export async function createBoardBridge(
  ctx: Context,
  roster: { binding(session: string): Promise<Binding | undefined>;read?(session:string):Promise<{scope:string;available:boolean}> },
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
      const live=await roster.read?.(input.rootSessionID)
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
      const visible=await Promise.all(items.map(async(item)=>({...item,...(live?.available&&live.scope===input.scope?{leaderReceipt:await leaderReceipt(ctx,input.rootSessionID,item!)}:{})})))
      if(roster.read){const current=await roster.read(input.rootSessionID);if(!current.available||current.scope!==input.scope)return {available:false,items:[]}}
      return { available: true, items:visible, next: page.next ?? null }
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
